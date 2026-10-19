/**
 * SESSION order (`session-order-v1`) — the pane's drag order, ADOPTED by the phone.
 *
 * Pedro drags a session row in the desktop pane; the pane persists the result as
 *
 *   { "<profile>": ["<sessionId>", …] }
 *
 * and 0.17.0 shipped the `manual` session-sort mode on the phone WITHOUT this document, so `manual`
 * was selectable and honest but inert — it could only ever re-order when a caller handed it an order,
 * and nothing did. This module is the document's shape on this side.
 *
 * READ-ONLY BY DESIGN. The phone has no session drag (no long-press-to-reorder on a session row), so it
 * cannot author this document; writing one would replace the pane's saved order with the phone's empty
 * reading of it. `uiSync.buildPut` refuses every key in `READ_ONLY_KEYS`, and `session-order-v1` is one —
 * adoption only, exactly like `apropos-v1`. If a drag ever arrives on this surface, the rule lifts in
 * one place (`READ_ONLY_KEYS`) instead of being re-argued at every call site.
 *
 * The ORDER's semantics live in `src/logic/sessionSort.ts` (`applySessionOrder`), because the pane's
 * own `sortProfileSessions`/:916 dispatches `manual` straight into `applySessionOrder`/:832 — one
 * implementation of one rule, read off the pane rather than re-invented here.
 */

export const SESSION_ORDER_SYNC_KEY = 'session-order-v1';
/** The phone's cold-start cache, beside `APROPOS_STORE_KEY` and `SESSION_SORT_STORE_KEY`. */
export const SESSION_ORDER_STORE_KEY = 'personae.sessionOrder.v1';

/** profile → the session ids in the user's chosen sequence. An absent profile simply has no order. */
export type SessionOrderModel = Record<string, string[]>;

export function isSessionOrder(value: unknown): value is SessionOrderModel {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((ids) => Array.isArray(ids));
}

/**
 * Coerce anything into a legal document. TOTAL: this value arrives from another client, so a
 * hand-edited or half-written blob must degrade entry by entry and never throw.
 *
 * Rules, each of which a careless port gets wrong:
 *  1. a non-object / an array is not a document → `{}` (the phone keeps its own behaviour);
 *  2. a profile key must be a non-empty string after trimming; blank keys drop;
 *  3. a value that is not an array is not an order — the PROFILE drops (an order that is a string is
 *     a corrupt entry, not a one-id order: guessing would put an arbitrary session first);
 *  4. entries that are not non-empty strings drop, and the id is TRIMMED — an id with a trailing
 *     newline can never match a session, so it would sit in the document forever doing nothing;
 *  5. duplicates keep their FIRST position (an id listed twice has one meaningful rank);
 *  6. an order that normalises to nothing is DROPPED, not stored as `[]` — absence is what the pane's
 *     own readers test (`Array.isArray(order) && order.length`), so an empty array would be a
 *     different answer to the same question.
 */
export function normalizeSessionOrder(value: unknown): SessionOrderModel {
  const out: SessionOrderModel = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  try {
    for (const [rawProfile, rawIds] of Object.entries(value as Record<string, unknown>)) {
      const profile = String(rawProfile ?? '').trim();
      if (!profile) continue;
      if (!Array.isArray(rawIds)) continue;
      const ids: string[] = [];
      for (const entry of rawIds) {
        if (typeof entry !== 'string') continue;
        const id = entry.trim();
        if (!id || ids.includes(id)) continue;
        ids.push(id);
      }
      if (ids.length) out[profile] = ids;
    }
  } catch {
    // A hostile getter can throw mid-walk; whatever was already legal is still a legal document.
  }
  return out;
}

/**
 * The order one profile's sessions follow, or `undefined` when it has none.
 *
 * `undefined` and `[]` are deliberately the same answer here: both mean "this profile has no saved
 * order", which is what makes `manual` on an unsaved profile leave the list exactly as handed over.
 */
export function orderFor(model: SessionOrderModel | null | undefined, profile: string): string[] | undefined {
  const ids = model?.[String(profile)];
  return Array.isArray(ids) && ids.length ? ids : undefined;
}
