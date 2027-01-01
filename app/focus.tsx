/**
 * 0.27.0 F1 — Focus mode: the desktop pane's Target list on the phone.
 *
 * The desktop's Focus mode (source: `~/Projects/hermes-desktop-plugins/personae/desktop/plugin.js`)
 * draws ONLY the sessions the user put in focus — a flat list, most recent activity first, profile
 * face and name on every row. Each entry carries its own clock: three days after it was added the
 * row asks to be removed ("In focus N days — remove?" with Remove / Keep 5 more days).
 *
 * On the phone the list is a route (reachable from the Target glyph on the roster and Perso bars
 * and from the session menu's Add/Remove verb). The data is the same batched feed Perso reads
 * (`usePerso(null)`), so a focused session is never on a different copy of the list, and the
 * row model is `toPersoRow` — the one PersoRow already draws.
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useLanguage, t } from '../src/i18n';
import { focusDays, focusListRows, type FocusRow } from '../src/focus/model';
import { useFocus } from '../src/focus/useFocus';
import { PersoRow } from '../src/perso/PersoRow';
import { toPersoRow } from '../src/perso/model';
import { usePerso } from '../src/perso/usePerso';
import type { FeedSession } from '../src/logic/rosterFeed';
import { useTextScale } from '../src/SettingsContext';
import { scalePx, type TextScaleStep } from '../src/textScale';
import { colors, font, radius, space } from '../src/theme';

export default function FocusScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  useLanguage();

  const persoList = usePerso(null);
  const focus = useFocus();
  const now = Date.now();
  const rows = useMemo(() => focusListRows(focus.entries, persoList.sessions), [focus.entries, persoList.sessions]);

  const openSession = useCallback(
    (profile: string, id: string, title: string) => {
      router.push({
        pathname: '/thread/[id]',
        params: { id, profile, ...(title.trim() ? { title } : {}) },
      });
    },
    [router],
  );

  const confirmRemove = useCallback(
    (row: FocusRow) => {
      Alert.alert(t.focus.removeFrom, String(row.session.id), [
        { text: t.roster.menu.cancel, style: 'cancel' },
        { text: t.focus.remove, style: 'destructive', onPress: () => void focus.remove(row.entry) },
      ]);
    },
    [focus],
  );

  const renderItem = useCallback(
    ({ item }: { item: FocusRow }) => {
      const model = toPersoRow(item.session as FeedSession, { live: persoList.live, now });
      const expired = Number(item.entry.dueAt) > 0 && Number(item.entry.dueAt) <= now;
      return (
        <View>
          <PersoRow
            row={model}
            label={persoList.labels[item.profile] ?? item.profile}
            avatarUrl={persoList.avatarUrls[item.profile] ?? null}
            onOpen={() => openSession(item.profile, model.openId, model.title)}
            onMenu={() => confirmRemove(item)}
          />
          {expired ? (
            <View style={styles.expiry}>
              <Text style={styles.expiryText} numberOfLines={2}>
                {t.focus.expiredAsk(focusDays(item.entry, now))}
              </Text>
              <View style={styles.expiryActions}>
                <Pressable
                  onPress={() => void focus.remove(item.entry)}
                  accessibilityRole="button"
                  accessibilityLabel={t.focus.remove}
                  hitSlop={10}
                  style={({ pressed }) => [styles.expiryButton, pressed && styles.pressed]}
                >
                  <Text style={styles.expiryRemove}>{t.focus.remove}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void focus.keep(item.entry)}
                  accessibilityRole="button"
                  accessibilityLabel={t.focus.keep}
                  hitSlop={10}
                  style={({ pressed }) => [styles.expiryButton, pressed && styles.pressed]}
                >
                  <Text style={styles.expiryKeep}>{t.focus.keep}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      );
    },
    [confirmRemove, focus, now, openSession, persoList.avatarUrls, persoList.labels, persoList.live, styles],
  );

  const header = (
    <View style={styles.headerRow}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        accessibilityRole="button"
        accessibilityLabel={t.common.back}
        hitSlop={10}
        style={({ pressed }) => [styles.headerIcon, pressed && styles.pressed]}
      >
        <Ionicons name="arrow-back" size={22} color={colors.text} />
      </Pressable>
      <Text style={styles.headerTitle} numberOfLines={1}>
        {t.focus.title}
      </Text>
      <View style={styles.headerIcon} />
    </View>
  );

  if (!persoList.ready || (!persoList.configured && persoList.loading)) {
    return (
      <View style={[styles.screen, styles.centered, { paddingTop: insets.top }]}>
        {header}
        <Text style={styles.help}>{t.loading}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {header}
      <FlatList
        style={styles.list}
        data={rows}
        keyExtractor={(row) => `${row.profile}:${row.session.id}`}
        renderItem={renderItem}
        extraData={[focus.entries, persoList.labels, persoList.avatarUrls]}
        removeClippedSubviews
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
        ListEmptyComponent={
          <View style={styles.centered}>
            <Text style={styles.emptyTitle}>{t.focus.emptyTitle}</Text>
            <Text style={styles.emptyBody}>{t.focus.emptyHint}</Text>
          </View>
        }
      />
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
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
    headerTitle: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600' },
    help: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center' },
    pressed: { opacity: 0.6 },
    emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', textAlign: 'center' },
    emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.body), textAlign: 'center' },
    expiry: {
      marginHorizontal: space.lg,
      marginBottom: space.sm,
      padding: space.sm,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.panel,
      gap: space.xs,
    },
    expiryText: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    expiryActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
    expiryButton: { paddingVertical: space.xs, paddingHorizontal: space.sm },
    expiryRemove: { color: colors.red, fontSize: scalePx(scale, font.small), fontWeight: '600' },
    expiryKeep: { color: colors.accent, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  });
};
