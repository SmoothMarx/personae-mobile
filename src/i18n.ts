/**
 * Single string table for the whole app, in two languages.
 *
 * Language decision (2026-10-11, revised): English is the source-of-truth table and the default for
 * a fresh install; PT-PT is kept as a full translation and selectable in Settings (live switch).
 * An install that already had saved settings before the switch existed keeps Portuguese (see
 * settingsStore.loadSettings). Plain language, for a non-technical user. Every user-visible string
 * lives here — see QUESTIONS.md Q4.
 *
 * `t` is a LIVE view: every property read resolves against the current language, so call sites
 * keep writing `t.roster.title` and get the right language at render time. Never cache a `t.*`
 * value at module scope.
 */

import { useSyncExternalStore } from 'react';

export type Language = 'en' | 'pt';
export const LANGUAGES: readonly Language[] = ['en', 'pt'];
export const DEFAULT_LANGUAGE: Language = 'en';

export function isLanguage(value: unknown): value is Language {
  return value === 'en' || value === 'pt';
}

const en = {
  appName: 'Personae',
  loading: 'Loading…',
  retry: 'Try again',

  roster: {
    title: 'Personae',
    profiles: 'Profiles',
    primary: 'Main',
    allProfiles: 'All',
    sessions: 'Sessions',
    sessionsOf: (name: string) => `Sessions · ${name}`,
    emptyTitle: 'No sessions yet',
    emptyBody: 'When this profile has sessions, they show up here.',
    newSession: 'New session',
    newSessionTitle: 'New session',
    newSessionPlaceholder: 'Session title (optional)',
    create: 'Create',
    cancel: 'Cancel',
    open: 'Open',
    openSettings: 'Settings',
    notConfiguredTitle: 'Setup needed',
    notConfiguredBody: 'Enter the server address and the API key in Settings to get started.',
    page: (cur: number, total: number, from: number, to: number, all: number) =>
      `Page ${cur} of ${total} · ${from}–${to} of ${all}`,
    prev: 'Previous',
    next: 'Next',
    newBadge: (n: number) => (n > 0 ? `${n} new` : ''),
    newTag: 'new',
    messages: (n: number) => `${n} message${n === 1 ? '' : 's'}`,

    // ── the roster proper (0.5.0): a vertical list of faces that expand in place ──
    searchPlaceholder: 'Search profiles and conversations…',
    searchClear: 'Clear',
    searchResults: (n: number) => (n === 1 ? '1 result' : `${n} results`),
    searchEmpty: 'Nothing found. Try another word.',
    searchBodyHint: 'Includes the text of messages.',
    expandAll: 'Open all',
    collapseAll: 'Close all',
    automatic: 'Automatic',
    automaticCount: (n: number) => (n === 1 ? '1 automatic run' : `${n} automatic runs`),
    automaticHelp:
      'Runs of scheduled tasks. They are not conversations; they are listed here only so you can see them.',
    // ── which session types the list shows (0.8.0 D) ──────────────────────
    types: {
      noneTitle: 'No session types are selected',
      noneBody: 'Check at least one session type in Settings to see sessions here.',
      noneAction: 'Open Settings',
      hidden: (n: number) =>
        n === 1
          ? '1 automatic run is hidden — turn automatic runs on in Settings.'
          : `${n} automatic runs are hidden — turn automatic runs on in Settings.`,
    },
    // ── 0.9.0 E: multiselect, the WhatsApp model ──
    selection: {
      count: (n: number) => `${n} selected`,
      selectAll: 'Select all',
      clear: 'Clear',
      close: 'Close',
      archive: 'Archive',
      delete: 'Delete',
      done: 'Done',
      apropos: 'Apropos',
      deleteConfirm: (n: number) =>
        `Delete ${n === 1 ? '1 session' : `${n} sessions`}? This cannot be undone.`,
      partial: (failed: number, total: number) => `${failed} of ${total} did not work.`,
    },

    // ── 0.9.0 C: user-authored SESSION groups (the desktop pane's Groups) ──
    sessionGroups: {
      toggle: (name: string, count: number) => `${name}, ${count} ${count === 1 ? 'session' : 'sessions'}`,
      newTitle: 'New group',
      namePlaceholder: 'Group name',
      create: 'Create',
      rename: 'Rename group',
      delete: 'Delete group',
      deleteConfirm: (name: string) =>
        `Delete the group "${name}"? The sessions inside it are NOT deleted — they go back to the list.`,
      moveUp: 'Move up',
      moveDown: 'Move down',
      fileInto: 'File into a group',
      removeFrom: 'Remove from the group',
      none: 'No group',
      filed: (name: string) => `Filed under "${name}".`,
      ungrouped: 'Ungrouped',
      empty: 'Empty group — long-press a session to file it here.',
    },

    // ── the swipe on a session row (0.8.0 E): short labels — they live in 76 dp buttons ──
    swipe: {
      archive: 'Archive',
      delete: 'Delete',
      confirm: 'Confirm',
      confirmDelete: 'Tap again to delete for good',
      confirmCancel: 'Cancel',
      a11yHint: 'Slide left for archive and delete.',
    },
    noSessions: 'No conversations in this profile.',
    profileErrorTitle: 'Could not read the list of profiles',
    profileErrorBody:
      'The server answered, but did not give the list of profiles. This is not the same as "there are no profiles" — see the error below and the support log.',
    surfaceNoProfiles:
      'This connection is the gateway API (:9222), which has no list of profiles. To see all your profiles, switch to Dashboard (:9119) in Settings.',

    groups: {
      title: 'Groups',
      ungrouped: 'No group',
      new: 'New group',
      namePlaceholder: 'Group name',
      create: 'Create group',
      rename: 'Rename',
      renamePrompt: 'Group name',
      delete: 'Delete group',
      deleteConfirm: (name: string) =>
        `Delete the group "${name}"? Conversations are not touched: the profiles go back to "No group".`,
      empty: 'Empty group. Press and hold a profile and choose "Move to group" to put it here.',
      assign: 'Move to group',
      assignment: (name: string) => `Move to "${name}"`,
      remove: 'Remove from group',
      help: 'Group profiles under a name. Deleting a group never deletes conversations.',
    },

    menu: {
      title: 'Actions',
      newSession: 'New session',
      rename: 'Rename…',
      renamePrompt: 'New name',
      localOnly: 'on this phone only',
      colour: 'Colour',
      colourNone: 'No colour',
      hide: 'Hide profile',
      // ── 0.9.0 D: the desktop's own per-object inventory, verb for verb ──
      select: 'Select',
      openHere: 'Open',
      openWindow: 'In new window',
      openTab: 'In new tab',
      sessionMenu: 'Session',
      markUnread: 'Mark as unread',
      branch: 'Branch',
      branchFailed: 'The gateway did not return a new session.',
      exportSession: 'Export…',
      hideSession: 'Hide from Personae',
      unhideSession: 'Unhide in Personae',
      apropos: 'Apropos (On that topic, beta)',
      aproposSession: 'From this session',
      aproposGroup: 'Create group',
      aproposGroupHeading: 'Apropos this group (beta)',
      /** 0.22.0 — the child was created but its link could not be written to the shared document. */
      aproposLinkLost: 'Session created, but the Apropos link could not be saved. It will not show as related on the desktop.',
      newSessionGroup: 'New session group',
      moveToGroup: 'Move to group',
      ungroupedPick: 'Ungrouped',
      project: 'Assign to project',
      openNewest: 'Open newest session',
      moveUp: 'Move up',
      moveDown: 'Move down',
      unhide: 'Show profile',
      archiveAll: 'Archive all conversations',
      archiveAllConfirm: (label: string) =>
        `Archive all conversations of ${label}? Nothing is deleted — they stay archived on the server.`,
      open: 'Open',
      copyId: 'Copy ID',
      copied: 'ID copied.',
      sessionColour: 'Conversation colour',
      archive: 'Archive conversation',
      deleteSession: 'Delete conversation',
      deleteSessionConfirm: (title: string) => `Delete the conversation "${title}"? This cannot be undone.`,
      deleted: 'Conversation deleted.',
      group: 'Group',
      sort: 'Sort',
      sortActivity: 'By activity',
      sortName: 'By name',
      sortSessions: 'By number of conversations',
      // ── 0.17.0: the SESSION sort — the pane's four modes, in the pane's own words ──
      sortSessionsTitle: 'Sort sessions',
      sessionSortActivity: 'Last activity',
      sessionSortManual: 'Manual (drag)',
      sessionSortName: 'Name',
      sessionSortMessages: 'Most messages',
      filters: 'Filters',
      cancel: 'Cancel',
    },

    // ── 0.17.0: the roster's filters (the pane's `filters-v1`) ──
    filters: {
      open: 'Filters',
      title: 'Filters',
      kind: 'Sessions',
      kindAll: 'All profiles',
      kindWith: 'With sessions',
      kindWithout: 'Without sessions',
      activity: 'Last activity',
      activityAll: 'Any time',
      activityNow: 'Active now',
      activityRecent: 'Recent (24 h)',
      activityOlder: 'Older',
      profiles: 'Profiles',
      profilesAll: 'Every profile',
      profilesHint: 'Pick any number. None picked means every profile.',
      hidden: 'Include hidden',
      hiddenHelp: 'The conversations the pane hides.',
      clear: 'Clear filters',
      done: 'Done',
      active: (n: number) => (n === 1 ? '1 filter active' : `${n} filters active`),
      emptyTitle: 'Nothing matches the filters',
      emptyBody: 'Every profile is filtered out. Clear the filters to see the roster again.',
    },

    lights: {
      waiting: 'Waiting for you',
      unread: 'Unread',
      idle: 'Nothing pending',
      fresh: (n: number) => (n === 1 ? '1 new since your last visit' : `${n} new since your last visit`),
    },
  },

  /**
   * Perso — the flat list (`app/perso.tsx`). Its own block, because the roster's words describe a
   * screen Perso does not draw: there are no profiles to expand here, only one stream.
   */
  perso: {
    title: 'Perso',
    subtitle: 'Every profile, one list',
    back: 'Back',
    unread: 'Unread',
    running: 'Running',
    read: 'Read',
    count: (n: number) => (n === 1 ? '1 session' : `${n} sessions`),
    showMore: (n: number) => (n === 1 ? 'Show 1 more' : `Show ${n} more`),
    end: (n: number) => `All ${n} shown`,
    emptyTitle: 'No sessions yet',
    emptyBody: 'Every profile’s sessions appear here, newest activity first.',
    // 0.25.0 — the rail down the left edge filters this list to one profile.
    railAllLabel: 'Show every profile',
    railProfileLabel: (label: string, waiting: number) =>
      waiting > 0 ? `Show ${label} — ${waiting} waiting` : `Show ${label}`,
    // 0.26.1 — the rail is an overlay, and the bar swaps this view for the roster's.
    railOpen: 'Show the profile bar',
    openRoster: 'Show Personae',
    emptyProfileTitle: 'Nothing from this profile',
    emptyProfileBody: 'This profile has no sessions in the window the app has loaded. Press All to see every profile again.',
  },

  /**
   * 0.29.0 — the iPad split: rail + session list on the left, the chat on the right.
   */
  split: {
    emptyTitle: 'Pick a session',
    emptyBody: 'Choose a session on the left, or press + to start a new one.',
    searchPlaceholder: 'Search sessions',
    searchLabel: 'Search sessions',
    newSession: 'New session',
    noProfile: 'No profile is available to start a session.',
    signInTitle: 'Sign in to your backend',
    signInBody: 'Sign in to your Hermes gateway to load profiles and sessions here.',
    signIn: 'Sign in',
    // 0.30.0 — the pane's gestures: hamburger, divider drag, focus retract.
    collapseList: 'Collapse the session list',
    expandList: 'Show the session list',
    resizePane: 'Resize the list',
    retractList: 'Shrink the session list',
  },

  /**
   * 0.27.0 F1 — Focus mode, the desktop pane's Target list on the phone. Each entry is a session
   * the user put in focus; three days later its row asks to be removed, or kept five more days.
   */
  focus: {
    title: 'Focus',
    open: 'Focus mode',
    add: 'Add to focus mode',
    removeFrom: 'Remove from focus mode',
    emptyTitle: 'Nothing in focus mode',
    emptyHint: 'Long-press a session → Add to focus mode.',
    expiredAsk: (days: number) => `In focus ${days} day${days === 1 ? '' : 's'} — remove?`,
    remove: 'Remove',
    keep: 'Keep 5 more days',
  },

  thread: {
    // ── 0.9.0 G: attachments, WhatsApp's shape ──
    attach: {
      add: 'Add an attachment',
      camera: 'Take a photo',
      clipboard: 'Paste an image',
      document: 'Send a file',
      // ── 0.11.0 R2: the two new sources the user chose ("Any file + the photo library") ──
      photo: 'Photo library',
      photoDenied: 'The photo library permission was refused, so a photo cannot be chosen.',
      photoFailed: (detail: string) => `The photo library could not be read: ${detail}`,
      fileFailed: (detail: string) => `That file could not be read: ${detail}`,
      tooLarge: 'That file is larger than 25 MB.',
      capture: 'Take the photo',
      captureFailed: 'The camera did not return a picture.',
      cameraDenied: 'The camera permission was refused, so a photo cannot be taken.',
      clipboardEmpty: 'There is no image on the clipboard.',
      clipboardFailed: (detail: string) => `The clipboard could not be read: ${detail}`,
      refused: (name: string, reason: string) => `${name} was not added. ${reason}`,
      remove: 'Remove',
      imageLabel: 'Attached picture',
    },
    // ── 0.11.0 R6: running a slash command, shown in the notice card that already exists ──
    slash: {
      title: 'Commands',
      loading: 'Looking for commands…',
      empty: 'No command matches what you typed.',
      commands: 'Commands',
      skills: 'Skills',
      noOutput: 'The command produced no output.',
      failed: (detail: string) => `The command could not be run: ${detail}`,
    },
    // ── 0.9.0 H: voice notes ──
    voice: {
      hold: 'Hold to record a voice note',
      // 0.11.0 R3 — the tap mode's own words. Same recorder, a different gesture.
      start: 'Record a voice note',
      stop: 'Stop and send the voice note',
      cancel: 'Cancel the recording',
      tapHint: 'Tap the square to send, or cancel.',
      slideToCancel: 'Slide left to cancel, release to keep',
      releaseToCancel: 'Release to cancel',
      cancelled: 'The voice note was cancelled.',
      tooShort: 'Too short — hold a little longer to send a voice note.',
      // 0.19.2 — a non-idle phase at the next press is a stuck recording. Say what happened, then heal.
      stuckReset: 'A previous recording was stuck — it was stopped, and a new one started.',
      busy: 'Finish sending the current voice note before recording another.',
      permissionDenied: 'The microphone permission was refused, so a voice note cannot be recorded.',
      recordFailed: (detail: string) => `The recording failed: ${detail}`,
      // 0.19.1 — the ONE failure sentence: the stage is part of the message, never a generic label.
      stageFailed: (stage: string, detail: string) => `The voice note failed at ${stage}: ${detail}`,
      playback: (name: string) => `Voice note ${name}`,
      sending: 'Voice note',
    },
    you: 'You',
    agent: 'Agent',
    tools: (n: number) => `${n} tool call${n === 1 ? '' : 's'}`,
    /**
     * 0.19.0 T2 — the folded row's ONE line. `names` arrives distinct and already clipped, and the
     * template keeps the count and the names in one sentence so a row never reads as two labels.
     */
    toolSummary: (count: number, names: string) => {
      const what = `${count} tool call${count === 1 ? '' : 's'}`;
      return names ? `${what} · ${names}` : what;
    },
    /** `Thinking · 412 chars` — how much is folded away, never a preview of what it says. */
    reasoningSummary: (chars: number) => `Thinking · ${chars} char${chars === 1 ? '' : 's'}`,
    /** 0.19.0 T2 — a block that is STILL streaming stays folded, and its row says so. */
    inProgress: 'in progress',
    /**
     * 0.27.0 T3 — the answered turn's ONE folded row, mirroring the Nous Android app: "Worked for
     * 45 sec · 3 tools". `toolCount` pluralises; the verbs inside the expansion describe what ran
     * ("ran 2 commands", "read 3 files"), never raw tool names.
     */
    worked: 'Worked',
    workedFor: (duration: string) => `Worked for ${duration}`,
    durationSec: (n: number) => `${n} sec`,
    durationMin: (n: number) => `${n} min`,
    durationHr: (n: number) => `${n} hr`,
    toolCount: (n: number) => (n === 1 ? '1 tool' : `${n} tools`),
    ranCommands: (n: number) => `ran ${n} command${n === 1 ? '' : 's'}`,
    editedFiles: (n: number) => `edited ${n} file${n === 1 ? '' : 's'}`,
    readFiles: (n: number) => `read ${n} file${n === 1 ? '' : 's'}`,
    searchedWeb: (n: number) => `searched the web ${n} time${n === 1 ? '' : 's'}`,
    readPages: (n: number) => `read ${n} webpage${n === 1 ? '' : 's'}`,
    madeCalls: (n: number) => `made ${n} tool call${n === 1 ? '' : 's'}`,
    showTools: 'Show details',
    hideTools: 'Hide details',
    reasoning: 'Thinking',
    toolArgs: 'Arguments',
    toolResult: 'Result',
    toolNoResult: 'no result',
    toolFailed: 'failed',
    orphanTool: 'result with no matching call',
    liveActivity: 'Live activity',
    liveToolDone: 'done',
    liveToolRunning: 'running…',
    composerPlaceholder: 'Write a message…',
    send: 'Send',
    stop: 'Stop',
    thinking: 'Thinking…',
    scrollToEnd: 'Scroll to the end',
    /**
     * 0.21.0 T3 — the ◆ in the header. It starts a session ABOUT this one (an "Apropos" child), which
     * is what the label says; it is not a network/agents control any more.
     */
    apropos: 'Apropos of this session',
    /** 0.21.0 T3 — the ◆ could not create its child (no session came back from the create call). */
    aproposFailed: 'The related session could not be created.',
    /** 0.22.0 — the child exists, but the shared link could not be written (no ↳ on the desktop). */
    aproposLinkLost: 'Session created, but the Apropos link was not saved. It will not show as related on the desktop.',
    /**
     * 0.22.0 T1 — the empty thread's hero: the profile's face and name, and one line that says the
     * session is waiting for a first message.
     */
    hero: {
      prompt: 'What are we working on?',
    },
    /**
     * 0.22.0 T3 — the own-bubble long-press sheet. `edit` says what it DOES (the gateway has no
     * message-edit RPC, so the text goes back into the composer to be sent again, never rewritten).
     */
    messageOptions: {
      title: 'Message',
      hint: 'Long press for message options',
      copy: 'Copy text',
      copied: 'Message copied.',
      expand: 'Expand',
      collapse: 'Collapse',
      edit: 'Edit in composer',
      edited: 'Text put back in the composer. Change it and send when you are ready.',
    },
    historical: 'history',
    streamed: 'live',
    emptyThread: 'No messages in this session. Write the first one.',
    stopped: 'Reply stopped. The text received so far was kept.',
    fellBack: 'Live mode failed; the reply was requested again in one piece.',
    truncated: (n: number) => `(+${n} characters)`,
    // ── 0.12.0: the fenced code block's copy button (Half B). EN + PT, because `thread` is one of
    // the namespaces that IS translated — the EN-only rule covers `settings`, where the type is
    // narrowed to allow it. A hard-coded English label would be the one string on this screen that
    // ignores the reading language.
    copyCode: 'Copy',
    copiedCode: 'Copied',
  },

  plus: {
    title: 'New',
    newGroup: 'New group',
    newProfile: 'New profile',
    newSession: 'New session',
    pickProfile: 'Which profile should own it?',
    profileName: 'Profile name',
    profileNamePlaceholder: 'e.g. research',
    create: 'Create',
    created: (name: string) => `Profile "${name}" created.`,
    createRefused: (reason: string) => `This phone cannot create profiles: ${reason}`,
    createUnavailable: 'Only on the Dashboard connection.',
    invalidName: 'That name cannot be used for a profile.',
    // ── 0.14.1 W1: the profile the session was FILED under, when it is not the one that was asked
    // for. Both names, because "wrong profile" without naming them is not actionable.
    profileEcho: (asked: string, filed: string) =>
      `The new session was filed under "${filed}", not "${asked}".`,
  },

  settings: {
    title: 'Settings',
    surface: 'Connection type',
    // 0.29.0 — the simple sign-in door, on the Settings index page.
    backendTitle: 'Backend',
    backendSignedIn: (url: string) => `Signed in · ${url}`,
    backendSignedOut: 'Not signed in',
    backendSignIn: 'Sign in to backend',
    backendSignInHelp: 'Enter the gateway address, sign in on the dashboard page, and the app pairs itself.',
    surfaceHelp:
      'Only one thing is required: the connection type must be "Dashboard (:9119)" and the credential must be the app bearer token. The gateway API (:9222) still works, but has no profiles or groups.',
    surfaceCheckOk: 'Dashboard (:9119) + bearer token — filled in. Use "Test connection" to confirm.',
    surfaceCheckPending:
      'Choose "Dashboard (:9119)" or fill in the credential (the bearer token). That pair is the only thing required.',
    gatewayNoProfiles:
      'The gateway API (:9222) has no list of profiles: the roster will have no profiles, no groups and no per-profile conversations. Switch to "Dashboard (:9119)" to see everything.',
    baseUrl: 'Server address',
    baseUrlHelp: 'E.g. http://10.0.0.5:9119',
    baseUrlHelpGateway: 'E.g. http://10.0.0.5:9222',
    // ── display session types (0.8.0 D; renamed and widened in 0.9.1 S4.2) ──
    // THE NAME IS THE POINT: this is what the list SHOWS, not a capability being switched on. Nothing
    // here stops anything running.
    sessionTypes: 'Display session types',
    sessionTypesHelp:
      'What the session list shows. This is a display filter: nothing is turned off or changed by it, and each kind can be shown or hidden on its own.',
    typeSessions: 'Sessions',
    typeSessionsHelp: 'Conversations you have with a profile.',
    typeCron: 'Cron',
    typeCronHelp: 'Scheduled jobs. They run on the box whether or not they are shown here.',
    typeWebhook: 'Webhooks',
    typeWebhookHelp: 'Runs started by something outside, such as a hook.',
    typeOneshot: 'One-shots',
    typeOneshotHelp: 'Runs made once, by hand or by another tool.',
    // SUPERSEDED IN 0.9.1 (S4.2): `typeAutomatic` = 'Automatic runs (cron, webhooks)' was the one label
    // that bundled three kinds together. It is kept here (and in PT, unreachable) rather than deleted —
    // removing a string is a separate decision. `typeNoneWarning` still says what to do with none
    // checked, and now means all FOUR.
    typeAutomatic: 'Automatic runs (cron, webhooks)',
    typeAutomaticHelp: 'Scheduled jobs that ran on their own. They are not conversations.',
    typeNoneWarning: 'No type is checked, so the session list is empty. Check one to see sessions.',
    // ── 0.11.0 R3: how the microphone works, on THIS phone ──
    micMode: 'Microphone',
    micModeHelp:
      'How the mic button works. A phone gesture means nothing to the desktop, so this stays on this phone.',
    micHold: 'Hold to record',
    micHoldHelp: 'Press and keep holding, slide left to cancel, release to send.',
    micTap: 'Tap to start and stop',
    micTapHelp: 'Tap the mic to start recording; tap the red square to send, or cancel the recording.',
    // ── 0.20.0 T2: how big the text is, on THIS phone ──
    textScale: 'Text size',
    textScaleHelp: 'How big the text is drawn. It changes straight away, and it stays on this phone only.',
    textScaleSmall: 'Small',
    textScaleDefault: 'Normal',
    textScaleLarge: 'Large',
    textScaleXl: 'Extra large',
    profilesFound: 'profiles found',
    logTitle: 'Support log',
    logHelp:
      'A .txt file with what the app tried and what failed. Nothing is sent anywhere: it is only shared when you press the button.',
    logPlaceholder: 'Describe what happened here (optional)…',
    logExport: 'Share log',
    logClear: 'Clear',
    logShared: 'Log created and handed to the share menu.',
    logCleared: 'Log cleared.',
    logFailed: 'Could not share the log.',
    apiKey: 'API key',
    apiKeyHelp: "Stored in the phone's secure storage. It never leaves the phone.",
    apiKeySet: 'saved',
    apiKeyUnset: 'not set',
    profiles: 'Extra profiles (prefix)',
    profilesHelp: 'One name per line. Each one is served at /p/<profile>/.',
    model: 'Model (optional)',
    modelHelp: "Leave empty to use the gateway's default model.",
    effective: 'In use now',
    clear: 'Clear',
    savedKey: 'Key saved',
    clearKey: 'Delete key',
    clearKeyConfirm: 'Delete the API key saved on this phone?',
    testConnection: 'Test connection',
    testing: 'Testing…',
    testOk: (v: string) => `Connection OK · version ${v}`,
    testFail: 'Failed',
    showKey: 'Show',
    hideKey: 'Hide',
    valueSet: 'set',
    valueUnset: 'empty',
    surfaceDashboard: 'Dashboard (:9119)',
    surfaceGateway: 'Gateway API (:9222)',
    keyChars: (n: number) => `${n} characters`,
    keyPlaceholderDashboard: 'Dashboard bearer token',
    keyPlaceholderGateway: 'API_SERVER_KEY',
    modelDefault: "the gateway's default model",
    ignored: (list: string) => `Ignored: ${list}`,
    logLines: (n: number) => `${n} lines`,
    logFileName: 'personae-support-log.txt',
    language: 'Language / Língua',
    languageHelp: 'Changes straight away. Also sets the language of the support log.',
    languageEnglish: 'English',
    languagePortuguese: 'Português',
    advanced: 'Advanced',
    advancedHelp:
      'Connection type, address, key, routes, tailnet internals, status and the log. Nothing here is needed for normal use.',
    advancedShow: 'Show advanced settings',
    advancedHide: 'Hide advanced settings',
    // ── 0.9.0 B: Settings as a page of rows ──────────────────────────────
    pagesTitle: 'Settings',
    pages: {
      agentTitle: 'Agent Preferences',
      agentHelp:
        'Which session types the list shows and how the list is displayed — those sync with the desktop. The microphone gesture is this phone only.',
      notificationsTitle: 'Notifications',
      notificationsHelp: 'Which checkpoints warn you, and the phone permission they need.',
      gatewayTitle: 'Gateway Settings',
      gatewayHelp: 'How this phone reaches the gateway: pairing, Tailscale, address and key. Advanced lives inside this page.',
      advancedTitle: 'Advanced',
      advancedHelp: 'Connection type, address, key, routes, tailnet internals, status and the log.',
      messagesTitle: 'Messages',
      messagesHelp: 'Which kinds of message the conversation draws — thinking and tool calls on one side, compaction and status rows on the other. This phone only.',
    },
    /**
     * 0.14.3 — the Messages page. `caveat` carries Pedro's own sentence (2026-10-18: *"do not change
     * the core, just add in settings the caveat 'This may not work without changes to hermes'"*),
     * because roster previews are computed by the gateway and the app cannot filter them.
     */
    messages: {
      sectionProcess: 'Agent process',
      /**
       * 0.19.0 T2 — the distinction between a SWITCH and a FOLD, stated once here because the two
       * switches below would otherwise read as duplicates of the folding: off = not drawn at all;
       * on = drawn folded, and a tap opens that one row.
       */
      sectionProcessHelp:
        'What the agent did on its way to an answer. Off means these rows are not drawn at all; on means they are drawn folded — tap a row in the conversation to open it.',
      sectionContext: 'System & context',
      sectionContextHelp: 'Rows about the conversation itself: compaction, notices, scaffolding.',
      reasoning: 'Thinking',
      reasoningHelp: 'The model’s reasoning, as it streams in.',
      tools: 'Tool calls and results',
      toolsHelp: 'Every tool the agent ran, with its arguments and output.',
      compaction: 'Compaction summaries',
      compactionHelp: 'The handoff summary written when a long conversation is compacted.',
      notices: 'Status notices',
      noticesHelp: 'Failed turns and internal gateway notifications.',
      scaffolding: 'Scaffolding rows',
      scaffoldingHelp: 'Raw transport rows Personae hides by default. Useful when something looks wrong.',
      foldLabel: 'Collapse each turn’s work',
      foldHelp:
        'Collapse tool calls and thinking into one row once Hermes has answered. Off shows each run as its own row.',
      caveat: 'Roster previews are computed by the gateway, so a hidden type may still appear on a session row. This may not work without changes to hermes.',
    },
    scopeTitle: 'What syncs',
    scopePortable: 'Syncs',
    scopeDeviceLocal: 'This phone only',
    scopeMixed: 'Partly syncs',
    scopeHelp:
      'A setting is either shared with the desktop or kept on this phone. A gateway address or a key is never shared: the desktop dials itself and this phone dials the tailnet.',
    scopeOpen: 'See what is shared',

    // ── 0.14.1 W2: the version FOOTER on this index (§10.2) ──────────────────
    // The row's LABEL is built from the reader (`Personae 0.14.1 (18)`), so no string here carries a
    // version number — these are only the four detail lines the disclosure reveals and its two
    // accessibility labels. EN only, like the rest of this release's new words: the PT table is left in
    // place and this asymmetry is declared in `EN_ONLY_SETTINGS_KEYS`.
    versionDetailVersionName: 'Version name',
    versionDetailVersionCode: 'Version code',
    versionDetailSystem: 'System',
    versionDetailConnection: 'Connection',
    versionShow: 'Show what is installed',
    versionHide: 'Hide what is installed',
    liveStatusProbe: 'Live status',

    // ── 0.10.0: Gateway Settings and the connection wizard ───────────────────
    // The two nouns the user uses for the two kinds of connection, and the only words the connections
    // dropdown adds of its own: every other role keeps its `roleLabel()` name (src/routes.ts).
    gwKindLocal: 'Local',
    gwKindRemote: 'Remote',
    // The page plan (src/gateway/plan.ts). `link` and `advanced` are NOT here: they already had copy
    // of their own before this batch (`t.connectivity.*`, and the advanced page's own row).
    gwConnectionsTitle: 'Connections',
    gwConnectionsHelp: 'Every address this phone can reach the gateway on, in the order it tries them.',
    gwStatusTitle: 'Connection status',
    gwStatusHelp: 'What this phone knows about the connection you picked above.',
    gwPickOne: 'Pick a connection above to see its status.',
    gwKindsTitle: 'Preferred connection kind',
    gwKindsHelp: 'Which kind to prefer when both answer. Automatic always follows the order above.',
    gwWizardButton: 'Connection Wizard',
    gwWizardHelp: 'Set up a connection, local or remote, step by step.',
    gwFieldOrigin: 'Address',
    gwFieldRole: 'Kind',
    gwFieldSecurity: 'Encryption',
    gwFieldSurface: 'Interface',
    gwFieldServer: 'Server',
    gwFieldDevice: 'This phone',
    gwFieldLastSeen: 'Last seen',
    // ── 0.10.0 S3: the connection wizard ─────────────────────────────────────
    wizBranchTitle: 'Set up a connection',
    wizBranchLanIntro: 'How should this phone reach the gateway?',
    wizBranchLan: 'Local network',
    wizBranchLanHelp: 'The same Wi-Fi or home network as the computer running Hermes.',
    wizBranchRemote: 'Remote',
    wizBranchRemoteHelp: 'From anywhere, through Tailscale.',
    wizAddressTitle: 'Address',
    wizIpLabel: 'IP address',
    wizPortLabel: 'Port',
    wizPortHelp: 'The port the dashboard listens on. Usually 9119.',
    wizHostLabel: 'Device name',
    wizHostHelp: 'The name Tailscale gives the computer, for example my-desktop.tailnet.ts.net.',
    wizOr: 'Or',
    wizUseLink: 'Use a link or the QR code instead',
    wizLogin: 'Log in on the dashboard',
    wizLoginHelp: 'Opens the dashboard login in this app. Sign in there and the connection finishes here.',
    wizPeersTitle: 'Devices on your tailnet',
    wizPeersHelp: 'Read from the computer running Hermes, which is the only side that can list a tailnet.',
    wizPeersUnavailable: 'The device list is not available yet. Type the device name below instead.',
    wizManualTitle: 'Or type the device name',
    wizTunnelRow: 'Connect the tunnel automatically on Personae open',
    wizTunnelRowHelp: 'Asks Tailscale to connect when this app opens. It only asks — whether the tunnel came up is proved by testing the connection.',
    wizTest: 'Test connection',
    wizTestRunning: 'Testing…',
    wizTestOk: 'Everything answered: the gateway is reachable and your sign-in is good.',
    wizTestTailscaleOff: 'Nothing answered. Tailscale may be off on this phone — open Tailscale and turn it on, then test again.',
    wizTestUnreachable: 'Nothing answered at that address. Check the address and the port, and that you are on the right network.',
    wizTestNotHermes: 'Something answered, but it is not a Hermes gateway. Check the address and the port.',
    wizTestSignIn: 'The gateway answered and refused your sign-in. Log in again — the address is correct.',
    wizTestBadAddress: 'That address cannot be used. Enter an IP address and a port.',
    wizShare: 'Share support log',
    wizShareHelp: 'A redacted file you can send to whoever runs your Hermes. Addresses are masked and no password is ever included.',
    wizSkip: 'Skip for now',
    wizResume: 'Continuing where you left off.',
    wizSaved: 'Saved',
    wizAddConnection: 'Use this address',
    gwUnknown: 'Not known yet',
    gwNone: 'None',
    gwNoDevice: 'Not paired',
    gwNever: 'Never',
    gwLabelPlaceholder: 'Name this connection (optional)',
    gwDuplicateRoute: 'That address is already one of your connections.',
  },

  routes: {
    title: 'Routes',
    help:
      'The same gateway can be reached in several ways. The app tries them in order and uses the first one that answers.',
    empty: 'No routes yet. Type one below.',
    add: 'Add route',
    placeholder: 'http://10.0.0.5:9222',
    roleLan: 'Local network',
    roleTailscale: 'Tailscale',
    rolePublic: 'Internet (public)',
    customRole: (role: string) => `Custom (${role})`,
    inferred: 'Worked out from the address',
    invalid: 'Invalid address',
    problemBadUrl: 'Invalid address — it must start with http:// or https://',
    problemPublicHttp:
      'A public address must use https://. This one will not be used while it is http://.',
    problemNeedsAck:
      'http:// route on a private network: it has no app-level encryption. Allow it below to use it.',
    moveUp: 'Up',
    moveDown: 'Down',
    remove: 'Remove',
    removeConfirm: (url: string) => `Remove the route ${url}?`,
    priorityLabel: (n: number) => `priority ${n}`,
    ackTitle: 'Allow http:// routes beyond this phone',
    ackHelp:
      "Private route without app-level encryption. Traffic is still encrypted by Tailscale's WireGuard when the address is on your tailnet.",
    preferredTitle: 'Preferred route',
    preferredAuto: 'Automatic',
    preferredHelp: 'Automatic always picks by priority order.',
    secTailscaleTls: 'App-level encryption (.ts.net certificate)',
    secTailscaleWireguard:
      "No app-level encryption — encrypted by Tailscale's WireGuard",
    secLocalTls: 'App-level encryption',
    secLocalPlain: 'No encryption — private local network',
    secPublicTls: 'App-level encryption',
    secPublicPlain: 'No encryption — public address (only https:// is accepted)',
  },

  connectivity: {
    title: 'Connection',
    tailscaleInstalled: 'Tailscale installed',
    autoConnect: 'Connect the tunnel automatically on open',
    autoConnectHelp:
      'Asks the Tailscale app to connect when this app opens and when it comes back to the foreground.',
    tailscalePackage: 'Tailscale package',
    tailscalePackageHelp: 'Only change this if you use a modified version of the app.',
    connectDeadline: 'Maximum wait (s)',
    probeTimeout: 'Time per attempt (s)',
    openOnFailure: 'Open Tailscale when the connection fails',
    diagnosticsTitle: 'Connection status',
    diagInstalled: 'Tailscale installed',
    diagTunnel: 'Tunnel',
    diagRoute: 'Chosen route',
    diagGateway: 'Gateway answering',
    diagEverWorked: 'Has ever connected',
    diagLastError: 'Last error',
    diagPinBypassed: (role: string) =>
      `The preferred route (${role}) did not answer; another one was used.`,
    yes: 'Yes',
    no: 'No',
    unknown: 'Not known yet',
    tunnelUp: 'Connected',
    tunnelDown: 'Disconnected',
    tunnelProbing: 'Connecting…',
    /**
     * 0.19.2 — the second attempt of a reconnect run. Says "backup" rather than "failed": the first try
     * has not failed yet, it just did not answer in time, and the sentence must not accuse anything
     * until the run is over.
     */
    connectingFallback: 'Connecting… trying the backup route',
    noneChosen: 'None',
    diagTrigger: 'Last request to the tunnel',
    diagVpnHint: 'The active network has a VPN — a hint, not proof',
    diagHealthCaveat:
      '/v1/health answering proves the route reaches the gateway; it does not prove a conversation will work.',
    diagNotAvailable: 'Android only',
    recheck: 'Check again',
    setupIncomplete:
      'The tunnel was not ready in time. Open Tailscale, turn it on, and come back here.',
    openTailscale: 'Open Tailscale',
    notInstalled:
      'The Tailscale app is not installed on this phone. Install it or use a local network route.',
    permanentKey:
      'The API key was refused. Fix the key in Settings — trying again will not help.',
    iosNote:
      'On iPhone, Tailscale cannot be turned on from here: there is no way for apps to do this. Turn on "On-Demand" in the Tailscale settings and the app will connect by itself.',
    probeNoHostPort: 'address has no host or port',
    probeNoAnswer: (hostPort: string, ms: number) => `${hostPort} did not answer within ${ms} ms`,
    probeOpenNoReply: 'the connection opened but nothing answered',
    triggerSent: 'sent',
    triggerNotSent: 'not sent',
    triggerAutoOff: 'automatic connection off',
    triggerUnavailable: 'not available on this platform',
    logIn: 'Log in to Tailscale',
    logInHelp:
      'Opens the Tailscale app. Sign in there and turn the tunnel on, then come back — no app can sign in for you.',
    chooseDevice: 'Choose device',
    chooseDeviceHelp:
      'Lists the machines this server can see on the tailnet, and adds the one you pick as a route once it answers.',
    devicesTitle: 'Devices on the tailnet',
    devicesLoading: 'Reading devices…',
    devicesRetry: 'Read again',
    devicesUnavailable: (reason: string) =>
      `Could not read the device list (${reason}). Type the address under Advanced instead.`,
    devicesEmpty: 'No other machine is visible on the tailnet right now. Type the address under Advanced instead.',
    peerSelf: 'this server',
    peerOnline: 'online',
    peerOffline: 'offline',
    peerAdded: (name: string, address: string) => `${name} added as a route (${address}).`,
    peerNotAnswering: (name: string, address: string) => `${name} did not answer at ${address}. Nothing was added.`,
    peerAlreadyRoute: (address: string) => `${address} is already a route.`,
  },

  errors: {
    noBaseUrl: 'The server address is missing. Open Settings and enter it.',
    badBaseUrl: (v: string) => `The address "${v}" is not valid. It must start with http:// or https://`,
    noKey: 'The API key is missing. Open Settings and enter it.',
    /** 0.24.0 — the access token lapsed and the refresh could not recover the session. */
    signedOut: 'The session expired. Sign in to the dashboard again to continue.',
    authInvalidCode: 'That sign-in code was already used or expired. Start sign-in again.',
    authUnavailable: 'Native sign-in is not available in this build. Scan the QR code or paste a link instead.',
    authTimeout: (sec: number) => `Sign-in did not finish within ${sec} s. Try again.`,
    authStateMismatch: 'The sign-in response did not match this request. Nothing was saved.',
    unauthorized:
      'The gateway refused the API key (401). Check the key in Settings.',
    unauthorizedProfile: (p: string) =>
      `The gateway refused the API key (401) for the profile "${p}". Check the key and the profile name.`,
    network: (detail: string) =>
      `Could not reach the gateway. Check the address and that you are on the same network. (${detail})`,
    timeout: (sec: number) => `The gateway did not answer within ${sec} s.`,
    notFound: (what: string) => `${what} does not exist on the gateway (404).`,
    sessionGone: 'This session no longer exists on the gateway.',
    server: (status: number, detail: string) => `Gateway error (${status}): ${detail}`,
    badJson: 'The gateway reply is not valid JSON.',
    badStream: 'The live stream arrived in an invalid format.',
    missingMessage: "The 'message' field is missing.",
    streamDropped: 'The live stream dropped before the end.',
    sessionNoId: 'session has no id',
    turnFailed: 'error during the turn',
    streamFailed: 'error in the stream',
    rpcFailed: 'RPC error',
    internal: 'internal error',
    archiveUnsupported: 'archiving is not supported on this connection',
    profileCreateUnsupported: 'creating profiles is not supported on this connection',
    deleteUnsupported: 'deleting is not supported on this connection',
    renameUnsupported: 'renaming is not supported on this connection',
    // 0.9.0 D — the two session verbs the legacy surface cannot reach.
    flagsUnsupported: 'hiding and unread marks are not supported on this connection',
    attachUnsupported: 'sending pictures is not supported on this connection',
    branchUnsupported: 'branching a session is not supported on this connection',
    ticketMissing: 'ticket missing',
    resource: 'The item',
  },

  status: {
    ok: 'Answering',
    degraded: 'Unstable',
    down: 'Not answering',
    unknown: 'Not tested',
    auth: 'Key refused',
  },

  time: {
    justNow: 'just now',
    minutesAgo: (n: number) => `${n} min ago`,
    hoursAgo: (n: number) => `${n} h ago`,
    daysAgo: (n: number) => `${n} d ago`,
  },

  /** The exported support log (header lines + the per-call lines written while the app runs). */
  log: {
    docTitle: 'Personae — support log',
    generated: (stamp: string) => `Generated: ${stamp}`,
    userNote: 'What happened (in your words):',
    context: 'Context',
    connection: (surface: string, url: string) => `Connection: ${surface} · ${url}`,
    noAddress: 'no address',
    activeRoute: (url: string) => `Route in use: ${url}`,
    candidateRoutes: 'Candidate routes (by priority):',
    recentFailures: 'Recent failures:',
    device: (os: string) => `Device: ${os}`,
    notAvailable: 'n/a',
    entries: (n: number) => `Log (${n} lines, oldest first)`,
    empty: '(empty)',
    redactionNote: 'Note: authentication headers, tickets and tokens are replaced with [REDACTED].',
    attempt: (n: number) => ` (attempt ${n})`,
    noResponse: 'no response',
    took: (status: string, ms: number) => `${status} in ${ms} ms`,
    timedOut: (ms: number) => `timed out (${ms} ms)`,
    networkFailure: 'network failure',
    wsOpening: (url: string, ttl: number) => `opening /api/ws with a fresh ticket (${url}, ttl ${ttl} s)`,
    wsFailure: 'WebSocket failure',
  },

  /**
   * Accessibility labels (F2): every icon-only control needs one, or it is unusable with a
   * screen reader. Kept apart from the visible copy so a label can be longer than a caption.
   */
  a11y: {
    avatar: (name: string) => `Profile picture of ${name}`,
    contact: (label: string, hasAvatar: boolean) =>
      `Profile ${label}${hasAvatar ? ', with picture' : ''}`,
    send: 'Send message',
    stop: 'Stop the reply',
    refresh: 'Refresh the list',
    settings: 'Open settings',
    newSession: 'Create a new session',
    expandDetails: 'Show the details of this call',
    collapseDetails: 'Hide the details of this call',
    /**
     * 0.19.0 T2 — the folded summary row's own announcement. It names WHAT is folded (the row's own
     * title), so a screen reader reads the state and the subject, not a bare "button".
     */
    expandSummary: (title: string) => `Folded: ${title}. Tap to open.`,
    collapseSummary: (title: string) => `Open: ${title}. Tap to fold.`,
    expandReasoning: "Show the agent's thinking",
    collapseReasoning: "Hide the agent's thinking",
    pagePrev: 'Previous page',
    pageNext: 'Next page',
    toolFailed: 'the call failed',
    surface: (label: string) => `Connection type: ${label}`,
    exportLog: 'Export the support log',
    /** 0.26.1 — the drawer's backdrop; the panel has no close button of its own. */
    drawerClose: 'Close the profiles panel',
  },

  connect: {
    title: 'Connect',
    open: 'Set up the connection',
    intro: 'Personae talks to hermes-serve.service — the Hermes dashboard (profiles, sessions, plugins), port 9119. It gives you your profiles and their sessions.',
    step1: '1 · Service',
    step2: '2 · Sign in',
    step3: '3 · Check',
    addressLabel: 'Dashboard address',
    suggestions: 'Addresses this phone already knows:',
    probe: 'Check this address',
    probing: 'Checking…',
    isDashboard: (version: string, auth: boolean) =>
      `✓ hermes-serve.service answered — Hermes ${version || '?'}${auth ? ', sign-in required' : ', no sign-in needed'}.`,
    isGateway:
      'That address is hermes-gateway.service (messaging bridges: Telegram/WhatsApp) — it has no profiles and no sessions. The dashboard is :9119.',
    useDashboardPort: (url: string) => `Use ${url} instead`,
    refused: 'Nothing answered at that address. Is hermes-serve.service running and reachable from this phone?',
    tls: 'That address wants a secure connection (https://). Change the address to start with https://.',
    other: (status: number) => `Something answered with HTTP ${status}, but it is not the Hermes dashboard.`,
    systemdHelp: 'On the computer, these commands show and start the dashboard service (it must listen on 0.0.0.0, or be reachable over the tailnet):',
    copy: 'Copy',
    copied: 'Copied',
    pairBrowser: 'Pair this phone (sign in)',
    pairQr: 'Scan QR code',
    pairHelp: 'Sign in to the dashboard once; the phone receives its own key. Nothing to type or copy.',
    pasteLink: 'Or paste a personae:// link',
    pasteGo: 'Use link',
    advancedKey: 'Advanced: paste a bearer key instead',
    noPairing: 'This dashboard has no phone pairing (plugin personae-mobile-auth missing). Paste a key under Advanced.',
    verifying: 'Checking the new key…',
    found: (n: number) => `${n} profile${n === 1 ? '' : 's'} found`,
    verifyFailed: (what: string) => `Paired, but the check failed: ${what}`,
    deviceLabel: (label: string) => `This phone: ${label}`,
    revoke: 'Revoke this device',
    revoked: 'This device was revoked. Pair again to reconnect.',
    cancelled: 'Pairing cancelled.',
    failUsed: 'That pairing code was already used. Make a new one on the dashboard (/pair).',
    failExpired: 'That pairing code expired (it lasts 5 minutes). Make a new one on the dashboard.',
    failUnknown: 'The dashboard does not know that code. Make a new one on the dashboard.',
    failRate: 'Too many attempts. Wait a minute and try again.',
    failNetwork: 'Could not reach the dashboard to finish pairing.',
    failServer: (status: number) => `The dashboard refused the pairing (HTTP ${status}).`,
    badLink: 'That is not a Personae pairing link.',
    // 0.30.0 — the one-screen sign-in (src/connect/SignIn.tsx).
    signInAddress: 'Gateway address',
    signInButton: 'Sign in',
    signInBusy: 'Waiting for the dashboard sign-in…',
    signInDone: 'Signed in',
    scanTitle: 'Point the camera at the QR code on the dashboard’s /pair page',
    cameraDenied: 'Camera permission is needed to scan the QR code.',
    grantCamera: 'Allow camera',
    done: 'Done',
    healed: (from: string, to: string) =>
      `Fixed the address: ${from} is the messaging gateway, not the dashboard — now using ${to}.`,
    healedSurface: 'Fixed the connection type: port 9119 is the dashboard.',
    dismiss: 'OK',
    syncOn: 'Groups, sort and colours sync with the desktop.',
    syncOff: 'This dashboard has no shared-layout store; groups stay on this phone.',
    // ── 0.13.0 W4 — the boot machine's own words ────────────────────────────────────────────────
    // NOT `connectivity.tunnelDown` ('Disconnected'): that is the TUNNEL's string, and borrowing it
    // would say a Tailscale state when the meaning is "the stored credential is gone".
    disconnect: 'Disconnect',
    disconnected: 'Disconnected — the token and the address were removed from this phone.',
    /** The login screen's reason line: the gateway refused the stored token, so say why we are here. */
    loginRequired: (reason: string) => `The stored connection was refused. Sign in again. (${reason})`,
    // ── 0.24.0 — the primary action on a gated dashboard ─────────────────────────────────────────
    nativeSignIn: 'Sign in to the dashboard',
    nativeSignInHelp: 'Opens the dashboard’s own sign-in page and returns to this phone with a 12-hour token.',
    nativeSignInBusy: 'Waiting for the dashboard sign-in…',
  },

  // ── notifications (0.8.0 H): device-side, and never called "push" ──────
  notify: {
    title: 'Notifications',
    help: 'The app tells you when a session reaches a checkpoint while the app is open. This is not push: nothing is sent from a server, and it does not work with the app closed.',
    master: 'Warn me about checkpoints',
    masterHelp: 'Off by default. Nothing is asked for and nothing polls until you turn this on.',
    waiting: 'Waiting on me',
    waitingHelp: 'A session asked a question and is blocked until you answer.',
    finished: 'Finished',
    finishedHelp: 'A session finished its turn.',
    waitingUnavailable:
      'This connection does not report whether a session is waiting, so this cannot be used here.',
    permission: 'Permission',
    permissionAsk: 'Allow notifications',
    permissionAsking: 'Asking…',
    permissionDenied:
      'Notifications are blocked for Personae. Open Android Settings → Apps → Personae → Notifications to allow them.',
    granted: 'Allowed',
    denied: 'Blocked',
    notAsked: 'Not asked yet',
    waitingTitle: 'Waiting on you',
    finishedTitle: 'Session finished',
    waitingBody: (name: string) => `${name} is waiting for your answer.`,
    finishedBody: (name: string) => `${name} finished. Tap to open it.`,
    activityBody: (name: string) => `${name} has new activity. Tap to open it.`,
    channelName: 'Session checkpoints',
    channelHelp: 'Waiting and finished checkpoints from your sessions.',
    /** 0.16.0 W5 — the live-run notification and its one action. */
    progressTitle: 'Running',
    stop: 'Stop',
    needsApproval: 'Needs approval — open Personae to decide.',
    approvedTitle: 'Approval needed',
  },

  /**
   * 0.16.0 W1 — the server→client request cards. Two methods, one card system: the header says which
   * kind it is, and the body differs.
   */
  requests: {
    clarifyTitle: 'Hermes asks',
    approvalTitle: 'Approval needed',
    recommended: 'Recommended',
    other: 'Other (type your answer)',
    otherPlaceholder: 'Type your answer…',
    skip: 'Skip',
    answer: 'Answer and continue',
    approve: 'Approve',
    deny: 'Deny',
    allowSession: 'Allow for this session',
    command: 'Command',
    risk: 'Why',
    batch: (answered: number, total: number) => `${answered}/${total}`,
    expired: 'This question is no longer open.',
  },

  /** 0.16.0 W2 — the Agents panel. */
  agents: {
    title: 'Agents',
    open: 'Agents',
    emptyTitle: 'No agents running',
    emptyBody: 'When this session delegates work, its children show up here.',
    done: 'done',
    failed: 'failed',
    running: 'running',
    lastPrefix: 'last',
    steer: 'Steer',
    steerPlaceholder: 'Tell the child what to change…',
    steerQueued: 'Queued',
    interrupt: 'Interrupt',
    interruptTitle: 'Interrupt this agent?',
    interruptBody: 'The child stops immediately. Whatever it already did stays in the transcript.',
    tailUnavailable: 'No transcript yet.',
    tailTruncated: 'Showing the last 16 KiB.',
    tools: (n: number) => `${n} tool${n === 1 ? '' : 's'}`,
  },

  /** 0.16.0 W3 — the Activity screen. */
  activity: {
    open: 'Activity',
    title: 'Activity',
    running: 'RUNNING',
    earlier: 'EARLIER TODAY',
    emptyTitle: 'Nothing running',
    emptyBody: 'Turns you start show up here while they work.',
    waiting: 'waiting',
    runningWord: 'running',
    doneWord: 'Done',
    agents: (n: number) => `${n} agent${n === 1 ? '' : 's'}`,
    closed: 'Not connected — nothing is being polled.',
  },

  /** 0.16.0 W4 — the model & reasoning sheet. */
  models: {
    open: 'Model',
    title: 'Model & reasoning',
    modelSection: 'Model',
    effortSection: 'Reasoning effort',
    otherRow: 'Other / custom…',
    otherPlaceholder: 'provider/model',
    otherHelp: 'Sent exactly as typed. Use this for a slug the list does not carry.',
    internalEffort: 'Hermes-internal',
    loading: 'Loading…',
    failed: 'Could not read the model list.',
    saved: (value: string) => `Server says: ${value}`,
  },

  /**
   * 0.21.0 T2 — the session sheet: the title's own modal. Rename is its first section; the model,
   * effort and custom blocks are sections 2-4 (their labels come from `models`).
   */
  sessionSheet: {
    title: 'Session',
    renameSection: 'Rename session',
    renamePlaceholder: 'Session title',
    save: 'Save',
    rename: 'Rename',
    untitled: 'Untitled session',
    emptyTitle: 'A title is required — type one before saving.',
  },

  preview: {
    unavailable: 'This preview could not be loaded.',
    grow: 'Grow the preview',
    shrink: 'Shrink the preview',
  },

  common: {
    back: 'Back',
    close: 'Close',
    unknown: '—',
    yes: 'Yes',
    no: 'No',
  },
};

export type Strings = typeof en;

/**
 * 0.9.1 §1.4 / §3.3 — THE PT TABLE IS NARROWER THAN EN, ON PURPOSE, AND FOR THE FIRST TIME.
 *
 * the user's rule for new strings is "an EN entry only", and the PT table is to be left in place,
 * unreachable, rather than extended (writing PT entries for the four new labels) or deleted. So these
 * six keys — the four Display-session-type labels and their help sentences — exist in EN and NOT in PT,
 * and this list is the ONLY place that asymmetry is declared.
 *
 * `pt` is still typed against `Strings` MINUS exactly these keys, so a pre-existing translation cannot
 * silently lose a key, and the suite asserts this list is exactly the EN-only set (the asymmetry cannot
 * grow quietly).
 */
export const EN_ONLY_SETTINGS_KEYS = [
  'typeCron',
  'typeCronHelp',
  'typeWebhook',
  'typeWebhookHelp',
  'typeOneshot',
  'typeOneshotHelp',
  // 0.10.0 S0-S5 — the Gateway Settings / connection-wizard strings. Same rule as 0.9.1 (§1.4): the
  // EN entry is written, the PT table is left in place, unreachable, and never extended. The whole
  // new surface lives under `t.settings.*` because that is the ONE group this list can narrow (see
  // `PtStrings` below) — a new top-level group would have to be translated to compile.
  'gwKindLocal',
  'gwKindRemote',
  'gwConnectionsTitle',
  'gwConnectionsHelp',
  'gwStatusTitle',
  'gwStatusHelp',
  'gwPickOne',
  'gwKindsTitle',
  'gwKindsHelp',
  'gwWizardButton',
  'gwWizardHelp',
  'gwFieldOrigin',
  'gwFieldRole',
  'gwFieldSecurity',
  'gwFieldSurface',
  'gwFieldServer',
  'gwFieldDevice',
  'gwFieldLastSeen',
  'gwUnknown',
  'gwNone',
  'gwNoDevice',
  'gwNever',
  'gwLabelPlaceholder',
  'gwDuplicateRoute',
  'wizBranchTitle',
  'wizBranchLanIntro',
  'wizBranchLan',
  'wizBranchLanHelp',
  'wizBranchRemote',
  'wizBranchRemoteHelp',
  'wizAddressTitle',
  'wizIpLabel',
  'wizPortLabel',
  'wizPortHelp',
  'wizHostLabel',
  'wizHostHelp',
  'wizOr',
  'wizUseLink',
  'wizLogin',
  'wizLoginHelp',
  'wizPeersTitle',
  'wizPeersHelp',
  'wizPeersUnavailable',
  'wizManualTitle',
  'wizTunnelRow',
  'wizTunnelRowHelp',
  'wizTest',
  'wizTestRunning',
  'wizTestOk',
  'wizTestTailscaleOff',
  'wizTestUnreachable',
  'wizTestNotHermes',
  'wizTestSignIn',
  'wizTestBadAddress',
  'wizShare',
  'wizShareHelp',
  'wizSkip',
  'wizResume',
  'wizSaved',
  'wizAddConnection',
  // 0.14.1 W2 — the version footer row on the Settings index (§10.2): its four detail lines and its
  // two accessibility labels. The row's own label is built from the reader, not from a string.
  'versionDetailVersionName',
  'versionDetailVersionCode',
  'versionDetailSystem',
  'versionDetailConnection',
  'versionShow',
  'versionHide',
  'liveStatusProbe',
] as const;

type EnOnlySettingsKey = (typeof EN_ONLY_SETTINGS_KEYS)[number];
type PtStrings = Omit<Strings, 'settings'> & { settings: Omit<Strings['settings'], EnOnlySettingsKey> };

/** Portuguese (PT-PT): typed against the English table, so a missing or extra key fails typecheck. */
const pt: PtStrings = {
  appName: 'Personae',
  loading: 'A carregar…',
  retry: 'Tentar de novo',

  roster: {
    title: 'Personae',
    profiles: 'Perfis',
    primary: 'Principal',
    allProfiles: 'Tudo',
    sessions: 'Sessões',
    sessionsOf: (name: string) => `Sessões · ${name}`,
    emptyTitle: 'Ainda não há sessões',
    emptyBody: 'Quando este perfil tiver sessões, elas aparecem aqui.',
    newSession: 'Cora sessão',
    newSessionTitle: 'Cora sessão',
    newSessionPlaceholder: 'Título da sessão (opcional)',
    create: 'Criar',
    cancel: 'Cancelar',
    open: 'Abrir',
    openSettings: 'Definições',
    notConfiguredTitle: 'Falta configurar',
    notConfiguredBody: 'Indica o endereço do gateway e a chave de API em Definições para começar.',
    page: (cur: number, total: number, from: number, to: number, all: number) =>
      `Página ${cur} de ${total} · ${from}–${to} de ${all}`,
    prev: 'Anterior',
    next: 'Seguinte',
    newBadge: (n: number) => (n > 0 ? `${n} cora${n === 1 ? '' : 's'}` : ''),
    newTag: 'cora',
    messages: (n: number) => `${n} mensage${n === 1 ? 'm' : 'ns'}`,

    // ── the roster proper (0.5.0): a vertical list of faces that expand in place ──
    searchPlaceholder: 'Procurar perfis e conversas…',
    searchClear: 'Limpar',
    searchResults: (n: number) => (n === 1 ? '1 resultado' : `${n} resultados`),
    searchEmpty: 'Nada encontrado. Tenta outra palavra.',
    searchBodyHint: 'Inclui o texto das mensagens.',
    expandAll: 'Abrir todos',
    collapseAll: 'Fechar todos',
    automatic: 'Automático',
    automaticCount: (n: number) => (n === 1 ? '1 execução automática' : `${n} execuções automáticas`),
    automaticHelp:
      'Execuções de tarefas agendadas. Não são conversas; ficam aqui só para poderes vê-las.',
    // ── que tipos de sessão a lista mostra (0.8.0 D) ──────────────────────
    types: {
      noneTitle: 'Nenhum tipo de sessão está selecionado',
      noneBody: 'Assinala pelo menos um tipo de sessão nas Definições para ver sessões aqui.',
      noneAction: 'Abrir definições',
      hidden: (n: number) =>
        n === 1
          ? '1 execução automática está escondida — liga as execuções automáticas nas Definições.'
          : `${n} execuções automáticas estão escondidas — liga as execuções automáticas nas Definições.`,
    },
    // ── 0.9.0 E: seleção múltipla, o modelo do WhatsApp ──
    selection: {
      count: (n: number) => `${n} selecionadas`,
      selectAll: 'Selecionar tudo',
      clear: 'Limpar',
      close: 'Fechar',
      archive: 'Arquivar',
      delete: 'Apagar',
      done: 'Concluir',
      apropos: 'Apropos',
      deleteConfirm: (n: number) =>
        `Apagar ${n === 1 ? '1 sessão' : `${n} sessões`}? Isto não pode ser anulado.`,
      partial: (failed: number, total: number) => `${failed} de ${total} não funcionaram.`,
    },

    // ── 0.9.0 C: grupos de SESSÕES criados pelo utilizador (os Groups do desktop) ──
    sessionGroups: {
      toggle: (name: string, count: number) => `${name}, ${count} ${count === 1 ? 'sessão' : 'sessões'}`,
      newTitle: 'Novo grupo',
      namePlaceholder: 'Nome do grupo',
      create: 'Criar',
      rename: 'Renomear grupo',
      delete: 'Apagar grupo',
      deleteConfirm: (name: string) =>
        `Apagar o grupo "${name}"? As sessões lá dentro NÃO são apagadas — voltam para a lista.`,
      moveUp: 'Subir',
      moveDown: 'Descer',
      fileInto: 'Meter num grupo',
      removeFrom: 'Tirar do grupo',
      none: 'Sem grupo',
      filed: (name: string) => `Metida em "${name}".`,
      ungrouped: 'Sem grupo',
      empty: 'Grupo vazio — mantém premida uma sessão para a meter aqui.',
    },

    // ── o swipe numa linha de sessão (0.8.0 E): rótulos curtos — vivem em botões de 76 dp ──
    swipe: {
      archive: 'Arquivar',
      delete: 'Apagar',
      confirm: 'Confirmar',
      confirmDelete: 'Toca outra vez para apagar de vez',
      confirmCancel: 'Cancelar',
      a11yHint: 'Desliza para a esquerda para arquivar e apagar.',
    },
    noSessions: 'Sem conversas neste perfil.',
    profileErrorTitle: 'Não foi possível ler a lista de perfis',
    profileErrorBody:
      'O servidor respondeu, mas não deu a lista de perfis. Isto não é o mesmo que "não há perfis" — vê o erro abaixo e o registo de diagnóstico.',
    surfaceNoProfiles:
      'Esta ligação é a API do gateway (:9222), que não tem lista de perfis. Para ver o conjunto de perfis, muda em Definições para Dashboard (:9119).',

    groups: {
      title: 'Grupos',
      ungrouped: 'Sem grupo',
      new: 'Novo grupo',
      namePlaceholder: 'Nome do grupo',
      create: 'Criar grupo',
      rename: 'Mudar o nome',
      renamePrompt: 'Nome do grupo',
      delete: 'Apagar grupo',
      deleteConfirm: (name: string) =>
        `Apagar o grupo "${name}"? As conversas não são tocadas: os perfis voltam para «Sem grupo».`,
      empty: 'Grupo vazio. Mantém premido um perfil e escolhe «Mover para grupo» para o pôr aqui.',
      assign: 'Mover para grupo',
      assignment: (name: string) => `Mover para «${name}»`,
      remove: 'Tirar do grupo',
      help: 'Agrupa perfis com um nome. Apagar um grupo nunca apaga conversas.',
    },

    menu: {
      title: 'Ações',
      newSession: 'Cora sessão',
      rename: 'Mudar o nome…',
      renamePrompt: 'Novo nome',
      localOnly: 'só neste telefone',
      colour: 'Cor',
      colourNone: 'Sem cor',
      hide: 'Esconder perfil',
      // ── 0.9.0 D: o inventário do desktop, verbo a verbo ──
      select: 'Selecionar',
      openHere: 'Abrir',
      openWindow: 'Cora janela',
      openTab: 'Novo separador',
      sessionMenu: 'Sessão',
      markUnread: 'Marcar como não lida',
      branch: 'Ramificar',
      branchFailed: 'O gateway não devolveu uma sessão cora.',
      exportSession: 'Exportar…',
      hideSession: 'Esconder da Personae',
      unhideSession: 'Mostrar na Personae',
      apropos: 'Apropos (Sobre o tema, beta)',
      aproposSession: 'Desta sessão',
      aproposGroup: 'Criar grupo',
      aproposGroupHeading: 'Apropos este grupo (beta)',
      /** 0.22.0 — a sessão foi criada, mas a ligação não pôde ser escrita no documento partilhado. */
      aproposLinkLost: 'Sessão criada, mas a ligação Apropos não foi guardada. Não aparece como relacionada no desktop.',
      newSessionGroup: 'Novo grupo de sessões',
      moveToGroup: 'Mover para grupo',
      ungroupedPick: 'Sem grupo',
      project: 'Atribuir a projeto',
      openNewest: 'Abrir a sessão mais recente',
      moveUp: 'Subir',
      moveDown: 'Descer',
      unhide: 'Mostrar perfil',
      archiveAll: 'Arquivar todas as conversas',
      archiveAllConfirm: (label: string) =>
        `Arquivar todas as conversas de ${label}? Nada é apagado — ficam arquivadas no servidor.`,
      open: 'Abrir',
      copyId: 'Copiar identificador',
      copied: 'Identificador copiado.',
      sessionColour: 'Cor da conversa',
      archive: 'Arquivar conversa',
      deleteSession: 'Apagar conversa',
      deleteSessionConfirm: (title: string) => `Apagar a conversa "${title}"? Isto não se desfaz.`,
      deleted: 'Conversa apagada.',
      group: 'Grupo',
      sort: 'Ordenar',
      sortActivity: 'Por atividade',
      sortName: 'Por nome',
      sortSessions: 'Por nº de conversas',
      // ── 0.17.0: a ordenação de SESSÕES — os quatro modos do painel, nas palavras dele ──
      sortSessionsTitle: 'Ordenar sessões',
      sessionSortActivity: 'Última atividade',
      sessionSortManual: 'Manual (arrastar)',
      sessionSortName: 'Nome',
      sessionSortMessages: 'Mais mensagens',
      filters: 'Filtros',
      cancel: 'Cancelar',
    },

    // ── 0.17.0: os filtros do roster (o `filters-v1` do painel) ──
    filters: {
      open: 'Filtros',
      title: 'Filtros',
      kind: 'Sessões',
      kindAll: 'Todos os perfis',
      kindWith: 'Com sessões',
      kindWithout: 'Sem sessões',
      activity: 'Última atividade',
      activityAll: 'Qualquer altura',
      activityNow: 'Ativas agora',
      activityRecent: 'Recentes (24 h)',
      activityOlder: 'Mais antigas',
      profiles: 'Perfis',
      profilesAll: 'Todos os perfis',
      profilesHint: 'Escolhe quantos quiseres. Nenhum escolhido significa todos os perfis.',
      hidden: 'Incluir escondidas',
      hiddenHelp: 'As conversas que o painel esconde.',
      clear: 'Limpar filtros',
      done: 'Feito',
      active: (n: number) => (n === 1 ? '1 filtro ativo' : `${n} filtros ativos`),
      emptyTitle: 'Nada corresponde aos filtros',
      emptyBody: 'Todos os perfis estão filtrados. Limpa os filtros para veres o roster outra vez.',
    },

    lights: {
      waiting: 'À espera de ti',
      unread: 'Por ler',
      idle: 'Nada pendente',
      fresh: (n: number) => (n === 1 ? '1 cora desde a última visita' : `${n} novas desde a última visita`),
    },
  },

  perso: {
    title: 'Perso',
    subtitle: 'Todos os perfis, uma lista',
    back: 'Voltar',
    unread: 'Por ler',
    running: 'A correr',
    read: 'Lidas',
    count: (n: number) => (n === 1 ? '1 conversa' : `${n} conversas`),
    showMore: (n: number) => (n === 1 ? 'Mostrar mais 1' : `Mostrar mais ${n}`),
    end: (n: number) => `${n} no total`,
    emptyTitle: 'Ainda não há conversas',
    emptyBody: 'As conversas de todos os perfis aparecem aqui, da mais recente para a mais antiga.',
    // 0.25.0 — o rail à esquerda filtra esta lista para um perfil.
    railAllLabel: 'Mostrar todos os perfis',
    railProfileLabel: (label: string, waiting: number) =>
      waiting > 0 ? `Mostrar ${label} — ${waiting} à espera` : `Mostrar ${label}`,
    // 0.26.1 — a barra é uma gaveta, e a barra troca esta vista pelo roster.
    railOpen: 'Mostrar a barra de perfis',
    openRoster: 'Mostrar a Personae',
    emptyProfileTitle: 'Nada deste perfil',
    emptyProfileBody: 'Este perfil não tem conversas na janela que a app carregou. Carrega em Tudo para voltares a ver todos os perfis.',
  },

  /**
   * 0.29.0 — a divisão do iPad: rail + lista à esquerda, a conversa à direita.
   */
  split: {
    emptyTitle: 'Escolhe uma conversa',
    emptyBody: 'Escolhe uma conversa à esquerda, ou carrega em + para começar uma nova.',
    searchPlaceholder: 'Procurar conversas',
    searchLabel: 'Procurar conversas',
    newSession: 'Nova conversa',
    noProfile: 'Não há nenhum perfil disponível para começar uma conversa.',
    signInTitle: 'Inicia sessão no teu backend',
    signInBody: 'Inicia sessão no teu gateway Hermes para carregar perfis e conversas aqui.',
    signIn: 'Iniciar sessão',
    collapseList: 'Fechar a lista de conversas',
    expandList: 'Mostrar a lista de conversas',
    resizePane: 'Redimensionar a lista',
    retractList: 'Encolher a lista de conversas',
  },

  /**
   * 0.27.0 F1 — Modo foco, a lista Target do painel de desktop no telefone.
   */
  focus: {
    title: 'Foco',
    open: 'Modo foco',
    add: 'Adicionar ao modo foco',
    removeFrom: 'Remover do modo foco',
    emptyTitle: 'Nada no modo foco',
    emptyHint: 'Clique longo numa conversa → Adicionar ao modo foco.',
    expiredAsk: (days: number) => `Em foco há ${days} dia${days === 1 ? '' : 's'} — remover?`,
    remove: 'Remover',
    keep: 'Manter mais 5 dias',
  },

  thread: {
    // ── 0.9.0 G: anexos, a forma do WhatsApp ──
    attach: {
      add: 'Adicionar anexo',
      camera: 'Tirar fotografia',
      clipboard: 'Colar uma imagem',
      document: 'Enviar ficheiro',
      // ── 0.11.0 R2: as duas fontes novas que o the user escolheu ──
      photo: 'Galeria de fotografias',
      photoDenied: 'A permissão da galeria foi recusada, por isso não é possível escolher fotografia.',
      photoFailed: (detail: string) => `Não foi possível ler a galeria: ${detail}`,
      fileFailed: (detail: string) => `Não foi possível ler esse ficheiro: ${detail}`,
      tooLarge: 'Esse ficheiro tem mais de 25 MB.',
      capture: 'Tirar a fotografia',
      captureFailed: 'A câmara não devolveu nenhuma imagem.',
      cameraDenied: 'A permissão da câmara foi recusada, por isso não é possível tirar fotografia.',
      clipboardEmpty: 'Não há nenhuma imagem na área de transferência.',
      clipboardFailed: (detail: string) => `Não foi possível ler a área de transferência: ${detail}`,
      refused: (name: string, reason: string) => `${name} não foi adicionado. ${reason}`,
      remove: 'Remover',
      imageLabel: 'Imagem anexada',
    },
    // ── 0.11.0 R6: executar um comando, mostrado no cartão de aviso que já existe ──
    slash: {
      title: 'Comandos',
      loading: 'A procurar comandos…',
      empty: 'Nenhum comando corresponde ao que escreveste.',
      commands: 'Comandos',
      skills: 'Competências',
      noOutput: 'O comando não produziu resultado.',
      failed: (detail: string) => `Não foi possível executar o comando: ${detail}`,
    },
    // ── 0.9.0 H: mensagens de voz ──
    voice: {
      hold: 'Manter premido para gravar uma mensagem de voz',
      // 0.11.0 R3 — as palavras do modo de toque. O mesmo gravador, um gesto diferente.
      start: 'Gravar uma mensagem de voz',
      stop: 'Parar e enviar a mensagem de voz',
      cancel: 'Cancelar a gravação',
      tapHint: 'Toca no quadrado para enviar, ou cancela.',
      slideToCancel: 'Desliza para a esquerda para cancelar, larga para guardar',
      releaseToCancel: 'Larga para cancelar',
      cancelled: 'A mensagem de voz foi cancelada.',
      tooShort: 'Demasiado curta — mantém premido um pouco mais para enviar uma mensagem de voz.',
      // 0.19.2 — uma fase não idle no toque seguinte é uma gravação presa. Diz o que aconteceu e cura.
      stuckReset: 'Uma gravação anterior ficou presa — foi parada e uma cora começou.',
      busy: 'Termina o envio da mensagem de voz atual antes de gravar outra.',
      permissionDenied: 'A permissão do microfone foi recusada, por isso não é possível gravar.',
      recordFailed: (detail: string) => `A gravação falhou: ${detail}`,
      // 0.19.1 — uma única frase de falha: a etapa faz parte da mensagem, nunca um rótulo genérico.
      stageFailed: (stage: string, detail: string) => `A mensagem de voz falhou em ${stage}: ${detail}`,
      playback: (name: string) => `Mensagem de voz ${name}`,
      sending: 'Mensagem de voz',
    },
    you: 'Tu',
    agent: 'Agente',
    tools: (n: number) => `${n} chamada${n === 1 ? '' : 's'} a ferramentas`,
    // 0.19.0 T2 — a linha única do bloco fechado (nomes já distintos e já cortados).
    toolSummary: (count: number, names: string) => {
      const what = `${count} chamada${count === 1 ? '' : 's'} a ferramentas`;
      return names ? `${what} · ${names}` : what;
    },
    reasoningSummary: (chars: number) => `Pensamento · ${chars} caracteres`,
    inProgress: 'a decorrer',
    worked: 'Trabalhou',
    workedFor: (duration: string) => `Trabalhou durante ${duration}`,
    durationSec: (n: number) => `${n} seg`,
    durationMin: (n: number) => `${n} min`,
    durationHr: (n: number) => `${n} h`,
    toolCount: (n: number) => (n === 1 ? '1 ferramenta' : `${n} ferramentas`),
    ranCommands: (n: number) => `correu ${n} comando${n === 1 ? '' : 's'}`,
    editedFiles: (n: number) => `editou ${n} ficheiro${n === 1 ? '' : 's'}`,
    readFiles: (n: number) => `leu ${n} ficheiro${n === 1 ? '' : 's'}`,
    searchedWeb: (n: number) => `pesquisou na web ${n} vez${n === 1 ? '' : 'es'}`,
    readPages: (n: number) => `leu ${n} página${n === 1 ? '' : 's'}`,
    madeCalls: (n: number) => `fez ${n} chamada${n === 1 ? '' : 's'} a ferramentas`,
    showTools: 'Ver detalhes',
    hideTools: 'Esconder detalhes',
    reasoning: 'Pensamento',
    toolArgs: 'Argumentos',
    toolResult: 'Resultado',
    toolNoResult: 'sem resultado',
    toolFailed: 'falhou',
    orphanTool: 'resultado sem chamada correspondente',
    liveActivity: 'Atividade em direto',
    liveToolDone: 'concluída',
    liveToolRunning: 'a correr…',
    composerPlaceholder: 'Escreve uma mensagem…',
    send: 'Enviar',
    stop: 'Parar',
    thinking: 'A pensar…',
    scrollToEnd: 'Ir para o fim',
    /** 0.21.0 T3 — o ◆ do cabeçalho: abre uma sessão A PROPÓSITO desta. */
    apropos: 'A propósito desta sessão',
    /** 0.21.0 T3 — o ◆ não conseguiu criar a sessão filha. */
    aproposFailed: 'Não foi possível criar a sessão relacionada.',
    /** 0.22.0 — a sessão filha existe, mas a ligação partilhada não foi guardada. */
    aproposLinkLost: 'Sessão criada, mas a ligação Apropos não foi guardada. Não aparece como relacionada no desktop.',
    /** 0.22.0 T1 — o hero da sessão vazia. */
    hero: {
      prompt: 'Em que vamos trabalhar?',
    },
    /** 0.22.0 T3 — o menu de pressão longa na própria bolha. */
    messageOptions: {
      title: 'Mensagem',
      hint: 'Prime sem soltar para opções da mensagem',
      copy: 'Copiar texto',
      copied: 'Mensagem copiada.',
      expand: 'Expandir',
      collapse: 'Recolher',
      edit: 'Editar no campo de escrita',
      edited: 'Texto reposto no campo de escrita. Altera e envia quando quiseres.',
    },
    historical: 'histórico',
    streamed: 'em direto',
    emptyThread: 'Sem mensagens nesta sessão. Escreve a primeira.',
    stopped: 'Resposta parada. O texto recebido ficou guardado.',
    fellBack: 'O modo em direto falhou; a resposta foi pedida novamente em bloco.',
    truncated: (n: number) => `(+${n} caracteres)`,
    // ── 0.12.0: o botão de copiar do bloco de código (Metade B) ──
    copyCode: 'Copiar',
    copiedCode: 'Copiado',
  },

  plus: {
    title: 'Novo',
    newGroup: 'Novo grupo',
    newProfile: 'Novo perfil',
    newSession: 'Cora sessão',
    pickProfile: 'A que perfil pertence?',
    profileName: 'Nome do perfil',
    profileNamePlaceholder: 'ex.: investigacao',
    create: 'Criar',
    created: (name: string) => `Perfil "${name}" criado.`,
    createRefused: (reason: string) => `Este telemóvel não pode criar perfis: ${reason}`,
    createUnavailable: 'Só na ligação ao Dashboard.',
    invalidName: 'Esse nome não pode ser usado num perfil.',
    // ── 0.14.1 W1: o perfil em que a sessão FICOU, quando não é o que foi pedido ──
    profileEcho: (asked: string, filed: string) => `A cora sessão ficou no perfil «${filed}», não em «${asked}».`,
  },

  settings: {
    title: 'Definições',
    surface: 'Tipo de ligação',
    backendTitle: 'Backend',
    backendSignedIn: (url: string) => `Sessão iniciada · ${url}`,
    backendSignedOut: 'Sessão não iniciada',
    backendSignIn: 'Iniciar sessão no backend',
    backendSignInHelp: 'Insere o endereço do gateway, inicia sessão na página do dashboard, e a app emparelha sozinha.',
    surfaceHelp:
      'Só há uma coisa obrigatória: o tipo de ligação tem de ser «Dashboard (:9119)» e a credencial tem de ser o bearer da app. A API do gateway (:9222) continua a funcionar, mas não tem perfis nem grupos.',
    surfaceCheckOk: 'Dashboard (:9119) + bearer — está preenchido. Usa «Testar ligação» para confirmar.',
    surfaceCheckPending:
      'Falta escolher «Dashboard (:9119)» ou preencher a credencial (o bearer). É o único par obrigatório.',
    gatewayNoProfiles:
      'A API do gateway (:9222) não tem lista de perfis: o roster fica sem perfis, sem grupos e sem conversas por perfil. Muda para «Dashboard (:9119)» para ver o conjunto todo.',
    baseUrl: 'Endereço do servidor',
    baseUrlHelp: 'Ex.: http://10.0.0.5:9119',
    baseUrlHelpGateway: 'Ex.: http://10.0.0.5:9222',
    // ── tipos de sessão (0.8.0 D): o que a lista de sessões mostra ───────
    sessionTypes: 'Tipos de sessão',
    sessionTypesHelp: 'Escolhe o que a lista de sessões mostra. Podes mudar isto a qualquer altura.',
    typeSessions: 'Sessões',
    typeSessionsHelp: 'Conversas que tens com um perfil.',
    typeAutomatic: 'Execuções automáticas (cron, webhooks)',
    typeAutomaticHelp: 'Tarefas agendadas que correram sozinhas. Não são conversas.',
    typeNoneWarning: 'Nenhum tipo está assinalado, por isso a lista de sessões fica vazia. Assinala um para ver sessões.',
    // ── 0.11.0 R3: como funciona o microfone, NESTE telefone ──
    micMode: 'Microfone',
    micModeHelp:
      'Como funciona o botão do microfone. Um gesto do telefone não diz nada ao computador, por isso fica neste telefone.',
    micHold: 'Manter premido para gravar',
    micHoldHelp: 'Prime e mantém, desliza para a esquerda para cancelar, larga para enviar.',
    micTap: 'Tocar para começar e parar',
    micTapHelp: 'Toca no microfone para gravar; toca no quadrado vermelho para enviar, ou cancela a gravação.',
    // ── 0.20.0 T2: o tamanho do texto, NESTE telefone ──
    textScale: 'Tamanho do texto',
    textScaleHelp: 'O tamanho com que o texto é desenhado. Muda logo, e fica só neste telefone.',
    textScaleSmall: 'Pequeno',
    textScaleDefault: 'Normal',
    textScaleLarge: 'Grande',
    textScaleXl: 'Muito grande',
    profilesFound: 'perfis encontrados',
    logTitle: 'Registo de diagnóstico',
    logHelp:
      'Um ficheiro .txt com o que a app tentou e falhou. Nada é enviado para fora: só é partilhado quando carregas no botão.',
    logPlaceholder: 'Escreve aqui o que se passou (opcional)…',
    logExport: 'Partilhar registo',
    logClear: 'Limpar',
    logShared: 'Registo criado e enviado para a partilha.',
    logCleared: 'Registo limpo.',
    logFailed: 'Não foi possível partilhar o registo.',
    apiKey: 'Chave de API',
    apiKeyHelp: 'Fica guardada no armazenamento seguro do telefone. Nunca sai daqui.',
    apiKeySet: 'guardada',
    apiKeyUnset: 'não definida',
    profiles: 'Perfis extra (prefixo)',
    profilesHelp: 'Um nome por linha. Cada um é servido em /p/<perfil>/.',
    model: 'Modelo (opcional)',
    modelHelp: 'Vazio usa o modelo por omissão do gateway.',
    effective: 'Em uso agora',
    clear: 'Limpar',
    savedKey: 'Chave guardada',
    clearKey: 'Apagar chave',
    clearKeyConfirm: 'Apagar a chave de API guardada neste telefone?',
    testConnection: 'Testar ligação',
    testing: 'A testar…',
    testOk: (v: string) => `Ligação OK · versão ${v}`,
    testFail: 'Falhou',
    showKey: 'Mostrar',
    hideKey: 'Esconder',
    valueSet: 'definido',
    valueUnset: 'vazio',
    surfaceDashboard: 'Dashboard (:9119)',
    surfaceGateway: 'API do gateway (:9222)',
    keyChars: (n: number) => `${n} caracteres`,
    keyPlaceholderDashboard: 'Bearer do dashboard',
    keyPlaceholderGateway: 'API_SERVER_KEY',
    modelDefault: 'modelo por omissão do gateway',
    ignored: (list: string) => `Ignorado: ${list}`,
    logLines: (n: number) => `${n} linhas`,
    logFileName: 'personae-registo.txt',
    language: 'Língua / Language',
    languageHelp: 'Muda logo. Também define a língua do registo de diagnóstico.',
    languageEnglish: 'English',
    languagePortuguese: 'Português',
    advanced: 'Avançado',
    advancedHelp:
      'Tipo de ligação, endereço, chave, rotas, detalhes do tailnet, estado e o registo. Nada aqui é preciso para o uso normal.',
    advancedShow: 'Mostrar definições avançadas',
    advancedHide: 'Esconder definições avançadas',
    // ── 0.9.0 B: Settings as a page of rows ──────────────────────────────
    pagesTitle: 'Definições',
    pages: {
      agentTitle: 'Preferências do Agente',
      agentHelp:
        'Que tipos de sessão aparecem na lista e como a lista é apresentada — isso sincroniza com o computador. O gesto do microfone é só deste telefone.',
      notificationsTitle: 'Notificações',
      notificationsHelp: 'Que pontos de controlo avisam, e a permissão do telefone que precisam.',
      gatewayTitle: 'Definições do Gateway',
      gatewayHelp: 'Como este telefone chega ao gateway: emparelhamento, Tailscale, endereço e chave.',
      advancedTitle: 'Avançado',
      advancedHelp: 'Tipo de ligação, endereço, chave, rotas, interior do tailnet, estado e registo.',
      messagesTitle: 'Mensagens',
      messagesHelp: 'Que tipos de mensagem a conversa desenha — raciocínio e chamadas de ferramentas de um lado, compactação e avisos do outro. Só neste telefone.',
    },
    // 0.14.3 — a página Mensagens (texto do aviso igual ao do inglês, é o pedido do Pedro).
    messages: {
      sectionProcess: 'Processo do agente',
      // 0.19.0 T2 — interruptor vs. dobra: desligado não se desenha, ligado desenha-se fechado.
      sectionProcessHelp:
        'O que o agente fez até chegar à resposta. Desligado significa que estas linhas não são desenhadas; ligado significa que aparecem fechadas — toca numa linha da conversa para a abrir.',
      sectionContext: 'Sistema e contexto',
      sectionContextHelp: 'Linhas sobre a conversa em si: compactação, avisos, andaimes.',
      reasoning: 'Raciocínio',
      reasoningHelp: 'O raciocínio do modelo, à medida que chega.',
      tools: 'Chamadas e resultados de ferramentas',
      toolsHelp: 'Cada ferramenta que o agente correu, com argumentos e resultado.',
      foldLabel: 'Fechar o trabalho de cada turno',
      foldHelp:
        'Fecha chamadas a ferramentas e raciocínio numa só linha quando o Hermes responde. Desligado mostra cada bloco na sua própria linha.',
      compaction: 'Resumos de compactação',
      compactionHelp: 'O resumo escrito quando uma conversa longa é compactada.',
      notices: 'Avisos de estado',
      noticesHelp: 'Turnos falhados e notificações internas do gateway.',
      scaffolding: 'Linhas de andaime',
      scaffoldingHelp: 'Linhas de transporte cruas que o Personae esconde por omissão. Úteis quando algo parece errado.',
      caveat: 'As pré-visualizações da lista são calculadas pelo gateway, por isso um tipo escondido pode continuar a aparecer numa linha de sessão. This may not work without changes to hermes.',
    },
    scopeTitle: 'O que sincroniza',
    scopePortable: 'Sincroniza',
    scopeDeviceLocal: 'Só neste telefone',
    scopeMixed: 'Sincroniza em parte',
    scopeHelp:
      'Cada definição ou é partilhada com o desktop, ou fica neste telefone. Um endereço de gateway ou uma chave nunca são partilhados: o desktop liga a si próprio e este telefone liga ao tailnet.',
    scopeOpen: 'Ver o que é partilhado',
  },

  routes: {
    title: 'Rotas',
    help:
      'O mesmo gateway pode ser alcançado por vários caminhos. A app testa-os por ordem e usa o primeiro que responder.',
    empty: 'Ainda não há rotas. Escreve uma abaixo.',
    add: 'Adicionar rota',
    placeholder: 'http://10.0.0.5:9222',
    roleLan: 'Rede local',
    roleTailscale: 'Tailscale',
    rolePublic: 'Internet (público)',
    customRole: (role: string) => `Personalizado (${role})`,
    inferred: 'Deduzido do endereço',
    invalid: 'Endereço inválido',
    problemBadUrl: 'Endereço inválido — tem de começar por http:// ou https://',
    problemPublicHttp:
      'Um endereço público tem de ser https://. Este não será usado enquanto for http://.',
    problemNeedsAck:
      'Rota http:// numa rede privada: não tem TLS de aplicação. Autoriza em baixo para a usar.',
    moveUp: 'Subir',
    moveDown: 'Descer',
    remove: 'Remover',
    removeConfirm: (url: string) => `Remover a rota ${url}?`,
    priorityLabel: (n: number) => `prioridade ${n}`,
    ackTitle: 'Autorizar rotas http:// fora do loopback',
    ackHelp:
      'Rota privada sem TLS de aplicação. O tráfego continua cifrado pelo WireGuard do Tailscale quando o endereço é do tailnet.',
    preferredTitle: 'Rota preferida',
    preferredAuto: 'Automático',
    preferredHelp: 'Automático escolhe sempre pela ordem de prioridade.',
    secTailscaleTls: 'TLS de aplicação (certificado .ts.net)',
    secTailscaleWireguard:
      'Sem TLS de aplicação — cifrado pelo WireGuard do Tailscale',
    secLocalTls: 'TLS de aplicação',
    secLocalPlain: 'Sem TLS — rede local privada',
    secPublicTls: 'TLS de aplicação',
    secPublicPlain: 'Sem TLS — endereço público (só https:// é aceite)',
  },

  connectivity: {
    title: 'Ligação',
    tailscaleInstalled: 'Tailscale instalado',
    autoConnect: 'Ligar o túnel automaticamente ao abrir',
    autoConnectHelp:
      'Envia o pedido de ligação à app Tailscale ao abrir e ao voltar a primeiro plano.',
    tailscalePackage: 'Pacote do Tailscale',
    tailscalePackageHelp: 'Só é preciso mudar se usares uma versão modificada da app.',
    connectDeadline: 'Espera máxima (s)',
    probeTimeout: 'Tempo por tentativa (s)',
    openOnFailure: 'Abrir a Tailscale quando a ligação falhar',
    diagnosticsTitle: 'Estado da ligação',
    diagInstalled: 'Tailscale instalado',
    diagTunnel: 'Túnel',
    diagRoute: 'Rota escolhida',
    diagGateway: 'Gateway a responder',
    diagEverWorked: 'Já alguma vez ligou',
    diagLastError: 'Último erro',
    diagPinBypassed: (role: string) =>
      `A rota preferida (${role}) não respondeu; foi usada outra.`,
    yes: 'Sim',
    no: 'Não',
    unknown: 'Por saber',
    tunnelUp: 'Ligado',
    tunnelDown: 'Desligado',
    tunnelProbing: 'A ligar…',
    connectingFallback: 'A ligar… a tentar a rota alternativa',
    noneChosen: 'Nenhuma',
    diagTrigger: 'Último pedido ao túnel',
    diagVpnHint: 'A rede ativa tem VPN — indício, não prova',
    diagHealthCaveat:
      'O /v1/health a responder prova que a rota chega ao gateway; não prova que uma conversa vai funcionar.',
    diagNotAvailable: 'Só no Android',
    recheck: 'Verificar agora',
    setupIncomplete:
      'O túnel não ficou pronto dentro do tempo. Abre a Tailscale, liga-a, e volta aqui.',
    openTailscale: 'Abrir Tailscale',
    notInstalled:
      'A app Tailscale não está instalada neste telefone. Instala-a ou usa uma rota de rede local.',
    permanentKey:
      'A chave de API foi recusada. Corrige a chave em Definições — não vale a pena tentar de novo.',
    iosNote:
      'No iPhone não é possível ligar a Tailscale a partir daqui: não existe este mecanismo entre apps. Liga o "On-Demand" nas Definições da Tailscale e a app liga-se sozinha a seguir.',
    probeNoHostPort: 'endereço sem host ou porta',
    probeNoAnswer: (hostPort: string, ms: number) => `${hostPort} não respondeu em ${ms} ms`,
    probeOpenNoReply: 'a ligação abriu mas não houve resposta',
    triggerSent: 'enviado',
    triggerNotSent: 'não enviado',
    triggerAutoOff: 'automático desligado',
    triggerUnavailable: 'indisponível nesta plataforma',
    logIn: 'Entrar no Tailscale',
    logInHelp:
      'Abre a aplicação Tailscale. Entra lá e liga o túnel, depois volta aqui — nenhuma aplicação consegue entrar por ti.',
    chooseDevice: 'Escolher dispositivo',
    chooseDeviceHelp:
      'Mostra as máquinas que este servidor vê no tailnet e acrescenta a que escolheres como rota, depois de confirmar que responde.',
    devicesTitle: 'Dispositivos no tailnet',
    devicesLoading: 'A ler dispositivos…',
    devicesRetry: 'Ler de novo',
    devicesUnavailable: (reason: string) =>
      `Não foi possível ler a lista de dispositivos (${reason}). Escreve o endereço em Avançado.`,
    devicesEmpty: 'Não há outra máquina visível no tailnet agora. Escreve o endereço em Avançado.',
    peerSelf: 'este servidor',
    peerOnline: 'ligado',
    peerOffline: 'desligado',
    peerAdded: (name: string, address: string) => `${name} acrescentado como rota (${address}).`,
    peerNotAnswering: (name: string, address: string) => `${name} não respondeu em ${address}. Não foi acrescentado nada.`,
    peerAlreadyRoute: (address: string) => `${address} já é uma rota.`,
  },

  errors: {
    noBaseUrl: 'Falta o endereço do gateway. Abre Definições e escreve-o.',
    badBaseUrl: (v: string) => `O endereço "${v}" não é válido. Tem de começar por http:// ou https://`,
    noKey: 'Falta a chave de API. Abre Definições e escreve-a.',
    /** 0.24.0 — o token de acesso expirou e a renovação não recuperou a sessão. */
    signedOut: 'A sessão expirou. Entra outra vez no dashboard para continuar.',
    authInvalidCode: 'Esse código de entrada já foi usado ou expirou. Começa a entrada de novo.',
    authUnavailable: 'A entrada nativa não está disponível nesta versão. Lê o código QR ou cola uma ligação.',
    authTimeout: (sec: number) => `A entrada não terminou em ${sec} s. Tenta de novo.`,
    authStateMismatch: 'A resposta da entrada não corresponde a este pedido. Nada foi guardado.',
    unauthorized:
      'A chave de API foi recusada pelo gateway (401). Confirma a chave em Definições.',
    unauthorizedProfile: (p: string) =>
      `A chave de API foi recusada pelo gateway (401) para o perfil "${p}". Confirma a chave e o nome do perfil.`,
    network: (detail: string) =>
      `Não foi possível contactar o gateway. Verifica o endereço e se estás na mesma rede. (${detail})`,
    timeout: (sec: number) => `O gateway não respondeu em ${sec} s.`,
    notFound: (what: string) => `${what} não existe no gateway (404).`,
    sessionGone: 'Esta sessão já não existe no gateway.',
    server: (status: number, detail: string) => `Erro no gateway (${status}): ${detail}`,
    badJson: 'A resposta do gateway não é JSON válido.',
    badStream: 'A transmissão em direto veio em formato inválido.',
    missingMessage: "Falta o campo 'message'.",
    streamDropped: 'A transmissão em direto caiu antes do fim.',
    sessionNoId: 'sessão sem id',
    turnFailed: 'erro no turno',
    streamFailed: 'erro na transmissão',
    rpcFailed: 'erro RPC',
    internal: 'erro interno',
    archiveUnsupported: 'arquivar não é suportado nesta ligação',
    profileCreateUnsupported: 'criar perfis não é suportado nesta ligação',
    deleteUnsupported: 'apagar não é suportado nesta ligação',
    renameUnsupported: 'renomear não é suportado nesta ligação',
    // 0.9.0 D — os dois verbos de sessão que a superfície antiga não alcança.
    flagsUnsupported: 'esconder e marcar como não lida não é suportado nesta ligação',
    attachUnsupported: 'enviar imagens não é suportado nesta ligação',
    branchUnsupported: 'ramificar uma sessão não é suportado nesta ligação',
    ticketMissing: 'ticket ausente',
    resource: 'O recurso',
  },

  status: {
    ok: 'A responder',
    degraded: 'Instável',
    down: 'Sem resposta',
    unknown: 'Por testar',
    auth: 'Chave recusada',
  },

  time: {
    justNow: 'agora mesmo',
    minutesAgo: (n: number) => `há ${n} min`,
    hoursAgo: (n: number) => `há ${n} h`,
    daysAgo: (n: number) => `há ${n} d`,
  },

  /** The exported support log (header lines + the per-call lines written while the app runs). */
  log: {
    docTitle: 'Personae — registo de diagnóstico',
    generated: (stamp: string) => `Gerado: ${stamp}`,
    userNote: 'O que se passou (escrito por ti):',
    context: 'Contexto',
    connection: (surface: string, url: string) => `Ligação: ${surface} · ${url}`,
    noAddress: 'sem endereço',
    activeRoute: (url: string) => `Rota em uso: ${url}`,
    candidateRoutes: 'Rotas candidatas (por prioridade):',
    recentFailures: 'Últimas falhas:',
    device: (os: string) => `Dispositivo: ${os}`,
    notAvailable: 'n/d',
    entries: (n: number) => `Registo (${n} linhas, mais antiga primeiro)`,
    empty: '(vazio)',
    redactionNote: 'Nota: cabeçalhos de autenticação, bilhetes e tokens são substituídos por [REDACTED].',
    attempt: (n: number) => ` (tentativa ${n})`,
    noResponse: 'sem resposta',
    took: (status: string, ms: number) => `${status} em ${ms} ms`,
    timedOut: (ms: number) => `tempo esgotado (${ms} ms)`,
    networkFailure: 'falha de rede',
    wsOpening: (url: string, ttl: number) => `a abrir /api/ws com um bilhete novo (${url}, ttl ${ttl} s)`,
    wsFailure: 'falha no WebSocket',
  },

  /**
   * Accessibility labels, PT-PT (F2): every icon-only control needs one, or it is unusable with a
   * screen reader. Kept apart from the visible copy so a label can be longer than a caption.
   */
  a11y: {
    avatar: (name: string) => `Fotografia de perfil de ${name}`,
    contact: (label: string, hasAvatar: boolean) =>
      `Perfil ${label}${hasAvatar ? ', com fotografia' : ''}`,
    send: 'Enviar mensagem',
    stop: 'Parar a resposta',
    refresh: 'Atualizar a lista',
    settings: 'Abrir definições',
    newSession: 'Criar uma sessão cora',
    expandDetails: 'Ver os detalhes desta chamada',
    collapseDetails: 'Esconder os detalhes desta chamada',
    // 0.19.0 T2 — o anúncio da linha fechada: estado e assunto, nunca um "botão" sem nome.
    expandSummary: (title: string) => `Fechado: ${title}. Toca para abrir.`,
    collapseSummary: (title: string) => `Aberto: ${title}. Toca para fechar.`,
    expandReasoning: 'Ver o pensamento do agente',
    collapseReasoning: 'Esconder o pensamento do agente',
    pagePrev: 'Página anterior',
    pageNext: 'Página seguinte',
    toolFailed: 'a chamada falhou',
    surface: (label: string) => `Tipo de ligação: ${label}`,
    exportLog: 'Exportar o registo de diagnóstico',
    // 0.26.1 — o fundo da gaveta; o painel não tem botão de fechar próprio.
    drawerClose: 'Fechar o painel de perfis',
  },

  connect: {
    title: 'Ligação',
    open: 'Configurar a ligação',
    intro: 'A Personae fala com o hermes-serve.service — o dashboard do Hermes (perfis, sessões, plugins), porta 9119. É ele que dá os perfis e as sessões.',
    step1: '1 · Serviço',
    step2: '2 · Entrar',
    step3: '3 · Verificar',
    addressLabel: 'Endereço do dashboard',
    suggestions: 'Endereços que este telefone já conhece:',
    probe: 'Verificar este endereço',
    probing: 'A verificar…',
    isDashboard: (version: string, auth: boolean) =>
      `✓ O hermes-serve.service respondeu — Hermes ${version || '?'}${auth ? ', pede início de sessão' : ', sem início de sessão'}.`,
    isGateway:
      'Esse endereço é o hermes-gateway.service (bridges de mensagens: Telegram/WhatsApp) — não tem perfis nem sessões. O dashboard é o :9119.',
    useDashboardPort: (url: string) => `Usar ${url}`,
    refused: 'Nada respondeu nesse endereço. O hermes-serve.service está a correr e acessível a partir deste telefone?',
    tls: 'Esse endereço pede ligação segura (https://). Muda o endereço para começar por https://.',
    other: (status: number) => `Algo respondeu com HTTP ${status}, mas não é o dashboard do Hermes.`,
    systemdHelp: 'No computador, estes comandos mostram e arrancam o serviço do dashboard (tem de escutar em 0.0.0.0, ou ser acessível pela tailnet):',
    copy: 'Copiar',
    copied: 'Copiado',
    pairBrowser: 'Emparelhar este telefone (entrar)',
    pairQr: 'Ler código QR',
    pairHelp: 'Entra uma vez no dashboard; o telefone recebe a sua própria chave. Nada para escrever ou copiar.',
    pasteLink: 'Ou cola uma ligação personae://',
    pasteGo: 'Usar ligação',
    advancedKey: 'Avançado: colar uma chave bearer',
    noPairing: 'Este dashboard não tem emparelhamento de telefones (falta o plugin personae-mobile-auth). Cola uma chave em Avançado.',
    verifying: 'A verificar a cora chave…',
    found: (n: number) => `${n} perfi${n === 1 ? 'l' : 's'} encontrado${n === 1 ? '' : 's'}`,
    verifyFailed: (what: string) => `Emparelhado, mas a verificação falhou: ${what}`,
    deviceLabel: (label: string) => `Este telefone: ${label}`,
    revoke: 'Revogar este dispositivo',
    revoked: 'Este dispositivo foi revogado. Emparelha de novo para voltar a ligar.',
    cancelled: 'Emparelhamento cancelado.',
    failUsed: 'Esse código já foi usado. Gera um novo no dashboard (/pair).',
    failExpired: 'Esse código expirou (dura 5 minutos). Gera um novo no dashboard.',
    failUnknown: 'O dashboard não conhece esse código. Gera um novo no dashboard.',
    failRate: 'Demasiadas tentativas. Espera um minuto e tenta de novo.',
    failNetwork: 'Não foi possível chegar ao dashboard para concluir o emparelhamento.',
    failServer: (status: number) => `O dashboard recusou o emparelhamento (HTTP ${status}).`,
    badLink: 'Isso não é uma ligação de emparelhamento da Personae.',
    signInAddress: 'Endereço do gateway',
    signInButton: 'Iniciar sessão',
    signInBusy: 'À espera do início de sessão no dashboard…',
    signInDone: 'Sessão iniciada',
    scanTitle: 'Aponta a câmara para o código QR na página /pair do dashboard',
    cameraDenied: 'É preciso autorização para a câmara para ler o código QR.',
    grantCamera: 'Autorizar câmara',
    done: 'Concluído',
    healed: (from: string, to: string) =>
      `Endereço corrigido: ${from} é o gateway de mensagens, não o dashboard — agora uso ${to}.`,
    healedSurface: 'Tipo de ligação corrigido: a porta 9119 é o dashboard.',
    dismiss: 'OK',
    syncOn: 'Grupos, ordenação e cores sincronizam com o computador.',
    syncOff: 'Este dashboard não tem arquivo partilhado de layout; os grupos ficam neste telefone.',
    // ── 0.13.0 W4 — as palavras da máquina de arranque ──────────────────────────────────────────
    disconnect: 'Desligar',
    disconnected: 'Ligação removida — o token e o endereço foram apagados deste telefone.',
    loginRequired: (reason: string) => `A ligação guardada foi recusada. Entra de novo. (${reason})`,
    // ── 0.24.0 — a ação principal num dashboard com autenticação ────────────────────────────────
    nativeSignIn: 'Entrar no dashboard',
    nativeSignInHelp: 'Abre a página de entrada do próprio dashboard e volta a este telefone com um token de 12 horas.',
    nativeSignInBusy: 'À espera da entrada no dashboard…',
  },

  // ── notificações (0.8.0 H): locais, nunca chamadas "push" ────────────
  notify: {
    title: 'Notificações',
    help: 'A app avisa quando uma sessão chega a um ponto de paragem enquanto está aberta. Isto não é push: nada é enviado de um servidor e não funciona com a app fechada.',
    master: 'Avisar-me dos pontos de paragem',
    masterHelp: 'Desligado por omissão. Nada é pedido e nada é consultado enquanto não ligares isto.',
    waiting: 'À espera de mim',
    waitingHelp: 'Uma sessão fez uma pergunta e está parada até responderes.',
    finished: 'Concluída',
    finishedHelp: 'Uma sessão terminou a sua vez.',
    waitingUnavailable:
      'Esta ligação não diz se uma sessão está à espera, por isso isto não pode ser usado aqui.',
    permission: 'Permissão',
    permissionAsk: 'Autorizar notificações',
    permissionAsking: 'A pedir…',
    permissionDenied:
      'As notificações estão bloqueadas para a Personae. Abre Definições do Android → Aplicações → Personae → Notificações para autorizar.',
    granted: 'Autorizadas',
    denied: 'Bloqueadas',
    notAsked: 'Ainda não pedidas',
    waitingTitle: 'À espera de ti',
    finishedTitle: 'Sessão concluída',
    waitingBody: (name: string) => `${name} está à espera da tua resposta.`,
    finishedBody: (name: string) => `${name} terminou. Toca para abrir.`,
    activityBody: (name: string) => `${name} tem atividade cora. Toca para abrir.`,
    channelName: 'Pontos de paragem das sessões',
    channelHelp: 'Pontos de paragem «à espera» e «concluída» das tuas sessões.',
    progressTitle: 'A correr',
    stop: 'Parar',
    needsApproval: 'Precisa de aprovação — abre a Personae para decidir.',
    approvedTitle: 'Aprovação necessária',
  },

  requests: {
    clarifyTitle: 'A Hermes pergunta',
    approvalTitle: 'Aprovação necessária',
    recommended: 'Recomendado',
    other: 'Outro (escreve a resposta)',
    otherPlaceholder: 'Escreve a resposta…',
    skip: 'Saltar',
    answer: 'Responder e continuar',
    approve: 'Aprovar',
    deny: 'Recusar',
    allowSession: 'Permitir nesta sessão',
    command: 'Comando',
    risk: 'Porquê',
    batch: (answered: number, total: number) => `${answered}/${total}`,
    expired: 'Esta pergunta já não está aberta.',
  },

  agents: {
    title: 'Agentes',
    open: 'Agentes',
    emptyTitle: 'Nenhum agente a correr',
    emptyBody: 'Quando esta sessão delega trabalho, os filhos aparecem aqui.',
    done: 'concluído',
    failed: 'falhou',
    running: 'a correr',
    lastPrefix: 'último',
    steer: 'Orientar',
    steerPlaceholder: 'Diz ao filho o que mudar…',
    steerQueued: 'Em fila',
    interrupt: 'Interromper',
    interruptTitle: 'Interromper este agente?',
    interruptBody: 'O filho pára de imediato. O que já fez fica no histórico.',
    tailUnavailable: 'Ainda não há transcrição.',
    tailTruncated: 'A mostrar os últimos 16 KiB.',
    tools: (n: number) => `${n} ferramenta${n === 1 ? '' : 's'}`,
  },

  activity: {
    open: 'Atividade',
    title: 'Atividade',
    running: 'A CORRER',
    earlier: 'MAIS CEDO HOJE',
    emptyTitle: 'Nada a correr',
    emptyBody: 'As vezes que iniciares aparecem aqui enquanto trabalham.',
    waiting: 'à espera',
    runningWord: 'a correr',
    doneWord: 'Concluído',
    agents: (n: number) => `${n} agente${n === 1 ? '' : 's'}`,
    closed: 'Sem ligação — nada está a ser consultado.',
  },

  models: {
    open: 'Modelo',
    title: 'Modelo e raciocínio',
    modelSection: 'Modelo',
    effortSection: 'Esforço de raciocínio',
    otherRow: 'Outro / personalizado…',
    otherPlaceholder: 'fornecedor/modelo',
    otherHelp: 'Enviado exatamente como escrito. Usa isto para um nome que a lista não tenha.',
    internalEffort: 'Interno da Hermes',
    loading: 'A carregar…',
    failed: 'Não foi possível ler a lista de modelos.',
    saved: (value: string) => `O servidor diz: ${value}`,
  },

  /** 0.21.0 T2 — a folha da sessão: o modal do título, com o renomear em primeiro. */
  sessionSheet: {
    title: 'Sessão',
    renameSection: 'Mudar o nome da sessão',
    renamePlaceholder: 'Nome da sessão',
    save: 'Guardar',
    rename: 'Renomear',
    untitled: 'Sessão sem título',
    emptyTitle: 'É preciso um nome — escreve um antes de guardar.',
  },

  preview: {
    unavailable: 'Não foi possível carregar a pré-visualização.',
    grow: 'Aumentar a pré-visualização',
    shrink: 'Diminuir a pré-visualização',
  },

  common: {
    back: 'Voltar',
    close: 'Fechar',
    unknown: '—',
    yes: 'Sim',
    no: 'Não',
  },
};

/**
 * The tables, by language. PT is deliberately NARROWER than EN since 0.9.1 — it lacks exactly
 * `EN_ONLY_SETTINGS_KEYS` — so the values are widened to `Strings` here, in this one place. Nothing can
 * read the difference: the app's language is `DEFAULT_LANGUAGE` and no production module can change it
 * (0.9.1 S4.1), so PT is unreachable at runtime. The cast is the honest shape of "kept in place" rather
 * than "kept in sync", and the suite is where the asymmetry is measured.
 */
const tables: Record<Language, Strings> = { en, pt: pt as unknown as Strings };

let current: Language = DEFAULT_LANGUAGE;
const listeners = new Set<() => void>();

export function getLanguage(): Language {
  return current;
}

export function setLanguage(language: Language): void {
  const next = isLanguage(language) ? language : DEFAULT_LANGUAGE;
  if (next === current) return;
  current = next;
  for (const listener of Array.from(listeners)) listener();
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-render the calling component whenever the language changes; returns the current language. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

/** The raw table for one language (tests, and anything that must not follow the live switch). */
export function stringsFor(language: Language): Strings {
  return tables[language];
}

/** Live string table: each top-level read resolves against the current language. */
export const t: Strings = new Proxy({} as Strings, {
  get: (_target, key) => (tables[current] as Record<string | symbol, unknown>)[key],
  has: (_target, key) => key in tables[current],
  ownKeys: () => Reflect.ownKeys(tables[current]),
  getOwnPropertyDescriptor: (_target, key) => {
    const value = (tables[current] as Record<string | symbol, unknown>)[key];
    return value === undefined ? undefined : { value, enumerable: true, configurable: true, writable: false };
  },
});
