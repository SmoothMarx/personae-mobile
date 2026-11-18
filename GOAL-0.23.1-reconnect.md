# GOAL — 0.23.1: one reconnect run on resume, no error until it fails

Pedro: *"if the user opens the app, minimizes it, then returns to the app, it shows an error that it's
not connected. create a workflow that shows it's connecting, and then only alert if it fails. try main,
then fall back method before giving the error."*

## What actually happens today (traced, not guessed)

1. **Background:** the OS suspends the JS timers and the ws socket dies quietly. Nothing in the client
   observes that; `DashboardSocket.state.closed` stays `false`, so `shared()` (`src/api/backend.ts:648`)
   keeps handing out the dead socket instead of opening a new one.
2. **Resume:** two independent things start at the same moment and neither knows about the other:
   - `ConnectivityContext` (`AppState` listener, `src/ConnectivityContext.tsx:156`) resets the probe
     cache and re-runs the connect pass — the banner goes to `stage: 'connecting'`;
   - the screens' own work re-fires (sync refresh, checkpoint watcher pass, avatar/profile loads) and
     sends requests down the **dead** socket. A `send` on a half-dead socket does not throw, so each
     one sits until `rpcTimeoutMs` and returns `t.errors.timeout` — or, on the REST path, a `fetch`
     failure returns `t.errors.network` (**"Could not reach the gateway."** / "Não foi possível
     contactar o gateway" — the string he is looking at).
3. **The error wins the race.** `app/index.tsx:399` turns any `roster.contactError` into a `failed`
   diagnostic (`contactDiagnostic`). That override has no idea a connect pass is in flight, so it
   replaces the "Connecting…" banner with the warn banner. Nothing clears it until a later successful
   load — which is why the app sits there accusing the network after it has already reconnected.

**So the failover he asks for largely exists** — `connectThrough` already probes every route in strict
priority order (`src/connectivity.ts`, `src/routes.ts::pickByPriority`), and the banner already has a
`Connecting…` state (`src/ConnectivityBanner.tsx:32`). What is missing is (a) the transport is never
re-opened on resume, and (b) nothing sequences the work behind the pass, so a stale failure paints.

## The workflow to build

One owner, one state machine (`src/logic/connectionRun.ts`, pure):

```
idle ──resume/open──▶ connecting ──ok──▶ ready
                          │
                     main fails
                          ▼
                      retrying ──ok──▶ ready
                          │
                    fallback fails
                          ▼
                       failed   ← the ONLY state that may paint an error
```

- **`beginRun()`** on foreground and on cold start. Clears every stale error in the same tick, so a
  failure from before the pass cannot paint over it.
- **`attempts`** are named, in order: `main` then `fallback`.
  - `main` = re-open the transport and use the preferred route (what the app does today, plus a forced
    socket reopen).
  - `fallback` = the remaining routes in priority order, then (tier 2, only if he says so) the other
    transport surface.
- **`noteFailure()` while an attempt remains** → goes to `retrying`, banner keeps the spinner and gains
  the attempt's plain label ("Connecting… trying the backup route"). No message, no alert.
- **`noteFailure()` on the last attempt** → `failed`, and only then the real `t.errors.*` message, with
  the "Check again" button already there.
- **Every screen's error surface asks the run first.** `contactDiagnostic` returns `null` while
  `connecting | retrying`, so the profiles failure cannot outrank the spinner.

## Files

| File | Change |
|---|---|
| `src/logic/connectionRun.ts` | NEW — the state machine above, pure, no React |
| `src/ConnectivityContext.tsx` | owns the run: begins on foreground, feeds attempt outcomes, exposes the stage on the diagnostic |
| `src/api/backend.ts` | `shared()` gains a `resetTransport()`: a resume drops the cached socket and its in-flight promises instead of reusing a socket that only *looks* open |
| `src/roster/useRoster.ts` | a failed load reports to the run (`noteFailure`) and retries once the run reaches `retrying`; it no longer sets a painted error while the run is live |
| `app/index.tsx` | `contactDiagnostic` consults the run — no `failed` diagnostic while a run is in flight |
| `src/ConnectivityBanner.tsx` | the retrying label (one new string, EN + PT) |
| `src/i18n.ts` | `connectingMain` / `connectingFallback`, both languages |

## Tests (suite 415 → ~424)

Pure, in `tests/run.ts`:

1. `beginRun()` clears a stale message; `failed` is unreachable while an attempt remains.
2. `main` ok → `ready`, no message ever painted (mutant: make `noteFailure` go straight to `failed` →
   red).
3. `main` fails → `retrying`, message still `null`; `fallback` ok → `ready`.
4. both fail → `failed`, and the message is the last real error (mutant: drop the final transition → red).
5. a second `beginRun()` mid-run does not restart the ladder or double-count attempts.
6. sources: `contactDiagnostic` consults the run, and `shared()` exposes a transport reset (source
   assertions, as the 0.19.0 checks do).

Verification on the box: a tsx harness that drives the real socket through a kill (backend `close()`
→ resume → next RPC) and proves a new transport is opened rather than reused. Device check afterwards:
minimise 30 s, return, watch the spinner reach the roster with no warn banner.

## What I'd ship

`0.23.1`, versionCode 33, one APK, same tap-install lane as 0.19.1 (adb's transport for the phone is
still refusing a stale key).

## Open decision — the one thing I need from him

"Fall back method" has two possible meanings here, and they cost very differently:

- **A (tier 1, my pick):** main route → the other routes in your priority list, on the surface you
  already configured. Cost: the state machine + a real transport reopen. Nothing loses capability.
- **B (tier 2):** if the dashboard socket cannot be re-established, fall back to the REST/gateway
  surface. Cost: a second backend lifetime on one screen, and that surface cannot carry clarify /
  approval cards — the phone would silently lose "the agent can ask you" while it is on the fallback.
  I would only do this if he wants the app to stay readable at any cost.

A is what the app is one wire away from; B is a new mode with a capability hole.
