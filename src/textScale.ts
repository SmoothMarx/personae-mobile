/**
 * Text size — the ONE place that decides how big text is drawn (0.20.0 T2).
 *
 * Why this module exists at all: every screen used to build its styles at import time, at module scope,
 * with the sizes baked in. A constant read once at import cannot be re-scaled, so a "text size" setting built on top of it would be cosmetic — it would change
 * a number nobody reads again until the app is restarted, and would not even do that for the sheets
 * already compiled into the module. The setting is therefore structural: each screen's sheet is a
 * function of the step (`makeStyles(scale)`), rebuilt when the step changes, so a change repaints the
 * tree without a reload and without remounting it.
 *
 * Two rules this module must keep, and both are asserted in `tests/run.ts`:
 *
 *  1. TOTALLY DEFINED. `normalizeTextScale` maps anything at all to a real step, so a stored blob
 *     written by a future build (or by hand) can never make a sheet read `undefined` and draw text at
 *     NaN. Unknown → `'default'`.
 *  2. IDENTITY AT DEFAULT. `'default'` multiplies by exactly 1 and rounds, so every size the app draws
 *     today is byte-identical at the default step. That is what makes this release additive.
 *
 * The floor: `FONT_FLOOR_PX`. Scaling DOWN (the `'small'` step) must never produce a size that cannot
 * be read, so no result is ever smaller than 9 px — the smallest size the app already draws (badges and
 * the 9 px dot label). At 0.9 a 9 px badge would otherwise come out at 8.1 → 8.
 */

import { font } from './theme';

/** The four steps, as multipliers of the sizes in `theme.font` and of every literal in a sheet. */
export const TEXT_SCALE_STEPS = {
  small: 0.9,
  default: 1,
  large: 1.12,
  xl: 1.25,
} as const satisfies Record<string, number>;

export type TextScaleStep = keyof typeof TEXT_SCALE_STEPS;

/** The four steps in the order the settings row draws them: smallest first, the default in place. */
export const TEXT_SCALE_IDS: readonly TextScaleStep[] = ['small', 'default', 'large', 'xl'];

/** The step a fresh install (and any unrecognised stored value) lands on. Multiplier 1 — no change. */
export const DEFAULT_TEXT_SCALE: TextScaleStep = 'default';

/**
 * The readable floor, in px. No `scalePx` result is ever below it; 9 px is the smallest size the app
 * draws today (the dot badge and the swipe-reason caption), so the floor protects the SMALL step from
 * shrinking a 9 px label to 8.
 */
export const FONT_FLOOR_PX = 9;

/** Every step that exists, for a total check. Own-property lookup, so 'toString' is not a step. */
export function isTextScaleStep(value: unknown): value is TextScaleStep {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TEXT_SCALE_STEPS, value);
}

/**
 * A stored value → a real step. Total: anything that is not one of the four ids is `'default'`.
 * `''`, `null`, a number, a future step name and `'toString'` all land here.
 */
export function normalizeTextScale(value: unknown): TextScaleStep {
  return isTextScaleStep(value) ? value : DEFAULT_TEXT_SCALE;
}

/**
 * One size, scaled and rounded, never below the floor.
 *
 * Rounds rather than truncates, so `'default'` is the identity for every integer (n × 1 = n) — and the
 * intermediate steps do not accumulate a 1 px loss on every value the way `Math.floor` would.
 */
export function scalePx(step: TextScaleStep, px: number): number {
  const multiplier = TEXT_SCALE_STEPS[normalizeTextScale(step)];
  return Math.max(FONT_FLOOR_PX, Math.round(px * multiplier));
}

/**
 * `theme.font` at a step — same four keys, each size through `scalePx`. A screen that wants the theme's
 * ramp instead of its own literals reads this; at the default step it is `theme.font` exactly.
 */
export function scaledFont(step: TextScaleStep): { small: number; body: number; title: number; large: number } {
  return {
    small: scalePx(step, font.small),
    body: scalePx(step, font.body),
    title: scalePx(step, font.title),
    large: scalePx(step, font.large),
  };
}
