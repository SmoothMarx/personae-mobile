/**
 * Perso — one list, newest first.
 *
 * The phone's second door onto the same sessions: no profile rows, no expanding, just every
 * profile's conversations in one stream, ordered by activity, cut into **Unread → Running → Read**.
 * The roster (this app's main screen) answers "what is this profile doing?"; this answers "what
 * happened, anywhere?" — the two questions the desktop splits between Personae and Perso.
 *
 * Everything drawn here comes from `usePerso`, which reads the batched `sidebar('all')` slice the
 * roster already uses. `src/perso/model.ts` decides the order and the buckets, so this file is a
 * renderer over a value the suite can assert without a device.
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useLanguage, t } from '../src/i18n';
import { PersoDivider, PersoRow } from '../src/perso/PersoRow';
import { PersoRail } from '../src/perso/PersoRail';
import { parseActive, railEntries, railOrder } from '../src/perso/rail';
import { storeGet, storeSet } from '../src/storage';
import type { PersoItem } from '../src/perso/model';
import { usePerso } from '../src/perso/usePerso';
import { useTextScale } from '../src/SettingsContext';
import { scalePx, type TextScaleStep } from '../src/textScale';
import { colors, font, radius, space } from '../src/theme';

/** Device-local, like the desk's per-window choice: which profile this phone is looking at. */
const PERSO_FILTER_KEY = 'personae.perso.filter';

export default function PersoScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  /** Re-render on a language switch, exactly as the roster does. */
  useLanguage();
  /**
   * The rail's selection, remembered per device (the desk remembers it per window).
   *
   * Order matters: the filter is handed to `usePerso` first, and validation runs AFTER the feed has
   * arrived (`names` is empty until then, and a guess made on an empty rail would clear the user's
   * filter on every cold start). A profile that disappeared between launches self-heals to All
   * instead of leaving a permanently empty list with no disc to press.
   */
  const [active, setActive] = useState<string | null>(null);
  const persoList = usePerso(active);
  const names = useMemo(() => railOrder(persoList.profiles, persoList.sessions), [persoList.profiles, persoList.sessions]);

  const selectProfile = useCallback((profile: string | null) => {
    setActive(profile);
    void storeSet(PERSO_FILTER_KEY, profile ?? '');
  }, []);

  useEffect(() => {
    let alive = true;
    void storeGet(PERSO_FILTER_KEY).then((value) => {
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
        profiles: persoList.profiles,
        sessions: persoList.sessions,
        live: persoList.live,
        avatarUrls: persoList.avatarUrls,
        labels: persoList.labels,
        active,
        allLabel: t.perso.railAllLabel,
      }),
    [persoList.profiles, persoList.sessions, persoList.live, persoList.avatarUrls, persoList.labels, active],
  );

  const openSession = useCallback(
    (profile: string, id: string, title: string) => {
      router.push({
        pathname: '/thread/[id]',
        params: { id, profile, ...(title.trim() ? { title } : {}) },
      });
    },
    [router],
  );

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
          label={persoList.labels[row.profile] ?? row.profile}
          avatarUrl={persoList.avatarUrls[row.profile] ?? null}
          // The LIVE continuation, not the ancestor a compacted row is stored under (0.18.1's rule).
          onOpen={() => openSession(row.profile, row.openId, row.title)}
        />
      );
    },
    [openSession, persoList.avatarUrls, persoList.labels],
  );

  const header = (
    <View style={styles.headerRow}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        accessibilityRole="button"
        accessibilityLabel={t.perso.back}
        hitSlop={10}
        style={({ pressed }) => [styles.headerIcon, pressed && styles.pressed]}
      >
        <Ionicons name="chevron-back" size={22} color={colors.text} />
      </Pressable>
      <View style={styles.headerTitles}>
        <Text style={styles.headerTitle}>{t.perso.title}</Text>
        <Text style={styles.headerSubtitle}>
          {active
            ? `${persoList.labels[active] ?? active} · ${t.perso.count(persoList.list.total)}`
            : persoList.list.total
              ? t.perso.count(persoList.list.total)
              : t.perso.subtitle}
        </Text>
      </View>
    </View>
  );

  if (!persoList.ready || (!persoList.configured && persoList.loading)) {
    return (
      <View style={[styles.screen, styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.help}>{t.loading}</Text>
      </View>
    );
  }

  if (!persoList.configured) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        {header}
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>{t.roster.notConfiguredTitle}</Text>
          <Text style={styles.emptyBody}>{t.roster.notConfiguredBody}</Text>
          <Pressable
            onPress={() => router.push('/connect')}
            accessibilityRole="button"
            accessibilityLabel={t.connect.open}
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>{t.connect.open}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {header}
      <View style={styles.body}>
        <PersoRail entries={rail} onSelect={selectProfile} />
        <FlatList
        style={styles.list}
        data={persoList.list.items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        // A divider and a row can share a key prefix but not a key; the language changes the copy.
        extraData={persoList.labels}
        removeClippedSubviews
        initialNumToRender={14}
        windowSize={9}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
        refreshControl={
          <RefreshControl
            refreshing={persoList.refreshing}
            onRefresh={() => void persoList.refresh()}
            tintColor={colors.muted}
          />
        }
        ListEmptyComponent={
          persoList.loading ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.help}>{t.loading}</Text>
            </View>
          ) : persoList.feedError ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{persoList.feedError.message}</Text>
              {persoList.feedError.technical ? <Text style={styles.errorDetail}>{persoList.feedError.technical}</Text> : null}
              <Pressable
                onPress={() => void persoList.refresh()}
                accessibilityRole="button"
                accessibilityLabel={t.retry}
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
              >
                <Text style={styles.primaryText}>{t.retry}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>
                {active ? t.perso.emptyProfileTitle : t.perso.emptyTitle}
              </Text>
              <Text style={styles.emptyBody}>
                {active ? t.perso.emptyProfileBody : t.perso.emptyBody}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          persoList.hasMore ? (
            <Pressable
              onPress={persoList.showMore}
              accessibilityRole="button"
              accessibilityLabel={t.perso.showMore(persoList.list.total - persoList.list.shown)}
              style={({ pressed }) => [styles.more, pressed && styles.pressed]}
            >
              <Text style={styles.moreText}>{t.perso.showMore(persoList.list.total - persoList.list.shown)}</Text>
            </Pressable>
          ) : persoList.list.total > 0 ? (
            <Text style={styles.footer}>{t.perso.end(persoList.list.total)}</Text>
          ) : null
        }
        />
      </View>
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
    body: { flex: 1, flexDirection: 'row' },
    list: { flex: 1 },
    centered: { alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.sm, flexGrow: 1 },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingHorizontal: space.md,
      paddingTop: space.sm,
      paddingBottom: space.sm,
    },
    headerIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
    headerTitles: { flex: 1 },
    headerTitle: { color: colors.text, fontSize: scalePx(scale, font.large), fontWeight: '700' },
    headerSubtitle: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    help: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center' },
    pressed: { opacity: 0.6 },
    emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', textAlign: 'center' },
    emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.body), textAlign: 'center' },
    primary: {
      marginTop: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm + 2,
      borderRadius: radius.md,
      backgroundColor: colors.accent,
    },
    primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    errorCard: { margin: space.lg, padding: space.lg, borderRadius: radius.md, backgroundColor: colors.panel, gap: space.sm },
    errorText: { color: colors.red, fontSize: scalePx(scale, font.body) },
    errorDetail: { color: colors.faint, fontSize: scalePx(scale, font.small) },
    more: {
      margin: space.lg,
      paddingVertical: space.md,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      alignItems: 'center',
    },
    moreText: { color: colors.accent, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    footer: { color: colors.faint, fontSize: scalePx(scale, font.small), textAlign: 'center', paddingVertical: space.lg },
  });
};
