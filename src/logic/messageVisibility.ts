/**
 * 0.14.3 — WHICH MESSAGE KINDS THE THREAD PAINTS, as one pure rule.
 *
 * Pedro, 2026-10-18: *"let's create a page in the settings menu where the user can choose which
 * messages are shown in the app, a section for each side (thinking, tool calls on one side,
 * compaction messages, etc. on the other)"*. Two sections, five switches:
 *
 *   AGENT PROCESS   thinking / reasoning · tool calls & results
 *   SYSTEM CONTEXT  compaction summaries · status notices · scaffolding rows
 *
 * Defaults paint everything the app paints TODAY: the first four are on, and scaffolding is off
 * because `buildItems` has always dropped `display_kind === 'hidden'` — a switch that starts as a
 * no-op change is the only honest way to ship one.
 *
 * Device-local on purpose (Pedro: *"Per phone — each device decides"*): a phone in a corridor wants
 * tool chatter hidden; the same person at a desk may not. It never travels in the preference
 * document, so it cannot be pushed over another device's choice.
 *
 * Scope, stated because the difference is invisible on screen: this filters the THREAD. The roster's
 * one-line preview is computed by the gateway and arrives as bare text (`row.preview`), with no kind
 * attached — so previews keep showing whatever they last showed. The Settings page says so, in the
 * caveat Pedro asked for (2026-10-18: *"do not change the core, just add in settings the caveat"*).
 */

/** The five switchable kinds. `null` is not a kind — it is "a normal message". */
export type MessageKind = 'reasoning' | 'tools' | 'compaction' | 'notices' | 'scaffolding';

export type MessageVisibility = Record<MessageKind, boolean>;

export const DEFAULT_MESSAGE_VISIBILITY: MessageVisibility = {
  reasoning: true,
  tools: true,
  compaction: true,
  notices: true,
  scaffolding: false,
};

/** The order the Settings page renders, grouped exactly as the user asked for it. */
export const VISIBILITY_SECTIONS: readonly { id: 'process' | 'context'; kinds: MessageKind[] }[] = [
  { id: 'process', kinds: ['reasoning', 'tools'] },
  { id: 'context', kinds: ['compaction', 'notices', 'scaffolding'] },
];

/** Coerce a stored/foreign value into the shape. Anything unreadable falls back to the default. */
export function normalizeMessageVisibility(value: unknown): MessageVisibility {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out = { ...DEFAULT_MESSAGE_VISIBILITY };
  for (const kind of Object.keys(DEFAULT_MESSAGE_VISIBILITY) as MessageKind[]) {
    if (typeof source[kind] === 'boolean') out[kind] = source[kind] as boolean;
  }
  return out;
}

/** Does this kind paint, under this preference? */
export function visibleUnder(kind: MessageKind, visibility: MessageVisibility): boolean {
  return visibility[kind] !== false;
}

/**
 * The compaction summary's own opening. Mirrored from the agent that WRITES it
 * (`agent/context_compressor.py:251` — `[CONTEXT COMPACTION — REFERENCE ONLY]`), because a visible
 * summary reaches the client as an ordinary message: the projection pops `display_kind` once it has
 * recovered a display view (`web_routers/sessions.py:705-720`), so the content marker is what is left.
 */
const COMPACTION_PREFIX = '[CONTEXT COMPACTION';

/** Is this content a compaction handoff summary? */
export function isCompactionContent(content: unknown): boolean {
  return typeof content === 'string' && content.trimStart().startsWith(COMPACTION_PREFIX);
}

/**
 * Which switch governs a MESSAGE row, or `null` for an ordinary turn.
 *
 * The three display kinds the gateway writes: `hidden` (scaffolding), `failed_turn` and
 * `internal_notification` (status notices). `steer` is the user's own words typed mid-turn, so it is
 * never governed by a visibility switch — hiding a person's own sentence would be a bug.
 */
export function messageKindOf(message: {
  content?: unknown;
  display_kind?: string | null;
}): MessageKind | null {
  const display = String(message.display_kind ?? '');
  if (display === 'hidden') return 'scaffolding';
  if (display === 'failed_turn' || display === 'internal_notification') return 'notices';
  if (isCompactionContent(message.content)) return 'compaction';
  return null;
}

/** Should this message row paint under the preference? */
export function messageVisible(
  message: { content?: unknown; display_kind?: string | null },
  visibility: MessageVisibility,
): boolean {
  const kind = messageKindOf(message);
  return kind === null ? true : visibleUnder(kind, visibility);
}
