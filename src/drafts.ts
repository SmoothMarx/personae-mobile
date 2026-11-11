/**
 * The DEVICE's draft store — in memory, persisted on a debounce, shared with the desk.
 *
 * Why a module-level store and not React state. Two screens need the same document and they do not hold
 * the same objects: the THREAD owns the composer (it must read its session's draft on mount and write on
 * every keystroke), while the ROSTER owns the sync instance (it is the only place `useUiSync` lives, and
 * the thread screen is a separate route). `src/api/backend.ts` already establishes the pattern for
 * exactly this reason (`draftSessions`, `mintedLeases`): state that two screens share through no common
 * props lives in a module, not in a per-instance field.
 *
 * The division of labour, deliberately:
 *   - the THREAD calls `note()` on a keystroke, `flush()` on blur/unmount, `clear()` on a send;
 *   - the ROSTER calls `adopt()` when the server's `drafts-v1` arrives and subscribes to pushes.
 * Neither screen has to know about the other.
 *
 * Timing rules that are load-bearing:
 *   - a keystroke is written after ~400 ms of idle, never per character — a SecureStore write and a
 *     network push per keystroke is both a battery and a CPU cost for no gain;
 *   - blur/unmount FLUSH, so navigating away never loses the last word;
 *   - a send CLEARS immediately, and that clear is both a store write and (through the roster's
 *     subscription) a shared tombstone — emptying the box here empties it at the desk.
 */

import { isDraftSession } from './api/backend';
import { storeGet, storeSet } from './storage';
import {
  DRAFTS_STORE_KEY,
  draftTextFor,
  mergeDrafts,
  normalizeDrafts,
  sameDrafts,
  withDraft,
  type DraftModel,
} from './logic/drafts';

export type DraftStoreDeps = {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
  now?(): number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  debounceMs?: number;
  /**
   * Is this session id one the gateway has actually PERSISTED? A minted-but-unwritten id (`session.create`
   * has not landed yet, or the first read/submit has not succeeded) has nothing to key a draft against:
   * the id does not exist on the server, so a shared draft for it would be an orphan and a local draft
   * for it would be unreachable once the id is replaced by a resume.
   */
  durable?(sessionId: string): boolean;
};

export type DraftStore = {
  /** Load the device's copy once. Idempotent; merges (it never replaces what is already in memory). */
  ready(): Promise<void>;
  /** The text for one session, from memory. `''` when there is none. */
  text(sessionId: string): string;
  /** A keystroke. Returns false when the id is not durable (nothing was stored). */
  note(sessionId: string, text: string): boolean;
  /**
   * 0.21.0 T3 — write a draft for an id the SERVER just answered for (`session.create`). Same document,
   * same merge rules, no durability guard: see `seed` below for why the guard does not apply here.
   */
  seed(sessionId: string, text: string): boolean;
  /** Write the pending change NOW (blur, unmount, before a send). */
  flush(): Promise<void>;
  /** Drop one draft and write at once. A send is a commit, not a keystroke. */
  clear(sessionId: string): Promise<void>;
  /** Adopt the server's document: entry-wise by `at`, so a newer local draft survives. */
  adopt(value: unknown): Promise<void>;
  /** The whole document, synchronously — what `sharedFromPrefs` hands the sync. */
  snapshot(): DraftModel;
  /** Durable changes only (NOT per keystroke): what the roster pushes to the shared key. */
  subscribe(listener: (model: DraftModel) => void): () => void;
  /** Test seam: back to an empty, un-hydrated store. */
  reset(): void;
};

export function createDraftStore(deps: DraftStoreDeps): DraftStore {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const debounceMs = deps.debounceMs ?? 400;
  const durable = deps.durable ?? (() => true);

  let model: DraftModel = {};
  let readyPromise: Promise<void> | null = null;
  let timer: unknown = null;
  /** A change in memory that has not reached storage yet. */
  let dirty = false;
  const listeners = new Set<(model: DraftModel) => void>();

  function publish() {
    for (const listener of [...listeners]) {
      try {
        listener(model);
      } catch {
        // A listener is another screen's business; it must not break the write that just succeeded.
      }
    }
  }

  async function persist(publishIt = true) {
    dirty = false;
    await deps.save(JSON.stringify(model)).catch(() => undefined);
    if (publishIt) publish();
  }

  function cancelTimer() {
    if (timer) clearTimer(timer);
    timer = null;
  }

  function schedule() {
    cancelTimer();
    timer = setTimer(() => {
      timer = null;
      if (dirty) void persist();
    }, debounceMs);
  }

  function ready(): Promise<void> {
    if (!readyPromise) {
      readyPromise = (async () => {
        const raw = await deps.load().catch(() => null);
        if (!raw) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return; // a corrupt blob is no drafts, not a crash
        }
        const disk = normalizeDrafts(parsed);
        // MEMORY WINS TIES: it may already hold a draft adopted from the server, or one being typed
        // right now, and the disk copy is by definition older than either.
        const merged = mergeDrafts(model, disk);
        if (sameDrafts(merged, model)) return;
        model = merged;
        dirty = true;
        await persist();
      })();
    }
    return readyPromise;
  }

  function text(sessionId: string): string {
    return draftTextFor(model, sessionId);
  }

  function note(sessionId: string, value: string): boolean {
    const id = String(sessionId ?? '').trim();
    if (!id) return false;
    if (!durable(id)) return false;
    const next = withDraft(model, id, value, now());
    if (next === model) return false;
    model = next;
    dirty = true;
    schedule();
    return true;
  }

  /**
   * 0.21.0 T3 — SEED, for the Apropos child.
   *
   * `note` refuses an id this app minted and has not read yet (`drafts.ts`'s `durable`), because such an
   * id may not exist on the server at all. A session that `session.create` ANSWERED is the opposite case
   * — but the app marks that id as a draft too (`markDraftSession`, so the first 404 renders an empty
   * thread), so `note` would refuse the one write the whole action exists to make. The draft is therefore
   * written through here: same document, same entry-wise merge, persisted at once, because the child's
   * screen is opened a frame later and may even re-read storage before the debounce fired.
   */
  function seed(sessionId: string, text: string): boolean {
    const id = String(sessionId ?? '').trim();
    if (!id) return false;
    const next = withDraft(model, id, text, now());
    if (next === model) return false;
    model = next;
    dirty = true;
    void flush();
    return true;
  }

  async function flush(): Promise<void> {
    cancelTimer();
    if (!dirty) return;
    await persist();
  }

  async function clear(sessionId: string): Promise<void> {
    const id = String(sessionId ?? '').trim();
    const next = withDraft(model, id, '', now());
    if (next === model) {
      // Nothing to remove — but a pending keystroke for this id is still in the debounce, and it must
      // not land AFTER the clear (that would resurrect the sentence the user just sent).
      await flush();
      return;
    }
    model = next;
    dirty = true;
    await flush();
  }

  async function adopt(value: unknown): Promise<void> {
    const incoming = normalizeDrafts(value);
    const merged = mergeDrafts(model, incoming);
    if (sameDrafts(merged, model)) return;
    model = merged;
    dirty = true;
    /**
     * The DEVICE copy always follows. The SHARED push does not: it happens only when the merge produced
     * something the server's document does not already say. Adopting the server's own draft back is not
     * a change, and pushing it would bump the rev on every foreground refresh for no information —
     * `absorb` would then have to notice the echo. One rule: a push means "I know something you do not".
     */
    await persist(!sameDrafts(merged, incoming));
  }

  function subscribe(listener: (model: DraftModel) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function reset() {
    cancelTimer();
    model = {};
    dirty = false;
    readyPromise = null;
    listeners.clear();
  }

  return {
    ready,
    text,
    note,
    seed,
    flush,
    clear,
    adopt,
    snapshot: () => model,
    subscribe,
    reset,
  };
}

/** The app's single instance. `durable` is the gateway's persisted-id fact, not a guess. */
export const draftStore: DraftStore = createDraftStore({
  load: () => storeGet(DRAFTS_STORE_KEY),
  save: (value) => storeSet(DRAFTS_STORE_KEY, value),
  durable: (sessionId) => !isDraftSession(sessionId),
});
