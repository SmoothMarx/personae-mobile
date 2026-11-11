# BRIEF — Personae mobile 0.20.0: full-width bubbles, and a text size that actually applies

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch any other repo. Another agent
owns the desktop plugin on hq-windows — never edit `~/.hermes/plugins/**` or anything on that host.

## Baseline (verify first, and again at the end)

- Baseline commit: `de9f3ad` (0.19.1)
- `npx tsx tests/run.ts` → **419/419**, `npm run typecheck` → silent
- Version on disk: **0.19.1 / versionCode 32**. **Do NOT bump the version, do NOT build an APK.**

## T1 — bubbles use the whole width

`app/thread/[id].tsx:2001` — `bubble: { maxWidth: '86%', … }`. Pedro: *"when using text bubbles, make
sure to use the whole width of the screen."*

Set the conversation bubble to the full content width (`maxWidth: '100%'`) and keep everything else —
padding, radius, the left/right alignment per role, the timestamp row — as it is. Do not widen SYSTEM
rows that have their own caps (`maxWidth: 240` on the sheets/cards at :2151/:2187 is deliberate): this is
about message bubbles only. Check the long-word case: a bubble at 100% must still wrap, not clip or
scroll horizontally.

## T2 — text size, across the app

`src/theme.ts` exports `font = { small: 12, body: 15, title: 17, large: 22 }`, and 14 files call
`StyleSheet.create` at module scope. A constant read at import time cannot be re-scaled, so the setting
has to be structural, not cosmetic.

1. **`src/textScale.ts`** — pure and total:
   - `TEXT_SCALE_STEPS = { small: 0.9, default: 1, large: 1.12, xl: 1.25 }` (names/labels your call, but
     four steps and `default: 1`);
   - `normalizeTextScale(value)` → a known step or `'default'`;
   - `scaledFont(step)` → the same four keys with each size multiplied and rounded, never below a
     readable floor (state the floor).
2. **Setting**: a `textScale` entry in `src/settings.ts` + persistence, surfaced in the settings UI as a
   row with the four choices and the current one ticked (en + pt labels). Default `'default'`; a stored
   value that is not a step falls back to it.
3. **Wiring**: a `useTextScale()` hook (or the equivalent already in `SettingsContext`) and a
   `makeStyles(scale)` pattern in each screen that renders text — `const styles = useMemo(() => makeStyles(scale), [scale])`.
   Each numeric `fontSize:` literal inside those sheets must go through a helper (`scalePx(scale, n)`) so
   nothing is left at a frozen size. Migrate **all 14** `StyleSheet.create` sites, or state exactly which
   you did not and why.
4. Changing the setting must take effect **without a reload**: the provider re-renders the tree with the
   new scale. Do not remount the app.

## Rules

- Additive: at the default step the rendered sizes are byte-identical to today (step `default` multiplies
  by 1 and rounds to the same integers — prove it in a test).
- Every new string in BOTH `en` and `pt`.
- `npm run typecheck` silent; `npx tsx tests/run.ts` ≥419 and green. New checks: the normaliser, the
  scaling arithmetic *including the identity at `default`*, and a source assertion that no `fontSize:`
  literal survives unscaled in the migrated sheets.
- Do not commit. Leave the tree dirty; report files, suite count, and anything skipped.
