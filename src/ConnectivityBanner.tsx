/**
 * The one-line connectivity banner.
 *
 * Why it exists: "wrong port", "never logged in to Tailscale" and "no network at all" all used to
 * look like the same empty list. This says which one it is, in plain language, and never
 * self-dismisses — the notice stays until the state actually changes.
 */

import React, { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Diagnostic } from './ConnectivityContext';
import { t } from './i18n';
import { runLive, type ConnectionRun } from './logic/connectionRun';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

export function ConnectivityBanner(props: {
  diagnostic: Diagnostic;
  busy: boolean;
  /** 0.23.1 — the reconnect run; when live it owns this banner. */
  run?: ConnectionRun | null;
  onRecheck: () => void;
  onOpenSettings: () => void;
}) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { diagnostic, busy, run } = props;

  /**
   * 0.23.1 — THE RECONNECT RUN OWNS THE STRIP. While it is live this is a spinner and nothing else:
   * no message, no "Check again", no route — an error during a reconnect is not information, it is
   * noise from a call that raced the pass. The label names the attempt (main or backup), so a slow
   * fallback looks different from a stalled first try.
   */
  if (run && runLive(run)) {
    return (
      <View style={[styles.banner, styles.info]}>
        <ActivityIndicator color={colors.accent} size="small" />
        <Text style={styles.text} numberOfLines={2}>
          {run.attempt === 'fallback' ? t.connectivity.connectingFallback : t.connectivity.tunnelProbing}
        </Text>
      </View>
    );
  }

  if (diagnostic.stage === 'connecting' || busy) {
    return (
      <View style={[styles.banner, styles.info]}>
        <ActivityIndicator color={colors.accent} size="small" />
        <Text style={styles.text} numberOfLines={2}>
          {t.connectivity.tunnelProbing}
        </Text>
      </View>
    );
  }

  if (diagnostic.message) {
    return (
      <View style={[styles.banner, styles.warn]}>
        <View style={styles.body}>
          <Text style={styles.text}>{diagnostic.message}</Text>
          {diagnostic.chosenRoute ? (
            <Text style={styles.detail} numberOfLines={1}>
              {diagnostic.chosenRoute.url}
            </Text>
          ) : null}
        </View>
        <Pressable onPress={props.onRecheck} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
          <Text style={styles.buttonText}>{t.connectivity.recheck}</Text>
        </Pressable>
        <Pressable onPress={props.onOpenSettings} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
          <Text style={styles.buttonText}>{t.roster.openSettings}</Text>
        </Pressable>
      </View>
    );
  }

  return null;
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    marginBottom: space.sm,
  },
  info: { borderColor: colors.border, backgroundColor: colors.panel },
  warn: { borderColor: colors.red, backgroundColor: colors.panel },
  body: { flex: 1, gap: 2 },
  text: { color: colors.text, fontSize: scalePx(scale, font.small), flexShrink: 1 },
  detail: { color: colors.faint, fontSize: scalePx(scale, 11) },
  button: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
  },
  buttonText: { color: colors.accent, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  pressed: { opacity: 0.8 },
});
