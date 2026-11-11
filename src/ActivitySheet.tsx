/**
 * 0.16.0 W3 — the Activity screen (a sheet over the roster, not a new root route).
 *
 * Its data is ALREADY on the phone: the roster polls `session.list` rows carrying `is_active` /
 * `waiting` / `needs_input` / `last_active`. This sheet adds exactly one call — `subagent.list` for each
 * RUNNING session, once per tick — and nothing else.
 *
 * The rules live in `src/logic/activity.ts` (grouping at the device's local midnight, the waiting-first
 * sort, the never-negative elapsed, `sessionsToPoll` and `nextTick`). This file is the timer and the
 * paint. In particular: a closed socket schedules NOTHING (`nextTick(false) === null`) instead of
 * queueing requests that can only fail.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Backend } from './api/backend';
import type { HermesSession } from './api/client';
import { t } from './i18n';
import {
  buildActivity,
  formatElapsed,
  nextTick,
  sessionsToPoll,
  type WorkerLine,
} from './logic/activity';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

export type ActivitySheetProps = {
  visible: boolean;
  backend: Backend;
  /** The rows the roster already holds — this screen does not fetch sessions itself. */
  sessions: HermesSession[];
  profile?: string;
  onClose: () => void;
  onOpen: (sessionId: string, profile?: string) => void;
};

export function ActivitySheet(props: ActivitySheetProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { visible, backend, sessions } = props;
  const profile = props.profile ?? '';
  const insets = useSafeAreaInsets();
  const [workers, setWorkers] = useState<Record<string, WorkerLine[]>>({});
  const [now, setNow] = useState(() => Date.now());
  const [connected, setConnected] = useState(backend.connected);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const failures = useRef(0);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  /**
   * ONE tick: `subagent.list` for each running session, in order, then schedule the next.
   *
   * `sessionsToPoll` is the filter — an inactive session is never asked about, which is the difference
   * between an activity screen and a second roster poller.
   */
  const tick = useCallback(async () => {
    clear();
    if (!visible) return;
    const live = backend.connected;
    setConnected(live);
    const upcoming = nextTick(live, failures.current);
    if (upcoming === null) return;
    const targets = sessionsToPoll(sessions);
    let failed = 0;
    for (const sessionId of targets) {
      try {
        const list = await backend.subagents(sessionId, profile);
        if (!alive.current) return;
        const lines: WorkerLine[] = (list.subagents ?? []).map((child) => ({
          id: child.subagent_id,
          task: String(child.goal ?? '').replace(/\s+/g, ' ').trim() || child.subagent_id,
          status: String(child.status ?? 'running'),
        }));
        setWorkers((current) => ({ ...current, [sessionId]: lines }));
      } catch {
        failed += 1;
      }
    }
    if (!alive.current) return;
    failures.current = failed ? failures.current + 1 : 0;
    setNow(Date.now());
    const delay = nextTick(backend.connected, failures.current);
    if (delay === null) return;
    timer.current = setTimeout(() => void tick(), delay);
  }, [backend, clear, profile, sessions, visible]);

  useEffect(() => {
    alive.current = true;
    if (!visible) {
      clear();
      return undefined;
    }
    setNow(Date.now());
    void tick();
    return () => {
      alive.current = false;
      clear();
    };
  }, [clear, tick, visible]);

  const model = useMemo(() => buildActivity(sessions, (id) => workers[id] ?? [], now), [sessions, workers, now]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={props.onClose} accessibilityLabel={t.common.close} />
        <View style={[styles.sheet, { paddingBottom: space.md + (insets.bottom ?? 0) }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t.activity.title}</Text>
            <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          {!connected ? <Text style={styles.notice}>{t.activity.closed}</Text> : null}

          <ScrollView style={styles.body}>
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{t.activity.running}</Text>
              <View style={styles.countBadge}>
                <Text style={styles.countText}>{model.running.length}</Text>
              </View>
            </View>
            {model.running.length ? (
              model.running.map((row) => (
                <ActivityLine key={row.id} row={row} onPress={() => props.onOpen(row.id, profile)}>
                  {row.workers.length
                    ? row.workers.map((worker) => (
                        <View key={worker.id} style={styles.worker}>
                          <View style={styles.workerDot} />
                          <Text style={styles.workerText} numberOfLines={1}>
                            {worker.task}
                          </Text>
                          <Text style={styles.workerStatus}>{worker.status}</Text>
                        </View>
                      ))
                    : null}
                </ActivityLine>
              ))
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>{t.activity.emptyTitle}</Text>
                <Text style={styles.emptyBody}>{t.activity.emptyBody}</Text>
              </View>
            )}

            <Text style={[styles.sectionTitle, styles.earlierTitle]}>{t.activity.earlier}</Text>
            {model.earlier.length ? (
              model.earlier.map((row) => (
                <ActivityLine key={row.id} row={row} onPress={() => props.onOpen(row.id, profile)}>
                  <Text style={styles.doneWord}>
                    {t.activity.doneWord}
                    {row.durationSeconds !== null ? ` · ${formatElapsed(row.durationSeconds)}` : ''}
                  </Text>
                </ActivityLine>
              ))
            ) : (
              <Text style={styles.emptyBody}>—</Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ActivityLine(props: {
  row: { id: string; title: string; doing: string; elapsedSeconds: number | null; workers: unknown[] };
  onPress: () => void;
  children?: React.ReactNode;
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { row } = props;
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="button"
      accessibilityLabel={`${row.title} — ${row.doing}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowHead}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {row.title}
        </Text>
        <Text style={styles.rowElapsed}>{formatElapsed(row.elapsedSeconds)}</Text>
      </View>
      <Text style={styles.rowDoing} numberOfLines={1}>
        {row.doing}
      </Text>
      {props.children}
    </Pressable>
  );
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  backdropPress: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '85%', backgroundColor: colors.panel, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  head: { flexDirection: 'row', alignItems: 'center', padding: space.md },
  title: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', flex: 1 },
  body: { paddingHorizontal: space.md },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  sectionTitle: { color: colors.faint, fontSize: scalePx(scale, font.small), letterSpacing: 1 },
  earlierTitle: { marginTop: space.lg },
  countBadge: { backgroundColor: colors.panelAlt, borderRadius: radius.pill, paddingHorizontal: 6 },
  countText: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  row: { paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowTitle: { color: colors.text, fontSize: scalePx(scale, font.body), flex: 1 },
  rowElapsed: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  rowDoing: { color: colors.muted, fontSize: scalePx(scale, font.small), marginTop: 2 },
  doneWord: { color: colors.green, fontSize: scalePx(scale, font.small), marginTop: 2 },
  worker: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs, paddingLeft: space.md },
  workerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.amber },
  workerText: { color: colors.muted, fontSize: scalePx(scale, font.small), flexShrink: 1, flex: 1 },
  workerStatus: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  empty: { paddingVertical: space.md },
  emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.small), marginTop: 2 },
  notice: { color: colors.amber, fontSize: scalePx(scale, font.small), paddingHorizontal: space.md },
  pressed: { opacity: 0.7 },
});
