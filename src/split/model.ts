/**
 * The iPad split's list — the desktop personae pane's list, built from the SAME synced documents
 * the phone roster reads (groups, colours, sort, filters, manual order, focus).
 *
 * Pure on purpose. `useRoster` owns the fetch and the sync; this module only turns what it holds
 * into rows:
 *
 *   profile selected  → that profile's sessions, sorted by `session-sort-v1` (+ manual
 *                       `session-order-v1`), in their `session-groups-v1` blocks (coloured
 *                       headings, collapsed groups, ungrouped tail), hidden sessions from
 *                       `filters-v1.hidden` respected.
 *   All selected      → every profile's conversations in one activity-ordered stream (the flat
 *                       Perso view), honouring a `filters-v1` profile whitelist.
 *   focus mode        → only the sessions on the Focus (Target) list, flat, newest activity first.
 */

import { rowIdentities } from '../logic/identity';
import type { ColourModel, FeedSession, SessionRowModel } from '../logic/rosterFeed';
import { conversations, sessionRowModels } from '../logic/rosterFeed';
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

export function buildSplitList(input: {
  /** The rail's selection; null = All. Ignored when `focus` is given. */
  profile: string | null;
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
  let list = conversations(input.sessions ?? []);

  if (input.focus) {
    const wanted = new Set(input.focus.map((entry) => `${entry.profile}\u0000${entry.sessionId}`));
    list = list.filter((session) => {
      const p = profileOf(session);
      if (wanted.has(`${p}\u0000${session.id}`)) return true;
      return [...rowIdentities(session)].some((id) => wanted.has(`${p}\u0000${id}`));
    });
  } else {
    const filters = input.filters;
    if (!filters?.hidden) list = list.filter((session) => session.hidden !== true);
    if (input.profile === null) {
      if (filters && filters.profiles.length) {
        const allowed = new Set(filters.profiles);
        list = list.filter((session) => allowed.has(profileOf(session)));
      }
    } else {
      list = list.filter((session) => profileOf(session) === input.profile);
      const mode = sessionSortModeFor(input.sessionSort ?? undefined, input.profile);
      list = sortSessions(list, mode, input.sessionOrder?.[input.profile]);
    }
  }

  const hits = list.map((session) => ({
    profile: profileOf(session),
    sessionId: session.id,
    snippet: String(session.title ?? '').trim() || session.id,
    source: 'metadata' as const,
  }));
  let models = sessionRowModels(hits, input.sessions ?? [], input.colours ?? undefined, now, input.live ?? null);
  if (q) {
    models = models.filter(
      (m) => m.title.toLowerCase().includes(q) || m.preview.toLowerCase().includes(q),
    );
  }

  const grouped = input.profile !== null && !input.focus;
  if (!grouped) {
    return models.map((model) => ({ kind: 'session' as const, key: `session:${model.profile}:${model.id}`, model }));
  }

  const profile = input.profile as string;
  const byId = new Map(models.map((model) => [model.id, model]));
  const blocks = sessionGroupBlocks(models, input.sessionGroups ?? undefined, profile);
  const out: SplitItem[] = [];
  for (const block of blocks) {
    if (block.group) {
      const count = block.sessionIds.filter((id) => byId.has(id)).length;
      out.push({
        kind: 'group',
        key: `group:${profile}:${block.id}`,
        profile,
        id: block.id,
        name: block.name,
        color: block.group.color ?? null,
        count,
        collapsed: block.collapsed,
      });
      if (block.collapsed) continue;
      // A group heading over zero drawn rows would be a heading that opens on nothing.
      if (!count) continue;
    }
    for (const id of block.sessionIds) {
      const model = byId.get(id);
      if (model) out.push({ kind: 'session', key: `session:${model.profile}:${model.id}`, model });
    }
  }
  return out;
}
