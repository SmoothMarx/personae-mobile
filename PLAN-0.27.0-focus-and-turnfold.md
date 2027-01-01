# PLAN 0.27.0 — Focus mode on the phone + turn-level fold

Date: 2027-01-01. Tree: `~/Projects/Personae/app`, current `0.26.1` (HEAD `1008cac`, clean).
Two asks from Pedro: (A) add focus mode to the Android app; (B) the Nous Android app's way of
compacting reasoning + tool calls — can we match it.

---

## A. Focus mode (phone parity with the desktop pane)

### What the desktop does today (source: `~/Projects/hermes-desktop-plugins/personae/desktop/plugin.js`)
- `FOCUS_KEY = 'personae-focus-v1'`, entries `{profile, sessionId, addedAt, dueAt}`
  (`normalizeFocusEntries` — drops malformed, dedupes on profile+sessionId, fills `dueAt = addedAt + 3d`).
- TTL 3 days; due entries keep drawing with an ask strip: **"In focus N days — remove?"** +
  **Remove** / **Keep 5 more days** (keep sets `dueAt = now + 5d`).
- Toolbar **Target** button, badge = count of due, unanswered entries; pressed = pane draws ONLY the
  flat focus list (most recent activity first, profile face+name on every row). Toggle is
  **window-lifetime** (a relaunch starts on the normal list) — not persisted.
- Session menu: **Add to focus mode / Remove from focus mode** (selection-aware: all focused → remove
  all, otherwise add missing).
- Membership matches the row's **lineage ids** (`id`, `resolved_id`, `_lineage_root_id`,
  `_lineage_ids`) so a compaction that mints a new tip does not drop the row from the list.
- Deleting a session removes its focus entries (`forgetFocus`).
- Store is **device-local** (`persist`), NOT the shared `sections-v1` document. Every other surface's
  focus list is its own.

### What the phone has today
- No focus anything. Session menus: `src/roster/menus.ts` (long-press sheet; apropos, groups, hide…).
- Storage: `src/storage.ts` device-local store (same pattern as labels etc.).
- Identity sets already modelled on rows (`id`/`resolved_id`/lineage) in `src/logic/sessionGroups.ts`
  helpers — reuse, don't invent a second claim function.
- Roster header glyphs `app/index.tsx` (`headerMetrics()` boxes, counted by the suite); Perso header
  `app/perso.tsx`; routes registered in `app/_layout.tsx`.

### Proposed phone shape
1. `src/focus/model.ts` — pure port of the desktop's pure functions with identical semantics:
   `normalizeFocusEntries`, `focusEntryFor` (lineage match), `toggleFocusEntries`,
   `focusPendingCount`, `focusDays`, `removeFocusEntry`, `keepFocusEntry`, `focusListRows`
   (filter loaded feed rows to focused ones, skip hidden, sort by activity desc then profile).
   Constants: `FOCUS_TTL_MS = 3d`, `FOCUS_SNOOZE_MS = 5d`.
2. `src/focus/useFocus.ts` — load/save under device-local key `personae-focus-v1`; watch the roster
   feed the screens already hold (no new wire).
3. **Target entry**: one header glyph on the roster (and on Perso) with a badge = pending count;
   pushes a dedicated `/focus` screen (expo-router) drawing the flat Focus rows. Back returns to
   the previous screen. (Desktop toggles its one pane in place; the phone has two bodies, so a
   route is the equivalent of "only the focus list is on screen".)
4. **Add/Remove**: new item in the session long-press menu (`menus.ts`) — "Add to focus mode" /
   "Remove from focus mode", selection-aware like the desktop.
5. **Expiry ask** drawn under the row inside `/focus`: same wording, Remove / Keep 5 more days.
6. **Delete**: when a session is deleted from the app, prune its entries (same as desktop).
7. i18n: every new string in `en` and `pt`; text-scale styles via `makeStyles(scale)` (suite contracts).

### Open decision (pick one)
- **A1 (recommended): phone-local list**, identical in behaviour to the desktop but its own entries.
  Small, no backend/desktop work, matches the desktop's own "device-local" rule.
- **A2: shared with the desktop** via a new ui-state key (`focus-v1`): phone writes/reads the shared
  document and the desktop plugin must also move off `persist` onto that key. Touches the desktop repo
  too; a cross-release dependency.

---

## B. Turn-level fold — how the Nous Android app does it

Evidence: official APK `ai.nousresearch.hermes.mobile` pulled from the Pixel and decompiled
(`~/.hermes/cache/scratch/nous/`), strings in dex + `resources.arsc`:

- Chat settings switches (decompiled descriptions):
  - **"Collapses tool calls and thinking into one row once Hermes has answered."** (default on)
  - "Shows the tools Hermes uses between messages."
  - "Shows the full reasoning" / "Shows the model's reasoning before it answers, when the model provides it."
- The folded row after an answer: **"Worked for %s"** (`chat_worked_for`; also bare "Worked") joined
  with **" · "** to `%d tool(s)` or `%d message(s)` — e.g. `Worked for 1 min 20 sec · 4 tools`.
  Accessibility label flips `Shows this turn's work` / `Hides this turn's work`.
- Expansion = process details ("Show the process details", "Show the tool details", "Show every tool
  call in this step"); runs are phrased as verbs, not tool names:
  "ran 2 commands", "edited 2 files", "read 3 files", "read 2 webpages", "searched the web 2 times",
  "made 3 tool calls".
- Folding happens **once Hermes has answered**; live work stays visible while running.

### What Personae does today (0.19.0 T2)
- `src/logic/threadCollapse.ts` + `buildItems` in `src/logic/thread.ts`: every contiguous run of
  tool/reasoning rows becomes up to two collapsed cards —
  `N tool calls · execute_code, terminal` and `Thinking · 412 chars` (+ first line of text).
- So a turn with narration between tool runs draws several such cards; reasoning and tools are
  separate rows, per run, always folded by default (also while live).
- Message visibility switches (tools / reasoning) already exist in Settings → Messages.
- Live streaming blocks exist (`live-reasoning`, `live-tools`).

### The delta to "do the same"
1. **Group by TURN, not by run**: one `work` item per assistant turn (from the user message / turn
   start to the answer), containing all its reasoning + tool runs + in-turn narration. Rendered as
   ONE summary card on completion: `Worked for 45 sec · 3 tools` (duration from turn start → final
   answer timestamps; count = tool calls).
2. **Verb summaries** for the tool runs inside the expansion: map tool names to human phrasing
   (terminal/execute_code→"ran N commands", read_file→"read N files", edit/write→"edited N files",
   web_search→"searched the web N times", web_extract→"read N webpages", fallback→"made N tool calls").
   Unknown tools fall back to the current `N tool calls · names` line (never drop a call).
3. **Live vs answered**: keep the current streaming blocks while the turn is live; the turn folds
   once the answer row exists (matches "once Hermes has answered").
4. **Settings**: the existing tools/reasoning visibility switches stay; optional extra switch
   "Collapse each turn's work" (default on) if we want the official's opt-out — otherwise fold is
   simply the behaviour.
5. Pure: extend `buildItems`/`threadCollapse.ts` with a `turnFold` pass; snapshot + toggle state
   stay screen-local; suite checks for grouping, duration, verb mapping, live-not-folded.

---

## Effort / split
- A (focus, phone-local): ~1 release-sized slice: model + hook + `/focus` screen + menu item +
  header glyph + expiry ask + tests + i18n.
- B (turn fold): one focused change to `thread.ts`/`threadCollapse.ts` + render in
  `app/thread/[id].tsx` + tests.
- Suggested: **0.27.0 = A + B together** (one bump, one APK), unless Pedro wants them split
  (0.27.0 focus, 0.28.0 fold).

## Closing question
Approve 0.27.0 with A1 (phone-local focus) + B, or split?
