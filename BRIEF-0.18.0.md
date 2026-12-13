# BRIEF — Personae mobile 0.18.0: manual order arrives, and drafts stop dying with the screen

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch any other repo. Another agent
owns the desktop plugin on hq-windows — never edit `~/.hermes/plugins/**` or anything on that host.

## Baseline (verify first, and again at the end)

- Repo: `/home/smoothmarx/Projects/personae-mobile`
- Baseline commit: `992d8cd` (docs commit on top of the 0.17.0 ship `05dd087`)
- `npx tsx tests/run.ts` → **388/388**, `npm run typecheck` → silent
- Version on disk: **0.17.0 / versionCode 28**. **Do NOT bump the version, do NOT build an APK.**

If the count or commit does not match, STOP and report — do not build on drift.

## T1 — `session-order-v1`: make `Manual (drag)` do something

The pane's drag order lives in the shared key `session-order-v1`, shape `{ "<profile>": ["<sessionId>", …] }`.
The phone never synced it, so its `manual` session-sort mode (shipped in 0.17.0, `src/logic/sessionSort.ts`)
is selectable and honest but inert.

1. Add `'session-order-v1'` to `SYNC_KEYS` in `src/sync/uiSync.ts` as **READ-ONLY** — add it to
   `READ_ONLY_KEYS`. The phone has no session drag, so it must never write this document; adoption only,
   exactly like `apropos-v1`.
2. Map it in `src/sync/useUiSync.ts` (`sharedFromPrefs` + `applyShared`) through a total normaliser:
   profile → array of non-empty string ids; malformed entries drop, never throw. Persist it in
   `rosterPrefs` (new store key beside `APROPOS_STORE_KEY`).
3. `src/logic/rosterFeed.ts` already accepts a per-profile order (cora added the parameter in 0.17.0 —
   find it, it is the `manual` branch). Feed it from the prefs slice for that profile.
4. Test: a stored order reorders sessions inside a group box; an id the order does not name keeps its
   place below the named ones (the pane's rule, which the phone's profile sort already follows); a
   `manual` profile with NO stored order leaves the list untouched; the key never appears in a PUT
   (`buildPut` refuses read-only keys — pin that).

## T2 — Drafts: persist, restore, sync

Today `const [draft, setDraft] = useState('')` (`app/thread/[id].tsx:201`) — the text dies with the
screen. Build the real thing:

1. **Phone store**: per-session draft text, written on change (debounce ~400 ms, flush on blur/unmount),
   read on thread mount, cleared on successful send. Reuse the existing storage module (`src/storage.ts`);
   new key `personae.drafts.v1`. A draft is keyed by the **stored** session id.
2. **Shared key** `drafts-v1` (already accepted by the gateway; `ui_state.SHARED_KEYS` has it). Shape:
   `{ "<sessionId>": { "text": "<string>", "at": <epoch ms> } }`. Add it to `SYNC_KEYS` as READ+WRITE.
   Merge rule: entry-wise; when the same session id exists on both sides, the higher `at` wins. A draft
   cleared to empty is a **tombstone** (removed entry), so emptying the box on one device empties it on
   the other rather than resurrecting stale text.
3. Do not sync partial keystrokes per character — the debounce is both a network and a CPU courtesy.
   Never store a draft for a session id that is not yet persisted (a minted-but-unwritten key): it has
   nothing to key against.
4. Tests: round-trip (write → adopt), `at` decides a conflict in both directions, an empty draft is
   removed not stored as `""`, a read-only key still refuses to be written, and the thread restores a
   draft on mount and clears it on send. State which mutation reddens each new check.

## Rules

- Additive: a user with no saved order and no drafts sees exactly 0.17.0's behaviour.
- Every new user-visible string in BOTH `en` and `pt` blocks of `src/i18n.ts`.
- `npm run typecheck` silent; `npx tsx tests/run.ts` ≥388 and green.
- Do not commit. Leave the tree dirty; report the file list, the suite count, the exact shapes you write,
  and anything you deliberately skipped with the reason.
