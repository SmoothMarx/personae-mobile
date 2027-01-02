/**
 * 0.27.0 T3 — TURN-LEVEL FOLD: one "Worked for 45 sec · 3 tools" row per answered turn.
 *
 * The reference is the official Nous Research Android app (`ai.nousresearch.hermes.mobile`, pulled
 * from the Pixel and decompiled). Its Chat settings carry the switch "Collapses tool calls and
 * thinking into one row once Hermes has answered." (default on), and the folded row reads
 * "Worked for %s" joined with " · " to "%d tool(s)" — expanding to process details, where each run
 * is described by what it DID ("ran 2 commands", "read 3 files", "edited a file", "searched the
 * web 2 times") rather than by raw tool names.
 *
 * Personae 0.19.0 folds PER RUN: every contiguous stretch of tool/reasoning rows becomes its own
 * `Thinking · N chars` / `N tool calls · names` card, so a turn with narration between tool runs
 * draws several cards. This module is the post-pass that groups a whole ANSWERED turn into ONE
 * folded row:
 *
 *   - a turn starts after a user bubble (or at the very beginning of the transcript);
 *   - a turn is ANSWERED when it contains an assistant message bubble (the last one is the answer);
 *   - the turn's reasoning blocks and tool runs become `parts` of one `WorkItem`, placed where the
 *     first of them stood; the conversation bubbles stay where they were;
 *   - an unanswered turn (still streaming, or a failed turn with no answer) is left exactly as
 *     `buildItems` built it — "once Hermes has answered" is the whole trigger;
 *   - the duration runs from the turn's first timestamp (normally the user bubble) to its answer.
 *
 * Pure: no React, no store. The screen decides whether the fold is on (Settings → Messages) and
 * renders the `work` item before its existing message/machinery branches.
 */

import type { ThreadItem } from './thread';
import { t } from '../i18n';

export type MachineryItem = Extract<ThreadItem, { kind: 'reasoning' | 'tools' }>;

export type WorkItem = {
  kind: 'work';
  key: string;
  /** Answer timestamp minus the turn's first timestamp; null when the rows carry none. */
  durationMs: number | null;
  /** How many tool calls the turn made across all its tool runs. */
  toolCount: number;
  /** The turn's reasoning blocks and tool runs, in transcript order. */
  parts: MachineryItem[];
};

export type ThreadDisplayItem = ThreadItem | WorkItem;

function isMachinery(item: ThreadItem): item is MachineryItem {
  return item.kind === 'reasoning' || item.kind === 'tools';
}

function timestampOf(item: ThreadItem): number | null {
  if (item.kind !== 'message') return null;
  return typeof item.at === 'number' && item.at > 0 ? item.at : null;
}

/**
 * Fold each ANSWERED turn's machinery into one WorkItem. Returns a new list; the input is untouched.
 * Turns with nothing to fold (no reasoning, no tools) or no answer pass through unchanged.
 */
export function foldTurnWork(items: readonly ThreadItem[]): ThreadDisplayItem[] {
  const out: ThreadDisplayItem[] = [];
  let segment: ThreadItem[] = [];

  const flush = (): void => {
    if (!segment.length) return;
    const machinery = segment.filter(isMachinery);
    const answers = segment.filter(
      (item): item is Extract<ThreadItem, { kind: 'message' }> => item.kind === 'message' && item.role === 'assistant',
    );
    /**
     * 0.45.0 — FOLD EVERY TURN WITH MACHINERY, answered or not. The old rule required an answer
     * ("once Hermes has answered"), so a running or failed turn still drew one card per tool run.
     * Pedro: one bubble for all tool calls and thinking, collapsed by default the whole time — the
     * live turn is covered by the screen's own live bubble; this covers the stored rows the moment
     * they exist. An unanswered turn has no duration (the title drops "for … sec").
     */
    if (!machinery.length) {
      out.push(...segment);
      segment = [];
      return;
    }
    const answer = answers.length ? answers[answers.length - 1] : null;
    const startAt = segment.map(timestampOf).find((at): at is number => at !== null) ?? null;
    const endAt = answer && typeof answer.at === 'number' && answer.at > 0 ? answer.at : null;
    const durationMs = startAt !== null && endAt !== null && endAt >= startAt ? endAt - startAt : null;
    const work: WorkItem = {
      kind: 'work',
      key: `work-${machinery[0].key}`,
      durationMs,
      toolCount: machinery.reduce((sum, part) => sum + (part.kind === 'tools' ? part.count : 0), 0),
      parts: machinery,
    };
    let placed = false;
    for (const item of segment) {
      if (isMachinery(item)) {
        if (!placed) {
          out.push(work);
          placed = true;
        }
        continue;
      }
      out.push(item);
    }
    segment = [];
  };

  for (const item of items) {
    if (item.kind === 'message' && item.role === 'user') {
      flush();
      segment.push(item);
    } else {
      segment.push(item);
    }
  }
  flush();
  return out;
}

/** "45 sec" / "2 min" / "1 hr" — the same three units the official app's duration formatter uses. */
export function workDuration(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return t.thread.durationSec(Math.max(1, sec));
  if (sec < 3600) return t.thread.durationMin(Math.max(1, Math.floor(sec / 60)));
  return t.thread.durationHr(Math.max(1, Math.floor(sec / 3600)));
}

/** The folded row's one line: "Worked for 45 sec · 3 tools" (or bare "Worked" without timings). */
export function workTitle(work: Pick<WorkItem, 'durationMs' | 'toolCount'>): string {
  const duration = workDuration(work.durationMs);
  const head = duration ? t.thread.workedFor(duration) : t.thread.worked;
  return work.toolCount > 0 ? `${head} · ${t.thread.toolCount(work.toolCount)}` : head;
}

export type ToolKind = 'commands' | 'edits' | 'reads' | 'searches' | 'pages' | 'other';

const EXACT_TOOL_KINDS: Record<string, ToolKind> = {
  terminal: 'commands',
  execute_code: 'commands',
  shell: 'commands',
  bash: 'commands',
  run_command: 'commands',
  exec: 'commands',
  command: 'commands',
  write_file: 'edits',
  edit_file: 'edits',
  patch: 'edits',
  apply_patch: 'edits',
  replace_in_file: 'edits',
  create_file: 'edits',
  delete_file: 'edits',
  read_file: 'reads',
  file_read: 'reads',
  view_file: 'reads',
  open_file: 'reads',
  web_search: 'searches',
  search_web: 'searches',
  websearch: 'searches',
  web_extract: 'pages',
  web_fetch: 'pages',
  fetch_url: 'pages',
  read_webpage: 'pages',
  browser_navigate: 'pages',
};

/** Which verb a tool call is described by. Unknown tools fall back to "made N tool calls". */
export function toolKindOf(name: unknown): ToolKind {
  const normalized = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!normalized) return 'other';
  if (EXACT_TOOL_KINDS[normalized]) return EXACT_TOOL_KINDS[normalized];
  if (/(^|_)(web_search|search|searches)(_|$)/.test(normalized)) return 'searches';
  if (/(^|_)(web_extract|fetch|fetch_url|webpage|navigate|browse)(_|$)/.test(normalized)) return 'pages';
  if (/(^|_)(write|edit|patch|replace|create_file|delete_file)(_|$)/.test(normalized)) return 'edits';
  if (/(^|_)(read|view|cat|open_file)(_|$)/.test(normalized)) return 'reads';
  if (/(^|_)(terminal|exec|execute|shell|bash|command|run_command|code)(_|$)/.test(normalized)) return 'commands';
  return 'other';
}

/**
 * The verb summary for one tool run: "ran 2 commands · read 3 files · made 1 tool call".
 * `calls` is the truth when present; a synthetic tools item with only a count totals into "other"
 * so nothing ever disappears from the row.
 */
export function toolRunSummary(item: Pick<Extract<ThreadItem, { kind: 'tools' }>, 'calls' | 'count' | 'names'>): string {
  const counts: Record<ToolKind, number> = { commands: 0, edits: 0, reads: 0, searches: 0, pages: 0, other: 0 };
  const calls = Array.isArray(item.calls) ? item.calls : [];
  if (calls.length) {
    for (const call of calls) counts[toolKindOf(call.name)] += 1;
  } else if (item.count > 0) {
    counts.other = item.count;
  }
  const parts: string[] = [];
  if (counts.commands) parts.push(t.thread.ranCommands(counts.commands));
  if (counts.edits) parts.push(t.thread.editedFiles(counts.edits));
  if (counts.reads) parts.push(t.thread.readFiles(counts.reads));
  if (counts.searches) parts.push(t.thread.searchedWeb(counts.searches));
  if (counts.pages) parts.push(t.thread.readPages(counts.pages));
  if (counts.other) parts.push(t.thread.madeCalls(counts.other));
  return parts.join(' · ');
}
