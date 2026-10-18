# GOAL 0.16.0 — the agent can ask you, and you can see what it's doing

**You are the builder for this release.** Read this whole file, then `PROGRESS.md` (last three
version sections) and the head of `tests/run.ts` (how checks are written, `ok N - <claim>` style).
Then implement, verify, record, build. Do not ask for approval mid-run: the release scope below is
already approved by Pedro (2026-10-18, "try to fit this all in the new build. You can go ahead and
build it").

**Baseline:** commit `fe90a3e` — 0.15.2 checkpoint, clean tree, `npx tsx tests/run.ts` = **348/348**.
Nothing in this brief is allowed to break that suite; it grows.

---

## Why this release exists

The phone cannot answer the agent. A `clarify` question issued from the desktop never reaches the
app: `~/.hermes/logs/gui.log` shows

```
tui_gateway.server_requests: server request clarify for <sid> not sent:
  the attached client predates server→client requests (update the Hermes app)
```

because `src/api/dashboard.ts` never sends `client.capabilities {server_requests: true}` and its
frame dispatcher drops every inbound `{id:"srq-…", method:"clarify"}` frame. Fixing that unlocks
clarify **and** approvals; everything else in this release is visibility.

---

## Fences (hard)

1. **`~/.hermes/hermes-agent` is read-only reference.** Never edit it. Every wire shape you need is
   quoted below with `file:line`; re-read it if in doubt, do not "improve" it.
2. **No new npm dependency.** Everything here is reachable with what is already in `package.json`
   (`expo-notifications`, `expo-audio`, RN primitives).
3. **No change to shipped behaviour.** The 348 existing checks keep their names and stay green.
4. **Every new string in both locales** (`en` at `src/i18n.ts:25`, `pt` at `:929`). A key in one and
   not the other is a defect.
5. **Never paint a field the wire does not carry.** No synthetic countdowns, ETAs, total-step counts
   or progress bars. Where the payload is missing something the reference screenshot shows, the card
   omits it and you note it in the record. This rule has already cost this project once.
6. **Wire shapes live in docblocks, not in comments inside handlers.** `src/api/client.ts`'s header
   is the house style: cite the server file and line every shape came from.
7. **APK built from the shipped tip.** An artifact older than the release commit is discarded, not
   renamed (`PROGRESS.md` § "An APK was built from a tree that was not the tip").

---

## W1 — interactive server→client requests (clarify + approval)

This is one change, not two: the capability advertisement and the inbound branch are shared.

### Wire (verified against `~/.hermes/hermes-agent`, 2026-10-18)

Capability — send **once per connection, on open**:

```json
{"jsonrpc":"2.0","id":"pmN","method":"client.capabilities","params":{"server_requests":true}}
```

Answer: `{"server_requests": ["clarify","setup_choose","approval","sudo","secret", …],
"declines_not_shown": true}` — `tui_gateway/methods_voice.py:443-450`, `contracts/liveness.py:29-42`.

Inbound request frame (a **request**, not an event; `id` is `srq-<12hex>`, never one of our `pm<n>`):

```jsonc
{"jsonrpc":"2.0","id":"srq-…","method":"clarify",
 "params":{"session_id":"…",
   "questions":[{"qid":"q0","question":"…","choices":["First (Recommended)","Second"]|null,
                 "multi_select":false}],
   "answers":{"q0":"…"}|null}}          // answers only on a reconnect replay
```

Source: `tui_gateway/contracts/server_requests.py:34-55`, frame built at `server_requests.py:~88`
(`ServerRequest.frame`).

Answer, whole set — a **response frame**: `{"jsonrpc":"2.0","id":"srq-…","result":{"answers":{…}}}`.
Server side: `is_response_frame` / `resolve_response` (`server_requests.py:265-290`) — a frame with
`id` + `result` and **no** `method`. A result with **no** `answers` key = cancel-all.

Answer, one question (editable until the last locks): RPC
`clarify.lock {request_id, question_id, answer}` → `{status:"ok"|"expired", remaining:[qid…]}`
(`contracts/prompt_voice.py:253-274`).

Alternative answer RPC (for a client that lost the frame): `request.answer {id, result}`
(`contracts/prompt_voice.py:277-288`).

Withdrawal: event `request.cancel {id, method, reason}` — tear the card down.

Replay: `session.activate` / `session.resume` / `session.events.since` return `open_requests`
(`server_requests.py:15` docstring) — re-deliver as if just arrived.

### Answer semantics that must be encoded exactly

`tools/clarify_tool.py`:

- `mark_recommended(choices)` (`:19-25`) suffixes the **first** choice with ` (Recommended)` when
  there are ≥2 choices, and is idempotent. `strip_recommended()` (`:28-32`) removes it.
  **The client strips the suffix for display, renders a "Recommended" badge, and sends back the
  clean label** (the server strips again, so a missed strip is survivable but wrong to ship).
- `_clean_answer(raw, multi)` (`:36-47`): single-select answer = plain string; **multi-select answer
  = a JSON array string** (`'["a","b"]'`) or a typed "Other" string. Encode exactly that.
- Skip = `null` for that qid. Free text is legal even when `choices` exist (the promised "Other" row).

### Approval wire

`contracts/server_requests.py` `ApprovalRequestParams`:

```jsonc
{"request_id":"…","command":"rm -rf …","description":"Recursive delete",
 "choices":[…],"allow_session":true,"allow_permanent":null,"smart_denied":null,
 "tool_name":"…","gateway_session_id":"…"}
```

Answer: response frame `{"result":{"choice":"…","all":false}}` or RPC
`approval.respond {choice, all, request_id}` (`contracts/prompt_voice.py:320-330`).
**There is no deadline field** — the reference screenshot's `02:00` countdown is not reproducible.
Omit it. Do not invent one.

### Client changes

1. `src/api/dashboard.ts`
   - `DispatchHandlers` gains `onRequest?(req: {id, method, params})` and `onCancel?(…)`.
   - In `connect()`, after `ready`, send the capability frame once (use `rpc()`; tolerate failure
     with a log line, never throw).
   - `dispatchOne`: before the `pending` lookup, add the third branch —
     `if (typeof frame.method === 'string' && frame.method !== 'event' && id.startsWith('srq-'))`
     → `handlers.onRequest?.({id, method, params})`. This is the branch whose absence made the poll
     vanish; a request frame must never fall through to `pending.get`.
   - New socket methods: `respond(id, result)`, `decline(id, code, message)`, and `lockClarify(...)`
     implemented as `rpc('clarify.lock', …)`.
2. `src/logic/requests.ts` (**new, pure** — no RN imports, no network): frame guards, clarify
   normalisation (`stripRecommended`, split `label — description` on ` — `, cap the split), answer
   encoding per above, `requestReducer` (add / lock / cancel / settle), and ordering by arrival.
   This module is where the tests bite; the screen stays dumb.
3. `src/api/backend.ts`: own the live request state (one map keyed by `srq-` id, cleared on cancel
   and settle), route `onRequest`/`onCancel`, re-deliver `open_requests` from activate/resume, expose
   `pendingRequestFor(sessionId)` and `answerRequest(id, answers)` / `lockQuestion(...)`.
4. UI — **one card system, shared** (Pedro approved this shape): a `RequestCard.tsx` that renders
   both kinds, because they are the same object with different bodies:
   - Sheet/panel pinned above the composer in `app/thread/[id].tsx`.
   - Header: icon + "Hermes asks" / "Approval needed" + `n/m` for clarify batches.
   - Rows: `label` + optional `description` second line; single-select = radio, multi-select = check
     rows; first choice shows the Recommended badge; a free-text row ("Other") is always last and
     focuses the input when tapped.
   - Footer: Skip (clarify, answers `null`) · Answer and continue (primary); for approval:
     Approve (primary) / Deny (secondary) / "Allow for this session" only when `allow_session`.
   - Show `command` in a monospace block for approvals; `description` as the risk line.
   - Long batches scroll; the card never covers the composer.
5. Amber state: a session with an open request is `needs_input` — the roster dot already has that
   colour; make sure the live request also drives it while the thread is open (no polling).

### Acceptance (each check must be provably red on the baseline)

- `ok — client.capabilities {server_requests:true} is sent ONCE per connection, before any request can arrive`
- `ok — an inbound srq- frame reaches onRequest instead of dying in the pending lookup`
- `ok — the answer frame carries the same id, no method, and result.answers`
- `ok — (Recommended) is stripped for display and never appears in the answer`
- `ok — a multi-select answer is a JSON array string; a single-select answer is the plain label`
- `ok — skip sends null for that question; cancel-all sends a result with no answers`
- `ok — request.cancel removes the card; a settled request is never re-delivered`
- `ok — open_requests on session.resume re-renders the still-open question`
- `ok — an approval card shows the command and description, and offers session-allow only when allow_session`
- `ok — an approval answer names the request_id (two pending approvals never settle each other)`

Mock: extend `mock/dashboard.mjs` to speak server requests (capability → request → answer → cancel),
so the suite proves all of the above without a device.

Live harness (`scripts/clarify-harness.ts`, by analogy with `scripts/pair-harness.ts`): device token
from `HERMES_PERSONAE_BEARER`, open `/api/ws`, assert the capability response lists `clarify`, then
prompt the agent to ask one clarifying question, assert the `srq-` frame arrives, answer it, assert
the turn resumes. This is the only proof that the real gateway sends to this client — run it once and
paste the transcript into the record. Never print the token.

---

## W2 — Agents panel

Wire: `subagent.list({session_id}) → {subagents, delegations}`; `subagent.tail({session_id,
subagent_id}) → {available, text, truncated}` (last 16 KiB); `subagent.steer({…, text})`;
`subagent.interrupt({…})`. Contract: `contracts/profiles_vault_complete_foreign_subagents.py:640-700`
and `tui_gateway/AGENTS.md` § Shared subagent snapshots.

- `src/AgentsSheet.tsx`: modal from the thread header. Rows: status dot (running / done / failed),
  task line (2-line clamp), status word, trailing elapsed, chevron.
- Detail: `subagent.tail` text in a monospace scroller + Steer input + Interrupt (destructive, confirm).
- Poll only while the sheet is open (`subagent.list` every 4s), stop on close.
- `last_tool` is the **last started** tool, not a live indicator — label it "last: X", never "now".
- `delegations` is always an empty array on this wire; do not render a section for it.
- Empty state when the session has no children. No new dependency for the modal — the roster sheet
  already has the pattern.

Checks: sheet requests the list for the OPEN session only; a row's label never claims liveness from
`last_tool`; tail is truncated to 16 KiB and never rendered as markdown; steer sends the child's id;
interrupt confirms first; polling stops on close.

## W3 — Activity

A screen (tab in the roster sheet, not a new root route) built from data already polled:
`session.list` rows with `is_active` / `waiting` / `needs_input` / `last_active`, plus
`subagent.list` per **active** session.

- Sections: `RUNNING` (count badge) and `EARLIER TODAY`.
- Running row: title, one line of "what it's doing" (last tool or status), elapsed since
  `last_active`, and — when children exist — expandable worker lines.
- Completed row: title, `Done`, and duration when the row carries it.
- Pure logic in `src/logic/activity.ts`: grouping, elapsed formatting, worker roll-up, the
  "earlier today" boundary (device local midnight), sort (running first, then recency).
- Do not poll `subagent.list` for sessions that are not active; one request per active session per
  tick, tick ≥ 5s, and back off when the socket is closed.

Checks: grouping at the midnight boundary; a waiting session outranks a working one; elapsed never
goes negative; no `subagent.list` call for an inactive session; a closed socket schedules nothing.

## W4 — Model & reasoning sheet

Wire: `model.options → {providers, model, provider}` (`contracts/config_free_tier_control.py:565-573`);
`config.set` for the write; effort ladder `none, minimal, low, medium, high, xhigh, max, ultra`
(`agent/reasoning_effort.py:25`, low→high, `ultra` Hermes-internal).

- `src/ModelSheet.tsx` opened from the agent settings page and from the thread header subtitle.
- Model card → list of providers → models (current one marked). Selection writes via `config.set`
  and shows the server's answer, not an optimistic guess.
- Effort: eight buttons in one grid, current level highlighted, `ultra` flagged "Hermes-internal".
  Respect the model's declared set when `model.options` supplies one (clamp, never send an
  unsupported level).
- Header subtitle: `model · effort`, read from the session row + config, never from local state alone.
- **Fast mode is out of scope**: no wire was found. Do not ship a dead toggle.
- Keep the free-text model field reachable as an "Other / custom" row — teams pin odd slugs.

Checks: the ladder is exactly those 8 names in that order; a level the model does not declare is
clamped to the nearest weaker level (never silently to the strongest); `config.set` is called with
the same key the settings page reads; the subtitle falls back to the model alone when effort is unset.

## W5 — Notification progress (no inline approvals)

`src/notifications.ts`: today one channel, waiting/finished, tap-to-open. Add:

- Progress line in the body: last tool / status ("Running command: docker compose pull" style),
  built from the frames already routed.
- Elapsed time and a Stop action that interrupts the run (`session.interrupt`).
- Open action = deep link to the thread.
- **No inline Approve/Deny in this release.** An approval action fired from a backgrounded app is a
  new state path; it ships only with a device test. The notification says "needs approval" and opens
  the card.

Checks: the body never includes a step count or ETA the wire lacks; Stop is present only while the
run is live; a notification for a settled turn is dismissed rather than rewritten.

## W6 — Images, the only policy allowed

`MessageBody.tsx:20-21` states there is no image policy. This release adds the narrowest one:

- Render `![alt](data:image/<png|jpeg|webp>;base64,…)` inline, capped at **4 MiB decoded**, with a
  fixed max height and `resizeMode="contain"`.
- Everything else — `http(s)`, relative paths, `file:` — keeps drawing its alt text exactly as today.
  No network fetch is added.
- Generated images produced by the `image.generate` RPC come back as `image_data` data URLs
  (`contracts/config_free_tier_control.py:590-605`); when such a result reaches the thread, render it
  with the same component and offer the existing share/save affordance.
- A malformed or oversized data URL degrades to alt text with one log line, never a crash.

Checks: a valid data URL renders; an `https` URL still renders alt text; 4 MiB+ decodes to alt text;
a truncated base64 payload does not throw; markdown parsing is unchanged for all other nodes.

---

## Out of scope, and why (record this verbatim in PROGRESS)

- **Live voice / call mode.** `voice.tts` speaks on the *backend's* speaker and returns only
  `{"status":"speaking"}`; `api_server` declares `audio_api: False, realtime_voice: False`
  (`gateway/platforms/api_server.py:75`). A call UI needs transcribe-upload-audio and
  TTS-returns-audio upstream. Upstream ask, not this release.
- **In-chat voice beyond today's voice note.** Recording → `.m4a` attachment already works
  (`src/logic/voice.ts`); polishing its bar is welcome, inventing a transcript path is not.
- **Fast mode.** No wire found.
- **Approval countdown, step totals, ETAs.** Not in the payloads.

---

## Release checklist (do all of it, in this order)

1. Version: `package.json` **and** `app.json` → `0.16.0`; `app.json` `android.versionCode` **27**.
2. Suite green and grown: every new check named `0.16.0 W<n>: …`, plus a mutant note per check in
   the record (which line, broken, made it red).
3. `typecheck` clean (`npx tsc --noEmit`).
4. Live harness transcript (`scripts/clarify-harness.ts`) committed as evidence.
5. Build the APK from the tip: `cd android && ./gradlew :app:assembleRelease`, copy to
   `dist/personae-0.16.0.apk`, and verify three ways — `unzip -p … assets/app.config` version,
   `aapt2 dump badging` versionName/versionCode, and `app.json` — all agreeing.
6. `PROGRESS.md`: new `## 0.16.0 — …` section, dated, with what was verified, what could not be
   verified (device gestures, notification actions on a real phone), and every deviation from this
   brief named.
7. Commit in coherent steps as you go (W1 protocol + tests first), never one giant commit.

Report at the end: the commit sha, the suite count, the APK path + its three version reads, and the
list of acceptance checks with the mutant that proved each can go red.
