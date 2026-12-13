// eslint-disable-next-line @typescript-eslint/no-explicit-any
/**
 * Which 4001 is which, against the LIVE dashboard: the canonical params gate (invalid_params)
 * versus the in-memory session map miss (session not found) — plus the app's real first-send shape.
 *
 *   HERMES_PERSONAE_BEARER=… npx tsx scripts/submit-probe.ts [http://127.0.0.1:9119]
 *
 * Never prints a token.
 */
import { createDashboardClient } from '../src/api/dashboard';

const base = ((globalThis as any).process.argv[2] || 'http://127.0.0.1:9119').replace(/\/+$/, '');
const token = (globalThis as any).process.env.HERMES_PERSONAE_BEARER || '';
const out = (line: string) => (globalThis as any).process.stdout.write(`${line}\n`);

const settings = {
  baseUrl: base,
  apiKey: token,
  model: '',
  surface: 'dashboard' as const,
} as unknown as Parameters<typeof createDashboardClient>[0];

const brief = (e: unknown) => {
  const any = e as { status?: unknown; detail?: unknown; message?: unknown; data?: unknown };
  return JSON.stringify({
    status: any?.status ?? null,
    message: any?.message ?? null,
    detail: any?.detail ?? null,
    data: (any as Record<string, unknown>)?.data ?? null,
    raw: (any as Record<string, unknown>)?.body ?? null,
  });
};

async function main() {
  if (!token) throw new Error('set HERMES_PERSONAE_BEARER');
  const client = createDashboardClient(settings);
  const socket = await client.connect();
  const rpc = (method: string, params: Record<string, unknown>) =>
    socket.rpc<Record<string, unknown>>(method, params);

  try {
    out(`--- A: unknown key on a canonical method (the params gate)`);
    try {
      const r = await rpc('prompt.submit', { session_id: 'does-not-exist', text: 'x', bogus_key: 1 });
      out(`  UNEXPECTED OK ${JSON.stringify(r)}`);
    } catch (e) {
      out(`  ${brief(e)}`);
    }

    out(`--- B: valid shape, no such session (the registry miss)`);
    try {
      const r = await rpc('prompt.submit', { session_id: 'does-not-exist', text: 'x' });
      out(`  UNEXPECTED OK ${JSON.stringify(r)}`);
    } catch (e) {
      out(`  ${brief(e)}`);
    }

    out(`--- C: the app's real first-send shape on a session it just created`);
    const created = await rpc('session.create', { title: 'probe: submit shape' });
    out(`  create → ${JSON.stringify(created)}`);
    const runtime = String(created.session_id ?? '');
    const stored = String(created.stored_session_id ?? '');
    const reported = String(created.profile_name ?? '');
    out(`  runtime=${runtime} stored=${stored} profile_name=${reported}`);

    for (const [label, params] of [
      ['runtime id, no profile', { session_id: runtime, text: 'probe: one word answer please' }],
      ['stored id, no profile', { session_id: stored, text: 'probe: one word answer please' }],
      ['stored id + profile_name', { session_id: stored, text: 'probe: one word answer please', profile: reported }],
    ] as [string, Record<string, unknown>][]) {
      try {
        const r = await rpc('prompt.submit', params);
        out(`  ${label}: OK ${JSON.stringify(r)}`);
        await rpc('session.interrupt', { session_id: runtime }).catch(() => undefined);
      } catch (e) {
        out(`  ${label}: ${brief(e)}`);
      }
    }
  } finally {
    try {
      socket.close();
    } catch {
      /* ignore */
    }
  }
}

void main().then(
  () => (globalThis as any).process.exit(0),
  (e) => {
    out(`FAILED: ${(e as Error)?.message ?? e}`);
    (globalThis as any).process.exit(1);
  },
);
