/**
 * 0.45.0 — THE WORK PANEL: the Android rail's Execution / Artifacts / Routines tabs, as a sheet.
 *
 * Reference: Hermes Mobile (Android) enum `oh2` — Files, Changes, Terminal, Execution, Artifacts,
 * Routines ("CronJobs"), Bot Screen — with Execution → ChatExecutionDetails (goal, todos,
 * subagents, processes), Routines → `/api/cron/jobs`. This app has no goal/subagent feed of its own
 * yet and no artifacts endpoint, so those two tabs say so plainly; Routines lists the profile's
 * cron jobs.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Backend } from './api/backend';
import { t } from './i18n';
import { colors, radius, space } from './theme';
import { useTextScale } from './SettingsContext';
import { scalePx, type TextScaleStep } from './textScale';

export type PanelTab = 'execution' | 'artifacts' | 'routines';

const TABS: PanelTab[] = ['execution', 'artifacts', 'routines'];
const TAB_LABEL: Record<PanelTab, string> = { execution: 'Execution', artifacts: 'Artifacts', routines: 'Routines' };

type JobsState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; rows: { id: string; name: string; schedule: string; enabled: boolean }[] };

export function PanelSheet(props: {
  visible: boolean;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  backend: Backend;
  profile: string;
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const [jobs, setJobs] = useState<JobsState>({ kind: 'loading' });

  useEffect(() => {
    if (!props.visible || props.tab !== 'routines') return undefined;
    let alive = true;
    setJobs({ kind: 'loading' });
    void props.backend
      .cronJobs(props.profile || 'all')
      .then((rows) => {
        if (!alive) return;
        setJobs(rows === null ? { kind: 'error', message: 'unavailable' } : { kind: 'ready', rows });
      })
      .catch((error: unknown) => {
        if (alive) setJobs({ kind: 'error', message: String((error as { message?: string })?.message ?? error) });
      });
    return () => {
      alive = false;
    };
  }, [props.visible, props.tab, props.backend, props.profile]);

  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.tabs} accessibilityRole="tablist">
            {TABS.map((tab) => {
              const on = tab === props.tab;
              return (
                <Pressable
                  key={tab}
                  onPress={() => props.onTab(tab)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={[styles.tab, on && styles.tabOn]}
                >
                  <Text style={[styles.tabText, on && styles.tabTextOn]}>{TAB_LABEL[tab]}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close} hitSlop={8} style={styles.close}>
            <Text style={styles.closeText}>{t.common.close}</Text>
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          {props.tab === 'execution' ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No Execution Activity</Text>
              <Text style={styles.emptyBody}>Goals, tasks, subagents, and terminal processes will appear here.</Text>
            </View>
          ) : null}
          {props.tab === 'artifacts' ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No Artifacts</Text>
              <Text style={styles.emptyBody}>Files, changes and rendered outputs from this session will appear here.</Text>
            </View>
          ) : null}
          {props.tab === 'routines' ? (
            jobs.kind === 'loading' ? (
              <View style={styles.empty}>
                <ActivityIndicator color={colors.accent} />
              </View>
            ) : jobs.kind === 'error' ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>Routines unavailable</Text>
                <Text style={styles.emptyBody}>{jobs.message}</Text>
              </View>
            ) : !jobs.rows.length ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No routines</Text>
                <Text style={styles.emptyBody}>Scheduled jobs for this profile will appear here.</Text>
              </View>
            ) : (
              jobs.rows.map((job) => (
                <View key={job.id} style={styles.jobRow}>
                  <View style={styles.jobText}>
                    <Text style={styles.jobName} numberOfLines={1}>
                      {job.name}
                    </Text>
                    <Text style={styles.jobSchedule} numberOfLines={1}>
                      {job.schedule || 'No schedule'}
                    </Text>
                  </View>
                  <Text style={styles.jobState}>{job.enabled ? 'On' : 'Paused'}</Text>
                </View>
              ))
            )
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = (scale: TextScaleStep) => {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.panel,
    },
    tabs: { flex: 1, flexDirection: 'row', gap: space.xs },
    tab: { paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill },
    tabOn: { backgroundColor: colors.accent + '22' },
    tabText: { color: colors.muted, fontSize: scalePx(scale, 13), fontWeight: '700' },
    tabTextOn: { color: colors.accent },
    close: { paddingHorizontal: space.sm, paddingVertical: 6 },
    closeText: { color: colors.accent, fontSize: scalePx(scale, 13), fontWeight: '700' },
    body: { flex: 1 },
    bodyContent: { padding: space.md, gap: space.sm },
    empty: { alignItems: 'center', gap: space.sm, padding: space.xl },
    emptyTitle: { color: colors.text, fontSize: scalePx(scale, 15), fontWeight: '700' },
    emptyBody: { color: colors.muted, fontSize: scalePx(scale, 13), textAlign: 'center' },
    jobRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      padding: space.sm,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.panel,
    },
    jobText: { flex: 1, minWidth: 0 },
    jobName: { color: colors.text, fontSize: scalePx(scale, 14), fontWeight: '600' },
    jobSchedule: { color: colors.muted, fontSize: scalePx(scale, 12) },
    jobState: { color: colors.muted, fontSize: scalePx(scale, 12) },
  });
};
