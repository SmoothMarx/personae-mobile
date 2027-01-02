/**
 * Thread — history, the composer, a live turn, and *real* details (F3), under the session's name
 * (F4).
 *
 * What changed for 0.4.0:
 *
 *  * **F3** — "Ver detalhes" used to toggle a boolean that only changed the label
 *    (`app/thread/[id].tsx:175-184` in 0.3.0): there was no expanded body, `showTools` was ONE
 *    global boolean, and reasoning was dropped before rendering. Now every run of tool/reasoning
 *    rows is its own item with real payloads, the expansion state is a `Set` keyed by item key, a
 *    tool result is joined to its call by `tool_call_id`, hidden scaffolding never renders, and
 *    reasoning gets its own "Pensamento" block. Tool activity *during* a turn arrives on the WS
 *    event channel and is shown as it happens.
 *  * **F4** — the title comes from the route param first (instant paint, no blank bar) and then
 *    from the session row once loaded, which is also how a rename lands while the screen is open.
 *    A raw id is only ever shown when no title exists anywhere.
 *  * **F2** — the composer's buttons are Ionicons with PT-PT accessibility labels.
 */

import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';

import type { HermesMessage } from '../api/client';
// 0.13.0 W3 — the draft registry: the screen CONSULTS it on a 404 and CLEARS it on the first
// successful read or submit. The mark is written by the mint, in `src/api/backend.ts`.
import { clearDraftSession, isDraftSession, type LiveTool } from '../api/backend';
// 0.18.0 — the composer's draft, persisted on this device and merged with the desk's (`src/drafts.ts`).
import { draftStore } from '../drafts';
import { ApiError, normalizeError } from '../api/errors';
import type { StreamHandle } from '../api/transport';
import { formatTime } from '../format';
import { t, useLanguage } from '../i18n';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACH_ROWS,
  attachLabelKey,
  base64Of,
  fileCardLine,
  humanSize,
  liveLabelFor,
  stage,
  unstage,
  wireTextFor,
  type StagedAttachment,
} from '../logic/attachments';
import { filterPalette, paletteFromCatalog, isStaleAnswer, slashQueryOf, spliceCompletion, type PaletteRow, type SlashItem } from '../logic/slash';
// 0.12.0 — the message-body renderer. Imported here rather than beside the roster components because
// it is the thread's own body painter, and it renders the FOUR text sites below and nothing else.
import { MessageBody } from '../MessageBody';
import { useAudioPlayer, useAudioPlayerStatus, useAudioRecorder } from 'expo-audio';
import { AudioModule, RecordingPresets } from 'expo-audio';
import { ActionSheet } from '../roster/components';
// 0.16.0 W1 — the server→client request card, and its store binding.
import { RequestCard } from '../RequestCard';
import { usePendingRequest } from '../usePendingRequest';
import { cancelAllResult, type PendingRequest } from '../logic/requests';
// 0.16.0 W4 — the session sheet the title opens (0.21.0: sections, rename first).
import { ModelSheet } from '../ModelSheet';
// 0.21.0 T3 — the ◆ action: create the child and hold the reference (the seam cannot submit).
import { startAproposChild } from '../apropos';
// 0.22.0 — the ◆ also RECORDS the link, entry-wise, so the child carries its ↳ on the desktop.
import { createAproposLinkSink } from '../aproposLink';
// 0.21.2 — the reference rides the WIRE, never the composer: empty field on open, appended on send.
import { seedAproposPreamble, takeAproposPreamble } from '../aproposSeed';
// 0.22.0 — the empty thread's hero: the same avatar cache and the same local label the roster paints.
import { Avatar, useAvatars } from '../Avatar';
import { labelFor, loadRosterPrefs } from '../rosterPrefs';
import { useActiveUrl } from '../ConnectivityContext';
// 0.22.0 T3 — the own-bubble long-press menu: the desktop's three verbs, as data.
import { clipboardTextFor, messagePreviewFor, messageSheetFor } from '../logic/messageActions';
// 0.22.0 T1 — WHEN the hero is drawn, as a pure rule (a JSX ternary is not testable off-device).
import { showsHero } from '../logic/threadHero';

import { subtitleOf } from '../logic/models';
// 0.16.0 W5 — the live-run notification (progress line + Stop; NO inline approvals).
import { dismissProgress, presentProgress } from '../notifications';
import { doingFromTool } from '../logic/notificationProgress';
import {
  IDLE_RECORDING,
  VOICE_MIME,
  beginRecording,
  elapsedMs,
  formatDuration,
  isVoiceNote,
  releaseRecording,
  runVoiceStage,
  shouldResetStuckVoice,
  slideLabel,
  updateSlide,
  voiceWatchdogDelayMs,
  voiceAttachment,
  voiceFailureDetail,
  voiceFailureLine,
  voiceNoteOf,
  voiceStageFailure,
  voiceStageOf,
  type VoiceRecording,
  type VoiceStage,
} from '../logic/voice';
import { log } from '../logging';
import { buildItems, type ThreadItem } from '../logic/thread';
import { foldTurnWork, toolRunSummary, workTitle, type ThreadDisplayItem } from '../logic/turnFold';
import { horizontalInset } from '../insets';
import { threadTitle } from '../logic/roster';
import { distanceFromEnd, isPinned, scrollAnimationFor, scrollIntentFor, shouldScrollOnFirstPaint, showsScrollButton } from '../logic/scrollPin';
import { armCtrlEnter } from '../logic/keyCommands';
// 0.19.0 T2 — what is folded by default, and the one line a folded row says.
import { isExpanded, summaryFor } from '../logic/threadCollapse';
import { useBackend } from '../useBackend';
import { useSettings, useTextScale } from '../SettingsContext';
import { colors, font, radius, space } from '../theme';
import { scalePx, type TextScaleStep } from '../textScale';

type Live = { user: string | null; text: string } | null;

/**
 * 0.13.0 W1 — the outcome of ONE `submitTurn`, as data.
 *
 * `reason` is exactly the sentence the failure produced (`normalizeError(error).message`), or `null`
 * when nothing failed. The caller renders it; the generic turn-not-started sentence survives ONLY as
 * the fallback for an EMPTY reason — it is never passed in place of a reason the function knows.
 */
type TurnResult = { ok: boolean; reason: string | null };

/**
 * 0.11.0 R5 — how long typing pauses before the completer is asked. The menu must never hold, block or
 * slow typing, so a request is never fired per keystroke.
 */
const SLASH_DEBOUNCE_MS = 140;

/**
 * 0.19.0 T2 — the live tail's expansion keys.
 *
 * The streaming blocks are not `ThreadItem`s (they are the footer, built from `liveReasoning` /
 * `liveTools`), so they carry a FIXED key of their own. Fixed, not derived, because the block must stay
 * folded across every delta: a key built from the text or the delta count would look like a new item on
 * every frame and snap shut under the reader's finger.
 */
const LIVE_REASONING_KEY = 'live-reasoning';
const LIVE_TOOLS_KEY = 'live-tools';
/** 0.45.0 — the live turn's ONE work bubble (thinking + every tool call), collapsed by default. */
const LIVE_WORK_KEY = 'live-work';

/**
 * 0.22.0 T1 — the empty thread's hero face.
 *
 * One number, scaled by nothing else: the avatar is a fixed-shape circle (the roster's own is 62 dp), and
 * the hero is the one place a face is the subject rather than a row's marker. It is drawn through the
 * SAME cache at that cache's own fetch size, so this adds no second download per profile.
 */
const HERO_AVATAR_SIZE = 96;

/** One row of the `/` menu, as the screen holds it: what to show, and the group it belongs to. */
type SlashRow = { item: SlashItem; group: string };

/**
 * 0.9.0 H — an inbound voice note: a play button, the duration when the wire carries one, and a
 * progress-ish label. Playback goes through `expo-audio` and the media route the desktop already
 * uses as its player source (`GET /api/files/stream`, inline disposition, HTTP Range).
 */
function VoiceBubble(props: { source: string; label: string }) {
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const player = useAudioPlayer({ uri: props.source });
  const status = useAudioPlayerStatus(player);
  const playing = Boolean(status?.playing);
  return (
    <Pressable
      onPress={() => {
        if (playing) player.pause();
        else player.play();
      }}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      style={({ pressed }) => [styles.voiceBubble, pressed && styles.pressed]}
    >
      <Ionicons name={playing ? 'pause' : 'play'} size={18} color={colors.accentText} />
      <View style={styles.voiceTrack}>
        <View style={[styles.voiceProgress, { width: `${Math.min(100, Math.round((status?.currentTime ? status.currentTime / Math.max(1, status.duration || 1) : 0) * 100))}%` }]} />
      </View>
      <Text style={styles.voiceTime}>{props.label}</Text>
    </Pressable>
  );
}

/** Props for an embedded pane (the iPad split). Absent on the route, which reads its params. */
export type ThreadScreenProps = {
  sessionId?: string;
  profile?: string;
  title?: string;
  /** No stack screen and no native header: the pane draws its own title bar. */
  embedded?: boolean;
  /** Where an Apropos child opens. A route pushes it; the split selects it in the pane. */
  onOpenSession?: (target: { id: string; profile?: string; title?: string }) => void;
};

export default function ThreadScreen(props: ThreadScreenProps = {}) {
  const embedded = Boolean(props.embedded);
  const scale = useTextScale();
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const params = useLocalSearchParams<{ id: string; profile?: string; title?: string }>();
  const router = useRouter();

  const sessionId = String(props.sessionId ?? params.id ?? '');
  const profile = String(props.profile ?? params.profile ?? '');
  const paramTitle = String(props.title ?? params.title ?? '');
  const { backend, ready } = useBackend();
  /**
   * 0.11.0 R3 — the mic's mode is READ FROM SETTINGS here, so this screen re-renders when the choice
   * changes. A setting that needs an app restart is not a setting.
   */
  const { settings } = useSettings();
  const micMode = settings.micMode;
  /** The latest draft, readable from a selection event (which fires with the NEW text's selection). */
  const draftRef = useRef('');
  /** 0.11.0 R7 — `true` while a turn this screen started is still running. Used to tell a truncated
   *  turn (socket gone) from a socket that closed after the work was already done. */
  const inFlight = useRef(false);

  const [messages, setMessages] = useState<HermesMessage[]>([]);
  // Re-render (and refresh the list cells) when the interface language changes.
  const language = useLanguage();

  /**
   * 0.11.0 R2 — a paperclip row's LABEL, resolved from the row.
   *
   * `app/thread/[id].tsx` used to resolve a label through a ternary chain whose final `else` was
   * `document`, so every row added without extending that chain would be labelled "Send a file" — the
   * trap this map removes by construction. An unknown key shows the key itself rather than the WRONG
   * words. Rebuilt on the language: `t` is a live view, and a cached string would freeze one language.
   */
  const attachLabels = useMemo<Record<string, string>>(
    () => ({
      camera: t.thread.attach.camera,
      photo: t.thread.attach.photo,
      document: t.thread.attach.document,
      clipboard: t.thread.attach.clipboard,
    }),
    [language],
  );
  const attachLabelOf = useCallback(
    (key: string) => {
      const labelKey = attachLabelKey(key);
      return (labelKey && attachLabels[labelKey]) || key;
    },
    [attachLabels],
  );
  const [loadedTitle, setLoadedTitle] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [live, setLive] = useState<Live>(null);
  const [liveTools, setLiveTools] = useState<LiveTool[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  /** 0.11.0 R7.b — the model's live reasoning, as it streams (`reasoning.delta`). */
  const [liveReasoning, setLiveReasoning] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  /** Per-run expansion: a Set of item keys, never one global boolean (F3, cause 2). */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());
  /**
   * 0.9.0 F (landscape) — this screen read NO safe-area insets at all through 0.8.0. In landscape the
   * cutout is on a SIDE, so the bubble list and the composer both need the horizontal inset, or the
   * first characters of every message sit under it.
   */
  const insets = useSafeAreaInsets();
  const sideInset = horizontalInset(insets);
  const sidePad = { paddingLeft: space.md + sideInset, paddingRight: space.md + sideInset };

  /**
   * 0.18.0 — THE COMPOSER'S DRAFT HAS A HOME NOW.
   *
   * Through 0.17.0 this was `useState('')` and nothing else: navigating to another thread, backgrounding
   * the app or a reload took the sentence with it. The store is hydrated here (idempotent — the roster
   * already asked), read for THIS session, and written back on a 400 ms idle debounce with a flush on
   * blur and on unmount. A draft is keyed by the STORED session id, which is the id this screen holds.
   *
   * The restore is guarded on `draftRef.current`: if the user has already typed while the read was in
   * flight, those keystrokes are newer than the disk and must not be overwritten by it.
   */
  useEffect(() => {
    let alive = true;
    void draftStore.ready().then(() => {
      if (!alive || draftRef.current) return;
      const restored = draftStore.text(sessionId);
      if (!restored) return;
      draftRef.current = restored;
      setDraft(restored);
    });
    return () => {
      alive = false;
      // Unmount is the last chance: whatever is pending in the debounce is written now.
      void draftStore.flush();
    };
  }, [sessionId]);

  /**
   * 0.18.0 — the box was deliberately EMPTIED (a send, a slash command, a voice note): the stored draft
   * goes with it. Without this the next mount would resurrect a sentence that has already been
   * committed — the exact bug a "cleared on successful send" rule exists to prevent.
   *
   * `draftStore.clear` writes immediately and notifies the sync, so the empty box is also a shared
   * tombstone: emptying it here empties it at the desk instead of leaving the old text to come back.
   */
  const commitDraft = useCallback(() => {
    draftRef.current = '';
    setDraft('');
    void draftStore.clear(sessionId);
  }, [sessionId]);

  /**
   * 0.9.0 G — the staging strip. WhatsApp's shape: pick, see what you picked, remove one, send.
   * Nothing leaves the phone until Send, and the bytes are held as data URLs in memory only.
   */
  const [staged, setStaged] = useState<StagedAttachment[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRef = useRef<{ takePictureAsync?: (options?: { base64?: boolean; quality?: number }) => Promise<{ base64?: string } | undefined> } | null>(null);
  const stageSeq = useRef(0);
  /**
   * 0.9.0 H — the recorder. Hold the mic; slide left to cancel; release to stage. The recording is
   * STAGED, not sent: it joins the same strip an attachment does, so "send" is still one gesture.
   */
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [voice, setVoice] = useState<VoiceRecording>(IDLE_RECORDING);
  /** The LIVE phase for gesture callbacks, which can outlive the render that created them. */
  const voiceRef = useRef<VoiceRecording>(IDLE_RECORDING);
  voiceRef.current = voice;
  const [voiceNow, setVoiceNow] = useState(0);
  /** One stop/send at a time: a second tap while `stop()` is in flight must not double-stop. */
  const voiceSending = useRef(false);
  /**
   * 0.11.0 R5 — the `/` menu: the query it answered, the rows, the splice index, and whether an answer
   * is still in flight. `null` = no menu. The sequence ref is the last-write-wins guard.
   */
  const [slash, setSlash] = useState<{ query: string; rows: SlashRow[]; replaceFrom: number; loading: boolean } | null>(null);
  /**
   * 0.45.0 — THE COMMAND PALETTE: `commands.catalog` read once per session (the same RPC the
   * Android app uses), so the `/` menu lists EVERY command with its description (the row's
   * tooltip line) and typing searches names AND descriptions. If the catalog is unavailable the
   * old `complete.slash` path answers unchanged.
   */
  const [catalog, setCatalog] = useState<PaletteRow[] | null>(null);
  useEffect(() => {
    if (!ready || !sessionId) return undefined;
    let alive = true;
    void backend
      .commandsCatalog(sessionId, profile)
      .then((payload) => {
        if (!alive || !payload) return;
        const rows = paletteFromCatalog(payload);
        if (rows.length) setCatalog(rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [backend, profile, ready, sessionId]);
  const slashSeq = useRef(0);
  const slashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Is the caret at the END of the draft? `replace_from` is computed from the string's end, so the
   *  menu is only honest while the caret is there (§R5). */
  const caretAtEnd = useRef(true);
  /** 0.11.0 R7 — the live subscription, dropped on blur. */
  const watchRef = useRef<{ close(): void } | null>(null);

  /** 0.16.0 W5 — when the turn being notified about started (epoch ms), for the measured elapsed. */
  const startedAt = useRef(0);
  const handleRef = useRef<StreamHandle | null>(null);
  const liveTextRef = useRef('');
  const pendingRef = useRef('');
  const errorRef = useRef<ApiError | null>(null);
  const listRef = useRef<FlatList<ThreadDisplayItem>>(null);
  /** 0.14.3 — is the reader away from the end? Drives the scroll-to-end button, and nothing else. */
  const [awayFromEnd, setAwayFromEnd] = useState(false);

  /**
   * 0.14.0 W3 — where the reader IS, and whether this screen just APPENDED a turn.
   *
   * The scroll used to be unconditional, so any content-size change moved the reader — including the
   * one an expanded tool-call block causes. The decision now has these two inputs and no others
   * (`src/logic/scrollPin.ts`): `pinned` comes from the list's own scroll events, `appended` from the
   * turn-append path. Initial value: pinned, because a thread opens at its end.
   */
  const scrollState = useRef<{ pinned: boolean; appended: boolean }>({ pinned: true, appended: false });

  /**
   * 0.19.0 T1 — has the transcript landed, and has the ONE scroll an open is allowed been spent?
   *
   * Separate from `scrollState` on purpose: that ref answers "should an APPEND follow the reader",
   * this one answers "where does the thread OPEN". `hydrated` is set once, when the load sets the rows
   * for the first time — a later silent re-read (the one after a turn settles) must not re-arm it, or
   * every finished turn would drag a scrolled-up reader back to the bottom. `scrolled` is spent on the
   * first lay-out pass that measures a non-empty list.
   */
  const firstPaint = useRef<{ hydrated: boolean; scrolled: boolean }>({ hydrated: false, scrolled: false });

  /**
   * 0.14.0 W3 — THE intent's only writer. Called where a turn is APPENDED (the send/stream path, and
   * the load that completes a thread) and nowhere else: expanding a block is a layout change, and a
   * layout change never asks for a scroll.
   */
  const markTurnAppended = useCallback(() => {
    scrollState.current = { ...scrollState.current, appended: true };
  }, []);

  /**
   * 0.21.0 T2 — a rename made ON THIS SCREEN. The route param carries the title the screen was opened
   * with and `threadTitle` prefers it, so after a rename that param is stale: this is the newer word
   * and it wins, which is what repaints the header without leaving the screen (F4's promise, kept).
   */
  const [renamedTitle, setRenamedTitle] = useState('');
  /** 0.21.0 T3 — one Apropos child at a time: a double tap must not mint two sessions. */
  const [aproposBusy, setAproposBusy] = useState(false);

  /**
   * 0.22.0 T1 — THE NEW-SESSION HERO's two ingredients.
   *
   * Pedro: *"You see the hero that shows up when the user starts a new session, showing the name and
   * profile picture? Is it possible to do the same on Android?"*
   *
   * The picture comes through the EXISTING avatar path — `useAvatars` (`src/Avatar.tsx`) over the cache
   * in `src/logic/avatars.ts`, whose loader is the same `backend.avatar(name)` the roster uses. One
   * cache, one resolver, one fetch per profile per session; the hero adds no second way to get a face.
   * The name is the roster's own rule too (`labelFor` over the local labels), falling back to the
   * profile's name, so a profile named on the phone shows that name here as well.
   */
  const activeUrl = useActiveUrl();
  const [profileLabel, setProfileLabel] = useState('');
  const heroSubjects = useMemo(() => (profile ? [{ name: profile }] : []), [profile]);
  const heroAvatarLoader = useCallback((name: string) => backend.avatar(name), [backend]);
  const heroAvatars = useAvatars(heroSubjects, heroAvatarLoader);
  const heroSource = profile ? (heroAvatars[profile] ?? null) : null;
  useEffect(() => {
    if (!profile) return undefined;
    let alive = true;
    void loadRosterPrefs()
      .then((prefs) => {
        if (alive) setProfileLabel(labelFor(prefs, profile, profile));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [profile]);

  /**
   * 0.22.0 T3 — the bubble whose long-press sheet is open, or null. Its text is the EXACT message, and
   * its role is carried so the sheet's own rule (`messageActionsFor`) decides whether any verb exists.
   */
  const [messageMenu, setMessageMenu] = useState<{ key: string; text: string; role: 'user' | 'assistant' | 'other' } | null>(
    null,
  );

  /** 0.22.0 T3 — the composer, so "Edit in composer" can RAISE the keyboard on the restored text. */
  const composerRef = useRef<TextInput>(null);

  const header = threadTitle({ param: renamedTitle || paramTitle, loaded: loadedTitle, id: sessionId });
  /**
   * 0.21.0 T2 — what the Rename field starts with. An UNTITLED session (the header falls back to the id)
   * pre-fills EMPTY: a field holding the id would invite "saving" an id as a name. `''` is also what
   * makes `renameDecision` refuse an empty Save, which is the visible line the reader gets.
   */
  const currentTitle = header.isId ? '' : header.title;

  /**
   * 0.21.0 T3 — THE APROPOS DOOR.
   *
   * Pedro, on the header's `git-network-outline` button: *"isn't that the same button as activity in the
   * main screen?"* It was — the thread's Agents sheet and the roster's Activity sheet answered the same
   * question. In its place: a ◆ that starts a session ABOUT this one. The child is created through the
   * app's only create path (`backend.createSession`, the same one `useRoster.createSession` calls), its
   * title and reference line come from `src/logic/aproposDraft.ts`, and the reference is written to the
   * composer's DRAFT store (`src/drafts.ts`) — never submitted. The user lands in the child with the
   * reference in the field and decides what, if anything, to send.
   */
  const startApropos = useCallback(async () => {
    if (aproposBusy || !sessionId) return;
    setAproposBusy(true);
    try {
      const child = await startAproposChild(
        {
          createSession: (title, childProfile) => backend.createSession(title, childProfile),
          preamble: { seed: seedAproposPreamble },
          /**
           * 0.22.0 — the link. ONE entry merged into the document the desk reported (never a
           * whole-document write), through the same sink the roster's `From this session` uses.
           */
          links: createAproposLinkSink(activeUrl, settings.apiKey),
        },
        { title: currentTitle, id: sessionId, profile },
      );
      if (!child) {
        // No id came back: say so on the notice channel instead of opening a session that is not there.
        setNotice(t.thread.aproposFailed);
        return;
      }
      // The reference must be held for the first send; if the store refused, opening the child would
      // quietly lose the link, so it is said out loud instead.
      if (!child.seeded) {
        log.warn('ui', `the Apropos draft for ${child.id} was not stored (id not durable yet)`);
      }
      /**
       * 0.22.0 — the shared document did NOT take the link. The child exists all the same, so this is
       * said out loud and not as a refusal. It is an `Alert` rather than the notice card because the
       * very next statement NAVIGATES: the notice belongs to this screen's state and would be hidden
       * behind the child's screen the moment it is pushed, which is a warning nobody would ever read.
       */
      if (!child.linked) Alert.alert(t.thread.aproposLinkLost);
      if (props.onOpenSession) {
        // Embedded (iPad split): the child opens in the pane beside the list, never a pushed screen.
        props.onOpenSession({ id: child.id, ...(profile ? { profile } : {}), title: child.title });
      } else {
        router.push({
          pathname: '/thread/[id]',
          params: {
            id: child.id,
            ...(profile ? { profile } : {}),
            title: child.title,
          },
        });
      }
    } catch (error) {
      setNotice(normalizeError(error).message);
    } finally {
      setAproposBusy(false);
    }
  }, [activeUrl, aproposBusy, backend, currentTitle, profile, router, sessionId, settings.apiKey]);


  /**
   * 0.16.0 W1 — the open question, if any. Rendered as a card pinned above the composer, and the
   * same store entry is what makes the roster's dot amber: one truth, two readers.
   */
  const pendingRequest = usePendingRequest(backend, sessionId);
  /** The same value as a REF, for the subscription's callbacks (they are attached once and would
   *  otherwise capture the request that was open at attach time). */
  const requestRef = useRef<PendingRequest | null>(null);
  requestRef.current = pendingRequest;
  /**
   * 0.21.0 T2 — the SESSION sheet, opened from the header title. 0.16.0 opened the model picker from
   * the header subtitle; the title's sheet now holds the rename first and the model/effort blocks as
   * collapsed sections, so there is one modal where there used to be one modal and three scrolls.
   */
  const [modelOpen, setModelOpen] = useState(false);
  /** The subtitle's two halves, read from the server (`model.options` / `config.get reasoning`). */
  const [liveInfo, setLiveInfo] = useState<{ model: string; effort: string }>({ model: '', effort: '' });

  /**
   * 0.16.0 W4 — the header's `model · effort`, read ONCE per open and again after a save.
   *
   * `model.options` answers the model in force (it is layered over the session's live provider when a
   * session id is given) and `config.get reasoning` answers the level. Both are the SERVER's values;
   * neither is written from a pick, so a pick that the server refused cannot show up as a success.
   */
  const readLiveInfo = useCallback(async () => {
    try {
      const [inventory, effort] = await Promise.all([
        backend.modelOptions(sessionId, profile),
        backend.currentEffort(sessionId),
      ]);
      setLiveInfo({ model: inventory.model, effort });
    } catch {
      // A subtitle is decoration: an unreachable gateway leaves it blank, never a broken header.
    }
  }, [backend, profile, sessionId]);

  useEffect(() => {
    if (!ready || !sessionId) return undefined;
    void readLiveInfo();
    return undefined;
  }, [ready, readLiveInfo, sessionId]);

  const toggle = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  /**
   * 0.22.0 T3 — the long-press sheet's content, resolved ONCE per render.
   *
   * `messageSheetFor` answers both halves from one call: the fold state the bubble already paints and
   * the verbs the sheet offers. The screen therefore cannot offer `Expand` on a bubble it is drawing in
   * full, and cannot offer any verb at all for a message the user did not write (`role` decides).
   */
  const messageSheet = messageMenu
    ? messageSheetFor({ key: messageMenu.key, text: messageMenu.text, role: messageMenu.role, toggled: expanded })
    : null;
  const menuActions = messageSheet?.actions ?? [];

  const loadThread = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!sessionId) return;
      if (!options?.silent) setStatus('loading');
      try {
        const [rows, title] = await Promise.all([
          backend.messages(sessionId, profile),
          backend.sessionTitle(sessionId, profile).catch(() => null),
        ]);
        setMessages(Array.isArray(rows) ? rows : []);
        // 0.19.0 T1 — the transcript has LANDED: the next lay-out pass that measures a non-empty list
        // is the thread's first settled paint, and it opens at the end (`shouldScrollOnFirstPaint`).
        // Set ONCE: a silent re-read after a turn must not re-arm the open-scroll.
        if (!firstPaint.current.hydrated) firstPaint.current = { ...firstPaint.current, hydrated: true };
        // 0.14.0 W3 — the load is a scroll-to-the-end intent, set where the thread is filled in (and
        // NOT by a layout change): a thread that opens at its end still opens at its end.
        markTurnAppended();
        if (title) setLoadedTitle(title);
        setLoadError(null);
        setStatus('ready');
        // 0.13.0 W3 — the FIRST successful read retires this id's draft mark: from here on a 404 for
        // it is the error card again (a session genuinely gone, or one under another profile).
        clearDraftSession(sessionId);
      } catch (error) {
        const normalized = normalizeError(error);
        /**
         * 0.13.0 W3 — a 404 on an id THIS APP minted is a DRAFT, not an error.
         *
         * The gateway answers the same `404` + `Session not found` for a fresh id and for the
         * different-profile case, so the BODY cannot discriminate; the app can, because it knows
         * whether it minted the id. That is the only discriminator used — nothing is filtered out of
         * the banner, and the error card below is untouched for every other id.
         */
        if (normalized.status === 404 && isDraftSession(sessionId)) {
          setMessages([]);
          setLoadError(null);
          setStatus('ready');
          return;
        }
        setLoadError(normalized);
        setStatus('error');
      }
    },
    [backend, profile, sessionId],
  );

  useEffect(() => {
    if (!ready) return;
    void loadThread();
  }, [ready, loadThread]);

  useEffect(
    () => () => {
      // 0.23.3 — leaving the thread DETACHES, it does not stop. `handleRef` is the prompt stream;
      // its `close()` sends `session.interrupt` unless told otherwise, so a bare close here killed a
      // running turn on the back button / thread switch / app kill. The Stop button still interrupts
      // (`stop()` below); this cleanup only drops the subscription and the turn keeps running.
      handleRef.current?.close({ interrupt: false });
      watchRef.current?.close();
      watchRef.current = null;
      backend.dispose();
    },
    [backend],
  );


  const finishTurn = useCallback(
    async (aborted: boolean, error: ApiError | null) => {
      const text = liveTextRef.current;
      const asked = pendingRef.current;
      setStreaming(false);
      inFlight.current = false;
      handleRef.current = null;
      setLive(null);
      liveTextRef.current = '';
      setLiveTools([]);
      /**
       * 0.16.0 W5 — a SETTLED turn's notification is DISMISSED, never rewritten. Rewriting it is how a
       * phone ends up showing "Running command: …" for a turn that finished — `progressPlan` decides
       * this, and this call is the only one that ever asks for `live: false`.
       */
      if (settings.notifications.enabled) void dismissProgress(sessionId);
      startedAt.current = 0;

      if (error) {
        setNotice(error.message);
        if (text) {
          // 0.14.0 W3 — a message appended to the list is a scroll-to-the-end intent (when the reader
          // is pinned; `onContentSizeChange` decides).
          markTurnAppended();
          setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'assistant', content: text, timestamp: Date.now() / 1000 }]);
        }
        return;
      }
      if (aborted) {
        setNotice(t.thread.stopped);
        if (text) {
          markTurnAppended();
          setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'assistant', content: text, timestamp: Date.now() / 1000 }]);
        }
        return;
      }
      void asked;
      // Success: re-read the canonical rows so what is on screen is what the server stored.
      await loadThread({ silent: true });
    },
    [loadThread, sessionId, settings.notifications.enabled],
  );

  /**
   * 0.11.0 R7 — THE SUBSCRIPTION. This is the item the user reported: *"your responses and reasoning
   * should show up on the conversation in real-time, it should not need a refresh from the user (exist
   * session and come back in)"*. The thread screen never attached to its own session before, so a turn
   * started anywhere else had no listener here, and the only path to its content was a fresh mount
   * re-reading the database.
   *
   * FOCUS-SCOPED (§R7, §10.12): attach on focus, detach on blur. While the phone is attached its
   * transport counts as a live peer, so a hidden thread must not keep a session pinned in the gateway —
   * and a session whose last client leaves is parked and then torn down by the server's own orphan
   * policy (§R7.d). Returning re-attaches, which is what makes the catch-up below pay off.
   *
   * The handlers are the SAME ones the composer used to pass to `chatStream`, which is what makes a
   * foreign turn paint into the bubble and the tool rows this screen already renders.
   */
  useFocusEffect(
    useCallback(() => {
      if (!ready || !sessionId) return undefined;
      let dropped = false;
      void backend
        .watchSession(
          sessionId,
          {
            onDelta: (delta) => {
              liveTextRef.current += delta;
              // 0.14.0 W3 — the streaming turn IS an append, so a pinned reader still follows it.
              markTurnAppended();
              setLive((prev) =>
                prev ? { ...prev, text: liveTextRef.current } : { user: '', text: liveTextRef.current },
              );
            },
            onFinal: (content) => {
              if (content) {
                liveTextRef.current = content;
                markTurnAppended();
                setLive((prev) => (prev ? { ...prev, text: content } : { user: '', text: content }));
              }
              // `message.complete` ends the turn — for a turn started HERE and for one started on
              // another machine. It is reported by the subscription because the folded socket no longer
              // closes when a turn ends.
              void finishTurn(false, errorRef.current);
            },
            onReasoning: (text) => {
              // R7.b — the model's live reasoning, painted as it arrives. No client-side gate: the
              // server emits `reasoning.delta` only when the session displays reasoning.
              setLiveReasoning((prev) => prev + text);
            },
            onTool: (tool) => {
              setLiveTools((prev) => {
                const index = prev.findIndex((entry) => entry.id && entry.id === tool.id);
                if (index >= 0) {
                  const next = [...prev];
                  next[index] = { ...next[index], ...tool, args: tool.args || next[index].args };
                  return next;
                }
                return [...prev, tool];
              });
              /**
               * 0.16.0 W5 — the progress line, built from the frame already routed here.
               *
               * The body is `doingFromTool(name, args)` + elapsed: a tool NAME and a short argument,
               * never a step count or an estimate (no payload carries either). `startedAt.current` is
               * the turn's own start, so the elapsed is measured, not guessed.
               */
              if (settings.notifications.enabled && tool.phase === 'start') {
                if (!startedAt.current) startedAt.current = Date.now();
                void presentProgress({
                  sessionId,
                  title: header.title,
                  doing: doingFromTool(tool.name, tool.args, language),
                  elapsedSeconds: Math.max(0, Math.round((Date.now() - startedAt.current) / 1000)),
                  live: true,
                  needsApproval: requestRef.current?.kind === 'approval',
                });
              }
            },
            onError: (error) => {
              errorRef.current = error;
            },
            // A holey replay is never stitched: the thread is re-read instead (see `watchSession`).
            onRefetch: () => {
              void loadThread({ silent: true });
            },
            // A watcher that cannot attach must not look broken: the thread stays readable, on the
            // history the REST read already gave us.
            onUnavailable: () => {
              void loadThread({ silent: true });
            },
          },
          profile,
        )
        .then((handle) => {
          if (dropped) {
            handle.close();
            return;
          }
          watchRef.current = handle;
        })
        .catch(() => undefined);
      return () => {
        dropped = true;
        watchRef.current?.close();
        watchRef.current = null;
      };
    }, [backend, finishTurn, loadThread, markTurnAppended, profile, ready, sessionId]),
  );

  /**
   * 0.11.0 R8 — Android's keyboard lift, taken from the KEYBOARD's own report.
   *
   * The app is RN 0.86 / Expo 57 — the edge-to-edge era, where the Android window no longer resizes
   * under the keyboard, so `KeyboardAvoidingView`'s `behavior="height"` had nothing solid left to
   * subtract against. This is dependency-free: a listener and a padding. `react-native-keyboard-controller`
   * is the usual answer and is deliberately NOT added (§15 — the two Expo SDK pickers are this batch's
   * whole dependency budget).
   *
   * NOTHING HERE IS VERIFIED WITHOUT A DEVICE, and it is reported that way (§14): the build carries it
   * as `MANUAL: R8 keyboard lift — awaiting device confirmation`, never as PASS.
   */
  const [keyboardLift, setKeyboardLift] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      const reported = Number(event?.endCoordinates?.height ?? 0) || Number(Keyboard.metrics?.()?.height ?? 0);
      setKeyboardLift(Math.max(0, Math.round(reported)));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardLift(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  /**
   * 0.44.0 — IS THE ON-SCREEN KEYBOARD UP? That answers "who pressed Return": the software
   * keyboard's Return makes a newline (a touchscreen has no ctrl), the hardware keyboard's Return
   * sends. The composer runs `submitBehavior="submit"` (iOS) so RN hands us every Return as
   * `onSubmitEditing`; the visibility decides which one it was.
   */
  const softwareKeyboard = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined;
    const show = Keyboard.addListener('keyboardWillShow', () => {
      softwareKeyboard.current = true;
    });
    const hide = Keyboard.addListener('keyboardWillHide', () => {
      softwareKeyboard.current = false;
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  /**
   * The lift APPLIED to the composer row.
   *
   * 0.14.6 — ADD the inset while the keyboard is up. This comment used to say the Android keyboard's
   * reported height already INCLUDES the navigation bar, "so the inset is not added on top of it — that
   * is the classic double-gap". Measured on the Pixel 8 (2026-10-18), with `mInputShown=true`:
   *
   *   keyboard top      1443 px
   *   composer bottom   1473 px   ← 30 px of the composer sat UNDER the keyboard: the cropping
   *   lift reported     832 px (317 dp)   vs the real keyboard's 957 px (364 dp)
   *
   * The 47 dp shortfall is the navigation bar, so on this RN/Expo build the reported height EXCLUDES it
   * and the "double-gap" reasoning was the bug. Overshooting by a few dp is empty space; undershooting
   * hides the row the user is typing into.
   */
  const composerLift =
    Platform.OS === 'android'
      ? keyboardLift > 0
        ? keyboardLift + Math.max(0, insets.bottom)
        : insets.bottom
      : 0;

  /** The recording bar's clock: one tick a second, and only while a recording exists. */
  useEffect(() => {
    if (voice.phase === 'idle') return;
    const timer = setInterval(() => setVoiceNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [voice.phase]);

  /**
   * 0.11.0 R2/R4 — ONE read implementation for phone-side bytes, shared by the voice note and by both
   * pickers: `expo-file-system`'s `File(uri)`. `expo-file-system` used to resolve only because `expo`
   * depends on it (a transitive dependency doing load-bearing work under a dynamic import), so R4
   * DECLARES it — the next SDK bump cannot take the voice path with it.
   */
  const dataUrlFromUri = useCallback(async (uri: string, mime: string): Promise<string> => {
    const { File } = await import('expo-file-system');
    const base64 = await new File(uri).base64();
    return `data:${mime || 'application/octet-stream'};base64,${base64}`;
  }, []);

  /**
   * 0.19.1 — ONE reporter for every voice failure. The note names the stage and the underlying text;
   * the same line goes to the console and the export log, so a release APK is not a dead end.
   */
  const reportVoiceFailure = useCallback((fallbackStage: VoiceStage, error: unknown) => {
    const stage = voiceStageOf(error) ?? fallbackStage;
    const line = voiceFailureLine(stage, error);
    console.warn(line);
    log.error('ui', line);
    setAttachNote(t.thread.voice.stageFailed(stage, voiceFailureDetail(error)));
  }, []);

  /**
   * 0.11.0 R1 + R7.e — the ONE place a turn is submitted, and the order inside it is load-bearing:
   *
   *   1. every staged item is ATTACHED first, and a non-image's `refText` is COLLECTED. This is the bug
   *      behind "the voice message … is not being sent through" and, once a picker existed, "sending a
   *      file does not work" — one bug, not two: `file.attach` stages the bytes and queues NOTHING, so
   *      the reply's `@file:` ref has to ride the message text, and 0.10.0 threw that reply away;
   *   2. the WIRE text is caption + refs (`wireTextFor`), and that is what travels to the agent;
   *   3. the DISPLAY text is the caption alone, with a label when there is none, so no user ever reads
   *      `@file:/home/…` in their own bubble — and the bubble is never blank;
   *   4. only then is the turn submitted, on the socket the subscription is already riding (§R7).
   *
   * `captionFor` is untouched: it answers "what did the user type", this answers "what does the model
   * read".
   *
   * 0.13.0 W1 — it returns the OUTCOME as data (`TurnResult`), never a bare boolean, and it does NOT
   * write to the attach-note slot. Before this, a failure wrote the REAL reason into that slot here
   * and the caller overwrote it one frame later with a generic sentence: two writers, one slot, and
   * the truth destroyed by the second write. The slot now has exactly one writer — the caller — and
   * it is handed the reason so it can render it.
   */
  const submitTurn = useCallback(
    async (input: { text: string; attachments: StagedAttachment[] }): Promise<TurnResult> => {
      const refs: string[] = [];
      /** A voice turn's submit failure belongs on the voice note, with the stage that failed. */
      const voiceTurn = input.attachments.some((item) => isVoiceNote(item.name));
      if (input.attachments.length) {
        try {
          for (const item of input.attachments) {
            // An image rides `image.attach_bytes` (queued server-side, consumed by the next submit);
            // anything else — including a voice note — rides `file.attach`, whose decoder takes any
            // media type, and whose ref must be carried by the text.
            if (item.kind === 'image') await backend.attachImage(sessionId, base64Of(item.dataUrl), item.name, profile);
            else {
              const attached = await backend.attachFile(sessionId, item.dataUrl, item.name, profile);
              if (attached.refText) refs.push(attached.refText);
            }
          }
        } catch (error) {
          // 0.13.0 W1 — the reason travels OUT as data, and this function stops writing the note:
          // the caller owns that slot (one writer per outcome).
          return { ok: false, reason: normalizeError(error).message };
        }
      }
      setNotice(null);
      setLoadError(null);
      pendingRef.current = input.text;
      liveTextRef.current = '';
      errorRef.current = null;
      setLiveTools([]);
      setLive({ user: liveLabelFor(input.text, input.attachments), text: '' });
      inFlight.current = true;
      setStreaming(true);

      // 0.14.0 W3 — this screen just started a turn: the intent to follow it to the end is set HERE,
      // where the turn is appended, and nowhere else on this path.
      markTurnAppended();
      /**
       * 0.21.2 — THE PREAMBLE RIDES THE WIRE ONLY.
       *
       * `take` consumes, so this is the FIRST turn and only the first turn: the reference is prepended to
       * what the model reads and never to what the reader sees. `input.text` is untouched, which is what
       * keeps the bubble honest — it shows the words he typed.
       */
      const preamble = await takeAproposPreamble(sessionId);
      const wire = wireTextFor(input.text, refs);
      handleRef.current = backend.chatStream(
        sessionId,
        preamble ? `${preamble}\n\n${wire}` : wire,
        {
          /**
           * 0.11.0 R7 — this screen's delta/tool handlers now live on the SUBSCRIPTION (below), which
           * is what makes a turn started on another machine paint into the same bubble. `onClose` is
           * therefore the ONLY thing this handle still reports, and it reports the cases the
           * subscription cannot: an interrupt, an error, or a socket that died mid-turn.
           */
          onError: (error) => {
            errorRef.current = error;
            // 0.19.1 — `prompt.submit` reports asynchronously (the handler returned long ago). For a
            // voice turn that failure still names `submit` on the note instead of dying in the stream.
            if (voiceTurn) reportVoiceFailure('submit', error);
          },
          onClose: ({ aborted }) => {
            if (aborted || errorRef.current) void finishTurn(aborted, errorRef.current);
          },
        },
        profile,
      );
      // 0.13.0 W3 — a turn that STARTED is a successful use of the id, so the draft mark retires here
      // too (the other half of "cleared on the first successful read OR submit").
      clearDraftSession(sessionId);
      return { ok: true, reason: null };
    },
    [backend, finishTurn, markTurnAppended, profile, reportVoiceFailure, sessionId],
  );

  /**
   * Stop the recorder and CAPTURE ITS URI IMMEDIATELY.
   *
   * `uri` is only valid after `stop()` has finalised the file, and it must be read BEFORE any state
   * update (`setVoice`) that can commit a render (and, for a recorder the hook replaces, release the
   * old native object). The old code set `voice` idle first, then read `recorder.uri` after an
   * `await` — a call that could clear it before the read. This function returns the captured value,
   * so `endVoice` never touches the recorder again.
   */
  const stopRecorder = useCallback(async (): Promise<string | null> => {
    try {
      await recorder.stop();
    } catch (error) {
      throw voiceStageFailure('stop', error);
    }
    try {
      // AFTER stop (the file is final), BEFORE setVoice / commitDraft / the read.
      return recorder.uri;
    } catch (error) {
      throw voiceStageFailure('uri', error);
    } finally {
      setVoice(IDLE_RECORDING);
    }
  }, [recorder]);

  /**
   * 0.11.0 R3.b — STOPPING SENDS, in both modes.
   *
   * Not staged into the strip: the user's report is that a recorded note does not go through, and a second
   * gesture between "I recorded it" and "it was sent" is exactly what he is complaining about. The strip
   * keeps its job for images and files, where choosing and sending are genuinely two acts.
   *
   * 0.19.2 — the phase is read from `voiceRef`, not from the render that created this callback. A pan
   * responder can still hold the callback from before the recording started; a stale closure must not
   * decide that a live recording is idle and drop the release.
   */
  const endVoice = useCallback(
    async (options?: { cancel?: boolean }) => {
      const current = voiceRef.current;
      if (current.phase === 'idle' || voiceSending.current) return;
      voiceSending.current = true;
      try {
        const outcome = releaseRecording(current, Date.now());
        let uri: string | null;
        try {
          // The captured uri comes BACK from the stop, already read on the valid side of the state update.
          uri = await stopRecorder();
        } catch (error) {
          setVoice(IDLE_RECORDING);
          reportVoiceFailure('stop', error);
          return;
        }
        if (options?.cancel === true || outcome.kind === 'cancel') {
          setAttachNote(
            options?.cancel === true
              ? t.thread.voice.cancelled
              : outcome.kind === 'cancel' && outcome.reason === 'slid'
                ? t.thread.voice.cancelled
                : t.thread.voice.tooShort,
          );
          return;
        }
        if (!uri) {
          reportVoiceFailure('uri', 'the recorder returned no file uri');
          return;
        }
        let dataUrl: string;
        try {
          dataUrl = await dataUrlFromUri(uri, VOICE_MIME);
        } catch (error) {
          reportVoiceFailure('read', error);
          return;
        }
        const base64 = dataUrl.split(',')[1] ?? '';
        if (!base64) {
          // A file that exists but reads back as zero bytes is a READ failure, not an empty message.
          reportVoiceFailure('read', 'the recording file was empty');
          return;
        }
        const stagedVoice = voiceAttachment(outcome.durationMs, base64);
        // The caption typed before recording rides along. It is cleared ONLY after the turn lands, the
        // same rule the text send follows: a failed attach must not take the user's sentence with it.
        const caption = draftRef.current.trim();
        let turn: TurnResult;
        try {
          turn = await submitTurn({
            text: caption,
            attachments: [
              {
                id: `voice-${Date.now()}`,
                name: stagedVoice.name,
                mime: VOICE_MIME,
                sizeBytes: Math.floor((base64.length * 3) / 4),
                kind: 'file',
                dataUrl: stagedVoice.dataUrl,
              },
            ],
          });
        } catch (error) {
          // The submit itself threw before a turn existed. The turn state must not stay "streaming".
          inFlight.current = false;
          setStreaming(false);
          setLive(null);
          reportVoiceFailure('submit', error);
          return;
        }
        if (turn.ok) {
          // 0.13.0 W1 — CLEAR ON SUCCESS (new code, not a move): the note is reset after a turn that
          // started, so a previous failure can never be read as the outcome of this one. 0.19.1 — the
          // caption (and its persisted draft) follows the same rule, after the attach/submit succeeded.
          if (caption) commitDraft();
          setAttachNote(null);
        } else {
          // 0.13.0 W1 — the REAL reason, rendered as data. `submitTurn`'s only catch is the attach, so a
          // non-empty reason is an ATTACH failure; the stage is named even when the reason was empty.
          const reason = (turn.reason ?? '').trim();
          // The 0.13.0 fallback survives for an empty reason; the STAGE still names the attach.
          const fallbackNote = reason ? t.thread.voice.recordFailed(reason) : t.thread.voice.recordFailed('the turn did not start');
          setAttachNote(t.thread.voice.stageFailed('attach', reason || fallbackNote));
        }
      } finally {
        voiceSending.current = false;
      }
    },
    [commitDraft, dataUrlFromUri, reportVoiceFailure, stopRecorder, submitTurn],
  );

  /**
   * 0.19.2 — a press is NEVER dropped on the floor.
   *
   * The old guard was a silent early return whenever the phase was not idle. From a stuck `recording`
   * that made the mic dead forever: no note, no RPC, no error. A non-idle phase at a NEW press is a
   * previous recording whose release never arrived, so stop/reset it (cancelling, not sending a
   * phantom note), say so in one line, and then start the new one. `streaming`/a stop already in
   * flight still cannot start a second recorder, but they too SAY so instead of returning silently.
   */
  const beginVoice = useCallback(async () => {
    try {
      if (shouldResetStuckVoice(voiceRef.current)) {
        setAttachNote(t.thread.voice.stuckReset);
        await endVoice({ cancel: true });
        // endVoice writes its own cancelled/failure line; the recovery is the one that matters here.
        setAttachNote(t.thread.voice.stuckReset);
      }
      if (streaming || voiceSending.current) {
        // A second recorder cannot start while one is stopping — but the press still gets an answer.
        setAttachNote(t.thread.voice.busy);
      } else {
        const permission = await runVoiceStage('permission', () => AudioModule.requestRecordingPermissionsAsync());
        if (!permission.granted) {
          throw voiceStageFailure('permission', 'microphone permission was not granted');
        }
        await runVoiceStage('prepare', () => recorder.prepareToRecordAsync());
        await runVoiceStage('record', () => recorder.record());
        setVoiceNow(Date.now());
        setVoice(beginRecording(IDLE_RECORDING, Date.now()));
      }
    } catch (error) {
      reportVoiceFailure('record', error);
    }
  }, [endVoice, recorder, reportVoiceFailure, streaming]);

  /**
   * 0.11.0 R3.a — the HOLD mode's slide, WIRED.
   *
   * `updateSlide` was imported here and called NOWHERE: there was no move handler on the mic, so
   * `slideLabel` never returned 'cancelling', `CANCEL_DX` was unreachable, and the bar's "Slide left to
   * cancel, release to keep" promised a gesture that did nothing. `releaseRecording` already reads
   * `slideDx` and treats a slide past `CANCEL_DX` as a cancel — the logic was finished; only the input
   * was missing. `onMoveShouldSetPanResponder` only claims the touch once the thumb has actually
   * travelled, so a plain hold is still a hold.
   *
   * 0.19.2 — EVERY way the gesture can end goes through `endVoice`: a normal release, and the
   * termination the responder system sends when another view takes the touch. Once the pan wins,
   * `onPressOut` does NOT fire, so neither path may be a no-op again. `releaseRecording` decides
   * send/cancel from the slide; these handlers add no opinion.
   */
  const slidePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 4,
        onPanResponderMove: (_event, gesture) => {
          setVoice((current) => updateSlide(current, gesture.dx));
        },
        onPanResponderRelease: () => {
          void endVoice();
        },
        onPanResponderTerminate: () => {
          void endVoice();
        },
        // Explicit, not left to the responder default: another view MAY take over, and the terminate
        // path above ends the recording when it does — handing over cannot leave the recorder running.
        onPanResponderTerminationRequest: () => true,
      }),
    [endVoice],
  );

  /**
   * 0.19.2 — THE WATCHMAN. While a recording is live (recording OR cancelling), one timer ends it at
   * `MAX_DURATION_MS`; a release that never arrives is therefore just a late release, not an endless
   * file. It is re-armed only when the phase/start changes, so slide ticks cannot extend it, and the
   * cleanup below clears it on every exit: idle, a new recording, unmount, or effect re-run.
   */
  useEffect(() => {
    const remaining = voiceWatchdogDelayMs(voice, Date.now());
    if (remaining === null) return undefined;
    const timer = setTimeout(() => {
      // The maximum is a normal release: `releaseRecording` still decides send vs cancel.
      void endVoice();
    }, remaining);
    return () => clearTimeout(timer);
  }, [endVoice, voice.phase, voice.startedAt]);

  /** 0.11.0 R3 — tap mode's cancel: the recording is DISCARDED and nothing is sent. */
  const cancelVoice = useCallback(() => {
    void endVoice({ cancel: true });
  }, [endVoice]);

  /** One staged item in. A refusal is SAID, never silently dropped. */
  const addStaged = useCallback((input: { name: string; dataUrl: string; mime?: string }) => {
    stageSeq.current += 1;
    const result = stage(staged, input, `att-${Date.now()}-${stageSeq.current}`);
    setStaged(result.staged);
    setAttachNote(result.refused ? t.thread.attach.refused(result.refused.name, result.refused.reason) : null);
    return result.refused === null;
  }, [staged]);

  /** WhatsApp's picker, with the two sources this app can actually reach. */
  const readClipboardImage = useCallback(async () => {
    setPickerOpen(false);
    try {
      const image = await Clipboard.getImageAsync({ format: 'png' });
      if (!image?.data) {
        setAttachNote(t.thread.attach.clipboardEmpty);
        return;
      }
      addStaged({ name: `clipboard-${Date.now()}.png`, dataUrl: image.data, mime: 'image/png' });
    } catch (error) {
      setAttachNote(t.thread.attach.clipboardFailed(String((error as Error)?.message ?? error)));
    }
  }, [addStaged]);

  /**
   * 0.11.0 R2 — the FILE picker. the user chose it ("Any file"), and it needs `expo-document-picker`, an
   * Expo SDK package at the version `expo@57.x` pins — no floating version, no third-party picker.
   *
   * THE SIZE IS CHECKED BEFORE THE BYTES ARE READ. A picker can hand over a multi-gigabyte URI, and
   * reading it to find out would be an out-of-memory on a phone; `stage()` would also refuse it, but
   * only after the whole file had been turned into a base64 string in memory.
   */
  const pickDocument = useCallback(async () => {
    setPickerOpen(false);
    try {
      const DocumentPicker = await import('expo-document-picker');
      const result = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (typeof asset.size === 'number' && asset.size > ATTACHMENT_MAX_BYTES) {
        setAttachNote(t.thread.attach.refused(asset.name ?? 'file', t.thread.attach.tooLarge));
        return;
      }
      const mime = asset.mimeType ?? '';
      const dataUrl = await dataUrlFromUri(asset.uri, mime);
      addStaged({ name: asset.name || 'file', dataUrl, mime });
    } catch (error) {
      setAttachNote(t.thread.attach.fileFailed(String((error as Error)?.message ?? error)));
    }
  }, [addStaged, dataUrlFromUri]);

  /**
   * 0.11.0 R2 — the PHOTO LIBRARY. Same shape as the camera's result (a URI + a name + a mime) and the
   * same ONE staging door: `stage()`, which enforces the 25 MB cap and returns the reason the screen
   * already displays. A refused permission is a SENTENCE, never a crash — in the same note slot the
   * camera uses.
   */
  const pickPhoto = useCallback(async () => {
    setPickerOpen(false);
    try {
      const ImagePicker = await import('expo-image-picker');
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setAttachNote(t.thread.attach.photoDenied);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (typeof asset.fileSize === 'number' && asset.fileSize > ATTACHMENT_MAX_BYTES) {
        setAttachNote(t.thread.attach.refused(asset.fileName ?? 'photo', t.thread.attach.tooLarge));
        return;
      }
      const name = asset.fileName ?? `photo-${Date.now()}.jpg`;
      const mime = asset.mimeType ?? 'image/jpeg';
      const dataUrl = await dataUrlFromUri(asset.uri, mime);
      addStaged({ name, dataUrl, mime });
    } catch (error) {
      setAttachNote(t.thread.attach.photoFailed(String((error as Error)?.message ?? error)));
    }
  }, [addStaged, dataUrlFromUri]);

  /** The menu closes the moment the draft stops being a `/` query — including on backspacing past it. */
  const dismissSlash = useCallback(() => {
    if (slashTimer.current) clearTimeout(slashTimer.current);
    slashSeq.current += 1;
    setSlash(null);
  }, []);

  /**
   * 0.11.0 R5 — ask the SERVER's own completer, debounced, with last-write-wins.
   *
   * Nothing here decides what a command IS: `complete.slash` answers only for a leading `/`, decides
   * `kind` (`command` / `skill`) and computes the splice index. The two rails that ARE ours:
   *
   *   * **debounce** — typing `/he` must not fire three requests;
   *   * **drop a stale answer** — a slower earlier reply must never overwrite a later one.
   *
   * A backend that cannot answer CLOSES the menu, silently and non-blockingly: a completion request
   * must never hold, block or slow typing, and must never surface an error the user did not ask for.
   */
  const querySlash = useCallback(
    (text: string) => {
      if (slashTimer.current) clearTimeout(slashTimer.current);
      const query = slashQueryOf(text, caretAtEnd.current);
      if (!query) {
        dismissSlash();
        return;
      }
      if (catalog && catalog.length && !query.includes(' ')) {
        const rows = filterPalette(catalog, query.slice(1)).slice(0, 60);
        if (rows.length) {
          slashSeq.current += 1;
          setSlash({ query, rows, replaceFrom: 1, loading: false });
          return;
        }
      }
      const seq = (slashSeq.current += 1);
      setSlash((prev) => ({
        query,
        rows: prev && prev.query === query ? prev.rows : [],
        replaceFrom: prev ? prev.replaceFrom : 1,
        loading: true,
      }));
      slashTimer.current = setTimeout(() => {
        void backend
          .completeSlash(sessionId, query, profile)
          .then((answer) => {
            if (isStaleAnswer(seq, slashSeq.current)) return;
            const rows: SlashRow[] = answer.items.map((item) => ({
              item,
              group: item.kind === 'skill' ? t.thread.slash.skills : t.thread.slash.commands,
            }));
            if (!rows.length) {
              setSlash(null);
              return;
            }
            setSlash({ query, rows, replaceFrom: answer.replaceFrom, loading: false });
          })
          .catch(() => {
            if (!isStaleAnswer(seq, slashSeq.current)) setSlash(null);
          });
      }, SLASH_DEBOUNCE_MS);
    },
    [backend, catalog, dismissSlash, profile, sessionId],
  );

  /**
   * 0.11.0 R5 — tapping a row INSERTS; it does not send. The splice happens at the server's
   * `replace_from`, then the menu RE-QUERIES with the new text — which is what surfaces a command's
   * argument stage (`/model `) instead of closing the menu on it.
   */
  const applySlashItem = useCallback(
    (item: SlashItem) => {
      const next = spliceCompletion(draft, slash ? slash.replaceFrom : 1, item.text);
      setDraft(next);
      caretAtEnd.current = true;
      querySlash(next);
    },
    [draft, querySlash, slash],
  );

  /**
   * 0.11.0 R6 (approach A, confirmed by the user) — a draft that starts with `/` is a COMMAND.
   *
   * `prompt.submit` has NO slash handling: without this, tapping `/help` and pressing send would submit
   * the literal string "/help" as a prompt — handing the user dead text. The output goes in the notice
   * card that already exists (`attachNote`, the slot the attachment refusals use).
   *
   * §R6.b — a command turn opens NO stream: no `chatStream`, no `setStreaming(true)`, no live bubble, so
   * the composer is never left disabled behind a stream that was never started.
   *
   * §R6.c — the limitation, stated rather than papered over: the output is TRANSIENT. It lives in a
   * card, not in the transcript, so it does not survive a thread refresh and does not scroll with the
   * conversation. A real row is approach B, declined for this build.
   */
  const runCommand = useCallback(
    async (command: string) => {
      // A command is dispatched from the box, so the box empties — and so does the stored draft.
      commitDraft();
      dismissSlash();
      setAttachNote(null);
      try {
        const result = await backend.runSlashCommand(sessionId, command, profile);
        setAttachNote(result.output || t.thread.slash.noOutput);
      } catch (error) {
        // A failed command SAYS SO. Nothing vanishes silently.
        setAttachNote(t.thread.slash.failed(normalizeError(error).message));
      }
    },
    [backend, commitDraft, dismissSlash, profile, sessionId],
  );

  /**
   * 0.11.0 R6.a/R7.e — the guard runs FIRST, then the `/` interception, then the compose-and-submit.
   *
   * The guard is CORRECT AS WRITTEN and stays a guard rather than becoming the fix: with an empty wire
   * text the turn would still carry nothing the agent can open. A command sent together with a staged
   * attachment is out of scope — send the file first.
   */
  const send = useCallback(async () => {
    const text = draft.trim();
    if ((!text && !staged.length) || streaming || !sessionId) return;
    dismissSlash();
    if (text.startsWith('/')) {
      await runCommand(text);
      return;
    }
    setAttachNote(null);
    const turn = await submitTurn({ text, attachments: staged });
    if (turn.ok) {
      // 0.13.0 W1 — the clear-on-success on the TEXT path as well: a previous failure can never be
      // read as this turn's outcome (the clear is new code; the five note writes were all failures).
      setStaged([]);
      setAttachNote(null);
      /**
       * 0.14.0 W1 — the composer is cleared on SUCCESS ONLY, the same rule the staged attachments
       * already follow. This clear used to run BEFORE the turn was known to have landed, so a FAILED
       * second message (the `4001` cold session) took the user's sentence with it and left only a
       * note. Now the sentence is still in the box and the real reason is in the note.
       *
       * 0.18.0 — and the PERSISTED draft follows the box exactly: committed here, still there after a
       * failed turn (`commitDraft` is the only clearer, and it runs only when the text is sent).
       */
      commitDraft();
    } else if ((turn.reason ?? '').trim()) {
      // 0.13.0 W1 — the REAL reason, said out loud instead of being dropped: with the write inside
      // `submitTurn` gone, this is the only writer on this path. An EMPTY reason renders nothing new
      // (the note was cleared above); no generic sentence is invented for a path that never had one.
      setAttachNote((turn.reason ?? '').trim());
    }
  }, [commitDraft, dismissSlash, draft, runCommand, staged, streaming, submitTurn]);

  /**
   * 0.44.0 — THE COMPOSER'S NEWLINE for the keys that mean "break the line, don't send": the
   * on-screen keyboard's Return (a touchscreen has no ctrl) and hardware ctrl+Return. With
   * `submitBehavior="submit"` neither inserts "\n" by itself, so this is the one writer that does.
   */
  const appendNewline = useCallback(() => {
    const next = `${draftRef.current}\n`;
    draftRef.current = next;
    setDraft(next);
    draftStore.note(sessionId, next);
  }, [sessionId]);

  // 0.44.0 — hardware ctrl+Return arrives from the native UIKeyCommand (src/logic/keyCommands.ts).
  useEffect(() => armCtrlEnter(appendNewline), [appendNewline]);

  const stop = useCallback(() => {
    handleRef.current?.close();
  }, []);

  // 0.14.3 — the Messages switches, device-local. `buildItems` is the ONE place a stored row becomes
  // something on screen, so the filter lives there and this screen only supplies the preference.
  const items = useMemo<ThreadDisplayItem[]>(() => {
    const built = buildItems(messages, settings.messageVisibility);
    // 0.27.0 T3 — an ANSWERED turn's reasoning + tool runs fold into one "Worked for …" row.
    // The switch is Settings → Messages; off keeps the per-run cards 0.19.0 drew.
    return settings.foldTurns === false ? built : foldTurnWork(built);
  }, [messages, settings.messageVisibility, settings.foldTurns]);

  /**
   * 0.15.0 — SEEN HERE, READ EVERYWHERE.
   *
   * Opening a conversation (or having new content land in it while it is the focused screen) stamps the
   * session's read watermark. That is the whole mechanism: the core writes `last_read_at` across the
   * compression lineage (`SessionDB.set_session_read`), so the desktop's emerald dot reads the same
   * watermark this screen just moved. Nothing rides the options document — read state is session state,
   * and carrying it in a layout file would make two writers race over one truth.
   *
   * Gated on `!live` so a streaming turn stamps once at the end instead of once per delta. A failure is
   * swallowed on purpose: a session that has not been persisted yet answers 404, and the mint stamps it
   * on the first prompt.
   */
  useFocusEffect(
    useCallback(() => {
      if (!ready || !sessionId || live) return undefined;
      void backend.markRead(sessionId, profile).catch(() => undefined);
      return undefined;
    }, [backend, live, messages.length, profile, ready, sessionId]),
  );

  const renderCall = (call: { id: string; name: string; args: string; result: string | null; ok: boolean }) => (
    <View key={call.id} style={styles.call}>
      <View style={styles.callHead}>
        <Ionicons
          name={call.ok ? 'checkmark-circle-outline' : 'alert-circle-outline'}
          size={14}
          color={call.ok ? colors.green : colors.red}
          accessibilityLabel={call.ok ? undefined : t.a11y.toolFailed}
        />
        <Text style={styles.callName}>{call.name || t.thread.orphanTool}</Text>
      </View>
      {call.args ? (
        <>
          <Text style={styles.callLabel}>{t.thread.toolArgs}</Text>
          <Text style={styles.callBody}>{call.args}</Text>
        </>
      ) : null}
      <Text style={styles.callLabel}>{t.thread.toolResult}</Text>
      <Text style={[styles.callBody, !call.ok && styles.callBodyError]}>
        {call.result ?? t.thread.toolNoResult}
      </Text>
    </View>
  );

  /**
   * 0.19.0 T2 — THE MACHINERY FOLDS; THE CONVERSATION DOES NOT.
   *
   * `summaryFor` builds the row's ONE line (count + distinct names, or the kind and its size) and
   * `isExpanded` answers open-or-shut from the default for this KIND and the taps recorded against
   * this item's KEY. Both live in `src/logic/threadCollapse.ts`, so the rule is testable without a
   * device. 0.27.0 T3 adds one detail line on a tools card: the verb summary ("ran 2 commands ·
   * read 3 files") the official app uses — shown only when it says something the title does not.
   */
  const renderMachinery = (item: Extract<ThreadItem, { kind: 'tools' | 'reasoning' }>) => {
    const reasoning = item.kind === 'reasoning';
    const summary = summaryFor(item) ?? { title: '', detail: null, live: false };
    const verb = reasoning ? '' : toolRunSummary(item);
    const detail = reasoning ? summary.detail : verb && verb !== summary.title ? verb : summary.detail;
    const open = isExpanded(item, expanded);
    const accent = reasoning ? colors.amber : colors.accent;
    return (
      <View key={item.key} style={reasoning ? styles.reasoningCard : styles.runCard}>
        <Pressable
          onPress={() => toggle(item.key)}
          style={styles.runHead}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={
            open ? t.a11y.collapseSummary(summary.title) : t.a11y.expandSummary(summary.title)
          }
        >
          <Ionicons name={reasoning ? 'bulb-outline' : 'construct-outline'} size={16} color={accent} />
          <View style={styles.runHeadText}>
            <Text
              style={[styles.summaryTitle, reasoning && styles.summaryTitleReasoning]}
              numberOfLines={1}
            >
              {summary.title}
            </Text>
            {detail ? (
              <Text style={styles.summaryDetail} numberOfLines={1}>
                {detail}
              </Text>
            ) : null}
          </View>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={accent} />
        </Pressable>
        {open ? (
          reasoning ? (
            <MessageBody text={item.text} style={styles.reasoningBody} />
          ) : (
            <View style={styles.runBody}>{item.calls.map(renderCall)}</View>
          )
        ) : null}
      </View>
    );
  };

  const renderItem = ({ item }: { item: ThreadDisplayItem }) => {
    if (item.kind === 'work') {
      // 0.27.0 T3 — one folded row per answered turn: "Worked for 45 sec · 3 tools". Opening it
      // reveals the turn's own reasoning and tool cards, each still folded and tappable on its own.
      const title = workTitle(item);
      const open = isExpanded(item, expanded);
      return (
        <View style={styles.workCard}>
          <Pressable
            onPress={() => toggle(item.key)}
            style={styles.runHead}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={open ? t.a11y.collapseSummary(title) : t.a11y.expandSummary(title)}
          >
            <Ionicons name="hourglass-outline" size={16} color={colors.accent} />
            <View style={styles.runHeadText}>
              <Text style={styles.summaryTitle} numberOfLines={1}>
                {title}
              </Text>
            </View>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
          </Pressable>
          {/* 0.45.0 — expanding shows the turn's thinking and every tool call INLINE in this one
              bubble (no nested per-run cards). */}
          {open ? (
            <View style={styles.runBody}>
              {item.parts.map((part) =>
                part.kind === 'reasoning' ? (
                  <MessageBody key={part.key} text={part.text} style={styles.reasoningBody} />
                ) : (
                  <View key={part.key}>{part.calls.map((call) => renderCall(call))}</View>
                ),
              )}
            </View>
          ) : null}
        </View>
      );
    }
    if (item.kind === 'tools' || item.kind === 'reasoning') {
      return renderMachinery(item);
    }

    const mine = item.role === 'user';
    const other = item.role === 'other';
    /**
     * 0.22.0 T3 — an own message folds to a preview when it is long, and the long-press sheet's
     * Expand/Collapse reverses it. The fold state reuses the thread's existing `expanded` Set (a key in
     * it means "the reader opened this one"), so there is one memory of what is open, not two.
     * Nothing else about the bubble changes: the text is the message's own, and Copy never reads the
     * preview (see the sheet's handler).
     */
    const preview = mine
      ? messagePreviewFor({ key: item.key, text: item.text, toggled: expanded })
      : { text: item.text, truncated: false, open: true };
    const body = (
      <View style={[styles.bubble, mine ? styles.bubbleMine : other ? styles.bubbleOther : styles.bubbleTheirs]}>
        <Text style={styles.bubbleRole}>{mine ? t.thread.you : t.thread.agent}</Text>
        <MessageBody text={preview.text} style={styles.bubbleText} />
        {/* 0.9.0 G — what the message carried: a thumbnail per image, a file card per file, and
            the caption line the bubble already draws. Tap-to-open needs an in-app viewer, which
            this release did not build — so the image is shown at full width instead of pretending
            to open something. */}
        {item.attachments.length ? (
          <View style={styles.bubbleAttachments}>
            {item.attachments.map((attachment, index) =>
              attachment.kind === 'image' && /^data:image\//i.test(attachment.source) ? (
                <Image
                  key={`att-${index}`}
                  source={{ uri: attachment.source }}
                  style={styles.bubbleImage}
                  resizeMode="cover"
                  accessibilityIgnoresInvertColors
                  accessibilityLabel={t.thread.attach.imageLabel}
                />
              ) : voiceNoteOf([attachment]) ? (
                /* 0.9.0 H — "receive" as PLAYBACK: an inbound audio file is a voice note bubble. */
                <VoiceBubble
                  key={`att-${index}`}
                  source={voiceNoteOf([attachment])!.source}
                  label={t.thread.voice.playback(voiceNoteOf([attachment])!.name)}
                />
              ) : (
                <View key={`att-${index}`} style={styles.fileCard}>
                  <Ionicons name="document-outline" size={16} color={colors.muted} />
                  <Text style={styles.fileCardText} numberOfLines={2}>
                    {fileCardLine(attachment)}
                  </Text>
                </View>
              ),
            )}
          </View>
        ) : null}
        {item.at ? <Text style={styles.bubbleMeta}>{formatTime(item.at)}</Text> : null}
      </View>
    );
    return (
      <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : styles.bubbleRowTheirs]}>
        {mine ? (
          /**
           * 0.22.0 T3 — the OWN bubble is the only one with a long-press menu, and the role test is
           * made here too (not only in `messageActionsFor`) so the affordance never appears on a
           * message the user did not write.
           */
          <Pressable
            onLongPress={() => setMessageMenu({ key: item.key, text: item.text, role: item.role })}
            delayLongPress={350}
            accessibilityRole="button"
            accessibilityHint={t.thread.messageOptions.hint}
          >
            {body}
          </Pressable>
        ) : (
          body
        )}
      </View>
    );
  };

  /**
   * 0.19.0 T2 — the live tail's fold state, resolved ONCE per render (the row asks three times: label,
   * chevron, body). The keys are fixed, so a delta does not reset them.
   */
  /** 0.45.0 — ONE live work bubble: thinking + every tool call of the running turn, collapsed by default. */
  const liveWorkOpen = isExpanded({ kind: 'work', key: LIVE_WORK_KEY }, expanded);
  /** The live tools block as a `ThreadItem`, so its summary line comes from the SAME template. */
  const liveToolsItem: ThreadItem = {
    kind: 'tools',
    key: LIVE_TOOLS_KEY,
    count: liveTools.length,
    names: liveTools.map((tool) => tool.name).filter(Boolean),
    calls: [],
  };
  const liveToolsSummary = summaryFor(liveToolsItem, true) ?? { title: '', detail: null, live: true };

  const footer = (
    <View>
      {/* 0.11.0 R7.b — the LIVE reasoning block. `reasoning.delta` was already on the wire
          (`agent_callbacks.py:135-138`) and the client's five-case switch dropped it, so reasoning only
          ever appeared after a re-entry, read back from the stored transcript.

          0.19.0 T2 — FOLDED WHILE IT STREAMS. It used to paint open ("the user asked to see the
          reasoning in real time", 0.11.0), which is exactly the wall of text 0.19.0 puts away: a block
          that is not the conversation stays shut, and its summary row says it is still arriving. The
          row is tappable, so the reader who DOES want it open gets it open with one tap — the choice
          moved from the default to the reader. */}
      {/* R1 — the user's own bubble carries the CAPTION, never the `@file:` refs, and exists only when
          there is something to show: a turn started on another machine has no caption to echo. */}
      {live && live.user ? (
        <View style={[styles.bubbleRow, styles.bubbleRowMine]}>
          <View style={[styles.bubble, styles.bubbleMine]}>
            <Text style={styles.bubbleRole}>{t.thread.you}</Text>
            <MessageBody text={live.user} style={styles.bubbleText} />
          </View>
        </View>
      ) : null}
      {/* 0.45.0 — ONE bubble for the running turn's thinking and every tool call: collapsed by
          default like the finished turn's Work row, tap to expand. */}
      {live && (liveReasoning || liveTools.length) ? (
        <View style={styles.workCard}>
          <Pressable
            onPress={() => toggle(LIVE_WORK_KEY)}
            style={styles.runHead}
            accessibilityRole="button"
            accessibilityState={{ expanded: liveWorkOpen }}
            accessibilityLabel={
              liveWorkOpen
                ? t.a11y.collapseSummary(`${liveTools.length ? liveToolsSummary.title : t.thread.reasoningSummary(liveReasoning.length)} · ${t.thread.inProgress}`)
                : t.a11y.expandSummary(`${liveTools.length ? liveToolsSummary.title : t.thread.reasoningSummary(liveReasoning.length)} · ${t.thread.inProgress}`)
            }
          >
            <ActivityIndicator size="small" color={colors.accent} />
            <View style={styles.runHeadText}>
              <Text style={styles.summaryTitle} numberOfLines={1}>
                {liveTools.length ? liveToolsSummary.title : t.thread.reasoningSummary(liveReasoning.length)}
              </Text>
              <Text style={styles.summaryDetail} numberOfLines={1}>
                {t.thread.inProgress}
              </Text>
            </View>
            <Ionicons name={liveWorkOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
          </Pressable>
          {liveWorkOpen ? (
            <View style={styles.runBody}>
              {liveReasoning ? (
                <Text style={styles.reasoningBody} numberOfLines={10}>
                  {liveReasoning}
                </Text>
              ) : null}
              {liveTools.map((tool) => (
                <View key={`live-${tool.id || tool.name}-${tool.phase}`} style={styles.call}>
                  <View style={styles.callHead}>
                    <Ionicons
                      name={tool.phase === 'start' ? 'sync-outline' : tool.ok ? 'checkmark-circle-outline' : 'alert-circle-outline'}
                      size={14}
                      color={tool.phase === 'start' ? colors.amber : tool.ok ? colors.green : colors.red}
                    />
                    <Text style={styles.callName}>{tool.name || t.thread.liveActivity}</Text>
                    <Text style={styles.callLabel}>
                      {tool.phase === 'start' ? t.thread.liveToolRunning : t.thread.liveToolDone}
                    </Text>
                  </View>
                  {tool.args ? <Text style={styles.callBody}>{tool.args}</Text> : null}
                  {tool.phase === 'complete' && tool.result ? <Text style={styles.callBody}>{tool.result}</Text> : null}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {live ? (
        <View style={[styles.bubbleRow, styles.bubbleRowTheirs]}>
          <View style={[styles.bubble, styles.bubbleTheirs]}>
            <View style={styles.liveHead}>
              <Text style={styles.bubbleRole}>{t.thread.agent}</Text>
              <Text style={styles.liveTag}>{t.thread.streamed}</Text>
            </View>
            <MessageBody text={live.text || (streaming ? t.thread.thinking : '')} streaming={streaming} style={styles.bubbleText} />
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      /* 0.11.0 R8 — Android gets NO KAV behaviour any more. 0.9.0 gave it `height` on the reading that
         "with no behaviour the raised keyboard covers the composer"; on RN 0.86 / Expo 57 the Android
         window no longer resizes under the keyboard (edge-to-edge), so `height` has nothing solid left to
         subtract against — and the user's report is exactly the composer staying hidden. The lift is now
         applied directly, as padding on the composer container, from the keyboard's own report
         (`composerLift`). Two spacers fighting is the classic double-gap, so Android gets ONE. iOS keeps
         `padding` plus its offset, untouched. */
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {/* F4: title -> id, never a raw id while a title exists. */}
      {embedded ? (
        <View style={styles.paneHeader}>
          <Pressable
            onPress={() => setModelOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t.sessionSheet.title}
            style={styles.paneHeaderTitle}
          >
            <Text style={styles.headerTitle} numberOfLines={1}>
              {header.title}
            </Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {subtitleOf(liveInfo.model, liveInfo.effort)}
            </Text>
          </Pressable>
          {/* 0.30.0 — no Apropos glyph in the iPad pane header (Pedro: "remove the apropos button on
              the top right"). The phone route's header keeps its own. */}
        </View>
      ) : (
      <Stack.Screen
        options={{
          title: header.title,
          /**
           * 0.16.0 W4 — the subtitle is `model · effort`, read from the SERVER (`model.options` and
           * `config.get reasoning`) and never from local state alone. Tapping it opens the picker;
           * the model ALONE when no effort is set (never `model · `).
           */
          headerTitle: () => (
            <Pressable onPress={() => setModelOpen(true)} accessibilityRole="button" accessibilityLabel={t.sessionSheet.title}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {header.title}
              </Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {subtitleOf(liveInfo.model, liveInfo.effort)}
              </Text>
            </Pressable>
          ),
          /**
           * 0.21.0 T3 — the ◆: start a session ABOUT this one, with the reference already drafted.
           *
           * This replaces 0.16.0's `git-network-outline` door. That button opened the thread's Agents
           * sheet, which duplicated the roster's Activity sheet (Pedro: *"isn't that the same button as
           * activity in the main screen?"*). The thread no longer owns that door; the roster's Activity
           * sheet keeps the job. The glyph is the diamond the roster already draws for Apropos members.
           */
          headerRight: () => (
            <Pressable
              onPress={() => void startApropos()}
              accessibilityRole="button"
              accessibilityLabel={t.thread.apropos}
              accessibilityState={{ busy: aproposBusy }}
              disabled={aproposBusy}
              hitSlop={8}
              style={{ paddingHorizontal: space.sm, opacity: aproposBusy ? 0.4 : 1 }}
            >
              <Text style={styles.aproposMark}>◆</Text>
            </Pressable>
          ),
        }}
      />
      )}

      {notice ? (
        <Pressable onPress={() => setNotice(null)} style={styles.noticeCard}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Text style={styles.noticeClose}>{t.common.close}</Text>
        </Pressable>
      ) : null}
      {loadError ? (
        <Pressable onPress={() => setLoadError(null)} style={styles.errorCard}>
          <Text style={styles.errorText}>{loadError.message}</Text>
          {loadError.technical ? <Text style={styles.errorDetail}>{loadError.technical}</Text> : null}
          <Text style={styles.noticeClose}>{t.common.close}</Text>
        </Pressable>
      ) : null}

      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={language}
        contentContainerStyle={[styles.listContent, sidePad, items.length === 0 ? styles.listContentEmpty : null]}
        ListFooterComponent={footer}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadThread({ silent: true }).finally(() => setRefreshing(false));
            }}
            tintColor={colors.accent}
          />
        }
        /**
         * 0.14.0 W3 — the ONE consumer. `scrollIntentFor` answers 'end' only when a turn this screen
         * appended meets a reader who is pinned, so a content-size change with no append behind it (an
         * expanded tool-call block, a re-layout, a rotated row) asks for NOTHING. The intent is spent
         * here — one scroll per append — and the pin itself is measured from the list's own events.
         *
         * 0.19.0 T1 — and the OPEN. A thread's first settled paint (rows landed, and this pass actually
         * measured them) goes to the end once whatever the pin says: the pin was measured against an
         * empty list a frame earlier, so honouring it here is what opened threads in the middle. Still
         * ONE call site with two reasons, because the two questions are asked in one place and neither
         * can drift from the other.
         */
        onContentSizeChange={(_width, height) => {
          const openNow = shouldScrollOnFirstPaint({ ...firstPaint.current, contentHeight: height });
          if (openNow) {
            // The one scroll an open gets is spent here, and the reader IS at the end afterwards —
            // so the pin is true and the load's appended intent is already honoured.
            firstPaint.current = { ...firstPaint.current, scrolled: true };
            setAwayFromEnd(false);
          }
          const intent = openNow ? 'end' : scrollIntentFor(scrollState.current);
          scrollState.current = { ...scrollState.current, appended: false, ...(openNow ? { pinned: true } : {}) };
          /**
           * 0.44.0 — A STREAMING TURN FOLLOWS WITHOUT ANIMATION. Each delta restarted an animated
           * scroll toward a target that had already moved again; an onScroll landing mid-flight reads
           * as "away from the end" (> 48 px), which drops the pin and stops the follow for the rest of
           * the turn. A non-animated jump lands exactly at the end every time and keeps the pin true.
           */
          if (intent === 'end') {
            listRef.current?.scrollToEnd({ animated: scrollAnimationFor({ openNow, streaming }) === 'animated' });
          }
        }}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          const metrics = {
            offsetY: contentOffset.y,
            contentHeight: contentSize.height,
            layoutHeight: layoutMeasurement.height,
          };
          scrollState.current = { ...scrollState.current, pinned: isPinned(metrics) };
          // The button's own rule, pure (`showsScrollButton`), measured from the same event: one
          // measurement, two consumers — the pin decides auto-scroll, the distance decides the button.
          setAwayFromEnd(showsScrollButton(distanceFromEnd(metrics)));
        }}
        scrollEventThrottle={16}
        ListEmptyComponent={
          status === 'loading' ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.emptyBody}>{t.loading}</Text>
            </View>
          ) : status === 'error' ? null : showsHero({
            status,
            messageCount: messages.length,
            live: Boolean(live),
            streaming,
          }) ? (
            /**
             * 0.22.0 T1 — THE NEW-SESSION HERO.
             *
             * Pedro, comparing the desk with the phone: *"You see the hero that shows up when the user
             * starts a new session, showing the name and profile picture? Is it possible to do the same
             * on Android?"*
             *
             * It is drawn ONLY while the thread is empty and quiet: `status === 'ready'` (never over
             * the loading spinner), `!live && !streaming` (a send sets both before its first await, so
             * the hero is gone in the same frame the turn starts — no flash after Send), and
             * `messages.length === 0`. The face is the roster's own resolver (`useAvatars` over the
             * shared cache), the name is the roster's own label rule, and the model line is the
             * server's answer already read for the header — nothing here is invented.
             */
            <View style={styles.hero}>
              <Avatar name={profile || 'default'} label={profileLabel || profile} source={heroSource} size={HERO_AVATAR_SIZE} />
              {profileLabel || profile ? <Text style={styles.heroName}>{profileLabel || profile}</Text> : null}
              {liveInfo.model ? <Text style={styles.heroModel}>{subtitleOf(liveInfo.model, liveInfo.effort)}</Text> : null}
              <Text style={styles.heroPrompt}>{t.thread.hero.prompt}</Text>
            </View>
          ) : live || streaming ? null : (
            <View style={styles.centered}>
              <Text style={styles.emptyBody}>{t.thread.emptyThread}</Text>
            </View>
          )
        }
      />

      {/* 0.9.0 H — the recording bar. Elapsed time, and the release-to-cancel affordance: the LABEL
          flips when the thumb has slid past the cancel point, because a sent note cannot be undone. */}
      {voice.phase !== 'idle' ? (
        <View style={[styles.voiceBar, sidePad]}>
          <View style={styles.voiceDot} />
          <Text style={styles.voiceElapsed}>{formatDuration(elapsedMs(voice, voiceNow || Date.now()))}</Text>
          <Text style={styles.voiceHint}>
            {micMode === 'tap'
              ? t.thread.voice.tapHint
              : slideLabel(voice) === 'cancelling'
                ? t.thread.voice.releaseToCancel
                : t.thread.voice.slideToCancel}
          </Text>
          {/* 0.11.0 R3 — tap mode has no drag, so CANCEL must be a button here: a mode with no way to
              abort a recording is a trap. In hold mode the gesture IS the affordance (slide left past
              CANCEL_DX), so this control is not drawn. */}
          {micMode === 'tap' ? (
            <Pressable
              onPress={cancelVoice}
              accessibilityRole="button"
              accessibilityLabel={t.thread.voice.cancel}
              hitSlop={8}
              style={({ pressed }) => [styles.voiceCancel, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={16} color={colors.accentText} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* 0.9.0 G — the staging strip: what you picked, with per-item remove. Nothing has left the
          phone yet, and a too-large item is refused WITH ITS REASON above the strip. */}
      {attachNote ? (
        <Pressable onPress={() => setAttachNote(null)} style={styles.noticeCard}>
          <Text style={styles.noticeText}>{attachNote}</Text>
          <Text style={styles.noticeClose}>{t.common.close}</Text>
        </Pressable>
      ) : null}
      {staged.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.stageStrip, sidePad]}>
          {staged.map((item) => (
            <View key={item.id} style={styles.stageItem}>
              {item.kind === 'image' ? (
                <Image source={{ uri: item.dataUrl }} style={styles.stageThumb} accessibilityIgnoresInvertColors />
              ) : (
                <View style={styles.stageFile}>
                  <Ionicons name="document-outline" size={18} color={colors.muted} />
                </View>
              )}
              <Text style={styles.stageName} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.stageMeta}>{humanSize(item.sizeBytes)}</Text>
              <Pressable
                onPress={() => setStaged((current) => unstage(current, item.id))}
                accessibilityRole="button"
                accessibilityLabel={`${t.thread.attach.remove} ${item.name}`}
                hitSlop={8}
                style={styles.stageRemove}
              >
                <Ionicons name="close-circle" size={18} color={colors.red} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {/* 0.11.0 R8 — the ONE lifted container: the `/` menu and the composer row move TOGETHER. On
          Android the KAV itself no longer moves (§R8), so the menu has to live inside this box; a
          command menu that stays behind the keyboard is worse than no menu at all. The lift itself is
          the composer row's own `paddingBottom` below. */}
      <View>
        {/* 0.16.0 W1 — the request card, pinned ABOVE the composer inside the same lifted container:
            it must never cover the field the user is typing into, and it moves with the keyboard. */}
        {pendingRequest ? (
          <RequestCard
            request={pendingRequest}
            onAnswer={(id, result) => {
              void backend.answerRequest(id, result);
            }}
            onCancelAll={(id) => {
              // Cancel-all is a result with NO `answers` key (`server_requests.py:265-290`).
              void backend.answerRequest(id, cancelAllResult());
            }}
          />
        ) : null}
        {/* 0.11.0 R5 — the `/` menu: a PLAIN view in the flow, directly above the composer row, never a
            `Modal` (so it has no keyboard math of its own). The rows are the SERVER's list; no new
            dependency and no new socket (§10.10). */}
        {slash ? (
          <View style={[styles.slashMenu, sidePad]}>
            <Text style={styles.slashTitle}>{t.thread.slash.title}</Text>
            {!slash.rows.length ? (
              <Text style={styles.slashNote}>
                {slash.loading ? t.thread.slash.loading : t.thread.slash.empty}
              </Text>
            ) : null}
            <ScrollView style={styles.slashList} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {slash.rows.map((row) => (
                <Pressable
                  key={`${row.item.kind}-${row.item.text}`}
                  onPress={() => applySlashItem(row.item)}
                  accessibilityRole="button"
                  accessibilityLabel={row.item.display}
                  style={({ pressed }) => [styles.slashRow, pressed && styles.pressed]}
                >
                  <View style={styles.slashRowText}>
                    <Text style={styles.slashRowLabel} numberOfLines={1}>
                      {row.item.display}
                    </Text>
                    {row.item.meta ? (
                      <Text style={styles.slashMeta} numberOfLines={1}>
                        {row.item.meta}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={styles.slashGroup}>{row.group}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
        <View style={[styles.composer, sidePad, { paddingBottom: space.md + composerLift }]}>
        {/* WhatsApp's paperclip, at the composer's LEFT. */}
        <Pressable
          onPress={() => setPickerOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t.thread.attach.add}
          style={({ pressed }) => [styles.paperclip, pressed && styles.pressed]}
        >
          <Ionicons name="attach" size={22} color={colors.muted} />
        </Pressable>
        {/* 0.44.0 — iOS only: hardware Return submits (goes to onSubmitEditing); the on-screen
            keyboard's Return still breaks the line — the handler appends the "\n" itself.
            Android keeps RN's default newline so a phone's Return is unchanged. */}
        <TextInput
          ref={composerRef}
          value={draft}
          onChangeText={(value) => {
            draftRef.current = value;
            setDraft(value);
            // 0.18.0 — the draft is PERSISTED, not just held: a 400 ms idle debounce inside the store,
            // plus a flush on blur and on unmount. Never a write per keystroke.
            draftStore.note(sessionId, value);
            // 0.11.0 R5 — every keystroke re-asks, debounced and last-write-wins. A draft that stops
            // starting with `/` (or a caret parked mid-text) CLOSES the menu instead of leaving a stale
            // list on screen.
            querySlash(value);
          }}
          onSelectionChange={(event) => {
            // `replace_from` is computed from the STRING'S END, so the menu is only honest with the caret
            // there (§R5). The menu hides rather than splicing into a guess.
            caretAtEnd.current = event.nativeEvent.selection.end >= draftRef.current.length;
          }}
          onBlur={() => {
            dismissSlash();
            // Leaving the field is a natural commit point: write the pending keystrokes now.
            void draftStore.flush();
          }}
          placeholder={t.thread.composerPlaceholder}
          placeholderTextColor={colors.faint}
          style={styles.composerInput}
          multiline
          editable={!streaming}
          submitBehavior={Platform.OS === 'ios' ? 'submit' : 'newline'}
          onSubmitEditing={() => {
            if (Platform.OS === 'ios' && softwareKeyboard.current) {
              appendNewline();
              return;
            }
            void send();
          }}
        />
        {/* F2: icon-only buttons carry a PT-PT accessibility label. */}
        {/* 0.11.0 R3 — the mic, in the mode the user chose. The GLYPH follows the gesture: in 'tap' mode
            a recording turns the button into a red STOP square (the user's own words), and in 'hold' mode it
            stays the mic, because while a thumb is held down a stop square offers nothing to act on.
            `releaseRecording` and the recorder's state machine are untouched — the mode adds an entry
            point and an icon, it does not fork the machine (R3.c). */}
        <Pressable
          {...(micMode === 'hold' ? slidePan.panHandlers : {})}
          onPressIn={micMode === 'hold' ? () => void beginVoice() : undefined}
          onPressOut={micMode === 'hold' ? () => void endVoice() : undefined}
          onPress={micMode === 'tap' ? () => (voice.phase === 'idle' ? void beginVoice() : void endVoice()) : () => undefined}
          delayLongPress={0}
          accessibilityRole="button"
          accessibilityLabel={
            micMode === 'tap'
              ? voice.phase === 'idle'
                ? t.thread.voice.start
                : t.thread.voice.stop
              : t.thread.voice.hold
          }
          hitSlop={8}
          style={({ pressed }) => [
            styles.micButton,
            micMode === 'tap' && voice.phase !== 'idle' && styles.micButtonStop,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name={micMode === 'tap' && voice.phase !== 'idle' ? 'stop' : 'mic-outline'}
            size={22}
            color={micMode === 'tap' && voice.phase !== 'idle' ? colors.accentText : colors.muted}
          />
        </Pressable>
        <Pressable
          onPress={streaming ? stop : () => void send()}
          accessibilityRole="button"
          accessibilityLabel={streaming ? t.a11y.stop : t.a11y.send}
          style={({ pressed }) => [styles.sendButton, streaming && styles.stopButton, pressed && styles.pressed]}
        >
          <Ionicons
            name={streaming ? 'stop-circle-outline' : 'send'}
            size={22}
            color={colors.accentText}
          />
        </Pressable>
      </View>
      </View>
      {/* ── 0.11.0 R2: the picker. FOUR sources now, and the rows come from `ATTACH_ROWS` so a row's
             label is looked up by its own key. Re-enabled: the `document` row (it is no longer
             `disabled` — the picker exists) and the new photo-library row. the user chose the sources:
             "Any file + the photo library". ── */}
      <ActionSheet
        visible={pickerOpen}
        title={t.thread.attach.add}
        entries={ATTACH_ROWS.map((row) => ({ key: row.id, label: row.id, icon: row.icon }))}
        labelOf={attachLabelOf}
        onClose={() => setPickerOpen(false)}
        onPick={async (key: string) => {
          if (key === 'clipboard') {
            await readClipboardImage();
            return;
          }
          if (key === 'camera') {
            setPickerOpen(false);
            const granted = cameraPermission?.granted || (await requestCameraPermission()).granted;
            if (!granted) {
              setAttachNote(t.thread.attach.cameraDenied);
              return;
            }
            setCameraOpen(true);
            return;
          }
          if (key === 'photo') {
            await pickPhoto();
            return;
          }
          if (key === 'document') {
            await pickDocument();
            return;
          }
          setPickerOpen(false);
        }}
      />

      {/* ── 0.22.0 T3: the OWN bubble's long-press sheet ──────────────────────────────────────────
             The desktop's own-bubble bar is Copy · Edit · Expand, and this is that inventory on a
             phone. Two deliberate differences, both said out loud in `src/logic/messageActions.ts`:
             `edit` puts the EXACT text back in the composer (there is no `message.edit` RPC, so nothing
             is rewritten, truncated or re-run behind the user's back), and reactions are absent because
             they are desktop-local and never sync. `entries` is empty for any role but the user's, and
             the sheet is only opened by an own bubble in the first place. ── */}
      <ActionSheet
        visible={Boolean(messageMenu) && menuActions.length > 0}
        title={t.thread.messageOptions.title}
        entries={menuActions.map((action) => ({ key: action.key, label: action.label, icon: action.icon }))}
        labelOf={(key: string) => t.thread.messageOptions[key as 'copy' | 'expand' | 'collapse' | 'edit'] ?? key}
        onClose={() => setMessageMenu(null)}
        onPick={(key: string) => {
          const target = messageMenu;
          setMessageMenu(null);
          if (!target) return;
          if (key === 'copy') {
            // The message's EXACT text — never the preview, and never a tidied version of it.
            void Clipboard.setStringAsync(clipboardTextFor(target)).then(() => setNotice(t.thread.messageOptions.copied));
            return;
          }
          if (key === 'toggle') {
            toggle(target.key);
            return;
          }
          if (key === 'edit') {
            /**
             * 0.22.0 T3 — "Edit in composer", and it is labelled as exactly that. The text goes into
             * the field (and into the draft store, so it survives leaving the screen) with the caret
             * raised; the user changes what they want and sends a NEW turn. The stored message is
             * never touched — the gateway has no method for that.
             */
            draftRef.current = target.text;
            setDraft(target.text);
            void draftStore.note(sessionId, target.text);
            setNotice(t.thread.messageOptions.edited);
            setTimeout(() => composerRef.current?.focus(), 250);
          }
        }}
      />

      {/* The camera, in place: taken picture is staged, never sent on its own. */}
      <Modal visible={cameraOpen} animationType="slide" onRequestClose={() => setCameraOpen(false)}>
        <View style={styles.cameraWrap}>
          <CameraView style={styles.camera} ref={cameraRef as never} facing="back">
            <View style={styles.cameraBar}>
              <Pressable onPress={() => setCameraOpen(false)} style={styles.cameraButton} accessibilityRole="button" accessibilityLabel={t.common.close}>
                <Text style={styles.cameraButtonText}>{t.common.close}</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  const shot = await cameraRef.current?.takePictureAsync?.({ base64: true, quality: 0.7 });
                  if (shot?.base64) {
                    addStaged({ name: `photo-${Date.now()}.jpg`, dataUrl: `data:image/jpeg;base64,${shot.base64}`, mime: 'image/jpeg' });
                    setCameraOpen(false);
                  } else {
                    setAttachNote(t.thread.attach.captureFailed);
                  }
                }}
                style={[styles.cameraButton, styles.cameraShoot]}
                accessibilityRole="button"
                accessibilityLabel={t.thread.attach.capture}
              >
                <Ionicons name="camera" size={20} color={colors.accentText} />
                <Text style={styles.cameraButtonText}>{t.thread.attach.capture}</Text>
              </Pressable>
            </View>
          </CameraView>
        </View>
      </Modal>

      {/* 0.14.3 — scroll to the end. Pedro, 2026-10-18: *"a button that floats on the bottom right
          corner, and only shows up when the user is not at the complete bottom"*. The rule is
          `showsScrollButton(distanceFromEnd(...))`, measured in the list's own onScroll, so it cannot
          disagree with the pin that decides auto-scroll. It sits above the composer AND above the
          keyboard (`composerLift`), because a phone's keyboard is exactly where "the bottom" is. */}
      {awayFromEnd ? (
        <Pressable
          onPress={() => {
            /**
             * 0.19.0 T1 — tapping the button RE-PINS: the intent of the tap is "follow the thread
             * again", so the pin is set here rather than waiting for the scroll event to arrive with
             * the right number. (The event still measures it on the next frame; this only closes the
             * gap in which a turn appended mid-animation would be judged against the old position.)
             */
            scrollState.current = { ...scrollState.current, pinned: true };
            listRef.current?.scrollToEnd({ animated: true });
            setAwayFromEnd(false);
          }}
          accessibilityRole="button"
          accessibilityLabel={t.thread.scrollToEnd}
          hitSlop={12}
          style={({ pressed }) => [
            styles.scrollButton,
            { bottom: composerLift + 76 },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="arrow-down" size={20} color={colors.accentText} />
        </Pressable>
      ) : null}

      {/* 0.21.0 T2 — THE SESSION SHEET, opened from the title. Sections start COLLAPSED, rename is
          first (`src/logic/sessionSheet.ts` holds the order and the one-open rule). A rename the server
          accepted repaints the header here, from the SERVER's string, without leaving the screen; a
          model/effort save only repaints the subtitle from the server's ANSWER (`readLiveInfo`). */}
      <ModelSheet
        visible={modelOpen}
        sessionId={sessionId}
        profile={profile}
        title={currentTitle}
        backend={backend}
        onClose={() => {
          setModelOpen(false);
          void readLiveInfo();
        }}
        onRenamed={(next) => {
          setRenamedTitle(next);
          setLoadedTitle(next);
        }}
        onSaved={() => void readLiveInfo()}
      />
    </KeyboardAvoidingView>
  );
}

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

const makeStyles = (scale: TextScaleStep) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  /** 0.16.0 W4 — the header's two lines: the session's title, then `model · effort`. */
  paneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  paneHeaderTitle: { flex: 1, minWidth: 0 },
  headerTitle: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600' },
  headerSubtitle: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  /** 0.21.0 T3 — the Apropos door's mark: the same ◆ the roster draws for an Apropos member. */
  aproposMark: { color: colors.muted, fontSize: scalePx(scale, font.title) },
  /**
   * 0.21.0 T1 — the gap between items is `space.lg` (16), up from `space.sm` (8).
   *
   * Pedro, 2026-11-11: *"the spacing between the bubbles is too tight, put some space between them."*
   * The padding is untouched; only the space BETWEEN items moved.
   *
   * Why 16 is safe for the collapsed machinery rows 0.19.0 added: those rows are not bare lines — each
   * is its own bordered card (`runCard` / `reasoningCard`: a background, a border and a radius). A run
   * of them at 16 still reads as a list of distinct cards, which is what "floating fragments" would
   * describe if the rows were plain text. The larger gap therefore groups the conversation by message
   * without breaking the folded runs, so the brief's fallback (12) was not needed.
   */
  listContent: { padding: space.md, gap: space.lg },
  /**
   * 0.22.0 T1 — an EMPTY list only: the content container takes the whole viewport so the hero can sit
   * in the middle of it. Applied conditionally (`items.length === 0`), so a populated thread's layout is
   * byte-identical to 0.21.2's — this release does not move the conversation.
   */
  listContentEmpty: { flexGrow: 1, justifyContent: 'center' },
  bubbleRow: { flexDirection: 'row' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubbleRowTheirs: { justifyContent: 'flex-start' },
  /**
   * 0.20.0 T1 — a message bubble uses the WHOLE content width.
   *
   * It was capped at 86%, which on a phone wastes ~14% of every long answer for nothing. the user:
   * *"when using text bubbles, make sure to use the whole width of the screen."* `maxWidth` only CAPS a
   * content-sized bubble, so a short message still hugs its text and the left/right alignment per role is
   * unchanged — only a long one now fills the row. The SYSTEM cards keep their own 240 dp caps
   * (`fileCard`, `voiceBar`): they are not message bubbles.
   */
  bubble: { maxWidth: '100%', borderRadius: radius.lg, padding: space.md, gap: 4 },
  bubbleMine: { backgroundColor: colors.bubbleUser, borderBottomRightRadius: radius.sm },
  bubbleTheirs: { backgroundColor: colors.bubbleAgent, borderBottomLeftRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  bubbleOther: { backgroundColor: colors.panelAlt, borderWidth: 1, borderColor: colors.border },
  bubbleRole: { color: colors.faint, fontSize: scalePx(scale, 11), fontWeight: '700', textTransform: 'uppercase' },
  bubbleText: { color: colors.text, fontSize: scalePx(scale, font.body) },
  bubbleMeta: { color: colors.faint, fontSize: scalePx(scale, 10), alignSelf: 'flex-end' },
  liveHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  liveTag: { color: colors.green, fontSize: scalePx(scale, 10), fontWeight: '700' },
  runCard: {
    borderRadius: radius.sm,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  runHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  runText: { color: colors.muted, fontSize: scalePx(scale, font.small), flex: 1 },
  /**
   * 0.19.0 T2 — the folded row's text column. `flex: 1` here (NOT on the title) is what pushes the
   * chevron to the trailing edge: `flex` on a Text inside a column would claim the column's height,
   * which is the classic way this row collapses to nothing.
   */
  runHeadText: { flex: 1, gap: 2 },
  summaryTitle: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  summaryTitleReasoning: { color: colors.amber, fontWeight: '600' },
  summaryDetail: { color: colors.faint, fontSize: scalePx(scale, font.small) },
  runBody: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
  call: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: space.sm,
    gap: 4,
  },
  callHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  callName: { color: colors.text, fontSize: scalePx(scale, font.small), fontWeight: '700', flexShrink: 1 },
  callLabel: { color: colors.faint, fontSize: scalePx(scale, 10), textTransform: 'uppercase', marginTop: 4 },
  callBody: {
    color: colors.muted,
    fontSize: scalePx(scale, font.small),
    fontFamily: mono,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    padding: 6,
  },
  callBodyError: { color: '#ffb3ad' },
  reasoningCard: {
    borderRadius: radius.sm,
    backgroundColor: colors.panelAlt,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  workCard: {
    borderRadius: radius.sm,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  reasoningTitle: { color: colors.amber, fontWeight: '600' },
  reasoningBody: {
    color: colors.muted,
    fontSize: scalePx(scale, font.small),
    paddingHorizontal: space.md,
    paddingBottom: space.md,
  },
  /* 0.45.0 — the island: the Android app's chat composer — one rounded pill holding the attach
     button, the field, the mic and the circular send / stop. Grows to a pill box on multiple lines. */
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.panel,
  },
  composerInput: {
    flex: 1,
    maxHeight: 132,
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 22,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    color: colors.text,
    backgroundColor: colors.bg,
  },
  sendButton: {
    width: 40,
    height: 40,
    marginBottom: 2,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopButton: { backgroundColor: colors.red },
  centered: { alignItems: 'center', gap: space.sm, padding: space.xl },
  emptyBody: { color: colors.muted, fontSize: scalePx(scale, font.body), textAlign: 'center' },
  /**
   * 0.22.0 T1 — the empty thread's hero. A tall, centred block so a new session opens on the profile
   * rather than on a line of grey text: the face, the name, `model · effort` when the server has
   * answered, and one line of invitation. Every size goes through `scalePx`, like the rest of this
   * sheet — no frozen `fontSize:` (the 0.20.0 rule).
   */
  hero: { minHeight: 320, alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.xl },
  heroName: { color: colors.text, fontSize: scalePx(scale, font.title), fontWeight: '600', textAlign: 'center' },
  heroModel: { color: colors.muted, fontSize: scalePx(scale, font.small), textAlign: 'center' },
  heroPrompt: { color: colors.muted, fontSize: scalePx(scale, font.body), textAlign: 'center', marginTop: space.xs },
  noticeCard: {
    margin: space.md,
    marginBottom: 0,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.amber,
    backgroundColor: '#2a2113',
    gap: 4,
  },
  noticeText: { color: '#ffe6b3', fontSize: scalePx(scale, font.small), fontWeight: '600' },
  noticeClose: { color: colors.faint, fontSize: scalePx(scale, 11) },
  errorCard: {
    margin: space.md,
    marginBottom: 0,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.red,
    backgroundColor: '#2a1416',
    gap: 4,
  },
  errorText: { color: '#ffd7d3', fontSize: scalePx(scale, font.body), fontWeight: '600' },
  errorDetail: { color: '#f0a8a2', fontSize: scalePx(scale, font.small) },
  // ── 0.9.0 G: attachments ──
  paperclip: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  stageStrip: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, alignItems: 'flex-start' },
  stageItem: {
    width: 92,
    padding: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    alignItems: 'center',
    gap: 2,
  },
  stageThumb: { width: 76, height: 76, borderRadius: radius.sm, backgroundColor: colors.bg },
  stageFile: { width: 76, height: 76, borderRadius: radius.sm, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  stageName: { color: colors.text, fontSize: scalePx(scale, 10), maxWidth: 80 },
  stageMeta: { color: colors.faint, fontSize: scalePx(scale, 10) },
  stageRemove: { position: 'absolute', top: 2, right: 2 },
  bubbleAttachments: { gap: 4, marginTop: 4 },
  /** A thumbnail at the bubble's own width — the bubble caps at 86%. */
  bubbleImage: { width: 220, height: 160, borderRadius: radius.sm, backgroundColor: colors.bg },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
    maxWidth: 240,
  },
  fileCardText: { color: colors.muted, fontSize: scalePx(scale, font.small), flexShrink: 1 },
  cameraWrap: { flex: 1, backgroundColor: colors.bg },
  camera: { flex: 1, justifyContent: 'flex-end' },
  cameraBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: space.md,
    paddingBottom: space.xl,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  cameraButton: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md },
  cameraShoot: { backgroundColor: colors.accent },
  cameraButtonText: { color: colors.accentText, fontWeight: '700', fontSize: scalePx(scale, font.body) },
  // ── 0.9.0 H: voice ──
  micButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  voiceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.panelAlt,
  },
  voiceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red },
  voiceElapsed: { color: colors.text, fontSize: scalePx(scale, font.body), fontVariant: ['tabular-nums'], fontWeight: '700' },
  voiceHint: { color: colors.faint, fontSize: scalePx(scale, font.small), flex: 1 },
  voiceBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.bubbleUser,
    maxWidth: 240,
  },
  voiceTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: 'hidden' },
  voiceProgress: { height: 4, backgroundColor: colors.accentText },
  voiceTime: { color: colors.accentText, fontSize: scalePx(scale, 11), fontVariant: ['tabular-nums'] },
  /** 0.11.0 R3 — the tap mode's controls: a red STOP square on the mic, and a cancel button on the bar. */
  micButtonStop: { backgroundColor: colors.red, borderRadius: radius.sm },
  voiceCancel: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ── 0.11.0 R5: the `/` menu, inside the composer's own box ──
  slashMenu: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.panelAlt,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    gap: 2,
  },
  slashTitle: { color: colors.faint, fontSize: scalePx(scale, 10), fontWeight: '700', textTransform: 'uppercase' },
  slashNote: { color: colors.muted, fontSize: scalePx(scale, font.small) },
  /** Bounded, so a long command list cannot push the composer off the screen. */
  slashList: { maxHeight: 180 },
  slashRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 6,
  },
  slashRowText: { flex: 1 },
  slashRowLabel: { color: colors.text, fontSize: scalePx(scale, font.small), fontWeight: '600' },
  slashMeta: { color: colors.faint, fontSize: scalePx(scale, 10) },
  slashGroup: { color: colors.accent, fontSize: scalePx(scale, 10), fontWeight: '700' },
  /** 0.14.3 — the floating scroll-to-end button: round, above the composer, above the keyboard. */
  scrollButton: {
    position: 'absolute',
    right: 18,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  pressed: { opacity: 0.8 },
});
