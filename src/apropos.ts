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
 * 0.22.0 adds a fourth: record the child in the shared `apropos-v1` document, through the injected
 * `links` sink (one entry, read-merge-write — `writeAproposLink`). Both entry points that can start a
 * child pass that sink, so the roster's `Apropos ▸ From this session` and the thread's ◆ mint the same
 * link by the same code, and neither can drift from the other.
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

/**
 * 0.22.0 — the link writer. A created child is a fact about the shared `apropos-v1` document, not just
 * a local preference, so the action records it through the one entry-wise writer
 * (`writeAproposLink`). Injected for the same reason the create call is: the order is testable without
 * a network.
 *
 * It is typed to a BOOLEAN, and that is the whole of its contract at this seam: a link that could not
 * be written must never turn the create into a failure. The child exists either way — the only thing
 * lost is the desktop's ↳.
 */
export type AproposLinkSink = {
  record(entry: { profile: string; childId: string; at: number; title?: string | null; parentId: string }): Promise<boolean>;
};

export type AproposOutcome = {
  /** The child session. */
  id: string;
  /** The title the child is opened with: the server's answer when it sends one, else the one asked for. */
  title: string;
  /** True when the reference is held for the child's first turn (the caller logs a false). */
  seeded: boolean;
  /**
   * 0.22.0 — true when the shared document now carries this child's link, false when it does not (no
   * link sink wired, an unreadable document, or an offline desk). The caller says so; it never blocks.
   */
  linked: boolean;
};

/**
 * Start the child, hold the reference, and record the link.
 *
 * `null` when the create answered no id at all — the caller shows the refusal on its own notice channel
 * rather than navigating to a session that does not exist.
 *
 * 0.22.0 — the link write is the LAST step and it cannot fail the action: `linked: false` says the
 * child is not marked on the other surfaces, which is honest, where a thrown error would report a
 * create that actually happened as a failed one.
 */
export async function startAproposChild(
  deps: {
    createSession: AproposCreator;
    preamble: AproposPreambleSink;
    /** Optional: an older call site simply does not record links. */
    links?: AproposLinkSink;
  },
  input: { title?: string | null; id: string; profile?: string | null },
): Promise<AproposOutcome | null> {
  const asked = aproposChildTitle(input);
  const created = await deps.createSession(asked, String(input.profile ?? ''));
  const id = String(created?.id ?? '').trim();
  if (!id) return null;

  // The PREAMBLE — the same two lines the desktop writes, held out of sight until the first send.
  const seeded = await deps.preamble.seed(id, aproposDraftText(input));

  // The LINK — one entry, merged into the document the desk last reported (see `writeAproposLink`).
  let linked = false;
  if (deps.links) {
    linked = await deps.links
      .record({
        profile: String(input.profile ?? ''),
        childId: id,
        at: Date.now(),
        title: input.title,
        parentId: input.id,
      })
      .catch(() => false);
  }

  const stored = String(created?.title ?? '').trim();
  return { id, title: stored || asked, seeded, linked };
}
