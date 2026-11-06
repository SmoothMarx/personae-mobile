/**
 * READ-ONLY probe: for the newest sessions, does the FINAL assistant answer reach the item list?
 * Prints the tail of the raw wire rows next to the tail of `buildItems` output.
 */
import { createBackend } from '../src/api/backend';
import { DEFAULT_SETTINGS } from '../src/settings';
import { buildItems, sortMessages } from '../src/logic/thread';
import { DEFAULT_MESSAGE_VISIBILITY } from '../src/logic/messageVisibility';

async function main() {
  const base = process.argv[2] ?? 'http://127.0.0.1:9119';
  const bearer = process.env.HERMES_PERSONAE_BEARER || '';
  if (!bearer) throw new Error('no bearer');
  const backend = createBackend({ ...DEFAULT_SETTINGS, baseUrl: base, apiKey: bearer, surface: 'dashboard' });
  const profile = process.argv[3] ?? 'default';
  const listing = await backend.sessions(profile, 6);
  const rows = listing.data ?? [];
  console.log(`sessions: ${rows.length}`);
  for (const row of rows.slice(0, 5)) {
    const id = (row as any).openId || (row as any).resolved_id || row.id;
    const msgs = await backend.messages(id, process.argv[3] ?? 'default', 200);
    const sorted = sortMessages(msgs);
    console.log(`\n=== ${String(row.title).slice(0, 60)} | open=${id} | rows=${msgs.length}`);
    for (const m of sorted.slice(-4)) {
      const c = m.content;
      const text = typeof c === 'string' ? c : JSON.stringify(c);
      console.log(
        `  raw role=${m.role} display_kind=${(m as any).display_kind ?? '-'} tool=${m.tool_name ?? '-'} at=${m.timestamp} len=${String(text ?? '').length} :: ${String(text ?? '').slice(0, 90).replace(/\n/g, '\\n')}`,
      );
    }
    const items = buildItems(msgs, DEFAULT_MESSAGE_VISIBILITY);
    console.log(`  items=${items.length}`);
    for (const it of items.slice(-4)) {
      const desc =
        it.kind === 'message'
          ? `role=${it.role} text="${it.text.slice(0, 80).replace(/\n/g, '\\n')}" at=${it.at}`
          : it.kind === 'tools'
            ? `count=${it.count} names=${it.names.join(',')}`
            : `chars=${it.text.length}`;
      console.log(`  item kind=${it.kind} key=${it.key} ${desc}`);
    }
  }
}
main().catch((error) => {
  console.error('PROBE FAILED:', error?.message ?? error);
  process.exit(1);
});
