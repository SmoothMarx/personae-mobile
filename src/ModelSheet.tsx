/**
 * 0.21.0 T2 — THE SESSION SHEET (formerly "Model & reasoning").
 *
 * The wire:
 *   PATCH /api/sessions/{id}               -> the stored title (F4's read-back; `backend.rename`)
 *   model.options {session_id?}            -> providers / model / provider
 *                                            (contracts/config_free_tier_control.py:449-573)
 *   config.set {key:'model', value:'p/m'}  -> the SERVER's answer (methods_config_set.py:504-520)
 *   config.set {key:'reasoning', value, session_id, scope} -> the server's answer (:323-351)
 *   config.get {key:'reasoning'}           -> {value, display} (methods_config.py:205-233)
 *
 * Pedro, 2026-11-11: *"clicking on the title opens the current modal, but each section should be
 * collapsed. The first section in that modal should be to rename the session as well."* So the title's
 * sheet is now about the SESSION and every section starts SHUT. Rename is first, then the three blocks
 * 0.16.0 already had — Model, Reasoning effort, and Other / custom — so nothing was lost: every
 * control that used to be one scroll away is one tap + one expand away.
 *
 * The rules that survive from 0.16.0, unchanged on purpose:
 *
 *  1. Nothing is painted optimistically. A pick writes, then the sheet shows what `config.set`
 *     ANSWERED — including `warning` / `confirm_required` when the server sends one. A picker that
 *     moves its own tick first is a picker that can lie about the agent's model. The rename follows the
 *     same rule: the header repaints from the string the PATCH answered, never from the tap.
 *  2. The effort ladder is the eight canonical levels, and a level the model does not declare is
 *     CLAMPED to the nearest weaker one (`src/logic/models.ts`). `ultra` is flagged Hermes-internal:
 *     no provider wire accepts it, and hiding it would make the list disagree with `/reasoning`.
 *  3. The free-text model field survives as "Other / custom": teams pin odd slugs, and a picker that
 *     cannot express them is a regression from today's text input.
 *
 * The collapse rule is NOT held here as four booleans: `src/logic/sessionSheet.ts` owns the section
 * order and the one-open-at-a-time reducer, and `src/SheetSection.tsx` is the disclosure. This file
 * only draws.
 *
 * FAST MODE IS ABSENT ON PURPOSE: no wire was found for it in this build, and a dead toggle is worse
 * than no toggle.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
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
  clampEffort,
  declaredEfforts,
  EFFORT_LADDER,
  isInternalEffort,
  modelValue,
  type ModelOptions,
} from './logic/models';
import {
  closedSections,
  renameDecision,
  sectionOpen,
  toggleSection,
  type SessionSheetState,
} from './logic/sessionSheet';
import { SheetSection } from './SheetSection';
import { colors, font, radius, space } from './theme';
import { scalePx, type TextScaleStep } from './textScale';
import { useTextScale } from './SettingsContext';

export type ModelSheetProps = {
  visible: boolean;
  sessionId: string;
  profile?: string;
  /**
   * 0.21.0 T2 — the text the Rename section starts with: the session's title as the header shows it,
   * and `''` for a session that has none yet (a blank field, never the id pre-filled as if it were a
   * name the user chose).
   */
  title?: string;
  backend: Backend;
  onClose: () => void;
  /** A rename the SERVER accepted, so the header repaints without leaving the screen. */
  onRenamed?: (title: string) => void;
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
  const [provider, setProvider] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  /** 0.21.0 T2 — the ONE open section. Shut on open, one at a time, `null` when all are shut. */
  const [open, setOpen] = useState<SessionSheetState>(closedSections);
  /** What the Rename field holds — a draft of the title, not the title. */
  const [draftTitle, setDraftTitle] = useState('');
  /** The refusal the reader can see: an empty title is never silently ignored. */
  const [renameRefused, setRenameRefused] = useState(false);

  /**
   * 0.21.1 — THE TITLE OPENS AS A VALUE, NOT AS A FIELD.
   *
   * Pedro: *"when opening the modal, the title should not be collapsed, it should look hardcoded, but if
   * the user presses it, the system keyboard appears, the modal goes up so it's not hidden behind the
   * keyboard, and the 'rename' button appears."* So there are two states on purpose: `idle` draws the
   * title as plain text (no box, no border — a value you read), and pressing it swaps in the field and
   * the Rename button. The field never exists before the press, which is what keeps the sheet calm on
   * open and stops the keyboard from ambushing anyone who only wanted to change the model.
   */
  const [renaming, setRenaming] = useState(false);
  const renameField = useRef<TextInput>(null);
  const [savingTitle, setSavingTitle] = useState(false);

  const currentTitle = props.title ?? '';

  useEffect(() => {
    if (!visible) return undefined;
    let alive = true;
    setLoading(true);
    setFailed(false);
    setServerSays(null);
    // 0.21.0 T2 — every open starts COLLAPSED, and the field starts from the title on screen.
    setOpen(closedSections());
    setDraftTitle(currentTitle);
    setRenameRefused(false);
    setRenaming(false);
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
    // `currentTitle` is deliberately NOT a dependency: the effect runs when the sheet OPENS, and a
    // rename re-render must not overwrite the field the reader is typing in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /**
   * 0.21.0 T2 — THE RENAME. Same path the roster's `Session ▸ Rename…` uses (`backend.rename` →
   * `PATCH /api/sessions/{id}`), never a second one: the header on this screen and the roster row are
   * two readers of one stored title.
   *
   * The decision (refuse a blank, skip an unchanged title, otherwise write the trimmed text) is made by
   * `renameDecision`; this callback only carries it out and reports what the SERVER answered.
   */
  const saveTitle = useCallback(async () => {
    const decision = renameDecision(draftTitle, currentTitle);
    if (decision.kind === 'refuse') {
      setRenameRefused(true);
      return;
    }
    setRenameRefused(false);
    if (decision.kind === 'noop') return;
    setSavingTitle(true);
    try {
      const answer = await backend.rename(sessionId, decision.title, props.profile ?? '');
      const reported = (answer || '').trim() || decision.title;
      setDraftTitle(reported);
      setServerSays(t.models.saved(reported));
      props.onRenamed?.(reported);
      // Back to a value: the sheet shows the new title the way it showed the old one.
      setRenaming(false);
    } catch (error) {
      setServerSays(String((error as Error)?.message ?? ''));
    } finally {
      setSavingTitle(false);
    }
  }, [backend, currentTitle, draftTitle, props, sessionId]);

  const toggle = useCallback((key: Parameters<typeof toggleSection>[1]) => {
    setOpen((state) => toggleSection(state, key));
  }, []);

  /**
   * 0.21.1 — pressing the title starts the rename.
   *
   * The focus is DEFERRED: `autoFocus` inside a Modal on Android does not raise the IME (0.14.5 measured
   * it — the field simply sits there until it is tapped a second time), because the dialog's own window
   * has not taken input focus yet when the child mounts. 250 ms is the same margin the roster's prompt
   * sheet uses.
   */
  const beginRename = useCallback(() => {
    setDraftTitle(currentTitle);
    setRenameRefused(false);
    setRenaming(true);
    setTimeout(() => renameField.current?.focus(), 250);
  }, [currentTitle]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropPress} onPress={props.onClose} accessibilityLabel={t.common.close} />
        {/* 0.21.1 — "the modal goes up so it's not hidden behind the keyboard". A `Keyboard` listener
            cannot do this inside a Modal: the IME is attached to the dialog's OWN window, so the app's
            events never fire (measured in 0.14.5). KeyboardAvoidingView is the documented answer, and it
            needs the translucent flags above to measure the right area. */}
        <KeyboardAvoidingView behavior="padding" style={styles.lift}>
          <View style={[styles.sheet, { paddingBottom: space.md + (insets.bottom ?? 0) }]}>
            <View style={styles.head}>
            <Text style={styles.title}>{t.sessionSheet.title}</Text>
            <Pressable onPress={props.onClose} accessibilityRole="button" accessibilityLabel={t.common.close} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {/* ── 1. THE TITLE — first, always open, drawn as a VALUE ────────────────────── */}
            {renaming ? (
              <View style={styles.renameRow}>
                <TextInput
                  ref={renameField}
                  value={draftTitle}
                  onChangeText={(value) => {
                    setDraftTitle(value);
                    if (renameRefused && value.trim()) setRenameRefused(false);
                  }}
                  placeholder={t.sessionSheet.renamePlaceholder}
                  placeholderTextColor={colors.faint}
                  style={styles.renameInput}
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => void saveTitle()}
                  accessibilityLabel={t.sessionSheet.renameSection}
                />
                <Pressable
                  onPress={() => void saveTitle()}
                  disabled={savingTitle}
                  accessibilityRole="button"
                  accessibilityLabel={t.sessionSheet.rename}
                  style={({ pressed }) => [styles.saveButton, (pressed || savingTitle) && styles.pressed]}
                >
                  <Text style={styles.saveText}>{t.sessionSheet.rename}</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                onPress={beginRename}
                accessibilityRole="button"
                accessibilityLabel={t.sessionSheet.renameSection}
                style={({ pressed }) => [styles.titleValue, pressed && styles.pressed]}
              >
                <Text style={styles.titleValueText} numberOfLines={2}>
                  {currentTitle.trim() || t.sessionSheet.untitled}
                </Text>
              </Pressable>
            )}
            {/* The refusal is VISIBLE: a Save that does nothing reads as a broken button. */}
            {renaming && renameRefused ? (
              <Text style={styles.refusal}>{t.sessionSheet.emptyTitle}</Text>
            ) : null}

            {/* ── 2. MODEL ──────────────────────────────────────────────────────────────── */}
            <SheetSection
              title={t.models.modelSection}
              badge={options?.model || undefined}
              open={sectionOpen(open, 'model')}
              onToggle={() => toggle('model')}
            >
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
            </SheetSection>

            {/* ── 3. REASONING EFFORT ───────────────────────────────────────────────────── */}
            <SheetSection
              title={t.models.effortSection}
              badge={effort || undefined}
              open={sectionOpen(open, 'effort')}
              onToggle={() => toggle('effort')}
            >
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
            </SheetSection>

            {/* ── 4. OTHER / CUSTOM ─────────────────────────────────────────────────────── */}
            <SheetSection
              title={t.models.otherRow}
              open={sectionOpen(open, 'custom')}
              onToggle={() => toggle('custom')}
            >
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
                  accessibilityLabel={t.models.otherRow}
                  onSubmitEditing={() => {
                    const value = custom.trim();
                    if (value) void write('model', value).then(() => props.onSaved?.({ model: value }));
                  }}
                />
                <Text style={styles.muted}>{t.models.otherHelp}</Text>
              </View>
            </SheetSection>
          </ScrollView>

          {serverSays ? <Text style={styles.notice}>{serverSays}</Text> : null}
          </View>
        </KeyboardAvoidingView>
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
  lift: { justifyContent: 'flex-end' },
  /**
   * 0.21.1 — "it should look hardcoded": no box, no border, no caret. The title is drawn the way a
   * heading is drawn, and only becomes a field when it is pressed.
   */
  titleValue: { paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  titleValueText: { color: colors.text, fontSize: scalePx(scale, font.body), fontWeight: '600' },
  renameRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  renameInput: {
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
  saveButton: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    minHeight: 38,
    justifyContent: 'center',
  },
  saveText: { color: colors.accent, fontSize: scalePx(scale, font.small), fontWeight: '700' },
  refusal: { color: colors.red, fontSize: scalePx(scale, font.small), paddingTop: space.xs },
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
