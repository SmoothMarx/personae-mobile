/**
 * `useRoster` — the one place the roster's data comes from.
 *
 * The screen renders; this hook decides. Everything that could be got wrong about the 0.5.0 shape
 * is expressed here in terms of the pure modules (`rosterFeed`, `sections`, `lights`,
 * `rosterPrefs`), so the screen has no opinion about cron runs, groups, search or the lights.
 *
 * Load strategy (R9) — 22 profiles, 1771 sessions, and no fan-out on the first paint:
 *   1. ONE call for the profiles (`/api/profiles`);
 *   2. ONE call for the batched slices (`/api/profiles/sessions/sidebar`) — `recents` is the feed,
 *      `cron` is where the job runs live, and neither is a per-profile request;
 *   3. a lazily fetched page per profile, only when the user opens that row.
 * Avatars keep their own background probe (F1) and never block any of it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Alert } from 'react-native';
import { useRouter } from 'expo-router';

import type { MessageHit, ProfileInfo } from '../api/backend';
// 0.16.0 W1 — the live requests drive the amber dot; a subscription (not a poll) repaints the roster
// the moment one arrives or settles.
import { liveRequestSessions, subscribeLiveRequests, activeListError } from '../api/backend';
import { noteLiveProbe } from '../logic/liveProbe';
import { normalizeError, type ApiError } from '../api/errors';
import { useConnectivity } from '../ConnectivityContext';
import { log } from '../logging';
import { t, useLanguage } from '../i18n';
import { applyShared, sharedFromPrefs, useUiSync } from '../sync/useUiSync';
import { usePreferencesSync } from '../sync/usePreferencesSync';
// 0.22.0 — ENTRY_WISE_KEYS is the one key the sync adopts but never pushes from a prefs edit
// (`writeAproposLink` is its only writer).
import { ENTRY_WISE_KEYS, SYNC_KEYS } from '../sync/uiSync';
// 0.18.0 — the composer's drafts: a module-level device store, because the THREAD owns the text and the
// ROSTER owns the sync instance that shares it (`src/drafts.ts`).
import { draftStore } from '../drafts';
import { DRAFTS_SYNC_KEY } from '../logic/drafts';
import { useAvatars } from '../Avatar';
// 0.22.0 — the roster's `Apropos ▸ From this session` rides the thread's own action, not a copy of it.
import { startAproposChild } from '../apropos';
import { createAproposLinkSink } from '../aproposLink';
import { seedAproposPreamble } from '../aproposSeed';
import { APROPOS_SYNC_KEY } from '../logic/aproposMarks';
import {
  EMPTY_COLOURS,
  anySessionType,
  attributeBodyHits,
  bodySearchPlan,
  buildRoster,
  mergeBodyHits,
  pagesToRefetch,
  refetchPages,
  rosterContacts,
  searchRoster,
  sessionRowModels,
  type ColourModel,
  type FeedSession,
  type RosterProfileRow,
  type SearchResult,
  type SessionRowModel,
} from '../logic/rosterFeed';
import {
  UNASSIGNED,
  addSection,
  assignProfiles,
  deleteSection,
  groupsFor,
  isCollapsed,
  placeSection,
  renameSection,
  setScopeOrder,
  toggleCollapsed as toggleSectionCollapsed,
  type Section,
  type SectionsModel,
  type SortMode,
} from '../logic/sections';
import {
  addGroup,
  deleteGroup,
  fileSessions,
  isGroupCollapsed,
  moveGroup,
  placeGroup,
  renameGroup,
  sessionGroupBlocks,
  toggleGroupCollapsed,
} from '../logic/sessionGroups';
// 0.17.0 — SESSION sort (per profile) and the roster's filters. Two more pure modules, so the screen
// still decides nothing.
import {
  sessionSortModeFor,
  setSessionSort,
  type SessionSortMode,
} from '../logic/sessionSort';
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  filterProfileRows,
  isDefaultFilters,
  normalizeFilters,
  type RosterFilters,
} from '../logic/rosterFilters';
import { linksFor, markFor } from '../logic/aproposMarks';
import { rowIdentities } from '../logic/identity';
import { pruneFocus } from '../focus/useFocus';
import { FOCUS_SYNC_KEY, type FocusOp } from '../focus/model';
import { focusStore } from '../focus/store';
import { profileSlug } from './plusMenu';
import { profileEchoDisagreement } from '../logic/profileEcho';
import { loadLastSeen, saveLastSeen } from '../settingsStore';
import {
  EMPTY_PREFS,
  expandAll,
  expandedNames,
  isExpanded,
  isHidden,
  labelFor,
  loadRosterPrefs,
  saveRosterPrefs,
  setProfileColour,
  setProfileLabel,
  setSessionColour,
  toggleExpanded,
  toggleHidden,
  type RosterPrefs,
} from '../rosterPrefs';
import { useBackend } from '../useBackend';
import { useSettings } from '../SettingsContext';

export type RosterListRow =
  | { kind: 'section'; key: string; id: string; name: string; count: number; collapsed: boolean; implicit: boolean }
  | { kind: 'profile'; key: string; row: RosterProfileRow }
  | { kind: 'session'; key: string; model: SessionRowModel; automatic: boolean; mark: '' | '◆' | '↳' }
  /**
   * 0.9.0 C — a user-authored SESSION group heading inside an expanded profile. A different noun
   * from `section` (which holds profiles), and the two are never collapsed into one.
   */
  | { kind: 'session-group'; key: string; profile: string; id: string; name: string; count: number; collapsed: boolean; color: string | null }
  | { kind: 'empty'; key: string; id: string; name: string };

const SEARCH_DEBOUNCE_MS = 320;
const LAZY_PAGE = 25;
/**
 * 0.16.0 — 200, not 60.
 *
 * The activity sort is only as good as the newest session it can see for a profile, and this slice is
 * the ONLY source of a profile's timestamp (`/api/profiles` carries none). At 60 box-wide, a quiet
 * profile's newest conversation could sit outside the window, leaving `lastActiveMs` null — a zero that
 * cannot jump, however the roster is sorted. 200 covers every profile several times over on this box
 * (22 profiles) while staying a metadata-only page; the desktop asks 500 for the same reason.
 */
const RECENTS_LIMIT = 200;
const RUNS_LIMIT = 20;

export function useRoster() {
  const router = useRouter();
  const { settings, ready, update } = useSettings();
  const { backend } = useBackend();
  const { diagnostic, busy, recheck, run, reportDataOk, reportDataFail } = useConnectivity();

  const [prefs, setPrefs] = useState<RosterPrefs>(EMPTY_PREFS);
  const [prefsReady, setPrefsReady] = useState(false);
  const [profiles, setProfiles] = useState<ProfileInfo[]>([]);
  const [profileError, setProfileError] = useState<unknown | null>(null);
  const [recents, setRecents] = useState<FeedSession[]>([]);
  const [runs, setRuns] = useState<FeedSession[]>([]);
  const [loaded, setLoaded] = useState<Record<string, FeedSession[]>>({});
  const [lastSeen, setLastSeen] = useState<Record<string, number>>({});
  /**
   * 0.16.0 W1 — the sessions holding an open server→client request. Held as STATE so a request
   * arriving (or being answered) repaints the dot; the store is the only writer, this is the reader.
   */
  const [liveIds, setLiveIds] = useState<Set<string>>(() => liveRequestSessions());
  useEffect(() => {
    setLiveIds(liveRequestSessions());
    return subscribeLiveRequests(() => setLiveIds(liveRequestSessions()));
  }, []);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<ApiError | null>(null);
  const [query, setQuery] = useState('');
  const [sweep, setSweep] = useState<SearchResult | null>(null);
  const [bodyHits, setBodyHits] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The last refusal from POST /api/profiles, so the "+" can explain itself (0.7.0). */
  const [profileRefusal, setProfileRefusal] = useState<{ status: number; message: string } | null>(null);

  const configured = Boolean(settings.baseUrl.trim()) && Boolean(settings.apiKey);
  const loadToken = useRef(0);

  /**
   * 0.42.0 — THE LIVE WORKING SET.
   *
   * `session.active_list` (the authority's answer: each live session's `status`) polled every 3 s
   * over the shared socket. `status === 'working' || 'starting'` is what puts a row in the Running
   * dock; the list row's own `is_active` is a 300 s window over `last_active`, which is why a turn
   * that finished kept spinning "for ages". `null` = the surface could not be asked → the screens
   * fall back to `is_active`.
   */
  const [workingIds, setWorkingIds] = useState<ReadonlySet<string> | null>(null);
  /** 0.43.0 — sessions whose live status is `waiting` (blocked on a human): the amber dot's truth. */
  const [waitingIds, setWaitingIds] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!configured) {
      setWorkingIds(null);
      setWaitingIds(null);
      return undefined;
    }
    let alive = true;
    const tick = async () => {
      try {
        const rows = await backend.activeList();
        if (!alive) return;
        if (rows === null) {
          noteLiveProbe({ at: Date.now(), ok: false, working: 0, waiting: 0, error: activeListError() });
          return;
        }
        const set = new Set<string>();
        const wait = new Set<string>();
        for (const row of rows) {
          const which = row.status === 'working' || row.status === 'starting' ? set : row.status === 'waiting' ? wait : null;
          if (!which) continue;
          if (row.id) which.add(row.id);
          if (row.sessionKey) which.add(row.sessionKey);
        }
        setWorkingIds(set);
        setWaitingIds(wait);
        noteLiveProbe({ at: Date.now(), ok: true, working: set.size, waiting: wait.size });
      } catch (error) {
        noteLiveProbe({ at: Date.now(), ok: false, working: 0, waiting: 0, error: String(error) });
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [backend, configured]);
  /** 0.8.0 D: the two Session-types checkboxes, and whether BOTH are off (a legal state). */
  const sessionTypes = settings.sessionTypes;
  const typesAllOff = !anySessionType(sessionTypes);

  // ── preferences (persisted behind one module, §4) ───────────────────────────
  useEffect(() => {
    let alive = true;
    /**
     * 0.18.0 — the DRAFTS are hydrated HERE, in the same gate as the prefs.
     *
     * `prefsReady` is what starts the shared sync, and `sharedFromPrefs` now includes the drafts
     * document. Starting the sync before the device's drafts are in memory would hand `start()` an
     * empty `drafts-v1` and let a server value seed over a document this phone already owns. One gate,
     * one truth: when `prefsReady` is true, every local shared document is known.
     */
    void Promise.all([loadRosterPrefs(), draftStore.ready(), focusStore.ready()]).then(([value]) => {
      if (!alive) return;
      setPrefs(value);
      setPrefsReady(true);
    });
    void loadLastSeen().then((map) => {
      if (alive) setLastSeen(map);
    });
    return () => {
      alive = false;
    };
  }, []);

  // ── options sync (0.6.0): groups/sort + session colours shared with the desktop pane ──
  const { activeUrl } = useConnectivity();
  const { sync, status: syncStatus, writeSections, writeFocus, writeSessionOrder } = useUiSync({
    enabled: configured && settings.surface === 'dashboard',
    baseUrl: activeUrl || settings.baseUrl,
    token: settings.apiKey,
    prefsReady,
    prefs,
    onRemote: (key, value) => {
      // 0.18.0 — a DRAFT arrives, not a preference. It goes to its own store, which merges entry-wise
      // by `at` (a newer local sentence survives) and writes through to the device copy.
      if (key === DRAFTS_SYNC_KEY) {
        void draftStore.adopt(value);
        return;
      }
      // 0.28.0 — the Focus (Target) list arrives as its own document. It goes to the focus store,
      // which publishes the new array so the roster, Perso and /focus redraw.
      if (key === FOCUS_SYNC_KEY) {
        focusStore.adopt(value);
        return;
      }
      setPrefs((current) => {
        const next = applyShared(current, key, value);
        void saveRosterPrefs(next);
        return next;
      });
    },
  });

  /**
   * 0.18.0 — PUSH THE DRAFTS.
   *
   * The draft store notifies on DURABLE changes only (a flush, a send, an adopt) — never per keystroke,
   * so the 400 ms debounce is both the disk and the network courtesy. `noteLocal` is the one writer of
   * the shared document; the key is READ+WRITE, unlike `session-order-v1`.
   */
  useEffect(
    () =>
      draftStore.subscribe((model) => {
        sync.current?.noteLocal(DRAFTS_SYNC_KEY, model as unknown as Record<string, unknown>);
      }),
    [sync],
  );

  /**
   * 0.28.0 — PUSH THE FOCUS LIST, entry-wise.
   *
   * The store queues an idempotent patch for every local change (add / remove / keep 5 more days /
   * prune). `writeFocus` is the read-merge-write writer for `focus-v1` (the key is in
   * `ENTRY_WISE_KEYS`, so `noteLocal` deliberately refuses it — a whole-document write from this
   * phone's reading is exactly what must not happen). Registered here because the roster is where
   * the sync instance lives; the store is module-level so the /focus screen and the menu share it.
   */
  useEffect(() => {
    focusStore.setPusher(async (op: FocusOp) => {
      const result = await writeFocus(op);
      return Boolean(result?.written);
    });
    return () => focusStore.setPusher(null);
  }, [writeFocus]);

  /**
   * 0.15.1 — RE-READ ON FOREGROUND.
   *
   * The sync had no read-back path at all: an edit made at the desk (a group renamed, coloured or
   * created) reached the phone only on a cold start, so "I made a group and it is not on the phone"
   * was the expected behaviour of an app that was already running. Coming back to the foreground is
   * the moment he is about to look at it.
   */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void sync.current?.refresh().catch(() => undefined);
        // Retry any focus op that could not be written (offline / no route) now that we are back.
        void focusStore.flushPending();
      }
    });
    return () => subscription.remove();
  }, [sync]);

  /**
   * 0.9.0 I — the PORTABLE half of the settings, through the document Phase A built (goal §5's
   * scope). `Gateway Settings` is deliberately absent from the payload: it is device-local, and
   * syncing it would overwrite the desktop's localhost dial with this phone's tailnet address.
   */
  const preferenceSync = usePreferencesSync({
    enabled: configured && settings.surface === 'dashboard',
    backend,
    settingsReady: ready && prefsReady,
    settings,
    sections: prefs.sections,
    applySettings: (patch) => update(patch),
    applySections: (next) => setPrefs((current) => ({ ...current, sections: next })),
  });

  /** Every preference write goes through here, so persistence can never be forgotten. */
  const mutate = useCallback((change: (current: RosterPrefs) => RosterPrefs) => {
    setPrefs((current) => {
      const next = change(current);
      void saveRosterPrefs(next);
      const before = sharedFromPrefs(current);
      const after = sharedFromPrefs(next);
      for (const key of SYNC_KEYS) {
        /**
         * 0.22.0 — `apropos-v1` is not pushed from a prefs change at all. Writing it is a separate
         * action (`writeAproposLink`, one entry, read first), and adopting the desk's document is not
         * authorship of it. Skipping it here means no future preference edit can schedule a
         * whole-document PUT of the links.
         */
        if (ENTRY_WISE_KEYS.has(key)) continue;
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) sync.current?.noteLocal(key, after[key]);
      }
      return next;
    });
  }, [sync]);

  // ── the two calls that build the roster ─────────────────────────────────────
  const loadAll = useCallback(
    async (options?: { silent?: boolean; quiet?: boolean }) => {
      if (!configured) {
        setLoading(false);
        return;
      }
      const token = loadToken.current + 1;
      loadToken.current = token;
      // 0.36.0 — `quiet` is the background poll: no indicator at all. Reusing `silent` would flash
      // the pull-to-refresh spinner in the list every few seconds.
      if (options?.quiet) {
        /* no spinner */
      } else if (options?.silent) setRefreshing(true);
      else setLoading(true);

      // The profile list and the feed are INDEPENDENT: one failing must not blank the other.
      const profilesPromise = backend
        .profiles()
        .then((rows) => {
          if (loadToken.current !== token) return;
          setProfiles(rows);
          setProfileError(null);
          // 0.23.1 — the run's data half: this call answering is what settles a reconnect.
          reportDataOk();
        })
        .catch((error) => {
          if (loadToken.current !== token) return;
          // F7: swallowed in 0.4.0 (it fell back to a single synthetic `Principal`); now it is a
          // visible failure, in the banner AND in the export log.
          log.error('api', `GET /api/profiles → ${normalizeError(error).message}`);
          setProfiles([]);
          setProfileError(error);
          /**
           * 0.23.1 — reported, not painted yet. The run decides: absorbed while the connect pass is
           * still choosing a route, one fallback retry once it has, and only then a visible error.
           */
          reportDataFail(error);
        });

      const feedPromise = backend
        .sidebar('all', { recents: RECENTS_LIMIT, cron: RUNS_LIMIT })
        .then((slices) => {
          if (loadToken.current !== token) return;
          setRecents(slices.recents as FeedSession[]);
          setRuns(slices.cron as FeedSession[]);
          setFeedError(null);
          // The "new since my last visit" watermark is advanced only for the profiles we saw, so a
          // profile that was not in the page keeps its own badge.
          const stamp = Date.now();
          setLastSeen((current) => {
            const next = { ...current };
            for (const session of [...slices.recents, ...slices.cron]) {
              const name = String((session as FeedSession).profile ?? 'default');
              next[name] = stamp;
            }
            void saveLastSeen(next);
            return next;
          });
        })
        .catch((error) => {
          if (loadToken.current !== token) return;
          setFeedError(normalizeError(error));
        });

      await Promise.all([profilesPromise, feedPromise]);
      if (loadToken.current !== token) return;
      setLoading(false);
      setRefreshing(false);
    },
    [backend, configured, reportDataFail, reportDataOk],
  );

  useEffect(() => {
    if (!ready) return;
    void loadAll();
  }, [ready, loadAll]);

  /**
   * 0.23.1 — A RETURN FROM THE BACKGROUND IS A RECONNECT, NOT A REFRESH.
   *
   * The socket the OS killed while the app was suspended is still marked open (`state.closed` never
   * flipped), so the next call rides the corpse to its timeout and comes back as "could not reach the
   * gateway" — a second before the app had reconnected. Drop the transport first, then reload through
   * the run, which absorbs the failure and retries once before anything is shown.
   */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      backend.resetTransport();
      void loadAll({ silent: true });
    });
    return () => subscription.remove();
  }, [backend, loadAll]);

  /**
   * 0.23.1 — THE FALLBACK ATTEMPT. When the run arms `retrying` (transport good, data failed) this is
   * the one retry, on whichever route the pass chose. Guarded by the run's own identity so a re-render
   * or a second failure can never start a second retry — the ladder is one rung, and `failed` has no
   * successor.
   */
  const retriedFor = useRef(0);
  useEffect(() => {
    if (run.stage !== 'retrying' || run.attempt !== 'fallback') return;
    if (retriedFor.current === run.startedAt) return;
    retriedFor.current = run.startedAt;
    void loadAll({ silent: true });
  }, [run.stage, run.attempt, run.startedAt, loadAll]);

  // ── contacts: the server's rows, or the honest failure (F7) ─────────────────
  const contactsResult = useMemo(
    () => rosterContacts({ hasProfiles: backend.hasProfiles, profiles, declared: settings.profiles, error: profileError }),
    [backend.hasProfiles, profileError, profiles, settings.profiles],
  );

  const contacts = useMemo(
    () =>
      contactsResult.contacts.map((contact) => ({
        ...contact,
        label: labelFor(prefs, contact.name, contact.label),
      })),
    [contactsResult.contacts, prefs],
  );

  // ── F1: avatars land after the paint, never block it ────────────────────────
  const avatarUrls = useAvatars(
    contacts.map((contact) => ({ name: contact.name, label: contact.label, hasAvatar: contact.hasAvatar })),
    useCallback((name: string) => backend.avatar(name), [backend]),
  );

  // ── search: one sweep, then ONE batch of body requests per settled query ────
  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setSweep(null);
      setBodyHits(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      const all = [...recents, ...Object.values(loaded).flat()];
      const result = searchRoster({ needle, profiles: contacts, sessions: all, sections: prefs.sections });
      if (cancelled) return;
      setSweep(result);
      // A hit inside a profile opens it, and the row stays open (the plugin's rule).
      if (result.autoExpand.length) mutate((current) => expandAll(current, result.autoExpand));

      if (!backend.hasProfiles) {
        setSearching(false);
        return;
      }
      const plan = bodySearchPlan(contacts.map((contact) => contact.name), needle);
      setBodyHits(null);
      void Promise.all(
        plan.map((profile) =>
          backend
            .searchMessages(needle, profile, 60)
            .catch(() => [] as MessageHit[]),
        ),
      ).then((batches) => {
        if (cancelled) return;
        const flat = batches.flat();
        // The response carries only `session_id`, so each hit is attributed to a profile from the
        // feed already in hand. One that cannot be placed is counted, never guessed at.
        const { perProfile, unplaced } = attributeBodyHits(all, flat);
        setBodyHits(mergeBodyHits(result, perProfile, unplaced));
        setSearching(false);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, recents, loaded, contacts, prefs.sections, backend, mutate]);

  const search = bodyHits ?? sweep;

  // ── the model: rows, groups, and the sessions under each face ───────────────
  const model = useMemo(
    () =>
      buildRoster({
        contacts,
        sessions: [...recents, ...runs],
        expanded: new Set(expandedNames(prefs)),
        hidden: new Set(prefs.hidden),
        colours: prefs.colours ?? EMPTY_COLOURS,
        sections: prefs.sections,
        sort: prefs.sections.sort,
        search,
        lastSeen,
        loaded,
        perProfile: 10,
        sessionTypes,
        live: liveIds,
        // 0.17.0 — the order a profile's sessions are drawn in, and whether the pane's hidden
        // sessions are drawn at all. The sort's absence means `activity` (0.16.0's order); the hidden
        // flag is the user's filter, whose default is off — which changes nothing 0.16.0 drew, because
        // the gateway excludes hidden sessions from `session.list` unless asked.
        sessionSort: prefs.sessionSort,
        // 0.18.0 — the pane's saved drag order, so `manual` finally means something: named ids in their
        // saved sequence. Absent for a profile with no order, which leaves the list exactly as 0.17.0
        // drew it (that is the additive case the release promises).
        sessionOrder: prefs.sessionOrder,
        includeHiddenSessions: prefs.filters.hidden,
      }),
    [contacts, lastSeen, liveIds, loaded, prefs, recents, runs, search, sessionTypes],
  );

  const allSessions = useMemo(() => [...recents, ...runs, ...Object.values(loaded).flat()], [recents, runs, loaded]);

  /**
   * 0.9.0 D — is this session hidden from the pane's own list? Read off the raw feed rows, which is
   * the only place the flag exists (`SearchHit`, which the roster rows are built from, carries no
   * `hidden`).
   */
  const isSessionHidden = useCallback(
    (profile: string, id: string): boolean =>
      Boolean(
        allSessions.find(
          (session) => session.id === id && (session.profile ?? 'default') === (profile || 'default'),
        )?.hidden,
      ),
    [allSessions],
  );

  // The 'No group' label comes from the string table, so a language switch must recompute it.
  const language = useLanguage();
  /**
   * 0.17.0 — FILTERS narrow PROFILE ROWS, before the sections partition them, so a group's count is
   * what is actually drawn under it and an emptied group draws the "how to fill it" sentence rather
   * than a heading over nothing. `isDefaultFilters` is the identity, so an untouched install takes the
   * same path as 0.16.0 and `filterProfileRows` returns the rows untouched.
   *
   * SEARCH BYPASSES THEM, deliberately — the same rule the session-type filter already follows: a
   * query is the user asking to SEE something, and a scope set before the question must not hide the
   * answer (a profile whitelist that silently swallows a hit would read as a broken search).
   */
  const visibleRows = useMemo(
    () => filterProfileRows(model.rows, query.trim() ? DEFAULT_FILTERS : prefs.filters, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model.rows, prefs.filters, query, language],
  );
  const groups = useMemo(
    () => groupsFor(prefs.sections, visibleRows, (row) => row.name, t.roster.groups.ungrouped),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleRows, prefs.sections, language],
  );

  const listRows = useMemo<RosterListRow[]>(() => {
    // 0.8.0 D: both types off is a legal state, and it is NOT a blank list — the screen shows an
    // empty state that says why (see app/index.tsx). An empty list is how that state is signalled.
    if (typesAllOff) return [];
    const out: RosterListRow[] = [];
    const searching = Boolean(query.trim());
    for (const group of groups) {
      const collapsed = isCollapsed(prefs.sections, group.id);
      out.push({
        kind: 'section',
        key: `section:${group.id}`,
        id: group.id,
        name: group.name,
        count: group.rows.length,
        collapsed,
        implicit: group.implicit,
      });
      if (collapsed) continue;
      if (!group.rows.length) {
        // "An empty group explains how to fill it" — the plugin's own rule for an empty section.
        out.push({ kind: 'empty', key: `empty:${group.id}`, id: group.id, name: group.name });
        continue;
      }
      for (const row of group.rows) {
        out.push({ kind: 'profile', key: `profile:${row.name}`, row });
        if (!row.expanded) continue;
        const sessions = sessionRowModels(row.sessions, allSessions, prefs.colours);
        /**
         * 0.9.0 C — the expanded list, GROUPED. With no groups this is ONE anonymous block whose ids
         * are the recency order, i.e. exactly the flat list every earlier release drew, so a profile
         * nobody has filed anything into renders identically.
         */
        const byId = new Map(sessions.map((session) => [session.id, session]));
        /**
         * 0.18.1 — hand the block builder the ROWS, not their ids, so membership can be resolved
         * through each row's compression lineage. A membership keyed by an id a compaction retired
         * still claims its session instead of dumping it into the ungrouped block.
         */
        const blocks = sessionGroupBlocks(sessions, prefs.sessionGroups, row.name);
        /** 0.15.0 — the adopted Apropos document, for this profile only. */
        const links = linksFor(prefs.apropos, row.name);
        for (const block of blocks) {
          if (block.group) {
            out.push({
              kind: 'session-group',
              key: `sg:${row.name}:${block.id}`,
              profile: row.name,
              id: block.id,
              name: block.name,
              /**
               * 0.18.1 — the count is what the list can DRAW, never the raw member count. A member the
               * rows in hand cannot resolve must not inflate a heading the user then cannot open.
               */
              count: block.sessionIds.filter((id) => byId.has(id)).length,
              collapsed: block.collapsed,
              color: block.group.color,
            });
            if (block.collapsed) continue;
          }
          for (const sessionId of block.sessionIds) {
            const session = byId.get(sessionId);
            if (!session) continue;
            out.push({
              kind: 'session',
              key: `session:${session.profile}:${session.id}`,
              model: session,
              automatic: false,
              // Derived from the block's own group + the adopted links, never from a stored flag: a
              // session the pane dragged into an Apropos group earns its diamond with nothing to set.
              mark: markFor({
                sessionId: session.id,
                // 0.18.1 — the link is matched through the row's lineage too, so a child that has
                // compacted since the pane created it keeps its ↳.
                identities: session.identities,
                groupId: block.group ? block.group.id : '',
                aproposGroup: block.group ? block.group.apropos === true : false,
                links,
              }),
            });
          }
        }
        if (!searching && row.automatic.length) {
          for (const run of sessionRowModels(row.automatic, allSessions, prefs.colours)) {
            out.push({ kind: 'session', key: `run:${run.profile}:${run.id}`, model: run, automatic: true, mark: '' });
          }
        }
      }
    }
    return out;
  }, [allSessions, groups, prefs.apropos, prefs.colours, prefs.sections, prefs.sessionGroups, query, typesAllOff]);

  // ── actions ─────────────────────────────────────────────────────────────────
  const openSession = useCallback(
    (profile: string, id: string, title?: string | null) => {
      router.push({
        pathname: '/thread/[id]',
        params: { id, profile, ...(title && title.trim() ? { title } : {}) },
      });
    },
    [router],
  );

  /**
   * 0.14.0 W2 — ONE page loader. `openProfile`'s lazy fetch and `refresh`'s re-fetch ride the same
   * code, so "what a profile's row shows" cannot depend on which of the two put the page there.
   * `refetchPages` returns a FAILED page as absent, never as an empty list: a row whose page cannot load
   * falls back to the recents slice instead of rendering a profile with no sessions under it.
   */
  const fetchPages = useCallback(
    (names: string[]): Promise<Record<string, FeedSession[]>> =>
      refetchPages(
        (name, limit) => backend.profileSessions(name, limit) as Promise<FeedSession[]>,
        names,
        LAZY_PAGE,
      ),
    [backend],
  );

  /** R9's lazy page: the row is opened first, the page lands after. */
  const openProfile = useCallback(
    (name: string) => {
      const opening = !isExpanded(prefs, name);
      mutate((current) => toggleExpanded(current, name));
      if (!opening || loaded[name] || !backend.hasProfiles) return;
      void fetchPages([name]).then((pages) => setLoaded((current) => ({ ...current, ...pages })));
    },
    [backend.hasProfiles, fetchPages, loaded, mutate, prefs],
  );

  const toggleProfile = useCallback(
    (name: string) => {
      if (isExpanded(prefs, name)) mutate((current) => toggleExpanded(current, name));
      else openProfile(name);
    },
    [mutate, openProfile, prefs],
  );

  /**
   * 0.14.0 W2 — refresh means FRESH, not less.
   *
   * `setLoaded({})` alone dropped every lazily-loaded page and never re-fetched one: the profile row
   * stayed open (so `openProfile`'s lazy fetch never re-ran — the guard is `if (!opening || loaded[name]
   * || …) return`) and kept rendering from the recents slice alone. That is why pull-to-refresh made the
   * user's doubled rows disappear — it was silently deleting the page's other sessions with them. The
   * pages it drops are the pages it re-fetches: the profiles that are open right now.
   */
  const refresh = useCallback(async () => {
    const wanted = pagesToRefetch(expandedNames(prefs), Object.keys(loaded));
    setLoaded({});
    await Promise.all([
      loadAll({ silent: true }),
      fetchPages(wanted).then((pages) => setLoaded(pages)),
    ]);
  }, [fetchPages, loadAll, loaded, prefs]);

  /**
   * 0.14.1 W1 — a new session is created under the profile the user PICKED, and the gateway is asked
   * to confirm it. `name` is the roster row's own `ProfileInfo.name` (the only thing `pendingProfile`
   * ever holds), and it now reaches the wire (`src/api/backend.ts` — it did not before, which is the
   * whole of this release's defect).
   *
   * R3: what comes back is the gateway's OWN answer (`created.profile` = `profile_name` from the
   * reply, `_response_profile_name`), never the name asked for. When the two disagree the user is told,
   * naming both — silently filing a conversation under another face is exactly what went unnoticed for
   * 47 sessions. It is a NOTICE, on the same channel a failed create already uses, and it is never a
   * thrown error: the create succeeded, and taking the "+ new session" control down over a
   * bookkeeping disagreement would be worse than the disagreement.
   *
   * A reply with no `profile_name` at all is UNKNOWN, not agreement: it is recorded in the export log
   * and blocks nothing (an older gateway, or a surface that has no profiles).
   */
  const createSession = useCallback(
    async (name: string, title: string) => {
      try {
        const created = await backend.createSession(title, name);
        const disagreement = profileEchoDisagreement({ requested: name, reported: created?.profile, known: profiles });
        if (disagreement) {
          setNotice(t.plus.profileEcho(disagreement.requested, disagreement.reported));
        } else if (!created?.profile) {
          log.warn('api', `session.create answered no profile_name for "${name}" — the profile it was filed under is unknown`);
        }
        await loadAll({ silent: true });
        if (created?.id) openSession(name, created.id, created.title ?? undefined);
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, loadAll, openSession, profiles],
  );

  /**
   * 0.22.0 — `Apropos ▸ From this session`, from the roster.
   *
   * Pedro asked for the thread's hero/◆ behaviour reachable from a session row. This is the SAME action,
   * not a second one: `startAproposChild` mints the child through `backend.createSession`, holds the
   * reference in the preamble store for the first send, and records the link through the one entry-wise
   * sink (`src/aproposLink.ts` → `writeAproposLink`). This hook only supplies the roster's own two
   * effects — the notice channel and opening the child.
   *
   * `linked: false` is reported, never swallowed: the child exists on the gateway either way, and the
   * one consequence (no ↳ on the desktop) is exactly what the user would otherwise have to discover.
   */
  const aproposBusy = useRef(false);
  const aproposSession = useCallback(
    async (profileName: string, id: string, title: string) => {
      if (aproposBusy.current) return;
      aproposBusy.current = true;
      try {
        const child = await startAproposChild(
          {
            createSession: (childTitle, childProfile) => backend.createSession(childTitle, childProfile),
            preamble: { seed: seedAproposPreamble },
            links: createAproposLinkSink(activeUrl || settings.baseUrl, settings.apiKey, {
              // Adopt the document the server now holds, so this phone draws its own mark at once.
              onWritten: (document) =>
                setPrefs((current) => {
                  const next = applyShared(current, APROPOS_SYNC_KEY, document);
                  void saveRosterPrefs(next);
                  return next;
                }),
            }),
          },
          { title, id, profile: profileName },
        );
        if (!child) {
          setNotice(t.thread.aproposFailed);
          return;
        }
        /**
         * 0.22.0 — reported far enough in advance that it is READ: this hook's next statement opens
         * the child, so the roster's notice card would be behind a pushed screen in the same tick.
         */
        if (!child.linked) Alert.alert(t.roster.menu.aproposLinkLost);
        await loadAll({ silent: true });
        openSession(profileName, child.id, child.title);
      } catch (error) {
        setNotice(normalizeError(error).message);
      } finally {
        aproposBusy.current = false;
      }
    },
    [activeUrl, backend, loadAll, openSession, settings.apiKey, settings.baseUrl],
  );

  /**
   * 0.7.0's "New profile": POST /api/profiles, then refresh the roster so the new face appears.
   *
   * A refusal is NOT swallowed: the error is remembered (`profileRefusal`) and the "+" renders the
   * entry disabled with that reason, because a control that does nothing when tapped is the one
   * outcome the brief forbids. Returns false so the caller can keep the prompt open and say so.
   */
  const createProfile = useCallback(
    async (rawName: string) => {
      const name = profileSlug(rawName);
      if (!name) {
        setNotice(t.plus.invalidName);
        return false;
      }
      try {
        const created = await backend.createProfile({ name });
        setProfileRefusal(null);
        await loadAll({ silent: true });
        setNotice(t.plus.created(created?.name || name));
        return true;
      } catch (error) {
        const normalized = normalizeError(error);
        setProfileRefusal({ status: normalized.status ?? 0, message: normalized.message });
        setNotice(t.plus.createRefused(normalized.message));
        return false;
      }
    },
    [backend, loadAll],
  );

  const renameSession = useCallback(
    async (profile: string, id: string, title: string) => {
      try {
        await backend.rename(id, title, profile);
        await loadAll({ silent: true });
        if (loaded[profile]) setLoaded((current) => ({ ...current, [profile]: [] }));
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, loadAll, loaded],
  );

  const archiveSession = useCallback(
    async (profile: string, id: string) => {
      try {
        await backend.archiveSession(id, profile);
        setRecents((current) => current.filter((session) => session.id !== id));
        setLoaded((current) => ({
          ...current,
          [profile]: (current[profile] ?? []).filter((session) => session.id !== id),
        }));
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend],
  );

  const deleteSession = useCallback(
    async (profile: string, id: string) => {
      try {
        await backend.deleteSession(id, profile);
        setRecents((current) => current.filter((session) => session.id !== id));
        setLoaded((current) => ({
          ...current,
          [profile]: (current[profile] ?? []).filter((session) => session.id !== id),
        }));
        // 0.27.0 F1 — a deleted conversation must not stay on the Focus list: prune every id its
        // lineage answers to, so an entry stored under a retired tip goes with it (desktop rule).
        const ids = new Set<string>([id]);
        for (const session of allSessions) {
          if (session.id !== id || (session.profile ?? 'default') !== (profile || 'default')) continue;
          for (const known of rowIdentities(session)) ids.add(known);
        }
        pruneFocus(profile, [...ids]);
        setNotice(t.roster.menu.deleted);
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, allSessions],
  );

  /**
   * 0.9.0 D — `Session ▸ Hide from Personae / Unhide`. The pane's own view filter, never a core
   * mutation: the session keeps living, which is what makes this the reversible half of Archive.
   */
  const setHidden = useCallback(
    async (profile: string, id: string, hidden: boolean) => {
      try {
        await backend.setHidden(id, hidden, profile);
        await loadAll({ silent: true });
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, loadAll],
  );

  /** 0.9.0 D — `Session ▸ Mark as unread`: the read watermark, so the row's light comes back on. */
  const markUnread = useCallback(
    async (profile: string, id: string) => {
      try {
        await backend.markUnread(id, profile);
        await loadAll({ silent: true });
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, loadAll],
  );

  /** 0.9.0 D — `Session ▸ Branch`: a new session continuing this transcript, then open it. */
  const branchSession = useCallback(
    async (profile: string, id: string) => {
      try {
        const created = await backend.branch(id, profile);
        await loadAll({ silent: true });
        if (created?.id) openSession(profile, created.id, created.title ?? undefined);
        else setNotice(t.roster.menu.branchFailed);
      } catch (error) {
        setNotice(normalizeError(error).message);
      }
    },
    [backend, loadAll, openSession],
  );

  /** Archive every conversation of a profile. Archived, never deleted — and it says so. */
  const archiveAll = useCallback(
    async (name: string) => {
      const mine = [...recents, ...(loaded[name] ?? [])].filter((session) => (session.profile ?? 'default') === name);
      const results = await Promise.allSettled(mine.map((session) => backend.archiveSession(session.id, name)));
      const ids = new Set(mine.map((session) => session.id));
      setRecents((current) => current.filter((session) => !ids.has(session.id)));
      setLoaded((current) => ({ ...current, [name]: [] }));
      const failed = results.filter((result) => result.status === 'rejected').length;
      // 0.10.1 S4 — this notice used the settings screen's "Saved" string, which S4 DELETED (it was
      // page chrome there, and this is the second consumer the brief's orphan hunt did not name).
      // "Saved" was also the wrong word here — nothing is saved by archiving — so it now reads the
      // roster's OWN completion word. No new string was added (0.10.1 §1.4/§3). The test asserts the
      // deleted key is named NOWHERE under app/ or src/, comments included, so the deleted name is
      // deliberately not quoted here.
      setNotice(failed ? `${failed} ${t.settings.testFail.toLowerCase()}` : t.roster.selection.done);
    },
    [backend, loaded, recents],
  );

  const notice_ = notice;
  const clearNotice = useCallback(() => setNotice(null), []);
  /** Say something in the roster's own notice line — how a disabled verb explains itself (0.7.0). */
  const say = useCallback((text: string) => setNotice(text), []);

  // ── preferences the menus write ─────────────────────────────────────────────
  const setColour = useCallback(
    (profile: string, colour: string | null, sessionId?: string) => {
      mutate((current) =>
        sessionId ? setSessionColour(current, profile, sessionId, colour) : setProfileColour(current, profile, colour),
      );
    },
    [mutate],
  );

  const hide = useCallback((profile: string) => mutate((current) => toggleHidden(current, profile)), [mutate]);

  const label = useCallback(
    (profile: string, value: string | null) => mutate((current) => setProfileLabel(current, profile, value)),
    [mutate],
  );

  const fileInto = useCallback(
    (profilesToFile: string[], sectionId: string | null) => {
      mutate((current) => ({ ...current, sections: assignProfiles(current.sections, profilesToFile, sectionId) }));
      /**
       * 0.23.2 — AND ONE OP ON THE DESK'S DOCUMENT.
       *
       * The local write above is the phone's own view (`mutate` no longer pushes `sections-v1`: the key
       * moved to `ENTRY_WISE_KEYS`). This is the authoring half, and it names the one thing that
       * changed, so every section id the desk holds that this phone has never seen survives.
       */
      void writeSections({ kind: 'assign', profiles: profilesToFile, sectionId });
    },
    [mutate, writeSections],
  );

  /**
   * 0.23.2 — EVERY SECTION VERB WRITES ONE OP, NOT THE WHOLE DOCUMENT.
   *
   * `mutate` keeps the phone's own view (instant, persisted) and no longer pushes `sections-v1`;
   * `writeSections` reads the desk's document and applies exactly this change to it. Before this, a
   * whole-value push from here replaced the desk's section list with the phone's reading — which is how
   * Personal disappeared while MMAPP (the one id both surfaces happened to share) survived.
   */
  const sections = useMemo(
    () => ({
      create: (name: string) => {
        let created: Section | null = null;
        mutate((current) => {
          const next = addSection(current.sections, name);
          created = next.sections.find((section) => !current.sections.sections.some((old) => old.id === section.id)) ?? null;
          return { ...current, sections: next };
        });
        if (created) void writeSections({ kind: 'create', section: created });
      },
      rename: (id: string, name: string) => {
        mutate((current) => ({ ...current, sections: renameSection(current.sections, id, name) }));
        void writeSections({ kind: 'rename', id, name });
      },
      remove: (id: string) => {
        mutate((current) => ({ ...current, sections: deleteSection(current.sections, id) }));
        void writeSections({ kind: 'remove', id });
      },
      toggle: (id: string) => {
        mutate((current) => ({ ...current, sections: toggleSectionCollapsed(current.sections, id) }));
        void writeSections({ kind: 'toggle', id });
      },
      setSort: (scope: string, mode: SortMode) => {
        mutate((current) => ({
          ...current,
          sections: { ...current.sections, sort: { ...current.sections.sort, [scope]: mode } },
        }));
        void writeSections({ kind: 'sort', scope, mode });
      },
      /** 0.39.0 — rail drag: a folder dropped onto another moves to its slot. */
      place: (id: string, ontoId: string) => {
        let ids: string[] = [];
        mutate((current) => {
          const next = placeSection(current.sections, id, ontoId);
          ids = next.sections.map((section) => section.id);
          return { ...current, sections: next };
        });
        if (ids.length) void writeSections({ kind: 'sectionOrder', ids });
      },
      /** 0.39.0 — rail drag: the manual profile order of one scope (`order[scope]`). */
      order: (scope: string, names: readonly string[]) => {
        mutate((current) => ({ ...current, sections: setScopeOrder(current.sections, scope, names) }));
        void writeSections({ kind: 'order', scope, names: [...names] });
      },
    }),
    [mutate, writeSections],
  );

  const sectionModel: SectionsModel = prefs.sections;

  /**
   * 0.9.0 C — the session-group verbs, all through `mutate` so every one of them is persisted AND
   * pushed to the shared document (see `mutate`'s diff against `sharedFromPrefs`).
   */
  const sessionGroupActions = useMemo(
    () => ({
      create: (profile: string) =>
        mutate((current) => ({ ...current, sessionGroups: addGroup(current.sessionGroups, profile).state })),
      rename: (profile: string, id: string, name: string) =>
        mutate((current) => ({ ...current, sessionGroups: renameGroup(current.sessionGroups, profile, id, name) })),
      remove: (profile: string, id: string) =>
        mutate((current) => ({ ...current, sessionGroups: deleteGroup(current.sessionGroups, profile, id) })),
      toggle: (profile: string, id: string) =>
        mutate((current) => ({ ...current, sessionGroups: toggleGroupCollapsed(current.sessionGroups, profile, id) })),
      move: (profile: string, id: string, delta: number) =>
        mutate((current) => ({ ...current, sessionGroups: moveGroup(current.sessionGroups, profile, id, delta) })),
      /** 0.39.0 — a group heading dropped onto another: move to its slot. */
      place: (profile: string, id: string, ontoId: string) =>
        mutate((current) => ({ ...current, sessionGroups: placeGroup(current.sessionGroups, profile, id, ontoId) })),
      /** File one session, or many (a multiselect batch is ONE write, so it cannot half-apply). */
      file: (profile: string, sessionIds: readonly string[], groupId: string | null) =>
        mutate((current) => ({
          ...current,
          sessionGroups: fileSessions(current.sessionGroups, profile, sessionIds, groupId),
        })),
      collapsed: (profile: string, id: string) => isGroupCollapsed(prefs.sessionGroups, profile, id),
    }),
    [mutate, prefs.sessionGroups],
  );

  /**
   * 0.17.0 — the SESSION sort verbs. One profile at a time, through `mutate`, so the choice is
   * persisted AND pushed as `session-sort-v1` (its diff loop covers every `SYNC_KEY`, the two new ones
   * included). A no-op returns the SAME prefs object, so re-picking the current mode writes nothing.
   */
  const sessionSortActions = useMemo(
    () => ({
      set: (profile: string, mode: SessionSortMode) =>
        mutate((current) => {
          const next = setSessionSort(current.sessionSort, profile, mode);
          return next === current.sessionSort ? current : { ...current, sessionSort: next };
        }),
      modeFor: (profile: string) => sessionSortModeFor(prefs.sessionSort, profile),
    }),
    [mutate, prefs.sessionSort],
  );

  /**
   * 0.39.0 — the SESSION-order writer the drag needs: `session-order-v1` was READ-ONLY for this
   * surface until the iPad got a drag of its own. The local list is written at once and the desk's
   * document is patched entry-wise (`writeSessionOrder`); the caller also flips the profile's sort
   * mode to manual, which is what a drag means in the pane.
   */
  const sessionOrderActions = useMemo(
    () => ({
      set: (profile: string, ids: readonly string[]) => {
        const clean = ids.map(String).filter(Boolean);
        if (!profile || !clean.length) return;
        mutate((current) => ({ ...current, sessionOrder: { ...current.sessionOrder, [profile]: clean } }));
        void writeSessionOrder(profile, clean);
      },
    }),
    [mutate, writeSessionOrder],
  );

  /**
   * 0.17.0 — the filter verbs. `set` takes a partial patch so the sheet can flip one axis; the value is
   * re-normalised on the way in, which is what keeps a half-built object from reaching the shared
   * document. `clear` returns the SAME prefs when there is nothing to clear.
   */
  const filterActions = useMemo(
    () => ({
      set: (patch: Partial<RosterFilters>) =>
        mutate((current) => {
          const next = normalizeFilters({ ...current.filters, ...patch });
          return JSON.stringify(next) === JSON.stringify(current.filters) ? current : { ...current, filters: next };
        }),
      /** Add or remove ONE profile from the whitelist (the sheet's multi-select). */
      toggleProfile: (profile: string) =>
        mutate((current) => {
          const name = String(profile ?? '').trim();
          if (!name) return current;
          const has = current.filters.profiles.includes(name);
          const profiles = has
            ? current.filters.profiles.filter((entry) => entry !== name)
            : [...current.filters.profiles, name];
          return { ...current, filters: normalizeFilters({ ...current.filters, profiles }) };
        }),
      clear: () =>
        mutate((current) => (isDefaultFilters(current.filters) ? current : { ...current, filters: DEFAULT_FILTERS })),
    }),
    [mutate],
  );

  return {
    ready: ready && prefsReady,
    configured,
    loading,
    refreshing,
    feedError,
    profileError,
    contactError: contactsResult.error,
    fromServer: contactsResult.fromServer,
    model,
    listRows,
    /**
     * 0.16.0 W3 — every session row the roster already holds (recents + runs + lazily loaded pages).
     * The Activity sheet groups THESE; it does not fetch sessions of its own.
     */
    allSessions,
    /** 0.8.0 D — the two Session-types checkboxes, and whether both are off. */
    sessionTypes,
    typesAllOff,
    matches: model.matches,
    searching,
    query,
    setQuery,
    sections: sectionModel,
    sectionActions: sections,
    /** 0.9.0 C — the session groups themselves, and the verbs that write them. */
    sessionGroups: prefs.sessionGroups,
    sessionGroupActions,
    /** 0.17.0 — the per-profile SESSION sort, and the verb that writes it. */
    sessionSort: prefs.sessionSort,
    sessionSortActions,
    sessionOrderActions,
    /** 0.17.0 — the roster's filters, the verbs that write them, and the badge count. */
    filters: prefs.filters,
    filterActions,
    filtersActive: activeFilterCount(prefs.filters),
    filtersDefault: isDefaultFilters(prefs.filters),
    prefs,
    /** Every profile from the server, in roster order — the "New session" picker's content. */
    contacts,
    avatarUrls,
    lastSeen,
    notice: notice_,
    clearNotice,
    say,
    openSession,
    openProfile,
    toggleProfile,
    refresh,
    /** 0.36.0 — the silent poll the split uses to keep Running states honest (no spinner). */
    quietRefresh: useCallback(() => loadAll({ quiet: true }), [loadAll]),
    /** 0.42.0 — ids whose live status is working/starting (null = unknown → is_active fallback). */
    workingIds,
    /** 0.43.0 — ids whose live status is waiting (blocked on a human) — paints the amber dot. */
    waitingIds,
    createSession,
    /** 0.22.0 — `Apropos ▸ From this session`, the thread's own action from a roster row. */
    aproposSession,
    createProfile,
    profileRefusal,
    renameSession,
    archiveSession,
    deleteSession,
    setHidden,
    isSessionHidden,
    markUnread,
    branchSession,
    archiveAll,
    setColour,
    hide,
    label,
    fileInto,
    ungroupedId: UNASSIGNED,
    diagnostic,
    connectivityBusy: busy,
    recheck,
    /** 0.23.1 — the reconnect run: who is in flight, and whether an error may be shown yet. */
    run,
    syncStatus,
    /** 0.9.0 I — the portable-preference document's own status, shown on the Settings page. */
    preferenceSyncStatus: preferenceSync,
  };
}
