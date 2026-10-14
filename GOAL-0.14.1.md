# GOAL-0.14.1.md — the phone stops filing sessions under the wrong profile

**Binding contract.** Read this file whole before touching anything. Every claim in §2 was verified
against source on 2026-10-14 — treat those file:line pairs as facts and re-verify them before you
change them. Where this file and the repo disagree on a FACT, this file wins; where it disagrees
with `DESIGN-0.13.0.md` on a DECISION, **stop and report** rather than improvise.
`DESIGN-0.13.0.md` plus the 0.14.0 record (`PROGRESS.md`, commit 4386710) remain the standing
authority for everything this brief does not name.

**the user, 2026-10-14, verbatim:**
> "forget the plug-in, let's focus on the android app - I just want to fix it, no need to migrate
> retroactively. It just needs to work from this point on.. - send it to cora"

> "On the android app, i clicked the plus button, new session, chose host as the profile to open it
> under, and when i checked the conversation list, it was under crabby."

---

## §0 What ships

- **One release:** `0.14.1` / `versionCode 18`, the same release key. One build. One APK.
- **One workstream (W1).** One rule, one writer. Revertable alone by construction.
- **No new dependency.** No new RPC, no protocol change, no new store, no new file format.
- Predecessor: **0.14.0** — `dist/personae-0.14.0.apk`, versionCode 17, same key. 0.14.0's three
  workstreams are DONE and are not yours to re-open. 0.14.1 adds exactly one thing.

---

## §1 The defect

A new session created from the Android app lands in the wrong profile's store — **whatever profile
the user picked**. the user picked `host`; the session was created in `default` (= the face the app
calls **Crabby**), and the conversation list showed it there. It is not a display bug: the row is
*in* the wrong store, so every surface (app, plugin, desktop) correctly shows it under Crabby.

**Store evidence** (`~/.hermes/state.db`, the `default` store), his repro's own row:

```
id=20261014_205859_d1942a   title="What's wrong with Plex?"   profile_name=default
user_id=personae-mobile:personae-mobile   created_source=desktop   parent_session_id=20261014_183646_bebcc8
```

**Scope of the damage:** 47 sessions carry that same client identity (`user_id` prefixed
`personae-mobile`) and **every single one is in `default`** — including "Testing voice", "Analyze
uploaded image file", and ~40 untitled drafts going back to 2026-10-13. This has never worked from
the phone; it is total, not intermittent.

---

## §2 Root cause — verified against source, 2026-10-14

The profile is known at every step until the last one, where it is dropped:

```
app/index.tsx:1201        roster.createSession(pendingProfile.current, value)      ← profile known ✓
src/roster/useRoster.ts:509  backend.createSession(title, name)                     ← still passed ✓
src/api/backend.ts:823    async createSession(title) {                             ← PARAM DROPPED ✗
                            live.rpc('session.create', title.trim() ? { title: title.trim() } : {})
tui_gateway/methods_session.py:334   profile := (params.get("profile") or "").strip() or None
```

- `src/api/backend.ts:136` — the interface already declares `createSession(title: string, profile?: string)`.
  The **dashboard** implementation (`:823`) omits the parameter and never puts `profile` on the wire.
- `src/api/backend.ts:1342` — the **legacy** implementation *does* honour it (`api.createSession(title, profile)`,
  `src/api/client.ts:249-258`, which posts to `/api/sessions?profile=…`). Two implementations, one drops it.
- The gateway uses the profile when given one: `_create_session` calls
  `_profile_home(profile := (params.get("profile") or "").strip() or None)` (`methods_session.py:334`,
  whose own comment says the profile is "stored so the build and every turn re-bind HERMES_HOME").
  Absent → `None` → the session is built in the gateway's **launch** profile = `default`.
- The reply already names the profile it used: `"profile_name": _response_profile_name(profile)`
  (`methods_session.py:373` for the fresh-create path, `:481` for the idempotent-retry path), where
  `_response_profile_name` (`tui_gateway/server.py:545-555`) returns the requested real profile's
  canonical name, else the launch profile's name.

**The gateway is correct. The phone is the only thing broken. Fix it on the phone.**

---

## §3 The fix — binding rules

**R1 — one writer.** The profile goes on the wire from the one place the app creates a session.
`createSession`'s dashboard implementation takes the profile and sends it in the `session.create`
params (omit the key only when the caller passed no profile — never send `profile: ""`).

**R2 — one shape, both implementations.** Every implementation of the interface must carry the
profile it was handed. The legacy path already does; do not restructure it. No implementation may
accept a profile and silently drop it — that is this defect, and leaving a second impl that behaves
that way leaves the landmine armed.

**R3 — read back the gateway's own answer; never silent, never fatal.** The created session this
function returns must carry the profile the **gateway reported** (`profile_name` from the reply), not
the one the app asked for. If the reported profile disagrees with the profile the session will be
filed under, that is a visible notice naming both — the same non-swallowing channel
`useRoster.ts:513` already uses (`setNotice(normalizeError(error).message)`) — **not** a thrown error.
A create that succeeded must never be reported as failed: a spurious throw here would take the whole
"+ new session" control down, which is worse than the defect. Positive control required (§4).

**R4 — no scope growth.** No new dependency. No new RPC. No protocol or wire-format change. Do not
touch the plugin (`~/Projects/hermes-desktop-plugins/personae/`) — the user's words: *"forget the
plug-in"*. Do not touch `~/.hermes/hermes-agent` (the gateway).

**R5 — nothing is migrated retroactively.** The 47 mis-filed rows stay exactly where they are. Do
not move, rewrite, re-key, delete or "repair" a single existing session row or store, on any host.
Forward-fix only: *"no need to migrate retroactively. It just needs to work from this point on."*
This run must not write to any session store **except** through the app's own create path under
test.

---

## §4 Acceptance — it must FAIL against today's tree

The suite is one runner: `npm test` → `tsx tests/run.ts` (8506 lines). Baseline to protect:
**324/324 passed, 0 failed** (0.14.0's count; it was 316 before that). `tsc --noEmit` rc 0.
New checks go beside the existing ones; do not renumber or rename an existing check to make room.

**The reason this defect was invisible for 47 sessions is the mock:**
`mock/dashboard.mjs:407-416` answers `session.create` with `{session_id, title}` and **ignores
`params.profile` entirely** — so no test could ever see the profile leave or fail to leave. The mock
must be taught the real contract: record every `session.create`'s params, and echo the profile back
as `profile_name` the way `_response_profile_name` does (`params.profile || 'default'`).

**Required checks:**

1. **Payload (the defect).** `backend.createSession('Nova conversa', 'host')` → the recorded
   `session.create` params must contain `profile: 'host'`. **This check must FAIL on today's tree**
   (today the payload is `{title}` — no `profile` key at all). Prove that by running it against the
   unfixed tree, or by `git stash`ing the fix; a green check on the unfixed tree means the check is
   testing nothing — say so and fix the check.
2. **Read-back (R3).** A mock whose create answers `profile_name: 'default'` for a `'host'`
   request → the app surfaces the mismatch (a notice naming both), and the create is **not** reported
   as failed.
3. **Positive control (R3's trap — do not skip this).** A correct create must produce **no** notice.
   The launch profile is the trap: the app's roster row for Crabby may key it by a name the server
   resolves to `default` (`_canonical_profile_request` → `default` for a display alias, per
   `server.py:540-555`). Whatever comparison you write must not fire on that legitimate case. If it
   cannot be made safe for both a non-launch profile (`host`) and the launch profile, the read-back
   degrades to a recorded diagnostic that is visible in the verify log and never blocks the create.

**Wire evidence** (mirrors 0.14.0's `logs/wire-0.14.0.txt`, which is the shape to follow): write
`logs/wire-0.14.1.txt` showing the **raw** `session.create` frame with `profile` in its params, the
reply's `profile_name`, and the mismatch branch firing and not firing. Raw frames, not prose.

---

## §6 Diagnosis obligations — REPORT ONLY, no fix

Do not fix these in 0.14.1. Write what you find into the verify log and `PROGRESS.md`.

**(a) The lineage.** The Plex row carries `parent_session_id=20261014_183646_bebcc8`, itself parented
onto `20261014_183626_69fce2` — created 20 seconds apart, on plain new sessions. The gateway only
sets that from a client-supplied `parent_session_id` or the branch/seed paths
(`methods_session.py:380`, `_persist_branch :235-255`, `session.branch_stored`). The app **never
sends it** — it is read-only in the client (`src/api/client.ts:49`, `src/api/dashboard.ts:104`,
`src/api/backend.ts:322`). Find where it came from. If the cause is not inside the app's own session
path, report that and stop.

**(b) Retried creates mint duplicates.** `methods_session.py:343-350` documents it: a client
retrying a create whose first response was lost gets a fresh session — *"which would leave a
duplicate child"* — unless the caller supplies a stable `idempotency_key` (supported at
`:340-341`, `:355-370`). The app sends none. Determine whether the dashboard path can retry a create
(socket drop → reconnect → re-send). This is a candidate explanation for the ~40 untitled drafts and
may be the same phenomenon as (a). **Report, do not change the wire.**

**(c) Untitled creates send nothing.** `backend.ts:823` builds `title.trim() ? { title } : {}` — an
empty title puts **no params at all** on the wire. Note the consequence in the log.

---

## §7 Version, build, signing lane

- Mirror 0.14.0's bump exactly (commit `6dde548`): `app.json` → `"version": "0.14.1"`,
  `"versionCode": 18`; `package.json` → `"version": "0.14.1"`. **No `versionName` key** — its
  absence is deliberate; do not add one. Do not hand-edit version fields in `android/app/build.gradle`.
- Build in the **documented container lane** (`README.md:52-60`) — never a bare host `gradlew`:

```
docker run --rm --env-file ~/.personae-android/build.env \
  -v "$PWD":/work -v ~/.personae-android/gradle:/root/.gradle \
  -v ~/.personae-android:/signing:ro -w /work/android personae-android:1 \
  bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain'
```

- **The silent-degradation trap:** with `PERSONAE_STORE_FILE`/`PERSONAE_STORE_PASSWORD`/
  `PERSONAE_KEY_ALIAS`/`PERSONAE_KEY_PASSWORD` unset, `android/app/build.gradle:127-133` falls back
  to the **debug key** (one warning line) and ships an APK that cannot install over 0.14.0. The build
  log must show the release signing configuration in use. **If it does not, STOP and report — do not
  ship that APK and do not present it as the deliverable.** Never print a credential value anywhere;
  reference them by name only.
- The APK must install **in place over 0.14.0**: same key, versionCode 18 > 17.

---

## §8 Deliverables

1. `dist/personae-0.14.1.apk` — `versionCode='18'`, `versionName='0.14.1'`, signer SHA-256
   `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26`, plus the file's own sha256.
2. `logs/wire-0.14.1.txt` — §4's raw frames.
3. **`logs/verify-0.14.1.txt` — REQUIRED, and 0.14.0 did not produce the equivalent.** 0.14.0's
   launch record specified `logs/verify-0.14.0.txt` and the repo has no such file (only
   `gradle-0140.log`, `test-0140.log`, `typecheck-0140.log`, `wire-0.14.0.txt`). Do not repeat that.
   The verifier must print, each line PASS / FAIL / MANUAL, ending
   `RESULT: PASS — 0.14.1 verified`:
   - the acceptance checks of §4, including the explicit line stating the payload check **fails on
     the unfixed tree**;
   - `npm test` count (≥324, 0 failed) and `tsc --noEmit` rc;
   - the APK's versionCode / versionName / signer SHA-256 / file sha256, read **from the artifact**;
   - the build-log line showing release signing was in use;
   - the revert measurement (`git revert --no-commit` of W1 alone → green, then restore);
   - the **NOT-verified** list: device runs (`adb devices` empty → every device item prints MANUAL,
     never PASS); anything you could not prove.
4. `PROGRESS.md` — W1's rule in one line, §6's findings, what could not be verified.
5. Commits: one per concern, each message stating its rule (0.14.0's style — e.g. `a5e89f2 0.14.0 W1:
   the second message — the registry is the only discriminator…`). The version bump is its own commit.
   Do not `git add -A`: `git add` the paths you touched, deliberately.

---

## §9 Definition of done

`dist/personae-0.14.1.apk` exists with the right versionCode, versionName and release signer;
`npm test` ≥324 with 0 failed and `tsc` rc 0; the §4 payload check proven to fail on the unfixed
tree and pass on the fixed one; the read-back proven to fire on a mismatch and **not** to fire on the
correct case; `logs/verify-0.14.1.txt` present and ending `RESULT: PASS — 0.14.1 verified` with every
device item marked MANUAL; nothing migrated; no new dependency; nothing outside this brief's fences
touched.

Then **stop and report**. Do not install anything, do not touch a device, do not "clean up" a store.
the user installs the APK and creates a session under `host` — the check that matters is that it lands
in `~/.hermes/profiles/host/state.db` with `profile_name=host`.
