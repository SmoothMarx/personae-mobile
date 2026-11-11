/**
 * 0.16.0 W2 — the Agents sheet: what the session's children are doing, and the two verbs that can
 * change it (steer, interrupt).
 *
 * The four rules the wire imposes, all encoded here or in `src/logic/agents.ts`:
 *
 *   1. `subagent.list` is asked for the OPEN session only, and only while the sheet is open
 *      (every 4 s). Closing stops the timer — this sheet is not a background poller.
 *   2. `last_tool` is the last STARTED tool, so it is labelled `last: X` and never "now".
 *   3. `delegations` is always `[]` on this wire (`AGENTS.md` §Shared subagent snapshots), so no
 *      section is rendered for it — an empty heading would imply a feature that does not exist.
 *   4. A tail is a raw transcript: monospace, no markdown, clipped to the wire's own 16 KiB.
 *
 * Interrupt is destructive and confirms first; steer says "queued", never "delivered", because
 * `SubagentSteerResult` distinguishes them (`contracts/billing_delegation_pets.py:410-415`).
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Backend } from './api/backend';
import { t } from './i18n';
import {
  agentRows,
  formatElapsed,
  lastToolLabel,
  normaliseSubagents,
  steerableText,
  TAIL_LIMIT,
  type AgentRow,
  type AgentTone,
} from './logic/agents';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace' });
/** One poll per 4 s, and only while the sheet is open. */
export const AGENTS_POLL_MS = 4000;

export type AgentsSheetProps = {
  visible: boolean;
  sessionId: string;
  profile?: string;
  backend: Backend;
  onClose: () => void;
};

type Detail = { id: string; text: string; available: boolean; truncated: boolean };

export function AgentsSheet(props: AgentsSheetProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { visible, sessionId, backend } = props;
  const profile = props.profile ?? '';
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState<AgentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [steer, setSteer] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** A closed sheet must not paint an answer that arrives after it closed. */
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!visible || !sessionId) return;
    try {
      const list = await backend.subagents(sessionId, profile);
      if (!alive.current) return;
      setRows(agentRows(normaliseSubagents(list), Date.now()));
    } catch {
      if (alive.current) setRows([]);
    }
  }, [backend, profile, sessionId, visible]);

  useEffect(() => {
    alive.current = true;
    if (!visible || !sessionId) {
      setDetail(null);
      setSteer('');
      setNotice(null);
      return undefined;
    }
    setLoading(true);
    void load().finally(() => {
      if (alive.current) setLoading(false);
    });
    // Poll ONLY while open, and stop on close (the cleanup below runs on both).
    timer.current = setInterval(() => void load(), AGENTS_POLL_MS);
    return () => {
      alive.current = false;
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [load, sessionId, visible]);

  const openDetail = useCallback(
    async (childId: string) => {
      setNotice(null);
      try {
        const answer = await backend.subagentTail(sessionId, childId, profile);
        if (!alive.current) return;
        setDetail({ id: childId, ...answer });
      } catch {
        if (!alive.current) return;
        setDetail({ id: childId, text: '', available: false, truncated: false });
      }
    },
    [backend, profile, sessionId],
  );

  const queueSteer = useCallback(async () => {
    const text = steerableText(steer);
    if (!text || !detail) return;
    try {
      const answer = await backend.steerSubagent(sessionId, detail.id, text, profile);
      setNotice(answer.status === 'queued' ? t.agents.steerQueued : answer.status);
      setSteer('');
    } catch (error) {
      setNotice(String((error as Error)?.message ?? ''));
    }
  }, [backend, detail, profile, sessionId, steer]);

  const confirmInterrupt = useCallback(
    (childId: string) => {
      Alert.alert(t.agents.interruptTitle, t.agents.interruptBody, [
        { text: t.common.close, style: 'cancel' },
        {
          text: t.agents.interrupt,
          style: 'destructive',
          onPress: () => {
            void backend
              .interruptSubagent(sessionId, childId, profile)
              .then((answer) => {
                if (!answer.found) setNotice(t.agents.done);
                else void load();
              })
              .catch(() => undefined);
          },
        },
      ]);
    },
    [backend, load, profile, sessionId],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={props.onClose} accessibilityLabel={t.common.close} />
        <View style={[styles.sheet, { paddingBottom: space.md + (insets.bottom ?? 0) }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t.agents.title}</Text>
            <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          {loading && !rows.length ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : !rows.length ? (
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>{t.agents.emptyTitle}</Text>
              <Text style={styles.emptyBody}>{t.agents.emptyBody}</Text>
            </View>
          ) : (
            <ScrollView style={styles.list}>
              {rows.map((row) => (
                <Pressable
                  key={row.id}
                  onPress={() => void openDetail(row.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${row.task} — ${toneWord(row.tone)}`}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={[styles.dot, { backgroundColor: toneColor(row.tone) }]} />
                  <View style={styles.rowText}>
                    <Text style={styles.task} numberOfLines={2}>
                      {row.task}
                    </Text>
                    <Text style={styles.meta}>
                      {/* `last: X` — never "now: X". The wire's value is the last STARTED tool. */}
                      {[toneWord(row.tone), lastToolLabel(row.lastTool, t.agents.lastPrefix)].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Text style={styles.elapsed}>{formatElapsed(row.elapsedSeconds)}</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.faint} />
                </Pressable>
              ))}
            </ScrollView>
          )}

          {detail ? (
            <View style={styles.detail}>
              <View style={styles.detailHead}>
                <Text style={styles.detailTitle} numberOfLines={1}>
                  {detail.id}
                </Text>
                <Pressable onPress={() => setDetail(null)} accessibilityRole="button" accessibilityLabel={t.common.back} hitSlop={8}>
                  <Text style={styles.link}>{t.common.back}</Text>
                </Pressable>
              </View>
              {detail.available ? (
                <>
                  {/* RAW TEXT, monospace, never through MessageBody: a transcript is not markdown. */}
                  <ScrollView style={styles.tail} nestedScrollEnabled>
                    <Text style={styles.tailText} selectable>
                      {detail.text.slice(-TAIL_LIMIT)}
                    </Text>
                  </ScrollView>
                  {detail.truncated ? <Text style={styles.meta}>{t.agents.tailTruncated}</Text> : null}
                </>
              ) : (
                <Text style={styles.emptyBody}>{t.agents.tailUnavailable}</Text>
              )}
              <View style={styles.steerRow}>
                <TextInput
                  value={steer}
                  onChangeText={setSteer}
                  placeholder={t.agents.steerPlaceholder}
                  placeholderTextColor={colors.faint}
                  style={styles.steerInput}
                  returnKeyType="send"
                  onSubmitEditing={() => void queueSteer()}
                />
                <Pressable
                  onPress={() => void queueSteer()}
                  accessibilityRole="button"
                  accessibilityLabel={t.agents.steer}
                  style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryText}>{t.agents.steer}</Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() => confirmInterrupt(detail.id)}
                accessibilityRole="button"
                accessibilityLabel={t.agents.interrupt}
                style={({ pressed }) => [styles.destructive, pressed && styles.pressed]}
              >
                <Text style={styles.destructiveText}>{t.agents.interrupt}</Text>
              </Pressable>
            </View>
          ) : null}

          {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        </View>
      </View>
    </Modal>
  );
}

function toneWord(tone: AgentTone): string {
  if (tone === 'failed') return t.agents.failed;
  if (tone === 'done') return t.agents.done;
  return t.agents.running;
}

function toneColor(tone: AgentTone): string {
  if (tone === 'failed') return colors.red;
  if (tone === 'done') return colors.green;
  return colors.amber;
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  backdropPress: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    maxHeight: '80%',
    backgroundColor: colors.panel,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: space.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingBottom: space.sm },
  title: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', flex: 1 },
  list: { maxHeight: 320 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  rowText: { flexShrink: 1, minWidth: 0, flex: 1 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  task: { color: colors.text, fontSize: scalePx(scale, font.body) },
  meta: { color: colors.muted, fontSize: scalePx(scale, font.small), marginTop: 2 },
  elapsed: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  centered: { padding: space.lg, alignItems: 'center' },
  emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center', marginTop: space.xs },
  detail: { borderTopWidth: 1, borderTopColor: colors.border, padding: space.md, gap: space.sm },
  detailHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  detailTitle: { color: colors.muted, fontSize: scalePx(scale, font.small), flexShrink: 1 },
  link: { color: colors.accent, fontSize: scalePx(scale, font.small) },
  tail: {
    maxHeight: 220,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: space.sm,
  },
  tailText: { color: colors.text, fontFamily: MONO, fontSize: scalePx(scale, font.small), lineHeight: scalePx(scale, 17) },
  steerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  steerInput: {
    flex: 1,
    color: colors.text,
    fontSize: scalePx(scale, font.body),
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 38,
  },
  primary: { backgroundColor: colors.accent, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  destructive: {
    borderWidth: 1,
    borderColor: colors.red,
    borderRadius: radius.sm,
    paddingVertical: space.sm,
    alignItems: 'center',
  },
  destructiveText: { color: colors.red, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  notice: { color: colors.muted, fontSize: scalePx(scale, font.small), paddingHorizontal: space.md, paddingTop: space.sm },
  pressed: { opacity: 0.7 },
});
