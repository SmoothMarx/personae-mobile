/**
 * SESSION sort (0.17.0) — the pane's `session-sort-v1`, on the phone.
 *
 * Pedro, 2026-10-19: "let's copy the sorting, grouping and filtering options available in the
 * 'sessions' pane, when right-clicking a session … The grouping and sorting are independent,
 * meaning you can choose any of the grouping options, applicable to all the sorting options."
 *
 * THIS IS NOT `SortMode` (`src/logic/sections.ts`). That one orders profile ROWS and is keyed in
 * `sections-v1.sort`; this one orders a profile's SESSIONS and is keyed per profile in
 * `session-sort-v1`. The two vocabularies are deliberately separate — see the brief's ⚠️ — and a
 * profile's sessions sort independently of where the profile's own row sits.
 *
 * The shape is the desktop pane's, read out of `plugin.js` (`SESSION_SORT_MODES` :583,
 * `normalizeSessionSort` :783, `sortProfileSessions` :897, `applySessionOrder` :757), not invented:
 *
 *   { "<profile>": "<mode>" }      mode ∈ activity | manual | name | messages
 *
 * Two of the pane's rules are carried verbatim because a careless port gets them wrong:
 *  1. **`manual` is a saved order, not a different comparator.** With no order stored it leaves the
 *     list exactly as handed over — identical to the pane's own empty-order behaviour. The phone does
 *     not sync `session-order-v1` (there is no drag on a session row here), so `manual` is a mode the
 *     user can select and read back, and it re-orders only when an order is supplied.
 *  2. **Every mode is a TOTAL order** (id as the final tiebreak). A comparator that reshuffles equal
 *     rows on each poll reads as activity that never happened.
 *
 * `activity` is the default and it is the only honest one to sort here: the phone's rows carry
 * `last_active`, unlike the pane's compact rows, so activity is a real comparator on this surface.
 */

import { toMillis } from '../format';
import { rankIn } from './identity';
import { sessionTitle } from './roster';
import type { HermesSession } from '../api/client';

/** The pane's modes, in the pane's order (`plugin.js:583`). */
export const SESSION_SORT_MODES = ['activity', 'manual', 'name', 'messages'] as const;
export type SessionSortMode = (typeof SESSION_SORT_MODES)[number];

/** The shared key. The pane's own name is `messenger-` + this (`plugin.js:582`). */
export const SESSION_SORT_SYNC_KEY = 'session-sort-v1';
/** The phone's cold-start cache, beside `APROPOS_STORE_KEY`. */
export const SESSION_SORT_STORE_KEY = 'personae.sessionSort.v1';

export const DEFAULT_SESSION_SORT: SessionSortMode = 'activity';

/** profile → mode. An absent profile is the default, never a sentinel entry. */
export type SessionSortModel = Record<string, SessionSortMode>;

export function isSessionSortMode(value: unknown): value is SessionSortMode {
  return typeof value === 'string' && (SESSION_SORT_MODES as readonly string[]).includes(value);
}

/**
 * Coerce anything into a legal document. Total: a malformed mode is DROPPED (so that profile reads as
 * the default), a blank profile is dropped, and nothing throws — the same rule the pane's own
 * `normalizeSessionSort` applies, because this value arrives from another client.
 */
export function normalizeSessionSort(value: unknown): SessionSortModel {
  const out: SessionSortModel = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [profile, mode] of Object.entries(value as Record<string, unknown>)) {
    const name = String(profile ?? '').trim();
    if (!name) continue;
    if (isSessionSortMode(mode)) out[name] = mode;
  }
  return out;
}

/** The mode a profile's sessions are ACTUALLY sorted by. Absent (or junk) reads as `activity`. */
export function sessionSortModeFor(model: SessionSortModel | null | undefined, profile: string): SessionSortMode {
  const stored = model?.[String(profile)];
  return isSessionSortMode(stored) ? stored : DEFAULT_SESSION_SORT;
}

/**
 * Remember one profile's mode. A no-op (unknown mode, blank profile, same value) returns the SAME
 * object, so a refused write cannot produce a new prefs value and therefore a needless shared write.
 */
export function setSessionSort(
  model: SessionSortModel,
  profile: string,
  mode: SessionSortMode,
): SessionSortModel {
  const name = String(profile ?? '').trim();
  if (!name || !isSessionSortMode(mode)) return model;
  if (model[name] === mode) return model;
  return { ...model, [name]: mode };
}

/**
 * A saved session order, applied — the pane's `applySessionOrder`, byte for byte in behaviour:
 * ids the order has never seen come FIRST in the order the roster handed over, then the known ids in
 * their saved sequence. Fresh-first is not style: the inline list stops at ten rows, so an
 * unpositioned session parked at the end of a long saved order would be cut off the page entirely.
 */
export function applySessionOrder<T extends { id?: unknown }>(sessions: readonly T[], order: readonly string[] | undefined): T[] {
  const list = Array.isArray(sessions) ? [...sessions] : [];
  const rank = new Map((Array.isArray(order) ? order : []).map((id, index) => [String(id), index]));
  if (!rank.size) return list;
  /**
   * 0.18.1 — the order is matched through EVERY identity the row answers to, not through `id` alone.
   * A saved order names whatever id the session had when the user dragged it; a compaction then mints a
   * new tip, and an `id`-only compare leaves that row unranked and parked in the "fresh" half — the
   * order silently loses exactly the rows the user positioned. Same primitive as group membership and
   * the Apropos ↳ lookup (`src/logic/identity.ts`), so the three cannot disagree about one session.
   */
  const known = list.filter((session) => rankIn(session, rank) !== undefined);
  const fresh = list.filter((session) => rankIn(session, rank) === undefined);
  return [
    ...fresh,
    ...known.sort(
      (left, right) =>
        (rankIn(left, rank) as number) - (rankIn(right, rank) as number) ||
        String(left?.id ?? '').localeCompare(String(right?.id ?? '')),
    ),
  ];
}

/** The count the pane sorts `messages` by, read honestly: absent is 0, never invented. */
function messageCount(session: HermesSession): number {
  const count = Number(session?.message_count ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function byTitle(a: HermesSession, b: HermesSession): number {
  const left = sessionTitle(a);
  const right = sessionTitle(b);
  return left.localeCompare(right, 'pt') || String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

/**
 * Order ONE profile's sessions. Pure, total, and stable across polls.
 *
 * `activity` sorts by the timestamp the row carries (newest first). The pane leaves the gateway's
 * order alone because its compact rows carry no timestamp; this surface's rows do, so the comparator
 * is real here rather than a gesture.
 */
export function sortSessions<T extends HermesSession>(
  sessions: readonly T[],
  mode: SessionSortMode,
  order?: readonly string[],
): T[] {
  const list = Array.isArray(sessions) ? [...sessions] : [];
  if (!list.length) return list;

  if (mode === 'manual') return applySessionOrder(list, order);

  if (mode === 'name') return list.sort(byTitle);

  if (mode === 'messages') {
    return list.sort((a, b) => messageCount(b) - messageCount(a) || byTitle(a, b));
  }

  return list.sort((a, b) => {
    const left = toMillis(a.last_active ?? a.started_at) ?? 0;
    const right = toMillis(b.last_active ?? b.started_at) ?? 0;
    return right - left || String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
  });
}
