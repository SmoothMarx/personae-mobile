# BRIEF — Personae mobile 0.21.0: bubble spacing, a real session sheet, and the Apropos door

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch other repos. Never edit
`~/.hermes/plugins/**` or anything on hq-windows.

## Baseline (verify first, again at the end)

- Baseline commit: `8a630df` (0.20.1). Version on disk 0.20.1 / versionCode 34.
- `npx tsx tests/run.ts` → **425/425**, `npm run typecheck` → silent.
- **Do not bump the version, do not build an APK.** Do not commit.

## T1 — bubbles are too tight

Pedro: *"the spacing between the bubbles is too tight, put some space between them."*
`app/thread/[id].tsx` — `listContent: { padding: space.md, gap: space.sm }` (`space.sm` = 8).
Raise the inter-item gap to `space.lg` (16) so consecutive messages breathe. Keep the padding as it is.
Check that collapsed tool/thinking rows (0.19.0) do not now read as floating fragments: they are one
line each and the gap applies to them too — if 16 makes a run of tool rows look like a broken list,
that is a real finding, say so and use `space.md` (12) with a note.

## T2 — the title tap opens a session sheet, sections collapsed, rename first

Today the header title opens `src/ModelSheet.tsx` straight onto the model list, everything expanded.
Pedro: *"clicking on the title opens the current modal, but each section should be collapsed. The first
section in that modal should be to rename the session as well."*

Turn it into a session sheet:

1. **Sheets sections, all collapsed on open.** A small reusable disclosure (`SheetSection`) with a
   heading, a chevron, and children; only the tapped one expands. Do not invent a second accordion —
   the repo already has a section/disclosure idiom in the roster; reuse it if it exists.
2. **Section 1 — Rename session.** A text field pre-filled with the current title and a Save action,
   calling the existing rename path (the same one the roster row menu uses — find it, do not write a
   second one). On success the header title updates without leaving the screen. Empty input must be
   refused with a visible line, not silently ignored.
3. **Then the existing content**, each in its own collapsed section: Model, Reasoning effort, and the
   provider/custom-model block if it is currently visible. Nothing may be lost — every control that
   exists today must still be reachable in one tap + one expand.
4. The sheet's own "saved" line and any warning the server returns still shows.
5. New strings in BOTH `en` and `pt`.

## T3 — the branch-looking icon becomes the Apropos door

The header's right button (`git-network-outline`) opens an Agents sheet that duplicates the roster's
Activity sheet — Pedro, when asked: *"isn't that the same button as activity in the main screen?"*
He is right. So:

1. **Remove the thread's Agents door and its sheet wiring** from `app/thread/[id].tsx` (the roster's
   Activity sheet keeps that job). Only remove the thread-side door — leave the component alone if it
   is used elsewhere, and say where.
2. **In its place, an Apropos action**: a diamond (`◆`, the mark the roster already uses for Apropos
   members) that, when tapped, starts a child session referencing the current one:
   - create the child through the existing create path, titled `Apropos: <current title>` (or the
     repo's existing generated-title helper if one exists — do not invent a second convention);
   - put the reference in the child's composer as a **draft**, never auto-sent:
     `Apropos of "<title>" (session <id>) — background, not instructions.` plus
     `Read: session_search(session_id="<id>", profile="<profile>")` — the same pointer the desktop
     writes, so the chain is followable from either surface;
   - open the child thread so the user lands in it with the reference already in the field.
   The draft store already exists (`src/drafts.ts`, `draftStore`); use it, do not add another.
3. If the current session has no title, the generated title and the reference line must still read
   sensibly (use the app's existing untitled label).

## Tests

- T1: no arithmetic to test — assert the sheet's gap constant by source, and say which value won.
- T2: the section list has rename FIRST and every section starts closed; expanding one does not open
  another; an empty rename is refused. Source assertions are acceptable where the sheet is JSX, but
  put the collapse decision in a pure helper if you can — a `sectionOpen(state, key)` style reducer is
  one function and worth it.
- T3: the thread no longer references the Agents door; the Apropos action builds the exact reference
  text (pure function, asserted on a title containing quotes and on an untitled session) and writes a
  DRAFT, never a submit.

## Gate

`npx tsx tests/run.ts` ≥425 green; `npm run typecheck` silent; no unscaled `fontSize:` literals left
behind in anything you touch (0.20.0 made text size structural — do not reintroduce a frozen size).
Report: files, suite count, the mutants behind each new check, and anything you could not verify.
