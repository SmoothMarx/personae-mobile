/**
 * 0.19.0 T2 — WHAT IS CONVERSATION, AND WHAT IS FOLDED AWAY.
 *
 * Pedro, 2026-10-22: *"make the default for messages besides the conversation from both sides
 * collapsed. So, if it's not a conversation message (such as execute_code or thinking), it should be
 * collapsed by default."*
 *
 * A `ThreadItem` is one of three things: the conversation (`message`, either role), the tool calls the
 * agent ran (`tools`), and the model's own reasoning (`reasoning`). Only the first is what a person
 * reads; the other two are the machinery on the way to an answer, so they open as ONE summary row and
 * stay shut until tapped.
 *
 * Two pure questions, and they are separate on purpose:
 *
 *   * `defaultExpanded(item)` — is this kind unfolded when nobody has touched it? `false` for `tools`
 *     and `reasoning`, `true` for everything else, INCLUDING a kind this file has never heard of: a
 *     row nobody classified is a conversation row until proven otherwise, and hiding it would be the
 *     client silently dropping content.
 *   * `isExpanded(item, toggled)` — the same question with the user's own taps applied. `toggled`
 *     holds ITEM KEYS (`item.key`), never kinds: two tool blocks in one thread are two decisions, and
 *     a Set of kinds would open both at once. It is screen state, in memory, never persisted — a
 *     stored expansion would survive a reload and greet the reader with yesterday's open boxes.
 *
 * `summaryFor` is the row's text, in the same shape for both folded kinds: a title line
 * (`3 tool calls · execute_code, terminal`, `Thinking · 412 chars`) and, for reasoning, one short
 * detail line — the first line of the text, because a summary that starts with a paragraph is a body.
 *
 * Pure: no React, no state. The screen renders what these answer and decides nothing.
 */

import { t } from '../i18n';
import type { ThreadItem } from './thread';

/** The distinct tool names a summary row will name before it gives up and truncates. */
export const SUMMARY_NAMES_LIMIT = 40;

/** How much of reasoning's first line the second row shows. */
export const SUMMARY_LINE_LIMIT = 60;

/** Fold the whitespace and cut on a character boundary, with an ellipsis that says it was cut. */
export function clipLine(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  if (limit <= 1) return '…';
  return `${flat.slice(0, limit - 1).trimEnd()}…`;
}

/** The first non-empty line of a block of text, '' when there is none. */
export function firstLineOf(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

/** Distinct, non-empty tool names in the order they were called. */
export function distinctToolNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    const trimmed = String(name ?? '').trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

export type ItemSummary = {
  /** The row's one line: count + names, or the kind and how much of it there is. */
  title: string;
  /** A quieter second line under it (reasoning's opening), or null. */
  detail: string | null;
  /** Still arriving — the row says so instead of opening itself. */
  live: boolean;
};

/**
 * The summary row for a folded item, or `null` for an item that is not folded (a conversation
 * message renders as a bubble, never as a summary).
 */
export function summaryFor(item: ThreadItem, live = false): ItemSummary | null {
  if (item.kind === 'tools') {
    const names = distinctToolNames(item.names ?? item.calls.map((call) => call.name));
    return {
      title: t.thread.toolSummary(item.count, clipLine(names.join(', '), SUMMARY_NAMES_LIMIT)),
      detail: null,
      live,
    };
  }
  if (item.kind === 'reasoning') {
    const chars = item.text.length;
    const line = firstLineOf(item.text);
    return {
      title: t.thread.reasoningSummary(chars),
      detail: line ? clipLine(line, SUMMARY_LINE_LIMIT) : null,
      live,
    };
  }
  return null;
}

/**
 * Is this item unfolded when nobody has tapped it? Everything that is not machinery is: the
 * conversation always shows, and so does any kind this module does not know. 0.27.0 T3 — the
 * turn-level `work` fold is machinery too (one "Worked for …" row per answered turn), so it opens
 * shut like the tool and reasoning cards it groups.
 */
export function defaultExpanded(item: { kind: string }): boolean {
  return item.kind !== 'tools' && item.kind !== 'reasoning' && item.kind !== 'work';
}

/**
 * The render state: the default, flipped once per TAP. `toggled` holds the item keys whose owner has
 * tapped the row — that is the whole memory of this feature, and it dies with the screen.
 */
export function isExpanded(item: { kind: string; key: string }, toggled: ReadonlySet<string>): boolean {
  const base = defaultExpanded(item);
  return toggled.has(item.key) ? !base : base;
}
