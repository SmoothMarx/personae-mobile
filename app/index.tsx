/**
 * Roster — the plugin's own main view, on the phone (0.5.0).
 *
 * 0.4.0 drew a flat session feed with a horizontal profile-chip scroller: one `Principal` pill and a
 * list of cron-job runs, with no profiles, no expansion, no search and no groups. This is the other
 * shape, the one the reference plugin actually has
 * (`hermes-desktop-plugins/personae/`: README "The rail", `plugin.js`):
 *
 *   * a **vertical roster**, one row per profile: face, name, a preview of its latest session, age,
 *     status light, unread count — no chip scroller anywhere;
 *   * tapping a row **expands its sessions underneath it** (a per-profile set: several may be open);
 *   * the feed is **`recents`, never cron** — job runs live under their own profile, marked;
 *   * **named groups** with collapsible headers and an implicit ungrouped section;
 *   * a **search bar** that filters profiles *and* sessions, and reveals a hit under its profile;
 *   * **colour that fills**, **status lights**, and **long-press menus** in place of right-click.
 *
 * It decides nothing: `useRoster` turns the pure modules into data and this file draws it. Splitting
 * the screen out of `app/index.tsx`'s 627 lines was part of the brief; the pieces live in
 * `src/roster/`.
 */

import { Ionicons } from '@expo/vector-icons';
import { Redirect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';

import { ConnectivityBanner } from '../src/ConnectivityBanner';
import { runLive } from '../src/logic/connectionRun';
import type { Diagnostic } from '../src/ConnectivityContext';
// 0.16.0 W3 — the Activity sheet. It reads rows the roster already polls.
import { ActivitySheet } from '../src/ActivitySheet';
import { normalizeError } from '../src/api/errors';
import {
  LOGIN_STEP,
  bootStage,
  hasStoredCredentials,
  probeCredentials,
  type ProbeResult,
} from '../src/boot';
import { t, useLanguage } from '../src/i18n';
import { isSplitWidth } from '../src/split/layout';
import { monogramFor } from '../src/logic/avatars';
import { focusEntryFor } from '../src/focus/model';
import { useFocus } from '../src/focus/useFocus';
import { headerMetrics } from '../src/roster/geometry';
import { showsConnectionBanner } from '../src/roster/banner';
import {
  NO_SELECTION,
  barVerbs,
  beginSelection,
  clearSelection,
  isTicked,
  parseSelectionKey,
  pruneSelection,
  selectAll,
  selectedKeys,
  selectionCount,
  selectionKey,
  tapRow,
  toggleKey,
  type SelectionState,
} from '../src/logic/selection';
import { screenInsets } from '../src/insets';
import type { SortMode } from '../src/logic/sections';
import {
  ActionSheet,
  ProfileRow,
  PromptSheet,
  SearchBar,
  SectionHeader,
  SessionGroupHeader,
  SessionRow,
  SwatchPicker,
} from '../src/roster/components';
import {
  CLOSED_SWIPE,
  armDelete,
  closeIfOpen,
  confirmDelete,
  isArmed,
  isOpen,
  openRow,
  type SwipeState,
} from '../src/logic/swipe';
import {
  profileMenuEntries,
  sectionMenuEntries,
  sessionGroupMenuEntries,
  sessionMenuEntries,
  groupPickId,
  sessionSortFromKey,
  sortEntries,
} from '../src/roster/menus';
// 0.17.0 — the filter sheet, reachable from the header glyph and from a session's menu.
import { FilterSheet } from '../src/roster/FilterSheet';
import { plusMenuEntries, profileFromPickerKey, profilePickerEntries } from '../src/roster/plusMenu';
import { useSettings, useTextScale } from '../src/SettingsContext';
import { loadWizardState, shouldAutoOpen } from '../src/connect/wizardSession';
import { useRoster, type RosterListRow } from '../src/roster/useRoster';
import { useBackend } from '../src/useBackend';
import { colors, font, radius, space } from '../src/theme';
import { scalePx, type TextScaleStep } from '../src/textScale';

type MenuState =
  | { kind: 'none' }
  | { kind: 'profile'; name: string; label: string }
  | { kind: 'session'; profile: string; id: string; title: string; identities?: string[] }
  | { kind: 'section'; id: string; name: string }
  /** 0.9.0 C — a user-authored SESSION group heading (a different noun from `section`). */
  | { kind: 'session-group'; profile: string; id: string; name: string };

type PromptMode =
  | 'none'
  | 'group'
  | 'group-rename'
  | 'profile-label'
  | 'session-title'
  | 'new-session'
  | 'new-profile'
  /** 0.9.0 C */
  | 'session-group-rename';

export default function RosterScreen() {
  /** 0.29.0 — a wide window (iPad) belongs to the split; the phone keeps this screen. */
  const { width: windowWidth } = useWindowDimensions();
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const roster = useRoster();
  /** 0.27.0 F1 — the Focus list: the menu's Add/Remove verb and the header Target's badge. */
  const focus = useFocus();
  // Re-render (and refresh the list cells) when the interface language changes.
  const language = useLanguage();

  const { settings, ready: settingsReady } = useSettings();
  const { backend } = useBackend();
  const [menu, setMenu] = useState<MenuState>({ kind: 'none' });
  /** 0.7.0: the single "+" at the top — its dropdown, and the profile picker it can open. */
  const [plusOpen, setPlusOpen] = useState(false);
  const [profilePickOpen, setProfilePickOpen] = useState(false);
  const [colourFor, setColourFor] = useState<{ kind: 'profile' | 'session'; profile: string; sessionId?: string } | null>(null);
  const [filing, setFiling] = useState<{ profile: string; label: string } | null>(null);
  /** 0.9.0 C — the session being filed into a group (the picker is this sheet's own child). */
  const [filingSession, setFilingSession] = useState<{ profile: string; id: string; title: string } | null>(null);
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  /** 0.17.0 — the filter sheet's visibility (one sheet, two doors: the header and the session menu). */
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** 0.16.0 W3 — the Activity sheet's own visibility. */
  const [activityOpen, setActivityOpen] = useState(false);
  const [prompt, setPrompt] = useState<PromptMode>('none');
  /**
   * 0.8.0 E: the swipe's own state lives ONE level up from the rows, which is what makes "exactly
   * one row open at a time" structural rather than a convention. The decisions come from
   * `src/logic/swipe.ts`; this is only where the answer is remembered.
   */
  const [swipe, setSwipe] = useState<SwipeState>(CLOSED_SWIPE);
  /**
   * 0.9.0 E — the multiselect MODE. Entered by holding a row: that row ticks immediately and the
   * menu opens on top of the live selection. Not persisted: a relaunch must not come back mid-batch.
   */
  const [selection, setSelection] = useState<SelectionState>(NO_SELECTION);
  /** The batch delete ARMS on the first press and fires on the second, carrying the count. */
  const [batchArmed, setBatchArmed] = useState(false);
  const [promptValue, setPromptValue] = useState('');
  const pendingProfile = useRef<string | null>(null);
  const pendingSession = useRef<{ profile: string; id: string } | null>(null);
  const pendingSection = useRef<string | null>(null);
  /** 0.9.0 C — the session group being renamed. */
  const pendingSessionGroup = useRef<{ profile: string; id: string } | null>(null);

  const { notice, clearNotice } = roster;

  /**
   * ── 0.10.0 S3, entry (a) — the wizard opens by itself on a first launch ────────────────────────
   *
   * Only when there is NO configured connection (`shouldAutoOpen`: no `baseUrl`, no routes — the same
   * question `connectionRows()` answers with zero rows), and only while the `personae.wizard.v1`
   * dismissed flag is unset, so a Skip sticks and this never fires again. A `ref` guard keeps it to
   * ONE redirect per launch: without it, coming back to the roster mid-setup would bounce the user
   * straight into the wizard again.
   */
  const autoOpened = useRef(false);
  useEffect(() => {
    /**
     * 0.13.0 W4 — THE GATE. This question may only be asked of LOADED settings, and until now it was
     * not: on the first render `settings` is still `DEFAULT_SETTINGS` (no `baseUrl`, no `routes`), and
     * `shouldAutoOpen` answered "nothing is configured" for a phone that is fully configured. The
     * decision then raced the settings load — measured on the Pixel 8 with a diagnostic build
     * (`[boot-diag] S3 {"dismissedAt":null,...,"baseUrl":"","routes":0}` on frame 1, while the boot
     * machine's own log two frames later said `stage profiles {configured:true, key:true}` — so some
     * cold launches opened the wizard for a connected phone and some did not.
     *
     * The gate makes the race unwinnable by the wrong side: no `settingsReady`, no decision. The
     * no-credentials case is still reached — the boot machine below sends it to the same screen.
     */
    if (!settingsReady) return undefined;
    if (autoOpened.current) return undefined;
    let live = true;
    void loadWizardState().then((state) => {
      if (!live || autoOpened.current) return;
      if (!shouldAutoOpen(state, settings)) return;
      autoOpened.current = true;
      router.replace('/connect');
    });
    return () => {
      live = false;
    };
  }, [settings, settingsReady, router]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(clearNotice, 4000);
    return () => clearTimeout(timer);
  }, [notice, clearNotice]);

  /**
   * ── 0.13.0 W4 — THE BOOT MACHINE ───────────────────────────────────────────────────────────────
   *
   * `src/boot.ts` states the decision; this is only where it is APPLIED. Three states, one fallback:
   *
   *   no stored credential       → the connect screen  (`app/connect.tsx`, which hosts the wizard)
   *   stored, and the probe says the token is refused → the login screen, ONCE, with the reason
   *   stored, and the probe is valid (or could not run) → this screen, the profiles list
   *
   * "Resume" means landing HERE — the main screen with every profile — never the last thread. The
   * probe is `GET /api/profiles` (token-gated; an unauthenticated health/status route cannot prove a
   * token and is deliberately not used — see `src/boot.ts`).
   *
   * `landed` makes the redirect happen ONCE PER STAGE: a re-render cannot bounce the user out twice,
   * and a refused credential is never retried — the login screen is the end of the automatic path.
   */
  const [bootProbe, setBootProbe] = useState<ProbeResult | null>(null);
  const probed = useRef(false);
  const landed = useRef<string>('');
  const refusalReason = useRef<string>('');

  const configured = hasStoredCredentials(settings);

  useEffect(() => {
    if (!settingsReady || !configured || probed.current) return undefined;
    probed.current = true;
    let live = true;
    void probeCredentials(backend).then((result) => {
      if (!live) return;
      if (result.kind === 'refused') refusalReason.current = result.reason;
      setBootProbe(result);
    });
    return () => {
      live = false;
    };
  }, [backend, configured, settingsReady]);

  useEffect(() => {
    const stage = bootStage({ ready: settingsReady, configured, probe: bootProbe });
    if (stage === 'wait' || stage === 'profiles') return;
    if (landed.current === stage) return;
    landed.current = stage;
    if (stage === 'connect') {
      router.replace('/connect');
      return;
    }
    // The refused case: the login STEP of the wizard, carrying the reason the gateway gave.
    router.replace({
      pathname: '/connect',
      params: { step: LOGIN_STEP, reason: refusalReason.current },
    });
  }, [bootProbe, configured, router, settingsReady]);

  /** One resolver for every verb key the menus emit — no string is ever shown raw. */
  const menuLabel = useCallback((key: string): string => {
    switch (key) {
      case 'newSession':
        return t.roster.menu.newSession;
      case 'newGroup':
        return t.plus.newGroup;
      case 'newProfile':
        return t.plus.newProfile;
      case 'rename':
        return t.roster.menu.rename;
      case 'colour':
        return t.roster.menu.colour;
      case 'group':
        return t.roster.menu.group;
      case 'sort':
        return t.roster.menu.sort;
      case 'sortActivity':
        return t.roster.menu.sortActivity;
      case 'sortName':
        return t.roster.menu.sortName;
      case 'sortSessions':
        return t.roster.menu.sortSessions;
      // ── 0.17.0: SESSION sort + filters ──
      case 'sortSessionsTitle':
        return t.roster.menu.sortSessionsTitle;
      case 'sessionSortActivity':
        return t.roster.menu.sessionSortActivity;
      case 'sessionSortManual':
        return t.roster.menu.sessionSortManual;
      case 'sessionSortName':
        return t.roster.menu.sessionSortName;
      case 'sessionSortMessages':
        return t.roster.menu.sessionSortMessages;
      case 'filters':
        return t.roster.menu.filters;
      case 'copyId':
        return t.roster.menu.copyId;
      case 'hide':
        return t.roster.menu.hide;
      case 'unhide':
        return t.roster.menu.unhide;
      case 'archiveAll':
        return t.roster.menu.archiveAll;
      // ── 0.9.0 C: the session-group verbs ──
      case 'newSessionGroup':
        return t.roster.sessionGroups.newTitle;
      case 'fileIntoGroup':
        return t.roster.sessionGroups.fileInto;
      case 'removeFromGroup':
        return t.roster.sessionGroups.removeFrom;
      case 'deleteGroup':
        return t.roster.sessionGroups.delete;
      case 'rename-session-group':
        return t.roster.sessionGroups.rename;
      case 'open':
        return t.roster.menu.open;
      case 'sessionColour':
        return t.roster.menu.sessionColour;
      case 'archive':
        return t.roster.menu.archive;
      case 'deleteSession':
        return t.roster.menu.deleteSession;
      case 'rename-section':
        return t.roster.groups.rename;
      case 'delete-section':
        return t.roster.groups.delete;
      // ── 0.9.0 D: the desktop's per-object inventory ──
      case 'select':
        return t.roster.menu.select;
      case 'openHere':
        return t.roster.menu.openHere;
      case 'openWindow':
        return t.roster.menu.openWindow;
      case 'openTab':
        return t.roster.menu.openTab;
      case 'sessionMenu':
        return t.roster.menu.sessionMenu;
      case 'markUnread':
        return t.roster.menu.markUnread;
      case 'branch':
        return t.roster.menu.branch;
      case 'exportSession':
        return t.roster.menu.exportSession;
      case 'hideSession':
        return t.roster.menu.hideSession;
      case 'unhideSession':
        return t.roster.menu.unhideSession;
      case 'apropos':
        return t.roster.menu.apropos;
      case 'aproposSession':
        return t.roster.menu.aproposSession;
      case 'aproposGroup':
        return t.roster.menu.aproposGroup;
      case 'aproposGroupHeading':
        return t.roster.menu.aproposGroupHeading;
      case 'moveToGroup':
        return t.roster.menu.moveToGroup;
      case 'ungrouped':
        return t.roster.menu.ungroupedPick;
      case 'project':
        return t.roster.menu.project;
      case 'openNewest':
        return t.roster.menu.openNewest;
      case 'moveUp':
        return t.roster.menu.moveUp;
      case 'moveDown':
        return t.roster.menu.moveDown;
      // 0.27.0 F1 — the Focus list's add/remove verb.
      case 'focusAdd':
        return t.focus.add;
      case 'focusRemove':
        return t.focus.removeFrom;
      default:
        return key;
    }
  }, []);

  const closeMenu = useCallback(() => {
    setMenu({ kind: 'none' });
    setColourFor(null);
    setFiling(null);
    setFilingSession(null);
  }, []);

  const openMenu = useCallback((state: MenuState) => {
    setColourFor(null);
    setFiling(null);
    setFilingSession(null);
    setMenu(state);
  }, []);

  const askFor = useCallback((mode: PromptMode, value: string) => {
    setPromptValue(value);
    setPrompt(mode);
  }, []);

  /**
   * F7. A `/api/profiles` that fails on a surface that HAS profiles is shown as the connectivity
   * banner carrying the REAL error. 0.4.0 swallowed it and fell back to a single synthetic
   * `Principal` contact, which made "no profiles" and "not connected" look identical.
   */
  const contactDiagnostic = useMemo<Diagnostic | null>(() => {
    if (!roster.contactError) return null;
    /**
     * 0.23.1 — A FAILED CALL DURING A RECONNECT IS NOT AN ANSWER.
     *
     * This override used to paint the moment any `/api/profiles` call failed, including the one that
     * raced the connect pass on the way back from the background — so the app accused the network a
     * second before it had reconnected, and the accusation outlived the reconnect. While a run is
     * live the banner belongs to the run (a spinner); the message appears only if the run gives up.
     */
    if (runLive(roster.run)) return null;
    return {
      ...roster.diagnostic,
      stage: 'failed',
      gatewayAnswering: false,
      message: `${t.roster.profileErrorTitle}: ${normalizeError(roster.contactError).message}`,
    };
  }, [roster.contactError, roster.diagnostic, roster.run]);

  /**
   * 0.9.0 E — the batch resolves against WHAT IS ON SCREEN. This is the desktop's own fix
   * (`plugin.js:3091-3103`, where `profiles.list` carried no `sessions` array and every batch verb
   * silently did nothing): the keys come from the rendered rows, and nothing else can be acted on.
   */
  const visibleKeys = useMemo(
    () =>
      roster.listRows
        .filter((row): row is Extract<RosterListRow, { kind: 'session' }> => row.kind === 'session')
        .map((row) => selectionKey(row.model.profile, row.model.id)),
    [roster.listRows],
  );
  /** A tick whose row is gone stops counting; when none survive, the mode ends by itself. */
  useEffect(() => {
    setSelection((current) => (current.active ? pruneSelection(current, visibleKeys) : current));
  }, [visibleKeys]);
  const ticked = selectionCount(selection, visibleKeys);

  /** Holding a row: it ticks IMMEDIATELY, and the menu opens on top of that live selection. */
  const beginSelectionOn = useCallback((profile: string, id: string) => {
    setSwipe(CLOSED_SWIPE);
    setBatchArmed(false);
    setSelection((current) => beginSelection(current, selectionKey(profile, id)));
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: RosterListRow }) => {
      if (item.kind === 'section') {
        return (
          <SectionHeader
            name={item.name}
            count={item.count}
            collapsed={item.collapsed}
            canManage={!item.implicit}
            onToggle={() => roster.sectionActions.toggle(item.id)}
            onMenu={() => openMenu({ kind: 'section', id: item.id, name: item.name })}
          />
        );
      }
      if (item.kind === 'session-group') {
        return (
          <SessionGroupHeader
            name={item.name}
            count={item.count}
            color={item.color}
            collapsed={item.collapsed}
            onToggle={() => roster.sessionGroupActions.toggle(item.profile, item.id)}
            onMenu={() =>
              openMenu({ kind: 'session-group', profile: item.profile, id: item.id, name: item.name })
            }
          />
        );
      }
      if (item.kind === 'empty') {
        return (
          <View style={styles.emptyGroup}>
            <Text style={styles.emptyGroupText}>{t.roster.groups.empty}</Text>
          </View>
        );
      }
      if (item.kind === 'profile') {
        const row = item.row;
        return (
          <ProfileRow
            row={row}
            avatarUrl={roster.avatarUrls[row.name] ?? null}
            monogram={monogramFor(row.name, row.label)}
            actionLabel={row.sessions[0]?.snippet ?? ''}
            onToggle={() => roster.toggleProfile(row.name)}
            onOpenLast={() => {
              const first = row.sessions[0];
              if (first) roster.openSession(row.name, first.sessionId, first.snippet);
            }}
            onMenu={() => openMenu({ kind: 'profile', name: row.name, label: row.label })}
          />
        );
      }
      const rowKey = item.key;
      return (
        <SessionRow
          model={item.model}
          automatic={item.automatic}
          mark={item.mark}
          surface={settings.surface}
          open={isOpen(swipe, rowKey)}
          armed={isArmed(swipe, rowKey)}
          onOpenRow={() => setSwipe((current) => openRow(current, rowKey))}
          onCloseRow={() => setSwipe((current) => closeIfOpen(current, rowKey))}
          onArchive={() => {
            // One tap, through the existing archive verb — there is no second path.
            setSwipe(CLOSED_SWIPE);
            void roster.archiveSession(item.model.profile, item.model.id);
          }}
          onArmDelete={() => setSwipe((current) => armDelete(current, rowKey))}
          onConfirmDelete={() => {
            // The second tap. `confirmDelete` is the gate, so an un-armed state can never delete.
            if (!confirmDelete(swipe, rowKey)) return;
            setSwipe(CLOSED_SWIPE);
            void roster.deleteSession(item.model.profile, item.model.id);
          }}
          onOpen={() => {
            setSwipe(CLOSED_SWIPE);
            // 0.18.1 — open the LIVE continuation, not the ancestor the row is stored under (a branched
            // or compacted conversation answers with stale history otherwise).
            roster.openSession(item.model.profile, item.model.openId || item.model.id, item.model.title);
          }}
          onMenu={() =>
            openMenu({
              kind: 'session',
              profile: item.model.profile,
              id: item.model.id,
              title: item.model.title,
              identities: item.model.identities,
            })
          }
          selecting={selection.active}
          ticked={isTicked(selection, selectionKey(item.model.profile, item.model.id), visibleKeys)}
          onTick={() => {
            // While the mode is on, tapping a row GROWS the set instead of opening it.
            const key = selectionKey(item.model.profile, item.model.id);
            setSelection((current) => (current.active ? toggleKey(current, key) : beginSelection(current, key)));
          }}
        />
      );
    },
    [openMenu, roster, selection, settings.surface, swipe, visibleKeys],
  );

  /**
   * 0.9.0 F: `openSessions` is gone with the Expand/collapse-all glyph that consumed it. The ABILITY
   * is untouched — `roster.toggleProfile` (the row tap) still expands one profile at a time.
   */
  /**
   * 0.9.0 F (item 2) — what the banner decision reads. `rowCount` is what would paint right now, so
   * "the list genuinely cannot load" is a fact about the screen rather than about the socket.
   */
  /**
   * 0.9.0 E — the batch verbs. ONE delete path: the batch uses the same `roster.deleteSession` the
   * single-row swipe and the long-press menu use, so there is exactly one way a delete happens.
   * 0.8.0's two-step confirm survives: the bar's Delete ARMS first, and the confirm that follows
   * carries the COUNT.
   */
  const runBatch = useCallback(
    async (verb: 'archive' | 'delete') => {
      const keys = selectedKeys(selection, visibleKeys);
      const targets = keys.map((key) => parseSelectionKey(key)).filter((entry) => entry.sessionId);
      if (!targets.length) return;
      const results = await Promise.allSettled(
        targets.map((entry) =>
          verb === 'archive'
            ? roster.archiveSession(entry.profile, entry.sessionId)
            : roster.deleteSession(entry.profile, entry.sessionId),
        ),
      );
      const failed = results.filter((result) => result.status === 'rejected').length;
      if (failed) roster.say(t.roster.selection.partial(failed, targets.length));
      setSelection(NO_SELECTION);
      setBatchArmed(false);
    },
    [roster, selection, visibleKeys],
  );

  const bannerInput = {
    stage: roster.diagnostic.stage,
    runLive: runLive(roster.run),
    contactError: Boolean(roster.contactError),
    feedError: Boolean(roster.feedError),
    rowCount: roster.listRows.length,
  };
  /** 0.8.0 G: the three header glyphs and their boxes come from ONE constant. */
  const H = headerMetrics();

  const header = (
    <View>
      <View style={styles.headerRow}>
        {/* 0.26.1 — the brand title is off this bar (Pedro's call) and so is the hamburger: the
            roster's own rows ARE the profile list, so a drawer of profiles was a second door to one
            thing. This spacer keeps the glyph cluster on the right, exactly where the title used to
            hold the left. */}
        <View style={styles.headerSpacer} />
        {/* 0.7.0 — ONE "+" for everything that creates something (Telegram puts this action in a
            bottom-right FAB; the user asked for the top, and that departure is the requirement). */}
        <Pressable
          onPress={() => setPlusOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t.plus.title}
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="add" size={H.add} color={colors.text} />
        </Pressable>
        {/* 0.17.0 — the FILTERS glyph. It replaces nothing: the count badge appears only when an axis
            is off the default, and the same sheet is reachable from a session's long-press menu. */}
        <Pressable
          onPress={() => setFiltersOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={
            roster.filtersActive ? `${t.roster.filters.open} · ${t.roster.filters.active(roster.filtersActive)}` : t.roster.filters.open
          }
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="options-outline" size={H.add} color={roster.filtersActive ? colors.accent : colors.text} />
          {roster.filtersActive ? (
            <View style={styles.filterBadge}>
              <Text style={styles.filterBadgeText}>{roster.filtersActive}</Text>
            </View>
          ) : null}
        </Pressable>
        {/* 0.16.0 W3 — what is running right now, from data this screen already holds. */}
        <Pressable
          onPress={() => setActivityOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t.activity.open}
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="pulse-outline" size={H.add} color={colors.text} />
        </Pressable>
        {/* 0.9.0 F (item 8) — "Remove the Expand/collapse all button from the top bar."
            REMOVED: the middle of the three glyphs, the only control with two states. The ABILITY is
            untouched — per-profile expand/collapse stays on every row (`roster.toggleProfile`, and the
            row's own affordance in `components.tsx`), and `roster.openProfile` is still reached by
            `toggleProfile` and by a search hit's auto-expand, so nothing here became dead code. */}
        {/* Perso — the second door onto the same sessions: every profile in ONE list, newest
            activity first (`app/perso.tsx`). The roster answers "what is this profile doing?";
            Perso answers "what happened, anywhere?". It is a glyph, not a mode switch, so the
            roster's own grammar is untouched. */}
        <Pressable
          onPress={() => router.push('/perso')}
          accessibilityRole="button"
          accessibilityLabel={t.perso.title}
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="layers-outline" size={H.add} color={colors.text} />
        </Pressable>
        {/* 0.27.0 F1 — Focus mode: the Target badge counts entries whose 3-day ask is pending. */}
        <Pressable
          onPress={() => router.push('/focus')}
          accessibilityRole="button"
          accessibilityLabel={focus.pending ? `${t.focus.open} · ${focus.pending}` : t.focus.open}
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="locate-outline" size={H.add} color={focus.pending ? colors.accent : colors.text} />
          {focus.pending ? (
            <View style={styles.filterBadge}>
              <Text style={styles.filterBadgeText}>{focus.pending}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          onPress={() => router.push('/settings')}
          accessibilityRole="button"
          accessibilityLabel={t.a11y.settings}
          hitSlop={H.hitSlop}
          style={({ pressed }) => [
            styles.headerIcon,
            { width: H.boxWidth, height: H.boxHeight },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="settings-outline" size={H.settings} color={colors.text} />
        </Pressable>
      </View>

      <SearchBar
        value={roster.query}
        onChange={roster.setQuery}
        onClear={() => roster.setQuery('')}
        busy={roster.searching}
      />

      {/* 0.9.0 F (item 2) — "Remove the text regarding the connection."
          The ROUTINE strip goes; the FAILURE disclosure stays, because the banner exists so a wrong
          port does not look like an empty list. The decision is `showsConnectionBanner` (a module, so
          it is testable), and `CONNECTION_STRIP_ALWAYS` in that module restores 0.8.0 in one line. */}
      {contactDiagnostic && showsConnectionBanner(bannerInput) ? (
        <View style={styles.bannerWrap}>
          <ConnectivityBanner
            diagnostic={contactDiagnostic}
            busy={roster.connectivityBusy}
            run={roster.run}
            onRecheck={roster.recheck}
            onOpenSettings={() => router.push('/settings')}
          />
          <Text style={styles.bannerBody}>{t.roster.profileErrorBody}</Text>
        </View>
      ) : !contactDiagnostic && showsConnectionBanner(bannerInput) ? (
        <ConnectivityBanner
          diagnostic={roster.diagnostic}
          busy={roster.connectivityBusy}
          run={roster.run}
          onRecheck={roster.recheck}
          onOpenSettings={() => router.push('/settings')}
        />
      ) : null}

      {/* The :9222 surface has no /api/profiles at all — say so, because that is exactly the state a
          0.4.0 upgrade lands in when its stored credential is the old key. */}
      {!roster.fromServer && !roster.contactError && roster.configured ? (
        <Text style={styles.help}>{t.roster.surfaceNoProfiles}</Text>
      ) : null}

      {roster.query.trim() ? (
        <Text style={styles.help}>
          {roster.matches ? t.roster.searchResults(roster.matches) : t.roster.searchEmpty}
          {roster.searching ? ` · ${t.loading}` : ''}
        </Text>
      ) : null}
    </View>
  );

  if (!roster.ready) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.help}>{t.loading}</Text>
      </View>
    );
  }

  if (!roster.configured) {
    return (
      <View style={[styles.screen, screenInsets(insets)]}>
        {header}
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>{t.roster.notConfiguredTitle}</Text>
          <Text style={styles.emptyBody}>{t.roster.notConfiguredBody}</Text>
          <Pressable onPress={() => router.push('/connect')} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
            <Text style={styles.primaryText}>{t.connect.open}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const profileMenu = menu.kind === 'profile' ? menu : null;
  const sessionMenu = menu.kind === 'session' ? menu : null;
  const sectionMenu = menu.kind === 'section' ? menu : null;
  /** 0.9.0 C — the heading's own menu, and the groups of the session the menu is about. */
  const sessionGroupMenu = menu.kind === 'session-group' ? menu : null;

  if (isSplitWidth(windowWidth)) return <Redirect href="/split" />;

  return (
    <View style={[styles.screen, screenInsets(insets)]}>
      <FlatList
        data={roster.listRows}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={header}
        renderItem={renderItem}
        extraData={language}
        removeClippedSubviews
        initialNumToRender={14}
        windowSize={9}
        // Scrolling the list closes the open row (0.8.0 E), so a half-open row can never be scrolled
        // past while its buttons stay live.
        onScrollBeginDrag={() => setSwipe(CLOSED_SWIPE)}
        refreshControl={
          <RefreshControl refreshing={roster.refreshing} onRefresh={() => void roster.refresh()} tintColor={colors.muted} />
        }
        ListEmptyComponent={
          roster.loading ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.help}>{t.loading}</Text>
            </View>
          ) : roster.feedError ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{roster.feedError.message}</Text>
              {roster.feedError.technical ? <Text style={styles.errorDetail}>{roster.feedError.technical}</Text> : null}
              <Pressable onPress={() => void roster.refresh()} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
                <Text style={styles.primaryText}>{t.retry}</Text>
              </Pressable>
            </View>
          ) : roster.typesAllOff ? (
            /* 0.8.0 D: BOTH checkboxes off is a legal state, and this is the state that explains
               itself — "No session types are selected", plus the way out. Never a blank screen. */
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>{t.roster.types.noneTitle}</Text>
              <Text style={styles.emptyBody}>{t.roster.types.noneBody}</Text>
              <Pressable
                onPress={() => router.push('/settings')}
                accessibilityRole="button"
                accessibilityLabel={t.roster.types.noneAction}
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
              >
                <Text style={styles.primaryText}>{t.roster.types.noneAction}</Text>
              </Pressable>
            </View>
          ) : !roster.filtersDefault && !roster.query.trim() ? (
            /* 0.17.0 — filters emptied the list. A blank screen here would read as "this box has no
               profiles"; this state says what happened and offers the way back in one tap. */
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>{t.roster.filters.emptyTitle}</Text>
              <Text style={styles.emptyBody}>{t.roster.filters.emptyBody}</Text>
              <Pressable
                onPress={() => roster.filterActions.clear()}
                accessibilityRole="button"
                accessibilityLabel={t.roster.filters.clear}
                style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
              >
                <Text style={styles.primaryText}>{t.roster.filters.clear}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.centered}>
              <Text style={styles.emptyTitle}>{roster.query.trim() ? t.roster.searchEmpty : t.roster.emptyTitle}</Text>
              <Text style={styles.emptyBody}>{t.roster.emptyBody}</Text>
            </View>
          )
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {/* 0.8.0 D: the runs are still there, they are just not drawn — say so, with the way to
                turn them on. Silence here would read as "this box has no scheduled work". */}
            {/* 0.9.0 F (item 3) — "Remove the text at the end '51 automatic...'".
                REMOVED: `automaticCount(n) · automaticHelp`. KEPT: the `hidden(n)` line below, which is
                0.8.0 D's honesty disclosure and is NOT the line quoted — it is the difference between a
                filtered list and a lying one (goal §5). `t.roster.automaticCount`/`automaticHelp` stay in
                the string table, unused, because deleting a string is not the same as removing a line. */}
            {roster.model.automaticHidden ? (
              <Text style={styles.help}>{t.roster.types.hidden(roster.model.automaticHidden)}</Text>
            ) : null}
            {roster.notice ? <Text style={styles.notice}>{roster.notice}</Text> : null}
          </View>
        }
      />

      {/* ── 0.9.0 E: the selection bar. It replaces nothing — it appears under the header while the
             MODE is on, and every verb acts on the whole tick set. `Emptying the set leaves the mode`
             is structural (`pruneSelection`/`toggleKey`), so this bar cannot render "0 selected". */}
      {selection.active ? (
        <View style={styles.selectBar}>
          <Text style={styles.selectCount}>{t.roster.selection.count(ticked)}</Text>
          <View style={styles.selectVerbs}>
            {barVerbs().map((verb) => {
              const busyCount = ticked;
              const off = verb.disabled || ((verb.key === 'archive' || verb.key === 'delete' || verb.key === 'clear' || verb.key === 'apropos' || verb.key === 'close') && busyCount === 0);
              const label =
                verb.key === 'delete' && batchArmed && busyCount > 1
                  ? `${t.roster.selection.delete} ${busyCount}?`
                  : t.roster.selection[verb.labelKey as 'selectAll' | 'clear' | 'close' | 'archive' | 'delete' | 'done' | 'apropos'];
              return (
                <Pressable
                  key={verb.key}
                  disabled={off}
                  onPress={() => {
                    if (verb.key === 'selectAll') setSelection(selectAll(visibleKeys));
                    else if (verb.key === 'clear') {
                      setSelection(clearSelection());
                      setBatchArmed(false);
                    } else if (verb.key === 'done') {
                      setSelection(clearSelection());
                      setBatchArmed(false);
                    } else if (verb.key === 'archive') void runBatch('archive');
                    else if (verb.key === 'delete') {
                      // The load-bearing two-step: arm first, then the confirm carries the COUNT.
                      if (!batchArmed) setBatchArmed(true);
                      else {
                        Alert.alert(
                          t.roster.selection.delete,
                          t.roster.selection.deleteConfirm(busyCount),
                          [
                            { text: t.roster.menu.cancel, style: 'cancel', onPress: () => setBatchArmed(false) },
                            { text: t.roster.selection.delete, style: 'destructive', onPress: () => void runBatch('delete') },
                          ],
                        );
                      }
                    } else roster.say(verb.reason ?? '');
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: off }}
                  accessibilityLabel={verb.reason ? `${label} — ${verb.reason}` : label}
                  style={({ pressed }) => [styles.selectButton, off && styles.selectButtonOff, pressed && styles.pressed]}
                >
                  <Ionicons
                    name={verb.icon as never}
                    size={14}
                    color={verb.key === 'delete' ? colors.red : off ? colors.faint : colors.text}
                  />
                  <Text style={[styles.selectButtonText, verb.key === 'delete' && styles.selectDanger]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* ── the "+" (0.7.0): New group · New profile · New session ─────────────── */}
      <ActionSheet
        visible={plusOpen}
        title={t.plus.title}
        entries={plusMenuEntries({ surface: settings.surface, refusal: roster.profileRefusal })}
        labelOf={menuLabel}
        onClose={() => setPlusOpen(false)}
        onPick={(key: string) => {
          setPlusOpen(false);
          if (key === 'new-group') {
            askFor('group', '');
          } else if (key === 'new-profile') {
            // A disabled entry still has to explain itself if it is picked anyway.
            const entry = plusMenuEntries({ surface: settings.surface, refusal: roster.profileRefusal }).find(
              (item) => item.key === 'new-profile',
            );
            if (entry?.disabled) {
              roster.say(entry.reason ?? '');
              return;
            }
            askFor('new-profile', '');
          } else if (key === 'new-session') {
            setProfilePickOpen(true);
          }
        }}
      />

      {/* ── New session: a session needs an owner, so pick one first ────────────── */}
      <ActionSheet
        visible={profilePickOpen}
        title={t.plus.pickProfile}
        entries={profilePickerEntries(roster.contacts)}
        labelOf={(key: string) => key}
        onClose={() => setProfilePickOpen(false)}
        onPick={(key: string) => {
          setProfilePickOpen(false);
          const name = profileFromPickerKey(key);
          if (!name) return;
          /* 0.20.1 — NO NAME PROMPT. A new session is created the instant an owner is chosen and
           * opens straight away; the name is a rename, which is already one long-press away on the
           * row. Asking for a title before the thing exists makes the common case (start talking
           * now, name it once you know what it is) the slow one. An empty title is the gateway's
           * own "untitled" state: the backend omits `title` entirely when the string is blank. */
          void roster.createSession(name, '');
        }}
      />

      {/* ── the profile menu ─────────────────────────────────────────────────── */}
      <ActionSheet
        visible={Boolean(profileMenu)}
        title={profileMenu?.label ?? ''}
        entries={
          profileMenu
            ? profileMenuEntries({
                label: profileMenu.label,
                hidden: roster.prefs.hidden.includes(profileMenu.name),
                canRename: true,
                canArchiveAll: true,
                sections: roster.sections.sections,
                currentSectionId: roster.sections.members[profileMenu.name] ?? '',
                hasSessions: Boolean(roster.model.rows.find((row) => row.name === profileMenu.name)?.sessions.length),
                // `manual` (the user's own order) ticks NONE of the three modes, which is the truth.
                sortMode: roster.sections.sort.all ?? 'activity',
              })
            : []
        }
        labelOf={menuLabel}
        onClose={closeMenu}
        onPick={(key: string) => {
          const target = profileMenu;
          if (!target) return;
          switch (key) {
            case 'new-session':
              closeMenu();
              void roster.createSession(target.name, '');
              break;
            case 'rename':
              closeMenu();
              pendingProfile.current = target.name;
              askFor('profile-label', target.label);
              break;
            case 'colour':
              setFiling(null);
              setColourFor({ kind: 'profile', profile: target.name });
              break;
            case 'group':
              setColourFor(null);
              setFiling({ profile: target.name, label: target.label });
              break;
            case 'sort':
              closeMenu();
              setSortSheetOpen(true);
              break;
            case 'copy-id':
              void Clipboard.setStringAsync(target.name);
              closeMenu();
              break;
            case 'hide':
              roster.hide(target.name);
              closeMenu();
              break;
            case 'open-newest': {
              const first = roster.model.rows.find((row) => row.name === target.name)?.sessions[0];
              if (first) roster.openSession(target.name, first.sessionId, first.snippet);
              closeMenu();
              break;
            }
            case 'sort-activity':
            case 'sort-name':
            case 'sort-sessions': {
              const mode: SortMode = key === 'sort-name' ? 'name' : key === 'sort-sessions' ? 'sessions' : 'activity';
              roster.sectionActions.setSort('all', mode);
              closeMenu();
              break;
            }
            case 'archive-all':
              Alert.alert(t.roster.menu.archiveAll, t.roster.menu.archiveAllConfirm(target.label), [
                { text: t.roster.menu.cancel, style: 'cancel' },
                { text: t.roster.menu.archiveAll, onPress: () => void roster.archiveAll(target.name) },
              ]);
              closeMenu();
              break;
            default:
              closeMenu();
          }
        }}
      >
        {colourFor && colourFor.kind === 'profile' ? (
          <SwatchPicker
            value={roster.prefs.colours.profiles[colourFor.profile] ?? null}
            onPick={(colour) => {
              roster.setColour(colourFor.profile, colour);
              closeMenu();
            }}
          />
        ) : null}
        {filing ? (
          <View>
            <Text style={styles.sheetSection}>{t.roster.groups.help}</Text>
            <Pressable
              onPress={() => {
                roster.fileInto([filing.profile], null);
                closeMenu();
              }}
              style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed]}
            >
              <Ionicons name="ban-outline" size={18} color={colors.text} />
              <Text style={styles.sheetLabel}>{t.roster.groups.ungrouped}</Text>
            </Pressable>
            {roster.sections.sections.map((section) => (
              <Pressable
                key={section.id}
                onPress={() => {
                  roster.fileInto([filing.profile], section.id);
                  closeMenu();
                }}
                style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed]}
              >
                <Ionicons name="folder-outline" size={18} color={colors.text} />
                <Text style={styles.sheetLabel}>{t.roster.groups.assignment(section.name)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </ActionSheet>

      {/* ── the session menu ─────────────────────────────────────────────────── */}
      <ActionSheet
        visible={Boolean(sessionMenu)}
        title={sessionMenu?.title ?? ''}
        entries={
          sessionMenu
            ? sessionMenuEntries({
                title: sessionMenu.title,
                colour: null,
                // 0.17.0 — the picker TICKS the group the session is actually in. `null` = ungrouped.
                currentGroupId: roster.sessionGroups[sessionMenu.profile]?.members?.[sessionMenu.id] ?? null,
                hidden: roster.isSessionHidden(sessionMenu.profile, sessionMenu.id),
                groups: roster.sessionGroups[sessionMenu.profile]?.groups ?? [],
                // 0.17.0 — the SESSION sort for this session's profile (`session-sort-v1`), ticked.
                sortMode: roster.sessionSortActions.modeFor(sessionMenu.profile),
                // 0.27.0 F1 — Focus membership through the row's WHOLE identity set (lineage).
                focused: Boolean(
                  focusEntryFor(focus.entries, sessionMenu.profile, {
                    id: sessionMenu.id,
                    identities: sessionMenu.identities ?? [],
                  }),
                ),
              })
            : []
        }
        labelOf={menuLabel}
        onClose={closeMenu}
        onPick={(key: string) => {
          const target = sessionMenu;
          if (!target) return;
          /**
           * 0.17.0 — the two parametrised picks, resolved BEFORE the switch: `move-group:<id>` (and
           * the bare `move-group:` = Ungrouped) and `ssort-<mode>`. The old call site matched a bare
           * `case 'move-group'` that a suffixed key can never hit, then split the SESSION id on `:` —
           * the verb drew and did nothing. `groupPickId` is the single parser, and it is tested.
           */
          const groupId = groupPickId(key);
          if (groupId !== undefined) {
            roster.sessionGroupActions.file(target.profile, [target.id], groupId);
            if (groupId === null) roster.say(t.roster.sessionGroups.ungrouped);
            closeMenu();
            return;
          }
          const sessionMode = sessionSortFromKey(key);
          if (sessionMode) {
            roster.sessionSortActions.set(target.profile, sessionMode);
            closeMenu();
            return;
          }
          switch (key) {
            case 'open':
              roster.openSession(target.profile, target.id, target.title);
              closeMenu();
              break;
            case 'rename':
              closeMenu();
              pendingSession.current = { profile: target.profile, id: target.id };
              askFor('session-title', target.title);
              break;
            case 'colour':
              setColourFor({ kind: 'session', profile: target.profile, sessionId: target.id });
              break;
            // ── 0.9.0 D: `Session ▸` — the verbs that act on this transcript ──
            case 'open-here':
              roster.openSession(target.profile, target.id, target.title);
              closeMenu();
              break;
            case 'mark-unread':
              void roster.markUnread(target.profile, target.id);
              closeMenu();
              break;
            case 'branch':
              void roster.branchSession(target.profile, target.id);
              closeMenu();
              break;
            case 'hide-session':
              void roster.setHidden(target.profile, target.id, !roster.isSessionHidden(target.profile, target.id));
              closeMenu();
              break;
            // 0.27.0 F1 — Focus mode's one toggle (Add to / Remove from). Targets carry the stored
            // id first, then every lineage id the row answers to.
            case 'toggle-focus': {
              const ids = [target.id, ...(target.identities ?? [])];
              focus.toggle({ profile: target.profile, ids });
              closeMenu();
              break;
            }
            // ── 0.9.0 E: the held row ticks IMMEDIATELY and the mode opens with the menu ──
            case 'select':
              closeMenu();
              beginSelectionOn(target.profile, target.id);
              break;
            // ── 0.9.0 C: filing, and only filing. Every verb is one write through
            //    `sessionGroupActions`, which pushes the shared document like any other pref. ──
            case 'new-session-group':
              roster.sessionGroupActions.create(target.profile);
              closeMenu();
              break;
            case 'file-into-group':
              setFilingSession({ profile: target.profile, id: target.id, title: target.title });
              break;
            // `move-group:*` is handled above, before the switch — a parametrised key never matches a
            // bare case, which is how this verb used to draw and do nothing.
            case 'remove-from-group':
              roster.sessionGroupActions.file(target.profile, [target.id], null);
              closeMenu();
              break;
            // 0.17.0 — the same sheet the header glyph opens.
            case 'filters':
              closeMenu();
              setFiltersOpen(true);
              break;
            /**
             * 0.22.0 — `Apropos ▸ From this session`: the SAME action the thread's ◆ runs
             * (`startAproposChild` + the preamble store + the entry-wise link write), opened from a
             * held session row. The menu closes first so the sheet is never under the new screen.
             */
            case 'apropos-session': {
              const parent = target;
              closeMenu();
              void roster.aproposSession(parent.profile, parent.id, parent.title);
              break;
            }
            case 'archive':
              void roster.archiveSession(target.profile, target.id);
              closeMenu();
              break;
            case 'copy-id':
              void Clipboard.setStringAsync(target.id);
              closeMenu();
              break;
            case 'delete':
              Alert.alert(t.roster.menu.deleteSession, t.roster.menu.deleteSessionConfirm(target.title), [
                { text: t.roster.menu.cancel, style: 'cancel' },
                {
                  text: t.roster.menu.deleteSession,
                  style: 'destructive',
                  onPress: () => void roster.deleteSession(target.profile, target.id),
                },
              ]);
              closeMenu();
              break;
            default:
              closeMenu();
          }
        }}
      >
        {/* The group picker: the same sheet's own child, exactly like the swatch palette beside it. */}
        {filingSession ? (
          <View>
            <Text style={styles.sheetSection}>{t.roster.sessionGroups.fileInto}</Text>
            <Pressable
              onPress={() => {
                roster.sessionGroupActions.file(filingSession.profile, [filingSession.id], null);
                roster.say(t.roster.sessionGroups.ungrouped);
                closeMenu();
              }}
              style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed]}
            >
              <Ionicons name="ban-outline" size={18} color={colors.text} />
              <Text style={styles.sheetLabel}>{t.roster.sessionGroups.none}</Text>
            </Pressable>
            {(roster.sessionGroups[filingSession.profile]?.groups ?? []).map((entry) => (
              <Pressable
                key={entry.id}
                onPress={() => {
                  roster.sessionGroupActions.file(filingSession.profile, [filingSession.id], entry.id);
                  roster.say(t.roster.sessionGroups.filed(entry.name));
                  closeMenu();
                }}
                style={({ pressed }) => [styles.sheetRow, pressed && styles.rowPressed]}
              >
                <Ionicons name="folder-outline" size={18} color={colors.text} />
                <Text style={styles.sheetLabel}>{entry.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {colourFor && colourFor.kind === 'session' ? (
          <SwatchPicker
            value={roster.prefs.colours.sessions[colourFor.profile]?.[colourFor.sessionId ?? ''] ?? null}
            onPick={(colour) => {
              roster.setColour(colourFor.profile, colour, colourFor.sessionId);
              closeMenu();
            }}
          />
        ) : null}
      </ActionSheet>

      {/* ── the group menu — deleting a group never touches a session ─────────── */}
      <ActionSheet
        visible={Boolean(sectionMenu)}
        title={sectionMenu?.name ?? ''}
        entries={sectionMenu ? sectionMenuEntries() : []}
        labelOf={menuLabel}
        onClose={closeMenu}
        onPick={(key: string) => {
          const target = sectionMenu;
          if (!target) return;
          if (key === 'rename-section') {
            closeMenu();
            pendingSection.current = target.id;
            askFor('group-rename', target.name);
          } else if (key === 'delete-section') {
            Alert.alert(t.roster.groups.delete, t.roster.groups.deleteConfirm(target.name), [
              { text: t.roster.menu.cancel, style: 'cancel' },
              {
                text: t.roster.groups.delete,
                style: 'destructive',
                onPress: () => roster.sectionActions.remove(target.id),
              },
            ]);
            closeMenu();
          } else {
            closeMenu();
          }
        }}
      />

      <ActionSheet
        visible={sortSheetOpen}
        title={t.roster.menu.sort}
        entries={sortEntries(roster.sections.sort.all ?? 'activity')}
        labelOf={menuLabel}
        onClose={() => setSortSheetOpen(false)}
        onPick={(key: string) => {
          const mode: SortMode = key === 'sort-name' ? 'name' : key === 'sort-sessions' ? 'sessions' : 'activity';
          roster.sectionActions.setSort('all', mode);
          setSortSheetOpen(false);
        }}
      />

      {/* ── 0.17.0: the filter sheet. ONE sheet, two doors: the header glyph and a session's menu. ── */}
      <FilterSheet
        visible={filtersOpen}
        filters={roster.filters}
        profiles={roster.contacts.map((contact) => ({ name: contact.name, label: contact.label }))}
        activeCount={roster.filtersActive}
        onChange={(patch) => roster.filterActions.set(patch)}
        onToggleProfile={(name) => roster.filterActions.toggleProfile(name)}
        onClear={() => roster.filterActions.clear()}
        onClose={() => setFiltersOpen(false)}
      />

      {/* ── 0.9.0 C: the SESSION group heading's menu — deleting it never deletes a session ───── */}
      <ActionSheet
        visible={Boolean(sessionGroupMenu)}
        title={sessionGroupMenu?.name ?? ''}
        entries={sessionGroupMenu ? sessionGroupMenuEntries() : []}
        labelOf={menuLabel}
        onClose={closeMenu}
        onPick={(key: string) => {
          const target = sessionGroupMenu;
          if (!target) return;
          if (key === 'rename-session-group') {
            closeMenu();
            pendingSessionGroup.current = { profile: target.profile, id: target.id };
            askFor('session-group-rename', target.name);
            return;
          }
          if (key === 'delete-session-group') {
            Alert.alert(t.roster.sessionGroups.delete, t.roster.sessionGroups.deleteConfirm(target.name), [
              { text: t.roster.menu.cancel, style: 'cancel' },
              {
                text: t.roster.sessionGroups.delete,
                style: 'destructive',
                onPress: () => roster.sessionGroupActions.remove(target.profile, target.id),
              },
            ]);
            closeMenu();
            return;
          }
          closeMenu();
        }}
      />

      <PromptSheet
        visible={prompt !== 'none'}
        title={promptTitle(prompt)}
        placeholder={
          prompt === 'session-group-rename'
            ? t.roster.sessionGroups.namePlaceholder
            : prompt === 'group' || prompt === 'group-rename'
              ? t.roster.groups.namePlaceholder
            : prompt === 'new-profile'
              ? t.plus.profileNamePlaceholder
              : t.roster.newSessionPlaceholder
        }
        value={promptValue}
        onChangeText={setPromptValue}
        submitLabel={
          prompt === 'group'
            ? t.roster.groups.create
            : prompt === 'new-profile'
              ? t.plus.create
              : t.roster.menu.rename
        }
        onClose={() => {
          setPrompt('none');
          pendingSection.current = null;
        }}
        onSubmit={() => {
          const value = promptValue.trim();
          if (prompt === 'group') {
            if (value) roster.sectionActions.create(value);
          } else if (prompt === 'group-rename' && pendingSection.current) {
            if (value) roster.sectionActions.rename(pendingSection.current, value);
          } else if (prompt === 'profile-label' && pendingProfile.current) {
            roster.label(pendingProfile.current, value || null);
          } else if (prompt === 'session-title' && pendingSession.current) {
            if (value) void roster.renameSession(pendingSession.current.profile, pendingSession.current.id, value);
          } else if (prompt === 'new-profile') {
            void roster.createProfile(value);
          } else if (prompt === 'session-group-rename' && pendingSessionGroup.current) {
            if (value) {
              roster.sessionGroupActions.rename(pendingSessionGroup.current.profile, pendingSessionGroup.current.id, value);
            }
          }
          setPrompt('none');
          pendingSection.current = null;
          pendingSessionGroup.current = null;
        }}
      />

      {/* 0.16.0 W3 — the Activity sheet. One `subagent.list` per RUNNING session per tick, and the
          tick is scheduled through `nextTick(backend.connected)` — a closed socket schedules nothing. */}
      <ActivitySheet
        visible={activityOpen}
        backend={backend}
        sessions={roster.allSessions}
        onClose={() => setActivityOpen(false)}
        onOpen={(sessionId, profile) => {
          setActivityOpen(false);
          roster.openSession(profile || 'default', sessionId);
        }}
      />
    </View>
  );
}

function promptTitle(mode: PromptMode): string {
  if (mode === 'session-group-rename') return t.roster.sessionGroups.rename;
  if (mode === 'group') return t.roster.groups.new;
  if (mode === 'new-profile') return t.plus.newProfile;
  if (mode === 'group-rename') return t.roster.groups.rename;
  if (mode === 'profile-label') return `${t.roster.menu.rename} · ${t.roster.menu.localOnly}`;
  if (mode === 'session-title') return t.roster.menu.renamePrompt;
  return t.roster.menu.newSession;
}

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  centered: { alignItems: 'center', gap: space.sm, padding: space.xl },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  // 0.26.1 — the title is gone; the spacer holds its flex so the controls stay right-aligned.
  headerSpacer: { flex: 1 },
  /**
   * 0.9.0 F (item 9) — "Make the + and settings buttons bigger, but with a transparent background."
   * The size comes from `headerMetrics()` (ONE constant, superseded 1.1 → 1.25); the background is
   * GONE — 0.8.0's `backgroundColor: colors.panelAlt` was the thing to remove, so the glyphs now sit
   * on the screen. `backgroundColor: 'transparent'` is explicit rather than an omitted key, so the
   * pressable's own press state cannot fall back to a default fill.
   */
  headerIcon: {
    width: 38,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerWrap: { gap: 2, paddingBottom: space.sm },
  /** 0.17.0 — the count on the filters glyph. Absolute inside the icon's own box, so the header's
   *  three other glyphs keep their alignment whatever the number is. */
  filterBadge: {
    position: 'absolute',
    top: 1,
    right: 1,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 8,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBadgeText: { color: colors.accentText, fontSize: scalePx(scale, 10), fontWeight: '700' },
  bannerBody: { color: colors.faint, fontSize: scalePx(scale, font.small), paddingHorizontal: space.md },
  help: { color: colors.faint, fontSize: scalePx(scale, font.small), paddingHorizontal: space.md, paddingBottom: space.xs },
  emptyGroup: { paddingHorizontal: space.md, paddingBottom: space.md },
  emptyGroupText: { color: colors.faint, fontSize: scalePx(scale, font.small), fontStyle: 'italic' },
  footer: { padding: space.md, gap: space.sm },
  notice: { color: colors.green, fontSize: scalePx(scale, font.small) },
  errorCard: {
    margin: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.red,
    backgroundColor: '#2a1416',
    gap: space.sm,
  },
  errorText: { color: '#ffd7d3', fontSize: scalePx(scale, font.body), fontWeight: '600' },
  errorDetail: { color: '#f0a8a2', fontSize: scalePx(scale, font.small) },
  emptyTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '700' },
  emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.body), textAlign: 'center' },
  primary: {
    height: 40,
    minWidth: 120,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: colors.accentText, fontWeight: '700', fontSize: scalePx(scale, font.body) },
  sheetSection: { color: colors.faint, fontSize: scalePx(scale, font.small), paddingVertical: space.sm },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderRadius: radius.sm },
  sheetLabel: { color: colors.text, fontSize: scalePx(scale, font.body), flex: 1 },
  rowPressed: { backgroundColor: colors.panelAlt },
  // ── 0.9.0 E: the selection bar ──
  selectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.panel,
  },
  selectCount: { color: colors.muted, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  selectVerbs: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 },
  selectButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.sm },
  selectButtonOff: { opacity: 0.6 },
  selectButtonText: { color: colors.text, fontSize: scalePx(scale, 12), fontWeight: '600' },
  selectDanger: { color: colors.red },
  pressed: { opacity: 0.8 },
});
