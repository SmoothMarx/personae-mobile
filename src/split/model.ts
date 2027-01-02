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
import { isUnread, isWaiting } from '../logic/lights';
import type { ColourModel, FeedSession, SessionRowModel } from '../logic/rosterFeed';
import { conversations, sessionIdentity, sessionRowModels } from '../logic/rosterFeed';
import type { RosterFilters } from '../logic/rosterFilters';
import type { SessionGroupsModel } from '../logic/sessionGroups';
import { sessionGroupBlocks } from '../logic/sessionGroups';
import type { SessionSortModel } from '../logic/sessionSort';
import { sessionSortModeFor, sortSessions } from '../logic/sessionSort';

export type FocusRef = { profile: string; sessionId: string };

export type SplitBucket = 'unread' | 'running' | 'read';

export type SplitItem =
  /** A bucket divider — Unread or Read; Running is the pinned dock, not an item. */
  | { kind: 'header'; key: string; bucket: 'unread' | 'read'; count: number }
  /** One group BOX: its heading and (unless collapsed) its rows, cut into bucket sub-sections —
   *  the desktop pane's rule ("inside a group there can be buckets of read, unread, running"). */
  | {
      kind: 'groupbox';
      key: string;
      profile: string;
      id: string;
      name: string;
      color: string | null;
      count: number;
      collapsed: boolean;
      /** The members drawn inside the box, per bucket (running → unread → read), empty when collapsed. */
      buckets: { bucket: SplitBucket; sessions: SessionRowModel[] }[];
    }
  | { kind: 'session'; key: string; model: SessionRowModel };

export type SplitList = {
  /** The scrolling part: the Unread bucket, then the Read bucket (each a header + content). */
  items: SplitItem[];
  /** The Running bucket: pinned at the BOTTOM of the pane, drawn bottom-up with spinners. */
  running: SessionRowModel[];
};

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

/** Which bucket a session belongs to (the Perso rule: waiting beats running, running beats read). */
function bucketOf(
  session: FeedSession,
  live?: ReadonlySet<string> | null,
  working?: ReadonlySet<string> | null,
): SplitBucket {
  /**
   * 0.45.0 — PRIORITY: waiting (needs you) → running (working) → unread → read.
   *
   * The old order asked `unread` before `working`, so a session that had been read once and then
   * started another turn stayed in the unread bucket instead of entering the Running dock.
   *
   * 0.42.0 — WHAT "RUNNING" MEANS. The list row's `is_active` is a 300-second window over
   * `last_active` (`session_rules.activity.session_is_active`): a turn that finished ten seconds
   * ago still reads active for five minutes. The live truth is the gateway's `session.active_list`
   * (each live session's status: working / waiting / starting / idle). When the screen supplies
   * that set (`working`), running means "its status says working"; when it does not (null), the
   * old `is_active` rule stands as the fallback.
   */
  if (isWaiting(session, live)) return 'unread';
  if (working) {
    if ([...rowIdentities(session as Parameters<typeof rowIdentities>[0])].some((id) => working.has(id))) return 'running';
    return isUnread(session) ? 'unread' : 'read';
  }
  if (isUnread(session)) return 'unread';
  if ((session as { is_active?: boolean | null }).is_active) return 'running';
  return 'read';
}

export function buildSplitList(input: {
  /** The rail's selection; null = All. Ignored when `focus` is given. */
  profile: string | null;
  /** All-mode profile order (the roster's contacts); profiles missing here come after, in feed order. */
  profileOrder?: readonly string[];
  /** A selected rail FOLDER: only these profiles' sessions (undefined/null = no folder filter). */
  onlyProfiles?: readonly string[] | null;
  sessions: FeedSession[];
  filters?: RosterFilters | null;
  colours?: ColourModel | null;
  sessionGroups?: SessionGroupsModel | null;
  sessionSort?: SessionSortModel | null;
  sessionOrder?: Record<string, string[]> | null;
  /** Focus mode: keep only these entries (matched through each session's compression lineage). */
  focus?: readonly FocusRef[] | null;
  live?: ReadonlySet<string> | null;
  /** 0.42.0 — the live working set (`session.active_list`: status working). null/undefined = unknown → is_active fallback. */
  working?: ReadonlySet<string> | null;
  query?: string;
  now?: number;
}): SplitList {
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

  const modelsFor = (sessions: FeedSession[]): SessionRowModel[] => {
    const hits = sessions.map((session) => ({
      profile: profileOf(session),
      sessionId: session.id,
      snippet: String(session.title ?? '').trim() || session.id,
      source: 'metadata' as const,
    }));
    let models = sessionRowModels(hits, all, input.colours ?? undefined, now, input.live ?? null, input.working ?? null);
    if (q) {
      models = models.filter((m) => m.title.toLowerCase().includes(q) || m.preview.toLowerCase().includes(q));
    }
    return models;
  };

  // ── focus: the Focus entries, bucketed too (0.36.0 — the mini strip shows dots grouped by
  //    status, running last) ─────────────────────────────────────────────────────────────────────
  if (input.focus) {
    const models = modelsFor(list);
    const sessionById = new Map(list.map((session) => [session.id, session]));
    const bucketFor = (model: SessionRowModel): SplitBucket => {
      const session = sessionById.get(model.id);
      return session ? bucketOf(session, input.live, input.working) : 'read';
    };
    const items: SplitItem[] = [];
    for (const bucket of ['unread', 'read'] as const) {
      const rows = models.filter((model) => bucketFor(model) === bucket);
      if (!rows.length) continue;
      items.push({ kind: 'header', key: `header:focus:${bucket}`, bucket, count: rows.length });
      for (const model of rows) items.push({ kind: 'session', key: `session:focus:${bucket}:${model.profile}:${model.id}`, model });
    }
    return { items, running: models.filter((model) => bucketFor(model) === 'running') };
  }

  // ── the profile order (All: roster order, then whatever the feed/groups mention) ──
  const folder = input.onlyProfiles ? new Set(input.onlyProfiles) : null;
  const present: string[] = [];
  for (const session of list) {
    const p = profileOf(session);
    if (!present.includes(p)) present.push(p);
  }
  const order: string[] = [];
  const add = (name: string | null | undefined) => {
    const n = String(name ?? '');
    if (n && !order.includes(n) && (!folder || folder.has(n))) order.push(n);
  };
  if (input.profile !== null) {
    add(input.profile);
  } else {
    for (const name of input.profileOrder ?? []) add(name);
    for (const name of present) add(name);
    for (const name of Object.keys(input.sessionGroups ?? {})) add(name);
    for (const name of folder ?? []) add(name);
  }
  const allowed = input.profile === null && input.filters && input.filters.profiles.length
    ? new Set(input.filters.profiles)
    : null;

  const items: SplitItem[] = [];
  const loose: Record<'unread' | 'read', SessionRowModel[]> = { unread: [], read: [] };
  const runningSessions: FeedSession[] = [];

  // The desktop pane's own order (plugin.js `bucketSessions`): a box is drawn ONCE, whole, with its
  // members sub-divided into running → unread → read; only the UNGROUPED sessions fall under the
  // list-level Unread / Read headers, and Running is the pinned dock at the bottom.
  for (const profile of order) {
    if (allowed && !allowed.has(profile)) continue;
    let mine = list.filter((session) => profileOf(session) === profile);
    if (input.profile === null && !mine.length) {
      // A profile with groups but no session in hand still paints its boxes (0 members).
      const state = input.sessionGroups?.[profile];
      if (!state || !state.groups.length) continue;
    }
    const mode = sessionSortModeFor(input.sessionSort ?? undefined, profile);
    mine = sortSessions(mine, mode, input.sessionOrder?.[profile]);
    const models = modelsFor(mine);
    const byId = new Map(models.map((model) => [model.id, model]));
    const sessionById = new Map(mine.map((session) => [session.id, session]));
    const blocks = sessionGroupBlocks(models, input.sessionGroups ?? undefined, profile);
    for (const block of blocks) {
      if (block.group) {
        const drawn = block.sessionIds
          .map((id) => byId.get(id))
          .filter((model): model is SessionRowModel => Boolean(model));
        const buckets = (['running', 'unread', 'read'] as const)
          .map((bucket) => ({
            bucket,
            sessions: drawn.filter((model) => {
              const session = sessionById.get(model.id);
              return session ? bucketOf(session, input.live, input.working) === bucket : false;
            }),
          }))
          .filter((group) => group.sessions.length);
        items.push({
          kind: 'groupbox',
          key: `group:${profile}:${block.id}`,
          profile,
          id: block.id,
          name: block.name,
          color: block.group.color ?? null,
          count: drawn.length,
          collapsed: block.collapsed,
          buckets: block.collapsed ? [] : buckets,
        });
      } else {
        for (const id of block.sessionIds) {
          const model = byId.get(id);
          if (!model) continue;
          const session = sessionById.get(model.id);
          const bucket = session ? bucketOf(session, input.live, input.working) : 'read';
          if (bucket === 'running') runningSessions.push(session!);
          else if (bucket === 'unread') loose.unread.push(model);
          else loose.read.push(model);
        }
      }
    }
  }

  for (const bucket of ['unread', 'read'] as const) {
    const rows = loose[bucket];
    if (!rows.length) continue;
    items.push({ kind: 'header', key: `header:${bucket}`, bucket, count: rows.length });
    for (const model of rows) {
      items.push({ kind: 'session', key: `session:${bucket}:${model.profile}:${model.id}`, model });
    }
  }

  return { items, running: modelsFor(runningSessions) };
}
