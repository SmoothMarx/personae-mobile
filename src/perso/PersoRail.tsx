/**
 * The rail — Perso's profile filter, down the left edge.
 *
 * The desk's rail is a column of discs beside the flat list ("The avatars down the left of **Perso**
 * are the profile filter: **All** on top, then one disc per profile, each with its own light"). This
 * is that, on a phone: tap a disc to narrow the stream to one profile, tap **All** to widen it.
 *
 * Sizing, and why it is this narrow: the rail is chrome beside the list, not a second column of it.
 * 56 px holds a 38 px disc with a ring and a light, which is bigger than the roster's 28 px avatar
 * (the faces have to be tappable with a thumb) and still leaves the list most of the width. The
 * light is drawn as a 10 px bead on the disc's corner, colour only — a count would not be legible at
 * this size, so the number lives in the accessibility label instead.
 *
 * What is deliberately absent, and stays absent: drag to reorder, the disc's long-press menu, and
 * groups folded into the rail. Those need a pointer and a second surface; on a phone the rail answers
 * one question — "show me this profile" — and adding verbs here would make a 56 px column into a
 * menu system.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '../Avatar';
import { t } from '../i18n';
import { dotColorKey } from '../logic/lights';
import type { RailEntry } from './rail';
import { railBlocks, type RailBlock } from './rail';
import { colors, space } from '../theme';
import { useTextScale } from '../SettingsContext';
import { scalePx, type TextScaleStep } from '../textScale';

const DISC = 38;

/** The rail's footprint (0.33.0): the split sizes its top bar over rail + list from this. */
export function railWidthFor(scale: TextScaleStep): number {
  return scalePx(scale, DISC) + space.md;
}
const BEAD_SIZE = 10;

/** The bead's colour per dot key; the theme owns the palette, this file owns the mapping. */
const BEAD_COLOUR: Record<'amber' | 'green' | 'grey', string> = {
  amber: colors.amber,
  green: colors.green,
  grey: colors.faint,
};

export function PersoRail(props: {
  entries: RailEntry[];
  onSelect: (profile: string | null) => void;
  /**
   * 0.33.0 — the rail's profile FOLDERS (`sections-v1`), as the desktop pane draws them: All, then
   * one folder per section, then the ungrouped profiles. Absent (the phone's Perso view, the drawer)
   * the rail stays the flat All + discs it always was.
   */
  sections?: {
    sections?: { id: string; name: string }[];
    members?: Record<string, string>;
    collapsed?: string[];
  } | null;
  /** A folder tap folds/unfolds it (the caller writes the synced sections document). */
  onToggleFolder?: (id: string) => void;
}): React.ReactElement {
  // The rail follows the text-size step like every other sheet: the monogram inside a disc scales,
  // so a disc frozen at 38 px would clip its own initial at the larger steps.
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const disc = scalePx(scale, DISC);
  const blocks: RailBlock[] = useMemo(
    () => railBlocks({ entries: props.entries, sections: props.sections ?? null }),
    [props.entries, props.sections],
  );

  const renderDisc = (key: string, entry: RailEntry) => {
    const a11y = entry.profile === null
      ? t.perso.railAllLabel
      : t.perso.railProfileLabel(entry.label, entry.rollup.count);
    return (
      <Pressable
        key={key}
        onPress={() => props.onSelect(entry.profile)}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityState={{ selected: entry.active }}
        hitSlop={4}
        style={({ pressed }) => [styles.item, entry.active && styles.itemActive, pressed && styles.pressed]}
      >
        <View style={[styles.disc, entry.active && styles.discActive]}>
          {entry.profile === null ? (
            <View style={[styles.allDisc, entry.active && styles.allDiscActive]}>
              <Ionicons name="albums-outline" size={18} color={entry.active ? colors.accentText : colors.text} />
            </View>
          ) : (
            <Avatar name={entry.profile} label={entry.label} source={entry.avatarUrl} size={disc} />
          )}
        </View>
        <View style={[styles.bead, { backgroundColor: BEAD_COLOUR[dotColorKey(entry.rollup.state)] }]} />
      </Pressable>
    );
  };

  return (
    <View style={styles.rail}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        // A rail is short by nature; when it is not, it scrolls on its own and never pushes the list.
        bounces={false}
      >
        {blocks.map((block) => {
          if (block.kind === 'entry') return renderDisc(block.key, block.entry);
          return (
            <React.Fragment key={block.key}>
              <Pressable
                onPress={() => props.onToggleFolder?.(block.id)}
                accessibilityRole="button"
                accessibilityLabel={`${block.name} (${block.count})`}
                accessibilityState={{ expanded: !block.collapsed }}
                hitSlop={4}
                style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              >
                <View style={[styles.disc, styles.folderDisc]}>
                  <Ionicons name={block.collapsed ? 'folder-outline' : 'folder-open-outline'} size={18} color={colors.muted} />
                </View>
                {block.count > 0 ? (
                  <View style={styles.folderBadge}>
                    <Text style={styles.folderBadgeText}>{block.count}</Text>
                  </View>
                ) : null}
              </Pressable>
              {block.entries.map((entry) => renderDisc(`child:${block.id}:${String(entry.profile)}`, entry))}
            </React.Fragment>
          );
        })}
      </ScrollView>
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  const disc = scalePx(scale, DISC);
  const bead = scalePx(scale, BEAD_SIZE);
  return StyleSheet.create({
    rail: {
      width: railWidthFor(scale),
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: colors.border,
      backgroundColor: colors.bg,
    },
    content: { paddingVertical: space.sm, alignItems: 'center', gap: space.sm },
    item: { width: disc + 8, height: disc + 8, alignItems: 'center', justifyContent: 'center' },
    itemActive: {},
    pressed: { opacity: 0.6 },
    disc: {
      width: disc,
      height: disc,
      borderRadius: disc / 2,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    discActive: { borderColor: colors.accent },
    allDisc: {
      width: disc - 4,
      height: disc - 4,
      borderRadius: (disc - 4) / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.panel,
      borderWidth: 1,
      borderColor: colors.border,
    },
    allDiscActive: { backgroundColor: colors.accent, borderColor: colors.accent },
    bead: {
      position: 'absolute',
      right: 2,
      bottom: 2,
      width: bead,
      height: bead,
      borderRadius: bead / 2,
      borderWidth: 2,
      borderColor: colors.bg,
    },
    folderDisc: {
      backgroundColor: colors.panel,
      borderColor: colors.border,
      borderWidth: 1,
    },
    folderBadge: {
      position: 'absolute',
      right: 0,
      bottom: 0,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 3,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.panelAlt,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    folderBadgeText: { color: colors.muted, fontSize: scalePx(scale, 10), fontWeight: '700' },
    });
};
