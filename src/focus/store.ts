/**
 * 0.28.0 — the Focus (Target) list's STORE, now shared with the desktop pane.
 *
 * Until 0.28.0 the list was device-local: an ARRAY under `personae-focus-v1`, this surface only.
 * The desktop pane kept its own copy in plugin storage, so the two lists were two lists. Now the
 * shared options document carries it as `focus-v1` — an OBJECT entry map keyed
 * `profile:sessionId`, the shape the server merges entry by entry (`ui_state.py`):
 *
 *   { "<profile>:<sessionId>": { profile, sessionId, addedAt, dueAt } }
 *
 * The local document stays that exact server shape (under `personae.focus.v1`, the `personae.*`
 * scheme every synced document on this surface uses). The ARRAY every screen reads is unchanged:
 * `model.ts` converts at this boundary, and the store keeps publishing the array.
 *
 * MIGRATION (one way, never destructive):
 *   - the synced document is read first; if it is EMPTY and the legacy ARRAY under
 *     `personae-focus-v1` is non-empty, the array seeds the document;
 *   - the legacy key is READ-ONLY from 0.28.0 on: this store never writes it and never deletes it;
 *   - a non-empty document is never re-seeded from the legacy array.
 *
 * PUSHING: the phone does not own the whole document any more. Every local change is an OP (the
 * pure `applyFocusOp` from `model.ts`), handed to a PUSHER the roster installs — `writeFocusOp` in
 * `sync/uiSync.ts`, which READs the desk's document, applies the op to THAT and writes back only
 * what changed (`focus-v1` is in `ENTRY_WISE_KEYS`; `noteLocal` refuses a whole-document write for
 * it precisely so a stale, empty local reading can never wipe the desk's list). Ops are queued, so
 * a change made before the sync is configured (or while offline) is sent as soon as it can be.
 *
 * ADOPTING: a remote document arrives through `adopt` (the roster routes `onRemote('focus-v1')`
 * here). The server document is already the entry-wise union of every device, so it REPLACES the
 * local document — that is what lets a desk removal reach the phone. Any local op still waiting in
 * the queue is replayed on top of it and remains queued for its own push, so a local edit made
 * before the push landed is not lost.
 */

import { storeGet, storeSet } from '../storage';
import {
  FOCUS_DOC_STORE_KEY,
  FOCUS_STORE_KEY,
  applyFocusOp,
  focusDocFromEntries,
  focusDocPatch,
  focusEntriesFromDoc,
  normalizeFocusDoc,
  normalizeFocusEntries,
  sameFocusDoc,
  type FocusDoc,
  type FocusEntry,
  type FocusOp,
  type FocusTarget,
} from './model';

export type FocusSnapshotState = {
  /** The array every screen reads — the same shape 0.27.0 had. */
  entries: FocusEntry[];
  loaded: boolean;
};

export type FocusStoreDeps = {
  /** The synced document's device copy (server shape). */
  loadDoc(): Promise<string | null>;
  /** The 0.27.0 ARRAY under `personae-focus-v1` — read for migration only. */
  loadLegacy(): Promise<string | null>;
  /** Write the synced document's device copy. There is deliberately NO `saveLegacy`. */
  saveDoc(value: string): Promise<void>;
};

/** One local change, sent to the server through the entry-wise writer. `true` = it landed. */
export type FocusPusher = (op: FocusOp) => Promise<boolean>;

export type FocusStore = {
  /** Load the device copy once (migrating the legacy array on first load). Idempotent. */
  ready(): Promise<void>;
  /** Re-read the device copy (kept for the old `refreshFocus` callers). */
  refresh(): Promise<void>;
  /** The synced document, synchronously — what `sharedFromPrefs` hands the sync. */
  snapshot(): FocusDoc;
  /** The array the UI reads. */
  entries(): FocusEntry[];
  /** The React snapshot (stable object between publishes). */
  state(): FocusSnapshotState;
  subscribe(listener: () => void): () => void;
  toggle(target: FocusTarget, nowMs: number): FocusEntry[];
  remove(entry: { profile?: unknown; sessionId?: unknown }): FocusEntry[];
  keep(entry: { profile?: unknown; sessionId?: unknown }, nowMs: number): FocusEntry[];
  prune(profile: string, ids: readonly string[]): FocusEntry[];
  /** A remote payload for `focus-v1` (the server's document). Publishes so the screens redraw. */
  adopt(value: unknown): void;
  /** Install the entry-wise pusher (from `useUiSync`'s `writeFocus`); `null` detaches it. */
  setPusher(pusher: FocusPusher | null): void;
  /** Try to drain queued ops now (foreground, sync became configured). */
  flushPending(): Promise<void>;
  /** Test seam: back to an empty, un-hydrated store. */
  reset(): void;
};

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function createFocusStore(deps: FocusStoreDeps): FocusStore {
  let doc: FocusDoc = {};
  let loaded = false;
  let snapshot: FocusSnapshotState = { entries: [], loaded: false };
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  let pusher: FocusPusher | null = null;
  let queue: FocusOp[] = [];
  let draining: Promise<void> | null = null;

  function publish(): void {
    snapshot = { entries: focusEntriesFromDoc(doc), loaded };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A listener is a screen's business; it must not break the write that just landed.
      }
    }
  }

  function persist(): void {
    void deps.saveDoc(JSON.stringify(doc)).catch(() => undefined);
  }

  function drain(): Promise<void> {
    if (draining) return draining;
    if (!pusher) return Promise.resolve();
    draining = (async () => {
      while (queue.length && pusher) {
        const current = pusher;
        const ok = await current(queue[0]).catch(() => false);
        if (!ok) break; // keep it queued: the next flush / foreground retries
        queue.shift();
      }
    })()
      .finally(() => {
        draining = null;
        // A change queued while the previous pass was settling gets its own pass.
        if (queue.length && pusher) void drain();
      });
    return draining;
  }

  function enqueue(op: FocusOp): void {
    queue.push(op);
    void drain();
  }

  async function load(): Promise<void> {
    const stored = normalizeFocusDoc(parseJson(await deps.loadDoc().catch(() => null)));
    let next = stored;
    let migrated = false;
    if (!Object.keys(next).length) {
      const legacy = normalizeFocusEntries(parseJson(await deps.loadLegacy().catch(() => null)));
      if (legacy.length) {
        next = focusDocFromEntries(legacy);
        migrated = true;
      }
    }
    doc = next;
    loaded = true;
    publish();
    if (migrated) {
      persist();
      // Seed the shared list ONCE, through the entry-wise merge op (the desk's entries survive it).
      enqueue({ kind: 'merge', entries: focusEntriesFromDoc(doc) });
    }
  }

  function ready(): Promise<void> {
    if (loaded) return Promise.resolve();
    if (!loading) {
      loading = load().finally(() => {
        loading = null;
      });
    }
    return loading;
  }

  function refresh(): Promise<void> {
    if (!loaded) return ready();
    return load();
  }

  function applyLocal(op: FocusOp): FocusEntry[] {
    const before = doc;
    const next = applyFocusOp(before, op);
    doc = next;
    loaded = true;
    publish();
    persist();
    // Queue the minimal, IDEMPOTENT patch (not the semantic op): an adopt that lands while the
    // push is in flight can replay the queue on top of the server document safely.
    const patch = focusDocPatch(before, next);
    if (patch) enqueue(patch);
    return focusEntriesFromDoc(doc);
  }

  function adopt(value: unknown): void {
    // The server document is the entry-wise union; replay this device's not-yet-pushed ops on top.
    let next = normalizeFocusDoc(value);
    let replayed = false;
    for (const op of queue) {
      next = applyFocusOp(next, op);
      replayed = true;
    }
    if (!replayed && sameFocusDoc(next, doc)) return;
    doc = next;
    loaded = true;
    publish();
    persist();
  }

  return {
    ready,
    refresh,
    snapshot: () => doc,
    entries: () => focusEntriesFromDoc(doc),
    state: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    toggle(target, nowMs) {
      return applyLocal({ kind: 'toggle', targets: [target], now: nowMs });
    },
    remove(entry) {
      return applyLocal({
        kind: 'remove',
        profile: String(entry?.profile ?? ''),
        sessionId: String(entry?.sessionId ?? ''),
      });
    },
    keep(entry, nowMs) {
      return applyLocal({
        kind: 'keep',
        profile: String(entry?.profile ?? ''),
        sessionId: String(entry?.sessionId ?? ''),
        now: nowMs,
      });
    },
    prune(profile, ids) {
      const next = applyFocusOp(doc, { kind: 'prune', profile, ids });
      if (sameFocusDoc(next, doc)) return focusEntriesFromDoc(doc);
      return applyLocal({ kind: 'prune', profile, ids });
    },
    adopt,
    setPusher(next) {
      pusher = next;
      if (next && queue.length) void drain();
    },
    flushPending: () => drain(),
    reset() {
      doc = {};
      loaded = false;
      snapshot = { entries: [], loaded: false };
      loading = null;
      queue = [];
      draining = null;
      pusher = null;
      listeners.clear();
    },
  };
}

/** The app's single instance. The legacy key is loaded, never saved. */
export const focusStore: FocusStore = createFocusStore({
  loadDoc: () => storeGet(FOCUS_DOC_STORE_KEY),
  loadLegacy: () => storeGet(FOCUS_STORE_KEY),
  saveDoc: (value) => storeSet(FOCUS_DOC_STORE_KEY, value),
});
