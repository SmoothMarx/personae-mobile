/**
 * 0.21.0 T2 — ONE collapsible section, for any bottom sheet that grows past a screen.
 *
 * The repo already had this shape in the roster (`src/roster/components.tsx`'s `SectionHeader`: a
 * chevron that turns, a name, a count, `accessibilityState={{ expanded }}`). That component is bound
 * to the roster's own nouns — profile sections and session groups, with a menu button — so this is the
 * SHEET version of the same idiom rather than a second accordion: same chevron glyphs, same state
 * language, no menu, and a heading that is drawn even when shut (which is the whole point).
 *
 * Deliberately dumb: it owns no open/closed state. The caller holds ONE `SessionSheetState` and passes
 * `open`/`onToggle`, so "at most one open" is a rule in `src/logic/sessionSheet.ts` and cannot drift
 * between two sections that each kept their own boolean.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, font, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

export type SheetSectionProps = {
  title: string;
  /** The heading's right-hand label: a count, a current value, a chevron-companion. Optional. */
  badge?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
};

export function SheetSection(props: SheetSectionProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={styles.section}>
      <Pressable
        onPress={props.onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: props.open }}
        accessibilityLabel={props.title}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Ionicons
          name={props.open ? 'chevron-down' : 'chevron-forward'}
          size={14}
          color={colors.muted}
        />
        <Text style={styles.title} numberOfLines={1}>
          {props.title}
        </Text>
        {props.badge ? (
          <Text style={styles.badge} numberOfLines={1}>
            {props.badge}
          </Text>
        ) : null}
      </Pressable>
      {props.open ? <View style={styles.body}>{props.children}</View> : null}
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
    section: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
    title: { color: colors.text, fontSize: scalePx(scale, font.small), fontWeight: '700', flex: 1 },
    badge: { color: colors.faint, fontSize: scalePx(scale, font.small), maxWidth: '45%' },
    body: { paddingBottom: space.sm },
    pressed: { opacity: 0.7 },
  });
