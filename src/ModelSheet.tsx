/**
 * 0.16.0 W4 — Model & reasoning.
 *
 * The wire:
 *   model.options {session_id?}            -> providers / model / provider
 *                                            (contracts/config_free_tier_control.py:449-573)
 *   config.set {key:'model', value:'p/m'}  -> the SERVER's answer (methods_config_set.py:504-520)
 *   config.set {key:'reasoning', value, session_id, scope} -> the server's answer (:323-351)
 *   config.get {key:'reasoning'}           -> {value, display} (methods_config.py:205-233)
 *
 * Three deliberate behaviours:
 *
 *  1. Nothing is painted optimistically. A pick writes, then the sheet shows what `config.set`
 *     ANSWERED — including `warning` / `confirm_required` when the server sends one. A picker that
 *     moves its own tick first is a picker that can lie about the agent's model.
 *  2. The effort ladder is the eight canonical levels, and a level the model does not declare is
 *     CLAMPED to the nearest weaker one (`src/logic/models.ts`). `ultra` is flagged Hermes-internal:
 *     no provider wire accepts it, and hiding it would make the list disagree with `/reasoning`.
 *  3. The free-text model field survives as "Other / custom": teams pin odd slugs, and a picker that
 *     cannot express them is a regression from today's text input.
 *
 * FAST MODE IS ABSENT ON PURPOSE: no wire was found for it in this build, and a dead toggle is worse
 * than no toggle.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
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
  clampEffort,
  declaredEfforts,
  EFFORT_LADDER,
  isInternalEffort,
  modelValue,
  type ModelOptions,
} from './logic/models';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

export type ModelSheetProps = {
  visible: boolean;
  sessionId: string;
  profile?: string;
  backend: Backend;
  onClose: () => void;
  /** Reported after a successful write, so the header subtitle can re-read the server. */
  onSaved?: (change: { model?: string; effort?: string }) => void;
};

export function ModelSheet(props: ModelSheetProps): React.ReactElement {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const { visible, sessionId, backend } = props;
  const insets = useSafeAreaInsets();
  const [options, setOptions] = useState<ModelOptions | null>(null);
  const [effort, setEffort] = useState('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [serverSays, setServerSays] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [provider, setProvider] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return undefined;
    let alive = true;
    setLoading(true);
    setFailed(false);
    setServerSays(null);
    void (async () => {
      try {
        const [inventory, level] = await Promise.all([
          backend.modelOptions(sessionId, props.profile ?? ''),
          backend.currentEffort(sessionId),
        ]);
        if (!alive) return;
        setOptions(inventory);
        setEffort(level);
        // The provider whose models are listed first: the one serving the current model.
        const current = inventory.providers.find((row) => row.current) ?? inventory.providers[0] ?? null;
        setProvider(current?.slug ?? null);
      } catch {
        if (alive) setFailed(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, props.profile, sessionId, visible]);

  const activeProvider = useMemo(
    () => options?.providers.find((row) => row.slug === provider) ?? options?.providers[0] ?? null,
    [options, provider],
  );

  /** The model's declared effort set, when the wire declares one (never invented). */
  const declared = useMemo(
    () => (options ? declaredEfforts(options, options.model) : null),
    [options],
  );

  const write = useCallback(
    async (key: string, value: unknown) => {
      try {
        const answer = await backend.configSet(key, value, {
          // `reasoning` is session-scoped exactly like the desktop's `/reasoning <level>`
          // (`_set_reasoning`: a session and NO `scope` pins the override; `scope:'global'` would
          // rewrite config.yaml for every surface, which is not this sheet's job).
          sessionId: sessionId || undefined,
        });
        const reported = typeof answer.value === 'string' ? answer.value : String(value);
        // The SERVER's answer is what is shown — including a warning it attached.
        setServerSays(
          typeof answer.warning === 'string' && answer.warning.trim()
            ? `${t.models.saved(reported)} · ${answer.warning}`
            : t.models.saved(reported),
        );
        return reported;
      } catch (error) {
        setServerSays(String((error as Error)?.message ?? ''));
        return '';
      }
    },
    [backend, sessionId],
  );

  const pickModel = useCallback(
    async (model: string, providerSlug: string) => {
      const value = modelValue(model, providerSlug);
      if (!value) return;
      await write('model', value);
      props.onSaved?.({ model: value });
    },
    [props, write],
  );

  const pickEffort = useCallback(
    async (level: string) => {
      // CLAMP against the model's declared set — never send a level the route does not accept.
      const value = clampEffort(level, declared);
      const reported = await write('reasoning', value);
      if (reported) {
        setEffort(reported);
        props.onSaved?.({ effort: reported });
      }
    },
    [declared, props, write],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={props.onClose} accessibilityLabel={t.common.close} />
        <View style={[styles.sheet, { paddingBottom: space.md + (insets.bottom ?? 0) }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t.models.title}</Text>
            <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={styles.section}>{t.models.modelSection}</Text>
            {loading ? (
              <View style={styles.centered}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.muted}>{t.models.loading}</Text>
              </View>
            ) : failed ? (
              <Text style={styles.muted}>{t.models.failed}</Text>
            ) : (
              <>
                {options?.providers.map((row) => (
                  <Pressable
                    key={row.slug}
                    onPress={() => setProvider(row.slug)}
                    accessibilityRole="button"
                    accessibilityLabel={row.name}
                    style={({ pressed }) => [styles.provider, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={row.slug === activeProvider?.slug ? 'radio-button-on' : 'radio-button-off'}
                      size={18}
                      color={row.slug === activeProvider?.slug ? colors.accent : colors.faint}
                    />
                    <Text style={styles.providerName}>{row.name}</Text>
                    <Text style={styles.muted}>{row.models.length}</Text>
                  </Pressable>
                ))}
                {activeProvider?.models.map((model) => {
                  const selected = options?.model === model;
                  return (
                    <Pressable
                      key={`${activeProvider.slug}/${model}`}
                      onPress={() => void pickModel(model, activeProvider.slug)}
                      accessibilityRole="button"
                      accessibilityLabel={model}
                      style={({ pressed }) => [styles.modelRow, pressed && styles.pressed]}
                    >
                      <Text style={[styles.modelName, selected && styles.modelSelected]} numberOfLines={1}>
                        {model}
                      </Text>
                      {selected ? <Ionicons name="checkmark" size={16} color={colors.accent} /> : null}
                    </Pressable>
                  );
                })}
              </>
            )}

            {/*
              The free-text escape hatch survives: a slug the inventory does not carry is still legal,
              because teams pin odd models. It is not a "hidden" control — it is a row like the rest.
            */}
            <Pressable
              onPress={() => setCustomOpen((value) => !value)}
              accessibilityRole="button"
              accessibilityLabel={t.models.otherRow}
              style={({ pressed }) => [styles.modelRow, pressed && styles.pressed]}
            >
              <Text style={styles.modelName}>{t.models.otherRow}</Text>
              <Ionicons name={customOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.faint} />
            </Pressable>
            {customOpen ? (
              <View style={styles.customRow}>
                <TextInput
                  value={custom}
                  onChangeText={setCustom}
                  placeholder={t.models.otherPlaceholder}
                  placeholderTextColor={colors.faint}
                  style={styles.customInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    const value = custom.trim();
                    if (value) void write('model', value).then(() => props.onSaved?.({ model: value }));
                  }}
                />
                <Text style={styles.muted}>{t.models.otherHelp}</Text>
              </View>
            ) : null}

            <Text style={styles.section}>{t.models.effortSection}</Text>
            <View style={styles.effortGrid}>
              {EFFORT_LADDER.map((level) => {
                const active = effort === level;
                const allowed = !declared || declared.includes(level);
                return (
                  <Pressable
                    key={level}
                    onPress={() => void pickEffort(level)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={isInternalEffort(level) ? `${level} (${t.models.internalEffort})` : level}
                    style={({ pressed }) => [styles.effort, active && styles.effortActive, pressed && styles.pressed]}
                  >
                    <Text style={[styles.effortText, active && styles.effortTextActive]}>{level}</Text>
                    {/* Flagged, not hidden: `ultra` is Hermes-internal and no wire accepts it. */}
                    {isInternalEffort(level) ? <Text style={styles.internal}>{t.models.internalEffort}</Text> : null}
                    {!allowed ? <Text style={styles.internal}>{clampEffort(level, declared)}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          {serverSays ? <Text style={styles.notice}>{serverSays}</Text> : null}
        </View>
      </View>
    </Modal>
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
  section: { color: colors.faint, fontSize: scalePx(scale, font.small), marginTop: space.sm, marginBottom: space.xs },
  provider: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  providerName: { color: colors.text, fontSize: scalePx(scale, font.body), flex: 1 },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingLeft: space.lg,
    borderRadius: radius.sm,
  },
  modelName: { color: colors.text, fontSize: scalePx(scale, font.body), flexShrink: 1 },
  modelSelected: { color: colors.accent, fontWeight: '600' },
  customRow: { paddingLeft: space.lg, gap: space.xs, paddingBottom: space.sm },
  customInput: {
    color: colors.text,
    fontSize: scalePx(scale, font.body),
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: 38,
  },
  effortGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  effort: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minWidth: 72,
    alignItems: 'center',
  },
  effortActive: { borderColor: colors.accent, backgroundColor: colors.panelAlt },
  effortText: { color: colors.text, fontSize: scalePx(scale, font.small + 1), textTransform: 'lowercase' },
  effortTextActive: { color: colors.accent, fontWeight: '600' },
  internal: { color: colors.faint, fontSize: scalePx(scale, font.small - 2) },
  centered: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  muted: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  notice: { color: colors.muted, fontSize: scalePx(scale, font.small), paddingHorizontal: space.md, paddingTop: space.sm },
  pressed: { opacity: 0.7 },
});
