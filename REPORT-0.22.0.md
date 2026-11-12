# REPORT — 0.22.0 (hero · Apropos parity · message options)

Baseline at start: `6bfdb92` (0.21.2), version on disk 0.21.2 / versionCode 37 — **not bumped**.
Nothing committed, no APK built. Tree: 9 modified files, 3 new modules.

## Gate

```
npm run typecheck   → tsc --noEmit, exit 0, no output
npx tsx tests/run.ts → 441/441 passed, 0 failed   (baseline was 433/433)
```

Eight new checks (441 − 433). Three existing checks were superseded and rewritten where the brief
reverses their policy: `0.15.0 A4` (apropos never written), `0.18.0 O4`'s apropos clause, and the
`0.9.0 D` count of disabled verbs (six → five).

## Environment note (one harness change)

Port 8791 was held by a foreign process (`python3 role_token_helper.py 8791`, cwd
`~/Projects/MMAPP/local-stack`), and `tests/run.ts` hardcodes that port, so the suite could not
start. The mock port is now overridable:

```
tests/run.ts: const MOCK_PORT = Number(process.env.PERSONAE_MOCK_PORT ?? 8791);
```

Default unchanged (8791). Runs here used `PERSONAE_MOCK_PORT=8794`. The foreign process was not touched.

## Files

New:
- `src/logic/threadHero.ts` — `showsHero()`: the hero's condition as a pure rule.
- `src/logic/messageActions.ts` — the own-bubble fold (`collapseOwnText`, `messagePreviewFor`),
  the role-gated verbs (`messageActionsFor`), the single entry point `messageSheetFor`, and
  `clipboardTextFor` (exact text, byte for byte).
- `src/aproposLink.ts` — `createAproposLinkSink`: the ONE link sink both doors use.

Modified:
- `app/thread/[id].tsx` — the empty-thread hero (avatar via `useAvatars`, name via `labelFor`, model
  via `subtitleOf(liveInfo…)`, prompt); the own-bubble long press + `ActionSheet`; `Edit in composer`
  (draft + draft store + deferred focus); the ◆ now records the link.
- `src/apropos.ts` — `startAproposChild` gained an optional `links` sink and reports `linked`;
  a failed link never fails the create.
- `src/logic/aproposMarks.ts` — `aproposLinkForChild` + `mergeAproposLink` (one entry, foreign keys
  carried verbatim).
- `src/sync/uiSync.ts` — `apropos-v1` leaves `READ_ONLY_KEYS`; new `ENTRY_WISE_KEYS` / `DOCUMENT_KEYS`;
  `buildPut` and `noteLocal` refuse the key as a document; `writeAproposLink` = read → merge → put,
  refusing to write when the document cannot be read.
- `src/roster/menus.ts` — `Apropos ▸ From this session` enabled; the group/selection verbs keep a
  reason that is still TRUE ("a child started from a whole group/selection is not built yet").
- `src/roster/useRoster.ts` — `aproposSession()` (same seam as the ◆; adopts the written document so
  the phone draws its own ↳); `mutate()` never pushes the entry-wise key.
- `app/index.tsx` — `case 'apropos-session'` → `roster.aproposSession(...)`.
- `src/sync/useUiSync.ts`, `src/rosterPrefs.ts`, `src/logic/selection.ts` — comments that claimed the
  phone cannot author a link, corrected.
- `src/i18n.ts` — `thread.hero.prompt`, `thread.messageOptions.*`, `thread.aproposLinkLost`,
  `roster.menu.aproposLinkLost`, in EN and PT.
- `tests/run.ts` — the 0.22.0 block; three superseded checks rewritten; mock port override.

## The three briefs, and the decisions behind them

**T1 hero.** Drawn only when `status === 'ready' && messages.length === 0 && !live && !streaming`
(`showsHero`). A send sets `live`/`streaming` before its first `await`, so it cannot flash. Empty-list
content container gets `flexGrow: 1` **only when the list is empty**, so a populated thread's layout is
identical to 0.21.2. Face 96 dp through the existing cache (one fetch per profile per session).

**T2 Apropos.** Both doors call `startAproposChild` + `seedAproposPreamble` + `createAproposLinkSink`;
neither re-derives the title. The write is `GET → merge one entry → PUT`, rev = read rev + 1, no
tombstones. Unreadable (GET throws, 404 route, view with no `keys`, non-object value, non-object
slice for THIS profile) ⇒ **no PUT at all**, `written:false` with the reason, and the user is told —
through an `Alert`, because the next statement navigates and a notice card would be pushed behind the
child's screen unread — that the child will not show as related on the desktop. A view that enumerates
`keys` without the slot is treated as a readable EMPTY document (the first link ever on a fresh desk),
otherwise the first link could never be written.

**T3 message options.** Long press on a `user` bubble only. Copy = `clipboardTextFor(target)` = exact
text, confirmed on the existing notice channel. Edit = "Edit in composer" (label says so in both
languages): text into the field + draft store, focus deferred 250 ms; nothing is rewritten because the
gateway has no `message.edit`. Reactions/emoji omitted on purpose (desktop-local, never sync).

**One behaviour change to be aware of (needed for Expand to have a subject).** The phone previously
painted every own message in full, so "Expand" would have been a dead verb. A long own message
(> 10 lines or > 600 chars) now folds to a preview ending in `…`; the sheet's Expand/Collapse reverses
it. Short messages are untouched; assistant/other messages are never folded. Thresholds are
`OWN_PREVIEW_MAX_LINES` / `OWN_PREVIEW_MAX_CHARS` in `src/logic/messageActions.ts` if 10/600 is wrong.

## Mutants (one per new rule; each run against the full suite)

| # | Mutant | Result |
|---|---|---|
| M1 | `showsHero`: drop `!state.live` | **CAUGHT** — `0.22.0 T1: the hero shows on an EMPTY…`, 440/441 |
| M2 | `mergeAproposLink`: return only the new entry's document | **CAUGHT** — `0.22.0 T2b: the merge adds ONE entry…` (plus 2 collateral cases that consume the same helper), 438/441 |
| M3 | `writeAproposLink`: a throwing GET continues as an empty document | **CAUGHT** — `0.22.0 T2b: the write READS first…`, 440/441 |
| M4 | `messageActionsFor`: drop the `role !== 'user'` gate | **CAUGHT** — `0.22.0 T3: the sheet opens for the USER's own bubble only`, 440/441 |
| M5 | `clipboardTextFor`: `.trim()` the text | **CAUGHT** — `0.22.0 T3: Copy yields the message's EXACT text…`, 440/441 |
| M6 | `menus.ts`: `apropos-session` back to `disabled: true` | **CAUGHT** — `0.22.0 T2a: From this session is enabled…` (plus the `0.9.0 D` disabled-count case, by design), 439/441 |
| M7 | `DOCUMENT_KEYS = WRITABLE_KEYS` (entry-wise key becomes a document key) | **CAUGHT** — `0.22.0 T2b: apropos-v1 is ENTRY-WISE…`, 440/441 |
| M8 | drop the profile-slice guard (an array where this profile's links should be) | **CAUGHT** — `0.22.0 T2b: the write READS first…`, 440/441 |

Two first attempts were **ineffective mutants** (they changed nothing semantically: M3's catch still
returned, M7 only touched a redundant guard). Both were re-aimed at the real guard and re-run; the
table above shows the re-aimed runs. Every mutant was reverted and each file compared byte-for-byte
with its pre-mutant copy.

## Verified beyond the suite

A scratch harness (deleted after the run) drove the shipped `httpRemote` against a real HTTP server:

```
calls: [ 'GET auth=Bearer test-key', 'PUT auth=Bearer test-key' ]
PUT body keys: [ 'apropos-v1' ] · rev: 4 → 5 · tombstones: []
document after: {"default":{"kid-desktop":{…unchanged…},"kid-phone":{"at":1790000000000,"kind":"session","label":"Plano","parent":"parent-1"}},"other":{"kid-other":{…unchanged…}}}
UNREADABLE result: {"written":false,"reason":"unreadable","detail":"state 503"}
server saw: [ 'GET auth=Bearer test-key' ] · document unchanged: true
```

## What I could NOT verify

- **No device, no APK, no bundle.** Nothing here was seen on a phone. Not verified: the hero's actual
  paint and vertical centring, the long-press gesture feel (350 ms), the keyboard lift after "Edit in
  composer", whether the folded preview reads well on the Pixel, and whether a real desktop pane draws
  the phone-made child's ↳ (the decode is proven on the documented shape; the pane itself was not run).
- **No live gateway.** The `/api/plugins/messenger/state` shape is exercised against a stand-in server,
  not the real plugin, and the 503 path is my stand-in's, not the plugin's error envelope.
- **The real desktop document was not read.** `mergeAproposLink` is proven against the shape in the
  brief and the decoder in `aproposMarks.ts`; if the pane also writes something my decoder ignores,
  it is preserved (a copy of every foreign key is carried) but not interpreted.
- Suites were run with `PERSONAE_MOCK_PORT=8794` because 8791 is held by another project's process.
