/**
 * 0.16.0 W1 — ONE card for both server→client requests.
 *
 * A `clarify` question and an `approval` are the same object with different bodies, so they share the
 * chrome: a title row (icon + "Hermes asks" / "Approval needed" + `n/m`), a scrollable body, and a
 * footer of verbs. The body is the only part that branches.
 *
 * Everything DECIDED lives in `src/logic/requests.ts` (encoding, clamping, the reducer). This file
 * paints and collects gestures — which is why the tests can assert the wire without rendering.
 *
 * Two deliberate absences:
 *   * no countdown / ETA / step counter — none of those fields exist on the wire, and the reference
 *     screenshot's `02:00` is not reproducible (`ApprovalRequestParams` has no deadline);
 *   * no "Approve" in a notification — an approval fired from a backgrounded app is a new state path
 *     (W5's fence).
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { t } from './i18n';
import {
  answeredCount,
  approvalActions,
  approvalResult,
  answersFor,
  cancelAllResult,
  clarifyResult,
  EMPTY_PICK,
  type ApprovalRequest,
  type ClarifyRequest,
  type PendingRequest,
  type QuestionPick,
} from './logic/requests';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace' });

/** The card's own height cap: it sits above the composer and must never cover it. */
export const CARD_BODY_MAX = 320;

export type RequestCardProps = {
  request: PendingRequest;
  /** Whole-set answer (clarify `{answers}`, approval `{choice, all}`). */
  onAnswer: (id: string, result: Record<string, unknown>) => void | Promise<void>;
  /** One locked question (`clarify.lock`) — the batch's early answers. */
  onLockQuestion?: (id: string, qid: string, answer: string | null) => void | Promise<void>;
  /** Cancel-all: a result with no `answers` key. */
  onCancelAll: (id: string) => void | Promise<void>;
};

export function RequestCard(props: RequestCardProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { request } = props;
  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      {request.kind === 'clarify' ? (
        <ClarifyBody request={request} onAnswer={props.onAnswer} onLockQuestion={props.onLockQuestion} onCancelAll={props.onCancelAll} />
      ) : (
        <ApprovalBody request={request} onAnswer={props.onAnswer} />
      )}
    </View>
  );
}

// ──────────────────────────────────────────────────────────────── clarify ──

function ClarifyBody(props: {
  request: ClarifyRequest;
  onAnswer: RequestCardProps['onAnswer'];
  onLockQuestion: RequestCardProps['onLockQuestion'];
  onCancelAll: RequestCardProps['onCancelAll'];
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { request } = props;
  const [picks, setPicks] = useState<Record<string, QuestionPick>>(() => {
    // A replayed request can already carry LOCKED answers (`params.answers`). They seed the form, so a
    // reconnect restores the ✓ state instead of asking the same question twice.
    const seed: Record<string, QuestionPick> = {};
    for (const question of request.questions) {
      const locked = request.answers[question.qid];
      if (typeof locked !== 'string') continue;
      seed[question.qid] = { selected: [locked], other: '' };
    }
    return seed;
  });
  const inputs = useRef<Record<string, TextInput | null>>({});
  const answered = answeredCount({ ...request, answers: { ...request.answers, ...lockedOnly(picks) } });

  const pickOf = (qid: string) => picks[qid] ?? EMPTY_PICK;

  const toggle = (qid: string, label: string, multi: boolean) => {
    setPicks((current) => {
      const pick = current[qid] ?? EMPTY_PICK;
      const has = pick.selected.includes(label);
      const selected = multi
        ? has
          ? pick.selected.filter((entry) => entry !== label)
          : [...pick.selected, label]
        : has
          ? []
          : [label];
      return { ...current, [qid]: { ...pick, selected } };
    });
  };

  const setOther = (qid: string, value: string) => {
    setPicks((current) => ({ ...current, [qid]: { ...(current[qid] ?? EMPTY_PICK), other: value } }));
  };

  const focusOther = (qid: string) => {
    inputs.current[qid]?.focus();
  };

  return (
    <View>
      <View style={styles.head}>
        <Ionicons name="help-circle-outline" size={18} color={colors.accent} />
        <Text style={styles.title}>{t.requests.clarifyTitle}</Text>
        <Text style={styles.badgeCount}>{t.requests.batch(answered, request.questions.length)}</Text>
      </View>

      <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {request.questions.map((question) => {
          const pick = pickOf(question.qid);
          return (
            <View key={question.qid} style={styles.question}>
              <Text style={styles.questionText}>{question.question}</Text>
              {(question.choices ?? []).map((choice) => {
                const active = pick.selected.includes(choice.label);
                return (
                  <Pressable
                    key={choice.label}
                    onPress={() => {
                      const next = question.multiSelect
                        ? active
                          ? pick.selected.filter((entry) => entry !== choice.label)
                          : [...pick.selected, choice.label]
                        : active
                          ? []
                          : [choice.label];
                      toggle(question.qid, choice.label, question.multiSelect);
                      /**
                       * A SINGLE-select tap locks immediately (`clarify.lock`), because that is what
                       * the server means by an early lock — and it stays EDITABLE until the last
                       * question locks. A multi-select tap does NOT lock: a lock is one JSON array, so
                       * locking on every tap would report a partial set as an answer. The footer's
                       * whole-set answer is the only place a multi question is settled.
                       */
                      if (!question.multiSelect) {
                        void props.onLockQuestion?.(request.id, question.qid, next[0] ?? null);
                      }
                    }}
                    accessibilityRole={question.multiSelect ? 'checkbox' : 'radio'}
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={choice.description ? `${choice.label}. ${choice.description}` : choice.label}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={
                        question.multiSelect
                          ? active
                            ? 'checkbox'
                            : 'square-outline'
                          : active
                            ? 'radio-button-on'
                            : 'radio-button-off'
                      }
                      size={18}
                      color={active ? colors.accent : colors.faint}
                    />
                    <View style={styles.rowText}>
                      <View style={styles.rowLabelLine}>
                        <Text style={styles.rowLabel}>{choice.label}</Text>
                        {choice.recommended ? (
                          <View style={styles.recommended}>
                            <Text style={styles.recommendedText}>{t.requests.recommended}</Text>
                          </View>
                        ) : null}
                      </View>
                      {choice.description ? <Text style={styles.rowDescription}>{choice.description}</Text> : null}
                    </View>
                  </Pressable>
                );
              })}
              {/*
                The "Other" row is ALWAYS last, and tapping it focuses THIS question's input — the
                promised free-text escape hatch, even when choices exist (clarify_tool's own schema
                says the UI always appends it).
              */}
              <Pressable
                onPress={() => focusOther(question.qid)}
                accessibilityRole="button"
                accessibilityLabel={t.requests.other}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <Ionicons name="create-outline" size={16} color={pick.other ? colors.accent : colors.faint} />
                <Text style={[styles.rowLabel, styles.otherLabel]}>{t.requests.other}</Text>
              </Pressable>
              <TextInput
                ref={(node) => {
                  inputs.current[question.qid] = node;
                }}
                value={pick.other}
                onChangeText={(value) => setOther(question.qid, value)}
                placeholder={t.requests.otherPlaceholder}
                placeholderTextColor={colors.faint}
                style={styles.otherInput}
                multiline
                accessibilityLabel={t.requests.other}
                testID={`request-other-${question.qid}`}
              />
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          onPress={() => void props.onCancelAll(request.id)}
          accessibilityRole="button"
          accessibilityLabel={t.requests.skip}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>{t.requests.skip}</Text>
        </Pressable>
        <Pressable
          onPress={() => void props.onAnswer(request.id, clarifyResult(answersFor(request.questions, picks)))}
          accessibilityRole="button"
          accessibilityLabel={t.requests.answer}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>{t.requests.answer}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The picks that count as an answer for the `n/m` counter (a typed "Other" is an answer too). */
function lockedOnly(picks: Record<string, QuestionPick>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [qid, pick] of Object.entries(picks)) {
    if (pick.selected.length || pick.other.trim()) out[qid] = pick.selected[0] ?? pick.other.trim();
  }
  return out;
}

// ─────────────────────────────────────────────────────────────── approval ──

function ApprovalBody(props: {
  request: ApprovalRequest;
  onAnswer: RequestCardProps['onAnswer'];
}): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { request } = props;
  const actions = useMemo(() => approvalActions(request), [request]);
  // The command is painted as a MONOSPACE block and the description as the risk line — the two fields
  // the payload actually carries. No countdown, because `ApprovalRequestParams` has no deadline field.
  return (
    <View>
      <View style={styles.head}>
        <Ionicons name="shield-half-outline" size={18} color={colors.amber} />
        <Text style={styles.title}>{t.requests.approvalTitle}</Text>
        {request.toolName ? <Text style={styles.badgeCount}>{request.toolName}</Text> : null}
      </View>
      <ScrollView style={styles.body} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {request.command ? (
          <View style={styles.commandBlock}>
            <Text style={styles.commandLabel}>{t.requests.command}</Text>
            <Text style={styles.commandText} selectable>
              {request.command}
            </Text>
          </View>
        ) : null}
        {request.description ? (
          <View style={styles.riskLine}>
            <Text style={styles.commandLabel}>{t.requests.risk}</Text>
            <Text style={styles.riskText}>{request.description}</Text>
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          onPress={() => void props.onAnswer(request.id, approvalResult(actions.deny))}
          accessibilityRole="button"
          accessibilityLabel={t.requests.deny}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>{t.requests.deny}</Text>
        </Pressable>
        {actions.session ? (
          <Pressable
            onPress={() => void props.onAnswer(request.id, approvalResult(actions.session!))}
            accessibilityRole="button"
            accessibilityLabel={t.requests.allowSession}
            style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>{t.requests.allowSession}</Text>
          </Pressable>
        ) : null}
        {actions.approve ? (
          <Pressable
            onPress={() => void props.onAnswer(request.id, approvalResult(actions.approve!))}
            accessibilityRole="button"
            accessibilityLabel={t.requests.approve}
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>{t.requests.approve}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

// ──────────────────────────────────────────────────────────────── styles ──

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  card: {
    marginHorizontal: space.md,
    marginBottom: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.panel,
    overflow: 'hidden',
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600', flex: 1 },
  badgeCount: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  body: { maxHeight: CARD_BODY_MAX, paddingHorizontal: space.md },
  question: { paddingTop: space.sm, paddingBottom: space.xs },
  questionText: { color: colors.text, fontSize: scalePx(scale, font.body), marginBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: space.sm },
  rowText: { flexShrink: 1, minWidth: 0 },
  rowLabelLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  rowLabel: { color: colors.text, fontSize: scalePx(scale, font.body) },
  rowDescription: { color: colors.muted, fontSize: scalePx(scale, font.small), marginTop: 2 },
  recommended: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  recommendedText: { color: colors.accent, fontSize: scalePx(scale, font.small - 1) },
  otherLabel: { color: colors.muted },
  otherInput: {
    color: colors.text,
    fontSize: scalePx(scale, font.body),
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    marginTop: space.xs,
    marginBottom: space.sm,
    minHeight: 38,
  },
  commandBlock: {
    marginTop: space.sm,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: space.sm,
  },
  commandLabel: { color: colors.faint, fontSize: scalePx(scale, font.small), marginBottom: 2 },
  commandText: { color: colors.text, fontFamily: MONO, fontSize: scalePx(scale, font.small + 1), lineHeight: scalePx(scale, 19) },
  riskLine: { marginTop: space.sm, marginBottom: space.sm },
  riskText: { color: colors.muted, fontSize: scalePx(scale, font.small + 1), lineHeight: scalePx(scale, 19) },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexWrap: 'wrap',
  },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  primaryText: { color: colors.accentText, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  secondary: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  secondaryText: { color: colors.muted, fontSize: scalePx(scale, font.body) },
  pressed: { opacity: 0.7 },
});
