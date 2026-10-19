/**
 * Roster FILTERS (0.17.0) — the pane's `filters-v1`, and the three independent axes Pedro asked for
 * ("you can choose any of the grouping options, applicable to all the sorting options").
 *
 * The document is the pane's, not one invented here. `ui_state.SHARED_KEYS` accepts `filters-v1`, and
 * its shape is one object with four keys:
 *
 *   { "kind": "all" | "withSessions" | "noSessions",
 *     "activity": "all" | "activeNow" | "recentlyActive" | "older",
 *     "profiles": ["<profile>", ...],          // empty = every profile
 *     "hidden": false }                        // include what the pane hides
 *
 * The axes are INDEPENDENT: each is tested on its own and each one that is off the default narrows the
 * list. `isDefaultFilters` is the identity, and `filterProfileRows` short-circuits on it — so a user who
 * sets nothing sees 0.16.0's list exactly, which is this release's additivity rule made structural
 * rather than remembered.
 *
 * THE ONE HONEST ASYMMETRY (stated here and in the report): `hidden` acts on SESSIONS flagged
 * `hidden: true` in the feed, never on the phone's own hidden PROFILES. A profile the user put away is
 * drawn in 0.16.0 with its `Unhide` verb one long-press away; removing it at the default
 * (`hidden: false`) would strand that verb, and a filter must not make a control unreachable. The
 * gateway already excludes hidden sessions from `session.list` unless asked (`include_hidden`), so at
 * the default nothing that 0.16.0 drew disappears.
 */

export const FILTERS_SYNC_KEY = 'filters-v1';
export const FILTERS_STORE_KEY = 'personae.filters.v1';

export const ROSTER_FILTER_KINDS = ['all', 'withSessions', 'noSessions'] as const;
export type RosterFilterKind = (typeof ROSTER_FILTER_KINDS)[number];

export const ROSTER_FILTER_ACTIVITIES = ['all', 'activeNow', 'recentlyActive', 'older'] as const;
export type RosterFilterActivity = (typeof ROSTER_FILTER_ACTIVITIES)[number];

export type RosterFilters = {
  kind: RosterFilterKind;
  activity: RosterFilterActivity;
  /** Whitelist when non-empty; empty means every profile. */
  profiles: string[];
  /** Include the sessions the pane hides. */
  hidden: boolean;
};

/** The default is the identity filter — the 0.16.0 list, by construction. */
export const DEFAULT_FILTERS: RosterFilters = { kind: 'all', activity: 'all', profiles: [], hidden: false };

/** "Active now" is the last five minutes; "recently active" is the rest of the last day. */
export const ACTIVE_NOW_MS = 5 * 60 * 1000;
export const RECENTLY_ACTIVE_MS = 24 * 60 * 60 * 1000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function isFilterKind(value: unknown): value is RosterFilterKind {
  return typeof value === 'string' && (ROSTER_FILTER_KINDS as readonly string[]).includes(value);
}

export function isFilterActivity(value: unknown): value is RosterFilterActivity {
  return typeof value === 'string' && (ROSTER_FILTER_ACTIVITIES as readonly string[]).includes(value);
}

/**
 * Coerce anything into a legal document. Total: an unknown kind/activity degrades to `all` (never
 * throws, never trusts a stale mode), a profile list keeps unique non-blank names, and `hidden` is true
 * only for a literal `true` — `"yes"`, `1` and `{}` all read as off rather than as a surprise filter.
 */
export function normalizeFilters(value: unknown): RosterFilters {
  const source = asRecord(value);
  const kind = isFilterKind(source.kind) ? source.kind : 'all';
  const activity = isFilterActivity(source.activity) ? source.activity : 'all';
  const profiles: string[] = [];
  if (Array.isArray(source.profiles)) {
    for (const entry of source.profiles) {
      const name = String(entry ?? '').trim();
      if (name && !profiles.includes(name)) profiles.push(name);
    }
  }
  return { kind, activity, profiles, hidden: source.hidden === true };
}

export function isDefaultFilters(filters: RosterFilters | null | undefined): boolean {
  if (!filters) return true;
  return (
    filters.kind === 'all' && filters.activity === 'all' && !filters.profiles.length && filters.hidden === false
  );
}

/** How many axes are off the default — the badge on the entry point. 0…4, never a lie. */
export function activeFilterCount(filters: RosterFilters | null | undefined): number {
  const value = filters ?? DEFAULT_FILTERS;
  return (
    (value.kind !== 'all' ? 1 : 0) +
    (value.activity !== 'all' ? 1 : 0) +
    (value.profiles.length ? 1 : 0) +
    (value.hidden ? 1 : 0)
  );
}

/** The bucket a `lastActiveMs` falls in. Undated is `older`: it is certainly not recent activity. */
export function activityBucket(lastActiveMs: number | null | undefined, now: number): Exclude<RosterFilterActivity, 'all'> {
  if (lastActiveMs === null || lastActiveMs === undefined || !Number.isFinite(lastActiveMs)) return 'older';
  const age = now - lastActiveMs;
  // A timestamp in the future (clock skew, a server ahead of the phone) is still "active now".
  if (age <= ACTIVE_NOW_MS) return 'activeNow';
  if (age <= RECENTLY_ACTIVE_MS) return 'recentlyActive';
  return 'older';
}

/** The fields the filter reads. A row without `sessionCount` falls back to its drawn list length. */
export type FilterableProfileRow = {
  name: string;
  sessionCount?: number;
  sessions?: unknown[];
  lastActiveMs?: number | null;
};

/** Does this profile row survive every axis that is set? Each axis is independent. */
export function keepsProfile(row: FilterableProfileRow, filters: RosterFilters, now: number): boolean {
  if (filters.profiles.length && !filters.profiles.includes(row.name)) return false;

  const count = typeof row.sessionCount === 'number' ? row.sessionCount : Array.isArray(row.sessions) ? row.sessions.length : 0;
  if (filters.kind === 'withSessions' && count < 1) return false;
  if (filters.kind === 'noSessions' && count > 0) return false;

  if (filters.activity !== 'all' && activityBucket(row.lastActiveMs, now) !== filters.activity) return false;

  return true;
}

/** The whole application, as data. The default is the identity — no filtering code runs at all. */
export function filterProfileRows<T extends FilterableProfileRow>(
  rows: readonly T[],
  filters: RosterFilters | null | undefined,
  now: number,
): T[] {
  if (isDefaultFilters(filters)) return [...rows];
  return rows.filter((row) => keepsProfile(row, filters as RosterFilters, now));
}
