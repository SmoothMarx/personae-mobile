# BRIEF — Personae mobile 0.22.0: the new-session hero, Apropos parity, message options

You are the ONLY builder on `~/Projects/personae-mobile`. Do not touch other repos. Never edit
`~/.hermes/plugins/**`, `~/.hermes/hermes-agent/**` (read-only reference), or anything on hq-windows.

## Baseline (verify first, again at the end)

- Baseline commit: `6bfdb92` (0.21.2). Version on disk 0.21.2 / versionCode 37.
- `npx tsx tests/run.ts` → **433/433**, `npm run typecheck` → silent.
- **Do not bump the version, do not build an APK, do not commit.**

## T1 — the empty-session hero

Pedro: *"You see the hero that shows up when the user starts a new session, showing the name and profile
picture? Is it possible to do the same on Android?"* Yes. In `app/thread/[id].tsx`, when the thread has
**no messages yet** (and is not loading, not streaming), draw a centred hero instead of an empty list:

- the profile's picture through the existing `src/Avatar.tsx` (the roster already resolves profile
  assets — reuse `src/logic/avatars.ts`, do not add a second resolver), at a hero size;
- the profile's display name under it, and the model line beneath that if the screen already knows it;
- it disappears the moment the first message or live turn exists — no flash after send;
- the text follows the 0.20.0 text scale (no frozen `fontSize:`);
- both languages (a one-line prompt under the name is fine, e.g. "What are we working on?" — your
  words, translate both).

## T2 — Apropos, both halves

(a) **From the roster.** A session row's long-press menu gains `Apropos ▸ From this session` (label the
way the app already labels it — one vocabulary). It must call the SAME path the thread's ◆ uses
(`startAproposChild` in `src/apropos.ts` + the preamble store), then open the child. No second
implementation, no duplicate title convention.

(b) **The phone must WRITE the link.** Today `apropos-v1` is in `READ_ONLY_KEYS` (`src/sync/uiSync.ts`)
because the phone could not author a link. It can now, so a child created on the phone must appear on
the desktop with its ◆/↳ marks. That means:
- `apropos-v1` becomes writable, BUT the write is **ENTRY-WISE, never a whole-document replace**: read
  the current value, add/merge this one entry, write it back. Another surface's entries must survive a
  phone push untouched. The desktop's shape is
  `{ [profile]: { [childId]: { at, kind: 'session' | 'group', label, parent? } } }` — match what
  `src/logic/aproposMarks.ts` already decodes, and prove round-trip with it.
- keep the read-only adoption path intact (marks still arrive from the desktop).
- if the phone cannot see the current document, it must NOT overwrite it (skip the write and say so),
  because a blind write deletes every link the desktop made.

## T3 — long-press on the user's own bubble

Pedro: *"integrate message options found in the desktop into a long-press menu, when the user
long-presses one of his bubbles."*

The desktop's own-bubble bar offers Copy, Edit and Expand. Implement a long-press sheet on messages
with role `user` only:

- **Copy** — the message's exact text to the clipboard, with the app's existing confirmation/notice
  pattern (do not invent a toast system).
- **Expand / Collapse** — for messages the thread currently truncates.
- **Edit in composer** — puts the text back in the input so it can be changed and re-sent.

**Limit, and it is not negotiable:** the gateway has NO message-edit RPC (checked: no `message.edit`
in `tui_gateway/`). The desktop's Edit rewrites and reruns client-side; mobile cannot, and must not
pretend to. So the action is labelled as putting the text back in the composer, and nothing is
truncated or forked behind the user's back.
Reactions and per-message emoji are desktop-local and do not sync — **leave them out** and say so.

## Rules

- Additive; every new string in BOTH `en` and `pt`.
- No second copy of an existing helper (rename path, avatar resolver, create path, draft store).
- `npm run typecheck` silent; `npx tsx tests/run.ts` ≥433 green. New checks: the hero renders on an
  empty thread and not otherwise; the apropos entry merge keeps a foreign entry intact and the write is
  refused when the document is unreadable; the long-press sheet only opens for `user` role and Copy
  yields the exact text. Say which mutation reddens each.
- Report: files, suite count, mutants, and anything you could not verify.
