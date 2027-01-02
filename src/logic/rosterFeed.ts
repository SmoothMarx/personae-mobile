/**
 * The roster model — everything the main screen renders, as pure data.
 *
 * This is the piece that makes the 0.5.0 shape testable offline. `app/index.tsx` becomes a renderer
 * over the value this module returns, so "cron is not in the feed", "a failed profile list does not
 * invent a contact", "search reveals the matching sessions under their profile" and "expansion is
 * per-profile" are all assertable without a device, a renderer or a live box.
 *
 * Fidelity note: the reference of record is `hermes-desktop-plugins/personae/plugin.js` — the rail
 * (`SESSIONS_PER_PROFILE`, preview + age per face), `NON_CONVERSATION_SOURCES`:179, `searchInSessions`
 * :1996, and the auto-expand rule (a hit inside a profile is drawn under that profile, so the
 * profile opens).
 *
 * MEASURED CORRECTION (2026-10-11, `logs/roster-2026-10-11.txt`): the brief and the plugin's own
 * comment say the sidebar's `recents` slice carries no cron runs. On the live box it DOES — the
 * slice came back `{desktop: 22, cli: 6, cron: 6, api_server: 1, tui: 1}`. So the filter here is not
 * belt-and-braces: it is load-bearing, and it runs on the `recents` path exactly as it does on the
 * rail path. Never take the slice's name as a guarantee about its contents.
 */

import { formatAge, firstLine, initialOf, toMillis } from '../format';
import { t } from '../i18n';
import type { HermesSession } from '../api/client';
import type { ProfileInfo } from '../api/backend';
import type { SessionTypes } from '../settings';
import type { DotState, Rollup } from './lights';
import { IDLE_ROLLUP, dotStateFor, profileRollup, sessionDotStateFor, type SessionDotState } from './lights';
import { sessionTitle, toRow, type SessionRow } from './roster';
import type { SectionsModel, SortMode } from './sections';
import { UNASSIGNED, sectionOf } from './sections';
import { sessionSortModeFor, sortSessions, type SessionSortMode } from './sessionSort';
import { rowIdentities } from './identity';

/** A session as the roster sees it — the rail tags every row with the profile it came from. */
export type FeedSession = HermesSession & { profile?: string | null };

/**
 * The sources that are RUNS, never conversations a human resumes, each with the bucket it belongs to.
 *
 * **This table is the whole classification.** Its first job is fidelity to the plugin
 * (`NON_CONVERSATION_SOURCES`, plugin.js:179) plus the sources measured on the live box: `cron` and
 * `cron_output` are the same run family (one is the pane-side token), `webhook` is its own, and
 * `oneshot` — measured 2026-10-12 — is a FOURTH bucket the user asked for by name. Adding a new job-run
 * source is ONE line here, and `NON_CONVERSATION_SOURCES` follows: the four-way split cannot drift from
 * "is this a run".
 */
export const RUN_SOURCES: Record<string, SessionType> = {
  cron: 'cron',
  cron_output: 'cron',
  webhook: 'webhook',
  oneshot: 'oneshot',
};

/** The run sources, as a set — derived from `RUN_SOURCES`, so the two can never disagree. */
export const NON_CONVERSATION_SOURCES = new Set(Object.keys(RUN_SOURCES));

/** A session's `source`, normalised the way the plugin's own comparisons are. */
function sourceOf(session: HermesSession | null | undefined): string {
  return String(session?.source ?? '').trim().toLowerCase();
}

export function isAutomatic(session: HermesSession | null | undefined): boolean {
  return NON_CONVERSATION_SOURCES.has(sourceOf(session));
}

/** The feed: conversations only. This is the function the "no cron in the roster" test pins. */
export function conversations(sessions: FeedSession[]): FeedSession[] {
  return sessions.filter((session) => !isAutomatic(session));
}

/** The runs: what the feed deliberately leaves out, kept reachable under their own profile. */
export function automaticRuns(sessions: FeedSession[]): FeedSession[] {
  return sessions.filter((session) => isAutomatic(session));
}

// ───────────────────────────────────── session types (0.8.0 D, widened in 0.9.1 S4.2) ──

/** The four buckets the "Display session types" checkboxes select between. */
export type SessionType = 'sessions' | 'cron' | 'webhook' | 'oneshot';

/** The order they are drawn in — the user's own order: sessions, cron, webhooks, one-shots. */
export const SESSION_TYPE_ORDER: readonly SessionType[] = ['sessions', 'cron', 'webhook', 'oneshot'];

/**
 * What each bucket means when the setting is missing. Conversations are the default view; every kind of
 * run is opt-in (the operator's "no cron jobs in the session list").
 */
export const SESSION_TYPE_DEFAULT: Record<SessionType, boolean> = { sessions: true, cron: false, webhook: false, oneshot: false };

/**
 * THE classifier — the one place that decides which bucket a session is in, and therefore the one place
 * the roster list and the checkpoint notifications can disagree from. It reads `RUN_SOURCES` through
 * `isAutomatic`, which is itself the only reader of that table, so a new job-run source is added in
 * exactly one line and both features follow.
 *
 * FAIL-OPEN, DELIBERATELY: an unknown `source` is a CONVERSATION. A brand-new source the app has never
 * heard of must not make a real session vanish from the user's list. (Before 0.9.1 the live box's
 * `oneshot` was the example of that rule; the user has since asked for it by name, so it is a bucket now —
 * the rule itself is unchanged.) A source INSIDE the run table always has a bucket: the table is the
 * only thing `isAutomatic` consults, so this lookup cannot miss.
 */
export function sessionTypeOf(session: HermesSession | null | undefined): SessionType {
  if (!isAutomatic(session)) return 'sessions';
  return RUN_SOURCES[sourceOf(session)] ?? 'sessions';
}

/** Is this bucket switched on? A missing key falls back to that bucket's DEFAULT, not to `true`. */
export function sessionTypeEnabled(type: SessionType, types: SessionTypes | null | undefined): boolean {
  const value = types ? types[type] : undefined;
  return typeof value === 'boolean' ? value : SESSION_TYPE_DEFAULT[type];
}

/** Is this session one the user asked to see? */
export function sessionVisible(session: HermesSession | null | undefined, types: SessionTypes | null | undefined): boolean {
  return sessionTypeEnabled(sessionTypeOf(session), types);
}

/** The filter itself. `null`/`undefined` means "no opinion" and passes everything through. */
export function filterSessionTypes<T extends FeedSession>(sessions: T[], types: SessionTypes | null | undefined): T[] {
  if (!types) return sessions;
  return sessions.filter((session) => sessionVisible(session, types));
}

/** Are ANY types selected? All four off is a legal state the list has to explain. */
export function anySessionType(types: SessionTypes | null | undefined): boolean {
  return SESSION_TYPE_ORDER.some((type) => sessionTypeEnabled(type, types));
}

/** The four checkboxes, as data — what Settings renders and what Phase H respects. */
export function sessionTypeChoices(types: SessionTypes | null | undefined): { id: SessionType; enabled: boolean }[] {
  return SESSION_TYPE_ORDER.map((id) => ({ id, enabled: sessionTypeEnabled(id, types) }));
}

export function profileOf(session: FeedSession): string {
  const name = String(session.profile ?? '').trim();
  return name || 'default';
}

/** Newest first, by `last_active` then `started_at`. Undated rows keep their relative order. */
export function byActivity(a: HermesSession, b: HermesSession): number {
  const left = toMillis(a.last_active ?? a.started_at) ?? 0;
  const right = toMillis(b.last_active ?? b.started_at) ?? 0;
  return right - left;
}

/** Group the feed by the profile each session belongs to. */
export function groupByProfile(sessions: FeedSession[]): Record<string, FeedSession[]> {
  const out: Record<string, FeedSession[]> = {};
  for (const session of sessions) {
    const name = profileOf(session);
    (out[name] ??= []).push(session);
  }
  for (const list of Object.values(out)) list.sort(byActivity);
  return out;
}

// ────────────────────────────────────────────────────────── contacts (F7) ──

export type RosterContact = {
  name: string;
  label: string;
  isDefault: boolean;
  hasAvatar: boolean | null;
  model?: string | null;
  provider?: string | null;
  gatewayRunning?: boolean;
};

export type ContactsResult = {
  contacts: RosterContact[];
  /** Non-null when the surface HAS profiles but the list would not load — never swallowed. */
  error: unknown | null;
  /** True when the list came from the server; false when it is the declared fallback. */
  fromServer: boolean;
};

/**
 * The F7 rule, as a function.
 *
 *  * a surface WITH a profile route that answers: the server's own rows;
 *  * a surface WITH a profile route that FAILS: **no contacts at all** and the error handed back —
 *    the screen shows the connectivity banner and the real error. It must never fabricate a
 *    one-contact roster, because the user cannot then tell "no profiles" from "not connected".
 *  * a surface with NO profile route (the legacy `:9222` api_server): the user's own declared
 *    profiles are the honest answer, and they are labelled as declared, not discovered.
 */
export function rosterContacts(input: {
  hasProfiles: boolean;
  profiles: ProfileInfo[];
  declared: string[];
  error?: unknown | null;
}): ContactsResult {
  if (input.hasProfiles) {
    if (input.profiles.length) {
      return {
        contacts: input.profiles.map((row) => ({
          name: row.name,
          label: row.label || row.name,
          isDefault: row.isDefault,
          hasAvatar: row.hasAvatar ?? null,
          model: row.model,
          provider: row.provider,
          gatewayRunning: row.gatewayRunning,
        })),
        error: null,
        fromServer: true,
      };
    }
    return { contacts: [], error: input.error ?? null, fromServer: false };
  }
  return {
    contacts: input.declared.map((name) => ({
      name,
      label: name,
      isDefault: name === 'default',
      hasAvatar: null,
    })),
    error: null,
    fromServer: false,
  };
}

// ────────────────────────────────────────────────────────────── search ──

export type SearchHit = {
  profile: string;
  sessionId: string;
  snippet: string;
  source: 'metadata' | 'body';
};

export type SearchResult = {
  needle: string;
  /** Sessions that matched the local metadata sweep (title / preview / id). */
  hits: SearchHit[];
  /** Profiles revealed by a *body* hit on the server — the ones that must auto-expand. */
  bodyProfiles: string[];
  /** Every profile whose name matched the needle. */
  profileHits: string[];
  /** Profiles that must be expanded because a hit lives inside them (the plugin's rule). */
  autoExpand: string[];
  /** Body hits the server returned whose session is not in the loaded feed — say so, don't guess. */
  unplaced?: number;
};

export function normalizeNeedle(needle: string): string {
  return needle.trim().toLowerCase();
}

/** Does a session's *metadata* match? (The local sweep; bodies need the server, see below.) */
export function sessionMatches(session: FeedSession, needle: string): boolean {
  const q = normalizeNeedle(needle);
  if (!q) return false;
  const haystack = [session.title, session.preview, session.id].map((value) => String(value ?? '').toLowerCase());
  return haystack.some((value) => value.includes(q));
}

export function profileMatches(profile: { name: string; label: string }, needle: string): boolean {
  const q = normalizeNeedle(needle);
  if (!q) return false;
  return profile.name.toLowerCase().includes(q) || profile.label.toLowerCase().includes(q);
}

/**
 * The search plan: which requests one settled query makes.
 *
 * Measured on the live box (2026-10-11, `logs/roster-2026-10-11.txt`):
 *   `…/search?q=plugin&profile=all` → **404** `{"detail":"Profile 'all' does not exist."}`
 *   `…/search?q=plugin&profile=cora` → 200, results
 *   `…/search?q=plugin`              → 200, results — an OMITTED profile serves the whole box
 *
 * So the default plan is **ONE server-wide request**, whatever the number of profiles. That is the
 * answer to R5's "must not fire 22 requests per keystroke" — it is one request per *settled* query,
 * and the results are attributed to profiles locally by `attributeBodyHits`.
 *
 * `perProfile: true` keeps the other route available (one request per profile, for a caller that
 * wants the server to do the scoping). It is deduped and capped, so even that path cannot fan out
 * without bound.
 */
export function bodySearchPlan(
  profiles: string[],
  needle: string,
  options: { perProfile?: boolean; cap?: number } = {},
): string[] {
  const q = normalizeNeedle(needle);
  if (!q) return [];
  if (!options.perProfile) return [''];
  if (!profiles.length) return [];
  const cap = options.cap ?? 32;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const profile of profiles) {
    const name = String(profile || 'default');
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Attribute server body hits to the profile that owns the session.
 *
 * The response carries only `session_id`, so the profile comes from the feed the app already holds.
 * A hit whose session is not in the loaded feed cannot be placed under a face, and it is DROPPED
 * rather than guessed at — `unplaced` counts them so the screen can say so out loud.
 */
export function attributeBodyHits(
  sessions: (HermesSession & { profile?: string | null })[],
  hits: { session_id: string; snippet?: string; role?: string }[],
): { perProfile: Record<string, { session_id: string; snippet: string }[]>; unplaced: number } {
  const owner = new Map<string, string>();
  for (const session of sessions) owner.set(session.id, profileOf(session));
  const perProfile: Record<string, { session_id: string; snippet: string }[]> = {};
  let unplaced = 0;
  for (const hit of hits ?? []) {
    const id = String(hit?.session_id ?? '');
    if (!id) continue;
    const profile = owner.get(id);
    if (!profile) {
      unplaced += 1;
      continue;
    }
    (perProfile[profile] ??= []).push({ session_id: id, snippet: String(hit.snippet ?? '') });
  }
  return { perProfile, unplaced };
}

/** Fold server body hits into the sweep's result — the plugin's `mergeBodyHits`, kept as data. */
export function mergeBodyHits(
  result: SearchResult,
  perProfile: Record<string, { session_id?: string; snippet?: string }[]>,
  unplaced = 0,
): SearchResult {
  const hits = [...result.hits];
  const bodyProfiles = new Set(result.bodyProfiles);
  const known = new Set(hits.map((hit) => `${hit.profile}\u0000${hit.sessionId}`));
  for (const [profile, rows] of Object.entries(perProfile)) {
    for (const row of rows ?? []) {
      const sessionId = String(row?.session_id ?? '');
      if (!sessionId) continue;
      const key = `${profile}\u0000${sessionId}`;
      if (known.has(key)) continue;
      known.add(key);
      bodyProfiles.add(profile);
      hits.push({
        profile,
        sessionId,
        snippet: String(row.snippet ?? '').replace(/>>>|<<</g, ''),
        source: 'body',
      });
    }
  }
  const autoExpand = Array.from(new Set([...result.autoExpand, ...bodyProfiles, ...hits.map((hit) => hit.profile)]));
  return { ...result, hits, bodyProfiles: Array.from(bodyProfiles), autoExpand, unplaced: (result.unplaced ?? 0) + unplaced };
}

/**
 * The whole search: the metadata sweep over the loaded feed, the profile-name sweep, and the
 * auto-expand set. The body pass is merged in afterwards by `mergeBodyHits` once the server answers.
 */
export function searchRoster(input: {
  needle: string;
  profiles: { name: string; label: string }[];
  sessions: FeedSession[];
  sections?: SectionsModel;
}): SearchResult {
  const needle = normalizeNeedle(input.needle);
  if (!needle) return { needle: '', hits: [], bodyProfiles: [], profileHits: [], autoExpand: [] };

  const hits: SearchHit[] = [];
  for (const session of conversations(input.sessions)) {
    if (!sessionMatches(session, needle)) continue;
    hits.push({
      profile: profileOf(session),
      sessionId: session.id,
      snippet: firstLine(String(session.preview ?? session.title ?? '')),
      source: 'metadata',
    });
  }
  const profileHits = input.profiles.filter((row) => profileMatches(row, needle)).map((row) => row.name);
  // The plugin's rule, exactly: a hit inside a profile is shown under it, so the profile opens.
  const autoExpand = Array.from(new Set([...hits.map((hit) => hit.profile), ...profileHits]));
  return { needle, hits, bodyProfiles: [], profileHits, autoExpand };
}

// ───────────────────────────────────────────────────────────── roster ──

export type ColourModel = {
  /** profile -> swatch */
  profiles: Record<string, string>;
  /** profile -> session id -> swatch (a session colour beats its profile's) */
  sessions: Record<string, Record<string, string>>;
  /** section id -> swatch — the middle layer, kept for fidelity with the desktop pane. */
  groups?: Record<string, string>;
};

export const EMPTY_COLOURS: ColourModel = { profiles: {}, sessions: {}, groups: {} };

/**
 * The thin alias R6 asks for: whatever the surface ends up exposing, this is the one place that
 * knows how to read it. A missing model, a missing profile and a missing session all resolve to
 * `null` — never an invented hue, never a crash.
 *
 * Override order is the plugin's (README "Colour"): a session colour beats everything, a profile
 * colour beats the neutral default. The group layer is deliberately NOT consulted here — it is
 * keyed by section, not by profile, and the caller that knows the section passes the merged value.
 */
export function coloursFor(model: ColourModel | null | undefined, profile: string, sessionId?: string): string | null {
  if (!model) return null;
  if (sessionId) {
    const perSession = model.sessions?.[profile]?.[sessionId];
    if (perSession) return perSession;
  }
  return model.profiles?.[profile] ?? null;
}

export type RosterProfileRow = {
  name: string;
  label: string;
  isDefault: boolean;
  hasAvatar: boolean | null;
  model?: string | null;
  provider?: string | null;
  /** The swatch this row paints with (session colours are resolved per session row). */
  color: string | null;
  sectionId: string;
  expanded: boolean;
  /** Revealed by search although it would otherwise be hidden. */
  hidden: boolean;
  /** Latest conversation's preview, for the collapsed row. */
  preview: string;
  age: string;
  dot: Rollup;
  lastActiveMs: number | null;
  /**
   * 0.17.0 — how many sessions this profile HAS on the list, independent of whether the row is
   * expanded. `sessions` is empty for a collapsed row (nothing is drawn under it), so it cannot answer
   * the filters' "has / has not visible sessions" question; this can.
   */
  sessionCount: number;
  /** Conversations, newest first. Only the *expanded* set is rendered in full. */
  sessions: SearchHit[];
  /** Job runs (cron/webhook), shown under their own profile, marked automatic. */
  automatic: SearchHit[];
};

export type RosterModel = {
  rows: RosterProfileRow[];
  /** How many sessions the sweep found, for "n resultados". */
  matches: number;
  /** Profiles the search must open (empty when there is no query). */
  autoExpand: string[];
  /** True when the response carried at least one cron/webhook run, whatever we did with it. */
  automaticSeen: number;
  /**
   * 0.8.0 D, widened in 0.9.1 S4.2: runs the response carried that the type filter hid. Non-zero only
   * when the user left some run type unchecked, and it exists so the list can SAY they are being hidden
   * instead of looking like the box has no scheduled work at all.
   */
  automaticHidden: number;
};

function toHit(session: FeedSession, profile: string): SearchHit {
  const row = toRow(session, 0);
  return { profile, sessionId: session.id, snippet: row.preview || row.title, source: 'metadata' };
}

/**
 * 0.14.0 W2 — a session's identity as the ROSTER uses it: the same pair the row key is built from
 * (`session:${session.profile}:${session.id}` — `src/roster/useRoster.ts`). ONE place decides what
 * "the same session" means, so "one drawn row" and "one React key" can never drift apart. A session
 * with no `profile` is the default profile's, which is what the row key draws too.
 */
export function sessionIdentity(session: { id?: unknown; profile?: unknown } | null | undefined): string {
  return `${String(session?.profile ?? 'default')}\u0000${String(session?.id ?? '')}`;
}

/**
 * 0.14.0 W2 — the pages a refresh must RE-FETCH: the profiles that are open (expanded) and whose
 * lazily-loaded page the refresh is about to drop. `loaded` is the list of profiles that HAVE a page
 * in hand, so this is the intersection — profiles that are open but never loaded have nothing to
 * re-fetch, and profiles that have a page but are closed must not be fetched at all (`openProfile`'s
 * lazy-on-open rule stays exactly as it was).
 */
export function pagesToRefetch(expanded: Iterable<string>, loaded: Iterable<string>): string[] {
  const open = new Set(expanded);
  return [...loaded].filter((name) => open.has(name));
}

/**
 * 0.14.0 W2 — fetch the pages a refresh dropped, as the record `loaded` becomes. A page whose fetch
 * FAILS is absent rather than empty: the row falls back to the recents slice exactly as before,
 * instead of rendering a profile with no sessions under it.
 */
export async function refetchPages(
  fetch: (name: string, limit: number) => Promise<FeedSession[]>,
  names: string[],
  limit: number,
): Promise<Record<string, FeedSession[]>> {
  const entries = await Promise.all(
    names.map(async (name) => {
      try {
        return [name, await fetch(name, limit)] as const;
      } catch {
        return null;
      }
    }),
  );
  const out: Record<string, FeedSession[]> = {};
  for (const entry of entries) if (entry) out[entry[0]] = entry[1];
  return out;
}

/**
 * Build the roster.
 *
 * `sessions` is whatever the surface handed over — the sidebar's `recents` slice, or a scoped page
 * per profile. Job runs are separated here rather than filtered at the call site, so every caller
 * gets the same guarantee.
 */
export function buildRoster(input: {
  contacts: RosterContact[];
  sessions: FeedSession[];
  expanded: Set<string> | string[];
  hidden?: Set<string> | string[];
  colours?: ColourModel | null;
  sections?: SectionsModel;
  sort?: Record<string, SortMode>;
  search?: SearchResult | null;
  lastSeen?: Record<string, number>;
  /**
   * 0.16.0 W1 — the sessions holding an OPEN server→client request (a clarify question or an
   * approval). Their dot is amber without waiting for the row's `waiting` flag or a poll.
   */
  live?: ReadonlySet<string> | null;
  now?: number;
  /** How many sessions of a profile are drawn before the rest are left to the lazy page. */
  perProfile?: number;
  /** Sessions fetched per profile on demand (R9) — merged in when the user expands the row. */
  loaded?: Record<string, FeedSession[]>;
  /**
   * 0.8.0 D: which session types the list draws. Absent means "no opinion" — every type shows, so
   * the 0.7.0 call sites keep their exact behaviour. Search is deliberately NOT gated by this: it
   * reveals a hidden type rather than losing it.
   */
  sessionTypes?: SessionTypes | null;
  /**
   * 0.17.0 — SESSION sort, per profile (`session-sort-v1`). Absent means `activity`, which is the
   * order 0.16.0 drew: additive by construction. Applied to the list BEFORE anything partitions it,
   * which is what makes grouping and sorting independent.
   */
  sessionSort?: Record<string, SessionSortMode>;
  /** 0.17.0 — a profile's saved session order (the pane's `session-order-v1`), used by `manual` only. */
  sessionOrder?: Record<string, string[]>;
  /**
   * 0.17.0 — draw sessions the pane flags `hidden`.
   *
   * ABSENT MEANS TRUE, so every pre-0.17 call site keeps drawing exactly what it drew. The roster
   * passes `prefs.filters.hidden`, whose default is `false` — and that default is still additive: the
   * gateway's `session.list` excludes hidden rows unless `include_hidden` is asked for, so 0.16.0 was
   * never handed one. The axis earns its place the moment a page DOES carry one.
   */
  includeHiddenSessions?: boolean;
}): RosterModel {
  const now = input.now ?? Date.now();
  const expanded = input.expanded instanceof Set ? input.expanded : new Set(input.expanded ?? []);
  const hidden = input.hidden instanceof Set ? input.hidden : new Set(input.hidden ?? []);
  const sections = input.sections;
  const perProfile = input.perProfile ?? 10;
  const search = input.search ?? null;
  const needle = search?.needle ?? '';
  const types = input.sessionTypes ?? null;
  /** Runs the filter HIDES. Zero when the caller has no opinion (the 0.7.0 call sites). */
  const runVisible = (session: HermesSession) => (types ? sessionTypeEnabled(sessionTypeOf(session), types) : true);

  /**
   * 0.14.0 W2 — the feed's merge is its ONLY writer, and it is UNIQUE by session.
   *
   * `input.sessions` is the recents slice — which for a busy profile ALREADY contains that profile's
   * newest sessions — and `input.loaded[profile]` is the profile's own lazily-loaded page, fetched when
   * the row is opened. The two overlap by construction, so appending one to the other drew the same
   * session twice; and because every row is keyed `session:<profile>:<id>`, the duplicate was not only
   * visible but **two rows with one React key**. Deduping HERE, not in a row builder, is what keeps the
   * search path from disagreeing about what a session is.
   *
   * The FIRST occurrence's position is kept: a session the recents slice already placed (the more
   * recent ordering) does not move down just because a page also lists it.
   */
  const merged: FeedSession[] = [];
  const seen = new Set<string>();
  for (const session of [...input.sessions, ...Object.values(input.loaded ?? {}).flat()]) {
    const key = sessionIdentity(session);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(session);
  }
  const feed = conversations(merged);
  const runs = automaticRuns(merged);
  const byProfile = groupByProfile(feed);
  const runsByProfile = groupByProfile(runs);
  const hitIds = new Map<string, SearchHit>();
  for (const hit of search?.hits ?? []) hitIds.set(`${hit.profile}\u0000${hit.sessionId}`, hit);

  const rows: RosterProfileRow[] = [];
  let matches = 0;

  for (const contact of input.contacts) {
    const name = contact.name;
    const all = byProfile[name] ?? [];
    // Every conversation, whatever the type filter says: this is the SEARCH corpus, so hiding a
    // type from the default view can never make it unreachable by search.
    const visible = filterSessionTypes(all, types).filter(
      (session) => input.includeHiddenSessions !== false || session.hidden !== true,
    );
    const searching = Boolean(needle);
    const profileHit = Boolean(search?.profileHits.includes(name));
    const sessionHits = all.filter((session) => hitIds.has(`${name}\u0000${session.id}`));
    const bodyHits = (search?.hits ?? []).filter((hit) => hit.profile === name && hit.source === 'body');

    if (searching && !profileHit && !sessionHits.length && !bodyHits.length) continue;

    matches += sessionHits.length + bodyHits.length;

    // A row's preview, age and light describe what is actually ON the list, so they come from the
    // visible set — except while searching, when a revealed hidden session is exactly the point.
    // Note this stays in ACTIVITY order even when the list is drawn by another mode: the preview is
    // the profile's latest session, not whichever row the sort put first.
    const shown = searching ? all : visible;
    const latest = shown[0];
    const alreadyOpen = expanded.has(name) || Boolean(search?.autoExpand.includes(name));
    const isHidden = hidden.has(name) && !searching;
    /**
     * 0.17.0 — SORT, THEN PARTITION. The order is chosen per profile here, on the list the row is
     * about to draw, and it happens BEFORE `sessionGroupBlocks` cuts the ids into headings
     * (`src/roster/useRoster.ts`) — so a user can pick `name` and still get their Group boxes, with
     * the sessions inside each box in name order. Sorting and grouping are independent by
     * construction, not by convention.
     *
     * The slice comes AFTER the sort: with `messages`, "the ten most-used sessions" and "the ten
     * newest, then sorted among themselves" are different answers, and the first is the one the mode
     * promises.
     */
    const drawable = searching && !profileHit ? all : visible;
    const ordered = sortSessions(
      drawable,
      sessionSortModeFor(input.sessionSort, name),
      input.sessionOrder?.[name],
    );
    const rowsForProfile = alreadyOpen ? (searching && !profileHit ? ordered : ordered.slice(0, perProfile)) : [];
    const rowSessions: SearchHit[] = rowsForProfile.map((session) => {
      const hit = hitIds.get(`${name}\u0000${session.id}`);
      if (hit) return { ...hit, snippet: hit.snippet || firstLine(String(session.preview ?? '')) };
      return toHit(session, name);
    });
    // A body hit whose session is not in the loaded page still has to be visible: it is why the
    // profile opened at all.
    for (const hit of bodyHits) {
      if (!rowSessions.some((row) => row.sessionId === hit.sessionId)) rowSessions.push(hit);
    }

    rows.push({
      name,
      label: contact.label,
      isDefault: contact.isDefault,
      hasAvatar: contact.hasAvatar,
      model: contact.model,
      provider: contact.provider,
      color: coloursFor(input.colours ?? null, name),
      sectionId: sections ? sectionOf(sections, name) : UNASSIGNED,
      expanded: alreadyOpen,
      hidden: isHidden,
      preview: latest ? firstLine(String(latest.preview ?? latest.title ?? '')) : '',
      age: latest ? formatAge(toMillis(latest.last_active ?? latest.started_at), now) : '',
      dot: profileRollup(shown, input.lastSeen?.[name] ?? 0, input.live ?? null),
      lastActiveMs: latest ? toMillis(latest.last_active ?? latest.started_at) : null,
      sessionCount: visible.length,
      sessions: searching ? rowSessions : rowsForProfile.length ? rowSessions : [],
      automatic: (runsByProfile[name] ?? [])
        .filter(runVisible)
        .slice(0, perProfile)
        .map((session) => ({ ...toHit(session, name), source: 'metadata' as const })),
    });
  }

  const sort = input.sort ?? {};
  const mode: SortMode = sort.all ?? 'activity';
  /**
   * MANUAL IS A MODE, NOT A FALLTHROUGH (0.16.0).
   *
   * Until now nothing read `sections.order`, so `manual` — the mode the desktop writes the moment a
   * profile is dragged — fell through to the activity comparator and silently behaved as `activity`.
   * That made every mode interchangeable and made "why does it not follow my drag?" unanswerable.
   * Order: named ids in their saved sequence, then everything the order has never seen, still by
   * activity (a brand-new profile must not be parked at the bottom of a long saved order).
   */
  const manualOrder = input.sections?.order?.all ?? [];
  const manualIndex = new Map(manualOrder.map((name, index) => [name, index]));
  const byActivity = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    (b.lastActiveMs ?? 0) - (a.lastActiveMs ?? 0);

  rows.sort((a, b) => {
    if (mode === 'name') return a.label.localeCompare(b.label, 'pt');
    if (mode === 'sessions') return b.sessions.length - a.sessions.length;
    if (mode === 'manual') {
      const ai = manualIndex.get(a.name);
      const bi = manualIndex.get(b.name);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return byActivity(a, b);
    }
    return byActivity(a, b);
  });

  return { rows, matches, autoExpand: search?.autoExpand ?? [], automaticSeen: runs.length, automaticHidden: runs.length - runs.filter(runVisible).length };
}

/** A session row's display model, with the colour that fills it and its own dot. */
export type SessionRowModel = SessionRow & {
  profile: string;
  /**
   * The id a tap must OPEN. `id` is the row's identity for storage (drafts, read state, group keys);
   * `openId` is the live continuation — `resolved_id` when core reports one, else the id itself. When a
   * conversation is branched or compacted, opening `id` lands on the ancestor's dead history.
   */
  openId: string;
  state: SessionDotState;
  color: string | null;
  /**
   * 0.18.1 — every id this row answers to (its compression lineage), so a group membership, a saved
   * order or an Apropos link keyed by an id a compaction has since retired still matches it.
   */
  identities: string[];
};

export function sessionRowModels(
  hits: SearchHit[],
  sessions: FeedSession[],
  colours: ColourModel | null | undefined,
  now = Date.now(),
  live?: ReadonlySet<string> | null,
  working?: ReadonlySet<string> | null,
): SessionRowModel[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  return hits.map((hit) => {
    const session = byId.get(hit.sessionId);
    const base = session
      ? toRow(session, 0, now)
      : {
          id: hit.sessionId,
          title: hit.snippet || hit.sessionId,
          preview: hit.snippet,
          initial: initialOf(hit.snippet || hit.sessionId),
          age: '',
          date: '',
          count: '',
          model: '',
          pinned: false,
          isNew: false,
        };
    return {
      ...base,
      // 0.18.1 — the live continuation, when core names one.
      openId: String((session as { resolved_id?: string | null } | undefined)?.resolved_id || hit.sessionId),
      profile: hit.profile,
      state: sessionDotStateFor(session ?? null, live, working),
      color: coloursFor(colours, hit.profile, hit.sessionId),
      // A hit whose session is not in the loaded feed still answers to its own id — one identity, never
      // an empty set, so the row can never become unmatchable.
      identities: [...rowIdentities(session ?? hit.sessionId)],
    };
  });
}

export { IDLE_ROLLUP };
