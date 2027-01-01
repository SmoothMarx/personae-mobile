/**
 * The long-press menus (R8 → 0.9.0 D) — mobile's answer to the plug-in's right-click, at PARITY.
 *
 * The shape is not invented here. It is the desktop pane's own top level, read out of
 * `~/Projects/hermes-desktop-plugins/personae/plugin.js` (`:4978-5170` for a session, `:5772-5885`
 * for a profile, `sessionGroupMenuEntries` for a group heading), which the user's 2026-10-10 ordering
 * describes as *"ONE NOUN PER SUBMENU, one verb inline, and the two pickers last"*:
 *
 *   SESSION   Select · Open · Session · Apropos (beta) · Group · Appearance · Project
 *   PROFILE   New session · Edit profile… · Open newest session · Open all in tabs ·
 *             Sort sessions ▸ · Show hidden (n) · Unhide all (n)
 *   GROUP     Rename… · Move up · Move down · Apropos this group (beta) · Delete group
 *
 * So the phone's menu is **flat verbs plus one-noun submenus**, not a single flat list. Keeping the
 * inventory HERE — as data, not as JSX — is what makes it testable: an action that quietly disappears
 * is a failing test rather than a surprise on a phone, and so is one that silently does nothing.
 *
 * ── The diff this phase closed, and the ones it could not ───────────────────────────────────────
 *
 * CLOSED: the submenu STRUCTURE; `Session ▸ Mark as unread / Rename… / Branch / Copy id / Hide /
 * Archive / Delete`; `Group ▸ New session group / Move to group ▸ <group> | Ungrouped`;
 * `Appearance` (the swatch body); `Profile ▸ Open newest session`; `Profile ▸ Sort sessions ▸`.
 *
 * NOT CLOSED, and rendered DISABLED WITH THE REASON rather than hidden (the 0.7.0 convention): the
 * desktop features the phone's surface has no method for — **Apropos group** (a group-scoped child
 * reference) and **Project** — plus **Open ▸ In new window / In new tab** (window-manager verbs with no
 * phone meaning) and **Export…** (the dashboard route exists; this release did not wire it).
 * **Apropos ▸ From this session** USED to be here; 0.22.0 closed it through `startAproposChild`, the
 * same seam the thread's ◆ uses.
 *
 * Destructive verbs are marked (`profile → archive all` touches nothing; `session → delete` is the
 * one irreversible verb in the whole roster).
 */

import { SESSION_SORT_MODES, type SessionSortMode } from '../logic/sessionSort';

export type MenuEntry = {
  key: string;
  /** A key into the string table, resolved by the screen (`menuLabel`). */
  label: string;
  icon: string;
  destructive?: boolean;
  /** 0.9.0 D — a submenu: ONE NOUN per submenu, its verbs inside. */
  children?: MenuEntry[];
  /** Rendered, not hidden: the user sees the verb and WHY it cannot be used here. */
  disabled?: boolean;
  reason?: string;
  /** Renders a check mark (the active sort mode). */
  checked?: boolean;
};

export type ProfileMenuInput = {
  label: string;
  hidden: boolean;
  canRename: boolean;
  canArchiveAll: boolean;
  sections: { id: string; name: string }[];
  currentSectionId: string;
  /** 0.9.0 D: is there a session to open, and which sort mode is ticked? */
  hasSessions?: boolean;
  /** `manual` = the user's own drag order, which ticks none of the three modes. */
  sortMode?: 'activity' | 'name' | 'sessions' | 'manual';
};

/**
 * A profile's verbs. `New session`, `Open newest session` and `Sort sessions ▸` are the desktop's
 * own; `Edit profile…` and `Open all in tabs` are the desktop's too but cannot be reached from a
 * phone, so they are carried DISABLED with their reason.
 */
export function profileMenuEntries(input: ProfileMenuInput): MenuEntry[] {
  const sortMode: 'activity' | 'name' | 'sessions' | 'manual' = input.sortMode ?? 'activity';
  const entries: MenuEntry[] = [
    { key: 'new-session', label: 'newSession', icon: 'add' },
    {
      key: 'open-newest',
      label: 'openNewest',
      icon: 'play-forward-outline',
      ...(input.hasSessions ? {} : { disabled: true, reason: 'This profile has no session to open.' }),
    },
    { key: 'rename', label: 'rename', icon: 'create-outline' },
    { key: 'colour', label: 'colour', icon: 'color-palette-outline' },
    { key: 'group', label: 'group', icon: 'folder-outline' },
    // 0.9.0 D: Sort becomes a SUBMENU (the desktop's own shape) instead of a second sheet.
    { key: 'sort', label: 'sort', icon: 'swap-vertical-outline', children: sortEntries(sortMode) },
    { key: 'copy-id', label: 'copyId', icon: 'copy-outline' },
    { key: 'hide', label: input.hidden ? 'unhide' : 'hide', icon: input.hidden ? 'eye-outline' : 'eye-off-outline' },
  ];
  if (input.canArchiveAll) {
    entries.push({ key: 'archive-all', label: 'archiveAll', icon: 'archive-outline', destructive: true });
  }
  return entries;
}

export type SessionMenuInput = {
  title: string;
  colour: string | null;
  /** 0.9.0 D — the groups this profile has, for `Group ▸ Move to group`. */
  groups?: { id: string; name: string }[];
  /** 0.9.0 D — is this session hidden from the pane's own list? */
  hidden?: boolean;
  /** 0.9.0 E — can this long press also open a selection? (The WhatsApp model.) */
  canSelect?: boolean;
  /** 0.27.0 F1 — is this session in the Focus list right now? Flips the verb to Remove. */
  focused?: boolean;
  /**
   * 0.17.0 — the group this session is in RIGHT NOW (`null` = ungrouped), so `Move to group ▸` ticks
   * it. Without this the picker offered the verb and never said which answer was current.
   */
  currentGroupId?: string | null;
  /**
   * 0.17.0 — the SESSION sort for this session's profile (`session-sort-v1`). Not the profile-row
   * sort: a session belongs to a profile, and its menu chooses the order of that profile's sessions.
   */
  sortMode?: SessionSortMode;
};

/**
 * A session's verbs, in the desktop's order:
 * **Select · Open ▸ · Session ▸ · Apropos ▸ · Group ▸ · Appearance · Project**.
 */
export function sessionMenuEntries(input: SessionMenuInput): MenuEntry[] {
  const groups = input.groups ?? [];
  /** 0.17.0 — the answer `Move to group ▸` ticks. `null` = ungrouped (the ABSENCE of a membership). */
  const currentGroup = input.currentGroupId ?? null;
  const sortMode: SessionSortMode = input.sortMode ?? 'activity';
  const entries: MenuEntry[] = [];
  // 1. Select — the inline verb. On the phone it opens the multiselect MODE (0.9.0 E) on the row
  //    that was held, which is the WhatsApp model the user chose.
  if (input.canSelect !== false) {
    entries.push({ key: 'select', label: 'select', icon: 'checkmark-circle-outline' });
  }
  entries.push(
    // 2. Open ▸ — one usable verb on a phone; the desktop's two window-manager verbs are carried
    //    disabled, so the diff is visible on the device rather than lost in a commit message.
    {
      key: 'open',
      label: 'open',
      icon: 'chatbubble-ellipses-outline',
      children: [
        { key: 'open-here', label: 'openHere', icon: 'open-outline' },
        { key: 'open-window', label: 'openWindow', icon: 'browsers-outline', disabled: true, reason: 'A phone has no windows to open.' },
        { key: 'open-tab', label: 'openTab', icon: 'copy-outline', disabled: true, reason: 'A phone has no tabs to open.' },
      ],
    },
    // 3. Session ▸ — everything that acts on THIS transcript.
    {
      key: 'session-menu',
      label: 'sessionMenu',
      icon: 'chatbox-ellipses-outline',
      children: [
        { key: 'mark-unread', label: 'markUnread', icon: 'mail-unread-outline' },
        // 0.27.0 F1 — the Focus list's membership toggle (desktop: right-click → Add to focus mode).
        { key: 'toggle-focus', label: input.focused ? 'focusRemove' : 'focusAdd', icon: 'locate-outline' },
        { key: 'rename', label: 'rename', icon: 'create-outline' },
        { key: 'branch', label: 'branch', icon: 'git-branch-outline' },
        { key: 'copy-id', label: 'copyId', icon: 'copy-outline' },
        {
          key: 'export-session',
          label: 'exportSession',
          icon: 'download-outline',
          disabled: true,
          reason: 'Exporting a transcript from the phone is not built yet.',
        },
        {
          key: 'hide-session',
          label: input.hidden ? 'unhideSession' : 'hideSession',
          icon: input.hidden ? 'eye-outline' : 'eye-off-outline',
        },
        { key: 'archive', label: 'archive', icon: 'archive-outline' },
        { key: 'delete', label: 'deleteSession', icon: 'trash-outline', destructive: true },
      ],
    },
    // 4. Apropos (beta) ▸ — the desktop's topic refresher.
    //
    //    0.21.0 started a child from a thread's ◆, and 0.22.0 gives the roster the same verb through
    //    the SAME seam (`startAproposChild`): `From this session` is no longer a disabled promise, and
    //    the link it mints is written into the shared document entry-wise, so the child carries its ↳
    //    on the desktop too. The GROUP verb stays disabled — starting a child from a whole group needs
    //    a group-scoped reference the phone does not build yet, and carrying it disabled-with-a-reason
    //    is the 0.7.0 convention.
    {
      key: 'apropos',
      label: 'apropos',
      icon: 'sparkles-outline',
      children: [
        {
          key: 'apropos-session',
          label: 'aproposSession',
          icon: 'sparkles-outline',
        },
        {
          key: 'apropos-group',
          label: 'aproposGroup',
          icon: 'sparkles-outline',
          disabled: true,
          reason: 'A child started from a whole group is not built on the phone yet; start one from a single session.',
        },
      ],
    },
    // 5. Group ▸ — filing, and only filing. 0.17.0: the pane's full shape — `Move to group ▸` is
    //    ALWAYS there, Ungrouped is always its first answer, and the group the session is in is
    //    ticked. (It used to appear only once a group existed, and nothing was ever ticked.)
    {
      key: 'group-session',
      label: 'group',
      icon: 'folder-outline',
      children: [
        { key: 'new-session-group', label: 'newSessionGroup', icon: 'add-circle-outline' },
        {
          key: 'move-to-group',
          label: 'moveToGroup',
          icon: 'arrow-forward-circle-outline',
          children: [
            { key: 'move-group:', label: 'ungrouped', icon: 'ban-outline', checked: currentGroup === null },
            ...groups.map((group) => ({
              key: `move-group:${group.id}`,
              label: group.name,
              icon: 'folder-outline',
              checked: currentGroup === group.id,
            })),
          ],
        },
      ],
    },
    // 5b. Sort sessions ▸ — 0.17.0. The pane's four modes (`session-sort-v1`), applied to THIS
    //     session's profile. A different noun from `Sort ▸` on a profile row, which orders profiles.
    {
      key: 'sort-sessions-menu',
      label: 'sortSessionsTitle',
      icon: 'swap-vertical-outline',
      children: sessionSortEntries(sortMode),
    },
    // 5c. Filters — 0.17.0. One entry on the roster and one here, opening the same sheet.
    { key: 'filters', label: 'filters', icon: 'options-outline' },
    // 6. Appearance — the swatch palette, drawn in the sheet's own body. The desktop draws its
    //    picker in the menu body too (its SDK ships no submenu family), so this IS parity.
    { key: 'colour', label: 'sessionColour', icon: 'color-palette-outline' },
    // 7. Project — last, as the ordering says ("the two pickers last").
    {
      key: 'project',
      label: 'project',
      icon: 'briefcase-outline',
      disabled: true,
      reason: 'Projects are a desktop feature; the gateway publishes no project method.',
    },
  );
  return entries;
}

// ────────────────────────────────── 0.9.0 C: SESSION groups ──

/**
 * The session-group heading's verbs — the desktop's `sessionGroupMenuEntries`, with its Apropos verb
 * carried disabled for the same reason as the session menu's.
 *
 * A DIFFERENT noun from `sectionMenuEntries` below (that one acts on a group of PROFILES), and the
 * two are deliberately separate functions so a change to one can never silently move to the other.
 * Deleting a group never deletes a session: that is structural in `src/logic/sessionGroups.ts`, which
 * cannot reach a session at all.
 */
export function sessionGroupMenuEntries(input: { canMoveUp?: boolean; canMoveDown?: boolean } = {}): MenuEntry[] {
  return [
    { key: 'rename-session-group', label: 'rename', icon: 'create-outline' },
    {
      key: 'move-group-up',
      label: 'moveUp',
      icon: 'arrow-up-outline',
      ...(input.canMoveUp === false ? { disabled: true, reason: 'It is already first.' } : {}),
    },
    {
      key: 'move-group-down',
      label: 'moveDown',
      icon: 'arrow-down-outline',
      ...(input.canMoveDown === false ? { disabled: true, reason: 'It is already last.' } : {}),
    },
    {
      key: 'apropos-group-heading',
      label: 'aproposGroupHeading',
      icon: 'sparkles-outline',
      disabled: true,
      reason: 'A child started from a whole group is not built on the phone yet; start one from a single session.',
    },
    { key: 'delete-session-group', label: 'deleteGroup', icon: 'trash-outline', destructive: true },
  ];
}

/** Profile-group verbs. Deleting a section is offered, and it never touches a session. */
export function sectionMenuEntries(): MenuEntry[] {
  return [
    { key: 'rename-section', label: 'rename', icon: 'create-outline' },
    { key: 'delete-section', label: 'delete', icon: 'trash-outline', destructive: true },
  ];
}

/** Sort modes, as a submenu's children, for a profile's `Sort sessions ▸` (PROFILE row order). */
export function sortEntries(current: 'activity' | 'name' | 'sessions' | 'manual' = 'activity'): MenuEntry[] {
  return [
    { key: 'sort-activity', label: 'sortActivity', icon: 'time-outline', checked: current === 'activity' },
    { key: 'sort-name', label: 'sortName', icon: 'text-outline', checked: current === 'name' },
    { key: 'sort-sessions', label: 'sortSessions', icon: 'list-outline', checked: current === 'sessions' },
  ];
}

// ─────────────────────────────── 0.17.0: SESSION sort + the group picker ──

/**
 * The four SESSION modes as a submenu's children — the pane's own order and keys, but a separate key
 * namespace (`ssort-*`) from the profile-row `sort-*` above, so the two vocabularies can never be
 * mistaken for one another at a call site.
 */
export function sessionSortEntries(current: SessionSortMode = 'activity'): MenuEntry[] {
  const icons: Record<SessionSortMode, string> = {
    activity: 'time-outline',
    manual: 'reorder-three-outline',
    name: 'text-outline',
    messages: 'chatbubbles-outline',
  };
  const labels: Record<SessionSortMode, string> = {
    activity: 'sessionSortActivity',
    manual: 'sessionSortManual',
    name: 'sessionSortName',
    messages: 'sessionSortMessages',
  };
  return SESSION_SORT_MODES.map((mode) => ({
    key: `ssort-${mode}`,
    label: labels[mode],
    icon: icons[mode],
    checked: current === mode,
  }));
}

/** The mode a `ssort-*` menu key selects, or `null` for any other key. */
export function sessionSortFromKey(key: string): SessionSortMode | null {
  if (!key.startsWith('ssort-')) return null;
  const mode = key.slice('ssort-'.length);
  return (SESSION_SORT_MODES as readonly string[]).includes(mode) ? (mode as SessionSortMode) : null;
}

const MOVE_GROUP_PREFIX = 'move-group:';

/**
 * Resolve a `Move to group ▸` pick.
 *
 * `undefined` = not a group pick at all; `null` = Ungrouped (the bare `move-group:` key); a string = a
 * group id. This exists because the old call site read the pick off a bare `case 'move-group'` (which
 * never matched a suffixed key) and then split the SESSION id on `:` — so the verb drew, and did
 * nothing. Parsing the key in one exported function makes that un-repeatable and testable.
 */
export function groupPickId(key: string): string | null | undefined {
  if (!key.startsWith(MOVE_GROUP_PREFIX)) return undefined;
  const id = key.slice(MOVE_GROUP_PREFIX.length).trim();
  return id || null;
}

/** Every LEAF key a menu can emit — the inventory the suite walks so nothing silently disappears. */
export function leafKeys(entries: MenuEntry[]): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.children?.length) out.push(...leafKeys(entry.children));
    else out.push(entry.key);
  }
  return out;
}

/** Every key a menu offers, submenu headings included — what "parity" is counted against. */
export function allKeys(entries: MenuEntry[]): string[] {
  return entries.flatMap((entry) => [entry.key, ...(entry.children ? allKeys(entry.children) : [])]);
}
