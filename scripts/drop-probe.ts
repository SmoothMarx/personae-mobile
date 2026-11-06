/** READ-ONLY: does the final assistant row carry reasoning, and is its prose dropped? */
import { createBackend } from '../src/api/backend';
import { DEFAULT_SETTINGS } from '../src/settings';
import { buildItems, sortMessages, isToolMessage, isReasoningMessage, reasoningText } from '../src/logic/thread';

async function main() {
  const base = process.argv[2] ?? 'http://127.0.0.1:9119';
  const bearer = process.env.HERMES_PERSONAE_BEARER || '';
  const profile = process.argv[3] ?? 'default';
  const backend = createBackend({ ...DEFAULT_SETTINGS, baseUrl: base, apiKey: bearer, surface: 'dashboard' });
  const listing = await backend.sessions(profile, 8);
  for (const row of listing.data ?? []) {
    const id = (row as any).openId || (row as any).resolved_id || row.id;
    const msgs = await backend.messages(id, profile, 200);
    if (!msgs.length) continue;
    const sorted = sortMessages(msgs);
    const items = buildItems(msgs);
    const lastAssistant = [...sorted].reverse().find((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim().length > 40);
    const itemTexts = items.filter((i) => i.kind === 'message').map((i: any) => i.text);
    const carried = lastAssistant ? itemTexts.some((t: string) => t.slice(0, 40) === String(lastAssistant.content).slice(0, 40)) : null;
    const rs = lastAssistant ? reasoningText(lastAssistant).length : -1;
    const keys = lastAssistant ? Object.keys(lastAssistant as object).join(',') : '';
    console.log(
      `\n${String(row.title ?? '').slice(0, 44).padEnd(44)} rows=${String(msgs.length).padStart(3)} finalAstChars=${String(lastAssistant ? String(lastAssistant.content).length : 0).padStart(5)} reasoning=${String(rs).padStart(5)} reasoningFlag=${lastAssistant ? isReasoningMessage(lastAssistant) : '-'} RENDERED=${carried}`,
    );
    if (lastAssistant && carried === false) console.log(`   keys: ${keys}`);
  }
}
main().catch((e) => { console.error('FAILED', e?.message ?? e); process.exit(1); });
