/**
 * 0.44.0 — THE HARDWARE KEYBOARD'S ctrl+ENTER, as a JS subscription.
 *
 * The composer wants: hardware Return SEND a message, hardware ctrl+Return insert a NEWLINE, and
 * the on-screen keyboard's Return insert a newline (a touchscreen has no ctrl). RN's iOS TextInput
 * `onKeyPress`/`onSubmitEditing` carry no modifier flags (Fabric `KeyPressMetrics` is text +
 * eventCount only), so the ctrl half cannot be seen in JS: the local Expo module `KeyCommands` adds
 * a UIKeyCommand for ctrl+Return on the key window and posts `onKeyCombo` here.
 *
 * Loaded optionally (`requireOptionalNativeModule`) so the Node test runner and an older binary
 * degrade to a no-op instead of throwing.
 */

type KeyCommandsNative = {
  arm?: () => void;
  addListener?: (event: 'onKeyCombo', listener: (payload: unknown) => void) => { remove?: () => void } | void;
};

let cached: KeyCommandsNative | null | undefined;

function loadModule(): KeyCommandsNative | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    const mod = typeof core.requireOptionalNativeModule === 'function'
      ? core.requireOptionalNativeModule('KeyCommands')
      : null;
    cached = (mod as KeyCommandsNative | null) ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

/** Test seam, mirroring `__resetLoopbackProbe`. */
export function __resetKeyCommandsProbe(): void {
  cached = undefined;
}

/**
 * Subscribe to hardware ctrl+Enter. Arms the native key command on the way in. Returns the
 * unsubscribe (no-op when the module is absent).
 */
export function armCtrlEnter(onCombo: () => void): () => void {
  const mod = loadModule();
  if (!mod || typeof mod.addListener !== 'function') return () => undefined;
  try {
    mod.arm?.();
  } catch {
    /* an older binary from before `arm` existed still gets the listener */
  }
  const sub = mod.addListener('onKeyCombo', () => onCombo());
  return () => {
    try {
      (sub as { remove?: () => void } | null)?.remove?.();
    } catch {
      /* nothing left to drop */
    }
  };
}
