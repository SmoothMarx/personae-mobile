/**
 * The iPad split's one constant and the rule that reads it.
 *
 * Pure on purpose: the suite asserts the breakpoint without a renderer, and both routes (the roster
 * and the split) ask the same function — a second `>= 700` literal in the other file is how the two
 * surfaces start disagreeing about which one owns the window.
 */
export const SPLIT_MIN_WIDTH = 700;

/** True when the window is wide enough to draw the rail, the session list and the chat side by side. */
export function isSplitWidth(width: number): boolean {
  return Number.isFinite(width) && width >= SPLIT_MIN_WIDTH;
}
