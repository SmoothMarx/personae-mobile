/**
 * Perso — one list, newest first.
 *
 * The desktop pane (`~/Projects/perso-plugin`) draws every profile's sessions in ONE stream,
 * ordered by activity, each row carrying the profile it belongs to. The phone's roster draws the
 * same sessions *under their profile* (`src/logic/rosterFeed.ts`), which is the one thing Perso is
 * not. This module is the re-projection: same feed, same row vocabulary, flat.
 *
 * Pure functions only — no React, no network — so the order, the buckets and the page are all
 * assertable in `tests/run.ts` without a renderer or a device.
 *
 * Buckets are the pane's own: **Unread → Running → Read**.
 *   - `unread`  blocked on you (a pending question) or activity you have not read since the
 *               watermark. Amber and emerald are two lights, one bucket: both mean "you owe this a
 *               look", and the desk never interleaves them.
 *   - `running` a turn is producing right now and nothing is waiting on you. It is not news, so it
 *               sits BELOW unread — the pane's order, and the reason a producing session's dot stays
 *               quiet (`src/logic/lights.ts`).
 *   - `read`    everything settled.
 *
 * Inside a bucket the order is strictly newest activity first, with an id tiebreak so two rows at
 * the same second cannot swap places between polls — the same rule the pane pinned for itself.
 */

import type { HermesSession } from '../api/client';
import { toMillis } from '../format';
import { rowIdentities } from '../logic/identity';
import { isUnread, isWaiting, type DotState } from '../logic/lights';
import { toRow } from '../logic/roster';
import { sessionIdentity, type FeedSession } from '../logic/rosterFeed';

export type PersoBucket = 'unread' | 'running' | 'read';

/** The pane's order. One array, so a caller can never print the buckets in another sequence. */
export const PERSO_BUCKETS: readonly PersoBucket[] = ['unread', 'running', 'read'];

/** Rows per page, then "Show more" — the pane's own page size. */
export const PERSO_PAGE = 50;

export type PersoRow = {
  /** The row's React key AND its selection identity: profile + session id. */
  key: string;
  profile: string;
  id: string;
  /** Where a tap goes: the LIVE continuation (`resolved_id`), never the ancestor it is stored under. */
  openId: string;
  title: string;
  preview: string;
  age: string;
  /** The light this row paints. Amber (`needs-input`) outranks emerald (`unread`). */
  state: DotState;
  running: boolean;
  bucket: PersoBucket;
  /** Epoch ms of last activity, 0 when the row carries none. */
  lastActiveMs: number;
  /** Every id this session answers to — the claim rule, kept so a later release can act on a row. */
  identities: string[];
  /** The raw row, for callers that need a field this model does not lift (menus, Apropos). */
  session: FeedSession;
};

export type PersoItem =
  | { kind: 'divider'; key: string; bucket: PersoBucket; count: number }
  | { kind: 'row'; key: string; row: PersoRow };

export type PersoList = {
  items: PersoItem[];
  /** Every conversation the feed carried, before the page was applied. */
  total: number;
  /** How many rows are drawn — `total` once everything is shown. */
  shown: number;
  counts: Record<PersoBucket, number>;
};

/**
 * Which bucket a session belongs to.
 *
 * Waiting beats running: a session with a question pending is blocked on the user even if a turn is
 * still producing, and the amber light is the one that has to be answered.
 */
export function persoBucket(
  session: HermesSession | null | undefined,
  live?: ReadonlySet<string> | null,
): PersoBucket {
  if (!session) return 'read';
  if (isWaiting(session, live) || isUnread(session)) return 'unread';
  if (session.is_active) return 'running';
  return 'read';
}

/** The light a row paints: amber under a pending question, else emerald when unread, else quiet. */
export function persoState(
  session: HermesSession | null | undefined,
  live?: ReadonlySet<string> | null,
): DotState {
  if (!session) return 'idle';
  if (isWaiting(session, live)) return 'needs-input';
  if (isUnread(session)) return 'unread';
  return 'idle';
}

/** Newest activity first, id ascending as the tiebreak. Total, so no two rows can swap. */
function byActivity(a: PersoRow, b: PersoRow): number {
  if (b.lastActiveMs !== a.lastActiveMs) return b.lastActiveMs - a.lastActiveMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function toPersoRow(
  session: FeedSession,
  input: { live?: ReadonlySet<string> | null; now?: number } = {},
): PersoRow {
  const now = input.now ?? Date.now();
  const profile = String(session.profile ?? 'default');
  const base = toRow(session, 0, now);
  const resolved = String((session as { resolved_id?: string | null }).resolved_id || session.id);
  return {
    key: `${profile}\u0000${session.id}`,
    profile,
    id: String(session.id),
    openId: resolved,
    title: base.title,
    preview: base.preview,
    age: base.age,
    state: persoState(session, input.live),
    running: Boolean(session.is_active),
    bucket: persoBucket(session, input.live),
    lastActiveMs: toMillis(session.last_active ?? session.started_at) ?? 0,
    identities: [...rowIdentities(session)],
    session,
  };
}

/**
 * Build the flat list.
 *
 * `sessions` is the batched sidebar's `recents` slice — every profile's recent sessions, each row
 * already tagged with `profile` (`src/api/backend.ts`, `sidebar('all')`). Duplicates are dropped by
 * `sessionIdentity` (the same rule the roster's merge uses), so a feed that carries a session twice
 * cannot draw two rows under two React keys.
 *
 * `limit` is the page: rows are ordered FIRST and cut after, so "Show more" extends the same list
 * rather than re-ordering it.
 */
export function buildPerso(input: {
  sessions: FeedSession[];
  live?: ReadonlySet<string> | null;
  now?: number;
  limit?: number;
}): PersoList {
  const now = input.now ?? Date.now();
  const limit = Math.max(1, input.limit ?? PERSO_PAGE);

  const seen = new Set<string>();
  const rows: PersoRow[] = [];
  for (const session of input.sessions) {
    if (!session || !session.id) continue;
    const identity = sessionIdentity(session);
    if (seen.has(identity)) continue;
    seen.add(identity);
    rows.push(toPersoRow({ ...session, profile: session.profile ?? 'default' }, { live: input.live, now }));
  }

  const counts: Record<PersoBucket, number> = { unread: 0, running: 0, read: 0 };
  for (const row of rows) counts[row.bucket] += 1;

  const ordered = PERSO_BUCKETS.flatMap((bucket) => rows.filter((row) => row.bucket === bucket).sort(byActivity));
  const drawn = ordered.slice(0, limit);

  const items: PersoItem[] = [];
  for (const bucket of PERSO_BUCKETS) {
    const inBucket = drawn.filter((row) => row.bucket === bucket);
    if (!inBucket.length) continue;
    items.push({ kind: 'divider', key: `divider:${bucket}`, bucket, count: inBucket.length });
    for (const row of inBucket) items.push({ kind: 'row', key: row.key, row });
  }

  return { items, total: rows.length, shown: drawn.length, counts };
}
