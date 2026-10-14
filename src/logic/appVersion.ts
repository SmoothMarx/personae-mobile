/**
 * 0.14.1 W2 (§10.1 R-W2.1) — the SHAPE of "which version am I", pure and testable.
 *
 * The question itself has three callers and, before W2, three answers: the support-log header
 * (`app/settings.tsx`), the wizard's support bundle (`src/connect/Wizard.tsx`), and now the Settings
 * footer row. Three readers of one fact is how this repo got the bug its own comment records at
 * `settings.tsx:391` — *"the log said 0.5.0 for two releases while the app was 0.6.x"* — so the READ
 * lives in exactly one place (`appVersion()`, `src/logging.ts`) and this module holds only the PURE half:
 * turn an embedded config into a value, and turn that value into words.
 *
 * It imports nothing. That is deliberate: `src/logging.ts` is imported by `tests/run.ts`, and
 * `expo-constants` cannot even be parsed by the test runner (see the note on `appVersion()`), so anything
 * the suite must exercise has to be free of that dependency.
 *
 * The value comes from the APK's OWN `assets/app.config`, which Expo embeds at build time from
 * `app.json` — which is why §10.4 can prove the displayed number against the artifact three ways.
 * Nothing here uploads anything, reads the network, or invents a number: an absent field answers
 * `unknown`, and that is what the screen will show.
 */

/** What an absent field answers. Never a fabricated version — see the 0.5.0-vs-0.6.x comment above. */
export const UNKNOWN = 'unknown';

/** The app's own name, when the embedded config cannot say it. This is a name, not a version. */
export const DEFAULT_APP_NAME = 'Personae';

/** The detail the version row discloses; the screen resolves `label` through the string table. */
export type AppVersionDetailKey = 'versionName' | 'versionCode' | 'system' | 'connection';

export type AppVersionDetail = {
  key: AppVersionDetailKey;
  /** The `t.settings.*` key the row's label comes from. Data, so the suite can check the row offline. */
  label: `versionDetail${Capitalize<AppVersionDetailKey>}`;
  value: string;
};

export type AppVersion = {
  /** The app's name from the embedded config. */
  name: string;
  /** `expo.version` — the versionName the APK carries. */
  version: string;
  /** `expo.android.versionCode`, as a string (it is a number in the config). */
  versionCode: string;
  /** The OS this build is running on, and its version, as the platform reports them. */
  os: string;
  osVersion: string;
  /** The handset model, when the platform can name it. Empty is a legal answer. */
  device: string;
};

/** The embedded config's version fields — structurally, because this module must not import it. */
export type ExpoConfigLike =
  | { name?: unknown; version?: unknown; android?: { versionCode?: unknown } | null }
  | null
  | undefined;

/** What the platform can add: `Platform.OS`, `Platform.Version`, `Constants.deviceName`. */
export type RuntimeLike = { os?: unknown; osVersion?: unknown; device?: unknown } | null | undefined;

const text = (value: unknown, fallback: string): string => {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '';
  return raw.trim() || fallback;
};

/**
 * The pure read: an embedded config (and whatever the platform knows) → the app's version value.
 * Tolerant by construction — a missing config, a missing `android`, a numeric `versionCode`, a null
 * field: every one of them answers a string, and none of them throws, because this is called while
 * the screen paints and a version row may never take the screen down.
 */
export function versionFrom(config: ExpoConfigLike, runtime?: RuntimeLike): AppVersion {
  return {
    name: text(config?.name, DEFAULT_APP_NAME),
    version: text(config?.version, UNKNOWN),
    versionCode: text(config?.android?.versionCode, UNKNOWN),
    os: text(runtime?.os, UNKNOWN),
    osVersion: text(runtime?.osVersion, UNKNOWN),
    // An unnamed handset is empty rather than `unknown`: the System line then simply omits it.
    device: text(runtime?.device, ''),
  };
}

/**
 * §10.2 — the label the footer row shows: **name, version, versionCode in parentheses**
 * (`Personae 0.14.1 (18)`). Built here, from the reader's value, so the number is never a literal in
 * JSX and a release bump moves the row without anyone editing the screen.
 */
export function versionLabel(version: AppVersion): string {
  return `${version.name} ${version.version} (${version.versionCode})`;
}

/** The OS/device line: `android 36 · Pixel 8` (the model is dropped when the platform cannot name it). */
export function systemLine(version: AppVersion): string {
  const system = `${version.os} ${version.osVersion}`.trim();
  return version.device ? `${system} · ${version.device}` : system;
}

/** What the connection line says when this phone has no address stored at all. */
export const NO_CONNECTION = 'not set';

/**
 * The detail the row discloses, in the order §10.2 names them: versionName, versionCode, the
 * OS/device, and the active connection. `connection` is the address THIS DEVICE holds — a stored
 * setting, not a probe: the moment the user most wants to know what is installed is the moment the
 * connection is broken (§10.2 R-W2.3), so nothing here waits on a gateway.
 */
export function versionDetails(version: AppVersion, connection: string): AppVersionDetail[] {
  return [
    { key: 'versionName', label: 'versionDetailVersionName', value: version.version },
    { key: 'versionCode', label: 'versionDetailVersionCode', value: version.versionCode },
    { key: 'system', label: 'versionDetailSystem', value: systemLine(version) },
    { key: 'connection', label: 'versionDetailConnection', value: connection.trim() || NO_CONNECTION },
  ];
}
