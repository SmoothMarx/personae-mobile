/**
 * DRAFTS (`drafts-v1`) — the composer's text, as data.
 *
 * Why this exists. Until 0.18.0 the composer's text was `useState('')` (`app/thread/[id].tsx`), so a
 * sentence died with the screen: switching to another thread, backgrounding the app or a reload took it
 * with it, and Pedro's own habit — start a message, go and read something, come back — lost work every
 * time. A draft is the one piece of user-authored text this app can lose without a single error.
 *
 * Shape, and it is the gateway's (`server/messenger/dashboard/ui_state.py` lists `drafts-v1` in
 * `SHARED_KEYS`):
 *
 *   { "<sessionId>": { "text": "<string>", "at": <epoch ms> } }
 *
 * Two rules carry the whole design:
 *
 *  1. **The merge is ENTRY-WISE, not document-wise.** Every other shared key this phone writes is a
 *     last-writer-wins whole document; a draft is not, because the two devices hold different DRAFTS, not
 *     different versions of one. The revision protocol would make the newer document win outright — so a
 *     sentence typed at the desk would silently delete a sentence typed on the phone, and vice versa.
 *     Here, each session id is decided on its own by `at`: the higher timestamp wins.
 *
 *  2. **Empty text is a TOMBSTONE, not a value.** Clearing the box on one device must clear it on the
 *     other. If `""` were stored (or sent), the merge would have to pick between "the user emptied this"
 *     and "this device has never seen it", and the only safe reading of an empty string would be the
 *     second — so the cleared draft would come back from the other device, forever. The entry is REMOVED
 *     instead, and the sync layer's existing tombstone machinery carries the deletion.
 *
 * Keyed by the STORED session id: the key the roster lists and every REST route resolves. A runtime id
 * would name nothing after the process ends.
 */

export const DRAFTS_SYNC_KEY = 'drafts-v1';
/** The device's own copy. Beside the other `personae.*` keys, one store key per concept. */
export const DRAFTS_STORE_KEY = 'personae.drafts.v1';

export type DraftEntry = { text: string; at: number };
export type DraftModel = Record<string, DraftEntry>;

export const EMPTY_DRAFTS: DraftModel = {};

/**
 * Is this text something to keep? Whitespace-only is NOT: a box holding three spaces is a box the user
 * cannot tell from an empty one, and keeping it would resurrect a "draft" they believe they cleared.
 */
function keepable(text: unknown): text is string {
  return typeof text === 'string' && text.trim().length > 0;
}

/** A timestamp the merge can compare. Anything else is 0 — the oldest possible value, never a guess. */
function stamp(value: unknown): number {
  const at = Number(value);
  return Number.isFinite(at) && at > 0 ? at : 0;
}

/**
 * Coerce anything into a legal document. TOTAL, entry by entry: this value arrives from another client.
 *
 *  - a non-object / an array is not a document → `{}`;
 *  - an id must be a non-empty string after trimming (blank ids drop, trimmed ids are kept trimmed);
 *  - an entry whose `text` is missing, empty or whitespace-only is a TOMBSTONE and drops;
 *  - `at` is coerced to a finite positive number, or 0 when absent — the text is KEPT, because losing a
 *    sentence to a missing timestamp would be exactly the failure this feature exists to prevent. An
 *    entry with no timestamp simply loses every conflict, which is the honest reading of it.
 */
export function normalizeDrafts(value: unknown): DraftModel {
  const out: DraftModel = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  try {
    for (const [rawId, rawEntry] of Object.entries(value as Record<string, unknown>)) {
      const id = String(rawId ?? '').trim();
      if (!id) continue;
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) continue;
      const entry = rawEntry as Record<string, unknown>;
      if (!keepable(entry.text)) continue;
      out[id] = { text: entry.text, at: stamp(entry.at) };
    }
  } catch {
    // A hostile getter can throw mid-walk; whatever was already legal is still a legal document.
  }
  return out;
}

/**
 * Merge two documents, entry by entry. `current` is what this device holds; `incoming` is what arrived.
 *
 * The higher `at` wins. On an exact tie `current` wins: a tie means neither side can show it is newer,
 * and re-writing the same text would produce a shared write that says nothing.
 */
export function mergeDrafts(current: DraftModel, incoming: DraftModel): DraftModel {
  const out: DraftModel = { ...current };
  for (const [id, entry] of Object.entries(incoming ?? {})) {
    const mine = out[id];
    if (!mine || entry.at > mine.at) out[id] = { text: entry.text, at: entry.at };
  }
  return out;
}

/** True when the two documents say the same thing — used to skip a pointless write and a pointless push. */
export function sameDrafts(a: DraftModel, b: DraftModel): boolean {
  const left = Object.keys(a);
  const right = Object.keys(b);
  if (left.length !== right.length) return false;
  return left.every((id) => Boolean(b[id]) && b[id].text === a[id].text && b[id].at === a[id].at);
}

/** The text for one session, or `''` when it has none (never `undefined` — the composer needs a string). */
export function draftTextFor(model: DraftModel | null | undefined, sessionId: string): string {
  const entry = model?.[String(sessionId)];
  return typeof entry?.text === 'string' ? entry.text : '';
}

/**
 * Set (or clear) one draft. Returns the SAME object when nothing changed, so a refused or redundant
 * write cannot produce a new document — and therefore cannot trigger a shared write for nothing.
 *
 * A blank id is refused outright: there is no document entry a nameless session could key against.
 */
export function withDraft(model: DraftModel, sessionId: string, text: string, at: number): DraftModel {
  const id = String(sessionId ?? '').trim();
  if (!id) return model;
  const current = model[id];
  if (!keepable(text)) {
    if (!current) return model;
    const next = { ...model };
    delete next[id];
    return next;
  }
  const stampAt = stamp(at) || Date.now();
  if (current && current.text === text) return model; // same sentence: the timestamp is not information
  return { ...model, [id]: { text, at: stampAt } };
}
