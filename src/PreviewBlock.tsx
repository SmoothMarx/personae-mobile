/**
 * 0.41.0 — an HTML widget from a `::preview{file="…"}` line, rendered in a WebView inside the chat.
 *
 * The page lives on the HOST (the machine the agent runs on), so the phone cannot open the path:
 * the app asks the gateway for the file as a data URL (`GET /api/files/read`, the same route the
 * desktop's file viewer uses) and hands the text to a WebView as `html`. Self-contained pages
 * (the documented form of a preview) render exactly; a page that references sibling files by
 * relative path will miss them — the gateway serves one file, not a folder.
 *
 * Bounded: the frame is 320 px tall and scrolls inside; the header chevron grows it to 640.
 */
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { log } from './logging';
import { decodeDataUrlText, previewName } from './logic/previews';
import { t } from './i18n';
import { colors, radius, space } from './theme';
import { useTextScale } from './SettingsContext';
import { scalePx, type TextScaleStep } from './textScale';
import { useBackend } from './useBackend';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; html: string }
  | { status: 'error'; message: string };

export function PreviewBlock(props: { file: string }): React.ReactElement {
  const { file } = props;
  const { backend, ready } = useBackend();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    if (!ready) return undefined;
    void (async () => {
      try {
        const answer = await backend.fileDataUrl(file);
        if (!alive) return;
        const html = answer?.data_url ? decodeDataUrlText(answer.data_url) : null;
        if (html === null) {
          const message = t.preview.unavailable;
          setState({ status: 'error', message });
          log.warn('ui', `preview not rendered: ${file} (no readable data URL)`);
          return;
        }
        setState({ status: 'ready', html });
      } catch (error) {
        if (!alive) return;
        const message = (error as Error)?.message || t.preview.unavailable;
        setState({ status: 'error', message });
        log.warn('ui', `preview not rendered: ${file}: ${message}`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, file, ready]);

  const toggle = useCallback(() => setExpanded((value) => !value), []);

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="code-slash-outline" size={14} color={colors.muted} />
        <Text style={styles.name} numberOfLines={1}>
          {previewName(file)}
        </Text>
        <Pressable onPress={toggle} accessibilityRole="button" accessibilityLabel={expanded ? t.preview.shrink : t.preview.grow} hitSlop={8}>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
        </Pressable>
      </View>
      {state.status === 'ready' ? (
        <WebView
          source={{ html: state.html }}
          originWhitelist={['*']}
          style={[styles.frame, { height: expanded ? 640 : 320 }]}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          accessibilityLabel={previewName(file)}
        />
      ) : state.status === 'loading' ? (
        <View style={styles.placeholder}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <View style={styles.placeholder}>
          <Text style={styles.error}>{state.message}</Text>
        </View>
      )}
    </View>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
    card: {
      marginTop: space.sm,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.sm,
      backgroundColor: colors.bg,
      overflow: 'hidden',
    },
    head: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    name: { flex: 1, color: colors.muted, fontSize: scalePx(scale, 12), fontWeight: '600' },
    frame: { width: '100%', backgroundColor: '#ffffff' },
    placeholder: { height: 96, alignItems: 'center', justifyContent: 'center', padding: space.sm },
    error: { color: colors.muted, fontSize: scalePx(scale, 12) },
  });
