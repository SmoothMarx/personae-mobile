/**
 * 0.17.0 — the roster's FILTER sheet (the pane's `filters-v1`), reachable from the header glyph and
 * from a session's long-press menu.
 *
 * It decides nothing: `src/logic/rosterFilters.ts` owns the shape, the defaults, the buckets and the
 * predicate. This file is the paint and the taps, so the same four axes cannot mean two different
 * things on two screens.
 *
 * The three axes are INDEPENDENT and each is drawn as its own group of chips — picking an activity
 * window never resets the kind, and never clears the profile whitelist. "Clear" is one verb and it
 * resets all four to the default, which is the identity (`isDefaultFilters`).
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '../i18n';
import {
  ROSTER_FILTER_ACTIVITIES,
  ROSTER_FILTER_KINDS,
  type RosterFilterActivity,
  type RosterFilterKind,
  type RosterFilters,
} from '../logic/rosterFilters';
import { colors, font, radius, space } from '../theme';
import { scalePx, type TextScaleStep } from '../textScale';
import { useTextScale } from '../SettingsContext';

export type FilterSheetProps = {
  visible: boolean;
  filters: RosterFilters;
  /** Every profile the roster knows, for the whitelist. */
  profiles: { name: string; label: string }[];
  /** How many axes are off the default — shown beside the title. */
  activeCount: number;
  onChange: (patch: Partial<RosterFilters>) => void;
  onToggleProfile: (name: string) => void;
  onClear: () => void;
  onClose: () => void;
};

const KIND_LABEL: Record<RosterFilterKind, 'kindAll' | 'kindWith' | 'kindWithout'> = {
  all: 'kindAll',
  withSessions: 'kindWith',
  noSessions: 'kindWithout',
};

const ACTIVITY_LABEL: Record<RosterFilterActivity, 'activityAll' | 'activityNow' | 'activityRecent' | 'activityOlder'> = {
  all: 'activityAll',
  activeNow: 'activityNow',
  recentlyActive: 'activityRecent',
  older: 'activityOlder',
};

export function FilterSheet(props: FilterSheetProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const insets = useSafeAreaInsets();
  const { filters } = props;

  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={props.onClose} accessibilityLabel={t.roster.filters.done} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t.roster.filters.title}</Text>
            {props.activeCount > 0 ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{props.activeCount}</Text>
              </View>
            ) : null}
            <Pressable
              onPress={props.onClose}
              accessibilityRole="button"
              accessibilityLabel={t.roster.filters.done}
              hitSlop={10}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
            {/* ── axis 1: which profiles, by whether they have sessions ── */}
            <Text style={styles.section}>{t.roster.filters.kind}</Text>
            <View style={styles.chips}>
              {ROSTER_FILTER_KINDS.map((kind) => (
                <Chip
                  key={kind}
                  label={t.roster.filters[KIND_LABEL[kind]]}
                  checked={filters.kind === kind}
                  onPress={() => props.onChange({ kind })}
                />
              ))}
            </View>

            {/* ── axis 2: when they were last active ── */}
            <Text style={styles.section}>{t.roster.filters.activity}</Text>
            <View style={styles.chips}>
              {ROSTER_FILTER_ACTIVITIES.map((activity) => (
                <Chip
                  key={activity}
                  label={t.roster.filters[ACTIVITY_LABEL[activity]]}
                  checked={filters.activity === activity}
                  onPress={() => props.onChange({ activity })}
                />
              ))}
            </View>

            {/* ── axis 3: the whitelist. Empty = every profile. ── */}
            <Text style={styles.section}>{t.roster.filters.profiles}</Text>
            <Text style={styles.hint}>{t.roster.filters.profilesHint}</Text>
            {props.profiles.length === 0 ? (
              <Text style={styles.hint}>{t.roster.filters.profilesAll}</Text>
            ) : (
              props.profiles.map((profile) => {
                const ticked = filters.profiles.includes(profile.name);
                return (
                  <Pressable
                    key={profile.name}
                    onPress={() => props.onToggleProfile(profile.name)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: ticked }}
                    accessibilityLabel={profile.label}
                    style={({ pressed }) => [styles.profileRow, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={ticked ? 'checkbox' : 'square-outline'}
                      size={20}
                      color={ticked ? colors.accent : colors.faint}
                    />
                    <Text style={styles.profileLabel} numberOfLines={1}>
                      {profile.label}
                    </Text>
                    {profile.label !== profile.name ? <Text style={styles.profileName}>{profile.name}</Text> : null}
                  </Pressable>
                );
              })
            )}

            {/* ── the pane's hidden flag ── */}
            <Pressable
              onPress={() => props.onChange({ hidden: !filters.hidden })}
              accessibilityRole="switch"
              accessibilityState={{ checked: filters.hidden }}
              accessibilityLabel={t.roster.filters.hidden}
              style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
            >
              <Ionicons
                name={filters.hidden ? 'checkbox' : 'square-outline'}
                size={20}
                color={filters.hidden ? colors.accent : colors.faint}
              />
              <View style={styles.toggleText}>
                <Text style={styles.profileLabel}>{t.roster.filters.hidden}</Text>
                <Text style={styles.hint}>{t.roster.filters.hiddenHelp}</Text>
              </View>
            </Pressable>
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              onPress={props.onClear}
              accessibilityRole="button"
              accessibilityLabel={t.roster.filters.clear}
              style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>{t.roster.filters.clear}</Text>
            </Pressable>
            <Pressable
              onPress={props.onClose}
              accessibilityRole="button"
              accessibilityLabel={t.roster.filters.done}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            >
              <Text style={styles.primaryText}>{t.roster.filters.done}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Chip(props: { label: string; checked: boolean; onPress: () => void }): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.checked }}
      accessibilityLabel={props.label}
      style={({ pressed }) => [styles.chip, props.checked && styles.chipOn, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, props.checked && styles.chipTextOn]}>{props.label}</Text>
    </Pressable>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  backdropPress: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '85%', backgroundColor: colors.panel, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
  title: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', flex: 1 },
  badge: { backgroundColor: colors.accent, borderRadius: radius.pill, minWidth: 20, paddingHorizontal: 6, alignItems: 'center' },
  badgeText: { color: colors.accentText, fontSize: scalePx(scale, font.small), fontWeight: '700' },
  close: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.xs },
  section: { color: colors.faint, fontSize: scalePx(scale, font.small), letterSpacing: 1, marginTop: space.md },
  hint: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panelAlt,
  },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.bubbleUser },
  chipText: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  chipTextOn: { color: colors.text, fontWeight: '600' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  profileLabel: { color: colors.text, fontSize: scalePx(scale, font.body), flexShrink: 1 },
  profileName: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md, marginTop: space.sm },
  toggleText: { flex: 1, gap: 2 },
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  secondary: {
    flex: 1,
    height: 42,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  primary: {
    flex: 1,
    height: 42,
    borderRadius: radius.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
