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
import { Image, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '../Avatar';
import { t } from '../i18n';
import { dotColorKey } from '../logic/lights';
import type { RailEntry } from './rail';
import { folderIcon } from './folderIcons';
import { railBlocks, type RailBlock } from './rail';
import type { DragPayload, DropTarget } from '../split/dnd';
import { solidColour, softColour } from '../logic/colours';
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

/** The three faces a folder may wear, chosen exactly as the desktop pane chooses (`folderFace`). */
function folderFaceOf(block: { face?: string; icon?: string; image?: string }): 'image' | 'icon' | 'collage' {
  const stored = String(block.face ?? '');
  if (stored === 'image' && block.image) return 'image';
  if (stored === 'icon' && block.icon) return 'icon';
  if (stored) return 'collage';
  if (block.image) return 'image';
  return block.icon ? 'icon' : 'collage';
}

/** A folder's light is the loudest of its members' (never a count — the rail shows no number). */
function folderRollupState(members: RailEntry[]): 'needs-input' | 'unread' | 'idle' {
  let state: 'needs-input' | 'unread' | 'idle' = 'idle';
  for (const member of members) {
    if (member.rollup.state === 'needs-input') return 'needs-input';
    if (member.rollup.state === 'unread') state = 'unread';
  }
  return state;
}

const FOLDER_RADIUS = 10;
const COLLAGE_MAX = 4;

/** Up to four member faces in the folder's square: one member is the face, more make a 2×2 mosaic. */
function FolderCollage(props: { members: RailEntry[]; size: number }): React.ReactElement | null {
  const tiles = props.members.slice(0, COLLAGE_MAX);
  if (!tiles.length) return null;
  const side = tiles.length === 1 ? props.size : Math.floor((props.size - 1) / 2);
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignContent: 'center',
        justifyContent: 'center',
        gap: 1,
        borderRadius: FOLDER_RADIUS,
        overflow: 'hidden',
      }}
    >
      {tiles.map((member) => (
        <View
          key={String(member.profile)}
          style={{
            width: side,
            height: side,
            borderRadius: tiles.length === 1 ? FOLDER_RADIUS : 3,
            overflow: 'hidden',
          }}
        >
          <Avatar name={String(member.profile)} label={member.label} source={member.avatarUrl} size={side} />
        </View>
      ))}
    </View>
  );
}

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
  /** 0.35.0 — the folder the list is filtered to (drawn with an accent ring). */
  activeFolder?: string | null;
  /** 0.39.0 — the split's drag controller: pan handlers for a draggable payload… */
  dragFor?: (payload: DragPayload) => import('react-native').GestureResponderHandlers;
  /** …and the ref callback that registers a drop target view. */
  registerDrop?: (key: string, payload: DropTarget) => (view: unknown) => void;
  /** The target key currently under the finger (drawn lit). */
  highlightKey?: string | null;
  /** 0.39.0 — a drag is in flight: the rail's own scroll must not steal the move. */
  dragActive?: boolean;
  /** 0.45.0 — the rail's panel buttons (Execution / Artifacts / Routines), like the Android rail. */
  onOpenPanel?: (tab: 'execution' | 'artifacts' | 'routines') => void;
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

  const renderDisc = (key: string, entry: RailEntry, inFolder: string | null = null) => {
    const a11y = entry.profile === null
      ? t.perso.railAllLabel
      : t.perso.railProfileLabel(entry.label, entry.rollup.count);
    const profileName = entry.profile === null ? '' : String(entry.profile);
    const section = inFolder ?? (profileName ? props.sections?.members?.[profileName] ?? null : null);
    const dropKey = profileName ? `rail-profile:${profileName}` : 'rail-all';
    const drop: DropTarget = profileName
      ? { kind: 'rail-profile', key: `rail-profile:${profileName}`, name: profileName, section }
      : { kind: 'rail-all', key: 'rail-all' };
    const payload: DragPayload | null = profileName
      ? { kind: 'profile', key: `rail-profile:${profileName}`, name: profileName, title: entry.label, section }
      : null;
    const lit = props.highlightKey === dropKey;
    const press = (
      <Pressable
        onPress={() => props.onSelect(entry.profile)}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityState={{ selected: entry.active }}
        hitSlop={4}
        style={({ pressed }) => [styles.item, entry.active && styles.itemActive, lit && styles.dropHover, pressed && styles.pressed]}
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
    return (
      <View
        key={key}
        ref={props.registerDrop?.(dropKey, drop) as never}
        {...(payload && props.dragFor ? props.dragFor(payload) : {})}
      >
        {press}
      </View>
    );
  };

  return (
    <View style={styles.rail}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        // A rail is short by nature; when it is not, it scrolls on its own and never pushes the list.
        bounces={false}
        scrollEnabled={!props.dragActive}
      >
        {blocks.map((block) => {
          if (block.kind === 'entry') return renderDisc(block.key, block.entry);
          const face = folderFaceOf(block);
          const fill = softColour(block.color, 0.22) ?? colors.panel;
          const edge = block.collapsed ? colors.border : solidColour(block.color) ?? colors.muted;
          return (
            <React.Fragment key={block.key}>
              <View
                ref={props.registerDrop?.(`rail-folder:${block.id}`, { kind: 'rail-folder', key: `rail-folder:${block.id}`, id: block.id }) as never}
                {...(props.dragFor
                  ? props.dragFor({ kind: 'folder', key: `rail-folder:${block.id}`, id: block.id, title: block.name })
                  : {})}
              >
              <Pressable
                onPress={() => {
                  // 0.35.0 — the members slide in/out instead of snapping.
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  props.onToggleFolder?.(block.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${block.name} (${block.count})`}
                accessibilityState={{ expanded: !block.collapsed }}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.item,
                  styles.folderItem,
                  props.highlightKey === `rail-folder:${block.id}` && styles.dropHover,
                  pressed && styles.pressed,
                ]}
              >
                <View
                  style={[
                    styles.folderFace,
                    { width: disc, height: disc, backgroundColor: fill, borderColor: edge },
                    props.activeFolder === block.id && styles.folderActive,
                  ]}
                >
                  {face === 'image' ? (
                    <Image
                      source={{ uri: block.image }}
                      style={{ width: disc, height: disc, borderRadius: FOLDER_RADIUS }}
                      resizeMode="cover"
                    />
                  ) : face === 'icon' ? (
                    <Ionicons name={folderIcon(block.icon) as React.ComponentProps<typeof Ionicons>['name']} size={Math.round(disc * 0.5)} color={colors.text} />
                  ) : block.members.length ? (
                    <FolderCollage members={block.members} size={disc} />
                  ) : (
                    <Ionicons
                      name={block.collapsed ? 'folder-outline' : 'folder-open-outline'}
                      size={18}
                      color={colors.muted}
                    />
                  )}
                </View>
                <View style={[styles.folderBead, { backgroundColor: BEAD_COLOUR[dotColorKey(folderRollupState(block.members))] }]} />
                <Text style={styles.folderLabel} numberOfLines={1}>
                  {block.name}
                </Text>
              </Pressable>
              </View>
              {block.entries.map((entry) => renderDisc(`child:${block.id}:${String(entry.profile)}`, entry, block.id))}
            </React.Fragment>
          );
        })}
      </ScrollView>
      {/* 0.45.0 — the rail's panel buttons, after the Android reference's vertical rail: Execution,
          Artifacts, Routines. Each opens the work panel on that tab. */}
      {props.onOpenPanel ? (
        <View style={styles.panelButtons}>
          {(
            [
              ['execution', 'git-network-outline', 'Execution'],
              ['artifacts', 'albums-outline', 'Artifacts'],
              ['routines', 'timer-outline', 'Routines'],
            ] as const
          ).map(([tab, icon, label]) => (
            <Pressable
              key={tab}
              onPress={() => props.onOpenPanel?.(tab)}
              accessibilityRole="button"
              accessibilityLabel={label}
              hitSlop={4}
              style={({ pressed }) => [styles.panelButton, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name={icon} size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  const disc = scalePx(scale, DISC);
  const bead = scalePx(scale, BEAD_SIZE);
  return StyleSheet.create({
    panelButtons: {
      alignItems: 'center',
      gap: 2,
      paddingVertical: space.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    panelButton: { width: 36, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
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
    // 0.39.0 — the target under the finger lights up while a row/folder is dragged over it.
    dropHover: { borderRadius: 8, backgroundColor: colors.accent + '22' },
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
    folderItem: { width: disc + 8, height: disc + 22, gap: 2 },
    folderFace: {
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: FOLDER_RADIUS,
      borderWidth: 1,
      overflow: 'hidden',
    },
    folderActive: { borderColor: colors.accent, borderWidth: 2 },
    folderBead: {
      position: 'absolute',
      top: 0,
      right: 2,
      width: bead,
      height: bead,
      borderRadius: bead / 2,
      borderWidth: 2,
      borderColor: colors.bg,
    },
    folderLabel: {
      width: disc + 6,
      textAlign: 'center',
      color: colors.faint,
      fontSize: scalePx(scale, 10),
    },
    });
};
