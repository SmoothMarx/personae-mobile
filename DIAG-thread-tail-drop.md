# DIAGNOSIS — the final answer never renders in the thread (2026-11-06)

Pedro: *"I still do not get the response to show up at the end. it's not showing up."*

Not a scroll problem, not an id problem (0.18.1), not a streaming problem. **The last assistant row is
built into the item list as machinery and its prose is thrown away.** The thread ends with a collapsed
`Thinking · NNNN chars` row and no answer under it.

## Proof (read-only, against the live dashboard :9119, 10 newest sessions)

`scripts/drop-probe.ts` fetches each session's real rows and runs the app's own `buildItems`.

| Session | rows | final answer chars | reasoning on that row | answer rendered? |
|---|---|---|---|---|
| max – Inbox Monitor · Nov 05 20:06 | 8 | 968 | 1421 | **NO** |
| Estimate Pharmacy app cost | 10 | 1424 | 3859 | **NO** |
| max – Inbox Monitor · Nov 05 17:03 | 10 | 833 | 772 | **NO** |
| max – Inbox Monitor · Nov 05 14:03 | 22 | 1704 | 1875 | **NO** |
| Plan Hermes Desktop plugin… | 200 | 2497 | 1128 | **NO** |
| Alter line spacing in responses | 200 | 2830 | 613 | **NO** |
| Cahier Plug-in | 200 | 4080 | 2361 | **NO** |
| Digitalstrom | 57 | 4549 | 3320 | **NO** |
| Access Google Doc requiring sign-in | 200 | 1984 | 0 | yes |
| Injusa | 72 | 3918 | 0 | yes |

8 of 10 lost the answer. The two that rendered are the two whose final row carries **no reasoning** —
which is why the bug looks intermittent and why every earlier round missed it.

## Cause — `src/logic/thread.ts`, `buildItems`

```ts
if (isToolMessage(message) || isReasoningMessage(message)) {
  const text = textOf(message);
  if (message.role !== 'tool' && text.trim() && isToolMessage(message)) {   // ← the gate
    ...push a message bubble...
  }
  run.push(message);      // the row, prose and all, joins the reasoning/tools run
  continue;               // …and its prose is never read again
}
```

A finished Hermes answer row carries `reasoning` / `reasoning_content` **alongside** `content`
(keys confirmed on the wire: `reasoning, reasoning_content, reasoning_details, codex_reasoning_items`).
`isReasoningMessage` is therefore true for it, so the row takes the machinery branch. The one branch
that rescues prose from that branch is gated on `isToolMessage` — true only when the row also has calls.
A plain answer with reasoning falls through and only its reasoning survives, as a `reasoning` item.

0.19.0 then made it look worse: that reasoning item is now collapsed by default, so the visible tail of
a finished thread is a one-line "Thinking" summary with nothing beneath it.

## Fix (one function, ordering included)

`src/logic/thread.ts`:

1. **The prose gate widens to the actual question**: inside the machinery branch, a non-`tool` row with
   prose is a bubble, whatever else it carries. Intermittent rows stop disappearing.
2. **Ordering for the reasoning+prose row**: push the row into the run and flush it *before* the bubble
   (its reasoning was written before its answer), so the answer sits under its own Thinking row instead
   of above it. Rows that also carry calls keep today's order — bubble, then the call block.
3. No change to `message` items, visibility switches, or the collapse rule. Reasoning still folds.

## Verification plan

- New checks in `tests/run.ts`: an answer row carrying `reasoning_content` must produce a `message`
  item; its item order must be `[reasoning, message]`; a reasoning-only row must still produce **no**
  bubble; a prose+tool_calls row must still produce exactly one bubble before its tools item. Each
  mutant named; suite 413 → ≥417.
- Re-run `scripts/drop-probe.ts` — all ten sessions must read `RENDERED=true`.
- `npm run typecheck` silent.
- Version bump to **0.19.1 / versionCode 32** across `package.json`, `app.json` (version + versionCode),
  `android/app/build.gradle` (versionCode + versionName), then build
  `dist/personae-0.19.1.apk` and record size + sha256.

## Not yet proven, and it matters

- **Whether 0.19.0 is on the phone.** `dist/personae-0.19.0.apk` was built 2026-10-23 19:41 and the
  commit says 413/413, but `PROGRESS.md` has **no 0.19.0 section** and **no install line**. The last
  recorded install is 0.18.0. So "still" may also mean the phone never got 0.19.0.
- **The phone is unreachable over adb right now**: `10.0.4.17:38015` is listening but answers
  `offline` (asleep, or a stale key after a wireless-debugging toggle). Nothing can be installed until
  it is awake and unlocked, or until the APK is served for a tap-install.

## Files added by this diagnosis (untracked, read-only)

- `scripts/tail-probe.ts` — raw row tail vs built item tail, per session.
- `scripts/drop-probe.ts` — the table above, one line per session.
