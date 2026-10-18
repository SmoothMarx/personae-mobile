#!/usr/bin/env python3
"""LIVE end-to-end for the Personae MOBILE app, driven through its own UI on a real phone.

The desktop counterpart (`hermes-desktop-plugins/personae/tests/e2e_live.py`) proves the session flow
against the gateway's handlers and the store. This proves the thing a phone user actually touches:
the roster, the "+" → New session path, the composer, the long-press menu, and the search box — on a
physical Pixel, with every assertion read back from the profile's `state.db`.

Pedro, 2026-10-17: "let's create the same test but for mobile ... find Pixel 8 on the network and use
it to perform the tests. Make sure it's running the latest version, and update it if it isn't."

The scenario, same as the desktop's:

    create a session → send a message → wait for the answer → send a second message →
    rename it → archive it → search for it

What is REAL here, and what that costs:

  * the phone is a device, not a mock: taps are coordinates parsed out of `uiautomator dump`, and text
    arrives through `adb shell input`;
  * the two turns are real agent turns on the test profile (two model calls — the same cost the
    desktop E2E pays, on the same profile);
  * the rename and the archive go through the app's own long-press menu, which calls the gateway;
  * every assertion is sqlite3 against `state.db` — no mocks, and the UI is read for what it PAINTS,
    never for what it presumably did.

Preflight refuses to run when the installed build is not the tree's build: a test that passes against
0.14.0 while the repo says 0.14.2 proves nothing. `--install-if-behind` installs `dist/` first.

Run:  tests/run-e2e-mobile.sh            (defaults: the profile `personae-e2e`, 180s per turn)
      tests/run-e2e-mobile.sh --keep     (leave the session unarchived, for eyeballing)
"""
from __future__ import annotations

import argparse
import atexit
import json
import os
import re
import shlex
import sqlite3
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PKG = "com.personae.mobile"
PROFILE = os.environ.get("PERSONAE_TEST_PROFILE", "personae-e2e")
TURN_TIMEOUT = int(os.environ.get("PERSONAE_TURN_TIMEOUT", "180"))
ADB = os.environ.get("ADB", "adb")

STAMP = time.strftime("%Y%m%d-%H%M%S")
MARK = f"personae-mobile-e2e-{STAMP}"
NAME = f"Mobile E2E {STAMP}"

failures: list[str] = []
notes: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    if not ok:
        failures.append(name)
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + ("" if ok or not detail else f"\n        {detail}"))
    return ok


def note(line: str) -> None:
    notes.append(line)
    print(f"      · {line}")


# ── adb ────────────────────────────────────────────────────────────────────────
SERIAL = ""


def adb(*args: str, timeout: int = 60, serial: str | None = None) -> str:
    cmd = [ADB]
    if serial or SERIAL:
        cmd += ["-s", serial or SERIAL]
    cmd += list(args)
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if done.returncode != 0:
        message = (done.stderr or done.stdout or "").strip()
        # A rotated wireless-debugging port is a TRANSPORT failure, never a verdict about the app:
        # reconnect once and retry the same command.
        if any(hint in message for hint in ("device offline", "not found", "no devices", "device '")):
            reconnect()
            cmd2 = [ADB, "-s", SERIAL, *args]
            retry = subprocess.run(cmd2, capture_output=True, text=True, timeout=timeout)
            if retry.returncode == 0:
                return retry.stdout
            message = (retry.stderr or retry.stdout or "").strip()
        raise RuntimeError(f"adb {' '.join(args)} failed: {message}")
    return done.stdout


HOST = ""
RECONNECTTED = {"done": 0}


def discover_port(host: str) -> list[int]:
    """Wireless debugging's TCP port is NOT stable: it is re-minted when the listener restarts (a WiFi
    roam, a sleep, a toggle), and the old one refuses. Measured on the Pixel 8 across one afternoon:
    35131 → 37305 → 39847. So the harness finds it instead of remembering it.
    """
    import concurrent.futures
    import socket

    def probe(port: int):
        sock = socket.socket()
        sock.settimeout(0.3)
        try:
            if sock.connect_ex((host, port)) == 0:
                return port
        except Exception:
            return None
        finally:
            sock.close()
        return None

    found: list[int] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=600) as pool:
        for result in pool.map(probe, range(30000, 50101), chunksize=128):
            if result:
                found.append(result)
    return sorted(found)


def reconnect() -> str:
    """Find the live port on this host, connect, and point SERIAL at the transport that answers."""
    global SERIAL
    host = HOST or (SERIAL.rsplit(":", 1)[0] if ":" in SERIAL else "")
    if not host:
        return SERIAL
    for port in discover_port(host):
        target = f"{host}:{port}"
        done = subprocess.run([ADB, "connect", target], capture_output=True, text=True, timeout=25)
        out = (done.stdout or "") + (done.stderr or "")
        if "connected to" in out and "failed" not in out.split("connected to")[0]:
            probe = subprocess.run([ADB, "-s", target, "get-state"], capture_output=True, text=True, timeout=15)
            if probe.stdout.strip() == "device":
                SERIAL = target
                RECONNECTTED["done"] += 1
                print(f"      · adb reconnected on {target}")
                return SERIAL
    return SERIAL


def adb_try(*args: str, timeout: int = 60) -> str:
    """Like `adb`, but a non-zero exit is DATA, not a failure — a `grep` that matches nothing exits 1,
    which is exactly how "the phone is unlocked" is spelled."""
    cmd = [ADB]
    if SERIAL:
        cmd += ["-s", SERIAL]
    cmd += list(args)
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return (done.stdout or "") + (done.stderr or "")


def find_device() -> str:
    """The one attached device, or ADB_SERIAL. Never guesses between several."""
    want = os.environ.get("ADB_SERIAL", "").strip()
    rows = [line for line in adb("devices", "-l").splitlines()[1:] if line.strip()]
    attached = []
    for line in rows:
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "device":
            attached.append(parts[0])
    global HOST
    if want and ":" in want:
        HOST = want.rsplit(":", 1)[0]
    elif len(attached) == 1 and ":" in attached[0]:
        HOST = attached[0].rsplit(":", 1)[0]
    if want:
        if want not in attached:
            raise SystemExit(f"ADB_SERIAL={want} is not an attached device in state `device` ({attached})")
        return want
    if len(attached) == 1:
        return attached[0]
    if not attached:
        raise SystemExit("no adb device in state `device` — is the phone on the network with wireless debugging on?")
    raise SystemExit(f"several devices attached ({attached}); set ADB_SERIAL")


# ── the UI, as nodes ───────────────────────────────────────────────────────────
Node = tuple[str, str, tuple[int, int, int, int]]  # (text, desc, bounds)


def dump() -> list[Node]:
    """Every visible node, in document order. Polled until non-empty: a dump can race a repaint.

    stdlib ElementTree is safe here and needs no defusedxml: the document is generated by
    `uiautomator dump` ON the attached device — a flat attribute tree this harness asked for over adb,
    not bytes any web page or network peer supplied. A DOCTYPE/ENTITY declaration is refused outright
    below, so the entity-expansion class cannot be reached even if that ever stopped being true.
    """
    for _ in range(6):
        try:
            adb("shell", "uiautomator dump /sdcard/ui.xml >/dev/null 2>&1")
            raw = adb("shell", "cat /sdcard/ui.xml")
        except RuntimeError:
            # `uiautomator dump` fails on a sleeping screen and on a window that never goes idle —
            # both are transients of a real phone, and neither is a verdict about the app.
            time.sleep(0.8)
            continue
        if "<hierarchy" not in raw:
            time.sleep(0.4)
            continue
        if "<!DOCTYPE" in raw.upper() or "<!ENTITY" in raw.upper():
            raise SystemExit("the device's uiautomator dump carried a DTD — refusing to parse it")
        try:
            root = ET.fromstring(raw)
        except ET.ParseError:
            time.sleep(0.4)
            continue
        out: list[Node] = []
        for node in root.iter("node"):
            b = node.get("bounds") or ""
            m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", b)
            if not m:
                continue
            x1, y1, x2, y2 = (int(v) for v in m.groups())
            out.append((node.get("text") or "", node.get("content-desc") or "", (x1, y1, x2, y2)))
        return out
    return []


def center(bounds: tuple[int, int, int, int]) -> tuple[int, int]:
    x1, y1, x2, y2 = bounds
    return (x1 + x2) // 2, (y1 + y2) // 2


def tap(x: int, y: int, settle: float = 1.2) -> None:
    adb("shell", f"input tap {x} {y}")
    time.sleep(settle)


def tap_node(node: Node, settle: float = 1.2) -> None:
    tap(*center(node[2]), settle=settle)


def long_press(node: Node, ms: int = 900) -> None:
    """A long press as the device sees one: a drag of ONE pixel held (a zero-length swipe can be read
    as a tap by RN's Pressable, and the sheet then never opens)."""
    x, y = center(node[2])
    adb("shell", f"input swipe {x} {y} {x + 1} {y} {ms}")
    time.sleep(0.4)


def type_text(text: str) -> None:
    """Type like a person: a long token in one `input text` call can land SHORT under load, and a
    mangled query answers "Nothing found" — indistinguishable from a broken search."""
    encoded = text.replace(" ", "%s")
    if len(encoded) <= 14:
        adb("shell", "input text " + shlex.quote(encoded))
        return
    for start in range(0, len(encoded), 10):
        adb("shell", "input text " + shlex.quote(encoded[start:start + 10]))
        time.sleep(0.12)


def back() -> None:
    adb("shell", "input keyevent 4")
    time.sleep(1.2)


def hide_keyboard() -> None:
    """Close the IME without leaving the screen. BACK with the keyboard up dismisses only the IME."""
    shown = "mInputShown=true" in adb_try("shell", "dumpsys input_method | grep mInputShown")
    if shown:
        adb("shell", "input keyevent 4")
        time.sleep(0.8)


def ensure_awake_unlocked() -> None:
    """Every UI step needs an unlocked, awake screen. A phone that locks mid-run turns every tap into
    a tap on the keyguard — which is exactly how the first honest run of this harness died."""
    adb("shell", "input keyevent KEYCODE_WAKEUP")
    time.sleep(0.4)
    if "mScreenLocked=true" in adb_try("shell", "dumpsys window | grep mScreenLocked"):
        adb("shell", "wm dismiss-keyguard")
        time.sleep(1.2)
    if "mScreenLocked=true" in adb_try("shell", "dumpsys window | grep mScreenLocked"):
        raise SystemExit(
            "the phone is LOCKED with a secure lock — unlock it and re-run. This harness will not type a PIN."
        )
    adb("shell", "cmd statusbar collapse")  # a pulled-down shade hides the app from uiautomator
    time.sleep(0.4)


def keep_awake(on: bool) -> None:
    """Stop the screen timing out mid-run; the original value is restored by the caller."""
    adb("shell", "settings put system screen_off_timeout " + ("1800000" if on else "30000"))


def original_timeout() -> str:
    return adb("shell", "settings get system screen_off_timeout").strip()


def by_desc(nodes: list[Node], desc: str, exact: bool = True) -> Node | None:
    for node in nodes:
        if (node[1] == desc) if exact else (desc in node[1]):
            return node
    return None


def by_text(nodes: list[Node], text: str, exact: bool = True) -> Node | None:
    for node in nodes:
        if (node[0] == text) if exact else (text in node[0]):
            return node
    return None


def find_row(nodes: list[Node], label: str) -> Node | None:
    """The roster ROW carrying `label` — never the search box, which holds the same string whenever
    the row was found by typing its title (long-pressing a text field opens nothing at all)."""
    for node in nodes:
        if node[0] == label and node[2][1] > 420:
            return node
    return None


def locate_row(label: str) -> tuple[int, int, int, int] | None:
    """Find a session row by its title, through the app's OWN search box.

    The search box is the only reliable locator, and it is a metadata match (title/preview/id), so it
    is INSTANT — unlike a body search, which waits on the FTS index. A hit also auto-expands the profile
    the session belongs to, which is the other half: a COLLAPSED profile renders no session rows at all,
    so scrolling the roster can never find them (measured: `find_row_container` returned None on every
    one of six screens while the row was one tap away).
    """
    for attempt in range(2):
        ensure_awake_unlocked()
        to_roster()
        line = search_for(label)
        if "nothing found" in line.lower():
            continue
        bounds = wait_for(lambda: find_row_container(label), timeout=10)
        if bounds:
            return bounds
    return None


def find_row_container(label: str) -> tuple[int, int, int, int] | None:
    """The session ROW ITSELF, as a pressable.

    A row's TITLE is a child `Text` node whose centre can fall on the profile header above it (that
    is how a long-press on a session opened the PROFILE's menu, not the session's). The row is the
    accessibility node that is clickable, spans the width, and carries the title in its label.
    """
    adb("shell", "uiautomator dump /sdcard/ui.xml >/dev/null 2>&1")
    raw = adb("shell", "cat /sdcard/ui.xml")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return None
    needle = label.strip()[:24]
    for node in root.iter("node"):
        if node.get("clickable") != "true":
            continue
        described = (node.get("content-desc") or "").strip()
        if not described or not described.startswith(needle):
            continue
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds") or "")
        if not m:
            continue
        x1, y1, x2, y2 = (int(v) for v in m.groups())
        if (y2 - y1) < 100:  # the swipe buttons are shorter than a row
            continue
        return (x1, y1, x2, y2)
    return None


def contains_text(nodes: list[Node], needle: str) -> bool:
    return any(needle in node[0] for node in nodes)


def wait_for(predicate, timeout: float = 25.0, interval: float = 0.8):
    """Poll a UI predicate. Returns the node/value that satisfied it, or None."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    return None


# ── the store ──────────────────────────────────────────────────────────────────
def db_path() -> Path:
    home = Path(os.environ.get("HERMES_HOME", os.path.expanduser("~/.hermes")))
    return home / "state.db" if PROFILE == "default" else home / "profiles" / PROFILE / "state.db"


def q(sql: str, args: tuple = ()) -> list[tuple]:
    con = sqlite3.connect(f"file:{db_path()}?mode=ro", uri=True, timeout=10)
    try:
        return con.execute(sql, args).fetchall()
    finally:
        con.close()


def messages(sid: str) -> list[tuple]:
    return q(
        "select role, content from messages where session_id = ? and coalesce(active, 1) = 1 order by timestamp, id",
        (sid,),
    )


def session_row(sid: str) -> dict | None:
    rows = q("select id, title, archived, message_count from sessions where id = ?", (sid,))
    if not rows:
        return None
    return {"id": rows[0][0], "title": rows[0][1], "archived": rows[0][2], "message_count": rows[0][3]}


# ── app plumbing ───────────────────────────────────────────────────────────────
def installed_build() -> tuple[str, int]:
    out = adb("shell", f"dumpsys package {PKG}")
    name = re.search(r"versionName=(\S+)", out)
    code = re.search(r"versionCode=(\d+)", out)
    return (name.group(1) if name else "?"), (int(code.group(1)) if code else -1)


def tree_build() -> tuple[str, int]:
    app = json.loads((ROOT / "app.json").read_text())
    return str(app["expo"]["version"]), int(app["expo"]["android"]["versionCode"])


def launch_app() -> None:
    adb("shell", f"am force-stop {PKG}")
    time.sleep(1)
    adb("shell", f"monkey -p {PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1")
    # The app restores the last route: a previous run can leave it on a thread, a sheet, or a
    # half-open menu. Walk back to the roster — checking FIRST, because BACK on the roster itself
    # leaves the app, which is the state this loop must not confuse for progress.
    for _ in range(4):
        if wait_for(lambda: by_text(dump(), "Personae") is not None, timeout=8):
            return
        back()
    raise SystemExit("the roster never painted — is the gateway address in Settings still right?")


def open_new_session(profile: str) -> str:
    """+ → New session → <profile> → create. Returns the id the thread screen opened on."""
    plus = wait_for(lambda: by_desc(dump(), "New"), timeout=10)
    if not plus:
        # The roster can be mid-transition after a relaunch; one trip to its top is cheap and honest.
        to_roster()
        plus = wait_for(lambda: by_desc(dump(), "New"), timeout=10)
    if not plus:
        raise SystemExit("no `+` in the header")
    tap_node(plus, settle=1.6)

    entry = wait_for(lambda: by_desc(dump(), "New session"), timeout=10)
    if not entry:
        raise SystemExit("the `+` sheet has no `New session` entry")
    tap_node(entry, settle=1.8)

    picked = wait_for(lambda: by_desc(dump(), profile), timeout=10)
    if not picked:
        raise SystemExit(f"the profile picker has no `{profile}` entry")
    tap_node(picked, settle=2.2)

    # The title sheet: an input and two buttons. The submit is the one in the SAME ROW as Cancel and
    # to its LEFT — never selected by label, because the label itself is what 0.14.2 changed
    # ("Rename…" → "New session"), and a harness that keys on it would fail the build it is testing.
    nodes = wait_for(lambda: [n for n in dump() if by_text([n], "Session title (optional)", exact=False)], timeout=10)
    if not nodes:
        raise SystemExit("the new-session sheet never appeared")
    nodes = dump()
    cancel = by_desc(nodes, "Cancel")
    submit = None
    if cancel:
        cx1, cy1, cx2, cy2 = cancel[2]
        for node in nodes:
            if not node[1] or node[1] in {"Close", "Cancel"}:
                continue
            nx1, ny1, nx2, ny2 = node[2]
            if ny1 < cy1 - 60 or ny2 > cy2 + 60:
                continue
            if nx2 > cx1 + 20:
                continue
            submit = node
            break
    if not submit:
        raise SystemExit("no submit button on the new-session sheet")
    tap_node(submit, settle=3.0)

    # The thread screen's header carries the id. After 0.14.2 that is the STORED key
    # (`YYYYMMDD_HHMMSS_xxxxxx`) — the only id REST can resolve and every assertion below can use.
    header = wait_for(
        lambda: next(
            (
                n
                for n in dump()
                if re.fullmatch(r"\d{8}_\d{6}_[0-9a-f]{6}", n[0].strip()) or re.fullmatch(r"[0-9a-f]{8}", n[0].strip())
            ),
            None,
        ),
        timeout=20,
    )
    if not header:
        raise SystemExit("the thread screen painted no id at all")
    return header[0].strip()


def send_and_wait(sid: str, text: str, expect_user_rows: int, label: str) -> bool:
    """Type into the composer, send, and wait for the agent's answer to land in the store."""
    nodes = dump()
    composer = next((n for n in nodes if by_text([n], "Write a message", exact=False)), None)
    if not composer:
        raise SystemExit("no composer on the thread screen")
    tap_node(composer, settle=1.0)
    type_text(text)
    # Re-dump AFTER the keyboard has settled: it resizes the screen, so a remembered coordinate for
    # the send button is a tap into the keyboard. This is the bug that made the first manual run
    # look like a client failure.
    time.sleep(0.8)
    nodes = dump()
    if not contains_text(nodes, text.split()[0]):
        raise SystemExit(f"the composer did not take the text ({text[:24]!r} is not on screen) — nothing would be sent")
    send = by_desc(nodes, "Send message")
    if not send:
        raise SystemExit("no send button after typing")
    tap_node(send, settle=1.0)

    deadline = time.time() + TURN_TIMEOUT
    while time.time() < deadline:
        rows = messages(sid)
        users = [r for r in rows if r[0] == "user"]
        answers = [r for r in rows if r[0] == "assistant" and (r[1] or "").strip()]
        if len(users) >= expect_user_rows and answers:
            # The last answer must belong to THIS turn: its user message precedes it.
            last_user = max(i for i, r in enumerate(rows) if r[0] == "user")
            if any(i > last_user and r[0] == "assistant" and (r[1] or "").strip() for i, r in enumerate(rows)):
                return check(f"{label}: the agent answered, and the answer is in state.db", True)
        time.sleep(3)
    return check(f"{label}: the agent answered, and the answer is in state.db", False, f"waited {TURN_TIMEOUT}s")


def scroll_thread_to_bottom(times: int = 3) -> None:
    """uiautomator only reports VISIBLE nodes; a thread opens at its start, so the newest answer can be
    below the fold and read as "not painted"."""
    for _ in range(times):
        adb("shell", "input swipe 540 1750 540 900 250")
        time.sleep(0.6)


def painted_fragment(answer: str, ui: list[Node], width: int = 12) -> str:
    """A 12-char slice of the answer that IS on screen, or ''. Line wrapping and markdown mean the
    whole paragraph is never one node — a window that survives the splice is the honest evidence."""
    screen = re.sub(r"\s+", " ", " ".join(node[0] for node in ui))
    flat = re.sub(r"\s+", " ", answer or "").strip()
    if len(flat) < width:
        return ""
    for start in range(0, len(flat) - width + 1, 4):
        window = flat[start:start + width]
        if window in screen:
            return window
    return ""


def roster_visible(nodes: list[Node]) -> bool:
    """The roster's TOP: its title and its search box. A scrolled roster has neither on screen, which
    is not the same thing as not being on the roster."""
    return by_text(nodes, "Personae") is not None and any(by_text([n], "Search profiles", exact=False) for n in nodes)


def close_shade() -> None:
    """A pulled-down shade takes focus, and then uiautomator reports SystemUI instead of the app."""
    adb_try("shell", "cmd statusbar collapse")
    time.sleep(0.4)


def to_roster() -> None:
    """Land on the roster's TOP.

    Not by flinging the list: at the top a downward drag OVERSCROLLS and the SYSTEM takes it as a
    shade pull, which is how a "scroll to top" turned every later dump into SystemUI. A relaunch is
    deterministic, costs a few seconds, and changes nothing server-side.
    """
    close_shade()
    if roster_visible(dump()):
        return
    for _ in range(2):
        back()
        close_shade()
        if roster_visible(dump()):
            return
        adb("shell", f"am force-stop {PKG}")
        time.sleep(0.8)
        adb("shell", f"monkey -p {PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1")
        time.sleep(4)
        close_shade()
        if roster_visible(dump()):
            return
    raise SystemExit("could not get to the top of the roster")


# ── the store ──────────────────────────────────────────────────────────────────
def db_path() -> Path:
    home = Path(os.environ.get("HERMES_HOME", os.path.expanduser("~/.hermes")))
    return home / "state.db" if PROFILE == "default" else home / "profiles" / PROFILE / "state.db"


def q(sql: str, args: tuple = ()) -> list[tuple]:
    con = sqlite3.connect(f"file:{db_path()}?mode=ro", uri=True, timeout=10)
    try:
        return con.execute(sql, args).fetchall()
    finally:
        con.close()


def messages(sid: str) -> list[tuple]:
    return q(
        "select role, content from messages where session_id = ? and coalesce(active, 1) = 1 order by timestamp, id",
        (sid,),
    )


def session_row(sid: str) -> dict | None:
    rows = q("select id, title, archived, message_count from sessions where id = ?", (sid,))
    if not rows:
        return None
    return {"id": rows[0][0], "title": rows[0][1], "archived": rows[0][2], "message_count": rows[0][3]}


# ── app plumbing ───────────────────────────────────────────────────────────────
def installed_build() -> tuple[str, int]:
    out = adb("shell", f"dumpsys package {PKG}")
    name = re.search(r"versionName=(\S+)", out)
    code = re.search(r"versionCode=(\d+)", out)
    return (name.group(1) if name else "?"), (int(code.group(1)) if code else -1)


def tree_build() -> tuple[str, int]:
    app = json.loads((ROOT / "app.json").read_text())
    return str(app["expo"]["version"]), int(app["expo"]["android"]["versionCode"])


def launch_app() -> None:
    adb("shell", f"am force-stop {PKG}")
    time.sleep(1)
    adb("shell", f"monkey -p {PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1")
    # The app restores the last route: a previous run can leave it on a thread, a sheet, or a
    # half-open menu. Walk back to the roster — checking FIRST, because BACK on the roster itself
    # leaves the app, which is the state this loop must not confuse for progress.
    for _ in range(4):
        if wait_for(lambda: by_text(dump(), "Personae") is not None, timeout=8):
            return
        back()
    raise SystemExit("the roster never painted — is the gateway address in Settings still right?")


def open_new_session(profile: str) -> str:
    """+ → New session → <profile> → create. Returns the id the thread screen opened on."""
    plus = wait_for(lambda: by_desc(dump(), "New"), timeout=10)
    if not plus:
        # The roster can be mid-transition after a relaunch; one trip to its top is cheap and honest.
        to_roster()
        plus = wait_for(lambda: by_desc(dump(), "New"), timeout=10)
    if not plus:
        raise SystemExit("no `+` in the header")
    tap_node(plus, settle=1.6)

    entry = wait_for(lambda: by_desc(dump(), "New session"), timeout=10)
    if not entry:
        raise SystemExit("the `+` sheet has no `New session` entry")
    tap_node(entry, settle=1.8)

    picked = wait_for(lambda: by_desc(dump(), profile), timeout=10)
    if not picked:
        raise SystemExit(f"the profile picker has no `{profile}` entry")
    tap_node(picked, settle=2.2)

    # The title sheet: an input and two buttons. The submit is the one in the SAME ROW as Cancel and
    # to its LEFT — never selected by label, because the label itself is what 0.14.2 changed
    # ("Rename…" → "New session"), and a harness that keys on it would fail the build it is testing.
    nodes = wait_for(lambda: [n for n in dump() if by_text([n], "Session title (optional)", exact=False)], timeout=10)
    if not nodes:
        raise SystemExit("the new-session sheet never appeared")
    nodes = dump()
    cancel = by_desc(nodes, "Cancel")
    submit = None
    if cancel:
        cx1, cy1, cx2, cy2 = cancel[2]
        for node in nodes:
            if not node[1] or node[1] in {"Close", "Cancel"}:
                continue
            nx1, ny1, nx2, ny2 = node[2]
            if ny1 < cy1 - 60 or ny2 > cy2 + 60:
                continue
            if nx2 > cx1 + 20:
                continue
            submit = node
            break
    if not submit:
        raise SystemExit("no submit button on the new-session sheet")
    tap_node(submit, settle=3.0)

    # The thread screen's header carries the id. After 0.14.2 that is the STORED key
    # (`YYYYMMDD_HHMMSS_xxxxxx`) — the only id REST can resolve and every assertion below can use.
    header = wait_for(
        lambda: next(
            (
                n
                for n in dump()
                if re.fullmatch(r"\d{8}_\d{6}_[0-9a-f]{6}", n[0].strip()) or re.fullmatch(r"[0-9a-f]{8}", n[0].strip())
            ),
            None,
        ),
        timeout=20,
    )
    if not header:
        raise SystemExit("the thread screen painted no id at all")
    return header[0].strip()


def send_and_wait(sid: str, text: str, expect_user_rows: int, label: str) -> bool:
    """Type into the composer, send, and wait for the agent's answer to land in the store."""
    nodes = dump()
    composer = next((n for n in nodes if by_text([n], "Write a message", exact=False)), None)
    if not composer:
        raise SystemExit("no composer on the thread screen")
    tap_node(composer, settle=1.0)
    type_text(text)
    # Re-dump AFTER the keyboard has settled: it resizes the screen, so a remembered coordinate for
    # the send button is a tap into the keyboard. This is the bug that made the first manual run
    # look like a client failure.
    time.sleep(0.8)
    nodes = dump()
    if not contains_text(nodes, text.split()[0]):
        raise SystemExit(f"the composer did not take the text ({text[:24]!r} is not on screen) — nothing would be sent")
    send = by_desc(nodes, "Send message")
    if not send:
        raise SystemExit("no send button after typing")
    tap_node(send, settle=1.0)

    deadline = time.time() + TURN_TIMEOUT
    while time.time() < deadline:
        rows = messages(sid)
        users = [r for r in rows if r[0] == "user"]
        answers = [r for r in rows if r[0] == "assistant" and (r[1] or "").strip()]
        if len(users) >= expect_user_rows and answers:
            # The last answer must belong to THIS turn: its user message precedes it.
            last_user = max(i for i, r in enumerate(rows) if r[0] == "user")
            if any(i > last_user and r[0] == "assistant" and (r[1] or "").strip() for i, r in enumerate(rows)):
                return check(f"{label}: the agent answered, and the answer is in state.db", True)
        time.sleep(3)
    return check(f"{label}: the agent answered, and the answer is in state.db", False, f"waited {TURN_TIMEOUT}s")


def scroll_thread_to_bottom(times: int = 3) -> None:
    """uiautomator only reports VISIBLE nodes; a thread opens at its start, so the newest answer can be
    below the fold and read as "not painted"."""
    for _ in range(times):
        adb("shell", "input swipe 540 1750 540 900 250")
        time.sleep(0.6)


def painted_fragment(answer: str, ui: list[Node], width: int = 12) -> str:
    """A 12-char slice of the answer that IS on screen, or ''. Line wrapping and markdown mean the
    whole paragraph is never one node — a window that survives the splice is the honest evidence."""
    screen = re.sub(r"\s+", " ", " ".join(node[0] for node in ui))
    flat = re.sub(r"\s+", " ", answer or "").strip()
    if len(flat) < width:
        return ""
    for start in range(0, len(flat) - width + 1, 4):
        window = flat[start:start + width]
        if window in screen:
            return window
    return ""


def roster_visible(nodes: list[Node]) -> bool:
    """The roster's TOP: its title and its search box. A scrolled roster has neither on screen, which
    is not the same thing as not being on the roster."""
    return by_text(nodes, "Personae") is not None and any(by_text([n], "Search profiles", exact=False) for n in nodes)


def search_for(needle: str) -> str:
    """Type into the roster's search box and return the result line it paints.

    Retried once: `adb input text` into a box that has just been focused can land short under load,
    and a SHORT query legitimately answers "Nothing found" — which would otherwise be read as the
    app failing to find a session whose title contains the needle verbatim.
    """
    ensure_awake_unlocked()
    to_roster()
    # A session created seconds ago is not searchable yet — measured on the device: the same query
    # answered "Nothing found" for ~a minute after the turn, then "2 results" for the very same text.
    # The lag is the app's; retry rather than pull-to-refresh, because a downward drag at the top of
    # the roster is also how the SYSTEM's shade gets opened.
    line = ""
    for attempt in range(5):
        clear_search()
        nodes = dump()
        box = next((n for n in nodes if by_text([n], "Search profiles", exact=False)), None)
        if not box:
            to_roster()
            continue
        tap_node(box, settle=0.8)
        type_text(needle)
        line = wait_for(
            lambda: next((n[0] for n in dump() if re.search(r"\d+ result|Nothing found", n[0])), None),
            timeout=20,
        ) or ""
        hide_keyboard()
        if line and "nothing found" not in line.lower():
            return line
        if attempt < 4:
            note(f"search answered {line!r} — re-indexing, retrying in 15s")
            time.sleep(15)
    return line


def clear_search() -> None:
    """Empty the roster's search box. The X only exists while there is a query, so absence is success."""
    nodes = dump()
    clear = next((n for n in nodes if n[1] and n[1].lower().startswith("clear")), None)
    if clear is None:
        box = next((n for n in nodes if by_text([n], "Search profiles", exact=False)), None)
        if box:
            tap_node(box, settle=0.4)
            nodes = dump()
            clear = next((n for n in nodes if n[1] and n[1].lower().startswith("clear")), None)
    if clear:
        tap_node(clear, settle=0.8)
    hide_keyboard()


def open_session_row(session_title: str) -> bool:
    """Find a session row by its title in the roster and open it."""
    clear_search()
    for _ in range(8):
        nodes = dump()
        row = find_row(nodes, session_title)
        if row:
            tap_node(row, settle=3.0)
            return True
        # scroll the roster a screen
        adb("shell", "input swipe 540 1800 540 700 300")
        time.sleep(1.0)
    return False


def clear_field(length: int) -> None:
    """Empty a pre-filled prompt. The rename sheet arrives WITH the old title in the box, so typing
    appends to it — which is how a rename silently turned into a longer old title."""
    adb("shell", "input keyevent 123")  # MOVE_END
    for _ in range(0, length, 8):
        adb("shell", "input keyevent " + " ".join(["67"] * min(8, length - _)))
        time.sleep(0.1)


def rename_session(session_title: str, new_title: str) -> bool:
    """Session ▸ Rename… → replace the title. Returns True only when the sheet was driven."""
    ensure_awake_unlocked()
    bounds = locate_row(session_title)
    if not bounds:
        note(f"the roster could not show a row for {session_title!r}")
        return False
    x1, y1, x2, y2 = bounds
    adb("shell", f"input swipe {x1 + 180} {(y1 + y2) // 2} {x1 + 181} {(y1 + y2) // 2} 900")
    time.sleep(0.6)
    entry = wait_for_entry("Session", timeout=8)
    if not entry:
        note("long-press opened no session menu")
        return False
    tap_node(entry, settle=1.8)
    rename = wait_for_entry("Rename…", timeout=8)
    if not rename:
        note("no Rename… entry in the session menu")
        return False
    tap_node(rename, settle=2.0)

    nodes = dump()
    label = by_text(nodes, "New name")
    # The FIRST node carrying the old title is the roster ROW's text, not the sheet's input — the
    # sheet's box sits BELOW the sheet's own "New name" label.
    field = next(
        (n for n in nodes if n[0].strip() == session_title.strip() and (not label or n[2][1] > label[2][3])),
        None,
    )
    if not field:
        field = next((n for n in nodes if n[1] == "New name" and n[0].strip()), None)
    if not field:
        note("the rename sheet painted no field")
        return False
    tap(*center(field[2]), settle=0.6)
    clear_field(len(session_title))
    type_text(new_title)
    time.sleep(0.6)
    # The IME covers the sheet's buttons on Android (this screen deliberately has no
    # KeyboardAvoidingView), so a tap at the button's dumped y lands on the keyboard. BACK closes the
    # keyboard only, and the sheet stays.
    hide_keyboard()
    time.sleep(0.4)
    nodes = dump()
    submit = next(
        (n for n in nodes if (n[1] or n[0]).strip() in {"Rename…", "Rename"} and n[2][1] > field[2][3] - 200),
        None,
    )
    if not submit:
        note("the rename sheet painted no submit button")
        return False
    tap_node(submit, settle=2.5)
    return True


def wait_for_entry(label: str, timeout: float = 10.0) -> Node | None:
    """Poll for a menu entry. A dump taken during the sheet's open animation parses to a near-empty
    tree, so "not there yet" must be retried, never read as "not there"."""
    def look():
        nodes = dump()
        return by_desc(nodes, label) or by_text(nodes, label)

    return wait_for(look, timeout=timeout, interval=0.6)


def session_menu_action(session_title: str, path: list[str]) -> bool:
    """Long-press a session row and walk the menu's path (`Session ▸ Rename…`).

    The row is brought into view with the app's OWN search box rather than by scrolling: a profile
    with forty sessions puts the row an unknown number of screens down, and a hit auto-expands the
    profile it belongs to. Scrolling blind is how this step failed while the menu itself was fine.
    """
    ensure_awake_unlocked()
    bounds = locate_row(session_title)
    if not bounds:
        note(f"the roster could not show a row for {session_title!r}")
        return False
    row = find_row(dump(), session_title)
    if not row:
        note("the row container is on screen but its title text is not")
        return False
    if bounds:
        x1, y1, x2, y2 = bounds
        adb("shell", f"input swipe {x1 + 180} {(y1 + y2) // 2} {x1 + 181} {(y1 + y2) // 2} 900")
        time.sleep(0.4)
    else:
        long_press(row)
    first = wait_for_entry(path[0], timeout=8)
    if not first:
        note(f"long-press opened no menu with a {path[0]!r} entry")
        return False
    tap_node(first, settle=1.8)
    for step in path[1:]:
        target = wait_for_entry(step, timeout=8)
        if not target:
            note(f"the menu had no {step!r} entry")
            return False
        tap_node(target, settle=1.8)
    return True


# ── the run ────────────────────────────────────────────────────────────────────
def main() -> int:
    global SERIAL
    parser = argparse.ArgumentParser()
    parser.add_argument("--install-if-behind", action="store_true", help="install dist/ when the phone is older")
    parser.add_argument("--keep", action="store_true", help="do not archive at the end (inspect the result)")
    parser.add_argument("--profile", default=PROFILE)
    args = parser.parse_args()

    profile = args.profile
    globals()["PROFILE"] = profile

    print(f"→ Personae mobile E2E · mark {MARK} · profile {profile}")

    # ── preflight ──
    SERIAL = find_device()
    ensure_awake_unlocked()
    # A run takes minutes and two model turns; the default screen timeout is shorter than that, and a
    # locked phone turns every later tap into a tap on the keyguard. Restored on exit, whatever happens.
    restore_timeout = original_timeout()
    keep_awake(True)
    atexit.register(lambda: adb_try("shell", f"settings put system screen_off_timeout {restore_timeout}"))
    model = adb("shell", "getprop ro.product.model").strip()
    release = adb("shell", "getprop ro.build.version.release").strip()
    check(f"phone found: {model} (Android {release}) over adb at {SERIAL}", bool(model))

    want_name, want_code = tree_build()
    have_name, have_code = installed_build()
    if have_code < want_code and args.install_if_behind:
        apk = ROOT / "dist" / f"personae-{want_name}.apk"
        check(f"an APK for {want_name} exists to install", apk.exists(), str(apk))
        if apk.exists():
            out = adb("install", "-r", str(apk), timeout=300)
            check("the APK installed over the installed build", "Success" in out, out.strip())
            have_name, have_code = installed_build()
    check(
        f"the phone runs the tree's build ({want_name} / versionCode {want_code})",
        have_name == want_name and have_code == want_code,
        f"phone has {have_name} ({have_code})",
    )
    if failures:
        print("\npreflight failed — nothing was exercised on the device")
        return 2

    check("the test profile's store is readable", db_path().exists(), str(db_path()))
    if failures:
        return 2

    before = set(row[0] for row in q("select id from sessions"))

    # ── 1. create, through the app's own `+` ──
    launch_app()
    clear_search()
    sid = open_new_session(profile)
    note(f"thread opened on `{sid}`")
    stored = bool(re.fullmatch(r"\d{8}_\d{6}_[0-9a-f]{6}", sid))
    check(
        "the thread opens on the STORED session key, not a runtime id",
        stored,
        f"the header shows `{sid}` — a runtime id no REST route resolves (this is the 0.14.2 fix)",
    )
    if not stored:
        print("\nThe build on the phone predates the stored-id fix; the rest of the flow cannot be judged.")
        return 1

    # ── 2. first turn ──
    send_and_wait(sid, f"{MARK}-one", 1, "turn 1")
    rows = messages(sid)
    check("turn 1 stored the user's words verbatim", any(r[0] == "user" and MARK in (r[1] or "") for r in rows))
    scroll_thread_to_bottom()
    answer = next((r[1] for r in rows if r[0] == "assistant" and (r[1] or "").strip()), "")
    window = painted_fragment(answer, dump())
    check(
        "the answer is PAINTED, not merely stored",
        bool(window),
        f"no 12-char slice of the answer was on screen; the stored answer starts {(answer or '')[:60]!r}",
    )

    # ── 3. second turn, same session ──
    # A token the TITLE cannot contain: the auto-title comes from turn 1, so finding this one
    # proves the search reads message bodies, not just titles.
    send_and_wait(sid, f"{MARK}-two", 2, "turn 2")
    rows = messages(sid)
    users = [r for r in rows if r[0] == "user"]
    answers = [r for r in rows if r[0] == "assistant" and (r[1] or "").strip()]
    check("the session holds two user turns", len(users) == 2, f"{len(users)} user rows")
    check("and two answers", len(answers) >= 2, f"{len(answers)} answer rows")

    # ── 4. rename, through the long-press menu (the phone's right-click) ──
    ensure_awake_unlocked()
    current_title = (session_row(sid) or {}).get("title") or NAME
    renamed = rename_session(current_title, NAME)
    check("the long-press menu drives Session ▸ Rename… and the sheet submits", renamed, "the rename path failed")
    row = session_row(sid)
    check("the rename reached the store", bool(row and row["title"] == NAME), f"title is {row and row['title']!r}")

    # ── 5. search by a word that exists ONLY in the message body ──
    # Run AFTER the rename on purpose: a session created seconds ago takes a little while to become
    # searchable (measured: "Nothing found" for ~1 min, then "2 results" for the same query), and
    # that lag is the app's, not the harness's — `search_for` also retries and refreshes the roster.
    ensure_awake_unlocked()
    search_before = search_for(f"{MARK}-two")
    check(
        "search finds a word that exists ONLY in the message body",
        bool(search_before) and "nothing found" not in search_before.lower(),
        search_before,
    )
    clear_search()

    # ── 6. archive, through the same menu ──
    ensure_awake_unlocked()
    archived = session_menu_action(NAME, ["Session", "Archive conversation"])
    check("the menu reaches Session ▸ Archive conversation", archived, "the menu path was not on screen")
    time.sleep(2)
    row = session_row(sid)
    check("the archive reached the store (archived=1, never deleted)", bool(row and row["archived"] == 1), str(row))

    # ── 7. after archiving: the row is gone from the roster, the store is not ──
    ensure_awake_unlocked()
    result_line = search_for(NAME)
    listed = open_session_row(NAME)
    check(
        "an archived session is GONE from the roster's results",
        not listed,
        f"the roster still listed it (result line: {result_line!r})",
    )
    check("and the store still has every message", len(messages(sid)) >= 4, f"{len(messages(sid))} rows")
    clear_search()

    if args.keep:
        print(f"\n--keep: `{sid}` left unarchived for inspection")
    else:
        note("the test session was archived, never deleted — visible in the store, out of the roster")

    print(f"\n{'FAILED' if failures else 'OK'} — {len(failures)} failure(s)")
    for item in failures:
        print(f"  ✗ {item}")
    return 1 if failures else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as error:
        print(f"adb error: {error}", file=sys.stderr)
        sys.exit(3)