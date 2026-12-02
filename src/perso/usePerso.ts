/**
 * `usePerso` — the flat list's data, in one place.
 *
 * It is deliberately NOT `useRoster`: Perso has no profile rows, no sections, no per-profile
 * expansion and no lazy page per profile. What it needs is the batched feed in ONE request
 * (`sidebar('all')` → `recents`, every profile's sessions tagged with `profile`), the profile labels
 * and pictures to draw on those rows, and the page counter behind "Show more".
 *
 * The feed is the same one the roster reads, so a session cannot be in one surface and not the
 * other; only the shape differs.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAvatars } from '../Avatar';
import { liveRequestSessions, subscribeLiveRequests, type ProfileInfo } from '../api/backend';
import { normalizeError, type ApiError } from '../api/errors';
import { useSettings } from '../SettingsContext';
import { log } from '../logging';
import { buildPerso, PERSO_PAGE, type PersoList } from './model';
import { filterSessions } from './rail';
import { conversations, type FeedSession } from '../logic/rosterFeed';
import { useBackend } from '../useBackend';

/**
 * 200, the roster's own slice size and for the same measured reason: the order is only as good as
 * the newest session it can see, so a small window makes a busy profile look older than it is.
 */
const RECENTS_LIMIT = 200;

export type PersoState = {
  ready: boolean;
  configured: boolean;
  loading: boolean;
  refreshing: boolean;
  feedError: ApiError | null;
  profiles: ProfileInfo[];
  /** The UNFILTERED feed, so the rail can compute one light per profile from the same rows. */
  sessions: FeedSession[];
  /** Sessions holding an OPEN request — the rail's amber has to agree with the rows'. */
  live: ReadonlySet<string>;
  avatarUrls: Record<string, string | null>;
  /** Display label per profile: the server's, else the name itself. */
  labels: Record<string, string>;
  list: PersoList;
  /** There are rows past the current page. */
  hasMore: boolean;
  showMore: () => void;
  refresh: () => Promise<void>;
};

/**
 * `active` narrows the stream to one profile (the rail's selection); `null` is All. The filter is
 * applied to the feed BEFORE the list is built, so the dividers, the counts and "Show more" all
 * describe what is on screen rather than the whole feed.
 */
export function usePerso(active: string | null = null): PersoState {
  const { settings, ready } = useSettings();
  const { backend, ready: backendReady } = useBackend();

  const configured = Boolean(settings.baseUrl?.trim()) && Boolean(settings.apiKey?.trim());

  const [profiles, setProfiles] = useState<ProfileInfo[]>([]);
  const [sessions, setSessions] = useState<FeedSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<ApiError | null>(null);
  const [limit, setLimit] = useState(PERSO_PAGE);
  const [live, setLive] = useState<ReadonlySet<string>>(() => liveRequestSessions());

  const loadToken = useRef(0);

  // The amber light while a question is open: a subscription, not a poll (0.16.0 W1's rule).
  useEffect(() => subscribeLiveRequests(() => setLive(liveRequestSessions())), []);

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!configured) {
        setLoading(false);
        return;
      }
      const token = loadToken.current + 1;
      loadToken.current = token;
      if (options?.silent) setRefreshing(true);
      else setLoading(true);

      // The labels and the feed are independent: a failing profile list must not blank the list,
      // and a failing feed must not hide the profiles.
      const profilesPromise = backend
        .profiles()
        .then((rows) => {
          if (loadToken.current !== token) return;
          setProfiles(rows);
        })
        .catch((error) => {
          if (loadToken.current !== token) return;
          log.error('api', `GET /api/profiles → ${normalizeError(error).message}`);
          setProfiles([]);
        });

      const feedPromise = backend
        .sidebar('all', { recents: RECENTS_LIMIT, cron: 0 })
        .then((slices) => {
          if (loadToken.current !== token) return;
          // Job runs are not conversations: the pane's list is sessions a human resumes.
          setSessions(conversations(slices.recents as FeedSession[]));
          setFeedError(null);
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
    [backend, configured],
  );

  useEffect(() => {
    if (!ready || !backendReady) return;
    void load();
  }, [ready, backendReady, load]);

  // A refresh starts the page over: showing 100 rows after a pull-to-refresh would look like the
  // feed grew, not like it reloaded.
  const refresh = useCallback(async () => {
    setLimit(PERSO_PAGE);
    await load({ silent: true });
  }, [load]);

  // A new filter starts the page over: showing 100 rows of a profile after switching to it would
  // look like the feed grew, not like the list narrowed.
  useEffect(() => {
    setLimit(PERSO_PAGE);
  }, [active]);

  const list = useMemo(
    () => buildPerso({ sessions: filterSessions(sessions, active), live, limit }),
    [sessions, live, limit, active],
  );

  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const row of profiles) out[row.name] = row.label || row.name;
    return out;
  }, [profiles]);

  const avatarUrls = useAvatars(
    profiles.map((row) => ({ name: row.name, label: row.label, hasAvatar: row.hasAvatar })),
    useCallback((name: string) => backend.avatar(name), [backend]),
  );

  const showMore = useCallback(() => setLimit((current) => current + PERSO_PAGE), []);

  return {
    ready,
    configured,
    loading,
    refreshing,
    feedError,
    profiles,
    sessions,
    live,
    avatarUrls,
    labels,
    list,
    hasMore: list.shown < list.total,
    showMore,
    refresh,
  };
}
