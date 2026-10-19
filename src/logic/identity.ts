/**
 * ROW IDENTITY — every id a listing row answers to.
 *
 * The defect this exists for (0.18.1, Pedro's report on group "Personae"): a session filed into a group
 * on the desktop stopped being claimed by that group on the phone. Core mints a FRESH tip id on every
 * compression, and `session.list` returns the row under the new tip while the group membership — made
 * months earlier, or by the desktop's own drag — is still keyed by the id the session had then. A raw
 * `members[id]` compare therefore finds nothing: the heading counts 1 while it holds five, and the two
 * unarchived members fall silently into the ungrouped block.
 *
 * The desktop pane hit the same wall and fixed it with `rowIdentities` (`plugin.js:4003`), which is the
 * reference this module is read from rather than re-derived:
 *
 *     rowIdentities(row) = { id, _lineage_root_id, …_lineage_ids }
 *
 * The pane's comment states core's reason verbatim (`hermes_state_search.py`): "so an old compression
 * root id resolves to the live continuation". `resolved_id` is carried too — the core's projection of
 * the lineage tip — and `identities` is accepted so a row model that has already resolved its lineage
 * (the phone's `SessionRowModel`) does not have to keep the raw fields around to be matchable.
 *
 * TWO RULES, and both matter:
 *  1. **Everything is tolerated.** A row with no lineage fields is a row with one identity (its id), and
 *     junk in the arrays drops. These values arrive from another client and from an older gateway.
 *  2. **A stored key is matched through the WHOLE set, never through `id` alone.** That is the whole
 *     point: `storedKeyFor` is the one primitive group membership, the manual order and the Apropos ↳
 *     lookup all go through, so the three cannot drift into three different answers about one session.
 *
 * This module imports nothing, deliberately: `sessionGroups`, `sessionSort`, `aproposMarks` and
 * `rosterFeed` all need it, and `rosterFeed` imports `sessionSort` — a helper living in any of them
 * would close a cycle.
 */

export type IdentifiableRow =
  | string
  | {
      id?: unknown;
      resolved_id?: unknown;
      _lineage_root_id?: unknown;
      _lineage_ids?: unknown;
      /** An already-resolved identity list (the phone's `SessionRowModel`). */
      identities?: unknown;
    }
  | null
  | undefined;

/**
 * Identity is a STRING, or it is not an identity.
 *
 * The pane's own `rowIdentities` coerces (`String(value ?? '')`), which turns a garbled `7` into an id
 * that no session can have but that a corrupted document could still collide with. A session id is a
 * string on every surface this app talks to, so a non-string is junk and drops — the same rule every
 * other normaliser in `src/logic/` follows.
 */
function push(into: Set<string>, value: unknown): void {
  if (typeof value !== 'string') return;
  const id = value.trim();
  if (id) into.add(id);
}

/**
 * Every id a row answers to. Total: a string is a one-identity row, a missing row is the empty set, and
 * anything unrecognised is dropped rather than thrown over.
 */
export function rowIdentities(row: IdentifiableRow): Set<string> {
  const ids = new Set<string>();
  if (typeof row === 'string') {
    push(ids, row);
    return ids;
  }
  if (!row || typeof row !== 'object') return ids;
  // The tip first, then the projection of it, then the root, then the chain: the ORDER is the pane's,
  // so a caller that stops at the first hit gets the same answer the pane's `storedKeyFor` gives.
  push(ids, row.id);
  push(ids, row.resolved_id);
  push(ids, row._lineage_root_id);
  for (const key of ['_lineage_ids', 'identities'] as const) {
    const list = (row as Record<string, unknown>)[key];
    if (!Array.isArray(list)) continue;
    for (const id of list) push(ids, id);
  }
  return ids;
}

/** Does this row answer to this id? */
export function answersTo(row: IdentifiableRow, id: string): boolean {
  const wanted = String(id ?? '').trim();
  return Boolean(wanted) && rowIdentities(row).has(wanted);
}

/**
 * The stored key this row answers to, or `null` — the pane's `storedKeyFor` (`plugin.js:4028`).
 *
 * `keys` may be a membership map, a Set, or an array. The FIRST key the row answers to wins, in the
 * order the caller handed them over, so a map's own iteration order is the tiebreak.
 */
export function storedKeyFor(
  keys: Record<string, unknown> | Set<string> | readonly string[] | null | undefined,
  row: IdentifiableRow,
): string | null {
  if (!keys) return null;
  const ids = rowIdentities(row);
  if (!ids.size) return null;
  const list: Iterable<unknown> =
    keys instanceof Set ? keys : Array.isArray(keys) ? keys : Object.keys(keys as Record<string, unknown>);
  for (const key of list) {
    const id = String(key ?? '').trim();
    if (id && ids.has(id)) return id;
  }
  return null;
}

/**
 * The earliest position this row holds in a saved order, or `undefined` when the order never names it.
 *
 * Earliest rather than first-found: a row whose lineage lists two ids that BOTH appear in the order has
 * one meaningful rank, and the user's earlier placement is the one they meant.
 */
export function rankIn(row: IdentifiableRow, rank: ReadonlyMap<string, number>): number | undefined {
  let best: number | undefined;
  for (const id of rowIdentities(row)) {
    const at = rank.get(id);
    if (at !== undefined && (best === undefined || at < best)) best = at;
  }
  return best;
}
