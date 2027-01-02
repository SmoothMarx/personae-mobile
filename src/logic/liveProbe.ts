/**
 * 0.45.0 — the live-status probe: what the last `session.active_list` poll answered, or why it did
 * not. A silent failure in that RPC is exactly how the 0.42.0/0.43.0 dot fixes could ship and still
 * leave every dot grey on the device — nothing in the UI could tell. Settings shows this line.
 */
export type LiveProbe = {
  at: number;
  ok: boolean;
  working: number;
  waiting: number;
  error?: string;
} | null;

let current: LiveProbe = null;
const listeners = new Set<() => void>();

export function noteLiveProbe(probe: LiveProbe): void {
  current = probe;
  for (const listener of listeners) listener();
}

export function liveProbe(): LiveProbe {
  return current;
}

export function subscribeLiveProbe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam. */
export function __resetLiveProbe(): void {
  current = null;
}
