/**
 * The iPad split's geometry, pure — the suite asserts the rules without a renderer and the screen
 * cannot drift from them with a second literal.
 */
export const SPLIT_MIN_WIDTH = 700;
/** The widest the left pane may be dragged down to, and the chat's floor. */
export const LEFT_MIN_WIDTH = 220;
export const CHAT_MIN_WIDTH = 320;
/** Focus mode's retracted list: a narrow strip of short titles. */
export const FOCUS_STRIP_WIDTH = 132;
export const RETRACT_TITLE_CHARS = 12;

/** True when the window is wide enough to draw the rail, the session list and the chat side by side. */
export function isSplitWidth(width: number): boolean {
  return Number.isFinite(width) && width >= SPLIT_MIN_WIDTH;
}

/** The opening divider: the left pane takes a third of the window. */
export function defaultLeftWidth(windowWidth: number): number {
  const w = Number.isFinite(windowWidth) ? windowWidth : SPLIT_MIN_WIDTH;
  return Math.round(w / 3);
}

/** Keep the divider inside the rules whatever the drag (or a rotation) did to it. */
export function clampLeftWidth(value: number, windowWidth: number): number {
  if (!Number.isFinite(value)) return defaultLeftWidth(windowWidth);
  const max = Math.max(LEFT_MIN_WIDTH, windowWidth - CHAT_MIN_WIDTH);
  return Math.min(Math.max(Math.round(value), LEFT_MIN_WIDTH), max);
}

/** What a retracted row says: the first chars of the title, with an ellipsis when cut. */
export function retractTitle(title: string | null | undefined): string {
  const text = String(title ?? '').trim();
  if (text.length <= RETRACT_TITLE_CHARS) return text;
  return `${text.slice(0, RETRACT_TITLE_CHARS).trimEnd()}…`;
}
