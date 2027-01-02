/**
 * Status lights — the plugin's semantics, on the fields the dashboard actually serves.
 *
 * Reference: `plugin.js:1781-1900` (`ROLLUP_DOT`, `ROLLUP_INK`, `dotStateFor`, `rosterRollups`) and
 * `PLAN-UI.md` §2.1. Three states, in priority order, and one count:
 *
 *   amber  `needs-input`  a session is blocked on you (a question pending) — the plugin's `waiting`
 *   emerald `unread`      activity you have not read — the row's `last_read_at` watermark
 *   neutral `idle`        nothing awaits you
 *
 * Two rules that are easy to get wrong, both the plugin's own:
 *
 *  1. **A profile's dot is the LOUDEST state among its sessions, not the state of its latest one.**
 *     Answering the newest session must not silence a row that still holds an older waiting one.
 *  2. **The badge counts `needs-input + unread` and is shown at 2 or more.** `working` (a turn
 *     merely running) is excluded from both the colour and the count: a session that is producing is
 *     not news about the profile, and a count that included it could not drop at the very moment the
 *     user had just answered it.
 *
 * Honesty about what this surface knows: the REST rows carry `last_read_at` but the RPC projection
 * drops `unread` (`plugin.js:47-52`), and a profile never read through has `last_read_at: null`.
 * Both cases resolve to *not unread* — the dot stays quiet rather than inventing a state.
 */

export type DotState = 'needs-input' | 'unread' | 'idle';

/**
 * 0.43.0 — a SESSION row's dot can also be blue: the desktop's per-session `working` state.
 * A PROFILE's aggregate never paints it (blue is a session colour, the desktop's own rule):
 * `dotStateFor` / `profileRollup` stay on the three states above.
 */
export type SessionDotState = DotState | 'working';

import { rowIdentities } from './identity';

/** The subset of a session row the dot needs. Structural on purpose: extra fields are ignored. */
export type DotInput = {
  /** 0.45.0 — the server's own row flag (the Android app reads this): when present it wins. */
  unread?: boolean | null;
  /** 0.16.0 W1 — needed to match a LIVE request's `session_id` against this row. */
  id?: string;
  last_active?: number | null;
  started_at?: number | null;
  last_read_at?: number | null;
  waiting?: boolean | null;
  needs_input?: boolean | null;
  needsInput?: boolean | null;
  /** Live "a turn is running" hint. Deliberately NOT a dot state — see the header. */
  is_active?: boolean | null;
};

export type Rollup = {
  state: DotState;
  /** How many sessions are AWAITING the user — `needs-input` + `unread`. Never counts `working`. */
  count: number;
  counts: Record<DotState, number>;
  /** "new since my last visit" — the app's own watermark, deliberately NOT the dot. */
  fresh: number;
};

export const IDLE_ROLLUP: Rollup = { state: 'idle', count: 0, counts: { 'needs-input': 0, unread: 0, idle: 0 }, fresh: 0 };

/**
 * Is this session blocked on the user? Tolerates the field being absent (then it is not).
 *
 * 0.16.0 W1 — `live` (the sessions holding an OPEN server→client request) makes the dot amber while
 * the thread is open, with no polling: a clarify question or an approval IS "blocked on you" even
 * before the session row's `waiting` flag catches up.
 */
export function isWaiting(
  session: DotInput | null | undefined,
  live?: ReadonlySet<string> | null,
): boolean {
  if (!session) return false;
  if (live && session.id && live.has(session.id)) return true;
  return Boolean(session.waiting ?? session.needs_input ?? session.needsInput ?? false);
}

function toMs(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  // The dashboard emits epoch SECONDS; the same heuristic `src/format.ts` uses.
  return value > 10_000_000_000 ? value : Math.round(value * 1000);
}

/** Activity newer than the read watermark. A missing watermark is unknown, and unknown is quiet. */
export function isUnread(session: DotInput | null | undefined): boolean {
  if (!session) return false;
  /**
   * 0.45.0 — the SERVER's own `unread` flag first. That is what the official Android app reads
   * (`RESTSessionListRow.unread` / `lastReadAt`), and it is the same rule the listing itself uses
   * (the roster row's `unread` from `SessionDB.session_unread`). The watermark maths below stays as
   * the fallback for rows that carry no flag.
   */
  if (typeof session.unread === 'boolean') return session.unread;
  /**
   * 0.43.0 — `last_read_at === 0` is the server's EXPLICIT "marked unread" watermark
   * (`session_unread`: `float(last_read) == 0` → unread). The old guard sent 0 through `toMs`,
   * which treats it as "no value", so a session the user marked unread read as read here.
   */
  if (session.last_read_at === 0) return true;
  const read = toMs(session.last_read_at);
  if (read === null) return false;
  const active = toMs(session.last_active ?? session.started_at);
  if (active === null) return false;
  return active > read;
}

/** The loudest state one session holds. `working` is not a state here — only the three above. */
export function dotStateFor(session: DotInput | null | undefined, live?: ReadonlySet<string> | null): DotState {
  if (isWaiting(session, live)) return 'needs-input';
  return isUnread(session) ? 'unread' : 'idle';
}

/**
 * 0.43.0 — ONE SESSION'S dot: waiting (amber) beats unread (emerald) beats working (blue) beats
 * idle. `working` is the live working set from `session.active_list` (`status` working/starting),
 * matched through the row's whole identity (id, resolved_id, lineage). A null/absent set keeps
 * the pre-0.43.0 three-state answer.
 */
export function sessionDotStateFor(
  session: DotInput | null | undefined,
  live?: ReadonlySet<string> | null,
  working?: ReadonlySet<string> | null,
): SessionDotState {
  if (isWaiting(session, live)) return 'needs-input';
  if (isUnread(session)) return 'unread';
  if (working && session) {
    const ids = rowIdentities(session as Parameters<typeof rowIdentities>[0]);
    if ([...ids].some((id) => working.has(id))) return 'working';
  }
  return 'idle';
}

/**
 * The aggregate a profile row paints: loudest state, the awaiting count, the per-state split, and
 * how many sessions moved since `lastSeenMs` (the app's "new since my last visit" watermark).
 *
 * 0.16.0 W1 — `live` is the set of session ids holding an OPEN server→client request. It is a SET,
 * not a predicate, so this module stays pure and a reader can pass the same truth the card renders.
 */
export function profileRollup(
  sessions: (DotInput | null | undefined)[],
  lastSeenMs = 0,
  live?: ReadonlySet<string> | null,
): Rollup {
  const counts: Record<DotState, number> = { 'needs-input': 0, unread: 0, idle: 0 };
  let fresh = 0;
  for (const session of sessions) {
    counts[dotStateFor(session, live)] += 1;
    const active = toMs(session?.last_active ?? session?.started_at ?? null);
    if (active !== null && lastSeenMs > 0 && active > lastSeenMs) fresh += 1;
  }
  const state: DotState = counts['needs-input'] > 0 ? 'needs-input' : counts.unread > 0 ? 'unread' : 'idle';
  return { state, count: counts['needs-input'] + counts.unread, counts, fresh };
}

/**
 * The badge is shown from TWO upwards, never for a lone one: one pending thing is already said by
 * the colour, and that is exactly why the number disappears the moment one of two is read while the
 * colour stays (README "Status lights").
 */
export function showBadge(rollup: Rollup): boolean {
  return rollup.count > 1;
}

/** Palette key for a dot state; the theme owns the actual colours. */
export function dotColorKey(state: DotState): 'amber' | 'green' | 'grey' {
  if (state === 'needs-input') return 'amber';
  if (state === 'unread') return 'green';
  return 'grey';
}
