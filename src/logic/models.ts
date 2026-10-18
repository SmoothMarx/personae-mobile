/**
 * 0.16.0 W4 — models and reasoning effort (pure: no React Native, no network).
 *
 * Wire:
 *
 *   model.options {session_id?, profile?} -> {providers:[{slug,name,models,is_current,…}], model, provider}
 *                                        tui_gateway/contracts/config_free_tier_control.py:449-573
 *   config.get {key:"reasoning", session_id?} -> {value:"medium", display:"show"}
 *                                        tui_gateway/methods_config.py:205-233
 *   config.set {key:"model", value:"provider/model"} / {key:"reasoning", value:<level>, session_id?,
 *               scope?}                 tui_gateway/methods_config_set.py:504-520, 323-351
 *
 * The effort ladder is `agent/reasoning_effort.py:25`:
 *   none, minimal, low, medium, high, xhigh, max, ultra
 * `ultra` is Hermes-internal — no provider wire accepts it, every declared set stops at `max` — so the
 * sheet flags it rather than hiding it, and a level the model does not declare is clamped to the
 * nearest WEAKER level (`clamp_effort`, :~120), never silently to the strongest.
 */

export const EFFORT_LADDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;

export type EffortLevel = (typeof EFFORT_LADDER)[number];

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LADDER as readonly string[]).includes(value);
}

/** Hermes-internal: no wire accepts it; the sheet labels it instead of letting it look like a wire level. */
export function isInternalEffort(level: string): boolean {
  return level === 'ultra';
}

/**
 * Clamp one level to a declared set.
 *
 * `agent/reasoning_effort.py::clamp_effort`: verbatim when supported, else the nearest WEAKER level,
 * and only when nothing weaker exists the weakest supported. `ultra` is never returned by a clamp to a
 * provider's set — the ladder's own order means the search walks down from it, so a set ending at
 * `max` gets `max` rather than a silent promotion.
 */
export function clampEffort(level: string, supported: string[] | null | undefined): string {
  const declared: string[] = (supported ?? []).filter((item) => isEffortLevel(item));
  if (!declared.length) return isEffortLevel(level) ? level : 'medium';
  if (declared.includes(level)) return level;
  const index = EFFORT_LADDER.indexOf(level as EffortLevel);
  if (index < 0) {
    // Unknown level: the weakest declared is the honest answer — never the strongest.
    return declared.reduce((weakest, next) =>
      EFFORT_LADDER.indexOf(next as EffortLevel) < EFFORT_LADDER.indexOf(weakest as EffortLevel) ? next : weakest,
    );
  }
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = EFFORT_LADDER[cursor];
    if (declared.includes(candidate)) return candidate;
  }
  return declared.reduce((weakest, next) =>
    EFFORT_LADDER.indexOf(next as EffortLevel) < EFFORT_LADDER.indexOf(weakest as EffortLevel) ? next : weakest,
  );
}

/** One provider row, as the picker paints it. */
export type ProviderRow = {
  slug: string;
  name: string;
  models: string[];
  current: boolean;
  /** `model.options` carries capabilities per model; a declared effort list lives there when present. */
  efforts: Record<string, string[]>;
};

export type ModelOptions = {
  providers: ProviderRow[];
  model: string;
  provider: string;
};

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Normalise `model.options`.
 *
 * `capabilities[model]` is an open dict on the wire; a `reasoning_efforts` (or `efforts`) array, when
 * a provider publishes one, is the model's declared set. When nothing is declared the ladder is shown
 * whole — clamping needs a set, and inventing one would be the "painting a field the wire lacks" bug.
 */
export function normaliseModelOptions(raw: unknown): ModelOptions {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rows = Array.isArray(body.providers) ? body.providers : [];
  const providers: ProviderRow[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const slug = String(entry.slug ?? '').trim();
    if (!slug) continue;
    const efforts: Record<string, string[]> = {};
    const caps = entry.capabilities && typeof entry.capabilities === 'object' ? (entry.capabilities as Record<string, unknown>) : {};
    for (const [model, value] of Object.entries(caps)) {
      const cap = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const declared = strings(cap.reasoning_efforts).length ? strings(cap.reasoning_efforts) : strings(cap.efforts);
      if (declared.length) efforts[model] = declared.filter(isEffortLevel);
    }
    providers.push({
      slug,
      name: String(entry.name ?? slug),
      models: strings(entry.models),
      current: entry.is_current === true,
      efforts,
    });
  }
  return {
    providers,
    model: String(body.model ?? ''),
    provider: String(body.provider ?? ''),
  };
}

/** The effort set a model declares, or `null` when the wire declares none. */
export function declaredEfforts(options: ModelOptions, model: string): string[] | null {
  for (const provider of options.providers) {
    const declared = provider.efforts[model];
    if (declared && declared.length) return declared;
  }
  return null;
}

/** `provider/model` when a provider is known, else the bare model — the string `config.set` takes. */
export function modelValue(model: string, provider: string): string {
  const name = String(model ?? '').trim();
  const slug = String(provider ?? '').trim();
  if (!name) return '';
  if (!slug || name.startsWith(`${slug}/`)) return name;
  return `${slug}/${name}`;
}

/**
 * The thread header's subtitle: `model · effort`, and the model ALONE when effort is unset.
 *
 * Never a placeholder for the missing half: `· ` with nothing after it reads as a value and is not one.
 */
export function subtitleOf(model: string, effort: string): string {
  const name = String(model ?? '').trim();
  const level = String(effort ?? '').trim();
  if (!name) return level;
  if (!level) return name;
  return `${name} · ${level}`;
}

/**
 * `config.get reasoning`'s `value`, or '' — the server always answers a level (its default is
 * `medium`), so an absent value means "this gateway does not serve the key", not "unset".
 */
export function effortOf(raw: unknown): string {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const value = body.value;
  if (typeof value !== 'string') return '';
  return isEffortLevel(value) ? value : value.trim();
}
