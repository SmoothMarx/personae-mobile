/**
 * The drawer — one overlay, two contents (0.26.0).
 *
 * Pedro's layout call: the brand title leaves the top bar, a hamburger takes the left of it, the
 * conversation list runs the full width of the screen, and the profile column becomes an OVERLAY
 * called by that button. What the overlay HOLDS depends on the view you are in:
 *
 *   * **Perso** — the rail: All on top, one disc per profile (`PersoRail`), the same filter it used
 *     to be as a fixed column;
 *   * **Personae (the roster)** — the profile list: one row per profile in the order the roster draws
 *     them, and a tap opens that profile (and scrolls to it).
 *
 * Both are the same gesture over the same feed, so the shell is shared and only the contents differ.
 * This file owns the shell: the slide, the backdrop, the hardware-back close, the insets.
 *
 * Why a `<Modal>` and not an absolutely-positioned view: Android's back button must CLOSE the drawer,
 * not pop the route underneath it, and `onRequestClose` is the only hook that gets that for free. The
 * two translucency props are what let the panel and its backdrop cover the status and navigation bars
 * on this build (a `transparent` Modal that omits them is letterboxed between the bars).
 *
 * The sheet factory follows the app's text-scale contract (`makeStyles(scale)` + one memo) even
 * though nothing here draws text: the suite holds EVERY file that builds a sheet to that shape, and a
 * second exception is exactly how the frozen-size bug comes back.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from './i18n';
import { useTextScale } from './SettingsContext';
import { colors } from './theme';
import type { TextScaleStep } from './textScale';

/** How long the panel takes to slide in. Long enough to read as a motion, short enough to feel instant. */
const SLIDE_MS = 180;

export function Drawer(props: {
  visible: boolean;
  onClose: () => void;
  /** The panel's width in device-independent pixels — the CONTENT decides it, not this shell. */
  width: number;
  children: React.ReactNode;
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(0)).current;

  /**
   * The panel animates IN on every open and is closed by unmounting, so the value is reset here
   * rather than on close: `Modal` keeps its subtree mounted for the length of the dismissal, and a
   * value left at 1 would reopen with no motion.
   */
  useEffect(() => {
    if (!props.visible) return;
    slide.setValue(0);
    Animated.timing(slide, { toValue: 1, duration: SLIDE_MS, useNativeDriver: true }).start();
  }, [props.visible, slide]);

  const translateX = slide.interpolate({ inputRange: [0, 1], outputRange: [-props.width, 0] });

  return (
    <Modal
      visible={props.visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={props.onClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[styles.panel, { width: props.width, paddingTop: insets.top, transform: [{ translateX }] }]}
        >
          {props.children}
        </Animated.View>
        <Pressable
          style={styles.backdrop}
          onPress={props.onClose}
          accessibilityRole="button"
          accessibilityLabel={t.a11y.drawerClose}
        />
      </View>
    </Modal>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    root: { flex: 1, flexDirection: 'row' },
    panel: {
      backgroundColor: colors.bg,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: colors.border,
      // Android's own elevation is what draws the panel over the list; `shadow*` is iOS's.
      elevation: 12,
      shadowColor: '#000',
      shadowOpacity: 0.35,
      shadowRadius: 12,
      shadowOffset: { width: 2, height: 0 },
    },
    backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  });
};
