/**
 * One row of Perso's flat list: a light, the profile's picture, the title, and under it WHO it
 * belongs to plus the last line of the conversation.
 *
 * That second line is the whole feature. On a list that merges twenty profiles, a row without its
 * profile name is unattributable — the roster gets away without one because the row is already drawn
 * under its profile, and Perso has no such context. So the line is `label · preview`, with the name
 * in the same colour as the title and the preview dimmer: the reader's eye lands on the owner first.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Face, dotColour } from '../roster/components';
import { initialOf } from '../format';
import { scalePx, type TextScaleStep } from '../textScale';
import { useTextScale } from '../SettingsContext';
import { colors, font, space } from '../theme';
import type { PersoRow as PersoRowModel } from './model';

/** The face on a session row — smaller than a profile row's 62: this row IS the conversation. */
const FACE = 34;

export function PersoRow(props: {
  row: PersoRowModel;
  /** The profile's display name, from the server's label (or the name itself). */
  label: string;
  avatarUrl: string | null;
  onOpen: () => void;
  onMenu?: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { row } = props;
  const monogram = initialOf(row.title) || initialOf(props.label) || '?';

  return (
    <Pressable
      onPress={props.onOpen}
      onLongPress={props.onMenu}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${row.title} — ${props.label}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {/* The light: amber waiting, emerald unread, quiet otherwise (see `src/logic/lights.ts`). */}
      <View style={styles.dotCell}>
        <View style={[styles.dot, { backgroundColor: dotColour(row.state) }]} />
      </View>

      <Face url={props.avatarUrl} monogram={monogram} size={FACE} />

      <View style={styles.text}>
        <View style={styles.titleRow}>
          <Text style={styles.title} numberOfLines={1}>
            {row.title}
          </Text>
          <Text style={styles.age}>{row.age}</Text>
        </View>
        <Text style={styles.meta} numberOfLines={1}>
          <Text style={styles.owner}>{props.label}</Text>
          {row.preview ? <Text style={styles.preview}>{` · ${row.preview}`}</Text> : null}
        </Text>
      </View>

      {row.running ? <Ionicons name="ellipse" size={6} color={colors.accent} style={styles.running} /> : null}
    </Pressable>
  );
}

/** A section divider: the bucket's name and how many rows it holds. */
export function PersoDivider(props: { label: string; count: number }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={styles.divider} accessibilityRole="header" accessibilityLabel={`${props.label} · ${props.count}`}>
      <Text style={styles.dividerLabel}>{props.label.toUpperCase()}</Text>
      <Text style={styles.dividerCount}>{props.count}</Text>
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: space.sm + 2,
      paddingRight: space.lg,
      gap: space.sm + 2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    pressed: { backgroundColor: colors.panelAlt },
    dotCell: { width: 10, alignItems: 'center' },
    dot: { width: 8, height: 8, borderRadius: 4 },
    text: { flex: 1, gap: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
    title: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
    age: { color: colors.faint, fontSize: scalePx(scale, font.small) },
    meta: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    owner: { color: colors.muted, fontWeight: '600' },
    preview: { color: colors.faint },
    running: { marginLeft: space.xs },
    divider: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: space.lg,
      paddingTop: space.lg,
      paddingBottom: space.sm,
    },
    dividerLabel: { color: colors.faint, fontSize: scalePx(scale, font.small), fontWeight: '700', letterSpacing: 0.6 },
    dividerCount: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  });
};
