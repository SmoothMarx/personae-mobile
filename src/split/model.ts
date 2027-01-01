/**
 * The iPad split's list — the desktop personae pane's list, built from the SAME synced documents
 * the phone roster reads (groups, colours, sort, filters, manual order, focus).
 *
 * Pure on purpose. `useRoster` owns the fetch and the sync; this module only turns what it holds
 * into rows:
 *
 *   any rail selection (a profile, or All)
 *       → each profile's sessions, sorted by `session-sort-v1` (+ manual `session-order-v1`),
 *         cut into `session-groups-v1` blocks (coloured headings, collapsed groups, ungrouped tail;
 *         a heading with no drawn session still paints, so a group whose members are older than the
 *         loaded window is not invisible). Hidden sessions follow `filters-v1.hidden`. Under All the
 *         profiles come in the caller's own order and every row is grouped the same way.
 *   focus mode
 *       → only the sessions on the Focus (Target) list, flat, newest activity first.
 *
 * Sessions are de-duplicated by `sessionIdentity` first: the split appends the profile's own page
 * (loaded to 500) to the roster's feed, and the two overlap by construction.
 */

import { rowIdentities } from '../logic/identity';
import type { ColourModel, FeedSession, SessionRowModel } from '../logic/rosterFeed';
import { conversations, sessionIdentity, sessionRowModels } from '../logic/rosterFeed';
import type { RosterFilters } from '../logic/rosterFilters';
import type { SessionGroupsModel } from '../logic/sessionGroups';
import { sessionGroupBlocks } from '../logic/sessionGroups';
import type { SessionSortModel } from '../logic/sessionSort';
import { sessionSortModeFor, sortSessions } from '../logic/sessionSort';

export type FocusRef = { profile: string; sessionId: string };

export type SplitItem =
  | {
      kind: 'group';
      key: string;
      profile: string;
      id: string;
      name: string;
      color: string | null;
      count: number;
      collapsed: boolean;
    }
  | { kind: 'session'; key: string; model: SessionRowModel };

const profileOf = (session: FeedSession): string => String(session.profile ?? 'default');

function dedupe(sessions: FeedSession[]): FeedSession[] {
  const seen = new Set<string>();
  const out: FeedSession[] = [];
  for (const session of sessions) {
    const key = sessionIdentity(session);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(session);
  }
  return out;
}

export function buildSplitList(input: {
  /** The rail's selection; null = All. Ignored when `focus` is given. */
  profile: string | null;
  /** All-mode profile order (the roster's contacts); profiles missing here come after, in feed order. */
  profileOrder?: readonly string[];
  sessions: FeedSession[];
  filters?: RosterFilters | null;
  colours?: ColourModel | null;
  sessionGroups?: SessionGroupsModel | null;
  sessionSort?: SessionSortModel | null;
  sessionOrder?: Record<string, string[]> | null;
  /** Focus mode: keep only these entries (matched through each session's compression lineage). */
  focus?: readonly FocusRef[] | null;
  live?: ReadonlySet<string> | null;
  query?: string;
  now?: number;
}): SplitItem[] {
  const now = input.now ?? Date.now();
  const q = (input.query ?? '').trim().toLowerCase();
  const all = dedupe(input.sessions ?? []);
  let list = conversations(all);

  if (input.focus) {
    const wanted = new Set(input.focus.map((entry) => `${entry.profile}\u0000${entry.sessionId}`));
    list = list.filter((session) => {
      const p = profileOf(session);
      if (wanted.has(`${p}\u0000${session.id}`)) return true;
      return [...rowIdentities(session)].some((id) => wanted.has(`${p}\u0000${id}`));
    });
  } else if (!input.filters?.hidden) {
    list = list.filter((session) => session.hidden !== true);
  }

  const modelsFor = (sessions: FeedSession[], profile?: string): SessionRowModel[] => {
    const hits = sessions.map((session) => ({
      profile: profileOf(session),
      sessionId: session.id,
      snippet: String(session.title ?? '').trim() || session.id,
      source: 'metadata' as const,
    }));
    let models = sessionRowModels(hits, all, input.colours ?? undefined, now, input.live ?? null);
    if (q) {
      models = models.filter((m) => m.title.toLowerCase().includes(q) || m.preview.toLowerCase().includes(q));
    }
    return models;
  };

  // ── focus: one flat stream, newest activity first ──────────────────────────
  if (input.focus) {
    return modelsFor(list).map((model) => ({
      kind: 'session' as const,
      key: `session:${model.profile}:${model.id}`,
      model,
    }));
  }

  // ── main: per-profile blocks, grouped by session-groups-v1 ────────────────
  const present: string[] = [];
  for (const session of list) {
    const p = profileOf(session);
    if (!present.includes(p)) present.push(p);
  }
  const order = input.profile !== null
    ? [input.profile]
    : [
        ...(input.profileOrder ?? []).filter((name) => present.includes(name)),
        ...present.filter((name) => !(input.profileOrder ?? []).includes(name)),
      ];
  const allowed = input.profile === null && input.filters && input.filters.profiles.length
    ? new Set(input.filters.profiles)
    : null;

  const out: SplitItem[] = [];
  for (const profile of order) {
    if (allowed && !allowed.has(profile)) continue;
    let mine = list.filter((session) => profileOf(session) === profile);
    if (!mine.length) continue;
    const mode = sessionSortModeFor(input.sessionSort ?? undefined, profile);
    mine = sortSessions(mine, mode, input.sessionOrder?.[profile]);
    const models = modelsFor(mine, profile);
    const byId = new Map(models.map((model) => [model.id, model]));
    const blocks = sessionGroupBlocks(models, input.sessionGroups ?? undefined, profile);
    for (const block of blocks) {
      if (block.group) {
        out.push({
          kind: 'group',
          key: `group:${profile}:${block.id}`,
          profile,
          id: block.id,
          name: block.name,
          color: block.group.color ?? null,
          // What the rows in hand can draw; a group whose members are all outside the loaded window
          // still paints its heading (count 0) — a synced folder that renders nothing looks unsynced.
          count: block.sessionIds.filter((id) => byId.has(id)).length,
          collapsed: block.collapsed,
        });
        if (block.collapsed) continue;
      }
      for (const id of block.sessionIds) {
        const model = byId.get(id);
        if (model) out.push({ kind: 'session', key: `session:${model.profile}:${model.id}`, model });
      }
    }
  }
  return out;
}
