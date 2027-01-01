/**
 * The iPad split — the desktop personae pane on the left, the chat on the right (0.30.0).
 *
 *   rail │ hamburger · toolbar · search │ sessions │ chat
 *   1/3 left (resizable, or collapsed to the rail alone)      2/3 right
 *
 * The left list is built from `useRoster` (the screen the phone uses), so every synced document
 * reaches it: session groups with their colours and collapse state, the per-profile sort mode and
 * manual order, the roster filters and their hidden axis, session colours and the focus list. The
 * model is `src/split/model.ts`, pure and asserted.
 *
 * Gestures and modes:
 *  - hamburger: collapses the list to the rail; hamburger again or any profile disc expands it.
 *  - the separator drags (`PanResponder`), clamped by `clampLeftWidth`.
 *  - focus mode (the Target button): the same view without the rail, list = the Focus entries only.
 *    A touch on the chat retracts the list to a narrow strip of 12-char titles; a touch on the strip
 *    expands it again.
 */
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import { liveRequestSessions, subscribeLiveRequests } from '../api/backend';
import { SignIn } from '../connect/SignIn';
import { useFocus } from '../focus/useFocus';
import { t, useLanguage } from '../i18n';
import type { FeedSession, SessionRowModel } from '../logic/rosterFeed';
import type { RailEntry } from '../perso/rail';
import { parseActive, railEntries, railOrder } from '../perso/rail';
import { PersoRail } from '../perso/PersoRail';
import { useRoster } from '../roster/useRoster';
import { useSettings, useTextScale } from '../SettingsContext';
import { storeGet, storeSet } from '../storage';
import { scalePx, type TextScaleStep } from '../textScale';
import { colors, font, radius, space } from '../theme';
import ThreadScreen from '../thread/ThreadScreen';
import { useBackend } from '../useBackend';
import {
  FOCUS_STRIP_WIDTH,
  clampLeftWidth,
  defaultLeftWidth,
  retractTitle,
} from './layout';
import { buildSplitList, type SplitItem } from './model';

/** Device-local: which profile the list is narrowed to (`''` = All). */
const SPLIT_FILTER_KEY = 'personae.split.profile';

export type SplitTarget = { id: string; profile?: string; title?: string };

type SplitMode = 'main' | 'focus';

/** The row's dot — the same state `dotStateFor` paints everywhere else. */
const DOT_COLOUR: Record<SessionRowModel['state'], string> = {
  'needs-input': colors.amber,
  unread: colors.green,
  idle: colors.faint,
};

export function SplitScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const language = useLanguage();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { backend } = useBackend();
  const { settings } = useSettings();

  const roster = useRoster();
  const focus = useFocus();

  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<SplitTarget | null>(null);
  const [mode, setMode] = useState<SplitMode>('main');
  /** Hamburger: hide the list column, keeping the rail (and its discs as the second way back). */
  const [listCollapsed, setListCollapsed] = useState(false);
  /** Focus mode: a touch on the chat shrinks the list until the list is touched. */
  const [retracted, setRetracted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  const [live, setLive] = useState<ReadonlySet<string>>(() => liveRequestSessions());
  /** The divider the user dragged to; null = the default third. */
  const [leftWidth, setLeftWidth] = useState<number | null>(null);
  const { width: windowWidth } = useWindowDimensions();

  useEffect(() => subscribeLiveRequests(() => setLive(liveRequestSessions())), []);

  const names = useMemo(() => railOrder(roster.contacts, roster.allSessions as unknown as FeedSession[]), [roster.contacts, roster.allSessions]);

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

  const configured = Boolean(settings.baseUrl?.trim()) && Boolean(settings.apiKey?.trim());

  const items = useMemo<SplitItem[]>(
    () =>
      buildSplitList({
        profile: mode === 'focus' ? null : active,
        sessions: roster.allSessions as unknown as FeedSession[],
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
      roster.allSessions,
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

  const retractedNow = mode === 'focus' && retracted;
  const paneWidth = retractedNow
    ? FOCUS_STRIP_WIDTH
    : clampLeftWidth(leftWidth ?? defaultLeftWidth(windowWidth), windowWidth);

  const enterFocus = useCallback(() => {
    setMode('focus');
    setRetracted(false);
    setListCollapsed(false);
  }, []);
  const leaveFocus = useCallback(() => {
    setMode('main');
    setRetracted(false);
  }, []);

  const onDisc = useCallback(
    (profile: string | null) => {
      selectProfile(profile);
      setListCollapsed(false);
    },
    [selectProfile],
  );

  const openRow = useCallback((model: SessionRowModel) => {
    setSelected({ id: model.openId || model.id, profile: model.profile, title: model.title });
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: SplitItem }) => {
      if (item.kind === 'group') {
        return (
          <Pressable
            onPress={() => roster.sessionGroupActions.toggle(item.profile, item.id)}
            accessibilityRole="button"
            accessibilityLabel={t.roster.sessionGroups.toggle(item.name, item.count)}
            accessibilityState={{ expanded: !item.collapsed }}
            style={({ pressed }) => [styles.groupRow, pressed && styles.pressed]}
          >
            <Ionicons name={item.collapsed ? 'chevron-forward' : 'chevron-down'} size={14} color={colors.muted} />
            <View style={[styles.groupSwatch, { backgroundColor: item.color ?? colors.border }]} />
            <Text style={styles.groupName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.groupCount}>{item.count}</Text>
          </Pressable>
        );
      }
      const { model } = item;
      const isSelected = selected?.id === model.id && (selected?.profile ?? '') === (model.profile ?? '');
      const colour = model.color;
      return (
        <Pressable
          onPress={() => openRow(model)}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          style={({ pressed }) => [
            styles.row,
            isSelected && styles.rowActive,
            pressed && styles.pressed,
          ]}
        >
          <View style={[styles.rowBar, { backgroundColor: colour ?? 'transparent' }]} />
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {model.title}
            </Text>
            {model.preview ? (
              <Text style={styles.rowPreview} numberOfLines={1}>
                {model.preview}
              </Text>
            ) : null}
          </View>
          <View style={styles.rowMeta}>
            <View style={[styles.dot, { backgroundColor: DOT_COLOUR[model.state] ?? colors.faint }]} />
            {model.age ? <Text style={styles.rowAge}>{model.age}</Text> : null}
          </View>
        </Pressable>
      );
    },
    [openRow, roster.sessionGroupActions, selected, styles, t],
  );

  /** The retracted focus strip: title and nothing else, twelve characters of it. */
  const renderStrip = useCallback(
    ({ item }: { item: SplitItem }) => {
      if (item.kind !== 'session') return null;
      const model = item.model;
      return (
        <Pressable
          onPress={() => setRetracted(false)}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          style={({ pressed }) => [styles.stripRow, pressed && styles.pressed]}
        >
          <Text style={styles.stripTitle} numberOfLines={1}>
            {retractTitle(model.title)}
          </Text>
        </Pressable>
      );
    },
    [styles],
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

  const toolbar = (
    <View style={styles.toolbar}>
      {mode === 'focus' ? (
        <Pressable
          onPress={() => setListCollapsed(true)}
          accessibilityRole="button"
          accessibilityLabel={t.split.collapseList}
          hitSlop={8}
          style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
        >
          <Ionicons name="menu" size={22} color={colors.text} />
        </Pressable>
      ) : null}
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
      <Pressable
        onPress={() => setActivityOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t.activity.open}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="pulse-outline" size={20} color={colors.text} />
      </Pressable>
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
      <Pressable
        onPress={() => router.push('/perso')}
        accessibilityRole="button"
        accessibilityLabel={t.perso.title}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="layers-outline" size={20} color={colors.text} />
      </Pressable>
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
    </View>
  );

  const listColumn = (
    <View style={[styles.listPane, { width: paneWidth }]}>
      {retractedNow ? (
        <FlatList
          data={items}
          keyExtractor={(item) => item.key}
          renderItem={renderStrip}
          contentContainerStyle={{ paddingTop: insets.top, paddingBottom: insets.bottom + space.xl }}
          ListEmptyComponent={
            <View style={styles.stripEmpty}>
              <Text style={styles.stripTitle}>—</Text>
            </View>
          }
        />
      ) : (
        <>
          {toolbar}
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
        </>
      )}
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {listCollapsed ? (
        mode === 'main' ? (
          <View style={styles.railColumn}>
            <Pressable
              onPress={() => setListCollapsed(false)}
              accessibilityRole="button"
              accessibilityLabel={t.split.expandList}
              hitSlop={8}
              style={({ pressed }) => [styles.railMenu, pressed && styles.pressed]}
            >
              <Ionicons name="menu" size={22} color={colors.text} />
            </Pressable>
            <PersoRail entries={rail} onSelect={onDisc} />
          </View>
        ) : null
      ) : (
        <>
          {mode === 'main' ? (
            <View style={styles.railColumn}>
              <Pressable
                onPress={() => setListCollapsed(true)}
                accessibilityRole="button"
                accessibilityLabel={t.split.collapseList}
                hitSlop={8}
                style={({ pressed }) => [styles.railMenu, pressed && styles.pressed]}
              >
                <Ionicons name="menu" size={22} color={colors.text} />
              </Pressable>
              <PersoRail entries={rail} onSelect={onDisc} />
            </View>
          ) : null}
          {listColumn}
          {!retractedNow ? (
            <View
              {...pan.panHandlers}
              accessibilityRole="adjustable"
              accessibilityLabel={t.split.resizePane}
              style={styles.separator}
            >
              <View style={styles.separatorGrip} />
            </View>
          ) : null}
        </>
      )}

      <View style={styles.chatPane}>
        {listCollapsed ? (
          <Pressable
            onPress={() => setListCollapsed(false)}
            accessibilityRole="button"
            accessibilityLabel={t.split.expandList}
            hitSlop={10}
            style={({ pressed }) => [styles.menuFloat, pressed && styles.pressed]}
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
        {mode === 'focus' && !retracted && !listCollapsed ? (
          <Pressable
            onPress={() => setRetracted(true)}
            accessibilityRole="button"
            accessibilityLabel={t.split.retractList}
            style={[StyleSheet.absoluteFill, styles.retractCatcher]}
          />
        ) : null}
      </View>

      <ActivitySheet
        visible={activityOpen}
        backend={backend}
        sessions={roster.allSessions}
        profile={active ?? ''}
        onClose={() => setActivityOpen(false)}
        onOpen={(sessionId, profile) => {
          setActivityOpen(false);
          setSelected({ id: sessionId, ...(profile ? { profile } : {}) });
        }}
      />
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    screen: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
    railColumn: { flexDirection: 'row', alignItems: 'stretch' },
    railMenu: {
      width: 40,
      alignItems: 'center',
      paddingTop: space.sm,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: colors.border,
      backgroundColor: colors.panel,
    },
    listPane: { minWidth: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
    chatPane: { flex: 1, minWidth: 0, position: 'relative' },
    menuFloat: {
      position: 'absolute',
      top: space.sm,
      left: space.sm,
      zIndex: 10,
      width: 40,
      height: 40,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    separator: { width: 8, marginLeft: -4, marginRight: -4, zIndex: 5, alignItems: 'center', justifyContent: 'center' },
    separatorGrip: { width: 3, flex: 1, maxHeight: 120, borderRadius: 2, backgroundColor: colors.border },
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
    toolButton: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.md,
    },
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
    groupRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs + 2,
      backgroundColor: colors.panelAlt,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    groupSwatch: { width: 10, height: 10, borderRadius: 3 },
    groupName: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.small), fontWeight: '700' },
    groupCount: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    rowActive: { backgroundColor: colors.panelAlt },
    rowBar: { width: 3, alignSelf: 'stretch' },
    rowBody: { flex: 1, minWidth: 0, paddingVertical: space.sm, paddingHorizontal: space.sm, gap: 2 },
    rowTitle: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    rowPreview: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    rowMeta: { alignItems: 'flex-end', gap: 4, paddingRight: space.sm },
    dot: { width: 8, height: 8, borderRadius: 4 },
    rowAge: { color: colors.faint, fontSize: scalePx(scale, 10) },
    stripRow: { paddingHorizontal: space.xs, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    stripTitle: { color: colors.text, fontSize: scalePx(scale, font.small) },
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
