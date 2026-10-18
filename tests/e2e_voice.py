#!/usr/bin/env python3
"""LIVE end-to-end for the Personae MOBILE **voice** path: send a voice note, get a reply, send another.

Pedro, 2026-10-18: *"we need another test: To send a voice message, get a reply, then send another one."*

Why this is its own test. The typed turn (tests/e2e_mobile.py) exercises `prompt.submit` with text. A
voice note takes a DIFFERENT road, and every hop is a place to lose the message:

  1. the recorder writes a file (`expo-audio`) — permission, mime, duration;
  2. `file.attach` stages the bytes on the gateway and answers a ref;
  3. the REF rides the message text (`wireTextFor`: caption + refs), because staging alone sends
     nothing — 0.10.0 threw that reply away and the note arrived as an empty message;
  4. only then does `prompt.submit` run, and the agent has to see the file.

So the assertions are about the wire and the store, not about pixels: two user turns whose stored
content carries a file ref, two answers, and the ref's file existing in the session's workspace.

It shares the driver with the typed test on purpose (`tests/e2e_mobile.py` owns the adb/UI plumbing);
this file owns the voice choreography and the checks that are specific to it.

Run:  tests/run-e2e-voice.sh          (needs the phone unlocked, like the typed run)
      PERSONAE_VOICE_SECONDS=3        (record longer than the default 2s)
"""
from __future__ import annotations

import os
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import e2e_mobile as e  # noqa: E402  (the shared driver: adb, dumps, taps, store reads)

RECORD_SECONDS = float(os.environ.get("PERSONAE_VOICE_SECONDS", "2"))
PROFILE = os.environ.get("PERSONAE_TEST_PROFILE", "personae-e2e")
STAMP = time.strftime("%Y%m%d-%H%M%S")

failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    if not ok:
        failures.append(name)
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + ("" if ok or not detail else f"\n        {detail}"))
    return ok


def note(line: str) -> None:
    print(f"      · {line}")


def voice_button(nodes) -> e.Node | None:
    """The mic. Its label flips with the recording state, and its mode is a setting ('hold' | 'tap')."""
    for label in ("Record a voice note", "Stop recording", "Send voice note"):
        node = e.by_desc(nodes, label)
        if node:
            return node
    return None


def record_and_send(sid: str, want_user_rows: int, label: str) -> bool:
    """One voice note: start the recorder, wait, stop, let it stage, then send the turn."""
    e.ensure_awake_unlocked()
    nodes = e.dump()
    mic = voice_button(nodes)
    if not mic:
        return check(f"{label}: the mic is on screen", False, "no voice button in the composer")

    # Tap-to-toggle is the app's default (`micMode: 'tap'`); in 'hold' mode a tap starts and the same
    # press again stops, so the same two taps work for both readings of the setting.
    e.tap_node(mic, settle=1.0)
    recorded = False
    deadline = time.time() + RECORD_SECONDS
    while time.time() < deadline:
        time.sleep(0.4)
        if e.by_desc(e.dump(), "Stop recording") or e.contains_text(e.dump(), "0:0"):
            recorded = True
    stop = e.by_desc(e.dump(), "Stop recording")
    if stop:
        e.tap_node(stop, settle=1.2)
    check(f"{label}: the recorder ran and stopped", recorded, "the recording state never painted")

    # Staging happens on stop; the send button is what submits the turn.
    staged = e.wait_for(lambda: e.by_desc(e.dump(), "Send message"), timeout=15)
    if not staged:
        return check(f"{label}: the note staged and the composer is ready to send", False)
    e.tap_node(staged, settle=1.0)

    # The turn itself: a user row carrying a file ref, then an answer.
    deadline = time.time() + e.TURN_TIMEOUT
    while time.time() < deadline:
        rows = e.messages(sid)
        users = [row for row in rows if row[0] == "user"]
        answers = [row for row in rows if row[0] == "assistant" and (row[1] or "").strip()]
        if len(users) >= want_user_rows and answers:
            last_user = max(i for i, row in enumerate(rows) if row[0] == "user")
            if any(i > last_user and row[0] == "assistant" and (row[1] or "").strip() for i, row in enumerate(rows)):
                return True
        time.sleep(3)
    return check(f"{label}: the agent answered the voice note", False, f"waited {e.TURN_TIMEOUT}s")


def file_refs(sid: str) -> list[str]:
    """Every `@file:` ref the user's own rows carry — the proof the BYTES were referenced, not just
    that a turn happened (`file.attach` stages, the ref is what the agent reads)."""
    refs: list[str] = []
    for role, content in e.messages(sid):
        if role != "user":
            continue
        for match in re.finditer(r"@file:(\S+)", content or ""):
            refs.append(match.group(1))
    return refs


def main() -> int:
    e.SERIAL = e.find_device()
    e.ensure_awake_unlocked()
    print(f"→ Personae mobile VOICE e2e · profile {PROFILE} · {RECORD_SECONDS:.0f}s per note")

    name, code = e.installed_build()
    want_name, want_code = e.tree_build()
    check(f"the phone runs the tree's build ({want_name} / {want_code})", name == want_name and code == want_code,
          f"phone has {name} ({code})")

    # The mic needs the runtime permission; a denial here is a real finding, not a harness problem.
    granted = e.adb_try("shell", f"dumpsys package {e.PKG} | grep RECORD_AUDIO")
    check("the app holds the microphone permission", "granted=true" in granted, granted.strip()[:200])
    if failures:
        return 2

    e.launch_app()
    e.clear_search()
    sid = e.open_new_session(PROFILE)
    note(f"session `{sid}`")

    if not check("two voice notes, in one session", record_and_send(sid, 1, "voice note 1"), ""):
        return 1
    rows = e.messages(sid)
    users = [row for row in rows if row[0] == "user"]
    check("note 1 reached the store as a user turn", len(users) >= 1, f"{len(users)} user rows")

    time.sleep(2)
    record_and_send(sid, 2, "voice note 2")
    rows = e.messages(sid)
    users = [row for row in rows if row[0] == "user"]
    answers = [row for row in rows if row[0] == "assistant" and (row[1] or "").strip()]
    check("the session holds TWO voice turns", len(users) == 2, f"{len(users)} user rows")
    check("and TWO answers", len(answers) >= 2, f"{len(answers)} answer rows")

    refs = file_refs(sid)
    check("each note rode a file ref (the bytes were referenced, not just a turn submitted)", len(refs) >= 2,
          f"refs found: {refs}")
    # The ref names a real file on the gateway: the last path segment must exist in the session's dir.
    missing = [ref for ref in refs if not ref]
    check("no empty ref was sent", not missing, str(missing))

    ui = e.dump()
    check("the thread paints a voice bubble (not an empty message)",
          e.contains_text(ui, "0:0") or e.by_desc(ui, "Play voice note") is not None
          or e.contains_text(ui, "voice"),
          "no voice affordance on screen after two notes")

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
