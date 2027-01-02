/**
 * Options sync, client half — the phone's side of `GET/PUT /api/plugins/messenger/state`
 * (server/messenger/dashboard/ui_state.py is the contract of record).
 *
 * Which keys the PHONE syncs, and why only these:
 *   sections-v1        ⇄ prefs.sections          (same shape as the desktop pane: groups, members,
 *                                                  collapsed, manual order, sort — "sort + groups").
 *                                                  ADOPTED on every read; WRITTEN ENTRY-WISE, one op
 *                                                  at a time (`writeSectionsOp`). It used to be a
 *                                                  whole-document key, and that is what cost Pedro his
 *                                                  Personal section on 2026-11-17 — see the note on
 *                                                  `ENTRY_WISE_KEYS`.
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
 *   apropos-v1           prefs.apropos / the link outbox — ADOPTED on every read, and written ONLY
 *                                                 through `writeAproposLink` (0.22.0): one entry per
 *                                                 call, merged into the document the server reported.
 *                                                 Never a whole-document replace — see
 *                                                 `ENTRY_WISE_KEYS`.
 *   focus-v1           ⇄ the Focus (Target) list — { "<profile>:<sessionId>": {profile, sessionId,
 *                                                 addedAt, dueAt} } (0.28.0). ADOPTED on every read
 *                                                 and written ENTRY-WISE through `writeFocusOp`, one
 *                                                 entry per op — the same rule as `sections-v1`, for
 *                                                 the same reason: a whole-document push from a local
 *                                                 (possibly empty) reading would wipe the desk's list.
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

import { APROPOS_SYNC_KEY, mergeAproposLink, type AproposWrite } from '../logic/aproposMarks';
import {
  FOCUS_SYNC_KEY,
  applyFocusOp,
  normalizeFocusDoc,
  type FocusDoc,
  type FocusOp,
} from '../focus/model';
import {
  addSection,
  assignProfiles,
  deleteSection,
  normalizeSections,
  renameSection,
  setScopeOrder,
  toggleCollapsed,
  type Section,
  type SectionsModel,
  type SortMode,
} from '../logic/sections';
import { SESSION_ORDER_SYNC_KEY, normalizeSessionOrder } from '../logic/sessionOrder';
import { log } from '../logging';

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
  // 0.28.0 — the Focus (Target) list: { "<profile>:<sessionId>": {profile, sessionId, addedAt,
  // dueAt} }. Read AND written, ENTRY-WISE (`writeFocusOp`, see `ENTRY_WISE_KEYS`): the desktop pane
  // edits the same document, so each change is one op merged into the server's document.
  FOCUS_SYNC_KEY,
] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];

/**
 * Keys the phone ADOPTS but must never WRITE as a whole document.
 *
 * `session-order-v1` (0.18.0): the pane's drag order is authored by a drag, and this surface has no
 * session drag. Adopting it makes `manual` mean something here; writing it would erase the order the
 * desk is actually using.
 *
 * 0.22.0 REMOVED `apropos-v1` FROM THIS SET. The phone can start an Apropos child itself now, so it
 * has something true to say about the document — but what it may say is ONE ENTRY, which is why it
 * moved to `ENTRY_WISE_KEYS` rather than becoming a whole-document key. Read the note there.
 */
export const READ_ONLY_KEYS: ReadonlySet<SyncKey> = new Set<SyncKey>(['session-order-v1']);

/**
 * Keys written ENTRY-WISE, through their own read-merge-write path — never a whole-document replace.
 *
 * `apropos-v1` describes every Apropos child EVERY surface ever created: the desktop's entries, this
 * phone's, another phone's. `buildPut`'s normal rule ("send the phone's value for a dirty key") would
 * replace that document with the phone's reading of it and delete every link the desktop made. So the
 * generic path is closed to this key by construction — `buildPut` never emits it and `noteLocal`
 * refuses it — and the only writer is `writeAproposLink` below, which READS the document, merges ONE
 * entry into it (`mergeAproposLink`), and writes the result back. When it cannot read the document it
 * writes nothing at all.
 *
 * 0.23.2 — `sections-v1` JOINED THIS SET, and it is not a tidy-up: the whole-document rule is what
 * erased Pedro's Personal section on 2026-11-17. Sections are keyed by a CLIENT-MINTED id
 * (`sec-<ms36>-<rand>` at the desk, `sec-<slug>-<n>` here), so the two surfaces never share an id space
 * for a section they each created. A whole-value push from the phone therefore replaces the desk's
 * list with the phone's reading of it, and every section whose id the phone does not hold simply
 * vanishes; on the way back in, `normalizeSections` drops the now-orphaned members, so the profiles
 * fall to Ungrouped and the section is gone from the pane while the one id both sides shared (MMAPP)
 * survives — which is exactly the report: *"it lost my personal group and created another MMAPP"*.
 * The writer below applies ONE operation to the DESK's document, so an id this phone has never seen is
 * carried through untouched.
 *
 * 0.28.0 — `focus-v1` JOINED THIS SET for the same reason. Its entries are keyed
 * `profile:sessionId` and both surfaces edit the same list; a whole-document push from an empty (or
 * stale) local reading would tombstone every entry the desk holds and this phone has never seen.
 * `writeFocusOp` reads the desk's document, applies ONE op to it, and sends only what changed.
 */
export const ENTRY_WISE_KEYS: ReadonlySet<SyncKey> = new Set<SyncKey>([APROPOS_SYNC_KEY, 'sections-v1', FOCUS_SYNC_KEY]);

/** Keys a push may carry at all — the whole-document keys plus the entry-wise one. */
export const WRITABLE_KEYS = SYNC_KEYS.filter((key) => !READ_ONLY_KEYS.has(key));
/** Keys `buildPut` may put in a body: writable, and NOT entry-wise. */
export const DOCUMENT_KEYS = WRITABLE_KEYS.filter((key) => !ENTRY_WISE_KEYS.has(key));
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
  for (const key of DOCUMENT_KEYS) {
    // Belt and braces, for the same reason 0.15.0 wrote them: a change to the key lists above must
    // never be able to turn adoption into authorship on its own.
    if (READ_ONLY_KEYS.has(key) || ENTRY_WISE_KEYS.has(key)) continue;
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

// ─────────────────────────────────────────── 0.22.0: the entry-wise writer ──

/**
 * What a link write did. `written: false` is a RESULT, not an exception: a create that succeeded must
 * not be turned into a failed create because the desk's document could not be read.
 */
export type AproposWriteResult =
  | { written: true; document: Obj }
  | { written: false; reason: 'unreadable' | 'unsupported' | 'failed'; detail: string };

/**
 * Write ONE Apropos link into the shared document: READ it, merge the entry, write it back.
 *
 * The three rules, and why each is not optional:
 *
 *  1. **Read first, always.** The document is the union of every surface's links. There is no local
 *     copy that is entitled to replace it, so the write is a read-modify-write or it does not happen.
 *  2. **Merge one entry.** `mergeAproposLink` copies the document and sets exactly
 *     `[write.profile][write.childId]`. Another profile's entries, another child id's entry, and any
 *     key shape this build does not understand survive verbatim.
 *  3. **Unreadable ⇒ write NOTHING.** A GET that throws, a 404 route, or a value that is not an object
 *     all mean "the phone cannot see what it would overwrite". Writing then would delete every link
 *     the desktop ever made — so the phone reports `written: false` and the caller says so out loud.
 *     A state view that enumerates `keys` WITHOUT an `apropos-v1` slot is a readable, empty document
 *     (the first link ever written on a fresh desk) and is written to.
 *
 * The rev is the one the server reported for this key plus one — the same Lamport rule the rest of the
 * sync uses, taken from the read this write is based on.
 */
export async function writeAproposLink(remote: Remote, write: AproposWrite): Promise<AproposWriteResult> {
  let view: StateView | null;
  try {
    view = await remote.get();
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the shared options could not be read';
    log.warn('api', `apropos link not written: ${detail}`);
    return { written: false, reason: 'unreadable', detail };
  }
  if (view === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  if (!view.keys || typeof view.keys !== 'object') {
    return { written: false, reason: 'unreadable', detail: 'the shared options did not enumerate their keys' };
  }
  const slot = view.keys[APROPOS_SYNC_KEY];
  // A slot that exists but is not an object is a document this build cannot merge into.
  if (slot && (slot.value === undefined || slot.value === null)) {
    return { written: false, reason: 'unreadable', detail: `${APROPOS_SYNC_KEY} has no readable value` };
  }
  if (slot && (!slot.value || typeof slot.value !== 'object' || Array.isArray(slot.value))) {
    return { written: false, reason: 'unreadable', detail: `${APROPOS_SYNC_KEY} is not an object` };
  }
  /**
   * This PROFILE's slot must be an object too. Replacing an array or a scalar there would be the same
   * blind overwrite one level down — the entry-wise rule has to hold at both levels, so a shape we
   * cannot merge into is refused rather than replaced.
   */
  const profileSlot = slot?.value ? (slot.value as Obj)[write.profile] : undefined;
  if (profileSlot !== undefined && (!profileSlot || typeof profileSlot !== 'object' || Array.isArray(profileSlot))) {
    return { written: false, reason: 'unreadable', detail: `${APROPOS_SYNC_KEY}.${write.profile} is not an object` };
  }
  const current = slot?.value ?? {};
  const merged = mergeAproposLink(current, write);
  const rev = Number(slot?.rev ?? 0) + 1;
  try {
    const answer = await remote.put({ keys: { [APROPOS_SYNC_KEY]: { value: merged, rev } }, tombstones: [] });
    if (answer === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the link could not be written';
    log.warn('api', `apropos link not written: ${detail}`);
    return { written: false, reason: 'failed', detail };
  }
  return { written: true, document: merged };
}

// ───────────────────────────────────── 0.23.2: the entry-wise sections writer ──

/**
 * One change to the sections document. The phone mints the section id itself on `create` (its own
 * id space), so the op CARRIES the section rather than a name — the local model and the desk's agree
 * on the id the phone just made, and every id the desk already holds stays untouched.
 */
export type SectionsOp =
  | { kind: 'create'; section: Section }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'remove'; id: string }
  | { kind: 'toggle'; id: string }
  | { kind: 'sort'; scope: string; mode: SortMode }
  | { kind: 'assign'; profiles: string[]; sectionId: string | null }
  // 0.39.0 — the rail's drags: re-order the folders, and the manual profile order of one scope.
  | { kind: 'order'; scope: string; names: string[] }
  | { kind: 'sectionOrder'; ids: string[] };

/**
 * Apply ONE op to a sections model. Pure, and exported because the merge rule is the whole point:
 *
 *   * `create` refuses an id the document already has (a retried write cannot mint a duplicate);
 *   * `rename` / `remove` / `toggle` touch exactly the id named and nothing else — a section this
 *     phone has never seen is carried through, which is the bug this release fixes;
 *   * `assign` files profiles and leaves every other profile's filing alone;
 *   * `sort` / `toggle` are per scope.
 */
export function applySectionsOp(model: SectionsModel, op: SectionsOp): SectionsModel {
  switch (op.kind) {
    case 'create':
      if (model.sections.some((section) => section.id === op.section.id)) return model;
      return { ...model, sections: [...model.sections, { id: op.section.id, name: op.section.name }] };
    case 'rename':
      return renameSection(model, op.id, op.name);
    case 'remove':
      return deleteSection(model, op.id);
    case 'toggle':
      return toggleCollapsed(model, op.id);
    case 'sort':
      return { ...model, sort: { ...model.sort, [op.scope]: op.mode } };
    case 'assign':
      return assignProfiles(model, op.profiles, op.sectionId);
    case 'order':
      return setScopeOrder(model, op.scope, op.names);
    case 'sectionOrder': {
      const byId = new Map(model.sections.map((section) => [section.id, section]));
      const ordered: Section[] = [];
      for (const id of op.ids) {
        const section = byId.get(id);
        if (!section) continue;
        ordered.push(section);
        byId.delete(id);
      }
      for (const section of model.sections) if (byId.has(section.id)) ordered.push(section);
      return { ...model, sections: ordered };
    }
  }
}

/** What a sections write did. `written: false` is a RESULT, never an exception. */
export type SectionsWriteResult =
  | { written: true; document: Obj }
  | { written: false; reason: 'unreadable' | 'unsupported' | 'failed'; detail: string };

/**
 * Write ONE sections op into the shared document: READ the desk's document, apply the op to THAT, write
 * it back.
 *
 * The three rules are the ones `writeAproposLink` established, and for the same reasons:
 *
 *  1. **Read first, always.** There is no local copy entitled to replace the document — the desk's
 *     section ids are not ours, and a blind write is what deleted Personal.
 *  2. **Apply one op.** `applySectionsOp` copies the model and touches one thing.
 *  3. **Unreadable ⇒ write NOTHING.** A GET that throws, a 404, or a value that is not an object all
 *     mean the phone cannot see what it would overwrite. The local prefs keep the change (the UI is
 *     honest); only the shared document is left alone, and the caller can say so.
 *
 * The rev is the server's rev for this key plus one — the same Lamport rule the rest of the sync uses.
 */
export async function writeSectionsOp(remote: Remote, op: SectionsOp): Promise<SectionsWriteResult> {
  let view: StateView | null;
  try {
    view = await remote.get();
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the shared options could not be read';
    log.warn('api', `sections not written: ${detail}`);
    return { written: false, reason: 'unreadable', detail };
  }
  if (view === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  if (!view.keys || typeof view.keys !== 'object') {
    return { written: false, reason: 'unreadable', detail: 'the shared options did not enumerate their keys' };
  }
  const slot = view.keys['sections-v1'];
  // A slot that exists but is not an object is a document this build cannot merge into.
  if (slot && (slot.value === undefined || slot.value === null || typeof slot.value !== 'object' || Array.isArray(slot.value))) {
    return { written: false, reason: 'unreadable', detail: "sections-v1 has no readable value" };
  }
  const current = normalizeSections(slot?.value ?? {});
  const next = applySectionsOp(current, op);
  // Nothing to say (a duplicate create, a rename to the same name): do not spend a rev.
  if (same(next, current)) return { written: true, document: next as unknown as Obj };
  const rev = Number(slot?.rev ?? 0) + 1;
  try {
    const answer = await remote.put({ keys: { 'sections-v1': { value: next as unknown as Obj, rev } }, tombstones: [] });
    if (answer === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the sections could not be written';
    log.warn('api', `sections not written: ${detail}`);
    return { written: false, reason: 'failed', detail };
  }
  return { written: true, document: next as unknown as Obj };
}

// ───────────────────────────────────────── 0.39.0: the session-order writer ──

/**
 * Write ONE session re-order into `session-order-v1`: READ the desk's document, replace only the
 * dragged profile's id list, write the document back. The same three rules as `writeSectionsOp`:
 * read first, touch one entry, write nothing when unreadable. This document was READ-ONLY for
 * this surface until the iPad got a drag of its own — a whole-value push from a local reading
 * would still be wrong, so it goes entry-wise here too.
 */
export async function writeSessionOrderOp(
  remote: Remote,
  profile: string,
  ids: readonly string[],
): Promise<SectionsWriteResult> {
  const clean = ids.map(String).filter(Boolean);
  if (!profile || !clean.length) return { written: true, document: {} };
  let view: StateView | null;
  try {
    view = await remote.get();
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the shared options could not be read';
    log.warn('api', `session-order not written: ${detail}`);
    return { written: false, reason: 'unreadable', detail };
  }
  if (view === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  const slot = view.keys?.[SESSION_ORDER_SYNC_KEY];
  if (slot && (slot.value === undefined || slot.value === null || typeof slot.value !== 'object' || Array.isArray(slot.value))) {
    return { written: false, reason: 'unreadable', detail: `${SESSION_ORDER_SYNC_KEY} has no readable value` };
  }
  const current = normalizeSessionOrder(slot?.value ?? {}) as Record<string, string[]>;
  const next = { ...current, [profile]: clean };
  const rev = Number(slot?.rev ?? 0) + 1;
  try {
    const answer = await remote.put({ keys: { [SESSION_ORDER_SYNC_KEY]: { value: next as unknown as Obj, rev } }, tombstones: [] });
    if (answer === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the session order could not be written';
    log.warn('api', `session-order not written: ${detail}`);
    return { written: false, reason: 'failed', detail };
  }
  return { written: true, document: next as unknown as Obj };
}

// ───────────────────────────────────────── 0.28.0: the entry-wise focus writer ──

/** What a focus write did. `written: false` is a RESULT, never an exception. */
export type FocusWriteResult =
  | { written: true; document: FocusDoc }
  | { written: false; reason: 'unreadable' | 'unsupported' | 'failed'; detail: string };

/**
 * Write ONE focus change into the shared document: READ the desk's document, apply the op to THAT,
 * write back ONLY what changed.
 *
 * The same three rules as `writeSectionsOp` / `writeAproposLink`:
 *
 *  1. **Read first, always.** `focus-v1` is the union of both surfaces' targets. There is no local
 *     copy entitled to replace it — a whole-value push from this phone's reading would delete every
 *     entry the desk holds and this phone has not seen (and a removal is a tombstone, never an
 *     omission).
 *  2. **Apply one op.** `applyFocusOp` touches only the entries the op names.
 *  3. **Unreadable ⇒ write NOTHING.** A GET that throws, a 404, or a slot that is not an object all
 *     mean the phone cannot see what it would overwrite; the local list keeps the change and the
 *     shared document is left alone.
 *
 * On the wire the change is ENTRY-WISE: `keys['focus-v1'].value` carries only the entries this op
 * added or changed, and a removal is a tombstone `{key: 'focus-v1', entry: '<profile>:<sessionId>',
 * rev}`. Entries the phone did not touch are absent from the PUT, so the server's per-entry merge
 * keeps them. The rev is the server's rev for the key plus one.
 */
export async function writeFocusOp(remote: Remote, op: FocusOp): Promise<FocusWriteResult> {
  let view: StateView | null;
  try {
    view = await remote.get();
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the shared options could not be read';
    log.warn('api', `focus not written: ${detail}`);
    return { written: false, reason: 'unreadable', detail };
  }
  if (view === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  if (!view.keys || typeof view.keys !== 'object') {
    return { written: false, reason: 'unreadable', detail: 'the shared options did not enumerate their keys' };
  }
  const slot = view.keys[FOCUS_SYNC_KEY];
  if (
    slot &&
    (slot.value === undefined || slot.value === null || typeof slot.value !== 'object' || Array.isArray(slot.value))
  ) {
    return { written: false, reason: 'unreadable', detail: `${FOCUS_SYNC_KEY} has no readable value` };
  }
  const serverDoc = normalizeFocusDoc(slot?.value ?? {});
  const next = applyFocusOp(serverDoc, op);
  const rev = Number(slot?.rev ?? 0) + 1;
  // Only what this op changed travels: added/changed entries in `value`, removals as tombstones.
  const changed: FocusDoc = {};
  for (const [name, entry] of Object.entries(next)) {
    if (JSON.stringify(serverDoc[name]) !== JSON.stringify(entry)) changed[name] = entry;
  }
  const removed = Object.keys(serverDoc).filter((name) => !(name in next));
  // Nothing to say (a duplicate, a no-op prune): do not spend a rev.
  if (!Object.keys(changed).length && !removed.length) return { written: true, document: next };
  const body: PutBody = { keys: {}, tombstones: [] };
  if (Object.keys(changed).length) body.keys[FOCUS_SYNC_KEY] = { value: changed as unknown as Obj, rev };
  body.tombstones = removed.map((entry) => ({ key: FOCUS_SYNC_KEY, entry, rev }));
  try {
    const answer = await remote.put(body);
    if (answer === null) return { written: false, reason: 'unsupported', detail: 'this gateway has no shared options' };
  } catch (error) {
    const detail = (error as Error)?.message ?? 'the focus list could not be written';
    log.warn('api', `focus not written: ${detail}`);
    return { written: false, reason: 'failed', detail };
  }
  return { written: true, document: next };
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
      /**
       * 0.28.0 — an ENTRY-WISE key is never seeded from this phone's reading. Its writer reads the
       * desk's document first (and a local seed travels as its own op — the migration `merge` for
       * focus-v1). Setting `dirty` here would leave it stuck forever (buildPut refuses entry-wise
       * keys) and `absorb` would then skip every remote value for that key.
       */
      if (ENTRY_WISE_KEYS.has(key)) {
        meta.seeded[key] = true;
        continue;
      }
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
    /**
     * 0.22.0 — an entry-wise key is never noted as a DOCUMENT. Handing one here would schedule a
     * whole-document PUT of the phone's reading, which is the blind write this design exists to
     * prevent (`writeAproposLink` is the entry-wise path, and it is not on the sync instance because
     * it must READ first). Refusing here means a future call site cannot do it by accident.
     */
    if (ENTRY_WISE_KEYS.has(key)) {
      log.warn('api', `${key} is written entry-wise; noteLocal refused a whole-document write`);
      return;
    }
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
