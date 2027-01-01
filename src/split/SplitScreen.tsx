/**
 * The iPad split — the desktop's Personae pane, two thirds of it chat.
 *
 *   [rail][ toolbar + session list ]  |  [ chat pane ]
 *    ~50px           1/3                   2/3
 *
 * Everything on the left is the phone's own Perso machinery, not a copy: `usePerso(active)` is the
 * batched feed, `railEntries`/`railOrder`/`parseActive` are the rail's pure model, `PersoRail` draws
 * the discs and `PersoRow`/`PersoDivider` draw the rows. The chat pane is the SAME `ThreadScreen`
 * the thread route renders, embedded (`embedded`), so a bug fixed in the thread is fixed in both.
 *
 * Tapping a row selects it in the pane — no route push. `+` creates a session on the profile the
 * rail is on (or the first profile when the rail is on All) and selects it.
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivitySheet } from '../ActivitySheet';
import { normalizeError } from '../api/errors';
import { useFocus } from '../focus/useFocus';
import { t, useLanguage } from '../i18n';
import type { PersoItem } from '../perso/model';
import { PersoDivider, PersoRow } from '../perso/PersoRow';
import { PersoRail } from '../perso/PersoRail';
import { parseActive, railEntries, railOrder } from '../perso/rail';
import { usePerso } from '../perso/usePerso';
import { useSettings, useTextScale } from '../SettingsContext';
import { storeGet, storeSet } from '../storage';
import { scalePx, type TextScaleStep } from '../textScale';
import { colors, font, radius, space } from '../theme';
import ThreadScreen from '../thread/ThreadScreen';
import { useBackend } from '../useBackend';

/** Device-local: which profile the left list is narrowed to (`''` = All). */
const SPLIT_FILTER_KEY = 'personae.split.profile';

export type SplitTarget = { id: string; profile?: string; title?: string };

export function SplitScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useLanguage();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { backend } = useBackend();
  const { settings } = useSettings();

  const [active, setActive] = useState<string | null>(null);
  const perso = usePerso(active);
  const focus = useFocus();

  const [selected, setSelected] = useState<SplitTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const names = useMemo(() => railOrder(perso.profiles, perso.sessions), [perso.profiles, perso.sessions]);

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

  const rail = useMemo(
    () =>
      railEntries({
        profiles: perso.profiles,
        sessions: perso.sessions,
        live: perso.live,
        avatarUrls: perso.avatarUrls,
        labels: perso.labels,
        active,
        allLabel: t.perso.railAllLabel,
      }),
    [perso.profiles, perso.sessions, perso.live, perso.avatarUrls, perso.labels, active],
  );

  /** Search narrows the drawn rows and drops the dividers, so no header counts rows that are hidden. */
  const items = useMemo<PersoItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return perso.list.items;
    return perso.list.items.filter((item) => item.kind === 'row' && item.row.title.toLowerCase().includes(q));
  }, [perso.list.items, query]);

  const configured = Boolean(settings.baseUrl?.trim()) && Boolean(settings.apiKey?.trim());

  const newSession = useCallback(async () => {
    const owner = active ?? names[0] ?? '';
    if (!owner) {
      setNotice(t.split.noProfile);
      return;
    }
    setCreating(true);
    setNotice(null);
    try {
      const created = await backend.createSession('', owner);
      await perso.refresh();
      if (created?.id) setSelected({ id: created.id, profile: owner, title: created.title ?? '' });
    } catch (error) {
      setNotice(normalizeError(error).message);
    } finally {
      setCreating(false);
    }
  }, [active, backend, names, perso]);

  const renderItem = useCallback(
    ({ item }: { item: PersoItem }) => {
      if (item.kind === 'divider') {
        const label = item.bucket === 'unread' ? t.perso.unread : item.bucket === 'running' ? t.perso.running : t.perso.read;
        return <PersoDivider label={label} count={item.count} />;
      }
      const { row } = item;
      return (
        <PersoRow
          row={row}
          label={perso.labels[row.profile] ?? row.profile}
          avatarUrl={perso.avatarUrls[row.profile] ?? null}
          onOpen={() => setSelected({ id: row.openId, profile: row.profile, title: row.title })}
        />
      );
    },
    [perso.avatarUrls, perso.labels],
  );

  const toolbar = (
    <View style={styles.toolbar}>
      <Pressable
        onPress={() => void newSession()}
        disabled={creating}
        accessibilityRole="button"
        accessibilityLabel={t.split.newSession}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed, creating && styles.disabled]}
      >
        <Ionicons name="add" size={22} color={colors.text} />
      </Pressable>
      <Pressable
        onPress={() => {
          setSearchOpen((open) => !open);
          if (searchOpen) setQuery('');
        }}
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
        onPress={() => router.push('/focus')}
        accessibilityRole="button"
        accessibilityLabel={focus.pending ? `${t.focus.open} · ${focus.pending}` : t.focus.open}
        hitSlop={8}
        style={({ pressed }) => [styles.toolButton, pressed && styles.pressed]}
      >
        <Ionicons name="locate-outline" size={20} color={focus.pending ? colors.accent : colors.text} />
        {focus.pending ? (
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

  const listBody = !configured ? (
    <View style={styles.centered}>
      <Text style={styles.emptyTitle}>{t.split.signInTitle}</Text>
      <Text style={styles.emptyBody}>{t.split.signInBody}</Text>
      <Pressable
        onPress={() => router.push('/connect')}
        accessibilityRole="button"
        accessibilityLabel={t.split.signIn}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      >
        <Text style={styles.primaryText}>{t.split.signIn}</Text>
      </Pressable>
    </View>
  ) : (
    <FlatList
      style={styles.list}
      data={items}
      keyExtractor={(item) => item.key}
      renderItem={renderItem}
      extraData={perso.labels}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={perso.refreshing}
          onRefresh={() => void perso.refresh()}
          tintColor={colors.muted}
        />
      }
      ListFooterComponent={
        perso.hasMore && !query.trim() ? (
          <Pressable
            onPress={perso.showMore}
            accessibilityRole="button"
            accessibilityLabel={t.perso.showMore(perso.list.total - perso.list.shown)}
            style={({ pressed }) => [styles.showMore, pressed && styles.pressed]}
          >
            <Text style={styles.showMoreText}>{t.perso.showMore(perso.list.total - perso.list.shown)}</Text>
          </Pressable>
        ) : null
      }
      ListEmptyComponent={
        perso.loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.emptyBody}>{t.loading}</Text>
          </View>
        ) : perso.feedError ? (
          <View style={styles.centered}>
            <Text style={styles.emptyBody}>{perso.feedError.message}</Text>
          </View>
        ) : (
          <View style={styles.centered}>
            <Text style={styles.emptyBody}>{t.perso.emptyTitle}</Text>
          </View>
        )
      }
      contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
    />
  );

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      <View style={styles.left}>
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
        {notice ? (
          <Pressable onPress={() => setNotice(null)} style={styles.noticeCard}>
            <Text style={styles.noticeText}>{notice}</Text>
          </Pressable>
        ) : null}
        <View style={styles.leftBody}>
          <PersoRail entries={rail} onSelect={selectProfile} />
          <View style={styles.listColumn}>{listBody}</View>
        </View>
      </View>

      <View style={styles.chatPane}>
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
      </View>

      <ActivitySheet
        visible={activityOpen}
        backend={backend}
        sessions={perso.sessions}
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
    left: { flex: 1, minWidth: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
    leftBody: { flex: 1, flexDirection: 'row', minHeight: 0 },
    listColumn: { flex: 1, minWidth: 0 },
    chatPane: { flex: 2, minWidth: 0 },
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
    disabled: { opacity: 0.4 },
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
    listRow: {},
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.sm },
    emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', textAlign: 'center' },
    emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center' },
    primary: {
      marginTop: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.md,
      backgroundColor: colors.accent,
    },
    primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    noticeCard: {
      marginHorizontal: space.sm,
      marginTop: space.xs,
      padding: space.sm,
      borderRadius: radius.md,
      backgroundColor: colors.panelAlt,
    },
    noticeText: { color: colors.text, fontSize: scalePx(scale, font.small) },
    showMore: { paddingVertical: space.lg, alignItems: 'center' },
    showMoreText: { color: colors.accent, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  });
};
