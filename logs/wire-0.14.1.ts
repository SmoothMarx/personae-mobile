/**
 * 0.14.1 W1 — THE WIRE LOG. Evidence for the close-out, not a test.
 *
 * Runs against `mock/dashboard.mjs`, whose `session.create` now models the real contract on both
 * sides: every params frame it receives is recorded (`rpcCalls`), and the reply names the profile the
 * session was built under, `profile_name` — the way `_response_profile_name` does
 * (`tui_gateway/server.py:545-553`: the requested real profile, else the launch one).
 *
 * It prints, in order:
 *   1. the RAW sent and received frames of a `session.create` that carries a profile;
 *   2. the same create through the app's own `Backend.createSession(title, profile)`;
 *   3. the untitled shape (no `title` key at all — §6(c) of the brief);
 *   4. the mismatch branch FIRING: the reply claims `default` for a `host` request;
 *   5. the mismatch branch NOT firing: the launch profile, and the launcher basename the server
 *      canonically resolves to it (`_canonical_profile_request`, `server.py:529-542`).
 *
 *   npx tsx logs/wire-0.14.1.ts > logs/wire-0.14.1.txt
 */
import { createMockDashboard } from '../mock/dashboard.mjs';
import { createDashboardClient, type SocketLike } from '../src/api/dashboard';
import { createBackend } from '../src/api/backend';
import { profileEchoDisagreement } from '../src/logic/profileEcho';
import { DEFAULT_SETTINGS } from '../src/settings';
import { t } from '../src/i18n';

const BEARER = 'test-bearer-0123456789abcdef0123456789abcdef';
const SETTINGS = { ...DEFAULT_SETTINGS, baseUrl: '', apiKey: BEARER };

function line(what: string, value: unknown): void {
  console.log(`${what}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
}

/** A socket that records every frame in both directions, so the log shows the BYTES, not a summary. */
function spyingFactory(sent: string[], received: string[]): (url: string) => SocketLike {
  return (url: string) => {
    const ws = new WebSocket(url);
    const wrap: SocketLike = {
      send: (data: string) => {
        sent.push(data.trim());
        ws.send(data);
      },
      close: (code?: number, reason?: string) => ws.close(code, reason),
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        ws.addEventListener(type, (event) => {
          if (type === 'message') received.push(String((event as { data?: unknown })?.data ?? '').trim());
          listener(event);
        });
      },
    };
    return wrap;
  };
}

async function main(): Promise<void> {
  // ── 1. The RAW wire: one `session.create` that carries a profile ─────────────────────────────
  const raw = createMockDashboard({ port: 0, bearer: BEARER });
  await raw.listen();
  console.log(`# mock gateway on ${raw.url} — session.create answers profile_name (params.profile || 'default')`);
  const sent: string[] = [];
  const received: string[] = [];
  const socket = await createDashboardClient(
    { ...SETTINGS, baseUrl: raw.url },
    { socketFactory: spyingFactory(sent, received) },
  ).connect({});
  console.log('\n── the raw wire ──');
  const answer = await socket.rpc<Record<string, unknown>>('session.create', { title: 'Cora conversa', profile: 'host' });
  line('  sent     ', sent[sent.length - 1]);
  line('  received ', received[received.length - 1]);
  line('  the profile the gateway says it built under (profile_name)', answer.profile_name);
  socket.close();
  await raw.close();

  // ── 2. The same create through the app's own Backend ──────────────────────────────────────────
  const gateway = createMockDashboard({ port: 0, bearer: BEARER });
  await gateway.listen();
  const backend = createBackend({ ...SETTINGS, baseUrl: gateway.url });
  console.log('\n── through the app: backend.createSession(title, profile) ──');
  const created = await backend.createSession('Cora conversa', 'host');
  line('  the params frame the app put on the wire', gateway.rpcCalls[0]?.params ?? null);
  line('  the row the app files', { id: created.id, title: created.title, profile: created.profile });
  line(
    '  the read-back: profileEchoDisagreement({requested: "host", reported: row.profile})',
    profileEchoDisagreement({ requested: 'host', reported: created.profile, known: [{ name: 'default', isDefault: true }, { name: 'host' }] }),
  );

  // ── 3. The untitled shape: no title key is sent, the profile still is (§6(c)) ─────────────────
  gateway.rpcCalls.length = 0;
  await backend.createSession('', 'host');
  line('\n  an UNTITLED create under host — the frame', gateway.rpcCalls[0]?.params ?? null);
  backend.dispose();
  await gateway.close();

  // ── 4. The mismatch branch FIRING ────────────────────────────────────────────────────────────
  const misfiling = createMockDashboard({ port: 0, bearer: BEARER, createProfileEcho: 'default' });
  await misfiling.listen();
  const misfilingBackend = createBackend({ ...SETTINGS, baseUrl: misfiling.url });
  console.log('\n── the mismatch branch: the gateway built it somewhere else ──');
  const elsewhere = await misfilingBackend.createSession('Cora conversa', 'host');
  line('  the params frame the app put on the wire', misfiling.rpcCalls[0]?.params ?? null);
  line('  profile_name in the reply', 'default');
  line('  the row the app files (the gateway ANSWER, never the request)', { id: elsewhere.id, profile: elsewhere.profile });
  line('  the create resolved?', `yes — id=${elsewhere.id} (never reported as failed)`);
  const fired = profileEchoDisagreement({
    requested: 'host',
    reported: elsewhere.profile,
    known: [{ name: 'default', isDefault: true }, { name: 'host' }],
  });
  line('  the read-back', fired);
  if (fired) line('  the notice the screen shows', t.plus.profileEcho(fired.requested, fired.reported));
  misfilingBackend.dispose();
  await misfiling.close();

  // ── 5. The mismatch branch NOT firing: the launch profile, and its launcher basename ─────────
  const launch = createMockDashboard({ port: 0, bearer: BEARER });
  await launch.listen();
  const launchBackend = createBackend({ ...SETTINGS, baseUrl: launch.url });
  console.log('\n── and NOT firing: the launch profile is not a disagreement ──');
  const own = await launchBackend.createSession('Cora conversa', 'default');
  line('  the params frame the app put on the wire', launch.rpcCalls[0]?.params ?? null);
  line('  profile_name in the reply', own.profile);
  line('  the read-back', profileEchoDisagreement({ requested: 'default', reported: own.profile, known: [{ name: 'default', isDefault: true }] }));
  line(
    '  the launcher basename "hermes" → the launch profile (server.py:529-542)',
    profileEchoDisagreement({ requested: 'hermes', reported: 'default', known: [{ name: 'default', isDefault: true }] }),
  );
  line(
    '  …unless a REAL profile of that name exists — then it IS a disagreement',
    profileEchoDisagreement({ requested: 'hermes', reported: 'default', known: [{ name: 'default', isDefault: true }, { name: 'hermes' }] }),
  );
  launchBackend.dispose();
  await launch.close();
}

void main();
