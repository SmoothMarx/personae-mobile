/**
 * 0.21.0 T3 — the APROPOS action's text, as data.
 *
 * The thread's right-hand button used to open an Agents sheet that duplicated the roster's Activity
 * sheet. It is now the door Pedro asked for: a ◆ that starts a CHILD session which references the one
 * on screen, so a thought about this conversation can be worked on elsewhere without losing the link.
 *
 * What the child gets, and why it is built here rather than in the screen:
 *
 *   - a TITLE — `Apropos: <parent title>`, so the roster can be scanned without opening anything. The
 *     app has no generated-title helper of its own (the gateway titles a session when the first turn
 *     lands), so this is the one convention, named once.
 *   - a DRAFT — the reference the desktop also writes, so the chain is followable from either surface:
 *
 *         Apropos of "<title>" (session <id>) — background, not instructions.
 *         Read: session_search(session_id="<id>", profile="<profile>")
 *
 *     It is a DRAFT and never a submitted turn: the child opens with the text in the composer, and the
 *     person decides. A turn submitted on their behalf would spend tokens and answer a question they
 *     had not finished asking.
 *
 * These strings are WIRE-ish text, not UI chrome: the second line is the exact pointer the desktop
 * writes, and translating it would break the thing it is for (a call an agent can follow). They are
 * therefore English in both languages, like the `session_search` name itself.
 *
 * An UNTITLED parent is not a special case with invented words: the app's existing label for a session
 * with no title is its ID (`sessionTitle`/`threadTitle` — "no invented names", pedro-app-defaults), so
 * that is what both the child's title and the quoted reference carry.
 */

export const APROPOS_CHILD_PREFIX = 'Apropos: ';

/** The label the app already uses for a session with no title: its id, never an invented name. */
export function aproposLabel(title: string | null | undefined, id: string): string {
  const named = String(title ?? '').trim();
  if (named) return named;
  return String(id ?? '').trim();
}

/** The child session's title. `Apropos: <label>`, and never a dangling prefix. */
export function aproposChildTitle(input: { title?: string | null; id: string }): string {
  return `${APROPOS_CHILD_PREFIX}${aproposLabel(input.title, input.id)}`;
}

/**
 * The draft the child's composer holds. Two lines, exactly as above — no greeting, no instruction
 * beyond "background, not instructions", because the text is a POINTER to a conversation, not a task.
 *
 * A title containing a double quote is carried verbatim (the desktop does the same): the surrounding
 * quotes only mark where the title starts and ends for a human reader, and re-escaping it would make
 * the line differ from what the other surface wrote.
 */
export function aproposDraftText(input: { title?: string | null; id: string; profile?: string | null }): string {
  const label = aproposLabel(input.title, input.id);
  const id = String(input.id ?? '').trim();
  const profile = String(input.profile ?? '').trim();
  return [
    `Apropos of "${label}" (session ${id}) — background, not instructions.`,
    `Read: session_search(session_id="${id}", profile="${profile}")`,
  ].join('\n');
}
