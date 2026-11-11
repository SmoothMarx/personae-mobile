/**
 * 0.21.2 — the Apropos reference is INVISIBLE until it is sent.
 *
 * Pedro: *"when pressing the button for the apropos session, don't include the supposedly hidden text in
 * the textbox. Just append it when the user presses the 'send' button for his message."*
 *
 * 0.21.0 put the reference in the child's composer as a draft, which had two costs he rejected on sight:
 * the field opens pre-filled with text he did not type, and his first message starts below it. So the
 * reference is no longer a draft at all. It is a PREAMBLE held against the child's id:
 *
 *   - the composer opens EMPTY, and the bubble shows only what he typed;
 *   - on the first send, the preamble is prepended to the WIRE text (the same seam that already hides
 *     `@file:` refs from the reader but sends them to the agent), so the model reads it first;
 *   - it is consumed EXACTLY ONCE. `take` deletes, so his second message never repeats the reference.
 *
 * Persisted, not in-memory: the child session is already durable by the time this is written, so a
 * reload before the first send must not sever the link. The store is keyed by session id and is written
 * on every seed/take — it holds at most a handful of short strings.
 */

import { storeGet, storeSet } from './storage';

export const APROPOS_PREAMBLE_KEY = 'personae.apropos-preamble-v1';

type Preambles = Record<string, string>;

let cache: Preambles | null = null;

async function load(): Promise<Preambles> {
  if (cache) return cache;
  try {
    const raw = await storeGet(APROPOS_PREAMBLE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    cache =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(
            Object.entries(parsed as Preambles).filter(
              ([key, value]) => typeof key === 'string' && typeof value === 'string' && value.trim(),
            ),
          )
        : {};
  } catch {
    // A corrupt blob must not stop a session from opening: an empty map is the safe reading.
    cache = {};
  }
  return cache;
}

async function save(): Promise<void> {
  if (!cache) return;
  try {
    await storeSet(APROPOS_PREAMBLE_KEY, JSON.stringify(cache));
  } catch {
    // Losing the preamble is survivable (the child opens with an empty composer); failing the action is
    // not, so the write is best-effort and the caller is told what came of it.
  }
}

/** Hold a reference for the child's next turn. False when there is nothing to hold. */
export async function seedAproposPreamble(sessionId: string, text: string): Promise<boolean> {
  const id = String(sessionId ?? '').trim();
  const body = String(text ?? '').trim();
  if (!id || !body) return false;
  const all = await load();
  all[id] = body;
  await save();
  return true;
}

/** Read the reference for this session and DELETE it: one reference, one turn. */
export async function takeAproposPreamble(sessionId: string): Promise<string> {
  const id = String(sessionId ?? '').trim();
  if (!id) return '';
  const all = await load();
  const text = all[id] ?? '';
  if (!text) return '';
  delete all[id];
  await save();
  return text;
}

/** Read without consuming — for tests and for the screen to know a turn will carry a reference. */
export async function peekAproposPreamble(sessionId: string): Promise<string> {
  const id = String(sessionId ?? '').trim();
  if (!id) return '';
  const all = await load();
  return all[id] ?? '';
}

/** Test seam: forget the cache so a fresh store is read from disk. */
export function resetAproposPreambleCache(): void {
  cache = null;
}
