/**
 * 0.16.0 W1 — LIVE harness: does the REAL gateway send a clarify question to THIS client?
 *
 * The suite proves the client's side against the mock. This proves the other end: the gateway only
 * delivers a server→client request to a transport that advertised `client.capabilities
 * {server_requests:true}` (`tui_gateway/server_requests.py::_answering_clients`, and the
 * `answerable(sid)` gate that failed every request for this phone with
 * "server request clarify … not sent: the attached client predates server→client requests").
 *
 *   HERMES_PERSONAE_BEARER=… npx tsx scripts/clarify-harness.ts [http://localhost:9119] [profile]
 *
 * What it does, in order:
 *   1. opens `/api/ws` with the device token (a single-use ticket, minted by the client);
 *   2. reports the capability answer the SERVER gives — it must list `clarify`;
 *   3. creates a session and asks the agent, in as many words, to use the clarify tool;
 *   4. waits for the `srq-…` frame, answers it with a RESPONSE frame carrying that id;
 *   5. waits for the turn to resume (`message.complete` after the submit).
 *
 * The token is never printed. `client.capabilities` is ALSO sent automatically by `connect()` — that
 * send is what makes step 4 possible at all; the explicit call below exists only to READ the answer,
 * which the client discards on purpose.
 */

import { DEFAULT_SETTINGS, type Settings } from '../src/settings';
import { createDashboardClient, type DashboardSocket } from '../src/api/dashboard';
import type { InboundRequest } from '../src/logic/requests';

const base = (process.argv[2] || 'http://localhost:9119').replace(/\/+$/, '');
const profile = (process.argv[3] || process.env.HERMES_PERSONAE_PROFILE || '').trim();
const token = process.env.HERMES_PERSONAE_BEARER || '';
const out = (line: string) => process.stdout.write(`${line}\n`);
const REDACTED = '[REDACTED]';

/** The ask. One question, two choices, nothing else — this run is about the WIRE, not the answer. */
const PROMPT =
  'Use the clarify tool right now to ask me exactly ONE question with exactly two choices: which city I ' +
  'mean, Lisbon or Porto. Do not use any other tool, do not browse, and do not answer the question ' +
  'yourself: ask, then wait for my answer.';

function settingsFor(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    surface: 'dashboard',
    baseUrl: base,
    apiKey: token,
    routes: [],
    profiles: [],
  } as Settings;
}

function waitFor<T>(label: string, ms: number, check: () => T | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = setInterval(() => {
      const value = check();
      if (value !== null && value !== undefined) {
        clearInterval(tick);
        resolve(value);
      } else if (Date.now() - started > ms) {
        clearInterval(tick);
        reject(new Error(`${label}: timed out after ${Math.round(ms / 1000)}s`));
      }
    }, 200);
  });
}

async function main(): Promise<void> {
  if (!token) throw new Error('set HERMES_PERSONAE_BEARER (the dashboard credential) in the environment');
  out(`base: ${base}`);
  out(`token: ${REDACTED}`);

  const client = createDashboardClient(settingsFor(), { timeoutMs: 20_000, rpcTimeoutMs: 120_000 });

  let socket: DashboardSocket | null = null;
  let request: InboundRequest | null = null;
  const events: string[] = [];
  socket = await client.connect({
    onRequest: (frame) => {
      request = frame;
      out(`inbound server request: id=${frame.id} method=${frame.method} session=${String(frame.params.session_id ?? '')}`);
    },
    onEvent: (event) => {
      if (events.length < 400) events.push(event.type);
    },
    onClose: (info) => out(`socket closed: ${info.code ?? ''} ${info.reason ?? ''}`.trim()),
  });
  out('socket: open (one ticket, one connection)');

  // (1) the SERVER's own answer to the advertisement.
  const capabilities = await socket.rpc<{ server_requests?: string[]; declines_not_shown?: boolean }>(
    'client.capabilities',
    { server_requests: true },
  );
  const methods = Array.isArray(capabilities.server_requests) ? capabilities.server_requests : [];
  out(`client.capabilities -> [${methods.join(', ')}] declines_not_shown=${String(capabilities.declines_not_shown)}`);
  if (!methods.includes('clarify')) throw new Error('the gateway does not offer clarify to this client');

  // (2) a session, and the ask.
  const created = await socket.rpc<{ session_id?: string; stored_session_id?: string }>('session.create', {
    title: 'clarify harness 0.16.0',
    ...(profile ? { profile } : {}),
  });
  const runtime = String(created.session_id ?? '');
  const stored = String(created.stored_session_id ?? runtime);
  if (!runtime) throw new Error('session.create returned no session_id');
  out(`session.create: runtime=${runtime} stored=${stored}${profile ? ` profile=${profile}` : ''}`);

  await socket.rpc('session.activate', { session_id: runtime, omit_messages: true, ...(profile ? { profile } : {}) }).catch((error) => {
    out(`session.activate: ${(error as Error).message} (continuing — the submit decides)`);
  });
  await socket.rpc('prompt.submit', { session_id: runtime, text: PROMPT, ...(profile ? { profile } : {}) });
  out(`prompt.submit: sent (${PROMPT.length} chars)`);

  // (3) the frame the whole release exists for.
  const frame = await waitFor('clarify frame', 180_000, () => (request ? request : null));
  if (frame.method !== 'clarify') throw new Error(`expected a clarify request, got ${frame.method}`);
  const questions = Array.isArray((frame.params as { questions?: unknown[] }).questions)
    ? ((frame.params as { questions: Record<string, unknown>[] }).questions)
    : [];
  out(`clarify frame: ${questions.length} question(s)`);
  questions.forEach((question, index) => {
    const choices = Array.isArray(question.choices) ? (question.choices as string[]) : [];
    out(`  q${index} qid=${String(question.qid)} multi=${String(question.multi_select === true)} choices=[${choices.join(' | ')}]`);
  });

  /**
   * The answer, encoded exactly as `tools/clarify_tool.py::_clean_answer` reads it:
   * the clean label (no ` (Recommended)`), a JSON array string for a multi question, `null` to skip.
   */
  const answers: Record<string, string | null> = {};
  for (const question of questions) {
    const qid = String(question.qid ?? '');
    const choices = Array.isArray(question.choices) ? (question.choices as string[]) : [];
    const first = String(choices[0] ?? '').replace(/\s*\(Recommended\)\s*$/i, '').trim();
    answers[qid] = first || 'Lisboa';
  }
  socket.respond(frame.id, { answers });
  out(`answer sent: id=${frame.id} (no method, result.answers) answers=${JSON.stringify(answers)}`);

  // (4) the turn resumes: `message.complete` (or a turn error) after the answer.
  try {
    await waitFor('turn resume', 180_000, () => (events.includes('message.complete') ? 'complete' : null));
    out('turn resumed: message.complete observed after the answer');
  } catch (error) {
    out(`turn resume: ${(error as Error).message}`);
    const tail = events.slice(-12).join(', ');
    out(`  last events: ${tail}`);
    throw error;
  }

  out(`PASS  the real gateway asked this client, and this client answered (request ${frame.id})`);
  socket.close();
}

main().catch((error) => {
  out(`FAILED: ${(error as Error).message}`);
  process.exit(1);
});
