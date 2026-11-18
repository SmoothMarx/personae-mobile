/**
 * 0.23.1 — ONE RECONNECT RUN, AND NOTHING MAY SHOUT UNTIL IT IS OVER.
 *
 * Pedro, 2026-11-06: *"if the user opens the app, minimizes it, then returns to the app, it shows an
 * error that it's not connected. create a workflow that shows it's connecting, and then only alert if
 * it fails. try main, then fall back method before giving the error."*
 *
 * What actually happened: on resume the socket is dead but still marked open, so the first request
 * hangs to its timeout and comes back as "could not reach the gateway" — and that failure painted
 * IMMEDIATELY, straight over the connect pass that was already re-probing the routes. The app accused
 * the network while it was in the middle of reconnecting successfully. Route failover existed; the
 * missing piece was a run that owns the sequence and a single answer to "may this error be shown yet?"
 *
 * Shape of the run — two attempts, and the second one is only reachable through the first:
 *
 *   connecting ──transport ok + data ok──────────────────────────────▶ ready
 *       │
 *       ├─ transport ok, data failed ──▶ retrying (fallback) ──ok────▶ ready
 *       │                                    └───────────────failed──▶ failed
 *       └─ transport down ──────────────────────────────────────────▶ failed
 *
 * Two facts per attempt, kept apart on purpose, because they settle at different times and the race
 * between them IS the bug:
 *
 *   * `transport` — did a route answer? (`ok` / `down` / `unknown` while the pass runs)
 *   * `dataFailed` — did a real call (profiles, feed) already fail during this run?
 *
 * A data failure that lands while the transport is still `unknown` is **absorbed**, not answered: the
 * pass has not finished choosing a route, so retrying now would race the reconnect and fail a second
 * time — which is precisely how the old code turned a working resume into an error banner. Once the
 * transport reports `ok`, an absorbed failure arms the FALLBACK attempt (one retry, on whichever route
 * the pass chose). Only a failure of that retry — or a transport that never came back — reaches
 * `failed`, and `failed` is the only stage that may paint an error.
 *
 * Pure: no React, no clock of its own (`now` is passed in), so the whole policy is testable without a
 * device and the screens render what these functions answer.
 */

/** What the banner and the error surfaces are allowed to do right now. */
export type RunStage = 'idle' | 'connecting' | 'retrying' | 'ready' | 'failed';

/** Which attempt the run is on. `main` = the pass + the app's own calls; `fallback` = one retry. */
export type Attempt = 'main' | 'fallback';

/** Did the transport answer? `unknown` while the connect pass is still probing. */
export type Transport = 'unknown' | 'ok' | 'down';

/**
 * WHY the run exists. It is not decoration: only a return from the background may DROP the cached
 * transport (a socket the OS killed while the app was suspended). A network change or a manual
 * re-check must not, because the socket may be carrying a live turn on the other side of it.
 */
export type RunReason = 'start' | 'foreground' | 'network' | 'manual';

export type ConnectionRun = {
  stage: RunStage;
  attempt: Attempt;
  transport: Transport;
  /** A real call failed during this run. Kept even after the retry, for the diagnostics line. */
  dataFailed: boolean;
  /** The last raw failure. Rendered ONLY when `stage === 'failed'`. */
  error: unknown | null;
  /** When this run began (epoch ms) — also the run's identity, so a caller can dedupe a retry. */
  startedAt: number;
  /** What caused it. `foreground` is the only reason allowed to drop a cached socket. */
  reason: RunReason;
};

export const IDLE_RUN: ConnectionRun = {
  stage: 'idle',
  attempt: 'main',
  transport: 'unknown',
  dataFailed: false,
  error: null,
  startedAt: 0,
  reason: 'start',
};

/** Start (or restart) a run. Clears every earlier failure so a stale message cannot outlive it. */
export function beginRun(now: number, reason: RunReason = 'start'): ConnectionRun {
  return {
    stage: 'connecting',
    attempt: 'main',
    transport: 'unknown',
    dataFailed: false,
    error: null,
    startedAt: now,
    reason,
  };
}

/**
 * May this run drop the cached transport? Only a return from the background: that is the case where
 * the socket is dead but still looks open. Everything else keeps what it has.
 */
export function mayResetTransport(run: ConnectionRun): boolean {
  return run.reason === 'foreground' && runLive(run);
}

/** Is a run in flight — the only thing that earns the "Connecting…" spinner? */
export function runLive(run: ConnectionRun): boolean {
  return run.stage === 'connecting' || run.stage === 'retrying';
}

/**
 * The connect pass answered. `ok` may settle the run (nothing failed) or arm the fallback attempt
 * (a call failed while we were still choosing a route). `down` ends it: the pass already tried every
 * route in priority order, so there is no second transport to fall back to — that message belongs to
 * the connectivity diagnostic, not to this machine.
 */
export function noteTransport(run: ConnectionRun, ok: boolean): ConnectionRun {
  if (!runLive(run)) return run;
  if (!ok) return { ...run, stage: 'failed', transport: 'down' };
  if (run.dataFailed && run.attempt === 'main') {
    return { ...run, transport: 'ok', stage: 'retrying', attempt: 'fallback', error: null };
  }
  if (!run.dataFailed) return { ...run, transport: 'ok', stage: 'ready' };
  return { ...run, transport: 'ok' };
}

/**
 * A data call succeeded. The run only becomes `ready` once the transport is known good — a call that
 * answers while the pass is still probing proves the route works, but the call the user is waiting on
 * is the one this run was about, so the transport's own answer still gates the label.
 */
export function noteDataOk(run: ConnectionRun): ConnectionRun {
  if (!runLive(run)) return run;
  if (run.transport === 'ok') return { ...run, stage: 'ready', dataFailed: false, error: null };
  return run;
}

/**
 * A data call failed. While the transport is unknown this is ABSORBED (recorded, not answered) — the
 * pass is still choosing a route and a retry now would race it. With the transport known good, the
 * first such failure arms the fallback attempt and the second (the retry itself) ends the run.
 */
export function noteDataFail(run: ConnectionRun, error: unknown): ConnectionRun {
  if (!runLive(run)) return run;
  if (run.transport !== 'ok') return { ...run, dataFailed: true, error };
  if (run.attempt === 'main') {
    return { ...run, stage: 'retrying', attempt: 'fallback', dataFailed: true, error };
  }
  return { ...run, stage: 'failed', dataFailed: true, error };
}

/**
 * A run that never hears anything must not spin forever. The connect pass has its own deadline, so
 * this is the belt to that brace: past `budgetMs` a live run is treated as failed.
 */
export function runExpired(run: ConnectionRun, now: number, budgetMs: number): boolean {
  if (!runLive(run)) return false;
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) return false;
  return now - run.startedAt > budgetMs;
}

/** May an error be painted? Only when the run has actually given up. */
export function mayPaintError(run: ConnectionRun): boolean {
  return run.stage === 'failed';
}

/**
 * The screen-level decision, in one place: a stored failure is shown only when this run is not still
 * trying. `runLive` suppresses it (the spinner owns the banner), `ready`/`idle` leave it to the screen
 * — an ordinary failure after a settled connection behaves exactly as it did before this module.
 */
export function shouldSuppressError(run: ConnectionRun): boolean {
  return runLive(run);
}
