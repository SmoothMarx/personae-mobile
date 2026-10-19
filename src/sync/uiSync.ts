/**
 * Options sync, client half — the phone's side of `GET/PUT /api/plugins/messenger/state`
 * (server/messenger/dashboard/ui_state.py is the contract of record).
 *
 * Which keys the PHONE syncs, and why only these:
 *   sections-v1        ⇄ prefs.sections          (same shape as the desktop pane: groups, members,
 *                                                  collapsed, manual order, sort — "sort + groups")
 *   session-colors-v1  ⇄ prefs.colours.sessions  (same shape: {profile: {sessionId: colour}})
 *   session-groups-v1  ⇄ prefs.sessionGroups     (0.9.0 C: the desktop pane's Groups, same shape —
 *                                                 {profile: {groups, members, order, collapsed}})
 *   session-sort-v1    ⇄ prefs.sessionSort       (0.17.0: {profile: mode}, mode ∈ activity | manual |
 *                                                 name | messages — the SESSIONS under a profile, not
 *                                                 the profile row; that one is sections-v1.sort)
 *   filters-v1         ⇄ prefs.filters           (0.17.0: {kind, activity, profiles, hidden}, the
 *                                                 pane's three independent axes + hidden)
 *   session-order-v1     prefs.sessionOrder       (0.18.0: {profile: [sessionId, …]}, the pane's drag
 *                                                 order — ADOPTED ONLY: the phone has no session drag,
 *                                                 so it can never author this document)
 *   drafts-v1          ⇄ draftStore              (0.18.0: {sessionId: {text, at}}, read AND written —
 *                                                 a draft typed here is a draft at the desk; merged
 *                                                 entry-wise by `at`, empty text = tombstone)
 * The other shared keys (`hidden-v1`) describe desktop-pane features the phone does not render; the
 * phone never writes them, so it can never clobber them. Device-local state (expanded rows, search,
 * labels) never leaves the phone.
 *
 * Rules (same as the desktop writer in plugin.js):
 *  - local write is immediate; the push is DEBOUNCED (1.5 s idle) and carries a Lamport rev:
 *    rev = max(server rev seen, own last rev) + 1, persisted before the request;
 *  - a removed top-level entry is sent as a tombstone (the server keeps absent entries);
 *  - seed-then-authoritative: first contact per key — server empty → push local (seed); server has a
 *    value → ADOPT it (never overwrite a server value with a stale local one);
 *  - offline / 5xx → keep the queue, retry with backoff (2 s … 60 s); 404 → older plugin: sync off
 *    for this session, silently local-only; 400/413 → drop that batch (it would fail forever).
 * Pure + injected (remote, meta store, timers), so tests/run.ts drives it with fakes.
 */

export const SYNC_KEYS = [
  'sections-v1',
  'session-colors-v1',
  'session-groups-v1',
  // 0.17.0 — SESSION sort: { profile: mode }, the pane's own `session-sort-v1`. Read AND written: a
  // sort chosen on the phone is the same choice at the desk.
  'session-sort-v1',
  // 0.17.0 — roster FILTERS: { kind, activity, profiles, hidden }. Three independent axes, one
  // document, accepted by the gateway's `SHARED_KEYS`. Read AND written for the same reason.
  'filters-v1',
  // 0.18.0 — the pane's DRAG ORDER: { profile: [sessionId, …] }, what `manual` sorts by. READ-ONLY on
  // this surface (see `READ_ONLY_KEYS`): the phone has no session drag, so it has nothing to say about
  // this document and must never replace the desk's saved order with its own empty reading.
  'session-order-v1',
  // 0.18.0 — DRAFTS: { sessionId: {text, at} }. Read AND written: a sentence typed on the phone is the
  // same sentence in the desk's composer. The merge is entry-wise by `at`, so this key is never a
  // whole-document overwrite (see `mergeDrafts`), unlike every other key the phone pushes.
  'drafts-v1',
  // NOTE (0.15.0): `hidden-v1` is NOT here yet. The phone stores hide as a flat `string[]` and the
  // desktop document is per-profile; adopting it before the shape is confirmed would either drop the
  // phone's list or write a guessed document over the pane's. It gets its own increment with the shape
  // read off the pane's writer, not inferred. (Pedro: hide SHOULD sync — this is sequencing, not a no.)
  'apropos-v1',
] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];

/**
 * Keys the phone ADOPTS but must never WRITE.
 *
 * `apropos-v1` describes work the phone cannot do: there is no `apropos.*` method on the gateway, so
 * the roster's Apropos verbs are present-but-disabled. A client that cannot author a document must not
 * be allowed to overwrite one — the desktop's links would be replaced by the phone's empty reading of
 * them. Adoption only: the value is applied to prefs, and `buildPut` refuses to emit it.
 *
 * `session-order-v1` (0.18.0) is here for the same reason: the pane's drag order is authored by a drag,
 * and this surface has no session drag. Adopting it makes `manual` mean something here; writing it
 * would erase the order the desk is actually using.
 */
export const READ_ONLY_KEYS: ReadonlySet<SyncKey> = new Set<SyncKey>(['apropos-v1', 'session-order-v1']);

/** The keys a push may carry. Everything else is adopt-only. */
export const WRITABLE_KEYS = SYNC_KEYS.filter((key) => !READ_ONLY_KEYS.has(key));
export type Obj = Record<string, unknown>;

export type StateView = { version?: number; keys?: Record<string, { value?: Obj; rev?: number; updated_at?: string }> };
export type PutBody = { keys: Record<string, { value: Obj; rev: number }>; tombstones: { key: string; entry: string; rev: number }[] };

/** `null` = the route does not exist (404). A thrown error with `.status` 400/413 = bad batch. */
export type Remote = { get(): Promise<StateView | null>; put(body: PutBody): Promise<StateView | null> };

export type SyncMeta = { revs: Partial<Record<SyncKey, number>>; serverRevs: Partial<Record<SyncKey, number>>; seeded: Partial<Record<SyncKey, true>>; pushed: Partial<Record<SyncKey, Obj>>; dirty: Partial<Record<SyncKey, Obj>> };

export const EMPTY_META: SyncMeta = { revs: {}, serverRevs: {}, seeded: {}, pushed: {}, dirty: {} };

export type SyncDeps = {
  /** What the phone's prefs hold right now — the only honest answer to "is it already applied?". */
  local?: () => Partial<Record<SyncKey, Obj>>;
  remote: Remote;
  loadMeta(): Promise<SyncMeta | null>;
  saveMeta(meta: SyncMeta): Promise<void>;
  /** Called when the server's value should replace the local one. */
  onRemote(key: SyncKey, value: Obj): void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  debounceMs?: number;
};

export type SyncStatus = 'idle' | 'unsupported' | 'offline' | 'synced';

const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isEmpty = (v: Obj | undefined) => !v || Object.values(v).every((x) => x == null || (Array.isArray(x) ? !x.length : isObj(x) ? !Object.keys(x).length : false));

export function nextRev(meta: SyncMeta, key: SyncKey): number {
  return Math.max(meta.revs[key] ?? 0, meta.serverRevs[key] ?? 0) + 1;
}

/** The PUT for the dirty keys (also bumps + records the revs). Exported for the tests. */
export function buildPut(meta: SyncMeta): PutBody | null {
  const body: PutBody = { keys: {}, tombstones: [] };
  for (const key of WRITABLE_KEYS) {
    if (READ_ONLY_KEYS.has(key)) continue; // belt and braces: adoption never becomes authorship
    const value = meta.dirty[key];
    if (!value) continue;
    const rev = nextRev(meta, key);
    meta.revs[key] = rev;
    body.keys[key] = { value, rev };
    for (const entry of Object.keys(meta.pushed[key] ?? {})) {
      if (!(entry in value)) body.tombstones.push({ key, entry, rev });
    }
  }
  return Object.keys(body.keys).length ? body : null;
}

export function createUiSync(deps: SyncDeps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const debounceMs = deps.debounceMs ?? 1500;
  let meta: SyncMeta = structuredCloneish(EMPTY_META);
  let status: SyncStatus = 'idle';
  let timer: unknown = null;
  let backoff = 0;
  let inFlight = false;
  let started = false;
  /** What this session has already handed to `onRemote` — NOT persisted, deliberately (see `absorb`). */
  const applied: Partial<Record<SyncKey, Obj>> = {};

  function structuredCloneish<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
  }

  function schedule(ms: number) {
    if (status === 'unsupported') return;
    if (timer) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, ms);
  }

  /**
   * Adopt the server's value for keys we are not editing; remember its rev either way.
   *
   * THE COMPARISON IS AGAINST THE PHONE'S OWN PREFS, NOT AGAINST `pushed` (fixed in 0.15.1).
   *
   * `pushed` records what the SERVER holds, so comparing the server to it answers "did the server
   * change?" — never "is the phone showing this?". The two are the same only while the local write
   * always lands, and it does not: an app killed between the callback and `saveRosterPrefs`, a cleared
   * store, or a build that predates a key all leave `pushed` ahead of the screen. The result was a key
   * that could never be adopted again — measured on the Pixel 8 on 2026-10-18: `apropos-v1` (new, no
   * `pushed` record) arrived and drew its ↳, while `session-groups-v1` (adopted once, long ago) never
   * reappeared, so a coloured group on the desktop stayed invisible on the phone forever.
   */
  function absorb(view: StateView | null, sent?: PutBody) {
    const local = deps.local?.() ?? {};
    for (const key of SYNC_KEYS) {
      const slot = view?.keys?.[key];
      if (!slot || !isObj(slot.value)) continue;
      meta.serverRevs[key] = Math.max(meta.serverRevs[key] ?? 0, Number(slot.rev ?? 0));
      if (meta.dirty[key]) continue; // a local edit is pending: it will win by rev
      meta.pushed[key] = slot.value;
      const sentValue = sent?.keys[key]?.value;
      // Already what this phone is showing, or exactly what we just sent: nothing to apply.
      if (same(slot.value, sentValue)) continue;
      if (local[key] && same(slot.value, local[key])) continue;
      // Handed this exact value to the app already in this session: a foreground read must not
      // re-save identical prefs on every resume.
      if (applied[key] && same(slot.value, applied[key])) continue;
      applied[key] = slot.value;
      deps.onRemote(key, slot.value);
    }
  }

  async function start(local: Partial<Record<SyncKey, Obj>>): Promise<SyncStatus> {
    started = true;
    meta = { ...structuredCloneish(EMPTY_META), ...((await deps.loadMeta().catch(() => null)) ?? {}) };
    let view: StateView | null;
    try {
      view = await deps.remote.get();
    } catch {
      status = 'offline';
      // Seeds stay unpushed until the server can say whether it already has a value.
      if (Object.keys(meta.dirty).length) schedule(nextBackoff());
      return status;
    }
    if (view === null) {
      status = 'unsupported';
      return status;
    }
    for (const key of SYNC_KEYS) {
      if (meta.seeded[key]) continue;
      const slot = view.keys?.[key];
      const serverHas = slot && isObj(slot.value) && !isEmpty(slot.value);
      if (serverHas) {
        delete meta.dirty[key]; // never overwrite a server value with a stale local one
      } else if (local[key] && !isEmpty(local[key])) {
        meta.dirty[key] = local[key]!;
      }
      meta.seeded[key] = true;
    }
    absorb(view);
    status = 'synced';
    await deps.saveMeta(meta).catch(() => undefined);
    if (Object.keys(meta.dirty).length) schedule(0);
    return status;
  }

  /** A local change. Never throws; the push happens later. */
  function noteLocal(key: SyncKey, value: Obj) {
    if (status === 'unsupported') return;
    meta.dirty[key] = value;
    void deps.saveMeta(meta).catch(() => undefined);
    if (started && status !== 'offline') schedule(debounceMs);
    else if (started) schedule(nextBackoff());
  }

  function nextBackoff() {
    backoff = Math.min(backoff ? backoff * 2 : 2000, 60_000);
    return backoff;
  }

  async function flush(): Promise<void> {
    if (inFlight || status === 'unsupported') return;
    if (status === 'offline' || !meta.seeded[SYNC_KEYS[0]]) {
      // We never reached the server: do the seeding handshake first.
      const before = { ...meta.dirty };
      const s = await start(before);
      if (s !== 'synced') return;
    }
    const body = buildPut(meta);
    if (!body) return;
    inFlight = true;
    const sentDirty = { ...meta.dirty };
    await deps.saveMeta(meta).catch(() => undefined);
    try {
      const view = await deps.remote.put(body);
      if (view === null) {
        status = 'unsupported';
        return;
      }
      for (const key of SYNC_KEYS) if (meta.dirty[key] === sentDirty[key]) delete meta.dirty[key];
      absorb(view, body);
      status = 'synced';
      backoff = 0;
    } catch (error) {
      const code = Number((error as { status?: number })?.status ?? 0);
      if (code === 400 || code === 413) {
        for (const key of SYNC_KEYS) if (meta.dirty[key] === sentDirty[key]) delete meta.dirty[key];
      } else {
        status = 'offline';
        schedule(nextBackoff());
      }
    } finally {
      inFlight = false;
      await deps.saveMeta(meta).catch(() => undefined);
    }
  }

  /**
   * One GET, applied through the same absorb the start path uses.
   *
   * The sync had no read-back at all: a group renamed, coloured or created on the desktop reached the
   * phone only on the next cold start. The roster calls this when the app returns to the foreground,
   * so an edit made at the desk is on the phone by the time he looks at it.
   */
  async function refresh(): Promise<SyncStatus> {
    if (status === 'unsupported') return status;
    try {
      const view = await deps.remote.get();
      if (view === null) {
        status = 'unsupported';
        return status;
      }
      absorb(view);
      status = 'synced';
      backoff = 0;
    } catch {
      status = 'offline';
    }
    await deps.saveMeta(meta).catch(() => undefined);
    return status;
  }

  return {
    start,
    /** Re-read the shared document (foreground). Adopts whatever the desk changed. */
    refresh,
    noteLocal,
    flush,
    /** Reconnect / foreground: retry now. */
    online() {
      if (status !== 'unsupported') {
        backoff = 0;
        schedule(0);
      }
    },
    status: () => status,
    meta: () => meta,
    dispose() {
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
}

export type UiSync = ReturnType<typeof createUiSync>;

/** The real remote: the dashboard with the app's credential. 404 → null (older plugin). */
export function httpRemote(baseUrl: string, token: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): Remote {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/plugins/messenger/state`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  async function call(init: RequestInit): Promise<StateView | null> {
    const r = await fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    if (r.status === 404) return null;
    if (!r.ok) throw Object.assign(new Error(`state ${r.status}`), { status: r.status });
    return (await r.json()) as StateView;
  }
  return {
    get: () => call({ method: 'GET' }),
    put: (body) => call({ method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  };
}
