/**
 * 0.27.0 F1 — the Focus list's store: one module-level state shared by every screen that reads it
 * (the roster's menu and header badge, and the /focus screen), persisted device-local under the
 * desktop's own key (`personae-focus-v1`).
 *
 * The desktop pane keeps this list in its own plugin storage; so does the phone — the list is the
 * user's short list for THIS device, exactly like the pane view and the toasts on the desktop.
 * All the rules (normalise, toggle, due, keep, prune, lineage claim) live in `./model.ts`; this
 * file only owns the store, the listeners, and the React binding.
 */

import { useEffect, useSyncExternalStore } from 'react';

import { storeGet, storeSet } from '../storage';
import {
  FOCUS_STORE_KEY,
  focusPendingCount,
  keepFocusEntry,
  normalizeFocusEntries,
  pruneFocusEntries,
  removeFocusEntry,
  toggleFocusEntries,
  type FocusEntry,
  type FocusTarget,
} from './model';

type FocusState = {
  entries: FocusEntry[];
  loaded: boolean;
};

let state: FocusState = { entries: [], loaded: false };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: FocusState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): FocusState {
  return state;
}

async function readStore(): Promise<void> {
  let entries: FocusEntry[] = [];
  try {
    const raw = await storeGet(FOCUS_STORE_KEY);
    entries = normalizeFocusEntries(raw ? JSON.parse(raw) : []);
  } catch {
    entries = [];
  }
  publish({ entries, loaded: true });
}

/** Load once per process; a second caller waits on the same read. */
export function loadFocus(): Promise<void> {
  if (state.loaded) return Promise.resolve();
  if (!loading) {
    loading = readStore().finally(() => {
      loading = null;
    });
  }
  return loading;
}

/** Re-read the stored list (a screen regains focus, or another surface wrote it). */
export async function refreshFocus(): Promise<void> {
  await readStore();
}

function writeEntries(next: FocusEntry[]): FocusEntry[] {
  const entries = normalizeFocusEntries(next);
  publish({ entries, loaded: true });
  void storeSet(FOCUS_STORE_KEY, JSON.stringify(entries)).catch(() => undefined);
  return entries;
}

/** The snapshot's entries without touching React — for callers outside a component. */
export function focusEntries(): FocusEntry[] {
  return state.entries;
}

/** One toggle for a menu target. Returns the next list. */
export function toggleFocusTarget(target: FocusTarget, nowMs: number = Date.now()): FocusEntry[] {
  return writeEntries(toggleFocusEntries(state.entries, [target], nowMs));
}

/** The row's Remove button. */
export function removeFocus(entry: FocusEntry): FocusEntry[] {
  return writeEntries(removeFocusEntry(state.entries, entry));
}

/** "Keep 5 more days". */
export function keepFocus(entry: FocusEntry, nowMs: number = Date.now()): FocusEntry[] {
  return writeEntries(keepFocusEntry(state.entries, entry, nowMs));
}

/**
 * A session was deleted from the app: drop any focus entries stored under its ids. A no-op when
 * nothing changed (so it never rewrites the store on an unrelated delete).
 */
export function pruneFocus(profile: string, ids: readonly string[]): FocusEntry[] {
  const next = pruneFocusEntries(state.entries, profile, ids);
  if (next.length === state.entries.length) return state.entries;
  return writeEntries(next);
}

export function useFocus() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!snap.loaded) void loadFocus();
  }, [snap.loaded]);

  return {
    entries: snap.entries,
    loaded: snap.loaded,
    pending: focusPendingCount(snap.entries, Date.now()),
    toggle: (target: FocusTarget) => toggleFocusTarget(target),
    remove: (entry: FocusEntry) => removeFocus(entry),
    keep: (entry: FocusEntry) => keepFocus(entry),
  };
}
