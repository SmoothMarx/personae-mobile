/**
 * The roster's presentational pieces (R1, R2, R6, R7) — one row per profile, expanding in place.
 *
 * Nothing here fetches or decides: every value arrives as a prop from `useRoster`, which is where
 * the pure modules (`rosterFeed`, `lights`, `sections`) were turned into data. That split is what
 * keeps the screen short, and it is why the shape of the roster can be tested without a renderer.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Image, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { t } from '../i18n';
import { AVATAR_SIZE } from '../logic/avatars';
import type { DotState, Rollup } from '../logic/lights';
import { dotColorKey, showBadge } from '../logic/lights';
import type { RosterProfileRow, SessionRowModel } from '../logic/rosterFeed';
import { SWIPE, actionAvailability, actionLabel, clampDrag, confirmLabel, restX, rowAccessibilityActions, settle, shouldClaim } from '../logic/swipe';
import type { Surface } from '../settings';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { rosterRowGeometry, searchBarMetrics, sessionRowGeometry } from './geometry';
import { sheetMaxHeight, sheetPadding } from './sheet';
import { SWATCHES } from '../rosterPrefs';
import { colors, font, radius, space } from '../theme';
import { scalePx, type TextScaleStep } from '../textScale';
import { useTextScale } from '../SettingsContext';

/** The row's numbers, derived from the reference and asserted in `tests/run.ts`. */
const G = rosterRowGeometry();

/** 0.8.0 C: the session row's own column — the dot under the face, not the profile text column. */
const S = sessionRowGeometry();

/** 0.9.0 F: the search bar's height and radius, both DERIVED (see `searchBarMetrics`). */
const SEARCH = searchBarMetrics();

/** One profile row's shared metrics, used by the profile row AND the sessions under it. */
export const ROW_METRICS = {
  /** 62: 0.8.0 B's +15% face (was 54), and what `avatarKey()` caches. */
  avatar: AVATAR_SIZE,
  height: G.height,
  inset: G.inset,
  avatarGap: G.avatarGap,
  textX: G.textX,
  dividerInset: G.dividerInset,
};

/**
 * 0.8.0 C — what a session row is padded to: the DOT column, not the text column. Exported so the
 * wiring is checkable without a renderer, exactly like `ROW_METRICS`.
 */
export const SESSION_METRICS = {
  dotX: S.dotX,
  dotColumn: S.dotColumn,
  dotCentre: S.dotCentre,
  gap: S.gap,
  textX: S.textX,
};

export function dotColour(state: DotState): string {
  const key = dotColorKey(state);
  if (key === 'amber') return colors.amber;
  if (key === 'green') return colors.green;
  return colors.grey;
}

export function dotLabel(rollup: Rollup): string {
  if (rollup.state === 'needs-input') return t.roster.lights.waiting;
  if (rollup.state === 'unread') return t.roster.lights.unread;
  return t.roster.lights.idle;
}

/** The light: a colour, and a number only from two upwards (R7). */
export function Dot({ rollup, size = 8 }: { rollup: Rollup; size?: number }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const badge = showBadge(rollup);
  return (
    <View style={styles.dotWrap} accessible accessibilityLabel={dotLabel(rollup)}>
      <View
        style={{
          width: badge ? size + 2 : size,
          height: badge ? size + 2 : size,
          borderRadius: (size + 2) / 2,
          backgroundColor: dotColour(rollup.state),
        }}
      />
      {badge ? (
        <View style={styles.dotBadge}>
          <Text style={styles.dotBadgeText}>{rollup.count}</Text>
        </View>
      ) : null}
      {rollup.fresh > 0 && !badge ? <View style={styles.freshTick} /> : null}
    </View>
  );
}

/** 62 dp face (0.8.0 B: 54 + 15%), monogram until the avatar lands — never blocking the paint (F1). */
export function Face(props: { url: string | null; monogram: string; size?: number; tint?: string | null }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const size = props.size ?? AVATAR_SIZE;
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={[styles.face, round, props.tint ? { borderColor: props.tint, borderWidth: 2 } : null]}>
      {props.url ? (
        <Image source={{ uri: props.url }} style={round} accessibilityIgnoresInvertColors />
      ) : (
        <Text style={[styles.monogram, { fontSize: scalePx(scale, Math.max(11, Math.round(size * 0.42))) }]}>{props.monogram}</Text>
      )}
    </View>
  );
}

export function SearchBar(props: { value: string; onChange: (value: string) => void; onClear: () => void; busy: boolean }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={styles.searchRow}>
      <Ionicons name="search-outline" size={16} color={colors.muted} />
      <TextInput
        value={props.value}
        onChangeText={props.onChange}
        placeholder={t.roster.searchPlaceholder}
        placeholderTextColor={colors.faint}
        style={styles.searchInput}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel={t.roster.searchPlaceholder}
      />
      {props.busy ? <ActivityIndicator size="small" color={colors.muted} /> : null}
      {props.value ? (
        <Pressable onPress={props.onClear} accessibilityRole="button" accessibilityLabel={t.roster.searchClear} hitSlop={8}>
          <Ionicons name="close-circle" size={16} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** A group heading: collapsible, and it explains itself when it is empty. */
export function SectionHeader(props: {
  name: string;
  count: number;
  collapsed: boolean;
  canManage: boolean;
  onToggle: () => void;
  onMenu?: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={styles.sectionHeader}>
      <Pressable
        onPress={props.onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: !props.collapsed }}
        style={({ pressed }) => [styles.sectionToggle, pressed && styles.pressed]}
      >
        <Ionicons name={props.collapsed ? 'chevron-forward' : 'chevron-down'} size={14} color={colors.muted} />
        <Text style={styles.sectionName} numberOfLines={1}>
          {props.name}
        </Text>
        <Text style={styles.sectionCount}>{props.count}</Text>
      </Pressable>
      {props.canManage && props.onMenu ? (
        <Pressable
          onPress={props.onMenu}
          accessibilityRole="button"
          accessibilityLabel={`${props.name} — ${t.roster.menu.title}`}
          hitSlop={8}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <Ionicons name="ellipsis-horizontal" size={14} color={colors.faint} />
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * 0.9.0 C — a user-authored SESSION group heading, inside an expanded profile.
 *
 * Deliberately its OWN component rather than a reuse of `SectionHeader`: a section holds PROFILES and
 * a session group holds SESSIONS, and 0.9.0's brief is explicit that the two nouns must not be
 * collapsed. It is also indented one step further, so the column tells the user where the group's
 * rows stop and the flat list resumes — the desktop's own rule ("make the group sessions slightly
 * offset to the right, so it's easier to discern where the group ends").
 */
export function SessionGroupHeader(props: {
  name: string;
  count: number;
  /**
   * 0.15.1 — the group's colour, as the pane stores it (`hsl(...)`), or null.
   *
   * Carried since 0.9.0 C and never painted: a group you coloured at the desk arrived colourless on the
   * phone, which is exactly how "my coloured group is not showing up" reads. It colours a bullet beside
   * the name (the heading's own text stays the theme's, so a dark swatch cannot make the name
   * unreadable) and the count keeps its muted tone.
   */
  color?: string | null;
  collapsed: boolean;
  onToggle: () => void;
  onMenu: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={[styles.sectionHeader, styles.sessionGroupHeader]}>
      <Pressable
        onPress={props.onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: !props.collapsed }}
        accessibilityLabel={t.roster.sessionGroups.toggle(props.name, props.count)}
        style={({ pressed }) => [styles.sectionToggle, pressed && styles.pressed]}
      >
        <Ionicons name={props.collapsed ? 'chevron-forward' : 'chevron-down'} size={14} color={colors.muted} />
        {props.color ? <View style={[styles.groupSwatch, { backgroundColor: props.color }]} /> : null}
        <Text style={styles.sessionGroupName} numberOfLines={1}>
          {props.name}
        </Text>
        <Text style={styles.sectionCount}>{props.count}</Text>
      </Pressable>
      <Pressable
        onPress={props.onMenu}
        accessibilityRole="button"
        accessibilityLabel={`${props.name} — ${t.roster.menu.title}`}
        hitSlop={8}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
      >
        <Ionicons name="ellipsis-horizontal" size={14} color={colors.faint} />
      </Pressable>
    </View>
  );
}

/**
 * One profile: face, name, preview of its LATEST CONVERSATION, age, light, unread count, and a
 * caret that says whether its sessions are open underneath. Tapping the body expands in place
 * (R2); the long press is mobile's right-click (R8).
 */
export function ProfileRow(props: {
  row: RosterProfileRow;
  avatarUrl: string | null;
  monogram: string;
  actionLabel: string;
  onToggle: () => void;
  onOpenLast: () => void;
  onMenu: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { row } = props;
  const tint = row.color;
  return (
    <View style={tint ? { borderLeftColor: tint, borderLeftWidth: 3 } : null}>
      <Pressable
        onPress={props.onToggle}
        onLongPress={props.onMenu}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityState={{ expanded: row.expanded }}
        accessibilityLabel={`${row.label}${row.preview ? `, ${row.preview}` : ''}`}
        style={({ pressed }) => [styles.profileBody, pressed && styles.rowPressed]}
      >
        <Face url={props.avatarUrl} monogram={props.monogram} tint={tint} />
        <View style={styles.profileText}>
          <View style={styles.profileTitleLine}>
            <Text style={[styles.profileName, row.hidden && styles.hiddenName]} numberOfLines={1}>
              {row.label}
            </Text>
            {row.isDefault ? <Text style={styles.defaultChip}>default</Text> : null}
            {row.dot.fresh > 0 ? (
              <View style={styles.newPill}>
                <Text style={styles.newPillText}>{row.dot.fresh}</Text>
              </View>
            ) : null}
            <Dot rollup={row.dot} />
          </View>
          {row.expanded ? null : (
            <Text style={styles.profilePreview} numberOfLines={1}>
              {row.preview || t.roster.noSessions}
            </Text>
          )}
        </View>
        {!row.expanded ? <Text style={styles.age}>{row.age}</Text> : null}
        <Ionicons name={row.expanded ? 'chevron-down' : 'chevron-forward'} size={14} color={colors.faint} />
      </Pressable>
      {props.actionLabel && row.expanded && row.sessions.length ? (
        <Pressable
          onPress={props.onOpenLast}
          onLongPress={props.onMenu}
          accessibilityRole="button"
          accessibilityLabel={`${t.roster.menu.open} — ${props.actionLabel}`}
          style={({ pressed }) => [styles.openLast, pressed && styles.pressed]}
        >
          <Text style={styles.openLastText} numberOfLines={1}>
            {props.actionLabel}
          </Text>
        </Pressable>
      ) : null}
      {/* The divider is DERIVED to clear the avatar (max(78, 16 + 62) = 78), so the row still
          reads as one cell — 76 dp since 0.8.0 A. */}
      <View style={styles.divider} />
    </View>
  );
}

/**
 * One session under its profile: light, title, preview, age — padded to the DOT column since 0.8.0
 * C, so the list reads less indented and the dot lands under the face.
 *
 * 0.8.0 E: sliding the row left reveals **archive** (blue) and **delete** (red trash, two-step
 * confirm). The pixels live here (`Animated.Value` + `PanResponder`); every DECISION — the claim
 * predicate, the settle rule, which row is open, the arming — lives in `src/logic/swipe.ts`, which
 * is what makes the feature testable without a phone. The list owns "which row is open" so exactly
 * one can be revealed at a time.
 *
 * No new native dependency: `PanResponder` is core React Native, and the claim predicate requires a
 * clearly horizontal slide, so the `FlatList` keeps its vertical scroll.
 */
export function SessionRow(props: {
  model: SessionRowModel;
  automatic: boolean;
  /** Which surface — the gateway says `501` for both verbs, so the buttons render disabled. */
  surface: Surface;
  /** This row is the ONE revealed row. */
  open: boolean;
  /** This row's delete is armed for the confirm. */
  armed: boolean;
  onOpenRow: () => void;
  onCloseRow: () => void;
  onArchive: () => void;
  onArmDelete: () => void;
  onConfirmDelete: () => void;
  onOpen: () => void;
  onMenu: () => void;
  /**
   * 0.15.0 — the Apropos mark: '◆' (member of an Apropos group) or '↳' (generated child).
   *
   * A CHARACTER, not an icon font: the pane draws the same two glyphs, and a character cannot fail to
   * load on a device that has never seen the icon set. Empty means "plain session".
   */
  mark?: '' | '◆' | '↳';
  /** 0.9.0 E — the multiselect MODE: while it is on, a tap ticks instead of opening. */
  selecting?: boolean;
  ticked?: boolean;
  onTick?: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { model } = props;
  /** The latest props, so the gesture handlers created once are never stale. */
  const latest = useRef(props);
  latest.current = props;
  const translateX = useRef(new Animated.Value(restX(props.open))).current;

  // The reveal is animated, not sprung by the gesture: opening a row from another row's gesture
  // still slides this one shut.
  useEffect(() => {
    Animated.spring(translateX, { toValue: restX(props.open), useNativeDriver: true, bounciness: 0, speed: 18 }).start();
  }, [props.open, translateX]);

  const pan = useRef(
    PanResponder.create({
      // A tap never opens a row and a vertical scroll is never eaten: both rules are in `shouldClaim`.
      onMoveShouldSetPanResponder: (_event, gesture) => shouldClaim(gesture.dx, gesture.dy),
      // Once claimed, keep it — the list must not steal a slide halfway through.
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_event, gesture) => {
        const base = restX(latest.current.open);
        translateX.setValue(clampDrag(base + gesture.dx));
      },
      onPanResponderRelease: (_event, gesture) => {
        const base = restX(latest.current.open);
        const landed = settle(base + gesture.dx, gesture.vx);
        if (landed === 'open') latest.current.onOpenRow();
        else latest.current.onCloseRow();
      },
      onPanResponderTerminate: () => {
        if (!latest.current.open) latest.current.onCloseRow();
      },
    }),
  ).current;

  // 0.43.0 — `working` (blue) is a session dot; this 3-state aggregate wrapper keeps its shape.
  const rollup: Rollup = {
    state: model.state === 'working' ? 'idle' : model.state,
    count: 0,
    counts: { 'needs-input': 0, unread: 0, idle: 0 },
    fresh: 0,
  };
  const archive = actionAvailability(props.surface, 'archive');
  const remove = actionAvailability(props.surface, 'delete');
  const buttonWidth = SWIPE.revealWidth / 2;

  return (
    <View style={styles.swipeWrap}>
      {/* The revealed verbs sit UNDER the row and are inert until the row is actually open — a
          button you cannot see must not be tappable. */}
      <View
        style={[styles.swipeActions, { width: SWIPE.revealWidth }]}
        pointerEvents={props.open ? 'auto' : 'none'}
      >
        <Pressable
          onPress={props.onArchive}
          disabled={!archive.enabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: !archive.enabled }}
          accessibilityLabel={archive.enabled ? actionLabel('archive') : `${actionLabel('archive')} — ${archive.reason}`}
          style={({ pressed }) => [
            styles.swipeButton,
            { width: buttonWidth, backgroundColor: colors.archive },
            !archive.enabled && styles.swipeOff,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="archive-outline" size={18} color={colors.accentText} />
          <Text style={styles.swipeButtonText}>{actionLabel('archive')}</Text>
          {archive.enabled ? null : (
            <Text style={styles.swipeReason} numberOfLines={3}>
              {archive.reason}
            </Text>
          )}
        </Pressable>

        <Pressable
          onPress={props.armed ? props.onConfirmDelete : props.onArmDelete}
          disabled={!remove.enabled}
          accessibilityRole="button"
          accessibilityState={{ disabled: !remove.enabled }}
          accessibilityLabel={
            remove.enabled
              ? props.armed
                ? `${confirmLabel()} — ${t.roster.swipe.confirmDelete}`
                : actionLabel('delete')
              : `${actionLabel('delete')} — ${remove.reason}`
          }
          style={({ pressed }) => [
            styles.swipeButton,
            { width: buttonWidth, backgroundColor: props.armed ? colors.amber : colors.red },
            !remove.enabled && styles.swipeOff,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name={props.armed ? 'alert-circle-outline' : 'trash-outline'} size={18} color={colors.accentText} />
          <Text style={styles.swipeButtonText}>{props.armed ? confirmLabel() : actionLabel('delete')}</Text>
          {props.armed ? (
            <Text style={styles.swipeReason} numberOfLines={3}>
              {t.roster.swipe.confirmDelete}
            </Text>
          ) : null}
          {remove.enabled ? null : (
            <Text style={styles.swipeReason} numberOfLines={3}>
              {remove.reason}
            </Text>
          )}
        </Pressable>
      </View>

      <Animated.View style={[styles.swipeSurface, { transform: [{ translateX }] }]} {...pan.panHandlers}>
        <Pressable
          // 0.9.0 E: while the mode is on a row STOPS OPENING and starts ticking (the desktop's
          // `:3022-3023` rule). The long press still opens the menu, so the set can grow from it.
          onPress={props.selecting ? props.onTick : props.open ? props.onCloseRow : props.onOpen}
          onLongPress={props.onMenu}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel={model.title}
          accessibilityState={props.selecting ? { selected: Boolean(props.ticked) } : undefined}
          accessibilityHint={props.open ? undefined : t.roster.swipe.a11yHint}
          // Both verbs stay reachable WITHOUT a gesture (this, and the long-press menu above).
          accessibilityActions={rowAccessibilityActions(props.surface)}
          onAccessibilityAction={(event) => {
            const name = event.nativeEvent.actionName;
            if (name === 'archive') props.onArchive();
            else if (name === 'delete') {
              // The same two-step rule: the first activation arms and says what it does.
              if (props.armed) props.onConfirmDelete();
              else props.onArmDelete();
            }
          }}
          style={({ pressed }) => [
            styles.sessionRow,
            model.color ? { borderLeftColor: model.color, borderLeftWidth: 2 } : null,
            props.ticked && styles.sessionRowTicked,
            pressed && styles.rowPressed,
          ]}
        >
          {/* The tick replaces the dot column while the mode is on, so the row does not shift. */}
          {props.selecting ? (
            <View style={styles.sessionDot}>
              <Ionicons
                name={props.ticked ? 'checkmark-circle' : 'ellipse-outline'}
                size={16}
                color={props.ticked ? colors.accent : colors.faint}
              />
            </View>
          ) : null}
          <View style={styles.sessionDot}>
            {props.automatic ? <Ionicons name="time-outline" size={12} color={colors.faint} /> : <Dot rollup={rollup} size={7} />}
          </View>
          <View style={styles.sessionText}>
            <Text style={styles.sessionTitle} numberOfLines={1}>
              {props.mark ? <Text style={styles.sessionMark}>{props.mark} </Text> : null}
              {model.title}
            </Text>
            {model.preview ? (
              <Text style={styles.sessionPreview} numberOfLines={1}>
                {model.preview}
              </Text>
            ) : null}
          </View>
          {props.automatic ? <Text style={styles.autoChip}>{t.roster.automatic}</Text> : null}
          <Text style={styles.age}>{model.age || model.date}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/** The swatch row the colour verbs open: the palette, plus "no fill" as a real option. */
export function SwatchPicker(props: { value: string | null; onPick: (colour: string | null) => void }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  return (
    <View style={styles.swatchRow}>
      <Pressable
        onPress={() => props.onPick(null)}
        accessibilityRole="button"
        accessibilityLabel={t.roster.menu.colourNone}
        style={[styles.swatch, styles.swatchNone, !props.value && styles.swatchActive]}
      >
        <Ionicons name="ban-outline" size={14} color={colors.muted} />
      </Pressable>
      {SWATCHES.map((swatch) => (
        <Pressable
          key={swatch}
          onPress={() => props.onPick(swatch)}
          accessibilityRole="button"
          accessibilityLabel={swatch}
          style={[styles.swatch, { backgroundColor: swatch }, props.value === swatch && styles.swatchActive]}
        />
      ))}
    </View>
  );
}


// ─────────────────────────────────────────── the sheet's bottom inset (0.8.0 F) ──
// The arithmetic lives in `./sheet.ts` (a pure module) so the suite can measure it at 0 / 24 / 48 dp
// of inset without importing React Native. Both sheets below share it through `styles.sheet`.

/**
 * Mobile's answer to the desktop's right-click menu (R8): a bottom sheet of icons + PT-PT labels.
 *
 * The entries come from `menus.ts`, so the verbs are data — an action that silently disappears is a
 * failing test rather than a surprise on a phone. `children` carries whatever the picked verb needs
 * next (the swatch palette, the group list) without inventing a second sheet.
 *
 * 0.8.0 F: the ENTRY LIST scrolls inside the sheet's own cap (80% of a tall viewport; 0.9.0 F made\n * that cap a function of the viewport), and the sheet's bottom padding
 * is `space.md + insets.bottom`, so a long list scrolls instead of clipping and the last entry is
 * never under the navigation bar. Both sheets share the fix because both use `styles.sheet`.
 */
export function ActionSheet(props: {
  visible: boolean;
  title: string;
  /**
   * `disabled` + `reason` exist for 0.7.0's "+": a verb that cannot work right now is shown, dimmed,
   * with the sentence explaining why — never hidden and never a silent no-op.
   *
   * 0.9.0 D — `children` is a SUBMENU (one noun, its verbs inside). The sheet drills into it in
   * place, which is what makes the desktop's `Session ▸`, `Group ▸` and `Apropos ▸` reachable on a
   * phone without a second sheet and without flattening the nouns back into one list.
   */
  entries: {
    key: string;
    label: string;
    icon: string;
    destructive?: boolean;
    disabled?: boolean;
    reason?: string;
    checked?: boolean;
    children?: {
      key: string;
      label: string;
      icon: string;
      destructive?: boolean;
      disabled?: boolean;
      reason?: string;
      checked?: boolean;
    }[];
  }[];
  labelOf: (key: string) => string;
  onPick: (key: string) => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const insets = useSafeAreaInsets();
  /** 0.9.0 D — the submenu path, reset every time the sheet closes. */
  const [path, setPath] = useState<string[]>([]);
  useEffect(() => {
    if (!props.visible) setPath([]);
  }, [props.visible]);
  type SheetEntry = (typeof props.entries)[number];
  const stack = path.reduce<SheetEntry[] | null>(
    (level, key) => (level ? level.find((entry: SheetEntry) => entry.key === key)?.children ?? null : null),
    props.entries,
  );
  const level = stack ?? props.entries;
  const heading = path.length ? props.labelOf(level[0]?.label ?? path[path.length - 1]) : '';
  /**
   * 0.9.0 F (landscape) — the cap is a function of the VIEWPORT, not a constant: '80%' of a short
   * landscape height leaves almost nothing to scroll in, so a short viewport gets more of itself.
   */
  const { height: viewportHeight } = useWindowDimensions();
  /**
   * 0.14.3 — a sheet is its own window, so `adjustResize` never reaches it: without this the keyboard
   * covers the sheet's last rows and its buttons (measured on the Pixel 8: buttons at y 2198-2303 with
   * the keyboard on top of them). Lifted by the keyboard's own reported height, capped so a short
   * landscape viewport still scrolls.
   */
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="fade"
      onRequestClose={props.onClose}
      /* 0.14.5 — a Modal is its own window, and the IME attaches to THAT window: the `Keyboard`
         events the app's own window emits never fire for it (measured: the sheet stayed at
         y 1927-2400, untouched, with the keyboard over the field). These two flags let the dialog
         window take the keyboard insets, which is what makes KeyboardAvoidingView work here. */
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView style={styles.sheetWindow} behavior="padding">
      <Pressable style={styles.sheetBackdrop} onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close}>
        <Pressable
          style={[styles.sheet, { maxHeight: sheetMaxHeight(viewportHeight), paddingBottom: sheetPadding(insets) }]}
          onPress={() => undefined}
        >
          <Text style={styles.sheetTitle} numberOfLines={1}>
            {props.title}
          </Text>
          {/* Only the entries scroll: the title stays put, and so do the prompt actions (below). */}
          <ScrollView style={styles.sheetScroll} bounces={false}>
            {/* 0.9.0 D — inside a submenu: the way back, then the noun's own verbs. */}
            {path.length ? (
              <Pressable
                onPress={() => setPath((current: string[]) => current.slice(0, -1))}
                accessibilityRole="button"
                accessibilityLabel={t.common.back}
                style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed]}
              >
                <Ionicons name="chevron-back" size={18} color={colors.accent} />
                <Text style={[styles.sheetLabel, { color: colors.accent }]}>{t.common.back}</Text>
              </Pressable>
            ) : null}
            {path.length ? <Text style={styles.sheetSection}>{heading}</Text> : null}
            {level.map((entry) => (
              <Pressable
                key={entry.key}
                onPress={() => {
                  if (entry.children?.length) setPath((current: string[]) => [...current, entry.key]);
                  else props.onPick(entry.key);
                }}
                disabled={entry.disabled}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(entry.disabled) }}
                accessibilityLabel={
                  entry.reason ? `${props.labelOf(entry.label)} — ${entry.reason}` : props.labelOf(entry.label)
                }
                style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed, entry.disabled && styles.disabledRow]}
              >
                <Ionicons
                  name={entry.icon as never}
                  size={18}
                  color={entry.disabled ? colors.faint : entry.destructive ? colors.red : colors.text}
                />
                <View style={styles.sheetLabelWrap}>
                  <Text
                    style={[styles.sheetLabel, entry.destructive && styles.sheetLabelDanger, entry.disabled && styles.sheetLabelOff]}
                    numberOfLines={1}
                  >
                    {props.labelOf(entry.label)}
                  </Text>
                  {entry.reason ? (
                    <Text style={styles.sheetReason} numberOfLines={2}>
                      {entry.reason}
                    </Text>
                  ) : null}
                </View>
                {/* A submenu announces itself; a tick says which mode is on. */}
                {entry.children?.length ? (
                  <Ionicons name="chevron-forward" size={16} color={colors.faint} />
                ) : null}
                {entry.checked ? <Ionicons name="checkmark" size={16} color={colors.accent} /> : null}
              </Pressable>
            ))}
          </ScrollView>
          {props.children}
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * A text prompt. `Alert.prompt` is iOS-only, so the roster carries its own — rename, new group and
 * new session all need one, and a platform-conditional dialog would be two different apps.
 *
 * 0.8.0 F: same shared `styles.sheet` and the same `sheetPadding(insets)` as `ActionSheet`, so the
 * prompt's buttons are not pushed under the navigation bar either.
 */
export function PromptSheet(props: {
  visible: boolean;
  title: string;
  placeholder?: string;
  value: string;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  submitLabel: string;
  onClose: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const insets = useSafeAreaInsets();
  /** Same live cap as `ActionSheet` — both sheets share `styles.sheet`, so they share the rule. */
  const { height: viewportHeight } = useWindowDimensions();
  const inputRef = useRef<TextInput>(null);
  /**
   * 0.14.5 — raise the keyboard when the sheet OPENS.
   *
   * `autoFocus` did not: measured on the Pixel 8 with the rename sheet, `mInputShown=false` until the
   * field was tapped by hand, so the user met a sheet with no keyboard and had to know to tap it.
   * The modal's `onShow` is the reliable moment — the dialog window exists by then.
   */
  const focusField = useCallback(() => {
    // `onShow` can fire before the dialog window holds focus, where `focus()` silently does nothing —
    // so the call is deferred past that handover. Measured: immediate focus left `mInputShown=false`.
    const timer = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="fade"
      onRequestClose={props.onClose}
      /* 0.14.5 — see ActionSheet: the prompt is the sheet that MUST move, because it focuses a field. */
      statusBarTranslucent
      navigationBarTranslucent
      onShow={() => void focusField()}
    >
      <KeyboardAvoidingView style={styles.sheetWindow} behavior="padding">
      <Pressable style={styles.sheetBackdrop} onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close}>
        <Pressable
          style={[styles.sheet, { maxHeight: sheetMaxHeight(viewportHeight), paddingBottom: sheetPadding(insets) }]}
          onPress={() => undefined}
        >
          <Text style={styles.sheetTitle}>{props.title}</Text>
          <TextInput
            ref={inputRef}
            value={props.value}
            onChangeText={props.onChangeText}
            placeholder={props.placeholder}
            placeholderTextColor={colors.faint}
            style={styles.promptInput}
            autoFocus
            autoCapitalize="sentences"
            /* 0.14.3 — the keyboard's own Done key submits. Until this the only way out was a button
               the keyboard could be sitting on top of, which is what happened on the device. */
            returnKeyType="done"
            onSubmitEditing={() => {
              props.onSubmit();
              Keyboard.dismiss();
            }}
          />
          <View style={styles.promptActions}>
            <Pressable onPress={props.onSubmit} style={({ pressed }) => [styles.primarySm, pressed && styles.pressed]}>
              <Text style={styles.primarySmText}>{props.submitLabel}</Text>
            </Pressable>
            <Pressable onPress={props.onClose} style={({ pressed }) => [styles.secondarySm, pressed && styles.pressed]}>
              <Text style={styles.secondarySmText}>{t.roster.menu.cancel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  sheetWindow: { flex: 1 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    gap: 2,
    // 0.9.0 F: the cap is applied per-render from the viewport height (`sheetMaxHeight`), so a short
    // landscape height gets 92% and a tall portrait one keeps 0.8.0's 80%.
  },
  /** 0.8.0 F: `flexGrow: 0` so a SHORT entry list does not stretch the sheet, and the live maxHeight
   *  is what a LONG one scrolls inside. */
  sheetScroll: { flexGrow: 0 },
  sheetTitle: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '700', paddingBottom: space.sm },
  /** 0.9.0 D: the submenu's own heading, inside the sheet. */
  sheetSection: { color: colors.faint, fontSize: scalePx(scale, 11), fontWeight: '700', textTransform: 'uppercase', paddingVertical: 4 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderRadius: radius.sm },
  sheetLabel: { color: colors.text, fontSize: scalePx(scale, font.body), flex: 1 },
  sheetLabelDanger: { color: colors.red },
  sheetLabelWrap: { flex: 1, gap: 2 },
  sheetLabelOff: { color: colors.faint },
  sheetReason: { color: colors.amber, fontSize: scalePx(scale, font.small), lineHeight: scalePx(scale, 16) },
  disabledRow: { opacity: 0.85 },
  promptInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    color: colors.text,
    backgroundColor: colors.bg,
  },
  promptActions: { flexDirection: 'row', gap: space.sm, paddingTop: space.sm },
  primarySm: {
    height: 40,
    minWidth: 110,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primarySmText: { color: colors.accentText, fontWeight: '700', fontSize: scalePx(scale, font.body) },
  secondarySm: {
    height: 40,
    minWidth: 90,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondarySmText: { color: colors.muted, fontWeight: '600', fontSize: scalePx(scale, font.body) },
  dotWrap: { flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 10 },
  dotBadge: {
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    backgroundColor: colors.panelAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotBadgeText: { color: colors.text, fontSize: scalePx(scale, 9), fontWeight: '700' },
  freshTick: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.accent },
  face: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.panelAlt,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  monogram: { color: colors.muted, fontWeight: '700' },
  /**
   * 0.9.0 F — "rounded at the side" and "+25% taller". Both DERIVED from `SEARCH_BAR`, and the test
   * asserts the derivation: 38 → ceil(38 × 1.25) = 48 dp, radius = the palette's pill token.
   * (0.8.0's literal 38 dp height and `radius.sm` corner are the values being superseded.)
   */
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    height: SEARCH.height,
    borderRadius: SEARCH.radius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: scalePx(scale, font.body), paddingVertical: 0 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.md,
    paddingTop: space.md,
    paddingBottom: 4,
  },
  sectionToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionName: {
    color: colors.faint,
    fontSize: scalePx(scale, 11),
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  sectionCount: { color: colors.faint, fontSize: scalePx(scale, 11), fontVariant: ['tabular-nums'] },
  iconButton: { padding: 4, borderRadius: radius.sm },
  /** 0.9.0 C: the session group heading is indented ONE step further than a section heading. */
  sessionGroupHeader: { paddingLeft: space.md + SESSION_METRICS.dotX },
  sessionGroupName: { color: colors.muted, fontSize: scalePx(scale, 12), fontWeight: '700' },
  /** A row's divider: full width, inset past the avatar (the reference's x = 78). */
  divider: { height: 1, backgroundColor: colors.border, marginLeft: ROW_METRICS.dividerInset },
  profileBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ROW_METRICS.avatarGap,
    minHeight: ROW_METRICS.height,
    paddingHorizontal: ROW_METRICS.inset,
    paddingVertical: G.paddingVertical,
  },
  rowPressed: { backgroundColor: colors.panel },
  profileText: { flex: 1, gap: 2 },
  profileTitleLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  profileName: { color: colors.text, fontSize: scalePx(scale, G.titleSize), lineHeight: G.linePitch, fontWeight: '600', flexShrink: 1 },
  hiddenName: { color: colors.muted, fontStyle: 'italic' },
  defaultChip: {
    color: colors.faint,
    fontSize: scalePx(scale, 9),
    textTransform: 'uppercase',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
  },
  newPill: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: radius.pill, backgroundColor: colors.accent },
  newPillText: { color: colors.accentText, fontSize: scalePx(scale, 10), fontWeight: '700' },
  profilePreview: { color: colors.muted, fontSize: scalePx(scale, G.previewSize), lineHeight: G.linePitch },
  age: { color: colors.faint, fontSize: scalePx(scale, 11), width: G.ageWidth, textAlign: 'right' },
  openLast: {
    marginLeft: ROW_METRICS.textX,
    marginRight: space.md,
    marginBottom: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
    backgroundColor: colors.panelAlt,
    alignSelf: 'flex-start',
    maxWidth: '70%',
  },
  openLastText: { color: colors.accent, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SESSION_METRICS.gap,
    // 0.8.0 C: the DOT column, not the profile's text column — the list reads less indented, and the
    // dot lands under the face (centre 37 vs the face's 43, i.e. 6 dp left of it).
    paddingLeft: SESSION_METRICS.dotX,
    paddingRight: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sessionDot: { width: SESSION_METRICS.dotColumn, alignItems: 'center' },
  // ── 0.8.0 E: the swipe reveal ───────────────────────────────────────────────
  /** Holds the row and, behind it, the two revealed verbs. Clipped so nothing bleeds sideways. */
  swipeWrap: { overflow: 'hidden' },
  swipeActions: { position: 'absolute', right: 0, top: 0, bottom: 0, flexDirection: 'row' },
  swipeButton: { alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 4 },
  swipeButtonText: { color: colors.accentText, fontSize: scalePx(scale, 11), fontWeight: '700' },
  swipeReason: { color: colors.accentText, fontSize: scalePx(scale, 9), textAlign: 'center', opacity: 0.9 },
  /** A verb this surface cannot run: still visible, clearly off, carrying the reason. */
  swipeOff: { opacity: 0.5 },
  /** The row itself rides on this, so the actions stay hidden until it slides. */
  swipeSurface: { backgroundColor: colors.bg },
  sessionText: { flex: 1, gap: 1 },
  /** 0.9.0 E: a ticked row, so the set reads at a glance without a second column. */
  sessionRowTicked: { backgroundColor: colors.panel },
  groupSwatch: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  sessionMark: { color: colors.accent },
  sessionTitle: { color: colors.text, fontSize: scalePx(scale, 14), fontWeight: '600' },
  sessionPreview: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  autoChip: {
    color: colors.faint,
    fontSize: scalePx(scale, 9),
    textTransform: 'uppercase',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
  },
  swatchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingVertical: space.sm },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchNone: { backgroundColor: colors.panelAlt, borderColor: colors.border },
  swatchActive: { borderColor: colors.text },
  pressed: { opacity: 0.8 },
});
