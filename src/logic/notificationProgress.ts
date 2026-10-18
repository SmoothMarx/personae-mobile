/**
 * 0.16.0 W5 — notification progress, as arithmetic (pure: no React Native, no notifications module).
 *
 * What changed from 0.8.0's two-state notification: a running turn now says what it is doing and for
 * how long, and offers a Stop. What did NOT change, and must not: the body never invents a step count
 * or an ETA. No payload carries either — `tool.start` carries a name and arguments, `status.update`
 * carries a word — and this repo has already paid once for painting progress the wire cannot feed.
 *
 * The notification is a LOCAL notification keyed by the session id, so:
 *   * a live turn UPDATES the same notification (same identifier) as its line changes;
 *   * a settled turn is DISMISSED, never rewritten into a stale "running" line;
 *   * "needs approval" says so and opens the card — there is deliberately NO inline Approve/Deny in
 *     this release: an approval fired from a backgrounded app is a new state path, and it ships only
 *     with a device test.
 */

/** The notification's identifier: one per session, so an update replaces rather than stacks. */
export function progressId(sessionId: string): string {
  return `run:${String(sessionId ?? '')}`;
}

export type RunProgress = {
  sessionId: string;
  title: string;
  /** The last thing the turn actually did — a tool NAME, or the server's status word. */
  doing: string;
  /** Seconds since the turn started, or null when the frame carried no start. */
  elapsedSeconds: number | null;
  /** Is the run still going? A settled run is dismissed, never rewritten. */
  live: boolean;
  /** The session has an open server→client request waiting on a human. */
  needsApproval: boolean;
};

/** `4m 12s` / `38s` — a duration the wire supports. */
export function elapsedLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/**
 * The body line.
 *
 * Deliberately NO count and NO estimate: `progressBody` cannot emit a number except the elapsed time,
 * which is measured from the turn's own start. A tool name is prefixed by what it means:
 * `Running command: docker compose pull` for a shell call, `Reading: notes.md` for a file read.
 */
export function progressBody(progress: RunProgress): string {
  const doing = String(progress.doing ?? '').trim();
  const elapsed = elapsedLabel(progress.elapsedSeconds);
  const parts: string[] = [];
  if (progress.needsApproval) parts.push('Needs approval — open Personae to decide.');
  else if (doing) parts.push(doing);
  else parts.push('Working…');
  if (elapsed) parts.push(elapsed);
  return parts.join(' · ');
}

/**
 * "What it is doing" from the frames the app already routes.
 *
 * A `tool.start` frame is `{name, arguments}`; the label is the tool's own name plus one argument when
 * the argument is a short, single line (a command, a path). Anything longer is the name alone — a
 * notification body is not a log viewer.
 */
export function doingFromTool(name: string, args: string, language: 'en' | 'pt' = 'pt'): string {
  const tool = String(name ?? '').trim();
  if (!tool) return '';
  let first = '';
  try {
    const parsed = JSON.parse(String(args ?? '') || '{}') as Record<string, unknown>;
    const candidate = parsed.command ?? parsed.cmd ?? parsed.path ?? parsed.query ?? parsed.url ?? '';
    first = typeof candidate === 'string' ? candidate : '';
  } catch {
    first = '';
  }
  first = first.split('\n')[0].trim().slice(0, 80);
  const verbs: Record<string, [string, string]> = {
    shell: ['Running command', 'A executar'],
    terminal: ['Running command', 'A executar'],
    read_file: ['Reading', 'A ler'],
    write_file: ['Writing', 'A escrever'],
    patch: ['Editing', 'A editar'],
    search_files: ['Searching', 'A procurar'],
    web_search: ['Searching the web', 'A procurar na web'],
    browser_exec: ['Browsing', 'A navegar'],
  };
  const pair = verbs[tool];
  if (!pair) return first ? `${tool}: ${first}` : tool;
  const verb = language === 'pt' ? pair[1] : pair[0];
  return first ? `${verb}: ${first}` : verb;
}

/** Is Stop offered? Only while the run is live — a Stop on a finished turn is a lie with a button. */
export function stopAvailable(progress: RunProgress): boolean {
  return progress.live === true;
}

export type ProgressPlan =
  | { kind: 'dismiss'; id: string }
  | { kind: 'present'; id: string; title: string; body: string; data: Record<string, unknown> };

/**
 * The lifecycle rule the check pins: a SETTLED turn's notification is DISMISSED, not rewritten.
 *
 * Rewriting it is how a notification ends up reading "Running command: …" on a turn that finished an
 * hour ago — the exact class of lie this release is written against.
 */
export function progressPlan(progress: RunProgress): ProgressPlan {
  const id = progressId(progress.sessionId);
  if (!progress.live) return { kind: 'dismiss', id };
  return {
    kind: 'present',
    id,
    title: String(progress.title ?? '').trim() || progress.sessionId,
    body: progressBody(progress),
    data: {
      sessionId: progress.sessionId,
      // What the tap handler turns into: Stop while live, open always.
      action: stopAvailable(progress) ? 'open+stop' : 'open',
      url: `/thread/${progress.sessionId}`,
    },
  };
}
