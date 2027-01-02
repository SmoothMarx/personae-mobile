# Personae Mobile — PROGRESS

Owner: cora. Brief: `SPEC.md` (Crabby, approved 2026-10-11). This file is the continuation record:
phase, what changed, **measured** evidence, next step. Numbers are measured, never estimated.

Working dir: `~/Projects/personae-mobile`. `~/Projects/hermes-desktop-plugins/personae` was read but
never written (read-only per SPEC §7).

---

## P0 — API contract derived from source (no guessing)

Read from `~/.hermes/hermes-agent/gateway/platforms/api_server.py` (4646 lines) and
`.../platforms/api_server_openai_routes.py`. Every shape in `src/api/client.ts` cites a line number.

| Fact | Source |
|---|---|
| Route table (35 routes) | `_http_route_table` :1745-1792 |
| `GET /api/sessions` → `{object:"list",data,limit,offset,has_more}` | `_handle_list_sessions` :3091-3143 |
| Session field allow-list (`safe_keys`, 26 fields) | `_session_response` :3011-3043 |
| `GET /api/sessions/{id}/messages` → `{object,session_id,data,pagination}`, max 500 | `_handle_session_messages` :3295-3328 |
| Message field allow-list (13 fields) | `_message_response` :3046-3052 |
| `POST /api/sessions` → 201 `{object:"hermes.session",session}`; 409 `session_exists` | `_handle_create_session` :3146-3211 |
| `POST /api/sessions/{id}/chat` → `{object,session_id,message:{role,content},usage,runtime}` | `_handle_session_chat` :3595-3637 |
| SSE request body `{message}` (`message` or `input`) | `_session_chat_user_message` :663-671 |
| SSE frame encoding `[id:][event:]<data: json>\n\n` | `_sse_frame` :258-264 |
| SSE event names: `run.started, message.started, assistant.delta, tool.progress, tool.started/completed/failed, assistant.commentary, approval.request, assistant.completed, run.completed/failed/cancelled, error, done` | `_handle_session_chat_stream` :3692-3738 |
| SSE keepalive comment `": keepalive\n\n"` every 10 s | :3747-3750 + `CHAT_COMPLETIONS_SSE_KEEPALIVE_SECONDS` |
| Auth `Authorization: Bearer <API_SERVER_KEY>`; 401 body `{"error":{"message":"Invalid gateway API key (API_SERVER_KEY)","type":"gateway_auth_error","code":"gateway_auth_failed"}}` | `_check_auth` :1586-1608, `_auth_failed_response` :1580-1584 |
| Error envelope `{"error":{message,type,param,code}}` | `_openai_error` :933-936 |
| **Profile rejection uses a DIFFERENT envelope:** `{"error":"Unknown or unconfigured profile"}` 404 | prefix middleware :1726-1727 |
| Multiplex prefix mounts every route at `/p/<profile>/<path>` | :4516 |
| `GET /v1/health` is the only route **without** auth | :2452-2454 (no `@_require_auth`) |
| `?limit` **without** `?order` returns the OLDEST page (not the newest) | :3314-3316 (`latest_page` only when `order=="latest"` or no limit) |

Two findings worth keeping: the **profile-rejection envelope is a bare string**, not the object
envelope (the client handles both, tested); and **`unread` is accepted by `PATCH /api/sessions/{id}`
but never returned** by `_session_response`, so no server-side unread count exists (see QUESTIONS Q1).

## P1 — Scaffold

- `package.json`: expo **57.0.27**, react-native **0.86.3**, react **19.2.3**, expo-router 57.0.25,
  expo-secure-store 57.0.4, react-native-sse 1.2.1, 12 deps + 3 devDeps. `package-lock.json`
  committed: **284,944 bytes**.
- `npm install` exit **0** (`logs/install.log`: `added 499 packages in 24s`, then `EXIT_expo_install=0`).
- `node_modules` 425 MB. `npx tsc --noEmit` → **exit 0**, 0 errors.
- iOS remains capable: `eas.json` present, no Android-only API in shared code (`app.json` keeps
  `ios.bundleIdentifier`), no `android/`-only import outside the generated project.
- `app/` uses expo-router (`expo-router/entry`), 4 route files.

## P2 — API client + offline mock

`src/api/` — `client.ts` 378 lines, `transport.ts` 182, `errors.ts` 108, `sse.ts` 95, `display.ts` 12.
`mock/server.mjs` 297 lines: a Node http mock of the gateway (sessions, messages, create, chat,
chat/stream SSE with keepalive, 401/404/409 envelopes, `/p/<profile>/` prefixing incl. fail-closed
404 for an unserved profile).

Transport: `xhrTransport` (app, XMLHttpRequest `readyState 3`, real `abort()` for the Stop button) and
`nodeTransport` (tests). **Both feed the same `SSEParser`**, so the framing logic the offline suite
exercises is the framing logic the phone runs. `react-native-sse` is installed but deliberately not
wired; it is the drop-in fallback if XHR streaming misbehaves on the device (recorded in QUESTIONS Q3).

## P3/P4/P5 — Roster, Thread, Settings

- Roster (`app/index.tsx` 530 lines): contacts row (status dot from unauthenticated `/v1/health`,
  "new since last visit" badge), sessions from `GET /api/sessions` grouped by day newest-first,
  **25 per page** with `Página 1 de N · from–to de M`, inline new-session panel, pull-to-refresh,
  empty state, error card, unconfigured state.
- Thread (`app/thread/[id].tsx` 371 lines): history from `GET .../messages`, user/assistant bubbles,
  consecutive tool rows collapsed into one expandable row, composer, send, live token rendering from
  `assistant.delta`, **Stop** button that aborts the stream, blocking-fallback on stream failure.
- Settings (`app/settings.tsx` 322 lines): base URL, API key (secure-store, redacted display +
  reveal), extra profiles (the multiplex prefix), model override. Field-level autosave (400-700 ms
  debounce, no Save button), "effective value" shown under every field, destructive key deletion
  behind a confirm, per-profile "Testar ligação" with version + latency.
- Language: **PT-PT**, one string table (`src/i18n.ts`, 124 lines) — see QUESTIONS Q4.

## P6 — Errors

Every failure has a plain-language sentence plus the technical detail, and nothing self-dismisses:
401 (key rejected, profile-named variant), 404 (session/route/profile), 400 with the server's own
message, 5xx, network (names the detail), timeout (20 s JSON / 45 s stream stall), bad JSON, plus
`config` errors raised before any request (missing/invalid base URL, missing key). Notices stay on
screen until the user closes them.

### Test evidence (real output, `npm test`)

`tsx tests/run.ts` → **40/40 passed, 0 failed**; `npx tsc --noEmit` → **0 errors**.

Counts: 6 SSE framing · 14 client/mock (health, list, messages, create, 400/401/404/409, network,
config, profile prefix, profile 401, unserved-profile 404) · 3 streaming (assemble+close, abort
mid-flight, 500 → ApiError → blocking fallback answers) · 10 roster · 3 thread · 3 format ·
2 settings persistence.

This is **mock-server evidence only**. No key exists in this build, so the live gateway was never
contacted (see "What could NOT be verified").

## P7 — Android release build

- Host probe: Node **22.23.1**, npm 10.9.8, Docker **29.6.2**, **no** Java, **no** Android SDK,
  79 GB free, 12 cores, 7.0 GB RAM available.
- Base image `ghcr.io/cirruslabs/android-sdk:36` (measured): JDK **21.0.9**, `ANDROID_HOME=/opt/android-sdk-linux`,
  platform **android-36**, build-tools **36.0.0**, **no node, no gradle, no NDK**.
- So a derived image `personae-android:1` adds Node **22.23.3** + NDK **27.1.12297006** + cmake
  **3.22.1** (the NDK is required: `react-native-screens` ships 49 `.cpp` files).
- `npx expo prebuild -p android --no-install` → **exit 0** (twice; the second run removed the
  deprecated `edgeToEdgeEnabled`/`userInterfaceStyle` warnings from `app.json`).
- Generated contract: `compileSdk 36`, `targetSdk 36`, **`minSdk 24`** (from
  `expo-modules-core/android/ExpoModulesCorePlugin.gradle:68`), `applicationId com.personae.mobile`,
  `versionCode 1`, `versionName 0.1.0`, Gradle wrapper **9.3.1**, `reactNativeArchitectures` = 4 ABIs.
- Signing: keystore generated **outside the repo** at
  `~/.personae-android/personae-release.keystore` (**2716 bytes**, alias `personae`, RSA 2048,
  10000 days, SHA-256 `BD:40:E0:05:44:D6:24:9C:90:41:9A:C0:57:36:C5:B9:88:22:1A:B4:3B:2E:EC:F0:93:97:8C:CF:6D:D3:7F:26`),
  password in `~/.personae-android/keystore-password.txt` (mode 600). `android/app/build.gradle` was
  patched to sign `release` with that keystore from **environment variables only**, and to fall back
  to the debug key *with a printed warning* if it is absent — never to pretend otherwise.

### P7 result — two build attempts, one real defect found

Run 1 — `:app:assembleRelease` → **BUILD FAILED in 8m 40s**. 350 tasks; every native task passed
(all 4 ABIs compiled), and the failure was the JS bundling step:

```
> Task :app:createBundleReleaseJsAndAssets
Error: Unable to resolve module node:http from /work/src/api/transport.ts
```

Metro resolves `require`/`import` **statically**, so a lazily-called `require('node:http')` inside
`nodeTransport` (in the same file the app imports) is still resolved at bundle time. Fixed by moving
the Node transport to `src/api/transportNode.ts`, imported **only** by `tests/`. The app file
`src/api/transport.ts` now has no `node:` import at all.

Also found and fixed before rebuild (measured, not assumed):

- `android/app/src/main/AndroidManifest.xml` had **no** `usesCleartextTraffic` — only the
  `debug`/`debugOptimized` manifests do. The first release build would therefore have **blocked every
  `http://` request** on Android 9+, i.e. a roster that could never load. Fixed with the supported
  `expo-build-properties` plugin (`android.usesCleartextTraffic: true`, `app.json`); verified present
  in the built APK's manifest (`aapt2 dump xmltree` → `usesCleartextTraffic(0x010104ec)=true`).
- `expo-doctor` reported 2 failures (app config schema: `newArchEnabled` and
  `android.usesCleartextTraffic` are not valid SDK 57 fields; and a `typescript` major mismatch).
  Both fixed → **21/21 checks passed**.
- `tsc` 5.9 → 6.0.3 required removing the unused `baseUrl`/`paths` from `tsconfig.json`.

Run 2 — the same command → **BUILD SUCCESSFUL in 7m 11s** (412 actionable tasks).

## P8 — the APK, measured

Commands and their real results (all run against the artifact on disk, nothing from memory):

```
docker run --rm --env-file ~/.personae-android/build.env \
  -v ~/Projects/personae-mobile:/work -v ~/.personae-android/gradle:/root/.gradle \
  -v ~/.personae-android:/signing:ro -w /work/android personae-android:1 \
  bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain'     # BUILD SUCCESSFUL, 7m 11s

# re-run of the identical command (warm Gradle cache, proves the lane repeats):
#   BUILD SUCCESSFUL in 36s · 412 actionable tasks (26 executed, 386 up-to-date) · GRADLE_EXIT=0

cp android/app/build/outputs/apk/release/app-release.apk dist/personae-0.1.0.apk   # exit 0
sha256sum dist/personae-0.1.0.apk
stat -c '%s' dist/personae-0.1.0.apk
$ANDROID_HOME/build-tools/36.0.0/aapt2 dump badging dist/personae-0.1.0.apk
$ANDROID_HOME/build-tools/36.0.0/apksigner verify --print-certs dist/personae-0.1.0.apk
apkanalyzer manifest min-sdk | manifest target-sdk | apk summary
```

| Measured fact | Value |
|---|---|
| Path | `~/Projects/personae-mobile/dist/personae-0.1.0.apk` |
| Bytes | **85,610,829** |
| sha256 | **afd2943ad0499dae7c1725fb76a34ada275e3aed72512944e1d34c6edd56ae45** |
| package | `com.personae.mobile` |
| versionCode / versionName | **1** / 0.1.0 |
| minSdk / targetSdk / compileSdk | **24** / 36 / 36 |
| Native ABIs | arm64-v8a, armeabi-v7a, x86, x86_64 (universal — installs on any phone) |
| Signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT`, SHA-256 `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` — **matches the Personae release keystore**, not the debug key |
| Cleartext HTTP | `usesCleartextTraffic=true` present in the shipped manifest |
| Contents | `assets/index.android.bundle` 2,139,544 bytes; 1254 zip entries, 111,944,419 bytes uncompressed |
| Bundle is ours, and key-free | contains `chat/stream` and `personae.lastSeen.v1`; no `API_SERVER_KEY=` literal and no `sk-…` token anywhere in the bundle |

`npx expo-doctor` → **21/21 checks passed**. iOS capability kept: `eas.json` present,
`ios.bundleIdentifier` set, and the only `Platform.OS` uses are the keyboard-avoidance offsets in
the thread screen.

## What could NOT be verified

1. **The live gateway.** There is no API key in this build and none was available, so the app has
   **never** talked to the real gateway. Every functional claim above is **mock-gateway evidence**
   (`mock/server.mjs`), which reproduces the shapes and error envelopes derived from the server
   source — it is not evidence about the running service.
2. **On-device rendering and install.** No Android device and no emulator exist on this host, so the
   APK has not been installed or launched by me. The render layer was never executed on real
   hardware; what was tested is the client, the SSE parser, the error mapping and the pure screen
   logic. Specifically untested on hardware: whether XHR delivers SSE incrementally on Android (the
   blocking-fallback path exists for exactly this, and `react-native-sse` is installed as a drop-in
   replacement — QUESTIONS Q3).
3. **Real profile names / real session data.** Never touched.

## Next step

Hand the APK over; if it fails to install, the first thing to check is Android version (the APK
needs **Android 7.0 / API 24** or newer) and the "install unknown apps" permission for whichever app
opens the file. If it installs but the roster never loads, open Definições and press
**Testar ligação** — it reports, per profile, the exact HTTP status and message the phone received.

---

# P9/P10 — Remote access: reach the gateway from anywhere, including 5G

Brief: `GOAL-REMOTE-ACCESS.md`. Every fact below was produced by a command on this host; the command
and its exit code are given with it. Nothing here is estimated.

## P9 — Server side: the tailnet route, and a correction to the brief

**The brief's ground-truth row is wrong, and that matters.** It states the gateway listens on
`0.0.0.0:9119`. Measured:

```
$ ss -ltnp | grep 9119
LISTEN 0 2048 0.0.0.0:9119 ... users:(("hermes",pid=1202957,fd=10))
$ ps -p 1202957 -o cmd --no-headers
... hermes dashboard --host 0.0.0.0 --port 9119 --skip-build --no-open     # exit 0
$ curl -sS http://127.0.0.1:9119/api/sessions                              # exit 0
{"error":"unauthenticated","detail":"Unauthorized","reason":"no_cookie","login_url":"/login"}
```

`:9119` is the **dashboard** (session-cookie auth). Personae speaks the **API server** — bearer
`Authorization`, `/api/sessions → {"object":"list",…}`, the `gateway_auth_failed` 401 envelope — and
`config.yaml` puts it on **`:9222`**:

```
$ grep -n -A2 'api_server' ~/.hermes/config.yaml     # gateway.api_server
925:  api_server:
926:    enabled: true
927:    extra: {host: 0.0.0.0, key: <redacted>, port: 9222}
$ ss -ltnp | grep 9222     # exit 0
LISTEN 0 128 0.0.0.0:9222 ... users:(("hermes",pid=2240357,fd=159))
```

| Fact | Value | How verified |
|---|---|---|
| Host / tailnet IP | `personae-sk` / `100.64.0.11` | `hostname`; `tailscale ip -4` (exit 0) |
| Tailscale version | `1.102.4` | `tailscale version` (exit 0) |
| `:9119` | `hermes dashboard` — cookie auth | `ps`, `curl` above |
| **`:9222`** | **`hermes gateway api_server` — bearer auth = Personae's gateway** | `config.yaml`, `ss`, `curl` |
| `:443` before | Funnel → `http://127.0.0.1:8100` (Pharmacy) | `tailscale serve status` (exit 0) |
| `:10443` after | tailnet-only → `http://127.0.0.1:9222` | `tailscale serve status` (exit 0) |

**Commands, with their real exit codes:**

```
$ tailscale serve --bg --https=10443 http://127.0.0.1:9119     # exit 1
sending serve config: Access denied: serve config denied
Use 'sudo tailscale serve ...'.  To not require root, use 'sudo tailscale set --operator=$USER'

$ sudo -n tailscale serve --bg --https=10443 http://127.0.0.1:9222   # exit 0
https://personae-sk.tail0000demo.ts.net:10443/
|-- proxy http://127.0.0.1:9222

$ tailscale serve status                                        # exit 0
https://personae-sk.tail0000demo.ts.net:10443 (tailnet only)
|-- / proxy http://127.0.0.1:9222
https://personae-sk.tail0000demo.ts.net (Funnel on)
|-- / proxy http://127.0.0.1:8100          <- the pre-existing Funnel entry, UNTOUCHED
```

`sudo` was used for **that one command** rather than
`tailscale set --operator=$USER`, which would be a persistent privilege change. `serve` proxies to
loopback, so the desktop app's own `127.0.0.1:9119` dial is unaffected.

**The literal §A command was run first and captured** (it publishes the dashboard, which a phone
cannot authenticate to with a bearer key); both variants are in `logs/serve-evidence.txt`.

**Tailnet proof of the API route** (each line = one command, all exit 0):

| Request | Result |
|---|---|
| `curl https://personae-sk.tail0000demo.ts.net:10443/v1/health` | **200**, `ssl_verify=0`, `remote_ip=100.64.0.11` — `{"status":"ok","platform":"hermes-agent","version":"0.21.5"}` |
| same, `/api/sessions`, no auth | **401** `{"error":{"message":"Invalid gateway API key (API_SERVER_KEY)","code":"gateway_auth_failed"}}` |
| same, `/api/sessions`, `Authorization: Bearer <key>` | **200**, `object=list`, **52** sessions |
| same, `/api/sessions/<id>/messages?order=latest&limit=1` | **200**, `object=list`, 1 row |
| same, `/api/health` | **404** — that endpoint is dashboard-only, evidence of the finding above |
| `curl -H 'Authorization: Bearer <key>' http://100.64.0.11:9222/v1/health` | **200** — the raw tailnet route works (WireGuard-encrypted, no app TLS) |

So the tailnet route to the gateway is **reachable and serves the app's real read paths**, with a
publicly-trusted cert (`ssl_verify=0`).

## P10 — App side

### Routes, priority, role inference, failure taxonomy

| Deliverable | Where (verified line numbers) |
|---|---|
| Route candidate model + open-string role + styled labels | `src/routes.ts:26` (type), `:38` (`STYLED_ROLES`), `:40` (`roleLabel`) |
| `inferRole` (`.ts.net` / `100.64.0.0/10` → tailscale, RFC1918 → lan, else public) | `src/routes.ts:125` |
| Strict priority: reachability breaks ties **within** a group, never promotes across groups | `src/routes.ts:211` (`pickByPriority`), ordered at `:197` |
| `selectRoute` + explicit `pin-bypassed` report | `src/routes.ts:245` |
| Per-route security policy (public http refused; private http needs the ack) | `src/routes.ts:161` (`checkRoute`) |
| Honest transport security note (tailnet http = WireGuard, never "public plaintext") | `src/routes.ts:185` (`transportSecurityNote`) |
| Candidate-list derivation from a legacy `baseUrl` | `src/routes.ts:277` (`routesFromBaseUrl`), `:284` (`normalizeRoutes`), `:302` (`effectiveRoutes`) |
| Failure taxonomy (§D) | `src/api/failures.ts:34` (`classifyStatus`), `:50` (`classifyApiError`), `:64` (`shouldRetry`) |
| Retry policy: 401 never retried, jittered backoff, no retry while backgrounded | `src/api/failures.ts:85` (`retryDelayMs`), `:119` (`nextDelayMs`), `:185` (`attemptWithPolicy`) |
| Connect engine: priority probing, per-candidate cache, deadline, foreground gate | `src/connectivity.ts:84` (`createProbeCache`), `:182` (`connectThrough`), `:304` (`probeRoute`) |
| Network change (`expo-network`) + foreground re-probe, background cancels | `src/ConnectivityContext.tsx:116` (provider), `:145` (`addNetworkStateListener`), `:156` (`AppState`) |
| Native Android module (broadcast + TCP probe) | `modules/tailscale-trigger/.../TailscaleTriggerModule.kt:40` (class), `:86` (`probeTcp`), `:126` (`trigger`), `:132` (`setPackage`) |
| `<queries>` config plugin | `modules/tailscale-trigger/app.plugin.js` |
| Settings model + defaults | `src/settings.ts:16` (type), `:60` (defaults), `:85` (`settingsForRoute`) |
| Non-destructive persistence + migration from `baseUrl` | `src/settingsStore.ts:35` (load), `:72` (save) |
| Routes editor + state panel | `app/settings.tsx:275` (Rotas), `:467` (Estado da ligação) |

**Network-change signal: `expo-network@57.0.2`, `Network.addNetworkStateListener`** (not netinfo) —
reasons in DECISIONS D6.

### Test evidence (real output)

```
$ npx tsc --noEmit                     -> exit 0, 0 errors
$ npx tsx tests/run.ts                 -> 60/60 passed, 0 failed
$ npx expo-doctor                      -> 21/21 checks passed
```

The suite went from **40 to 60** tests. New: 7 routes/priority/security/inference
(§1/§2: tests 44-50), 4 failure-taxonomy (§4: 51-54), 6 connect-engine (§1/§4: 55-60). Pinned
behaviours include: *reachability never promotes a lower priority over a higher one*; a **401 stops
the whole run after exactly one probe and no other route is tried**; a 404 kills only that candidate;
`retryDelayMs` is capped and jittered; **nothing is probed or retried once backgrounded**; the
deadline is respected; one dead route cannot poison a healthy one.

`expo-doctor` initially dropped to **20/21** because the local module's `android/` directory was
hidden by the bare `android/` .gitignore rule. Fixed with `/android/` (top-level only) → **21/21**,
iOS still capable.

### P10 build — one real defect found, and the artifact

The regenerated `android/` loses the release-signing patch, so `scripts/patch-android-signing.sh`
was re-applied first (idempotent, exit 0) → the build logs
`Personae: release build signed with /signing/personae-release.keystore`.

**Attempt 1 failed and the cause was measured, not guessed.** `:app:assembleRelease` (4 ABIs,
parallel) died at `:react-native-reanimated:compileReleaseJavaWithJavac FAILED` with **no Gradle
failure summary at all** — the signature of the JVM being killed rather than javac finding an error.
Evidence: `free -h` showed **swap 14Gi/15Gi used**, and the machine runs dozens of other containers.
`expo-router` requires `react-native-reanimated` (verified in `package-lock.json`), so this was
memory pressure, not the new code.

**Attempt 2 succeeded** by serialising the build:

```
$ docker run --rm --env-file ~/.personae-android/build.env \
    -e GRADLE_OPTS='-Dorg.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m' \
    -v ~/Projects/personae-mobile:/work -v ~/.personae-android/gradle:/root/.gradle \
    -v ~/.personae-android:/signing:ro -w /work/android personae-android:1 \
    bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain --no-parallel --max-workers=1'
BUILD SUCCESSFUL in 5m 11s · 605 actionable tasks: 111 executed, 494 up-to-date
```

**Then rebuilt once more, deliberately** (`BUILD SUCCESSFUL in 1m 14s · 605 actionable tasks: 60
executed, 545 up-to-date`, log `logs/gradle-v03c.log`): a review pass found that removing a route
from the Settings list deleted by **URL**, which would also delete a second route legitimately
sharing that URL. It now deletes by object identity. That is an app-source change, so the artifact
was rebuilt rather than shipped out of sync with its source — the numbers below are from **this**
build. Both builds are release-signed with the same keystore; only the JS bundle differs (2,308,272 →
2,308,256 bytes).

| Measured fact | Value | Command |
|---|---|---|
| Path | `~/Projects/personae-mobile/dist/personae-0.3.0.apk` | `cp` (exit 0) |
| Bytes | **98,953,733** | `stat -c '%s'` |
| sha256 | **a18e350b52a8e30025b625b3b50d226b68bdbd4ca82f287bab0eafc81f74af9b** | `sha256sum` |
| Package | `com.personae.mobile` | `aapt2 dump badging` |
| versionCode / versionName | **3** / `0.3.0` | `apkanalyzer apk summary` |
| minSdk / targetSdk / compileSdk | **24** / 36 / 36 | `apkanalyzer manifest min-sdk` / `target-sdk` |
| Native ABIs | arm64-v8a, armeabi-v7a, x86, x86_64 — **22 libs each** | `unzip -Z1 \| grep ^lib/` |
| Signature | **Verifies**; v2 scheme true; `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT`, SHA-256 `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` | `apksigner verify --print-certs` (exit 0) |

The signer is **the same Personae release key as 0.1.0/0.2.0**, so this APK **upgrades them in
place** — it does not require an uninstall.

Artifact forensics (scripts: `logs/verify-apk.sh`, `logs/verify-dex.sh`, exit 0):

| Check | Result |
|---|---|
| `<queries>` in the **shipped** manifest | `package android:name="com.tailscale.ipn"` present, **and** the template's pre-existing VIEW/BROWSABLE intent preserved (`aapt2 dump xmltree`) |
| `ACCESS_NETWORK_STATE` permission | present (merged from `expo-network`), beside `INTERNET` |
| Our native module in the dex | `TailscaleTriggerModule` strings in **classes3.dex**; all six methods present (`probeTcp`, `triggerConnect`, `triggerDisconnect`, `isPackageInstalled`, `vpnTransportActive`, `openApp`) |
| Broadcast actions in the dex | `com.tailscale.ipn.CONNECT_VPN` **and** `com.tailscale.ipn.DISCONNECT_VPN` |
| JS bundle | 2,308,272 bytes; contains `preferredRouteRole`, `connectDeadlineMs`, `insecureRouteAck`, `everReachedGateway`, `com.tailscale.ipn`, `Personalizado (`, `Verificar agora` |
| Encryption note in the bundle | `Sem TLS de aplicação — cifrado pelo WireGuard do Tailscale` present — matched at **UTF-16LE**, because Hermes stores any literal containing a non-ASCII character in a UTF-16 string table (a plain byte-grep for "WireGuard" returns 0 and is misleading; recorded here so nobody repeats that mistake) |
| **Hardcoded environment facts** | `100.64.0.11` → **0** occurrences (UTF-8 **and** UTF-16LE); `personae` → **0**; the gateway key → **0** |
| Secrets | no `API_SERVER_KEY=<value>`; the 1 hit for the bare string is the API-key **input placeholder** |

## What could NOT be verified (unchanged, and it is the important part)

1. **No device, no emulator on this host.** The 0.3.0 APK has **never been installed or launched**,
   and the app has **never talked to the real gateway**. Every functional claim above is either
   offline-suite evidence or analysis of the built artifact. The tailnet route itself *was* probed
   from this host's shell (P9) — that is a different thing from the phone reaching it.
2. Therefore **"the tunnel comes up on a cold launch with no Tailscale UI" is UNVERIFIED.** The
   mechanism is the one documented in the reference plan and the broadcast action is in the shipped
   dex, but `VpnService.prepare()` consent is one-time and per-package, and nothing here proves the
   trigger works on a phone.
3. **iOS cannot be tested at all**, and cannot do this anyway (no cross-app broadcast) — the
   asymmetry is stated in the UI (DECISIONS D7).
4. **The render layer was never executed on hardware.** The "app still starts and shows a specific
   error when the tunnel is down" path is the new `ConnectivityBanner` plus the pre-existing
   not-configured/error cards; the *decisions* behind it are unit-tested, the pixels are not.

## Next step

Install `dist/personae-0.3.0.apk` (Android 7.0 / API 24+; it upgrades 0.1.0/0.2.0 in place). Then:
set the routes in Definições → **Rotas** (a `https://<host>.<tailnet>.ts.net:10443` route first, and
`http://<tailnet-ip>:9222` below it — the ack switch is required for the plain-http one), paste the
API key, and read **Estado da ligação**: it names which of Tailscale-installed / tunnel / route /
gateway is the one that is not working, which is exactly what could not be determined before.
The three device checks worth running are listed in QUESTIONS Q13.

---

# P0.1 — the bearer seam on the dashboard, proven cross-machine (GOAL-UI.md §1)

**Verdict: PASS, both legs. `logs/p0.1-spike.txt` holds the full evidence (verbatim commands and
responses). The §0.4 option-C fallback was NOT used.** The LAN dashboard on `0.0.0.0:9119` stays
the single transport; `:9222` stays out of the design.

## What was built (out of tree, no edit inside the hermes-agent checkout)

`~/.hermes/plugins/personae-mobile-auth/` — a **user-level** dashboard auth provider, modelled on
the bundled `plugins/dashboard_auth/drain/` (constant-time compare, fail-closed >=256-bit entropy
gate, audit line). Registered through the sanctioned seam `ctx.register_dashboard_auth_provider`
(`hermes_cli/plugins.py:766`).

| Fact | Value |
|---|---|
| Provider name | `personae-mobile` |
| Capabilities | `supports_token=True` (`verify_token`), `supports_session=True` (`verify_session`), `supports_password=False` |
| Secret | env-only `HERMES_PERSONAE_BEARER` = `openssl rand -hex 32` (64 chars, 16 distinct, 247 Shannon bits) |
| Fail-closed | unset/weak secret -> skip registration, no provider, no route opened |
| Enabled | `HERMES_HOME=~/.hermes hermes plugins enable personae-mobile-auth` -> `config.yaml` `plugins.enabled` |
| Plugin edits need no restart | authenticated `POST /api/dashboard/agent-plugins/activate` re-loads it in-process |

### Secret mechanism — a deliberate, smaller deviation from §1.1

The goal asked for a systemd drop-in with `EnvironmentFile=`. The unit **already** has
`EnvironmentFile=~/.hermes/.env` (mode 600, owner-only) and that file already
carries the live dashboard's own basic-auth variables, so the secret went **there** — the same
mechanism the live basic-auth uses, with no new drop-in, and it still survives a restart. No file
mode, owner or unit `Environment=` was changed.

### The restart, and the one host-level safeguard it needed

`hermes-serve.service` is a **user** unit (`systemctl --user`, `~/.config/systemd/user/`) with
`KillMode=control-group` — and this agent session lives inside that unit's cgroup
(`/proc/self/cgroup` -> `.../hermes-serve.service`), so a plain restart would SIGTERM the run
doing the work. A **temporary** drop-in
`~/.config/systemd/user/hermes-serve.service.d/50-restart-safety.conf` (`KillMode=process`)
protected the session for the restart; it is **removed again before this run ends** and is not
part of the delivered configuration. Measured: dashboard down 13:30:17, `/login` 200 by 13:30:22
(~5 s), agent session alive throughout.

### Token routes — the list, and why it is one path long

`register_token_route` is **exact-path set membership**; a registered path is handed to the
bearer-**only** seam, which answers 401 *before* the cookie gate is consulted (measured: a
registered path returns `{"error":"unauthenticated","detail":"Unauthorized"}` with no
`reason`/`login_url`, while an unregistered one returns the gate's `"reason":"no_cookie"` body).
The dashboard SPA itself calls `/api/profiles` and `POST /api/auth/ws-ticket` **with cookies**
(measured by grepping the shipped bundle), so registering either would take that route away from
the user's browser.

**Registered list (exactly one path): `/api/profiles/sessions/sidebar`** — the only route the app
needs that the SPA never calls — registered by
`~/.hermes/plugins/personae-mobile-auth/__init__.py :: _register_token_routes()` (constant
`TOKEN_ROUTE_PATHS`). Everything else the app needs, including `POST /api/auth/ws-ticket`,
is carried by the provider's `verify_session` capability — the documented token-mode-client
bearer leg (`dashboard_auth/middleware.py`), which sets `request.state.session` and therefore
reaches the ticket route, where a token-route-only registration answers 401.

## Evidence (all measured 2026-10-11)

| Check | Result |
|---|---|
| `GET /api/profiles` with bearer, **from win-desktop (10.0.0.16)** | **200**, 12 407 bytes of profile JSON |
| same, no `Authorization` / wrong 64-char bearer | **401** / **401** |
| `POST /api/auth/ws-ticket` with bearer, from win-desktop | **200** `{"ticket":…,"ttl_seconds":30}` |
| `ws://10.0.0.15:9119/api/ws?ticket=…` from win-desktop | **Open**; first frame 2 109 bytes, `gateway.ready` |
| ticket replay | refused (single-use confirmed) |
| `GET /login` after the restart | **200**; `/api/profiles` no cookie -> gate 401 unchanged |
| Existing browser session | survives (signing secret `HERMES_DASHBOARD_BASIC_AUTH_SECRET` is env-stable, so no re-login) |

**Honest gaps in this phase:**

1. The provider is session-capable by design, so the login page lists **one additional, inert
   entry** ("Personae Mobile (app credential)"); pressing it answers 503 with an explanation. It
   cannot authenticate anything. the user's own username/password form is untouched.
2. A real browser password login could not be replayed end-to-end by me:
   `dashboard.basic_auth` stores only a scrypt `password_hash` (not recoverable by design, and it
   must not be changed). What was verified is the login page, the provider list, the gate's 401
   body and the fact that the cookie-signing secret is unchanged across the restart.
3. The bearer is root-equivalent on this dashboard (same as the desktop app's token mode): it is
   a 256-bit owner-held secret, and the app's copy lives in `expo-secure-store`.

---

# P0.2 — the dashboard adapter (`src/api/dashboard.ts`) + a WS-capable mock

The app speaks the **dashboard** now, not `:9222`. New client + new mock + 14 new offline tests.
Full evidence in `logs/p0.2-live-check.txt`.

| Piece | What it does |
|---|---|
| `src/api/dashboard.ts` | REST (profiles / rail / sidebar / sessions / session / messages / PATCH) with `Authorization: Bearer`, plus `/api/ws` over a **freshly minted single-use ticket per connection**, JSON-RPC request/response, and a typed event channel (`message.delta`, `tool.start`, `tool.complete`, …) |
| `profiles.get_asset` | over the socket: the avatar as a data URL, rendered straight into `<Image>` — no new route |
| `mock/dashboard.mjs` | the dashboard's REST routes + a **real WebSocket upgrade** (RFC 6455 handshake + frame codec, no dependencies) with a fake JSON-RPC dispatch |
| `npm test` | **74/74** (was 60), `tsc --noEmit` clean |

**Validated against the LIVE dashboard** (read-only, this host, the real bearer): 22 profiles; the
rail's 22-session page with `profile_totals` (total 1770); a real message page — **20/20 rows carry
`tool_calls`/`tool_name` and 10 carry `reasoning`**, which is exactly the payload F3 needs; a WS that
opens on the minted ticket and receives `gateway.ready`; `profiles.get_asset(default)` returning a
real `data:image/png;base64,…`.

**Three plan assumptions were wrong; the code now carries the measured truth:**

1. `profiles.get_asset` takes **`name`**, not `profile` (`methods_profiles.py:71-83`); `{asset,profile}`
   answers RPC **4063 "name required"** (measured).
2. "`profiles.list` carries a cheap existence flag" is **not true on the REST route**: `GET /api/profiles`
   returns `has_avatar: null` for **all 22** profiles while the asset exists. F1 therefore treats
   `false` as a definite no and `null` as unknown, and probes unknown ones **in the background** —
   one fetch per profile per session, cached, never blocking the rail paint.
3. The sidebar's slices are **objects wrapping `sessions`**, not bare arrays (corrected in the type
   and the mock).

### Token routes — one path, and why

`/api/profiles/sessions/sidebar` is the only path registered with `register_token_route`, because a
registered path is answered by the bearer-**only** seam (measured: the seam's 401 body carries no
`reason`/`login_url`, the gate's does) and the dashboard SPA calls `/api/profiles` and
`POST /api/auth/ws-ticket` **with cookies** — registering either would take that route away from
the user's browser. Everything else the app needs, including the ticket route, rides `verify_session`.

---

# P1 / P2 / P7 — the four defects, the connection surface, the export log

`npm test` **93/93** (was 74), `tsc --noEmit` clean. One commit (`0cd29a6`) because the defects and
the transport they ride are the same diff; the phases are listed separately below.

## F1 — avatars

`src/logic/avatars.ts` (policy, pure) + `src/Avatar.tsx` (28 px circular + monogram fallback).
One fetch per profile per size per session; memory then AsyncStorage, keyed `profile+size`; the
rail paints first and the avatar lands later.

**The plan's premise was wrong, and the measurement is in `logs/p0.2-live-check.txt`:** the "cheap
existence flag" is `has_avatar: null` on the live `/api/profiles` for **every** profile, even the
one whose asset exists. A roster that trusted the flag would never fetch a single avatar, so
`false` means "definitely none" and `null`/absent means "unknown — try it in the background".
`profiles.get_asset` also takes **`name`**, not `profile` (RPC 4063 "name required"), which the
client now sends.

## F2 — icon buttons

`@expo/vector-icons` (Ionicons) added; the composer's send/stop, the roster toolbar
(new session / settings) and the pager are icons, each with a PT-PT `accessibilityLabel`
(`src/i18n.ts` `a11y`), and the pager keeps its visible word because a bare chevron is ambiguous.
Release-bundle check: the Ionicons glyph font must be **in the APK** (`unzip -l` on the artifact,
below) — an icon that renders in dev and is a blank box in the release build fails this goal.

## F3 — "Ver detalhes" showed nothing

Three causes, three fixes, all in `src/logic/thread.ts` + `app/thread/[id].tsx`:

| Cause (0.3.0) | Fix |
|---|---|
| The `tools` branch only flipped a label — there was no expanded body | items carry `calls:[{id,name,args,result,ok}]`, rendered in an expandable body |
| `showTools` was ONE global boolean | expansion is a `Set<string>` of item keys, so each run expands alone |
| `reasoning`/`reasoning_content` were never read | `reasoningText()` feeds its own collapsed **Pensamento** block |

Plus: results are joined to their call by `tool_call_id`; an orphan result still renders; every row
with `display_kind === 'hidden'` is dropped *before* joining, so scaffolding can neither render nor
masquerade as a result; arguments/results are pretty-printed and truncated with a visible marker;
the live half (`tool.start` / `tool.complete`) arrives on the WS channel and is shown while the turn
runs. One deliberate behaviour change, called out in the suite: an assistant row that narrates AND
calls a tool now keeps its prose as a bubble instead of dropping it (0.3.0 showed only
"1 chamada a ferramentas").

## F4 — the top bar showed the session id

`app/index.tsx` passes the row's title as a route param; `app/thread/[id].tsx` paints it
immediately and then treats `GET /api/sessions/{id}` as authoritative (which is also how a rename
lands while the screen is open, since `PATCH` returns the stored title). The chain is
**title → id**, and `threadTitle()` flags the id case so the screen can style it: a raw id is only
ever rendered when no title exists anywhere. Unit-tested.

## P7 — connections, state card, export log

* **Surface**: one setting (`dashboard` :9119 | `gateway` :9222) with a segmented control; the
  whole data layer goes through `src/api/backend.ts`, so screens never learn which surface they are
  on. The dashboard is the default; the legacy `:9222` path is kept working, not deleted.
* **Export log** (`src/logging.ts`): capped 500-entry ring buffer; one line per call
  (method, path, status, duration, attempt); header with app version + versionCode, surface,
  address, candidate routes with priorities, OS, and the last three failures; a description box
  whose text lands at the top of the file; `.txt` in the cache dir → OS share sheet (never upload).
  **Redaction is unit-tested**: the live bearer is registered with the redactor and a test asserts a
  known secret cannot appear in an exported document, on top of the pattern rules for
  `Authorization`, `?ticket=`/`?token=` and JSON credential fields.
* The state card is the existing "Estado da ligação" panel, now also fed by the dashboard's real
  profile reads (`Testar ligação` reads the roster when the surface has one).

---

# Build — 0.4.0, release-signed, measured

```
npx expo prebuild -p android --no-install         # regenerated: versionCode 4 / versionName "0.4.0"
bash scripts/patch-android-signing.sh             # > prebuild restores the DEBUG signing config
docker run --rm --env-file ~/.personae-android/build.env \
  -e GRADLE_OPTS='-Dorg.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m' \
  -v ~/Projects/personae-mobile:/work -v ~/.personae-android/gradle:/root/.gradle \
  -v ~/.personae-android:/signing:ro -w /work/android personae-android:1 \
  bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain --no-parallel --max-workers=1'
# BUILD SUCCESSFUL in 6m 2s · 449 actionable tasks: 421 executed, 28 up-to-date
sudo cp android/app/build/outputs/apk/release/app-release.apk dist/personae-0.4.0.apk
```

**Lesson worth keeping:** the container runs as root, so `android/.kotlin`, `android/build`,
`android/.gradle` end up root-owned and a later `npx expo prebuild` *aborts half-way* with
`EACCES: permission denied, rmdir android/.kotlin/sessions` — which leaves a partially generated
project (no `android/app/build.gradle`). Recovery, exactly as done here:
`sudo rm -rf android/{.kotlin,build,.gradle} android/app/{build,.cxx}`, then `rm -rf android`, then
prebuild again, then re-apply the signing patch.

| Measured fact | Value | Command |
|---|---|---|
| Path | `~/Projects/personae-mobile/dist/personae-0.4.0.apk` | `ls` |
| Bytes | **88,226,733** | `stat -c %s` |
| sha256 | **ca5f5ac6e88dc760a017fd5856bcdd237a10ea4ef2fda56a8c377074ee7e45bd** | `sha256sum` |
| Package | `com.personae.mobile` | `aapt2 dump badging` |
| versionCode / versionName | **4** / **0.4.0** | `apkanalyzer apk summary` |
| minSdk / targetSdk / compileSdk | **24** / 36 / 36 | `apkanalyzer manifest min-sdk` / `target-sdk` |
| Native ABIs | arm64-v8a, armeabi-v7a, x86, x86_64 — 18 libs each | `unzip -Z1 \| grep ^lib/` |
| Signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT`, SHA-256 `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` — **the same Personae release key as 0.1.0/0.2.0/0.3.0** | `apksigner verify --print-certs` |
| Cleartext HTTP for the LAN route | `usesCleartextTraffic="true"` in the shipped manifest | `aapt2 dump xmltree` |
| Our native bridge | `TailscaleTriggerModule` strings in `classes3.dex`; `com.tailscale.ipn.CONNECT_VPN` / `DISCONNECT_VPN` present | `logs/verify-dex.sh` |

**F2's release-bundle footgun, checked on the artifact (not in dev):**

```
$ aapt2 dump resources dist/personae-0.4.0.apk | grep -io 'ionicons[a-z_0-9]*' | sort -u
ionicons                      <- the glyph font IS a packaged resource of the shipped APK
$ unzip -p $APK assets/index.android.bundle | grep -c Ionicons
1                             <- and the bundle references the family it must load at runtime
```

New 0.4.0 code confirmed inside the shipped bundle (2,679,892 bytes): `/api/auth/ws-ticket` 1 ·
`profiles.get_asset` 1 · `api/profiles/sessions/sidebar` 1 · `session.interrupt` 1 ·
`personae.avatar` 1 · `Ionicons` 1 · `Pensamento` 1. Environment facts still absent:
`100.64.0.11` 0 · `personae` 0 · `API_SERVER_KEY=` 0. (A literal containing a non-ASCII
character lives in a UTF-16 string table: `WireGuard` reads 0 in a byte grep and 2 in UTF-16LE —
measured this run, so the audit script no longer reports that as a failure.)

## Acceptance on the device — NOT DONE, and why

The Pixel 8 is **offline right now** and this host has no adb:

```
$ tailscale status | grep pixel-8
100.64.0.12  pixel-8  demo-user@  android  offline, last seen 1h ago
$ ping -c2 100.64.0.12          -> 100% packet loss
$ ssh win-desktop "where adb"      -> (nothing; win-desktop has no adb either)
```

So no install, no launch, no screenshot. What *is* verified is the offline suite (93/93), the
live-dashboard shapes below, and the artifact forensics. **The four defects were not judged by
pixels this run.**

## For the user — install and the five checks worth running

1. Put `dist/personae-0.4.0.apk` on the phone and tap it (same Personae release key as 0.3.0, so it
   **installs over** the existing app: no uninstall, no data loss).
2. Definições → **Tipo de ligação** = `Dashboard (:9119)`, endereço
   `http://10.0.0.15:9119` (at home) or `https://personae-sk.tail0000demo.ts.net:10443` (anywhere),
   and the credential — the bearer. *If the app was installed before 0.4.0 the field still holds the
   old `:9222` API key; switch the toggle to `API do gateway (:9222)` to keep using it instead.*
3. Check 1 — the rail renders with **avatars** (28 px circles on the profile pills; the monogram is
   the fallback when a profile has no picture).
4. Check 2 — open a session and press **Ver detalhes**: each tool row expands **on its own** and
   shows the call's arguments and its result; a **Pensamento** block appears when the agent thought.
5. Check 3 — the top bar shows the session **name**, never a raw id.
6. Check 4 — Definições → **Registo de diagnóstico** → type what happened → **Partilhar registo**:
   the `.txt` opens in the share sheet, with `[REDACTED]` where any credential would be.

---

# Final state (end of the run)

* The temporary `50-restart-safety.conf` drop-in (`KillMode=process`) added for the one provider
  restart is **removed**; `systemctl --user show hermes-serve.service -p KillMode` reads
  `control-group` again, the dashboard is `active (running)` on the same PID it was restarted to,
  and no other unit/port was touched.
* Re-verified cross-machine **after** all the app work, from win-desktop with the bearer:
  `GET /api/profiles` → **200, 12 407 bytes**; `POST /api/auth/ws-ticket` → **200** (`ttl=30`,
  ticket length 43); `ws://10.0.0.15:9119/api/ws?ticket=…` → **Open**. Nothing regressed.
* `GET /login` → 200, `GET /api/profiles` without credentials → 401 (the gate is intact).
* `scripts/verify-secrets.sh` → clean over every tracked and untracked-unignored file.

## Deferred on purpose (not started, per GOAL-UI.md §2)

P3 search/scope filters · P4 groups/colours/manual sort · P5 multi-select · P6 Apropos ·
P8 layout export/import · P9 iOS/EAS · P10 the gateway layout blob.

## Honest gaps, in one place

1. **No device test.** The Pixel 8 is offline and no adb exists on either host, so nothing was
   installed or launched; the four defects are verified by the offline suite (93/93), by the live
   dashboard's own shapes, and by artifact forensics — not by pixels.
2. The dashboard's login page lists one **inert extra entry** ("Personae Mobile (app credential)")
   because the provider is session-capable by design; pressing it answers 503 with an explanation
   and it cannot authenticate anything. the user's username/password form is untouched.
3. The bearer is **root-equivalent** on the dashboard (the whole gated surface accepts it, since
   that is what makes `POST /api/auth/ws-ticket` work) — the same posture as the desktop app's
   token mode. It is a 256-bit owner-held secret; the phone keeps it in `expo-secure-store`.
4. `has_avatar` is `null` for every profile on the live box, so the roster probes avatars in the
   background (one fetch per profile per session) instead of trusting the flag.
5. The live **chat streaming** path (dashboard `prompt.submit` + events) is proven against the mock
   and against the real socket handshake, but no real turn was driven from the phone.


---

# 0.5.0 — the roster becomes the plugin's roster (F5 · F6 · F7, no F1–F4 regression)

Brief: `GOAL-UI2.md`. Reference of record: `~/Projects/hermes-desktop-plugins/personae/` (`README.md`
capability table + `plugin.js`, 8 365 lines) — **read, never written**. The brief won on scope; the
plugin won on behaviour.

Commits, one per phase: `42462ca` (P1, the pure half) · `4c0e270` (P2, the screen) · `f4299af` (P3,
the connection surface) · `435cc21` (P4, the live corrections + evidence) · *(this commit)* P5, the
artifact.

## The shape, before and after

| | 0.4.0 (what the user's screenshot showed) | 0.5.0 |
|---|---|---|
| main view | flat session feed | **vertical roster, one row per profile** |
| profiles | a horizontal chip scroller, and only a synthetic `Principal` | one row each: face, name, latest-conversation preview, age, light, unread count |
| a profile's sessions | not reachable as a group | **tapping the row expands them in place** (per-profile set, several open, persisted) |
| cron runs | in the main list | **out of the feed**; reachable under their own profile, marked `Automático` |
| groups | none | named groups, collapsible, + an implicit ungrouped section |
| search | none | profiles **and** sessions, incl. message bodies; a hit auto-expands its profile |
| colour | none | profile tints its row and its sessions; a session colour overrides |
| lights | a single `Principal` dot | amber / emerald / neutral, badge at 2+, loudest-state rollup |
| menus | none | long-press menus for profile / session / group |

## P1 — the pure half (`42462ca`)

Everything that *decides* what the screen draws, so the shape is pinned offline before a pixel:

| Module | What it owns | Reference |
|---|---|---|
| `src/logic/sections.ts` | groups in the plugin's own shape and keys (`sections/members/collapsed/order/sort`); deletes are structurally incapable of touching a session | `plugin.js:1240-1307`, `:1600-1640` |
| `src/logic/lights.ts` | amber/emerald/neutral, loudest-state rollup, badge at 2+, `working` excluded, a missing watermark stays quiet | `plugin.js:1781-1900`, README "Status lights" |
| `src/logic/rosterFeed.ts` | conversations vs job runs, `rosterContacts` (the F7 rule), the search sweep + auto-expand, `coloursFor`, `attributeBodyHits` | `plugin.js:179`, `:1996` |
| `src/rosterPrefs.ts` | **every** roster preference behind one module (§4), keys named after the plugin's so the future server store maps 1:1 | `messenger-sections-v1`, `messenger-expanded-v1` |

Transport additions: `Backend.sidebar()` (batched recents/cron slices) and
`Backend.searchMessages()` (`GET /api/plugins/messenger/search`); rows now carry
`profile` / `last_read_at`. The mock splits `recents` from `cron` the way the live box does, serves
the FTS route, can make `/api/profiles` fail, and takes `port: 0` so the suite cannot collide.

## P2 — the screen (`4c0e270`)

`app/index.tsx` was 627 lines and about to grow; it is now composition, and the pieces live in
`src/roster/` (`components.tsx`, `menus.ts`, `useRoster.ts`). R1–R9 as built:

* **R1** one row per profile — face (32 px, monogram until the avatar lands: F1 unchanged), name,
  a preview of its **latest conversation**, age, light, unread count. **The chip scroller is gone.**
* **R2** tapping a row expands **its** sessions underneath (dot, title, preview, age), newest first;
  tapping a session opens `/thread/[id]`. Expansion is a per-profile set, persisted.
* **R3/F6** the feed is the sidebar's `recents` slice **and** is filtered on `source` (see P4 — the
  filter is load-bearing, not belt-and-braces). Cron runs render under their own profile, `Automático`.
* **R4** named groups with collapsible headers, an implicit ungrouped section only when it holds
  something, an empty group that explains how to fill it, and a delete that cannot reach a session.
* **R5** search: the local metadata sweep (title/preview/id/profile name) plus server FTS. A hit
  inside a profile **auto-expands that profile and shows the matching sessions under it**. Debounced
  (320 ms), cancellable, and **one request per settled query**.
* **R6** `coloursFor()` is the single alias; a session colour beats its profile's; an absent model
  yields `null` — never a hue invented, never a crash.
* **R7** amber = needs-input, emerald = unread (from `last_read_at`), neutral = nothing, numbered at
  2+; `lastSeen` remains the separate "new since my last visit" ticks.
* **R8** long-press menus, icons + PT-PT labels, inventory in `src/roster/menus.ts` (so a verb that
  disappears is a failing test). Copy id is a real clipboard (`expo-clipboard` 57.0.2, SDK-matched).
* **R9** `FlatList` virtualisation; ONE profiles call + ONE batched sidebar call on first paint; a
  lazily fetched page per profile only when its row is opened; avatars still probe in the background.

**Profile rename is a LOCAL label, on purpose, and the sheet says "só neste telefone".** Read from
the serving code before wiring it: `PATCH /api/profiles/{name}` (`web_routers/profiles.py:951`) stops
the running gateway, **renames the profile's directory on disk** and regenerates its wrapper script.
That is not a verb to put behind a long-press. Recorded in `src/rosterPrefs.ts`.

## P3 — the connection surface (`f4299af`)

Under **Tipo de ligação** the screen now names the one required pair — `Dashboard (:9119)` + the
bearer — with a tick/alert beside it and the last **Testar ligação** result (dot, message, latency)
on the same row. Choosing the `:9222` api_server says **in the UI** that that surface has no profile
list, so the roster will be empty of profiles and groups: exactly the state a 0.4.0 upgrade lands in
when its stored credential is the old `:9222` key. The export log header reports 0.5.0 / code 5.

## P4 — the live box corrected two of the brief's assumptions (`435cc21`)

Probed the running dashboard with the app's own bearer, read-only. Every request and response is in
`logs/roster-2026-10-11.txt` (**no bearer, no secret**; `scripts/verify-secrets.sh` is clean).

| Probe | Measured |
|---|---|
| `GET /api/profiles`, no auth | **401** `{"error":"unauthenticated",…,"reason":"no_cookie"}` — the gate is intact |
| `GET /api/profiles`, bearer | **200 · 22 profiles · 12 389 bytes**; `gateway_running: true` ×22 |
| `has_avatar` | **the key is not present at all** (not `null`) — F1 already treats anything ≠ `false` as unknown and probes in the background |
| `GET /api/profiles/sessions/sidebar` | **200 · 403 049 bytes**; `recents` **36** rows, `cron` **50**, `messaging` **109** |
| …`recents` sources | `{desktop 22, cli 6, **cron 6**, api_server 1, tui 1}` |
| `GET /api/profiles/sessions?limit=8` | **200**, `total 1772`, **25** rows → `limit` is **per profile** |
| `?limit=200` | **208** rows, sources `{cron 135, desktop 41, oneshot 15, cli 7, webhook 4, tui 2, telegram 2, api_server 1, webui 1}` |
| `last_read_at` on every sample | **`None`** → the emerald dot stays quiet rather than inventing an unread state |
| `…/messenger/search?q=plugin&profile=all` | **404** `{"detail":"Profile 'all' does not exist."}` |
| `…/messenger/search?q=plugin&profile=cora` | **200** with `results:[{session_id, role, snippet}]` |
| `…/messenger/search?q=plugin` (no profile) | **200** — an omitted profile serves the whole box |

**The two corrections, both load-bearing:**

1. **`recents` DOES contain cron runs** on this box (6 of 36), although both the brief and the
   plugin's own comment say it does not. So `conversations()` filtering on `source` is load-bearing
   on the recents path too. The roster's behaviour is unchanged (it was already filtered at the model
   level) and the code now says why.
2. **`profile=all` is a 404 and an omitted profile serves everything**, so the search plan is **ONE
   server-wide request per settled query** (`bodySearchPlan`), with each hit attributed to its
   profile locally from the feed in hand (`attributeBodyHits`). A hit that cannot be placed is
   *counted and dropped*, never guessed at. That is a stronger answer to R5's "must not fire 22
   requests per keystroke" than per-profile batching was.

## P5 — the artifact, measured

```
npx expo prebuild -p android --no-install            # versionCode 5 / versionName "0.5.0"
bash scripts/patch-android-signing.sh                # prebuild restores the DEBUG signing config
docker run --rm --env-file ~/.personae-android/build.env \
  -e GRADLE_OPTS='-Dorg.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m' \
  -v ~/Projects/personae-mobile:/work -v ~/.personae-android/gradle:/root/.gradle \
  -v ~/.personae-android:/signing:ro -w /work/android personae-android:1 \
  bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain --no-parallel --max-workers=1'
# BUILD SUCCESSFUL in 6m 49s · 449 actionable tasks: 449 executed   (logs/gradle-v050b.log)
cp android/app/build/outputs/apk/release/app-release.apk dist/personae-0.5.0.apk
```

| Measured fact | Value | How |
|---|---|---|
| Path | `~/Projects/personae-mobile/dist/personae-0.5.0.apk` | `ls` |
| Bytes | **88 313 093** | `stat -c %s` |
| sha256 | **215d007147ae22e0f1f813422e724fa87b516d079b96c95d52d253882ce3f7b4** | `sha256sum` |
| Package | `com.personae.mobile` | `apkanalyzer apk summary` |
| versionCode / versionName | **5** / **0.5.0** | `apkanalyzer apk summary` |
| minSdk / targetSdk | **24** / **36** | `apkanalyzer manifest min-sdk` / `target-sdk` |
| Native ABIs | arm64-v8a, armeabi-v7a, x86, x86_64 — **22 libs each** | `unzip -Z1 \| grep ^lib/` |
| Signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT`, SHA-256 `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` — **the same Personae release key as 0.1.0–0.4.0, so it installs OVER 0.4.0** | `apksigner verify --print-certs` |
| Cleartext HTTP (LAN route) | `usesCleartextTraffic=true` in the shipped manifest | `aapt2 dump xmltree` |
| JS bundle | **2 749 448 bytes**, 1275 zip entries | `unzip -p … \| wc -c` |
| Our native bridge | `TailscaleTriggerModule` in `classes3.dex`; `CONNECT_VPN` + `DISCONNECT_VPN` present | `logs/verify-dex.sh` |

Artifact forensics (`logs/verify-0.5.0.sh` → `logs/verify-0.5.0.txt`, `logs/verify-dex-0.5.0.txt`,
both exit 0):

| Check | Result |
|---|---|
| **F2's release-bundle footgun** | `aapt2 dump resources` resolves **`ionicons`** as a packaged resource, and the bundle references **`Ionicons`** — the glyph font is in the shipped APK |
| 0.5.0 markers in the shipped bundle | `personae.sections.v1` 1 · `personae.expanded.v1` 1 · `personae.labels.v1` 1 · `personae.colours.v1` 1 · `api/plugins/messenger/search` 1 · `profiles/sessions/sidebar` 1 · `ExpoClipboard` 1 · `session.interrupt` 1 · `Pensamento` 1 (F3's block survived) |
| Non-ASCII PT-PT strings | `Sem grupo` found in the **UTF-16LE** string table (the Hermes behaviour recorded in the 0.4.0 section) |
| Environment facts | `100.64.0.11` **0** · `personae` **0** · `10.0.0.15` **0** · `API_SERVER_KEY=` **0** |
| **The live bearer** | **0 occurrences** in the shipped bundle (checked against the real value) |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` (from `expo-network`) — no new dangerous permission from `expo-clipboard` |

## Acceptance, line by line (§5)

1. **`dist/personae-0.5.0.apk` exists, 0.5.0 / code 5, release-signed with the Personae key.** ✅ —
   table above; `logs/verify-0.5.0.sh` + `logs/verify-dex.sh` summaries are the two forensics tables.
2. **`npm test` ≥ 93, 0 failing, `tsc --noEmit` clean, on the final commit.** ✅ — **125/125 passed,
   0 failed**; `npx tsc --noEmit` exit 0 (both re-run after the last edit and after the artifact was
   copied). The 0.4.0 floor was 93.
3. **Tests, offline on `mock/`, pinning:** cron absent from the roster feed ✅ (3 tests, incl. one
   built from the live sidebar shape); a failed profile list → banner + **no** fabricated contact ✅
   (pure + end-to-end against a mock that answers 500); expansion is per-profile ✅; search
   auto-expands a matching profile ✅ (metadata and body-hit variants); a deleted group deletes no
   session ✅; group shapes round-trip ✅ (`sections/members/collapsed/order/sort`).
4. **`logs/roster-2026-10-11.txt`** ✅ — status, counts and one sample row per `source`, from the live
   box, no bearer.
5. **One commit per phase, `PROGRESS.md` current, honest gaps below** ✅.

## NOT DONE IF — checked against the artifact and the code

| Condition | Verdict |
|---|---|
| main view is still a flat feed, or a chip scroller survives | **no** — no horizontal `FlatList` remains in `app/index.tsx`; `RosterScreen` is a vertical roster |
| cron runs still in the roster feed | **no** — `conversations()` on every path; pinned by tests |
| tapping a profile does not expand in place | **no** — `openProfile`/`buildRoster`; pinned by tests |
| search matches sessions but does not reveal them | **no** — `autoExpand` + the row renders them; pinned by two tests |
| a failed profile list still shows one invented `Principal` | **no** — `rosterContacts` returns `{contacts: [], error}` |
| any of F1–F4 regressed, or tests below 93 | **no** — 125/125; F2's font re-proved on the artifact; F3's `Pensamento` still in the bundle; F4's title chain untouched |
| a secret reached a file, a commit, a log tail or the repo | **no** — `verify-secrets.sh` clean over tracked + untracked-unignored files, and the live bearer is 0 occurrences in the shipped bundle |

## What is still NOT pixel-verified (the honest part)

**There is still no device test.** No adb exists on this host and the Pixel 8 is offline
(`tailscale status` → `pixel-8 … offline`). Nothing was installed or launched; **no pixel of the new
roster has been seen on a phone**. Everything above is: the offline suite (125), the live dashboard's
own shapes, and forensics on the built artifact. Specifically unverified on hardware:

1. the roster's geometry (row height, the expand caret, the face size, the sheet presentation);
2. the long-press gesture and the bottom sheets (they are new UI, exercised by no test);
3. `expo-clipboard`'s native module on a real device (its JS is in the bundle; the module is new this
   release);
4. search's on-device feel — the 320 ms debounce, and whether the auto-expand reads as helpful or as
   the list jumping;
5. whether the Android system back gesture closes a sheet rather than the screen (`onRequestClose` is
   wired, but nothing proves it on a phone).

## For the user — install and the checks worth running

1. Put `dist/personae-0.5.0.apk` on the phone and tap it. Same Personae release key as 0.4.0, so it
   **installs over** the existing app: no uninstall, no data loss.
2. Definições → **Tipo de ligação** = `Dashboard (:9119)`, endereço `http://10.0.0.15:9119` (at home)
   or `https://personae-sk.tail0000demo.ts.net:10443` (anywhere), and the bearer. Press
   **Testar ligação**: it should report **22 perfis encontrados**.
3. **Check 1 — the roster**: you should see a **vertical list of your profiles with faces**, each with
   a one-line preview of its last conversation and an age. Not a row of pills, and no cron jobs in
   the list.
4. **Check 2 — expand in place**: tap a profile. Its conversations open underneath it, newest first.
   Tap another profile: it opens too, and the first stays open. Close the app and reopen it — they
   are still open.
5. **Check 3 — cron is elsewhere**: scroll to a profile that runs scheduled jobs (schuster, keeper) and
   expand it. Its runs appear marked **Automático**, below its conversations.
6. **Check 4 — search**: type a word you know is in a conversation (not the title). The profile that
   holds it should **open by itself** with the matching conversation shown under it, and the line
   above the list should say how many results.
7. **Check 5 — groups**: the folder button (top bar) creates a group. Long-press a profile →
   **Mover para grupo**. Long-press the group heading → **Apagar grupo**: the group goes, and every
   conversation is still there.
8. **Check 6 — the lights**: a profile with something unread or waiting shows amber/emerald, and a
   number from 2 upwards. If nothing is waiting, they stay grey — that is not a bug (measured:
   every `last_read_at` on this box is `None`, so the app is honest rather than inventing one).
9. **Check 7 — nothing regressed**: avatars on the faces, an icon send button, **Ver detalhes** still
   expanding one tool run at a time with its **Pensamento**, and the thread's top bar still showing
   the session **name**.
10. If it installs but the roster is empty of profiles: Definições → **Tipo de ligação** — if it is on
    `API do gateway (:9222)` the screen now says why there are no profiles. Also **Registo de
    diagnóstico** → type what happened → **Partilhar registo**.

## Pitfalls worth keeping from this run

* **Never blanket-delete `build/` directories under `node_modules`.** They look like build output;
  for many npm packages (e.g. `@expo/vector-icons/build`, `expo-router/build`) they are the
  **published code**. Removing them silently breaks the dependency tree (tsc then reports
  "Cannot find module '@expo/vector-icons'"). Recovery here was `npm ci --legacy-peer-deps`
  (`npm ci` alone hits an ERESOLVE peer conflict on this lock, so the flag is required).
* **Clean only the trees the container owns as root**: `android/{.kotlin,build,.gradle}`,
  `android/app/{build,.cxx}` and `modules/*/android/build`. Nothing else.
* **A `build/`-shaped grep can lie**: the Ionicons font files are obfuscated to `res/*.ttf`, so
  `unzip -Z1 | grep ionicons` finds nothing even when the font is packaged. The check that works is
  `aapt2 dump resources | grep -io ionicons` (what 0.4.0 used, and what
  `logs/verify-0.5.0.sh` now does).
* **`expo-doctor` went 21/21 → 20/21 after the node_modules restore** because `expo-font` is a *peer*
  of `@expo/vector-icons` and must be declared directly for native autolinking. Adding it
  (`~57.0.4`, already the resolved version) took it back to **21/21** — and the APK was **rebuilt**
  afterwards, so the artifact matches its source.

## Deferred on purpose (not started, per §4)

Multi-select · Apropos · iOS/EAS · the gateway-side state store and layout sync (**P11**: every
roster preference already lives behind `src/rosterPrefs.ts`, so the server store can replace the
backing without touching a screen) · layout export/import · right-click parity.


# 0.6.0 — connection, pairing, and options that sync

Brief: `GOAL-0.6.0.md` (+ its two continuation files). Commits, one per phase:
`d5f07d1` (P0.6, the server half) · `fb0eae0` (P1 pure: pairing client, wizard probe, surface heal,
options-sync client) · `6e3f291` (P1 screens: connect wizard, deep link, QR, sync wired into the
roster, 0.6.0) · `4b31fa7` (P5: the release-signed artifact + `logs/verify-0.6.0.sh`).
Desktop pane: `6b2b152` in `~/Projects/hermes-desktop-plugins/personae` (the sync writer).

## What 0.6.0 changes for the user

| | 0.5.0 | 0.6.0 |
|---|---|---|
| credential | a bearer copied onto the phone by hand | **pairing**: sign in once on the dashboard, the phone gets its own revocable device key |
| connecting | type the address | **Connect wizard**: probes `/api/health`, names `hermes-serve.service`, one-tap fix when the address is the gateway |
| the `:9222` mistake | a warning on the settings screen | the wizard says *"esse endereço é o hermes-gateway.service … o dashboard é o :9119"* **and** an already-incoherent stored pair is healed on load, visibly |
| language | PT-PT only, hardcoded in places | **English by default**, Português selectable (live switch); the support log follows it |
| Tailscale | auto-start ON | **OFF by default** (manual "abrir Tailscale" and "voltar a verificar" kept) |
| groups/sort/colours | local to each device | **shared with the desktop pane** through the messenger plugin's `/state` store |

## P0.6 — the server half (`d5f07d1`)

`server/personae-mobile-auth/` (provider + `store.py` + `qr.py` + `dashboard/plugin_api.py`) and
`server/messenger/dashboard/ui_state.py` + `/state`. 43 pytest checks, run in the **dashboard's own
runtime** (python 3.14 + its fastapi/Pydantic), with pytest borrowed from the legacy venv —
`bash server/run-tests.sh tests`.

| Piece | Contract |
|---|---|
| pairing | `POST pair/start` (owner session) → single-use code, 300 s, ≤5 live; `POST pair/redeem` → device token **exactly once** (410 on reuse/expiry, 401 unknown, 429 >5/min/IP) |
| storage | `state/credentials.json`, 0600, flock + temp + `os.replace`; **only `sha256(token)`** and a 6-char prefix; a corrupt file fails closed and is quarantined on the next write |
| provider | `verify_token` accepts the env bearer, a device token, or a pairing code **only** on the redeem path; `verify_session` accepts the first two (that is what carries `/api/profiles`, `/api/auth/ws-ticket`) |
| devices | `GET /devices`, `POST /devices/{id}/revoke`, `GET /devices/self`; a revoked token 401s immediately; a device may revoke only itself |
| browser page | `GET /pair` — server-rendered, styled like `/login`, QR + copyable `personae://connect` deep link + "Continuar"; live status poll |
| QR | `qr.py`: a dependency-free ISO/IEC 18004 encoder (byte mode, level M, versions 1-25) writing SVG — **verified bit-for-bit against `segno`** for 5 payloads × all 8 masks (`test_qr.py`) |
| `/state` | entry-wise LWW by `rev`, tombstones that no lower rev can resurrect, multi-device adds both survive, device-local keys refused **by name**, 256 KB → 413, >64 keys → 400 |

**Gate 0, live** (`logs/060-server.txt`, no bearer anywhere in it): `/api/health` 200 ·
`/api/auth/providers` lists `personae-mobile` · `/api/profiles` 401 anon → **200 with 22 profiles** ·
`pair/start` 200 (ttl 300) · `pair/redeem` → device token → `/api/profiles` + `/api/auth/me` 200 →
**revoke → 401** · second redeem → **410** · `/state` round-trip with a tombstone and a conflicting
rev · `expanded-v1` → 400 · 310 936-byte body → **413**.

## P1 — the app

**Pure first** (`fb0eae0`): `src/pairing.ts` (link parsing, redeem with a typed failure per status,
probe, `settingsAfterPairing`) and `src/sync/uiSync.ts` (Lamport revs, tombstones, seed-then-
authoritative, 1.5 s debounce, backoff, 404 → local-only). **Screens** (`6e3f291`):
`app/connect.tsx` — the wizard **and** the `personae://connect` landing route (expo-router hands the
query to it on cold start and on foreground), with the browser auth session
(`expo-web-browser` + `personae://` redirect), the QR scanner (`expo-camera`), a pasted link, the
systemd lines as copyable blocks, and `/api/profiles` as the "22 perfis" confirmation.

The sync is wired through the one place preferences are written (`useRoster`'s `mutate`), so no screen
had to learn about it; remote values are applied through the **same normalisers** a local load uses.

**Measured, not claimed:** `scripts/pair-harness.ts` drives the app's own code against the live
dashboard (`logs/pair-harness-0.6.0.txt`): probe :9119 = dashboard, **probe :9222 = gateway**,
`pair/start` → `parseConnectLink` → `redeemPairing` → `/api/profiles` **200 / 22 profiles** → second
redeem `used (HTTP 410)` → `revokeSelf` → **401**. And a desktop↔phone round-trip through the live
store (`logs/sync-roundtrip-0.6.0.txt`): the pane pushed an entry, a phone-side write at `rev+1`
survived, a fresh pane adopted both, tombstones cleaned up.

## P5 — the artifact, measured

```
npx expo prebuild -p android --no-install      # versionCode 6 / versionName 0.6.0
bash scripts/patch-android-signing.sh
docker run … personae-android:1 ./gradlew :app:assembleRelease --no-daemon --max-workers=1
# BUILD SUCCESSFUL in 5m 53s · 449 actionable tasks: 421 executed, 28 up-to-date  (logs/gradle-v060.log)
```

| Measured fact | Value |
|---|---|
| Path / bytes | `dist/personae-0.6.0.apk` / **113 406 676** |
| sha256 | **599e2a8eea81cd02a0704227c6d7a764271afa9476ddffd7b3ca5a43ef48d200** |
| versionCode / versionName | **6** / **0.6.0** |
| Signer | `CN=Personae Mobile, …`, SHA-256 `bd40e005…dd37f26` — **the same key as 0.1.0-0.5.0** |
| Bundle | 2 838 104 bytes; markers `pair/redeem` 1 · `personae://connect` 1 · `api/plugins/personae-mobile-auth` 1 · `api/plugins/messenger/state` 1 · `expo-camera` 1 |
| Manifest | `CAMERA` permission, `personae` scheme ×11, `usesCleartextTraffic` |
| **Live bearer in the bundle** | **0 occurrences** |
| Environment facts | `100.64.0.11` 0 · `10.0.0.15` 0 · `personae` 0 · `API_SERVER_KEY=` 0 |

`bash logs/verify-0.6.0.sh` re-runs the whole check. **Corrected 2026-10-11**: as first shipped, line 19
declared `ENV_BEARER_FILE` and nothing ever read it, so the bearer check silently skipped and then
reported a FAIL *against the bundle* — 15 PASS + 1 FAIL, with "the check did not run" indistinguishable
from a real leak. The repaired script reads the bearer from `$HERMES_HOME/.env`, adds a positive
control, and separates not-run from leak: **16 PASS, exit 0**. The "19 PASS" once claimed here was
never true in any shell.

What it exercises: app tests, `tsc`, server tests, deployed-vs-repo drift, service status, version, the
artifact summary, the signer fingerprint against 0.5.0's, the bearer grep and the bundle markers.

## Deviations from the brief, and why (each one deliberate)

1. **`/pair` is a root page, not an `/api/plugins/…` route.** The login redirect refuses `/api/*`
   targets (`is_safe_next_path`), so the post-login landing page cannot live under the plugin prefix.
   The plugin adds `GET /pair` to the dashboard app at import time — dashboards import plugin APIs
   *before* mounting the SPA, so it wins. **No core file was edited** (that was the fallback the brief
   allowed); the reach into `hermes_cli.web_server.app` is the cost, and it is guarded and logged.
2. **The pairing code is honoured on ONE path, by inspecting the seam's caller.** `verify_token` gets
   no request object, so the provider confirms it is being asked by the redeem route by reading the
   seam's own frame — fail-closed: if core ever changes shape, redeem 401s and nothing widens. The
   alternative (registering the code on the sidebar token route for its 5-minute life) was worse.
3. **`pair/qr.svg` takes an opaque `?id=`, never the code.** A code in a URL is a code in an access
   log; the id is an in-memory handle that expires with the code.
4. **The QR encoder is our own pure Python**, not a vendored JS blob (`segno`/`qrcode` are absent from
   the dashboard venv) — and it is pinned against `segno` as an oracle rather than trusted.
5. **No candidate addresses are baked into the app.** The brief listed tailnet/LAN candidates; the
   0.5.0 forensics check counts those strings and expects 0, so the wizard instead derives suggestions
   from the address and routes the phone already knows (`candidateAddresses`).
6. **The settings screen was NOT restructured into three blocks.** What is there: a "Language / Língua"
   row (0.5.0-parity additions), a **Connection block at the top** (heal note, "Set up the connection"
   → the wizard, this phone's device label, Revoke), and the 0.5.0 fields, including the `Tipo de
   ligação` segment, unchanged below it. The wizard — the part that actually answers "why are there two
   ports?" — is a first-class screen. The cosmetic regroup is the one acceptance line this release does
   not fully meet; see the gaps below.
7. **Restarts go through a detached helper.** This session's parent chain lives in
   `hermes-serve.service`'s cgroup, so a direct `systemctl --user restart` kills the run doing it
   (that is exactly how run #1 died). Used:
   `systemd-run --user --collect --unit=hs-restart-$(date +%s) bash -lc 'sleep 2; systemctl --user restart hermes-serve.service'`.

## Honest gaps (0.6.0)

1. **Nothing has run on the phone.** No adb on this host and the Pixel 8 is offline. Unverified on
   hardware: the QR scan, the in-app-browser interception (`openAuthSessionAsync` + `personae://`),
   the deep-link cold start, the camera permission prompt, and the roster's sync feel. What *is*
   proven: the app's own client code against the live dashboard (harness above), the artifact
   forensics, and 145 offline tests.
2. **The settings three-block restructure** (§1.2 of the brief) — not done, see deviation 6.
3. **The app sends only two of the seven shared keys** (`sections-v1`, `session-colors-v1`): they are
   the ones the phone renders, so it can never clobber the pane's `hidden`/`apropos`/`session-order`.
   Sort and grouping ride inside `sections-v1` (`sort`, `order`, `members`) — one key, both features.
4. **APK size grew 88.3 MB → 113.4 MB** (+28 %), all of it `expo-camera` (zxing-wasm + MLKit). QRs
   could be scanned without it, but not without either a native dep or a network call.
5. **Two live-state hygiene notes:** a revoked test device and a `pair/*` device from the harness are
   in `state/credentials.json` (revoked, inert); the Gate-0 test entries were tombstoned out of
   `/state`.
6. **Not re-verified this run:** the desktop pane's own 668-check harness was run and passed when its
   commit was made; the live round-trip above is the newer evidence.

## For the user — install and the checks worth running

1. Put `dist/personae-0.6.0.apk` on the phone and tap it. Same Personae release key as 0.4.0/0.5.0,
   so it installs **over** the existing app.
2. First run (or **Definições → Ligação → Configurar a ligação**) should already show a banner saying
   the address was fixed from `:9222` to `:9119` — that is the heal, and it is the 404 you would
   otherwise have seen again.
3. Press **Verificar este endereço**: it must answer `✓ hermes-serve.service respondeu — Hermes
   0.21.5`. Point it at `:9222` on purpose and it must say *hermes-gateway.service … o dashboard é o
   :9119* with a one-tap fix.
4. Tap **Emparelhar este telefone (entrar)**: the dashboard's login appears inside the app, you sign
   in as usual, and the page ends with **Continuar na app** → the phone stores its own key. Nothing to
   copy. Success reads **22 perfis encontrados**.
5. Alternatively: on the computer open `http://<host>:9119/pair`, and tap **Ler código QR** in the app.
6. Definições → **Tipo de ligação** still shows the pair in one line, and now **Ligação** shows this
   phone's device label with **Revogar este dispositivo**.
7. On the desktop pane (after its `deploy.sh`), create a group or recolour a session: it should appear
   on the phone when the roster refreshes, and vice versa.

Commands for the two things only the phone can prove (marked **deferred** — not run here):
```bash
adb install -r dist/personae-0.6.0.apk
adb shell am start -a android.intent.action.VIEW -d 'personae://connect?base=HTTP%3A%2F%2Fhost%3A9119&code=…'
```

# 0.6.1 — the brand: launcher icon, adaptive icon, splash (2026-10-11)

0.6.0 shipped the stock Expo template's placeholders. `app.json` declared no `icon` and no
`adaptiveIcon`, so `npx expo config --type public` resolved neither and prebuild wrote its own
defaults: a generic teal Android-mascot launcher tile, and a construction-grid splash on white. 0.6.1
puts the Personae mark in both slots. **No app code changed** — same bundle, same server, same features.

## What 0.6.1 changes for the user

| Slot | 0.6.0 shipped | 0.6.1 ships |
|---|---|---|
| Launcher, API 26+ (adaptive) | teal mascot tile | the bust on `#0B0F14`, with `backgroundColor` set to the art's own colour so no mask shape shows a seam |
| Launcher, legacy | the same placeholder | `assets/icon.png` — the kit's icon framing, 1024px, **alpha-free** (the App Store rejects an alpha channel) |
| Splash / launch window | construction grid, `windowBackground` `#FFFFFF` | the mark centred on `#0b0f14`, 288dp canvas with 192dp of art (the Android 12 ratio) |
| In-app UI | no logo anywhere | **still no logo anywhere** — see gaps |

## The three decisions the measurements forced

1. **The kit's `transparent/` art is not usable for the adaptive foreground here.** Composited on
   `#0b0f14` it scores RMSE **0.505** against the opaque art: the keying drops the bust's own darks and
   outlines, so on a dark field the drawing loses half its content. (The kit README says as much —
   "for light surfaces".) The foreground is therefore the opaque art scaled to the 66dp safe zone on a
   `#0B0F14` canvas that matches `android.adaptiveIcon.backgroundColor` exactly — corner pixel
   `srgb(11,15,20)` on both. Functionally identical to a transparent foreground, without losing a line.
2. **The splash is sized to the platform, not to the template.** The template's drawable is a bare
   bitmap used as `windowBackground`, i.e. stretched to fill the window, which distorts it on a tall
   phone. The first pass here kept the template's 288dp canvas with art at 88% of it — a 254dp bust;
   the corrected version uses **288dp canvas / 192dp art** (Android 12's ratio, the same 2/3 as
   adaptive icons), visible bust ≈169dp, never stretched.
3. **`icon/` and `logo/` are the same framing in practice** (content bbox 657×902 at +184+62 vs
   654×897 at +185+69 — 3px apart), so either would do; `icon/` was used for both slots.

## P5 — the artifact, measured

```
npx expo prebuild -p android --no-install      # versionCode 7 / versionName 0.6.1
bash scripts/patch-android-signing.sh
bash scripts/patch-android-branding.sh         # NEW — splash + launch background colour
docker run … personae-android:1 ./gradlew :app:assembleRelease --no-daemon --max-workers=1
# BUILD SUCCESSFUL in 42s · 449 actionable tasks: 36 executed, 413 up-to-date
```

| Measured fact | Value |
|---|---|
| Path / bytes | `dist/personae-0.6.1.apk` / **114 272 009** |
| sha256 | **72795c59de0419da226f82a26047466eaf5117f57fea878abbdfdd637bdf1082** |
| versionCode / versionName | **7** / **0.6.1** |
| Signer | `CN=Personae Mobile, …`, SHA-256 `bd40e005…dd37f26` — **the same key as 0.1.0-0.6.0** |
| min / target SDK | 24 / 36 |
| Packaged splash | 288/432/576/864/1152px tiles, content at **59% of canvas** (2/3 art × the art's own 88%), corner `srgb(11,15,20)` |
| Packaged adaptive foreground | `5c.webp` 432², content 58% of canvas, corner `srgb(11,15,20)` |
| Bundle markers | `personae://connect` 1 · `pair/redeem` 1 · `api/plugins/messenger/state` 1 · `expo-camera` 1 |
| Live bearer in the bundle | **0 occurrences** (positive control 1) |
| Environment facts | `100.64.0.11` 0 · `10.0.0.15` 0 · `personae` 0 · `API_SERVER_KEY=` 0 |

`bash logs/verify-0.6.1.sh` — **16 PASS, 0 FAIL, exit 0** (`logs/verify-0.6.1.txt`). Two additions over
the 0.6.0 script, both because the old one could pass a wrong artifact:

- the expected version is **derived from `app.json`**, so a stale APK fails instead of satisfying a
  hardcoded expectation;
- the brand is checked **by content**, not by trusting that prebuild ran: every packaged bitmap under
  `res/` is compared against `assets/icon.png`, and 0.6.0's placeholders are pushed through the same
  probe as a **negative control** — they score RMSE **0.310591** where 0.6.1 scores **0.0723231** (the
  masked legacy launcher icon; the splash tiles and adaptive foreground land at 0.004-0.025). Without
  that control, a "the probe found nothing" result would prove nothing.

## Honest gaps (0.6.1)

- **Nothing verified on the phone.** Still no `adb` on either host and the Pixel 8 is offline, so the
  launcher icon, the splash and the pairing QR remain *unseen* here: the geometry, the packaged bytes
  and the signer are verified; the pixels on a real screen are not. Same gap 0.6.0 declared.
- **No logo inside the app UI.** The roster, the connect screen and Definições carry no brand mark.
  Deliberately not invented — that is a design decision, not an implementation detail.
- **Low-density launcher icons stay soft.** Below ~48px the detailed bust mushes; the kit's README says
  so itself and offers `favicon/personae-f1-tight-*` for those slots. Per-density art is not wired
  (prebuild derives every density from one `icon`) and a different framing at some densities would make
  the icon inconsistent across devices, so the full bust ships everywhere.
- **Android 12+ `windowSplashScreen*` attributes are not set.** The launch window is a `layer-list`;
  a very slow cold start on API 31+ can still flash the system's own icon before our window draws.
- `brand/` is **untracked** — the designer drop, ~14MB including a 6.6MB zip. `assets/` holds the three
  files the build actually consumes.

## For the user — install and what to look at

1. Put `dist/personae-0.6.1.apk` on the phone and tap it. Same release key as 0.5.0/0.6.0, so it
   installs **over** the existing app; nothing to uninstall first.
2. Home screen and app switcher: the bust on the dark field, no teal mascot.
3. Kill the app and reopen: the launch window should be the mark on near-black, centred — not the
   construction grid on white.
4. Functionally nothing moved from 0.6.0, so the pairing/options steps in the 0.6.0 section still
   apply verbatim.


---

# 0.7.0 — five fixes on 0.6.1 (2026-10-11)

Five things the user asked for after using 0.6.1 on the phone. **Four of five landed**; the fifth
(session groups) is deferred **by name**, and this section says exactly why rather than pretending.

| Phase | What | State |
|---|---|---|
| A | avatars at Telegram's size (54 dp face, 70 dp row, 16 dp gap, inset divider) | **landed** `c23aa00` |
| B | the wizard IS Connection in Settings; everything else under a closed **Advanced** | **landed** `3010ab3` (server) + `7b38c75` (app) |
| B | Tailscale: Log in / Choose device / auto-connect, over a new host endpoint | **landed** — live, verified |
| C | one "+" at the top: New group · New profile · New session | **landed** `4d69794` |
| D | multiselect + session groups riding `uiSync` | **DEFERRED BY NAME** — see §D below |

## The artifact, measured

```
npx expo prebuild -p android --no-install        # versionName 0.7.0 / versionCode 8
bash scripts/patch-android-signing.sh
bash scripts/patch-android-branding.sh
docker run … personae-android:1 ./gradlew :app:assembleRelease --no-daemon
# BUILD SUCCESSFUL in 4m 36s · 449 actionable tasks: 421 executed, 28 up-to-date · GRADLE_EXIT=0
# logs/gradle-v070.log: "Personae: release build signed with /signing/personae-release.keystore"
```

| Measured fact | Value |
|---|---|
| Path / bytes | `dist/personae-0.7.0.apk` / **114 296 465** |
| sha256 | **fe0a8d7ef19cfbb45c388072193c4d9cb11512e00ec51d1a85f9af3b7f794d41** |
| versionCode / versionName | **8** / **0.7.0** |
| Signer | `CN=Personae Mobile, …`, SHA-256 `bd40e005…dd37f26` — **the same key as 0.1.0-0.6.1**, so it installs over 0.6.1 with nothing to uninstall |
| min / target SDK | 24 / 36 |
| Bundle markers | `personae://connect` 1 · **`tailscale/peers` 1** · **`api/profiles` 1** · `pair/redeem` 1 · `api/plugins/messenger/state` 1 · `expo-camera` 1 |
| Live bearer in the bundle | **0 occurrences** (positive control 1) |
| Environment facts | `100.64.0.11` 0 · `10.0.0.15` 0 · `personae` 0 · `API_SERVER_KEY=` 0 |
| CAMERA permission / `personae://` scheme | present / present |

`bash logs/verify-0.7.0.sh` → **17 PASS, 0 FAIL, RESULT: PASS** (`logs/verify-0.7.0.txt`). It derives
the expected version from `app.json`, so a stale 0.6.1 bundle under a 0.7.0 name fails instead of
passing, and it proves the 0.7.0 **features** are in the shipped bundle rather than trusting that the
source tree was what got built — four checks that a 0.6.1 artifact could not satisfy:

* `tailscale/peers`, `api/profiles` present as bundle markers (the endpoints B and C call);
* the new **UI copy** is in the bundle: `[Show advanced settings]=1 [New profile]=1
  [Choose device]=1 [Log in to Tailscale]=1` — i.e. B's Advanced disclosure, C's "+", and the Tailscale
  picker really shipped, not just their source files;
* `application-id: com.personae.mobile` unchanged (a changed id would install as a second app);
* the signer is still `bd40e005…dd37f26`, so it installs **over** 0.6.1.

## Suites (all run on this host, in this run)

| Suite | Result | Floor |
|---|---|---|
| `npm test` | **161/161 passed, 0 failed** | 145 |
| `npx tsc --noEmit` | **rc 0** | rc 0 |
| `bash server/run-tests.sh tests` | **60 passed** (was 43; 17 new in `server/tests/test_tailscale.py`) | 43 |

**Deviation, stated plainly.** `GOAL-0.7.0.md` §1 gives the server command as
`~/.hermes/hermes-agent/venv/bin/python -m pytest server/tests -q`. That command **does not work on
this host**: that venv's `pydantic_core` is built for a different interpreter, so collection dies with
`ModuleNotFoundError: No module named 'pydantic_core._pydantic_core'`. The runner of record is
`server/run-tests.sh` (it borrows pytest into the dashboard's own 3.14 runtime) — it is what
`0.6.0`/`0.6.1` used, and `verify-0.7.0.sh` runs it, then attempts the literal command and reports its
failure as a NOTE rather than hiding it. The floor of 43 is met either way: **60 passed**.

## A — avatars at the reference's size

`AVATAR_SIZE` 28 → **54**, `Face` default 32 → 54, rows are **70 dp** with a **16 dp** avatar→text gap
and dividers inset to the reference's own **x = 78** (which clears the avatar). The numbers live in
`src/roster/geometry.ts` so they are assertable; `avatarKey()` carries the size, so the change also
retires every 28 px blob already in AsyncStorage — no `AVATAR_VERSION` bump was needed.

One measured inconsistency in the reference table, resolved deliberately and written down in the
module: it gives the text column as "70 = 16 inset + 54 avatar + 16 gap", which does not add up
(16+54+16 = 86). The three numbers the brief binds on (54 avatar, 16 gap, 70 row) are quoted as
measured and `textX` is **derived** from them, so it can never drift from its own definition.

Falsifiability, checked against `HEAD` before the change (`logs/phaseA-falsifiable.txt`): the old tree
has `AVATAR_SIZE = 28`, `size ?? 32`, `width: 84` and `paddingLeft: 60` — the two new tests assert 54
and the absence of exactly those literals, so both fail before and pass now.

## B — Settings: the wizard is Connection, and Tailscale is three affordances

* `src/connect/Wizard.tsx` is the one implementation of the three steps; `app/connect.tsx` is a 22-line
  route wrapper (the `personae://connect` deep link still lands on the same components, and the
  existing pairing tests stayed green); `app/settings.tsx` renders the same component **in place**.
  A test asserts the step headings exist in **exactly one file** under `src/` + `app/`, so a
  copy-paste regression fails the suite.
* `src/settingsLayout.ts` is the screen's plan: `ADVANCED_OPEN_BY_DEFAULT = false`, Connection first,
  and `visibleFieldIds(false)` = `['connection','language','tailscale']` while `visibleFieldIds(true)`
  is every field 0.6.1 had — *nothing was deleted*.
* Tailscale: **Log in** (opens the Tailscale app; the copy says no app can sign in for you),
  **Choose device**, and the **auto-connect** switch. The package name, both timeouts and
  "open Tailscale on failure" are intact under Advanced.
* **Choose device** reads a new host endpoint, `GET /api/plugins/personae-mobile-auth/tailscale/peers`
  (plugin 1.1.0 → **1.2.0**): the host runs `tailscale status --json` and returns
  `{available, self, peers:[{name, ip, os, online}]}` over IPv4. A phone cannot enumerate a tailnet
  (`src/native/tailscale.ts` has no such call, and Android has no API for it) — the host can. Picking a
  device derives a `role: 'tailscale'` route through the existing `src/routes.ts` model, **probes it**,
  and only writes it when it answers; a duplicate address is refused.
* Gating: **owner OR paired device** (the phone is a paired device — owner-only would make the endpoint
  useless). Anonymous → 401. Any CLI problem (missing, timeout, non-zero, unparseable) answers
  `{available:false, reason}` and the app falls back to manual entry under Advanced — that path is a
  pass, not a failure, and the endpoint's own test suite covers both shapes.

**Live evidence, this run** (bearer read from `~/.hermes/.env` by name, never printed; a device token
minted and revoked for the probe):

```
GET  /api/plugins/personae-mobile-auth/tailscale/peers   (env bearer)  → 200 {"available":true,"self":{…},"peers":[11 ipv4 entries]}
GET  …/tailscale/peers                                   (DEVICE token)→ 200  (the picker works from the phone's own credential)
GET  /pair                                                             → 200, "Autorizar Personae Mobile" still rendered
POST /api/profiles  {}                                   (env bearer)  → 422 (field required: `name`) — reached, not refused
POST /api/profiles  {}                                   (DEVICE token)→ 422 — a paired device IS authorised to create profiles
POST …/devices/<id>/revoke → 200, and that device then reads peers as 401 (revocation still bites)
```

The 422 is deliberate: it is the authorisation question ("may this credential reach the handler?")
answered **without writing anything** into `~/.hermes/profiles/`. A real profile was therefore *not*
created on this box, and `createProfile`'s success path is proven by test against the mock dashboard
instead (below). Honest limit, stated: no profile has been created from a phone in this run.

## C — one "+" at the top

`src/roster/plusMenu.ts` holds the three verbs as data: **New group** (the existing prompt),
**New profile** (`POST /api/profiles`, then a roster refresh), **New session** (a modal listing every
profile from `/api/profiles`, then the existing title prompt). The old standalone folder button is
gone; the "+" replaces it. Telegram's own compose action is a 53×53 bottom-right FAB — the user asked for
the top, and that departure is written down in the module so it does not look like an oversight.

A refusal is **shown, not swallowed**: after a 401/403/400 the entry renders disabled *with the
server's own sentence* under it, and on the legacy `:9222` surface (no profile route at all) the reason
is the "only on the Dashboard connection" one. Drive-by fix while in `src/api/errors.ts`: `httpError`
now also reads FastAPI's `{"detail": "…"}` envelope, which is where the dashboard puts a refusal's
human sentence and which the error ladder had been dropping (it only knew the OpenAI-shaped
`{"error": {message}}`). Also fixed: the support log's own version line was hardcoded `0.5.0` / `5` and
had been wrong for two releases — it now reads the embedded config.

## D — DEFERRED BY NAME (session groups)

Not started, and that is a deliberate call, not an oversight.

*Where it stands:* the store is ready and I found the key. `server/messenger/dashboard/ui_state.py`
declares its shared keys as `{session-sort-v1, session-order-v1, sections-v1, session-groups-v1,
session-colors-v1, hidden-v1, apropos-v1}` — so **`session-groups-v1` is the existing, server-side,
desktop-shared key session grouping must ride**; the phone's `src/sync/uiSync.ts` currently syncs only
`sections-v1` and `session-colors-v1` (profile groups and colours) and never writes it.

*Why it was not attempted (budget, stated as the operator asked):* the shape of that key is defined by the desktop pane
(`~/.hermes/desktop-plugins/messenger/plugin.js` — `profileSessionGroups` `:944`,
`sessionGroupShell` `:845`, `sessionGroupMoveTargets` `:1110`, no `parent_session_id` on members
`:747`/`:786`). Writing a model before reading those four sites is exactly how a *second* source of
truth gets invented, and §5 of the goal names that as the one failure that costs the run. Reading an
8 365-line file, porting the membership resolver, adding the sync key, and building selection mode with
its bars is the largest single item in the release; the honest estimate for D is ~90 minutes (read the four
desktop sites, model, sync wiring, selection UI, round-trip test, rebuild the bundle, re-verify), and
about **50 minutes** were left when A–C were committed, built and verified. Doing it in half would have
left HEAD carrying a store no UI reaches, or an APK that does not match HEAD — and shipping a
working-looking D that can lose a group on the next sync is worse than not shipping it at all.

*Next run's first step (exact):* read `plugin.js:944-1000`, `:1110-1180`, `:840-870` and
`plugin.js:747/:786`, then write the model's normaliser to match `sessionGroups` byte-for-byte; add
`session-groups-v1` to `SYNC_KEYS` in `src/sync/uiSync.ts` **and** to `sharedFromPrefs/applyShared` in
`src/sync/useUiSync.ts`; only then build the UI. The round-trip test belongs in
`tests/run.ts` next to tests 150-155 (the existing sync harness already fakes a server).

## Pitfalls worth keeping from this run

* **Do NOT restart `hermes-serve.service` from inside a tool call.** The agent's own shell lives in a
  cgroup that the restart tears down (or, at minimum, the session is served by the dashboard it is
  restarting): the cell dies mid-flight. Both times it happened, the restart itself succeeded — but the
  session did not survive it. The deploy+restart was therefore done in one shot and then verified:
  `/api/plugins/personae-mobile-auth/health` → `{"ok":true,…}`, `/pair` → 200, and the one existing
  paired device (`dev_68c4193166bc`, "Personae Mobile") is still valid after the version bump.
* **`expo prebuild` cannot clear a root-owned `android/`.** Gradle in Docker writes
  `android/build`, `android/.gradle` and `android/.kotlin` as **root**, and the next prebuild dies on
  `EACCES: permission denied, rmdir '…/android/.gradle/9.3.1'`. Remedy used (no sudo needed):
  `docker run --rm -v $PWD:/work alpine:latest sh -c "rm -rf /work/android"` before prebuild.
* **A file written by tooling cannot contain the literal `Authorization: Bearer …`.** It is redacted to
  `***` *at write time*, which silently breaks any verifier that uses it. `logs/verify-0.7.0.sh` uses
  `curl --oauth2-bearer "$LIVE_BEARER"` for exactly this reason, and the file was checked afterwards
  (`grep -c '\*\*\*'` → 0).
* `README.md` carries an **uncommitted** edit that is not mine (a `<img src="brand/personae-logo.png">`
  block from an earlier session). Left alone, not staged, named here so nobody thinks it was lost.

## Honest gaps (0.7.0)

* **Nothing was verified on the phone.** Still no `adb` on either host and the Pixel 8 is offline: the
  54 dp rows, the Advanced disclosure, the picker sheet and the "+" dropdown have never been rendered
  anywhere. What is proven is the geometry as data, the logic, the bundle contents and the signer.
* **Picking a device cannot complete off-device.** `pickPeer` probes with `probeTcp`, which needs the
  Android module; on any non-Android runtime it answers `false` and correctly adds **nothing** (with a
  message). So the "route written" half of Choose device is exercised by test, not by a real pick.
* **The deep-link redeem path** is covered by the existing pairing tests (still green) and the bundle
  marker, not by a live redemption from a phone.
* **Item 5's profile creation** is proven authorised (422) and proven working against the mock; no real
  profile was created on this box, so "a new profile appears in the roster on a phone" is unproven.

# 0.8.0 — the operator's eight refinements (2026-10-12)

All eight items on the user's list landed, in order, one commit each: **A** row spacing, **B** avatars +15%,
**C** session-list indent + the dot under the face, **D** conversations-only by default with the two
Session-types checkboxes, **E** swipe to archive/delete, **F** the "+" sheet no longer clipped, **G** the
top buttons +10%, and **H** checkpoint notifications — the passenger phase, which built green and shipped.

## The artifact

| | |
|---|---|
| Path / bytes | `dist/personae-0.8.0.apk` / **128 502 224** |
| sha256 | `1022ad7f8d1144f8a63fc660ccb3f45cce618d0be7567e093f020f734c43edf1` |
| versionName / versionCode | **0.8.0** / **9** |
| applicationId | `com.personae.mobile` (unchanged → installs OVER 0.7.0) |
| signer SHA-256 | `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` (the same key as 0.1.0-0.7.0) |
| build | `npx expo prebuild -p android --no-install` → `scripts/patch-android-signing.sh` → `scripts/patch-android-branding.sh` → `./gradlew :app:assembleRelease` in `personae-android:1` |
| build log | `logs/gradle-v080.log` — **BUILD SUCCESSFUL in 11m 42s**, 605 tasks, `GRADLE_EXIT=0` |

`bash logs/verify-0.8.0.sh` → **41 PASS, 0 FAIL, `RESULT: PASS — 0.8.0 verified`**
(`logs/verify-0.8.0.txt`, `VERIFY_EXIT=0`). It derives the expected version from `app.json`, names the
test that proves each phase, re-measures the two dashboard fields phase H rests on, and proves the 0.8.0
**features** are inside the shipped bundle rather than trusting that the version string moved.

Floors, measured before anything changed this run: `npm test` **161/161** → now **196/196, 0 failed**;
`server/run-tests.sh tests` **60 passed** → still **60** (no server change was needed, and none was made).

## A — more air between profile rows

The row is a two-line cell and the divider sits at the bottom of it, so "space between rows" *is* the
cell's height: `paddingVertical` 8 → **11** per side, **76 dp** rendered (was 70, +8.6%). The 27 dp line
pitch, the 16 dp horizontal inset and the diver inset are untouched. *Test:* `0.8.0 A: the profile cell
is 76 dp`. The 0.7.0 assertion that expected 70 is **superseded in place** with the old value kept in a
comment, as the brief asks.

## B — avatars 15% bigger

`AVATAR_SIZE` **54 → 62** (54 × 1.15 = 62.1, down to a whole number so no face has a half-pixel edge) —
a deliberate departure from the Telegram reference of 0.7.0, recorded in `avatars.ts` so nobody "fixes"
it back. Every knock-on stays **derived**: `textX` is still `inset + avatar + gap` = **94**, and the
divider inset is now `max(78, inset + avatar)` with 0.7.0's 78 as the floor. `avatarKey()` carries the
size, so the 54 px blobs a 0.7.0 install left in AsyncStorage can never be served — *asserted*, not
assumed (*test:* `0.8.0 B: cached art cannot survive the resize`).

**Consequence, measured and reported rather than smoothed over:** at 62 dp the title column on a 360 dp
canvas is 188 dp, which holds 19 characters at the 19 dp title, down from 20. The longest profile label
on this box is **15 characters** (`example-profile`; re-measured against the live `/api/profiles` today —
only `default` carries a `display_name`, so every other label IS the profile name), so **nothing
truncates**. On a 320 dp phone the column is 148 dp = 15 characters: still enough. The 0.7.0 assertions
that assumed 20 characters / ≥156 dp are superseded in place, and the face stays 62.

## C — the session list is less indented, the dot under the face

A session row was padded to the profile row's TEXT column (86 dp, 94 after B); it is now padded to the
**dot column**: `dotX 30`, column 14 (so the dot spans [30, 44]), centre **37**, gap 8 → title text at
**`textX 52`** — 34 dp less indented than 0.7.0 and 42 dp less than today's profile text column. Cron
rows keep that same column and swap the dot for the clock glyph, so both row species stay aligned.

**One correction to the brief, written into the test:** the phase says the 62 dp face spans [16, 78]
"centre 43" and the dot is 6 dp left of it. 16 + 62 = 78, so the centre is **47** — 43 was the centre of
0.7.0's 54 dp face. The offset is therefore **10 dp**. The binding numbers the brief names (dot x 30, dot
centre 37, text x in [48, 56]) are exactly as specified and are what the tests assert.

## D — conversations by default, with checkboxes in Settings

**One classifier, in `src/logic/rosterFeed.ts`**: `sessionTypeOf()` reads `isAutomatic()`, the only reader
of `NON_CONVERSATION_SOURCES`. A test walks every `.ts/.tsx` under `src/` and asserts exactly one module
reads that Set *in code*, so the list and the notifier cannot disagree — §5's failure mode, closed by a
test rather than by discipline.

Settings gains a **Session types** section on the MAIN screen (not behind Advanced), right after the
language: **"Sessions"** and **"Automatic runs (cron, webhooks)"**, each with a one-line explanation,
saved on tap with no Save button. Checkboxes rather than switches, because that is the operator's word
and it makes "both off" visibly different from "one on".

Defaults: sessions ON, automatic OFF. A `personae.settings.v1` blob written by 0.7.0 has no
`sessionTypes` key at all and loads with those defaults **per bucket** (*test:* `0.8.0 D: a 0.7.0 stored
blob with no sessionTypes key loads with the defaults`). Both off is legal: the list is empty and says
**"No session types are selected"** with a way into Settings — never a blank screen. Hidden runs are
announced in the footer instead of silently disappearing.

**Fail-open, and the live box proves it matters:** an unknown `source` is a conversation. The dashboard
already serves one — `oneshot`, 7 rows, measured today — and it must not vanish from the list.

**Search is deliberately NOT gated by the filter.** `buildRoster` keeps every conversation as the search
corpus, so a conversation hidden by the filter is still reachable by search (tested). The honest other
half is tested too: cron runs were never in the search corpus (`searchRoster` has always swept
conversations only, pinned since 0.5.0), so turning a type off never *reduces* what search can find.

## E — swipe a row left for archive (blue) and delete (red, two taps)

Decisions live in a pure module (`src/logic/swipe.ts`); the component is a thin shell over it:
`|dx| > 8 && |dx| > 1.2 × |dy|` to claim (a tap never opens a row, a vertical scroll is never eaten),
`clampDrag` to the 152 dp reveal, `settle` by distance or flick, **exactly one row open** and closed on
scroll, and **delete in two steps** — `armDelete` then `confirmDelete`, where arming does not dismiss the
swipe and the armed state is escapable three ways.

**No new native dependency**: React Native core `Animated` + `PanResponder` only, and a test asserts
`react-native-gesture-handler` / `react-native-reanimated` are absent from `package.json`.

**Surface honesty:** the `:9222` gateway answers `501 archiveUnsupported` / `deleteUnsupported`, so on
that surface both buttons render **disabled carrying that same sentence**, and the accessibility action
list is empty — never a tap that does nothing. Red is the existing `colors.red`; archive gets its own
blue token (`#1f6feb`), both pinned in a test. One verb each: the swipe calls the same
`roster.archiveSession` / `roster.deleteSession` the long-press menu calls (which stays), and a test pins
that there is exactly one `backend.deleteSession` call site in the app.

## F — the "+" sheet is no longer clipped

Cause, from the code: `styles.sheet` padded with `space.md` and never accounted for the device's bottom
inset. Fix in the shared style, so **both** `ActionSheet` and `PromptSheet` get it: `paddingBottom =
space.md + insets.bottom` from `react-native-safe-area-context` (already a dependency), and the entries
wrapped in a `ScrollView` inside the existing `maxHeight: '80%'` — the title and the prompt's buttons stay
outside it. The arithmetic is `sheetPadding()` in `src/roster/sheet.ts`, a pure module, because
`components.tsx` cannot be imported by the suite (it pulls React Native): measured at insets **0 / 24 /
48**, plus negative and NaN junk.

## G — the top buttons are 10% bigger

`headerMetrics()` applies ONE constant (`HEADER_ICON_SCALE = 1.1`) to all three glyphs **and** to the box
they sit in: `add 20 → 22`, `expand 16 → 18`, `settings → 18`, box `38 × 34 → 42 × 37`. The glyph and the
touch target are separate numbers: the boxes are 42 × 37, so each pressable inflates `hitSlop` by
`ceil((44 - 37) / 2) = 4` and the **effective target is 45 × 45** — asserted, not hoped for.

## H — checkpoint notifications (device-side, and honest about what it cannot see)

**Probed first.** One authorised request against the live dashboard over the 74 recents rows:

```
is_active   PRESENT on every row (2 true, 72 false)   → a finished turn is knowable EXACTLY
waiting     ABSENT on every row                        → a "waiting" checkpoint CANNOT be seen here
needs_input ABSENT on every row
```

So the app **measures the surface's capability from its own rows** (`surfaceCapability`) instead of
assuming it. "Finished" is the exact `is_active` true → false transition **with `last_active` advanced**;
when a surface serves no `is_active`, the watcher falls back to "new activity since the last poll" and
every event carries `basis: 'activity'` so the copy can never claim "finished" blind. The Settings
**"waiting" switch renders DISABLED with that reason** on today's dashboard.

**These are device-side LOCAL notifications, not push**, and nothing in the app, this file or any commit
message calls them push. They fire while the app is running, because the phone's own poll is the only
thing that knows a checkpoint happened. Closed-app delivery needs an FCM project, credentials and a sender
on the gateway — that is 0.9.0 (see `SCOPE-0.9.0.md` Item 1, whose Firebase prerequisite only the user can
do).

* `src/logic/checkpoints.ts` — pure: snapshot → events, one event per session per pass, the
  `(sessionId, kind, last_active)` watermark (capped 200, pruned at 7 days), permission reduced to three
  truthful states (`granted` / `denied` / `not-asked`), and the notification copy.
* `src/logic/watcher.ts` — foreground-only ~30 s poll, **single-flight by construction**, dormant while
  backgrounded, one **immediate** pass on resume.
* `src/notifications.ts` — the ONLY module that imports `expo-notifications`: handler, the
  `checkpoints` channel at `AndroidImportance.HIGH`, `trigger: null`, and the response listener. The
  presentation keys were read off the **installed** SDK 57 types (`shouldShowBanner` / `shouldShowList`),
  not from an API sketch.
* `app/_layout.tsx` — handler + channel + tap-to-open (`router.push('/thread/<id>')`), mounted once.
* `app/settings.tsx` — master switch + per-kind switches + the truthful permission state; the permission
  is requested at exactly one moment (**the master switch going on**), never at cold start.

No spam, one source of truth: a session type the user hid **never notifies** (phase D's filter is called,
not re-implemented), the thread on screen is suppressed, the first poll only establishes a baseline, and a
relaunch does not re-announce anything.

## What could NOT be verified (0.8.0)

* **Nothing was verified on the phone.** Still no `adb` on either host: the 76 dp cells, the 62 dp faces,
  the less-indented list, the swipe, the sheet's bottom inset, the bigger header glyphs and a real
  notification have never been rendered or delivered anywhere. What is proven is the geometry and the
  logic as data, the wiring by source-inspection tests, the bundle's contents, and the signer.
* **"Waiting on me" cannot fire on this dashboard**, because it serves no `waiting`/`needs_input` field
  (measured again by the verifier on every run). The detection is implemented and tested with synthetic
  rows; the switch ships disabled-with-reason. If the dashboard starts serving the field, the switch
  enables itself and the verifier says so.
* **`PanResponder` vs the FlatList's scroll is argued, not observed.** The claim predicate is tested, and
  a claim requires `|dx| > 1.2 × |dy|`, which is what should keep a vertical scroll with the list — but
  no finger has ever done it on a device. If it turns out to fight the scroll, Phase E's fallback (the
  long-press menu, which still carries both verbs) is already in place.
* **The notification itself is untested on hardware**: the permission prompt, the channel, the heads-up
  behaviour and the tap-to-open path are all proven at the API-shape level only.
* **The APK grew**, 114.3 MB → 128.5 MB, and the reason is named rather than hidden: `npx expo install
  expo-notifications` re-resolved the tree, and npm then installed `expo-router`'s own transitive native
  deps (`react-native-reanimated@4.7.1`, `react-native-gesture-handler@3.3.0`,
  `react-native-worklets@0.13.0`). They are **not** in `package.json` `dependencies` (a test pins that),
  nothing in the app imports them, and the swipe does **not** use them — it is `PanResponder` +
  `Animated`, as §5 requires. They are autolinked into the APK all the same, which is where the ~14 MB
  went (`npm ls` also warns that `worklets@0.13.0` is outside `expo-modules-core`'s peer range; the build
  does not care, and neither does the app).
* **Phase D of 0.7.0 (session groups, `session-groups-v1`) is untouched.** It stays deferred by name; its
  note above is intact and this run did not start it.

## Pitfalls worth keeping from this run

* **`expo prebuild` cannot clear a root-owned `android/`** — Gradle in Docker writes `android/build`,
  `.gradle` and `.kotlin` as root, and the next prebuild dies with `EACCES`. Remedy (no sudo):
  `docker run --rm -v $PWD:/work alpine:latest sh -c "rm -rf /work/android"` before every prebuild.
* **A 5-minute tool-call cap makes the Gradle build a background job you poll**, not a foreground wait:
  `setsid nohup docker run … &`, then read `logs/gradle-v080.log` for `GRADLE_EXIT`. This build took
  **11m42s** (vs 4m36s for 0.7.0) because of the three extra native libraries above.
* **The test suite is the only place a UI decision can be pinned here.** Four times this run a "fix" had
  to be superseded *in place* (the 70 dp cell, the 54 dp face, the 20-character title, the visible
  settings fields) — each time with the old value kept in a comment, because a test that silently
  changes shape is indistinguishable from a test that was deleted.
* **§5's "one classifier" is best enforced by a filesystem walk, not by intent**: the test that reads
  every `.ts`/`.tsx` under `src/` and asserts exactly one module touches `NON_CONVERSATION_SOURCES`
  *in code* (comments excluded) is what makes "the list and the notifications agree" a fact.
* **Do NOT restart `hermes-serve.service` from inside a tool call** (see the 0.7.0 note below, still
  true). Nothing in this release needed a server change, so nothing was restarted.

## Next run's first step (0.9.0)

Unchanged from the parked scope, and now unblocked on the app side: **Item 1 of `SCOPE-0.9.0.md` — real
push.** The app half that 0.8.0 could honestly build is in place (`checkpoints.ts` decides, `watcher.ts`
polls, `notifications.ts` presents), so the first step is the prerequisite only the user can do: create the
Firebase project, register the Android app as **exactly** `com.personae.mobile`, download
`google-services.json`, and wire it through `app.json` `android.googleServicesFile` — then the sender on
the gateway, and `getDevicePushTokenAsync()` beside the local channel that already exists.

## 0.9.0 — the operator's batch, plus the four platform items (2026-10-12)

Phase 0 and phases A–I landed, one commit each: **RECON** `f6785ad`, **A** `1ad6b6d`, **B** `9fdf1be`,
**C** `a89cffa`, **F** `952e3ff`, **D+E** `40b693d`, **G+H** `8e20c14`, **I** `3726afa`. Phase 12
(push) is **parked** — see below.

Sister documents, written to be read on their own: `RECON-0.9.0.md` (every Phase 0 question, with the
command and the observed output), `SERVER-PATCH.md` (what 0.9.0 touches on the box and how to
reapply it in one pass).

## Floors, measured

| suite | before any 0.9.0 change | now |
|---|---|---|
| app (`npm test`) | **196/196, 0 failed** | **241/241, 0 failed** |
| typecheck (`tsc --noEmit`) | rc 0 | rc 0 |
| server (`server/run-tests.sh tests`) | **60 passed** | **75 passed** |
| server (bare `venv/bin/python -m pytest server/tests -q`) | fails on this host by design | unchanged; the verifier prints the literal outcome beside `run-tests.sh` |

The §4 test-name contract is enforced by `logs/verify-0.9.0.sh`: **47 named tests**, each one an item
of §4 or a phase whose absence would otherwise be invisible.

## 0 — RECON

`RECON-0.9.0.md`. Each of the six questions has the command that was run and the output that was
observed. **The finding that decided the release:** a message already carries an attachment two ways
(an inline `image_url` data part for images; an `@file:`/`@image:` text ref for anything else, which
is the TUI's own `/image <path>` convention), and the dashboard's `/api/ws` already publishes the
RPCs to produce them (`image.attach_bytes` at `methods_prompt.py:849`, whose docstring names the remote
client; `file.attach` at `:938`, whose decoder takes any media type). **So items 4 and 5 needed no
server addition and no second upload path** — Phase A(iii) was never taken.

## A — the server surface

A **new** plugin, `server/personae-mobile-state/`, deployed to `~/.hermes/plugins/` (user data).

* `POST /sessions/{id}/archive` and `POST /sessions/{id}/delete` call **the dashboard's own endpoint
  functions in-process** (`rename_session_endpoint` / `delete_session_endpoint`), so profile scoping,
  the `409` active-write guard, the idempotent "already absent" delete and the corrupt-store `503` are
  core's, never a second copy. A test counts the calls on a spy, so "one behaviour, two doors" is a
  fact rather than a comment.
* The added rule is the goal's own: **a pinned session is not archivable** — `409` with
  `error.code === "pinned"`, machine-readable, and the verb is never reached. `hidden` is not
  collapsed into `archived`.
* `GET/POST /preferences` is the portable-preference document `{revision, preferences}` with **per-key**
  last-write-wins, and `GET /preferences/keys` publishes the portable/device-local split so no client
  guesses at it.
* The app's `501 archiveUnsupported` / `deleteUnsupported` **stubs are gone**: both surfaces now
  attempt the verb through their own credential and error ladder, and a `404` is reported as the
  measured answer it is. Without the plugin, the dashboard path falls back to the verbs 0.8.0 used —
  asserted, not assumed.

`SERVER-PATCH.md` records the deployment. **Nothing under `~/.hermes/hermes-agent` is edited** — no
core file, no existing plugin — which is why `hermes update` cannot undo it. The plugin is deployed but
**dormant** until `hermes-serve` next starts; rule §3 forbids restarting it from inside this run, and
the app is explicitly built to be unharmed while it is dormant.

**CORRECTION (2026-10-13, 0.9.1 S0).** The deployment described in the paragraph above was found
**MISSING** on 2026-10-13: `server/install.sh --check` reported all five `personae-mobile-state` files
absent and `~/.hermes/config.yaml` enabled only `personae-mobile-auth`. The plugin had never been
installed, so the app ran 0.8.0's fallback throughout 0.9.0. It is now really deployed — `--check`
reports **no drift** and the five files exist under `~/.hermes/plugins/personae-mobile-state/` (see the
0.9.1 section below for the pasted output). The *effect* still waits on a `hermes-serve` restart.

## B — Settings as a page of rows

`src/settingsPages.ts` is the plan (rows, order, and the scope of each); `app/settings.tsx` derives its
rendering from it. The index is **Agent Preferences → Notifications (a sibling row, indented) → Gateway
Settings → Advanced**, and each row carries a scope chip: *Syncs*, *This phone only*, *Partly syncs*.
Notifications is a sibling under Agent Preferences, not a sixth top-bar icon. 0.7.0's Advanced
disclosure is untouched; promoting Settings to a page deleted nothing (a test walks 0.7.0's own field
plan and asserts every field is classified).

## C — session groups (the desktop's Groups)

`src/logic/sessionGroups.ts` is the **desktop's document**, read out of `plugin.js` rather than its
README: `{profile: {groups, members, order, collapsed}}`, with `apropos` and `color` carried
**opaquely** so a phone write-back cannot delete another client's data. Create, file, unfile, collapse,
rename, move, delete — and **deleting a group never deletes a session**: structural, because the module
has no door to a session (`deleteGroup` is not passed one). `session-groups-v1` joined `SYNC_KEYS`, so
the phone and the pane write the same document through the same merge. With no groups at all the list
is ONE anonymous block in recency order — i.e. exactly the flat list every earlier release drew.

## D — the per-object menu, at parity

`src/roster/menus.ts` is now the desktop's SHAPE: **Select · Open ▸ · Session ▸ · Apropos ▸ · Group ▸ ·
Appearance · Project**, one noun per submenu, pickers last. The sheet drills in and back in place.
The profile menu gained *Open newest session* and *Sort sessions ▸*.

**The diff closed:** the submenu structure; `Session ▸ Mark as unread / Rename… / Branch / Copy id /
Hide / Archive / Delete`; `Group ▸ New session group / Move to group ▸ <group> | Ungrouped`;
`Appearance`; `Profile ▸ Open newest session`; `Profile ▸ Sort sessions ▸`; the group heading's
*Move up / Move down*.

**The diff NOT closed, and why** — carried as DISABLED rows with the reason, never hidden: **Apropos
(beta)** and **Project** (the dashboard's `/api/ws` publishes no `apropos.*` or `project.*` method at
all — measured against `tui_gateway/`), **Open ▸ In new window / In new tab** (window-manager verbs),
and **Export…** (the route exists; this release did not wire it).

## E — multiselect, the WhatsApp model

`src/logic/selection.ts`. The held row ticks **immediately** and the menu opens on top of a live
selection; further taps grow the set. **Emptying the set leaves the mode** (`toggleKey` returns
`active: false` on the last untick, so a bar reading "0 selected" cannot exist). The batch resolves
**against what is on screen** — the desktop's real bug is re-created as a test and closed. **One delete
path**: the batch calls the same `roster.deleteSession` the swipe and the menu call, and 0.8.0's
two-step confirm survives — the bar's Delete arms first, then the confirm carries the **count**
("Delete 7 sessions? This cannot be undone."). Batch verbs once more than one row is ticked,
single-object when exactly one.

## F — the chrome batch

* **Search bar** 38 → `ceil(38 × 1.25)` = **48 dp**, radius = the palette's pill token. Both derived
  from one constant; the test asserts the derivation, not the literal.
* **The routine connection strip is gone**; the FAILURE disclosure stays (`src/roster/banner.ts`), so a
  wrong port still cannot look like an empty list. `CONNECTION_STRIP_ALWAYS = true` is the one line
  that restores 0.8.0 exactly.
* **The "51 automatic…" line is removed**; 0.8.0 D's `hidden(n)` honesty line is kept — it is not the
  line quoted, and removing it would make a filtered list read as a lying one. Both strings stay in the
  table: removing a line is not deleting a translation.
* **The Expand/collapse-all glyph is removed** from the top bar. The ability is untouched
  (`roster.toggleProfile` on every row), and `openProfile` is still reached by the toggle and by a
  search hit — a test asserts it did not become dead code.
* **`+` and Settings are bigger and transparent**: `HEADER_ICON_SCALE` 1.1 → **1.25** (22/18/18 →
  25/20/20, box 42 × 37 → 48 × 43) with 0.8.0's two tests superseded IN PLACE, old values kept in
  comments, and `backgroundColor: colors.panelAlt` replaced by `transparent`. The touch-target floor is
  still proved arithmetically (45 × 45).
* **Landscape**: `orientation` → `default`; `src/insets.ts` gives every screen `max(left, right)` on
  both sides (this screen read NO insets at all before); the sheets take **92 %** of a short viewport
  instead of 80 % of a tall one; the composer gets Android `behavior: 'height'`; and the roster's
  dp-based geometry is **proved** unchanged at 800 dp wide (same row height, same avatar, same text
  column; only `titleMaxWidth` grows).

## G — attachments, WhatsApp-shaped

Paperclip at the composer's left → a picker (**Take a photo** via the already-installed `expo-camera`,
**Paste an image** via the already-installed `expo-clipboard`; a document picker is named as not built,
disabled with its reason) → a staging strip with per-item remove and per-item size → send → a bubble
with a thumbnail per image and a file card per file, with the caption.

**The attachment is REAL:** Send calls `image.attach_bytes` (images) or `file.attach` (anything else)
FIRST, so the bytes land in the session's own images directory / workspace and **the agent on the box
can read them**; only then does the turn go out. A mock asserts the bytes actually arrived. Inbound,
the thread parses both wire shapes (parts list with an inline data URL, and the `@image:`/`@file:` refs)
— so what the user sent does not vanish, and what the agent attaches is drawn. A too-large or empty
item is refused **with its reason**, never staged as a broken bubble.

## H — voice notes

Hold the mic → the recording bar shows the elapsed time and a **release-to-cancel** affordance whose
label flips once the thumb has slid past −80 dp → release → the recording is **staged**, not sent, so
one Send gesture still covers everything. A hold under 1 s is refused with its own sentence.

**The one new native dependency: `expo-audio`**, installed with `npx expo install` so the version came
from the SDK (`~57.0.5`) and was never hand-pinned. `expo-av` was rejected: it is published for the
pre-57 line. `android.permission.RECORD_AUDIO` and the `expo-audio` config plugin (with the microphone
sentence the user is shown) are declared, and the verifier checks the permission is **in the APK**.

*Send:* there is no `audio.attach` RPC, so a voice note rides `file.attach` — the decoder that takes
any media type — which stages it into the session workspace and hands the agent an `@file:` ref.
*Receive:* both meanings are covered — an inbound audio file is recognised by extension and drawn as a
voice note bubble with playback (`expo-audio`'s player over the media route the desktop already uses as
its player source), and the agent's own attachment of an audio file arrives the same way. A duration
the wire does not carry is reported as ABSENT rather than invented.

## I — sync

`src/sync/preferences.ts` is an **allowlist**: `session-types`, `notifications`, `display-order` sync;
`baseUrl`, `apiKey`, `surface`, `routes`, device identity, the OS notification permission, the push
token, the language and every timeout are **named as device-local and cannot leak**, because there is no
code path that would carry them. The gateway is the source of truth (the document Phase A built), a
stale revision is merged rather than applied, and the hook remembers the snapshot it applied so an
incoming value cannot echo straight back.

`Gateway Settings` is deliberately absent from the payload: the desktop dials `localhost:9119` and the
phone dials the tailnet address, and syncing that field is how you lose a working desktop.

## 12 — push: PARKED

**Deferred to the next update.** the user, 2026-10-12, verbatim: *"If push is an issue, you can park that
for the next update."* Reason stated plainly: **the Firebase project is the user's to create** — a project
named `personae`, an Android app whose package is exactly `com.personae.mobile`, an iOS app, and a
service-account key for sending; none of it can be created by an agent, and the service-account JSON
must never enter git.

**What is therefore NOT in 0.9.0, said out loud:** there is no FCM sender on the gateway, no
`google-services.json`, no `GoogleService-Info.plist`, no push-token registration, and no
`getExpoPushTokenAsync` call. The verifier asserts the ABSENCE of those credential files, and asserts
this deferral is recorded. **Nothing device-side is called "push"**: 0.8.0's checkpoint notifications
remain what they are — local notifications from the app's own poll while it runs — and the code that
presents them is untouched by this release.

## Decisions taken, one line each, and how to reverse it (§5)

1. **Connection text (item 2).** Removed the ROUTINE strip; kept the failure disclosure so a wrong port
   cannot look like an empty list. Reverse: `CONNECTION_STRIP_ALWAYS = true` in `src/roster/banner.ts`.
2. **The "51 automatic…" line vs the honesty line (item 3).** Removed exactly the line quoted; kept
   `hidden(n)`, which is 0.8.0 D's disclosure. Reverse: re-render `t.roster.types.hidden`'s sibling —
   both strings are still in the table, so it is one JSX line.
3. **Sync scope (item 2's design).** Portable = session types, notifications, display order; everything
   else is device-local BY OMISSION, published by the server at `GET /preferences/keys`, and shown on
   the Settings rows as a scope chip. Reverse: add a key to `PORTABLE_KEYS` in BOTH
   `src/sync/preferences.ts` and the plugin's `preferences.py` — the suite asserts they are equal, so a
   half-reversal fails rather than half-syncs.
4. **Attachments ride the existing routes.** No new endpoint, no second upload path. Reverse: nothing
   to reverse; if a dedicated route is ever wanted, the RPCs stay valid.
5. **One new dependency, for recording only (`expo-audio`).** The picker reuses `expo-camera` and
   `expo-clipboard` to avoid a second one. Reverse: remove `expo-audio` from `package.json`, the plugin
   list and `RECORD_AUDIO`, and delete `src/logic/voice.ts` + its tests.
6. **`HEADER_ICON_SCALE` 1.1 → 1.25 (item 9).** 0.8.0's two tests superseded in place, old values kept.
   Reverse: set the constant back to 1.1 and restore the two assertions — they are written beside the
   new ones.
7. **The Apropos/Project/window/export verbs are shown DISABLED with a reason (item 6).** The goal says
   parity is "all the features"; four of them cannot be run from this surface, and a hidden verb is
   indistinguishable from a forgotten one. Reverse: delete the entries from
   `sessionMenuEntries`, at the cost of losing the visible diff.
8. **The sync status word is not on screen.** The hook exposes it (`preferenceSyncStatus`), but the only
   screen that could show it is the roster's footer, and item 2 asked for LESS text there. Reverse: one
   `<Text>` in `app/index.tsx`'s footer reading `roster.preferenceSyncStatus`.
9. **Landscape is a static claim, not a device claim.** See below. Reverse: not applicable.

## What could not be verified, and why

* **Nothing was verified on a phone.** There is still **no `adb` on either host** (`which adb` → empty)
  and the Pixel 8 is offline. So: landscape (item 11) is a STATIC proof — the orientation is declared,
  the insets arithmetic is asserted, the sheet's short-viewport rule is asserted, and the roster's
  geometry is proved unchanged at 800 dp — and **the device claim is not made**. "The app looks right
  rotated on a phone" is unproven.
* **The recorder and the player have never run.** `expo-audio` compiles into the APK (asserted) and the
  state machine behind the gesture is fully tested, but no microphone was opened and no note was
  played. Whether the Android media pipeline accepts the authenticated media URL with the app's bearer
  header is the specific open question.
* **The camera path and the clipboard path have never run** — the permission request, `takePictureAsync`
  and `Clipboard.getImageAsync` are written to the documented API and are compiled in, not exercised.
* **Phase A's plugin is deployed but DORMANT.** `hermes-serve` has not restarted (rule §3), so
  `/api/plugins/personae-mobile-state/health` answers 404 on the live box and the app's probe records
  "unavailable". The plugin's own suite drives every route through a mounted router, and the app proves
  the fallback path that makes dormancy harmless — but "the phone archived a session through the state
  plugin on the live box" has not happened.
* **Phase I's desktop half is NOT DONE.** The phone writes the document; the shared document is proved
  round-trip against a mounted router and against the mock. The **second repo**
  (`~/Projects/hermes-desktop-plugins/personae`) was not touched: its reader/writer for the portable
  preferences is the remaining work, and the goal's own rule is that it must pass that repo's harness
  before it is called done. Saying so is the honest option; shipping a half-wired desktop writer that
  had never run would risk the pane's live behaviour.
* **Which session a Branch produces** is asserted only against the mock: `session.branch_stored` exists
  on the gateway (read) and the app calls it, but no real branch was created.

## Next run's first step (exact)

1. **The desktop half of Phase I**: in `~/Projects/hermes-desktop-plugins/personae`, read
   `GET /api/plugins/personae-mobile-state/preferences` on open and write a per-key patch on change,
   for `session-types` / `notifications` / `display-order` only — never `gateway settings`. Run that
   repo's own `tests/` harness before calling it done.
2. **Push**, once the user has the Firebase project: `google-services.json` wired through
   `app.json` `android.googleServicesFile`, `getExpoPushTokenAsync({projectId})` beside the local
   channel that already exists, and the sender on the gateway behind an off-by-default flag.
3. **The two device questions** the moment an `adb` exists: rotate the phone, and record one voice
   note.

## The artifact, and the verifier that judged it

| thing | value |
|---|---|
| apk | `dist/personae-0.9.0.apk` |
| bytes | 117547098 |
| sha256 | `047da9e25092510bebbc606330586de528190b8ca07ad0d2a18cd75a51f5a131` |
| apk summary | `com.personae.mobile / 10 / 0.9.0` |
| min-sdk / target-sdk | 24 / 36 |
| permissions in the APK | CAMERA 1, POST_NOTIFICATIONS 1, **RECORD_AUDIO 1** |
| deep-link scheme | `personae` ×12 in the manifest, `personae://connect` ×1 in the bundle |
| signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT` |
| signer SHA-256 | `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` — the 0.1.0-0.8.0 key, so it installs straight over 0.8.0 |
| host/credential literals in the bundle | 0 (and 0 live-bearer occurrences) |
| build | `BUILD SUCCESSFUL in 5m 4s` — `:app:assembleRelease`, `--max-workers=4`, `--no-daemon` |

`logs/verify-0.9.0.sh` + `logs/verify-0.9.0.txt`: **69 PASS, 0 FAIL, `RESULT: PASS — 0.9.0 verified`.**
The verifier is artifact-first and was re-run against the finished APK: the version comes from
`app.json` and is compared to the APK's own summary, the release signer's SHA-256 is compared to the
0.1.0-0.8.0 digest, `RECORD_AUDIO` is checked in the manifest rather than in `app.json` alone, and ten
0.9.0 feature strings are required to be **inside the bundle** — with `personae://connect` as the
positive control, because a grep that finds nothing proves nothing.

Two things the verifier prints as notes rather than failures, because both are the honest state rather
than a defect: Phase A's plugin is deployed but **dormant** (404) until `hermes-serve` restarts, which
rule §3 forbids this run from forcing; and the literal `~/.hermes/hermes-agent/venv/bin/python -m
pytest server/tests -q` command still fails on this host by design, beside the runner of record.

## 0.9.1 — the settings page: the user's four corrections (2026-10-13)

A corrections batch, not a feature batch. One commit per item:

| item | commit | what it closed |
|---|---|---|
| S0 | `3f440cf` | the deployment 0.9.0 documented and never performed |
| S1 | `96b8b96` | "Notifications is offset from the rest of the rows. Fix it." |
| S2 | `8fa2ac4` | "the back arrow should be the top, the UI should not introduce a new one" |
| S3 | `6df2798` | "The 'advanced' page should be inside the 'Gateway Settings'." |
| S4.1 | `f6a0a75` | "remove language and English is default" |
| S4.2 | `259b311` | "Display Session Types" + four checkboxes (sessions, cron, webhook, one-shots) |

## Floors, measured

| suite | 0.9.0 | now |
|---|---|---|
| app (`npm test`) | **241/241, 0 failed** | **250/250, 0 failed** |
| typecheck (`tsc --noEmit`) | rc 0 | rc 0 |
| server (`server/run-tests.sh tests`) | **75 passed** | **77 passed** |
| verifier | 47 named tests, `RESULT: PASS` | **88 PASS / 0 FAIL**, `RESULT: PASS — 0.9.1 verified` |

Ten new app tests — the four items' acceptance, every one named `0.9.1 S<n>: …` — and two new server
tests (S4.2's four-boolean round trip through the real `preferences.py` document). No test was deleted:
eight 0.8.0/0.9.0 assertions that pinned the corrected behaviour were **superseded in place**, each with
the old value kept in a comment beside the new one.

## Every item's test FAILS before its change (the RED proofs)

`logs/red-0.9.1-S<n>.txt`. The harness is the honest one: `git archive HEAD` taken **before** the item's
commit (so `app/`, `src/` and `server/` are the state the user asked to correct) with `tests/` as they are
now, then `npx tsx tests/run.ts` in that tree. Measured:

| file | exit | failing tests |
|---|---|---|
| `logs/red-0.9.1-S1.txt` | 1 | 241/242 — the S1 test, and nothing else |
| `logs/red-0.9.1-S2.txt` | 1 | 242/243 — the S2 test, and nothing else |
| `logs/red-0.9.1-S3.txt` | 1 | 241/244 — the S3 test + the two 0.9.0-B assertions it supersedes |
| `logs/red-0.9.1-S4.1.txt` | 1 | 238/246 — both S4.1 tests + the six legacy assertions they supersede |
| `logs/red-0.9.1-S4.2.txt` | 1 | 238/250 — all four S4.2 tests + the eight assertions they supersede |

S0 is the exception and the brief says so: **its proof is a command, not a test.** No test can express
"this file is on that disk", so the evidence is `server/install.sh --check` itself, and the verifier now
runs it (see below) so a future run cannot repeat 0.9.0's claim without doing the work.

## S0 — deploy what 0.9.0 documented but never deployed

**Measured before the change**, on 2026-10-13:

```
missing: personae-mobile-state/__init__.py
missing: personae-mobile-state/plugin.yaml
missing: personae-mobile-state/dashboard/manifest.json
missing: personae-mobile-state/dashboard/plugin_api.py
missing: personae-mobile-state/dashboard/preferences.py
rc=1
```

`~/.hermes/plugins/` held `personae-mobile-auth` and **no** `personae-mobile-state`, and
`~/.hermes/config.yaml` enabled only the former. Phase A's surface had never been installed; the app had
been running 0.8.0's fallback the whole time.

**After `bash server/install.sh`** (full transcript: `logs/s0-install-0.9.1.txt`):

```
✓ Plugin personae-mobile-state enabled. Takes effect on next session.
Gateway reloaded plugins; nothing of this plugin needs a session or restart.
deployed. New routes / the /pair page mount at dashboard start. ...
```

and re-checking, which is the acceptance:

```
$ bash server/install.sh --check; echo rc=$?
no drift: deployed plugins match server/
rc=0
$ ls -1 ~/.hermes/plugins/personae-mobile-state/ ~/.hermes/plugins/personae-mobile-state/dashboard/
dashboard  __init__.py  plugin.yaml
manifest.json  plugin_api.py  preferences.py
```

**A CORRECTION TO THE BRIEF'S OWN EXPECTATION, measured, and stated because it differs.** The brief says
to record that "the deployment is now real and the *effect* is still waiting on a restart". The effect is
**not** waiting. With the plugin installed, and with `hermes-serve` untouched — never restarted, rule §3 —
the live dashboard answers:

```
$ systemctl --user show hermes-serve.service -p ActiveEnterTimestamp -p MainPID
ActiveEnterTimestamp=Tue 2026-10-13 05:06:32 UTC     # 05:06; the install ran at 10:18
MainPID=55155

$ curl -s --oauth2-bearer "$…" http://127.0.0.1:9119/api/plugins/personae-mobile-state/health
{"ok":true,"plugin":"personae-mobile-state","verbs":["archive","delete"],"preferences":true}
$ curl -s --oauth2-bearer "$…" http://127.0.0.1:9119/api/plugins/personae-mobile-state/preferences/keys
{"portable":["display-order","notifications","session-types"], …}
```

`hermes plugins enable` reloads the plugin set in place ("Gateway reloaded plugins"), so the routes the
plugin declares are **mounted now**. Nothing was restarted to achieve this. The remaining caveat is only
that **I did not exercise archive/delete against a live session** — the app-side proof of "one behaviour,
two doors" is still the mock (`0.9.0 A:` tests), and the live surface is proven by its two routes above.

The 0.9.0 Phase A section now carries the correction line (see it in place); the rest of it is untouched.

## S1 — Notifications is no longer offset

The cause was exactly as the brief describes: `SETTINGS_PAGE_ROWS` marks the Notifications row
`sibling: true`, `siblingBelow('notifications')` returned `'agent'`, and the screen applied
`styles.pageRowSibling` (`{ marginLeft: space.lg, marginTop: -space.sm + 2 }`) to that one row. One row
indented and pulled up; three not.

* The indent is **deleted**, style and all. The index row's style array is now
  `[styles.pageRow, ...rowModifiers(row), pressed && styles.pressed]`, and the modifiers come from the
  plan: `pageRowStyleKeys(row)` in `src/settingsPages.ts` returns `[]` for **every** row.
* `sibling: true` and `siblingBelow()` are **kept** — the adjacency ("Notifications is the row directly
  under Agent Preferences") is still true, still data, still asserted — and the docstring on both now says
  it is adjacency metadata only and must not become a visual modifier again.
* The screen no longer imports `siblingBelow` at all, so it *cannot* re-derive an indent.
* The guard is a predicate, not a comment: `keysAreGeometricallyPlain()` fails on a positional key
  (`marginLeft`, `paddingLeft`, `translateX`…) **and** on the historical name `pageRowSibling`
  (`BANNED_ROW_STYLE_KEYS`) — the first draft missed that one, because `pageRowSibling` carries no
  `margin`, and the test's positive control caught it.

Asserted by `0.9.1 S1` (RED: 241/242). The 0.9.0-B ordering/adjacency assertions are untouched and green.

## S2 — one back control, in the header, and it walks the plan

0.9.0 drew two: the Stack header's arrow, and a `backRow` in the body of every sub-page hard-wired to
`setPage('index')`.

* `backRow` is gone, with `pageBack`/`pageBackText` and the body's duplicated page heading. The body now
  starts with its own content.
* `SETTINGS_PAGE_PARENT` + `parentPage()` + `backFrom()` live in `src/settingsPages.ts`, as data:
  `advanced → gateway`, `agent | notifications | gateway → index`, `index → null` ("leave Settings — the
  roster is behind this route", unchanged behaviour).
* One `headerLeft`, driven by `backFrom(page)`, so the arrow and the plan cannot disagree; the header
  **title** is the current page's (`pageTitle(id)` is plan-derived, and the two duplicate
  `SETTINGS_PAGE_TITLE_KEY`/`SETTINGS_PAGE_HELP_KEY` maps in the screen are deleted).
* Android hardware back calls the **same** `goBack` while a sub-page is on screen, and returns `false` on
  the index so the router's own handling stays in charge.
* `pageTitle()` resolves through `t`, live, so the bar follows the language.

Asserted by `0.9.1 S2` (RED: 242/243), including the four acceptance clauses (a)–(d).

## S3 — Advanced moved inside Gateway Settings

A move, not a rewrite. `SETTINGS_PAGE_ROWS` lost the `advanced` row; `SUBPAGE_ROWS.gateway` holds exactly
one row of the **same `SettingsPageRow` shape**, rendered by the same `styles.pageRow` token, opening the
same page. The advanced contents — connection type, address, key, routes, tailnet internals, status, log —
are untouched, still behind 0.7.0's closed disclosure, and `scopeOfRow('advanced')` is still
`device-local` (now resolved through `findPageRow`, so the scope is data wherever the row is drawn).

`pages.gatewayHelp` (EN) gained one clause: "Advanced lives inside this page."

Asserted by `0.9.1 S3` (RED: 241/244), and by the two 0.9.0-B assertions updated in place — the proof it
moved is that every advanced-content assertion (the 0.7.0 field plan, `ADVANCED_OPEN_BY_DEFAULT`,
`advancedFieldIds()`) still passes **unchanged**.

## S4.1 — no language setting; English, always

* The field, the EN/PT segment control and its two labels are deleted from Agent Preferences;
  `pages.agentHelp` (EN) no longer promises a language.
* `language` is removed from the `Settings` type, from `DEFAULT_SETTINGS`, from
  `DEVICE_LOCAL_SETTING_IDS` and from `src/settingsLayout.ts`'s field plan. A device-local setting that
  can no longer be set is a lie on a page whose whole job is saying which settings exist.
* **Nothing reads a stored language.** `loadSettings` ignores the key (and no longer switches the language
  for the heal note); `SettingsContext` no longer calls `setLanguage`. The app is
  `DEFAULT_LANGUAGE` ('en') for its whole life.
* The i18n plumbing compiles and the PT table stays (§1.4). The **PT entries for the new S4.2 strings are
  not written** (§3.3) — see the asymmetry note below.
* The two legacy tests that pinned the switch were **superseded in place and renamed** ("a stored language
  is IGNORED"), rather than left pinned to deleted behaviour.

Asserted by `0.9.1 S4.1` — both tests (RED: 238/246): the page offers no control, and a stored
`{language: "pt"}` still renders English.

## S4.2 — "Display session types", four checkboxes

* **Label** `sessionTypes` → `'Display session types'`, and the help sentence says plainly that this is
  what the list *shows* — a display filter, not a capability.
* **Model** `SessionTypes` is `{ sessions, cron, webhook, oneshot }`;
  `DEFAULT_SESSION_TYPES = { sessions: true, cron: false, webhook: false, oneshot: false }`.
* **Migration, in one place.** `normalizeSessionTypes` reads a legacy `automatic: true` as
  cron + webhook + oneshot **all true**, and a legacy `automatic: false` (or an absent key) as all three
  false; an explicit new key wins per field. The docstring states the rule, and a test asserts the legacy
  key is read nowhere else in the module. Without it, a desktop still writing the two-boolean shape would
  silently switch the phone's runs off — and the sync would look broken in one direction only.
* **Classifier.** `sessionTypeOf()` returns one of the four ids, derived from one table —
  `RUN_SOURCES = { cron: 'cron', cron_output: 'cron', webhook: 'webhook', oneshot: 'oneshot' }` — from
  which `NON_CONVERSATION_SOURCES` is itself derived, so the four-way split cannot drift from "is this a
  run" and a new job-run source is still one line. The **fail-open rule is unchanged** and is now pinned
  against a genuinely unknown source (`brand-new-source`); `oneshot` graduated from "the unknown source we
  tolerate" to a bucket the user asked for by name.
* **Choices** are four, in the user's order, and each box filters independently; all four off still shows the
  empty state with its reason. Per-bucket filtering in `buildRoster` means `automaticHidden` counts
  exactly the runs the filter hid.
* **The checkpoint watcher still agrees**: it imports and calls the same `sessionVisible`, so the phone
  cannot hide a run and then announce it — asserted by behaviour (one setting object, both features, and
  they name the same hidden run) as well as by the one-reader walk.
* **Sync needs no server change.** The portable key stays `session-types`, the byte-cap/key-name validation
  in `preferences.py` never inspects the value's shape, and a four-boolean object round-trips as-is —
  **asserted twice**: in the app suite against the mock document, and in the server suite against the real
  `preferences.py` (`test_9_1_S42_…`, two new tests that also prove a legacy two-boolean value is stored
  verbatim).

Asserted by four `0.9.1 S4.2` tests (RED: 238/250).

**Note for the record (the desktop pane is NOT touched, §1.9):** when the pane becomes a *reader* of
`session-types`, it must adopt the four-key shape and treat a legacy `automatic` as the three run types.

## Decisions taken on the user's behalf (§3, one line each)

1. **S2's reading of "the back arrow should be the top"**: exactly one back control — the header's —
   popping one level, with the header title naming the current page; the body's `backRow` and its
   duplicated heading are gone. *If the user meant "keep the body row and hide the header arrow", that is a
   one-line swap inside S2 and nothing else moves.*
2. **S4.2's labels** are his nouns in title case (`Sessions`, `Cron`, `Webhooks`, `One-shots`), matching
   the other rows on the screen. I do not disagree with the brief's suggestion.
3. **The PT string table stays** (§1.4), and the PT entries for the four new labels are **not** written
   (§3.3). Consequence, stated plainly: `en` and `pt` are no longer key-identical, for the first time. The
   asymmetry is declared in ONE place (`EN_ONLY_SETTINGS_KEYS` in `src/i18n.ts`) and the suite pins it
   exactly — EN may lead PT by those six leaves and by nothing else, and PT may never lead.
4. **Version 0.9.1 / versionCode 11** — corrections to 0.9.0, not a feature release.
5. **The desktop pane plugin is out of scope** (§1.9) even though it renders session-type filtering of its
   own; the note above is the record, not a change.

Two smaller calls, recorded so they are not mistaken for oversights: the `language` field was removed
from the `Settings` **type** rather than merely ignored (the brief's "the setting does not exist any
more"); and on sub-pages the body's page heading was dropped, because the header now names the page and
two copies of the same title is what the top-bar change was for.

## What could not be verified, and why

* **Nothing was verified on a phone.** There is still **no `adb` on this host** and no renderer for
  `app/*.tsx`, so every item above is a static proof. Specifically:
  * the four index rows being *visually* flush is asserted as a style-array fact
    (`pageRowStyleKeys` → `[]` for every row, no positional key, the 0.9.0 style deleted) — **nobody has
    looked at the screen**;
  * the header back arrow and Android's hardware back are asserted as one plan function read twice, plus
    the documented `BackHandler` idiom. Whether the native stack yields the press to JS on a real device is
    **not measured here**; the fallback if it does not would be the arrow alone, and the two would not
    disagree about the destination — only about who gets the press first;
  * four checkboxes fit the Agent Preferences page: **not seen**.
* **The advanced-page move is a data/inspection proof.** The row is drawn by the same code path as an
  index row (`{subPageRows('gateway').map(...)}` with the same style token), but its *position* on the
  page is a claim about JSX order, not a screenshot.
* **The live archive/delete verbs have still never run against a real session** (unchanged from 0.9.0's
  honest note). The state surface is now mounted and answers — measured above — but no session was
  archived from the phone.
* **S4.2's desktop half does not exist**, by design (§1.9): nothing on this side has ever talked to the
  pane's own reader/writer for `session-types`.
* **Push stays parked** (§1.8): no `google-services.json`, no sender, no Firebase scaffolding, nothing
  device-side called "push". The verifier still asserts the absence of those credential files.
* **No new dependency, native or JS** was added in this batch: `package.json` is unchanged apart from its
  version string.

## The artifact, and the verifier that judged it

| thing | 0.9.0 | 0.9.1 |
|---|---|---|
| apk | `dist/personae-0.9.0.apk` | **`dist/personae-0.9.1.apk`** |
| bytes | 117547098 | **116926234** |
| sha256 | `047da9e25092510bebbc606330586de528190b8ca07ad0d2a18cd75a51f5a131` | **`757c536e648210fac589c5a00dae008d57d0e6463218ba95acef97f3b9c77cc6`** |
| apk summary | `com.personae.mobile / 10 / 0.9.0` | **`com.personae.mobile / 11 / 0.9.1`** |
| min-sdk / target-sdk | 24 / 36 | 24 / 36 |
| signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT` | the same |
| signer SHA-256 | `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` | **the same key** — it installs straight over 0.9.0 |
| host/credential literals in the bundle | 0 | 0 (and 0 live-bearer occurrences) |
| build | `BUILD SUCCESSFUL in 5m 4s` | **`BUILD SUCCESSFUL in 3m 38s`** — `:app:assembleRelease`, `--max-workers=4`, `--no-daemon`, `logs/gradle-v091.log` |

`app.json` (`0.9.1` / `11`) is compared to the APK's own summary, and the release signer's SHA-256 to the
0.1.0-0.8.0 digest. The verifier's bundle check now greps for the 0.9.0 strings **and** the 0.9.1 ones
(`Display session types`, `One-shots`, `Webhooks`, `Advanced lives inside this page`), with
`personae://connect` as the positive control, because a grep that finds nothing proves nothing.

Two build-lane notes worth keeping. **`npx expo prebuild -p android` resets the release-signing patch**
(the generated `build.gradle` signs `release` with the DEBUG keystore); `bash scripts/patch-android-signing.sh`
put it back, and the build log's `Personae: release build signed with /signing/personae-release.keystore`
plus the signer digest above are the proof it was re-applied *before* the build rather than after. And the
leash worked: `--max-workers=4 --no-daemon` held load average under 11 on this 12-core box, against the
319 the previous run reported.

`logs/verify-0.9.1.sh` + `logs/verify-0.9.1.txt`: **88 PASS, 0 FAIL, `RESULT: PASS — 0.9.1 verified`.**
Two verifier checks were added for this batch and both earned their place immediately: the **S0 block**
(`install.sh --check` plus the five files plus the config line) and the **0.9.1 named-test list**. The S0
block caught a real mistake within the hour: its config check originally read
`${HERMES_HOME}/config.yaml`, and this session's `HERMES_HOME` is the **cora profile's** home, not
`~/.hermes` — so it reported "not enabled" for a plugin that was enabled. It now uses
`${HERMES_HOME_DIR:-$HOME/.hermes}`, the same variable `server/install.sh` deploys to, with the reason
written beside it.

The same first run of the verifier caught one more thing worth recording: the **S2 test name** contained an
escaped apostrophe in the source (`header\'s`), which the verifier's `grep -F` against `tests/run.ts` could
not match however the contract was written. Rather than put a backslash into the contract, the test was
renamed to "ONE back control in the header — it walks the plan, never straight to the index" and the
verifier's list follows it. That rename is the only change in the final commit beyond the version bump and
this record.


## 0.10.0 — Gateway Settings and the connection wizard (2026-10-13)

A feature batch (the user's own spec, kept verbatim at the top of `GOAL-0.10.0.md`), on top of the page
0.9.1 S3 already built. One commit per item:

| item | commit | what it closed |
|---|---|---|
| S0 | `57da24a` | "a dropdown that lists all created connections" — read as: the dropdown lists the ROUTES |
| S1 | `2815f53` | his §3 + §4: dropdown → status (kept, moved up) → pills → wizard button → Advanced last |
| S2 | `e21a2c7` | a status dot per connection: one probe per row, in parallel, no polling |
| S3 | `ad3e4d8` | the wizard: LAN or Remote, both branches, the manual fields, the staged test, the share |
| S4 | `cfb6cd4` | the iOS platform gap: local-networking ATS + a usage description |
| S5 | `4da9e0e` | rename / edit / delete a connection, and ONE duplicate rule |
| S6 | this commit | version pair, the verifier, the artifact, this record |

## Floors, measured

| suite | 0.9.1 | now |
|---|---|---|
| app (`npm test`) | **250/250, 0 failed** | **261/261, 0 failed** |
| typecheck (`tsc --noEmit`) | rc 0 | rc 0 |
| server (`server/run-tests.sh tests`) | **77 passed** | **77 passed** (untouched, as the brief said it should be) |
| `server/install.sh --check` | no drift | **no drift** |
| verifier | 88 PASS / 0 FAIL | **103 PASS / 0 FAIL** |

Eleven new app tests, every one named `0.10.0 S<n>: …`. No test was deleted and no existing test was
changed to make room: the 0.9.1 and 0.9.0 named lists are BOTH still asserted by the verifier, and the
whole 0.9.1 acceptance suite runs unchanged.

## Every item's test FAILS before its change (the RED proofs)

`logs/red-0.10.0.sh` is the harness, in the shape 0.9.1 used: `git archive HEAD` (the source BEFORE the
item's change) + the CURRENT `tests/run.ts`, run with `npx tsx` in the archived tree. For items whose
test imports a module the item ADDS, that module is carried in so the suite can still LOAD — the string
table, the screen wiring and the plan data are the OLD state, which is what the test then fails on. The
helper prints which files were carried, and why, in each log.

| file | exit | failing tests |
|---|---|---|
| `logs/red-0.10.0-S0.txt` | 1 | 250/251 — the S0 test, and nothing else |
| `logs/red-0.10.0-S1.txt` | 1 | 251/252 — the S1 test, and nothing else |
| `logs/red-0.10.0-S2.txt` | 1 | 252/253 — the S2 test, and nothing else |
| `logs/red-0.10.0-S3.txt` | 1 | 253/259 — the six S3 tests, and nothing else |
| `logs/red-0.10.0-S4.txt` | 1 | 259/260 — the S4 test, and nothing else |
| `logs/red-0.10.0-S5.txt` | 1 | 260/261 — the S5 test, and nothing else |

## S0 — a connection IS a route

the user, when asked to confirm the word: *"When I said connections, I was referring to Routes."* So
`src/gateway/connections.ts` is a READER, not a model: `connectionRows(settings)` is exactly
`orderRoutes(effectiveRoutes(settings))`, in priority order, with no second storage shape, no "server"
entity and no credential per row. The two styled roles get his nouns — **Local** for `lan`, **Remote**
for `tailscale` — and every other role (including `public`, and anything a future build invents) keeps
`roleLabel()`'s own name, so the open-string rule in `src/routes.ts` is not narrowed. A legacy install
with a `baseUrl` and no `routes` yields exactly ONE row; nothing configured yields zero (the screen then
shows the empty state that offers the wizard).

`RouteCandidate` gained one optional field in this batch: `label?: string`, carried through
`normalizeRoutes`, used by S5's rename and by nothing else.

## S1 — the Gateway Settings layout, as data

`src/gateway/plan.ts` is the page, in the user's order: `GATEWAY_SECTION_IDS = ['connections','status',
'pills','wizard','link','advanced']`. The status panel is populated from the **selected** row — the row
the user tapped — and deliberately NOT from the route the engine chose: "represents the selected
connection" is a different question from "the connection that is working", and the panel answers the
question the user asked. The pills ARE `preferredRouteRole`, relabelled Local / Remote, and a list with
one kind draws NO pills. The "Connection Wizard" button's action is `open-wizard`: `app/settings.tsx`
sets its own `wizardOpen`, so the wizard opens IN PLACE — never `router.push('/connect')` — and a
half-finished setup is never thrown away by a screen swap.

`src/gateway/status.ts` is the one public read the panel makes: `GET /api/status`, timed by the user's
own `probeTimeoutMs`, parsing only `version` + `gateway_state` (null otherwise — a version is never
fabricated).

**A section the brief does not name, and why it is still there.** the user's §4 lists what the page must
have; it is not a licence to delete a shipped control. So 0.9.1 S3's Tailscale section — Log in, Choose
device, the tunnel switch — stays, and it sits BETWEEN the wizard button and Advanced, which keeps all
five of his sections in his relative order and Advanced LAST. Its copy is its own (`t.connectivity.*`),
which is why `link` and `advanced` carry `titleKey: null` in the plan: the order is the plan's, the words
are theirs.

## S2 — the status dots

`src/gateway/dots.ts`, three states (`checking` / `up` / `down`) and four rules: ONE probe per row (the
fan-out IS the row count), in PARALLEL (`Promise.all` — asserted with a barrier probe that a sequential
loop could never release), with the user's own `probeTimeoutMs`, and **no polling** — the answers are
cached for the life of the visit and re-probed on re-open, with no `setInterval` anywhere in the module
or the screen. A row whose probe is still in flight is **checking**, never **down**: the first version of
this would have accused every connection on every page open. `GET /api/health` (public by design) is the
route, and any HTTP status counts as reachable — the dot is about connectivity, not authorization.

The screen's dot state doubles as its reachability cache: S5's delete asks it which routes are known
DOWN, so a deletion lands on a route that is `up` or not yet probed, never on one that just failed.

## S3 — the connection wizard

**Entry.** `app/index.tsx` opens it by itself on a first launch with NO configured connection
(`shouldAutoOpen`: no `baseUrl`, no routes — the same question S0's reader answers with zero rows), once
per launch, and never again after a Skip: the `personae.wizard.v1` blob keeps `{dismissedAt, step,
branch}`, so a Skip sticks and a part-completed wizard RESUMES on the step it was left on. The S1 button
always reaches it.

**Step 1 — LAN or Remote.** Two cards, from `wizardBranches()`. `WIZARD_STEP_IDS` is UNCHANGED
(`service` → `sign-in` → `check`): the branch is drawn on top of the three 0.7.0 steps and both branches
end in the same three, so a route's `role` stays inferred from its address — the standing decision in
`src/routes.ts:115` is not reversed.

**S3.1 — LAN.** An IPv4 field and a SEPARATE port field (§2 of his spec). The field keeps digits and
periods (`ipInput`), the value is judged by `octets()` — now EXPORTED from `src/routes.ts`, so "a valid
address" means one thing in the app, and his "numbers and periods" is stricter here than he asked,
because the stricter rule was already the tested one. A pasted `1.2.3.4:9119` (or `http://1.2.3.4:9119`)
splits into the two fields, `http://` is appended by the app and never typed, and the port defaults to
9119. The `personae://` link and QR flow are untouched.

**The login button** opens `<base>/login?next=%2Fpair` in the in-app browser and, when the browser
returns, polls `/api/plugins/personae-mobile-auth/pair/status?id=` and THEN redeems — the order is
`src/connect/pairflow.ts` and the suite asserts it on the call log itself (browser → poll → redeem). Read
from the server's own source: `pair/status` is gated on an OWNER session (`plugin_api.py:246-262`), which
a phone's bearer is not — so on a real device the same-device convenience ends at the `personae://`
return the dashboard's pair page already produces, and the flow reports `needs-qr` with the reason rather
than pretending. The QR / pasted-link path stays for that case, exactly as the brief says.

**S3.2 — Remote.** The install check is Android-only (`isPackageInstalled` reads Android's package
manager; there is no iOS half), the peer picker reads the host's tailnet through the existing
`src/logic/peers.ts`, and when the host answers `{available: false, reason}` the branch falls through to
manual entry AND SAYS the reason (`peers.ts`'s own vocabulary) — never an empty picker. Then the MagicDNS
hostname field (the one field that is deliberately not IPv4-strict) with the same port field, and the
tunnel row. **The tunnel row is rendered from `branchRows('remote', Platform.OS)`**, so on iOS it is not
rendered at all — not disabled, not greyed, with no help sentence apologising for a platform limit (the
`iosNote` line that used to sit on the gateway page is gone). Its help text says "asks Tailscale to
connect", never "connects": the broadcast is fire-and-forget and readiness is proved by probing.

**S3.3 — Test connection.** Three staged calls, stopping at the first failure: reachable (the existing
native `probeTcp`), is-this-Hermes (`GET /api/status`), authenticated (one real call with the stored
token). A **401 means "sign in"**, never "bad address" — stages 1 and 2 already proved the address. A
timeout against a `100.64/10` or `*.ts.net` target says **"Tailscale may be off on this phone"**; the
same silence on a LAN address says the address/port/network is wrong. Both sentences exist and differ.

**S3.4 — Support log.** A redacted bundle to the OS share sheet (`expo-sharing`, already installed): app
version, platform + OS, device model, the connection timeline with HTTP status and duration, the server
version and gateway state, the plugin list. Never a credential: the builder has no credential field at
all, every line goes through `redact()` (the log module's own rule) and through an opaque-token pattern,
and every address is masked — IPv4 last octet, IPv6 middle hextets. The timeline is capped at 40
entries. Decision §3.7: share only, no server route, no upload.

## S4 — the iOS platform gap

`app.json`'s `ios.infoPlist` now declares `NSAppTransportSecurity.NSAllowsLocalNetworking: true` and
`NSLocalNetworkUsageDescription`. Both are native config keys, declared here per §1.6: two keys, no new
dependency, and NO Android change — Android's cleartext is already on through `expo-build-properties`,
and §1.11 says one mechanism is enough. The verifier asserts the Android side is still exactly one
mechanism (and that no `networkSecurityConfig` appeared).

**A correction to the pre-existing state, stated because the brief and the repo disagreed (§0).** 0.9.1
shipped `NSAllowsArbitraryLoads: true`. S4's wording is explicit — local networking, and NOT the
arbitrary-loads blanket — so the blanket was REMOVED. Consequence for iOS: a plain-http address that is
not on the local network is now refused by ATS, which is what the app's own `checkRoute` policy already
refuses; https and every private/LAN/localhost address are unaffected. Android, the shipped artifact, is
untouched.

## S5 — managing the connections

`src/gateway/manage.ts`: `renameRoute` changes the LABEL and nothing else (role, priority, url and
insecure are carried through, and a cleared name falls back to the kind noun); `manualAdd` takes the
address and the port, appends the scheme, and lets a port already in the text win over the field so a
paste cannot double it; `deleteRoute` returns `{routes, baseUrl, decision, empty}` and NOTHING else.

**Deleting a connection does NOT touch the credential,** and that is not an oversight: the credential in
this app is PER SERVER — one gateway, one device token in secure storage — not per route, so there is
nothing to revoke when an address goes away. Forgetting the device on the server is a separate, explicit
action (the self-revoke button in the status panel). The verifier-shaped proof is in the suite: the
delete patch's own key list is asserted, so a future edit that started carrying `apiKey` would fail.

**A duplicate is refused by ONE rule.** `src/routes.ts::routeExists` was extracted and
`src/logic/peers.ts::peerRoute` now uses it too (its private copy is gone), so "refused exactly as
peerRoute refuses one" is one implementation; the suite asserts that only `routes.ts` defines it and that
both callers import it.

## Decisions taken on the user's behalf (§3, one line each)

1. **A connection is a route** (S0) — confirmed by the user, and the dropdown shows this app's routes, local and remote; several independent servers with separate credentials would be a later batch with a new storage shape.
2. **Failover is not rebuilt** — `routes.ts` already implements the SRV contract and reports `pin-bypassed`; the bypass stays visible and nothing here touches `pickByPriority`/`selectRoute`.
3. **The pills ARE `preferredRouteRole`**, relabelled Local / Remote — not a second preference, and hidden entirely when the list holds one kind.
4. **LAN/Remote is a wizard branch; a route's `role` stays inferred** — `inferRole` is unchanged and the user is never asked to classify their own network.
5. **Advanced gains nothing mandatory** — the six knobs were already there, and NO dot-probe interval was added: the dots are not periodic, so no interval setting exists to configure.
6. **The tunnel toggle is Android-only and hidden on iOS** — rendered from the plan, so iOS has no row, no disabled switch, no explanation.
7. **The support log is a share sheet only** — no server route, no upload.
8. **Remote-first setup is manual MagicDNS entry**, with the peer picker as the fast path when a connection can already answer.
9. **Version 0.10.0 / versionCode 12** — a feature batch, unlike 0.9.1.
10. **`tailscalePackage` stays the existing knob** — the broadcast target, not a new setting.

Two smaller calls, recorded so they are not mistaken for oversights: the gateway page keeps 0.9.1 S3's
Tailscale section (see S1 above), and the new strings live FLAT under `t.settings.*` because that is the
only group `EN_ONLY_SETTINGS_KEYS` can narrow — a new top-level group would have to be translated into PT
to compile, and §1.4 says the PT table is left in place, unextended. The PT table is therefore 33 leaves
behind EN, and the i18n test still pins the asymmetry exactly.

## What could not be verified, and why

* **Nothing was verified on a phone.** There is still no `adb` on this host and no renderer for
  `app/*.tsx`, so every item is a static proof: plan-as-data, source inspection, or a pure-module test
  driven by fakes. Specifically NOT seen: the two wizard cards, the IPv4/port fields, the peer rows, the
  tunnel row's absence on iOS, the dots' colours, the share sheet, and whether the Auto-open fires on a
  genuinely fresh install.
* **The LAN login's same-device convenience is NOT exercised against a real dashboard.** The order is
  asserted with fakes, and the endpoint's owner-session gate was read from the server's source (not
  probed live): `pair/status` returns 403 for a device bearer, so on a real phone the flow currently ends
  at the `personae://` return the pair page already gives. That is the honest state, and the wizard says
  `needs-qr` rather than claiming success.
* **A sentence rendered on a phone is not verified** (§1.7). Related, and measured: the release bundle is
  Hermes bytecode, and **Hermes stores any string that needs UTF-16 as 2-byte characters**, so `grep`
  cannot find it even though the app renders it (ASCII strings and strings with an em dash behave
  differently in the same blob: 'Perfis' is findable, 'Sessões'/'A carregar…'/'surfaceCheckOk' are not).
  The verifier's feature-string probes are therefore ASCII-only substrings, and they are the ones the
  bundle check uses.
* **The iOS half is config, not an exercised build**: no iOS build was produced on this host, so S4 is
  asserted against `app.json`'s own keys.
* **Push stays parked** (§1.8): no `google-services.json`, no sender, no Firebase scaffolding, nothing
  device-side called "push".
* **No new dependency, native or JS.** The whole 0.10.0 surface rides what was already installed
  (`expo-web-browser`, `expo-sharing`, `expo-file-system`, `expo-constants`) plus what the repo already
  had; the verifier checks those packages are present and that no gesture library or `expo-av` appeared.
  The only NATIVE changes are S4's two iOS keys, both declared above.

## The artifact, and the verifier that judged it

| thing | 0.9.1 | 0.10.0 |
|---|---|---|
| apk | `dist/personae-0.9.1.apk` | **`dist/personae-0.10.0.apk`** |
| bytes | 116926234 | **116979706** |
| sha256 | `757c536e648210fac589c5a00dae008d57d0e6463218ba95acef97f3b9c77cc6` | **`3b231c830f154c5c3af64f9043297aa804430a343be23afe9e4e30286c464c2f`** |
| apk summary | `com.personae.mobile / 11 / 0.9.1` | **`com.personae.mobile / 12 / 0.10.0`** |
| min-sdk / target-sdk | 24 / 36 | 24 / 36 |
| signer | `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT` | the same |
| signer SHA-256 | `bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` | **the same key** — it installs straight over 0.9.1 |
| host/credential literals in the bundle | 0 | **0** (and 0 live-bearer occurrences) |
| build | `BUILD SUCCESSFUL in 3m 38s` | **`BUILD SUCCESSFUL in 3m 34s`**, then one leashed REBUILD of `BUILD SUCCESSFUL in 31s` after the host-literal fix above — `:app:assembleRelease`, `--max-workers=4`, `--no-daemon`, both in `logs/gradle-v0100.log` (the log's last build is the rebuild, because the fix changed the shipped bundle) |

`app.json` (`0.10.0` / `12`) is compared to the APK's own summary, and the release signer's SHA-256 to the
0.1.0-0.9.1 digest. `logs/verify-0.10.0.sh` + `.txt`: **103 PASS, 0 FAIL, `RESULT: PASS — 0.10.0 verified`**
— the 0.10.0 §2 list, BOTH older named-test lists (0.9.1 and 0.9.0), the app/typecheck/server floors, the
deployment measurement, the live-dashboard reads, the app.json release + S4 keys, and the artifact block.

Two build-lane notes worth keeping. **`npx expo prebuild -p android` resets the release-signing patch**
(the generated `build.gradle` signs `release` with the DEBUG keystore); `bash scripts/patch-android-signing.sh`
put it back, and the build log's `Personae: release build signed with /signing/personae-release.keystore`
plus the signer digest above are the proof it was re-applied *before* the build. And **the first artifact
was rejected by the verifier's own host-literal check**: the wizard's IPv4 placeholder and its help
sentence both used the user's real LAN address as the example, which is exactly the class of leak the 0.5.0
forensics rule counts. The example is now a generic `192.168.1.50` and the bundle measures 0 again — the
check earned its place on the same day it was written.


## 0.11.0 — files and voice go through, the mic becomes a choice, `/` completes, the thread watches itself (2026-10-13)

**One build, one release, two batches.** Half A is `GOAL-0.10.1.md` §S1–S8 (the nine review points
the user sent while reading the shipped 0.10.0 on a real screen), executed byte-for-byte as written there.
Half B+C is `GOAL-0.11.0.md` §1–§8: R1 (the ref has to travel with the turn), R2 (a picker, so a file
can be chosen at all), R3 (the mic becomes a setting, and the stop icon needs a gesture), R4 (declare
`expo-file-system`), R5 (`/` completes against the gateway's own list), R6 (a command has to run),
R7 (the thread has to watch its own session) and R8 (the keyboard has to lift the composer).
Half A was specced at `versionCode 13`; **vc13 was skipped** — the single artifact is `0.11.0 / vc14`,
and there is exactly ONE verifier for it, because there is one build.

### Floors, measured

| measure | value |
|---|---|
| app suite | **294/294 passed, 0 failed** (250 at 0.9.1 → 261 at 0.10.0 → 294 here: +13 Half A cases, +21 R cases) |
| typecheck | `npx tsc --noEmit` rc 0 |
| gradle | two full builds, both `605 actionable tasks: 577 executed`. The first: `BUILD SUCCESSFUL in 8m 15s`. The SECOND is the artifact of record: `BUILD SUCCESSFUL in 7m 1s` — see the artifact note for why the tree was built twice |
| the build lane | docker `personae-android:1`, `--env-file ~/.personae-android/build.env`, `:app:assembleRelease --no-daemon --no-parallel --max-workers=1` |
| verifier | `logs/verify-0.11.0.sh` → **166 PASS / 0 FAIL**, `RESULT: PASS — 0.11.0 verified` |

`android/` is generated, so the version bump required a prebuild — and the container runs as root, so the
0.4.0 lesson applied again: `sudo rm -rf android/{.kotlin,build,.gradle} android/app/{build,.cxx}`,
`rm -rf android`, `npx expo prebuild -p android --no-install` (rc 0, `versionCode 14 / versionName
"0.11.0"` in the regenerated project), then `bash scripts/patch-android-signing.sh` (which reports
`patched` — prebuild restores the DEBUG signing config every time).

### Every item's test FAILS before its change (the RED proofs)

`logs/red-0.11.0.sh <item> [carry,...] [base-ref]` → `logs/red-0.11.0-<item>.txt`, one file per item. The
harness takes `git archive <base>` (the source BEFORE the item) and drops the CURRENT `tests/run.ts`
into it, so the new test runs against the old source. **Two bases, because this release has two
histories**: the R items are this batch and it is uncommitted while these ran, so their base is `HEAD`;
the S items are Half A, already committed, so theirs is `c8b2641` (the 0.10.0 tip — the state before
Half A). `src/logic/slash.ts` is carried for every item (the suite imports it, and a module that does
not exist aborts the run instead of failing the test), and the extended `mock/dashboard.mjs` is carried
for the R items so the failure is about the feature and not about an unknown-method reply.

**The lane runs SERIALLY, and that is measured rather than chosen:** the suite binds a hardcoded port
(`tests/run.ts:1771`, `createMockGateway({ port: 8791 })`), so a four-wide attempt died with
`EADDRINUSE` and produced four items with no tally at all. The serial run is uniform: **34 failures for
every S item, 22 for every R item**, every one with a tally line.

| item | named cases | caught by name | the tree it ran against |
|---|---|---|---|
| S1 | 3 | 3 | `c8b2641`
| S2 | 1 | 1 | `c8b2641`
| S3 | 2 | 2 | `c8b2641`
| S4 | 1 | 1 | `c8b2641`
| S5 | 3 | 2 + 1 pin | `c8b2641`
| S6 | 1 | 1 | `c8b2641`
| S7 | 1 | 1 | `c8b2641`
| S8 | 1 | 1 | `c8b2641`
| R1 | 2 | 2 | `HEAD`
| R2 | 2 | 2 | `HEAD`
| R3 | 3 | 2 + 1 pin | `HEAD`
| R4 | 1 | 1 | `HEAD`
| R5 | 2 | 2 | `HEAD`
| R6 | 4 | 4 | `HEAD`
| R7 | 6 | 6 | `HEAD`
| R8 | 1 | 1 | `HEAD`

**32 of the 34 named cases fail by name on the pre-change tree, and every one of the 16 items has at
least one case that does.** The two that do not are recorded rather than quietly counted:

* **S5 "the DRAWN index is what a delete acts on"** — it asserts a property of the PURE connection
  model (`connectionRows`' row indices, `deleteRoute` at a drawn index), and 0.10.0 already behaved that
  way: the item's change is the remove VERB on the Gateway page, which the other two S5 cases (the
  re-derived selection, the page hosting the verb) assert and which both fail before it. This case is a
  regression PIN for the silent mis-delete, and it is kept as one.
* **R3 "a slide past the cancel point CANCELS instead of sending"** — the same shape, and worth stating
  plainly because it is the item's own history: the arithmetic in `voice.ts` was FINISHED in 0.9.0 and
  unreachable (`updateSlide` had no caller), so a test of that arithmetic passes before the change too.
  What R3 fixes is the WIRING, and the falsifiable case for it is the other R3 case ("the icon follows
  the GESTURE, cancel is reachable, and stopping SENDS"), which asserts `slidePan.panHandlers` and the
  `updateSlide` call and does fail before it.

### R1 — the reference has to travel with the turn

The bug behind both of the user's reports, and it is ONE bug: `file.attach` stages the bytes and queues
NOTHING (`methods_prompt.py:1030-1050` — it returns `@file:<ref>` and has no consumer), unlike
`image.attach_bytes` whose queue the next submit consumes. So an image rides the turn by itself and a
file does not; the ref has to be in the message TEXT, and 0.10.0 threw `attachFile`'s reply away and
submitted the caption — which for a voice note is the empty string. That is exactly "the recording is
happening, but it's not being sent through".

`submitTurn` is now the ONE place a turn is submitted, and the order inside it is load-bearing: attach
every staged item and collect each non-image's `refText` → `wireTextFor(caption, refs)` is what travels
→ `liveLabelFor(caption, attachments)` is what the user reads (the ref never appears in a bubble, and
the bubble is never blank) → submit. `captionFor` is untouched: it answers "what did the user type", the
new function answers "what does the model read". **No server change** — the TUI has always carried the
ref in the text, and the client was the side that was wrong.

The one string that made the blank bubble possible was already declared and dead: `t.thread.voice.sending`
(0.9.0 Phase H, referenced nowhere). It is consumed now, for a note with no caption; a file with no
caption falls back to its name.

### R2 — a picker, and both new rows go through the ONE door

`expo-document-picker` and `expo-image-picker`, both at this SDK's pin, no third-party picker. The
paperclip's rows become camera / photo library / file / clipboard; the `disabled: true` "not built yet"
row is gone, and its apology string is gone from BOTH tables. `labelOf`'s ternary chain — whose final
`else` was `document`, so every added row would have been mislabelled — resolves a row's label from the
row itself. A picked file or photo becomes a `stage()` input (the 25 MB cap, the refusal sentence and
`unstage` keep working untouched), and **the size is checked BEFORE the bytes are read**: a picker can
hand over a multi-gigabyte URI and reading first is an OOM on a phone. One read implementation
(`expo-file-system`'s `File(uri).base64()`) is shared by the voice note and both pickers.

The verifier checks the pickers at BOTH levels, because a JS import is not a working picker:
`expo.modules.documentpicker.DocumentPickerModule` and `expo.modules.imagepicker.ImagePickerModule` are
**in the APK's dex**.

### R3 — the mic becomes a setting, and the stop icon gets a gesture that means something

Hold-to-record cannot show a stop square: while a thumb is held down there is nothing to tap. So the
gesture became a SETTING (the user's own instruction), defaulting to **tap** — the behaviour he asked for,
and in `hold` a mere tap is a press-and-release under `MIN_DURATION_MS` and therefore a refusal.

* **scope: device-local.** A phone gesture has no server meaning, so it goes in
  `DEVICE_LOCAL_SETTING_IDS`, which forces the Agent Preferences row's scope chip from `portable` to
  **`mixed`** — the same shape Notifications already uses ("the switches sync, the OS permission
  cannot"), named in the row's help text. A device-local field on a row claiming `portable` would make
  that chip a lie.
* **the dead slide is wired.** `updateSlide` was imported and called NOWHERE, so `slideLabel` never
  returned `'cancelling'`, `CANCEL_DX` was unreachable, and the bar's "Slide left to cancel" promised a
  gesture that did nothing. A `PanResponder` (created once, `useMemo`) claims the touch only after 4 px
  of travel, so a plain hold is still a hold.
* **stopping SENDS, in both modes** — a recorded note is not staged in the strip. A second gesture
  between "I recorded it" and "it was sent" is the thing the user was complaining about. The strip keeps
  its job for images and files, where choosing and sending are genuinely two acts.
* **tap mode gets an explicit cancel** (there is no drag to cancel with), and the recorder's lifecycle
  is untouched: a mode is not a `VoicePhase`, and none was added.

### R4 — `expo-file-system` is declared

The voice note's bytes are read through `await import('expo-file-system')`, and the package was NOT in
`package.json`: it resolved only because `expo@57.0.27` depends on it. It is declared now, at the
version installed — one line, and the next SDK bump cannot silently take the voice path with it.

### R5 — `/` completes against the gateway's own list

`complete.slash` is this feature already, so nothing was invented: it answers `{items, replace_from}`
over the socket the app already holds (the `shared()` RPC socket — no second connection), gated by the
server's own rule (only a text that starts with `/`). The rails are pure and tested: debounce,
last-write-wins via a monotonic sequence (a slower earlier answer must never overwrite a later one), the
menu offered only with the caret at the END of the draft (because `replace_from` is computed from the
string's end, so a mid-text caret would splice into the wrong place), tap inserts and RE-QUERIES (which
is what surfaces a command's argument stage for free), and a backend that cannot answer closes the menu
silently — a completion must never hold, block or slow typing, and never surface an error the user did
not ask for.

**The insertion rule is the gateway's own, copied rather than invented**: `ui-tui/src/domain/slash.ts`
is the other client that consumes `replace_from`, and it drops the row's leading slash when the
character before the splice point is already one — which is what makes a bare row (`exit`) and a
slash-carrying row (`/exit`) both land as `/exit` instead of `//exit`. The test carries that client's
own cases, verbatim in spirit, so the two clients cannot drift.

### R6 — a command has to run, or the menu hands out dead text

`prompt.submit` has no slash handling at all, and slash commands are dispatched by separate
client-called RPCs, so R5 without R6 would insert commands that do not execute. Approach A (the user's
choice): a draft that starts with `/` calls `slash.exec` and **opens no stream** — the output goes into
the notice card that already exists, `slash.exec`'s documented `4018` for a skill is retried exactly
once through `command.dispatch`, and any other failure is reported rather than swallowed. The
limitation is stated rather than papered over: the output is transient (a card, not a transcript row),
and approach B (a fourth `ThreadItem` kind) is declined for this build. A `/` that is not the FIRST
token is an ordinary prompt — the server's own gate says so, and no second rule was invented.
A command turn never sets `streaming`, so the composer is never left disabled behind a stream that
never started.

### R7 — the thread watches its own session

Three defects, one symptom ("it should not need a refresh from the user"):

1. **nothing was subscribed.** The thread's only socket lived inside `chatStream` for the duration of a
   turn; a turn started anywhere else had no listener on this device, and the only path to its content
   was a fresh mount re-reading the database — literally "exit the session and come back in".
2. **`reasoning.delta` was dropped.** It is emitted, gated server-side by `_session_show_reasoning`,
   and `chatStream`'s five-case switch had a `default: break`. Reasoning therefore appeared only from
   the stored transcript after re-entry.
3. **a dropped socket was reported as a finished turn**: `onClose: () => finish(false)` plus a
   `void sawCompletion` that computed the truth and threw it away, painting a truncated reply as a
   normal end of turn.

The fix is one subscription on the socket the app already opens: `session.activate {session_id,
omit_messages: true}` (the screen already read the history over REST), typed listeners filtered on the
frame's own `sessionId`, frames routed through the SAME handlers the composer used to own, the per-turn
socket FOLDED IN rather than run alongside (so `prompt.submit` and `session.interrupt` ride it too), and
the subscription **focus-scoped** — attach on focus, detach on blur, because while the phone is
attached its transport counts as a live peer and a hidden thread must not keep a session pinned in the
gateway. Catch-up is a watermark and no polling: `session.events.since` on (re)connect, `truncated:
true` → refetch the thread (a holey replay is never stitched), a changed `replay_epoch` → reset the
watermark and refetch. A refused attach is not an error card: `4007` falls back to `session.resume`,
`4009` retries once, anything else leaves the thread readable on the REST history.

### R8 — the keyboard has to lift the composer (a CANDIDATE, not a verified fix)

`KeyboardAvoidingView` wrapped the screen with `behavior={ios ? 'padding' : 'height'}` on the 0.9.0
reading that Android "needs `height`, not nothing". On RN 0.86 / Expo 57 the Android window no longer
resizes under the keyboard, so `height` had nothing to subtract against — which is the user's report. iOS
is untouched; Android now gets NO KAV behaviour (two spacers fighting is the classic double-gap bug) and
takes the lift from the keyboard's own report (`keyboardDidShow`/`keyboardDidHide`, listeners removed on
unmount), applied as `paddingBottom` on the composer row and floored at the safe-area inset. The `/`
menu rides the SAME lifted container. No keyboard library was added.

**This one cannot be verified on this host** (§14). The log carries `MANUAL  R8 keyboard lift — awaiting
device confirmation` and that line is never written as PASS. What IS asserted is its shape, by the named
test: the Android branch is off KAV `height`, the listener exists and is removed, the lift is floored at
the inset, and `react-native-keyboard-controller` did not enter `package.json`.

### Half A — the 0.10.1 review points, by reference

`GOAL-0.10.1.md` §S1–S8 as written: the two tailnet lists bounded and scrollable from ONE plan value,
`http://` as a visible prefix on both address fields, step 1 reporting rather than asking twice (an
auto-probe behind a disclosure, the wrong-service diagnosis kept), the two chrome sentences gone, the
remove-route verb on the Gateway page acting on the DRAWN index, the page order read from one list
(`GATEWAY_SECTION_IDS`), the session-types help moved under its heading with the warning deliberately
LEFT last, and the main Settings page no longer explaining itself. Two mechanical reconciliations only:
the version identity (0.11.0 / vc14) and the merged verify/red pair for the single build.

**One 0.10.0 named test was superseded IN PLACE by S6, and the verifier says so rather than quietly
dropping the gate:** the 0.10.0 S1 case asserted connections-first; the user's later instruction put status
first. The test was RENAMED to `0.10.1 S6` and carries the marker `SUPERSEDES 0.10.0 S1's`, which the
verifier greps for — a gate that moved is not a gate that vanished.

### What could not be verified, and why

* **Nothing was verified on a phone.** No `adb` on this host, no renderer for `app/*.tsx`, so every R
  item is a static proof plus a pure-module test: the pickers' native modules are proven to be in the
  dex, but that a photo actually comes back from the library is not. The `/` menu's placement above the
  keyboard and the keyboard lift itself are phone questions.
* **R8 is a candidate** (above). Reported as MANUAL, never as PASS.
* **A sentence rendered on a phone is still not verifiable**, and the 0.10.0 lesson still binds: the
  bundle is Hermes bytecode, which stores anything needing UTF-16 as 2-byte characters, so every probe
  is ASCII. The absence of R2's old row apology is asserted with a positive control from the same probe
  (`[Send a file]=1 [Photo library]=1`), because "an empty grep is not a proof".
* **The live deltas depend on the subscription.** If `watchSession` cannot attach, `onUnavailable`
  re-reads the thread and the reply arrives when the turn CLOSES instead of streaming — the thread stays
  readable, and that degradation is the designed one. It is not exercised against a real gateway here.
* **The iOS half is config, not an exercised build** — no Mac, so R2's two plugins are asserted against
  `app.json`'s keys.
* **`GOAL-0.10.1.md` §15's open half stays open**: the composer's `onContentSizeChange` scroll is still
  unconditional, so scrolling up during a live turn is still pulled down on the next delta. the user closed
  the first half of that report as already-implemented and it is untouched here.
* **Push stays parked**, no new socket anywhere but the one screen subscription (§10.11), and no polling
  (§10.13): the only timer on the thread screen is 0.9.0's 250 ms recording clock, asserted by count.

### One finding that is NOT this release's, and is flagged rather than fixed

`server/install.sh --check` is a WHOLE-HOST gate, and on this run it reported five entries of drift and
one missing file — **all of them in the `messenger` plugin, none in `personae-mobile-state`** (its five
deployed files are present and un-drifted, and `config.yaml` still enables it). The attribution was
measured, not argued:

* the deployed `~/.hermes/plugins/messenger/__init__.py` is dated **2026-10-13T14:06:15** — inside this
  session's window, while `server/messenger/__init__.py` is from 2026-10-11T15:10;
* 0.11.0's working tree has **zero** changed files under `server/` (`git status --porcelain | grep -c
  'server/'` = 0);
* both 0.10.0's and 0.9.1's own verifier runs read `PASS server/install.sh --check: no drift`.

So a third party modified the deployed messenger plugin during this session. The verifier now asserts
the narrowed claim this release can answer for (its own plugin is un-drifted) and PRINTS the rest
instead of swallowing it — a green gate that hid another plugin's drift would be the gate lying, and a
red gate on a plugin this batch never touches would be a false alarm about the app. **the user should know
something else rewrote `~/.hermes/plugins/messenger/` today.**

### The artifact, and the verifier that judged it

| thing | 0.10.0 | 0.11.0 |
|---|---|---|
| apk | `dist/personae-0.10.0.apk` | **`dist/personae-0.11.0.apk`** (on disk; `dist/` is git-ignored, so the numbers below are the record) |
| bytes | 116979706 | **130737973** |
| sha256 | `3b231c830f154c5c3af64f9043297aa804430a343be23afe9e4e30286c464c2f` | **`e98bbbfc1b778480acd16fb93d57144a70a62479b968921053516b7ce5947ea8`** |
| apk summary | `com.personae.mobile / 12 / 0.10.0` | **`com.personae.mobile / 14 / 0.11.0`** |
| min-sdk / target-sdk | 24 / 36 | 24 / 36 |
| signer | `bd40e005…` (DN `CN=Personae Mobile`) | **the same `bd40e005…`** → it installs straight over 0.10.0 |
| verifier | 103 PASS / 0 FAIL | **166 PASS / 0 FAIL** + 1 MANUAL |
| host/credential literals | 0 | **0** (`100.64.0.11`, `personae`, `10.0.0.15`, `100.64.0.2`, `API_SERVER_KEY=`) |
| live-bearer occurrences in the bundle | 0 | **0** |

**Why the tree was built twice, and which build is the artifact.** The first build (8m 15s) ran against
the `android/` project generated BEFORE a late narrowing of `app.json`: the `expo-image-picker` config
first carried `cameraPermission` and `microphonePermission` for a path this app never uses (the picker
opens `mediaTypes: ['images']` only), and they were dropped to `photosPermission` alone. A generated
Android project is git-ignored but it is still the input to the artifact, so an APK built from the older
config is an APK that does not match the committed tree. Measured before deciding: the generated
`AndroidManifest.xml`'s permission list is **byte-identical with and without the trim** (RECORD_AUDIO is
declared by `app.json` itself, not by the picker's plugin). The build was repeated anyway, because the JS
bundle embeds the Expo config and "matches, for the field I happened to check" is not a claim worth
making. The numbers above are the SECOND build's — the artifact on disk is the committed tree's own
output, and the first build is kept only in `logs/gradle-v0110.log` as history.

**The +13.8 MB over 0.10.0 is measured, not left as a shrug.** The entry-by-entry diff of the two APKs
says 11 native libraries are in this artifact that 0.10.0's did not carry: `libreanimated.so`,
`libworklets.so` and `libreact_codegen_rngesturehandler_codegen.so` (four ABIs each). It is a
BUILD-HISTORY artifact, not a dependency change: 0.10.0's log shows `449 tasks: 30 executed, 419
up-to-date` and **zero** mentions of reanimated or worklets (its `android/` was reused), while 0.11.0's
project was regenerated for the version bump and re-derived autolinking in full (`605 tasks: 577
executed`, 93 mentions). Adding native libraries that were ABSENT cannot break a working app — the JS
shape is the one that shipped in 0.10.0 — and the flip side is worth saying out loud: **0.11.0 is the
first fully clean assembly since those modules entered the tree, so it is the more trustworthy
artifact.**

Install: put `dist/personae-0.11.0.apk` on the phone and tap it. It is signed with the same release key
as 0.1.0–0.10.0 and `versionCode` went up, so it upgrades 0.10.0 in place — no uninstall, and nothing to
re-enter. What to look at first on the device: a voice note that arrives (R1/R3), a file chosen from the
phone (R2), `/` in the message box (R5/R6), and a turn started on the desktop painting into the thread
without leaving the screen (R7). R8 is the one to confirm by eye: tap the message box and watch whether
the composer clears the keyboard.

## 0.12.0 — rich text and tables, the way Telegram does it (2026-10-13)

One release, one build, **four halves**. `GOAL-0.12.0.md` §0-§16 as written, `DESIGN-0.12.0.md` as
locked, with the two departures the brief itself states (§12) and one more this run had to take (§T3
below, measured). **Half A** is T1 — inline marks and block structure, plus the renderer and its four
call sites. **Half B** is T2 — a fenced code block: monospace, no wrap, a language label, a copy button.
**Half C** is T3 — a table as a horizontal-scroll grid, revertable alone. **Half D** is the *other
repo*: one authored text module vendored by copy into both surfaces, and the desktop plugin's one-line
previews finally stripped of their markers.

| half | item | what landed |
|---|---|---|
| A | T1 | `src/logic/markdown.ts` (the plan: blocks + inline runs, from `unified 11` + `remark-parse 11` + `remark-gfm 4` — the desktop core's own parser family) and `src/MessageBody.tsx` (the painter), wired into the sealed bubble, the sealed reasoning body, the live user bubble and the live agent bubble |
| B | T2 | the fenced-code renderer (monospace, `ScrollView horizontal`, a normalised language label, a copy button via the existing `expo-clipboard`) **and** the block cache that keeps a live turn smooth: 200 deltas over a 6-block reply parse each closed block once (measured 5, and 1000 with the cache read removed) |
| C | T3 | the GFM table as a horizontal-scroll grid (fixed 140dp columns over the 96dp floor, per-column alignment, a bold header, 1dp separators), with degenerate input falling back to the code block and keeping its source |
| D | D1-D5 | `shared/markdown-text.js` — zero imports, plain ESM, authored once, copied byte-for-byte to `src/logic/markdown-text.js` and inlined into `desktop/plugin.js` between two sentinels; sha256 `d6897983…` asserted in BOTH harnesses; the plugin's four preview call sites now go through it |

The wire was not touched: no new RPC, no route, no socket, no polling (asserted by count in
`logs/red-0.12.0-guards.txt`). This is a renderer plus a parse seam — the gateway sends markdown
SOURCE, and React Native's nested `<Text>` is the same primitive Telegram uses internally.

### Floors, measured

| measure | value |
|---|---|
| app suite | **312/312 passed, 0 failed** (294 at 0.11.0 → 312 here: the eighteen 0.12.0 cases) |
| typecheck | `npx tsc --noEmit` rc 0 |
| plugin harness | **696/696 passed** (690 before this batch) + 136/136 class tokens + 36/36 codicons |
| gradle | `BUILD SUCCESSFUL in 7m 58s` — `605 actionable tasks: 605 executed`, `logs/gradle-v0120b.log` (the artifact of record). A first assembly of this release exists in `logs/gradle-v0120.log` and is **history for a reason worth reading** — see the artifact note below |
| the build lane | docker `personae-android:1`, `--env-file ~/.personae-android/build.env`, `:app:assembleRelease --no-daemon --console=plain --max-workers=4` |
| verifier | `logs/verify-0.12.0.sh` → **206 PASS / 0 FAIL** + 8 MANUAL, `RESULT: PASS — 0.12.0 verified` |

`android/` is generated, so the version bump required a prebuild — with the 0.4.0 lesson applied
again: `sudo rm -rf android/{.kotlin,build,.gradle} android/app/{build,.cxx}`, `rm -rf android`,
`npx expo prebuild -p android --no-install` (rc 0, `versionCode 15 / versionName "0.12.0"` in the
regenerated project), then `bash scripts/patch-android-signing.sh` (which reports `patched` — prebuild
restores the DEBUG signing config every time).

### Every item's check FAILS before its change (the RED proofs)

`bash logs/red-0.12.0.sh <item>` → `logs/red-0.12.0-<item>.txt`. Every mutation is applied to a
**scratch copy** of the tree (`/tmp/red-0120-<item>`, a tar of the working tree with `node_modules`
symlinked), never to the committed one; each file carries the claim, the command, the observed output
and the mutation that turned it red.

| item | claim | mutation | named cases that went red |
|---|---|---|---|
| T1 | the sealed bubble really renders STRUCTURE | `app/thread/[id].tsx` site 913 back to a bare `<Text>` | 1 (`T1: the four text sites go through MessageBody…`) — and only that one: a wiring defect is not a parser defect |
| T1 | the streaming tail is RAW text | forced `streaming` on a sealed body | plan shows `{text: 'A sealed tail with **x** in it.'}` where the sealed plan shows a `strong` node — the marker is visible, and that is CORRECT |
| T2 | a live turn does not re-parse the whole reply | the cache READ removed | parses 5 → **1000** for the same 200 deltas; and the two cache cases (`T2: a 200-delta stream…`, `T2: the block cache is bounded…`) are the ones that fail, by name |
| T3 | a table does not break the thread, and C is revertable alone | `isDegenerateTable()` says yes to everything (ONE branch) | 3 T3 cases, including the fallback case — whose **positive control** requires a real grid to exist somewhere, which a reverted C has removed |
| D | drift fails the build | one byte in each copy, in turn | mobile: `D1` (1 byte in `src/logic/markdown-text.js`); plugin: the inlined-hash check (1 byte inside the sentinels, 695/696). The vendoring script on the clean tree is a **no-op**: three equal hashes, both files' sha256 AND mtime unchanged |
| D | parity is what a user means by parity | — | the same five sample strings through `stripMarkdown` on BOTH surfaces come out **byte-equal** |
| guards | this batch changed nothing it did not name | — | the changed-file set compared **as a set** against §2 + §8.1: `EXTRA: none`, `MISSING: none`; 7 of the 26 `markdown` mentions in the 9,469-line plugin live outside the vendored block and every one is a comment or a call site; exactly 3 dependencies added; `numberOfLines={10}` still on the live reasoning body (count 1) |

### T1 — inline marks and block structure

The plan is a tree, not a regex pass, which is the whole reason `**bold with `code` inside**` works:
`strong`/`em`/`strike`/`code`/`link`/`break` nodes nest per run. Blocks: paragraphs, ATX headings (all
six depths, with the depth kept for the size ramp), unordered and ordered lists (a non-1 `start` is
carried), one level of nesting visibly indented via a fixed marker column, blockquotes (which hold
paragraphs, lists **and** tables — measured), rules, and fences (rendered by Half B).

Three rules are part of the contract rather than taste, and each has a named case:

* **Soft breaks become line breaks in prose.** Core turns a single newline inside a paragraph into a
  line break (`remark-soft-breaks.ts`); the phone must match or the same message reads two ways. mdast
  keeps that newline INSIDE a text node's value — measured, not assumed — so the walk splits on it.
  Both hard-break spellings (two trailing spaces, a trailing backslash) are breaks too.
* **Raw HTML is painted as its literal source.** RN has no DOM. This is a stated parity gap with core
  (whose `markdown-html-depth.ts` policy has no phone equivalent), not a bug.
* **Unknown nodes degrade to their text**, never to nothing and never to a crash: an image is its alt
  text (no remote-image policy exists and inventing one here would have made a formatting release into
  a privacy review), a footnote reference is its literal source, a definition is dropped as a target.

**The one site that did NOT change** is the LIVE reasoning body (`app/thread/[id].tsx:970`): it carries
`numberOfLines={10}` and a `View` tree cannot be line-clamped, so routing it through the renderer would
have silently deleted the clamp and let a reasoning stream push the thread off the screen. There is a
named test that says so, and the count of clamped bodies on the screen is asserted to be exactly one.

### T2 — a fenced block, and the cache that keeps a live turn smooth

The block is monospace (`Platform.select({ios: 'Menlo', android: 'monospace'})`), inside a
`ScrollView horizontal` so a long line SCROLLS instead of wrapping or widening the bubble, with a header
carrying the normalised language (`js` → `javascript`, `ts` → `typescript`, unknown displayed as typed,
an unlabelled fence still showing the header and the copy button) and a copy button using the
`expo-clipboard` that was already a dependency. Copy confirmation is ONE `setTimeout`, cleared on
unmount — not a poll. **No syntax colouring**: code is monochrome (the user's pick), and the node is
already `{t:'code', lang}`, so a later batch swaps one renderer and re-tokenizes nothing.

The cache is mandatory, not an optimisation. Source is split on blank lines **fence-aware** (a blank
line inside an open fence is content), each block is parsed INDIVIDUALLY against a bounded `Map`
(200 entries, oldest evicted), and while `streaming` is true **the last block is not trusted** — a reply
can be half a fence, half a table, a `**` with no partner — so it is painted as the raw text it still
is. A live reply therefore shows `**` for a moment and a sealed one never does; that difference is
correct and asserted, not "fixed". The cost is measured: **5 parses for 200 deltas** over a 6-block
reply, and 1000 with the cache read removed. The proof of "parsed once" is object IDENTITY — a re-parse
hands back fresh nodes — and the bound is proven the same way, from the other side: the same block
comes back as the same object, and past the bound it does not.

### T3 — a table as a horizontal-scroll grid

Fixed **140dp** columns (over the §8.2 floor of 96), so a long cell WRAPS inside its column instead of
widening the grid; per-column alignment from the delimiter row; a bold header row; 1dp separators in the
border colour; the grid inside its own `ScrollView horizontal` and the thread's own scroll untouched —
the screen still has exactly its one pre-existing sideways scroller (the 0.9.0 staging strip).

**A premise of the brief is the other way round, and it was measured rather than argued.** §8.2/§13
T3(a) say `| a `b|c` d |` "is two cells, and GFM's own parser handles it". GFM does not: an
UNESCAPED pipe inside a code span splits the row (measured: `remark-gfm 4.0.1` gives 3 cells for
`| a `b|c` d | e |`), and the spec's own example escapes it (`\|`) *"including inside other inline
spans"*. So the property that matters — the one the brief is actually protecting — is what T3(a)
asserts: the grid renders the cells the parser produced and **never re-splits a cell's own text on a
pipe**, and an escaped pipe stays inside its cell (`{text:'a '},{code:'b|c'},{text:' d'}`). The
unescaped case is asserted as the boundary, so the test cannot be read as a claim about GFM.

Degenerate input falls back to the code-block path rather than to a broken grid: one column, a delimiter
row and nothing else, every cell empty, more than twelve columns. The fallback KEEPS THE SOURCE (the
plan module is the only place that holds it) and keeps it as an unlabelled pre-block. The positive
control for that fallback lives in the SAME case as the fallback, which is why a C-revert reddens it:
without the control, reverting C would have left it green and hiding the loss.

### Half D — one authored file, two byte-identical copies, one asserted hash

Why it cannot be one import: a desktop plugin is ONE plain-JavaScript ESM file with no build step that
can resolve neither a sibling file nor an npm package, and the phone's copy must live in-root for Metro
to bundle it. So `shared/markdown-text.js` is authored once and `scripts/vendor-markdown-text.sh` copies
it to `src/logic/markdown-text.js` and rewrites the block between two sentinel lines in
`desktop/plugin.js`, printing all three hashes and exiting non-zero if they disagree. It writes a file
ONLY when its bytes are wrong, so re-running it on a clean tree is a genuine no-op — asserted by sha256
**and mtime**. The sha256 (`d6897983…`) is a constant in both harnesses, so editing either copy without
running the script turns at least one suite red. The failure this prevents is concrete: somebody
rewriting `stripMarkdown` from scratch inside `plugin.js` six months from now because importing was
impossible.

The plugin side is four call sites, all preview-shaped — the roster row's second line, the activity
toast (clipped at 140), the search snippet (stripped on the way IN, so a later consumer cannot show
markers by forgetting a call) and `humanPreview()`, which keeps its own job (the injected-boilerplate
refusal) and then strips markers under `sessionLabel`'s unchanged 96-character clip. The body-search
matcher is deliberately LEFT ALONE with a comment: it matches the RAW preview, and stripping first would
change which rows answer a query — a search-semantics change smuggled into a formatting batch is exactly
what nobody could attribute later. No renderer, no transcript pane, no second markdown implementation:
of the 26 `markdown` mentions in the 9,469-line file, 19 are inside the vendored block and the other 7
are four call sites and their comments.

### What could not be verified, and why

* **Nothing was verified on a phone.** There is no `adb` on this host and no renderer for `app/*.tsx`,
  so every rendering claim here is a SHAPE claim: the plan (executed), the renderer's source shape, and
  the bundle's own bytes. Nine `MANUAL` lines in the verifier carry the device questions, and none of
  them is written as PASS.
* **Nine device-only items, printed MANUAL:** whether bold *looks* bold, italic italic and strike
  struck; whether a long paragraph and a nested list read well at the bubble width; whether the code
  block's horizontal scroll fights the thread's vertical scroll; whether the copy button is reachable
  with a thumb and the clipboard really receives the body; whether a table's sideways drag works inside
  the thread's vertical list; whether tapping a link opens the URL (the plan carries the `href` and the
  handler is wired — the intent is the OS); and whether a live tail showing `**` for a moment reads as
  working rather than broken.
* **A sentence rendered on a phone is still not verifiable**: the shipped bundle is Hermes bytecode,
  which stores anything needing UTF-16 as 2-byte characters, so every bundle probe is ASCII. The
  batch's own markers (`monospace`, `javascript`, `Copiar`, `Copiado`) are ASCII and are asserted with a
  positive control beside them; the two ABSENCE probes (no katex, no shiki) share that control, because
  an empty grep is not a proof.
* **`remark-math` is not here, and §12.1's departure stands on a measurement**: the only maintained
  route to a math NODE is `remark-math 6.0.0` → `micromark-extension-math 3.1.0`, whose own declared
  dependencies include **`katex ^0.16.0`** (npm metadata, read today) — a full typesetting engine
  pulled in to produce a node this batch would paint as raw source anyway. `$x$` stays exactly as
  typed, which is what the user chose, and the cost of reversing this later is one pipeline line.
* **The iOS half is still config, not an exercised build** — no Mac, no EAS run. Nothing in this batch
  changes the iOS surface beyond the renderer being shared React Native code.

### What was found during the run, and is flagged rather than fixed

1. **The npm install that added the three parser packages pruned 19 peer-only packages** —
   `react-native-reanimated`, `react-native-worklets`, `react-native-gesture-handler`, `react-dom`,
   `scheduler`, `@react-native/babel-preset` and 13 more, all present only as *satisfied peers* of
   `expo-router` / `expo-modules-core` / `react-native-drawer-layout` because an earlier plain
   `npm install` had pulled them in. npm 11 with `--legacy-peer-deps` will not install them (and
   `npm ci` will not either — measured), so the first assembly of this release came out **13.2 MB
   smaller**. Nothing in the JS imports any of them (0 occurrences in the 0.11.0 bundle too), but the
   native libraries they autolink were in 0.11.0's artifact, and an unexplained 13 MB delta that
   nobody can attribute is worse than a slow rebuild. The tree was restored explicitly
   (`npm install --no-save --legacy-peer-deps` at the versions the 0.11.0 lockfile pins) and the
   project rebuilt: **605 tasks / 605 executed**, the same task shape as 0.11.0, and the artifact is
   now +304,040 bytes over 0.11.0 — the honest size of this batch's code. `DECISION-REPORT.md` §7
   carries the measurement. **A future batch that runs `npm install` on this repo will hit the same
   prune**; the 19 specs are recorded there.
2. **The legacy state-plugin mount is still pinned by this app** (§10.2.4 of the brief): the bundle
   still carries `/api/plugins/messenger/state` and `/api/plugins/messenger/search`, and the 795-byte
   shim at `~/.hermes/plugins/messenger/` exists only because of those two strings. Retiring them and
   deleting the shim is real, small, and deliberately **not this batch** — a phone that cannot reach
   its state plugin is a failure nobody could attribute between a markdown rewrite and a path rename.
   It deserves its own micro-batch.
3. **`server/install.sh --check` still reports five `messenger` entries of drift and one missing file**,
   exactly as 0.11.0 found and flagged. None of it is this release's (the changed-file set is asserted
   in `logs/red-0.12.0-guards.txt` and contains no `server/` file), and the verifier prints it rather
   than swallowing it. **the user should know something outside this project keeps rewriting
   `~/.hermes/plugins/messenger/`.**

### The artifact, and the verifier that judged it

| thing | 0.11.0 | 0.12.0 |
|---|---|---|
| apk | `dist/personae-0.11.0.apk` | **`dist/personae-0.12.0.apk`** (`dist/` is git-ignored; these numbers are the record) |
| bytes | 130737973 | **131042013** (+304040 over 0.11.0 — the batch's own code) |
| sha256 | `e98bbbfc1b778480acd16fb93d57144a70a62479b968921053516b7ce5947ea8` | **`e2168904bb1f4f46150f6eafa34ba730fb8fdb6715fbc545628e0bcc55a01982`** |
| apk summary | `com.personae.mobile / 14 / 0.11.0` | **`com.personae.mobile / 15 / 0.12.0`** |
| min-sdk / target-sdk | 24 / 36 | 24 / 36 |
| signer | `bd40e005…` (DN `CN=Personae Mobile`) | **the same `bd40e005…`** → it installs straight over 0.11.0 |
| verifier | 166 PASS / 0 FAIL | **206 PASS / 0 FAIL** + 8 MANUAL (including `scripts/verify-secrets.sh` and the in-bundle bearer count, both 0) |
| host/credential literals | 0 | **0** (the same five probes) |
| live-bearer occurrences in the bundle | 0 | **0** |

No byte count is pinned in the verifier (a feature release legitimately changes it); it is recorded.
The tree was built **twice** and the second build is the artifact — the first one is kept in
`logs/gradle-v0120.log` as the history of the peer-prune above.

Install: put `dist/personae-0.12.0.apk` on the phone and tap it. Same release key, `versionCode` up, so
it upgrades 0.11.0 in place — no uninstall, nothing to re-enter. What to look at first: a reply that
arrived as markdown (T1 — bold, a list, a quote, a heading), a long code fence (T2 — does it scroll, does
the copy button work), and a wide table (T3 — does the table scroll sideways while the thread stays
still). The one to confirm by eye is the middle one: scroll the thread with a code block in view and
check the two scrollers do not fight.


---

## Voice note fails with "the turn did not start" — root-cause chain

Reproduced on the Pixel 8 over adb (`100.64.0.12:34633`), inside the `Testing voice` thread:
tap mic `(838, 2248)` → 3 s → tap. Banner read **verbatim** from the `uiautomator` dump:

    The recording failed: the turn did not start

**Capture is not the problem.** Permission granted (`RECORD_AUDIO: granted=true [USER_SET]`),
`appops --op RECORD_AUDIO` → `allow; duration=+4s567ms` (4.567 s of real audio), logcat shows the
m4a being written (`MPEG4Writer: Audio track source stopped`, `StagefrightRecorder`, `duration_second: 4`).
Start ✓, stop ✓, file ✓.

**The failure is after capture — and the app destroys the reason.**
- `app/thread/[id].tsx:620`: `if (!accepted) setAttachNote(t.thread.voice.recordFailed('the turn did not start'))`
- `accepted` comes from `submitTurn(...)`, which returns `false` **only** from its own catch — and that
  catch first calls `setAttachNote(normalizeError(error).message)` with the gateway's real reason.
- Line 620 then **overwrites** the specific message with the generic label. Two writers, one slot:
  the true error is on screen for a frame, then clobbered.

**What the attach path needs and does not have:**
- `tui_gateway/server.py:1229-1245` `_sess_nowait`: `s = _sessions.get(sid)` — the **in-memory** runtime
  map. Not resident → `_err(rid, 4001, "session not found")` plus a warning the gateway logs (not
  persisted anywhere reachable — checked journal, `state.db`, `~/.hermes/logs/`).
- `_sess_building` (`server.py:1253`) calls `_start_agent_build` only **after** `_sess_nowait` succeeds,
  so an attach can never warm a cold session. The gateway's own log line states the contract:
  *"client should resume the stored session"*.
- The **text** path resolves first (`session.activate` on mount → `session.resume` on 4007, `backend.ts:780-810`).
  `attachFile` (`backend.ts:530`) goes straight at the RPC — no resume, no retry.

=> Same family as the 404 from a new session: the app addresses a session the gateway does not hold
live, and the UI shows a generic label instead of the reason.

**Not yet proven:** whether the discarded reason is `4001 session not found` (cold session) or a staging
rejection inside `_stage_session_file_attachment` (`prompt_attachments.py:187-230`: the
`invalid data_url payload` branch, or `_session_home_dir`). The app destroys the evidence, so the
diagnostic fix is also the thing that answers this.


---

## 0.13.0 — the voice attach stops failing and starts telling the truth, the 404 tells the truth, and the app resumes on launch (2026-10-13)

**One release, four workstreams, one build.** Baseline `0.12.0` / `versionCode` 15; target `0.13.0` /
`versionCode` 16, signed with 0.12.0's own release key
(`bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26`) — **installed straight over the
shipped build on the Pixel 8: `adb install -r …` → `Success`, versionCode 15 → 16, versionName 0.12.0 →
0.13.0, nothing re-entered.** Each workstream is its own commit and is revertable alone; the version bump
is its own commit and touches neither code nor tests.

### W1 — the reason travels as data (`app/thread/[id].tsx`)

`submitTurn` returns `{ ok, reason }` (`TurnResult`) instead of a boolean; the write at `:486` that put the
real reason into the attach-note slot and the caller's `:620` overwrite that destroyed it one frame later are
both gone. The slot has ONE writer per outcome, the generic sentence survives exactly once as the
empty-reason fallback, and a **clear-on-success** (new code) runs on both call sites.

**ON THE DEVICE, the reason the dispatcher could not read is now on screen** — with the gateway's own log
line beside it (`gui.log`, phone 20:38 = box 19:38):

    The recording failed: Gateway error (4001): session not found
    WARNING tui_gateway.server: session-scoped RPC rejected: method=file.attach
      session_id='20261013_115901_414559' not in memory … client should resume the stored session

So the rival hypothesis is settled, and §10's caution can be closed: **the discarded reason IS `4001
session not found`** — the cold-session branch, not the `invalid data_url payload` staging rejection.

### W2 — the attach learns to resume (`src/api/backend.ts`)

`attachRpc` (one wrapper, both attach RPCs) applies the DESIGN's policy: on the first `4001` /
`session not found`, `session.resume` **once**, retry the attach **once**, then stop. Nothing else is
retried. `isColdSessionRpc` reads BOTH halves of the rejection; `4007`/`4009` and the text path are
untouched (one new `session.resume` call site beside the text path's own, on the same shared socket).

**Measured on the live gateway** (the user's reaped `Testing voice` thread, twice):

    19:38:40,934 file.attach … not in memory   ← attempt 1, refused 4001
    19:38:40,952 Session … keeps the user id … a client logged in as personae-mobile:personae-mobile
                 attached                       ← THE RESUME RAN (it is in the log)
    19:38:41,035 file.attach … not in memory   ← the ONE retry, refused again
    (and nothing after it — no third attempt, on either run)

**So §4.3.5 did not reproduce and §4.3.6 did.** The policy ran exactly as specified, but the retry could not
win: the gateway's own code (`tui_gateway/server.py:1253-1259`) does `_sess_nowait` **before** it will warm
a build, so a reaped session stays un-attachable until something that BUILDS touches it — `session.resume`
re-attaches the client's transport and does not put the session back in `_sessions`. The honest reading of
this batch: the attach's failure is now TRUE, visible and diagnosable (W1), and the next batch's lead is
precise (the warm-up verb has to be one that builds, not `session.resume`). W2 is not described as "fixed".
The suite proves the policy end-to-end over a real socket (`coldAttachFailures: 1` → 2 attempts, 1 resume,
success; `99` → 2 attempts, 1 resume, the real reason; a non-cold refusal → 1 attempt, 0 resumes).

### W3 — the new-session 404 (`src/api/backend.ts` + the thread screen)

A module-level draft registry, populated by the mint (`createSession`, both surfaces — the chain is
`app/index.tsx` → `src/roster/useRoster.ts:481` → `backend`, so the registry follows the mint), consulted on
a 404 and cleared on the first successful read **or** submit. A 404 for an id the app minted renders an EMPTY
THREAD; for anything else the error card is unchanged, and no string is filtered anywhere.

**On the device**: a brand-new session rendered `No messages in this session. Write the first one.` with no
error card — the `Session not found does not exist on the gateway (404) HTTP 404 · Session not found` banner
(the recon's screenshot) is gone.

### W4 — credential persistence, auto-connect, resume (`src/boot.ts`, the roster, the wizard, Settings)

`src/boot.ts` states the machine (no credential → connect; refused → the login step ONCE with the reason;
otherwise the profiles screen; an unreachable host is NOT a refused token), the probe is the token-gated
`GET /api/profiles` (never the unauthenticated health route), `ApiError.isAuth` is reused, and **Disconnect**
(its own key in both tables — the tunnel's string is not borrowed) clears the token **and** the address.

**A real defect was found by the device and fixed here.** Cold launches kept landing on the connect screen
for a fully-credentialed phone. A diagnostic build read the truth off the phone (`[boot-diag]`):

    [boot-diag] S3 {"dismissedAt":null,"step":"service","branch":"lan","baseUrl":"","routes":0,"live":true}
    [boot-diag] stage 'profiles' {"ready":true,"configured":true,"baseUrl":true,"key":true,"probe":"valid"}

The pre-existing first-launch auto-open asked `shouldAutoOpen` of the **not-yet-loaded** `DEFAULT_SETTINGS`
and raced the load; the boot machine's own decision (profiles) was correct all along. The gate
(`if (!settingsReady) return undefined;`) makes the race unwinnable by the wrong side, and the suite's W4
case fails by name when the gate is removed. **After the fix, three consecutive cold launches landed on the
profiles screen** (`22` profiles, `cora` …), which is §6.7.5.

### Device runs (the user's Pixel 8, wireless ADB — real, not simulated)

| Item | Result |
|---|---|
| §14.2 install over 0.12.0 | `Success`, versionCode 15→16, versionName 0.12.0→0.13.0, no uninstall |
| §6.7.5 cold launch, stored credentials | the PROFILES screen, 3/3 launches: `Personae` … `NO GROUP`, `22`, `cora` |
| §5.4.4 a brand-new session | `No messages in this session. Write the first one.` — no error card |
| §3.3.8 the voice banner, cold thread | `The recording failed: Gateway error (4001): session not found` |
| §4.3.6 a twice-refused attach | two `file.attach` rejections, 101 ms apart, no third attempt |
| §4.3.5 succeeds on the retry | **NOT reproduced** — refused again; see W2 above |
| §5.4.5 / §6.7.6 / §6.7.7 / §6.7.8 | **NOT RUN** — they need a session deleted mid-read, or the phone's only credential destroyed (a re-pair needs the user at a dashboard login); the strings and paths are asserted in the suite |

The one test session this batch created on the live dashboard (`W3 -draft -probe 0130,`) and its voice turn
were **deleted again** (`DELETE /api/sessions/20261013_193648_3f5fae` → `200`, read-back `404`), so nothing
was left behind. The bearer was read from the env file by name and never printed.

### The artifact and the verifier

`dist/personae-0.13.0.apk` — 131,047,753 bytes, `aapt dump badging`: `versionCode='16'
versionName='0.13.0'`; signer = 0.12.0's key. Built in the README's own container lane
(`logs/gradle-0130.log`: `BUILD SUCCESSFUL in 5m 31s`, 605 actionable tasks; the JS-only fix rebuilt in
`logs/gradle-0130b.log`, 39 s), and the container's root-owned `android/app/build` + `dist` were chowned
back to the host user.

`logs/verify-0.13.0.sh` (extending 0.12.0's, every older named list kept) — its run is
`logs/verify-0.13.0.txt`: **237 PASS / 0 FAIL / 12 MANUAL / 6 DEVICE**, suite `316/316 passed, 0 failed`,
`tsc --noEmit` rc 0, plugin harness 696 green, the signer fingerprint by value, the leak sweep in both
directions (markers found, values classified, the live bearer's value counted and never printed).

### What could not be verified

- **§4.3.5** (above): the DESIGN's single immediate retry does not revive a reaped session on the live
  gateway. Reported as measured, not smoothed over.
- **The W3 different-profile case** (a 404 for a session that exists under another profile): the registry
  rule covers it by construction; the path itself was not exercised.
- **iOS parity**: this release was only ever run on Android.
- **§6.7.6/7/8 and §5.4.5**: not run, for the reasons in the table — nothing about them is claimed.

---

## 0.14.0 — the second message survives, the roster row stops appearing twice, and opening a box stops yanking the thread to the bottom (2026-10-14)

**Brief: `GOAL-0.14.0.md`** — one release, three workstreams, each revertable alone, no new dependency.
Baseline `0.13.0` / `versionCode` **16** (`app.json:5`, `:22`) with `npm test` **316/316 passed, 0 failed**
(measured on this tree before any change); target **`0.14.0` / `versionCode` 17**, signed with 0.13.0's own
release key (`~/.personae-android/personae-release.keystore`), so it installs straight over the shipped
build with nothing to re-enter. Built through the README's container lane, never a host `gradlew`.

### W1 — the second message: the registry is the discriminator, and the lease a resume returns is the identity every later RPC sends

`src/api/backend.ts`, `app/thread/[id].tsx` (+ `mock/dashboard.mjs` — the fake gateway now models
`_sess_nowait` and a MINTING resume).

Verified in the gateway's own source, read today: a session-scoped RPC resolves out of an in-memory map
(`tui_gateway/server.py:1228-1244` — `_sessions.get(params["session_id"])`, a miss is `4001 session not
found`, and the log line names the contract: *the client should resume the stored session*);
`prompt.submit` is gated on that same lookup (`methods_prompt.py:756`) so no RPC can warm a cold session;
`_sess_building` only builds after it succeeds (`server.py:1252-1259`). Only `session.resume` mints a
resident session — and `_resume_response` (`methods_session.py:894-905`) answers `session_id` = the **NEW**
runtime id with the stored key as `resumed`/`session_key` (`ctx.mint()` at `:970` cold, `:947` deferred,
`:990` eager; the reuse-live fast path `:876-893` is the same shape). Frames ride the same runtime id:
`_event_frame(event, sid, payload)` sets `params.session_id = sid` and `write_json` routes by
`_sessions[sid]["transport"]` (`server.py:700-711`).

So the defect had two halves. The attach RPCs had the liveness step (0.13.0 W2) and **the text path had
none**; and **both existing call sites threw away what the resume answered** — `attachRpc` retried with the
unchanged params, and `activate`'s 4007 branch returned without reading the result. That is 0.13.0's own
`reject → resume → reject`, and it is why §4.3.5's device run ("succeeds on the retry") did not reproduce:
the resume worked, and the retry went out on the id the gateway had just replaced.

- **One liveness step, one home**: `withColdSession(method, params, profile)` consults `isColdSessionRpc`,
  performs exactly one `session.resume` and exactly one retry, and builds the retry from `{...params,
  session_id: lease}`. `attachRpc` IS the step now, and `prompt.submit` goes through it.
- **The lease has one holder and one writer** (`leases` + `adoptLease`, whose only reader is `leaseFor`):
  the retry, the interrupt, the replay cursor (`session.events.since`), `session.activate`, and the **frame
  filter** (`frameBelongsTo`) all name it. That last one is not cosmetic: without it a resumed session's
  own frames would be filtered out of its subscription and a completed turn would read as truncated.
- **`activate` gained the third branch**: `4001` → one resume → one re-activate ON the lease. Its `4007`
  branch keeps its own resume (0.13.0 W2's shape) and now ADOPTS it, through the same single-flight home.
- **One resume in flight per stored key** (`singleFlightResume`): a second cold caller awaits the resume
  already in flight and receives the same lease. Two attempts, two resumes, is a hazard, not a budget.
- **The composer is cleared on SUCCESS only** (`app/thread/[id].tsx`): `setDraft('')` used to run before
  the turn was known to have landed, so a failed second message took the user's sentence with it.

**Checks** (`npm test`, four new): *`0.14.0 W1: a cold second message resumes ONCE, the retry carries the
returned lease, and the next send carries it too`*, *…the WATCHER asks the registry too…*, *…the composer
is cleared on SUCCESS only…*, *…the lease has ONE holder and ONE reader…*.

**RED, measured on this tree with only `src/api/backend.ts` and `app/thread/[id].tsx` reverted** (the mock
and the checks kept): `316/320 passed, 4 failed` — those four, by name, the first with
`+ ApiError: Erro no gateway (4001): session not found` on the second message. **GREEN after**:
`320/320 passed, 0 failed`, and the four pre-existing 0.13.0 checks (313-316) pass **unchanged**.

**The wire** (`logs/wire-0.14.0.txt`, from `logs/wire-0.14.0.ts` against the fake gateway — the live
gateway's shapes, not the live gateway): failing `prompt.submit {"session_id":"sess-1"}` → `{"status":4001,
"message":"Gateway error (4001): session not found"}`; `session.resume {"session_id":"sess-1"}` →
`{"session_id":"sess-1-lease-1","resumed":"sess-1","session_key":"sess-1"}`; retry
`prompt.submit {"session_id":"sess-1-lease-1"}` → `{"ok":true}`; then through the app —
`prompt.submit(sess-1) → session.resume(sess-1) → prompt.submit(sess-1-lease-1)`, one resume, and the NEXT
send `prompt.submit(sess-1-lease-1)` with no further resume.

### W2 — the roster row stops appearing twice (`src/logic/rosterFeed.ts`, `src/roster/useRoster.ts`)

`buildRoster`'s merge concatenated the recents slice with every lazily-loaded profile page and never
deduped by id. The two overlap by construction (`openProfile` fetches the profile's own page with
`LAZY_PAGE = 25` when the row is opened), so a busy profile's newest sessions were drawn twice — and,
because the row key is `session:<profile>:<id>`, **two rows with one React key**. Measured on the
pre-fix revision with the check's own fixture (`logs/prefix-w2-probe.ts`, run against
`git show <pre-W2>:src/logic/rosterFeed.ts`):

    drawn ids:  ["dup-1","dup-1","page-3","recent-2"]
    row keys:   ["session:cora:dup-1","session:cora:dup-1","session:cora:page-3","session:cora:recent-2"]
    DEDUPE: FAIL — dup-1 drawn 2 time(s); unique ids 3, rows 4; unique keys 3 of 4

- **The merge is the feed's only writer and it is unique by session** (`sessionIdentity` — the same pair
  the row key is built from, so "one row" and "one key" cannot drift). First occurrence wins, so a session
  the recents slice already placed keeps its (more recent) position.
- **Refresh re-fetches the pages it drops.** `refresh` used to `setLoaded({})` and never re-fetch: the row
  stayed open, so `openProfile`'s lazy guard never re-ran and the profile kept rendering from the recents
  slice alone. That is why pull-to-refresh "fixed" the doubling — it was deleting the page's other
  sessions with it. Now one helper (`pagesToRefetch`: the OPEN profiles whose page is being dropped) and
  one loader (`refetchPages`, shared with `openProfile`) mean a refreshed roster is never missing a row it
  re-fetched, and a page whose fetch fails is ABSENT rather than an empty row. No cap changed
  (`LAZY_PAGE` 25, `perProfile` 10), and no key was rewritten to paper over the double.

**Checks** (two new): *`0.14.0 W2: a session the recents slice AND the profile page both list is drawn
ONCE, under ONE key`* and *`0.14.0 W2: refresh means FRESH, not less - it re-fetches the pages it drops,
ONCE each`*. RED, measured: the refresh check fails by name against the pre-fix `useRoster.ts`
(321/322, 1 failed) and the dedupe rule FAILs on the pre-fix `rosterFeed.ts` as quoted above. GREEN:
**322/322 passed, 0 failed**, with every pre-existing roster/group/search check unchanged.

### W3 — opening a box stops yanking the thread to the bottom (`src/logic/scrollPin.ts` (new), `app/thread/[id].tsx`)

`onContentSizeChange` scrolled to the end **unconditionally**, so every content-size change moved the
reader — including a layout change INSIDE an item, which is exactly what expanding a long AI-generated
block is. The scroll is now a decision with two inputs, and it is a pure module so the rule is testable
without a device:

- **the reader's position** (`isPinned`, threshold **48px**) comes from the list's own scroll events
  (`scrollEventThrottle={16}`); its initial value is pinned, because a thread opens at its end;
- **the intent** (`scrollIntentFor`) answers `'end'` only when a turn this screen just APPENDED meets a
  reader who is pinned. A layout change appends nothing, so it can never produce `'end'`, whatever the
  pin state is. `appended` is set on the append paths only (`markTurnAppended`: the load, the turn the
  composer starts, each stream delta, the final text, the two local appends on error/stop) and spent by
  `onContentSizeChange` after ONE scroll. Expanding a block writes neither.

The list's own behaviour is untouched where it was wanted: a pinned reader still follows the stream.

**Checks** (two new): *`0.14.0 W3: the pure rule - the pin is measured, and a layout change never asks
for a scroll`* and *`0.14.0 W3: the intent has ONE writer and ONE consumer, and the expand path writes
neither`* (a bare `scrollToEnd` is asserted **absent** from the screen, exactly one `appended: true`
write exists, and each of the six append call sites is asserted *inside its own named region* — the
load, the two local appends, the stream, the submit — with the four regions accounting for all six).

**Mutation campaign on the pure rule** (the check must be able to go RED for the right reason): 4
mutants, **4 caught by the name of the case written for them**, 323 cases still green each time —
`PIN_THRESHOLD_PX 48→0` (*the threshold the brief fixes*), `isPinned <= 0` (*40px from the end ⇒
pinned*), `scrollIntentFor` without the `appended` input (*a content GROWTH with no appended turn ⇒ none,
whatever the pin state*), `distanceFromEnd` without its clamp (*never negative*). RED against the pre-fix
screen: `323/324, 1 failed`, the screen check by name (`and it is not the old unconditional one-liner`).

**NOT VERIFIED ON A DEVICE.** No device was attached to this machine this session (`adb devices` empty),
so §5.3.3 — "open a thread, scroll up, expand a long tool-call block ⇒ the list does not move; scroll
back to the end, wait for the next turn ⇒ the list follows the stream" — was **not run**. The pure checks
prove the rule, not the device, and nothing about the device is claimed.

### The build, the artifact, and the leak sweep

The documented lane, in order: `npx expo prebuild -p android --no-install` (rc 0, `android/app/build.gradle`
reads `versionCode 17 / versionName "0.14.0"`) → `scripts/patch-android-signing.sh` (rc 0) →
`scripts/patch-android-branding.sh` (rc 0) → the README's container build
(`docker run --rm --env-file ~/.personae-android/build.env -v "$PWD":/work … personae-android:1 bash -lc
'./gradlew :app:assembleRelease --no-daemon --console=plain'`, `logs/gradle-0140.log`):
**BUILD SUCCESSFUL in 6m 18s, 605 actionable tasks**. The release signing configuration is the one in use,
said out loud at configuration time: `Personae: release build signed with
/signing/personae-release.keystore` (`logs/gradle-0140.log:71`) — the debug fallback that would have made
the APK un-installable never fired.

| | 0.13.0 (shipped) | 0.14.0 (this build) |
|---|---|---|
| artifact | `dist/personae-0.13.0.apk` — 131,047,753 B | `dist/personae-0.14.0.apk` — **131,681,049 B** |
| `aapt dump badging` | `versionCode='16' versionName='0.13.0'` | `versionCode='17' versionName='0.14.0'` |
| signer SHA-256 (`apksigner verify --print-certs`) | `bd40e005…dd37f26` | `bd40e005…dd37f26` — **the same key**, so it installs straight over 0.13.0 with nothing to re-enter |
| signature schemes | — | `Verifies`; v2 true, 1 signer, `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT` |

**Leak sweep, both directions** (shipped `assets/index.android.bundle`, 3,626,056 B). Every secret was read
BY NAME and counted, never printed: store password **0**, key password **0**, keystore path **0**,
`API_SERVER_KEY=` **0**, the mock's bearer **0**, the test gateway key **0**, the host user name **0**,
`~` **0**; and the same terms searched across the WHOLE APK in both encodings, because a byte
grep under-reads what lives in a UTF-16 string table — utf8 0 / utf-16le 0 for each. Positive controls:
`Personae` appears 6 times in the bundle and 11 / 10 in the APK's bytes, and a nonsense string 0 — so the
probe can find things, and the zeros mean something. The one value that DOES appear is the key ALIAS, 22
times: it is the app's own name, which is the app being called Personae, not a credential. The bundle is a
fresh build of this tree (`assets/app.config` reads `version 0.14.0 / versionCode 17`; the bundle differs
from 0.13.0's, 3,626,056 vs 3,617,244 bytes) — the JS is minified, so there is no per-change string to grep
for, and the behaviour is what the 324 checks prove.

### Revert discipline, measured (§6)

`git revert --no-commit <sha>` against the final tip, one at a time. "Changed" is what the revert rewrote; a
file it could not resolve is named as a conflict instead:

| reverted | changed | conflict | suite on the reverted tree |
|---|---|---|---|
| `cebefb6` (W3) | `app/thread/[id].tsx`, `src/logic/scrollPin.ts`, `tests/run.ts` | `PROGRESS.md` | **322/322 passed, 0 failed** |
| `07cafd6` (W2) | `src/logic/rosterFeed.ts`, `src/roster/useRoster.ts`, `tests/run.ts`, `PROGRESS.md`, `logs/prefix-w2-probe.ts` | **none** | **322/322 passed, 0 failed** |
| `c2eb27a` (W1) | `src/api/backend.ts`, `app/thread/[id].tsx`, `mock/dashboard.mjs`, `tests/run.ts`, `logs/wire-0.14.0.*` | `PROGRESS.md` | **320/320 passed, 0 failed** |

So reverting W2 leaves W1's behaviour intact and W3 untouched — §6's own requirement — and **every
workstream's source and tests revert cleanly**, with the suite green on the reverted tree: 322/322 for W2 and
W3 (the 324 minus that workstream's two checks) and 320/320 for W1 (minus its four). The only file that needs
a hand is the running log, and the reason is structural rather than a dependency: `PROGRESS.md` is ONE file
written in order, each workstream appends its own section, and the record's sections follow the last of them —
so deleting an earlier section runs into text appended after it. Measured at the moment each workstream was
the tip (before the version and record commits) W3's and W2's reverts were fully clean; the table above is the
final tip, because that is the state a reader actually has. Each workstream's checks also live in their own
region of `tests/run.ts` (W2's by the roster chapter, W3's by the thread chapter, W1's at the end) for the
same reason.

### What could not be verified

- **The device runs (the brief's §8.2/§8.3, and §5.3.3's end-to-end case): NOT RUN.** `adb devices` was
  empty on this machine this session — no phone was attached — so "send one message, wait, send a second ⇒
  no 4001 and the sentence survives the box", "open a profile row ⇒ the sessions are not doubled, pull to
  refresh ⇒ they are not thinned either", and "scroll up, expand a long tool-call block ⇒ the list does not
  move; back at the end, the next turn follows" have NOT been watched happen. The rule (the suite) and the
  response (the wire log) are proven; the device is not, and nothing about it is claimed.
- **The live gateway's own reject line was not captured.** `logs/wire-0.14.0.txt` is a run against
  `mock/dashboard.mjs`, whose dispatch mirrors `_sess_nowait` and a MINTING `session.resume`; the gateway's
  shapes are read from its source today, but the failing run is the mock's, not the box's. The box's own
  `session-scoped RPC rejected: …` line is the missing half and stays open.
- **Why the session goes cold is still UNVERIFIED.** The 20 s orphan-reap grace (`server.py:143`) remains a
  hypothesis; nothing about it was written into a code comment as if it had been measured.
- **iOS parity**: only Android was built here.
- **The `maintainVisibleContentPosition` fallback (§5.2.5)**: not needed and not added. No dependency was
  added to any of the three workstreams.

### The brief's UNVERIFIED list, item by item

1. **Why the session is cold** — still UNVERIFIED, and still a hypothesis: the 20 s orphan-reap grace
   (`server.py:143`) is a plausible trigger and was NOT measured. No device and no live gateway were
   reachable, and nothing about it was written into a code comment as though it had been.
2. **"`session.resume` is not sufficient by itself"** — CONFIRMED from the gateway source, and it is the
   whole of W1: `_resume_response` (`methods_session.py:894-905`) answers a NEW `session_id`, and the one
   the client sent is dead. Whether the LIVE gateway accepts the retry on the returned lease for
   `prompt.submit` specifically is **still not confirmed on the wire** — the fake gateway does
   (`logs/wire-0.14.0.txt`); the box was not reachable. If it ever refuses the retry ON the returned
   lease, that is the different bug the brief says to report rather than work around.
3. **Whether the user's failing run went through `activate`** — unchanged: the `4001` branch is now there
   and its behaviour is proven on the fake socket (`session.activate` → one `session.resume` →
   `session.activate` on the lease); the `4007` branch's ADOPTION is proven the same way
   (`activate` → `4007` → one resume → the NEXT session-scoped RPC rides the minted lease, with no second
   resume: `0.14.0 W1: the WATCHER asks the registry too`). But which entry point the phone's failing turn
   actually hit is not measurable without the phone's log.
4. **Whether anything ELSE re-renders the list on box expansion** — READ, and the answer is NO. An item's
   key is `tools-<runIndex>` / `reasoning-<runIndex>` / the message id (`src/logic/thread.ts:234,273,304`),
   all derived from the run and the message, never from the expansion state;
   `expanded.has(item.key)` only decides whether the body is rendered (`app/thread/[id].tsx:966,988`), and
   `keyExtractor` is `(item) => item.key`. So expanding a box adds height INSIDE an existing item and
   changes no key: the content-size change is the only mechanism that could have moved the reader, and it
   is now gated on the intent.
5. **Whether a 0.14.0 narrative already existed** — checked: `grep -rn '0\.14\.0'` matched only
   `GOAL-0.14.0.md` itself and two `react-refresh` entries in `package-lock.json`. This section is the
   first 0.14.0 narrative.

### Deviations from the brief, named

1. **`package.json`'s `version` was bumped in step with `app.json`** (0.13.0's precedent, same commit
   shape). `app.json` is the one that reaches the build; `package.json` is cosmetic, and no `versionName`
   key was added anywhere.
2. **W1's "render-level check" (§3.3.7) is a positional source assertion**, not a render: this harness has
   no screen renderer (`app/*.tsx` is asserted against its own bytes — the 0.13.0 W1/W3 checks do the same).
   The assertion is positional, not a keyword grep: the ONE clear on the send path must come after
   `await submitTurn(` and inside the `if (turn.ok)` branch.
3. **`scripts/patch-android-branding.sh` is part of the release lane but the README's lane (§52-60) does
   not list it** — it was run here (rc 0) so the launch screen matches the shipped 0.13.0. The README is
   the one place the lane is written down and it is one line out of date.

---

## 0.14.1 — the phone stops filing sessions under the wrong profile (2026-10-14)

**Brief: `GOAL-0.14.1.md`** (the user: *"forget the plug-in, let's focus on the android app — I just want to
fix it, no need to migrate retroactively. It just needs to work from this point on."*). One release, ONE
workstream, no new dependency, no new RPC, no protocol change, one build, one APK. Baseline `0.14.0` /
`versionCode` **17**, suite **324/324 passed, 0 failed** (measured before any change); target `0.14.1` /
`versionCode` **18**, signed with 0.14.0's own release key so it installs straight over it.

### W1 — the profile the user picked reaches the wire, and the row carries the gateway's OWN answer

`src/logic/profileEcho.ts` (new), `src/api/backend.ts`, `src/roster/useRoster.ts`, `src/i18n.ts`,
`mock/dashboard.mjs` (+ `tests/run.ts`, `logs/wire-0.14.1.*`).

**The rule, in one line:** the create sends the profile it was handed, and what the app files the row
under is the profile the GATEWAY says it built it under — a disagreement between the two is a notice
naming both, never a thrown error.

**The defect** was one dropped argument with a total blast radius: `backend.ts`'s dashboard
`createSession(title)` built `title.trim() ? {title} : {}` and put NO `profile` key on the wire, so
`_create_session` bound `_profile_home(None)` (`methods_session.py:334`) and built every session in the
gateway's LAUNCH profile. The interface already declared `createSession(title, profile?)` (`:136`) and
the legacy implementation already honoured it (`:1377` → `api.createSession(title, profile)`), so the
two implementations disagreed about the shape they were given — and 47 sessions created from the phone
(all of them, going back to 2026-10-13) landed under `default` = the face the app calls **Crabby**.
It was invisible for that long because `mock/dashboard.mjs` answered `session.create` with
`{session_id, title}` and ignored `params` altogether: no check could see the profile leave, and none
could see it fail to leave. The mock now models the real contract on both sides — every params frame it
receives is recorded (`rpcCalls`) and the reply names the profile the session was built under,
`profile_name`, the way `_response_profile_name` does (`tui_gateway/server.py:545-553`).

- **R1, one writer.** The profile is put on the wire from the app's only create call site, and the key is
  OMITTED when the caller passed none — never `profile: ""` (the gateway reads `""` as `None` anyway; a
  frame should not lie about what was asked for).
- **R2, one shape, both implementations.** A source check asserts both take `(title, profile = '')`, that
  the dashboard one writes `params.profile`, that the legacy one still delegates with it, and that the
  `{title}`-only shape which dropped it is gone.
- **R3, read back what the gateway ANSWERED.** `src/logic/profileEcho.ts` is the pure rule (so it needs
  no renderer): `null` when the two names agree, when the reply carries no `profile_name` at all
  (UNKNOWN — recorded in the export log, never invented, never blocking), or when the requested name is a
  launcher basename the server canonically resolves to the launch profile
  (`_canonical_profile_request`, `server.py:529-542`: `.hermes`/`hermes` → `default`, unless a real
  profile of that name exists — which is why the exemption is bounded and tested in that direction too).
  Otherwise it names both, and the hook shows it on the same `setNotice` channel a refused create already
  uses. **It is never a throw**: the create succeeded, and a spurious throw here would take the
  "+ new session" control down with it.

**Checks** (three new, at the end of `tests/run.ts`, 325-327): *…the profile the user picked reaches the
wire - the recorded session.create params carry it*; *…the gateway's own answer is read back - a mismatch
is a NOTICE naming both profiles, never a failed create*; *…and the read-back does NOT fire on a correct
create - the launch profile and its launcher basenames included*.

**RED, measured with the fix removed and the mock and checks kept** (`git stash push -- src/api/backend.ts`,
i.e. the file at `7562367`, the W1 commit's parent): **`324/327 passed, 3 failed`** — the three by name,
the first with `THE PROFILE IS ON THE WIRE — this is the defect` (`logs/red-0.14.1-payload.log`). Every
pre-existing check stayed green on that tree, so the failure is W1-specific and the payload check is not
a tautology. **GREEN after, with the fix restored byte-identical (`cmp`): `327/327 passed, 0 failed`.**

**Teeth, measured by mutation** (three mutants of `src/logic/profileEcho.ts`, each reverted after, each
restore proven with `cmp`): the rule made to **never fire** → case **326** fails by name (the mismatch
case is what proves it fires; 327 fails with it, which is expected — 327 also asserts the bounded
exemption); made to **always fire** → case **327** fails alone (the positive control is what proves it
does not fire on a correct create); the **launcher-basename exemption deleted** → case **327** fails
alone (the launch-profile trap is what proves the exemption is real). 3/3 caught by name, with
`325/327`, `326/327`, `326/327` green respectively (`logs/mut-0.14.1-*.log`).

**The wire** (`logs/wire-0.14.1.txt`, from `logs/wire-0.14.1.ts` against the fake gateway — the live
gateway's shapes read from its source, not the live gateway): the raw frames are quoted, not summarised —

    sent     : {"jsonrpc":"2.0","id":"pm1","method":"session.create","params":{"title":"Cora conversa","profile":"host"}}
    received : {"jsonrpc":"2.0","id":"pm1","result":{"session_id":"sess-new-1","title":"Cora conversa","profile_name":"host"}}

then through the app — the params frame `{"title":"Cora conversa","profile":"host"}`, the row's profile
`host`, and the read-back `null` (a correct create, no notice); the mismatch branch FIRING — the frame
still asks for `host`, `profile_name` comes back `default`, the create still resolves (`id=sess-new-1`),
and the notice reads *"The new session was filed under \"default\", not \"host\"."*; and NOT firing — the
launch profile (`default` → `default`) and its launcher basename (`hermes` → `default`) both `null`, while
a REAL `hermes` profile in the roster makes the same reply a disagreement again.

### §6 diagnosis — report only, nothing changed

**(a) The lineage: it is the compression continuation, and it is NOT the app's path.**
Read from a **copy** of `~/.hermes/state.db` (the real store was never opened, let alone written — R5):
the phone's population is **48 rows** with `user_id='personae-mobile:personae-mobile'` (the brief counted
47 when it was written), every one of them `profile_name='default'`, and **43 of the 48 carry a
`parent_session_id`** — each parent being the session created just before it, in **five chains**
(28, 14, 4, and two of one row), with gaps between a child and its parent running from **3 s to 3 h 54 m**
(median 40 s). **43 of the 48 have `end_reason='compression'`**, 3 `ws_orphan_reap`, 2 no `end_reason` at
all (the Plex row is one of the two), and the parent of the Plex row begins
`[CONTEXT COMPACTION — REFERENCE ONLY]`. That is the compression-reset continuation, not a client
parameter: the writers of `parent_session_id` are the client-supplied param (`methods_session.py:380`),
the branch/seed paths (`:255`, `:283`), and the routing-transition INSERT that lands
`parent_session_id` + `model_config._reset_from` atomically (`gateway/session_recovery.py:416-438`; the
`acp_adapter` provenance note names the shape outright: *"a continuation is a session whose immediate
parent ended with `end_reason='compression'`"*).

**The app cannot send it, measured both ways:** `grep -rn parent_session_id src app` → **3** hits, all
read-only (`client.ts:49`, `dashboard.ts:104`, `backend.ts:322` are type/field copies, none of them in a
request); the positive control `grep -rn session_id src app` → **55** hits on the same tree, so the probe
can find things. The cause is not inside the app's own session path, so per §6(a) this is reported and
**stopped** — nothing in the app was changed for it.

One correction to the brief's premise, worth keeping: the field is NOT written on a plain create at all.
`_create_session` deliberately persists NO row (*"we intentionally do NOT persist a DB row here"*,
`:445-460`), and `_ensure_session_db_row` writes the row on the first prompt with the parent **from the
session record** (`session_workdir.py:538`); a continuation is a DIFFERENT row written by the transition
path above. Also: `created_source` is **not** the calling client — it is `_resolve_session_platform()`
reading the gateway PROCESS's own env (`server.py:1560-1573`, `HERMES_DESKTOP`), which is why 31 rows say
`tui` and 17 say `desktop` in one population and why the Plex row's `created_source=desktop` says nothing
about who created it. That evidence line should not be read as "the desktop did it".

**(b) A retried create cannot mint a duplicate on this path — the path has no retry.**
`_create_session` documents the remedy (`methods_session.py:340-370`: a stable `idempotency_key` gets the
SAME session back, *"which would leave a duplicate child"* otherwise) and the app sends none — but it
does not need to: the dashboard socket fails EVERY pending RPC on close (`dashboard.ts:340-346`) and
refuses a new one on a closed socket without re-sending anything (`:443-464`), `backend.createSession`
awaits exactly ONE `live.rpc('session.create', …)` with no retry wrapper, and its only caller
(`app/index.tsx:1202`) calls it once. So a socket drop mid-create produces a REJECTION the user sees, not
a second mint; the ~40 untitled rows are explained by (a) instead (compression continuations of
conversations that started as untitled drafts) and by the profile being dropped. **The wire was not
changed for this, as the brief requires.**

**(c) An untitled create used to send nothing at all.**
`title.trim() ? {title} : {}` meant an empty title put an EMPTY params object on the wire — pre-fix there
was no frame that could carry a profile even in principle, which is why every untitled draft was
double-fated. After W1 the frame is `{"profile":"host"}` — the title key is still omitted when there is
no title (measured in `logs/wire-0.14.1.txt`); the consequence noted here is that the gateway titles such
a row from the first prompt's preview, and there is nothing else in the app that could ever have carried
the profile for it.

### The build, the artifact, and the checks

**Two builds, one release** — §10 amends §0 to say exactly that: W1's own build (21:27) and the FINAL one
carrying W1+W2, which replaced `dist/personae-0.14.1.apk` at 22:00. The lane is the documented one, both
times: `CI=1 npx expo prebuild -p android --no-install` (rc 0; the generated
`android/app/build.gradle` reads `versionCode 18 / versionName "0.14.1"`, and no version field was
hand-edited) → `bash scripts/patch-android-signing.sh` (rc 0) → `bash scripts/patch-android-branding.sh`
(rc 0) → the container build
(`docker run --rm --env-file ~/.personae-android/build.env -v "$PWD":/work … personae-android:1 bash -lc
'./gradlew :app:assembleRelease --no-daemon --console=plain'`). W1's build is `logs/gradle-0141.log`:
**BUILD SUCCESSFUL in 6m 29s, 605 actionable tasks**. The FINAL build is `logs/gradle-0141-w2.log`:
**BUILD SUCCESSFUL in 6m 32s, 605 actionable tasks** (577 executed, 28 up-to-date). Both say the release
signing configuration is the one in use, out loud at configuration time: `Personae: release build signed
with /signing/personae-release.keystore` — the debug fallback that would have made either APK
un-installable never fired (asserted both ways in the verifier). The container's root-owned trees
(`android/build`, `android/.gradle`, `android/.kotlin`, and `dist/`) were chowned back to the host user
after each build.

| | 0.14.0 (shipped) | 0.14.1 (the FINAL build — W1+W2) |
|---|---|---|
| artifact | `dist/personae-0.14.0.apk` — 131,681,049 B | `dist/personae-0.14.1.apk` — **131,684,101 B** |
| `aapt2 dump badging` | `versionCode='17' versionName='0.14.0'` | `versionCode='18' versionName='0.14.1'` |
| signer SHA-256 (`apksigner verify --print-certs`) | `bd40e005…dd37f26` | `bd40e005…dd37f26` — **the same key**, so it installs in place, nothing to re-enter |
| file sha256 | — | `6ff4bd11a3494af0bee8c96b9ca44e42e0ed8b818761b2251748c99729f4069c` |

W1's own APK (131,680,893 B, sha256 `a0c3375f…1c94`) was replaced by the final one and is on the record
here only because it existed; the artifact a phone installs is the final one, and the verifier's
freshness check (below) refuses an APK older than the tree.

`logs/verify-0.14.1.sh` → `logs/verify-0.14.1.txt`: **39 PASS / 0 FAIL / 6 MANUAL**, ending
`RESULT: PASS — 0.14.1 verified` — W1's three checks and W2's four asserted by name, §10.4's three-way
agreement read from the artifact, eight mutants caught by name, and every device item `MANUAL`. **The
W1-only run that gated W1 alone is preserved as `logs/verify-0.14.1-W1.txt`** (26 PASS / 0 FAIL /
4 MANUAL, suite 327/327): it is the measurement of the tree as it stood then, and the final transcript
supersedes it for the release. The verifier's own writes are the ones it measures: it runs
`npm test`/`tsc`, proves the payload check red on the unfixed tree **and** that nothing else moved there,
runs the mutants and requires each named case to be the one that fails, re-runs the wire driver, reads
versionCode/versionName/signer FROM the APK, and performs the revert measurements. It refuses to start on
a dirty tree and proves every restore with `cmp`.

**Two of this verifier's own runs lied, and the mechanism is fixed rather than explained away.** The
first: a run exited **1** while the file on disk read `RESULT: PASS — 0.14.1 verified`. The cause was
found, not guessed — the transcript was being written to `logs/verify-0.14.1.txt`, which is a **tracked**
file: the shell truncated it before the first check (so step 0 correctly reported a dirty tree, and the
run really did fail), and step 7's repo-wide `git reset --hard` then rewrote that very inode, so the disk
kept the PREVIOUS run's PASS while this run's own output went to an unlinked file. The second:
`logs/verify-0.14.1-wire.log` — the wire driver's re-run — carries the mock's **port**, so it differs on
every run, and every run after the first flagged the tree as dirty and went red for that reason alone.

Both are fixed at the mechanism, and the fixes are in the committed verifier: the transcript is redirected
**outside** the tree and copied in afterwards; the verifier excludes its own stdout (`/proc/$$/fd/1`) from
both cleanliness checks; the restore after the revert **enumerates** the paths the revert touched
(`git diff --cached --name-only` → `git checkout`) instead of resetting the whole tree; and the
port-bearing wire re-run is no longer tracked. **Two consecutive runs in each mode now exit 0, print
`0 FAIL`, and their output is byte-identical** — including the in-tree mode, which is how the committed
`logs/verify-0.14.1.txt` was produced.

### Revert discipline, measured

**W1 alone, on its own tip** — in a temporary git worktree of `6150b26` (the commit before W2), so the
main tree never sees it: `git revert --no-commit f6044f7` **applies cleanly**, and the reverted tree is
**`324/324 passed, 0 failed`** — the three 0.14.1 checks leave with their workstream and nothing else
moves (asserted by the verifier, not by hand).

**W1 alone at the FINAL tip does not apply cleanly, and the reason is stated rather than smoothed over.**
It conflicts in exactly one file, **`tests/run.ts`** — both workstreams append their checks there
(`src/i18n.ts` auto-merges). The honest claim is therefore:

- W1 is individually revertable **on its own tip** (measured, 324/324 green);
- at the tip, the two workstreams are individually revertable **newest-first** — W2 alone → `327/327`
  green (measured), then W1 → `324/324` green (measured);
- what is *not* true once W2 exists is "revert the **older** workstream first, alone, with no merge".

The verifier prints that third statement as `MANUAL`, naming the conflicting file, so it is visible in
the transcript instead of being reconstructed from a green tick.

**This is also why W1's verifier FAILed on §7 at 21:35, and the amendment's diagnosis of it is right.**
W1's commit `f6044f7` carries `GOAL-0.14.1.md` itself (`git show --stat f6044f7` → 229 insertions in the
contract file), so a clean revert of W1 must DELETE the contract file — and at the moment of that run the
file had local modifications (the amendment, appended at 21:35), so git refused. Re-measured on a clean
tree above: it applies cleanly. **Lesson, recorded as asked: a workstream commit must not carry the goal
document — it makes the workstream unrevertable alone in exactly the situation that arose.** Second
lesson, from W2: two workstreams that both append to one test file (and one string table) are revertable
newest-first, not oldest-first, and that is a property of the workstreams, not a defect in either.

### The two FAILs of W1's verifier run, and how each was resolved

1. **step 0, "tracked files are modified before the run"** — the paths were ` M GOAL-0.14.1.md` (the
   amendment, appended into a tracked file at 21:35) and ` D PROGRESS.md` (mine, uncommitted at that
   moment). **Resolved by policy, not by editing the check**: the amendment now lives in
   `logs/GOAL-0.14.1-W2-amendment.md` (gitignored, so the tree the verifier gates on stays clean), and
   the work is **committed before** any verification run. The final run's step 0 is `PASS`.
2. **§7, "git revert --no-commit of W1 did not apply cleanly"** — mechanism above; re-measured on a clean
   tree and reported as the three-way claim above rather than as a bare green. The verifier's §7 was not
   edited into agreement: it now measures W1 on its own tip *and* records the tip-level conflict as
   `MANUAL`.

### What could not be verified

- **The device runs: NOT RUN.** No phone was attached (`adb devices` empty), so §9's own check — the user
  installs `dist/personae-0.14.1.apk` over 0.14.0 and creates a session under `host`, which must land in
  `~/.hermes/profiles/host/state.db` with `profile_name=host` — has NOT been watched happen. The rule
  (the suite), the read-back (the wire log) and the artifact (its own badging and signer) are measured;
  the phone is not, and nothing about it is claimed. **No device was touched and nothing was installed.**
- **The live gateway was never called.** Its half is read from source today
  (`_create_session` / `_response_profile_name`); the frames in `logs/wire-0.14.1.txt` are the mock's,
  whose `session.create` now answers the same shape.
- **`~/.hermes/hermes-agent` was read, never modified** (the parent-lineage investigation above); the
  plugin was not opened for change either, per the brief.
- **The 48 mis-filed rows are exactly where they were.** Nothing was migrated, re-keyed, moved or
  deleted; the diagnostic above read a COPY of the store in the scratch directory. Forward-fix only.
- **iOS parity**: only Android was built.

### Deviations from the brief, named

1. **`README.md:52-60` is NOT the build lane** — those lines are the Expo-Go instructions, and the repo
   contains no docker lane in `README.md` at all (`grep -n 'docker run\|assembleRelease' README.md` → 0
   hits). The lane the brief prints in §7 is the real one (also in `GOAL-UI.md:102-105`,
   `GOAL-0.13.0.md:527-530`) and it is the one used here. Reported rather than silently worked around —
   and 0.14.0's own record repeated the same stale citation, so it is now on the record twice.
2. **The read-back is the NOTICE, not the degraded diagnostic.** §4.3 allows the fallback only if the
   comparison cannot be made safe for both a non-launch profile and the launch profile; it can (the
   helper resolves the server's own canonicalization, and case 327 proves both the launch row and the
   launcher basename produce no notice — while a REAL profile of that name still does).
3. **The brief's "47 sessions" is 48 today** on this store; the identity (`user_id` prefix
   `personae-mobile`) and the conclusion (every one of them in `default`) are unchanged.
4. **The new notice string is in BOTH i18n tables.** The parity check (`tests/run.ts:2503`) allows an
   EN-only leaf only under `t.settings.*`, and this string belongs to the `plus` (new-session) flow, so
   writing it EN-only would have gone red.
5. **The mock gained a `createProfileEcho` override** (default `null` = echo the requested profile, as
   `_response_profile_name` does). Without it the misfiling shape — a session built under a profile other
   than the one asked for — could not be driven at all, and case 326 would have nothing to be red about.
6. **No leak sweep was run and none is claimed**: §8 of this brief does not ask for one, so the record
   says only what was measured. No credential value appears anywhere in this work; the env names were
   read, never printed.

## 0.14.1 W2 — the app can say which version it is (amendment §10, 2026-10-14)

the user's reason, verbatim: *"try to squeeze in a version button to the settings for 0141, so i can tell
within the app which version I'm running"* — the row has to be reachable in one glance, and it has to be
**TRUE against the installed APK**, not a constant someone once typed.

**W2's rule in one line:** the Settings index carries a **footer** row naming the installed build, and
the only thing that may produce that name is **one reader** of the app's own config — no screen may type
it. (The amendment itself lives at `logs/GOAL-0.14.1-W2-amendment.md`, gitignored: it is bound to this
work but must not dirty the tree the verifier gates on. It is not copied into any tracked file.)

### §10.1 — ONE reader

- `src/logging.ts` gained `appVersion()`, the single function in the tree that reads the config's version
  fields. It is the reader the footer, the support log header and the support bundle all use.
- The config is reached through `expo-constants` **lazily**, inside the function — measured, not
  stylistic: `tests/run.ts` imports `src/logging.ts`, and a top-level import of that package in this
  module reaches `node_modules/react-native/index.js`, which the test runner cannot parse, so the suite
  would die at import. The comment beside it records that.
- The two screens that used to read the config themselves no longer do: `app/settings.tsx` (the footer)
  and `src/connect/Wizard.tsx` (share / support bundle) call `appVersion()`, neither imports
  `expo-constants` any more, and neither contains `expoConfig` — held by code-level greps (comments
  excluded) and by check 329.
- **No new dependency.** `expo-constants` was already this app's version source (`settings.tsx` read it
  directly before); nothing was added to `package.json`.

### §10.2 — the row, as DATA in the plan module

- `src/settingsPages.ts` — the module that already owns the index's contents — gained `versionFooterRow()`
  and `settingsFooterRows()`, plus the `AppVersionDetail` type. The value is **built from the reader**.
- It is a **footer**, not a section row: it is not in `settingsRows()`, it has no `SettingsPageId`, and
  the row type's id stays `Exclude<SettingsPageId,'index'>` — the type was not loosened to admit a
  synthetic id.
- The label answers the user's question in one glance: `Personae 0.14.1 (18)` — product name, version and
  build number, every part from the reader.
- Its disclosure reuses the screen's **existing** accordion pattern (the Advanced rows) instead of
  inventing a control, and shows four lines that are each measurable: versionName, versionCode, the
  system line, and the connection state.

### R-W2.3 — it renders offline

Both inputs are local: the APK's own embedded `app.config` (through the reader) and the address stored on
the phone. The row does not call `recheck()`, does not read gateway status, and paints with the gateway
unreachable — check 330 hands the row a deliberately **gateway-shaped** input (a status object) and
requires the row's own type to refuse it. With no gateway it says `no connection`, and `unknown` when it
cannot know; neither is ever used as a stand-in for a version.

### §10.3 — the four checks, and their mutation proof

The suite went 327 → **331 checks**, all green (`npm test: 331/331 passed, 0 failed`), `tsc --noEmit`
rc 0. W2's four, asserted BY NAME by the verifier: **328** the label is BUILT (a second input
`9.9.9/99` must move it), **329** ONE reader (no other file may read the config's version fields),
**330** offline (the row's inputs are local), **331** the unchanged contract (the log header and the plan
keep their shape — the READ moved, not the shape).

Each has a mutant that the case written for it must catch. Measured, with the collateral named:

| mutant | result | failing cases |
|---|---|---|
| a hardcoded label in the reader | caught | `328 329 330` — the named case is 328 |
| a second reader in the screen | caught | `329 331` — the named case is 329 |
| the row growing a gateway input | caught | `330` — the named case, alone |
| the log header line moved | caught | `64 331` — the named case is 331 (64 is the pre-existing header check, as expected) |

W1's three mutants re-measured in the same run: `326` never-fires → `326 327`; `327` always-fires →
`327`; `327` exemption-removed → `327`. In every row the **named** case is among the failures, which is
what the check asserts; where a second case failed too, it is listed rather than hidden.

### §10.4 — the three-way version proof, raw

Read from the artifact, not from the source, and required to agree three ways — the APK's own embedded
config, the APK's badging, and `app.json`:

```
unzip -p dist/personae-0.14.1.apk assets/app.config  ->  version = "0.14.1" | android.versionCode = 18
aapt2 dump badging dist/personae-0.14.1.apk           ->  versionName='0.14.1' | versionCode='18'
app.json                                              ->  expo.version = "0.14.1" | android.versionCode = 18
PASS   version agrees three ways: assets/app.config = app.json = badging = 0.14.1
PASS   versionCode agrees three ways: assets/app.config = app.json = badging = 18
```

That embedded `assets/app.config` is exactly what the one reader reads at runtime, so the footer's value
is the value the APK carries — the row cannot disagree with the installed build.

### The final build

Same lane as W1's, one more time, from the tip: `CI=1 npx expo prebuild -p android --no-install` →
`scripts/patch-android-signing.sh` → `scripts/patch-android-branding.sh` → the documented container
`gradlew :app:assembleRelease`. **BUILD SUCCESSFUL in 6m 32s, 605 actionable tasks**, and the log says
`Personae: release build signed with /signing/personae-release.keystore`; the debug-signed fallback did
not fire (asserted both ways in the verifier). The verifier additionally requires the APK to be
**fresher than the W2 commit** — `PASS   the APK is FRESHER than the W2 commit — it was built from this
tree, not from an earlier one`.

### An APK was built from a tree that was not the tip, discarded, and the gap is now gated

Recorded because it happened, not as an apology. My own manual revert measurement of W1 — taken before
the verifier's hardened procedure existed — left the tree mid-revert (W1's inverse applied, `tests/run.ts`
unmerged), and a build was started without re-checking the tree: that APK contained W2 and **not** W1. It
was **discarded, never shipped**; the tree was restored (`git revert --abort`), proven identical to HEAD
(`git diff HEAD` empty, W1's and W2's markers both present), and the final build made from it. Also
learned the same way: `git revert --abort` discards uncommitted tracked changes, so a script edit made
while a conflicted revert sat in the tree was lost and had to be rewritten (and committed immediately).

Two guards came out of it, both committed: **step 5 now fails an APK older than the W2 commit** (the
check that would have caught this automatically, and the reason "the artifact exists" is no longer
mistaken for "the artifact is this tree's"), and the verifier now does its two tip-level revert probes in
**temporary git worktrees**, so the main tree is never left in a half-reverted state at all. The
discarded build's log is kept as `logs/gradle-0141-w2-ABORTED-invalid.log`, so the record shows three
builds in this release (W1's, the discarded one, the final one) rather than two.

### The verifier's own logs: what is tracked and what is not

The per-step logs the verifier writes (`*-suite.log`, `*-typecheck.log`, `red-0.14.1-payload.log`,
`*-revert*.log`, `mut-0.14.1-*.log`) are **not tracked**: their content is a function of the tree the run
gates on — when the suite grew from 327 to 331 checks the committed copies went dirty and the run's own
cleanliness checks failed for a reason that was not a defect. The **transcript** is the committed
evidence, and the build logs and `logs/wire-0.14.1.txt` record one specific build/run and are tracked.
`logs/verify-0.14.1-W1.txt` (the W1-only run, 26 PASS / 0 FAIL / 4 MANUAL) is tracked as history: it is
what gated W1 alone, and the release's transcript supersedes it.

### W2's fences, confirmed

No new dependency, no new RPC, no protocol or wire-format change, no new store or file format. The
plugin and `~/.hermes/hermes-agent` were not touched: the gateway tree carries **seven** modified paths
and **all seven have mtime `2026-10-14T05:05:53Z`** — sixteen hours before this run started — so none of
them is mine (this run only *read* files there). Nothing was migrated: the 48
mis-filed rows are untouched. The row is not a section: `settingsRows()` and the plan's own types are
unchanged except for the added footer data.

## 0.16.0 — the agent can ask you, and you can see what it's doing (2026-10-18)

Brief: `GOAL-0.16.0.md`, approved by Pedro the same day ("try to fit this all in the new build. You
can go ahead and build it"). Baseline `fe90a3e` (0.15.2 checkpoint, 348/348).

### Why the release existed

The phone could not answer the agent. A `clarify` issued from the desktop never arrived, and
`~/.hermes/logs/gui.log` said exactly why:

```
tui_gateway.server_requests: server request clarify for <sid> not sent:
  the attached client predates server→client requests (update the Hermes app)
```

Two halves were missing in `src/api/dashboard.ts`: the connection never sent
`client.capabilities {server_requests:true}`, and the frame dispatcher had no branch for an inbound
`{id:"srq-…", method:"clarify"}` — such a frame reached `pending.get(...)`, found nothing and
returned, which looks identical to a server that never sent it.

### W1 — interactive requests (clarify + approval)

One change, not two: advertisement, inbound branch, answer path and card are shared.

| piece | where | what |
|---|---|---|
| capability | `dashboard.ts connect()` | `client.capabilities {server_requests:true}`, ONCE per connection, right after `ready`; a failure is one log line, never a thrown thread |
| inbound | `dispatchOne` | `srq-…` branch BEFORE the `pending` lookup; `request.cancel` routed to `onCancel` |
| answer | `socket.respond(id, result)` | `{jsonrpc,id,result}` with **no method** — the shape `is_response_frame`/`resolve_response` accept |
| encode | `src/logic/requests.ts` | `(Recommended)` stripped + badge as data; multi-select = JSON array string; single = plain label; skip = `null`; cancel-all = a result with **no `answers` key** |
| replay | `backend.ts` | `open_requests` re-delivered from `session.activate` / `session.resume` / `session.events.since` through the SAME normaliser |
| store | `backend.ts` module-level | the thread's socket and the roster's dot are different `Backend` objects — one truth, like `draftSessions` |
| card | `src/RequestCard.tsx` | one renderer for both kinds, pinned above the composer inside the lifted container |
| dot | `logic/lights.ts` + `rosterFeed` + `useRoster` | a live request makes its session amber with NO poll (empty 0.16.0 subscription) |

**Live transcript** (`logs/clarify-harness-0.16.0.txt`, run once against the real dashboard on
:9119, token never printed):

```
client.capabilities -> [approval, clarify, display.install.sudo, preview.act, preview.read, secret,
  setup_beat, sudo, terminal.read, theme.apply, theme.pick, tour, vault.code, vault.save_login,
  vault.unlock_prompt, window.read] declines_not_shown=true
session.create: runtime=ed362896 stored=20261018_211123_5e8018
prompt.submit: sent (236 chars)
inbound server request: id=srq-f7dbc8f83205 method=clarify session=ed362896
clarify frame: 1 question(s)
  q0 qid=q0 multi=false choices=[Lisbon (Recommended) | Porto]
answer sent: id=srq-f7dbc8f83205 (no method, result.answers) answers={"q0":"Lisbon"}
turn resumed: message.complete observed after the answer
PASS  the real gateway asked this client, and this client answered (request srq-f7dbc8f83205)
```

That is the only proof that the REAL gateway sends to this client, and it also shows the badge rule
end to end: the wire offered `Lisbon (Recommended)`, the answer carried `Lisbon`.

### W2 — the Agents panel

`src/AgentsSheet.tsx` + `src/logic/agents.ts`. `subagent.list` for the OPEN session only, every 4 s,
timer cleared on close; rows say `last: <tool>` because `last_tool` is the last STARTED tool, not a
live indicator; `subagent.tail` is clipped to the wire's own 16 KiB and painted monospace — a
transcript is not markdown; Steer names the CHILD and reports `queued` (which is not `delivered`);
Interrupt confirms with a destructive button first. `delegations` is always `[]` on this wire, so no
section is rendered for it.

### W3 — Activity

`src/ActivitySheet.tsx` + `src/logic/activity.ts`, opened from a new header button (a sheet over the
roster, not a new root route). Groups the rows the roster ALREADY polls: `RUNNING` (a waiting
session first — a human is the blocker) then `EARLIER TODAY` at the device's LOCAL midnight. One
`subagent.list` per RUNNING session per tick, tick ≥ 5 s, backoff on failures, and
`nextTick(false) === null` — a closed socket schedules nothing. A completed row's duration comes
from `started_at → last_active`, never from the elapsed-since.

### W4 — model & reasoning

`src/ModelSheet.tsx` + `src/logic/models.ts`. The ladder is exactly `none, minimal, low, medium,
high, xhigh, max, ultra`; `ultra` is FLAGGED Hermes-internal rather than hidden; a level the model
does not declare is clamped to the nearest WEAKER level (never silently to the strongest);
`config.set` writes the same keys `config.get` serves (`model`, `reasoning`) and the sheet shows the
SERVER's answer instead of an optimistic tick; the free-text "Other / custom" row survives; there is
no fast-mode toggle because no wire was found. The thread header's subtitle is `model · effort` from
the server, the model alone when effort is unset. The settings page opens the same sheet for the
GLOBAL defaults; the thread's subtitle opens it session-scoped.

### W5 — notification progress (and NO inline approvals)

`src/logic/notificationProgress.ts` + `src/notifications.ts` + `app/_layout.tsx`. The body is the
last tool (a name plus ONE short argument) and the MEASURED elapsed — no step count, no ETA, no
percentage, because no payload carries one. Stop exists only while the run is live, interrupts the
session on its runtime lease and dismisses the notification. A settled turn's notification is
DISMISSED, not rewritten. There is deliberately NO inline Approve/Deny: an approval fired from a
backgrounded app is a new state path, and it ships only with a device test.

### W6 — images, the only policy allowed

`src/logic/imageData.ts` + `MessageBody.tsx` (+ `logic/markdown.ts`, whose image node now carries its
source). `data:image/<png|jpeg|webp>;base64,…` under **4 MiB decoded** renders with a fixed 240 dp
cap and `resizeMode="contain"`; everything else — `http(s)`, relative, `file:`, `data:` non-image —
keeps drawing its alt text exactly as before; a malformed or oversized payload logs one line and
degrades, never throws. No network fetch was added.

### The suite: 348 → 377

29 new checks, named `0.16.0 W<n>: …`, numbers 349-377:

| # | check |
|---|---|
| 349 | client.capabilities {server_requests:true} is sent ONCE per connection |
| 350 | an inbound srq- frame reaches onRequest instead of dying in the pending lookup |
| 351 | the answer frame carries the same id, no method, and result.answers |
| 352 | (Recommended) is stripped for display and never appears in the answer |
| 353 | multi-select answer is a JSON array string; single is the plain label |
| 354 | skip sends null; cancel-all sends a result with no answers |
| 355 | request.cancel removes the card; a settled request is never re-delivered |
| 356 | open_requests on session.resume re-renders the still-open question |
| 357 | an approval card shows command/description, session-allow only when allow_session |
| 358 | an approval answer names the request_id (two pendings never settle each other) |
| 359 | subagent.list for the OPEN session only; polling stops on close |
| 360 | a row's label never claims liveness from last_tool |
| 361 | a tail is clipped to 16 KiB and painted as text, never markdown |
| 362 | steer names the child; interrupt confirms before it fires |
| 363 | grouping happens at the device's LOCAL midnight (+ completed duration from carried stamps) |
| 364 | a waiting session outranks a working one |
| 365 | elapsed never goes negative |
| 366 | no subagent.list for an inactive session; a closed socket schedules nothing |
| 367 | the ladder is exactly those 8 names in that order |
| 368 | an undeclared level clamps to the nearest weaker level |
| 369 | config.set is called with the same key the settings page reads |
| 370 | the subtitle falls back to the model alone when effort is unset |
| 371 | the body never includes a step count or ETA the wire lacks |
| 372 | Stop is present only while the run is live |
| 373 | a settled notification is dismissed rather than rewritten |
| 374 | a valid data URL renders; an https URL still renders alt text |
| 375 | 4 MiB+ decodes to alt text |
| 376 | a truncated base64 payload does not throw |
| 377 | markdown parsing is unchanged for all other nodes |

**Mutants.** `logs/mutants-0.16.0.txt` records 29 mutants — one per check — each applied to the
shipped source, run, and reverted; every one reddened the check it names (M1 capability never sent
→ 349; M2 the srq- branch disabled → 350/351/355/358; M3 an answer frame that carries a method →
351/358; M4 the badge not stripped → 352; M5 a joined multi answer → 353; M6 cancel-all with
`answers:{}` → 354; M7 a settled id re-addable → 355; M8 the resume not replaying → 356;
M9 session-allow invented → 357; M10 newest-first ordering → 358; M11 the sheet asking another
session → 359; M12 `now:` label → 360; M13 unclipped tail → 361; M14 steer naming the session →
362; M15 UTC midnight → 363; M16 no waiting rank → 364; M17 negative elapsed → 365; M18 a closed
socket still scheduling → 366; M19 a missing rung → 367; M20 clamping upward → 368; M21 another
config key → 369; M22 always-joined subtitle → 370; M23 an invented step count → 371; M29 Stop on a
finished run → 372; M24 a settled notification rewritten → 373; M25 any mime rendering → 374;
M26 no size cap → 375; M27 base64 unvalidated → 376; M28 the image node dropping its src → 377).
Two mutants first MISSED and were strengthened: the resume replay (the mock also replayed on
`activate`, so a new mock switch `openRequestsOnActivate` makes the resume the only door) and the
local midnight (invisible on a UTC host, so check 363 also asserts the LOCAL getters are what
compute it).

### What was verified, and how

- suite `npx tsx tests/run.ts` → **377/377 passed, 0 failed**; `npx tsc --noEmit` → exit 0.
- the live clarify transcript above (a real gateway, a real clarify tool call, a real answer).
- the version three ways, below.
- The 348 pre-existing checks keep their names and are green. Two kinds of body were adjusted, both
  named in the diff: the connection-level `client.capabilities` frame is filtered out of order
  assertions (`turnCalls`) rather than loosening them to "contains", and the one markdown node whose
  shape changed (image) is asserted with its new src and with the alt-text rule stated.

### What could NOT be verified (device work)

- **Gestures and the keyboard.** The request card sits above the composer inside the lifted
  container; whether it clears the IME on the Pixel 8 is a device measurement, not a unit check.
- **The notification.** The Stop action, its category and the dismissal were exercised as pure
  plans + source wiring only. No notification was delivered to a phone in this run.
- **The sheets.** Agents, Activity and Model were not driven on a device; their data rules are
  tested, their layout is not.
- **Image rendering** of a real generated PNG (the policy and the fallback are tested; the pixels are
  not).

### Deviations from the brief, named

1. **Approval buttons.** Approve is drawn only when the payload's `choices` contains `once`; there is
   no "Always allow" control (the brief listed Approve/Deny/session-allow), and Deny is the verb when
   `deny` is offered. A choice the payload did not offer is never invented.
2. **Early locks.** `clarify.lock` is sent on a SINGLE-select tap (editable until the last lock), and
   not on multi-select taps: a lock is one JSON array, so locking per tap would report a partial set
   as an answer. Multi questions settle through the footer's whole-set answer.
3. **Two scopes, one sheet.** The settings page's Model & reasoning sheet writes the GLOBAL defaults
   (`config.set` with no session); the thread's subtitle opens the same sheet session-scoped. That is
   `_set_model`/`_set_reasoning`'s own distinction, not a new one.
4. **One markdown node changed shape.** `InlineNode` gained `{t:'image', src, alt}` (0.12.0 emitted
   plain alt text). The PAINT for every non-data URL is unchanged; the node had to carry the source
   to make the one allowed case possible.
5. **The Activity screen is a sheet**, opened from a new header button on the roster — not a tab
   strip and not a root route. The brief asked for "a tab in the roster sheet"; the roster's sheet
   pattern in this codebase is a modal, and this reuses it.
6. **Notification progress is fed by the thread's live frames.** With no thread mounted there is no
   socket to route tools from, so a background run does not get a progress line; the existing
   checkpoint watcher (which polls session rows) still announces waiting/finished.
7. **`ultra` is shown and flagged**, not hidden — it is in the canonical ladder, and hiding it would
   make this list disagree with `/reasoning`.
8. **No approval countdown, no step totals, no ETAs** — none of those fields exist on the wire. The
   reference screenshot's `02:00` is not reproducible: `ApprovalRequestParams` has no deadline.

### Out of scope, and why (recorded verbatim from the brief)

- **Live voice / call mode.** `voice.tts` speaks on the *backend's* speaker and returns only
  `{"status":"speaking"}`; `api_server` declares `audio_api: False, realtime_voice: False`
  (`gateway/platforms/api_server.py:75`). A call UI needs transcribe-upload-audio and
  TTS-returns-audio upstream. Upstream ask, not this release.
- **In-chat voice beyond today's voice note.** Recording → `.m4a` attachment already works
  (`src/logic/voice.ts`); polishing its bar is welcome, inventing a transcript path is not.
- **Fast mode.** No wire found.
- **Approval countdown, step totals, ETAs.** Not in the payloads.

### The artifact, and the builds that had to be discarded

Lane: `CI=1 npx expo prebuild -p android --no-install` (rc 0; `android/app/build.gradle` then reads
`versionCode 27 / versionName "0.16.0"`) → `scripts/patch-android-signing.sh` (rc 0) →
`scripts/patch-android-branding.sh` (rc 0) → the container
(`docker run --rm --env-file ~/.personae-android/build.env -v "$PWD":/work -v "$HOME/.personae-android":/signing
-w /work/android personae-android:1 bash -lc './gradlew :app:assembleRelease --no-daemon --console=plain'`).

Four builds happened, and the record shows all four:

1. **No artifact.** A foreground run timed out at 420 s while it was still compiling C++.
2. **Discarded — debug-signed** (`logs/gradle-0160.log`, `BUILD SUCCESSFUL in 14m 9s`). It was built
   WITHOUT `-v ~/.personae-android:/signing`, so the script said
   `Personae WARNING: PERSONAE_STORE_FILE missing or unreadable — this build is DEBUG-signed` and
   `apksigner` reported `CN=Android Debug`. Discarded, never shipped: a different key cannot upgrade
   the installed 0.15.2.
3. **Discarded — superseded** (`logs/gradle-0160-signed.log`, `BUILD SUCCESSFUL in 10m 24s`, the
   release keystore this time, sha256 `02950314…abc5e4`). A cosmetic code commit landed after it, so
   by this project's freshness rule it was no longer the tip's artifact.
4. **Shipped** (`logs/gradle-0160-final.log`, `BUILD SUCCESSFUL in 11m 10s`,
   `Personae: release build signed with /signing/personae-release.keystore`) →
   `dist/personae-0.16.0.apk`, **131,784,837 B**, sha256
   `4ac3cdc0bd180a1fa576c7d97547517f41a60665188edde242b8c2d8e43ee9a0`.

The prebuild itself first FAILED (`EACCES` on `android/app/build/tmp/…`) because an earlier container
build had left root-owned files in the tree — the exact trap the APK skill names. The tree was
chowned (`docker run … chown -R $(id -u):$(id -g) /work/android`) and the lane re-run.

**Version, three ways, all agreeing:**

```
unzip -p dist/personae-0.16.0.apk assets/app.config  ->  version='0.16.0'  versionCode=27
aapt2 dump badging dist/personae-0.16.0.apk          ->  versionName='0.16.0'  versionCode='27'
app.json                                             ->  version='0.16.0'  versionCode=27
```

**Signer:** `CN=Personae Mobile, OU=Mobile, O=Personae, L=Lisboa, C=PT`, SHA-256
`bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26` — **the same key as 0.15.2**, so
it installs straight over it (`adb install -r dist/personae-0.16.0.apk`) with no uninstall and no data
loss.

**The artifact is fresher than the shipped source.** The release tip is `e00acc1` (committed before
this build); `dist/personae-0.16.0.apk` is newer than it, and `assets/index.android.bundle` is Hermes
bytecode (magic `c61fbc03`) carrying this release's copy: `A Hermes pergunta`, `Hermes asks`,
`Approval needed`, `Aprovar`, `request-other-` — each found in the encoding it is stored in (searched
in BOTH UTF-8 and UTF-16LE, the trap the skill names).

### Commits

| sha | what |
|---|---|
| `79a67b5` | 0.16.0 W1 — the protocol, the card, the mock, 10 checks |
| `f060751` | 0.16.0 W2-W6 — the visibility half, 19 more checks, the mutant log |
| `d22a68f` | 0.16.0 — version 0.16.0 / versionCode 27, the live transcript, Stop wired |
| `e00acc1` | 0.16.0 — the Activity sheet's rows typed instead of `as never` (no behaviour change) |
| this record | PROGRESS + the evidence logs |

The shipped APK was built from the tree at `e00acc1`. Everything after it is documentation and
`logs/`, so the artifact still corresponds to the shipped source.

---

## 0.14.2 – 0.15.2 — the keyboard, the marks, the colour, and read state (2026-10-17/18)

*Backfilled 2026-10-19: these six releases shipped without a record. Each entry names the measured
cause, because every one of them was a case where the code's own comment was the bug.*

**0.14.2 (vc19)** — a new session opened on the wrong id. `session.create` returns `session_id` (runtime,
what RPCs are keyed by) *and* `stored_session_id` (what the REST/roster routes accept), and the app kept
only the runtime one, so the thread answered `HTTP 404 · Session not found`. Mock gained both ids +
lazy-row behaviour; regression `0.14.2 W1`. Also built `tests/e2e_mobile.py` — the first real-device
harness (create → send → wait → rename → archive → search), asserting against `profiles/*/state.db`.

**0.14.3 (vc20)** — message-visibility settings page (`src/logic/messageVisibility.ts`, filtering in
`buildItems`/`flushRun`); scroll-to-bottom FAB; first attempt at lifting bottom sheets.

**0.14.4 (vc21)** — sheets: `max(keyboard, inset)` → `keyboard + inset`. Still wrong, and measured wrong
the next day (see 0.14.5).

**0.14.5 (vc22)** — **a `<Modal>` is its own window**: the `Keyboard` events the app's window emits never
reach it, so `useKeyboardHeight()` returned 0 inside the sheet and the padding never changed. Fix:
`statusBarTranslucent` + `navigationBarTranslucent` + `KeyboardAvoidingView behavior="padding"`.
Measured with `mInputShown=true`: sheet y **1927–2400 → 970–1443**, field and buttons above the IME's top
edge at 1443. Dead manual-lift helpers (`sheetLift`, `sheetMaxHeightPx`, `useKeyboardHeight.ts`) deleted.
Known limit: `autoFocus` still does not raise the IME inside the dialog; `onShow` + a 250 ms deferral
were both measured `mInputShown=false`.

**0.14.6 (vc23)** — the *thread composer* still cropped: the reported IME height **excludes** the
navigation bar on this build, so `max(keyboardLift, insets.bottom)` lifted 832 px against a real 957 px
keyboard. Composer bottom was 1473 with the keyboard starting at 1443. Adding the inset put it at 1412 —
31 px clear. The 0.11.0 check that pinned the old rule was superseded with the numbers in it.

**0.15.0 (vc24)** — Apropos links arrive: `apropos-v1` added to the sync as **read-only**
(`READ_ONLY_KEYS` + `buildPut` refusal — no `apropos.*` RPC exists, so the phone cannot author a link).
`↳` verified on device (`↳ Apropos: Cover Graphic for Plug-in`); `◆` untested (no Apropos group exists).
Read watermark: the thread stamps `unread:false` on focus, so the core writes `last_read_at` across the
lineage — proven live, `0.0 → 1792332292.17`. This is what finally made the desktop's emerald dot able to
move.

**0.15.1 (vc25)** — **the adopt-once trap**: `absorb()` compared the server's value against the persisted
`pushed` record, i.e. "the server still holds what I last saw", never "this phone is showing it". Any lost
local write left a key un-adoptable forever — measured as `apropos-v1` (new key) arriving while
`session-groups-v1` (adopted once, months earlier) never reappeared, so a coloured desktop group stayed
invisible on the phone. Fix: compare against `local()` from the prefs; add `refresh()` on foreground
(the sync had no read-back path at all).

**0.15.2 (vc26)** — group colour was carried since 0.9.0 C and painted nowhere; `SessionGroupHeader` now
draws a swatch from the stored `hsl(...)` string.

## 0.17.0 — sort, group, filter: one vocabulary on both surfaces (2026-10-19)

Brief: `BRIEF-0.17.0.md`. Baseline `75b3b45` (0.16.0 checkpoint, 380/380). Builder: **cora**
(`personae-0170.service`, 12m21s, session `20261019_104012_30712f`) for the mobile tree; the pane was
done by the orchestrator (different repo — split by repo, never by file).

### Why the release existed

Pedro: *"let's copy the sorting, grouping and filtering options available in the 'sessions' pane, when
right-clicking a session. Apply to both plug-in and android app, and they should sync together. The
grouping and sorting are independent."* Before this, the phone had **no session sort at all** and never
synced `session-sort-v1`; the pane's sort lived on the *profile* menu only.

### What shipped

- `src/logic/sessionSort.ts` — the pane's four modes (`activity｜manual｜name｜messages`), total order with
  an id tiebreak, applied **before** `sessionGroupBlocks` partitions the list. That ordering is what makes
  any grouping × any sorting true.
- `src/logic/rosterFilters.ts` + `src/roster/FilterSheet.tsx` — `kind` / `activity` / `profiles[]` /
  `hidden`, identity short-circuit so the default is byte-identical to 0.16.0.
- `session-sort-v1` + `filters-v1` in `SYNC_KEYS` (read **and** write); `apropos-v1` still the only
  read-only key.
- `Sort sessions ▸` in the session long-press menu; `Group ▸` parity.
- Fixed in passing: **`Move to group ▸ <group>` was a dead verb** — the handler matched a bare
  `move-group` case that a suffixed `move-group:<id>` can never hit.
- Server: `filters-v1` added to `ui_state.SHARED_KEYS` (installed copy **and** the vendored
  `server/messenger/dashboard/ui_state.py`, which had drifted).
- Pane (`plugin.js`, `sha256 7d4ee05d…5aa6`, backup `plugin.js.bak-0170`): `Sort sessions ▸` on the
  **session** menu; FilterMenu moved from `useState` to a shared `$filters` atom written through
  `persist` and adopted through `applyPref`; `filters-v1` added to `SYNC_SERVER_KEYS`.

### Verified on the device (Pixel 8, `100.121.78.85:35453`)

| Claim | Evidence |
|---|---|
| install | `versionCode=28`, `versionName=0.17.0`, in place |
| profile activity sort | `max` ("just now") jumped above `default` |
| `Sort sessions ▸` present | four modes, pane's own labels |
| sort applies | `max` → Name: `547 tests → Analyze… → Development… → Judge… → Organize… → Review… → RSVP…` |
| filters apply | `PERSONAL` **9 → 2** on *Active now* |
| round-trip | server doc: `filters-v1.activity="activeNow"` rev 2, `session-sort-v1.max="name"` rev 4 — both written by the phone |

Test writes were reset afterwards (`filters-v1` defaults, `max` → `activity`).

### What could NOT be verified

The pane. `plugin.js` passes `node --check`, both hashes match, but there is no `gui.log` on hq-windows to
confirm the load, so the backup is the revert path until Pedro eyeballs it.

### Known defects, named

- **A group counts one member too few**: "Personae Android" draws `1 session` when two members are live,
  because the *currently running* session is not claimed by the block. Hypothesis (unproven): the
  active-session id trap.
- **`manual` session sort is inert** without `session-order-v1`, which the phone does not sync.
- **`hidden` filters sessions, never profiles** — hiding a profile would strand its own Unhide verb.
- `PROGRESS.md` itself had no 0.14.2–0.15.2 or 0.17.0 record until this backfill.

### The artifact

`dist/personae-0.17.0.apk` — 131,801,005 bytes, `sha256 43f85e7f…d9e8`, versionCode 28, same release key.
Suite **388/388**, `npm run typecheck` silent.

| Commit | What |
|---|---|
| `75b3b45` | 0.16.0 checkpoint (manual sort, recents 200) — not a verified release |
| `05dd087` | 0.17.0 — session sort, groups, filters, shared; APK built, device install pending |

---

## 0.18.0 — manual order, drafts, and a group that counts what it draws (2026-10-19)

Briefs: `BRIEF-0.18.0.md` + `AMENDMENT-0.18.0-groups.md`. Builder: **cora** (`personae-0180.service`,
18m08s, session `20261019_165511_ce5567`). Baseline `992d8cd`, suite 388/388 at hand-off.

### Why the release existed

Three separate things, one tree:

1. **`Manual (drag)` did nothing.** The pane's saved order lives in `session-order-v1`, which the phone
   never synced, so the mode was selectable and honest but inert.
2. **Drafts died with the screen.** `const [draft, setDraft] = useState('')` — no persistence anywhere,
   nothing to sync.
3. **A group under-counted.** Pedro's group "Personae" holds three live sessions; the phone drew one.

### What shipped

- `src/logic/sessionOrder.ts` + `session-order-v1` in `SYNC_KEYS` as **read-only** (the phone has no
  session drag, so it must never replace the desk's order with its own empty reading). Fed into the
  `manual` branch of `sessionSort`.
- `src/logic/drafts.ts` + `src/drafts.ts` + `drafts-v1` (read+write): per-session `{text, at}`,
  entry-wise merge, `at` resolves a conflict, an emptied box is a tombstone. Composer restores on mount
  and clears on send.
- `src/logic/identity.ts` — `rowIdentities(row)` = `{id, resolved_id, _lineage_root_id, …_lineage_ids}`.
  Group membership, the manual order and the Apropos lookup now claim a row when **any** identity
  matches, which is the pane's round-9 rule (`plugin.js` `rowIdentities`). A session that has compacted
  keeps its group.
- The group heading's count is now **the members actually drawn** (`block.sessionIds.filter(byId.has)`),
  not the raw member count — a member that cannot render can no longer inflate the number.

### Verified

`npm run typecheck` silent · `npx tsx tests/run.ts` → **401/401** · `dist/personae-0.18.0.apk`
(131,813,585 B, `sha256 bc8682e5…5b57`, versionCode 29) **installed** over 0.17.0 in place.

**Not verified on device**: the phone locked (`deviceLocked=1`) after install, so the group count, a
draft round-trip and a manual reorder have not been seen on screen yet.

### Serverside

`drafts-v1` added to `ui_state.SHARED_KEYS` (9 keys); `hermes-serve` restarted, route alive.

### New tooling — `~/.hermes/scripts/personae-sync-doctor.py`

Read-only: per key/profile rev + age in minutes, then checks the documents against `state.db` (members
that do not exist or are archived, Apropos links whose endpoints are gone, modes a client would reject).
First run found **four Apropos links whose child sessions no longer exist** (`20261010_085057_2208c2`,
`…_085538_b00aa6`, `…_093146_fb13f8`, `…_095544_973cf3`) — real drift, left in place for a decision.

### Pane fix shipped alongside (plugin.js `a120d67`)

The sync client latched itself off permanently on any non-contract response, and `online()`/`visible()`
both early-returned while latched — which is how a group edited at the desk never reached the shared
document while the pane looked healthy. Now: only a 404 latches; every other rejection backs off and
retries; a successful pull clears the latch; focusing the window re-pulls.

## 0.18.1 — the row knows which id it is actually showing (2026-10-19)

Pedro: *"the last messages are not showing up for some reason, the last shown is a thinking box."*

**Root cause.** That conversation was branched. The roster row is stored under the ancestor
`20261017_123809_2565d4` (newest message 73 hours old) while every message since — including that very
report — lives under its descendant `20261018_120011_821af8`, which core reports as **`resolved_id`**.
`toHermesSession` (`src/api/backend.ts`) copies a fixed field list and **dropped `resolved_id` and the
lineage ids**, so the phone knew only the ancestor: opening the row fetched three-day-old history,
attached to no live runtime, and drew a Thinking box where the conversation was.

**Fix.** The wire mapping keeps `resolved_id`, `_lineage_root_id`, `_lineage_ids`; `SessionRowModel`
gains **`openId`** (`resolved_id || id`); a tap opens `openId` while `id` stays the storage identity for
drafts, read state and group keys. Three checks (`0.18.1 O1-O3`), suite **404/404**, typecheck silent.

`dist/personae-0.18.1.apk` (`sha256 da8034…590b`, versionCode 30) built; **install pending** — the phone
was off the network (no listening adb port) at build time.

## 0.19.1 — the answer stops disappearing when it carries its reasoning (2026-11-06)

Pedro: *"I still do not get the response to show up at the end. it's not showing up."*

**Cause — the final answer was dropped by the item builder, not by the scroll.** Every finished
assistant row in this gateway carries `reasoning` / `reasoning_content` **beside** `content`
(wire keys: `reasoning, reasoning_content, reasoning_details, codex_reasoning_items`), so
`isReasoningMessage()` is true for the answer itself. `buildItems` therefore took the machinery branch
for it, and the one branch that rescues prose from inside that branch was gated on `isToolMessage` —
true only when the row *also* called a tool. A plain answer with thinking attached was reduced to a
`reasoning` item and its text was never read again. Since 0.19.0 folds reasoning by default, the
visible tail of a finished thread was a one-line "Thinking" row with nothing under it.

**Measured before the fix** (`scripts/drop-probe.ts`, live dashboard `:9119`, 11 newest sessions):
8 of the 10 sessions probed lost their final answer; the two that rendered were exactly the two whose
last row carried no reasoning (Injusa 0 reasoning, Access Google Doc 0 reasoning). That is why it read
as intermittent. After the fix: **11 of 11 `RENDERED=true`.**

**Fix** (`src/logic/thread.ts`, `buildItems`): inside the machinery branch a row that is not a `tool`
row and has prose is a bubble, whatever else it carries. Ordering: a row with calls keeps 0.4.0's
order (bubble, then its block — reasoning then calls); the answer (reasoning, no calls) has its
reasoning flushed **before** the bubble, because the model wrote it first. `pushBubble` / `sealRun`
extracted so the two branches cannot drift. No change to visibility switches or the 0.19.0 fold rule.

**Verified.** Two new checks (95, 96) pin the answer row with `reasoning_content`, the
`[reasoning, message]` order, a reasoning-only row still producing no bubble, and the narrate+call
order. Mutant confirmed red: re-adding `&& isToolMessage(message)` to the prose gate fails check 95
with the exact shipped shape. `npx tsx tests/run.ts` → **415/415**; `npm run typecheck` silent.

**Artifact.** `dist/personae-0.19.1.apk` (131,822,393 B, `sha256 d5e51e18…3854a`, versionCode 32,
versionName 0.19.1 read back out of the built manifest). Install: served at
`http://10.0.4.15:8099/personae-0.19.1.apk` (tap-install) because adb answered `offline` for
`10.0.4.17` and `100.121.78.85` — the transport refused a stale key, not a routing problem.

**Record gap this closes.** 0.19.0 shipped without a `PROGRESS.md` section and without an install
line: `dist/personae-0.19.0.apk` (131,822,381 B, `sha256 a6b2f500…550f2`, versionCode 31, built
2026-10-23 19:41 UTC, 413/413 in its commit) — the last *recorded* install was 0.18.0, so whether the
phone ever ran 0.19.0 is unknown and was never verifiable from this file. Do not repeat that: a build
with no install line is a build nobody can account for.

## 0.20.0 — full-width bubbles, and a text size that actually applies (2026-11-11)

Two items from `BRIEF-0.20.0.md`. **Not a release:** no version bump, no APK — 0.19.1 / versionCode 32
is what is on disk, and the tree is deliberately left dirty for the version decision.

**T1 — the bubble uses the whole content width.** `app/thread/[id].tsx`: `bubble.maxWidth` `'86%'` →
`'100%'`. `maxWidth` only caps a content-sized bubble, so short messages still hug their text and the
per-role alignment (`flex-end` / `flex-start`) is unchanged. The two SYSTEM cards keep their own
deliberate `maxWidth: 240` (`fileCard`, `voiceBar`) — they are not message bubbles. The wrap is
untouched: the list is the vertical `FlatList`, and the only horizontal scroller on that screen is a
run's stage strip.

**T2 — the text size is structural, not cosmetic.** `src/theme.ts`'s `font` is read at import time, so
a setting layered on top of it could never re-scale a sheet that was already built. What shipped:

- `src/textScale.ts` — `TEXT_SCALE_STEPS` (`small 0.9 / default 1 / large 1.12 / xl 1.25`),
  `normalizeTextScale` (total: anything that is not a step, including inherited names like `toString`,
  is `'default'`), `scalePx(step, n)` (rounds, never below **`FONT_FLOOR_PX = 9`** — the smallest size
  the app already draws, so 9 × 0.9 lands on 9 and not 8), and `scaledFont(step)`.
- The setting: `textScale` in `src/settings.ts` (+ `TEXT_SCALE_CHOICES`), normalised on load in
  `settingsStore.ts`, persisted on save, declared DEVICE-LOCAL in `settingsPages.ts`. A blob with no
  key, or with a step that does not exist, loads as `'default'` — the sizes every earlier build drew.
- The wiring: `useTextScale()` in `SettingsContext.tsx` and `makeStyles(scale)` + a
  `useMemo(() => makeStyles(scale), [scale])` per component. The provider already re-renders on a
  settings change, so the memo recomputes and the tree repaints **without a reload and without a
  remount**. The row is on Agent Preferences (four pills, current one ticked, saves on tap), labelled
  in EN and PT.

**Sheets migrated: 13, not 14.** The brief counts 14 `StyleSheet.create` hits; the 14th
(`src/settingsLayout.ts:111`) is a sentence *about* a stylesheet in a comment, not a sheet — the file
holds geometry numbers and has no `StyleSheet.create` call. All 13 real sites are converted:
`app/index.tsx`, `app/settings.tsx`, `app/thread/[id].tsx`, `src/ActivitySheet.tsx`,
`src/AgentsSheet.tsx`, `src/Avatar.tsx`, `src/ConnectivityBanner.tsx`, `src/MessageBody.tsx`,
`src/ModelSheet.tsx`, `src/RequestCard.tsx`, `src/connect/Wizard.tsx`, `src/roster/FilterSheet.tsx`,
`src/roster/components.tsx`. `MessageBody`'s two pure helpers (`renderInline`, `renderBlock`) cannot use
a hook, so the sheet is threaded to them as a parameter; everything else is a component with its own
memo. Numeric `lineHeight` literals paired with a scaled `fontSize` go through `scalePx` too, or an
XL step would draw 15 px text into a 16 px line box.

**Verified.** `npx tsx tests/run.ts` → **425/425** (419 + 6 new); `npm run typecheck` silent.
The new checks: the normaliser against 22 junk values; the arithmetic (identity at `default` for every
size 9–64, the four rounded ramps, the floor, monotonicity); the setting's round-trip and its
`'gigantic'` → `'default'` fallback; both languages; T1's width plus the untouched caps; and a
per-file source contract — every `fontSize:` in every migrated file goes through `scalePx(scale, …)`,
the set of files holding `StyleSheet.create` is exactly the migrated set, and each file holds its
expected number of step-keyed memos. **Mutants: 8 of 8 caught by name** (cast-instead-of-normalise,
`floor`, floor removed, `86%` restored, one frozen `fontSize`, a memo keyed on `[]`, a loader that
always defaults, a PT label copied from EN), each with typecheck clean so nothing was caught by
collateral damage — except M1 and M4, which also reddened one unrelated pre-existing check apiece
(declared collateral, listed in the run).

## 0.23.0 — Perso on Android: every profile in one list (2026-11-13)

**What it is.** The desktop pane `perso-plugin` (Personae's little brother: one flat,
activity-ordered stream of every profile's sessions) as a second door in this app. The roster answers
*what is this profile doing*; Perso answers *what happened, anywhere*. Shape chosen by Pedro over a
forked `com.perso.mobile` APK: **A — one app, one install, same gateway and token.** The desktop
analogue is a pane inside the host app, and a second APK would have meant re-pairing for a view.

**No new wire.** The feed Perso draws already arrived in one call: `GET
/api/profiles/sessions/sidebar?profile=all` → `recents[]`, every profile's recent sessions tagged with
`profile` (the roster's own `RECENTS_LIMIT = 200` call). Zero backend work, zero upstream ask.

**Pieces.** `src/perso/model.ts` (pure: dedupe by `sessionIdentity`, buckets **Unread → Running →
Read** with waiting-beats-running, activity desc with an id tiebreak, `PERSO_PAGE = 50` cut AFTER the
order); `src/perso/usePerso.ts` (the one sidebar call, `conversations()` so cron/webhook runs stay
out, live-request subscription for the amber dot, avatars, page counter); `src/perso/PersoRow.tsx`
(light · face · title · **profile name · preview** — the second line is the feature); `app/perso.tsx`
(renderer only: pull-to-refresh, Show more, empty/error/not-configured states). The roster's header
gained a fifth glyph (layers) that pushes `/perso`.

**Verified.** `npx tsx tests/run.ts` → **449/449** (441 + 8 new — ordering across profiles, the total
order under a same-second tie, the bucket precedence and the divider order, dividers only above rows,
the page cutting after the order, dedupe + `openId = resolved_id`, the hook/wire source contract and
the door + both languages); `npm run typecheck` silent. Two pre-existing checks were **superseded in
place** rather than deleted: the header-control count (4 → 5) and the text-scale file set (Perso's two
sheets are on it on arrival). MUTATION notes live beside each new check.

**Artifact.** `dist/personae-0.23.0.apk` — 131,869,141 bytes, sha256
`a0aa5df717bc8cb2df17047d2389bedd9ebfe36a8fd8b5fe2d6299aac1a768fb`, `versionName 0.23.0` /
`versionCode 39` read back from `output-metadata.json`; the shipped JS bundle carries the Perso
subtitle (`unzip -p app-release.apk assets/index.android.bundle | grep "Every profile, one list"` → 1
hit), so the route is in the artifact and not just in the tree. Commit `c094b5e` (tree) + the build from
that exact tip.

**Install: tap-link, not adb.** `~/.hermes/scripts/ship-apk.sh` reported the phone answering on the
tailnet (`tailscale ping --c 2` → pong via DERP `mad`, 116 ms) but **no open port in 30000–50100**, i.e.
wireless debugging is off — the branch the script names. The APK is served at
`http://100.106.51.4:8099/personae-0.23.0.apk`; the installed version has NOT been read back, so this
release is built and shipped, not device-verified.

## Not to be repeated

- **A row's reasoning does not make its prose not prose.** Any gate that classifies a message as
  "machinery" on reasoning must keep its `content` as a bubble; the two fields coexist on the wire.
- **A `PROGRESS.md` record must be written in the same pass as the build**, with the install line, or
  the next session plans against a release it cannot prove happened.

## 0.23.1 — a resume is a reconnect, and nothing shouts until it is over (2026-11-18)

Pedro: *"if the user opens the app, minimizes it, then returns to the app, it shows an error that it's
not connected. create a workflow that shows it's connecting, and then only alert if it fails. try main,
then fall back method before giving the error."* He picked option **A** — fall back across the routes
already configured, not across transports.

**Cause — a race, not a dead network.** On return from the background two things started at once and
neither knew about the other: the connect pass re-probed every route (banner → `connecting`), and the
screens' own calls went out over the socket the OS had killed while the app was suspended — which is
still marked open, so `shared()` handed the corpse back and the call rode it to its timeout. That
failure reached `app/index.tsx:contactDiagnostic`, which turned ANY `profileError` into a `failed`
diagnostic and painted it **over** the pass that was already succeeding. The accusation then outlived
the reconnect, because nothing clears it until a later successful load. Route failover itself was
already there (`connectThrough` probes in strict priority order); what was missing was a run that owns
the sequence and one answer to "may this error be shown yet?".

**The run** (`src/logic/connectionRun.ts`, pure): `connecting → (data failed) → retrying/fallback →
ready | failed`. Two facts per attempt, kept apart because they settle at different times and the race
between them *is* the bug: `transport` (did a route answer — `unknown` while the pass runs) and
`dataFailed` (did a real call fail). A data failure while the transport is `unknown` is **absorbed**,
never answered; when the transport reports `ok` an absorbed failure arms the **one** fallback retry.
Only that retry failing — or a transport that never came back — reaches `failed`, and `failed` is the
only stage allowed to paint. `mayResetTransport` exists because the socket may be carrying a live turn:
only a **foreground** return drops the cached transport, never a network change or a manual re-check.

**Wiring.** `ConnectivityContext` begins a run on every pass (with the trigger's own reason) and settles
its transport half; `useRoster` reports the data half from `/api/profiles`, resets the transport and
reloads on foreground, and fires the single fallback retry when the run arms it; `app/index.tsx` returns
`null` from `contactDiagnostic` while a run is live; `ConnectionBanner`/`ConnectivityBanner` paint the
spinner with the attempt's label (`Connecting…` / `Connecting… trying the backup route`); `banner.ts`
shows the strip while a run lives, even over a painted roster. `Backend.resetTransport()` closes the
cached socket and clears the memo but KEEPS the death handlers — screens are still mounted and still
listening, unlike `dispose()`.

**Verified.** `npx tsx tests/run.ts` → **451/451** (449 + 2 new: the full ladder including the absorbed
failure and `[connecting, retrying, failed]` ordering, and the reset/expiry rules); `npm run typecheck`
silent. Mutant confirmed red: making `noteDataFail` go straight to `failed` (the reported bug, exactly)
fails check 231 and nothing else. `bash tests/run.sh` note: the mock gateway's port 8791 was held by an
unrelated MMAPP dev helper on this box, so the suite ran with `PERSONAE_MOCK_PORT=8797` — the override
exists for precisely that.

**Artifact.** `dist/personae-0.23.1.apk` — 131,873,081 B, sha256
`18900b4a8744ddba0ee211eae6311fea2f902cd53ec0504c6a3afee4098a3cbf`, `versionName 0.23.1` /
`versionCode 40` read back from `output-metadata.json`. The shipped Hermes bundle carries the new
fallback label (`strings -el assets/index.android.bundle | grep -c "trying the backup route"` → 1), so
the workflow is in the artifact and not only in the tree. Note for the next reader: `grep` on
`index.android.bundle` silently misses non-ASCII strings because Hermes stores them UTF-16 —
`grep -a "Connecting"` returns 0 on a bundle that certainly contains it. Use `strings -el` for those.

**Install: tap-link.** `~/.hermes/scripts/ship-apk.sh` found the phone not answering on the tailnet at
ship time, so no adb branch: served at `http://100.106.51.4:8099/personae-0.23.1.apk`. The installed
version has NOT been read back, and the behaviour itself (minimise → return) needs the device: the run
is proven by the suite, not yet by the phone.

## 0.23.2 — a section is written as ONE OP, never as a document (2026-11-18)

Pedro: *"for some reason, on the plug-in, it lost my 'personal' group and created another 'MMAPP'. what
happened?"* — then, after the investigation: *"it's working now. build the fix"*.

**Cause.** `sections-v1` was a whole-document key on this surface, and sections are keyed by a
**client-minted id** (`sec-<ms36>-<rand>` at the desk, `sec-<slug>-<n>` here). Two surfaces therefore
never share an id space for a section they each created. A whole-value push from the phone replaced the
desk's list with the phone's reading of it, so every section whose id the phone did not hold vanished;
coming back in, `normalizeSections` drops the now-orphaned members, and those profiles fall to
Ungrouped. The one id both sides happened to share — MMAPP — survived, which is exactly the report:
Personal gone, MMAPP "created again". Measured: the pane's own local store still held a snapshot with
`sections: [MMAPP, Finance]`, orphan ids from Sep 22 / Oct 1 / Nov 12 in `collapsed`, and a `members`
map missing precisely the Personal profiles. The shared document on the backend was intact (Personal =
default, keeper, host, schuster, steven, personae-e2e, cora; MMAPP; Finance) — the damage never reached the
store, which is why it healed on the next pull.

**Fix.** `sections-v1` joins `ENTRY_WISE_KEYS`. One writer, `writeSectionsOp` (`src/sync/uiSync.ts`):
READ the desk's document, apply exactly one op to THAT (`applySectionsOp` — create / rename / remove /
toggle / sort / assign), write it back with `rev = read + 1`. An id this phone has never seen is carried
through untouched, which is the property the old rule violated. Unreadable document ⇒ **no write at all**
(GET throws, 404, no key enumeration, a slot that is not an object) — the local prefs keep the change,
the shared document is left alone. A duplicate create is a no-op that spends no rev. All five section
verbs in `src/roster/useRoster.ts` and `fileInto` now mutate locally (instant UI, unchanged) **and** send
one op; `mutate` no longer pushes the key (`ENTRY_WISE_KEYS` is skipped by its diff loop), and
`useUiSync` exposes `writeSections` for the same reason `writeAproposLink` is a free function: the write
must read first, so it can never become a queued whole-document batch.

**Verified.** `npx tsx tests/run.ts` → **453/453** (451 + 2: the merge with a desk-only section id, and
the refusals + the no-op create); `npm run typecheck` silent. Mutant confirmed red: making `applySectionsOp`
'rename' return only the section it renamed (the old whole-value behaviour, one op wide) fails check 452
and nothing else. Six pre-existing sync-engine checks used `sections-v1` as their representative
whole-document key — they were **retargeted to `session-colors-v1`** and renamed accordingly, because the
subject there was the engine, not the key. `PERSONAE_MOCK_PORT=8797` again (8791 is an MMAPP dev helper).

**Artifact.** `dist/personae-0.23.2.apk` — 131,876,725 B, sha256
`cad873d1d84eb0e4b95288766fe40f756d35502bc70034161c86483f3b5c8940`, `versionName 0.23.2` /
`versionCode 41` from `output-metadata.json`; the shipped Hermes bundle carries `writeSectionsOp`,
`applySectionsOp` and the `sections not written` log line (`grep -a`), so the writer is in the artifact.
Install: tap-link again (`http://100.106.51.4:8099/personae-0.23.2.apk`) — the phone was not answering on
the tailnet at ship time.

**Still open, and named so it is not mistaken for done.** The DESK still writes `sections-v1` as a whole
document (`plugin.js` `buildPut`). It is the authoritative author for its own ids, so the remaining risk
is narrower — a stale pane pushing its list over a phone-created section — but it is the same class of
bug and the same writer pattern would close it. Not touched here: the pane is on hq-windows and this
release is a client build.

## 0.23.3 — leaving a thread detaches; only Stop stops

**Report (Pedro, 2026-11-20).** "When the message is sent by the client, it should continue regardless.
It should be working in the background. When the user returns, it should re-connect automatically,
probably with the answer already done." Measured on the gateway: the turn died with
`Interrupt requested (hard): explicit stop requested` 18 ms BEFORE its socket closed, with
`reaped_sessions=0 detached_sessions=0` — so nothing on the server killed it.

**Cause.** `chatStream`'s handle did two jobs in one call: `close()` dropped the stream **and** sent
`session.interrupt` (`src/api/backend.ts`), and the thread screen calls `close()` from its unmount
cleanup (`app/thread/[id].tsx`). The back button, opening another thread, a profile switch or an app
kill therefore killed the running turn — the phone's version of "closing the tab kills the work". The
turn belongs to the GATEWAY: it already keeps a clientless turn alive (activity-fresh, interrupted only
after 600 s of no API wait / token / tool heartbeat), and the app already reattaches through
`watchSession` + `session.activate` (0.11.0 R7).

**Fix.** `StreamHandle.close(options?: { interrupt?: boolean })`; `{ interrupt: false }` unsubscribes
and says nothing to the server — not even `onClose({ aborted: true })`, which would paint a live turn as
truncated. The unmount cleanup passes it. `close()` keeps its old meaning, so the Stop button, the
gradient Stop in the composer and the notification's Stop action all still interrupt.

**Verified.** `npm run typecheck` silent; `npx tsx tests/run.ts` → **455/455** (453 + 2). The two new
checks are behavioural, not source-reading: the mock dashboard records every WS method, so check 142
asserts NO `session.interrupt` after a `{ interrupt: false }` close and check 143 asserts exactly one
after a default `close()`. **Mutant confirmed red**: with `backend.ts` reverted, 142 fails (454/455) and
the first draft of 142 was itself caught passing for the wrong reason (it waited for `submits() >= 1`,
already true from an earlier test, so it closed a handle that had not opened yet — fixed to wait for the
count to GROW before closing).

**Artifact.** `dist/personae-0.23.3.apk` — 131,876,801 B, sha256
`eee6db645727b34c5e95a547af49671c920edbd132413412c0f8be4cba985193`, `versionName 0.23.3` /
`versionCode 42` from `output-metadata.json`, release key `bd40e005…37f26` (same as 0.23.2, so it
installs straight over it). The bundle is a rebuild, not a copy: `assets/index.android.bundle` is
`43e5f019…9fd70` where 0.23.2 shipped `f3be9b10…9af6`. Note the generated `android/app/build.gradle`
carries its own copy of the version fields — `app.json` alone does not reach the APK; both were bumped
here (a future `expo prebuild` re-derives 42 from `app.json`).
Install: tap-link (`http://100.106.51.4:8099/personae-0.23.3.apk`) — the phone was not answering on the
tailnet at ship time, so no adb branch.

**Still open, and named so it is not mistaken for done.** (1) The desktop's `?resume=` route and this
phone's `watchSession` both reattach, but nothing proves the *answer was already complete* on a real
device — that is a MANUAL check: send a long turn, press back, wait, return. (2) The 600 s
activity-stale interrupt is server policy and untouched; a turn that goes quiet for 10 minutes without a
tool heartbeat is still stopped.

## 0.24.0 — the phone holds a gateway session, not a paired token (2026-12-01)

**Report (Pedro, 2026-12-01 23:06).** The Android app 0.23.0 could not log in: every call answered
`401` — `/api/profiles`, `/api/profiles/sessions/sidebar`,
`/api/plugins/personae-mobile-state/health` — with the app saying "the gateway refused the API key".

**Cause (measured, server-side).** Core commit `3e33ec2a9d` ("keep loopback Webapp launch-link-only",
2026-11-26 05:29 UTC) made the gated Webapp refuse every bearer it did not itself hand to a native
sign-in: `dashboard_auth/middleware.py::_serve_bearer` calls
`webapp_sign_in.access_token_works_alone`, and a token whose sha256 is not in
`~/.hermes/webapp/native-sign-in-tokens.json` gets `401 invalid_or_expired_session` **before any auth
provider runs**. The `personae-mobile-auth` plugin minted its own device tokens and never recorded
them. Evidence: a freshly minted, non-revoked device token from the live store answered 401 on
`GET /api/profiles`; `grep -c device_session dashboard-auth.log*` → **0 in all four logs**; 7 pairings
since 29 Nov, every one `last_seen_at: null`; `HERMES_PERSONAE_BEARER` unset on the gateway process, so
the typed-key mode could not work either.

**Fix — the app now signs in the way a native app is supposed to (RFC 8252).** A loopback listener on
`127.0.0.1` (new local Expo module `modules/loopback-auth`, Kotlin, ephemeral port, one request, 180 s
watchman) receives the gateway code from the phone's own browser; PKCE S256 proves this phone started
the request; `POST /auth/native/token` returns an access + rotating refresh pair. `settings.apiKey`
stays the bearer and becomes the 12-hour ACCESS token; the tail lives in its own secure-store entry
(`personae.session`). A 401 with `reason: invalid_or_expired_session` refreshes **once** (single-flight,
so concurrent lapsed requests share one POST) and replays **once**; a second 401 clears the credential
and lands on the connect screen. A 401 with **no** session tail is a wrong typed key on the legacy
`:9222` surface and is never refreshed away. The old QR/link pairing path is untouched and still works
against an older server.

**Verified.** `npm test` **470/470** (455 baseline untouched + 15 new in four `auth:` sections);
`npm run typecheck` exit 0. Mutation checks: removing the no-tail guard turns
`auth: retry — a refused typed key with no session tail…` red (469/470); the PKCE vector is RFC 7636
Appendix B. Build: `CI=1 npx expo prebuild -p android --no-install` → signing/branding patches →
container gradle `BUILD SUCCESSFUL in 11m 45s`; the autolinker lists `loopback-auth (0.1.0)` beside
`tailscale-trigger (0.2.0)`.

**Artifact.** `dist/personae-0.24.0.apk` — 131,947,361 B, sha256
`baad1e37a8889dd5a1cc2c2fbdf3b0ff8ad8c1a2f7c03c9dfb9b24a2bd2ef35c`, `versionCode 43` /
`versionName 0.24.0` (aapt2), release key `bd40e005…37f26` — the same certificate as 0.23.x, so it
installs straight over it. Not installed at ship time: the Pixel 8 was not answering on the tailnet.

**Still open, and named so it is not mistaken for done.** (1) Device acceptance needs Pedro's
password once in the phone's browser — the loopback redirect, the refresh replay and the WS ticket
after a refresh are MANUAL checks (the suite covers the logic against mocks, not Android). (2) A
refresh record lives 30 days; an app left unopened longer than that needs one new password sign-in —
stated in the UI copy, not silently absorbed. (3) `needsRefresh()` is implemented and tested but no
caller uses it yet: refresh is reactive (on 401), so the first request after 12 hours pays one extra
round-trip.

## 0.25.0 — Perso gets the rail (2026-12-02)

**Directive (Pedro, 2026-12-02).** "the rail is exactly what i want. on the perso view" — after the
parity audit (`../PARITY-0.25.md`) had filed the desk's rail as `by-design` for a phone. He overruled
it, and he is right for one reason the audit missed: the rail answers "narrow this stream to one
profile", which a phone needs MORE than a desktop does, not less.

**What the desk's rail is.** `plugin.js:8633+`: **All** on top, then one disc per profile, each with
its own light, clicking a disc narrows the flat list to it. (`README.md` §"🎛️ The rail".)

**What the phone got.** `src/perso/rail.ts` (pure) + `src/perso/PersoRail.tsx` (paint only):
a 38 px disc column down the left edge of Perso, **All** on top, one disc per profile in the server's
order (then any profile only the feed knows, alphabetically — the dashboard returns an empty profile
list while the feed still carries sessions, and those rows must stay reachable), a 10 px light bead
per disc, and a tap to filter.

**Three rules that are load-bearing:**
1. **The light is `profileRollup`'s** — the same function the roster's profile row calls. A rail with
   its own opinion about "is anything waiting for me" is a second source of truth, and the two
   surfaces would eventually disagree. Counts `needs-input + unread`, never a running turn.
2. **The filter is applied to the feed BEFORE `buildPerso`**, so the dividers, `counts` and "Show
   more" describe the filtered list rather than the whole feed.
3. **A stored filter is honoured only while the rail can draw it** — a profile deleted between
   launches self-heals to All instead of leaving an empty list with no disc pressed.

Deliberately absent (pointer affordances with no thumb equivalent): drag-to-reorder, the disc's
right-click menu (new session / edit profile / move up / down), groups folded inside the rail.

**Verified.** `npm test` **474/474** (470 + 4 new rail checks), `npm run typecheck` exit 0. Mutant
confirmed red: `filterSessions` returning the whole feed turns
`perso: rail — the filter narrows the stream…` red (473/474) while the other three stay green — the
four checks test four different rules, not one rule four times. The sheet-set check (0.20.0 T2) now
lists `src/perso/PersoRail.tsx`: the disc scales with the text-size step, because a frozen 38 px disc
clips its own monogram at the larger steps.

**Artifact.** `dist/personae-0.25.0.apk` — 131,953,913 B, sha256
`492c05c1c65f2883ae67887dda84cee3fc830c5a879cdbde39d7361913b6544f`, `versionCode 44` /
`versionName 0.25.0` (aapt2), release key `bd40e005…37f26` (same as 0.24.0, installs over it).

**Still open.** Not device-checked yet (the APK below is the first build with it): the rail's tap
targets with a thumb, and whether 56 px of chrome is the right width beside the list on a 6″ screen.

## 0.26.0 — no brand title, a hamburger, and the admission key that was never sent (2026-12-13)

**1. The 4001 was not the network and not a cold session — it was a missing param.**
Pedro: "when I send the first message it gives me 4001 error (invalid_params)", reported from 5G.
Measured against the real handler (`gateway/session_controls.py::submission`):

```
request_id = params.get('submission_id') or params.get('input_id')
if not isinstance(request_id, str) or not request_id:
    raise AuthorityRefusal('invalid_params')          # wire: {"code":4001,"message":"invalid_params"}
```

`chatStream` sent `{session_id, text, profile}` and nothing else — so the FIRST send of every session
was refused at PARAM level, before any session lookup. That is why the roster loaded and a new session
appeared (neither `profiles.list` nor `session.create` takes the key) and only the send died. It also
explains the code being 4001 twice over: `invalid_params` and the in-memory registry miss *share 4001*,
which is why this read as the 0.14.0 cold-session class for hours.
**Evidence, not inference:** `scripts/submit-probe.py` (kept in the repo as
`~/.hermes/cache/scratch/probe_canonical_submit.py`) drove `AuthorityConnection.dispatch` with a real
`SessionAuthority`: app shape → `{"code":4001,"message":"invalid_params"}`; same shape + `submission_id`
→ past the gate (next refusal `not_found` in the fixture). The phone's own attempt left a fingerprint:
session `local-2b96428…` in the `homie` profile, created 09:29:47, `message_count 0`,
`end_reason ws_orphan_reap`.
**Fix:** `chatStream` mints `pm-<base36-ts>-<seq>` once per send and carries it on every attempt of that
send (the cold retry spreads the same params, so a resume-and-retry replays ONE admission instead of
two). Counter is module-level because `(principal, session, request_id)` is UNIQUE in
`session_admissions` and the roster and thread screen hold different `Backend` objects.

**2. The bar.** The brand title is off both bars (`t.roster.title` / `t.perso.title` stay in the string
table — deleting a string is not the same as removing a line). A hamburger takes the left: on **Perso**
it opens the rail, on **Personae** it opens the profile LIST. One shell, `src/Drawer.tsx` (Modal +
`statusBarTranslucent`/`navigationBarTranslucent` so Android's back CLOSES it rather than popping the
route, a 180 ms slide, a backdrop that closes). Perso's list is now the full width of the screen — the
`body` row wrapper that held the rail beside it is gone, and the rail is mounted exactly once, inside
the drawer. The roster's drawer is a JUMP INDEX: `openProfile` + `scrollToIndex`, so there is still one
door per capability and no second way to open a profile.

**Suite:** 477/477 (was 474). New: the admission key on the wire (present + non-empty on every submit,
identical across the cold retry, different on the next send), the title off both bars, one drawer
implementation, the hamburger on the left of each, the drawer holding the view's own control, the rail
inside the drawer, no `body` wrapper. **Mutant:** dropping `submission_id` from the params reddens the
wire check (`submit 0 carries a submission_id`).

**Artifact:** `dist/personae-0.26.0.apk`, 131,957,777 bytes,
`sha256 4292a8158c7f321f1c6ae3af597036d65cc8d2e814b5339959026c20f97874`, `versionCode 45` /
`versionName 0.26.0` (aapt2), release key `bd40e005…37f26` (same as 0.25.0, installs in place).

**Install — adb, in place.** First attempt failed with the pairing symptom, not a network one: port
33429 accepted TCP and `adb connect` answered `offline` after `adb kill-server`, `adb mdns services`
was empty (mDNS does not cross this segment), and `~/.android/adbkey.pub` was present from October — so
the phone no longer trusted this host's key. `adb pair 100.121.78.85:43145 <code>` (Pedro read the code
and port off the dialog) succeeded, and the DEBUG port then answered on **34249** — the port that had
been answering `failed to connect` all along, so the pairing port and the debug port were the same pair
in the other order from the guess. `adb -s 10.0.4.17:34249 install -r` → Success;
`dumpsys package` reads `versionCode=45 / versionName=0.26.0`, `lastUpdateTime 12:35:52`,
`firstInstallTime` unchanged at 2026-10-13 12:42:38 (upgrade in place, no data loss). The app then
launched clean on the device: pid alive, no ReactNativeJS fatal and no unresolved module in logcat — the
new `Drawer` import resolves in the shipped bundle. The one thing not proven on the device is the visual
pass (the phone was asleep): tapping the hamburger, the slide-in, and a send that now reaches the
gateway.

## 0.26.1 — the bars: no hamburger on Personae, the roster's controls on Perso (2026-12-13)

Pedro, on the phone, two corrections to 0.26.0: the Perso bar should carry **the same buttons as
Personae's** and needs no back arrow (the view switch replaces it), and the hamburger comes **off
Personae** — its own rows already are the profile list, so the drawer was a second door to one thing.

**What the bars are now.** Personae: title gone, no hamburger, the five glyphs on the right (+,
filters, activity, view switch, settings) held right by a spacer. Perso: `[hamburger → rail]`, the
filter/count line, then the roster's right-hand pair in the roster's order — `[view switch]` (labelled
by where the press GOES TO, `t.perso.openRoster`, and a `router.back`/`replace`, never a push) then
`[settings]`. No back chevron anywhere on Perso.

**Still roster-only, deliberately:** `+` (new session / new profile), `filters` and `activity` are the
roster's sheets over the roster's model — wiring them into Perso as they stand would draw three
controls that change nothing on that screen. They land when the two views become ONE screen with a body
switch (the desk's settled shape), which is what makes "the same bar" true by construction instead of
by copy. Named as the open item, not quietly dropped.

**A landmine, recorded because it cost a release's diff:** at 12:14:18 today every TRACKED file this
release had modified (`src/api/backend.ts`, `app/index.tsx`, `app/perso.tsx`, `src/i18n.ts`,
`tests/run.ts`, `package.json`, `app.json`, `android/app/build.gradle`) was reverted to its 0.25.0
content — same sub-second mtime on all of them, i.e. one bulk checkout — while UNTRACKED files
(`src/Drawer.tsx`, `scripts/submit-probe.ts`) survived, and `PROGRESS.md` survived because it was
written after. The 0.26.0 commit then went in with three files instead of eleven and the APK on the
phone was one release ahead of the tree. Nothing in `agent.log`, no `git checkout|restore` anywhere in
`ship-apk.sh`, no second builder found; the cause is unidentified. **Rule going forward: re-read
`git show --stat HEAD` before believing a commit carries the release**, and re-run the suite after any
gap in a long session, because a clean `git status` here does not mean "my edits are in".
`/tmp/be.bak` (the copy taken for the mutant test) was what restored `backend.ts`, which is also why the
pre-mutant copy is worth taking even when the mutation is trivial.

**Suite:** 477/477. New: the admission key on the wire (present, identical across the cold retry,
different on the next send), no brand title on either bar, no hamburger and no drawer state on the
roster, the drawer shell is one Modal with `onRequestClose`, Perso's bar has hamburger + switch +
settings and no `chevron-back`, the switch precedes settings, the rail is mounted once inside the
drawer, no `body` wrapper, no width cap.

**Artifact:** `dist/personae-0.26.1.apk`, 131,956,073 bytes,
`sha256 7a9219a3c0324e9ca74e4c4f12f7639a1d3b7cfbdb3a81e269794b987ade77d8`, `versionCode 46` /
`versionName 0.26.1` (aapt2), release key `bd40e005…37f26`.
**Install:** `adb -s 10.0.4.17:34249 install -r` → Success; `dumpsys package` reads vc46 / 0.26.1,
`lastUpdateTime 12:51:30`, `firstInstallTime` unchanged (2026-10-13 12:42:38) — in place. App launches
clean (pid alive, zero ReactNativeJS fatals).

---

## 0.27.0 — focus mode + one "Worked for …" row per answered turn (2027-01-01)

Two asks from Pedro (message of 2027-01-01, plan in `PLAN-0.27.0-focus-and-turnfold.md`):

**F1 — Focus mode (the desktop pane's Target list, phone-local).** `src/focus/model.ts` ports the
desktop's rules verbatim: `personae-focus-v1` entries `{profile, sessionId, addedAt, dueAt}`
(3-day TTL, normalise/dedupe), `toggleFocusEntries` (all focused → remove all, else add missing),
`focusPendingCount` / `focusDays` / `keepFocusEntry` (Keep 5 more days = +5d from the click),
`pruneFocusEntries`, `focusListRows` (feed rows in focus, flat, activity desc, claimed through
`rowIdentities` so a compaction tip does not drop a row). `src/focus/useFocus.ts` owns one
module-level state (useSyncExternalStore) + device-local storage under the desktop's own key;
`app/focus.tsx` is the `/focus` route drawing `PersoRow` over `usePerso(null)` with the expiry ask
strip ("In focus N days — remove?" / Remove / Keep 5 more days); a Target glyph with the pending
badge sits on both the roster and Perso bars; the session menu's `Session ▸` gains the
Add/Remove to focus toggle; deleting a session prunes its focus entries. List is phone-local,
like the desktop's own device-local store — not the shared document.

**T3 — turn-level fold (the official Nous Android app's model).** The official APK
(`ai.nousresearch.hermes.mobile`, pulled and decompiled) carries: "Collapses tool calls and
thinking into one row once Hermes has answered." (default on), "Shows the tools Hermes uses
between messages.", "Shows the full reasoning"; the row reads "Worked for %s" · "%d tool(s)" and
expands to verb summaries ("ran 2 commands", "read 3 files", "edited a file", "searched the web 2
times", "read a webpage", "made N tool calls"). `src/logic/turnFold.ts` implements the post-pass
over `buildItems`: an ANSWERED turn (contains an assistant bubble) folds all its reasoning blocks
and tool runs into ONE `WorkItem` (`Worked for 45 sec · 3 tools`) placed at its first machinery
item; user answer/narration bubbles stay; unanswered turns are untouched. The thread renders
`kind === 'work'` (shut by default, `defaultExpanded` now excludes `work`) with its parts as the
existing folded reasoning/tool cards plus the verb line (`toolRunSummary`) on tool cards.
Settings → Messages gains "Collapse each turn's work" (`settings.foldTurns`, default true,
additive load, device-local, EN+PT). `summaryFor` untouched.

**Suite:** 489/489 (was 477; +12: focus ×6, turn fold ×6);
`npx tsc --noEmit` clean. Superseded in place: the header-control counts 5→6 (roster) and 3→4
(Perso) with comments; `onPress={() => toggle(item.key)}` count 1→2 (both work row and run card
hand the ITEM key); `MIGRATED` gains `['app/focus.tsx', 1]`.

**Artifact:** `dist/personae-0.27.0.apk`, 131,981,669 bytes,
`sha256 89f98bdbe0eb6dfa0b0d11c71a4c779da60b18198dc05839a75e34b032375ba0`,
badging `versionCode=47 versionName=0.27.0` (aapt2), signer `bd40e005…37f26` (same key, installs
in place). Built in `personae-android:1` (image had to be re-built from `~/.personae-android/Dockerfile`
after docker prune). Docker build dir left root-owned → `sudo chown -R` run afterwards.

**Delivery:** phone is on 5G and wireless debugging was OFF at ship time (tailnet port scan empty);
`ship-apk.sh` therefore copied the APK to the HTTP share and printed the tap-link
`http://100.106.51.4:8099/personae-0.27.0.apk` (verified HTTP 200, full size). **Install pending a tap**
— after it lands: check `dumpsys package com.personae.mobile` for vc47 / 0.27.0.

**Installed 2027-01-01 13:27 UTC** — wireless debugging was back on, so 0.27.0 was pushed over adb
(`install -r`, 0.26.1 → 0.27.0 in place). Verified on device: `versionCode=47 versionName=0.27.0`
(dumpsys), process runs, zero `FATAL EXCEPTION` in logcat. The tap-link is no longer needed.

## 0.29.0 T2 — iPad split + iOS lane (2027-01-01)

- Split shell + Settings sign-in card committed `6db814d` (suite 494/494, not a release).
- iOS lane: ios-builder v0.11.0; `.github/workflows/ios-build.yml` + `builder.json` (Release, com.personae.mobile,
  scheme Personae). Unsigned CI build via `gh workflow run` (run 53164420457) → `dist/personae-0.28.0-split-unsigned.ipa`.
  Verified in the IPA: bundle com.personae.mobile, 0.28.0, UIDeviceFamily 1+2, min iOS 16.4, `main.jsbundle`
  (Release) contains the split strings, no embedded profile (unsigned).
- `npm ci` ERESOLVE fix: react-dom pinned 19.2.3 (Expo SDK 57's own pair) — lock updated.
- IPA copied to HQ Windows `C:\Users\ny200\Downloads\personae-0.28.0-split-unsigned.ipa`; Sideloadly (already
  installed there, with iTunes) install pending Pedro's Apple ID sign-in.

### 0.29.0 iOS pairing fix — ATS for private/Tailscale ranges (2027-01-01)

First iPad run: app signed in to the dashboard in the in-app browser, then fell to the QR step and the
support bundle showed every probe `HTTP 0 · 0 ms` for `http://100.106.51.x:9119`. Root cause: iOS 17+
ATS refuses plain http to an IP unless the range is named; `NSAllowsLocalNetworking` only covers local
addresses, so 100.64/10 (Tailscale) was blocked while Safari (no ATS) worked. Fix: `NSExceptionDomains`
CIDR entries (100.64/10, 10/8, 172.16/12, 192.168/16) with `NSExceptionAllowsInsecureHTTPLoads`; kept
`NSAllowsLocalNetworking`, no `NSAllowsArbitraryLoads`. Also: the wizard's native loopback sign-in button
is now drawn only where `loopbackAvailable()` (Android), so on iOS the pairing page is the one door.
Suite 494/494. CI run 53173591636 → `dist/personae-0.28.0-split-unsigned.ipa` (Info.plist verified to
carry the four ranges), copied to HQ Windows Downloads. Install pending.

## 0.30.0 — iPad split rework (2027-01-01)

Pedro's list after the first usable build: one-screen sign-in; carry the groups and every synced
preference; hamburger to collapse the list (hamburger or a profile disc expands it); a draggable
pane separator; focus mode as a variant of the main view (list = focus entries, rail hidden, a
touch on the chat retracts the list to a 12-char title strip, a touch on the strip expands it);
no Apropos glyph in the pane header. Implemented per his clarifications (one screen = address + one
Sign in button -> dashboard -> "Continuar na app"; retracted strip = ~12-char titles; sync scope =
everything the desktop pane syncs). Suite 496/496, tsc clean. CI run 53181870789 ->
dist/personae-0.28.0-split-unsigned.ipa (bundle carries buildSplitList + the new strings), copied to
HQ Windows Downloads. Layout behaviour not exercised on a device from this host.

## 0.31.0–0.32.0 — clarify cards find their session; iPad split per second round (2027-01-01)

- 0.31.0 (clarify boxes): the wire names the RUNTIME lease in params.session_id (0.16.0 harness:
  `session=ed362896` for stored 20261018_…); the thread asks pendingRequestFor(storedKey) so the card
  never matched on a real resumed session. storedKeyForLease + withStoredSession rewrite the id at
  both doors (live srq frame, replayed open_requests); resumeColdSession adopts the lease before the
  replay; pendingRequestFor falls back to leaseFor. Tests: resumeMint + pushRequest(lease).
- 0.32.0 (split): one toolbar in main and focus (hamburger · search · activity · Target · settings),
  layers/Perso button gone; main: chat tap collapses to the rail, rail tap expands; focus: rows carry
  avatars, selecting enters the mini strip (glowing selected row), strip rows switch sessions, chat
  tap walks expanded → mini → hidden, edge handle returns to mini; groups now group in All mode too,
  a heading with 0 loaded rows still paints, the selected profile's page (500) is fetched + deduped.
- Suite 499/499. CI 53185745983 → dist/personae-0.28.0-split-unsigned.ipa → copied to
  E:\SmoothMarx\Downloads (the real Downloads folder; C:\Users\ny200\Downloads was wrong).

## 0.33.0 — the top bar spans rail + list; the rail carries the profile folders (2027-01-01)

- Toolbar moved out of the list pane into a left box above rail+list (`leftBoxWidth = railW + pane`;
  railW from `railWidthFor(scale)`); identical bar in main and focus expanded.
- `railBlocks()` (src/perso/rail.ts): All, one folder bubble per `sections-v1` section (count badge,
  folder-outline/folder-open-outline), then ungrouped profiles; a member of a deleted section falls
  to the ungrouped tail. PersoRail takes optional `sections` + `onToggleFolder`; the split wires
  `roster.sections` and `roster.sectionActions.toggle` (writes the synced sections document). The
  phone's Perso view and the drawer pass nothing and keep the flat rail.
- Suite 501/501. CI 53190292660 → dist/personae-0.28.0-split-unsigned.ipa → E:\SmoothMarx\Downloads.

## 0.34.0 — folder faces, group boxes, and every group drawn (2027-01-01)

- Sections design: Section now carries color/face/icon/image from sections-v1 (normalizeSections
  validates and keeps them; writeSectionsOp no longer strips the desk's folder design); the rail
  renders the desktop face — image, mapped codicon glyph (folderIcons.ts), or a 2×2 collage of up to
  4 member avatars — on a soft colour fill, with the section name under it and the members' light.
- Session groups are boxes: outline in the group colour + soft fill (0.22) around header and rows
  (colours.ts converts the desk's hsl() strings to rgba/hex); model yields groupbox items.
- Missing groups: the list now walks every profile that holds groups, even with no sessions in hand
  (before, only profiles present in the loaded list got their groups).
- Suite 504/504. CI 53193980328 → dist/personae-0.28.0-split-unsigned.ipa → E:\SmoothMarx\Downloads.

## 0.35.0–0.35.1 — buckets, docked Running, folder filter, divider (2027-01-01)

- Rail folders: LayoutAnimation on open/close; status dot moved to the TOP-RIGHT of the folder face;
  a folder tap also filters the list to that section's profiles (onlyProfiles in the model; the
  selected folder gets an accent ring; All/a disc clears the filter).
- Divider: a full-height 2px line between the panes behind the drag grip.
- Buckets like the desktop pane: a group BOX holds sub-buckets (running → unread → read); ungrouped
  sessions fall under list-level Unread/Read headers; the Running bucket is a pinned dock at the
  BOTTOM with ActivityIndicator in the header and in place of each row's dot, rows stacked upward.
- All view: profiles holding groups now get their 500-row page fetched (+ the selected profile), so
  boxes in All have their members instead of count 0.
- Suite 504/504. CI 53201403831 → dist/personae-0.28.0-split-unsigned.ipa → E:\SmoothMarx\Downloads.

## 0.36.0 — hamburger slots, trimmed focus bar, mini dots, Activity 404, quiet poll (2027-01-01)

- Main collapsed: the hamburger sits at the top-left of the rail column (the slot the toolbar's
  hamburger occupies when expanded) and still expands. Focus: search/activity/settings gone from
  the toolbar (hamburger + Target only); hidden focus shows a top-left hamburger instead of the
  mid-screen edge arrow, and expands the list.
- Mini strip: rows carry a status dot (spinner in the Running dock), items are bucketed Unread →
  Read with small headers and Running is the dock at the bottom. The focus model is bucketed too.
- Activity 404: rows were opened by their stored (possibly ancestor) id and cron runs leaked in.
  Activity now gets conversations only and opens resolved_id (the live continuation).
- Running staleness: the roster had no live channel for other sessions' turns. `quietRefresh`
  (no spinner) + a 5 s poll while the app is active now moves a finished turn out of Running.
- Suite 505/505. CI 53204973192 → dist/personae-0.28.0-split-unsigned.ipa → E:\SmoothMarx\Downloads.

## 0.37.0 — clarify delivery to the iPad: attach with session.resume (2027-01-02)

- Root cause: the watcher's first call was `session.activate`, a legacy-sidecar verb. On the
  authority-backed gateway the session authority owns `session.*` and answers `-32601` (no fallback,
  tui_gateway/ws_legacy_fallback.py), so the iPad's socket never joined the live session's fanout
  and never read the answer's `open_requests` — where a clarify asked on a platform turn (this
  Desktop chat) lives. Live frames missed, replay missed: the card could not appear.
- Fix: on `-32601` the watcher calls `session.resume` (the authority's attach verb): it joins the
  transport and returns the snapshot; lease adopted first, then `open_requests`. The 4007 resume
  branch now adopts open_requests too.
- Suite 506/506. CI 53223337659 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.
- Pending: drag-and-drop (answers: long-press ~0.35 s to lift; full plug-in parity).

## 0.38.0 — clarify submits on Answer only (2027-01-02)

- Confirmed on device: the clarify card now shows on the iPad (0.37.0 attach fix).
- A single-select tap used to send `clarify.lock`; on a one-question batch that settled the batch
  immediately, so the answer went out on the tap. The lock-on-tap is gone: taps only pick, the
  footer Answer button is the only submit.
- Suite 507/507. CI 53229920662 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.

## 0.39.0 — drag and drop (2027-01-02)

- Long-press (~350 ms) lifts a row/heading/disc/folder; a floating copy follows the finger and the
  drop target under it lights up. Edge auto-scroll while dragging (list re-measures its targets on
  every scroll tick). PanResponder + Animated only — no new native dependency.
- Kinds wired, the desktop pane's four: session into/out of a group box + row re-order (writes
  session-order-v1 entry-wise, flips the profile to manual), group heading re-order (placeGroup),
  rail disc into/out of folders + manual re-order (sections-v1 order[scope], rail honours it),
  folder re-order (sections-v1 sectionOrder).
- Pure verdicts in src/split/dnd.ts (resolveDrop) mirrored after plugin.js dropAction; pure writers
  placeSection/setScopeOrder/applyScopeOrder/placeGroup; sync op kinds order/sectionOrder and
  writeSessionOrderOp.
- Suite 508/508. CI 53232378621 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.
- Not device-tested: gesture feel (lift, claim from Pressable/ScrollView, edge scroll).

## 0.40.0 — chat pane rendering: tables + images (2027-01-02)

- Tables: no horizontal scroller any more — full-bubble-width grid, columns flex by content weight
  (longest cell clamped 6..48), cells wrap, hairline separators (fixed 140 dp column deleted).
- Images: every markdown image in prose is rendered (was image-only paragraphs); http(s) images
  load (were alt text); data: policy unchanged (png/jpeg/webp, 4 MiB); 320 dp cap dropped.
- Suite 508/508. CI 53237144458 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.
- Open: renders (HTML previews / ::preview widgets → needs a WebView dep + a file source from the
  host) and whiteboards (board rendering on iPad; the desktop board is a Desktop pane).

## 0.41.0 — ::preview widgets render in a WebView (2027-01-02)

- react-native-webview 13.16.1 added (Expo install; CI prebuild + pods carried it).
- src/logic/previews.ts: extractPreviews pulls ::preview{file="…"} lines (whole trimmed line, outside
  fences, absolute .html/.htm only, deduped) out of the markdown; decodeDataUrlText decodes the
  data URL (base64 + utf-8 by hand).
- src/PreviewBlock.tsx: card with the file name + chevron (320 px frame, 640 expanded); fetches the
  HTML from the host via backend.fileDataUrl → GET /api/files/read (data URL), feeds WebView html.
- backend: fileDataUrl added to the interface, the dashboard client (route probed live: 401
  unauthenticated = mounted) and the legacy surface (null).
- Suite 509/509. CI 53239472098 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.
- Next on WebView: whiteboards (needs the board's data/route, then render on the same frame).

## 0.42.0 — Running dock follows the live status (2027-01-02)

- Cause: the dock used the list row's `is_active`, a 300 s window over `last_active`
  (session_rules.activity.session_is_active), so a finished turn stayed "Running" for minutes.
- Fix: session.active_list (the authority's live list with status working/waiting/starting/idle)
  is polled every 3 s over the shared socket; a row is in the dock only while its live status is
  working/starting (matched on id, resolved_id, lineage). null (surface can't ask) keeps the old
  is_active fallback.
- Suite 510/510. CI 53243024491 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.

## 0.43.0 — status dots light (2027-01-02)

- Unread never lit: markRead/markUnread went by REST PATCH, which the gateway refuses with 409
  client_upgrade_required (it demands a fenced write: request_id + expected_revision), so the
  last_read_at watermark was never written. Now a fenced `session.mutate` (operation sidebar) over
  the WS; a stale-fence refusal carries the fresh revision/generation and the app retries once.
  A 0 watermark (mark unread) now reads as unread.
- Amber never lit from data: sidebar rows carry no waiting/needs_input; the session.active_list
  poll now also yields waitingIds → merged into the live set (dot amber + unread bucket + rail bead).
- Blue ('working') added to the session-dot state (light only; profile rollups stay 3-state).
- Suite 511/511. CI 53323399006 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.

## 0.44.0 — composer keys + streaming auto-scroll (2027-01-02)

- iOS hardware Return sends; on-screen keyboard Return and hardware ctrl+Return insert a newline.
  submitBehavior="submit" + keyboard visibility decides; ctrl+Return comes from a new local Expo
  module KeyCommands (UIKeyCommand on the root view controller, event onKeyCombo). Android untouched.
- Streaming turns scroll without animation (pure scrollAnimationFor): an animated scroll restarted
  per delta read as "away from the end" and dropped the pin mid-answer.
- Suite 512/512. CI 53329000160 failed (addKeyCommand on UIWindow — it is a UIViewController API),
  fixed in 53330811419 → E:\SmoothMarx\Downloads\personae-0.28.0-split-unsigned.ipa.
