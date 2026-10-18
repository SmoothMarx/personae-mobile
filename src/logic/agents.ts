/**
 * 0.16.0 W2 — the Agents panel's data rules (pure: no React Native, no network).
 *
 * Wire, read from `tui_gateway` (2026-10-18):
 *
 *   subagent.list {session_id}        -> {subagents:[SubagentSnapshot], delegations:[FailedDelegation]}
 *                                        contracts/profiles_vault_complete_foreign_subagents.py:641-680
 *   subagent.tail {session_id, subagent_id} -> {subagent_id, available, text, truncated}
 *                                        :688-697 (the last 16 KiB of the child's live transcript)
 *   subagent.steer {session_id, subagent_id, text} -> {status:"queued"|"rejected", subagent_id, text}
 *                                        contracts/billing_delegation_pets.py:407-419
 *   subagent.interrupt {session_id, subagent_id} -> {found, subagent_id}
 *                                        :682-687
 *
 * Three rules this module exists to keep:
 *
 *  1. `last_tool` is the last STARTED tool, not a live indicator (`tui_gateway/AGENTS.md` §Shared
 *     subagent snapshots). It is labelled `last: X` and never "now".
 *  2. `delegations` is always `[]` on this wire — the type is there, nothing renders a section for it.
 *  3. A tail is TEXT, never markdown: it is a raw transcript with tool JSON in it, so the sheet paints
 *     it in a monospace scroller and never through `MessageBody`.
 */

/** One live child, as `_SUBAGENT_SNAPSHOT_FIELDS` projects it. */
export type SubagentSnapshot = {
  subagent_id: string;
  parent_id?: string | null;
  depth?: number | null;
  goal?: string | null;
  delegation_id?: string | null;
  model?: string | null;
  started_at?: number | null;
  status?: string | null;
  tool_count?: number | null;
  /** Last STARTED tool — a label, never a liveness claim. */
  last_tool?: string | null;
  accepting_steer?: boolean | null;
};

export type SubagentList = {
  subagents: SubagentSnapshot[];
  /** Always empty on this wire; carried so the shape is the contract's, not a guess. */
  delegations: unknown[];
};

/** The tail route never returns more than this (16 KiB, `AGENTS.md` §Shared subagent snapshots). */
export const TAIL_LIMIT = 16 * 1024;

/** Terminal statuses (`contracts/common.py:179-195`). Anything else is still going. */
const TERMINAL = new Set(['completed', 'failed', 'error', 'timeout', 'interrupted', 'cancelled']);

export type AgentTone = 'running' | 'done' | 'failed';

/** One status word, three colours — the dot the sheet paints. */
export function agentTone(status: string | null | undefined): AgentTone {
  const word = String(status ?? '').toLowerCase();
  if (word === 'failed' || word === 'error' || word === 'timeout') return 'failed';
  if (TERMINAL.has(word)) return 'done';
  return 'running';
}

/** Is this child still running (i.e. Steer/Interrupt make sense)? */
export function isLive(status: string | null | undefined): boolean {
  return agentTone(status) === 'running';
}

/**
 * `last_tool` as a LABEL. The panel says `last: read_file`, never `now: read_file` — the value is the
 * last tool that STARTED and says nothing about what is running this second.
 *
 * The prefix is INJECTED (the sheet passes `t.agents.lastPrefix`) because a label is a string and this
 * module is not the string table.
 */
export function lastToolLabel(lastTool: string | null | undefined, prefix = 'last'): string | null {
  const word = String(lastTool ?? '').trim();
  return word ? `${prefix}: ${word}` : null;
}

/** One row, as the sheet paints it. */
export type AgentRow = {
  id: string;
  /** The task line, first line only, clamped by the sheet's `numberOfLines`. */
  task: string;
  tone: AgentTone;
  status: string;
  /** `last: X` or `null`. */
  lastTool: string | null;
  /** Seconds since the child started, or `null` when the wire has no `started_at`. */
  elapsedSeconds: number | null;
  tools: number | null;
  live: boolean;
};

/** Elapsed seconds between a child's `started_at` (epoch seconds) and now, never negative. */
export function elapsedSince(startedAt: number | null | undefined, now: number): number | null {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt <= 0) return null;
  return Math.max(0, Math.round(now / 1000 - startedAt));
}

/** `1m 04s` / `42s` / `1h 02m` — a duration the wire can support. */
export function formatElapsed(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes}m ${String(rest).padStart(2, '0')}s`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

/** Normalise `subagent.list`'s answer. Junk rows are dropped, never rendered. */
export function normaliseSubagents(raw: unknown): SubagentList {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rows = Array.isArray(body.subagents) ? body.subagents : [];
  const subagents: SubagentSnapshot[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const id = String(entry.subagent_id ?? '').trim();
    if (!id) continue;
    subagents.push({
      subagent_id: id,
      parent_id: typeof entry.parent_id === 'string' ? entry.parent_id : null,
      depth: typeof entry.depth === 'number' ? entry.depth : null,
      goal: typeof entry.goal === 'string' ? entry.goal : null,
      delegation_id: typeof entry.delegation_id === 'string' ? entry.delegation_id : null,
      model: typeof entry.model === 'string' ? entry.model : null,
      started_at: typeof entry.started_at === 'number' ? entry.started_at : null,
      status: typeof entry.status === 'string' ? entry.status : null,
      tool_count: typeof entry.tool_count === 'number' ? entry.tool_count : null,
      last_tool: typeof entry.last_tool === 'string' ? entry.last_tool : null,
      accepting_steer: entry.accepting_steer === true,
    });
  }
  return { subagents, delegations: Array.isArray(body.delegations) ? body.delegations : [] };
}

/** `subagent.list`'s rows as the sheet's own rows, newest first (the server's order, kept). */
export function agentRows(list: SubagentList, now: number): AgentRow[] {
  return (list.subagents ?? []).map((child) => ({
    id: child.subagent_id,
    task: String(child.goal ?? '').replace(/\s+/g, ' ').trim() || child.subagent_id,
    tone: agentTone(child.status),
    status: String(child.status ?? 'running'),
    // RAW on purpose: the prefix is a translated word, so the sheet formats it (`lastToolLabel`).
    lastTool: String(child.last_tool ?? '').trim() || null,
    elapsedSeconds: elapsedSince(child.started_at, now),
    tools: typeof child.tool_count === 'number' ? child.tool_count : null,
    live: isLive(child.status),
  }));
}

/**
 * The tail, clipped to the wire's own window.
 *
 * The server sends "the last 16 KiB"; a client that concatenates tails (or a future server that sends
 * more) must not paint an unbounded string into a phone scroller. Cutting from the FRONT is deliberate:
 * the interesting end of a transcript is the end.
 */
export function clipTail(text: string, limit = TAIL_LIMIT): { text: string; clipped: boolean } {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= limit) return { text: value, clipped: false };
  return { text: value.slice(value.length - limit), clipped: true };
}

/** Normalise `subagent.tail`'s answer. `available:false` is a normal state (no transcript yet). */
export function normaliseTail(raw: unknown): { available: boolean; text: string; truncated: boolean } {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = typeof body.text === 'string' ? body.text : '';
  const clipped = clipTail(text);
  return {
    available: body.available === true,
    text: clipped.text,
    truncated: body.truncated === true || clipped.clipped,
  };
}

/** Steer text is trimmed and must not be empty — an empty steer is a no-op the server would queue. */
export function steerableText(value: string): string | null {
  const text = String(value ?? '').trim();
  return text ? text : null;
}

/** `subagent.interrupt`'s answer: `found:false` = it already finished (not an error). */
export function interruptFound(raw: unknown): boolean {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return body.found === true;
}
