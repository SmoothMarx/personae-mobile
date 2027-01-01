/**
 * The one-screen sign-in (0.30.0) — a gateway address, ONE button.
 *
 * Pedro, 2027-01-01: *"I just had to one of those sections. I logged in, continue to app, and that was
 * it."* So the whole flow is those three taps and nothing else is drawn around them:
 *
 *   address  →  Sign in (opens <base>/login?next=/pair?app=1 in the auth session)
 *            →  dashboard login  →  "Continuar na app"  →  the deep link comes back  →  redeem  →  done
 *
 * The pairing page in `app=1` mode puts the "Continuar na app" button first and folds the QR away
 * (src/pairing.ts::pairPageUrl), so a device that cannot scan its own screen finishes here.
 * This replaces the three-step wizard on the paths the iPad reaches: the split's empty state and
 * Settings → Backend. `src/connect/Wizard.tsx` stays for the `personae://connect` deep-link route.
 */

import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { normalizeError } from '../api/errors';
import { t, useLanguage } from '../i18n';
import { pairPageUrl, parseConnectLink, redeemPairing, settingsAfterPairing } from '../pairing';
import { checkBaseUrl } from '../settings';
import { useSettings, useTextScale } from '../SettingsContext';
import { scalePx, type TextScaleStep } from '../textScale';
import { colors, font, radius, space } from '../theme';

export type SignInProps = {
  /** Called once the device token is stored — the split closes its empty state on this. */
  onDone?: (baseUrl: string) => void;
};

export function SignIn({ onDone }: SignInProps): React.ReactElement {
  useLanguage();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { settings, update } = useSettings();
  /** Prefilled from what this device already knows: the last sign-in, else the first route. */
  const [address, setAddress] = useState(settings.baseUrl || settings.routes[0]?.url || '');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ tone: 'ok' | 'bad' | 'info'; text: string } | null>(null);

  const signIn = useCallback(async () => {
    const checked = checkBaseUrl(address);
    if (!checked.ok) {
      setState({ tone: 'bad', text: checked.reason === 'empty' ? t.connect.signInAddress : t.errors.badBaseUrl(address) });
      return;
    }
    setBusy(true);
    setState({ tone: 'info', text: t.connect.signInBusy });
    try {
      const back = await WebBrowser.openAuthSessionAsync(pairPageUrl(checked.value, settings.deviceLabel), 'personae://connect');
      if (back.type !== 'success') {
        setState({ tone: 'info', text: t.connect.cancelled });
        return;
      }
      const link = parseConnectLink(back.url);
      if (!link) {
        setState({ tone: 'bad', text: t.connect.badLink });
        return;
      }
      const paired = await redeemPairing(link);
      update(settingsAfterPairing(settings, paired));
      setState({ tone: 'ok', text: `${t.connect.signInDone} · ${paired.baseUrl}` });
      onDone?.(paired.baseUrl);
    } catch (error) {
      setState({ tone: 'bad', text: normalizeError(error).message });
    } finally {
      setBusy(false);
    }
  }, [address, onDone, settings, update]);

  return (
    <View style={styles.card}>
      <Text style={styles.label}>{t.connect.signInAddress}</Text>
      <TextInput
        style={styles.input}
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder="http://192.168.1.50:9119"
        placeholderTextColor={colors.faint}
        accessibilityLabel={t.connect.signInAddress}
        editable={!busy}
      />
      <Pressable
        onPress={() => void signIn()}
        disabled={busy || !address.trim()}
        accessibilityRole="button"
        accessibilityLabel={t.connect.signInButton}
        accessibilityState={{ busy, disabled: busy || !address.trim() }}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed, (busy || !address.trim()) && styles.disabled]}
      >
        <Text style={styles.primaryText}>{busy ? t.connect.signInBusy : t.connect.signInButton}</Text>
      </Pressable>
      {state ? (
        <Text style={[styles.help, state.tone === 'bad' && styles.bad, state.tone === 'ok' && styles.ok]}>{state.text}</Text>
      ) : null}
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
    card: { gap: space.sm },
    label: { color: colors.muted, fontSize: scalePx(scale, font.small), fontWeight: '600' },
    input: {
      paddingHorizontal: space.sm,
      paddingVertical: space.sm,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.panel,
      color: colors.text,
      fontSize: scalePx(scale, font.body),
    },
    primary: {
      alignItems: 'center',
      paddingHorizontal: space.lg,
      paddingVertical: space.sm + 2,
      borderRadius: radius.md,
      backgroundColor: colors.accent,
    },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.4 },
    primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '700' },
    help: { color: colors.muted, fontSize: scalePx(scale, font.small) },
    bad: { color: colors.red },
    ok: { color: colors.green },
  });
