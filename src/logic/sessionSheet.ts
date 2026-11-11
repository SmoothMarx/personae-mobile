/**
 * 0.21.0 T2 — the SESSION sheet's pure half.
 *
 * 0.16.0's sheet opened straight onto a long model list, fully expanded, and its header said
 * "Model & reasoning". Pedro, 2026-11-11: *"clicking on the title opens the current modal, but each
 * section should be collapsed. The first section in that modal should be to rename the session as
 * well."* So the sheet is now about the SESSION — the thing the title names — and the model list is
 * one of its sections.
 *
 * Three facts live here rather than in the JSX, because they are decisions and not layout:
 *
 *   1. the ORDER of the sections (rename FIRST, then what was already there), so "nothing may be
 *      lost" is a list the suite can compare against the sheet, not a promise;
 *   2. the OPEN rule — at most one section open, all shut when the sheet opens, and a second tap on
 *      the open heading shuts it (the same tap-to-toggle a disclosure is expected to have);
 *   3. what a Save DOES with the text typed: refuse a blank, do nothing when it is unchanged, and
 *      otherwise write exactly the trimmed text.
 */

/** The sheet's sections, in draw order. Rename is first by decree (see the module note). */
export const SESSION_SHEET_SECTIONS = ['rename', 'model', 'effort', 'custom'] as const;

export type SessionSheetSectionId = (typeof SESSION_SHEET_SECTIONS)[number];

/** The state a sheet holds: the id of the ONE open section, or `null` when all are shut. */
export type SessionSheetState = SessionSheetSectionId | null;

/** The state the sheet OPENS in: every section collapsed. */
export const SESSION_SHEET_CLOSED: SessionSheetState = null;

/** Is this section drawn open? Never "open by kind", never two at once. */
export function sectionOpen(state: SessionSheetState, key: SessionSheetSectionId): boolean {
  return state === key;
}

/**
 * A tap on a heading. The tapped section becomes the only open one; tapping the open heading again
 * shuts it. A sheet that could hold two open sections is a sheet where the reader loses their place,
 * which is the thing collapsing was meant to fix.
 */
export function toggleSection(state: SessionSheetState, key: SessionSheetSectionId): SessionSheetState {
  return state === key ? null : key;
}

/** Every section shut — what `visible` flipping to true resets to. */
export function closedSections(): SessionSheetState {
  return SESSION_SHEET_CLOSED;
}

/**
 * What a Save with this text does.
 *
 *   `refuse` — nothing to save. The sheet shows its own line; an empty title must never be sent as a
 *              blank rename, which on this gateway CLEARS a title rather than being ignored.
 *   `noop`   — the same text as the title on screen: no wire call, no "saved" line pretending
 *              something changed.
 *   `write`  — exactly `title`, trimmed. Internal spacing is left alone: a title is the user's text,
 *              not something the app tidies.
 */
export type RenameDecision =
  | { kind: 'refuse'; reason: 'empty' }
  | { kind: 'noop' }
  | { kind: 'write'; title: string };

export function renameDecision(raw: string | null | undefined, current: string | null | undefined): RenameDecision {
  const title = String(raw ?? '').trim();
  if (!title) return { kind: 'refuse', reason: 'empty' };
  if (title === String(current ?? '').trim()) return { kind: 'noop' };
  return { kind: 'write', title };
}
