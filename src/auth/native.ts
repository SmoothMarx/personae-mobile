/**
 * The two native-auth HTTP calls (RFC 8252), shaped from the live gateway:
 *
 *   POST {base}/auth/native/token    {"code","code_verifier"} -> access + rotating refresh
 *   POST {base}/auth/native/refresh  handled by `session.ts`
 *
 * Codes are single-use, so a retry after a 400 is never attempted: it would only spend an oracle. No
 * token, code or verifier is ever logged here.
 */

import { ApiError, httpError } from '../api/errors';
import { t } from '../i18n';
import { checkBaseUrl, joinUrl } from '../settings';
import { makeVerifier } from './pkce';
import { sessionTailFromPayload, type SessionTail } from './session';

export type ExchangeInput = {
  baseUrl: string;
  code: string;
  verifier: string;
  fetchImpl: typeof fetch;
};

export type ExchangeResult = {
  accessToken: string;
  tail: SessionTail;
};

/** A fresh, URL-safe state value for the authorize request (the same CSPRNG as the verifier). */
export function loginUrlState(): string {
  return makeVerifier();
}

/** POST `/auth/native/token` — returns the access token and the session tail to store. */
export async function exchangeCode(input: ExchangeInput): Promise<ExchangeResult> {
  const checked = checkBaseUrl(input.baseUrl);
  if (!checked.ok) {
    throw new ApiError(
      checked.reason === 'empty' ? t.errors.noBaseUrl : t.errors.badBaseUrl(input.baseUrl),
      { kind: 'config' },
    );
  }

  let response: Response;
  try {
    response = await input.fetchImpl(joinUrl(checked.value, '/auth/native/token'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: input.code, code_verifier: input.verifier }),
    });
  } catch (error) {
    throw new ApiError(t.errors.network((error as Error)?.message || 'fetch failed'), {
      kind: 'network',
      detail: (error as Error)?.message,
    });
  }

  const raw = await response.text().catch(() => '');
  let body: unknown = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
  }

  if (response.status === 400) {
    throw new ApiError(t.errors.authInvalidCode, {
      kind: 'invalid_code',
      status: 400,
      code: 'invalid_code',
      detail: t.errors.authInvalidCode,
    });
  }
  if (!response.ok) throw httpError(response.status, body);

  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const accessToken = typeof payload.access_token === 'string' ? payload.access_token : '';
  const tail = sessionTailFromPayload(payload);
  if (!accessToken || !tail) {
    throw new ApiError(t.errors.badJson, { kind: 'parse', status: response.status });
  }
  return { accessToken, tail };
}
