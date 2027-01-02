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
  Animated,
  AppState,
  Easing,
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
import { UNASSIGNED, applyScopeOrder } from '../logic/sections';
import type { RailEntry } from '../perso/rail';
import { parseActive, railEntries, railOrder } from '../perso/rail';
import { PersoRail, railWidthFor } from '../perso/PersoRail';
import { PanelSheet, type PanelTab } from '../PanelSheet';
import { useRoster } from '../roster/useRoster';
import { useSettings, useTextScale } from '../SettingsContext';
import { storeGet, storeSet } from '../storage';
import { scalePx, type TextScaleStep } from '../textScale';
import { colors, font, radius, space } from '../theme';
import ThreadScreen from '../thread/ThreadScreen';
import { useBackend } from '../useBackend';
import { FOCUS_STRIP_WIDTH, clampLeftWidth, defaultLeftWidth, retractTitle } from './layout';
import { buildSplitList, type SplitItem, type SplitList } from './model';
import { moveOnto, type DragPayload, type DropAction, type DropTarget } from './dnd';
import { useDragController, type DragScroll } from './useDragController';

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
  working: colors.accent,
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
  /**
   * 0.45.0 — the list pane SLIDES: `listAnim` 1 (open) ↔ 0 (collapsed) drives both the left box's
   * width (rail + listAnim × list width) and the list's translateX, so expanding/collapsing is one
   * 220 ms ease instead of a pop. Width animation is layout → non-native driver.
   */
  const listAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(listAnim, {
      toValue: listCollapsed ? 0 : 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [listCollapsed, listAnim]);
  const [focusView, setFocusView] = useState<FocusView>('expanded');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  /** 0.45.0 — the work panel (Execution / Artifacts / Routines), opened from the rail's buttons. */
  const [panelTab, setPanelTab] = useState<PanelTab | null>(null);
  const [live, setLive] = useState<ReadonlySet<string>>(() => liveRequestSessions());
  /** 0.43.0 — a session waiting on a human (active_list status waiting) counts as live-waiting too. */
  const liveWaiting = useMemo<ReadonlySet<string>>(() => {
    const wait = roster.waitingIds;
    if (!wait || !wait.size) return live;
    return new Set([...live, ...wait]);
  }, [live, roster.waitingIds]);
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
        live: liveWaiting,
        avatarUrls: roster.avatarUrls,
        active,
        allLabel: t.perso.railAllLabel,
      }),
    [roster.contacts, roster.allSessions, liveWaiting, roster.avatarUrls, active],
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
        /* 0.45.0 — a folder filter REPLACES the profile filter: picking a folder the active profile
           is not in used to intersect to nothing. */
        profile: mode === 'focus' || folderFilter ? null : active,
        profileOrder: roster.contacts.map((row) => row.name),
        onlyProfiles: mode === 'focus' ? null : folderProfiles,
        sessions: feedSessions,
        filters: roster.prefs.filters,
        colours: roster.prefs.colours,
        sessionGroups: roster.prefs.sessionGroups,
        sessionSort: roster.prefs.sessionSort,
        sessionOrder: roster.prefs.sessionOrder,
        focus: mode === 'focus' ? focus.entries : null,
        live: liveWaiting,
        working: roster.workingIds,
        query,
        now: Date.now(),
      }),
    [
      mode,
      active,
      folderFilter,
      roster.contacts,
      folderProfiles,
      feedSessions,
      roster.prefs.filters,
      roster.prefs.colours,
      roster.prefs.sessionGroups,
      roster.prefs.sessionSort,
      roster.prefs.sessionOrder,
      focus.entries,
      liveWaiting,
      roster.workingIds,
      query,
    ],
  );
  const items = split.items;
  const running = split.running;

  // ── 0.39.0 — drag and drop: long-press to lift, floating row, lit targets, edge auto-scroll ──
  const listRef = useRef<FlatList<SplitItem>>(null);
  const listBoxRef = useRef<unknown>(null);
  const listOffset = useRef(0);
  const listContentH = useRef(0);
  const listViewH = useRef(0);
  const listBounds = useRef<{ top: number; bottom: number } | null>(null);
  const measureListBounds = useCallback(() => {
    const node = listBoxRef.current as { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null;
    node?.measureInWindow?.((_x, y, _w, h) => {
      if (Number.isFinite(y) && h > 0) listBounds.current = { top: y, bottom: y + h };
    });
  }, []);
  const dragScroll = useRef<DragScroll | null>(null);
  if (!dragScroll.current) {
    dragScroll.current = {
      scrollBy: (dy: number) => {
        const max = Math.max(0, listContentH.current - listViewH.current);
        const next = Math.min(max, Math.max(0, listOffset.current + dy));
        listRef.current?.scrollToOffset({ offset: next, animated: false });
      },
      bounds: () => listBounds.current,
    };
  }

  /** One profile's session ids in the order the list draws them (the session drag rewrites this). */
  const profileIdOrder = useCallback(
    (profile: string): string[] => {
      const out: string[] = [];
      for (const item of split.items) {
        if (item.kind === 'groupbox') {
          if (item.profile !== profile) continue;
          for (const bucket of item.buckets) for (const model of bucket.sessions) out.push(model.id);
        } else if (item.kind === 'session' && item.model.profile === profile) {
          out.push(item.model.id);
        }
      }
      for (const model of split.running) if (model.profile === profile) out.push(model.id);
      return [...new Set(out)];
    },
    [split],
  );

  /** The names the rail draws inside one folder scope (null = ungrouped), manual order applied. */
  const namesInScope = useCallback(
    (section: string | null): string[] => {
      const names = rail
        .filter((entry) => entry.profile !== null)
        .filter((entry) => (roster.sections.members?.[String(entry.profile)] ?? null) === (section ?? null))
        .map((entry) => String(entry.profile));
      return applyScopeOrder(names, roster.sections.order?.[section ?? UNASSIGNED], (name) => name);
    },
    [rail, roster.sections],
  );

  const performDrop = useCallback(
    (action: DropAction) => {
      switch (action.kind) {
        case 'file-session':
          roster.sessionGroupActions.file(action.profile, [action.sessionId], action.groupId);
          break;
        case 'reorder-session': {
          // Dragging a session re-orders the profile's list: the sort mode becomes manual and the
          // order document takes the drawn sequence with the dragged row moved onto the target row.
          const next = moveOnto(profileIdOrder(action.profile), action.sessionId, action.ontoId);
          roster.sessionSortActions.set(action.profile, 'manual');
          roster.sessionOrderActions.set(action.profile, next);
          break;
        }
        case 'reorder-group':
          roster.sessionGroupActions.place(action.profile, action.groupId, action.ontoId);
          break;
        case 'assign-profile':
          roster.fileInto([action.profile], action.sectionId);
          break;
        case 'reorder-profile': {
          const next = moveOnto(namesInScope(action.section), action.name, action.ontoName);
          roster.sectionActions.order(action.section ?? UNASSIGNED, next);
          break;
        }
        case 'reorder-section':
          roster.sectionActions.place(action.id, action.ontoId);
          break;
      }
    },
    [
      namesInScope,
      profileIdOrder,
      roster.fileInto,
      roster.sectionActions,
      roster.sessionGroupActions,
      roster.sessionOrderActions,
      roster.sessionSortActions,
    ],
  );

  const dnd = useDragController({ onDrop: performDrop, scroll: dragScroll });
  const dndDragRef = useRef(dnd.draggingRef);
  dndDragRef.current = dnd.draggingRef;
  const dndRemeasure = dnd.remeasure;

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
    /* 0.45.0 — main's list is DOCKED: tapping the chat never retracts it. Only the hamburger does. */
    if (mode === 'main') return;
    setFocusView((current) => (current === 'expanded' ? 'mini' : current === 'mini' ? 'hidden' : current));
  }, [mode]);

  const rowFor = useCallback(
    (model: SessionRowModel, spinner = false, groupId: string | null = null) => {
      const isSelected = selected?.id === model.id && (selected?.profile ?? '') === (model.profile ?? '');
      const showAvatar = mode === 'focus';
      const showLabel = mode === 'focus' || active === null;
      const rowKey = `row:${model.profile}:${model.id}`;
      const dragPayload: DragPayload = {
        kind: 'session',
        key: rowKey,
        profile: model.profile,
        id: model.id,
        title: model.title,
        groupId,
      };
      const rowTarget: DropTarget = {
        kind: 'row',
        key: rowKey,
        profile: model.profile,
        sessionId: model.id,
        groupId,
      };
      const lit = dnd.highlight === rowKey;
      return (
        <View
          key={`${model.profile}:${model.id}`}
          ref={dnd.registerTarget(rowKey, rowTarget) as never}
          {...dnd.dragProps(dragPayload)}
        >
        <Pressable
          onPress={() => {
            // A row lifted and released without a drag must not open the thread.
            if (dnd.justLifted()) return;
            openRow(model);
          }}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          style={({ pressed }) => [styles.row, isSelected && styles.rowActive, lit && styles.dropHoverRow, pressed && styles.pressed]}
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
        </View>
      );
    },
    [active, dnd, labelOf, mode, openRow, roster.avatarUrls, selected, styles],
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
        const boxKey = `box:${item.profile}:${item.id}`;
        const boxTarget: DropTarget = { kind: 'box', key: boxKey, profile: item.profile, groupId: item.id };
        const headPayload: DragPayload = {
          kind: 'group',
          key: `head:${item.profile}:${item.id}`,
          profile: item.profile,
          id: item.id,
          title: item.name,
        };
        const boxLit = dnd.highlight === boxKey;
        return (
          <View
            ref={dnd.registerTarget(boxKey, boxTarget) as never}
            style={[
              styles.groupBox,
              { borderColor: edge, backgroundColor: fill ?? colors.panel },
              boxLit && styles.dropHoverBox,
            ]}
          >
            {/* 0.39.0 — the heading is the group's drag handle: drag it onto another group to re-order. */}
            <View {...dnd.dragProps(headPayload)}>
              <Pressable
                onPress={() => {
                  if (dnd.justLifted()) return;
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
            </View>
            {item.buckets.map((group) => (
              <React.Fragment key={group.bucket}>
                <View style={styles.boxBucket} accessibilityRole="header">
                  <Text style={styles.boxBucketLabel}>{bucketLabel(group.bucket)}</Text>
                  <Text style={styles.groupCount}>{group.sessions.length}</Text>
                </View>
                {group.sessions.map((model) => rowFor(model, group.bucket === 'running', item.id))}
              </React.Fragment>
            ))}
          </View>
        );
      }
      return rowFor(item.model);
    },
    [active, dnd, labelOf, roster.sessionGroupActions, rowFor, styles],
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

  const focusHidden = mode === 'focus' && focusView === 'hidden';
  const stripMode = mode === 'focus' && focusView === 'mini';
  /* 0.45.0 — in main the list stays MOUNTED while collapsed (the slide-out needs it); its width and
     translate are driven by `listAnim`. */
  const showList = mode === 'main' ? true : focusView !== 'hidden';
  const overlay = mode === 'focus' && focusView !== 'hidden';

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
      <View
        ref={(node: unknown) => {
          listBoxRef.current = node;
          // The whole list pane is the "plain list" drop target: a grouped session dropped here leaves its group.
          dnd.registerTarget('list', { kind: 'list', key: 'list', profile: active })(node);
        }}
        onLayout={measureListBounds}
        style={[styles.listPane, { width: paneWidth }]}
      >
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
          ref={listRef}
          style={styles.list}
          // 0.39.0 — while a row is lifted the list must NOT steal the move as a scroll: the drag
          // owns the responder; the edge band scrolls it programmatically instead.
          scrollEnabled={!dnd.ghost}
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          extraData={`${selected?.id ?? ''}|${language}|${dnd.highlight ?? ''}`}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={50}
          onScroll={(event) => {
            listOffset.current = event.nativeEvent.contentOffset.y;
            // 0.39.0 — while a row is being dragged the drop targets move with the scroll: re-measure.
            if (dndDragRef.current?.current) dndRemeasure();
          }}
          onContentSizeChange={(_w, h) => {
            listContentH.current = h;
          }}
          onLayout={(event) => {
            listViewH.current = event.nativeEvent.layout.height;
            measureListBounds();
          }}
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
  const listW = showList ? (stripMode ? FOCUS_STRIP_WIDTH : paneWidth) : 0;
  const leftBoxWidth = (mode === 'main' ? railW : 0) + listW;
  /** 0.45.0 — main's left box width follows the slide: rail + listAnim × list width. */
  const mainLeftWidth = Animated.add(railW, Animated.multiply(listAnim, listW));
  const listSlide = listAnim.interpolate({ inputRange: [0, 1], outputRange: [-Math.max(listW, 1), 0] });
  const railEl = (
    <PersoRail
      entries={rail}
      onSelect={(profile) => {
        dnd.cancel();
        onDisc(profile);
      }}
      sections={roster.sections}
      onToggleFolder={(id) => {
        dnd.cancel();
        onFolderPress(id);
      }}
      activeFolder={folderFilter}
      onOpenPanel={mode === 'main' ? (tab) => setPanelTab(tab) : undefined}
      dragActive={Boolean(dnd.ghost)}
      dragFor={dnd.dragProps}
      registerDrop={dnd.registerTarget}
      highlightKey={dnd.highlight}
    />
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {leftBoxWidth > 0 ? (
        <Animated.View
          style={[
            styles.leftBox,
            { width: mode === 'main' ? mainLeftWidth : leftBoxWidth },
            mode === 'main' && styles.leftClip,
          ]}
        >
          {mode === 'main' ? (
            /* 0.45.0 — THE HEADER SLOT IS ALWAYS THERE in main: the toolbar (or, collapsed, just the
               hamburger) sits in a fixed-height strip, so the vertical rail starts at the same y
               whether the top bar is showing or not. */
            <View style={styles.headerSlot}>
              {showToolbar ? (
                toolbar
              ) : (
                <Pressable
                  onPress={() => setListCollapsed(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t.split.expandList}
                  hitSlop={8}
                  style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
                >
                  <Ionicons name="menu" size={22} color={colors.text} />
                </Pressable>
              )}
            </View>
          ) : showToolbar ? (
            toolbar
          ) : null}
          <View style={styles.leftRow}>
            {mode === 'main' ? <View style={styles.railColumn}>{railEl}</View> : null}
            {mode === 'main' ? (
              <Animated.View style={[styles.listSlide, { width: listW, transform: [{ translateX: listSlide }] }]}>
                {listColumn}
              </Animated.View>
            ) : (
              listColumn
            )}
          </View>
        </Animated.View>
      ) : null}

      {(mode === 'main' ? !listCollapsed : showList) && !stripMode ? (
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

      {/* 0.39.0 — the floating copy of the dragged row follows the finger (pointerEvents none). */}
      {dnd.ghost ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ghost,
            { transform: [{ translateX: dnd.ghostX }, { translateY: dnd.ghostY }] },
          ]}
        >
          <Ionicons
            name={
              dnd.ghost.kind === 'folder'
                ? 'folder-outline'
                : dnd.ghost.kind === 'profile'
                  ? 'person-outline'
                  : dnd.ghost.kind === 'group'
                    ? 'albums-outline'
                    : 'chatbox-ellipses-outline'
            }
            size={14}
            color={colors.accentText}
          />
          <Text style={styles.ghostText} numberOfLines={1}>
            {dnd.ghost.title}
          </Text>
        </Animated.View>
      ) : null}

      <PanelSheet
        visible={panelTab !== null}
        tab={panelTab ?? 'execution'}
        onTab={(tab) => setPanelTab(tab)}
        onClose={() => setPanelTab(null)}
        backend={backend}
        profile={active ?? 'all'}
      />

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

/** 0.45.0 — the toolbar / header-slot height, one number so the rail never shifts a pixel. */
const TOOLBAR_H = 44;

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
    // 0.39.0 — DnD: lit drop targets and the floating ghost.
    dropHoverRow: { backgroundColor: colors.accent + '22' },
    dropHoverBox: { borderWidth: 2 },
    ghost: {
      position: 'absolute',
      left: 0,
      top: 0,
      zIndex: 999,
      maxWidth: 220,
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: 6,
      borderRadius: radius.md,
      backgroundColor: colors.accent,
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 6,
    },
    ghostText: { flexShrink: 1, color: colors.accentText, fontSize: scalePx(scale, 13), fontWeight: '700' },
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
      paddingVertical: 0,
      height: TOOLBAR_H,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.panel,
    },
    /* 0.45.0 — the fixed header strip (toolbar or bare hamburger) above the rail and list in main. */
    headerSlot: {
      height: TOOLBAR_H,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: space.sm,
      gap: space.xs,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.panel,
    },
    leftClip: { overflow: 'hidden' },
    listSlide: { minWidth: 0 },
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
