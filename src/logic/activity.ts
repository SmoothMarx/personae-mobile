/**
 * 0.16.0 W3 — the Activity screen's arithmetic (pure: no React Native, no network).
 *
 * Built from data the roster ALREADY polls: `session.list` rows carrying `is_active` / `waiting` /
 * `needs_input` / `last_active`, plus `subagent.list` per ACTIVE session. Nothing here issues a
 * request, and nothing here invents a field the rows do not carry.
 *
 * Two sections:
 *   RUNNING        — `is_active` is true, or the row is waiting on a human (`needs_input`/`waiting`)
 *   EARLIER TODAY  — everything else whose last activity falls inside the device's LOCAL day
 *
 * The midnight boundary is computed from the device's own clock (`new Date(y,m,d)`), not from UTC:
 * "earlier today" means the user's today, and a phone in Lisbon is not in UTC for half the year.
 */

export type ActivitySession = {
  id: string;
  title?: string | null;
  profile?: string | null;
  is_active?: boolean | null;
  waiting?: boolean | null;
  needs_input?: boolean | null;
  last_active?: number | null;
  started_at?: number | null;
};

/** Epoch seconds or ms — either way, ms. (The same rule `logic/checkpoints.ts` uses.) */
export function activityMs(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value > 10_000_000_000 ? value : Math.round(value * 1000);
}

/**
 * Does this session count as RUNNING?
 *
 * `is_active` is the exact signal when the surface serves it. A session waiting on the user is also
 * running (`needs_input` / `waiting`) — the agent has not finished, it is blocked on a human, which is
 * why the amber state outranks a plain working one in the sort below.
 */
export function isRunning(session: ActivitySession): boolean {
  return session.is_active === true || session.waiting === true || session.needs_input === true;
}

/** Waiting on a human — ranked above a session that is merely busy. */
export function isWaiting(session: ActivitySession): boolean {
  return session.waiting === true || session.needs_input === true;
}

/** The LOCAL midnight that starts the day `now` belongs to. */
export function startOfLocalDay(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Did this session's last activity happen on the device's current local day? */
export function isToday(lastActive: number | null | undefined, now: number): boolean {
  const at = activityMs(lastActive);
  if (at === null) return false;
  return at >= startOfLocalDay(now) && at <= now;
}

export type WorkerLine = { id: string; task: string; status: string };

export type ActivityRow = {
  id: string;
  title: string;
  /** The one line of "what it's doing": a status word, or the child's last tool. */
  doing: string;
  /** Seconds since `last_active`, or null when the row carries no stamp. */
  elapsedSeconds: number | null;
  /**
   * How long the turn RAN — only for a completed row, and only when the row carries both stamps
   * (`started_at` and `last_active`). `null` means the wire does not carry it, and the row says
   * nothing rather than inventing a duration from the elapsed-since.
   */
  durationSeconds: number | null;
  waiting: boolean;
  workers: WorkerLine[];
};

export type ActivityModel = {
  running: ActivityRow[];
  earlier: ActivityRow[];
};

/**
 * Elapsed seconds since a row's `last_active`. NEVER negative: a gateway clock a few seconds ahead of
 * the phone would otherwise paint `-3s`.
 */
export function elapsedSince(lastActive: number | null | undefined, now: number): number | null {
  const at = activityMs(lastActive);
  if (at === null) return null;
  return Math.max(0, Math.round((now - at) / 1000));
}

/** `3s` / `4m` / `2h 05m` — a duration, never a countdown. */
export function formatElapsed(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

/** The status word a running row shows when no worker line is more specific. */
export function doingLine(session: ActivitySession, workers: WorkerLine[]): string {
  if (isWaiting(session)) return 'waiting';
  const live = workers.find((worker) => worker.status === 'running');
  if (live) return live.task;
  return session.is_active === true ? 'running' : 'done';
}

/**
 * Roll one session and its children into the screen's row.
 *
 * `workers` is `subagent.list`'s answer for THAT session — empty for an inactive session, because the
 * screen never asks about one it is not running.
 */
export function toActivityRow(session: ActivitySession, workers: WorkerLine[], now: number): ActivityRow {
  const title = String(session.title ?? '').trim() || session.id;
  const started = activityMs(session.started_at);
  const ended = activityMs(session.last_active);
  return {
    id: session.id,
    title,
    doing: doingLine(session, workers),
    elapsedSeconds: elapsedSince(session.last_active, now),
    // A completed turn's DURATION, from the two stamps the row carries. Never derived from the
    // elapsed-since, which says how long ago it ended, not how long it took.
    durationSeconds:
      !isRunning(session) && started !== null && ended !== null && ended >= started
        ? Math.round((ended - started) / 1000)
        : null,
    waiting: isWaiting(session),
    workers,
  };
}

/**
 * The sort inside a section: waiting first (a human is the blocker), then recency — most recent
 * `last_active` first. A row with no stamp sorts last rather than as epoch zero.
 */
function rank(a: ActivityRow, b: ActivityRow): number {
  if (a.waiting !== b.waiting) return a.waiting ? -1 : 1;
  const left = a.elapsedSeconds ?? Number.POSITIVE_INFINITY;
  const right = b.elapsedSeconds ?? Number.POSITIVE_INFINITY;
  return left - right;
}

/**
 * The whole screen, from `session.list` rows and a per-session worker map.
 *
 * `workersFor` is a LOOKUP, not a fetch: the screen decides which sessions to ask about (running ones
 * only) and this module only groups what it was handed.
 */
export function buildActivity(
  sessions: ActivitySession[],
  workersFor: (sessionId: string) => WorkerLine[],
  now: number,
): ActivityModel {
  const running: ActivityRow[] = [];
  const earlier: ActivityRow[] = [];
  for (const session of sessions ?? []) {
    if (!session?.id) continue;
    if (isRunning(session)) {
      running.push(toActivityRow(session, workersFor(session.id) ?? [], now));
      continue;
    }
    if (isToday(session.last_active, now)) earlier.push(toActivityRow(session, [], now));
  }
  return { running: running.sort(rank), earlier: earlier.sort(rank) };
}

/**
 * Which sessions the screen may ask `subagent.list` about: the RUNNING ones, once each.
 *
 * The rule the check pins: an inactive session is never asked about — one request per active session
 * per tick, and nothing for the rest of the list.
 */
export function sessionsToPoll(sessions: ActivitySession[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const session of sessions ?? []) {
    if (!session?.id || !isRunning(session) || seen.has(session.id)) continue;
    seen.add(session.id);
    out.push(session.id);
  }
  return out;
}

// ─────────────────────────────────────────────────────────── the tick ──

/** The base interval: one tick per 5 s, and never faster (the brief's floor). */
export const ACTIVITY_TICK_MS = 5000;
/** The cap on backoff after consecutive failures — still a poll, not a spin. */
export const ACTIVITY_MAX_BACKOFF_MS = 60_000;

/**
 * The next tick's delay, or `null` when NOTHING should be scheduled.
 *
 * A closed socket schedules nothing: polling a dead transport would queue N requests per tick that can
 * only fail, and the screen would repaint an error every five seconds. `null` is the honest answer —
 * the sheet shows its "not connected" line instead.
 */
export function nextTick(connected: boolean, consecutiveFailures = 0): number | null {
  if (!connected) return null;
  if (consecutiveFailures <= 0) return ACTIVITY_TICK_MS;
  return Math.min(ACTIVITY_MAX_BACKOFF_MS, ACTIVITY_TICK_MS * 2 ** Math.min(consecutiveFailures, 6));
}
