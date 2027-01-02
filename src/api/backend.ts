/**
 * One interface, two surfaces.
 *
 * The screens ask for profiles, sessions, a thread and a stream. *How* those arrive differs by
 * surface (`src/settings.ts` `Surface`):
 *
 *   dashboard (`hermes dashboard`, :9119)  REST + `/api/ws` JSON-RPC, bearer + per-connection ticket
 *   gateway   (`:9222` api_server, legacy) REST + SSE, bearer
 *
 * Keeping the split here — and only here — is what let the UI keep a single vocabulary while the
 * transport underneath changed, and it keeps the legacy path intact instead of deleting a working
 * route. Every method returns the *app's* shapes, not the wire's.
 */

import { createApi, type ChatStreamHandlers, type HermesMessage, type HermesSession, type HealthResponse } from './client';
import {
  createDashboardClient,
  type DashboardProfile,
  type DashboardSession,
  type DashboardSocket,
  type PreferenceDocument,
  type ProfileCreateResult,
} from './dashboard';
import { normalizePeers, type PeersResult } from '../logic/peers';
import type { SlashCompletion, SlashItem } from '../logic/slash';
import { xhrTransport, type StreamHandle } from './transport';
import { ApiError, normalizeError } from './errors';
import { t } from '../i18n';
import type { Settings, Surface } from '../settings';
// 0.16.0 W1 — server→client requests. The state is MODULE-LEVEL for one measured reason: the thread
// screen that owns the socket and the roster row that must show the amber dot hold DIFFERENT `Backend`
// objects (the same fact that forced `draftSessions` and `mintedLeases` module-level), so a per-instance
// map could never drive the dot.
import {
  emptyRequests,
  fromOpenRequests,
  pendingFor,
  requestReducer,
  type InboundRequest,
  type PendingRequest,
  type RequestAction,
  type RequestCancel,
  type RequestState,
} from '../logic/requests';
import { normaliseSubagents, normaliseTail, type SubagentList } from '../logic/agents';
import { effortOf, normaliseModelOptions, type ModelOptions } from '../logic/models';

/** Live tool activity as it happens (the half of F3 that only the WS channel can carry). */
/** 0.45.0 — why the last `session.active_list` poll failed (shown by the Settings probe). */
let lastActiveListError = '';
export function activeListError(): string {
  return lastActiveListError;
}

export type LiveTool = {
  phase: 'start' | 'complete';
  id: string;
  name: string;
  args: string;
  result: string | null;
  ok: boolean;
};

export type ChatHandlers = ChatStreamHandlers & {
  onTool?: (event: LiveTool) => void;
};

/**
 * 0.11.0 R7 — what a live subscription delivers. Every one of these is a frame the gateway already
 * emits; the subscription adds no new vocabulary of its own.
 */
export type SessionWatchHandlers = {
  onDelta?: (text: string) => void;
  onFinal?: (text: string, payload: Record<string, unknown>) => void;
  /** `reasoning.delta` — the live thinking block. The SERVER gates this (a session flag, else the
   *  config default), so there is deliberately no client-side gate here. */
  onReasoning?: (text: string) => void;
  onTool?: (tool: LiveTool) => void;
  onError?: (error: ApiError) => void;
  /** The watcher re-attached (or the gateway restarted) and the caller must REFETCH, not stitch. */
  onRefetch?: (reason: 'truncated' | 'epoch') => void;
  /** The watcher could not attach at all: the thread must still be readable. Never an error card. */
  onUnavailable?: () => void;
};

export type ProfileInfo = {
  name: string;
  label: string;
  isDefault: boolean;
  /** `false` = definitely no avatar; `null`/undefined = unknown (probe in the background). */
  hasAvatar: boolean | null;
  description?: string;
  model?: string | null;
  provider?: string | null;
  skillCount?: number;
  gatewayRunning?: boolean;
};

export type Backend = {
  kind: Surface;
  /** Does this surface expose a profile list/rail (the dashboard does, the api_server does not)? */
  readonly hasProfiles: boolean;
  /**
   * 0.16.0 W3 — is the live transport up?
   *
   * The Activity screen schedules its next poll through `nextTick(connected)`, so a closed socket
   * schedules NOTHING rather than queueing requests that can only fail. The dashboard backend answers
   * from its one socket; the legacy surface has no socket to be closed.
   */
  readonly connected: boolean;
  health(profile?: string): Promise<HealthResponse>;
  profiles(): Promise<ProfileInfo[]>;
  /** Sessions, newest activity first. `profile` scopes the dashboard; the legacy path prefixes it. */
  sessions(profile: string, limit?: number, offset?: number): Promise<{ data: HermesSession[]; total?: number }>;
  /**
   * The batched sidebar slices (`recents` / `cron` / `messaging`). `recents` is the roster's own
   * feed and carries no cron runs; `cron` is where those live. One call, no per-profile fan-out.
   */
  sidebar(profile?: string, limits?: { recents?: number; cron?: number }): Promise<SidebarSlices>;
  /** Message-body search (FTS). Dashboard only; the legacy surface answers with an empty list. */
  searchMessages(query: string, profile: string, limit?: number): Promise<MessageHit[]>;
  /** Archive one session (never a delete). */
  archiveSession(id: string, profile?: string): Promise<void>;
  /** Delete one session — the only irreversible verb in the roster. */
  deleteSession(id: string, profile?: string): Promise<void>;
  /** 0.9.0 D — `Session ▸ Hide from Personae / Unhide`. `hidden` is NOT `archived`. */
  setHidden(id: string, hidden: boolean, profile?: string): Promise<void>;
  /** 0.9.0 D — `Session ▸ Mark as unread` (the read watermark, not a flag on a message). */
  markUnread(id: string, profile?: string): Promise<void>;
  /**
   * 0.15.0 — stamp the read watermark (unread = false).
   *
   * This is what makes "seen here → read everywhere" true: the core writes `last_read_at` across the
   * session's compression lineage (`SessionDB.set_session_read`, `web_routers/sessions.py:888`), so the
   * desktop's emerald dot reads the same watermark the phone just moved. Nothing is carried in the
   * options document — this is session state, not layout.
   */
  markRead(id: string, profile?: string): Promise<void>;
  /** 0.9.0 D — `Session ▸ Branch`: a new session that continues this transcript. */
  branch(id: string, profile?: string): Promise<HermesSession | null>;
  /**
   * 0.9.0 G — stage one image onto the session server-side (`image.attach_bytes`, which exists for a
   * remote client). The next `chatStream` carries it to the agent: the image is written into the
   * session's OWN images directory, so this is a real attachment and not a phone-local picture.
   */
  attachImage(
    sessionId: string,
    base64: string,
    filename: string,
    profile?: string,
  ): Promise<{ path: string; count: number }>;
  /**
   * 0.9.0 H — stage ANY media type onto the session (`file.attach`, whose decoder is explicitly the
   * "any media type" one). A voice note rides this: the gateway writes it into the session workspace
   * and hands the agent an `@file:<ref>`, so the audio is a real file on the box.
   */
  attachFile(
    sessionId: string,
    dataUrl: string,
    name: string,
    profile?: string,
  ): Promise<{ path: string; refText: string; uploaded: boolean }>;
  /**
   * 0.9.0 Phase A/I — the portable-preference document. `null` means the state plugin is not mounted
   * on this host, which is an ordinary answer (older server), never an error.
   */
  preferences(): Promise<PreferenceDocument | null>;
  /** Merge a patch. `revision` is the one this client last saw; a stale one is merged, not applied. */
  putPreferences(patch: { revision?: number; preferences: Record<string, unknown> }): Promise<PreferenceDocument | null>;
  /** Lazy page of one profile's sessions, used when a row is expanded (R9). */
  profileSessions(profile: string, limit?: number): Promise<HermesSession[]>;
  /** Authoritative title for one session, or null (F4's second link in the chain). */
  sessionTitle(id: string, profile?: string): Promise<string | null>;
  messages(id: string, profile: string, limit?: number): Promise<HermesMessage[]>;
  /** 0.41.0 — a host file as a data URL (`/api/files/read`); null when the surface has no file route. */
  fileDataUrl(path: string): Promise<{ data_url?: string; mime_type?: string; name?: string; size?: number } | null>;
  /** 0.45.0 — the profile's cron jobs for the Routines panel (null when the surface can't ask). */
  /** 0.45.0 — `commands.catalog`: every slash command with its description (the palette's source). */
  commandsCatalog(sessionId: string, profile?: string): Promise<unknown | null>;
  cronJobs(profile?: string): Promise<{ id: string; name: string; schedule: string; enabled: boolean }[] | null>;
  /**
   * 0.42.0 — the gateway's live session list (`session.active_list`): each live session with its
   * `status` (`working` / `waiting` / `starting` / `idle`). `null` when the surface cannot ask
   * (the caller then falls back to the list row's `is_active` window).
   */
  activeList(): Promise<{ id: string; sessionKey: string; status: string }[] | null>;
  rename(id: string, title: string, profile?: string): Promise<string>;
  createSession(title: string, profile?: string): Promise<HermesSession>;
  chatStream(sessionId: string, text: string, handlers: ChatHandlers, profile?: string): StreamHandle;
  /**
   * 0.11.0 R7 — subscribe this device to a session's LIVE frames, on the socket it already sends on.
   *
   * The gateway routes events to the SESSION's transport, and a socket only receives a session's
   * frames once it has attached to it (`session.activate`, additive by construction:
   * `_rebind_live_transport` — "Attach a live peer without displacing existing subscribers"). Before
   * this method the app never attached, so a turn started anywhere else had NO listener here and the
   * only way to see it was to leave the screen and come back. Returns an unsubscribe.
   *
   * `handlers` are the SAME handlers the screen paints a turn with (delta / final / reasoning / tool),
   * which is what makes a turn started on another machine stream into the bubble this screen renders.
   */
  watchSession(
    sessionId: string,
    handlers: SessionWatchHandlers,
    profile?: string,
  ): Promise<{ close(): void }>;
  /**
   * 0.11.0 R5 — the gateway's OWN slash completer (`complete.slash`). One request over the shared
   * socket; the server decides what is offered (it answers nothing at all unless the text starts with
   * `/`, and `replace_from` is computed from the END of the string).
   */
  completeSlash(sessionId: string, text: string, profile?: string): Promise<SlashCompletion>;
  /**
   * 0.11.0 R6 — run one slash command and return its text. `prompt.submit` has NO slash handling;
   * commands are dispatched by client-called RPCs, which is why the menu would otherwise hand out dead
   * text. `slash.exec` first, `command.dispatch` once on the documented 4018 skill refusal.
   */
  runSlashCommand(sessionId: string, command: string, profile?: string): Promise<{ output: string }>;
  /**
   * 0.16.0 W1 — the oldest open server→client request for a session, or `null`.
   *
   * Read from the module-level store (see `liveRequestFor`), so the thread renders one even when the
   * frame arrived on a socket another screen opened.
   */
  pendingRequestFor(sessionId: string): PendingRequest | null;
  /**
   * 0.16.0 W1 — answer a whole request with a RESPONSE frame.
   *
   * `result` is the body the method expects: `{answers}` for clarify (or `{}` for cancel-all), and
   * `{choice, all}` for approval. Built by `src/logic/requests.ts`, never here — the wire's encoding
   * lives in one pure module with tests.
   */
  answerRequest(id: string, result: Record<string, unknown>): Promise<'sent' | 'expired'>;
  /** 0.16.0 W1 — lock ONE question (`clarify.lock`); `expired` is an answer, not an error. */
  lockQuestion(id: string, questionId: string, answer: string | null): Promise<{ status: string; remaining: string[] }>;
  /** 0.16.0 W2 — the live children owned by one session. */
  subagents(sessionId: string, profile?: string): Promise<SubagentList>;
  /** 0.16.0 W2 — the last 16 KiB of one child's transcript (never markdown). */
  subagentTail(
    sessionId: string,
    subagentId: string,
    profile?: string,
  ): Promise<{ available: boolean; text: string; truncated: boolean }>;
  /** 0.16.0 W2 — queue steering text into a live child. */
  steerSubagent(sessionId: string, subagentId: string, text: string, profile?: string): Promise<{ status: string }>;
  /** 0.16.0 W2 — hard-interrupt one child (`found:false` = it already finished). */
  interruptSubagent(sessionId: string, subagentId: string, profile?: string): Promise<{ found: boolean }>;
  /** 0.16.0 W3/W5 — interrupt a session's whole run. */
  interruptSession(sessionId: string, profile?: string): Promise<void>;
  /** 0.16.0 W4 — the provider/model inventory (`model.options`). */
  modelOptions(sessionId?: string, profile?: string): Promise<ModelOptions>;
  /** 0.16.0 W4 — read one config key (`config.get`), e.g. `reasoning`. */
  configGet(key: string, sessionId?: string): Promise<Record<string, unknown>>;
  /** 0.16.0 W4 — write one config key (`config.set`); returns the SERVER's answer. */
  configSet(
    key: string,
    value: unknown,
    options?: { sessionId?: string; scope?: string },
  ): Promise<Record<string, unknown>>;
  /** 0.16.0 W4 — the current effort level, `''` when this gateway does not serve the key. */
  currentEffort(sessionId?: string): Promise<string>;
  /** Avatar as a data URL (dashboard only; the legacy surface returns null). */
  avatar(profile: string): Promise<string | null>;
  /**
   * The host's tailnet peers for the "Choose device" picker (0.7.0). The legacy `:9222` surface has
   * no such route — it declares no profiles at all, so it answers `{available:false}` rather than
   * issuing a request that cannot work.
   */
  tailscalePeers(): Promise<PeersResult>;
  /** Create a profile (dashboard only; the legacy surface has no profile list to add to). */
  createProfile(input: { name: string; description?: string }): Promise<ProfileCreateResult>;
  /** Release sockets. Safe to call more than once. */
  dispose(): void;
  /**
   * 0.23.1 — DROP THE TRANSPORT, KEEP THE LISTENERS.
   *
   * On a return from the background the ws socket is dead but `state.closed` is still false, so
   * `shared()` keeps handing out the corpse and every call rides it to its timeout — which is the
   * "could not reach the gateway" he saw a second before the app had reconnected. This closes the
   * cached socket and clears the memo, so the next call opens a fresh one. Unlike `dispose()`, the
   * death handlers and pending request registry stay: screens are still mounted and still listening.
   *
   * The REST surface holds no socket — there it is a no-op.
   */
  resetTransport(): void;
};

/**
 * One message-body hit from `GET /api/plugins/messenger/search`. */
export type MessageHit = {
  session_id: string;
  role?: string;
  snippet: string;
};

// ───────────────────────────────────────── 0.11.0 R5/R6/R7: the live wire, in ONE place ──

/**
 * Turn one gateway frame into the app's channels (text / tool / reasoning).
 *
 * 0.11.0 R7 hoists this out of `chatStream` for a reason that is the item's whole point: the frames a
 * SUBSCRIPTION receives and the frames a turn's own socket receives are the same frames, and two
 * copies of this switch is how the two drift apart. `true` means the turn completed (`message.complete`)
 * — the value the caller must not throw away (§R7.c).
 *
 * `thinking.delta` is deliberately NOT here: it carries wait notices and the quiet spinner, with a
 * comment in the serving code saying outright they are not reasoning blocks
 * (`agent_callbacks.py:117-125`). It stays dropped (§15).
 */
function routeEvent(
  event: { type: string; payload: Record<string, unknown> },
  handlers: {
    onDelta?: (text: string) => void;
    onFinal?: (text: string, payload: Record<string, unknown>) => void;
    onReasoning?: (text: string) => void;
    onTool?: (tool: LiveTool) => void;
    onError?: (error: ApiError) => void;
  },
): boolean {
  const text = typeof event.payload.text === 'string' ? event.payload.text : '';
  switch (event.type) {
    case 'message.delta':
      if (text) handlers.onDelta?.(text);
      return false;
    case 'message.complete':
      handlers.onFinal?.(text, event.payload);
      return true;
    case 'tool.start':
      handlers.onTool?.({
        phase: 'start',
        id: String(event.payload.tool_call_id ?? event.payload.id ?? ''),
        name: String(event.payload.name ?? ''),
        args: typeof event.payload.arguments === 'string' ? event.payload.arguments : JSON.stringify(event.payload.arguments ?? ''),
        result: null,
        ok: true,
      });
      return false;
    case 'tool.complete':
      handlers.onTool?.({
        phase: 'complete',
        id: String(event.payload.tool_call_id ?? event.payload.id ?? ''),
        name: String(event.payload.name ?? ''),
        args: '',
        result: typeof event.payload.result === 'string' ? event.payload.result : JSON.stringify(event.payload.result ?? ''),
        ok: event.payload.ok !== false,
      });
      return false;
    case 'reasoning.delta':
      // 0.11.0 R7.b — the model's live reasoning. Emitted by the gateway as `reasoning.delta`
      // (`agent_callbacks.py:135-138`) and gated SERVER-side by `_session_show_reasoning(sid)`
      // ("missing means the config default, not hidden"), so there is no gate here.
      if (text) handlers.onReasoning?.(text);
      return false;
    case 'turn.error':
      handlers.onError?.(
        new ApiError(t.errors.server(500, String(event.payload.message ?? t.errors.turnFailed)), {
          kind: 'http',
          detail: String(event.payload.message ?? ''),
        }),
      );
      return false;
    default:
      // About two dozen more types ride the wire (`message.start`, `message.interim`,
      // `tool.generating`, `notification.show`, `status.update`, `session.usage`, …). An unknown frame
      // is not an error.
      return false;
  }
}

/**
 * The text a COMMAND's reply carries.
 *
 * `command.dispatch` payloads are command-specific and are not always `{output}`: a dispatch may answer
 * `{output}`, a `{type:'send', message}` seed, or a plugin's own shape. So this renders `output` when
 * it is there and otherwise the first message-like string — and it deliberately does NOT invent a
 * renderer per command.
 */
function commandText(result: Record<string, unknown>): string {
  for (const key of ['output', 'message', 'text', '_exec_out', 'warning']) {
    const value = result[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** One completion row as the app's shape, from the server's. Junk is dropped, never rendered. */
function toSlashItem(raw: unknown): SlashItem | null {
  const row = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = String(row.text ?? '').trim();
  if (!text) return null;
  return {
    text,
    display: String(row.display ?? text).trim() || text,
    meta: String(row.meta ?? '').trim(),
    kind: String(row.kind ?? 'command'),
  };
}

/** The batched slices, normalised away from the wire (`recents.sessions` → `recents`). */
export type SidebarSlices = {
  recents: HermesSession[];
  cron: HermesSession[];
  messaging: HermesSession[];
  errors: { profile: string; error: string }[];
};

function toHermesSession(row: DashboardSession): HermesSession {
  return {
    id: row.id,
    // 0.18.1 — THE ROW'S OTHER IDENTITIES MUST SURVIVE THIS MAPPING.
    //
    // `session.list` projects a lineage onto its TIP and names that tip `resolved_id`; `row.id` can be
    // the ancestor a conversation was branched/compacted FROM. This function used to copy a fixed field
    // list and drop `resolved_id` (and the lineage ids) on the floor, so the phone knew only the
    // ancestor: opening such a row fetched three-day-old history, attached to nothing, and drew a
    // Thinking box where the live conversation was. Pedro, 2026-10-19: "the last messages are not
    // showing up for some reason, the last shown is a thinking box".
    resolved_id: row.resolved_id ?? null,
    _lineage_root_id: (row as { _lineage_root_id?: string | null })._lineage_root_id ?? null,
    _lineage_ids: (row as { _lineage_ids?: string[] | null })._lineage_ids ?? null,
    title: row.title ?? null,
    preview: row.preview ?? null,
    model: row.model ?? null,
    source: row.source ?? undefined,
    profile: row.profile ?? null,
    started_at: row.started_at,
    last_active: row.last_active,
    last_read_at: row.last_read_at ?? null,
    is_active: row.is_active ?? null,
    waiting: row.waiting ?? null,
    needs_input: row.needs_input ?? null,
    message_count: row.message_count,
    tool_call_count: row.tool_call_count,
    input_tokens: row.input_tokens,
    output_tokens: row.output_tokens,
    estimated_cost_usd: row.estimated_cost_usd ?? null,
    pinned: row.pinned,
    archived: row.archived,
    hidden: row.hidden,
    parent_session_id: row.parent_session_id ?? null,
  };
}

export function createBackend(settings: Settings, options: { transport?: typeof xhrTransport } = {}): Backend {
  if (settings.surface === 'dashboard') return createDashboardBackend(settings);
  return createGatewayBackend(settings, options.transport ?? xhrTransport);
}

// ───────────────────────────────────────────────── dashboard ──

/**
 * 0.9.0 Phase A — the state plugin's verbs, ATTEMPTED then reported.
 *
 * `unreachable` is the sentence a surface with no such route answers with. The verb is always tried
 * first: a `404` is the *measured* answer "this host does not mount the plugin", never an assumption
 * made in advance from the surface's name.
 */
async function stateVerb(
  call: () => Promise<unknown>,
  unreachable: () => ApiError,
): Promise<void> {
  try {
    await call();
  } catch (error) {
    const normalized = normalizeError(error);
    if (normalized.status === 404) throw unreachable();
    throw normalized;
  }
}

/**
 * 0.13.0 W2 — is this rejection the gateway's IN-MEMORY session map miss?
 *
 * `_sess_nowait` (`tui_gateway/server.py`) does `s = _sessions.get(sid)`; when the id is not resident
 * it answers JSON-RPC error code **4001** with the message **`session not found`**. `_sess_building`
 * builds only AFTER that lookup succeeds, so a session-scoped RPC cannot warm a cold id by itself — the
 * gateway's own log line states the contract: *the client should resume the stored session.*
 *
 * AND RESUME WARMS IT (corrected 2026-10-19; the earlier note here said "only `prompt.submit` builds",
 * which was measured on the 0.13.0 core and is no longer true). A cold `session.resume` hydrates the
 * transcript and then calls `_start_agent_build` (`server.py:3012`), and `_schedule_agent_build`
 * (`:2935` — "Pre-warm a deferred session's agent off the response path (session.create + cold
 * resume)") covers the deferred case. So the resume below is the warm-up; no extra verb is needed, and
 * a retry that lands mid-build is absorbed by `_sess()` waiting on the build. What this client still
 * does NOT do is observe `session.resume_progress` / `resume_history_ready`, so it can submit before
 * hydration finishes — correct, just one build slower than it could be.
 *
 * Both halves are read, because either one alone can be the one that survives the wire: the code
 * (mapped onto `ApiError.status` by the socket's JSON-RPC error path) and the message (mapped onto
 * `detail`). Nothing else is treated as a cold session — this is not a general retry predicate.
 */
export function isColdSessionRpc(error: ApiError): boolean {
  if (error.status === 4001) return true;
  const detail = `${error.detail ?? ''} ${error.message}`.toLowerCase();
  return detail.includes('session not found');
}

// ───────────────────────────────────────── 0.13.0 W3: the draft-session registry ──

/**
 * 0.13.0 W3 — the DRAFT registry: session ids THIS APP minted and has not yet successfully read.
 *
 * Why it exists. `GET /api/sessions/{id}/messages` answers the SAME body — `404`, detail
 * `Session not found` — for an id the gateway has no record of AND for the different-profile case, so
 * the response cannot tell a brand-new session from a real error. The app knows the one thing the body
 * does not: whether IT minted the id. That is the discriminator, and it is the only one used. The banner
 * text is NOT filtered anywhere: fixing the draft case removes the SOURCE of both strings, because a
 * filter that hides a sentence leaves the real error one code path away from being hidden too.
 *
 * Module-level on purpose, and outside every backend instance: the screen that CONSULTS it
 * (`app/thread/[id].tsx`) holds a different `Backend` object than the roster that MINTED the id, so a
 * per-instance field could never see the mark. Placement follows the MINT, not a file name — the only
 * `createSession` implementations in the client are in this file (dashboard and legacy, below),
 * reached from the roster through `app/index.tsx` → `src/roster/useRoster.ts` → `backend`.
 *
 * Lifecycle: marked when the app mints the id; cleared on the first successful READ or SUBMIT of that
 * id. A `404` for a marked id renders an EMPTY THREAD; a `404` for an unmarked one surfaces the error
 * card exactly as before.
 */
const draftSessions = new Set<string>();

/** Mark an id this app just minted. */
export function markDraftSession(id: string): void {
  const key = String(id ?? '');
  if (key) draftSessions.add(key);
}

/** Did THIS app mint this id and not yet read or submit it successfully? */
export function isDraftSession(id: string): boolean {
  const key = String(id ?? '');
  return Boolean(key) && draftSessions.has(key);
}

/** The first successful read or submit of an id retires its draft mark. */
export function clearDraftSession(id: string): void {
  draftSessions.delete(String(id ?? ''));
}

/**
 * 0.14.2 W1 — the MINT registry: stored key → the runtime session id `session.create` also returned.
 *
 * Why it has to exist. `session.create` answers TWO identities (`tui_gateway/methods_session.py:477`):
 * `session_id` (runtime, what every session-scoped RPC is keyed by) and `stored_session_id` (the key
 * the roster lists and every REST route resolves). They are not interchangeable, and only the STORED
 * one survives a page: `GET /api/sessions/{runtime_id}` answers `404 Session not found` for the life
 * of the process — which is exactly what the thread screen did with the id it had just minted, so a
 * brand-new chat opened onto an error card and a finished turn never painted.
 *
 * The thread screen holds a DIFFERENT `Backend` object than the roster that minted the id
 * (`useBackend()` is memoised per component), so a per-instance lease map can never carry this. It is
 * module-level for the same reason `draftSessions` is, and it lives beside it for the same reason:
 * placement follows the mint.
 *
 * Lifecycle: written once per create, read by `leaseFor`, never cleared — a stored key names one
 * session forever, and the runtime id either stays valid or is replaced by a resume, which adopts into
 * the per-instance `leases` map (the one writer) and wins from then on.
 */
const mintedLeases = new Map<string, string>();

/**
 * 0.26.0 W1 — the ADMISSION counter behind `chatStream`'s `submission_id` (see the note there).
 *
 * Module-level, like the two registries above and for the same reason: the roster and the thread
 * screen hold different `Backend` objects, and an id minted per instance could collide across them.
 * Monotonic for the life of the process — the gateway's uniqueness key is
 * `(principal, session, request_id)`, so two sends in one session must never share one.
 */
let submissionSeq = 0;

/** Remember the runtime id the gateway minted alongside a stored key. */
export function rememberMintedLease(stored: string, runtime: string): void {
  const key = String(stored ?? '');
  const live = String(runtime ?? '');
  if (key && live) mintedLeases.set(key, live);
}

/** Test seam: the registry is module-level, so a test needs a clean slate. */
export function __resetDraftSessions(): void {
  draftSessions.clear();
  mintedLeases.clear();
}

// ───────────────────────────────── 0.16.0 W1: the live server→client requests ──

/**
 * The open requests, module-wide.
 *
 * Why not per Backend: the socket lives in the THREAD screen's backend, while the roster's amber dot
 * reads session rows from its own backend. Two instances, one truth — so the truth is module-level,
 * exactly like `draftSessions` above.
 */
let liveRequestState: RequestState = emptyRequests();
const requestListeners = new Set<(state: RequestState) => void>();

function publishRequest(action: RequestAction): void {
  const next = requestReducer(liveRequestState, action);
  if (next === liveRequestState) return;
  liveRequestState = next;
  for (const listener of Array.from(requestListeners)) {
    try {
      listener(liveRequestState);
    } catch {
      /* one bad listener must not stop the others */
    }
  }
}

/** The current state, for a reader that only needs one shot (a screen hook renders from it). */
export function liveRequests(): RequestState {
  return liveRequestState;
}

/** The oldest open request for a session — what the thread renders, and what the roster dot reads. */
export function liveRequestFor(sessionId: string): PendingRequest | null {
  return pendingFor(liveRequestState, sessionId);
}

/** Subscribe to add/lock/cancel/settle. Returns an unsubscribe. */
export function subscribeLiveRequests(listener: (state: RequestState) => void): () => void {
  requestListeners.add(listener);
  return () => requestListeners.delete(listener);
}

/** Add one normalised request (idempotent: a replay re-delivers, the reducer ignores duplicates). */
export function addLiveRequest(request: PendingRequest | null): void {
  if (request) publishRequest({ type: 'add', request });
}

/** Record one locked answer (the card's per-question state). */
export function lockLiveAnswer(id: string, qid: string, answer: string | null): void {
  publishRequest({ type: 'lock', id, qid, answer });
}

/** Settle an id so a later replay cannot resurrect it. */
export function settleLiveRequest(id: string): void {
  publishRequest({ type: 'settle', id });
}

/** Withdraw an id (`request.cancel`). */
export function cancelLiveRequest(id: string): void {
  publishRequest({ type: 'cancel', id });
}

/** Every session id holding an OPEN request (for the roster's amber dot). */
export function liveRequestSessions(): Set<string> {
  const out = new Set<string>();
  for (const id of liveRequestState.order) {
    const request = liveRequestState.byId[id];
    if (request?.sessionId) out.add(request.sessionId);
  }
  return out;
}

/** Test seam, beside `__resetDraftSessions`: the store is module-level. */
export function __resetLiveRequests(): void {
  liveRequestState = emptyRequests();
  requestListeners.clear();
}

function createDashboardBackend(settings: Settings): Backend {
  const client = createDashboardClient(settings, {});
  let socket: DashboardSocket | null = null;
  let socketPromise: Promise<DashboardSocket> | null = null;
  /**
   * Whether this host mounts the state plugin. Probed ONCE per backend, because a host either has it
   * or does not; a mid-session `404` flips it back to `false` rather than retrying forever.
   */
  let stateProbe: Promise<boolean> | null = null;
  const stateUp = () => (stateProbe ??= client.stateAvailable());

  /**
   * 0.11.0 R7 — who wants to know when the ONE socket dies.
   *
   * `shared()` opens a single lazily-opened socket for everything this screen does, which is what makes
   * "one socket per mounted thread screen" true (§10.11). But nothing could OBSERVE that socket dying:
   * the subscription needs it (to re-attach and catch up) and so does the turn (a socket close without
   * `message.complete` is a TRUNCATED reply, not a finished turn — §R7.c). So the socket is opened
   * with one close hook that fans out to whoever registered.
   */
  const deathHandlers = new Set<() => void>();
  const onSocketDeath = (handler: () => void): (() => void) => {
    deathHandlers.add(handler);
    return () => deathHandlers.delete(handler);
  };

  /** One lazily-opened socket serves every avatar fetch, so the roster never opens N of them. */
  const shared = async (): Promise<DashboardSocket> => {
    if (socket && !socket.closed) return socket;
    socketPromise = socketPromise && socket && !socket.closed
      ? socketPromise
      : client.connect({
          onClose: () => {
            for (const notify of Array.from(deathHandlers)) {
              try {
                notify();
              } catch {
                /* one bad listener must not stop the others */
              }
            }
          },
          /**
           * 0.16.0 W1 — the inbound branches. Registered HERE, on the one socket, because a request
           * can arrive for a session this screen is not watching (the gateway delivers to every
           * answering client attached to the session) and because the capability is a property of the
           * connection, not of a screen.
           */
          onRequest: (request: InboundRequest) => {
            const normalised = fromOpenRequests([request])[0] ?? null;
            if (!normalised) {
              // A method this client has no renderer for. Declining is honest; silence is not.
              socket?.decline(request.id, 4404, 'Personae has no card for this request');
              return;
            }
            addLiveRequest(withStoredSession(normalised));
          },
          onCancel: (cancel: RequestCancel) => {
            if (cancel.id) cancelLiveRequest(cancel.id);
          },
        });
    socket = await socketPromise;
    return socket;
  };

  /**
   * Re-deliver `open_requests` from `session.activate` / `session.resume` / `session.events.since`.
   *
   * `ServerRequest.snapshot()` (`tui_gateway/server_requests.py:87-93`) returns the request as sent
   * plus the batch answers locked so far, which is exactly the shape a live frame carries — so the
   * same normaliser serves both paths and there is no second decoder to drift.
   */
  const adoptOpenRequests = (answer: unknown): void => {
    const body = answer && typeof answer === 'object' ? (answer as Record<string, unknown>) : {};
    for (const request of fromOpenRequests(body.open_requests)) addLiveRequest(withStoredSession(request));
  };

  // ────────────────────────────── 0.14.0 W1: the runtime LEASE, and the ONE liveness step ──

  /**
   * 0.14.0 W1 — the LEASE, and why it has to exist.
   *
   * A session has TWO identities and they are not interchangeable:
   *
   *   * the **stored key** — what the roster lists, what the route carries, and the `session_id` a
   *     `session.resume` is CALLED WITH (the answer names it back as `resumed`/`session_key`);
   *   * the **runtime lease** — the `session_id` argument of every session-scoped RPC.
   *
   * The gateway resolves a session-scoped RPC out of an IN-MEMORY map (`tui_gateway/server.py:1228-1244`
   * — `_sessions.get(params["session_id"])`), and a miss is `4001 session not found`; `prompt.submit`
   * is gated on the same lookup (`methods_prompt.py:756`) and `_sess_building` builds only AFTER it
   * succeeds. `session.resume` is what mints a resident session AND warms it (`_start_agent_build` after
   * hydration, `server.py:3012`) —
   * and it mints a NEW one: `ctx.mint()` (`methods_session.py:970` cold, `:947` deferred, `:990`
   * eager), so `_resume_response` (`:894-905`) answers `{"session_id": <the NEW runtime sid>,
   * "resumed": <the stored key>, "session_key": <the same stored key>}`. The reuse-live fast path
   * (`:876-893`) has the same shape: `session_id` is the LIVE sid, still not the stored key.
   *
   * Retrying on the id that was just replaced is why 0.13.0's liveness step fired and still did not
   * help — the resume worked, and the retry went out on the dead id. So the lease is adopted from the
   * resume answer UNCONDITIONALLY (a returned id equal to the old one is still the lease in force), and
   * `leaseFor` is the only reader: every session-scoped RPC this backend sends names the lease.
   */
  const leases = new Map<string, string>();
  /** Stored key → the resume in flight. See `singleFlightResume`: a hazard to serialise. */
  const inFlightResumes = new Map<string, Promise<string>>();

  /** The id every session-scoped RPC sends: the adopted lease when there is one, the runtime id this
   *  app's own mint answered next (0.14.2 W1 — a stored key's first turn has no resident runtime to
   *  resume yet), else the stored key. */
  const leaseFor = (stored: string): string => {
    const key = String(stored ?? '');
    return leases.get(key) ?? mintedLeases.get(key) ?? key;
  };

  /**
   * 0.31.0 — a server→client request names the session by its RUNTIME lease.
   *
   * `params.session_id` on a clarify/approval frame is the gateway's in-memory id (the lease a
   * resume minted); the thread asks `pendingRequestFor(storedKey)` and the roster's dot matches
   * `session.id` — both STORED keys. Nothing translated the two, so on a real session the card
   * never found its request: Pedro saw the question on the desktop and nothing on the iPad, while
   * the offline checks passed because their fixtures used one id for both.
   */
  const storedKeyForLease = (runtimeId: string): string => {
    const seen = String(runtimeId ?? '');
    if (!seen) return seen;
    for (const [stored, lease] of leases) if (lease === seen) return stored;
    for (const [stored, lease] of mintedLeases) if (lease === seen) return stored;
    return seen;
  };

  /** The request with `sessionId` rewritten to the stored key when a lease maps back to one. */
  const withStoredSession = (request: PendingRequest | null): PendingRequest | null => {
    if (!request) return null;
    const stored = storedKeyForLease(request.sessionId);
    return stored === request.sessionId ? request : { ...request, sessionId: stored };
  };

  /**
   * 0.14.0 W1 — does this FRAME belong to the session this screen is watching?
   *
   * The gateway publishes a session's frames under its RUNTIME id: `_event_frame(event, sid, payload)`
   * sets `params.session_id = sid` and `write_json` routes by `_sessions.get(sid)["transport"]`
   * (`tui_gateway/server.py:700-711`) — the same in-memory key the RPCs are resolved from. So once a
   * resume has replaced that id, a filter comparing ONLY the stored key drops every frame of the very
   * session it is watching: the stream goes silent and a completed turn looks truncated. A frame may
   * legitimately carry either identity (one emitted before the resume carries the old one), and an
   * event with no session at all is not another session's.
   */
  const frameBelongsTo = (stored: string, eventSessionId?: unknown): boolean => {
    const seen = String(eventSessionId ?? '');
    if (!seen) return true;
    const key = String(stored ?? '');
    // `leaseFor`, not `leases.get`: a freshly minted session's frames arrive under the runtime id this
    // app was answered (0.14.2 W1) before any resume has adopted a lease — filtering on the stored key
    // alone would drop every frame of the very turn that was just typed.
    return seen === key || seen === leaseFor(key);
  };

  /**
   * Adopt the runtime lease a resume answered with, and return the lease now in force. This map's only
   * writer. An answer naming NO id is not a lease — the stored key stands, because a resume whose
   * answer cannot be read must not point every later RPC at an empty string.
   */
  const adoptLease = (stored: string, answer: unknown): string => {
    const key = String(stored ?? '');
    const lease = String((answer as { session_id?: unknown } | null)?.session_id ?? '');
    if (key && lease) leases.set(key, lease);
    return leaseFor(key);
  };

  /**
   * 0.14.0 W1 — ONE resume in flight per stored key.
   *
   * Three call sites can be cold at once (the watcher's `activate`, a `prompt.submit`, an attach), and
   * two concurrent `session.resume`s for the same session are a HAZARD, not a retry budget: a second
   * caller awaits the one already in flight and receives the same lease. Cleared when it settles — a
   * failed resume is not a lease.
   */
  const singleFlightResume = (stored: string, run: () => Promise<string>): Promise<string> => {
    const key = String(stored ?? '');
    if (key) {
      const existing = inFlightResumes.get(key);
      if (existing) return existing;
    }
    const pending = run();
    if (key) {
      inFlightResumes.set(key, pending);
      const clear = () => {
        if (inFlightResumes.get(key) === pending) inFlightResumes.delete(key);
      };
      void pending.then(clear, clear);
    }
    return pending;
  };

  /** The COLD step's one resume: it names the STORED key and answers with the lease it minted. */
  const resumeColdSession = (live: DashboardSocket, stored: string, profile: string): Promise<string> =>
    singleFlightResume(stored, async () => {
      const answer = await live.rpc<Record<string, unknown>>('session.resume', {
        session_id: String(stored ?? ''),
        ...(profile ? { profile } : {}),
      });
      // 0.16.0 W1 — a resume RE-DELIVERS the still-open questions (`open_requests`).
      // 0.31.0 — the lease FIRST: a replayed open_request names the runtime id the resume just
      // minted, and the stored-key translation reads the lease map. (Before this the replay of a
      // real resume was stored under the lease and the card missed it as well.)
      const lease = adoptLease(stored, answer);
      adoptOpenRequests(answer);
      return lease;
    });

  /**
   * 0.14.0 W1 — ONE liveness step for EVERY session-scoped RPC, on the socket this client holds.
   *
   * The registry is the only discriminator: a `4001` / `session not found` means the gateway's
   * in-memory map does not hold this session, as opposed to `4007`/`4009` (this credential may not /
   * an interrupt is settling), which are never retried here.
   *
   * The retry carries the LEASE the resume returned, not the params as they arrived — otherwise the
   * retry goes out on the id the gateway has just replaced, which is exactly the second message's
   * `reject → resume → reject`. Exactly one resume and exactly one retry, then stop: a second cold
   * answer propagates, and nothing that is not cold is ever retried.
   */
  const withColdSession = async <T,>(
    method: string,
    params: Record<string, unknown>,
    profile: string,
  ): Promise<T> => {
    const live = await shared();
    const stored = String(params.session_id ?? '');
    const attempt = (lease: string) => live.rpc<T>(method, { ...params, session_id: lease });
    try {
      return await attempt(leaseFor(stored));
    } catch (error) {
      const normalized = normalizeError(error);
      // Not a cold session: surface it unchanged.
      if (!isColdSessionRpc(normalized)) throw normalized;
      // ONE resume …
      const lease = await resumeColdSession(live, stored, profile);
      // … and ONE retry, ON THE LEASE. A second failure propagates: no loop, no backoff, no third try.
      return await attempt(lease);
    }
  };

  /**
   * 0.13.0 W2 — the ATTACH RPCs' liveness step. 0.14.0 W1 moved the step itself into
   * `withColdSession`, so the attach path, the text path and the watcher share one rule; the sequence
   * the attach now produces CHANGED with it — the retry carries the lease the resume returned.
   */
  const attachRpc = async <T,>(
    method: string,
    params: Record<string, unknown>,
    profile: string,
  ): Promise<T> => withColdSession<T>(method, params, profile);

  /**
   * 0.43.0 — A FENCED SIDEBAR MUTATION OVER THE SOCKET (`session.mutate`).
   *
   * The REST PATCH requires the fencing identity (request_id + expected_revision) and refuses a
   * client that sends neither with 409 `client_upgrade_required` — which is what every mark-read
   * and mark-unread from this app had been getting, so the read watermark was NEVER written and the
   * unread dot could never light. The WS verb hands the FRESH fences back in its refusal
   * (`error.data.revision` / `execution_generation`, gateway/session_controls.py `mutate`), so one
   * retry with those is all a client needs.
   */
  const sidebarMutation = async (
    sessionId: string,
    payload: Record<string, unknown>,
    profile = '',
  ): Promise<void> => {
    const live = await shared();
    const request_id = `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const params = (revision: number, generation?: number) => ({
      session_id: sessionId,
      request_id,
      expected_revision: revision,
      ...(generation === undefined ? {} : { expected_generation: generation }),
      operation: 'sidebar',
      payload,
      ...(profile ? { profile } : {}),
    });
    try {
      await live.rpc('session.mutate', params(0));
    } catch (error) {
      const err = normalizeError(error);
      const data = err.data;
      const reason = String(data?.reason ?? '');
      const revision = Number(data?.revision);
      if ((reason === 'revision_conflict' || reason === 'stale_generation') && Number.isFinite(revision)) {
        const generation = Number(data?.execution_generation);
        await live.rpc('session.mutate', params(revision, Number.isFinite(generation) ? generation : undefined));
        return;
      }
      throw error;
    }
  };

  return {
    kind: 'dashboard',
    hasProfiles: true,

    /** 0.16.0 W3 — the one socket's own state; `false` before the first open. */
    get connected() {
      return socket !== null && !socket.closed;
    },

    async health() {
      // /api/status is the dashboard's public status route; a bearer'd /api/profiles would also
      // prove the credential, but the status dot must not depend on it.
      try {
        return await client.rail('all', { limit: 1 }).then(() => ({ status: 'ok', platform: 'hermes-dashboard', version: '' }));
      } catch (error) {
        const normalized = normalizeError(error);
        if (normalized.isAuth) throw normalized;
        throw normalized;
      }
    },

    async profiles() {
      const rows = await client.profiles();
      return rows.map((row: DashboardProfile) => ({
        name: row.name,
        label: row.label || row.name,
        isDefault: Boolean(row.is_default),
        hasAvatar: row.has_avatar ?? null,
        description: row.description,
        model: row.model ?? null,
        provider: row.provider ?? null,
        skillCount: row.skill_count,
        gatewayRunning: row.gateway_running,
      }));
    },

    async sessions(profile = '', limit = 200, offset = 0) {
      const body = await client.rail(profile || 'all', { limit, offset });
      return { data: (body.sessions ?? []).map(toHermesSession), total: body.total };
    },

    /**
     * The batched slices in one call. `recents` is the roster's feed; `cron` is where the job runs
     * live. Both are tagged with the profile they came from, which is what lets the roster group
     * without a per-profile fan-out (R9).
     */
    async sidebar(profile = 'all', limits: { recents?: number; cron?: number } = {}) {
      const body = await client.sidebar(profile, {
        recentsLimit: limits.recents ?? 50,
        cronLimit: limits.cron ?? 20,
      });
      const slice = (value: { sessions?: DashboardSession[] } | undefined) =>
        (value?.sessions ?? []).map(toHermesSession);
      return {
        recents: slice(body.recents),
        cron: slice(body.cron),
        messaging: slice(body.messaging),
        errors: body.errors ?? [],
      };
    },

    async searchMessages(query, profile = '', limit = 40) {
      return client.searchMessages(query, profile, limit);
    },

    /** The lazy page a row asks for when the user opens it. Cron runs are filtered by the roster. */
    async profileSessions(profile, limit = 25) {
      const body = await client.rail(profile || 'all', { limit, offset: 0 });
      return (body.sessions ?? []).map(toHermesSession);
    },

    /**
     * Archive one session. Through the state surface when the host mounts it — that is the route
     * that refuses a PINNED session out loud instead of silently archiving it — and through the
     * dashboard's own flags verb otherwise. One behaviour, two doors, never a second implementation.
     */
    async archiveSession(id, profile = '') {
      if (await stateUp()) {
        try {
          await client.stateArchive(id, profile);
          return;
        } catch (error) {
          const normalized = normalizeError(error);
          if (normalized.status !== 404) throw normalized; // 409 'pinned' is a refusal, not a fallback
          stateProbe = Promise.resolve(false);
        }
      }
      await client.patchFlags(id, { archived: true }, profile);
    },

    async deleteSession(id, profile = '') {
      if (await stateUp()) {
        try {
          await client.stateDelete(id, profile);
          return;
        } catch (error) {
          const normalized = normalizeError(error);
          if (normalized.status !== 404) throw normalized;
          stateProbe = Promise.resolve(false);
        }
      }
      await client.deleteSession(id, profile);
    },

    /** 0.9.0 D — the pane's own view filter, never a core mutation (the desktop's own rule). */
    async setHidden(id, hidden, profile = '') {
      await client.patchFlags(id, { hidden }, profile);
    },

    /** 0.9.0 D — the read watermark: `unread: true` is what the desktop's verb does. */
    async markUnread(id, profile = '') {
      await sidebarMutation(id, { unread: true }, profile);
    },

    /** 0.15.0 — mark read: the core stamps `last_read_at = now` for the whole lineage. */
    async markRead(id, profile = '') {
      await sidebarMutation(id, { unread: false }, profile);
    },

    /**
     * 0.9.0 G — `image.attach_bytes` over the WS channel the app already speaks. Reply is
     * `{attached, path, count, bytes, …}` (`tui_gateway/methods_prompt.py:849-877`).
     *
     * 0.13.0 W2 — rides `attachRpc`, so a cold session is resumed once and the attach retried once
     * (the liveness step the text path already had and this one never did).
     */
    async attachImage(sessionId, base64, filename, profile = '') {
      const result = await attachRpc<Record<string, unknown>>(
        'image.attach_bytes',
        {
          session_id: sessionId,
          content_base64: base64,
          filename,
          ...(profile ? { profile } : {}),
        },
        profile,
      );
      return { path: String(result.path ?? ''), count: Number(result.count ?? 0) };
    },

    /**
     * 0.9.0 H — `file.attach` (`tui_gateway/methods_prompt.py:938-959`): stages a non-image file into
     * the session workspace and returns the `@file:` ref the agent reads. `data_url` carries the
     * bytes because the phone has no gateway-visible path.
     *
     * 0.13.0 W2 — the voice note rides THIS call, and this is the path that was failing: same
     * resume-once/retry-once liveness step as the image path, on the same shared socket.
     */
    async attachFile(sessionId, dataUrl, name, profile = '') {
      const result = await attachRpc<Record<string, unknown>>(
        'file.attach',
        {
          session_id: sessionId,
          data_url: dataUrl,
          name,
          ...(profile ? { profile } : {}),
        },
        profile,
      );
      return {
        path: String(result.path ?? ''),
        refText: String(result.ref_text ?? ''),
        uploaded: result.uploaded === true,
      };
    },

    /** 0.9.0 D — `session.branch_stored`: a whole-session branch, server-side. */
    async branch(id, profile = '') {
      const live = await shared();
      const result = await live.rpc<Record<string, unknown>>('session.branch_stored', {
        session_id: id,
        ...(profile ? { profile } : {}),
      });
      const newId = String(result?.session_id ?? result?.id ?? '');
      if (!newId) return null;
      return { id: newId, title: (result?.title as string) ?? null, message_count: 0, last_active: Date.now() / 1000 };
    },

    /** The portable-preference document, or `null` when the state plugin is not mounted. */
    async preferences() {
      if (!(await stateUp())) return null;
      try {
        return await client.statePreferences('');
      } catch (error) {
        if (normalizeError(error).status === 404) {
          stateProbe = Promise.resolve(false);
          return null;
        }
        throw error;
      }
    },

    async putPreferences(patch) {
      if (!(await stateUp())) return null;
      try {
        return await client.statePutPreferences(patch, '');
      } catch (error) {
        if (normalizeError(error).status === 404) {
          stateProbe = Promise.resolve(false);
          return null;
        }
        throw error;
      }
    },

    async sessionTitle(id, profile = '') {
      try {
        const row = await client.session(id, profile);
        const title = (row?.title ?? '').trim();
        return title || null;
      } catch (error) {
        if (normalizeError(error).status === 404) return null;
        throw error;
      }
    },

    async messages(id, profile = '', limit = 200) {
      const body = await client.messages(id, profile, limit);
      return Array.isArray(body.messages) ? body.messages : [];
    },

    /** 0.45.0 — `commands.catalog` over the socket (the full palette with descriptions). */
    async commandsCatalog(sessionId, profile = '') {
      try {
        const live = await shared();
        return await live.rpc('commands.catalog', {
          ...(sessionId ? { session_id: sessionId } : {}),
          ...(profile ? { profile } : {}),
        });
      } catch {
        return null;
      }
    },

    /** 0.45.0 — GET /api/cron/jobs?profile — the Routines panel (tolerant row reader). */
    async cronJobs(profile = 'all') {
      try {
        const body = await client.cronJobs(profile);
        const rows = Array.isArray(body?.jobs) ? (body.jobs as Record<string, unknown>[]) : [];
        return rows.map((row) => ({
          id: String(row.id ?? row.job_id ?? ''),
          name: String(row.name ?? row.title ?? row.id ?? 'routine'),
          schedule: String(row.schedule ?? row.schedule_display ?? row.cron ?? ''),
          enabled: row.enabled !== false && row.paused !== true && row.status !== 'paused',
        }));
      } catch {
        return null;
      }
    },

    /**
     * 0.42.0 — the live truth for "is this session working": `session.active_list` over the shared
     * socket. The list rows' `is_active` is a 300-second window, so a finished turn kept spinning.
     */
    async activeList() {
      try {
        const live = await shared();
        const answer = await live.rpc<{ sessions?: unknown }>('session.active_list', {});
        const rows = Array.isArray(answer?.sessions) ? (answer.sessions as Record<string, unknown>[]) : [];
        lastActiveListError = '';
        return rows.map((row) => ({
          id: String(row.id ?? ''),
          sessionKey: String(row.session_key ?? row.id ?? ''),
          status: String(row.status ?? ''),
        }));
      } catch (error) {
        lastActiveListError = String((error as { message?: string })?.message ?? error);
        return null;
      }
    },

    /** 0.41.0 — the host file behind a `::preview{file=…}` widget, as a data URL. */
    async fileDataUrl(path) {
      try {
        return await client.fileDataUrl(path);
      } catch (error) {
        if (normalizeError(error).status === 404) return null;
        throw error;
      }
    },

    async rename(id, title, profile = '') {
      const body = await client.rename(id, title, profile);
      return String(body.title ?? title);
    },

    /**
     * 0.14.1 W1 — THE PROFILE GOES ON THE WIRE.
     *
     * The dashboard mints sessions over the WS RPC (there is no REST POST for sessions on that
     * surface), and this is the app's only create call site (`useRoster.createSession`, which
     * `app/index.tsx`'s "+ → new session" prompt calls with the profile the user picked). This
     * implementation used to take `title` alone and send `{title}`, so the profile every caller had in
     * hand was dropped one frame before the wire — the gateway then built the session in its LAUNCH
     * profile and 47 sessions on the user's phone landed under `default` (Crabby) whatever was picked.
     *
     * `_create_session` binds `_profile_home(profile := (params.get("profile") or "").strip() or None)`
     * (`tui_gateway/methods_session.py:334`), so the key is sent exactly when there is a profile to
     * send: an empty string would be read as `None` anyway, and the wire stays honest about what the
     * caller asked for — the rule is "omit the key", never `profile: ""`.
     *
     * The reply names the profile the session was actually BUILT under: `profile_name` =
     * `_response_profile_name(profile)` (`:373` fresh create, `:481` the idempotent retry), which is
     * `_response_profile_name` in `tui_gateway/server.py:545-553`. That is what this row carries — the
     * gateway's answer, not the app's request — because the app files the row under what the store got.
     */
    async createSession(title, profile = '') {
      const live = await shared();
      const asked = profile.trim();
      const params: Record<string, unknown> = {};
      if (title.trim()) params.title = title.trim();
      if (asked) params.profile = asked;
      const result = await live.rpc<Record<string, unknown>>('session.create', params);
      /**
       * 0.14.2 W1 — the STORED key is the id, not the runtime one.
       *
       * The gateway answers both. `session_id` is the runtime session every session-scoped RPC is
       * keyed by; `stored_session_id` is the key the roster lists and the only id the REST transcript
       * route can resolve. Opening the thread on the runtime id guaranteed a `404 Session not found`
       * on the first read — a new chat that could not show its own first answer.
       *
       * The runtime id is not discarded: it is the LEASE, remembered module-wide (see
       * `rememberMintedLease`) so the thread's own Backend instance — a different object, and the one
       * that sends `prompt.submit` — names it on the wire. Without it the first turn would be submitted
       * against a stored key the gateway has no runtime for, and the row does not exist yet to resume.
       *
       * An older gateway answers only `session_id`: that is what gets used, and the draft mark below
       * still covers the window in which the row is not yet written.
       */
      const runtime = String(result.session_id ?? result.id ?? '');
      const stored = typeof result.stored_session_id === 'string' ? result.stored_session_id.trim() : '';
      const id = stored || runtime;
      if (!id) throw new ApiError(t.errors.server(500, t.errors.sessionNoId), { kind: 'http', status: 500 });
      if (stored && runtime) rememberMintedLease(stored, runtime);
      // 0.13.0 W3 — the id is REAL to this app and not yet real to the gateway. Mark it a draft, so a
      // 404 on the first read renders an empty thread instead of an error card. Cleared by the thread
      // screen on the first successful read or submit.
      markDraftSession(id);
      /**
       * 0.14.1 W1 — R3: what the gateway REPORTED, never what was asked for. `null` means the reply
       * carried no `profile_name` at all (an older gateway, or the legacy surface) — an unknown, and
       * the caller decides what to say about it; nothing is invented here, and nothing is thrown: a
       * create the gateway answered is a create that succeeded.
       */
      const reported = typeof result.profile_name === 'string' ? result.profile_name.trim() : '';
      return {
        id,
        title: title.trim() || null,
        message_count: 0,
        last_active: Date.now() / 1000,
        profile: reported || null,
      };
    },

    /**
     * 0.11.0 R7 (§R7.e) — the turn is SUBMITTED on the socket this screen already holds, and the
     * returned handle keeps its `{close}` shape.
     *
     * What changed from 0.10.0 and why: the per-turn socket is FOLDED IN rather than run alongside the
     * subscription (§10.11 — one socket per mounted thread screen). Paint is the SUBSCRIPTION's job
     * (`watchSession` routes every frame of this session through the same handlers), so a turn started
     * here and a turn started on another machine take ONE code path. This method owns exactly two
     * things: the `prompt.submit` that starts the turn, and the END of it —
     *
     *   * `message.complete` is a completed turn;
     *   * a socket close without one is a TRUNCATED reply. `sawCompletion` used to be computed and then
     *     thrown away (`void sawCompletion`), which painted a mid-turn disconnect as a normal end of
     *     turn, while the comment above it promised the caller was told "never silently".
     */
    chatStream(sessionId, text, handlers, profile = '') {
      /**
       * 0.26.0 W1 — THE ADMISSION KEY, and why the first message of every new session was refused.
       *
       * The gateway's admission path (`gateway/session_controls.py::submission`) refuses a
       * `prompt.submit` that carries no client request identity:
       *
       *     request_id = params.get('submission_id') or params.get('input_id')
       *     if not isinstance(request_id, str) or not request_id:
       *         raise AuthorityRefusal('invalid_params')
       *
       * `invalid_params` reaches the user as JSON-RPC **4001** — the same code the in-memory session
       * map miss uses, which is why it read as a cold-session bug. It is not one, and it is not the
       * network: the key is required at PARAM level, before any session is looked up. Measured
       * against the real handler, the shape this file used to send (`{session_id, text}`) answers
       * `{"code":4001,"message":"invalid_params"}` and the same shape with a `submission_id` passes
       * the gate. `session.create` and `profiles.list` take no such key, so the roster loads and a
       * new chat opens — only the SEND was refused.
       *
       * One id per SEND, minted here and carried by every attempt of that send: the cold-session
       * retry below spreads the same params, so a resume-and-retry replays ONE admission instead of
       * asking for two. `(principal, session, request_id)` is UNIQUE in `session_admissions`, so the
       * key must not be reused across sends either — hence the counter, not a timestamp alone.
       */
      const submissionId = `pm-${Date.now().toString(36)}-${(submissionSeq += 1).toString(36)}`;
      let live: DashboardSocket | null = null;
      let settled = false;
      let sawCompletion = false;
      const offs: (() => void)[] = [];

      const finish = (aborted: boolean) => {
        if (settled) return;
        settled = true;
        for (const off of offs.splice(0)) off();
        offDeath();
        handlers.onClose({ aborted });
      };

      const offDeath = onSocketDeath(() => {
        if (!settled && !sawCompletion) finish(true);
      });

      void (async () => {
        try {
          live = await shared();
          offs.push(
            live.on('message.complete', (event) => {
              // 0.14.0 W1 — the lease counts as this session too: the gateway publishes frames under the
              // RUNTIME id, which a resume has replaced.
              if (!frameBelongsTo(sessionId, event.sessionId)) return;
              sawCompletion = true;
              finish(false);
            }),
            live.on('turn.error', (event) => {
              if (!frameBelongsTo(sessionId, event.sessionId)) return;
              routeEvent(event, handlers); // handlers.onError for this frame
            }),
          );
          handlers.onOpen?.();
          /**
           * 0.14.0 W1 — the TEXT path's liveness step. This is the RPC the user's SECOND message
           * rides, and it had none: a cold session answered `4001` and the sentence was gone. It now
           * goes through the same one-resume/one-retry step as the attach RPCs — and, like them, the
           * retry carries the lease the resume returned.
           */
          await withColdSession(
            'prompt.submit',
            { session_id: sessionId, text, submission_id: submissionId, ...(profile ? { profile } : {}) },
            profile,
          );
        } catch (error) {
          handlers.onError(normalizeError(error));
          finish(false);
        }
      })();

      return {
        close: (options?: { interrupt?: boolean }) => {
          /**
           * 0.23.3 — LEAVING IS NOT STOPPING.
           *
           * `close()` used to do both: drop the stream AND send `session.interrupt`. The screen's
           * unmount cleanup calls it, so the back button, opening another thread, a profile switch or
           * an app kill each killed the running turn — the phone's version of "closing the tab kills
           * the work". The turn belongs to the GATEWAY, not to this screen: the gateway already keeps
           * a clientless turn alive and the next mount follows it through `watchSession`.
           *
           * So the interrupt is now the caller's explicit choice. `{ interrupt: false }` unsubscribes
           * and says NOTHING to the server — not even `onClose({ aborted: true })`, which would paint
           * a live turn as truncated. The Stop button stays `close()`, whose default is unchanged.
           */
          if (options?.interrupt === false) {
            if (!settled) {
              settled = true;
              for (const off of offs.splice(0)) off();
              offDeath();
            }
            return;
          }
          const target = live;
          if (target && !target.closed) {
            // 0.14.0 W1 — the interrupt is session-scoped too, so it names the LEASE: an interrupt sent
            // on a replaced id is rejected and the turn keeps running.
            void target.rpc('session.interrupt', { session_id: leaseFor(sessionId) }).catch(() => undefined);
          }
          finish(true);
        },
      };
    },

    /**
     * 0.11.0 R7 — attach this device to a session's live frames, and CATCH UP when the connection
     * comes back.
     *
     * Three defects, one symptom ("your responses and reasoning should show up on the conversation in
     * real time, it should not need a refresh — exit session and come back in"):
     *
     *   a. nothing was subscribed. The gateway routes events to the SESSION's transport, and a socket
     *      receives a session's frames only after attaching to it. Attach is ADDITIVE by construction
     *      (`_rebind_live_transport`: "Attach a live peer without displacing existing subscribers"), so
     *      this never steals the desktop's view — see §R7.d, which is the server's own policy, untouched.
     *   b. `reasoning.delta` was emitted by the gateway and dropped by the client's five-case switch.
     *   c. a dropped socket was reported as a finished turn.
     *
     * ONE SOCKET: listeners first, THEN `session.activate` — a frame must never arrive before something
     * is listening. `omit_messages: true` because this device already read the history over REST.
     */
    async watchSession(sessionId, handlers, profile = '') {
      let offs: (() => void)[] = [];
      let closed = false;
      /** The highest `seq` seen — the watermark a reconnect replays from. */
      let lastSeen = 0;
      /** The server process's seq numbering (`gateway.ready`'s `replay_epoch`). */
      let epoch = '';
      let offDeath: (() => void) | null = null;

      const catchUp = async (live: DashboardSocket) => {
        // Nothing was seen yet: this is a fresh attach, and the history came from the REST read.
        if (lastSeen <= 0) return;
        try {
          const answer = await live.rpc<{
            events?: unknown;
            latest_seq?: unknown;
            truncated?: unknown;
            epoch?: unknown;
          }>('session.events.since', { session_id: leaseFor(sessionId), last_seen: lastSeen });
          if (answer.truncated === true) {
            // Past the ring window: a REFETCH, never a stitched replay with a hole in it.
            lastSeen = Number(answer.latest_seq ?? 0) || lastSeen;
            handlers.onRefetch?.('truncated');
            return;
          }
          if (epoch && String(answer.epoch ?? '') && String(answer.epoch) !== epoch) {
            epoch = String(answer.epoch);
            lastSeen = 0;
            handlers.onRefetch?.('epoch');
            return;
          }
          const frames = Array.isArray(answer.events) ? answer.events : [];
          for (const frame of frames) {
            const event = frame as { type?: unknown; payload?: unknown; session_id?: unknown; seq?: unknown };
            route(event as never);
          }
          // 0.16.0 W1 — the third replay door: `session.events.since` also carries open_requests.
          adoptOpenRequests(answer);
          const latest = Number(answer.latest_seq ?? 0);
          if (Number.isFinite(latest)) lastSeen = Math.max(lastSeen, latest);
        } catch {
          /* a catch-up that cannot answer must not break the watcher */
        }
      };

      const route = (event: { type: string; payload: Record<string, unknown>; sessionId?: string; seq?: number }) => {
        if (closed) return;
        if (event.type === 'gateway.ready') {
          // The FIRST frame of every connection (ws.py:367) — the reconnect signal. A changed epoch
          // means the gateway restarted and this device's seq watermark means nothing any more.
          const next = String(event.payload.replay_epoch ?? '');
          if (epoch && next && next !== epoch) {
            epoch = next;
            lastSeen = 0;
            handlers.onRefetch?.('epoch');
            return;
          }
          if (next) epoch = next;
          void catchUp(liveRef);
          return;
        }
        // FILTER BY SESSION: this socket also carries whatever else the app does, and another
        // session's frames must change nothing here.
        if (!frameBelongsTo(sessionId, event.sessionId)) return;
        if (typeof event.seq === 'number') lastSeen = Math.max(lastSeen, event.seq);
        routeEvent(event, handlers);
      };

      let liveRef: DashboardSocket;
      const listen = (live: DashboardSocket) => {
        liveRef = live;
        offs = [
          live.on('message.delta', route),
          live.on('message.complete', route),
          live.on('tool.start', route),
          live.on('tool.complete', route),
          live.on('reasoning.delta', route),
          live.on('turn.error', route),
          live.on('gateway.ready', route),
        ];
      };

      /**
       * `session.activate` can fail TRANSIENTLY, and that is not an error card: `_reattach_refusal`
       * answers `4007 "session no longer live; retry resume"` and `4009 "session disconnect interrupt
       * settling"` (`session_lifecycle.py:819-827`). On 4007 fall back to `session.resume`; on 4009
       * retry once after a short delay; on anything else the thread simply stays readable without a
       * subscription. A watcher that cannot attach must not look broken.
       *
       * 0.14.0 W1 adds the THIRD branch: `4001` is the registry's own answer — the gateway's in-memory
       * map does not hold this session, and a watcher cannot attach to what it does not hold. ONE
       * resume, then ONE `session.activate` ON THE LEASE it returned; a second refusal is a broken
       * subscription, not a retry budget. Both resumes ride the same single-flight home, so a cold
       * `activate` and a cold `prompt.submit` for one session can never mint two leases on the wire.
       */
      const activate = async (live: DashboardSocket) => {
        // 0.14.0 W1 — the FIRST attempt names the lease in force, not the stored key: once a resume has
        // replaced the session's runtime id, the old one is dead on every path.
        const params = { session_id: leaseFor(sessionId), omit_messages: true, ...(profile ? { profile } : {}) };
        try {
          // 0.16.0 W1 — `session.activate` re-delivers `open_requests` (`server_requests.py:15-16`).
          adoptOpenRequests(await live.rpc('session.activate', params));
          return;
        } catch (error) {
          const normalized = normalizeError(error);
          /**
           * 0.37.0 — THE AUTHORITY REFUSES `session.activate` WITH -32601.
           *
           * `session.activate` is a LEGACY-sidecar verb; the session authority answers the whole
           * `session.*` namespace itself and never falls back (tui_gateway/ws_legacy_fallback.py).
           * The old first call therefore died here and the watcher gave up: this socket was never
           * attached to the live session's event stream, and the answer's `open_requests` — the
           * authority's own snapshot, which is where a clarify asked on a PLATFORM turn (Desktop,
           * Telegram…) lives — was never read. `session.resume` is the authority's attach verb: it
           * joins the transport AND returns the snapshot, so it replaces the failed activate.
           */
          if (normalized.status === -32601 || /method not found/i.test(`${normalized.detail ?? ''} ${normalized.message}`)) {
            try {
              const answer = await live.rpc<Record<string, unknown>>('session.resume', {
                session_id: leaseFor(sessionId),
                omit_messages: true,
                ...(profile ? { profile } : {}),
              });
              // The lease first: the replayed open_requests name the runtime id this answer carries.
              adoptLease(sessionId, answer);
              adoptOpenRequests(answer);
              return;
            } catch {
              handlers.onUnavailable?.();
              return;
            }
          }
          if (isColdSessionRpc(normalized)) {
            try {
              const lease = await resumeColdSession(live, sessionId, profile);
              adoptOpenRequests(await live.rpc('session.activate', { ...params, session_id: lease }));
              return;
            } catch {
              handlers.onUnavailable?.();
              return;
            }
          }
          if (normalized.status === 4007) {
            try {
              /**
               * 0.13.0 W2 — this branch exists for the gateway's own sentence (`4007 session no longer
               * live; retry resume`).
               *
               * 0.14.0 W1 — its resume is no longer a DISCARDED call: the answer's `session_id` is the
               * new runtime lease, and it is adopted through the same single-flight home as the cold
               * step, so this watcher and every later RPC for the session send it.
               */
              await singleFlightResume(sessionId, async () => {
                const answer = await live.rpc<Record<string, unknown>>('session.resume', {
                  session_id: sessionId,
                  ...(profile ? { profile } : {}),
                });
                const lease = adoptLease(sessionId, answer);
                // 0.37.0 — this resume IS the attach too: its answer carries the open questions
                // (an authority-backed gateway answers `session.resume` itself). Dropping them is
                // how a clarify asked before the viewer attached stayed invisible on the thread.
                adoptOpenRequests(answer);
                return lease;
              });
              return;
            } catch {
              handlers.onUnavailable?.();
              return;
            }
          }
          if (normalized.status === 4009) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            try {
              await live.rpc('session.activate', params);
              return;
            } catch {
              handlers.onUnavailable?.();
              return;
            }
          }
          handlers.onUnavailable?.();
        }
      };

      const live = await shared();
      listen(live);
      await activate(live);
      // A dead socket is re-attached on a FRESH one: `shared()` sees `socket.closed` and opens again,
      // and its `gateway.ready` frame drives the epoch check and the replay-watermark catch-up.
      offDeath = onSocketDeath(() => {
        if (closed) return;
        void (async () => {
          try {
            for (const off of offs.splice(0)) off();
            const next = await shared();
            listen(next);
            await activate(next);
          } catch {
            handlers.onUnavailable?.();
          }
        })();
      });

      return {
        close() {
          if (closed) return;
          closed = true;
          for (const off of offs.splice(0)) off();
          offDeath?.();
          offDeath = null;
        },
      };
    },

    /**
     * 0.11.0 R5 — the server's own completer, over the shared socket. No new connection (§10.10) and
     * no new dependency: `complete.*` is a WS method with no HTTP route.
     */
    async completeSlash(sessionId, text, profile = '') {
      const live = await shared();
      const result = await live.rpc<{ items?: unknown; replace_from?: unknown }>('complete.slash', {
        text,
        session_id: sessionId,
        ...(profile ? { profile } : {}),
      });
      const raw = Array.isArray(result.items) ? result.items : [];
      return {
        items: raw.map(toSlashItem).filter((item): item is SlashItem => item !== null),
        replaceFrom: Number(result.replace_from),
      } satisfies SlashCompletion;
    },

    /**
     * 0.11.0 R6 (approach A) — run one command.
     *
     * `prompt.submit` has NO slash handling at all: the word "slash" does not occur once in
     * `tui_gateway/methods_prompt.py`, and nothing downstream of it parses a leading `/`. Slash
     * commands are dispatched by separate, CLIENT-CALLED RPCs — `slash.exec`
     * (`methods_tools.py:1113`) and `command.dispatch` (`:1093`) — and that file states the contract in
     * as many words: *"Recognized skills keep the 4018 gate so clients command.dispatch."*
     *
     * So: `slash.exec` FIRST, and `command.dispatch` exactly once on that documented 4018. The retry
     * exists only for the skill path — `slash.exec` already routes pending-input commands and bundles
     * to `command.dispatch` itself (`:1132-1137`).
     */
    async runSlashCommand(sessionId, command, profile = '') {
      const live = await shared();
      const cleaned = String(command ?? '').trim();
      const body = cleaned.replace(/^\//, '');
      const [name = '', ...rest] = body.split(/\s+/);
      const arg = rest.join(' ');
      const scope = profile ? { profile } : {};
      try {
        const result = await live.rpc<Record<string, unknown>>('slash.exec', {
          command: cleaned,
          session_id: sessionId,
          ...scope,
        });
        return { output: commandText(result) };
      } catch (error) {
        const normalized = normalizeError(error);
        if (normalized.status !== 4018) throw normalized;
        const dispatched = await live.rpc<Record<string, unknown>>('command.dispatch', {
          name,
          arg,
          session_id: sessionId,
          ...scope,
        });
        return { output: commandText(dispatched) };
      }
    },

    // ──────────────────────────────── 0.16.0 W1: the interactive surface ──

    /**
     * The open request for a session. Reads the module store, so a card paints whether the frame came
     * in on this screen's socket or on one another screen opened.
     */
    pendingRequestFor(sessionId) {
      // A request can land before its lease is adopted (a replay racing the resume answer): try the
      // stored key first, then the lease the stored key currently answers to.
      return liveRequestFor(sessionId) ?? liveRequestFor(leaseFor(sessionId));
    },

    /**
     * Answer a whole request, then forget it.
     *
     * The response frame carries the REQUEST's id (`srq-…`) — never a `pm<n>` — which is the whole
     * reason two pending approvals cannot settle each other. `expired` is returned when no socket is
     * open: the request is settled locally anyway (a card the user has answered must not stay up), but
     * the caller is told the frame did not go out, so a screen can re-read rather than pretend.
     */
    async answerRequest(id, result) {
      const request = liveRequests().byId[id];
      const live = socket && !socket.closed ? socket : null;
      if (!live) {
        settleLiveRequest(id);
        return 'expired';
      }
      live.respond(id, result);
      settleLiveRequest(id);
      void request;
      return 'sent';
    },

    /**
     * Lock one question of a batch. The server's `remaining` list is the caller's state: the last lock
     * resolves the request server-side, so this also settles the card when `remaining` is empty.
     */
    async lockQuestion(id, questionId, answer) {
      const live = await shared();
      const answerBody = await live.lockClarify(id, questionId, answer);
      const status = String(answerBody.status ?? 'ok');
      const remaining = Array.isArray(answerBody.remaining) ? answerBody.remaining.map(String) : [];
      if (status === 'ok') {
        lockLiveAnswer(id, questionId, answer);
        if (!remaining.length) settleLiveRequest(id);
      } else if (status === 'expired') {
        settleLiveRequest(id);
      }
      return { status, remaining };
    },

    // ──────────────────────────────── 0.16.0 W2: the agent panel ──

    /**
     * `subagent.list` — the live children owned by ONE session. The gateway scopes this itself
     * ("other sessions' children never leak", contracts/profiles_vault_complete_foreign_subagents.py:668),
     * so the session id is the only argument that matters.
     */
    async subagents(sessionId, profile = '') {
      const live = await shared();
      const answer = await live.rpc<Record<string, unknown>>('subagent.list', {
        session_id: sessionId,
        ...(profile ? { profile } : {}),
      });
      return normaliseSubagents(answer);
    },

    /** `subagent.tail` — text, clipped to the wire's own 16 KiB window by `normaliseTail`. */
    async subagentTail(sessionId, subagentId, profile = '') {
      const live = await shared();
      const answer = await live.rpc<Record<string, unknown>>('subagent.tail', {
        session_id: sessionId,
        subagent_id: subagentId,
        ...(profile ? { profile } : {}),
      });
      return normaliseTail(answer);
    },

    /**
     * `subagent.steer` — text queued into a live child. `queued` is NOT `delivered`
     * (`contracts/billing_delegation_pets.py:410-415`); the sheet says "queued", never "sent".
     */
    async steerSubagent(sessionId, subagentId, text, profile = '') {
      const live = await shared();
      const answer = await live.rpc<Record<string, unknown>>('subagent.steer', {
        session_id: sessionId,
        subagent_id: subagentId,
        text,
        ...(profile ? { profile } : {}),
      });
      return { status: String(answer.status ?? 'queued') };
    },

    /** `subagent.interrupt` — hard-interrupt one child; `found:false` means it already finished. */
    async interruptSubagent(sessionId, subagentId, profile = '') {
      const live = await shared();
      const answer = await live.rpc<Record<string, unknown>>('subagent.interrupt', {
        session_id: sessionId,
        subagent_id: subagentId,
        ...(profile ? { profile } : {}),
      });
      return { found: answer.found === true };
    },

    /** `session.interrupt` — the same verb the composer's Stop uses, on the current lease. */
    async interruptSession(sessionId, profile = '') {
      const live = await shared();
      await live.rpc('session.interrupt', {
        session_id: leaseFor(sessionId),
        ...(profile ? { profile } : {}),
      });
    },

    // ──────────────────────────────── 0.16.0 W4: models and effort ──

    /**
     * `model.options` — the provider/model inventory. `explicit_only` is NOT sent: the picker is for
     * a human, so unconfigured providers are part of the answer the server chose to give.
     */
    async modelOptions(sessionId = '', profile = '') {
      const live = await shared();
      const answer = await live.rpc<Record<string, unknown>>('model.options', {
        ...(sessionId ? { session_id: leaseFor(sessionId) } : {}),
        ...(profile ? { profile } : {}),
      });
      return normaliseModelOptions(answer);
    },

    /** `config.get` — one key, the server's own shape (`{value}` for `reasoning`). */
    async configGet(key, sessionId = '') {
      const live = await shared();
      return live.rpc<Record<string, unknown>>('config.get', {
        key,
        ...(sessionId ? { session_id: leaseFor(sessionId) } : {}),
      });
    },

    /**
     * `config.set` — the write the desktop's own `/model` and `/reasoning` use. The answer is the
     * SERVER's (`{key, value, warning?, confirm_required?, deferred?}`), returned untouched: a picker
     * that trusts its own guess is how a UI ends up disagreeing with the agent.
     */
    async configSet(key, value, options = {}) {
      const live = await shared();
      return live.rpc<Record<string, unknown>>('config.set', {
        key,
        value: value as never,
        ...(options.sessionId ? { session_id: leaseFor(options.sessionId) } : {}),
        ...(options.scope ? { scope: options.scope } : {}),
      });
    },

    /** The effort level in force, read from `config.get reasoning` (never from local state). */
    async currentEffort(sessionId = '') {
      try {
        const live = await shared();
        const answer = await live.rpc<Record<string, unknown>>('config.get', {
          key: 'reasoning',
          ...(sessionId ? { session_id: leaseFor(sessionId) } : {}),
        });
        return effortOf(answer);
      } catch {
        return '';
      }
    },

    async avatar(profile) {
      try {
        const live = await shared();
        return await client.asset(live, profile);
      } catch {
        // An avatar is decoration: a failure must never surface as an error card.
        return null;
      }
    },

    /** The host's tailnet peers (0.7.0). Any refusal is normalised to `available: false`. */
    async tailscalePeers() {
      try {
        return normalizePeers(await client.tailscalePeers());
      } catch (error) {
        return normalizePeers({ available: false, reason: normalizeError(error).status === 404 ? 'unsupported' : 'error' });
      }
    },

    createProfile(input) {
      return client.createProfile(input);
    },

    resetTransport() {
      try {
        socket?.close();
      } catch {
        /* already gone — closing it twice is the normal case here */
      }
      /**
       * The memo is what made the corpse reusable: `socketPromise` is only replaced when `socket` is
       * already falsy, and `state.closed` never flips for a socket the OS killed while the app was
       * suspended. Clearing both is the whole fix.
       */
      socket = null;
      socketPromise = null;
    },

    dispose() {
      try {
        socket?.close();
      } catch {
        /* already gone */
      }
      socket = null;
      socketPromise = null;
      // Nobody can hear a death that happens after the screen is gone.
      deathHandlers.clear();
    },
  };
}

// ───────────────────────────────────────────────── legacy :9222 ──

function createGatewayBackend(settings: Settings, transport: typeof xhrTransport): Backend {
  const api = createApi(settings, { transport });

  return {
    kind: 'gateway',
    hasProfiles: false,
    /** No socket on this surface, so nothing can be "closed" in the WS sense. */
    get connected() {
      return true;
    },
    health: (profile = '') => api.health(profile),

    async profiles() {
      // The api_server has no profile route: the roster falls back to the declared contacts.
      return [];
    },

    async sessions(profile = '', limit = 200, offset = 0) {
      const body = await api.listSessions(profile, limit, offset);
      return { data: body.data ?? [], total: undefined };
    },

    /**
     * The legacy surface has no batched sidebar. Its flat list is what stands in for `recents`, so
     * the roster keeps ONE code path: the api_server's list carries no `source`, so nothing is
     * classified as a cron run here — and the surface has no cron slice to misread either.
     */
    async sidebar(profile = '') {
      const body = await api.listSessions(profile, 100, 0);
      const rows = (body.data ?? []).map((row) => ({ ...row, profile: row.profile ?? (profile || 'default') }));
      return { recents: rows, cron: [], messaging: [], errors: [] };
    },

    async searchMessages() {
      // Message bodies are not searchable on the api_server surface; the metadata sweep is all the
      // search is there, and saying so beats issuing a request that cannot answer.
      return [];
    },

    async profileSessions(profile = '', limit = 25) {
      const body = await api.listSessions(profile, limit, 0);
      return (body.data ?? []).map((row) => ({ ...row, profile: row.profile ?? (profile || 'default') }));
    },

    /**
     * 0.9.0 Phase A — archive, routed at the SAME verbs the dashboard uses.
     *
     * The `501 archiveUnsupported` stub that used to live here was a refusal without a request: it
     * could not tell "this surface has no such route" from "this host changed". It is now an attempt
     * through this surface's own credential and error ladder, and a `404` — the measured answer that
     * this host does not mount the dashboard's plugin routes — is turned into the same sentence the
     * button shows, so what the UI promises and what the call answers cannot drift.
     */
    archiveSession(id, profile = '') {
      return stateVerb(
        () => api.stateCall(`/sessions/${encodeURIComponent(id)}/archive`, { method: 'POST' }, profile),
        () => new ApiError(t.errors.server(501, t.errors.archiveUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** 0.9.0 Phase A — delete, the same way (and the same single irreversible verb). */
    deleteSession(id, profile = '') {
      return stateVerb(
        () => api.stateCall(`/sessions/${encodeURIComponent(id)}/delete`, { method: 'POST' }, profile),
        () => new ApiError(t.errors.server(501, t.errors.deleteUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** 0.9.0 D — the hide flag is a dashboard route; this surface answers 501 out loud. */
    setHidden() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.flagsUnsupported), { kind: 'http', status: 501 }),
      );
    },

    markUnread() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.flagsUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** 0.15.0 — same surface, same 501: the RPC gateway has no flag write. */
    markRead() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.flagsUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** 0.9.0 G/H — the attach RPCs are WS methods; only the dashboard surface speaks that channel. */
    attachImage() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.attachUnsupported), { kind: 'http', status: 501 }),
      );
    },

    attachFile() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.attachUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** 0.9.0 D — branching needs the WS RPC channel, which only the dashboard surface speaks. */
    branch() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.branchUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /** No plugin routes on this surface either: a `404` is reported as "not mounted", never thrown. */
    async preferences() {
      try {
        return await api.stateCall<PreferenceDocument>('/preferences', { method: 'GET' }, '');
      } catch (error) {
        if (normalizeError(error).status === 404) return null;
        throw error;
      }
    },

    async putPreferences(patch) {
      try {
        return await api.stateCall<PreferenceDocument>(
          '/preferences',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) },
          '',
        );
      } catch (error) {
        if (normalizeError(error).status === 404) return null;
        throw error;
      }
    },

    async sessionTitle(id, profile = '') {
      // No session-detail route on this surface; the title travels as a route param instead.
      void id;
      void profile;
      return null;
    },

    async messages(id, profile = '', limit = 200) {
      const body = await api.messages(id, profile, limit);
      return Array.isArray(body.data) ? body.data : [];
    },

    /** 0.41.0 — the legacy surface has no file route: the preview card says so. */
    async fileDataUrl() {
      return null;
    },

    /** 0.42.0 — no `session.active_list` on the legacy surface: the caller falls back to `is_active`. */
    async activeList() {
      return null;
    },

    /** 0.45.0 — no cron surface on the legacy path. */
    async cronJobs() {
      return null;
    },

    /** 0.45.0 — no catalog surface on the legacy path. */
    async commandsCatalog() {
      return null;
    },

    rename() {
      return Promise.reject(new ApiError(t.errors.server(501, t.errors.renameUnsupported), { kind: 'http', status: 501 }));
    },

    async createSession(title, profile = '') {
      const body = await api.createSession(title, profile);
      // 0.13.0 W3 — the same mark on the legacy surface: this is still the APP's own mint, and the
      // registry follows the mint wherever it happens.
      if (body?.session?.id) markDraftSession(body.session.id);
      return body.session;
    },

    chatStream: (sessionId, text, handlers, profile = '') => api.chatStream(sessionId, text, handlers, profile),

    /**
     * 0.11.0 R7 — no WS event channel on this surface, so there is nothing to subscribe TO. It
     * resolves to a watcher that does nothing rather than throwing: the thread stays readable, which is
     * the same rule the dashboard path follows when an attach is refused.
     */
    watchSession: () => Promise.resolve({ close: () => undefined }),

    /** 0.11.0 R5 — `complete.*` is a WS method; this surface answers "no items", never an error. */
    completeSlash: () => Promise.resolve({ items: [], replaceFrom: 1 }),

    /** 0.11.0 R6 — same: the dispatch RPCs are WS-only, and the refusal is said out loud. */
    runSlashCommand() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.attachUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /**
     * 0.16.0 W1 — the api_server surface cannot carry a server→client request at all (it declares
     * `audio_api: False, realtime_voice: False` and has no socket), so there is never one to render.
     * `null` is an answer here, not a failure: the thread simply shows no card.
     */
    pendingRequestFor: () => null,

    /**
     * 0.16.0 W1 — nothing to answer ON this surface. Reported as `expired` rather than thrown: a
     * screen must be able to dismiss a stale card without an error path of its own.
     */
    answerRequest: () => Promise.resolve('expired'),

    lockQuestion: () => Promise.resolve({ status: 'expired', remaining: [] }),

    /** 0.16.0 W2/W3/W4/W5 — every one of these is a WS method with no HTTP route on this surface. */
    subagents: () => Promise.resolve(normaliseSubagents({})),
    subagentTail: () => Promise.resolve({ available: false, text: '', truncated: false }),
    steerSubagent: () => Promise.resolve({ status: 'rejected' }),
    interruptSubagent: () => Promise.resolve({ found: false }),

    async interruptSession(sessionId, profile = '') {
      // The legacy surface HAS an interrupt: the SSE stream's own Stop aborts the request, and this
      // route is the closest equivalent (`POST /api/sessions/{id}/chat` has no cancel verb).
      void sessionId;
      void profile;
    },

    modelOptions: () => Promise.resolve(normaliseModelOptions({})),
    configGet: () => Promise.reject(new ApiError(t.errors.server(501, t.errors.attachUnsupported), { kind: 'http', status: 501 })),
    configSet: () => Promise.reject(new ApiError(t.errors.server(501, t.errors.attachUnsupported), { kind: 'http', status: 501 })),
    currentEffort: () => Promise.resolve(''),

    avatar: () => Promise.resolve(null),

    /** No such route on the api_server surface, and no profiles at all: say so without a request. */
    tailscalePeers: () => Promise.resolve(normalizePeers({ available: false, reason: 'unsupported_surface' })),

    createProfile() {
      return Promise.reject(
        new ApiError(t.errors.server(501, t.errors.profileCreateUnsupported), { kind: 'http', status: 501 }),
      );
    },

    /**
     * 0.23.1 — the legacy surface has no shared socket: every call is its own `fetch`, so there is
     * nothing to drop and a reconnect is just the next request.
     */
    resetTransport: () => undefined,

    dispose: () => undefined,
  };
}
