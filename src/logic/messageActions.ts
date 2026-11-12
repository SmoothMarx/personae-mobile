/**
 * 0.22.0 T3 — the OWN-BUBBLE menu, as data.
 *
 * Pedro: *"integrate message options found in the desktop into a long-press menu, when the user
 * long-presses one of his bubbles."* The desktop's own-bubble bar offers Copy, Edit and Expand, so the
 * phone offers the same three verbs — with the one honest difference the wire forces, spelled out
 * below.
 *
 * ── What the phone CANNOT do, and therefore does not pretend to ────────────────────────────────
 *
 * The desktop's **Edit** rewrites the message and re-runs the turn client-side. The gateway publishes no
 * `message.edit` RPC (measured against `tui_gateway/`), so a phone cannot replace a stored message or
 * re-run it in place. The verb here is therefore *Edit in composer*: it puts the exact text back in the
 * input so it can be changed and SENT as a new turn. Nothing is rewritten, nothing is truncated, and no
 * message is forked behind the user's back — the label says precisely what happens.
 *
 * **Reactions / per-message emoji are absent on purpose.** They are desktop-local and never sync, so a
 * phone that drew them would show a feature that silently means nothing on the other surfaces.
 *
 * ── Why there is a collapsed preview at all ────────────────────────────────────────────────────
 *
 * The desktop's bar offers Expand because the desktop truncates a long own message. The phone did not —
 * it painted every own message in full, so there was nothing for the verb to act on. A long message (a
 * pasted log, a paragraph) now folds to a bounded preview, and `Expand` / `Collapse` is the verb that
 * reverses it. Short messages are never touched: the fold is the exception, and the ellipsis line says
 * so, so no reader can mistake a preview for the whole thing.
 */

/** A long own message folds past this many lines… */
export const OWN_PREVIEW_MAX_LINES = 10;
/** …or this many characters, whichever comes first. */
export const OWN_PREVIEW_MAX_CHARS = 600;
/** The mark that ends a folded preview. One character, so it cannot be mistaken for the message. */
export const PREVIEW_ELLIPSIS = '…';

export type MessageActionKey = 'copy' | 'toggle' | 'edit';

export type MessageAction = {
  key: MessageActionKey;
  /** A key into `t.thread.messageOptions`, resolved by the screen. */
  label: 'copy' | 'expand' | 'collapse' | 'edit';
  icon: string;
};

export type OwnPreview = {
  /** What the bubble paints right now. */
  text: string;
  /** True when the message is long enough that a preview is drawn at all. */
  truncated: boolean;
  /** True when the reader has opened it (empty when `truncated` is false). */
  open: boolean;
};

/**
 * The bubble's text for one own message.
 *
 * `toggled` is the thread's existing expansion `Set` (the one the machinery rows use), reused rather
 * than duplicated: for an own message a key in that set MEANS "the reader opened this one", because the
 * default for a long message is the preview.
 */
export function messagePreviewFor(input: {
  key: string;
  text: string;
  toggled: ReadonlySet<string>;
}): OwnPreview {
  const folded = collapseOwnText(input.text);
  if (!folded.truncated) return { text: input.text, truncated: false, open: true };
  const open = input.toggled.has(input.key);
  return { text: open ? input.text : folded.text, truncated: true, open };
}

/**
 * The preview: the first `OWN_PREVIEW_MAX_LINES` lines, or the first `OWN_PREVIEW_MAX_CHARS` characters
 * when a line is enormous, ending with the ellipsis.
 *
 * Cut on a boundary a reader can follow — a line break when the line limit is what bit, otherwise the
 * character cap. `truncated: false` means "paint the text as it is", never "paint an edited version".
 */
export function collapseOwnText(text: string): { text: string; truncated: boolean } {
  const source = String(text ?? '');
  if (source.length <= OWN_PREVIEW_MAX_CHARS) {
    const lines = source.split('\n');
    if (lines.length <= OWN_PREVIEW_MAX_LINES) return { text: source, truncated: false };
    return { text: `${lines.slice(0, OWN_PREVIEW_MAX_LINES).join('\n')}${PREVIEW_ELLIPSIS}`, truncated: true };
  }
  const head = source.slice(0, OWN_PREVIEW_MAX_CHARS);
  const lineBreak = head.lastIndexOf('\n');
  // A cap inside a very long first line is cut at the character cap: there is no line to fall back to.
  const cut = lineBreak > 0 ? head.slice(0, lineBreak) : head;
  return { text: `${cut}${PREVIEW_ELLIPSIS}`, truncated: true };
}

/**
 * The sheet as the screen consumes it: what the bubble folds to, and which verbs exist.
 *
 * ONE entry point, because the two halves must agree — `toggle` only while a preview is drawn, and
 * every verb gone for a role that is not the user's own. The screen calls this (never the two helpers
 * separately), so a change to the rule cannot reach the menu without reaching the bubble too.
 */
export function messageSheetFor(input: {
  key: string;
  text: string;
  role: 'user' | 'assistant' | 'other';
  toggled: ReadonlySet<string>;
}): { preview: OwnPreview; actions: MessageAction[] } {
  const preview = messagePreviewFor({ key: input.key, text: input.text, toggled: input.toggled });
  return {
    preview,
    actions: messageActionsFor({
      role: input.role,
      text: input.text,
      truncated: preview.truncated,
      open: preview.open,
    }),
  };
}

/**
 * Exactly what Copy puts on the clipboard: the message's OWN string, byte for byte.
 *
 * It exists as a named rule so the screen has nowhere to be tempted: Copy reads the message, never the
 * preview, and never a trimmed or re-joined version of it. Leading and trailing whitespace, quote
 * characters and newlines are the sender's and are copied as typed.
 */
export function clipboardTextFor(input: { text: string }): string {
  return String(input.text ?? '');
}

/**
 * The verbs the sheet offers — for the USER's own bubble and for nothing else.
 *
 * A message from the other side is not editable in the desktop's own-bubble bar either, and re-sending
 * someone else's sentence as one's own is exactly the sort of thing a menu should not make easy. Every
 * other role gets an EMPTY list, which the screen renders as "no sheet" rather than as an empty modal.
 */
export function messageActionsFor(input: {
  role: 'user' | 'assistant' | 'other';
  text: string;
  truncated: boolean;
  open: boolean;
}): MessageAction[] {
  if (input.role !== 'user') return [];
  const actions: MessageAction[] = [];
  if (String(input.text ?? '').length) {
    actions.push({ key: 'copy', label: 'copy', icon: 'copy-outline' });
  }
  if (input.truncated) {
    actions.push(
      input.open
        ? { key: 'toggle', label: 'collapse', icon: 'chevron-up' }
        : { key: 'toggle', label: 'expand', icon: 'chevron-down' },
    );
  }
  /**
   * Edit is offered whenever there is text to put back. It is NOT hidden when the message is long — the
   * composer takes the whole thing, which is the one thing the desktop's Edit does that a phone CAN do.
   */
  if (String(input.text ?? '').length) {
    actions.push({ key: 'edit', label: 'edit', icon: 'create-outline' });
  }
  return actions;
}
