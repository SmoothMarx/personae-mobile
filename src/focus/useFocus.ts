/**
 * 0.28.0 — the Focus list's React binding. The store itself lives in `./store` and is SHARED with
 * the desktop pane through the phone's options-sync client (`focus-v1`, an entry map keyed
 * `profile:sessionId`). See `./store` for the migration and the push/adopt rules.
 *
 * Every function the screens import keeps the 0.27.0 signature and behaviour: the array API is
 * unchanged — only the storage beneath it moved from a device-local array to the shared document.
 */

import { useEffect, useSyncExternalStore } from 'react';

import { focusPendingCount, type FocusEntry, type FocusTarget } from './model';
import { focusStore } from './store';

/** Load once per process; a second caller waits on the same read. */
export function loadFocus(): Promise<void> {
  return focusStore.ready();
}

/** Re-read the stored document (a screen regains focus, or another surface wrote it). */
export function refreshFocus(): Promise<void> {
  return focusStore.refresh();
}

/** The snapshot's entries without touching React — for callers outside a component. */
export function focusEntries(): FocusEntry[] {
  return focusStore.entries();
}

/** One toggle for a menu target. Returns the next list and queues the entry-wise push. */
export function toggleFocusTarget(target: FocusTarget, nowMs: number = Date.now()): FocusEntry[] {
  return focusStore.toggle(target, nowMs);
}

/** The row's Remove button. */
export function removeFocus(entry: FocusEntry): FocusEntry[] {
  return focusStore.remove(entry);
}

/** "Keep 5 more days". */
export function keepFocus(entry: FocusEntry, nowMs: number = Date.now()): FocusEntry[] {
  return focusStore.keep(entry, nowMs);
}

/**
 * A session was deleted from the app: drop any focus entries stored under its ids. A no-op when
 * nothing changed (so it never rewrites the store or pushes on an unrelated delete).
 */
export function pruneFocus(profile: string, ids: readonly string[]): FocusEntry[] {
  return focusStore.prune(profile, ids);
}

export function useFocus() {
  const snap = useSyncExternalStore(focusStore.subscribe, focusStore.state, focusStore.state);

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
