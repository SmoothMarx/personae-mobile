# BRIEF — 0.24.0: native sign-in for the dashboard surface

Status: implementing. Supersedes the pairing credential for `surface: 'dashboard'`.

## Why

The gateway's gated Webapp (port 9119) refuses every bearer token it did not itself hand to a
native sign-in (`hermes_cli/dashboard_auth/middleware.py::_serve_bearer` →
`webapp_sign_in.access_token_works_alone` → 401 `invalid_or_expired_session`, before any
provider runs). The `personae-mobile-auth` pairing plugin mints its own device tokens and never
records them, so every paired token is refused — measured: a fresh non-revoked device token from
the live store got 401 on `GET /api/profiles`; `grep -c device_session dashboard-auth.log*` → 0
in all four logs; 7 pairings since 29 Nov, all `last_seen_at: null`.

So the app must hold a token the gate issued. That is the standard RFC 8252 native-app flow,
already exercised daily by Hermes Desktop on this exact build (the records file gained a digest
today at 12:34 UTC).

## Server contract (verified on the live gateway, 2026-12-01)

```
GET  {base}/auth/native/authorize?code_challenge=<S256 b64url>&code_challenge_method=S256
                                 &redirect_uri=http://127.0.0.1:<port>/callback&state=<state>
     -> 302 to {base}/login (the only interactive provider is a password provider)
     -> after sign-in: 302 to  redirect_uri?code=<gateway code>&state=<state>
     redirect_uri is validated as http:// + 127.0.0.1|::1 + port  (routes.py:333-363);
     a custom scheme is rejected — hence the loopback listener.

POST {base}/auth/native/token        {"code": "...", "code_verifier": "..."}
     200 {"access_token","refresh_token","token_type":"Bearer","expires_at","provider","user_id"}
     400 invalid/expired code (single use, PKCE S256, no retry oracle)

POST {base}/auth/native/refresh      {"refresh_token": "...", "provider": "basic"}
     200 same payload (rotating: store the new refresh_token)
     401 {"error":"session_expired"}   -> re-login
     503 provider unreachable          -> retry later, do NOT clear the session
```

Any `/api/*` route answers 401 with `{"error":"session_expired"|"unauthenticated",
"reason":"invalid_or_expired_session"}` when the access token has lapsed. Access TTL 12 h,
refresh TTL 30 d, rotated on every refresh.

## Credential model (keep the blast radius small)

`settings.apiKey` **stays the bearer** — it becomes the 12-hour access token instead of a static
key. `requestHeaders()` (`src/api/client.ts:176`) and `dashboardHeaders()` (`src/api/dashboard.ts:275`)
need no signature change. Beside it, one new secure-store entry holds the session tail.

## Tasks

### 1. `src/auth/pkce.ts` (new, pure)

- `makeVerifier(): string` — 64 chars from 32 random bytes, alphabet `A-Za-z0-9-._~`.
  Randomness: `expo-crypto.getRandomBytesAsync(32)` (dependency already added to package.json).
- `challengeFor(verifier: string): Promise<string>` — base64url(sha256(verifier)), no padding,
  via `expo-crypto.digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier)`. `Buffer` does not
  exist on device: convert the hex digest to base64 with a small local encoder.
- `authorizeUrl(baseUrl, {challenge, state, redirectUri, provider?}): string` — exactly the URL
  above; `redirectUri` and `state` URL-encoded.

### 2. `src/auth/session.ts` (new)

- `type SessionTail = { refresh: string; expiresAt: number; provider: string; userId: string }`
- `loadSessionTail() / saveSessionTail() / clearSessionTail()` on secure-store key
  `personae.session` (JSON). Corrupt/absent → `null`, never throws.
- `needsRefresh(tail, nowMs)` → `expiresAt - now < 120_000`.
- `refreshOnce(fetchImpl): Promise<{accessToken, tail} | null>` — **single-flight**: concurrent
  callers share one in-flight POST to `/auth/native/refresh`; success saves the tail and returns
  the new access token (the caller writes it into `settings.apiKey` via `saveSettings`); 401
  clears the tail and returns `null`; 503/network keeps the tail and rethrows.

### 3. `src/auth/native.ts` (new)

- `exchangeCode({baseUrl, code, verifier, fetchImpl})` → POST `/auth/native/token`; returns
  `{accessToken, tail}`; typed failures `invalid_code` (400), `network`.
- `loginUrlState()` helper if useful for the wizard.
- Never log a token: extend the redaction patterns in `src/logging.ts` with `access_token`,
  `refresh_token`, `code_verifier`, `code=`.

### 4. `src/auth/loopback.ts` (new, thin, injectable)

- `startLoopback(): Promise<{redirectUri, wait: Promise<{code, state}>, close(): void}>` calling
  the native module `LoopbackAuth` from `modules/loopback-auth`. Missing module (old binary) →
  throws `{ kind: 'unavailable' }` and the wizard shows a plain message instead of a spinner.
- Tests drive the pure part only; the native module is device-verified.

### 5. Wizard — native sign-in becomes the primary action

`src/connect/Wizard.tsx`:

- New button "Entrar no dashboard" (i18n in `src/i18n.ts`, pt + en) that runs:
  `startLoopback()` → `makeVerifier()` → `challengeFor()` → `WebBrowser.openBrowserAsync(authorizeUrl(...))`
  → on the loopback result: `state` must equal the generated state (else abort) →
  `exchangeCode()` → `saveSettings({...settings, baseUrl, apiKey: accessToken, routes: [baseUrl]})`
  → `saveSessionTail(tail)` → verify with the existing `GET /api/profiles` probe → advance.
  `WebBrowser.dismissBrowser()` and `close()` in every exit path.
- Keep the existing QR/link ingest as-is (a `personae://connect` link still works for old
  servers); it is no longer the primary path for a 9119 address.
- Timeout: 180 s, then a typed message and the button returns to idle.

### 6. Refresh on 401 — one retry, never a loop

`src/api/client.ts` (`createApi().json`) and `src/api/dashboard.ts` (its request path):

- On 401 whose body has `reason === 'invalid_or_expired_session'` or `error === 'session_expired'`
  (or on a bare 401 from `/api/*` with no body): call `refreshOnce()` **once**, write the new
  access token through `saveSettings`, replay the request **once**. A second 401 → clear the
  credential (`apiKey: ''` + `clearSessionTail()`) and raise a `signed-out` ApiError so the app
  lands on the connect screen instead of a wall of "unauthorized".
- Concurrent 401s must produce exactly one refresh (reuses task 2's single-flight).

### 7. Tests — append to `tests/run.ts` (single suite, `npm test` → `tsx tests/run.ts`)

New section names, existing checks untouched:

- `auth: pkce` — RFC 7636 Appendix B vector
  (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`),
  verifier alphabet/length, `authorizeUrl` shape + encoding.
- `auth: session` — round-trip, corrupt blob → null, `needsRefresh` at the 120 s boundary (119 999 true,
  120 000 false), two concurrent `refreshOnce` → exactly one fetch, 401 clears, 503 keeps.
- `auth: exchange` — 200, 400, network; the refresh token is never in a log line.
- `auth: retry` — 401 → refresh → 200 (two calls total), 401 → 401 does not loop (exactly two calls
  plus one refresh), 401 → refresh 401 → `signed-out` ApiError and credentials cleared.

## Gate (must all be green before hand-off)

```
npm test              # every existing check plus the new sections; report the count
npm run typecheck     # tsc --noEmit, zero errors
git status --short    # only the files this brief names, plus i18n.ts / logging.ts / package.json
```

`android/` is **not** touched by this work (the native module lands separately).
`src/pairing.ts` keeps its behaviour; do not delete the redeem path.

## Out of scope

- The Kotlin listener (separate brief, `BRIEF-0.24.0-loopback.md`).
- The version bump and the APK (done by hand after both land).
- Any change to `~/.hermes/plugins/personae-mobile-auth` or to Hermes core.
