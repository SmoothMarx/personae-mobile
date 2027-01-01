/**
 * 0.27.0 F1 — FOCUS MODE, the desktop pane's Target list, ported to the phone.
 *
 * The reference is `~/Projects/hermes-desktop-plugins/personae/desktop/plugin.js` (Focus mode,
 * `FOCUS_KEY = 'personae-focus-v1'`). The desktop keeps a small, day-scale list of the sessions that
 * matter right now, entirely plugin-side (it never writes the app's own pin), each entry carrying
 * its own clock: three days after it was added its row asks to be removed, and "Keep 5 more days"
 * resets a five-day clock from the click.
 *
 * This module is the pure half — no React, no store, no network — so the same rules are assertable
 * in `tests/run.ts` without a renderer or a device. The rules, lifted from the desktop verbatim:
 *
 *  1. `normalizeFocusEntries` — anything that is not an array of named, timed entries is not a
 *     focus list; malformed entries drop, duplicates collapse on profile+sessionId, and a missing
 *     `dueAt` defaults to `addedAt + 3 days`.
 *  2. A row is claimed through its WHOLE identity set (`rowIdentities`: id, resolved_id, lineage
 *     root, lineage ids), so a compaction that mints a new tip does not drop a focused session.
 *  3. One toggle for a target set: all targets already focused → remove them all; otherwise add
 *     the missing ones. One item, one toggle — the rule Pin follows on the desktop.
 *  4. The badge is `focusPendingCount` — entries whose due moment has passed; the ask is
 *     `focusDays` old and "Keep 5 more days" sets `dueAt = now + 5 days`.
 *  5. A deleted session takes its entries with it (`pruneFocusEntries`).
 *
 * `focusListRows` picks the focused rows out of the feed the screens already hold and orders them
 * flat, most recent activity first — the desktop FocusList's own order.
 */

import { toMillis } from '../format';
import { rowIdentities, type IdentifiableRow } from '../logic/identity';

export type FocusEntry = {
  profile: string;
  sessionId: string;
  addedAt: number;
  dueAt: number;
};

/**
 * The LEGACY device-local key (0.27.0): an ARRAY of entries, this surface only.
 *
 * 0.28.0 — the list is shared with the desktop pane through `focus-v1`. This key is now READ-ONLY:
 * it is the migration source for an install that already has a list, and it is never written or
 * deleted again (the old list stays recoverable, exactly like every other `personae.*` migration).
 */
export const FOCUS_STORE_KEY = 'personae-focus-v1';
/** The synced document's device copy — the server shape, an entry map (`personae.<concept>.v1`). */
export const FOCUS_DOC_STORE_KEY = 'personae.focus.v1';
/** The shared key (`ui_state.py`'s `SHARED_KEYS`): the desktop pane's Target list is the same document. */
export const FOCUS_SYNC_KEY = 'focus-v1';
export const FOCUS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const FOCUS_SNOOZE_MS = 5 * 24 * 60 * 60 * 1000;

/** A menu target: the profile plus every id its row answers to (stored id first). */
export type FocusTarget = {
  profile: string;
  ids: string[];
};

/** Anything that is not an array of named, timed entries is not a focus list. Pure, idempotent. */
export function normalizeFocusEntries(raw: unknown): FocusEntry[] {
  const out: FocusEntry[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== 'object') continue;
    const source = entry as Record<string, unknown>;
    const profile = String(source.profile ?? '');
    const sessionId = String(source.sessionId ?? '');
    const addedAt = Number(source.addedAt) || 0;
    if (!profile || !sessionId || !(addedAt > 0)) continue;
    const key = `${profile}\u0000${sessionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dueAt = Number(source.dueAt) > 0 ? Number(source.dueAt) : addedAt + FOCUS_TTL_MS;
    out.push({ addedAt, dueAt, profile, sessionId });
  }
  return out;
}

/**
 * 0.28.0 — the SYNCED shape: the entry map the server stores for `focus-v1`.
 *
 *   { "<profile>:<sessionId>": { profile, sessionId, addedAt, dueAt } }
 *
 * The top-level names are the entries — that is what the server merges one at a time (per-entry
 * rev, per-entry tombstone), so the map IS the wire contract. The array every component uses stays
 * exactly what it was; this type and its two converters are the boundary.
 */
export type FocusDoc = Record<string, FocusEntry>;

/** The entry's name in the shared document (the server contract). */
export function focusEntryKey(profile: string, sessionId: string): string {
  return `${String(profile ?? '')}:${String(sessionId ?? '')}`;
}

/** A legal entry map from anything remote. Total: malformed entries drop, names are canonical. */
export function normalizeFocusDoc(raw: unknown): FocusDoc {
  const out: FocusDoc = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const source = raw as Record<string, unknown>;
  // Sorted names give the document ONE stable order, so `same` (JSON) compares documents honestly.
  for (const name of Object.keys(source).sort()) {
    const entry = source[name];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const profile = String(record.profile ?? '');
    const sessionId = String(record.sessionId ?? '');
    const addedAt = Number(record.addedAt) || 0;
    if (!profile || !sessionId || !(addedAt > 0)) continue;
    const dueAt = Number(record.dueAt) > 0 ? Number(record.dueAt) : addedAt + FOCUS_TTL_MS;
    out[focusEntryKey(profile, sessionId)] = { addedAt, dueAt, profile, sessionId };
  }
  return out;
}

/** The array the components read → the document the server stores. */
export function focusDocFromEntries(entries: readonly FocusEntry[]): FocusDoc {
  const out: FocusDoc = {};
  const doc = normalizeFocusDoc(Object.fromEntries(
    (Array.isArray(entries) ? entries : []).map((entry) => [focusEntryKey(entry?.profile, entry?.sessionId), entry]),
  ));
  for (const name of Object.keys(doc).sort()) out[name] = doc[name];
  return out;
}

/** The document → the array the components read. */
export function focusEntriesFromDoc(doc: FocusDoc | unknown): FocusEntry[] {
  const normal = normalizeFocusDoc(doc);
  return Object.keys(normal).map((name) => normal[name]);
}

/** Two documents say the same thing (canonical order, so a plain JSON compare is honest). */
export function sameFocusDoc(a: FocusDoc, b: FocusDoc): boolean {
  return JSON.stringify(normalizeFocusDoc(a)) === JSON.stringify(normalizeFocusDoc(b));
}

/**
 * 0.28.0 — ONE focus change, applied to the document as it exists ON THE SERVER.
 *
 * The phone's own change is an op, never its whole reading: `writeFocusOp` reads the desk's
 * document, applies this to THAT, and sends only what changed. It is the same rule `sections-v1`
 * moved to in 0.23.2, and for the same reason — a whole-document write from this surface's reading
 * deletes every entry the other surface owns and this one has not seen.
 */
export type FocusOp =
  | { kind: 'toggle'; targets: readonly FocusTarget[]; now: number }
  | { kind: 'remove'; profile: string; sessionId: string }
  | { kind: 'keep'; profile: string; sessionId: string; now: number }
  | { kind: 'prune'; profile: string; ids: readonly string[] }
  | { kind: 'merge'; entries: readonly FocusEntry[] }
  | { kind: 'patch'; put?: readonly FocusEntry[]; remove?: readonly string[] };

/**
 * The minimal PATCH between two documents: entries added or changed, and entry names removed.
 *
 * This is what the store queues for the wire. Unlike a semantic op (`toggle`), replaying a patch
 * is IDEMPOTENT — which matters when a remote payload is adopted while a local push is in flight
 * and the queued change is re-applied on top of the server's document.
 */
export function focusDocPatch(before: FocusDoc, after: FocusDoc): FocusOp | null {
  const put: FocusEntry[] = [];
  const remove: string[] = [];
  const left = normalizeFocusDoc(before);
  const right = normalizeFocusDoc(after);
  for (const [name, entry] of Object.entries(right)) {
    if (JSON.stringify(left[name]) !== JSON.stringify(entry)) put.push(entry);
  }
  for (const name of Object.keys(left)) if (!(name in right)) remove.push(name);
  if (!put.length && !remove.length) return null;
  return { kind: 'patch', put, remove };
}

/** Pure: apply one op to a document, through the same rules the array API uses. */
export function applyFocusOp(doc: FocusDoc, op: FocusOp): FocusDoc {
  const entries = focusEntriesFromDoc(doc);
  switch (op.kind) {
    case 'toggle':
      return focusDocFromEntries(toggleFocusEntries(entries, op.targets, op.now));
    case 'remove':
      return focusDocFromEntries(removeFocusEntry(entries, { profile: op.profile, sessionId: op.sessionId }));
    case 'keep':
      return focusDocFromEntries(keepFocusEntry(entries, { profile: op.profile, sessionId: op.sessionId }, op.now));
    case 'prune':
      return focusDocFromEntries(pruneFocusEntries(entries, op.profile, op.ids));
    case 'merge': {
      // A seed: an entry the document already has keeps the server's version (its clock may be newer).
      const out: FocusDoc = { ...doc };
      for (const entry of normalizeFocusEntries(op.entries)) {
        const name = focusEntryKey(entry.profile, entry.sessionId);
        if (!out[name]) out[name] = entry;
      }
      return focusDocFromEntries(Object.values(out));
    }
    case 'patch': {
      const out: FocusDoc = { ...normalizeFocusDoc(doc) };
      for (const name of op.remove ?? []) delete out[name];
      for (const entry of normalizeFocusEntries(op.put ?? [])) {
        out[focusEntryKey(entry.profile, entry.sessionId)] = entry;
      }
      return focusDocFromEntries(Object.values(out));
    }
  }
}

/** Every id a menu target answers to, deduped, stored id first. */
export function focusTargetIds(target: FocusTarget | IdentifiableRow): string[] {
  if (target && typeof target === 'object' && Array.isArray((target as FocusTarget).ids)) {
    return [...new Set(((target as FocusTarget).ids ?? []).map((value) => String(value ?? '').trim()).filter(Boolean))];
  }
  return [...rowIdentities(target as IdentifiableRow)];
}

/** The entry for a row, resolved through the row's own lineage — the desktop's `focusEntryFor`. */
export function focusEntryFor(entries: readonly FocusEntry[], profile: string, row: IdentifiableRow): FocusEntry | null {
  const ids = rowIdentities(row);
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (String(entry?.profile ?? '') !== String(profile ?? '')) continue;
    if (ids.has(String(entry.sessionId))) return entry;
  }
  return null;
}

/** Does this target already hold an entry in the list? */
function targetFocused(list: readonly FocusEntry[], target: FocusTarget): boolean {
  const ids = focusTargetIds(target);
  return list.some((entry) => entry.profile === target.profile && ids.includes(entry.sessionId));
}

/**
 * Toggle focus membership for a target set: all focused → remove them all; otherwise add the ones
 * missing. One item, one toggle — pure so the suite can pin it.
 */
export function toggleFocusEntries(entries: unknown, targets: readonly FocusTarget[], nowMs: number): FocusEntry[] {
  const list = normalizeFocusEntries(entries);
  const wanted = (Array.isArray(targets) ? targets : []).filter(
    (target) => target && target.profile && focusTargetIds(target).length > 0,
  );
  if (!wanted.length) return list;

  const at = Number(nowMs) || Date.now();
  const every = wanted.every((target) => targetFocused(list, target));

  if (every) {
    return list.filter(
      (entry) => !wanted.some((target) => target.profile === entry.profile && focusTargetIds(target).includes(entry.sessionId)),
    );
  }

  const next = [...list];
  for (const target of wanted) {
    if (targetFocused(next, target)) continue;
    const sessionId = focusTargetIds(target)[0];
    if (sessionId) next.push({ addedAt: at, dueAt: at + FOCUS_TTL_MS, profile: target.profile, sessionId });
  }
  return next;
}

/** How many entries the 3-day prompt is waiting on — what the Target badge counts. */
export function focusPendingCount(entries: readonly FocusEntry[], nowMs: number): number {
  const at = Number(nowMs) || 0;
  let count = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (Number(entry?.dueAt) > 0 && Number(entry.dueAt) <= at) count += 1;
  }
  return count;
}

/** Whole days since a session entered focus (at least 1). */
export function focusDays(entry: { addedAt?: unknown } | null | undefined, nowMs: number): number {
  const days = Math.floor(((Number(nowMs) || 0) - (Number(entry?.addedAt) || 0)) / 86_400_000);
  return Math.max(1, days);
}

/** Remove one entry (the row's Remove button). Returns the next list; the caller writes it. */
export function removeFocusEntry(entries: readonly FocusEntry[], entry: { profile?: unknown; sessionId?: unknown }): FocusEntry[] {
  const profile = String(entry?.profile ?? '');
  const sessionId = String(entry?.sessionId ?? '');
  return normalizeFocusEntries(entries).filter(
    (candidate) => !(candidate.profile === profile && candidate.sessionId === sessionId),
  );
}

/** "Keep 5 more days": the SAME entry, its due moment five days from the click. */
export function keepFocusEntry(entries: readonly FocusEntry[], entry: { profile?: unknown; sessionId?: unknown }, nowMs: number): FocusEntry[] {
  const at = Number(nowMs) || Date.now();
  const profile = String(entry?.profile ?? '');
  const sessionId = String(entry?.sessionId ?? '');
  return normalizeFocusEntries(entries).map((candidate) =>
    candidate.profile === profile && candidate.sessionId === sessionId ? { ...candidate, dueAt: at + FOCUS_SNOOZE_MS } : candidate,
  );
}

/** A deleted session: every entry stored under any of its ids goes with it. */
export function pruneFocusEntries(entries: readonly FocusEntry[], profile: string, ids: readonly string[]): FocusEntry[] {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean));
  return normalizeFocusEntries(entries).filter(
    (entry) => !(entry.profile === String(profile ?? '') && wanted.has(entry.sessionId)),
  );
}

export type FocusRow = {
  /** The row's own profile and live-continuation id (the screen opens `openId`). */
  profile: string;
  session: {
    id: string;
    profile?: string | null;
    resolved_id?: string | null;
    last_active?: number | null;
    started_at?: number | null;
    [key: string]: unknown;
  };
  entry: FocusEntry;
};

/**
 * The focused rows among the feed rows in hand, flat, most recent activity first — the desktop
 * FocusList's own order. A feed row without a matching entry is not in focus; an entry whose
 * session is not in the loaded window simply draws nothing (the desktop behaves the same way over
 * its loaded profile rows).
 */
export function focusListRows(entries: readonly FocusEntry[], sessions: readonly unknown[]): FocusRow[] {
  const out: FocusRow[] = [];
  for (const raw of Array.isArray(sessions) ? sessions : []) {
    if (!raw || typeof raw !== 'object') continue;
    const session = raw as FocusRow['session'];
    const profile = String(session.profile ?? 'default');
    const entry = focusEntryFor(entries, profile, session as IdentifiableRow);
    if (!entry) continue;
    out.push({ profile, session, entry });
  }
  out.sort((a, b) => {
    const when = (row: FocusRow) => toMillis(row.session.last_active ?? row.session.started_at) ?? 0;
    const diff = when(b) - when(a);
    if (diff !== 0) return diff;
    return a.profile.localeCompare(b.profile) || String(a.session.id).localeCompare(String(b.session.id));
  });
  return out;
}
