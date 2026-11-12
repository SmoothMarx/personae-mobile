/**
 * 0.22.0 T1 — WHEN the new-session hero is drawn.
 *
 * Kept as a pure rule for the reason the rest of this repo keeps its decisions pure: "the hero is gone
 * the moment the first message or live turn exists, with no flash after Send" is a claim about a
 * CONDITION, and a condition buried in a JSX ternary is only testable on a phone.
 *
 * The four inputs are the thread's own state, nothing derived:
 *
 *   `status`       — `ready` only. A hero over the loading spinner would flash on every open, and over
 *                    the error card it would claim a session is waiting when the read failed.
 *   `messageCount` — zero. One stored message and the hero is not an empty-session screen any more.
 *   `live`         — no live turn. A send sets `live` before its first await, which is what makes the
 *                    hero disappear in the same frame the turn starts rather than after the first token.
 *   `streaming`    — no turn in flight, for the same reason (a retry can stream before `live` is set).
 */
export type HeroState = {
  status: 'loading' | 'ready' | 'error';
  messageCount: number;
  live: boolean;
  streaming: boolean;
};

export function showsHero(state: HeroState): boolean {
  return state.status === 'ready' && state.messageCount === 0 && !state.live && !state.streaming;
}
