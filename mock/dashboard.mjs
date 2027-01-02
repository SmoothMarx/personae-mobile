/**
 * Local mock of the Hermes **dashboard** (the surface the app targets from 0.4.0 on).
 *
 * Purpose: exercise the dashboard client — REST + `/api/ws` — end to end OFFLINE, so every later
 * phase (avatars, live tool activity, the top-bar title) is testable without the live box. It is
 * never evidence about the running dashboard; `PROGRESS.md` says what was measured against the
 * real one instead.
 *
 * Shapes copied from the serving code:
 *   GET  /api/profiles                  web_routers/profiles.py:798  -> {profiles:[row]}
 *                                       row carries `has_avatar` (methods_profiles.py:277)
 *   GET  /api/profiles/sessions         web_routers/profiles.py:452  -> {sessions,total,profile_totals,…}
 *   GET  /api/profiles/sessions/sidebar web_routers/profiles.py:510  -> {recents,cron,messaging,usage}
 *   GET  /api/sessions                  web_routers/sessions.py:177  -> {sessions,total,limit,offset}
 *   GET  /api/sessions/{id}             web_routers/sessions.py:524
 *   GET  /api/sessions/{id}/messages    web_routers/sessions.py:685  -> {messages:[…],pagination}
 *   PATCH /api/sessions/{id}            web_routers/sessions.py:849  -> {ok,title}
 *   POST /api/auth/ws-ticket            dashboard_auth/routes.py:485 -> {ticket,ttl_seconds}
 *   /api/ws                             tui_gateway/ws.py — newline-delimited JSON-RPC,
 *                                       `gateway.ready` right after accept,
 *                                       `profiles.get_asset` (methods_profiles.py:446),
 *                                       `prompt.submit` (methods_prompt.py:657), events
 *                                       `message.delta` / `tool.start` / `tool.complete`
 *                                       (agent_callbacks.py:62-91).
 *
 * Fail-closed auth, like the real gate: no bearer -> 401 `{"error":"unauthenticated",
 * "detail":"Unauthorized","reason":"no_cookie","login_url":"/login"}`; a registered token route
 * (the sidebar) answers the seam's own body (no `reason`/`login_url`) — same distinction
 * `logs/p0.1-spike.txt` measured on the live dashboard.
 *
 * Run standalone:  node mock/dashboard.mjs      (port 8792, bearer "test-bearer-…")
 */

import crypto from 'node:crypto';
import http from 'node:http';

const DEFAULTS = {
  port: 8792,
  bearer: 'test-bearer-0123456789abcdef0123456789abcdef',
  ticketTtlSeconds: 30,
  /** Paths registered with `register_token_route` in the real plugin — bearer-only, seam body. */
  tokenRoutes: ['/api/profiles/sessions/sidebar'],
  /** Make `/api/profiles` answer 500, so the "no fabricated contact" rule can be pinned (F7). */
  failProfiles: false,
  /**
   * Message bodies the FTS route can find: `{needle: [{session_id, profile, role, snippet}]}`.
   * Keyed by a lower-cased substring; empty by default so a query with no fixture answers `[]`.
   */
  bodies: null,
  /** GET …/personae-mobile-auth/tailscale/peers — 0.7.0's device picker source. */
  peers: null,
  /** Make the peers route answer the `{available:false, reason}` shape instead. */
  peersUnavailable: false,
  /** POST /api/profiles: any non-200 simulates the refusal the app must render honestly. */
  profileCreateStatus: 200,
  /**
   * 0.9.0 Phase A — is the `personae-mobile-state` plugin mounted on this host? `false` makes every
   * one of its routes answer 404, which is what an older server (or the legacy `:9222` surface)
   * does, and is the case the app's fallback must survive.
   */
  statePlugin: true,
  /** The portable-preference document the state plugin serves. */
  statePreferences: {},
  /**
   * 0.11.0 R5/R6/R7 — the live-turn RPCs. Each is answered ONLY when the option is supplied, so the
   * default mock behaves exactly as it did before (an unknown method still gets `-32601`).
   */
  slashItems: null,
  slashExec: null,
  activateRefusal: null,
  replayEpoch: '',
  eventsSince: null,
  resumeWorks: true,
  /**
   * 0.13.0 W2 — the ATTACH path's cold-session condition. `file.attach` refuses the first
   * `coldAttachFailures` attempts with the gateway's in-memory-map answer (code 4001, message
   * `session not found`), and answers normally after that. `1` is the condition the user's phone hits
   * (a gateway whose session map no longer holds the thread); a large number proves the STOP.
   */
  coldAttachFailures: 0,
  /**
   * 0.13.0 W2 — a refusal that is NOT a cold session (e.g. the staging rejection's
   * `4017 invalid data_url payload`). It must never be retried: one attempt, zero resumes.
   */
  attachRefusal: null,
  /**
   * 0.14.0 W1 — `_sess_nowait` (`tui_gateway/server.py:1228-1244`): every session-scoped RPC resolves
   * out of an IN-MEMORY map, and a miss is `4001 session not found`. `coldSessions` names the ids the
   * gateway does NOT hold resident — a detached/reaped runtime. It is a LIST so a test can decide which
   * session is cold; the default (empty) means every fixture id is resident, exactly as before.
   */
  coldSessions: [],
  /**
   * 0.14.0 W1 — `session.resume` MINTS A NEW runtime id (`methods_session.py:894-905` answers
   * `session_id` = the new sid, `resumed`/`session_key` = the stored key; `ctx.mint()` at `:970` cold,
   * `:947` deferred, `:990` eager). Opt-in, because it CHANGES the identity of the session mid-test —
   * a scenario flag, not a default: with it on, every later RPC for that session must name the lease.
   */
  resumeMint: false,
  /**
   * 0.14.0 W1 — the retry on the returned lease STILL answers `4001`. That is a different bug (a resume
   * that does not make the session resident); the mock models it so the check can prove the app STOPS
   * after one resume + one retry and reports it, rather than working around it.
   */
  coldAfterResume: false,
  /**
   * 0.14.0 W1 — a `prompt.submit` refusal that is NOT a cold session (the `4007`/`4009` shapes). It
   * must never be retried: one attempt, zero resumes.
   */
  submitRefusal: null,
  /**
   * 0.14.1 W1 — the echo override. By DEFAULT `session.create` answers the profile it was asked for
   * (`params.profile || 'default'`), exactly as `_response_profile_name` does for a real profile
   * (`tui_gateway/server.py:545-553`). Setting this to a name makes the reply claim THAT profile
   * whatever was asked — the misfiling shape (the session was built somewhere else than requested),
   * which is the one case the app must surface instead of swallowing.
   */
  createProfileEcho: null,
  /**
   * 0.16.0 W1 — the server→client request surface.
   *
   * `serverRequests: false` models a gateway whose transport never advertises the capability: any
   * request pushed is still DELIVERED by this mock (the client side is what is under test), it is
   * simply not conditional on the advertisement. The suite proves the advertisement separately.
   */
  serverRequests: true,
  /** Requests already open when a session is activated/resumed: `open_requests` on that answer. */
  openRequests: [],
  /**
   * 0.16.0 W1 — does `session.activate` replay them too? True is the real wire (`open_requests` rides
   * activate AND resume). A check that must prove the RESUME door specifically turns this off, so the
   * only path left is the resume's own replay.
   */
  openRequestsOnActivate: true,
  /** 0.16.0 W2 — `subagent.list` rows per session id (`{session_id: [snapshot]}`). */
  subagents: null,
  /** 0.16.0 W2 — `subagent.tail` answers per child id. */
  tails: null,
  /** 0.16.0 W4 — `model.options`. */
  modelOptions: null,
  /** 0.16.0 W4 — `config.get` answers per key, and the last `config.set` per key. */
  config: null,
};

/** 0.9.0 G — every `image.attach_bytes` the app sent (bytes counted, never the payload). */
const attachCalls = [];

const AVATAR_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

export function profileFixture(name, overrides = {}) {
  return {
    name,
    label: name === 'default' ? 'Principal' : name,
    path: `/home/mock/.hermes${name === 'default' ? '' : `/profiles/${name}`}`,
    is_default: name === 'default',
    model: 'mock-model-a',
    provider: 'mock',
    has_env: true,
    has_avatar: false,
    skill_count: 3,
    gateway_running: true,
    description: `Perfil ${name}`,
    ...overrides,
  };
}

export function sessionFixture(id, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id,
    title: `Sessão ${id}`,
    preview: 'Olá, tudo bem?',
    profile: 'default',
    is_default_profile: true,
    model: 'mock-model-a',
    source: 'dashboard',
    started_at: now - 3600,
    last_active: now - 600,
    message_count: 4,
    tool_call_count: 2,
    input_tokens: 100,
    output_tokens: 50,
    pinned: false,
    archived: false,
    hidden: false,
    is_active: false,
    last_read_at: now - 900,
    parent_session_id: null,
    ...overrides,
  };
}

function messageFixture(id, role, content, offsetSeconds, overrides = {}) {
  return {
    id,
    session_id: 'sess-1',
    role,
    content,
    timestamp: Math.floor(Date.now() / 1000) - offsetSeconds,
    display_kind: null,
    ...overrides,
  };
}

function unauthenticatedBody(tokenRoute) {
  return tokenRoute
    ? { error: 'unauthenticated', detail: 'Unauthorized' }
    : { error: 'unauthenticated', detail: 'Unauthorized', reason: 'no_cookie', login_url: '/login' };
}

/** SHA-1 of the client key, per RFC 6455 — the mock is a real WebSocket server, no dependencies. */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(secWebSocketKey) {
  return crypto.createHash('sha1').update(secWebSocketKey + WS_GUID).digest('base64');
}

function encodeFrame(payload, opcode = 0x1) {
  const data = Buffer.from(payload, 'utf8');
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | opcode; // FIN + opcode
  return Buffer.concat([header, data]);
}

/** Decode one client frame (masked, per spec). Returns {opcode, payload} or null when incomplete. */
function decodeFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < offset + 2) return null;
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null;
    length = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }
  let mask = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    mask = buffer.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buffer.length < offset + length) return null;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (mask) {
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
  }
  return { opcode, payload: payload.toString('utf8'), consumed: offset + length };
}

/**
 * 0.14.0 W1 — the RPCs the gateway resolves out of its in-memory session map (`_sess_nowait`,
 * `tui_gateway/server.py:1228-1244`). Every one of them answers `4001 session not found` for an id the
 * map does not hold. `session.resume` is deliberately absent: it is the cure, not a victim.
 */
const SESSION_SCOPED_RPCS = [
  'prompt.submit',
  'session.activate',
  'file.attach',
  'image.attach_bytes',
  'session.events.since',
  'session.interrupt',
];

export function createMockDashboard(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const profiles = options.profiles ?? [
    profileFixture('default', { has_avatar: true }),
    profileFixture('beta', { has_avatar: false }),
  ];
  const sessions = options.sessions ?? [
    sessionFixture('sess-1'),
    sessionFixture('sess-2', { title: 'Outra conversa', profile: 'beta', is_default_profile: false, last_active: Math.floor(Date.now() / 1000) - 86400 }),
  ];
  const calls = [];
  /**
   * 0.11.0 R5/R6/R7 — every WS RPC the client made, `{method, params}`, so a test can prove WHICH call
   * was made and with WHAT — including the calls that must never happen (`chatStream` for a command).
   */
  const rpcCalls = [];
  /** How many WebSocket upgrades were accepted. Proves "one socket per mounted thread screen". */
  let wsConnections = 0;
  /** Every FTS call, so a test can prove search is one batch per settled query, not per keystroke. */
  const searchCalls = [];
  /** Names POSTed to /api/profiles, so a test can prove what was asked for. */
  const createdProfiles = [];
  const tickets = new Map();
  const sockets = new Set();
  let seq = 0;
  /** 0.13.0 W3 — how many sessions the socket-mint handed out (the draft registry's own witness). */
  let mintedSessions = 0;
  /**
   * 0.14.2 W1 — every socket-mint's TWO ids, and whether its row exists yet.
   *
   * The real `session.create` answers `session_id` (runtime) AND `stored_session_id` (the key every
   * REST route resolves), and deliberately persists NO row until the first prompt
   * (`methods_session.py:445-451`: "No DB row here (drafts left 'Untitled' litter)"). The mock answered
   * only the runtime id, which is why the app could open a new chat on an id the REST layer can never
   * resolve and no check could see it: the mock had no stored id to be wrong about.
   */
  const mintedRows = new Map(); // stored key -> { runtime, persisted }
  /**
   * 0.16.0 W1 — the server→client request ledger.
   *
   * `capabilityCalls` records `client.capabilities` frames WITH the connection they arrived on, so a
   * check can prove "once per connection" rather than "once in total". `requestMethods` maps each
   * `srq-…` id this mock minted to its method, which is what lets a response frame be attributed to a
   * clarify or an approval in `approvalAnswers`.
   */
  const capabilityCalls = [];
  const responses = [];
  const clarifyLocks = [];
  const approvalAnswers = [];
  const requestMethods = new Map();
  let requestSeq = 0;
  let connectionSeq = 0;
  const connectionIds = new WeakMap();
  /** 0.14.0 W1 — how many runtime leases `session.resume` has minted. */
  let resumeSeq = 0;
  const events = []; // what the fake dispatch emitted, for assertions
  /** The port actually bound; `config.port === 0` means the OS picks a free one. */
  let boundPort = config.port;

  const emit = (socket, type, payload, sessionId) => {
    seq += 1;
    const frame = { jsonrpc: '2.0', method: 'event', params: { type, payload, session_id: sessionId, seq } };
    events.push({ type, payload, session_id: sessionId, seq });
    if (socket && !socket.destroyed) socket.write(encodeFrame(`${JSON.stringify(frame)}\n`));
  };

  const messagesFor = (sessionId) => [
    messageFixture('m1', 'user', 'Olá', 120),
    messageFixture('m2', 'assistant', 'Olá! Como posso ajudar?', 110, { reasoning: 'O utilizador cumprimenta.' }),
    messageFixture('m3', 'assistant', '', 105, {
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }],
    }),
    messageFixture('m4', 'tool', 'conteúdo do ficheiro', 104, { tool_call_id: 'call_1', tool_name: 'read_file' }),
    messageFixture('m5', 'assistant', '', 103, { tool_calls: [{ id: 'call_2', function: { name: 'shell', arguments: '{"cmd":"ls"}' } }] }),
    messageFixture('m6', 'tool', 'ok', 102, { tool_call_id: 'call_2', tool_name: 'shell', display_kind: 'hidden' }),
    messageFixture('m7', 'assistant', 'São 14 horas.', 100),
    // orphan tool result: no matching call id anywhere in the page
    messageFixture('m8', 'tool', 'resultado órfão', 99, { tool_call_id: 'call_missing', tool_name: 'orphan_tool' }),
    { ...messageFixture('m9', 'assistant', 'ruído de scaffolding', 98), display_kind: 'hidden' },
  ].map((message) => ({ ...message, session_id: sessionId }));

  const handleRpc = (socket, frame) => {
    const id = frame?.id ?? null;
    const method = String(frame?.method ?? '');
    const params = frame?.params && typeof frame.params === 'object' ? frame.params : {};
    /**
     * 0.16.0 W1 — a RESPONSE frame: `id` + `result`/`error` and NO `method`
     * (`server_requests.py:371-377`). It is not a call, so it must not be answered; it is the answer.
     */
    if (frame && typeof frame === 'object' && frame.method === undefined && 'id' in frame && ('result' in frame || 'error' in frame)) {
      const answeredMethod = requestMethods.get(String(frame.id)) ?? '';
      responses.push({ id: String(frame.id), method: answeredMethod, result: frame.result ?? null, error: frame.error ?? null });
      if (answeredMethod === 'approval') {
        approvalAnswers.push({ id: String(frame.id), result: frame.result ?? null });
      }
      requestMethods.delete(String(frame.id));
      return;
    }
    calls.push({ kind: 'rpc', method, params });
    // 0.11.0 R5/R6/R7 — the same records, reachable as `dashboard.rpcCalls`.
    rpcCalls.push({ method, params });
    /**
     * 0.16.0 W1 — `client.capabilities` (`methods_voice.py:443-450`). The advertisement is recorded
     * per CONNECTION (a WeakMap keyed by the accepted socket), because "sent once per connection" is
     * the contract — a client that sent it twice on one socket would still pass a naive count.
     */
    if (method === 'client.capabilities') {
      if (!connectionIds.has(socket)) {
        connectionSeq += 1;
        connectionIds.set(socket, connectionSeq);
      }
      capabilityCalls.push({
        connection: connectionIds.get(socket),
        advertised: params.server_requests === true,
        serverRequests: config.serverRequests,
      });
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              server_requests: config.serverRequests ? ['approval', 'clarify', 'secret', 'setup_choose', 'sudo'] : [],
              declines_not_shown: true,
            },
          })}\n`,
        ),
      );
      return;
    }
    /** 0.16.0 W1 — `clarify.lock` (`methods_prompt.py:1195-1220`): answer one question. */
    if (method === 'clarify.lock') {
      const requestId = String(params.request_id ?? '');
      const questionId = String(params.question_id ?? '');
      clarifyLocks.push({ request_id: requestId, question_id: questionId, answer: params.answer ?? null });
      const locked = config.openRequests.find((entry) => entry.id === requestId);
      if (!locked) {
        socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { status: 'expired' } })}\n`));
        return;
      }
      const qids = (locked.params?.questions ?? []).map((question) => question.qid);
      const answered = new Set(clarifyLocks.filter((lock) => lock.request_id === requestId).map((lock) => lock.question_id));
      const remaining = qids.filter((qid) => !answered.has(qid));
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { status: 'ok', remaining } })}\n`));
      return;
    }
    /** 0.16.0 W1 — `approval.respond` (`contracts/prompt_voice.py:320-330`). */
    if (method === 'approval.respond') {
      approvalAnswers.push({ rpc: true, request_id: String(params.request_id ?? ''), choice: String(params.choice ?? '') });
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { resolved: 1 } })}\n`));
      return;
    }
    /** 0.16.0 W2 — `subagent.*`. `last_tool` is the last STARTED tool, exactly as the real wire. */
    if (method === 'subagent.list') {
      const sessionId = String(params.session_id ?? '');
      const rows = (config.subagents?.[sessionId] ?? []);
      socket.write(
        encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { subagents: rows, delegations: [] } })}\n`),
      );
      return;
    }
    if (method === 'subagent.tail') {
      const childId = String(params.subagent_id ?? '');
      const tail = config.tails?.[childId] ?? { available: false, text: '', truncated: false };
      socket.write(
        encodeFrame(
          `${JSON.stringify({ jsonrpc: '2.0', id, result: { subagent_id: childId, available: tail.available === true, text: String(tail.text ?? ''), truncated: tail.truncated === true } })}\n`,
        ),
      );
      return;
    }
    if (method === 'subagent.steer') {
      socket.write(
        encodeFrame(
          `${JSON.stringify({ jsonrpc: '2.0', id, result: { status: 'queued', subagent_id: String(params.subagent_id ?? ''), text: String(params.text ?? '') } })}\n`,
        ),
      );
      return;
    }
    if (method === 'subagent.interrupt') {
      socket.write(
        encodeFrame(
          `${JSON.stringify({ jsonrpc: '2.0', id, result: { found: true, subagent_id: String(params.subagent_id ?? '') } })}\n`,
        ),
      );
      return;
    }
    /** 0.16.0 W4 — `model.options` / `config.get` / `config.set`. */
    if (method === 'model.options') {
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: config.modelOptions ?? { providers: [], model: '', provider: '' } })}\n`));
      return;
    }
    if (method === 'config.get') {
      const key = String(params.key ?? '');
      const value = config.config?.[key];
      if (value === undefined) {
        socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: 4002, message: `unknown config key: ${key}` } })}\n`));
        return;
      }
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: value })}\n`));
      return;
    }
    if (method === 'config.set') {
      const key = String(params.key ?? '');
      // The server answers `{key, value}`; the mock echoes what it stored, which is what the app must
      // render instead of its own optimistic guess.
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { key, value: params.value ?? '' } })}\n`));
      return;
    }
    /**
     * 0.14.0 W1 — the REGISTRY gate, before every handler: `_sess_nowait` resolves a session-scoped RPC
     * out of the in-memory map and a miss is `4001 session not found`. `session.resume` is deliberately
     * NOT in this list — it is the one thing that can mint a resident session.
     */
    if (SESSION_SCOPED_RPCS.includes(method) && config.coldSessions.includes(String(params.session_id ?? ''))) {
      socket.write(
        encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: 4001, message: 'session not found' } })}\n`),
      );
      return;
    }
    if (method === 'profiles.get_asset') {
      // The live RPC reads `name` (methods_profiles.py:71); accept `profile` too so a caller
      // written against the plan's prose still works.
      const name = String(params.name ?? params.profile ?? '');
      const found = profiles.some((p) => p.name === name && p.has_avatar);
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: found
              ? { found: true, mime: 'image/png', size: 70, data: `data:image/png;base64,${AVATAR_PNG_BASE64}` }
              : { found: false },
          })}\n`,
        ),
      );
      return;
    }
    if (method === 'prompt.submit') {
      const sessionId = String(params.session_id ?? '');
      // 0.14.2 W1 — the first prompt is what writes the stored row; the key stops 404-ing from here.
      for (const row of mintedRows.values()) {
        if (row.runtime === sessionId) row.persisted = true;
      }
      if (config.submitRefusal) {
        socket.write(
          encodeFrame(
            `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: config.submitRefusal.code, message: config.submitRefusal.message } })}\n`,
          ),
        );
        return;
      }
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { ok: true, session_id: sessionId } })}\n`));
      emit(socket, 'message.start', { message_id: 'live_1', role: 'assistant' }, sessionId);
      emit(socket, 'tool.start', { tool_call_id: 'live_t1', name: 'read_file', arguments: '{"path":"a.txt"}' }, sessionId);
      emit(socket, 'tool.complete', { tool_call_id: 'live_t1', name: 'read_file', ok: true, result: 'linha 1' }, sessionId);
      emit(socket, 'message.delta', { text: 'Pronto: ' }, sessionId);
      emit(socket, 'message.delta', { text: 'feito.' }, sessionId);
      emit(socket, 'message.complete', { text: 'Pronto: feito.', status: 'ok' }, sessionId);
      return;
    }
    /**
     * 0.9.0 G — `image.attach_bytes` (`tui_gateway/methods_prompt.py:849`): a remote client sends
     * base64, the gateway writes it into the session's own images dir and queues it for the next
     * submit. The mock records every call so a test can prove the phone SENT the bytes.
     */
    if (method === 'image.attach_bytes') {
      const sessionId = String(params.session_id || '');
      const reply = (payload) => socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, ...payload })}\n`));
      if (!sessionId) {
        reply({ error: { code: 4001, message: 'session required' } });
        return;
      }
      const raw = String(params.content_base64 || '');
      if (!raw) {
        reply({ error: { code: 4015, message: 'content_base64 required' } });
        return;
      }
      const bytes = Buffer.from(raw, 'base64').length;
      if (!bytes) {
        reply({ error: { code: 4017, message: 'image is empty' } });
        return;
      }
      attachCalls.push({ session_id: sessionId, filename: String(params.filename || ''), bytes });
      const name = `upload_${attachCalls.length}.png`;
      reply({
        result: {
          attached: true,
          path: `/home/mock/.hermes/images/${name}`,
          count: attachCalls.length,
          bytes,
          text: `[User attached image: ${name}]`,
        },
      });
      return;
    }

    if (method === 'session.interrupt') {
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { ok: true, interrupted: true } })}\n`));
      return;
    }

    /**
     * 0.13.0 W3 — `session.create`: the dashboard mints sessions over the socket, and this is the id
     * the app must remember as a DRAFT until the gateway can answer for it. Answered here so the draft
     * registry can be driven from a REAL mint rather than a hand-written id.
     *
     * 0.14.1 W1 — the reply used to ignore `params` entirely apart from `title`, which is exactly why
     * 47 mis-filed sessions were invisible to this suite: no check could see the profile leave, and
     * none could see it fail to leave. The handler now models the real contract on both sides —
     * every `session.create`'s params are recorded (`rpcCalls`, above), and the reply names the profile
     * the session was built under, `profile_name`, the way `_response_profile_name` does
     * (`tui_gateway/server.py:545-553`: the requested real profile, else the launch one).
     */
    if (method === 'session.create') {
      mintedSessions += 1;
      const newSessionId = `sess-new-${mintedSessions}`;
      // The stored key looks like the real one (`YYYYMMDD_HHMMSS_xxxxxx`); deterministic here so a
      // check can name it. `persisted: false` is the real gateway's lazy row.
      const storedSessionId = `20260101_0000${String(mintedSessions).padStart(2, '0')}_mint${mintedSessions}`;
      mintedRows.set(storedSessionId, { runtime: newSessionId, persisted: false });
      const builtUnder = config.createProfileEcho ?? String(params.profile || 'default');
      socket.write(
        encodeFrame(
          `${JSON.stringify({ jsonrpc: '2.0', id, result: { session_id: newSessionId, stored_session_id: storedSessionId, title: String(params.title || ''), profile_name: builtUnder } })}\n`,
        ),
      );
      return;
    }

    /**
     * 0.13.0 W2 — `file.attach` (`tui_gateway/methods_prompt.py:938`): stages ANY media type into the
     * session workspace and returns the `@file:` ref the agent reads. This is the RPC a voice note
     * rides. It is answered here for the first time so the 0.13.0 attach liveness rule can be driven
     * end to end; the two refusal shapes below are the two the app must treat DIFFERENTLY — the
     * cold-session answer (resume once, retry once) and any other refusal (never retried).
     */
    if (method === 'file.attach') {
      const sessionId = String(params.session_id || '');
      const reply = (payload) => socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, ...payload })}\n`));
      // `rpcCalls` is per-instance, so this count is "attempts on THIS mock", not a global tally.
      const attempts = rpcCalls.filter((call) => call.method === 'file.attach').length;
      if (config.attachRefusal) {
        reply({ error: { code: config.attachRefusal.code, message: config.attachRefusal.message } });
        return;
      }
      if (config.coldAttachFailures && attempts <= config.coldAttachFailures) {
        // `_sess_nowait`: `s = _sessions.get(sid)` missed — the in-memory map, not the database.
        reply({ error: { code: 4001, message: 'session not found' } });
        return;
      }
      const name = String(params.name || `attachment_${attempts}.bin`);
      reply({
        result: {
          uploaded: true,
          path: `/home/mock/.hermes/attachments/${name}`,
          ref_text: `@file:/home/mock/.hermes/attachments/${name}`,
        },
      });
      return;
    }

    // ── 0.11.0 R5: the completer. The server's own gate is mirrored: nothing is offered for a text
    //    that does not start with `/`, and `replace_from` is computed from the END of the string.
    if (method === 'complete.slash' && config.slashItems) {
      const text = String(params.text ?? '');
      if (!text.startsWith('/')) {
        socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { items: [] } })}\n`));
        return;
      }
      const items = (config.slashItems ?? []).filter((item) => String(item.text ?? '').startsWith(text.split(' ')[0]));
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: { items, replace_from: text.includes(' ') ? text.lastIndexOf(' ') + 1 : 1 },
          })}\n`,
        ),
      );
      return;
    }

    // ── 0.11.0 R6: the dispatching RPCs. `slashExec` is a script the test writes, so a 4018 refusal
    //    and a successful dispatch are both reachable.
    if (method === 'slash.exec' && config.slashExec) {
      const script = config.slashExec;
      if (script.refuse4018) {
        socket.write(
          encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: 4018, message: 'skill command: use command.dispatch' } })}\n`),
        );
        return;
      }
      if (script.error) {
        socket.write(
          encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: script.error.code ?? 5030, message: script.error.message ?? 'boom' } })}\n`),
        );
        return;
      }
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { output: script.output ?? '(no output)' } })}\n`));
      return;
    }
    if (method === 'command.dispatch' && config.slashExec) {
      const script = config.slashExec.dispatch ?? {};
      socket.write(
        encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, result: { output: script.output ?? '(dispatched)' } })}\n`),
      );
      return;
    }

    // ── 0.11.0 R7: attach, resume and the replay ring.
    if (method === 'session.activate' && config.replayEpoch !== null) {
      if (config.activateRefusal) {
        socket.write(
          encodeFrame(
            `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: config.activateRefusal, message: `refused ${config.activateRefusal}` } })}\n`,
          ),
        );
        return;
      }
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              session_id: params.session_id,
              messages: [],
              // 0.16.0 W1 — the replay door (`server_requests.py:15-16`).
              open_requests: config.openRequestsOnActivate === false ? [] : (config.openRequests ?? []),
            },
          })}\n`,
        ),
      );
      return;
    }
    if (method === 'session.resume') {
      const stored = String(params.session_id || '');
      if (config.resumeWorks) {
        /**
         * 0.14.0 W1 — the resume MINTS: the answer's `session_id` is the NEW runtime id and the stored
         * key comes back as `resumed`/`session_key` (`methods_session.py:894-905`). The stored key is
         * SUPERSEDED, so on a minting resume it leaves the cold set — `coldAfterResume` keeps it cold,
         * which is how the retry-that-still-fails case is reachable.
         */
        const lease = config.resumeMint ? `${stored}-lease-${(resumeSeq += 1)}` : stored;
        if (config.resumeMint && !config.coldAfterResume) {
          config.coldSessions = config.coldSessions.filter((id) => id !== stored);
        }
        if (config.coldAfterResume) {
          // The different bug: the resume answered, and the session it minted is STILL not resident.
          config.coldSessions = [...config.coldSessions, lease];
        }
        socket.write(
          encodeFrame(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: { session_id: lease, resumed: stored, session_key: stored, messages: [], open_requests: config.openRequests ?? [] },
            })}\n`,
          ),
        );
        return;
      }
      socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: 4007, message: 'session no longer live' } })}\n`));
      return;
    }
    if (method === 'session.events.since' && config.eventsSince) {
      const answer = config.eventsSince;
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              events: answer.events ?? [],
              latest_seq: answer.latest_seq ?? seq,
              truncated: Boolean(answer.truncated),
              count: (answer.events ?? []).length,
              epoch: answer.epoch ?? config.replayEpoch ?? '',
              open_requests: [],
            },
          })}\n`,
        ),
      );
      return;
    }
    /**
     * 0.43.0 — session.mutate: answers the receipt; `config.mutateConflictOnce = {revision,
     * execution_generation}` refuses the FIRST call with the fresh fences (the retry probe).
     */
    if (method === 'session.mutate') {
      if (config.mutateConflictOnce && !config.__mutateRefused) {
        config.__mutateRefused = true;
        const fresh = config.mutateConflictOnce;
        socket.write(
          encodeFrame(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: {
                code: 409,
                message: 'revision_conflict',
                data: { reason: 'revision_conflict', revision: fresh.revision, execution_generation: fresh.execution_generation },
              },
            })}\n`,
          ),
        );
        return;
      }
      socket.write(
        encodeFrame(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: { session_id: params.session_id, operation: params.operation, revision: 1 },
          })}\n`,
        ),
      );
      return;
    }

    socket.write(
      encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method ${method}` } })}\n`),
    );
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid JSON' }));
          return;
        }
      }
      const url = new URL(req.url, `http://${req.headers.host}`);
      const path = url.pathname;
      calls.push({ kind: 'http', method: req.method, path, body, query: url.search });

      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      const ok = token === config.bearer;
      const isTokenRoute = config.tokenRoutes.includes(path);

      const json = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      // The auth gate runs before routing on the real server, and a registered token route is
      // served (or refused) by the token seam, which never consults a cookie.
      if (!ok) return json(401, unauthenticatedBody(isTokenRoute));

      const params = (key, fallback = undefined) => url.searchParams.get(key) ?? fallback;
      const limit = Number(params('limit', 50));
      const offset = Number(params('offset', 0));

      // ── 0.9.0 Phase A: the state plugin's routes ─────────────────────────────
      // The plugin's archive/delete call the dashboard's OWN endpoint functions server-side; here
      // they mutate the same `sessions` fixtures the PATCH/DELETE routes above do, so a test can
      // prove the state door and the core door reach the same state.
      const STATE = '/api/plugins/personae-mobile-state';
      if (path.startsWith(`${STATE}/`)) {
        if (!config.statePlugin) return json(404, { detail: 'Not Found' });
        if (path === `${STATE}/health` && req.method === 'GET') {
          return json(200, { ok: true, plugin: 'personae-mobile-state', verbs: ['archive', 'delete'], preferences: true });
        }
        if (path === `${STATE}/preferences/keys` && req.method === 'GET') {
          return json(200, {
            portable: ['display-order', 'notifications', 'session-types'],
            device_local: { 'api-key': 'a credential never leaves the device it was issued to' },
          });
        }
        if (path === `${STATE}/preferences` && req.method === 'GET') {
          return json(200, {
            version: 1,
            revision: config.stateRevision ?? 0,
            preferences: config.statePreferences ?? {},
            revs: config.stateRevs ?? {},
            updated_at: null,
          });
        }
        if (path === `${STATE}/preferences` && req.method === 'POST') {
          const patchBody = body && typeof body === 'object' ? body : {};
          const incoming = patchBody.preferences && typeof patchBody.preferences === 'object' ? patchBody.preferences : {};
          const deviceLocal = ['api-key', 'base-url', 'routes', 'pairing', 'device-id', 'push-token'];
          for (const key of Object.keys(incoming)) {
            if (deviceLocal.includes(key)) {
              const detail = `'${key}' is device-local and is never synced`;
              return json(400, { error: { message: detail, type: 'preference_error', code: 'bad_request' }, detail });
            }
          }
          config.statePreferences = { ...(config.statePreferences ?? {}), ...incoming };
          config.stateRevision = Number(config.stateRevision ?? 0) + 1;
          return json(200, {
            version: 1,
            revision: config.stateRevision,
            preferences: config.statePreferences,
            revs: {},
            updated_at: null,
          });
        }
        const archiveMatch = path.match(new RegExp(`^${STATE}/sessions/([^/]+)/archive$`));
        if (archiveMatch && req.method === 'POST') {
          const found = sessions.find((s) => s.id === archiveMatch[1]);
          if (!found) return json(404, { detail: `Session not found: ${archiveMatch[1]}` });
          if (found.pinned) {
            return json(409, {
              ok: false,
              error: { message: 'A pinned session is not archivable. Unpin it first.', type: 'session_flag_error', code: 'pinned' },
              detail: 'A pinned session is not archivable. Unpin it first.',
            });
          }
          found.archived = true;
          return json(200, { ok: true, action: 'archive', session_id: found.id, archived: true });
        }
        const deleteMatch = path.match(new RegExp(`^${STATE}/sessions/([^/]+)/delete$`));
        if (deleteMatch && req.method === 'POST') {
          const index = sessions.findIndex((s) => s.id === deleteMatch[1]);
          if (index < 0) return json(200, { ok: true, action: 'delete', already_absent: true });
          sessions.splice(index, 1);
          return json(200, { ok: true, action: 'delete', session_id: deleteMatch[1] });
        }
      }

      if (path === '/api/profiles' && req.method === 'GET') {
        if (config.failProfiles) {
          // A surface that HAS profiles failing to answer — the case 0.4.0 swallowed and covered up
          // with one synthetic `Principal` contact (F7).
          return json(500, { error: { message: 'profile roster unavailable', type: 'server_error' } });
        }
        return json(200, { profiles, count: profiles.length, active: 'default' });
      }

      if (path === '/api/profiles/sessions' && req.method === 'GET') {
        const scoped = profiles.reduce((acc, p) => {
          acc[p.name] = sessions.filter((s) => (s.profile ?? 'default') === p.name).length;
          return acc;
        }, {});
        const window = sessions.slice(offset, offset + limit);
        return json(200, {
          sessions: window,
          total: sessions.length,
          profile_totals: scoped,
          limit,
          offset,
          errors: [],
          storage: {},
        });
      }

      if (path === '/api/profiles/sessions/sidebar' && req.method === 'GET') {
        const scope = params('recents_profile', 'all');
        const scoped = sessions.filter((s) => scope === 'all' || (s.profile ?? 'default') === scope);
        // The live box's own split (measured 2026-10-11): `recents` carries no cron runs — they are
        // a separate slice. Reproducing that here is what makes "cron is not in the feed" testable.
        const isRun = (s) => ['cron', 'cron_output', 'webhook'].includes(String(s.source ?? ''));
        const recents = scoped.filter((s) => !isRun(s));
        const runs = scoped.filter((s) => isRun(s));
        // Live shape (measured 2026-10-11): each slice is an object wrapping `sessions`.
        return json(200, {
          recents: {
            sessions: recents.slice(0, Number(params('recents_limit', 20))),
            profiles_truncated: {},
            profiles_usage: { default: { input_tokens: 100, output_tokens: 50 } },
          },
          cron: { sessions: runs.slice(0, Number(params('cron_limit', 20))) },
          messaging: { sessions: [], total: 0 },
          errors: [],
          storage: {},
        });
      }

      // GET /api/plugins/messenger/search — one profile per call, message-body FTS.
      if (path === '/api/plugins/messenger/search' && req.method === 'GET') {
        const q = String(params('q', '')).trim().toLowerCase();
        const profile = params('profile', 'all');
        const limit = Number(params('limit', 40));
        searchCalls.push({ q, profile });
        if (!q || !config.bodies) return json(200, { profile, query: q, results: [] });
        const rows = [];
        for (const [needle, hits] of Object.entries(config.bodies)) {
          if (!q.includes(needle) && !needle.includes(q)) continue;
          for (const hit of hits) {
            if (profile !== 'all' && (hit.profile ?? 'default') !== profile) continue;
            rows.push({ session_id: hit.session_id, role: hit.role ?? 'user', snippet: hit.snippet });
          }
        }
        return json(200, { profile, query: q, results: rows.slice(0, limit) });
      }

      // GET /api/plugins/personae-mobile-auth/tailscale/peers — the host's tailnet peers (0.7.0).
      // Shape copied from server/personae-mobile-auth/dashboard/plugin_api.py `peers_payload`:
      // `{available:true, self:{…}, peers:[…]}` or `{available:false, reason}`. Read by a paired
      // DEVICE, so it is a token route in the real plugin — here the bearer is the only credential.
      if (path === '/api/plugins/personae-mobile-auth/tailscale/peers' && req.method === 'GET') {
        if (config.peersUnavailable) return json(200, { available: false, reason: 'cli_missing' });
        return json(200, config.peers ?? {
          available: true,
          self: { name: 'mock-server', ip: '100.64.0.1', os: 'linux', online: true },
          peers: [
            { name: 'mock-laptop', ip: '100.64.0.2', os: 'windows', online: true },
            { name: 'mock-phone', ip: '100.64.0.3', os: 'android', online: false },
          ],
        });
      }

      // POST /api/profiles — create a profile (0.7.0's "New profile"). Shape from
      // web_routers/profiles.py:803 → `{ok, name, path, model_set, model_error, …}`.
      if (path === '/api/profiles' && req.method === 'POST') {
        if (config.profileCreateStatus !== 200) {
          // FastAPI's HTTPException shape — `{"detail": "..."}` — which is what the dashboard
          // returns for a refusal, and the only place the human sentence lives.
          return json(config.profileCreateStatus, { detail: 'This credential may not create profiles.' });
        }
        const name = String(body.name ?? '').trim();
        if (!name) return json(422, { detail: [{ loc: ['body', 'name'], msg: 'field required' }] });
        if (profiles.some((row) => row.name === name)) {
          return json(400, { error: 'exists', detail: `Profile "${name}" already exists.` });
        }
        createdProfiles.push(name);
        profiles.push(profileFixture(name, { label: name, has_avatar: false }));
        return json(200, { ok: true, name, path: `/home/mock/.hermes/profiles/${name}`, model_set: true, model_error: '' });
      }

      if (path === '/api/sessions' && req.method === 'GET') {
        const profile = params('profile');
        const rows = sessions.filter((s) => !profile || (s.profile ?? 'default') === profile);
        return json(200, { sessions: rows.slice(offset, offset + limit), total: rows.length, limit, offset, storage: {} });
      }

      const detailMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
      if (detailMatch && req.method === 'GET') {
        const id = decodeURIComponent(detailMatch[1]);
        const found = sessions.find((s) => s.id === id);
        if (found) return json(200, found);
        // 0.14.2 W1 — the title read the thread screen makes for its own minted key.
        const minted = mintedRows.get(id);
        if (minted?.persisted) return json(200, { id, title: '', archived: false, message_count: 0 });
        return json(404, { detail: `Session not found: ${id}` });
      }

      if (detailMatch && req.method === 'PATCH') {
        const id = decodeURIComponent(detailMatch[1]);
        const found = sessions.find((s) => s.id === id);
        if (!found) return json(404, { detail: `Session not found: ${id}` });
        const result = { ok: true, title: found.title };
        if (typeof body.title === 'string') {
          found.title = body.title.trim() || found.title;
          result.title = found.title;
        }
        for (const flag of ['pinned', 'archived', 'hidden', 'unread']) {
          if (typeof body[flag] === 'boolean') {
            found[flag === 'unread' ? 'last_read_at' : flag] = flag === 'unread' ? Math.floor(Date.now() / 1000) : body[flag];
            result[flag] = body[flag];
          }
        }
        return json(200, result);
      }

      // DELETE /api/sessions/{id} — the core destructive verb (web_routers/sessions.py:792). Idempotent
      // by the same rule: an already-absent session is `{ok:true, already_absent:true}`, not a 404.
      if (detailMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(detailMatch[1]);
        const index = sessions.findIndex((s) => s.id === id);
        if (index < 0) return json(200, { ok: true, already_absent: true });
        sessions.splice(index, 1);
        return json(200, { ok: true });
      }

      const messagesMatch = path.match(/^\/api\/sessions\/([^/]+)\/messages$/);
      if (messagesMatch && req.method === 'GET') {
        const sessionId = decodeURIComponent(messagesMatch[1]);
        // 0.14.2 W1 — a minted stored key answers 404 until the first prompt wrote its row, exactly
        // what the draft registry exists to absorb.
        const minted = mintedRows.get(sessionId);
        if (minted && !minted.persisted) return json(404, { detail: `Session not found: ${sessionId}` });
        if (!minted && !sessions.some((s) => s.id === sessionId)) return json(404, { detail: `Session not found: ${sessionId}` });
        const messages = messagesFor(sessionId);
        return json(200, {
          session_id: sessionId,
          profile: 'default',
          messages,
          pagination: { limit: Number(params('limit', 200)), offset, order: params('order', 'latest'), returned: messages.length },
        });
      }

      if (path === '/api/auth/ws-ticket' && req.method === 'POST') {
        const ticket = crypto.randomBytes(32).toString('base64url');
        tickets.set(ticket, Date.now() + config.ticketTtlSeconds * 1000);
        return json(200, { ticket, ttl_seconds: config.ticketTtlSeconds });
      }

      return json(404, { detail: `Not found: ${path}` });
    });
  });

  // ---- /api/ws : a real WebSocket upgrade with a fake JSON-RPC dispatch --------------
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname !== '/api/ws') {
      socket.destroy();
      return;
    }
    const ticket = url.searchParams.get('ticket') || '';
    const expiresAt = tickets.get(ticket);
    const valid = Boolean(expiresAt) && expiresAt > Date.now();
    tickets.delete(ticket); // single-use, always consumed — replay is refused
    if (!valid) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    socket.write(
      ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}`, '\r\n'].join('\r\n'),
    );
    sockets.add(socket);
    wsConnections += 1;
    // 0.11.0 R7 — the FIRST frame of every connection carries `replay_epoch`
    // (`contracts/events.py:51-61`, `ws.py:367`), which is how a client tells "the gateway restarted"
    // from "I reconnected to the same process".
    const ready = {
      jsonrpc: '2.0',
      method: 'event',
      params: {
        type: 'gateway.ready',
        payload: { heartbeat: true, replay_epoch: config.replayEpoch ?? '' },
      },
    };
    socket.write(encodeFrame(`${JSON.stringify(ready)}\n`));

    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const frame = decodeFrame(buffer);
        if (!frame) break;
        buffer = buffer.subarray(frame.consumed);
        if (frame.opcode === 0x8) {
          socket.end(encodeFrame('', 0x8));
          break;
        }
        if (frame.opcode !== 0x1) continue;
        for (const line of frame.payload.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let parsed = null;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            continue;
          }
          handleRpc(socket, parsed);
        }
      }
    });
    if (head && head.length) socket.emit('data', head);
    socket.on('close', () => sockets.delete(socket));
  });

  return {
    config,
    calls,
    /** 0.11.0 R5/R6/R7 — every WS RPC, in order: `{method, params}`. */
    rpcCalls,
    /** How many WS upgrades were accepted — the "one socket per mounted thread screen" witness. */
    get connections() {
      return wsConnections;
    },
    /**
     * 0.11.0 R7 — push one event frame to EVERY open socket. The gateway pushes; the client listens.
     * A test uses this to make a "turn started elsewhere" arrive with no submit behind it.
     */
    push(type, payload, sessionId) {
      for (const socket of sockets) emit(socket, type, payload, sessionId);
    },
    /**
     * 0.16.0 W1 — push one server→client REQUEST frame to every open socket and return its id.
     *
     * The real server mints `srq-<12hex>` (`ServerRequest.__init__`, `server_requests.py:69`) and its
     * frames are `{jsonrpc,id,method,params}` — no `type`, no `payload`. Delivering it here is the
     * whole point of the mock extension: the client branch that handles it can be driven offline.
     *
     * The request is ALSO recorded in `config.openRequests`, so a later activate/resume replays it the
     * way the real gateway does.
     */
    pushRequest(method, params = {}) {
      requestSeq += 1;
      const id = `srq-${String(requestSeq).padStart(12, '0')}`;
      requestMethods.set(id, method);
      const entry = { id, method, params };
      config.openRequests = [...(config.openRequests ?? []), entry];
      for (const socket of sockets) {
        socket.write(encodeFrame(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`));
      }
      return id;
    },
    /** 0.16.0 W1 — withdraw a request: the `request.cancel` EVENT (`server_requests.py:369-375`). */
    pushCancel(id, method = 'clarify', reason = 'interrupted') {
      config.openRequests = (config.openRequests ?? []).filter((entry) => entry.id !== id);
      requestMethods.delete(id);
      for (const socket of sockets) emit(socket, 'request.cancel', { id, method, reason }, undefined);
    },
    /** Every `client.capabilities` frame: `{connection, advertised}`. */
    capabilityCalls,
    /** Every RESPONSE frame the client sent: `{id, method, result, error}`. */
    responses,
    /** Every `clarify.lock` the client sent. */
    clarifyLocks,
    /** Every approval decision: response frames and `approval.respond` RPCs. */
    approvalAnswers,
    searchCalls,
    /** 0.9.0 G — `{session_id, filename, bytes}` per attach the app made. */
    attachCalls,
    profiles,
    sessions,
    createdProfiles,
    tickets,
    events,
    /** The port actually bound: `0` in `config.port` means "whatever is free". */
    get port() {
      return boundPort;
    },
    get url() {
      return `http://127.0.0.1:${boundPort}`;
    },
    get wsUrl() {
      return `ws://127.0.0.1:${boundPort}/api/ws`;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(config.port, '127.0.0.1', () => {
          const address = server.address();
          if (address && typeof address === 'object') boundPort = address.port;
          resolve(this);
        });
      });
    },
    close() {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('dashboard.mjs');
if (invokedDirectly) {
  const port = Number(process.env.MOCK_PORT ?? DEFAULTS.port);
  const dashboard = createMockDashboard({ port, bearer: process.env.MOCK_BEARER ?? DEFAULTS.bearer });
  dashboard.listen().then(() => {
    console.log(`mock dashboard on ${dashboard.url} (bearer "${dashboard.config.bearer}")`);
  });
}
