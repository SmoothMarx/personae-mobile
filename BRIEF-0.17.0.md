# BRIEF — Personae mobile 0.17.0: session sort, grouping, filters (shared with the pane)

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch any other repo. Another agent
owns the desktop plugin on hq-windows — never edit `~/.hermes/plugins/**` or anything on that host.

## Baseline (verify before you start, and again at the end)

- Repo: `/home/smoothmarx/Projects/personae-mobile`
- Baseline commit: `75b3b45` — "CHECKPOINT 0.16.0 (not a verified release)"
- `npx tsx tests/run.ts` → **380/380 passing**, `npm run typecheck` → silent
- Version on disk: **0.16.0 / versionCode 27** (`package.json`, `app.json`, `android/app/build.gradle`)
- **Do NOT bump the version and do NOT build an APK.** Crabby builds and installs.

If the suite count or the commit does not match, STOP and report — do not build on drift.

## What Pedro asked (his words)

"let's copy the sorting, grouping and filtering options available in the 'sessions' pane, when
right-clicking a session. Apply to both plug-in and android app, and they should sync together. The
grouping and sorting are independent, meaning you can choose any of the grouping options, applicable
to all the sorting options."

## The pane's vocabulary (authoritative — copy it, do not invent)

**Session sort** — `SESSION_SORT_MODES = ['activity', 'manual', 'name', 'messages']`
labels: `activity` → "Last activity", `manual` → "Manual (drag)", `name` → "Name",
`messages` → "Most messages". Shared key **`session-sort-v1`**, shape `{ "<profile>": "<mode>" }`.
Already live in the pane (`%LOCALAPPDATA%\hermes\desktop-plugins\personae\plugin.js`, sync list ~line 1604).

**Session grouping** — `Group ▸` on the session menu: *New session group* · *Move to group ▸*
(including *Ungrouped* + each group). Shared key **`session-groups-v1`** — the phone already syncs and
renders this; do not change its shape.

**Roster filters** — three INDEPENDENT axes, plus hidden:
- `kind`: `all` | `withSessions` | `noSessions`
- `activity`: `all` | `activeNow` | `recentlyActive` | `older`
- `profiles`: `string[]` (empty = every profile)
- `hidden`: `boolean` (show sessions hidden from the pane)
Shared key **`filters-v1`** (NEW — already accepted by the gateway, `ui_state.SHARED_KEYS`), shape:
`{ "kind": "<kind>", "activity": "<activity>", "profiles": ["<profile>", ...], "hidden": false }`

⚠️ **TWO DIFFERENT VOCABULARIES — do not conflate them.**
- PROFILE sort (already implemented, `SortMode` in `src/logic/sections.ts`): `activity | name | sessions | manual`, keyed in `sections-v1.sort`.
- SESSION sort (this brief): `activity | manual | name | messages`, keyed per profile in `session-sort-v1`.
A profile's sessions and the profile row itself sort independently — that is the point of the feature.

## The work — three tiers, one tree

### T1 · Session sort (sync + apply + menu)

1. `src/sync/uiSync.ts`: add `'session-sort-v1'` and `'filters-v1'` to `SYNC_KEYS` (both READ+WRITE —
   they are not in `READ_ONLY_KEYS`). `apropos-v1` must stay read-only.
2. `src/sync/useUiSync.ts`: map both in `sharedFromPrefs` and `applyShared`, through normalisers you
   write (total: a malformed mode or an unknown kind/activity degrades to the default, never throws).
   Persist them in `rosterPrefs` (new store keys beside `APROPOS_STORE_KEY`) so a cold start has them.
3. `src/logic/rosterFeed.ts`: sort each profile's session list by that profile's session mode, and
   apply it BEFORE `sessionGroupBlocks` partitions the list — sorting then partitioning is what makes
   grouping and sorting independent. `messages` = most messages first (the row model already carries a
   count string; if the numeric count is not available, order by it only if you can do so honestly —
   otherwise report that `messages` is degraded rather than faking it).
4. `src/roster/menus.ts` + `app/index.tsx`: a **"Sort sessions ▸"** entry in the SESSION long-press
   menu, the four labels above, current mode ticked, writing per profile.

### T2 · Grouping at session scope

The verbs exist (`sessionGroupActions`: new/file into/remove/rename/delete). Make the session menu
carry the pane's shape: **Group ▸** → *New session group* · *Move to group ▸* (Ungrouped + each group,
current one ticked). No new key: `session-groups-v1` already syncs.

### T3 · Filters (sheet + sync)

A filter surface reachable from the roster (toolbar) and from the session menu, offering the four
axes above with the pane's labels, writing `filters-v1`. Applying them filters PROFILE ROWS:
`profiles` = whitelist when non-empty; `kind` = has/hasn't visible sessions; `activity` = by
`lastActiveMs` (active now ≈ <5 min, recently active ≈ <24 h, older = the rest); `hidden` = include
hidden sessions/profiles. A filter count badge on the entry point, and a "clear" that resets to defaults.

## Rules

- Additive only: a user who sets no filters and no session sort must see exactly what 0.16.0 shows.
- Every new label goes in BOTH `en` and `pt` blocks of `src/i18n.ts` (file has 1,100+ lines — read the
  neighbourhood before adding).
- New checks in `tests/run.ts`, and each must be demonstrably able to fail (say which mutation reddens
  it). Cover: mode normalisation, sort-then-group independence (a manual grouping with an activity sort
  must keep the group boxes and order the sessions inside them), filters round-trip, and a read-only
  key still refusing to be written.
- `npm run typecheck` must be silent; `npx tsx tests/run.ts` must be ≥380 and green.
- Do not commit. Leave the tree dirty and report the file list, the suite count, and anything you
  chose NOT to do (with the reason).

## Report back (this is the deliverable)

1. Files changed, one line each.
2. `npx tsx tests/run.ts` → N/N  and `npm run typecheck` → clean/silent.
3. The exact shared shapes you write for `session-sort-v1` and `filters-v1` (so the pane can be
   checked against them).
4. Anything degraded or deliberately skipped, stated plainly.
