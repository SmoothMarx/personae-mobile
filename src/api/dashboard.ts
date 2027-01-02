/**
 * Dashboard client — the Personae Mobile transport from 0.4.0 on.
 *
 * The app talks to the **gated dashboard** (`hermes dashboard`, `0.0.0.0:9119`), not to the
 * `:9222` api_server: one surface, LAN and Tailnet at full parity (PLAN-UI.md §0.2). Every shape
 * below is read from the serving code, not invented:
 *
 *   GET  /api/profiles                    web_routers/profiles.py:798 -> {profiles:[row]}
 *                                         row carries `has_avatar` (methods_profiles.py:277)
 *   GET  /api/profiles/sessions           web_routers/profiles.py:452
 *                                         -> {sessions, total, profile_totals, limit, offset, errors, storage}
 *   GET  /api/profiles/sessions/sidebar   web_routers/profiles.py:510 (batched slices)
 *   GET  /api/sessions                    web_routers/sessions.py:177
 *                                         -> {sessions, total, limit, offset, storage}
 *   GET  /api/sessions/{id}               web_routers/sessions.py:524 -> session row (or 404)
 *   GET  /api/sessions/{id}/messages      web_routers/sessions.py:685
 *                                         -> {session_id, profile, messages:[...], pagination}
 *   PATCH /api/sessions/{id}              web_routers/sessions.py:849
 *                                         -> {ok, title, pinned?, archived?, hidden?, unread?}
 *   POST /api/auth/ws-ticket              dashboard_auth/routes.py:485 -> {ticket, ttl_seconds}
 *   /api/ws                               tui_gateway JSON-RPC over WebSocket
 *                                         events: {jsonrpc,method:"event",params:{type,payload,…}}
 *   profiles.get_asset (RPC)              tui_gateway/methods_profiles.py:446
 *                                         -> {found, mime, size, data:"data:image/png;base64,…"}
 *   prompt.submit / session.interrupt     tui_gateway/methods_prompt.py:657 / host_supervisor.py:28
 *
 * Auth: `Authorization: Bearer <secret>` on the REST legs (the provider in `server/`), and a
 * **single-use, 30 s ticket** minted per WebSocket connection (`?ticket=`) — a ticket is never
 * reused or cached, so a stale socket can never be reopened with a spent credential.
 */

import { ApiError, httpError, normalizeError } from './errors';
import { t } from '../i18n';
import { addSecret, log } from '../logging';
import { STATE_PLUGIN_PREFIX } from './client';
import {
  clearSessionCredential,
  isSessionExpiredResponse,
  loadSessionTail,
  refreshOnce,
  signedOutError,
} from '../auth/session';
import { checkBaseUrl, joinUrl, type Settings } from '../settings';
import { saveSettings } from '../settingsStore';
import type { InboundRequest, RequestCancel } from '../logic/requests';

/**
 * 0.9.0 Phase A — the state surface, mounted by the `personae-mobile-state` dashboard plugin.
 * One prefix, one place: every method below is scoped to it.
 */
export const STATE_PREFIX = STATE_PLUGIN_PREFIX;

/**
 * The per-user portable-preference document (Phase A) — `{revision, preferences:{…}}` with a
 * per-key rev. `preferences` is the plain key → value map a reader uses; `revs` is what a *writer*
 * needs to make a correct patch, and `revision` is the one it declares as "the revision I last saw".
 */
export type PreferenceDocument = {
  version?: number;
  /** Monotonic. A writer declares the last one it saw; a stale one is merged, never a clobber. */
  revision: number;
  preferences: Record<string, unknown>;
  revs?: Record<string, number>;
  updated_at?: string | null;
};

export type DashboardProfile = {
  name: string;
  label?: string;
  path?: string;
  is_default?: boolean;
  model?: string | null;
  provider?: string | null;
  has_env?: boolean;
  /**
   * Cheap avatar-existence flag. Live reading (2026-10-11): `/api/profiles` returns it as `null`
   * for every profile on this box — the REST list does not attach it (the ui-meta helper the plan
   * cited runs on the RPC path), so `false` means "definitely none" and `null`/absent means
   * "unknown". The roster therefore probes unknown ones in the background, never blocking the rail.
   */
  has_avatar?: boolean | null;
  skill_count?: number;
  gateway_running?: boolean;
  description?: string;
  description_auto?: boolean;
};

export type DashboardSession = {
  id: string;
  title?: string | null;
  preview?: string | null;
  profile?: string;
  is_default_profile?: boolean;
  model?: string | null;
  source?: string | null;
  started_at?: number;
  last_active?: number;
  message_count?: number;
  tool_call_count?: number;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost_usd?: number | null;
  actual_cost_usd?: number | null;
  pinned?: boolean;
  archived?: boolean;
  hidden?: boolean;
  is_active?: boolean;
  /** Last time this phone read the session; drives the emerald "unread" dot (§2.1). */
  last_read_at?: number | null;
  /** Live-state hints. Not part of the documented row today; tolerated when absent. */
  waiting?: boolean | null;
  needs_input?: boolean | null;
  parent_session_id?: string | null;
  /**
   * 0.18.1 — the compression lineage, as the dashboard projects it. Every field is optional and absent
   * on a gateway that does not send it; a row with none of them answers to its `id` alone.
   */
  resolved_id?: string | null;
  _lineage_root_id?: string | null;
  _lineage_ids?: string[] | null;
};

export type DashboardMessage = {
  id?: string;
  session_id?: string;
  role?: string;
  content?: unknown;
  tool_call_id?: string | null;
  tool_calls?: unknown;
  tool_name?: string | null;
  timestamp?: number;
  token_count?: number;
  finish_reason?: string | null;
  reasoning?: string | null;
  reasoning_content?: string | null;
  display_kind?: string | null;
  /** Set by the dashboard's display projection (web_routers/sessions.py `_project_for_display`). */
  kind?: string | null;
};

export type DashboardSessionsResponse = {
  sessions: DashboardSession[];
  total?: number;
  limit?: number;
  offset?: number;
  storage?: Record<string, string>;
};

export type RailResponse = DashboardSessionsResponse & {
  profile_totals?: Record<string, { sessions?: number; unread?: number } | number>;
  errors?: { profile: string; error: string }[];
};

/**
 * `GET /api/profiles/sessions/sidebar` — measured against the live dashboard (2026-10-11):
 * `{recents:{sessions,profiles_truncated,profiles_usage}, cron:{sessions}, messaging:{sessions,total},
 *  errors, storage}`. Note the slices are OBJECTS wrapping `sessions`, not bare arrays.
 */
export type SidebarSlice = {
  sessions: DashboardSession[];
  profiles_truncated?: Record<string, boolean>;
  profiles_usage?: Record<string, unknown>;
  total?: number;
};

export type SidebarResponse = {
  recents?: SidebarSlice;
  cron?: SidebarSlice;
  messaging?: SidebarSlice;
  errors?: { profile: string; error: string }[];
  storage?: Record<string, string>;
};

export type DashboardMessagesResponse = {
  session_id?: string;
  profile?: string;
  messages: DashboardMessage[];
  pagination?: { limit: number; offset: number; order: string; returned: number };
};

/**
 * The dashboard's own answer to `POST /api/profiles` (`web_routers/profiles.py:803`):
 * `{ok, name, path, model_set, model_error, mcp_written, skills_disabled, hub_installs}`.
 * Everything after the profile directory exists is best-effort, which is why `model_error` can be
 * non-empty on a success — it is surfaced rather than swallowed.
 */
export type ProfileCreateResult = {
  ok?: boolean;
  name?: string;
  path?: string;
  model_set?: boolean;
  model_error?: string;
};

export type GatewayEvent = {
  type: string;
  payload: Record<string, unknown>;
  sessionId?: string;
  seq?: number;
};

export type SocketHandlers = {
  onOpen?: () => void;
  onEvent?: (event: GatewayEvent) => void;
  onClose?: (info: { code?: number; reason?: string }) => void;
  onError?: (error: Error) => void;
  /**
   * 0.16.0 W1 — a server→client REQUEST arrived (`{id:"srq-…", method, params}`).
   *
   * This is not an event and its id is never one of this client's `pm<n>` ids, so it must be routed
   * BEFORE the pending lookup. Without this branch the frame fell through `dispatchOne`'s final
   * `run` and a `clarify` question vanished with no error anywhere — the same silence the gateway
   * log records as `server request clarify … not sent` when the capability was never advertised.
   */
  onRequest?: (request: InboundRequest) => void;
  /** 0.16.0 W1 — the `request.cancel` event: the backend withdrew an open request. */
  onCancel?: (cancel: RequestCancel) => void;
};

/** Minimal structural type both the browser/RN `WebSocket` and a test double satisfy. */
export type SocketLike = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener?(type: string, listener: (event: unknown) => void): void;
  onopen?: ((event: unknown) => void) | null;
  onmessage?: ((event: unknown) => void) | null;
  onerror?: ((event: unknown) => void) | null;
  onclose?: ((event: unknown) => void) | null;
};

export type DashboardSocket = {
  /** JSON-RPC request/response. A JSON-RPC `error` object becomes an ApiError(kind:'http'). */
  rpc<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  /** Subscribe to one event type (`message.delta`, `tool.start`, …). Returns an unsubscribe fn. */
  on(type: string, handler: (event: GatewayEvent) => void): () => void;
  /**
   * 0.16.0 W1 — answer an open server→client request.
   *
   * The answer is a RESPONSE frame, not an RPC: `{jsonrpc:"2.0", id:"srq-…", result:{…}}` — an `id`
   * and a `result` with **no `method`**, which is the exact shape `is_response_frame` /
   * `resolve_response` accept (`tui_gateway/server_requests.py:265-290, 371-377`). It carries the
   * request's own id — never a fresh `pm<n>` — which is what keeps two pending requests from settling
   * each other.
   */
  respond(id: string, result: Record<string, unknown>): void;
  /** Decline a request with a JSON-RPC error (e.g. `4404` "no window here shows this session"). */
  decline(id: string, code: number, message: string): void;
  /** Lock ONE question of a batch: `clarify.lock` (`contracts/prompt_voice.py:253-274`). */
  lockClarify(
    requestId: string,
    questionId: string,
    answer: string | null,
  ): Promise<{ status?: string; remaining?: string[] }>;
  close(): void;
  closed: boolean;
};

export type DashboardOptions = {
  fetchImpl?: typeof fetch;
  socketFactory?: (url: string) => SocketLike;
  timeoutMs?: number;
  rpcTimeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RPC_TIMEOUT_MS = 120_000;

type ConnectionInfo = { baseUrl: string; token: string; model: string };

/** Same validation ladder as the gateway client, so a bad URL/key fails before any request. */
export function resolveDashboardConnection(settings: Settings): ConnectionInfo {
  const checked = checkBaseUrl(settings.baseUrl);
  if (!checked.ok) {
    throw new ApiError(
      checked.reason === 'empty' ? t.errors.noBaseUrl : t.errors.badBaseUrl(settings.baseUrl),
      { kind: 'config' },
    );
  }
  if (!settings.apiKey) throw new ApiError(t.errors.noKey, { kind: 'config' });
  return { baseUrl: checked.value, token: settings.apiKey, model: settings.model };
}

export function dashboardHeaders(connection: ConnectionInfo): Record<string, string> {
  return { Authorization: `Bearer ${connection.token}`, Accept: 'application/json' };
}

function wsUrlOf(baseUrl: string, path: string, ticket: string): string {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  url.search = `?ticket=${encodeURIComponent(ticket)}`;
  return url.toString();
}

export function createDashboardClient(settings: Settings, options: DashboardOptions = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  const doFetch: typeof fetch = options.fetchImpl ?? ((...args) => fetch(...args));
  const socketFactory: (url: string) => SocketLike =
    options.socketFactory ?? ((url) => new WebSocket(url) as unknown as SocketLike);

  // The live credential is registered with the redactor the moment the client exists, so it can
  // never reach an exported log — not even through a message someone else wrote.
  addSecret(settings.apiKey);
  /** A refresh replaces the access token for every later request made by this client. */
  let active = settings;

  let seq = 0;

  async function requestOnce(
    url: string,
    init: RequestInit,
    path: string,
  ): Promise<{ response: Response; parsed: unknown }> {
    const connection = resolveDashboardConnection(active);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await doFetch(url, {
        ...init,
        headers: { ...dashboardHeaders(connection), ...(init.headers || {}) },
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (error) {
      if (timer) clearTimeout(timer);
      if ((error as Error)?.name === 'AbortError') {
        log.warn('net', `${init.method ?? 'GET'} ${path} → ${t.log.timedOut(timeoutMs)}`);
        throw new ApiError(t.errors.timeout(Math.round(timeoutMs / 1000)), { kind: 'timeout' });
      }
      log.error('net', `${init.method ?? 'GET'} ${path} → ${(error as Error)?.message || t.log.networkFailure}`);
      throw new ApiError(t.errors.network((error as Error)?.message || 'fetch failed'), {
        kind: 'network',
        detail: (error as Error)?.message,
      });
    }
    if (timer) clearTimeout(timer);
    log.call({ method: String(init.method ?? 'GET'), path, status: response.status, ms: Date.now() - startedAt });
    const text = await response.text().catch(() => '');
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (response.ok) throw new ApiError(t.errors.badJson, { kind: 'parse', status: response.status });
      }
    }
    return { response, parsed };
  }

  async function json<T>(
    path: string,
    init: RequestInit,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    const connection = resolveDashboardConnection(active);
    let url = joinUrl(connection.baseUrl, path);
    if (query) {
      const params = Object.entries(query)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
      if (params.length) url = `${url}?${params.join('&')}`;
    }
    const first = await requestOnce(url, init, path);
    // A refresh tail only exists for a native sign-in. A typed key on the legacy `:9222` surface that
    // the server refuses is a WRONG KEY, not an expired session: never refresh it away.
    const expired = first.response.status === 401
      && isSessionExpiredResponse(first.response.status, first.parsed, path)
      && Boolean(await loadSessionTail());
    if (!first.response.ok && expired) {
      const refreshed = await refreshOnce(doFetch);
      if (!refreshed) {
        active = await clearSessionCredential(active);
        throw signedOutError();
      }
      active = { ...active, apiKey: refreshed.accessToken };
      addSecret(active.apiKey);
      await saveSettings(active);
      const replay = await requestOnce(url, init, path);
      if (!replay.response.ok) {
        // A second 401 is final: clear the credential and land on sign-in, never loop.
        if (replay.response.status === 401) {
          active = await clearSessionCredential(active);
          throw signedOutError();
        }
        throw httpError(replay.response.status, replay.parsed);
      }
      return (replay.parsed ?? {}) as T;
    }
    if (!first.response.ok) throw httpError(first.response.status, first.parsed);
    return (first.parsed ?? {}) as T;
  }

  /** Mint a fresh, single-use WS ticket. Never cached: one ticket per connection. */
  async function wsTicket(): Promise<{ ticket: string; ttlSeconds: number }> {
    const body = await json<{ ticket?: string; ttl_seconds?: number }>('/api/auth/ws-ticket', {
      method: 'POST',
    });
    if (!body.ticket) {
      throw new ApiError(t.errors.server(500, t.errors.ticketMissing), { kind: 'http', status: 500 });
    }
    return { ticket: body.ticket, ttlSeconds: Number(body.ttl_seconds ?? 30) };
  }

  /**
   * Open `/api/ws` for one connection.
   *
   * The ticket is minted immediately before the upgrade and never reused; the socket speaks the
   * gateway's newline-delimited JSON-RPC (`tui_gateway`): requests `{jsonrpc,id,method,params}`,
   * events `{jsonrpc,method:"event",params:{type,payload,session_id,seq}}`.
   */
  async function connect(handlers: SocketHandlers = {}): Promise<DashboardSocket> {
    const connection = resolveDashboardConnection(active);
    const { ticket, ttlSeconds: ticketTtl } = await wsTicket();
    log.info('ws', t.log.wsOpening(connection.baseUrl, ticketTtl));
    const socket = socketFactory(wsUrlOf(connection.baseUrl, '/api/ws', ticket));
    const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> | null }>();
    const listeners = new Map<string, Set<(event: GatewayEvent) => void>>();
    const state = { closed: false, open: false };

    const failAll = (error: Error) => {
      for (const [, entry] of pending) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.reject(error);
      }
      pending.clear();
    };

    /**
     * The gateway's wire format is newline-delimited JSON-RPC on both sides
     * (`tui_gateway/ws.py`: "identical to stdio"), and one WS message may carry several lines,
     * so each line is parsed on its own and a half-line is simply not JSON (ignored).
     */
    const dispatchFrame = (raw: string) => {
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        dispatchOne(trimmed);
      }
    };

    const dispatchOne = (raw: string) => {
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return; // the gateway only writes JSON; anything else is noise
      }
      if (frame.method === 'event' && frame.params && typeof frame.params === 'object') {
        const params = frame.params as Record<string, unknown>;
        const type = String(params.type ?? '');
        const event: GatewayEvent = {
          type,
          payload: (params.payload && typeof params.payload === 'object' ? params.payload : {}) as Record<string, unknown>,
          sessionId: typeof params.session_id === 'string' ? params.session_id : undefined,
          seq: typeof params.seq === 'number' ? params.seq : undefined,
        };
        // 0.16.0 W1 — the withdrawal event: `{id, method, reason}` (`contracts/server_requests.py:369-375`).
        if (type === 'request.cancel') {
          handlers.onCancel?.({
            id: String(event.payload.id ?? ''),
            method: String(event.payload.method ?? ''),
            reason: String(event.payload.reason ?? ''),
          });
        }
        handlers.onEvent?.(event);
        for (const handler of listeners.get(type) ?? []) handler(event);
        return;
      }
      const id = frame.id !== undefined && frame.id !== null ? String(frame.id) : '';
      if (!id) return;
      /**
       * 0.16.0 W1 — THE THIRD BRANCH, before the pending lookup.
       *
       * A server→client request is a REQUEST frame whose id the server minted (`srq-<12hex>`), so it
       * is neither an event nor a reply to anything this client sent. Looking it up in `pending`
       * (the old final branch) found nothing and returned — the question was silently dropped, which
       * looks exactly like a server that never sent it.
       */
      if (id.startsWith('srq-') && typeof frame.method === 'string' && frame.method !== 'event') {
        handlers.onRequest?.({
          id,
          method: frame.method,
          params: (frame.params && typeof frame.params === 'object' ? frame.params : {}) as Record<string, unknown>,
        });
        return;
      }
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      if (frame.error && typeof frame.error === 'object') {
        const err = frame.error as { message?: string; code?: number; data?: unknown };
        const data = err.data && typeof err.data === 'object' && !Array.isArray(err.data)
          ? (err.data as Record<string, unknown>)
          : undefined;
        entry.reject(
          new ApiError(t.errors.server(Number(err.code ?? 500), err.message || t.errors.rpcFailed), {
            kind: 'http',
            status: Number(err.code ?? 500),
            detail: err.message,
            ...(data ? { data } : {}),
          }),
        );
        return;
      }
      entry.resolve((frame.result ?? {}) as Record<string, unknown>);
    };

    const ready = new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        state.open = true;
        handlers.onOpen?.();
        resolve();
      };
      const onMessage = (event: unknown) => {
        const data = (event as { data?: unknown })?.data;
        if (typeof data === 'string') dispatchFrame(data);
      };
      const onError = (event: unknown) => {
        const error = new Error((event as { message?: string })?.message || t.log.wsFailure);
        handlers.onError?.(error);
        if (!state.open) reject(error);
        failAll(error);
      };
      const onClose = (event: unknown) => {
        state.closed = true;
        const info = { code: (event as { code?: number })?.code, reason: (event as { reason?: string })?.reason };
        handlers.onClose?.(info);
        failAll(new ApiError(t.errors.streamDropped, { kind: 'stream', detail: info.reason }));
        if (!state.open) reject(new Error(t.errors.streamDropped));
      };
      if (socket.addEventListener) {
        socket.addEventListener('open', onOpen);
        socket.addEventListener('message', onMessage);
        socket.addEventListener('error', onError);
        socket.addEventListener('close', onClose);
      } else {
        socket.onopen = onOpen;
        socket.onmessage = onMessage;
        socket.onerror = onError;
        socket.onclose = onClose;
      }
    });

    await ready;

    /** The one send path for a JSON-RPC request. Hoisted so `connect()` itself can use it: the
     *  capability below is sent on THIS connection, with THIS client's id space. */
    const rpc = <T,>(method: string, params: Record<string, unknown> = {}, requestTimeout = rpcTimeoutMs): Promise<T> => {
      if (state.closed) {
        return Promise.reject(new ApiError(t.errors.streamDropped, { kind: 'stream' }));
      }
      seq += 1;
      const id = `pm${seq}`;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new ApiError(t.errors.timeout(Math.round(requestTimeout / 1000)), { kind: 'timeout' }));
        }, requestTimeout);
        pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
        try {
          // Trailing newline: the gateway's wire protocol is newline-delimited JSON-RPC.
          socket.send(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(normalizeError(error));
        }
      });
    };

    /**
     * 0.16.0 W1 — ADVERTISE ONCE PER CONNECTION, on open.
     *
     * `client.capabilities {server_requests:true}` is what makes this client answerable at all: the
     * gateway's `answerable(sid)` gate (`tui_gateway/server_requests.py:113-118`) fails every request
     * fast for a connection that never said so, and the phone's own `~/.hermes/logs/gui.log` recorded
     * the consequence — `server request clarify … not sent: the attached client predates
     * server→client requests`.
     *
     * Sent here rather than from a screen because it is a property of the CONNECTION, and awaited by
     * nothing: a gateway too old to know the method answers `-32601`, which is logged and survivable.
     * A failure here must never stop a thread from opening.
     */
    void rpc('client.capabilities', { server_requests: true }).catch((error) => {
      log.warn('ws', `client.capabilities → ${(error as Error)?.message || t.log.wsFailure}`);
    });

    return {
      get closed() {
        return state.closed;
      },
      rpc,
      on(type: string, handler: (event: GatewayEvent) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(handler);
        listeners.set(type, set);
        return () => set.delete(handler);
      },
      /**
       * 0.16.0 W1 — the answer frame. `id` + `result`, NO `method`: `resolve_response` is reached
       * through `is_response_frame` (`tui_gateway/server_requests.py:371-377`), so adding a method
       * here would turn the answer into a request and it would be dropped.
       */
      respond(id: string, result: Record<string, unknown>) {
        if (state.closed || !id) return;
        try {
          socket.send(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
        } catch (error) {
          log.warn('ws', `respond ${id} → ${(error as Error)?.message || t.log.wsFailure}`);
        }
      },
      /** A refusal with a JSON-RPC error body — how a client says "not here" without answering. */
      decline(id: string, code: number, message: string) {
        if (state.closed || !id) return;
        try {
          socket.send(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
        } catch (error) {
          log.warn('ws', `decline ${id} → ${(error as Error)?.message || t.log.wsFailure}`);
        }
      },
      lockClarify(requestId: string, questionId: string, answer: string | null) {
        return rpc<{ status?: string; remaining?: string[] }>('clarify.lock', {
          request_id: requestId,
          question_id: questionId,
          // `answer: null` is a SKIP and is legal (`ClarifyLockParams.answer: JsonValue = ""` plus
          // `_clean_answer`'s `None` path); the server JSON-encodes any non-string for us.
          answer,
        });
      },
      close() {
        if (state.closed) return;
        state.closed = true;
        try {
          socket.close();
        } catch {
          /* already gone */
        }
      },
    };
  }

  return {
    resolve: () => resolveDashboardConnection(active),
    wsTicket,

    /** GET /api/profiles — the roster's source of truth, including `has_avatar`. */
    async profiles(): Promise<DashboardProfile[]> {
      const body = await json<{ profiles?: DashboardProfile[] }>('/api/profiles', { method: 'GET' });
      return Array.isArray(body.profiles) ? body.profiles : [];
    },

    /** GET /api/profiles/sessions — every profile's sessions in one call, with `profile_totals`. */
    rail(profile = 'all', query: Record<string, string | number | undefined> = {}): Promise<RailResponse> {
      return json<RailResponse>('/api/profiles/sessions', { method: 'GET' }, {
        profile: profile && profile !== 'all' ? profile : undefined,
        limit: query.limit ?? 100,
        offset: query.offset ?? 0,
        order: query.order ?? 'recent',
      });
    },

    /** 0.45.0 — GET /api/cron/jobs — the Routines panel. Raw jobs list (tolerant reader). */
    cronJobs(profile = 'all'): Promise<{ jobs?: unknown; errors?: unknown }> {
      return json<{ jobs?: unknown; errors?: unknown }>('/api/cron/jobs', { method: 'GET' }, { profile });
    },

    /** GET /api/profiles/sessions/sidebar — the batched recents/cron/messaging slices. */
    sidebar(profile = 'all', query: Record<string, string | number | undefined> = {}): Promise<SidebarResponse> {
      return json<SidebarResponse>('/api/profiles/sessions/sidebar', { method: 'GET' }, {
        recents_profile: profile || 'all',
        recents_limit: query.recentsLimit ?? 50,
        cron_limit: query.cronLimit ?? 20,
        messaging_limit: query.messagingLimit ?? 20,
      });
    },

    /**
     * GET /api/plugins/messenger/search — message-BODY full-text search.
     *
     * Measured on the live box (2026-10-11, `logs/roster-2026-10-11.txt`):
     *   `?q=plugin&profile=all`  → **404** `{"detail":"Profile 'all' does not exist."}`
     *   `?q=plugin&profile=cora` → 200 `{profile, query, results:[{session_id, role, snippet}]}`
     *   `?q=plugin`              → 200, the whole box
     *
     * So `profile` is left OUT for a cross-profile search (one request per settled query), and
     * named only when a single profile is wanted.
     */
    async searchMessages(query: string, profile = '', limit = 40): Promise<{ session_id: string; role?: string; snippet: string }[]> {
      const body = await json<{ results?: { session_id?: string; role?: string; snippet?: string }[] }>(
        '/api/plugins/messenger/search',
        { method: 'GET' },
        // An OMITTED profile serves the whole box; `all` is NOT a profile name and answers 404
        // (measured 2026-10-11). An empty string is dropped from the query by `json()`.
        { q: query, profile: profile || undefined, limit },
      );
      const rows = Array.isArray(body.results) ? body.results : [];
      return rows
        .map((row) => ({
          session_id: String(row.session_id ?? ''),
          role: row.role,
          snippet: String(row.snippet ?? ''),
        }))
        .filter((row) => row.session_id);
    },

    /** GET /api/sessions — one profile's sessions (order=recent follows the compression chain). */
    listSessions(profile = '', limit = 50, offset = 0): Promise<DashboardSessionsResponse> {
      return json<DashboardSessionsResponse>('/api/sessions', { method: 'GET' }, {
        limit,
        offset,
        order: 'recent',
        profile: profile && profile !== 'default' ? profile : undefined,
      });
    },

    /** GET /api/sessions/{id} — authoritative once loaded; how a rename lands while open (F4). */
    session(sessionId: string, profile = ''): Promise<DashboardSession> {
      return json<DashboardSession>(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'GET' }, {
        profile: profile && profile !== 'default' ? profile : undefined,
      });
    },

    /** GET /api/sessions/{id}/messages — note the key is `messages`, not the api_server's `data`. */
    messages(sessionId: string, profile = '', limit = 200): Promise<DashboardMessagesResponse> {
      return json<DashboardMessagesResponse>(
        `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
        { method: 'GET' },
        {
          limit,
          offset: 0,
          order: 'latest',
          profile: profile && profile !== 'default' ? profile : undefined,
        },
      );
    },

    /** 0.41.0 — a host file as a data URL (`GET /api/files/read`): the `::preview` widget's HTML. */
    fileDataUrl(path: string, profile = ''): Promise<{ data_url?: string; mime_type?: string; name?: string; size?: number }> {
      return json(
        '/api/files/read',
        { method: 'GET' },
        { path, ...(profile && profile !== 'default' ? { profile } : {}) },
      );
    },

    /** PATCH /api/sessions/{id} — title and/or flags; returns the stored title. */
    rename(sessionId: string, title: string, profile = ''): Promise<{ ok: boolean; title: string }> {
      return json<{ ok: boolean; title: string }>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, ...(profile && profile !== 'default' ? { profile } : {}) }) },
      );
    },

    /** PATCH flags: pinned / archived / hidden / unread (unread=false marks read up to now). */
    patchFlags(
      sessionId: string,
      patch: { pinned?: boolean; archived?: boolean; hidden?: boolean; unread?: boolean },
      profile = '',
    ): Promise<Record<string, unknown>> {
      return json<Record<string, unknown>>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...patch, ...(profile && profile !== 'default' ? { profile } : {}) }),
        },
      );
    },

    /**
     * DELETE /api/sessions/{id} — the one irreversible verb in the roster.
     *
     * Read from `web_routers/sessions.py:792`: an already-absent session answers
     * `{ok: true, already_absent: true}` (idempotent on purpose, so a retry after a transient empty
     * does not resurrect a ghost row), and an active write guard answers 409.
     */
    deleteSession(sessionId: string, profile = ''): Promise<{ ok?: boolean; already_absent?: boolean }> {
      return json<{ ok?: boolean; already_absent?: boolean }>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' },
        { profile: profile && profile !== 'default' ? profile : undefined },
      );
    },

    // ── 0.9.0 Phase A: the state surface (`/api/plugins/personae-mobile-state`) ──
    // Its archive/delete verbs call the dashboard's OWN endpoint functions server-side, so the
    // profile scoping, the active-write 409 and the idempotent delete are the same ones the two
    // methods above reach — one behaviour, two doors. Reached through `json`, so the credential,
    // the route resolution and the error ladder are the client's, not a second copy's.

    /** `GET /health` — proves the plugin is mounted. Never throws: `false` is an answer. */
    async stateAvailable(): Promise<boolean> {
      try {
        const body = await json<{ ok?: boolean }>(`${STATE_PREFIX}/health`, { method: 'GET' });
        return body?.ok === true;
      } catch {
        return false;
      }
    },

    /** Archive one session. A pinned session is refused `409` with `code: 'pinned'`. */
    stateArchive(sessionId: string, profile = ''): Promise<Record<string, unknown>> {
      return json<Record<string, unknown>>(
        `${STATE_PREFIX}/sessions/${encodeURIComponent(sessionId)}/archive`,
        { method: 'POST' },
        { profile: profile && profile !== 'default' ? profile : undefined },
      );
    },

    /** Delete one session — the same irreversible verb as `deleteSession`, via the state surface. */
    stateDelete(sessionId: string, profile = ''): Promise<Record<string, unknown>> {
      return json<Record<string, unknown>>(
        `${STATE_PREFIX}/sessions/${encodeURIComponent(sessionId)}/delete`,
        { method: 'POST' },
        { profile: profile && profile !== 'default' ? profile : undefined },
      );
    },

    /** The portable-preference document (Phase I reads it). */
    statePreferences(profile = ''): Promise<PreferenceDocument> {
      return json<PreferenceDocument>(
        `${STATE_PREFIX}/preferences`,
        { method: 'GET' },
        { profile: profile && profile !== 'default' ? profile : undefined },
      );
    },

    /** Merge a patch. `revision` is the one this client last saw; a stale one is never a clobber. */
    statePutPreferences(
      patch: { revision?: number; preferences: Record<string, unknown> },
      profile = '',
    ): Promise<PreferenceDocument> {
      return json<PreferenceDocument>(
        `${STATE_PREFIX}/preferences`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) },
        { profile: profile && profile !== 'default' ? profile : undefined },
      );
    },

    /** What syncs and what never does — published by the server so no client guesses at it. */
    statePreferenceKeys(): Promise<{ portable: string[]; device_local: Record<string, string> }> {
      return json<{ portable: string[]; device_local: Record<string, string> }>(
        `${STATE_PREFIX}/preferences/keys`,
        { method: 'GET' },
      );
    },

    /**
     * profiles.get_asset (RPC) — the avatar as a data URL (never a new route). `found:false` is a
     * normal answer, not an error, so the caller falls back to the monogram (F1).
     */
    async asset(socket: DashboardSocket, profile: string): Promise<string | null> {
      // The RPC resolves the profile from `name` (methods_profiles.py:71-83), not `profile`:
      // measured against the live dashboard — `{asset, profile}` answers 4063 "name required".
      const result = await socket.rpc<{ found?: boolean; data?: string }>('profiles.get_asset', {
        asset: 'avatar',
        name: profile,
      });
      if (!result.found || typeof result.data !== 'string' || !result.data) return null;
      return result.data;
    },

    /**
     * GET /api/plugins/personae-mobile-auth/tailscale/peers — the host's tailnet peers, for the
     * "Choose device" picker (0.7.0). Readable by a paired device, which is what the phone is.
     * The body is parsed by `src/logic/peers.ts`; this leg only carries it.
     */
    async tailscalePeers(): Promise<unknown> {
      return json<Record<string, unknown>>('/api/plugins/personae-mobile-auth/tailscale/peers', { method: 'GET' });
    },

    /**
     * POST /api/profiles — create a profile (0.7.0's "New profile").
     *
     * Body is the dashboard's `ProfileCreate` (web_models.py:429). `clone_from: ''` + `clone_from_default`
     * is the honest "a fresh named profile": the dashboard clones `default`'s CONFIG when asked, and
     * seeds the bundled skills itself. The response is the handler's own
     * `{ok, name, path, model_set, model_error, …}`; a refusal (401/403/400) comes back through the
     * shared error ladder, so the caller can show the real reason rather than guessing.
     */
    createProfile(input: { name: string; description?: string; cloneFromDefault?: boolean }): Promise<ProfileCreateResult> {
      return json<ProfileCreateResult>('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          description: input.description ?? '',
          clone_from_default: input.cloneFromDefault ?? true,
        }),
      });
    },

    connect,
  };
}

export type DashboardClient = ReturnType<typeof createDashboardClient>;
