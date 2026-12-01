/**
 * The loopback listener (RFC 8252 §7.3) — the JS side only.
 *
 * The gateway rejects a custom scheme and validates `redirect_uri` as `http://` + `127.0.0.1|::1` +
 * a port, so the native module `LoopbackAuth` owns an ephemeral localhost port and hands the code
 * back here. The Kotlin half lands separately (`BRIEF-0.24.0-loopback.md`); this wrapper is lazy and
 * optional, exactly like `src/native/tailscale.ts`, so an older binary degrades to a plain
 * "not available in this build" message instead of crashing or spinners that never stop.
 *
 * Method names are the module's public surface: `start()`, `wait()`, `close()`. The aliases below only
 * tolerate a differently-named native export from the companion brief; they do not change the contract.
 */

import { ApiError } from '../api/errors';
import { t } from '../i18n';

type LoopbackStart = string | { redirectUri?: unknown; uri?: unknown } | null;
type LoopbackCallback = { code?: unknown; state?: unknown } | null;

type RawLoopbackAuth = {
  start?: () => Promise<LoopbackStart>;
  startServer?: () => Promise<LoopbackStart>;
  wait?: () => Promise<LoopbackCallback>;
  waitForCallback?: () => Promise<LoopbackCallback>;
  close?: () => unknown;
  stop?: () => unknown;
};

export type LoopbackSession = {
  redirectUri: string;
  wait: Promise<{ code: string; state: string }>;
  close: () => void;
};

let cached: RawLoopbackAuth | null | undefined;

function loadModule(): RawLoopbackAuth | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    const mod = typeof core.requireOptionalNativeModule === 'function'
      ? core.requireOptionalNativeModule('LoopbackAuth')
      : null;
    cached = (mod as RawLoopbackAuth | null) ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

/** Test seam, mirroring `__resetStoreProbe` in src/storage.ts. */
export function __resetLoopbackProbe(): void {
  cached = undefined;
}

function unavailable(): ApiError {
  return new ApiError(t.errors.authUnavailable, { kind: 'unavailable' });
}

export function loopbackAvailable(): boolean {
  const mod = loadModule();
  return Boolean(mod && (typeof mod.start === 'function' || typeof mod.startServer === 'function'));
}

/**
 * Start the listener and return its redirect URI plus the callback promise. Missing module (an old
 * binary, Expo Go, the Node runner) is an `ApiError` with `kind: 'unavailable'`.
 */
export async function startLoopback(): Promise<LoopbackSession> {
  const mod = loadModule();
  const start = mod?.start ?? mod?.startServer;
  const waitCallback = mod?.wait ?? mod?.waitForCallback;
  if (!mod || typeof start !== 'function' || typeof waitCallback !== 'function') throw unavailable();

  let started: LoopbackStart;
  try {
    started = await start.call(mod);
  } catch {
    throw unavailable();
  }
  const redirectUri =
    typeof started === 'string'
      ? started
      : started && typeof started === 'object'
        ? typeof started.redirectUri === 'string'
          ? started.redirectUri
          : typeof started.uri === 'string'
            ? started.uri
            : ''
        : '';
  if (!redirectUri) throw unavailable();

  const closeModule = mod.close ?? mod.stop;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    try {
      void closeModule?.call(mod);
    } catch {
      /* the socket is already gone */
    }
  };

  const wait = (async () => {
    let raw: LoopbackCallback;
    try {
      raw = await waitCallback.call(mod);
    } catch {
      throw unavailable();
    }
    const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return {
      code: typeof row.code === 'string' ? row.code : '',
      state: typeof row.state === 'string' ? row.state : '',
    };
  })();

  return { redirectUri, wait, close };
}
