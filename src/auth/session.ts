/**
 * The native session's tail: the rotating refresh token plus the non-secret identity fields.
 *
 * `settings.apiKey` stays the bearer — it is now the 12-hour ACCESS token. This module owns the one
 * extra secure-store entry, `personae.session`, and the single-flight refresh that turns a lapsed
 * access token back into a live one. Nothing here writes `settings.apiKey`; the caller does that
 * through `saveSettings`, which keeps the credential model exactly where 0.24.0 wants it.
 *
 * Refresh is SINGLE-FLIGHT by construction: the gateway rotates the refresh token on every use, so two
 * concurrent POSTs would spend the same token twice and one of them would sign the phone out. Every
 * concurrent caller awaits the same in-flight promise.
 */

import { ApiError, httpError } from '../api/errors';
import { t } from '../i18n';
import { checkBaseUrl, joinUrl, type Settings } from '../settings';
import { loadSettings, saveSettings } from '../settingsStore';
import { storeDelete, storeGet, storeSet } from '../storage';

export const SESSION_STORE_KEY = 'personae.session';
export const REFRESH_WINDOW_MS = 120_000;
/** Contract TTL for a live access token; only used when a server omits `expires_at`. */
export const ACCESS_TTL_MS = 12 * 60 * 60 * 1000;

export type SessionTail = {
  refresh: string;
  expiresAt: number;
  provider: string;
  userId: string;
};

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** `expires_at` is seconds on the live gateway; tolerate milliseconds and ISO strings too. */
export function expiresAtFrom(value: unknown, fallback = Date.now() + ACCESS_TTL_MS): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.round(numeric < 1e12 ? numeric * 1000 : numeric);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/**
 * Build the tail from a `/auth/native/token` or `/auth/native/refresh` payload.
 *
 * The refresh token ROTATES: the new payload's value always wins, and an absent one falls back to the
 * previous tail only for a malformed server response (never as a way to reuse a spent token).
 */
export function sessionTailFromPayload(
  payload: Record<string, unknown>,
  previous?: SessionTail,
): SessionTail | null {
  const refresh = text(payload.refresh_token) || previous?.refresh || '';
  if (!refresh) return null;
  return {
    refresh,
    expiresAt: expiresAtFrom(payload.expires_at),
    provider: text(payload.provider) || previous?.provider || 'basic',
    userId: text(payload.user_id) || previous?.userId || '',
  };
}

/** Corrupt or absent is `null`, never a throw: a bad blob must only mean "not signed in". */
export async function loadSessionTail(): Promise<SessionTail | null> {
  const blob = await storeGet(SESSION_STORE_KEY);
  if (!blob) return null;
  try {
    const value = JSON.parse(blob) as unknown;
    if (!value || typeof value !== 'object') return null;
    const row = value as Record<string, unknown>;
    const refresh = text(row.refresh);
    if (!refresh || typeof row.expiresAt !== 'number' || !Number.isFinite(row.expiresAt)) return null;
    return {
      refresh,
      expiresAt: row.expiresAt,
      provider: text(row.provider) || 'basic',
      userId: text(row.userId),
    };
  } catch {
    return null;
  }
}

export async function saveSessionTail(tail: SessionTail): Promise<void> {
  await storeSet(SESSION_STORE_KEY, JSON.stringify(tail));
}

export async function clearSessionTail(): Promise<void> {
  await storeDelete(SESSION_STORE_KEY);
}

/** The access token is close enough to its 12-hour end that a refresh should happen first. */
export function needsRefresh(tail: SessionTail | null, nowMs: number): boolean {
  if (!tail) return true;
  return tail.expiresAt - nowMs < REFRESH_WINDOW_MS;
}

/**
 * A 401 that means "the access token lapsed" (not "the key is wrong").
 *
 * The gated dashboard's /api/* refusal carries `reason: invalid_or_expired_session` and usually
 * `error: session_expired`. A bare 401 from an /api/* path is treated the same way, because that is
 * exactly what a token-gated route sends before the provider runs.
 */
export function isSessionExpiredResponse(status: number, body: unknown, path = ''): boolean {
  if (status !== 401) return false;
  const row = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  if (row?.reason === 'invalid_or_expired_session' || row?.error === 'session_expired') return true;
  if (path.startsWith('/api/')) {
    return body === null || body === undefined || (typeof body === 'object' && Object.keys(body as object).length === 0);
  }
  return false;
}

/** The one error the UI treats as "stop retrying and show the connect screen". */
export function signedOutError(detail?: string): ApiError {
  return new ApiError(t.errors.signedOut, {
    kind: 'signed-out',
    status: 401,
    code: 'signed_out',
    detail,
  });
}

/** Clear both halves of the session credential. The address and settings are untouched. */
export async function clearSessionCredential(settings: Settings): Promise<Settings> {
  const next = { ...settings, apiKey: '' };
  await saveSettings(next);
  await clearSessionTail();
  return next;
}

async function readBody(response: Response): Promise<unknown> {
  const body = await response.text().catch(() => '');
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

async function performRefresh(fetchImpl: typeof fetch): Promise<{ accessToken: string; tail: SessionTail } | null> {
  const tail = await loadSessionTail();
  if (!tail) return null;

  const settings = await loadSettings();
  const checked = checkBaseUrl(settings.baseUrl);
  if (!checked.ok) {
    throw new ApiError(
      checked.reason === 'empty' ? t.errors.noBaseUrl : t.errors.badBaseUrl(settings.baseUrl),
      { kind: 'config' },
    );
  }

  let response: Response;
  try {
    response = await fetchImpl(joinUrl(checked.value, '/auth/native/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refresh_token: tail.refresh, provider: tail.provider || 'basic' }),
    });
  } catch (error) {
    // Network failure: the tail is kept, because retrying later is exactly what the brief asks for.
    throw new ApiError(t.errors.network((error as Error)?.message || 'fetch failed'), {
      kind: 'network',
      detail: (error as Error)?.message,
    });
  }

  const body = await readBody(response);
  if (response.status === 401) {
    await clearSessionTail();
    return null;
  }
  if (!response.ok) {
    // 503 (provider unreachable) and every other failure keep the tail: clearing it would force a
    // password sign-in for a temporary outage.
    throw httpError(response.status, body);
  }

  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const accessToken = text(payload.access_token);
  const next = sessionTailFromPayload(payload, tail);
  if (!accessToken || !next) {
    throw new ApiError(t.errors.badJson, { kind: 'parse', status: response.status });
  }
  await saveSessionTail(next);
  return { accessToken, tail: next };
}

let inFlight: Promise<{ accessToken: string; tail: SessionTail } | null> | null = null;

/** Test seam: forget an in-flight promise (the production lifecycle clears it on settle anyway). */
export function __resetRefreshFlight(): void {
  inFlight = null;
}

/**
 * Refresh ONCE for all concurrent callers. Success saves the rotated tail; 401 clears it and answers
 * `null`; 503/network keeps it and rethrows.
 */
export function refreshOnce(fetchImpl: typeof fetch): Promise<{ accessToken: string; tail: SessionTail } | null> {
  if (inFlight) return inFlight;
  inFlight = performRefresh(fetchImpl).finally(() => {
    // `.finally` runs before the promise settles to a caller, so a new flight can only start after
    // this line; there is no later flight to clobber.
    inFlight = null;
  });
  return inFlight;
}
