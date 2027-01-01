/**
 * The iPad split — the desktop personae pane on the left, the chat on the right (0.32.0).
 *
 *   rail │ toolbar (same in every mode) │ sessions │ chat
 *
 * The list comes from `useRoster` (the screen the phone uses) through `buildSplitList`, so every
 * synced document reaches it: session groups (colours, collapse, membership), the per-profile sort
 * mode and manual order, the roster filters and their hidden axis, session colours, the focus list.
 * When a profile is on screen its own page (500) is fetched too, so a group whose sessions are
 * older than the recents window still draws.
 *
 * Two modes, one toolbar:
 *   main  — the rail on the left. Hamburger collapses the list to the rail alone; a tap on the chat
 *           pane does the same; a tap on the rail (or the hamburger) expands it again.
 *   focus — the rail is hidden, the list shows the Focus entries with a profile picture beside each
 *           title. Choosing a session shrinks the list to the mini strip (glowing selected row); the
 *           strip switches sessions; a tap on the chat pane hides it entirely and a small handle on
 *           the left edge brings the strip back.
 *
 * The divider drags (`PanResponder`) and its width is clamped by `clampLeftWidth`.
 */
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  LayoutAnimation,
  PanResponder,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivitySheet } from '../ActivitySheet';
import { Avatar } from '../Avatar';
import { liveRequestSessions, subscribeLiveRequests } from '../api/backend';
import { SignIn } from '../connect/SignIn';
import { useFocus } from '../focus/useFocus';
import { softColour, solidColour } from '../logic/colours';
import { t, useLanguage } from '../i18n';
import { conversations, type FeedSession, type SessionRowModel } from '../logic/rosterFeed';
import type { RailEntry } from '../perso/rail';
import { parseActive, railEntries, railOrder } from '../perso/rail';
import { PersoRail, railWidthFor } from '../perso/PersoRail';
import { useRoster } from '../roster/useRoster';
import { useSettings, useTextScale } from '../SettingsContext';
import { storeGet, storeSet } from '../storage';
import { scalePx, type TextScaleStep } from '../textScale';
import { colors, font, radius, space } from '../theme';
import ThreadScreen from '../thread/ThreadScreen';
import { useBackend } from '../useBackend';
import { FOCUS_STRIP_WIDTH, clampLeftWidth, defaultLeftWidth, retractTitle } from './layout';
import { buildSplitList, type SplitItem, type SplitList } from './model';

/** Device-local: which profile the list is narrowed to (`''` = All). */
const SPLIT_FILTER_KEY = 'personae.split.profile';
/** The profile page the split fetches for the selected profile (the pane's own window). */
const SPLIT_PAGE = 500;

export type SplitTarget = { id: string; profile?: string; title?: string };

type SplitMode = 'main' | 'focus';
type FocusView = 'expanded' | 'mini' | 'hidden';

/** The row's dot — the same state `dotStateFor` paints everywhere else. */
const DOT_COLOUR: Record<SessionRowModel['state'], string> = {
  'needs-input': colors.amber,
  unread: colors.green,
  idle: colors.faint,
};

/** The three bucket names, from the shared copy. */
function bucketLabel(bucket: 'running' | 'unread' | 'read'): string {
  if (bucket === 'running') return t.perso.running;
  if (bucket === 'unread') return t.perso.unread;
  return t.perso.read;
}

export function SplitScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const language = useLanguage();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { backend } = useBackend();
  const { settings } = useSettings();
  const { width: windowWidth } = useWindowDimensions();

  const roster = useRoster();
  const focus = useFocus();

  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<SplitTarget | null>(null);
  const [mode, setMode] = useState<SplitMode>('main');
  const [listCollapsed, setListCollapsed] = useState(false);
  const [focusView, setFocusView] = useState<FocusView>('expanded');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  const [live, setLive] = useState<ReadonlySet<string>>(() => liveRequestSessions());
  const [leftWidth, setLeftWidth] = useState<number | null>(null);
  /** Per-profile pages (500) for every profile that holds groups (+ the selected one): a group's
   *  members are often older than the shared recents window, so All view would show empty boxes. */
  const [pages, setPages] = useState<Record<string, FeedSession[]>>({});
  /** A rail FOLDER selected: the list narrows to the profiles in that section (0.35.0). */
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  /** The pinned Running dock: open by default, folds upward under its header. */
  const [runningOpen, setRunningOpen] = useState(true);

  useEffect(() => subscribeLiveRequests(() => setLive(liveRequestSessions())), []);

  const names = useMemo(
    () => railOrder(roster.contacts, roster.allSessions as unknown as FeedSession[]),
    [roster.contacts, roster.allSessions],
  );

  const selectProfile = useCallback((profile: string | null) => {
    setActive(profile);
    void storeSet(SPLIT_FILTER_KEY, profile ?? '');
  }, []);

  useEffect(() => {
    let alive = true;
    void storeGet(SPLIT_FILTER_KEY).then((value) => {
      if (alive && value) setActive(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!names.length) return;
    const next = parseActive(active, names);
    if (next !== active) selectProfile(next);
  }, [active, names, selectProfile]);

  // Pages for the profiles that hold groups, plus whichever profile the rail has selected.
  const groupProfiles = useMemo(() => Object.keys(roster.prefs.sessionGroups ?? {}), [roster.prefs.sessionGroups]);
  const wantedPages = useMemo(() => {
    const names = new Set<string>(groupProfiles);
    if (active) names.add(active);
    return [...names];
  }, [active, groupProfiles]);
  const wantedKey = wantedPages.join('\u0000');
  useEffect(() => {
    let alive = true;
    for (const name of wantedKey ? wantedKey.split('\u0000') : []) {
      if (pages[name]) continue;
      void backend
        .profileSessions(name, SPLIT_PAGE)
        .then((rows) => {
          if (alive) setPages((previous) => ({ ...previous, [name]: rows as unknown as FeedSession[] }));
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
    // `wantedKey` is the list; `pages` is read only to skip an already-loaded profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey, backend]);

  const feedSessions = useMemo<FeedSession[]>(() => {
    const base = roster.allSessions as unknown as FeedSession[];
    const extra = Object.entries(pages).flatMap(([, rows]) => rows);
    return extra.length ? [...base, ...extra] : base;
  }, [roster.allSessions, pages]);

  const rail = useMemo<RailEntry[]>(
    () =>
      railEntries({
        profiles: roster.contacts,
        sessions: roster.allSessions as unknown as FeedSession[],
        live,
        avatarUrls: roster.avatarUrls,
        active,
        allLabel: t.perso.railAllLabel,
      }),
    [roster.contacts, roster.allSessions, live, roster.avatarUrls, active],
  );

  const labelOf = useCallback(
    (profile: string) => roster.contacts.find((row) => row.name === profile)?.label ?? profile,
    [roster.contacts],
  );

  const folderProfiles = useMemo<string[] | null>(() => {
    if (!folderFilter) return null;
    const members = roster.sections.members ?? {};
    return Object.keys(members).filter((name) => members[name] === folderFilter);
  }, [folderFilter, roster.sections]);

  /** Conversations only: cron runs cannot be opened and made "some sessions" 404 from Activity. */
  const activitySessions = useMemo(() => conversations(roster.allSessions as unknown as FeedSession[]), [roster.allSessions]);

  /**
   * 0.36.0 — the roster has no live channel for OTHER sessions' turns (a thread's socket only
   * carries its own), so a finished turn would stay "Running" until a manual pull. A quiet poll
   * every 5 s re-reads session.list's is_active and the buckets follow (no spinner: `quietRefresh`).
   */
  const appActive = useRef(true);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      appActive.current = state === 'active';
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      if (appActive.current) void roster.quietRefresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [roster.quietRefresh]);

  const configured = Boolean(settings.baseUrl?.trim()) && Boolean(settings.apiKey?.trim());

  const split = useMemo<SplitList>(
    () =>
      buildSplitList({
        profile: mode === 'focus' ? null : active,
        profileOrder: roster.contacts.map((row) => row.name),
        onlyProfiles: mode === 'focus' ? null : folderProfiles,
        sessions: feedSessions,
        filters: roster.prefs.filters,
        colours: roster.prefs.colours,
        sessionGroups: roster.prefs.sessionGroups,
        sessionSort: roster.prefs.sessionSort,
        sessionOrder: roster.prefs.sessionOrder,
        focus: mode === 'focus' ? focus.entries : null,
        live,
        query,
        now: Date.now(),
      }),
    [
      mode,
      active,
      roster.contacts,
      folderProfiles,
      feedSessions,
      roster.prefs.filters,
      roster.prefs.colours,
      roster.prefs.sessionGroups,
      roster.prefs.sessionSort,
      roster.prefs.sessionOrder,
      focus.entries,
      live,
      query,
    ],
  );
  const items = split.items;
  const running = split.running;

  // ── the divider ──────────────────────────────────────────────────────────────
  const leftWidthRef = useRef(0);
  const dragStart = useRef(0);
  leftWidthRef.current = leftWidth ?? defaultLeftWidth(windowWidth);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStart.current = leftWidthRef.current;
        },
        onPanResponderMove: (_event, gesture) => {
          setLeftWidth(clampLeftWidth(dragStart.current + gesture.dx, windowWidth));
        },
      }),
    [windowWidth],
  );

  const paneWidth = clampLeftWidth(leftWidth ?? defaultLeftWidth(windowWidth), windowWidth);

  const enterFocus = useCallback(() => {
    setMode('focus');
    setFocusView('expanded');
    setListCollapsed(false);
  }, []);
  const leaveFocus = useCallback(() => {
    setMode('main');
    setFocusView('expanded');
  }, []);

  const onDisc = useCallback(
    (profile: string | null) => {
      selectProfile(profile);
      setFolderFilter(null);
      setListCollapsed(false);
    },
    [selectProfile],
  );

  /** 0.35.0 — a folder tap: fold/unfold it (animated) AND filter the list to its profiles. */
  const onFolderPress = useCallback(
    (id: string) => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      roster.sectionActions.toggle(id);
      setFolderFilter((current) => (current === id ? null : id));
    },
    [roster.sectionActions],
  );

  const openRow = useCallback(
    (model: SessionRowModel) => {
      const target = { id: model.openId || model.id, profile: model.profile, title: model.title };
      setSelected(target);
      if (mode === 'focus') setFocusView('mini');
    },
    [mode],
  );

  /** A tap on the chat pane: main collapses to the rail, focus walks expanded → mini → hidden. */
  const onChatTap = useCallback(() => {
    if (mode === 'main') {
      setListCollapsed(true);
      return;
    }
    setFocusView((current) => (current === 'expanded' ? 'mini' : current === 'mini' ? 'hidden' : current));
  }, [mode]);

  const rowFor = useCallback(
    (model: SessionRowModel, spinner = false) => {
      const isSelected = selected?.id === model.id && (selected?.profile ?? '') === (model.profile ?? '');
      const showAvatar = mode === 'focus';
      const showLabel = mode === 'focus' || active === null;
      return (
        <Pressable
          key={`${model.profile}:${model.id}`}
          onPress={() => openRow(model)}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          style={({ pressed }) => [styles.row, isSelected && styles.rowActive, pressed && styles.pressed]}
        >
          <View style={[styles.rowBar, { backgroundColor: model.color ?? 'transparent' }]} />
          {showAvatar ? (
            <View style={styles.rowAvatar}>
              <Avatar
                name={model.profile || 'default'}
                label={labelOf(model.profile)}
                source={roster.avatarUrls[model.profile] ?? null}
                size={20}
              />
            </View>
          ) : null}
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {model.title}
            </Text>
            {model.preview ? (
              <Text style={styles.rowPreview} numberOfLines={1}>
                {showLabel && !showAvatar ? `${labelOf(model.profile)} · ${model.preview}` : model.preview}
              </Text>
            ) : showLabel && !showAvatar ? (
              <Text style={styles.rowPreview} numberOfLines={1}>
                {labelOf(model.profile)}
              </Text>
            ) : null}
          </View>
          <View style={styles.rowMeta}>
            {spinner ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <View style={[styles.dot, { backgroundColor: DOT_COLOUR[model.state] ?? colors.faint }]} />
            )}
            {model.age ? <Text style={styles.rowAge}>{model.age}</Text> : null}
          </View>
        </Pressable>
      );
    },
    [active, labelOf, mode, openRow, roster.avatarUrls, selected, styles],
  );

  const renderItem = useCallback(
    ({ item }: { item: SplitItem }) => {
      if (item.kind === 'header') {
        return (
          <View style={styles.bucketHeader} accessibilityRole="header">
            <Text style={styles.bucketLabel}>{item.bucket === 'unread' ? t.perso.unread : t.perso.read}</Text>
            <Text style={styles.groupCount}>{item.count}</Text>
          </View>
        );
      }
      if (item.kind === 'groupbox') {
        // 0.34.0 — the desktop pane's group BOX: the group's own colour outlines the box and fills
        // it softly (header and rows share the paint). 0.33.0 drew a flat heading row over plain rows.
        const fill = softColour(item.color, 0.22);
        const edge = solidColour(item.color) ?? colors.border;
        return (
          <View style={[styles.groupBox, { borderColor: edge, backgroundColor: fill ?? colors.panel }]}>
            <Pressable
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                roster.sessionGroupActions.toggle(item.profile, item.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={t.roster.sessionGroups.toggle(item.name, item.count)}
              accessibilityState={{ expanded: !item.collapsed }}
              style={({ pressed }) => [styles.groupRow, pressed && styles.pressed]}
            >
              <Ionicons name={item.collapsed ? 'chevron-forward' : 'chevron-down'} size={14} color={colors.muted} />
              <View style={[styles.groupSwatch, { backgroundColor: edge }]} />
              <Text style={styles.groupName} numberOfLines={1}>
                {active === null ? `${labelOf(item.profile)} · ${item.name}` : item.name}
              </Text>
              <Text style={styles.groupCount}>{item.count}</Text>
            </Pressable>
            {item.buckets.map((group) => (
              <React.Fragment key={group.bucket}>
                <View style={styles.boxBucket} accessibilityRole="header">
                  <Text style={styles.boxBucketLabel}>{bucketLabel(group.bucket)}</Text>
                  <Text style={styles.groupCount}>{group.sessions.length}</Text>
                </View>
                {group.sessions.map((model) => rowFor(model, group.bucket === 'running'))}
              </React.Fragment>
            ))}
          </View>
        );
      }
      return rowFor(item.model);
    },
    [active, labelOf, roster.sessionGroupActions, rowFor, styles],
  );

  /** Focus mini strip row: short title, avatar, a status dot (spinner while running). */
  const stripRowFor = useCallback(
    (model: SessionRowModel, spinner = false) => {
      const isSelected = selected?.id === model.id && (selected?.profile ?? '') === (model.profile ?? '');
      return (
        <Pressable
          key={`strip:${model.profile}:${model.id}`}
          onPress={() => {
            if (isSelected) {
              setFocusView('expanded');
              return;
            }
            setSelected({ id: model.openId || model.id, profile: model.profile, title: model.title });
          }}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          accessibilityState={{ selected: isSelected }}
          style={({ pressed }) => [styles.stripRow, isSelected && styles.stripRowSelected, pressed && styles.pressed]}
        >
          <Avatar
            name={model.profile || 'default'}
            label={labelOf(model.profile)}
            source={roster.avatarUrls[model.profile] ?? null}
            size={14}
          />
          <Text style={[styles.stripTitle, isSelected && styles.stripTitleSelected]} numberOfLines={1}>
            {retractTitle(model.title)}
          </Text>
          {spinner ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <View style={[styles.stripDot, { backgroundColor: DOT_COLOUR[model.state] ?? colors.faint }]} />
          )}
        </Pressable>
      );
    },
    [labelOf, roster.avatarUrls, selected, styles],
  );

  /** Focus mini strip: bucket headers (unread → read; running is the dock) and their rows. */
  const renderStrip = useCallback(
    ({ item }: { item: SplitItem }) => {
      if (item.kind === 'header') {
        return (
          <View style={styles.stripBucket} accessibilityRole="header">
            <Text style={styles.stripBucketLabel}>{item.bucket === 'unread' ? t.perso.unread : t.perso.read}</Text>
          </View>
        );
      }
      if (item.kind !== 'session') return null;
      return stripRowFor(item.model);
    },
    [stripRowFor],
  );

  if (!configured) {
    return (
      <View style={[styles.screen, styles.centered, { paddingTop: insets.top, paddingHorizontal: space.xl }]}>
        <Text style={styles.emptyTitle}>{t.split.signInTitle}</Text>
        <Text style={styles.emptyBody}>{t.split.signInBody}</Text>
        <View style={styles.signInBox}>
          <SignIn />
        </View>
      </View>
    );
  }

  const listCollapsedNow = mode === 'main' && listCollapsed;
  const focusHidden = mode === 'focus' && focusView === 'hidden';
  const stripMode = mode === 'focus' && focusView === 'mini';
  const showList = mode === 'main' ? !listCollapsed : focusView !== 'hidden';
  const overlay = mode === 'main' ? !listCollapsed : focusView !== 'hidden';

  const toolbar = (
    <View style={styles.toolbar}>
      <Pressable
        onPress={() => {
          if (mode === 'focus') setFocusView('hidden');
          else setListCollapsed(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={t.split.collapseList}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="menu" size={22} color={colors.text} />
      </Pressable>
      {mode === 'main' ? (
      <Pressable
        onPress={searchOpen ? () => { setSearchOpen(false); setQuery(''); } : () => setSearchOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t.split.searchLabel}
        accessibilityState={{ selected: searchOpen }}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="search-outline" size={20} color={searchOpen ? colors.accent : colors.text} />
      </Pressable>
      ) : null}
      {mode === 'main' ? (
      <Pressable
        onPress={() => setActivityOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t.activity.open}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="pulse-outline" size={20} color={colors.text} />
      </Pressable>
      ) : null}
      <Pressable
        onPress={mode === 'focus' ? leaveFocus : enterFocus}
        accessibilityRole="button"
        accessibilityLabel={focus.pending ? `${t.focus.open} · ${focus.pending}` : t.focus.open}
        accessibilityState={{ selected: mode === 'focus' }}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="locate-outline" size={20} color={mode === 'focus' || focus.pending ? colors.accent : colors.text} />
        {mode === 'main' && focus.pending ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{focus.pending}</Text>
          </View>
        ) : null}
      </Pressable>
      {/* 0.32.0 — no layers button: the Perso page is a phone view and has no place on the iPad. */}
      {mode === 'main' ? (
        <>
          <View style={styles.toolbarSpacer} />
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="button"
            accessibilityLabel={t.a11y.settings}
            hitSlop={8}
            style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
          >
            <Ionicons name="settings-outline" size={20} color={colors.text} />
          </Pressable>
        </>
      ) : null}
    </View>
  );

  const listColumn = showList ? (
    stripMode ? (
      <View style={[styles.listPane, { width: FOCUS_STRIP_WIDTH, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border }]}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={renderStrip}
          contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xs }}
          ListHeaderComponent={
            <Pressable
              onPress={() => setFocusView('expanded')}
              accessibilityRole="button"
              accessibilityLabel={t.split.expandList}
              hitSlop={6}
              style={styles.stripHeader}
            >
              <Ionicons name="chevron-forward" size={14} color={colors.muted} />
            </Pressable>
          }
          ListEmptyComponent={
            <View style={styles.stripEmpty}>
              <Text style={styles.stripTitle}>—</Text>
            </View>
          }
        />
        {running.length ? (
          <View style={styles.runningDock}>
            {running.map((model) => stripRowFor(model, true))}
            <View style={[styles.stripHeader, { paddingBottom: insets.bottom + space.xs }]}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.stripBucketLabel}>{t.perso.running}</Text>
            </View>
          </View>
        ) : null}
      </View>
    ) : (
      <View style={[styles.listPane, { width: paneWidth }]}>
        {searchOpen ? (
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t.split.searchPlaceholder}
            placeholderTextColor={colors.faint}
            accessibilityLabel={t.split.searchLabel}
            autoCorrect={false}
            autoCapitalize="none"
            style={styles.search}
          />
        ) : null}
        {roster.feedError ? (
          <Pressable onPress={() => void roster.refresh()} style={styles.noticeCard}>
            <Text style={styles.noticeText}>{roster.feedError.message}</Text>
          </Pressable>
        ) : null}
        <FlatList
          style={styles.list}
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          extraData={`${selected?.id ?? ''}|${language}`}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={roster.refreshing} onRefresh={() => void roster.refresh()} tintColor={colors.muted} />
          }
          ListEmptyComponent={
            roster.loading ? (
              <View style={styles.centered}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.emptyBody}>{t.loading}</Text>
              </View>
            ) : (
              <View style={styles.centered}>
                <Text style={styles.emptyTitle}>
                  {mode === 'focus' ? t.focus.emptyTitle : active ? t.perso.emptyProfileTitle : t.perso.emptyTitle}
                </Text>
                <Text style={styles.emptyBody}>
                  {mode === 'focus' ? t.focus.emptyHint : active ? t.perso.emptyProfileBody : t.perso.emptyBody}
                </Text>
              </View>
            )
          }
          contentContainerStyle={{ paddingBottom: insets.bottom + space.xl, flexGrow: 1 }}
        />
        {/* 0.35.0 — the Running bucket is pinned at the bottom of the pane: its rows stack upward
            under a header carrying the spinner, and its rows trade their dot for a spinner. */}
        {running.length ? (
          <View style={styles.runningDock}>
            {runningOpen ? running.map((model) => rowFor(model, true)) : null}
            <Pressable
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setRunningOpen((open) => !open);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${t.perso.running} (${running.length})`}
              accessibilityState={{ expanded: runningOpen }}
              style={styles.runningHeader}
            >
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.runningTitle}>{t.perso.running}</Text>
              <Text style={styles.groupCount}>{running.length}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    )
  ) : null;

  const showToolbar = mode === 'main' ? !listCollapsed : focusView === 'expanded';
  const railW = railWidthFor(scale);
  const leftBoxWidth = (mode === 'main' ? railW : 0) + (showList ? (stripMode ? FOCUS_STRIP_WIDTH : paneWidth) : 0);
  const railEl = (
    <PersoRail
      entries={rail}
      onSelect={onDisc}
      sections={roster.sections}
      onToggleFolder={onFolderPress}
      activeFolder={folderFilter}
    />
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {leftBoxWidth > 0 ? (
        <View style={[styles.leftBox, { width: leftBoxWidth }]}>
          {showToolbar ? toolbar : null}
          <View style={styles.leftRow}>
            {mode === 'main' ? (
              listCollapsedNow ? (
                <Pressable
                  onPress={() => setListCollapsed(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t.split.expandList}
                  style={styles.collapsedRail}
                >
                  {/* 0.36.0 — the hamburger stays in the top-left slot it has when expanded. */}
                  <View style={styles.collapsedMenu}>
                    <Ionicons name="menu" size={22} color={colors.text} />
                  </View>
                  {railEl}
                </Pressable>
              ) : (
                <View style={styles.railColumn}>{railEl}</View>
              )
            ) : null}
            {listColumn}
          </View>
        </View>
      ) : null}

      {showList && !stripMode ? (
        <View {...pan.panHandlers} accessibilityRole="adjustable" accessibilityLabel={t.split.resizePane} style={styles.separator}>
          <View pointerEvents="none" style={styles.separatorLine} />
          <View pointerEvents="none" style={styles.separatorGrip} />
        </View>
      ) : null}

      <View style={styles.chatPane}>
        {focusHidden ? (
          <Pressable
            onPress={() => setFocusView('expanded')}
            accessibilityRole="button"
            accessibilityLabel={t.split.expandList}
            hitSlop={8}
            style={styles.collapsedMenuAbs}
          >
            <Ionicons name="menu" size={22} color={colors.text} />
          </Pressable>
        ) : null}
        {selected ? (
          <ThreadScreen
            key={selected.id}
            embedded
            sessionId={selected.id}
            profile={selected.profile}
            title={selected.title}
            onOpenSession={(target) => setSelected(target)}
          />
        ) : (
          <View style={styles.centered}>
            <Text style={styles.emptyTitle}>{t.split.emptyTitle}</Text>
            <Text style={styles.emptyBody}>{t.split.emptyBody}</Text>
          </View>
        )}
        {overlay ? (
          <Pressable
            onPress={onChatTap}
            accessibilityRole="button"
            accessibilityLabel={t.split.retractList}
            style={[StyleSheet.absoluteFill, styles.retractCatcher]}
          />
        ) : null}
      </View>

      <ActivitySheet
        visible={activityOpen}
        backend={backend}
        sessions={activitySessions}
        profile={active ?? ''}
        onClose={() => setActivityOpen(false)}
        onOpen={(sessionId, profile) => {
          setActivityOpen(false);
          // 0.36.0 — open the LIVE continuation (`resolved_id`), never the ancestor id: opening a
          // compacted session by its stored id answered 404 from the gateway.
          const rows = roster.allSessions as unknown as (FeedSession & { resolved_id?: string | null })[];
          const match =
            rows.find((row) => String(row.id) === sessionId && String(row.profile ?? 'default') === (profile || 'default')) ??
            rows.find((row) => String(row.id) === sessionId);
          const openId = String(match?.resolved_id ?? sessionId);
          const openProfile = match ? String(match.profile ?? 'default') : profile;
          setSelected(openProfile ? { id: openId, profile: openProfile } : { id: openId });
        }}
      />
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    screen: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
    leftBox: { flexDirection: 'column' },
    leftRow: { flex: 1, flexDirection: 'row', minHeight: 0 },
    railColumn: { flexDirection: 'row', alignItems: 'stretch' },
    listPane: { minWidth: 0 },
    chatPane: { flex: 1, minWidth: 0, position: 'relative' },
    collapsedRail: { alignItems: 'center' },
    collapsedMenu: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginTop: space.xs },
    collapsedMenuAbs: {
      position: 'absolute',
      top: 4,
      left: space.sm,
      zIndex: 30,
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md,
      backgroundColor: colors.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    stripDot: { width: 8, height: 8, borderRadius: 4 },
    stripBucket: { paddingHorizontal: space.xs, paddingVertical: 2, alignItems: 'center' },
    stripBucketLabel: { color: colors.muted, fontSize: scalePx(scale, 9), fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase' },
    focusHandle: {
      position: 'absolute',
      left: 0,
      top: '46%',
      zIndex: 20,
      width: 22,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderTopRightRadius: radius.md,
      borderBottomRightRadius: radius.md,
      backgroundColor: colors.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    separator: { width: 10, marginLeft: -5, marginRight: -5, zIndex: 5, alignItems: 'center', justifyContent: 'center' },
    separatorLine: { position: 'absolute', top: 0, bottom: 0, left: 4, width: 2, backgroundColor: colors.border },
    separatorGrip: { width: 4, height: 64, borderRadius: 2, backgroundColor: colors.muted, opacity: 0.8 },
    boxBucket: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: space.sm,
      paddingTop: space.xs,
      paddingBottom: 2,
    },
    boxBucketLabel: { flex: 1, color: colors.muted, fontSize: scalePx(scale, 10), fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' },
    bucketHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: space.sm,
      paddingTop: space.md,
      paddingBottom: space.xs,
      backgroundColor: colors.bg,
    },
    bucketLabel: { flex: 1, color: colors.muted, fontSize: scalePx(scale, 11), fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
    runningDock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.panel },
    runningHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs + 2,
    },
    runningTitle: { flex: 1, color: colors.muted, fontSize: scalePx(scale, 11), fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.panel,
    },
    toolbarSpacer: { flex: 1 },
    toolButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
    pressed: { opacity: 0.6 },
    badge: {
      position: 'absolute',
      top: 2,
      right: 2,
      minWidth: 14,
      height: 14,
      borderRadius: 7,
      paddingHorizontal: 3,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accent,
    },
    badgeText: { color: colors.accentText, fontSize: scalePx(scale, 10), fontWeight: '700' },
    search: {
      marginHorizontal: space.sm,
      marginTop: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs + 2,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.panel,
      color: colors.text,
      fontSize: scalePx(scale, font.small),
    },
    list: { flex: 1 },
    groupBox: {
      marginHorizontal: space.xs,
      marginTop: space.xs,
      borderRadius: radius.md,
      borderWidth: 1,
      overflow: 'hidden',
    },
    groupRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs + 2,
    },
    groupSwatch: { width: 10, height: 10, borderRadius: 3 },
    groupName: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.small), fontWeight: '700' },
    groupCount: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    rowActive: { backgroundColor: colors.panelAlt },
    rowBar: { width: 3, alignSelf: 'stretch' },
    rowAvatar: { paddingLeft: space.sm },
    rowBody: { flex: 1, minWidth: 0, paddingVertical: space.sm, paddingHorizontal: space.sm, gap: 2 },
    rowTitle: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    rowPreview: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    rowMeta: { alignItems: 'flex-end', gap: 4, paddingRight: space.sm },
    dot: { width: 8, height: 8, borderRadius: 4 },
    rowAge: { color: colors.faint, fontSize: scalePx(scale, 10) },
    stripHeader: { alignItems: 'center', paddingVertical: space.xs },
    stripRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: space.xs,
      paddingVertical: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    stripRowSelected: {
      backgroundColor: colors.panelAlt,
      borderLeftWidth: 2,
      borderLeftColor: colors.accent,
      shadowColor: colors.accent,
      shadowOpacity: 0.8,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 0 },
      elevation: 6,
    },
    stripTitle: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.small) },
    stripTitleSelected: { color: colors.accent, fontWeight: '700' },
    stripEmpty: { alignItems: 'center', paddingVertical: space.xl },
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.sm },
    emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', textAlign: 'center' },
    emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center' },
    signInBox: { width: '100%', maxWidth: 420, marginTop: space.md },
    noticeCard: {
      marginHorizontal: space.sm,
      marginTop: space.xs,
      padding: space.sm,
      borderRadius: radius.md,
      backgroundColor: colors.panelAlt,
    },
    noticeText: { color: colors.text, fontSize: scalePx(scale, font.small) },
    retractCatcher: { backgroundColor: 'transparent' },
  });
};
