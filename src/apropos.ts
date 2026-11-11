/**
 * 0.21.0 T3 — THE APROPOS ACTION, as one function with its two effects injected.
 *
 * The screen holds a `backend` and the module-level `draftStore`; this file holds the ORDER and nothing
 * else, so the order is testable without a phone:
 *
 *   1. create the child through the app's only create path, titled `Apropos: <parent>`;
 *   2. write the reference into the child's composer as a DRAFT (`draftStore.note` + `flush`);
 *   3. report the id back, so the caller can open the child.
 *
 * The seam cannot SUBMIT. `drafts` is typed to `note`/`flush` only and `createSession` to the create call
 * alone, so "never auto-sent" is not a promise in a comment: there is no argument through which a turn
 * could be started. That is the point of extracting it — the brief's rule ("a draft, never a submit") is
 * a property of the shape rather than of the author's care.
 */

import { aproposChildTitle, aproposDraftText } from './logic/aproposDraft';

/** The create call, narrowed to its answer: an id, and the title the server stored. */
export type AproposCreator = (
  title: string,
  profile: string,
) => Promise<{ id?: string; title?: string | null }>;

/**
 * 0.21.2 — the reference is held as a PREAMBLE, not written into the composer.
 *
 * Pedro: *"don't include the supposedly hidden text in the textbox. Just append it when the user presses
 * the 'send' button for his message."* The field must open empty, so this action writes nothing the
 * reader can see: it hands the text to the preamble store, which the THREAD consumes on its first send
 * (`takeAproposPreamble`) and prepends to the WIRE text only.
 */
export type AproposPreambleSink = {
  seed(sessionId: string, text: string): Promise<boolean>;
};

export type AproposOutcome = {
  /** The child session. */
  id: string;
  /** The title the child is opened with: the server's answer when it sends one, else the one asked for. */
  title: string;
  /** True when the reference is held for the child's first turn (the caller logs a false). */
  seeded: boolean;
};

/**
 * Start the child and draft the reference. `null` when the create answered no id at all — the caller
 * shows the refusal on its own notice channel rather than navigating to a session that does not exist.
 */
export async function startAproposChild(
  deps: { createSession: AproposCreator; preamble: AproposPreambleSink },
  input: { title?: string | null; id: string; profile?: string | null },
): Promise<AproposOutcome | null> {
  const asked = aproposChildTitle(input);
  const created = await deps.createSession(asked, String(input.profile ?? ''));
  const id = String(created?.id ?? '').trim();
  if (!id) return null;

  // The PREAMBLE — the same two lines the desktop writes, held out of sight until the first send.
  const seeded = await deps.preamble.seed(id, aproposDraftText(input));

  const stored = String(created?.title ?? '').trim();
  return { id, title: stored || asked, seeded };
}
