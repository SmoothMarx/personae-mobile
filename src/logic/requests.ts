/**
 * 0.16.0 W1 — server→client requests, as DATA (no React Native, no network).
 *
 * The gateway can ask the client a question mid-turn. Two methods matter to this app today —
 * `clarify` and `approval` — and they are the same object with different bodies, which is why this
 * module normalises both into one `PendingRequest` and the screen (src/RequestCard.tsx) has one
 * renderer.
 *
 * Every shape below is read from the serving code, not invented:
 *
 *   capability      `client.capabilities {server_requests:true}` ->
 *                   `{server_requests:[…], declines_not_shown:true}`
 *                   tui_gateway/methods_voice.py:443-450, contracts/liveness.py:29-42
 *   request frame   `{jsonrpc:"2.0", id:"srq-<12hex>", method:"clarify"|"approval",
 *                     params:{session_id, …}}`
 *                   ServerRequest.frame (tui_gateway/server_requests.py:82-85)
 *   clarify params  `{session_id, questions:[{qid, question, choices|null, multi_select}],
 *                     answers?}`  contracts/server_requests.py:34-55
 *   clarify result  `{answers:{qid:string|null}}`; a result with NO `answers` key = cancel-all
 *                   server_requests.py:265-290
 *   lock            `clarify.lock {request_id, question_id, answer}` ->
 *                   `{status:"ok"|"expired", remaining:[qid…]}`  contracts/prompt_voice.py:253-274
 *   approval params `{request_id, command, description, choices, allow_session, allow_permanent,
 *                     smart_denied, tool_name, gateway_session_id}`
 *                   contracts/server_requests.py:169-183
 *   approval result `{choice, all}`  contracts/server_requests.py:186-188
 *   withdrawal      event `request.cancel {id, method, reason}` (contracts/server_requests.py:369-375)
 *   replay          `open_requests` on session.activate / session.resume / session.events.since
 *                   (server_requests.py:15-16, 350-357)
 *
 * Presentation rules from `tools/clarify_tool.py` are encoded here ONCE so the screen stays dumb:
 *
 *   * `mark_recommended` suffixes the FIRST choice with ` (Recommended)` when there are ≥2 choices
 *     (:19-25) and `strip_recommended` removes it (:28-32). The client strips it for display, shows a
 *     badge, and sends the CLEAN label back — presentation must never leak into `user_response`.
 *   * `_clean_answer` (:36-47): a single-select answer is a plain string; a MULTI-select answer is a
 *     JSON array string (`'["a","b"]'`) or a typed "Other" string. Encoded exactly that.
 *   * Skip is `null` for that qid. Free text is legal even when choices exist ("Other").
 *
 * That file also records why ` (Recommended)` is stripped case-insensitively: the label is compared
 * with `casefold()` server-side, so a client that only matched its own spelling would eventually send
 * the badge back as if it were the answer.
 */

/** A choice as DISPLAYED: the wire's label, minus presentation, plus the badge as data. */
export type RequestChoice = {
  /** The clean label — exactly what goes back on the wire. */
  label: string;
  /** The second line, when the label carried ` — text`. `null` when it did not. */
  description: string | null;
  /** The server marked this choice recommended (`mark_recommended`). */
  recommended: boolean;
};

export type ClarifyQuestion = {
  qid: string;
  question: string;
  /** `null` means a free-text-only question: there are no rows, only the input. */
  choices: RequestChoice[] | null;
  multiSelect: boolean;
};

export type ClarifyRequest = {
  kind: 'clarify';
  id: string;
  sessionId: string;
  questions: ClarifyQuestion[];
  /** Answers already LOCKED (`clarify.lock`, or a replay's `answers`) — `null` means skipped. */
  answers: Record<string, string | null>;
};

export type ApprovalRequest = {
  kind: 'approval';
  id: string;
  sessionId: string;
  /** The approval queue's own id — what `approval.respond` and the response frame both name. */
  requestId: string;
  command: string;
  description: string;
  choices: string[];
  allowSession: boolean;
  toolName: string;
  /** `all` on the answer frame: false always — this client answers ONE request at a time. */
};

export type PendingRequest = ClarifyRequest | ApprovalRequest;

/** What `dispatchOne` hands `onRequest`. */
export type InboundRequest = { id: string; method: string; params: Record<string, unknown> };

/** The withdrawal event's payload. */
export type RequestCancel = { id: string; method: string; reason: string };

export const RECOMMENDED_LABEL = '(Recommended)';
/** `label — description`: one em dash, spaced. Split on the FIRST one only. */
const DESCRIPTION_SPLIT = ' — ';
/** A description longer than this is the server's problem, not a card's: keep the split capped. */
export const DESCRIPTION_MAX = 400;

/**
 * Remove the recommendation suffix. Mirrors `tools/clarify_tool.py:28-32` including its casefolding,
 * and is idempotent. A label that is ONLY the suffix becomes the suffix (nothing to strip twice).
 */
export function stripRecommended(text: string): string {
  const stripped = String(text ?? '').trim();
  if (!stripped) return '';
  if (stripped.toLowerCase().endsWith(RECOMMENDED_LABEL.toLowerCase())) {
    return stripped.slice(0, -RECOMMENDED_LABEL.length).trim();
  }
  return stripped;
}

/** Did the wire mark this choice recommended? `mark_recommended` is the only writer of the suffix. */
export function isRecommended(text: string): boolean {
  const trimmed = String(text ?? '').trim();
  return trimmed.toLowerCase().endsWith(RECOMMENDED_LABEL.toLowerCase());
}

/**
 * One wire choice as display data: strip the badge, then split `label — description` ONCE.
 *
 * The split is capped (first separator only, description capped) because a label is user-facing text
 * from a model and can contain anything; a card that split on every dash would turn one choice into a
 * paragraph of fragments.
 */
export function parseChoice(raw: string): RequestChoice {
  const recommended = isRecommended(raw);
  const clean = stripRecommended(raw);
  const at = clean.indexOf(DESCRIPTION_SPLIT);
  if (at <= 0) return { label: clean, description: null, recommended };
  const label = clean.slice(0, at).trim();
  const description = clean.slice(at + DESCRIPTION_SPLIT.length).trim();
  return {
    label: label || clean,
    description: description ? description.slice(0, DESCRIPTION_MAX) : null,
    recommended,
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Normalise `ClarifyRequestParams.questions`. A request with no usable question is not a card. */
export function normaliseQuestions(raw: unknown): ClarifyQuestion[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: ClarifyQuestion[] = [];
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    const entry = row as Record<string, unknown>;
    const question = text(entry.question).trim();
    if (!question) return;
    const qid = text(entry.qid).trim() || `q${index}`;
    const choices = Array.isArray(entry.choices)
      ? entry.choices.map((choice) => parseChoice(text(choice))).filter((choice) => choice.label)
      : null;
    out.push({
      qid,
      question,
      // An empty array is NOT a choice list: `choices: []` means "free text only", exactly like null.
      choices: choices && choices.length ? choices : null,
      multiSelect: entry.multi_select === true,
    });
  });
  return out;
}

/** A replay's `answers` map: qid → the locked string, or `null` for skipped. */
export function normaliseAnswers(raw: unknown): Record<string, string | null> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string | null> = {};
  for (const [qid, answer] of Object.entries(raw as Record<string, unknown>)) {
    if (answer === null) out[qid] = null;
    else if (typeof answer === 'string') out[qid] = answer;
  }
  return out;
}

/**
 * One inbound frame as a card, or `null` when this client has no renderer for that method.
 *
 * Returning `null` is what keeps `setup_choose`, `sudo`, `secret` and the desktop bridges from being
 * mis-rendered as a clarify card — they are advertised as handled (the capability set is the
 * server's), but a method with no body here draws nothing and is left to time out server-side.
 */
export function normaliseRequest(inbound: InboundRequest): PendingRequest | null {
  if (!inbound || typeof inbound.id !== 'string' || !inbound.id) return null;
  const params = inbound.params ?? {};
  const sessionId = text(params.session_id);
  if (inbound.method === 'clarify') {
    const questions = normaliseQuestions(params.questions);
    if (!questions.length) return null;
    return {
      kind: 'clarify',
      id: inbound.id,
      sessionId,
      questions,
      answers: normaliseAnswers(params.answers),
    };
  }
  if (inbound.method === 'approval') {
    const requestId = text(params.request_id);
    if (!requestId) return null;
    return {
      kind: 'approval',
      id: inbound.id,
      sessionId,
      requestId,
      command: text(params.command),
      description: text(params.description),
      choices: Array.isArray(params.choices) ? params.choices.map(text).filter(Boolean) : [],
      // Strictly `true`: the server sends the key only when the option exists, and a `null` here is
      // "not offered" — never "offered and unset".
      allowSession: params.allow_session === true,
      toolName: text(params.tool_name),
    };
  }
  return null;
}

// ─────────────────────────────────────────────────── answer encoding ──

/** What the user has picked for ONE question, as the screen holds it. */
export type QuestionPick = {
  /** Clean labels, single- or multi-select. */
  selected: string[];
  /** The "Other" row's typed text. Empty when unused. */
  other: string;
};

export const EMPTY_PICK: QuestionPick = { selected: [], other: '' };

function cleanSelected(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values ?? []) {
    const label = stripRecommended(value);
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

/**
 * One question's answer, encoded the way `tools/clarify_tool.py:_clean_answer` reads it.
 *
 *   single-select, nothing picked and no text → `null`  (skip)
 *   single-select, a choice                  → the clean label (plain string)
 *   single-select, typed text                → the typed text (plain string)
 *   multi-select, choices picked             → `'["a","b"]'` (a JSON array STRING)
 *   multi-select, only typed text            → the typed text (the server wraps it into a list)
 *   nothing at all                           → `null`  (skip)
 */
export function encodeAnswer(question: ClarifyQuestion, pick: QuestionPick | undefined): string | null {
  const chosen = cleanSelected(pick?.selected ?? []);
  const other = String(pick?.other ?? '').trim();
  if (question.multiSelect) {
    const labels = other && !chosen.includes(other) ? [...chosen, other] : chosen;
    if (!labels.length) return null;
    // One typed answer is a string, not a JSON array — that is what `_clean_answer` distinguishes.
    if (labels.length === 1 && other && !chosen.length) return other;
    return JSON.stringify(labels);
  }
  if (chosen.length) return chosen[0];
  return other || null;
}

/** The whole set's answers, keyed by qid. Skip is `null` — it is a value, not an absent key. */
export function answersFor(
  questions: ClarifyQuestion[],
  picks: Record<string, QuestionPick | undefined>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const question of questions ?? []) out[question.qid] = encodeAnswer(question, picks?.[question.qid]);
  return out;
}

/** The response frame's `result` for a whole clarify batch. */
export function clarifyResult(answers: Record<string, string | null>): Record<string, unknown> {
  return { answers: { ...answers } };
}

/**
 * Cancel-all: a result with **no `answers` key**.
 *
 * `resolve_response` reads exactly that (`server_requests.py:265-290`): with `qids` set and no
 * `answers`, the request settles `{"answers": locked, "outcome": "cancelled"}`. Sending
 * `{answers:{}}` would instead read as "every question answered with nothing".
 */
export function cancelAllResult(): Record<string, unknown> {
  return {};
}

/** The response frame's `result` for an approval. */
export function approvalResult(choice: string, all = false): Record<string, unknown> {
  return { choice: String(choice || 'deny'), all: all === true };
}

/**
 * The choices an approval card offers, in the server's own vocabulary
 * (`contracts/server_requests.py:162-166`: once | session | always | deny).
 *
 * A choice the payload did not offer is never invented: the card shows the intersection of what it
 * can do (approve once / deny) with what `choices` carries, and "allow for this session" only when
 * `allow_session` is true.
 */
export function approvalActions(request: ApprovalRequest): {
  approve: string | null;
  deny: string;
  session: string | null;
  always: string | null;
} {
  const has = (choice: string) => request.choices.includes(choice);
  return {
    approve: has('once') ? 'once' : null,
    deny: has('deny') ? 'deny' : 'deny',
    session: request.allowSession && has('session') ? 'session' : null,
    always: has('always') ? 'always' : null,
  };
}

// ───────────────────────────────────────────────────────────── the reducer ──

export type RequestState = {
  /** Arrival order — the card paints the OLDEST first, as `open_requests` sorts by `created_at`. */
  order: string[];
  byId: Record<string, PendingRequest>;
  /** Ids that have SETTLED (answered, cancelled or expired). Never re-added: a replay must not
   *  resurrect a card the user already dealt with. */
  settled: Record<string, true>;
};

export type RequestAction =
  | { type: 'add'; request: PendingRequest }
  | { type: 'lock'; id: string; qid: string; answer: string | null }
  | { type: 'cancel'; id: string }
  | { type: 'settle'; id: string };

export function emptyRequests(): RequestState {
  return { order: [], byId: {}, settled: {} };
}

/**
 * The ONE reducer. `add` is idempotent (a reconnect replay of an open request is normal), `lock`
 * records an early answer, `cancel`/`settle` remove the card and remember the id so a later replay
 * cannot bring it back.
 */
export function requestReducer(state: RequestState, action: RequestAction): RequestState {
  switch (action.type) {
    case 'add': {
      const id = action.request?.id;
      if (!id) return state;
      if (state.byId[id] || state.settled[id]) return state;
      return {
        order: [...state.order, id],
        byId: { ...state.byId, [id]: action.request },
        settled: state.settled,
      };
    }
    case 'lock': {
      const current = state.byId[action.id];
      if (!current || current.kind !== 'clarify') return state;
      return {
        ...state,
        byId: {
          ...state.byId,
          [action.id]: { ...current, answers: { ...current.answers, [action.qid]: action.answer } },
        },
      };
    }
    case 'cancel': {
      if (!state.byId[action.id]) return state;
      const byId = { ...state.byId };
      delete byId[action.id];
      return {
        order: state.order.filter((id) => id !== action.id),
        byId,
        settled: { ...state.settled, [action.id]: true },
      };
    }
    case 'settle': {
      const byId = { ...state.byId };
      delete byId[action.id];
      return {
        order: state.order.filter((id) => id !== action.id),
        byId,
        settled: { ...state.settled, [action.id]: true },
      };
    }
    default:
      return state;
  }
}

/** The oldest request for a session, or `null`. The card paints ONE at a time. */
export function pendingFor(state: RequestState, sessionId: string): PendingRequest | null {
  const key = String(sessionId ?? '');
  for (const id of state.order) {
    const request = state.byId[id];
    if (request && (!key || request.sessionId === key)) return request;
  }
  return null;
}

/** How many questions are already answered — the card's `n/m`. */
export function answeredCount(request: ClarifyRequest): number {
  return request.questions.filter((question) => Object.prototype.hasOwnProperty.call(request.answers, question.qid)).length;
}

/** A batch is finished when every question has an answer (including a skip). */
export function batchComplete(request: ClarifyRequest): boolean {
  return request.questions.length > 0 && answeredCount(request) >= request.questions.length;
}

/** Is this request still waiting on the user? Used by the roster's amber dot. */
export function hasOpenRequest(state: RequestState, sessionId: string): boolean {
  return pendingFor(state, sessionId) !== null;
}

/**
 * `open_requests` as returned by session.activate / session.resume / session.events.since — the SAME
 * `{id, method, params}` shape the live frame carries (`ServerRequest.snapshot`), so one normaliser
 * serves both paths. Entries this client cannot render are dropped, not guessed at.
 */
export function fromOpenRequests(raw: unknown): PendingRequest[] {
  const rows = Array.isArray(raw) ? raw : [];
  const out: PendingRequest[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const request = normaliseRequest({
      id: text(entry.id),
      method: text(entry.method),
      params: entry.params && typeof entry.params === 'object' ? (entry.params as Record<string, unknown>) : {},
    });
    if (request) out.push(request);
  }
  return out;
}

/** Elapsed seconds between two epoch-second stamps, never negative. */
export function elapsedSeconds(from: number | null | undefined, now: number): number {
  const start = num(from);
  if (start === null) return 0;
  return Math.max(0, Math.round(now / 1000 - start));
}
