/**
 * Offline test suite: `npm test`.
 *
 * Everything here runs against mock/server.mjs on 127.0.0.1 and the real client modules. It proves
 * the client speaks the shapes derived from api_server.py, survives error states, and streams.
 * It says NOTHING about the live gateway — see PROGRESS.md ("what could not be verified").
 *
 * Pure logic (SSE frames, roster derivations, dates) runs standalone.
 * The stream path uses `nodeTransport` (Node has no XMLHttpRequest); both transports share
 * src/api/sse.ts, so the parser under test is the parser the phone runs.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { connect as netConnect } from 'node:net';
import { join } from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { createMockGateway } from '../mock/server.mjs';
import { createMockDashboard, profileFixture, sessionFixture } from '../mock/dashboard.mjs';
import { createDashboardClient, type GatewayEvent, type PreferenceDocument } from '../src/api/dashboard';
import {
  __resetDraftSessions,
  clearDraftSession,
  createBackend,
  isColdSessionRpc,
  isDraftSession,
  markDraftSession,
} from '../src/api/backend';
import { SSEParser, parseFrame } from '../src/api/sse';
import { createApi } from '../src/api/client';
import { nodeTransport } from '../src/api/transportNode';
import { xhrTransport } from '../src/api/transport';
import { installRnXhr, SSE_OK } from './rnXhr';
import { ApiError } from '../src/api/errors';
import { attemptWithPolicy, classifyStatus, nextDelayMs, parseRetryAfter, retryDelayMs, shouldRetry } from '../src/api/failures';
import { connectThrough, createProbeCache, probeRoute, tailscalePolicy } from '../src/connectivity';
import {
  checkRoute,
  effectiveRoutes,
  inferRole,
  isCgnatHost,
  moveRoute,
  normalizeRoutes,
  orderRoutes,
  pickByPriority,
  renumberRoutes,
  roleLabel,
  routesFromBaseUrl,
  selectRoute,
  transportSecurityNote,
  type RouteCandidate,
} from '../src/routes';
import { checkBaseUrl, DEFAULT_MIC_MODE, DEFAULT_NOTIFY, DEFAULT_SESSION_TYPES, DEFAULT_SETTINGS, MIC_MODES, SETTINGS_STORE_KEY, TEXT_SCALE_CHOICES, healSurface, micModeEntry, normalizeMicMode, normalizeNotify, normalizeSessionTypes, splitProfiles, surfaceLabel, profilePrefix, surfaceForUrl, type Settings } from '../src/settings';
import { DEFAULT_TEXT_SCALE, FONT_FLOOR_PX, TEXT_SCALE_IDS, TEXT_SCALE_STEPS, isTextScaleStep, normalizeTextScale, scalePx, scaledFont, type TextScaleStep } from '../src/textScale';
import { loadSettings, saveSettings, loadLastSeen, saveLastSeen } from '../src/settingsStore';
import { __resetStoreProbe, storeSet } from '../src/storage';
import { candidateAddresses, dashboardAddressFor, pairPageUrl, parseConnectLink, settingsAfterPairing, PairingError, probeService, redeemPairing, REDEEM_PATH } from '../src/pairing';
import {
  applySectionsOp,
  buildPut,
  createUiSync,
  EMPTY_META,
  writeFocusOp,
  writeSectionsOp,
  type PutBody,
  type Remote,
  type SyncMeta,
} from '../src/sync/uiSync';
import {
  contactsOf, countNew, groupByDay, pageLabel, paginate, probeFromHealth, toRow, statusColor,
} from '../src/logic/roster';
import {
  buildItems,
  prettyArgs,
  reasoningText,
  resultOk,
  sortMessages,
  truncate,
} from '../src/logic/thread';
import {
  AVATAR_SIZE,
  avatarKey,
  createAvatarCache,
  isImageDataUrl,
  monogramFor,
  parseAvatarDataUrl,
  shouldProbeAvatar,
} from '../src/logic/avatars';
import { threadTitle } from '../src/logic/roster';
import { PIN_THRESHOLD_PX, SCROLL_BUTTON_PX, distanceFromEnd, isPinned, scrollAnimationFor, scrollIntentFor, shouldScrollOnFirstPaint, showsScrollButton } from '../src/logic/scrollPin';
import { armCtrlEnter, __resetKeyCommandsProbe } from '../src/logic/keyCommands';
/**
 * 0.19.0 T2 — the fold rule and the folded row's line. Pure, so this suite states the default, the
 * per-item keying and the summary's composition without a phone in the loop.
 */
import {
  SUMMARY_LINE_LIMIT,
  SUMMARY_NAMES_LIMIT,
  clipLine,
  defaultExpanded,
  distinctToolNames,
  firstLineOf,
  isExpanded,
  summaryFor,
} from '../src/logic/threadCollapse';
import {
  DEFAULT_MESSAGE_VISIBILITY,
  VISIBILITY_SECTIONS,
  isCompactionContent,
  messageKindOf,
  normalizeMessageVisibility,
} from '../src/logic/messageVisibility';
import { isLaunchProfileBasename, profileEchoDisagreement } from '../src/logic/profileEcho';
// 0.27.0 F1 — Focus mode's pure model (the desktop pane's Target list, ported).
import {
  FOCUS_DOC_STORE_KEY,
  FOCUS_SNOOZE_MS,
  FOCUS_STORE_KEY,
  FOCUS_SYNC_KEY,
  FOCUS_TTL_MS,
  focusDays,
  focusEntryFor,
  focusListRows,
  focusPendingCount,
  keepFocusEntry,
  normalizeFocusEntries,
  pruneFocusEntries,
  removeFocusEntry,
  toggleFocusEntries,
  type FocusDoc,
  type FocusOp,
} from '../src/focus/model';
import { createFocusStore } from '../src/focus/store';
// 0.27.0 T3 — turn-level fold (the official Nous Android app's "Worked for …" row).
import { foldTurnWork, toolKindOf, toolRunSummary, workDuration, workTitle } from '../src/logic/turnFold';
// 0.16.0 — the five pure modules this release adds, and the store the card and the dot share.
import {
  approvalActions,
  approvalResult,
  answersFor,
  cancelAllResult,
  clarifyResult,
  encodeAnswer,
  fromOpenRequests,
  normaliseRequest,
  parseChoice,
  pendingFor,
  answeredCount,
  requestReducer,
  emptyRequests,
  stripRecommended,
  type ClarifyRequest,
} from '../src/logic/requests';
import {
  agentRows,
  clipTail,
  formatElapsed as formatAgentElapsed,
  interruptFound,
  lastToolLabel,
  normaliseSubagents,
  normaliseTail,
  steerableText,
  TAIL_LIMIT,
} from '../src/logic/agents';
import {
  ACTIVITY_TICK_MS,
  buildActivity,
  elapsedSince,
  formatElapsed as formatActivityElapsed,
  isToday,
  nextTick,
  sessionsToPoll,
  startOfLocalDay,
} from '../src/logic/activity';
import {
  clampEffort,
  declaredEfforts,
  EFFORT_LADDER,
  isInternalEffort,
  modelValue,
  normaliseModelOptions,
  subtitleOf,
} from '../src/logic/models';
import { doingFromTool, progressBody, progressId, progressPlan, stopAvailable, type RunProgress } from '../src/logic/notificationProgress';
import { base64Bytes, IMAGE_MAX_BYTES, isBase64, planImage } from '../src/logic/imageData';
import {
  __resetLiveRequests,
  addLiveRequest,
  liveRequestFor,
  liveRequests,
  liveRequestSessions,
  settleLiveRequest,
} from '../src/api/backend';
import { peersPort, peerRoute, peersState, normalizePeers, type PeerRow } from '../src/logic/peers';
import { isInlineWizard, wizardStepIds, wizardSteps, WIZARD_STEP_IDS } from '../src/connect/wizard';
import { SERVICE_ENTRY_WITH_ADDRESS, addressFieldOpen, autoProbeTarget } from '../src/connect/wizard';
import {
  ADVANCED_OPEN_BY_DEFAULT,
  PEER_LIST_MAX_HEIGHT,
  PEER_LIST_SCROLLS,
  SETTINGS_FIELDS,
  advancedFieldIds,
  connectionRendersWizard,
  isAdvanced,
  visibleFieldIds,
  type SettingsFieldId,
} from '../src/settingsLayout';
import { DIVIDER_REFERENCE_INSET, HEADER_ICON_SCALE, MIN_TOUCH_TARGET, ROW_CHROME, ROW_WIDTH, SESSION_DOT_COLUMN, estimatedTextWidth, faceCentre, headerMetrics, rosterRowGeometry, sessionRowGeometry, titleFits } from '../src/roster/geometry';
import {
  WATERMARK_MAX_AGE_MS,
  WATERMARK_MAX_ENTRIES,
  activityMs,
  capabilityOfSnapshot,
  checkpointKey,
  detectCheckpoints,
  markNotified,
  notificationFor,
  notificationsWanted,
  permissionLabel,
  permissionStateOf,
  pruneWatermark,
  snapshotOf,
  surfaceCapability,
  type CheckpointSession,
  type Watermark,
} from '../src/logic/checkpoints';
import { DEFAULT_POLL_MS, createCheckpointWatcher } from '../src/logic/watcher';
import {
  SESSION_GROUPS_SYNC_KEY,
  addGroup,
  deleteGroup,
  fileSession,
  fileSessions,
  groupOf,
  isGroupCollapsed,
  moveGroup,
  normalizeSessionGroups,
  numberedGroupName,
  placeGroup,
  renameGroup,
  sessionGroupBlocks,
  sliceFor,
  toggleGroupCollapsed,
} from '../src/logic/sessionGroups';
import {
  UNASSIGNED,
  addSection,
  deleteSection,
  groupsFor,
  applyScopeOrder,
  normalizeSections,
  placeSection,
  renameSection,
  sectionOf,
  setScopeOrder,
} from '../src/logic/sections';
import { dotStateFor, isUnread, profileRollup, sessionDotStateFor, showBadge } from '../src/logic/lights';
import {
  NON_CONVERSATION_SOURCES,
  RUN_SOURCES,
  SESSION_TYPE_DEFAULT,
  SESSION_TYPE_ORDER,
  anySessionType,
  attributeBodyHits,
  automaticRuns,
  bodySearchPlan,
  buildRoster,
  coloursFor,
  conversations,
  filterSessionTypes,
  isAutomatic,
  mergeBodyHits,
  pagesToRefetch,
  refetchPages,
  rosterContacts,
  searchRoster,
  sessionRowModels,
  sessionTypeChoices,
  sessionTypeEnabled,
  sessionTypeOf,
  sessionVisible,
} from '../src/logic/rosterFeed';
// 0.23.0 — Perso: the flat list's own model. Order, buckets and the page are pure, so they are
// asserted here rather than by eye on a phone.
import { buildPerso, persoBucket, persoState, PERSO_PAGE } from '../src/perso/model';
import { filterSessions, parseActive, railBlocks, railEntries, railOrder } from '../src/perso/rail';
import { parseRgb, softColour, solidColour } from '../src/logic/colours';
import type { FeedSession } from '../src/logic/rosterFeed';
import { CHAT_MIN_WIDTH, FOCUS_STRIP_WIDTH, LEFT_MIN_WIDTH, SPLIT_MIN_WIDTH, clampLeftWidth, defaultLeftWidth, isSplitWidth, retractTitle } from '../src/split/layout';
import { buildSplitList } from '../src/split/model';
import { moveOnto, resolveDrop, type DragPayload, type DropTarget } from '../src/split/dnd';
import { decodeDataUrlText, extractPreviews, previewName } from '../src/logic/previews';
import {
  EMPTY_PREFS,
  SWATCHES,
  expandedNames,
  isHidden,
  loadRosterPrefs,
  normalizeExpanded,
  saveRosterPrefs,
  setProfileColour,
  setSessionColour,
  toggleExpanded,
  toggleHidden,
} from '../src/rosterPrefs';
import { EMPTY_PREFS as ROSTER_EMPTY_PREFS } from '../src/rosterPrefs';
import { applyShared, sharedFromPrefs } from '../src/sync/useUiSync';
import {
  DEVICE_LOCAL_KEYS,
  PORTABLE_KEYS,
  applyPortable,
  changedKeys,
  isPortableSetting,
  patchFor,
  readPortable,
} from '../src/sync/preferences';
import { SYNC_KEYS as SYNC_KEY_LIST } from '../src/sync/uiSync';
// 0.18.0 — the pane's saved session order (adopted, never written) and the composer's drafts.
import {
  SESSION_ORDER_SYNC_KEY,
  normalizeSessionOrder,
  orderFor,
} from '../src/logic/sessionOrder';
import {
  DRAFTS_SYNC_KEY,
  mergeDrafts,
  normalizeDrafts,
  withDraft,
} from '../src/logic/drafts';
import { createDraftStore, draftStore } from '../src/drafts';
// 0.21.0 — the session sheet's rules, the Apropos text, and the action's own seam.
import {
  SESSION_SHEET_SECTIONS,
  closedSections,
  renameDecision,
  sectionOpen,
  toggleSection,
} from '../src/logic/sessionSheet';
import { APROPOS_CHILD_PREFIX, aproposChildTitle, aproposDraftText } from '../src/logic/aproposDraft';
import { startAproposChild } from '../src/apropos';
import {
  peekAproposPreamble,
  resetAproposPreambleCache,
  seedAproposPreamble,
  takeAproposPreamble,
} from '../src/aproposSeed';
// 0.18.1 — row identity: every id a listing row answers to (its compression lineage).
import { rowIdentities, storedKeyFor } from '../src/logic/identity';
import { addSecret, appVersion, buildLogDocument, createLog, redact } from '../src/logging';
import { authorizeUrl, challengeFor, makeVerifier } from '../src/auth/pkce';
import {
  SESSION_STORE_KEY,
  __resetRefreshFlight,
  clearSessionTail,
  loadSessionTail,
  needsRefresh,
  refreshOnce,
  saveSessionTail,
  type SessionTail,
} from '../src/auth/session';
import { exchangeCode, loginUrlState } from '../src/auth/native';
import { NO_CONNECTION, UNKNOWN as UNKNOWN_VERSION, systemLine, versionDetails, versionFrom, versionLabel } from '../src/logic/appVersion';
import { contentToText, formatAge, formatDate, formatDateTime, formatHours, initialOf } from '../src/format';
import { DEFAULT_LANGUAGE, EN_ONLY_SETTINGS_KEYS, getLanguage, setLanguage, stringsFor, t } from '../src/i18n';
import { colors, font, radius, space } from '../src/theme';
import { TYPICAL_BUTTON_INSET, TYPICAL_GESTURE_INSET, sheetPadding } from '../src/roster/sheet';
import {
  CLOSED_SWIPE,
  SWIPE,
  actionAvailability,
  actionColour,
  armDelete,
  clampDrag,
  closeIfOpen,
  closeRow,
  confirmDelete,
  disarm,
  isArmed,
  isOpen,
  openRow,
  restX,
  rowAccessibilityActions,
  settle,
  shouldClaim,
} from '../src/logic/swipe';
import {
  allKeys,
  groupPickId,
  leafKeys,
  profileMenuEntries,
  sectionMenuEntries,
  sessionGroupMenuEntries,
  sessionMenuEntries,
  sessionSortFromKey,
  sortEntries,
} from '../src/roster/menus';
// 0.17.0 — session sort and the roster's filters.
import {
  SESSION_SORT_MODES,
  SESSION_SORT_SYNC_KEY,
  normalizeSessionSort,
  sessionSortModeFor,
  setSessionSort,
  sortSessions,
} from '../src/logic/sessionSort';
import {
  DEFAULT_FILTERS,
  FILTERS_SYNC_KEY,
  activeFilterCount,
  activityBucket,
  filterProfileRows,
  isDefaultFilters,
  normalizeFilters,
} from '../src/logic/rosterFilters';
import {
  CANCEL_DX,
  IDLE_RECORDING,
  MAX_DURATION_MS,
  MIN_DURATION_MS,
  VOICE_EXTENSION,
  VOICE_MIME,
  beginRecording,
  elapsedMs,
  formatDuration,
  isVoiceNote,
  releaseRecording,
  runVoiceStage,
  shouldEndVoiceAtMax,
  shouldResetStuckVoice,
  slideLabel,
  updateSlide,
  voiceAttachment,
  voiceWatchdogDelayMs,
  voiceFailureDetail,
  voiceFailureLine,
  voiceNoteOf,
  voiceStageFailure,
  voiceStageOf,
  VOICE_STAGES,
} from '../src/logic/voice';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACH_ROWS,
  attachLabelKey,
  attachRowIds,
  attachmentKind,
  base64Of,
  bytesOfDataUrl,
  fileCardLine,
  humanSize,
  liveLabelFor,
  mimeOf,
  parseMessageContent,
  stage,
  unstage,
  wireTextFor,
} from '../src/logic/attachments';
import {
  filterPalette,
  isStaleAnswer,
  paletteFromCatalog,
  slashQueryOf,
  spliceCompletion,
  spliceIndexFor,
} from '../src/logic/slash';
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
  verbScope,
} from '../src/logic/selection';
import {
  beginRun,
  mayPaintError,
  mayResetTransport,
  noteDataFail,
  noteDataOk,
  noteTransport,
  runExpired,
  runLive,
  shouldSuppressError,
} from '../src/logic/connectionRun';
import { showsConnectionBanner, CONNECTION_STRIP_ALWAYS } from '../src/roster/banner';
import { horizontalInset, isShortViewport, screenInsets } from '../src/insets';
import { sheetHeightFraction, sheetMaxHeight } from '../src/roster/sheet';
import { aproposLinkForChild, linksFor, markFor, mergeAproposLink, normalizeApropos } from '../src/logic/aproposMarks';
import { clipboardTextFor, collapseOwnText, messageActionsFor, messagePreviewFor, messageSheetFor, OWN_PREVIEW_MAX_LINES, PREVIEW_ELLIPSIS } from '../src/logic/messageActions';
import { showsHero } from '../src/logic/threadHero';
import { writeAproposLink } from '../src/sync/uiSync';
import { createAproposLinkSink } from '../src/aproposLink';
import { DOCUMENT_KEYS, ENTRY_WISE_KEYS, READ_ONLY_KEYS, WRITABLE_KEYS } from '../src/sync/uiSync';
import { SEARCH_BAR, searchBarMetrics } from '../src/roster/geometry';
import {
  DEVICE_LOCAL_SETTING_IDS,
  PORTABLE_PREFERENCE_KEY,
  PORTABLE_SETTING_IDS,
  SCOPE_LABEL_KEY,
  SETTINGS_PAGE_PARENT,
  backFrom,
  findPageRow,
  keysAreGeometricallyPlain,
  pageRowStyleKeys,
  pageTitle,
  parentPage,
  rowIsGeometricallyPlain,
  scopeOfRow,
  scopeOfSetting,
  settingsRows,
  siblingBelow,
  subPageRows,
  versionFooterRow,
  settingsFooterRows,
  visiblePageIds,
} from '../src/settingsPages';
// 0.12.0 — the plan module, the vendored text module, and (for D5) the same parsers the plan module
// uses, imported here directly so the parity check compares two INDEPENDENT paths rather than one.
import { parseBlocks, plainText, type BlockNode, type InlineNode } from '../src/logic/markdown';
import * as markdownModule from '../src/logic/markdown';
import { flattenBlocks, languageLabel, looksMarkdown, stripMarkdown } from '../src/logic/markdown-text';
import { PLUS_KEYS, profileFromPickerKey, profilePickerEntries, profileSlug, plusMenuEntries } from '../src/roster/plusMenu';
import { connectionKind, connectionLabel, connectionRows, selectionAfterDelete } from '../src/gateway/connections';
import {
  STATUS_FIELD_IDS,
  gatewaySectionIds,
  gatewaySections,
  pillOptions,
  statusFields,
  wizardButtonAction,
} from '../src/gateway/plan';
import { parseGatewayStatus, readGatewayStatus, statusUrl } from '../src/gateway/status';
import { DOT_STATES, createDotProbe, dotStateOf, healthUrlFor, initialDots, probeDots } from '../src/gateway/dots';
import { branchRows, branchSteps, installCheckVisible, tunnelRowVisible, wizardBranchIds, wizardBranches, wizardPlan, WIZARD_BRANCH_STEP_ID } from '../src/connect/wizard';
import { clampPort, isHostname, isValidIpv4, ipInput, isRemoteTarget, lanUrl, portInput, portOr, remoteUrl, splitAddress } from '../src/connect/address';
import { PAIR_STATES, pairIdFrom, pairStatusUrl, parsePairState, runPairLogin, wizardLoginUrl } from '../src/connect/pairflow';
import { readStatusBody, stagedConnectionTest, TEST_MESSAGE_KEY } from '../src/connect/connectionTest';
import { buildSupportBundle, maskAddress, pushTimeline, supportText, TIMELINE_CAP } from '../src/connect/support';
import { DEFAULT_WIZARD_STATE, dismissPatch, normalizeWizardState, resumeStep, shouldAutoOpen, stepPatch, WIZARD_STATE_KEY } from '../src/connect/wizardSession';
import { deleteRoute, manualAdd, renameRoute, routeAt } from '../src/gateway/manage';
// 0.13.0 W4 — the boot state machine, its probe, and the Disconnect patch.
import { LOGIN_STEP, bootStage, disconnectPatch, hasStoredCredentials, probeCredentials } from '../src/boot';

// Most assertions below were written against the Portuguese copy, so the suite runs in PT
// explicitly. The language tests switch on purpose and always restore 'pt' afterwards.
setLanguage('pt');

/** Run `fn` in a given language, then put the suite's language back. */
async function inLanguage(language: 'en' | 'pt', fn: () => void | Promise<void>): Promise<void> {
  const before = getLanguage();
  setLanguage(language);
  try {
    await fn();
  } finally {
    setLanguage(before);
  }
}

type TestFn = () => void | Promise<void>;

/**
 * 0.12.0 — the sha256 of `shared/markdown-text.js`, which is ALSO the sha256 of the block inlined
 * into the desktop plugin's `desktop/plugin.js` between its two sentinels. Both harnesses carry this
 * one constant and both fail on drift, which is what keeps the phone and the roster saying the same
 * thing about `**bold**`. Regenerate it by running `scripts/vendor-markdown-text.sh` in the plugin
 * repo, which prints it.
 */
const MARKDOWN_TEXT_SHA256 = 'd68979838c656d2d0e570495e815c088d3e7cd7f59ded38193a9f8f6cdc1a0da';
/** The two files this release adds to the phone for Half D, and where the plugin repo lives. */
const MARKDOWN_TEXT_JS = join(process.cwd(), 'src', 'logic', 'markdown-text.js');
const MARKDOWN_TEXT_DTS = join(process.cwd(), 'src', 'logic', 'markdown-text.d.ts');
const PLUGIN_TREE = process.env.PERSONAE_PLUGIN_DIR ?? join(homedir(), 'Projects', 'hermes-desktop-plugins', 'personae');

/** The source of the ONE component this batch adds, for the shape assertions it deserves. */
const messageBodySource = (): string => readFileSync(join(process.cwd(), 'src', 'MessageBody.tsx'), 'utf8');

/** The plan of a source string, narrowed so a test can talk about its blocks. */
function firstParagraph(src: string, streaming = false): InlineNode[] {
  const block: BlockNode = parseBlocks(src, streaming)[0];
  assert.equal(block.t, 'p', `expected a paragraph for ${JSON.stringify(src)}, got ${block.t}`);
  return (block as { c: InlineNode[] }).c;
}

/**
 * The plan of a one-node source, and only the first node.
 *
 * `ul`/`ol` are overridden by hand because the contract's list member declares `t: 'ul' | 'ol'` — a
 * union — so `Extract<BlockNode, { t: 'ul' }>` resolves to `never`. Everything else narrows cleanly.
 */
type BlockKindMap = Omit<{ [K in BlockNode['t']]: Extract<BlockNode, { t: K }> }, 'ul' | 'ol'> & {
  ul: Extract<BlockNode, { items: BlockNode[][] }>;
  ol: Extract<BlockNode, { items: BlockNode[][] }>;
};
function firstBlock<K extends BlockNode['t']>(src: string, kind: K): BlockKindMap[K] {
  const block: BlockNode = parseBlocks(src)[0];
  assert.equal(block.t, kind, `expected ${kind} for ${JSON.stringify(src)}, got ${block.t}`);
  return block as BlockKindMap[K];
}
const tests: { name: string; fn: TestFn }[] = [];
let failures = 0;

function test(name: string, fn: TestFn): void {
  tests.push({ name, fn });
}

function approx(actual: number, expected: number, tolerance = 120): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ~${expected}, got ${actual}`);
}

async function expectApiError(fn: () => Promise<unknown>, check: (error: ApiError) => void): Promise<void> {
  try {
    await fn();
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected ApiError, got ${String(error)}`);
    check(error);
    return;
  }
  assert.fail('expected the call to reject, it resolved');
}


/** Open a bare WebSocket (no client wrapper) — used to prove the ticket rules on the wire. */
async function openRawSocket(url: string): Promise<{ send: (data: string) => void; close: () => void }> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket did not open')), 3000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('socket errored before opening'));
    };
  });
  return { send: (data: string) => socket.send(data), close: () => socket.close() };
}

async function expectRawSocketFailure(url: string): Promise<void> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('a refused upgrade must not open a socket')), 3000);
    socket.onopen = () => {
      clearTimeout(timer);
      reject(new Error('the socket opened with a spent ticket'));
    };
    socket.onerror = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onclose = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

// ─────────────────────────────────────────────────────────── SSE parser ──
test('sse: parses a named frame', () => {
  const parser = new SSEParser();
  const frames = parser.push('event: assistant.delta\ndata: {"delta":"olá"}\n\n');
  assert.equal(frames.length, 1);
  assert.equal(frames[0].event, 'assistant.delta');
  assert.deepEqual(JSON.parse(frames[0].data), { delta: 'olá' });
});

test('sse: holds a frame split across chunks', () => {
  const parser = new SSEParser();
  assert.equal(parser.push('event: assistant.delta\ndata: {"del').length, 0);
  assert.ok(parser.pending.includes('del'));
  const frames = parser.push('ta":"x"}\n\n');
  assert.equal(frames.length, 1);
  assert.deepEqual(JSON.parse(frames[0].data), { delta: 'x' });
});

test('sse: ignores keepalive comments and blank lines', () => {
  const parser = new SSEParser();
  const frames = parser.push(': keepalive\n\n\n\n: keepalive\n\n');
  assert.equal(frames.length, 0);
  assert.equal(parser.pending, '');
});

test('sse: handles CRLF and multiple frames in one chunk', () => {
  const parser = new SSEParser();
  const frames = parser.push('event: a\r\ndata: {"n":1}\r\n\r\nevent: b\r\ndata: {"n":2}\r\n\r\n');
  assert.deepEqual(frames.map((f) => f.event), ['a', 'b']);
});

test('sse: joins multi-line data and defaults an unnamed frame to "message"', () => {
  const frames = new SSEParser().push('data: one\ndata: two\n\n');
  assert.equal(frames[0].event, 'message');
  assert.equal(frames[0].data, 'one\ntwo');
});

test('sse: parseFrame rejects a frame with no data and drops unknown fields', () => {
  assert.equal(parseFrame('event: x\nretry: 100'), null);
  assert.equal(parseFrame('event: x\ndata: 1')?.event, 'x');
});


// ─────────────────────────────────── F3: thread details ──
// The 0.3.0 builder produced {kind:'tools', count, names} and nothing else, so "Ver detalhes"
// could only change a label. These tests pin the payloads now that they are carried.

const PNG = `data:image/png;base64,${Buffer.from('not-really-a-png').toString('base64')}`;

function msg(overrides: Record<string, unknown>): Record<string, unknown> {
  return { role: 'assistant', timestamp: 1_700_000_000, ...overrides };
}

test('f3: a tool run joins each call to its result by tool_call_id', () => {
  const items = buildItems([
    msg({ id: 'a1', content: 'vou ler o ficheiro', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }] }),
    msg({ id: 't1', role: 'tool', tool_call_id: 'call_1', tool_name: 'read_file', content: 'conteúdo do ficheiro' }),
    msg({ id: 'm2', content: 'está feito', timestamp: 1_700_000_010 }),
  ] as never);

  const tools = items.find((item) => item.kind === 'tools');
  assert.ok(tools && tools.kind === 'tools');
  assert.equal(tools.count, 1);
  assert.equal(tools.calls[0].id, 'call_1');
  assert.equal(tools.calls[0].name, 'read_file');
  assert.match(tools.calls[0].args, /"path": "README\.md"/, 'arguments are pretty-printed');
  assert.equal(tools.calls[0].result, 'conteúdo do ficheiro');
  assert.equal(tools.calls[0].ok, true);
  assert.deepEqual(tools.names, ['read_file']);
  // The surrounding bubbles are untouched.
  assert.equal(items.filter((item) => item.kind === 'message').length, 2);
});

test('f3: reasoning-only produces a Pensamento item and no tools item', () => {
  const items = buildItems([
    msg({ id: 'r1', content: '', reasoning: 'O utilizador quer as horas.' }),
    msg({ id: 'm2', content: 'São 14h', timestamp: 1_700_000_020 }),
  ] as never);
  const reasoning = items.find((item) => item.kind === 'reasoning');
  assert.ok(reasoning && reasoning.kind === 'reasoning');
  assert.equal(reasoning.text, 'O utilizador quer as horas.');
  assert.equal(items.filter((item) => item.kind === 'tools').length, 0, 'no calls, no tools row');
});

test('f3: reasoning_content is read too (the second field the gateway sends)', () => {
  assert.equal(reasoningText({ reasoning_content: 'pensamento' } as never), 'pensamento');
  assert.equal(reasoningText({ reasoning: '  espaço  ' } as never), 'espaço');
});

test('f3: an orphan tool result still renders instead of vanishing', () => {
  const items = buildItems([
    msg({ id: 't1', role: 'tool', tool_call_id: 'call_missing', tool_name: 'orphan_tool', content: 'resultado órfão' }),
  ] as never);
  const tools = items.find((item) => item.kind === 'tools');
  assert.ok(tools && tools.kind === 'tools');
  assert.equal(tools.calls.length, 1);
  assert.equal(tools.calls[0].id, 'call_missing');
  assert.equal(tools.calls[0].name, 'orphan_tool');
  assert.equal(tools.calls[0].result, 'resultado órfão');
});

test('f3: hidden scaffolding never renders — not as a bubble, not as a tool result', () => {
  const items = buildItems([
    msg({ id: 'h1', content: 'ruído de scaffolding', display_kind: 'hidden' }),
    msg({
      id: 'h2',
      content: '',
      display_kind: 'hidden',
      tool_calls: [{ id: 'call_hidden', function: { name: 'internal', arguments: '{}' } }],
    }),
    msg({ id: 'h3', role: 'tool', tool_call_id: 'call_hidden', tool_name: 'internal', content: 'segredo', display_kind: 'hidden' }),
    msg({ id: 'm1', content: 'visível', timestamp: 1_700_000_030 }),
  ] as never);
  assert.equal(items.length, 1, 'only the real bubble survives');
  assert.equal(items[0].kind, 'message');
  const serialized = JSON.stringify(items);
  assert.ok(!serialized.includes('scaffolding'), 'hidden text must not leak into the render list');
  assert.ok(!serialized.includes('call_hidden'), 'a hidden call must not become a tool row');
});

test('f3: two runs get distinct item keys — the screen keys its per-run expansion on them', () => {
  const items = buildItems([
    msg({ id: 'a1', tool_calls: [{ id: 'c1', function: { name: 'one', arguments: '{}' } }] }),
    msg({ id: 'a2', content: 'meio', timestamp: 1_700_000_005 }),
    msg({ id: 'a3', timestamp: 1_700_000_010, tool_calls: [{ id: 'c2', function: { name: 'two', arguments: '{}' } }] }),
  ] as never);
  const tools = items.filter((item) => item.kind === 'tools');
  assert.equal(tools.length, 2);
  assert.notEqual(tools[0].key, tools[1].key);
  const keys = items.map((item) => item.key);
  assert.equal(new Set(keys).size, keys.length, 'every key is unique, or Set-based state would collide');
});

test('f3: long arguments and results are truncated with a visible marker', () => {
  const long = 'x'.repeat(2000);
  const items = buildItems([
    msg({ id: 'a1', tool_calls: [{ id: 'c1', function: { name: 'big', arguments: JSON.stringify({ body: long }) } }] }),
    msg({ id: 't1', role: 'tool', tool_call_id: 'c1', tool_name: 'big', content: long }),
  ] as never);
  const tools = items.find((item) => item.kind === 'tools');
  assert.ok(tools && tools.kind === 'tools');
  assert.ok(tools.calls[0].args.length < long.length + 200);
  assert.match(tools.calls[0].args, /\(\+\d+ caracteres\)/);
  assert.match(String(tools.calls[0].result), /\(\+\d+ caracteres\)/);
});

test('f3: a failed result is marked, a normal one is not', () => {
  assert.equal(resultOk({ content: 'Error: ficheiro não encontrado' } as never), false);
  assert.equal(resultOk({ content: 'tudo bem' } as never), true);
  assert.equal(resultOk({ content: { error: 'boom' } } as never), false);
  assert.equal(resultOk({ content: '', finish_reason: null } as never), true, 'unknown is not a failure');
});

test('f3: prettyArgs survives a non-JSON argument string', () => {
  assert.equal(prettyArgs('não é json'), 'não é json');
  assert.equal(prettyArgs(''), '');
  assert.match(prettyArgs({ a: 1 }), /"a": 1/);
  assert.ok(truncate('abcdef', 3).startsWith('abc'));
});

// ─────────────────────────────────── F1: avatars ──

test('f1: the cache key is profile + size, and the monogram is the fallback', () => {
  assert.equal(avatarKey('cora', 28), 'personae.avatar.v1.28.cora');
  assert.notEqual(avatarKey('cora', 28), avatarKey('cora', 40));
  assert.equal(monogramFor('cora'), 'C');
  assert.equal(monogramFor('cora', 'Beta'), 'B');
  assert.equal(monogramFor(''), '?');
  assert.equal(AVATAR_SIZE, 62, '0.8.0 B: 54 × 1.15 = 62.1, taken down to a whole number');
  assert.equal(
    avatarKey('cora'),
    'personae.avatar.v1.62.cora',
    'the default size IS the row size, so a 54 px blob in AsyncStorage can never be served again',
  );
});

// ─────────────────────────────── 0.7.0 A: the roster row's measured geometry ──

test('0.7.0 A: the row is 54 / 16 / 70, the divider clears the avatar, and a long name fits', () => {
  const g = rosterRowGeometry();
  // SUPERSEDED IN 0.8.0 (phase B): this read `assert.equal(g.avatar, 54, ...)`. The operator asked
  // for faces 15% bigger, so the live value is 62 — see the 0.8.0 B test below.
  assert.equal(g.avatar, 62, '0.8.0 B: 54 → 62');
  assert.equal(g.avatarGap, 16, 'the reference gap between avatar and text');
  assert.equal(g.inset, 16, 'the reference inset');
  assert.equal(g.textX, g.inset + g.avatar + g.avatarGap, 'textX is DERIVED — it cannot drift from the three measured numbers');
  // SUPERSEDED IN 0.8.0 (phase A). This assertion read `assert.equal(g.height, 70, 'the reference
  // chat row 8:4771 is 360 × 70')` through 0.7.x. It moved to 76 for "more air between profile
  // rows"; the 0.8.0 A test below is the live one. Kept here so the move is visible in the history.
  assert.equal(g.height, 76, '0.8.0 A: 70 → 76, for more air between profile rows');
  assert.equal(g.height, g.linePitch * 2 + g.paddingVertical * 2, 'two 27 dp lines + padding make the height');
  assert.equal(g.dividerInset, 78, "the reference divider's own inset");
  // SUPERSEDED IN 0.8.0 (phase B): this demanded a strict `>` — "clears the avatar". At 62 dp the
  // face's right edge lands exactly ON 78, so the honest predicate is "does not sit under the face"
  // (>=). The divider is the cell's bottom border, drawn below the avatar, so flush is fine and the
  // 0.7.0 value is what the derivation keeps as its floor.
  assert.ok(g.dividerInset >= g.inset + g.avatar, 'the divider never starts under the avatar');
  assert.equal(g.titleSize, 19);
  assert.equal(g.previewSize, 18);
  // The widest profile name on this box is 15 characters (`example-profile`, measured 2026-10-11
  // and re-measured 2026-10-12 against the live /api/profiles: only `default` carries a
  // display_name, so every other row's label IS its profile name).
  const LONG = 'personae-mobile-cora';
  assert.equal(LONG.length, 20);
  assert.ok(titleFits('example-profile', g), 'the longest real profile name fits');
  // SUPERSEDED IN 0.8.0 (phase B): at a 62 dp face this 20-character string no longer fits — it
  // needs 190 dp of the 188 dp column, and 19 characters is the limit. The real names are 15
  // characters or fewer, so nothing on this box truncates; see the 0.8.0 B test.
  assert.ok(
    estimatedTextWidth(LONG, g.titleSize) > g.titleMaxWidth,
    '20 characters now overflow by 2 dp — the +8 dp the face took came out of the title column',
  );
  assert.ok(titleFits('personae-mobile-cod', g), '19 characters is the limit at 62 dp');
  // Falsifiable: the 26 dp the avatar took (28 → 54) had to come out of the CHROME. At the
  // reference's 19 dp title, the pre-0.7.0 age column (84 dp) would not have held this name.
  const withOldChrome = 360 - (16 + 54 + 16) - 6 - 84 - 4 - 12;
  assert.ok(
    estimatedTextWidth(LONG, g.titleSize) > withOldChrome,
    'the trimmed age column is load-bearing, not decoration',
  );
  assert.equal(ROW_CHROME.ageWidth, 56);
  assert.equal(ROW_WIDTH, 360);
  // A narrow phone is still not a truncation: the geometry is width-parametric.
  assert.ok(rosterRowGeometry(320).titleMaxWidth < g.titleMaxWidth);
  // SUPERSEDED IN 0.8.0 (phase B): this demanded >= 156 (16 characters at 54 dp). At 62 dp a 320 dp
  // canvas leaves 148 dp, i.e. 15 characters — still enough for the longest real name on this box.
  assert.ok(rosterRowGeometry(320).titleMaxWidth >= 143, 'even at 320 dp the column holds 15 characters');
  assert.ok(titleFits('example-profile', rosterRowGeometry(320)), 'and that is the longest real name');
});

test('0.7.0 A: the row is built from geometry.ts — no pre-0.7.0 magic numbers survive', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  assert.match(src, /rosterRowGeometry/, "the row's numbers come from the measured geometry module");
  assert.match(src, /props\.size \?\? AVATAR_SIZE/, 'Face defaults to the 54 dp avatar');
  assert.match(src, /marginLeft: ROW_METRICS\.dividerInset/, 'the divider is inset past the avatar');
  // SUPERSEDED IN 0.8.0 (phase C): this read `assert.match(src, /paddingLeft: ROW_METRICS\.textX/,
  // 'the sessions under a row align to the text column')`. The operator asked for a less indented
  // session list, so the sessions now align to the DOT column. See the 0.8.0 C test.
  assert.match(src, /paddingLeft: SESSION_METRICS\.dotX/, 'the sessions align to the dot column instead');
  assert.match(src, /minHeight: ROW_METRICS\.height/, 'the row cannot collapse below its height');
  assert.ok(
    !/size \?\? 32|width: 84|paddingLeft: 60|marginLeft: 60/.test(src),
    'the 32 dp face, the 84 dp age column and the 60 dp text offsets are gone',
  );
});

// ─────────────────────────────── 0.8.0 A: more air between profile rows ──

test('0.8.0 A: the profile cell is 76 dp — "a little bit more space between rows" is the height', () => {
  const g = rosterRowGeometry();
  assert.equal(g.paddingVertical, 11, 'the vertical padding moved 8 → 11 per side');
  assert.equal(g.height, 76, 'so the cell renders 76 dp');
  assert.ok(g.height > 70, 'it grew — 0.7.0 rendered a 70 dp cell');
  assert.ok(g.height < 80, 'and not so much that it reads as a layout bug (+8.6%)');
  assert.equal(g.linePitch, 27, 'the title/preview pitch is untouched');
  assert.equal(g.linePitch * 2 + g.paddingVertical * 2, g.height, 'the height is still exactly its parts');
  // What did NOT move: the horizontal inset, the divider inset, the avatar and the text sizes.
  assert.equal(g.inset, 16);
  assert.equal(g.dividerInset, 78);
  assert.equal(g.titleSize, 19);
  assert.equal(g.previewSize, 18);
  // The rise is parametric: a narrow phone gets the same air, and the same arithmetic.
  assert.equal(rosterRowGeometry(320).height, 76);
});

// ─────────────────────────────── 0.8.0 B: profile pictures 15% bigger ──

test('0.8.0 B: the face is 62 dp and every knock-on is DERIVED from it', () => {
  const g = rosterRowGeometry();
  assert.equal(AVATAR_SIZE, 62, '54 × 1.15 = 62.1, taken down to 62 so no face has a half-pixel edge');
  assert.equal(g.avatar, 62, 'the row draws the constant instead of restating the number');
  assert.equal(g.textX, 94, 'textX follows: 16 inset + 62 face + 16 gap');
  assert.equal(g.textX, g.inset + g.avatar + g.avatarGap, 'and it is still DERIVED, never a literal');
  assert.ok(g.dividerInset >= 78, 'the divider clears the face, whose right edge is at 16 + 62 = 78');
  assert.equal(g.dividerInset, Math.max(DIVIDER_REFERENCE_INSET, g.inset + g.avatar), 'derived, with 78 as the floor');
  // The departure from the Telegram reference measured for 0.7.0 is written down where the number
  // lives, so the next reader does not "fix" 62 back to 54.
  const src = readFileSync(join(process.cwd(), 'src', 'logic', 'avatars.ts'), 'utf8');
  assert.match(src, /DELIBERATE departure/, 'the departure from Telegram\'s 54 dp is recorded in avatars.ts');
  assert.match(src, /AVATAR_SIZE = 62/);
  const row = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  assert.match(row, /const G = rosterRowGeometry\(\)/, 'the two rows keep taking their numbers from geometry.ts');
});

test('0.8.0 B: cached art cannot survive the resize — avatarKey() carries the size', async () => {
  const written: Record<string, string> = {};
  const store = {
    getItem: async (key: string) => written[key] ?? null,
    setItem: async (key: string, value: string) => {
      written[key] = value;
    },
  };
  let calls = 0;
  const fetchOnce = async () => {
    calls += 1;
    return PNG;
  };
  // A 0.7.0 install leaves a 54 px blob behind; the 0.8.0 face must not be served it.
  const old = createAvatarCache({ store });
  assert.equal(await old.load('cora', 54, fetchOnce), PNG);
  assert.equal(written[avatarKey('cora', 54)], PNG, 'the 54 px blob is in the store');
  assert.equal(calls, 1);

  const fresh = createAvatarCache({ store });
  assert.equal(await fresh.load('cora', 62, fetchOnce), PNG, 'the new size is fetched, not inherited');
  assert.equal(calls, 2, 'the stale blob was not served for the 62 dp face');
  assert.equal(written[avatarKey('cora', 62)], PNG, 'and it caches under its own key');
  assert.equal(fresh.peek('cora', 62), PNG, 'so the next paint is served from memory');
  assert.equal(fresh.peek('cora', 54), null, 'while 54 is a different entry entirely');
});

test('0.8.0 B: the longest real profile label on this box still renders in full at 62 dp', () => {
  const g = rosterRowGeometry();
  let names: string[] = [];
  try {
    names = readdirSync(join(homedir(), '.hermes', 'profiles'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    /* not this box — the declared list below is the same one the live probe returned */
  }
  if (!names.length) {
    names = ['curator', 'lead-ops', 'personae-e2e', 'cora', 'default', 'example-profile', 'keeper', 'gray', 'host',
      'qa-coordinator', 'milo', 'marlow', 'max', 'onboarding-desk', 'product-guide', 'schuster', 'registry',
      'steven', 'style-scribe', 'tucker', 'verity', 'watchman'];
  }
  // `label: row.label || row.name` in the backend, and only `default` carries a display_name on the
  // live box — so the longest LABEL is the longest profile NAME.
  const longest = names.slice().sort((a, b) => b.length - a.length)[0] ?? 'default';
  assert.ok(longest.length >= 15, `this box really has a long-ish name (${longest}, ${longest.length} chars)`);
  assert.ok(
    titleFits(longest, g),
    `"${longest}" must not ellipsize: it needs ${estimatedTextWidth(longest, g.titleSize)} dp of ${g.titleMaxWidth} dp`,
  );
  assert.ok(titleFits(longest, rosterRowGeometry(320)), 'nor on a 320 dp phone');
});

// ─────────────────────────────── 0.8.0 C: less indent, the dot under the face ──

test('0.8.0 C: a session row is padded to the DOT column (x 30, centre 37), not the text column', () => {
  const s = sessionRowGeometry();
  const g = rosterRowGeometry();
  assert.equal(s.dotX, 30, 'the row starts at the dot column, not at 86/94');
  assert.equal(s.dotColumn, SESSION_DOT_COLUMN, 'the 0.7.0 dot column keeps its width');
  assert.equal(s.dotColumn, 14);
  assert.equal(s.dotCentre, 37, 'derived: 30 + 14 / 2');
  assert.equal(s.dotCentre, s.dotX + s.dotColumn / 2, 'so the centre cannot drift from the parts');
  assert.equal(s.gap, 8, 'the gap stays `space.sm`, the one the row already used');
  assert.equal(s.textX, 52, 'so the title starts at 30 + 14 + 8');
  assert.ok(s.textX >= 48 && s.textX <= 56, 'and it lands in the 48-56 band the design names');
  // 0.8.0's own comparison; 0.7.0 padded a session row to its text column of 86.
  assert.equal(86 - s.textX, 34, '34 dp less indented than 0.7.0');
  assert.equal(g.textX - s.textX, 42, 'and 42 dp less than the profile text column is now');
});

test('0.8.0 C: the dot sits under the picture, offset to the left of its centre', () => {
  const s = sessionRowGeometry();
  const g = rosterRowGeometry();
  const centre = g.inset + g.avatar / 2;
  // The brief for this phase says "the face spans [16, 78] at 62 dp, centre 43" and concludes the dot
  // is 6 dp left of it. THAT ARITHMETIC IS STALE: 16 + 62 = 78, so the centre is 47 — 43 was the
  // centre of 0.7.0's 54 dp face (16 + 27). The face grew in phase B, the dot column did not move,
  // and the offset is therefore 10 dp. The operator's "offset a bit to the left" holds either way;
  // the binding numbers (x 30 / centre 37 / text in [48,56]) are asserted in the test above.
  assert.equal(centre, 47, 'the 62 dp face spans [16, 78], so its centre is 47 (not 43)');
  assert.equal(faceCentre(g), centre, 'and the helper agrees instead of restating the number');
  assert.equal(centre - s.dotCentre, 10, 'the dot centre is 10 dp left of the face centre');
  // Under the picture, not beside it: the dot's box falls inside the face's box on the x axis.
  assert.ok(s.dotX >= g.inset, 'the dot column starts no further left than the face');
  assert.ok(s.dotX + s.dotColumn <= g.inset + g.avatar, 'and the whole dot column is under the face');
  assert.ok(s.dotCentre < centre, 'strictly left of centre, never right of it');
  assert.ok(s.dotCentre > g.inset, 'but still inside the face, not hanging off its left edge');
});

test('0.8.0 C: the wiring is the geometry — both row species share the column', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  assert.match(src, /sessionRowGeometry/, 'the session row takes its numbers from geometry.ts');
  assert.match(src, /paddingLeft: SESSION_METRICS\.dotX/, 'left padding is the dot column');
  assert.match(src, /sessionDot: \{ width: SESSION_METRICS\.dotColumn/, 'the dot column keeps its width');
  assert.match(src, /gap: SESSION_METRICS\.gap/);
  // The clock glyph for automatic runs lives INSIDE the same sessionDot view, so cron rows line up
  // with conversation rows instead of drifting to their own column.
  assert.match(src, /<View style=\{styles\.sessionDot\}>/, 'one dot column for both row species');
  assert.match(src, /time-outline/, 'automatic runs swap the dot for the clock in that same column');
  assert.ok(!/paddingLeft: ROW_METRICS\.textX/.test(src), 'the old text-column indent is gone, not shadowed');
});

// ─────────────────── 0.8.0 D: the list shows conversations, and Settings decides ──

test('0.8.0 D: the defaults are conversations ON, job runs OFF', () => {
  // SUPERSEDED IN 0.9.1 (S4.2): this read the two-boolean `{sessions, automatic}`. There are four
  // buckets now — cron, webhook and one-shot runs each have their own — so the defaults name all four.
  assert.deepEqual(DEFAULT_SESSION_TYPES, { sessions: true, cron: false, webhook: false, oneshot: false });
  assert.deepEqual(DEFAULT_SETTINGS.sessionTypes, DEFAULT_SESSION_TYPES, 'a fresh install gets them');
  assert.deepEqual(SESSION_TYPE_DEFAULT, { sessions: true, cron: false, webhook: false, oneshot: false }, 'and so does a missing key');
  // A missing key falls back to ITS bucket's default, never to a blanket `true`.
  assert.equal(sessionTypeEnabled('sessions', null), true);
  for (const type of ['cron', 'webhook', 'oneshot'] as const) {
    assert.equal(sessionTypeEnabled(type, null), false, `${type} is off when nothing is stored`);
    assert.equal(sessionTypeEnabled(type, {} as never), false);
  }
  assert.equal(anySessionType(null), true, 'no settings object is not "everything off"');
  // The filter itself — the one the feed and Phase H's watcher both call. Both of these rows are RUNS.
  const rows: { id: string; source: string }[] = [{ id: 'a', source: 'cron' }, { id: 'b', source: 'oneshot' }];
  assert.deepEqual(filterSessionTypes(rows, DEFAULT_SESSION_TYPES).map((row) => row.id), [], 'no run type is on by default');
  assert.equal(filterSessionTypes(rows, null).length, 2, 'no opinion passes everything through');
  assert.equal(filterSessionTypes(rows, { sessions: true, cron: true, webhook: true, oneshot: true }).length, 2);
});

test('0.8.0 D: a 0.7.0 stored blob with no sessionTypes key loads with the defaults', async () => {
  __resetStoreProbe();
  const { storeSet } = await import('../src/storage');
  // The exact shape 0.7.0 wrote: no `sessionTypes` key anywhere.
  await storeSet(
    'personae.settings.v1',
    JSON.stringify({
      baseUrl: 'http://10.0.0.15:9119',
      surface: 'dashboard',
      profiles: ['cora'],
      model: '',
      language: 'pt',
      autoConnect: true,
      openTailscaleOnFailure: true,
    }),
  );
  const loaded = await loadSettings();
  assert.deepEqual(loaded.sessionTypes, { sessions: true, cron: false, webhook: false, oneshot: false }, 'defaults, not undefined');
  assert.equal(loaded.autoConnect, true, 'and the stored values still survive');
  assert.deepEqual(loaded.profiles, ['cora']);
  // 0.9.1 S4.1: this read `assert.equal(loaded.language, 'pt')`. The blob above still carries a
  // `language` key on purpose — it is the shape 0.7.0 wrote — and nothing reads it any more.
  assert.equal('language' in (loaded as unknown as Record<string, unknown>), false);
  // It round-trips: the next save writes the key, and an explicit choice is preserved.
  await saveSettings({ ...loaded, sessionTypes: { sessions: false, cron: true, webhook: true, oneshot: true } });
  assert.deepEqual((await loadSettings()).sessionTypes, { sessions: false, cron: true, webhook: true, oneshot: true });
  // A half-written key must not take the other buckets down with it.
  await storeSet('personae.settings.v1', JSON.stringify({ sessionTypes: { sessions: false } }));
  assert.deepEqual((await loadSettings()).sessionTypes, { sessions: false, cron: false, webhook: false, oneshot: false });
  await storeSet('personae.settings.v1', JSON.stringify({ sessionTypes: 'junk' }));
  assert.deepEqual((await loadSettings()).sessionTypes, { sessions: true, cron: false, webhook: false, oneshot: false });
  // 0.9.1 S4.2 — THE MIGRATION, in one line: 0.8.0's `automatic: true` bundled cron, webhooks AND
  // one-shots, so it means all three ON (see the S4.2 test for the full both-directions proof).
  assert.deepEqual(normalizeSessionTypes({ automatic: true }), { sessions: true, cron: true, webhook: true, oneshot: true });
  __resetStoreProbe();
});

test('0.8.0 D: an UNKNOWN source counts as a conversation — fail-open, with its own test', () => {
  // SUPERSEDED IN 0.9.1 (S4.2): `oneshot` used to be the example here — a source the app had never
  // heard of, which had to be treated as a conversation. the user has since asked for it BY NAME, so it
  // has its own bucket now (asserted below and in the S4.2 test). THE RULE IS UNCHANGED, and is pinned
  // here against a source the app genuinely does not know.
  assert.equal(sessionTypeOf({ source: 'brand-new-source' } as never), 'sessions');
  assert.equal(sessionTypeOf({ source: '' } as never), 'sessions');
  assert.equal(sessionTypeOf({} as never), 'sessions');
  assert.equal(sessionTypeOf(null), 'sessions');
  assert.equal(sessionTypeOf(undefined), 'sessions');
  assert.equal(sessionVisible({ source: 'brand-new-source' } as never, DEFAULT_SESSION_TYPES), true, 'it shows by default');
  // A run source is exact, it maps to its OWN bucket, and it is case-insensitive like `isAutomatic` is.
  const runBuckets: [string, string][] = [
    ['cron', 'cron'],
    ['cron_output', 'cron'],
    ['webhook', 'webhook'],
    ['oneshot', 'oneshot'],
    ['CRON', 'cron'],
    [' Webhook ', 'webhook'],
  ];
  for (const [source, bucket] of runBuckets) {
    assert.equal(sessionTypeOf({ source } as never), bucket, `${source} is a ${bucket} run`);
    assert.equal(sessionVisible({ source } as never, DEFAULT_SESSION_TYPES), false, `${source} is hidden by default`);
  }
  // An unknown source is a conversation even when the user has hidden conversations — that is the
  // user's own choice about the conversation bucket, not the classifier failing open.
  assert.equal(
    sessionVisible({ source: 'brand-new-source' } as never, { sessions: false, cron: true, webhook: true, oneshot: true }),
    false,
  );
});

test('0.8.0 D: ONE classifier — the classification exists in exactly one file', () => {
  // §5: "Session-type classification exists in more than one place" is a fail. The source of truth
  // is `NON_CONVERSATION_SOURCES`, so this walks the app's own sources and insists it is read in
  // exactly one of them.
  const root = join(process.cwd(), 'src');
  const readers: string[] = [];
  /** The token in a CODE line — a comment that names it is prose, not a second classifier. */
  const readsIt = (source: string) =>
    source
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim();
        return !trimmed.startsWith('*') && !trimmed.startsWith('//') && !trimmed.startsWith('/*');
      })
      .join('\n')
      .includes('NON_CONVERSATION_SOURCES');
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(entry.name)) continue;
      if (readsIt(readFileSync(full, 'utf8'))) readers.push(full.replace(`${process.cwd()}/`, ''));
    }
  };
  walk(root);
  assert.deepEqual(readers, ['src/logic/rosterFeed.ts'], 'exactly one module classifies a session');
  const feed = readFileSync(join(root, 'logic', 'rosterFeed.ts'), 'utf8');
  assert.match(feed, /export function sessionTypeOf/, 'and it exports the classifier the list and the watcher share');
  /** The same "code, not prose" filter, for the two modules that must NOT carry the rule. */
  const codeOnly = (source: string) =>
    source
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim();
        return !trimmed.startsWith('*') && !trimmed.startsWith('//') && !trimmed.startsWith('/*');
      })
      .join('\n');
  // `settings.ts` may carry the TYPE and the defaults; it must never carry a second copy of the RULE.
  // SUPERSEDED IN 0.9.1 (S4.2): this read `!/cron/i.test(...)`, which the four bucket NAMES now trip —
  // `cron`/`webhook`/`oneshot` are type keys, and naming a bucket is not classifying a session. The
  // rule is a mapping from a session's SOURCE to a bucket, so that is what must be absent here.
  const settingsTypes = codeOnly(readFileSync(join(root, 'settings.ts'), 'utf8'));
  assert.ok(
    !/sessionTypeOf|isAutomatic|NON_CONVERSATION_SOURCES|RUN_SOURCES/.test(settingsTypes),
    'settings.ts: the type, never the rule',
  );
  assert.ok(!/\.source/.test(settingsTypes), 'and it never looks at a session at all');
  // `useRoster` legitimately names the wire's `cron` SLICE (`slices.cron`); what it must not do is
  // classify a session itself. It delegates: `buildRoster` applies the filter and the hook only asks
  // whether any type is on.
  const hook = codeOnly(readFileSync(join(root, 'roster', 'useRoster.ts'), 'utf8'));
  assert.ok(!/isAutomatic|sessionTypeOf|webhook/.test(hook), 'useRoster.ts: it asks the filter, it does not re-implement it');
  assert.match(hook, /anySessionType/, 'and it asks whether ANY type is on');
  assert.match(hook, /sessionTypes,/, 'and it hands the setting to buildRoster');
});

test('0.8.0 D: the list draws the checked types and explains the ones it hides', () => {
  const contacts = [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }];
  const sessions = [
    { id: 'chat-1', profile: 'cora', source: 'desktop', preview: 'uma conversa', last_active: 1_700_000_500 },
    { id: 'oneshot-1', profile: 'cora', source: 'oneshot', preview: 'uma execução pontual', last_active: 1_700_000_400 },
    { id: 'cron-1', profile: 'cora', source: 'cron', title: 'Schuster - Daily Digest', last_active: 1_700_000_300 },
    { id: 'hook-1', profile: 'cora', source: 'webhook', title: 'GitHub hook', last_active: 1_700_000_200 },
  ];

  // The DEFAULT view: conversations only. SUPERSEDED IN 0.9.1 (S4.2): the one-shot run used to be
  // drawn here because `oneshot` was an unknown source; now it is a RUN and its own type is off.
  const byDefault = buildRoster({ contacts, sessions: sessions as never[], expanded: ['cora'], sessionTypes: DEFAULT_SESSION_TYPES, now: 1_700_000_000_000 });
  assert.deepEqual(byDefault.rows[0].sessions.map((hit) => hit.sessionId), ['chat-1'], 'the conversation, and nothing else');
  assert.equal(byDefault.rows[0].automatic.length, 0, 'no run rows under the profile');
  assert.equal(byDefault.automaticSeen, 3, 'the three runs were there…');
  assert.equal(byDefault.automaticHidden, 3, '…and the model says they are hidden, so the screen can say why');
  // The profile row's preview describes what is ON the list.
  assert.equal(byDefault.rows[0].preview, 'uma conversa');

  // Opting in brings them back — same column, marked automatic.
  const opted = buildRoster({ contacts, sessions: sessions as never[], expanded: ['cora'], sessionTypes: { sessions: true, cron: true, webhook: true, oneshot: true }, now: 1_700_000_000_000 });
  assert.equal(opted.rows[0].automatic.length, 3, 'cron, webhook and one-shot runs are all drawn');
  assert.equal(opted.automaticHidden, 0);

  // Conversations off, runs on: the mirror image, and the preview follows the visible set.
  const runsOnly = buildRoster({ contacts, sessions: sessions as never[], expanded: ['cora'], sessionTypes: { sessions: false, cron: true, webhook: true, oneshot: true }, now: 1_700_000_000_000 });
  assert.deepEqual(runsOnly.rows[0].sessions, [], 'no conversations drawn');
  assert.equal(runsOnly.rows[0].automatic.length, 3);
  assert.equal(runsOnly.rows[0].preview, '', 'and no conversation preview is advertised');

  // No opinion (the 0.7.0 call sites) still shows the runs: the filter is opt-in.
  const noOpinion = buildRoster({ contacts, sessions: sessions as never[], expanded: ['cora'], now: 1_700_000_000_000 });
  assert.equal(noOpinion.rows[0].automatic.length, 3);
  assert.equal(noOpinion.automaticHidden, 0, 'nothing is hidden unless the setting says so');

  // 0.9.1 S4.2 — EACH BOX FILTERS ITS OWN KIND. The four cases, one at a time:
  const only = (partial: Partial<typeof DEFAULT_SESSION_TYPES>) => {
    const types = { sessions: false, cron: false, webhook: false, oneshot: false, ...partial };
    const model = buildRoster({ contacts, sessions: sessions as never[], expanded: ['cora'], sessionTypes: types, now: 1_700_000_000_000 });
    return model.rows[0].automatic.map((hit) => hit.sessionId);
  };
  assert.deepEqual(only({ cron: true }), ['cron-1'], 'cron shows cron runs and nothing else');
  assert.deepEqual(only({ webhook: true }), ['hook-1'], 'webhooks show webhook runs and nothing else');
  assert.deepEqual(only({ oneshot: true }), ['oneshot-1'], 'one-shots show one-shot runs and nothing else');
  assert.deepEqual(only({ cron: true, webhook: true }), ['cron-1', 'hook-1'], 'two boxes, two kinds');
  assert.deepEqual(only({ sessions: true }), [], 'conversations on draws no runs at all');
});

test('0.8.0 D: all four types off is a legal state that names itself', () => {
  // SUPERSEDED IN 0.9.1 (S4.2): this was "both checkboxes off", over the two-boolean shape. Same rule,
  // four rows now — and the ROWS ARE ONE PER KIND, in the user's order (sessions, cron, webhooks, one-shots).
  const off = { sessions: false, cron: false, webhook: false, oneshot: false };
  assert.equal(anySessionType(off), false);
  assert.equal(anySessionType({ sessions: true, cron: false, webhook: false, oneshot: false }), true);
  assert.equal(anySessionType({ sessions: false, cron: false, webhook: false, oneshot: true }), true, 'one run type on is enough');
  assert.deepEqual(
    sessionTypeChoices(off),
    [
      { id: 'sessions', enabled: false },
      { id: 'cron', enabled: false },
      { id: 'webhook', enabled: false },
      { id: 'oneshot', enabled: false },
    ],
    'the four rows Settings renders, in order',
  );
  assert.deepEqual(sessionTypeChoices(DEFAULT_SESSION_TYPES), [
    { id: 'sessions', enabled: true },
    { id: 'cron', enabled: false },
    { id: 'webhook', enabled: false },
    { id: 'oneshot', enabled: false },
  ]);
  const model = buildRoster({
    contacts: [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }],
    sessions: [{ id: 'chat-1', profile: 'cora', source: 'desktop', preview: 'x', last_active: 1 }] as never[],
    expanded: ['cora'],
    sessionTypes: off,
    now: 1_700_000_000_000,
  });
  assert.deepEqual(model.rows[0].sessions, []);
  assert.equal(model.rows[0].automatic.length, 0);
  // The copy exists in BOTH tables, and says what to do — never a blank screen.
  for (const language of ['en', 'pt'] as const) {
    const table = stringsFor(language).roster.types;
    assert.ok(table.noneTitle.trim().length > 0, `${language}: the empty state has a title`);
    assert.ok(table.noneBody.trim().length > 0, `${language}: and an explanation`);
    assert.ok(table.noneAction.trim().length > 0, `${language}: and the way out`);
    assert.ok(table.hidden(2).length > 0);
  }
  assert.match(stringsFor('en').roster.types.noneTitle, /[Ss]ession types/);
  assert.match(stringsFor('pt').roster.types.noneTitle, /tipo de sessão/);
  const screen = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
  assert.match(screen, /roster\.typesAllOff/, 'the roster screen renders that state');
  assert.match(screen, /t\.roster\.types\.noneTitle/, 'with the copy, not a literal');
});

test('0.8.0 D: search still reaches a session the type filter hides', () => {
  const contacts = [
    { name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null },
    { name: 'schuster', label: 'Schuster', isDefault: false, hasAvatar: null },
  ];
  const sessions = [
    { id: 'chat-1', profile: 'cora', source: 'desktop', title: 'aaaa', preview: 'orçamento do plugin', last_active: 1_700_000_500 },
    { id: 'cron-1', profile: 'schuster', source: 'cron', title: 'orçamento diário', last_active: 1_700_000_300 },
  ];
  const search = searchRoster({ needle: 'orçamento', profiles: contacts, sessions: sessions as never[] });
  // Conversations OFF: the default view is empty, and the search still finds the conversation.
  const model = buildRoster({
    contacts,
    sessions: sessions as never[],
    expanded: [],
    search,
    sessionTypes: { sessions: false, cron: true, webhook: true, oneshot: true },
    now: 1_700_000_000_000,
  });
  const hits = model.rows.flatMap((row) => row.sessions.map((hit) => hit.sessionId));
  assert.deepEqual(hits, ['chat-1'], 'a hidden conversation is still reachable by search');
  // And the honest other half, stated as a test rather than left implicit: the run is NOT in the
  // search corpus, because `searchRoster` has only ever swept conversations (0.5.0 behaviour, pinned
  // by the `feed:` tests). Turning a type off therefore never REDUCES what search can find.
  assert.ok(!hits.includes('cron-1'), 'the cron run was never searchable, filter or no filter');
});

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.0 W2 — ONE SESSION, ONE ROW. The feed concatenated the recents slice with the profile's
  // lazily-loaded page (`useRoster.ts` `openProfile`, LAZY_PAGE 25) and never deduped by id, so a
  // profile's newest sessions were drawn twice — two rows, one React key. Pull-to-refresh "fixed" it
  // only by dropping the page and never re-fetching it, which is data loss with the same root.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.14.0 W2: a session the recents slice AND the profile page both list is drawn ONCE, under ONE key', () => {
    const now = 1_700_000_000_000;
    const contacts = [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }];
    /** The recents slice — it already carries this profile's newest session. */
    const recents = [
      { id: 'dup-1', profile: 'cora', source: 'desktop', title: 'A mesma', last_active: 1_700_000_300 },
      { id: 'recent-2', profile: 'cora', source: 'desktop', title: 'Só nos recents', last_active: 1_700_000_200 },
    ];
    /** The profile's OWN page, fetched when the row was opened — it overlaps by construction. */
    const page = [
      { id: 'dup-1', profile: 'cora', source: 'desktop', title: 'A mesma', last_active: 1_700_000_300 },
      { id: 'page-3', profile: 'cora', source: 'desktop', title: 'Só na página', last_active: 1_700_000_250 },
    ];
    const build = (loaded: Record<string, unknown[]>) =>
      buildRoster({
        contacts,
        sessions: recents as never[],
        loaded: loaded as never,
        expanded: ['cora'],
        perProfile: 10,
        now,
      });
    const row = (model: ReturnType<typeof buildRoster>) => model.rows.find((entry) => entry.name === 'cora');

    const model = build({ cora: page });
    const ids = row(model)!.sessions.map((hit) => hit.sessionId);
    assert.deepEqual(
      ids.filter((id) => id === 'dup-1').length,
      1,
      'the session BOTH lists carry is drawn exactly once',
    );
    assert.equal(new Set(ids).size, ids.length, 'and no id is drawn twice at all');
    assert.equal(ids.length, 3, 'the total is the number of UNIQUE sessions — the page keeps its own rows too');
    assert.ok(ids.includes('page-3'), 'the page\'s other session is NOT lost by the dedupe');

    // the row KEY is the pair the duplicate collided on, so it must be unique too
    const keys = row(model)!.sessions.map((hit) => `session:${row(model)!.name}:${hit.sessionId}`);
    assert.equal(new Set(keys).size, keys.length, 'one row per React key');

    // ORDER: the surviving row keeps the position the recents slice gave it
    const recentsOnly = row(build({}))!.sessions.map((hit) => hit.sessionId);
    assert.equal(
      ids.indexOf('dup-1'),
      recentsOnly.indexOf('dup-1'),
      'the row the recents slice placed does not move down because a page also lists it',
    );
    assert.deepEqual(ids, ['dup-1', 'page-3', 'recent-2'], 'activity order, over the UNIQUE set');

    // and the merge is the only writer: no cap changed, no key rewritten
    assert.equal(row(model)!.sessions.length, 3, 'perProfile is 10 and 3 unique sessions fit');
  });

  test('0.14.0 W2: refresh means FRESH, not less - it re-fetches the pages it drops, ONCE each', async () => {
    // (a) WHICH pages: the open ones whose page is being dropped, and only those
    assert.deepEqual(pagesToRefetch(['cora', 'beta'], ['cora']), ['cora'], 'an open profile with a page in hand');
    assert.deepEqual(pagesToRefetch(['cora'], ['beta']), [], 'a page for a CLOSED profile is not re-fetched');
    assert.deepEqual(pagesToRefetch(['cora'], []), [], 'an open profile that never loaded has nothing to re-fetch');
    assert.deepEqual(pagesToRefetch(['cora', 'beta'], ['cora', 'beta']).sort(), ['beta', 'cora'], 'both open pages, when both are open');

    // (b) the re-fetch itself, against a counting fake backend
    const now = 1_700_000_000_000;
    const contacts = [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }];
    const recents = [{ id: 'recent-2', profile: 'cora', source: 'desktop', title: 'Recents only', last_active: 1_700_000_200 }];
    const page = [
      { id: 'dup-1', profile: 'cora', source: 'desktop', title: 'A mesma', last_active: 1_700_000_300 },
      { id: 'page-3', profile: 'cora', source: 'desktop', title: 'Só na página', last_active: 1_700_000_250 },
    ];
    const calls: string[] = [];
    const fetched = await refetchPages(
      async (name, limit) => {
        calls.push(`${name}:${limit}`);
        return page as never[];
      },
      pagesToRefetch(['cora'], ['cora']),
      25,
    );
    assert.deepEqual(calls, ['cora:25'], 'exactly ONE profileSessions call, with LAZY_PAGE');
    assert.equal(fetched.cora.length, 2, 'and the page comes back');
    const refreshed = buildRoster({
      contacts,
      sessions: recents as never[],
      loaded: fetched as never,
      expanded: ['cora'],
      perProfile: 10,
      now,
    });
    const ids = refreshed.rows.find((entry) => entry.name === 'cora')!.sessions.map((hit) => hit.sessionId);
    assert.ok(ids.includes('page-3'), 'so a refreshed roster still contains the page\'s rows — today it dropped them');
    assert.ok(ids.includes('dup-1') && ids.includes('recent-2'), 'and the recents rows, and the shared one');
    // a page that cannot load is ABSENT, never an empty row
    const missing = await refetchPages(async () => {
      throw new Error('offline');
    }, ['cora'], 25);
    assert.deepEqual(Object.keys(missing), [], 'a failed page is not an empty page');

    // (c) the wiring: ONE helper decides, the refresh awaits it alongside loadAll, and the lazy
    //     on-open rule is untouched
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    const refreshAt = hook.indexOf('const refresh = useCallback');
    assert.ok(refreshAt > 0, 'the refresh is still there');
    const refreshBody = hook.slice(refreshAt, hook.indexOf('const createSession = useCallback', refreshAt));
    assert.match(
      refreshBody,
      /pagesToRefetch\(expandedNames\(prefs\), Object\.keys\(loaded\)\)/,
      'the pages needed are decided by the ONE helper',
    );
    assert.match(refreshBody, /fetchPages\(wanted\)/, 'and they are actually re-fetched');
    assert.match(refreshBody, /await Promise\.all\(\[/, 'alongside loadAll, not instead of it');
    assert.match(refreshBody, /setLoaded\(pages\)/, 'and the result lands in `loaded`');
    assert.ok(
      refreshBody.indexOf('setLoaded({})') < refreshBody.indexOf('await Promise.all(['),
      'the pages are dropped first and re-fetched after — never cleared and forgotten',
    );
    assert.match(hook, /if \(!opening \|\| loaded\[name\] \|\| !backend\.hasProfiles\) return;/, 'openProfile stays lazy-on-open');
    assert.match(hook, /perProfile: 10/, 'the display cap is untouched');
    assert.match(hook, /const LAZY_PAGE = 25;/, 'and so is the page size');
  });

// ─────────────────── 0.8.0 E: slide a row left for archive and delete ──

test('0.8.0 E: the claim predicate — a tap never opens a row, a scroll is never eaten', () => {
  // The predicate the whole feature hangs on: horizontal AND clearly more horizontal than vertical.
  assert.equal(shouldClaim(0, 0), false, 'a tap');
  assert.equal(shouldClaim(3, 0), false, 'a twitch');
  assert.equal(shouldClaim(7, 0), false, 'just under the 8 dp floor');
  assert.equal(shouldClaim(9, 0), true, 'past the floor, with no vertical component');
  assert.equal(shouldClaim(-9, 0), true, 'either direction is claimed; only left opens');
  assert.equal(shouldClaim(6, 40), false, 'a vertical scroll steals nothing');
  assert.equal(shouldClaim(20, 20), false, '45° is a scroll, not a slide (20 < 1.2 × 20)');
  assert.equal(shouldClaim(25, 20), true, '25 > 24 and > 8 — claimed');
  assert.equal(SWIPE.claimDx, 8);
  assert.equal(SWIPE.claimRatio, 1.2);
  assert.equal(shouldClaim(SWIPE.claimRatio * 10, 10), false, 'the ratio is exclusive at the boundary');
  assert.equal(shouldClaim(SWIPE.claimRatio * 10 + 0.1, 10), true);
});

test('0.8.0 E: the drag is clamped to the reveal, and the release settles by distance or flick', () => {
  assert.equal(SWIPE.revealWidth, 152, 'two 76 dp buttons');
  assert.equal(SWIPE.revealWidth / 2, 76);
  assert.equal(clampDrag(0), 0);
  assert.equal(clampDrag(-50), -50);
  assert.equal(clampDrag(-300), -152, 'never past the buttons');
  assert.equal(clampDrag(40), 0, 'a right-drag cannot pull the row off its own left edge');
  assert.equal(restX(true), -152);
  assert.equal(restX(false), 0);

  assert.equal(settle(0, 0), 'closed', 'a tap settles closed');
  assert.equal(settle(-20, 0), 'closed', 'not far enough');
  assert.equal(settle(-60, 0), 'open', 'past 35% of the reveal');
  assert.equal(settle(-152, 0), 'open');
  assert.equal(settle(-10, -0.5), 'open', 'a left flick opens however short it was');
  assert.equal(settle(-140, 0.5), 'closed', 'a right flick closes however far it had gone');
  assert.equal(SWIPE.openThreshold, 0.35);
  // Released from an OPEN row: the base position is what counts, not the raw drag.
  assert.equal(settle(restX(true) + 140, 0), 'closed', 'dragged most of the way back');
  assert.equal(settle(restX(true) + 40, 0), 'open', 'dragged back a little');
});

test('0.8.0 E: exactly one row is open, and a fresh one is never armed', () => {
  let state = CLOSED_SWIPE;
  assert.equal(isOpen(state, 'a'), false);
  state = openRow(state, 'a');
  assert.equal(isOpen(state, 'a'), true);
  assert.equal(isOpen(state, 'b'), false);
  state = openRow(state, 'b');
  assert.equal(state.openId, 'b', 'opening another closes the first — one at a time');
  assert.equal(isOpen(state, 'a'), false);
  assert.equal(state.armedId, null, 'and a newly opened row starts un-armed');
  // Closing is scoped: a stale row cannot close a fresh one.
  assert.deepEqual(closeIfOpen(state, 'a'), state, 'a row that is not open closes nothing');
  assert.deepEqual(closeIfOpen(state, 'b'), CLOSED_SWIPE);
  assert.deepEqual(closeRow(), CLOSED_SWIPE, 'and a scroll closes everything');
});

test('0.8.0 E: delete is TWO steps — arm, then confirm — and arming keeps the row open', () => {
  let state = openRow(CLOSED_SWIPE, 'row-1');
  assert.equal(confirmDelete(state, 'row-1'), false, 'an un-armed tap can never delete');
  state = armDelete(state, 'row-1');
  assert.equal(isArmed(state, 'row-1'), true);
  assert.equal(state.openId, 'row-1', 'arming must NOT dismiss the swipe — the confirm stays visible');
  assert.equal(confirmDelete(state, 'row-1'), true, 'the second tap is the one that runs');
  // The armed state is escapable, three ways, and every one leaves the row shut or un-armed.
  assert.deepEqual(disarm(state), { openId: 'row-1', armedId: null }, 'back out, keep looking');
  assert.equal(isArmed(disarm(state), 'row-1'), false);
  assert.deepEqual(closeRow(), CLOSED_SWIPE, 'scroll away');
  assert.deepEqual(openRow(CLOSED_SWIPE, 'row-2').armedId, null, 'open another');
  // A confirm aimed at a row that is not armed, or not open, is refused.
  assert.equal(confirmDelete(armDelete(CLOSED_SWIPE, 'row-1'), 'row-2'), false, 'never the wrong row');
  assert.equal(confirmDelete({ openId: 'row-2', armedId: 'row-1' }, 'row-2'), false, 'open is not enough');
});

test('0.8.0 E: the gateway surface renders BOTH verbs disabled, with the real reason', () => {
  const archiveDash = actionAvailability('dashboard', 'archive');
  const deleteDash = actionAvailability('dashboard', 'delete');
  assert.deepEqual(archiveDash, { enabled: true, reason: '' }, 'the dashboard runs both');
  assert.deepEqual(deleteDash, { enabled: true, reason: '' });
  // The :9222 surface answers 501 for these two verbs (src/api/backend.ts), so the button says the
  // same sentence the call would have returned.
  const archiveGw = actionAvailability('gateway', 'archive');
  const deleteGw = actionAvailability('gateway', 'delete');
  assert.equal(archiveGw.enabled, false);
  assert.equal(deleteGw.enabled, false);
  assert.equal(archiveGw.reason, t.errors.archiveUnsupported);
  assert.equal(deleteGw.reason, t.errors.deleteUnsupported);
  // The suite runs in PT, so the reason is the PT sentence — and the EN table says the same thing.
  assert.equal(archiveGw.reason, stringsFor('pt').errors.archiveUnsupported, 'in the interface language');
  assert.match(stringsFor('en').errors.archiveUnsupported, /not supported/);
  assert.ok(archiveGw.reason.trim().length > 0, 'a disabled button always carries a reason');
  // And the accessibility list offers nothing it cannot do: an action that silently fails is the
  // one outcome this repo forbids.
  assert.deepEqual(rowAccessibilityActions('gateway'), []);
  const dash = rowAccessibilityActions('dashboard');
  assert.deepEqual(dash.map((action) => action.name), ['archive', 'delete']);
  assert.equal(dash[0].label, t.roster.swipe.archive);
  assert.equal(dash[1].label, t.roster.swipe.delete);
});

test('0.8.0 E: the buttons are red and blue from the palette, not from literals', () => {
  assert.equal(actionColour('archive', colors), colors.archive);
  assert.equal(actionColour('delete', colors), colors.red);
  // Pinned so a palette edit is visible: the archive blue is its own token, and distinct from the
  // accent, the red and the amber.
  assert.equal(colors.archive, '#1f6feb');
  assert.equal(colors.red, '#f85149');
  assert.notEqual(colors.archive, colors.accent, 'the archive blue is not the accent blue');
  assert.notEqual(colors.archive, colors.red);
  const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  assert.match(src, /backgroundColor: colors\.archive/, "archive's own blue token");
  assert.match(src, /colors\.red/, 'the delete button reuses the destructive verb colour');
  assert.ok(!/backgroundColor: '#/.test(src), 'no colour literal in the row');
});

test('0.8.0 E: the row is a thin shell — PanResponder + Animated, and no new native dependency', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  assert.match(src, /PanResponder\.create/, 'core React Native, not a gesture library');
  assert.match(src, /new Animated\.Value/, 'core Animated');
  assert.match(src, /onMoveShouldSetPanResponder: \(_event, gesture\) => shouldClaim\(gesture\.dx, gesture\.dy\)/,
    'the claim predicate comes from the pure module');
  assert.match(src, /onPanResponderTerminationRequest: \(\) => false/, 'a claimed gesture is not stolen back');
  assert.match(src, /swipe\.ts|shouldClaim|clampDrag|settle/, 'every decision is delegated');
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  for (const banned of ['react-native-gesture-handler', 'react-native-reanimated']) {
    assert.ok(!(banned in pkg.dependencies), `${banned} must NOT be added for one horizontal reveal`);
  }
  // The screen owns the one-open-at-a-time state, and the list closes it on scroll.
  const screen = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
  assert.match(screen, /useState<SwipeState>\(CLOSED_SWIPE\)/);
  assert.match(screen, /onScrollBeginDrag=\{\(\) => setSwipe\(CLOSED_SWIPE\)\}/, 'scrolling closes the open row');
  assert.match(screen, /confirmDelete\(swipe, rowKey\)/, "the confirm is the pure module gate");
  // ONE delete path and ONE archive path: the swipe calls the verbs the menu already calls.
  assert.match(screen, /roster\.deleteSession\(item\.model\.profile, item\.model\.id\)/);
  assert.match(screen, /roster\.archiveSession\(item\.model\.profile, item\.model\.id\)/);
  const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
  assert.equal(hook.split('backend.deleteSession(').length - 1, 1, 'exactly one delete call site in the app');
  assert.equal(hook.split('backend.archiveSession(').length - 1, 2, 'archive-all loops, nothing else re-implements it');
  // The long-press menu stays: the verbs are reachable without a gesture either way.
  assert.match(src, /onLongPress=\{props\.onMenu\}/);
  assert.match(src, /accessibilityActions=\{rowAccessibilityActions\(props\.surface\)\}/);
});

// ─────────────────── 0.8.0 F: the sheet is not clipped at the bottom ──

test('0.8.0 F: sheetPadding() adds the device bottom inset to the padding it already had', () => {
  assert.equal(space.md, 12);
  assert.equal(sheetPadding({ bottom: 0 }), 12, 'a device with no reserved space: unchanged');
  assert.equal(sheetPadding(null), 12, 'no insets at all is not a crash and not a zero');
  assert.equal(sheetPadding(undefined), 12);
  assert.equal(sheetPadding({}), 12);
  assert.equal(sheetPadding({ bottom: 24 }), 36, 'a gesture-nav bar (24 dp): the last entry clears it');
  assert.equal(sheetPadding({ bottom: 48 }), 60, 'a three-line nav bar (48 dp)');
  assert.equal(sheetPadding({ bottom: TYPICAL_GESTURE_INSET }), 36);
  assert.equal(sheetPadding({ bottom: TYPICAL_BUTTON_INSET }), 60);
  assert.equal(sheetPadding({ bottom: -10 }), 12, 'junk in a negative inset cannot eat the padding');
  assert.equal(sheetPadding({ bottom: Number.NaN }), 12, 'nor can a NaN');
  // It is strictly additive and monotonically increasing — the property the fix rests on.
  for (const inset of [0, 8, 24, 48, 96]) {
    assert.ok(sheetPadding({ bottom: inset }) >= sheetPadding(null));
    assert.equal(sheetPadding({ bottom: inset }), 12 + inset);
  }
});

test('0.8.0 F: BOTH sheets share the fix, and only the entries scroll', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
  // The shared style is what makes one fix cover ActionSheet AND PromptSheet.
  // SUPERSEDED IN PLACE (0.9.0 F): the style used to be exactly
  //   `style={[styles.sheet, { paddingBottom: sheetPadding(insets) }]}`
  // and now carries the live viewport cap as well. The property under test — one shared style, both
  // sheets — is unchanged; only the shape of the object moved.
  // SUPERSEDED AGAIN (0.14.3): the shared style now also subtracts the KEYBOARD (a sheet is its own
  // window, so `adjustResize` never reaches it — the device showed the buttons under the IME). Same
  // property: one shared style object, both sheets, arithmetic in the tested module.
  assert.equal((src.match(/maxHeight: sheetMaxHeight\(viewportHeight\), paddingBottom: sheetPadding\(insets\)/g) ?? []).length, 2,
    'ActionSheet and PromptSheet both take the shared style (inset + live cap)');
  /**
   * 0.14.5 — THE KEYBOARD IS LIFTED BY KeyboardAvoidingView, not by hand.
   *
   * A Modal is its own window: the `Keyboard` events the app's own window emits never reach it, so the
   * 0.14.3/0.14.4 manual lift measured 0 and the sheet never moved (the field sat under the IME at
   * y 2057 while the keyboard began at 1443). What works is the documented recipe — translucent dialog
   * flags + KAV `behavior="padding"` — measured on the device: the same sheet then sat at y 970-1443.
   */
  assert.equal((src.match(/<KeyboardAvoidingView style=\{styles\.sheetWindow\} behavior="padding">/g) ?? []).length, 2,
    'BOTH sheets lift via KAV inside the dialog window');
  assert.equal((src.match(/statusBarTranslucent/g) ?? []).length, 2, 'both dialogs take the keyboard insets');
  assert.equal((src.match(/navigationBarTranslucent/g) ?? []).length, 2);
  assert.ok(!/useKeyboardHeight|sheetLift\(/.test(src), 'the manual lift is GONE — it measured zero inside a Modal');
  assert.equal(src.split('const insets = useSafeAreaInsets();').length - 1, 2, 'each reads the real insets');
  assert.match(src, /from '\.\/sheet'/, 'the arithmetic is the tested pure module');
  // A long list SCROLLS instead of clipping, and only the entries do: the title and the prompt's
  // actions stay where they are.
  assert.match(src, /<ScrollView style=\{styles\.sheetScroll\} bounces=\{false\}>/, 'the entries scroll');
  assert.match(src, /sheetScroll: \{ flexGrow: 0 \}/, 'a short list does not stretch the sheet');
  // SUPERSEDED IN PLACE (0.9.0 F): the style block used to hold a literal `maxHeight: '80%'`; the cap
  // is now applied per-render from the viewport (`sheetMaxHeight`), so the assertion moves to the
  // RULE (0.8.0's 80% is `SHEET_FRACTION.tall`) rather than to a literal that no longer exists.
  assert.equal(sheetMaxHeight(800), '80%', 'a tall viewport keeps the height it already had');
  assert.ok(!/maxHeight: '80%'/.test(src), 'and the literal is gone from the style block');
  const titleIdx = src.indexOf('<Text style={styles.sheetTitle} numberOfLines={1}>');
  const scrollIdx = src.indexOf('<ScrollView style={styles.sheetScroll}');
  assert.ok(titleIdx > 0 && scrollIdx > titleIdx, 'the title is NOT inside the ScrollView');
  const promptActions = src.indexOf('styles.promptActions');
  assert.ok(promptActions > src.indexOf('</ScrollView>'), "the prompt's buttons are NOT inside it either");
});

// ─────────────────── 0.8.0 G: the top buttons are 10% bigger ──

// SUPERSEDED IN PLACE (0.9.0 F) — the same test, re-pinned at the new value of the one constant.
// 0.8.0 G asserted HEADER_ICON_SCALE === 1.1 and glyphs 22 / 18 / 18 / box 42 × 37. The operator
// asked for BIGGER again in 0.9.0 ("make the + and settings buttons bigger"), so the constant is
// now 1.25 and every knock-on moved with it. The property this test exists to protect — THREE
// glyphs, ONE constant, and a box that scales with them — is exactly what is asserted here.
test('0.8.0 G: the three header glyphs scale from ONE constant (1.25 since 0.9.0 F; was 1.1)', () => {
  const h = headerMetrics();
  assert.equal(HEADER_ICON_SCALE, 1.25);
  assert.equal(h.scale, HEADER_ICON_SCALE, 'the box and the glyphs read the same constant');
  assert.equal(h.add, 25, 'the "+" glyph: 20 → 25');
  assert.equal(h.expand, 20, 'expand: 16 → 20 (20 exactly, a legible whole number)');
  assert.equal(h.settings, 20, 'settings: 16 → 20');
  assert.equal(h.add, Math.round(20 * HEADER_ICON_SCALE));
  assert.equal(h.expand, Math.round(16 * HEADER_ICON_SCALE));
  assert.equal(h.expand, h.settings, 'the two 16 dp glyphs get one size, not two');
  // Bigger than they were, by design — and not by double.
  assert.ok(h.add > 20 && h.expand > 16);
  assert.ok(h.add < 30 && h.expand < 24);
});

test('0.8.0 G: the pressable box scales too, and the REAL touch target stays >= 44 x 44', () => {
  const h = headerMetrics();
  // SUPERSEDED IN PLACE (0.9.0 F): was 42 × 37 at scale 1.1.
  assert.equal(h.boxWidth, 48, '38 → 48, the same 1.25');
  assert.equal(h.boxHeight, 43, '34 → 43');
  assert.ok(h.boxWidth > 38 && h.boxHeight > 34, 'the box grew with the glyph');
  // The glyphs are small; the touch area is not. `hitSlop` is what earns the floor, and `target` is
  // the arithmetic proof rather than a hope.
  assert.equal(MIN_TOUCH_TARGET, 44);
  assert.ok(h.target >= MIN_TOUCH_TARGET, `effective target ${h.target} must clear ${MIN_TOUCH_TARGET}`);
  assert.equal(h.hitSlop, Math.max(0, Math.ceil((MIN_TOUCH_TARGET - Math.min(h.boxWidth, h.boxHeight)) / 2)));
  assert.equal(h.boxHeight + h.hitSlop * 2, h.target);
  const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
  assert.match(src, /const H = headerMetrics\(\)/, 'the screen takes its numbers from the module');
  // SUPERSEDED IN PLACE (0.9.0 F, item 8): there were THREE glyphs; the middle one — Expand/collapse
  // all — was removed at the operator's request, so TWO pressables remain and BOTH still scale and
  // still inflate their hit area. `H.expand` is no longer consumed by the screen; it stays in the
  // metrics because one constant still describes the icon family.
  // SUPERSEDED IN PLACE (0.16.0 W3): a THIRD header control — Activity — arrives, and it takes the
  // same box and the same inflating `hitSlop` as the other two, so the floor still holds for all of
  // them. The count is the screen's, not the metrics'.
  // SUPERSEDED IN PLACE (0.17.0): a FOURTH — Filters — takes the same box and the same `hitSlop`.
  // SUPERSEDED IN PLACE (0.23.0): a FIFTH — Perso — opens the flat list; same box, same `hitSlop`.
  // SUPERSEDED IN PLACE (0.27.0): a SIXTH — Focus mode's Target — opens /focus; same box, same `hitSlop`.
  assert.equal(src.split('hitSlop={H.hitSlop}').length - 1, 6, 'all six header buttons inflate their target');
  assert.equal(src.split('{ width: H.boxWidth, height: H.boxHeight }').length - 1, 6, 'and all six scale');
  assert.match(src, /<Ionicons name="add" size=\{H\.add\}/);
  assert.match(src, /<Ionicons name="settings-outline" size=\{H\.settings\}/);
  assert.ok(!/contract-outline|expand-outline/.test(src), 'the removed glyph is gone from the screen');
  // No glyph is left on a literal: 20/16 would silently un-scale one of the three.
  assert.ok(!/size=\{20\}|size=\{16\}/.test(src), 'no header glyph keeps its old literal size');
});

// ─────────────────── 0.8.0 H: checkpoint notifications ──

/** A row as the dashboard serves it, with only the fields under test present. */
function snapshotRow(id: string, extra: Partial<CheckpointSession> = {}): CheckpointSession {
  return { id, profile: 'cora', title: `Sessão ${id}`, source: 'desktop', ...extra };
}

test('0.8.0 H: the surface says which checkpoints it can actually report', () => {
  // MEASURED on the live dashboard (2026-10-12): every recents row carries `is_active`, and NO row
  // carries `waiting` / `needs_input`. So "finished" is exactly knowable and "waiting" is not.
  const live = [snapshotRow('a', { is_active: true, last_active: 1_700_000_000 }), snapshotRow('b', { is_active: false })];
  const capability = surfaceCapability(live);
  assert.deepEqual(capability, { waiting: false, finished: true, basis: 'is_active' });

  // A surface that serves the waiting field (even as `false`) can report it.
  assert.equal(surfaceCapability([snapshotRow('a', { waiting: false })]).waiting, true);
  assert.equal(surfaceCapability([snapshotRow('a', { needs_input: false })]).waiting, true);
  assert.equal(surfaceCapability([snapshotRow('a', { needsInput: false })]).waiting, true);
  // A surface with neither cannot report "finished" exactly: the fallback basis is 'activity'.
  const bare = [snapshotRow('a', { last_active: 1 })];
  assert.deepEqual(surfaceCapability(bare), { waiting: false, finished: false, basis: 'activity' });
  assert.equal(capabilityOfSnapshot(snapshotOf(live)).basis, 'is_active');
  assert.deepEqual(surfaceCapability([]), { waiting: false, finished: false, basis: 'activity' });
});

test('0.8.0 H: a first poll baseline fires nothing, and then each transition fires once', () => {
  const first = snapshotOf([snapshotRow('a', { is_active: true, last_active: 1_700_000_000 })]);
  assert.deepEqual(detectCheckpoints({ previous: null, current: first, kinds: { waiting: true, finished: true } }), [],
    'nothing to compare on the first poll — no false alarm at startup');

  // The turn ends: is_active true → false, with last_active advanced. That is the exact "finished".
  const before = first;
  const after = snapshotOf([snapshotRow('a', { is_active: false, last_active: 1_700_000_900 })]);
  const events = detectCheckpoints({
    previous: before,
    current: after,
    kinds: { waiting: true, finished: true },
    capability: surfaceCapability([snapshotRow('a', { is_active: true })]),
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'finished');
  assert.equal(events[0].sessionId, 'a');
  assert.equal(events[0].profile, 'cora');
  assert.equal(events[0].basis, 'is_active', 'the exact rule, not the fallback');

  // Dedupe: the same transition, seen again, is nothing.
  const seen = markNotified({}, events);
  assert.deepEqual(
    detectCheckpoints({ previous: before, current: after, kinds: { waiting: true, finished: true }, seen }),
    [],
    'the same (session, kind, last_active) never fires twice',
  );
  // A LATER checkpoint on the same session is a new key, and does fire.
  const later = snapshotOf([snapshotRow('a', { is_active: true, last_active: 1_700_001_000 })]);
  const finishedLater = snapshotOf([snapshotRow('a', { is_active: false, last_active: 1_700_001_900 })]);
  const second = detectCheckpoints({ previous: later, current: finishedLater, kinds: { waiting: true, finished: true }, seen });
  assert.equal(second.length, 1, 'a new last_active is a new checkpoint');
  assert.notEqual(second[0].key, events[0].key);
});

test('0.8.0 H: "still running" and "no change" are not checkpoints', () => {
  const active = snapshotRow('a', { is_active: true, last_active: 1_700_000_000 });
  const capability = surfaceCapability([active]);
  // Still running, nothing moved.
  assert.deepEqual(
    detectCheckpoints({ previous: snapshotOf([active]), current: snapshotOf([active]), kinds: { waiting: true, finished: true }, capability }),
    [],
  );
  // is_active went false but the activity did NOT advance: a stale flag, not a finished turn.
  const stale = snapshotOf([snapshotRow('a', { is_active: false, last_active: 1_700_000_000 })]);
  assert.deepEqual(detectCheckpoints({ previous: snapshotOf([active]), current: stale, kinds: { waiting: true, finished: true }, capability }), []);
  // A brand-new session is not a checkpoint either: there is no transition to have happened.
  const mixed = snapshotOf([snapshotRow('a', { is_active: true, last_active: 1_700_000_000 }), snapshotRow('new', { is_active: false, last_active: 1_700_000_500 })]);
  assert.deepEqual(detectCheckpoints({ previous: snapshotOf([active]), current: mixed, kinds: { waiting: true, finished: true }, capability }), []);
  // The kind switch is respected: nothing fires with both off, whatever happened.
  const after = snapshotOf([snapshotRow('a', { is_active: false, last_active: 1_700_000_900 })]);
  assert.deepEqual(detectCheckpoints({ previous: snapshotOf([active]), current: after, kinds: { waiting: false, finished: false }, capability }), []);
  assert.deepEqual(
    detectCheckpoints({ previous: snapshotOf([active]), current: after, kinds: { waiting: true, finished: false }, capability }),
    [],
    'the waiting switch does not turn on finished notifications',
  );
});

test('0.8.0 H: a waiting checkpoint fires, and only when the surface can see one', () => {
  const before = snapshotOf([snapshotRow('a', { waiting: false, last_active: 1_700_000_000 })]);
  const nowWaiting = snapshotOf([snapshotRow('a', { waiting: true, last_active: 1_700_000_100 })]);
  const capable = surfaceCapability([snapshotRow('x', { waiting: false })]);
  const events = detectCheckpoints({ previous: before, current: nowWaiting, kinds: { waiting: true, finished: true }, capability: capable });
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'waiting');
  assert.equal(events[0].basis, 'is_active');
  // `needs_input` is the same state under the other name the dashboard uses.
  const needsInput = snapshotOf([snapshotRow('a', { needs_input: true, last_active: 1_700_000_100 })]);
  assert.equal(detectCheckpoints({ previous: before, current: needsInput, kinds: { waiting: true, finished: true }, capability: capable })[0].kind, 'waiting');
  // A surface that serves NO waiting field never reports one — asserted, so the Settings switch's
  // disabled-with-reason state rests on a fact rather than a hope.
  const blind = surfaceCapability([snapshotRow('a', { is_active: true })]);
  assert.deepEqual(
    detectCheckpoints({ previous: before, current: nowWaiting, kinds: { waiting: true, finished: true }, capability: blind }),
    [],
    'the live dashboard serves no `waiting` field, so this cannot fire there today',
  );
  // Already waiting in the previous poll is not a new checkpoint.
  assert.deepEqual(
    detectCheckpoints({ previous: nowWaiting, current: nowWaiting, kinds: { waiting: true, finished: true }, capability: capable }),
    [],
  );
});

test('0.8.0 H: the fallback basis is used, and named, when is_active is not served', () => {
  const before = snapshotOf([snapshotRow('a', { last_active: 1_700_000_000 })]);
  const after = snapshotOf([snapshotRow('a', { last_active: 1_700_000_900 })]);
  const bare = surfaceCapability([snapshotRow('a', { last_active: 1 })]);
  const events = detectCheckpoints({ previous: before, current: after, kinds: { waiting: true, finished: true }, capability: bare });
  assert.equal(events.length, 1, 'new activity still tells the user something happened');
  assert.equal(events[0].basis, 'activity', 'and the event says WHICH rule fired');
  // The copy differs, so the app can never claim "finished" on a surface that cannot see it.
  const content = notificationFor(events[0]);
  assert.equal(content.body, t.notify.activityBody('Sessão a'));
  assert.notEqual(content.body, t.notify.finishedBody('Sessão a'));
});

test('0.8.0 H: the thread on screen is suppressed, and so is a hidden session type', () => {
  const before = snapshotOf([
    snapshotRow('open', { is_active: true, last_active: 1_700_000_000 }),
    snapshotRow('other', { is_active: true, last_active: 1_700_000_000 }),
    snapshotRow('cron-1', { source: 'cron', is_active: true, last_active: 1_700_000_000 }),
  ]);
  const after = snapshotOf([
    snapshotRow('open', { is_active: false, last_active: 1_700_000_900 }),
    snapshotRow('other', { is_active: false, last_active: 1_700_000_900 }),
    snapshotRow('cron-1', { source: 'cron', is_active: false, last_active: 1_700_000_900 }),
  ]);
  const capability = surfaceCapability([snapshotRow('a', { is_active: true })]);
  // Phase D's filter: automatic runs are OFF by default, so a cron run never notifies.
  const withTypes = detectCheckpoints({
    previous: before,
    current: after,
    kinds: { waiting: true, finished: true },
    types: DEFAULT_SESSION_TYPES,
    capability,
  });
  assert.deepEqual(withTypes.map((event) => event.sessionId), ['open', 'other'], 'the cron run is silent');
  // …and with the type switched ON it does notify, so the silence above is the filter and not a bug.
  assert.deepEqual(
    detectCheckpoints({ previous: before, current: after, kinds: { waiting: true, finished: true }, types: { sessions: true, cron: true, webhook: true, oneshot: true }, capability })
      .map((event) => event.sessionId),
    ['cron-1', 'open', 'other'],
  );
  // The thread being read right now is suppressed.
  assert.deepEqual(
    detectCheckpoints({ previous: before, current: after, kinds: { waiting: true, finished: true }, types: DEFAULT_SESSION_TYPES, openThreadId: 'open', capability })
      .map((event) => event.sessionId),
    ['other'],
  );
});

test('0.8.0 H: the watermark is capped, pruned by age, and survives as data alone', () => {
  const now = 1_700_000_000_000;
  const fresh: Watermark = { a: now - 1000, b: now - 2000 };
  assert.deepEqual(markNotified(fresh, [], now), fresh, 'nothing notified, nothing changed');
  const old = now - 30 * 24 * 60 * 60 * 1000;
  assert.deepEqual(pruneWatermark({ a: now - 1000, stale: old }, now), { a: now - 1000 }, 'a 30-day-old entry is gone');
  assert.equal(WATERMARK_MAX_AGE_MS, 7 * 24 * 60 * 60 * 1000);
  const many: Watermark = {};
  for (let i = 0; i < WATERMARK_MAX_ENTRIES + 50; i += 1) many[`k${i}`] = now - i;
  const capped = pruneWatermark(many, now);
  assert.equal(Object.keys(capped).length, WATERMARK_MAX_ENTRIES, 'the map cannot grow without bound');
  assert.ok('k0' in capped, 'the newest survives');
  assert.ok(!(`k${WATERMARK_MAX_ENTRIES + 49}` in capped), 'the oldest is dropped first');
  // The key is (sessionId, kind, last_active) — three parts, so two kinds never collide.
  assert.notEqual(checkpointKey('a', 'waiting', 1), checkpointKey('a', 'finished', 1));
  assert.equal(checkpointKey('a', 'finished', 1), checkpointKey('a', 'finished', 1), 'and it is stable');
  assert.equal(activityMs(1_700_000_000), 1_700_000_000_000, 'epoch seconds become ms');
  assert.equal(activityMs(1_700_000_000_000), 1_700_000_000_000, 'ms stays ms');
  assert.equal(activityMs(null), null);
});

test('0.8.0 H: the watcher is single-flight, foreground-only, and resumes at once', async () => {
  let foreground = true;
  const skips: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let resolves: (() => void)[] = [];
  const scheduled: { run: () => void; ms: number }[] = [];
  let cancelled = 0;

  const watcher = createCheckpointWatcher({
    poll: async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => resolves.push(resolve));
      inFlight -= 1;
    },
    isForeground: () => foreground,
    intervalMs: DEFAULT_POLL_MS,
    schedule: (run, ms) => {
      scheduled.push({ run, ms });
      return () => {
        cancelled += 1;
      };
    },
    onSkip: (reason) => skips.push(reason),
  });

  assert.equal(DEFAULT_POLL_MS, 30_000, 'a 30 s poll, not a tight loop');
  assert.equal(watcher.running, false);
  await watcher.tick();
  assert.equal(watcher.polls, 0, 'nothing polls before start()');
  assert.deepEqual(skips, ['stopped']);

  /** Let the promise chain settle without a fake clock: a few microtask turns is enough. */
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  };

  watcher.start();
  assert.equal(watcher.running, true);
  assert.equal(watcher.polls, 1, 'start() polls at once, so the user never waits 30 s for the first pass');
  // While that pass is still in flight, two more ticks are refused: single-flight.
  await watcher.tick();
  await watcher.tick();
  assert.equal(watcher.polls, 1, 'one fetch, however many ticks arrive');
  assert.deepEqual(skips.slice(1), ['inflight', 'inflight']);
  assert.equal(scheduled.length, 0, 'and the next timer is only armed once a pass settles');
  resolves.shift()?.();
  await flush();
  assert.equal(maxInFlight, 1, 'two polls never overlap');
  assert.equal(scheduled.length, 1, 'the chain arms exactly ONE timer for the next pass');
  assert.equal(scheduled[0].ms, DEFAULT_POLL_MS, '30 s later, not immediately');

  // Backgrounded: no poll at all, and the chain goes DORMANT — the armed timer is allowed to fire,
  // the pass refuses, and nothing re-arms behind the app's back.
  foreground = false;
  const armedBefore = scheduled.length;
  await watcher.tick();
  assert.equal(watcher.polls, 1, 'nothing polls while the app is in the background');
  assert.deepEqual(skips[skips.length - 1], 'background');
  assert.equal(scheduled.length, armedBefore, 'and a refused pass does not arm another timer');

  // Back in the foreground: resume polls IMMEDIATELY rather than waiting another 30 s, and the chain
  // picks itself back up.
  foreground = true;
  void watcher.resume();
  await flush();
  assert.equal(watcher.polls, 2, 'resume is an immediate pass');
  assert.equal(scheduled.length, armedBefore, 'the chain re-arms once that pass settles, not before');
  resolves.shift()?.();
  await flush();
  assert.equal(scheduled.length, armedBefore + 1, 'and then the chain is running again');
  watcher.stop();
  assert.equal(watcher.running, false);
  const afterStop = cancelled;
  await watcher.tick();
  assert.equal(watcher.polls, 2, 'and a stopped watcher is silent');
  assert.ok(cancelled >= afterStop, 'with its pending timer cancelled');
});

test('0.8.0 H: the permission is three states, and only the master switch asks', () => {
  assert.equal(permissionStateOf(null), 'not-asked');
  assert.equal(permissionStateOf(undefined), 'not-asked');
  assert.equal(permissionStateOf({ granted: true }), 'granted');
  assert.equal(permissionStateOf({ status: 'granted' }), 'granted');
  assert.equal(permissionStateOf({ status: 'undetermined', canAskAgain: true }), 'not-asked');
  assert.equal(permissionStateOf({ status: 'denied', canAskAgain: true }), 'not-asked', 'it can still be asked');
  assert.equal(permissionStateOf({ status: 'denied', canAskAgain: false }), 'denied', 'a real block');
  assert.equal(permissionLabel('granted'), t.notify.granted);
  assert.equal(permissionLabel('denied'), t.notify.denied);
  assert.equal(permissionLabel('not-asked'), t.notify.notAsked);
  // Nothing at all is wanted until the master switch is on — that is what keeps the permission
  // unasked at cold start and the poll stopped.
  assert.deepEqual(DEFAULT_NOTIFY, { enabled: false, waiting: true, finished: true });
  assert.equal(notificationsWanted(DEFAULT_NOTIFY), false);
  assert.equal(notificationsWanted({ enabled: true, waiting: false, finished: false }), false, 'both kinds off = silent');
  assert.equal(notificationsWanted({ enabled: true, waiting: true, finished: false }), true);
  // A 0.7.0 blob has no `notifications` key and must load as OFF, per field.
  assert.deepEqual(normalizeNotify(undefined), { enabled: false, waiting: true, finished: true });
  assert.deepEqual(normalizeNotify({ enabled: true }), { enabled: true, waiting: true, finished: true });
  assert.deepEqual(normalizeNotify('junk'), { enabled: false, waiting: true, finished: true });
  assert.deepEqual(normalizeNotify({ finished: false }), { enabled: false, waiting: true, finished: false });
});

test('0.8.0 H: the app wires it — channel, handler, tap-to-open, and no "push" anywhere', () => {
  const layout = readFileSync(join(process.cwd(), 'app', '_layout.tsx'), 'utf8');
  assert.match(layout, /installHandler\(\)/, 'the presentation handler is installed once');
  assert.match(layout, /ensureChannel\(\)/, 'and the Android channel with it');
  assert.match(layout, /onResponse\(/, 'a tapped notification is handled');
  assert.match(layout, /pathname: '\/thread\/\[id\]', params: \{ id: sessionId, profile \}/, 'and opens that session');
  assert.match(layout, /useCheckpoints\(\{ openThreadId \}\)/, 'the watcher runs from the layout, once');
  assert.match(layout, /usePathname\(\)/, 'the thread being read comes from the route');
  const native = readFileSync(join(process.cwd(), 'src', 'notifications.ts'), 'utf8');
  assert.match(native, /shouldShowBanner: true/, 'SDK 57 renamed the presentation keys: read the installed types');
  assert.match(native, /shouldShowList: true/);
  assert.ok(!/shouldShowAlert/.test(native), 'the deprecated key is not used');
  assert.match(native, /AndroidImportance\.HIGH/, 'high importance, so it is a heads-up warning');
  assert.match(native, /trigger: null/, 'shown now, never scheduled for later');
  assert.equal(native.split("import * as Notifications").length - 1, 1, 'one module owns the native API');
  // Settings asks from the master switch, and the hook only ever reads.
  const screen = readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8');
  assert.match(screen, /askPermission\(\)/, 'the request lives behind the switch');
  assert.match(screen, /readPermission\(\)/, 'and the state is read on open');
  assert.match(screen, /disabled=\{!capability\.waiting\}/, 'a kind this surface cannot report is off-with-reason');
  assert.match(screen, /t\.notify\.waitingUnavailable/, 'and carries the reason');
  const hook = readFileSync(join(process.cwd(), 'src', 'useCheckpoints.ts'), 'utf8');
  assert.ok(!/askPermission/.test(hook), 'the hook NEVER asks for a permission');
  assert.ok(!/getPermissionsAsync|requestPermissionsAsync/.test(hook), 'nor touches the native permission API');
  assert.match(hook, /surfaceCapability\(rows\)/, 'the capability comes from the rows actually served');
  // §5: device-side notifications must never be described as "push". What is scanned for is the
  // CLAIM ("push notification(s) ..."), not the word: prose that says this is not push, or that
  // closed-app delivery would need FCM, is the honest part and stays. (`router.push(...)` is the
  // navigation API, not a claim about delivery.)
  const words = ['src/notifications.ts', 'src/logic/checkpoints.ts', 'src/useCheckpoints.ts', 'src/i18n.ts'];
  for (const file of words) {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    for (const line of source.split('\n')) {
      if (!/push[-\s]notifications?\b/i.test(line)) continue;
      if (/\bnot\b|\bnever\b|nothing|\bno\b|isn't/i.test(line)) continue;
      assert.fail(`${file}: device-side notifications called "push": ${line.trim().slice(0, 90)}`);
    }
  }
  // The dependency is expo-notifications, installed to match the SDK — and no gesture library crept
  // in beside it.
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  assert.match(pkg.dependencies['expo-notifications'] ?? '', /^~57\./, 'installed for SDK 57');
  const manifest = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8')) as {
    expo: { android: { permissions: string[] }; plugins: unknown[] };
  };
  assert.ok(manifest.expo.android.permissions.includes('android.permission.POST_NOTIFICATIONS'));
  assert.ok(manifest.expo.plugins.some((plugin) => plugin === 'expo-notifications'), 'the config plugin is declared');
});

test('f1: only `false` suppresses the probe (the live flag is null, not false)', () => {
  assert.equal(shouldProbeAvatar(false), false, 'a definite no is a no');
  assert.equal(shouldProbeAvatar(null), true, 'unknown is worth one background attempt');
  assert.equal(shouldProbeAvatar(undefined), true);
  assert.equal(shouldProbeAvatar(true), true);
});

test('f1: a data URL is validated before it reaches <Image>', () => {
  assert.ok(isImageDataUrl(PNG));
  assert.equal(parseAvatarDataUrl(PNG)?.mime, 'image/png');
  assert.equal(parseAvatarDataUrl('https://example.com/a.png'), null);
  assert.equal(parseAvatarDataUrl('data:text/plain;base64,aGk='), null);
  assert.equal(parseAvatarDataUrl(null), null);
});

test('f1: one fetch per profile per size per session, memory + store behind it', async () => {
  const written: Record<string, string> = {};
  const store = {
    getItem: async (key: string) => written[key] ?? null,
    setItem: async (key: string, value: string) => {
      written[key] = value;
    },
  };
  let calls = 0;
  const cache = createAvatarCache({ store });
  const fetchOnce = async () => {
    calls += 1;
    return PNG;
  };

  assert.equal(await cache.load('cora', 28, fetchOnce), PNG);
  assert.equal(await cache.load('cora', 28, fetchOnce), PNG, 'second load is served from memory');
  assert.equal(calls, 1, 'exactly one network call');
  assert.equal(written[avatarKey('cora', 28)], PNG, 'and it is persisted for the next session');

  // A different size is a different entry.
  await cache.load('cora', 40, fetchOnce);
  assert.equal(calls, 2);

  // A settled miss is not retried in the same session.
  let misses = 0;
  const missing = createAvatarCache({});
  assert.equal(await missing.load('beta', 28, async () => { misses += 1; return null; }), null);
  assert.equal(await missing.load('beta', 28, async () => { misses += 1; return null; }), null);
  assert.equal(misses, 1, 'a definitive miss is remembered for the session');
});

test('f1: warm() serves a previous session from the store without touching the network', async () => {
  const store = {
    getItem: async () => PNG,
    setItem: async () => undefined,
  };
  let calls = 0;
  const cache = createAvatarCache({ store });
  await cache.warm('milo', 28);
  assert.equal(cache.peek('milo', 28), PNG);
  assert.equal(await cache.load('milo', 28, async () => { calls += 1; return null; }), PNG);
  assert.equal(calls, 0, 'a warm cache never fetches');
});

test('f1: a broken fetcher or junk payload degrades to the monogram, never to an error', async () => {
  const cache = createAvatarCache({});
  assert.equal(await cache.load('x', 28, async () => { throw new Error('rede caiu'); }), null);
  assert.equal(await cache.load('y', 28, async () => 'não é uma imagem'), null);
});

// ─────────────────────────────────── F4: the title chain ──

test('f4: the title chain is param -> loaded -> id, and a raw id is flagged', () => {
  assert.deepEqual(threadTitle({ param: 'Do telefonema', loaded: 'antigo', id: '20261011_122354' }), {
    title: 'Do telefonema',
    isId: false,
  });
  assert.deepEqual(threadTitle({ param: '', loaded: 'Do servidor', id: '20261011_122354' }), {
    title: 'Do servidor',
    isId: false,
  });
  assert.deepEqual(threadTitle({ param: '', loaded: '', id: '20261011_122354' }), {
    title: '20261011_122354',
    isId: true,
  });
  // The acceptance rule, stated as a test: an id is only ever rendered when no title exists.
  const withTitle = threadTitle({ param: 'Nome', loaded: '', id: 'abc' });
  assert.notEqual(withTitle.title, 'abc');
  assert.equal(withTitle.isId, false);
});


// ─────────────────────────────────── P7: the export log ──

test('p7: a known secret cannot appear in an exported log', () => {
  const secret = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  addSecret(secret);
  const log = createLog();
  log.info('auth', `bearer ${secret} usado`);
  log.error('api', `GET /api/profiles?ticket=${secret} → 401`);
  log.info('ws', `Authorization: Bearer ${secret}`);
  const doc = buildLogDocument(
    { appVersion: '0.4.0', versionCode: '4', surface: 'dashboard', baseUrl: 'http://10.0.0.15:9119' },
    'o rail não carrega',
    log.entries,
  );
  assert.ok(!doc.includes(secret), 'the live secret must never be written');
  assert.ok(doc.includes('[REDACTED]'));
  assert.ok(doc.includes('o rail não carrega'), 'the description lands in the file');
});

test('p7: headers, tickets and tokens are redacted by pattern, not only by value', () => {
  assert.match(redact('Authorization: Bearer abcdef0123456789'), /\[REDACTED\]/);
  assert.match(redact('GET /api/ws?ticket=Zx9Yw8Vu7Tt6Ss5Rr4Qq3Pp2Oo1'), /ticket=\[REDACTED\]/);
  assert.match(redact('{"access_token":"eyJhbGciOi.payload.sig"}'), /\[REDACTED\]/);
  assert.match(redact('token=segredo123'), /token=\[REDACTED\]/);
  assert.equal(redact('nada para esconder'), 'nada para esconder');
});

test('p7: the ring buffer is capped and the document carries the context', () => {
  const log = createLog({ limit: 3, now: () => 1_700_000_000_000 });
  for (let i = 0; i < 5; i += 1) log.info('ui', `linha ${i}`);
  assert.equal(log.entries.length, 3, 'a capped ring buffer, not an unbounded file');
  assert.equal(log.entries[0].message, 'linha 2');

  log.call({ method: 'GET', path: '/api/sessions/abc/messages', status: 200, ms: 42 });
  log.call({ method: 'POST', path: '/api/auth/ws-ticket', status: 401, ms: 9 });
  const doc = buildLogDocument(
    {
      appVersion: '0.4.0', versionCode: '4', surface: 'dashboard',
      baseUrl: 'http://10.0.0.15:9119', activeRoute: 'http://10.0.0.15:9119',
      routes: [{ url: 'http://10.0.0.15:9119', role: 'lan', priority: 0 }],
      tailscale: 'ligado', deviceOs: 'android 34', failures: ['HTTP 401 em /api/auth/ws-ticket'],
    },
    '', log.entries,
  );
  assert.match(doc, /0\.4\.0 \(versionCode 4\)/);
  assert.match(doc, /GET \/api\/sessions\/abc\/messages → 200 em 42 ms/);
  assert.match(doc, /\[warn\] api: POST \/api\/auth\/ws-ticket → 401 em 9 ms/);
  assert.match(doc, /Rotas candidatas/);
  assert.match(doc, /Últimas falhas:/);
  assert.match(doc, /android 34/);
  assert.ok(!/Authorization/i.test(doc), 'the header never writes an auth header of its own');
});

// ─────────────────────────────────────────────────────────── client ──
const KEY = 'test-key-123';
const BAD_URL_PORT = 8799;
/**
 * The mock gateway's port. Overridable because dev boxes routinely have something else on 8791, and a
 * foreign listener makes the whole suite fail before its first check. Default is unchanged.
 */
const MOCK_PORT = Number(process.env.PERSONAE_MOCK_PORT ?? 8791);
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;

function settingsFor(url: string, overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, baseUrl: url, apiKey: KEY, profiles: [], model: '', routes: [], ...overrides };
}

/**
 * 0.16.0 W1 — drop the CONNECTION-level `client.capabilities` frame from a call log.
 *
 * That frame is sent exactly once per connection, immediately after `gateway.ready`, so it precedes
 * anything a turn does. The order assertions written before this release describe a TURN's wire; this
 * keeps them exact instead of loosening them to "contains". The capability itself is asserted, by
 * name, in the 0.16.0 W1 checks.
 */
function turnCalls(mock: { rpcCalls: { method: string; params: Record<string, unknown> }[] }) {
  return mock.rpcCalls.filter((call) => call.method !== 'client.capabilities');
}

async function main(): Promise<void> {
  const gateway = createMockGateway({ port: MOCK_PORT, key: KEY, profileKey: 'profile-key-9', servedProfiles: ['cora'] });
  await gateway.listen();
  const api = createApi(settingsFor(gateway.url), { transport: nodeTransport });

  test('client: GET /v1/health returns version (no key needed)', async () => {
    const health = await createApi(settingsFor(gateway.url), { transport: nodeTransport }).health();
    assert.equal(health.status, 'ok');
    assert.equal(health.platform, 'hermes-agent');
    assert.equal(health.version, '0.21.5-mock');
  });

  test('client: GET /api/sessions maps the list envelope', async () => {
    const page = await api.listSessions();
    assert.equal(page.object, 'list');
    assert.equal(page.data.length, 2);
    assert.equal(page.data[0].id, 'sess-1');
    assert.equal(page.data[0].message_count, 4);
    assert.equal(page.data[0].pinned, false);
  });

  test('client: GET messages returns rows and pagination', async () => {
    const history = await api.messages('sess-1');
    assert.equal(history.data.length, 4);
    assert.equal(history.pagination?.order, 'latest');
    assert.equal(history.data[0].role, 'user');
    assert.equal(contentToText(history.data[1].content), 'Olá! Como posso ajudar?');
  });

  test('client: messages sends order=latest with an explicit limit', async () => {
    gateway.calls.length = 0;
    await api.messages('sess-1');
    const call = gateway.calls.find((c) => c.path.endsWith('/messages'));
    assert.ok(call, 'the messages call reached the mock');
    // Without an explicit order the server's default page flips to the OLDEST rows; the client
    // must always ask for the newest page explicitly.
    assert.match(call!.query, /order=latest/);
    assert.match(call!.query, /limit=200/);
  });

  test('client: POST /api/sessions creates and returns a session', async () => {
    const created = await api.createSession('Cora conversa');
    assert.equal(created.object, 'hermes.session');
    assert.equal(created.session.title, 'Cora conversa');
    assert.ok(created.session.id.startsWith('api_mock_'));
  });

  test('client: a 400 from the server surfaces the server message', async () => {
    await expectApiError(
      () => api.createSession('colide'),
      (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.code, 'invalid_title');
        assert.match(error.message, /Title already in use/);
      },
    );
  });

  test('client: a wrong key is a specific 401, not a silent failure', async () => {
    const bad = createApi(settingsFor(gateway.url, { apiKey: 'nope' }), { transport: nodeTransport });
    await expectApiError(
      () => bad.listSessions(),
      (error) => {
        assert.equal(error.isAuth, true);
        assert.equal(error.code, 'gateway_auth_failed');
        assert.match(error.message, /chave de API/i);
        assert.match(error.message, /401/);
      },
    );
  });

  test('client: an unconfigured base URL is refused before any request', async () => {
    const empty = createApi(settingsFor(''), { transport: nodeTransport });
    await expectApiError(
      () => empty.listSessions(),
      (error) => {
        assert.equal(error.kind, 'config');
        assert.match(error.message, /Falta o endereço/);
      },
    );
    const noKey = createApi(settingsFor(gateway.url, { apiKey: '' }), { transport: nodeTransport });
    await expectApiError(
      () => noKey.listSessions(),
      (error) => {
        assert.equal(error.kind, 'config');
        assert.match(error.message, /Falta a chave/);
      },
    );
  });

  test('client: a malformed base URL names the value and the fix', async () => {
    const bad = createApi(settingsFor('100.64.0.5:8642'), { transport: nodeTransport });
    await expectApiError(
      () => bad.listSessions(),
      (error) => {
        assert.equal(error.kind, 'config');
        assert.match(error.message, /não é válido/);
        assert.match(error.message, /http:\/\//);
      },
    );
  });

  test('client: an unreachable gateway is a network error with the detail', async () => {
    const down = createApi(settingsFor(`http://127.0.0.1:${BAD_URL_PORT}`), { transport: nodeTransport, timeoutMs: 4000 });
    await expectApiError(
      () => down.listSessions(),
      (error) => {
        assert.equal(error.kind, 'network');
        assert.match(error.message, /Não foi possível contactar/);
      },
    );
  });

  test('client: a missing session is a 404 with the id in the message', async () => {
    await expectApiError(
      () => api.messages('nao-existe'),
      (error) => {
        assert.equal(error.status, 404);
        assert.match(error.message, /não existe no gateway/);
      },
    );
  });

  test('client: an unknown profile is a 404 from the prefix middleware, never a silent default', async () => {
    const scoped = createApi(settingsFor(gateway.url, { apiKey: 'profile-key-9' }), { transport: nodeTransport });
    await expectApiError(
      () => scoped.health('perfil-inexistente'),
      (error) => {
        assert.equal(error.status, 404);
        // The bare-string envelope of api_server.py:1726 must still reach the user.
        assert.match(error.message, /Unknown or unconfigured profile/);
      },
    );
  });

  test('client: the profile prefix routes to /p/<profile>/…', async () => {
    const scoped = createApi(settingsFor(gateway.url, { apiKey: 'profile-key-9' }), { transport: nodeTransport });
    gateway.calls.length = 0;
    const page = await scoped.listSessions('cora');
    const call = gateway.calls.find((c) => c.path === '/api/sessions');
    assert.ok(call, 'the prefixed call reached the mock');
    assert.equal(call!.profile, 'cora');
    assert.equal(page.object, 'list');
  });

  test('client: a profile with no scoped key gets the profile-specific 401', async () => {
    const scoped = createApi(settingsFor(gateway.url, { apiKey: KEY }), { transport: nodeTransport });
    await expectApiError(
      () => scoped.listSessions('cora'),
      (error) => {
        assert.equal(error.isAuth, true);
        assert.match(error.message, /perfil "cora"/);
      },
    );
  });

  // ─────────────────────────────────────────────────────── streaming ──
  test('stream: assembles deltas into the final reply and closes on done', async () => {
    let text = '';
    let final = '';
    let closed: { aborted: boolean } | null = null;
    const errors: ApiError[] = [];
    const events: string[] = [];
    const done = new Promise<void>((resolve) => {
      api.chatStream('sess-1', 'olá', {
        onEvent: (name) => events.push(name),
        onDelta: (delta) => {
          text += delta;
        },
        onFinal: (content) => {
          final = content;
        },
        onError: (error) => {
          errors.push(error);
          resolve();
        },
        onClose: (info) => {
          closed = info;
          resolve();
        },
      });
    });
    await done;
    assert.equal(errors.length, 0, `unexpected stream error: ${errors[0]?.message}`);
    assert.equal(text, 'Olá! Aqui está a resposta.');
    assert.equal(final, 'Olá! Aqui está a resposta.');
    assert.deepEqual(closed, { aborted: false });
    assert.ok(events.includes('run.started'));
    assert.ok(events.includes('message.started'));
    assert.ok(events.includes('run.completed'));
    assert.ok(events.includes('done'));
    assert.equal(events.filter((e) => e === 'assistant.delta').length, 3);
  });

  test('stream: stop aborts mid-flight and reports it', async () => {
    let deltas = 0;
    let closedAborted: boolean | null = null;
    let handle: { close: () => void } | null = null;
    await new Promise<void>((resolve, reject) => {
      handle = api.chatStream('sess-1', 'olá', {
        onDelta: () => {
          deltas += 1;
          handle?.close();
        },
        onError: () => undefined,
        onClose: (info) => {
          closedAborted = info.aborted;
          resolve();
        },
      });
      setTimeout(() => reject(new Error('abort did not close the stream')), 4000);
    });
    assert.equal(closedAborted, true);
    assert.ok(deltas >= 1, 'at least one delta arrived before the stop');
    assert.ok(deltas <= 3, 'the stop happened before the stream finished');
  });

  test('stream: a 500 surfaces an ApiError, and the blocking fallback still answers', async () => {
    const streamError = await new Promise<ApiError>((resolve) => {
      api.chatStream('sess-1', 'provoca erro de stream', {
        onError: (error) => resolve(error),
        onClose: () => undefined,
      });
    });
    assert.equal(streamError.kind, 'http');
    assert.equal(streamError.status, 500);
    const fallback = await api.chatOnce('sess-1', 'provoca erro de stream');
    assert.equal(fallback.message?.role, 'assistant');
    assert.match(String(fallback.message?.content), /Resposta em bloco a: provoca erro de stream/);
  });

  // ─────────────────────────────── xhr transport (the one the phone actually runs) ──
  // Regression tests for the spurious-error / double-send defect.
  //
  // The stream closes itself after the `done` frame, and react-native's abort() resets status to 0
  // and fires readystatechange SYNCHRONOUSLY at readyState 4. Without the `!aborted` guard in
  // src/api/transport.ts, that self-inflicted abort was reported as `HTTP 0` and the thread's error
  // branch re-sent the user's message through chatOnce() on EVERY successful turn.
  //
  // nodeTransport's abort() does not behave that way, so the three tests below drive a stubbed
  // XMLHttpRequest (tests/rnXhr.ts) instead. That transport difference is exactly why 40/40 tests,
  // tsc and expo-doctor all missed it.

  test('xhr: a completed stream raises NO error on its own abort', async () => {
    const restore = installRnXhr({ chunks: SSE_OK });
    try {
      const xhrApi = createApi(settingsFor('http://gateway.invalid:8642'), { transport: xhrTransport });
      const errors: ApiError[] = [];
      let final = '';
      let closed: { aborted: boolean } | null = null;
      await new Promise<void>((resolve) => {
        xhrApi.chatStream('sess-1', 'olá', {
          onFinal: (content) => {
            final = content;
          },
          onError: (error) => {
            errors.push(error);
          },
          onClose: (info) => {
            closed = info;
            resolve();
          },
        });
      });
      assert.equal(final, 'Olá');
      assert.equal(errors.length, 0, `spurious stream error: ${errors[0]?.message}`);
      assert.deepEqual(closed, { aborted: false });
    } finally {
      restore();
    }
  });

  test('xhr: a non-200 response still raises a real HTTP error', async () => {
    const restore = installRnXhr({ status: 500, body: 'boom' });
    try {
      const xhrApi = createApi(settingsFor('http://gateway.invalid:8642'), { transport: xhrTransport });
      const error = await new Promise<ApiError>((resolve, reject) => {
        xhrApi.chatStream('sess-1', 'olá', {
          onError: (e) => resolve(e),
          onClose: () => reject(new Error('closed without raising on a 500')),
        });
      });
      assert.equal(error.kind, 'http');
      assert.equal(error.status, 500);
    } finally {
      restore();
    }
  });

  test('xhr: the Stop button closes without raising an error', async () => {
    const restore = installRnXhr({ chunks: SSE_OK });
    try {
      const xhrApi = createApi(settingsFor('http://gateway.invalid:8642'), { transport: xhrTransport });
      const errors: ApiError[] = [];
      let closedAborted: boolean | null = null;
      let handle: { close: () => void } | null = null;
      await new Promise<void>((resolve, reject) => {
        handle = xhrApi.chatStream('sess-1', 'olá', {
          onDelta: () => {
            handle?.close();
          },
          onError: (error) => {
            errors.push(error);
          },
          onClose: (info) => {
            closedAborted = info.aborted;
            resolve();
          },
        });
        setTimeout(() => reject(new Error('stop did not close the stream')), 4000);
      });
      assert.equal(errors.length, 0, `unexpected error on stop: ${errors[0]?.message}`);
      assert.equal(closedAborted, true);
    } finally {
      restore();
    }
  });

  // ─────────────────────────────────────────────────────── roster ──
  test('roster: contacts are the gateway profile plus the ones from Settings', () => {
    const contacts = contactsOf(settingsFor('http://x', { profiles: ['cora', 'verity'] }));
    assert.deepEqual(contacts.map((c) => c.label), ['Principal', 'cora', 'verity']);
    assert.deepEqual(contacts.map((c) => c.prefix), ['', '/p/cora', '/p/verity']);
    assert.equal(contacts[0].isPrimary, true);
  });

  test('roster: a session without a title shows its id, never an invented name', () => {
    const row = toRow({ id: 'sess-9', title: '', last_active: Date.now() / 1000 - 120 }, 0);
    assert.equal(row.title, 'sess-9');
    assert.equal(row.preview, '');
  });

  test('roster: rows carry a DD-MM-YYYY date and a new flag against last-seen', () => {
    const now = Date.UTC(2026, 8, 25, 12, 0, 0);
    const row = toRow({ id: 's', title: 'A', last_active: now / 1000 }, now - 1000);
    assert.equal(row.date, '25-09-2026');
    assert.equal(row.isNew, true);
    assert.equal(toRow({ id: 's', title: 'A', last_active: now / 1000 }, now).isNew, false);
  });

  test('roster: grouping puts the newest day first and repeats its own header', () => {
    const rows = [
      toRow({ id: 'a', title: 'a', last_active: Date.UTC(2026, 8, 25) / 1000 }, 0),
      toRow({ id: 'b', title: 'b', last_active: Date.UTC(2026, 8, 26) / 1000 }, 0),
      toRow({ id: 'c', title: 'c', last_active: Date.UTC(2026, 8, 25) / 1000 }, 0),
    ];
    const groups = groupByDay(rows);
    assert.deepEqual(groups.map((g) => g.label), ['26-09-2026', '25-09-2026']);
    assert.equal(groups[1].rows.length, 2);
  });

  test('roster: pagination labels the page the way the desktop list does', () => {
    const items = Array.from({ length: 69 }, (_, i) => i);
    const page1 = paginate(items, 1);
    assert.equal(pageLabel(page1), 'Página 1 de 3 · 1–25 de 69');
    assert.equal(pageLabel(paginate(items, 3)), 'Página 3 de 3 · 51–69 de 69');
    assert.equal(pageLabel(paginate([], 1)), '');
    assert.equal(paginate(items, 99).page, 3);
  });

  test('roster: new-session count only counts what moved since last visit', () => {
    const now = Math.floor(Date.now() / 1000);
    const sessions = [
      { id: 'a', last_active: now - 10 },
      { id: 'b', last_active: now - 100_000 },
      { id: 'c', started_at: now - 5 },
    ];
    // lastSeen is stored in milliseconds (Date.now()); session stamps are epoch seconds.
    assert.equal(countNew(sessions, (now - 1000) * 1000), 2);
    assert.equal(countNew(sessions, now * 1000), 0);
  });

  test('roster: status dot maps health, auth and failure to distinct colours', () => {
    const palette = { green: 'g', amber: 'a', red: 'r', grey: 'x' };
    assert.equal(probeFromHealth({ status: 'ok', version: '1' }).status, 'ok');
    assert.equal(probeFromHealth({ status: 'degraded' }).status, 'degraded');
    assert.equal(probeFromHealth(null, { status: 401 }).status, 'auth');
    assert.equal(probeFromHealth(null, new Error('boom')).status, 'down');
    assert.equal(probeFromHealth(null).status, 'unknown');
    assert.equal(statusColor('ok', palette), 'g');
    assert.equal(statusColor('degraded', palette), 'a');
    assert.equal(statusColor('auth', palette), 'r');
    assert.equal(statusColor('unknown', palette), 'x');
  });

  // ─────────────────────────────────────────────────────── thread ──
  test('thread: sorts by timestamp and collapses a run of tool messages', () => {
    const items = buildItems([
      { id: 'a', role: 'assistant', content: 'segundo', timestamp: 200 },
      { id: 't1', role: 'tool', tool_name: 'shell', timestamp: 150 },
      { id: 't2', role: 'tool', tool_name: 'shell', timestamp: 160 },
      { id: 'u', role: 'user', content: 'primeiro', timestamp: 100 },
    ]);
    assert.deepEqual(items.map((item) => item.kind), ['message', 'tools', 'message']);
    assert.equal(items[0].kind === 'message' ? items[0].text : '', 'primeiro');
    assert.equal(items[1].kind === 'tools' ? items[1].count : 0, 2);
    assert.equal(items[1].kind === 'tools' ? items[1].names.join() : '', 'shell');
    assert.equal(items[2].kind === 'message' ? items[2].text : '', 'segundo');
  });

  test('thread: hidden scaffolding rows are not rendered, undated rows keep their order', () => {
    const items = buildItems([
      { id: 'h', role: 'system', content: '', display_kind: 'hidden' },
      { id: 'u', role: 'user', content: 'ok' },
      { id: 'a', role: 'assistant', content: '' },
    ]);
    assert.equal(items.length, 2);
    assert.equal(items.every((item) => item.kind === 'message'), true);
  });

  test('thread: an assistant row that narrates AND calls a tool keeps its text, and the call collapses', () => {
    // 0.4.0 (F3) changed this on purpose: 0.3.0 dropped the prose and showed only "1 chamada a
    // ferramentas", which threw away what the agent said. The text is a bubble now, the call is
    // still one collapsed row.
    const items = buildItems([{ id: 'a', role: 'assistant', content: 'vou ver', tool_calls: [{ id: 'x' }] }]);
    assert.equal(items.length, 2);
    assert.equal(items[0].kind, 'message');
    assert.equal((items[0] as { text: string }).text, 'vou ver');
    assert.equal(items[1].kind, 'tools');
    assert.equal(sortMessages([{ id: '1', timestamp: 5 }, { id: '2', timestamp: 3 }]).map((m) => m.id).join(), '2,1');
  });

  test('0.19.1: an answer row that CARRIES reasoning still renders as a bubble, under its reasoning', () => {
    // The shipped bug: `isReasoningMessage` is true for the final answer too (the gateway stores
    // `reasoning`/`reasoning_content` beside `content`), the row took the machinery branch, and the
    // only rescue for prose there was gated on `isToolMessage`. 8 of the 10 newest sessions on the
    // live gateway lost their final answer; this row is that shape.
    const items = buildItems([
      { id: 'u', role: 'user', content: 'pergunta', timestamp: 100 },
      {
        id: 'a',
        role: 'assistant',
        content: 'A resposta final.',
        reasoning_content: 'pensei muito',
        timestamp: 200,
      },
    ] as never as Parameters<typeof buildItems>[0]);
    assert.deepEqual(items.map((item) => item.kind), ['message', 'reasoning', 'message']);
    assert.equal(items[2].kind === 'message' ? items[2].text : '', 'A resposta final.');
    assert.equal(items[2].kind === 'message' ? items[2].role : '', 'assistant');

    // MUTATION: put `&& isToolMessage(message)` back on the prose gate → the answer item is gone and
    // the kinds read ['message','reasoning'] (this is the bug, exactly).
    // MUTATION: flush the run AFTER pushing the bubble → the kinds read ['message','message',
    // 'reasoning'] and the answer sits above its own thinking.
  });

  test('0.19.1: reasoning-only rows never become bubbles, and an answer with calls keeps its old order', () => {
    // A row with thinking and NO prose is still machinery — nothing to draw as a bubble.
    const reasoningOnly = buildItems([{ id: 'r', role: 'assistant', content: '', reasoning: 'só penso' }] as never as Parameters<
      typeof buildItems
    >[0]);
    assert.deepEqual(reasoningOnly.map((item) => item.kind), ['reasoning']);
    assert.equal(reasoningOnly.length, 1);

    // A row that narrates AND calls a tool: bubble first, then its block — 0.4.0's order, kept. The
    // block's own internal order is reasoning then calls (flushRun), so a narrating row reads
    // sentence → Thinking → calls, exactly as it did before 0.19.1. Only the ANSWER case (no calls)
    // puts the machinery above the bubble, because that reasoning is the thing the answer came out of.
    const narrates = buildItems([
      { id: 'n', role: 'assistant', content: 'vou ver', reasoning: 'talvez shell', tool_calls: [{ id: 'x', function: { name: 'terminal' } }] },
    ] as never as Parameters<typeof buildItems>[0]);
    assert.deepEqual(narrates.map((item) => item.kind), ['message', 'reasoning', 'tools']);
    assert.equal(narrates[0].kind === 'message' ? narrates[0].text : '', 'vou ver');
    assert.equal(narrates[2].kind === 'tools' ? narrates[2].count : 0, 1);

    // MUTATION: drop the `message.role !== 'tool'` guard → a tool RESULT row with text becomes a
    // bubble, and the run's call count collapses to zero.
    const withResult = buildItems([
      { id: 'n', role: 'assistant', content: '', tool_calls: [{ id: 'x', function: { name: 'terminal' } }] },
      { id: 't', role: 'tool', tool_call_id: 'x', tool_name: 'terminal', content: 'saída' },
    ] as never as Parameters<typeof buildItems>[0]);
    assert.deepEqual(withResult.map((item) => item.kind), ['tools']);
    assert.equal(withResult[0].kind === 'tools' ? (withResult[0].calls[0]?.result ?? null) : null, 'saída');
  });

  // ─────────────────────────────────────────────────────── format ──
  test('format: dates are DD-MM-YYYY and times HH:MM', () => {
    const stamp = Date.UTC(2026, 0, 5, 9, 7, 0) / 1000;
    assert.equal(formatDate(stamp), '05-01-2026');
    assert.equal(formatDateTime(stamp).startsWith('05-01-2026 '), true);
    assert.equal(formatDate(null), '');
    assert.equal(formatDate(0), '');
  });

  test('format: age is relative and hours use a decimal comma', () => {
    const now = Date.now();
    assert.equal(formatAge(now / 1000, now), 'agora mesmo');
    assert.equal(formatAge(now / 1000 - 300, now), 'há 5 min');
    assert.equal(formatAge(now / 1000 - 7200, now), 'há 2 h');
    assert.equal(formatHours(750), '12,5 h');
    assert.equal(formatHours(null), '');
  });

  test('format: multimodal content renders as text, unknown parts as their raw type', () => {
    assert.equal(contentToText('plain'), 'plain');
    assert.equal(contentToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'a\nb');
    assert.equal(contentToText([{ type: 'image_url', image_url: { url: 'x' } }]), '[imagem]');
    assert.equal(contentToText([{ type: 'weird' }]), '[weird]');
    assert.equal(contentToText(null), '');
    assert.equal(initialOf('  ana'), 'A');
    assert.equal(initialOf(''), '');
  });

  // ─────────────────────────────────────────────────────── settings ──
  test('settings: profile names are cleaned, deduped and validated', () => {
    assert.deepEqual(splitProfiles('cora, verity\ncora\n/p/cora/\n\nbad name\n'), ['cora', 'verity']);
  });

  test('settings: base URL validation accepts a real origin and names the failures', () => {
    assert.deepEqual(checkBaseUrl('http://100.64.0.5:8642/'), { ok: true, value: 'http://100.64.0.5:8642' });
    assert.equal(checkBaseUrl('').ok, false);
    assert.equal(checkBaseUrl('100.64.0.5:8642').ok, false);
    assert.equal(checkBaseUrl('ftp://x').ok, false);
    assert.equal(profilePrefix(''), '');
    assert.equal(profilePrefix('default'), '');
    assert.equal(profilePrefix('cora'), '/p/cora');
  });

  test('settings: round-trips through storage with the key in its own slot', async () => {
    __resetStoreProbe();
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      baseUrl: MOCK_BASE,
      apiKey: 'k-1',
      profiles: ['cora'],
      model: 'm',
      routes: [{ role: 'lan', priority: 0, url: MOCK_BASE, insecure: false }],
    };

    await saveSettings(settings);
    const loaded = await loadSettings();
    assert.deepEqual(loaded, settings);
    await saveLastSeen({ cora: 123 });
    assert.deepEqual(await loadLastSeen(), { cora: 123 });
    await saveSettings({ ...settings, apiKey: '' });
    assert.equal((await loadSettings()).apiKey, '');
  });

  test('settings: a corrupt settings blob degrades to defaults instead of crashing', async () => {
    __resetStoreProbe();
    const { storeSet } = await import('../src/storage');
    await storeSet('personae.settings.v1', '{not json');
    assert.deepEqual(await loadSettings(), { ...DEFAULT_SETTINGS, apiKey: '' });
  });

  // ─────────────────────────────────────────────────── language (i18n) ──
  test('i18n: a fresh install defaults to English', async () => {
    __resetStoreProbe();
    assert.equal(DEFAULT_LANGUAGE, 'en');
    // 0.9.1 S4.1: the SETTING is gone, so there is nothing to default — the table's own default is the
    // only thing that decides, and nothing in the app can move off it. The old assertion here read
    // `loaded.language === 'en'`.
    assert.equal('language' in DEFAULT_SETTINGS, false, 'there is no language field any more');
    const loaded = await loadSettings();
    assert.equal('language' in (loaded as unknown as Record<string, unknown>), false, 'and loadSettings does not invent one');
  });

  test('i18n: a stored language is IGNORED — and its other stored values still survive', async () => {
    // SUPERSEDED IN 0.9.1 (S4.1): this test used to be "an existing install without a language field
    // keeps Portuguese". Language is no longer a setting: the user, 2026-10-13, *"remove language and
    // English is default."* The migration claim it made (an old blob decides the language) is exactly
    // the behaviour that had to go, so it is pinned the other way round here: a stored `language` is
    // read by nobody. See the 0.9.1 S4.1 test for the app-level version of this.
    __resetStoreProbe();
    const { storeSet } = await import('../src/storage');
    await storeSet(
      'personae.settings.v1',
      JSON.stringify({ baseUrl: 'http://10.0.0.15:9119', surface: 'dashboard', profiles: [], model: '', language: 'pt', autoConnect: true, openTailscaleOnFailure: true }),
    );
    const loaded = await loadSettings();
    assert.equal('language' in (loaded as unknown as Record<string, unknown>), false, 'the stored key is dropped, not honoured');
    assert.equal(loaded.autoConnect, true, 'a stored value still survives the change');
    assert.equal(loaded.openTailscaleOnFailure, true, 'a stored value still survives the change');

    // …and saving back does not write one either, so the key disappears from the blob for good.
    await saveSettings({ ...loaded, autoConnect: false });
    assert.equal((await loadSettings()).autoConnect, false);
    __resetStoreProbe();
  });

  test('i18n: setLanguage switches t.* live through the same import', async () => {
    await inLanguage('en', () => {
      assert.equal(t.settings.title, 'Settings');
      assert.equal(t.roster.groups.ungrouped, 'No group');
      assert.equal(t.roster.messages(2), '2 messages');
      assert.equal(formatAge(Date.now() / 1000, Date.now()), 'just now');
    });
    await inLanguage('pt', () => {
      assert.equal(t.settings.title, 'Definições');
      assert.equal(t.roster.groups.ungrouped, 'Sem grupo');
      assert.equal(t.roster.messages(2), '2 mensagens');
      assert.equal(formatAge(Date.now() / 1000, Date.now()), 'agora mesmo');
    });
    // The exported log follows the chosen language too.
    await inLanguage('en', () => {
      const doc = buildLogDocument({ appVersion: '0', versionCode: '0', surface: 's', baseUrl: '' }, '', []);
      assert.match(doc, /support log/);
      assert.doesNotMatch(doc, /registo de diagnóstico/);
    });
  });

  test('i18n: pt never leads en, and en leads only by the named 0.9.1 keys', () => {
    // SUPERSEDED IN 0.9.1 (S4.2): this read `assert.deepEqual(pt, en)` — "the two tables have the same
    // keys". the user's rule for new strings is now "an EN entry only" (§1.4), and the PT table is to be
    // left in place rather than extended. So the guard becomes two-sided and exact: EN may lead PT by
    // EXACTLY the keys named in `EN_ONLY_SETTINGS_KEYS`, and PT may never carry a key EN does not have.
    // The asymmetry therefore cannot grow quietly, and PT still cannot lose a pre-existing string.
    const shape = (value: unknown, path: string, out: string[]): string[] => {
      if (typeof value === 'function') out.push(`${path}()/${(value as (...a: unknown[]) => unknown).length}`);
      else if (value && typeof value === 'object') {
        for (const key of Object.keys(value as object).sort()) shape((value as Record<string, unknown>)[key], `${path}.${key}`, out);
      } else out.push(`${path}:${typeof value}`);
      return out;
    };
    const en = shape(stringsFor('en'), 't', []);
    const pt = shape(stringsFor('pt'), 't', []);
    const enOnly = en.filter((leaf) => !pt.includes(leaf)).sort();
    const expectedEnOnly = EN_ONLY_SETTINGS_KEYS.map((key) => `t.settings.${key}:string`).sort();
    assert.deepEqual(enOnly, expectedEnOnly, 'EN leads PT by exactly the named 0.9.1 keys, and by nothing else');
    assert.deepEqual(pt.filter((leaf) => !en.includes(leaf)), [], 'and PT never leads — it cannot invent a key');
    assert.ok(en.length > 300, `expected the full table, got ${en.length} leaves`);
    assert.ok(pt.length >= en.length - expectedEnOnly.length, 'PT still holds the whole pre-0.9.1 table');
    // Every string leaf is filled in, in both languages.
    for (const language of ['en', 'pt'] as const) {
      const empties: string[] = [];
      const walk = (value: unknown, path: string) => {
        if (typeof value === 'string') { if (!value.trim()) empties.push(path); }
        else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
      };
      walk(stringsFor(language), language);
      assert.deepEqual(empties, []);
    }
  });

  test('i18n: the swept Portuguese strings are no longer hardcoded outside the table', () => {
    const root = process.cwd();
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name) && !full.endsWith(join('src', 'i18n.ts'))) files.push(full);
      }
    };
    walk(join(root, 'src'));
    walk(join(root, 'app'));
    const swept = [
      'Personae — registo de diagnóstico',
      'Últimas falhas:',
      'cabeçalhos de autenticação, bilhetes e tokens',
      'endereço sem host ou porta',
      'a ligação abriu mas não houve resposta',
      "'enviado'",
      'automático desligado',
      'indisponível nesta plataforma',
      'erro na transmissão',
      'sessão sem id',
      'não é suportado nesta ligação',
      'Bearer do dashboard',
      'modelo por omissão do gateway',
      'agora mesmo',
      'caracteres)',
      "'API do gateway (:9222)'",
      'tempo esgotado',
      'falha de rede',
      'ticket ausente',
      'Ignorado:',
    ];
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const literal of swept) if (text.includes(literal)) hits.push(`${file.slice(root.length + 1)}: ${literal}`);
    }
    assert.deepEqual(hits, []);
  });

  // ──────────────────────────────────────────── Tailscale opt-in defaults ──
  test('tailscale: auto-connect and open-on-failure are OFF by default', async () => {
    assert.equal(DEFAULT_SETTINGS.autoConnect, false);
    assert.equal(DEFAULT_SETTINGS.openTailscaleOnFailure, false);
    __resetStoreProbe();
    const fresh = await loadSettings();
    assert.equal(fresh.autoConnect, false);
    assert.equal(fresh.openTailscaleOnFailure, false);
    assert.deepEqual(
      tailscalePolicy(fresh, { canTrigger: true, installed: true }),
      { sendTrigger: false, openOnFailure: false },
      'with the defaults the app neither raises nor opens Tailscale',
    );
    assert.deepEqual(
      tailscalePolicy({ autoConnect: true, openTailscaleOnFailure: true }, { canTrigger: true, installed: true }),
      { sendTrigger: true, openOnFailure: true },
    );
    assert.equal(tailscalePolicy({ autoConnect: true, openTailscaleOnFailure: true }, { canTrigger: true, installed: false }).openOnFailure, false);
  });

  test('tailscale: a direct LAN route still connects with both Tailscale flags off', async () => {
    const settings = settingsFor(gateway.url, {
      routes: [{ role: 'lan', priority: 0, url: gateway.url, insecure: false }],
    });
    assert.equal(settings.autoConnect, false);
    assert.equal(settings.openTailscaleOnFailure, false);
    const tcp = (host: string, port: number, timeoutMs: number) =>
      new Promise<boolean>((resolve) => {
        const socket = netConnect({ host, port });
        const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
        socket.setTimeout(timeoutMs, () => done(false));
        socket.once('connect', () => done(true));
        socket.once('error', () => done(false));
      });
    const health = async (url: string) => {
      const response = await fetch(`${url.replace(/\/+$/, '')}/v1/health`).catch(() => null);
      return response ? { status: response.status, ok: response.ok } : null;
    };
    const result = await connectThrough({
      routes: effectiveRoutes(settings),
      insecureAck: settings.insecureRouteAck,
      preferredRole: settings.preferredRouteRole,
      probeTimeoutMs: settings.probeTimeoutMs,
      deadlineMs: 3_000,
      probe: probeRoute({ tcp, health }),
    });
    assert.equal(result.reason, 'selected');
    assert.equal(result.route?.url, gateway.url);
    assert.deepEqual(tailscalePolicy(settings, { canTrigger: true, installed: true }), { sendTrigger: false, openOnFailure: false });
  });

  // ───────────────────────────────────────────── routes: inference (§2) ──
  test('routes: role inference covers tailnet (incl. 100.64.0.0/10), LAN and public', () => {
    // MagicDNS name -> tailscale
    assert.equal(inferRole('https://personae-sk.tail0000demo.ts.net:10443'), 'tailscale');
    // 100.64.0.0/10, including both boundaries
    assert.equal(inferRole('http://100.64.0.0:9222'), 'tailscale');
    assert.equal(inferRole('http://100.64.0.11:9222'), 'tailscale');
    assert.equal(inferRole('http://100.127.255.255:9222'), 'tailscale');
    assert.equal(isCgnatHost('100.64.0.11'), true);
    // just outside the CGNAT block
    assert.equal(inferRole('http://100.63.255.255:9222'), 'public');
    assert.equal(inferRole('http://100.128.0.0:9222'), 'public');
    // RFC1918
    assert.equal(inferRole('http://10.0.0.15:9222'), 'lan');
    assert.equal(inferRole('http://172.16.0.1:9222'), 'lan');
    assert.equal(inferRole('http://172.31.255.255:9222'), 'lan');
    assert.equal(inferRole('http://192.168.1.50:9222'), 'lan');
    assert.equal(inferRole('http://172.32.0.1:9222'), 'public');
    // documented refinement: loopback is private, never "public"
    assert.equal(inferRole('http://127.0.0.1:9222'), 'lan');
    // everything else
    assert.equal(inferRole('https://gateway.example.com:443'), 'public');
    assert.equal(inferRole('nonsense'), 'public');
  });

  // ────────────────────────────────────── routes: priority (§1, §2) ──
  const route = (url: string, priority: number, role = inferRole(url)): RouteCandidate =>
    ({ role, priority, url, insecure: false });

  test('routes: orderRoutes is a stable sort by strict priority', () => {
    const ordered = orderRoutes([route('http://c', 2), route('http://a', 0), route('http://b', 0)]);
    assert.deepEqual(ordered.map((r) => r.url), ['http://a', 'http://b', 'http://c']);
  });

  test('routes: reachability breaks ties but NEVER promotes a lower priority over a higher one', () => {
    const high = route('http://10.0.0.1:9222', 0);
    const low = route('http://10.0.0.2:9222', 10);
    const reachable = (url: string) => (candidate: RouteCandidate) => candidate.url === url;

    // The higher-priority route answers -> it wins, even though the lower one also answers.
    assert.equal(pickByPriority([high, low], () => true)?.url, high.url);
    assert.equal(pickByPriority([high, low], reachable(high.url))?.url, high.url);

    // The higher-priority route is dead -> failover to the lower group (this is NOT promotion: the
    // higher group was exhausted first, which is exactly the DNS SRV contract).
    assert.equal(pickByPriority([high, low], reachable(low.url))?.url, low.url);

    // Only ties are broken by reachability: same priority, first dead, second alive.
    const first = route('http://10.0.0.3:9222', 5);
    const second = route('http://10.0.0.4:9222', 5);
    assert.equal(pickByPriority([first, second], reachable(second.url))?.url, second.url);

    // Nothing reachable -> null, never a guess.
    assert.equal(pickByPriority([high, low], () => false), null);
  });

  test('routes: a manual pin is honoured, and bypassing it is reported out loud', () => {
    const lan = route('http://10.0.0.15:9222', 0, 'lan');
    const ts = route('http://100.64.0.11:9222', 1, 'tailscale');

    // Pin asks for tailscale and tailscale answers -> the pin is honoured (priority is irrelevant to
    // a pin: that is the whole point of pinning).
    const honoured = selectRoute([lan, ts], () => true, { insecureAck: true, preferredRole: 'tailscale' });
    assert.equal(honoured.reason, 'selected');
    assert.equal(honoured.route?.url, ts.url);

    // Pin asks for tailscale and it is unreachable -> fall back, and SAY that the pin was bypassed
    // rather than silently ignoring the user's choice.
    const pinned = selectRoute([lan, ts], (r) => r.url === lan.url, { insecureAck: true, preferredRole: 'tailscale' });
    assert.equal(pinned.reason, 'pin-bypassed');
    assert.equal(pinned.route?.url, lan.url);

    // Nothing reachable at all: still no fallback, and the pin is not "honoured" by inventing one.
    const none = selectRoute([lan, ts], () => false, { insecureAck: true, preferredRole: 'tailscale' });
    assert.equal(none.reason, 'none-reachable');
    assert.equal(none.route, null);

    const auto = selectRoute([lan, ts], () => true, { insecureAck: true, preferredRole: null });
    assert.equal(auto.route?.url, lan.url); // strict priority wins in Auto
  });

  test('routes: security policy — public http is refused, private http needs the ack', () => {
    // A public origin must be https.
    assert.deepEqual(
      checkRoute(route('http://gateway.example.com:9222', 0, 'public'), { insecureAck: true }),
      { ok: false, reason: 'public-http' },
    );
    assert.equal(checkRoute(route('https://gateway.example.com:9222', 0, 'public'), { insecureAck: false }).ok, true);

    // A private overlay over plain http is permitted only with explicit consent.
    assert.deepEqual(
      checkRoute(route('http://100.64.0.11:9222', 0, 'tailscale'), { insecureAck: false }),
      { ok: false, reason: 'needs-ack' },
    );
    assert.equal(checkRoute(route('http://100.64.0.11:9222', 0, 'tailscale'), { insecureAck: true }).ok, true);

    // Loopback needs no consent (nothing leaves the machine).
    assert.equal(checkRoute(route('http://127.0.0.1:9222', 0, 'lan'), { insecureAck: false }).ok, true);

    // A mislabelled role cannot talk its way past the https rule for public origins: the role is
    // re-inferred from the URL, never taken from the stored field.
    assert.deepEqual(
      checkRoute({ role: 'tailscale', priority: 0, url: 'http://gateway.example.com:9222', insecure: false }, { insecureAck: true }),
      { ok: false, reason: 'public-http' },
    );

    assert.deepEqual(checkRoute(route('not-a-url', 0), { insecureAck: true }), { ok: false, reason: 'bad-url' });

    // Violating routes are skipped, and named, rather than silently used or silently dropped.
    const decision = selectRoute(
      [route('http://gateway.example.com:9222', 0, 'public'), route('http://10.0.0.15:9222', 1, 'lan')],
      () => true,
      { insecureAck: true },
    );
    assert.equal(decision.route?.url, 'http://10.0.0.15:9222');
    assert.deepEqual(decision.rejected.map((r) => r.reason), ['public-http']);
  });

  test('routes: a tailnet http route is WireGuard-encrypted, never "public plaintext"', () => {
    const raw = transportSecurityNote(route('http://100.64.0.11:9222', 0, 'tailscale'));
    assert.ok(raw.includes('WireGuard'), `expected a WireGuard note, got: ${raw}`);
    assert.equal(/público|plaintext|claro/i.test(raw), false, `must not read as public plaintext: ${raw}`);

    const serve = transportSecurityNote(route('https://host.tail0000demo.ts.net:10443', 0, 'tailscale'));
    assert.ok(serve.includes('TLS'), serve);

    const lan = transportSecurityNote(route('http://10.0.0.15:9222', 0, 'lan'));
    assert.ok(lan.includes('local'), lan);
  });

  test('routes: migration derives candidates from a legacy baseUrl, and renumbering re-packs order', () => {
    assert.deepEqual(routesFromBaseUrl('http://10.0.0.15:9222/'), [
      { role: 'lan', priority: 0, url: 'http://10.0.0.15:9222', insecure: false },
    ]);
    assert.deepEqual(routesFromBaseUrl(''), []);

    // A settings object that only knows baseUrl still yields one candidate.
    assert.equal(effectiveRoutes({ baseUrl: 'https://a.ts.net:10443' }).length, 1);
    assert.equal(effectiveRoutes({ baseUrl: 'x', routes: [route('http://10.0.0.1:9222', 3)] }).length, 1);

    // Storage rows that are malformed are dropped, never guessed at.
    assert.deepEqual(normalizeRoutes([{ url: 'nonsense' }, { url: 'http://10.0.0.1:9222' }, null, 7]), [
      { role: 'lan', priority: 0, url: 'http://10.0.0.1:9222', insecure: false },
    ]);
    assert.deepEqual(normalizeRoutes('not an array'), []);

    const moved = moveRoute([route('http://a', 0), route('http://b', 1), route('http://c', 2)], 0, 2);
    assert.deepEqual(moved.map((r) => r.url), ['http://b', 'http://c', 'http://a']);
    assert.deepEqual(moved.map((r) => r.priority), [0, 1, 2]);
    assert.deepEqual(renumberRoutes([route('http://a', 40), route('http://b', 7)]).map((r) => r.priority), [0, 1]);
  });

  // ─────────────────────────────────────── failures: taxonomy (§4) ──
  test('failures: the taxonomy maps each condition to its documented class', () => {
    assert.equal(classifyStatus(401), 'permanent');
    assert.equal(classifyStatus(403), 'permanent');
    assert.equal(classifyStatus(429), 'backoff');
    assert.equal(classifyStatus(500), 'server');
    assert.equal(classifyStatus(502), 'server');
    assert.equal(classifyStatus(404), 'route');
    assert.equal(classifyStatus(408), 'transient');
    assert.equal(classifyStatus(400), 'permanent');

    // Retry permission follows from the class.
    assert.equal(shouldRetry('permanent'), false);
    assert.equal(shouldRetry('route'), false);
    assert.equal(shouldRetry('transient'), true);
    assert.equal(shouldRetry('server'), true);
    assert.equal(shouldRetry('backoff'), true);

    assert.equal(nextDelayMs('permanent', 0), null);
    assert.equal(nextDelayMs('route', 0), null);
    assert.equal(typeof nextDelayMs('transient', 0), 'number');
  });

  test('failures: a rejected key is permanent and is NEVER retried', async () => {
    let calls = 0;
    const sleepCalls: number[] = [];
    const result = await attemptWithPolicy(
      async () => {
        calls += 1;
        throw new ApiError('chave recusada', { kind: 'http', status: 401 });
      },
      { maxAttempts: 5, sleep: async (ms) => { sleepCalls.push(ms); } },
    );
    assert.equal(calls, 1, 'a 401 must be attempted exactly once');
    assert.equal(sleepCalls.length, 0, 'a 401 must never back off and retry');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'permanent');
    assert.equal(result.cls, 'permanent');

    // 403 behaves the same way.
    let forbidden = 0;
    await attemptWithPolicy(async () => { forbidden += 1; throw new ApiError('x', { kind: 'http', status: 403 }); }, { maxAttempts: 4 });
    assert.equal(forbidden, 1);
  });

  test('failures: timeouts back off with jitter, and the delay stays under the cap', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const result = await attemptWithPolicy(
      async () => {
        calls += 1;
        if (calls < 3) throw new ApiError('timeout', { kind: 'timeout' });
        return 'ok';
      },
      { maxAttempts: 5, baseMs: 100, capMs: 10_000, random: () => 0.5, sleep: async (ms) => { sleeps.push(ms); } },
    );
    assert.deepEqual(result, { ok: true, value: 'ok', tries: 3, cls: null });
    assert.equal(sleeps.length, 2, 'two waits between three tries');
    assert.ok(sleeps.every((ms) => ms > 0 && ms <= 10_000), `delays out of range: ${sleeps}`);

    // Equal jitter: half the raw value is fixed, the other half is random, so 0 gives raw/2 and 1
    // gives raw. Without jitter every device waking from doze would retry in lockstep.
    assert.equal(retryDelayMs(0, { baseMs: 1000, capMs: 8000, random: () => 0 }), 500);
    assert.equal(retryDelayMs(0, { baseMs: 1000, capMs: 8000, random: () => 1 }), 1000);
    assert.ok(
      retryDelayMs(4, { baseMs: 100, capMs: 10_000, random: () => 0.9 }) >
        retryDelayMs(4, { baseMs: 100, capMs: 10_000, random: () => 0.1 }),
    );

    // Capped, and safe against 2**n overflow at large attempt numbers.
    assert.equal(retryDelayMs(3, { baseMs: 1000, capMs: 4000, random: () => 1 }), 4000);
    assert.equal(retryDelayMs(200, { baseMs: 1000, capMs: 4000, random: () => 1 }), 4000);

    // A 429 waits the server's own period rather than our backoff.
    assert.equal(parseRetryAfter('12', 0), 12_000);
    assert.equal(parseRetryAfter(null, 0), null);
    assert.equal(parseRetryAfter('not a date', 0), null);
    assert.equal(nextDelayMs('backoff', 0, { retryAfterMs: 1500, capMs: 20_000, random: () => 1 }), 1500);
    assert.equal(nextDelayMs('backoff', 5, { retryAfterMs: 300_000, capMs: 20_000, random: () => 1 }), 20_000);
  });

  test('failures: nothing is retried once the app is backgrounded', async () => {
    let foreground = true;
    let calls = 0;
    const result = await attemptWithPolicy(
      async () => {
        calls += 1;
        throw new ApiError('timeout', { kind: 'timeout' });
      },
      {
        maxAttempts: 6,
        isForeground: () => foreground,
        sleep: async () => { foreground = false; },
      },
    );
    assert.equal(calls, 1);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'backgrounded');

    // And a call that starts while already backgrounded never runs at all.
    let never = 0;
    const backgrounded = await attemptWithPolicy(async () => { never += 1; return 'x'; }, { isForeground: () => false });
    assert.equal(never, 0);
    assert.equal(backgrounded.ok, false);
    assert.equal(backgrounded.reason, 'backgrounded');
  });

  // ─────────────────────────────────────── connect engine (§1, §4) ──
  function fakeClock(start = 1_000) {
    let value = start;
    return { now: () => value, advance: (ms: number) => { value += ms; } };
  }

  test('connect: re-evaluates on a network change and hops LAN -> Tailscale', async () => {
    // Same gateway, two routes. On Wi-Fi the LAN one answers; off Wi-Fi it is gone and the tailnet
    // route takes over. This is the mechanism that replaces "open Tailscale first, then the app".
    const lan = route('http://10.0.0.15:9222', 0, 'lan');
    const ts = route('http://100.64.0.11:9222', 1, 'tailscale');
    const clock = fakeClock();

    const onLan = await connectThrough({
      routes: [lan, ts], insecureAck: true, probeTimeoutMs: 50, deadlineMs: 5_000,
      now: clock.now, sleep: async (ms) => clock.advance(ms), random: () => 1,
      probe: async (candidate) => (candidate.url === lan.url ? { ok: true, ms: 4 } : { ok: false, failure: 'transient' }),
    });
    assert.equal(onLan.route?.url, lan.url);
    assert.equal(onLan.reason, 'selected');

    // Network changed: a fresh run with a fresh cache, LAN now unreachable.
    const offLan = await connectThrough({
      routes: [lan, ts], insecureAck: true, probeTimeoutMs: 50, deadlineMs: 5_000,
      now: clock.now, sleep: async (ms) => clock.advance(ms), random: () => 1,
      probe: async (candidate) => (candidate.url === ts.url ? { ok: true, ms: 12 } : { ok: false, failure: 'transient' }),
    });
    assert.equal(offLan.route?.url, ts.url);
    assert.equal(offLan.reason, 'selected');
  });

  test('connect: a 401 stops the whole run and never probes another route', async () => {
    const ts = route('https://host.tail0000demo.ts.net:10443', 0, 'tailscale');
    const lan = route('http://10.0.0.15:9222', 1, 'lan');
    const probed: string[] = [];
    const clock = fakeClock();

    const result = await connectThrough({
      routes: [ts, lan], insecureAck: true, probeTimeoutMs: 50, deadlineMs: 10_000,
      now: clock.now, sleep: async (ms) => clock.advance(ms),
      probe: async (candidate) => {
        probed.push(candidate.url);
        return { ok: false, failure: 'permanent', detail: 'HTTP 401' };
      },
    });

    assert.equal(result.reason, 'permanent');
    assert.equal(result.route, null);
    assert.deepEqual(probed, [ts.url], 'a rejected credential must stop everything, immediately');
    assert.equal(result.attempts.length, 1);
    assert.deepEqual(result.permanent, { failure: 'permanent', detail: 'HTTP 401' });
  });

  test('connect: a 404 kills only that route, and the next candidate is still tried', async () => {
    const wrong = route('http://10.0.0.15:9999', 0, 'lan');
    const right = route('http://10.0.0.15:9222', 1, 'lan');
    const clock = fakeClock();

    const result = await connectThrough({
      routes: [wrong, right], insecureAck: true, probeTimeoutMs: 50, deadlineMs: 5_000,
      now: clock.now, sleep: async (ms) => clock.advance(ms), random: () => 1,
      probe: async (candidate) =>
        candidate.url === wrong.url ? { ok: false, failure: 'route', detail: 'HTTP 404' } : { ok: true, ms: 3 },
    });

    assert.equal(result.route?.url, right.url);
    assert.equal(result.cache.get(wrong.url)?.dead, true, 'a 404 is dead for this run');
    assert.equal(
      result.attempts.filter((attempt) => attempt.url === wrong.url).length,
      1,
      'a wrong route is not retried',
    );
  });

  test('connect: polling never happens while backgrounded, and stops mid-run', async () => {
    const lan = route('http://10.0.0.15:9222', 0, 'lan');
    const clock = fakeClock();
    let probes = 0;

    const alreadyAway = await connectThrough({
      routes: [lan], insecureAck: true, probeTimeoutMs: 10, deadlineMs: 1_000,
      isForeground: () => false, now: clock.now, sleep: async () => undefined,
      probe: async () => { probes += 1; return { ok: true, ms: 1 }; },
    });
    assert.equal(alreadyAway.reason, 'backgrounded');
    assert.equal(probes, 0, 'nothing may be probed in the background');

    let foreground = true;
    const halfway = await connectThrough({
      routes: [lan], insecureAck: true, probeTimeoutMs: 10, deadlineMs: 60_000,
      isForeground: () => foreground, now: clock.now, sleep: async (ms) => clock.advance(ms),
      probe: async () => { probes += 1; foreground = false; return { ok: false, failure: 'transient' }; },
    });
    assert.equal(halfway.reason, 'backgrounded');
    assert.equal(probes, 1, 'backgrounding mid-run cancels the loop');
  });

  test('connect: gives up at the deadline instead of polling forever', async () => {
    const ts = route('http://100.64.0.11:9222', 0, 'tailscale');
    const clock = fakeClock();
    const result = await connectThrough({
      routes: [ts], insecureAck: true, probeTimeoutMs: 50, deadlineMs: 3_000,
      now: clock.now, sleep: async (ms) => clock.advance(ms), random: () => 1,
      probe: async () => ({ ok: false, failure: 'transient', detail: 'sem resposta' }),
    });
    assert.equal(result.reason, 'deadline');
    assert.equal(result.route, null);
    assert.ok(result.elapsedMs <= 3_000, `overran the deadline: ${result.elapsedMs}`);
    assert.ok(result.attempts.length >= 1);
  });

  test('connect: the probe cache is per candidate, so one dead route cannot poison a healthy one', () => {
    const cache = createProbeCache();
    const a = route('http://10.0.0.1:9222', 0, 'lan');
    const b = route('http://10.0.0.2:9222', 0, 'lan');

    cache.record(a.url, { ok: false, failure: 'transient' }, 0);
    assert.equal(cache.isReachable(a), false);
    assert.equal(cache.isReachable(b), false, 'an unprobed route is not reachable either');

    cache.record(b.url, { ok: true, ms: 2 }, 0);
    assert.equal(cache.isReachable(b), true);
    assert.equal(cache.isReachable(a), false, 'b answering must not mark a reachable');

    // A transient failure backs off on its own schedule, per candidate: it becomes retryable at
    // `at + delay`, not immediately, and not because of anything another route did.
    const deterministic = createProbeCache({ random: () => 1 });
    deterministic.record(a.url, { ok: false, failure: 'transient' }, 1_000);
    assert.equal(deterministic.get(a.url)?.retryAt, 1_500, 'base 500ms backoff, jitter at its ceiling');
    assert.equal(deterministic.get(a.url)?.dead, false);

    // A 404 means "this URL is not the route": dead for this run, never retried, and still only
    // that candidate is affected.
    deterministic.record(a.url, { ok: false, failure: 'route', detail: 'HTTP 404' }, 2_000);
    assert.equal(deterministic.get(a.url)?.retryAt, Infinity);
    assert.equal(deterministic.get(a.url)?.dead, true);
    assert.equal(deterministic.isReachable(b), false);
  });


  // ────────────────────────────────── dashboard transport (0.4.0 / P0.2) ──
  // The app targets the gated dashboard, not the :9222 api_server. Every shape asserted here comes
  // from the serving code (see src/api/dashboard.ts for the file:line map) and is reproduced by
  // mock/dashboard.mjs, including a real WebSocket upgrade with a fake JSON-RPC dispatch.
  const DASH_BEARER = 'test-bearer-0123456789abcdef0123456789abcdef';
  const dashboard = createMockDashboard({ port: 8792, bearer: DASH_BEARER });
  await dashboard.listen();
  const dash = createDashboardClient(settingsFor(dashboard.url, { apiKey: DASH_BEARER }), {
    timeoutMs: 4000,
    rpcTimeoutMs: 4000,
  });

  async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for the condition');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  test('dashboard: /api/profiles lists profiles and flags the ones that have an avatar', async () => {
    const profiles = await dash.profiles();
    assert.equal(profiles.length, 2);
    assert.equal(profiles[0].name, 'default');
    assert.equal(profiles[0].has_avatar, true);
    assert.equal(profiles[1].has_avatar, false, 'the cheap existence flag drives the monogram fallback');
  });

  test('dashboard: a wrong bearer is a 401 through the shared error ladder', async () => {
    const wrong = createDashboardClient(settingsFor(dashboard.url, { apiKey: 'nope' }), { timeoutMs: 4000 });
    await expectApiError(() => wrong.profiles(), (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.kind, 'http');
    });
  });

  test('dashboard: settings with no bearer fail before any request is made', async () => {
    const unconfigured = createDashboardClient(settingsFor(dashboard.url, { apiKey: '' }), { timeoutMs: 4000 });
    await expectApiError(() => unconfigured.profiles(), (error) => {
      assert.equal(error.kind, 'config');
    });
  });

  test('dashboard: a registered token route answers the seam body; an unregistered one the gate body', async () => {
    const gate = await fetch(`${dashboard.url}/api/profiles`);
    const seam = await fetch(`${dashboard.url}/api/profiles/sessions/sidebar`);
    assert.equal(gate.status, 401);
    assert.equal(seam.status, 401);
    const gateBody = (await gate.json()) as Record<string, unknown>;
    const seamBody = (await seam.json()) as Record<string, unknown>;
    assert.equal(gateBody.reason, 'no_cookie');
    assert.equal(gateBody.login_url, '/login');
    // The token seam owns the whole path and never consults a cookie — the distinction measured on
    // the live dashboard (logs/p0.1-spike.txt §4) and the reason the app only registers paths the
    // dashboard SPA itself never calls.
    assert.equal(seamBody.reason, undefined);
    assert.equal(seamBody.login_url, undefined);
  });

  test('dashboard: the rail returns every profile\'s sessions with profile_totals in one call', async () => {
    const rail = await dash.rail('all');
    assert.equal(rail.sessions.length, 2);
    assert.equal(rail.total, 2);
    assert.equal((rail.profile_totals as Record<string, number>).beta, 1);
  });

  test('dashboard: the sidebar slices wrap their sessions (the live shape, not bare arrays)', async () => {
    const side = await dash.sidebar('all', { recentsLimit: 5 });
    assert.equal(side.recents?.sessions.length, 2);
    assert.equal(side.cron?.sessions.length, 0);
    assert.equal(side.messaging?.total, 0);
  });

  test('dashboard: GET /api/sessions/{id}/messages returns `messages`, not the api_server\'s `data`', async () => {
    const page = await dash.messages('sess-1', 'default');
    assert.equal(page.session_id, 'sess-1');
    assert.equal(page.messages.length, 9);
    assert.equal((page as unknown as Record<string, unknown>).data, undefined);
  });

  test('dashboard: PATCH returns the title the server stored', async () => {
    const renamed = await dash.rename('sess-1', 'Título novo', 'default');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.title, 'Título novo');
    const detail = await dash.session('sess-1', 'default');
    assert.equal(detail.title, 'Título novo', 'GET /api/sessions/{id} is authoritative (F4)');
  });

  test('dashboard: a 404 for an unknown session keeps its HTTP identity', async () => {
    await expectApiError(() => dash.session('missing-session', 'default'), (error) => {
      assert.equal(error.status, 404);
    });
  });

  // ── the WS leg: one fresh ticket per connection, then JSON-RPC + events ──
  const allEvents: GatewayEvent[] = [];
  const deltas: string[] = [];
  const toolActivity: string[] = [];
  const live = await dash.connect({
    onEvent: (event) => allEvents.push(event),
  });
  live.on('message.delta', (event) => deltas.push(String(event.payload.text ?? '')));
  live.on('tool.start', (event) => toolActivity.push(`start:${String(event.payload.name ?? '')}`));
  live.on('tool.complete', (event) => toolActivity.push(`complete:${String(event.payload.name ?? '')}`));

  test('dashboard: the WS authenticates with a minted ticket and reports gateway.ready', () => {
    assert.equal(live.closed, false);
    assert.ok(
      allEvents.some((event) => event.type === 'gateway.ready'),
      'the gateway sends gateway.ready right after accept',
    );
  });

  test('dashboard: profiles.get_asset returns a data URL, and null when there is no asset', async () => {
    const withAvatar = await dash.asset(live, 'default');
    assert.ok(withAvatar?.startsWith('data:image/png;base64,'), 'rendered straight into <Image>, no new route');
    const withoutAvatar = await dash.asset(live, 'beta');
    assert.equal(withoutAvatar, null, 'found:false is a normal answer, not an error');
  });

  test('dashboard: prompt.submit streams deltas and live tool activity over the same socket', async () => {
    deltas.length = 0;
    toolActivity.length = 0;
    const sent = await live.rpc<{ ok: boolean }>('prompt.submit', { session_id: 'sess-1', text: 'Olá' });
    assert.equal(sent.ok, true);
    await waitFor(() => deltas.join('').length > 0 && toolActivity.length >= 2);
    assert.equal(deltas.join(''), 'Pronto: feito.');
    assert.deepEqual(toolActivity, ['start:read_file', 'complete:read_file']);
    const withSession = allEvents.filter((event) => event.sessionId === 'sess-1');
    assert.ok(withSession.length >= 4, 'events carry the session they belong to');
    assert.ok(allEvents.some((event) => event.type === 'message.complete'));
  });

  test('dashboard: an unknown RPC method comes back as an ApiError, not a hang', async () => {
    await expectApiError(() => live.rpc('nope.method'), (error) => {
      assert.equal(error.kind, 'http');
      assert.match(String(error.detail), /unknown method/);
    });
  });

  test('dashboard: a spent ticket cannot open a second socket (single use)', async () => {
    const { ticket } = await dash.wsTicket();
    const first = await openRawSocket(`${dashboard.wsUrl}?ticket=${ticket}`);
    await first.send(JSON.stringify({ jsonrpc: '2.0', id: 'x', method: 'session.interrupt' }));
    first.close();
    await expectRawSocketFailure(`${dashboard.wsUrl}?ticket=${ticket}`);
  });

  /**
   * 0.23.3 L1 — LEAVING IS NOT STOPPING.
   *
   * `chatStream`'s handle used to do both jobs: `close()` dropped the stream AND sent
   * `session.interrupt`. The thread screen calls it from its unmount cleanup, so the back button, a
   * thread switch, a profile switch or an app kill each killed the running turn — measured on the
   * phone as "Response stopped" under a reply the person never stopped. The turn belongs to the
   * gateway; the screen only holds a subscription.
   *
   * Both halves are pinned here, because a fix that made `close()` silent everywhere would trade one
   * bug for another: the Stop button must still interrupt.
   */
  test('0.23.3 L1: leaving a thread detaches the stream and sends NO interrupt', async () => {
    const backend = createBackend(settingsFor(dashboard.url, { apiKey: DASH_BEARER, surface: 'dashboard' }));
    const interrupts = () => dashboard.rpcCalls.filter((call) => call.method === 'session.interrupt').length;
    const submits = () => dashboard.rpcCalls.filter((call) => call.method === 'prompt.submit').length;
    const baseline = interrupts();
    const before = submits();

    const leaving = backend.chatStream('sess-1', 'Olá', { onError: () => {}, onClose: () => {} });
    await waitFor(() => submits() > before);
    leaving.close({ interrupt: false });
    await new Promise((resolve) => setTimeout(resolve, 150));

    assert.equal(interrupts(), baseline, 'the unmount path must leave the turn running');

    backend.dispose();
  });

  test('0.23.3 L1: the Stop button still interrupts on the default close()', async () => {
    const backend = createBackend(settingsFor(dashboard.url, { apiKey: DASH_BEARER, surface: 'dashboard' }));
    const interrupts = () => dashboard.rpcCalls.filter((call) => call.method === 'session.interrupt').length;
    const submits = () => dashboard.rpcCalls.filter((call) => call.method === 'prompt.submit').length;
    const baseline = interrupts();
    const before = submits();

    const stopping = backend.chatStream('sess-1', 'Outra', { onError: () => {}, onClose: () => {} });
    await waitFor(() => submits() > before);
    stopping.close();

    await waitFor(() => interrupts() > baseline);
    assert.equal(interrupts(), baseline + 1, 'an explicit Stop is still one interrupt');

    backend.dispose();
  });

  // ══════════════════════ 0.5.0 — the roster becomes the plugin's roster (F5) ══════════════════
  // The main view is a vertical list of FACES that expand in place, with groups, a search bar,
  // status lights and colour that fills. Everything that decides what the screen draws lives in
  // pure modules, so all of it is pinned here, offline, without a renderer.

  // ── groups ("sections") — the plugin's own shape and keys ──
  test('sections: a deleted group drops no session — its members fall back to ungrouped', () => {
    let model = normalizeSections({ sections: [{ id: 'fam', name: 'Família' }], members: { cora: 'fam', scout: 'fam' } });
    assert.equal(sectionOf(model, 'cora'), 'fam');
    // A "session" stands in for anything the group might have been holding: deleting the group
    // cannot reach it, because sessions are simply not part of this model.
    const sessions = ['sess-a', 'sess-b'];
    model = deleteSection(model, 'fam');
    assert.equal(model.sections.length, 0);
    assert.deepEqual(model.members, {}, 'the members are released, not deleted');
    assert.equal(sectionOf(model, 'cora'), UNASSIGNED);
    assert.deepEqual(sessions, ['sess-a', 'sess-b'], 'nothing the group was holding is touched');
  });

  test('sections: the shape round-trips exactly (sections/members/collapsed/order/sort)', () => {
    const stored = {
      sections: [
        { id: 'trabalho', name: 'Trabalho' },
        { id: 'casa', name: 'Casa' },
      ],
      members: { cora: 'trabalho', scout: 'casa' },
      collapsed: ['casa'],
      order: { trabalho: ['cora'], casa: ['scout'] },
      sort: { casa: 'name', trabalho: 'manual' },
    };
    const model = normalizeSections(stored);
    assert.deepEqual(model, stored, 'the same keys the desktop pane stores, unchanged');
    // and the setters keep them:
    const added = addSection(model, 'Pessoal');
    assert.deepEqual(added.sections.map((s) => s.name), ['Trabalho', 'Casa', 'Pessoal']);
    const renamed = renameSection(added, 'casa', 'Casa e família');
    assert.equal(renamed.sections.find((s) => s.id === 'casa')?.name, 'Casa e família');
  });

  test('sections: an orphan member and an unknown sort mode are dropped, never trusted', () => {
    const model = normalizeSections({
      sections: [{ id: 'keep', name: 'Mantém' }, { id: 'keep', name: 'Duplicado' }, { id: '', name: 'x' }],
      members: { a: 'keep', b: 'deleted-group' },
      collapsed: ['keep', 'deleted-group'],
      sort: { keep: 'por-magia', deleted: 'name' },
      order: { deleted: ['a'], keep: ['a'] },
    });
    assert.deepEqual(model.sections, [{ id: 'keep', name: 'Mantém' }]);
    assert.deepEqual(model.members, { a: 'keep' }, 'a member of a group that is gone does not resurrect it');
    assert.deepEqual(model.collapsed, ['keep']);
    assert.deepEqual(model.sort, {}, 'a stale mode falls back to the default rather than doing nothing');
    assert.deepEqual(model.order, { keep: ['a'] });
  });

  test('sections: an empty declared group is kept; the empty implicit one is not drawn', () => {
    const model = normalizeSections({ sections: [{ id: 'vazio', name: 'Vazio' }], members: { cora: 'vazio' } });
    const rows = [{ name: 'cora' }, { name: 'scout' }];
    const groups = groupsFor(model, rows, (row) => row.name, t.roster.groups.ungrouped);
    // The declared-but-empty group is NOT in this list (it holds cora), so check a genuinely empty one:
    const withEmpty = normalizeSections({ sections: [{ id: 'sem-ninguem', name: 'Sem ninguém' }], members: { cora: 'sem-ninguem' } });
    const groups2 = groupsFor(withEmpty, [{ name: 'scout' }], (row) => row.name, t.roster.groups.ungrouped);
    assert.deepEqual(groups2.map((g) => g.name), [t.roster.groups.ungrouped, 'Sem ninguém']);
    assert.equal(groups2[1].rows.length, 0, 'an empty group is kept — it explains how to fill it');
    assert.equal(groups2[0].rows.length, 1);
    // …and with nothing ungrouped, no phantom heading appears:
    const groups3 = groupsFor(withEmpty, [{ name: 'cora' }], (row) => row.name, t.roster.groups.ungrouped);
    assert.deepEqual(groups3.map((g) => g.name), ['Sem ninguém']);
    assert.equal(groups.length, 2);
  });

  // ── the feed: `recents`, never cron (R3/F6) ──
  test('feed: cron and webhook runs are NOT in the roster feed, and stay reachable as automatic runs', () => {
    const all = [
      { id: 'chat-1', source: 'dashboard', title: 'Conversa', last_active: 300 },
      { id: 'cron-1', source: 'cron', title: 'Schuster - Daily School Digest', last_active: 400 },
      { id: 'hook-1', source: 'webhook', title: 'Hook', last_active: 200 },
      { id: 'cron-2', source: 'cron_output', title: 'Keeper - Birthday Briefing', last_active: 500 },
      { id: 'chat-2', source: 'cli', title: 'Outra', last_active: 100 },
    ];
    assert.deepEqual(conversations(all).map((s) => s.id), ['chat-1', 'chat-2'], 'the feed is conversations only');
    assert.deepEqual(automaticRuns(all).map((s) => s.id), ['cron-1', 'hook-1', 'cron-2'], 'and the runs are kept, not discarded');
    assert.equal(isAutomatic({ id: 'x', source: 'CRON' }), true, 'case is not a way back into the feed');
  });

  test('feed: a cron run never becomes a profile row\'s preview (it is not the latest conversation)', () => {
    const contacts = rosterContacts({
      hasProfiles: true,
      profiles: [{ name: 'keeper', label: 'Keeper', isDefault: false, hasAvatar: null }],
      declared: [],
    }).contacts;
    const sessions = [
      { id: 'cron-newest', source: 'cron', profile: 'keeper', title: 'Birthday Briefing', last_active: 900, preview: 'bom dia' },
      { id: 'chat-older', source: 'dashboard', profile: 'keeper', title: 'Festa da Ana', last_active: 700, preview: 'o bolo ficou pronto' },
    ];
    const model = buildRoster({ contacts, sessions, expanded: [], now: 1_700_000_000_000 });
    assert.equal(model.rows.length, 1);
    assert.equal(model.rows[0].preview, 'o bolo ficou pronto', 'the face shows the last CONVERSATION');
    assert.equal(model.rows[0].automatic.length, 1, 'the run is still reachable, under its own profile');
    assert.equal(model.automaticSeen, 1);
  });

  // ── F7: a failed profile list is never covered up ──
  test('contacts: a profile list that fails yields the REAL error and no fabricated contact', () => {
    const failure = new ApiError(t.errors.server(500, 'profile roster unavailable'), { kind: 'http', status: 500 });
    const result = rosterContacts({
      hasProfiles: true,
      profiles: [],
      declared: [],
      error: failure,
    });
    assert.deepEqual(result.contacts, [], 'NOT one synthetic `Principal` contact — an empty list');
    assert.equal(result.error, failure, 'the real error is handed to the screen, never swallowed');
    assert.equal(result.fromServer, false);
  });

  test('contacts: a surface with no profile route falls back to the DECLARED list', () => {
    const result = rosterContacts({ hasProfiles: false, profiles: [], declared: ['cora', 'verity'] });
    assert.deepEqual(result.contacts.map((c) => c.name), ['cora', 'verity']);
    assert.equal(result.error, null, 'this is not a failure: it is what that surface can honestly say');
    assert.equal(result.fromServer, false);
  });

  test('contacts: server rows are preferred, with their own labels and avatar flags', () => {
    const result = rosterContacts({
      hasProfiles: true,
      profiles: [{ name: 'cora', label: 'Cora', isDefault: true, hasAvatar: true, model: 'x' }],
      declared: ['ignored'],
    });
    assert.equal(result.contacts[0].label, 'Cora');
    assert.equal(result.contacts[0].hasAvatar, true);
    assert.equal(result.fromServer, true);
  });

  // ── R2/R9: expansion is a per-profile SET, and it round-trips ──
  test('expansion: several profiles may be open at once, and the set round-trips', async () => {
    __resetStoreProbe();
    let prefs = EMPTY_PREFS;
    prefs = toggleExpanded(prefs, 'cora');
    prefs = toggleExpanded(prefs, 'scout');
    assert.deepEqual(expandedNames(prefs).sort(), ['cora', 'scout'], 'one tap does not close the other');
    prefs = toggleExpanded(prefs, 'cora');
    assert.deepEqual(expandedNames(prefs), ['scout']);
    await saveRosterPrefs(prefs);
    const reloaded = await loadRosterPrefs();
    assert.deepEqual(expandedNames(reloaded), ['scout'], 'the user\'s expand/collapse work survives a relaunch');
    assert.deepEqual(normalizeExpanded({ cora: false, scout: 'yes', zulu: 1 }), { scout: true, zulu: true }, 'only OPEN profiles are stored');
  });

  test('expansion: opening a profile reveals ITS sessions, newest first, in place', () => {
    const contacts = rosterContacts({
      hasProfiles: true,
      profiles: [
        { name: 'cora', label: 'Cora', isDefault: true, hasAvatar: null },
        { name: 'scout', label: 'Scout', isDefault: false, hasAvatar: null },
      ],
      declared: [],
    }).contacts;
    const sessions = [
      { id: 'c-1', source: 'dashboard', profile: 'cora', title: 'Antiga', preview: 'antiga', last_active: 100 },
      { id: 'c-2', source: 'dashboard', profile: 'cora', title: 'Recente', preview: 'recente', last_active: 900 },
      { id: 's-1', source: 'dashboard', profile: 'scout', title: 'Scout 1', preview: 'x', last_active: 500 },
    ];
    const collapsed = buildRoster({ contacts, sessions, expanded: [], now: 1_700_000_000_000 });
    assert.deepEqual(collapsed.rows.map((row) => row.expanded), [false, false]);
    assert.equal(collapsed.rows.find((r) => r.name === 'cora')!.sessions.length, 0, 'collapsed: the face only');
    const open = buildRoster({ contacts, sessions, expanded: ['cora'], now: 1_700_000_000_000 });
    const cora = open.rows.find((r) => r.name === 'cora')!;
    const scout = open.rows.find((r) => r.name === 'scout')!;
    assert.equal(cora.expanded, true);
    assert.equal(scout.expanded, false, 'expansion is PER PROFILE, not a single global');
    assert.deepEqual(cora.sessions.map((s) => s.sessionId), ['c-2', 'c-1'], 'its sessions, newest first');
    assert.deepEqual(scout.sessions, []);
  });

  // ── R5: search filters profiles AND sessions, and reveals the hit under its profile ──
  test('search: the metadata sweep matches profiles and sessions, and auto-expands the hit\'s profile', () => {
    const profiles = [
      { name: 'cora', label: 'Cora' },
      { name: 'scout', label: 'Scout' },
    ];
    const sessions = [
      { id: 'a', source: 'dashboard', profile: 'scout', title: 'Orçamento de setembro', preview: 'linha 1' },
      { id: 'b', source: 'dashboard', profile: 'cora', title: 'Outra coisa', preview: 'nada aqui' },
    ];
    const result = searchRoster({ needle: 'orçamento', profiles, sessions });
    assert.deepEqual(result.hits.map((hit) => hit.sessionId), ['a']);
    assert.deepEqual(result.autoExpand, ['scout'], 'a hit inside a profile opens that profile');
    const byName = searchRoster({ needle: 'cora', profiles, sessions });
    assert.deepEqual(byName.profileHits, ['cora']);
    assert.deepEqual(byName.autoExpand, ['cora']);
    assert.deepEqual(searchRoster({ needle: '   ', profiles, sessions }).hits, [], 'a blank query searches nothing');
  });

  test('search: a hit inside a profile is rendered UNDER it — the profile opens and shows it', () => {
    const contacts = rosterContacts({
      hasProfiles: true,
      profiles: [{ name: 'scout', label: 'Scout', isDefault: false, hasAvatar: null }],
      declared: [],
    }).contacts;
    const sessions = [{ id: 'a', source: 'dashboard', profile: 'scout', title: 'Orçamento de setembro', preview: 'linha 1', last_active: 400 }];
    const search = searchRoster({ needle: 'orçamento', profiles: [{ name: 'scout', label: 'Scout' }], sessions });
    const model = buildRoster({ contacts, sessions, expanded: [], search, now: 1_700_000_000_000 });
    assert.equal(model.rows.length, 1, 'the profile that holds the hit is shown');
    assert.equal(model.rows[0].expanded, true, 'auto-expanded, without the user tapping');
    assert.deepEqual(model.rows[0].sessions.map((s) => s.sessionId), ['a']);
    assert.equal(model.matches, 1);
  });

  test('search: a body hit reveals a session the local sweep could not see', () => {
    const base = searchRoster({
      needle: 'orçamento',
      profiles: [{ name: 'scout', label: 'Scout' }],
      sessions: [{ id: 'a', source: 'dashboard', profile: 'scout', title: 'Nada', preview: 'nada' }],
    });
    assert.deepEqual(base.hits, []);
    const merged = mergeBodyHits(base, { scout: [{ session_id: 'deep-1', snippet: '>>>orçamento<<< do mês' }] });
    assert.equal(merged.hits.length, 1);
    assert.equal(merged.hits[0].source, 'body');
    assert.equal(merged.hits[0].snippet, 'orçamento do mês', 'the FTS markers are stripped');
    assert.ok(merged.autoExpand.includes('scout'));
  });

  test('search: one settled query is ONE body request, whatever the profile count', () => {
    // Measured: `?profile=all` is a 404 and an OMITTED profile serves the whole box, so the plan is
    // a single server-wide call. 22 profiles do not make 22 requests.
    assert.deepEqual(bodySearchPlan(['cora', 'scout'], 'orçamento'), ['']);
    assert.deepEqual(bodySearchPlan(Array.from({ length: 22 }, (_, i) => `p${i}`), 'x'), [''], 'still one');
    assert.deepEqual(bodySearchPlan(['cora'], '   '), [], 'nothing is fired for a blank query');
    // The per-profile route stays available, deduped and capped, for a caller that wants it:
    assert.deepEqual(bodySearchPlan(['cora', 'cora', 'scout'], 'x', { perProfile: true }), ['cora', 'scout']);
    assert.equal(bodySearchPlan(Array.from({ length: 40 }, (_, i) => `p${i}`), 'x', { perProfile: true, cap: 8 }).length, 8);
    assert.deepEqual(bodySearchPlan([], 'x', { perProfile: true }), []);
  });

  test('search: a body hit is attributed to its profile from the feed, and an unplaceable one is counted', () => {
    const sessions = [
      { id: 'a', profile: 'scout', source: 'dashboard' },
      { id: 'b', profile: 'cora', source: 'dashboard' },
    ];
    const { perProfile, unplaced } = attributeBodyHits(sessions as never[], [
      { session_id: 'a', snippet: 'um' },
      { session_id: 'b', snippet: 'dois' },
      { session_id: 'nowhere', snippet: 'três' },
    ]);
    assert.deepEqual(Object.keys(perProfile).sort(), ['cora', 'scout']);
    assert.equal(perProfile.scout[0].session_id, 'a');
    assert.equal(unplaced, 1, 'a hit that cannot be placed under a face is counted, not guessed');
  });

  // ── R7: status lights, exactly the plugin's rule ──
  test('lights: amber beats emerald, the badge shows at 2+, and "working" never colours a profile', () => {
    const now = 1_700_000_000;
    const waiting = { last_active: now - 10, last_read_at: now - 100, waiting: true };
    const unread = { last_active: now - 20, last_read_at: now - 500 };
    const reading = { last_active: now - 20, last_read_at: now - 5 };
    assert.equal(dotStateFor(waiting), 'needs-input');
    assert.equal(dotStateFor(unread), 'unread');
    assert.equal(dotStateFor(reading), 'idle');
    assert.equal(dotStateFor({ is_active: true, last_active: now, last_read_at: now }), 'idle', 'a running session is not news about the profile');
    const rollup = profileRollup([waiting, unread, reading]);
    assert.equal(rollup.state, 'needs-input', 'the LOUDEST state, not the latest session\'s');
    assert.equal(rollup.count, 2);
    assert.equal(showBadge(rollup), true, 'two awaiting things: the number appears');
    const one = profileRollup([unread, reading]);
    assert.equal(one.state, 'unread');
    assert.equal(one.count, 1);
    assert.equal(showBadge(one), false, 'one is already said by the colour');
    assert.equal(profileRollup([reading]).state, 'idle');
  });

  test('lights: a missing read watermark stays quiet — honest about what it knows', () => {
    const session = { last_active: 1_700_000_000, last_read_at: null };
    assert.equal(isUnread(session), false);
    assert.equal(dotStateFor(session), 'idle');
    assert.equal(dotStateFor({}), 'idle');
    assert.equal(dotStateFor(null), 'idle');
    // and a profile never read through contributes nothing, rather than a guessed emerald:
    assert.equal(profileRollup([session]).count, 0);
  });

  test('lights: the app\'s own lastSeen watermark still counts "new since my last visit"', () => {
    // `lastSeen` is written with `Date.now()` (milliseconds), so the comparison is ms against the
    // row's epoch-seconds converted to ms — the same heuristic `toMillis` applies everywhere else.
    const sessions = [
      { last_active: 900, last_read_at: 800 },
      { last_active: 700, last_read_at: 600 },
    ];
    assert.equal(profileRollup(sessions, 750_000).fresh, 1, 'only the one that moved after my visit');
    assert.equal(profileRollup(sessions, 0).fresh, 0, 'no watermark recorded yet = nothing claimed');
  });

  // ── R6: colour that fills, and tolerates the surface being silent ──
  test('colours: a session colour beats its profile\'s, and an absent model yields null', () => {
    const model = { profiles: { cora: '#4c8dff' }, sessions: { cora: { 'sess-9': '#f85149' } }, groups: {} };
    assert.equal(coloursFor(model, 'cora'), '#4c8dff');
    assert.equal(coloursFor(model, 'cora', 'sess-9'), '#f85149', 'the session overrides the profile');
    assert.equal(coloursFor(model, 'cora', 'other'), '#4c8dff');
    assert.equal(coloursFor(model, 'unknown'), null, 'never an invented hue');
    assert.equal(coloursFor(null, 'cora'), null);
    assert.equal(coloursFor(undefined, 'cora', 'x'), null);
  });

  test('colours: only a known swatch is ever stored, and clearing really clears', () => {
    let prefs = EMPTY_PREFS;
    prefs = setProfileColour(prefs, 'cora', SWATCHES[0]);
    prefs = setSessionColour(prefs, 'cora', 'sess-1', SWATCHES[2]);
    assert.equal(prefs.colours.profiles.cora, SWATCHES[0]);
    assert.equal(prefs.colours.sessions.cora['sess-1'], SWATCHES[2]);
    prefs = setProfileColour(prefs, 'cora', '#not-a-swatch');
    assert.equal(prefs.colours.profiles.cora, undefined, 'an unknown value is dropped, not stored raw');
    prefs = setSessionColour(prefs, 'cora', 'sess-1', null);
    assert.equal(prefs.colours.sessions.cora, undefined, 'and the per-session map goes with it');
  });

  // ── R8: the long-press verbs never destroy anything by accident ──
  test('rosterPrefs: hiding a profile hides the row and never its sessions', () => {
    const prefs = toggleHidden(EMPTY_PREFS, 'cora');
    assert.equal(isHidden(prefs, 'cora'), true);
    assert.deepEqual(expandedNames(prefs), [], 'hiding is not the same verb as collapsing');
    const back = toggleHidden(prefs, 'cora');
    assert.equal(isHidden(back, 'cora'), false);
  });

  test('roster: a search reveals a profile the local roster was hiding', () => {
    const contacts = rosterContacts({
      hasProfiles: true,
      profiles: [{ name: 'cora', label: 'Cora', isDefault: true, hasAvatar: null }],
      declared: [],
    }).contacts;
    const sessions = [{ id: 'a', source: 'dashboard', profile: 'cora', title: 'Orçamento', preview: 'x', last_active: 100 }];
    const hidden = buildRoster({ contacts, sessions, expanded: [], hidden: ['cora'], now: 1_700_000_000_000 });
    assert.equal(hidden.rows[0].hidden, true);
    const search = searchRoster({ needle: 'orçamento', profiles: [{ name: 'cora', label: 'Cora' }], sessions });
    const found = buildRoster({ contacts, sessions, expanded: [], hidden: ['cora'], search, now: 1_700_000_000_000 });
    assert.equal(found.rows[0].hidden, false, 'a hit is never hidden behind the user\'s own filter');
  });

  // ── the wire: the mock proves the app's read paths, offline ──
  const rich = createMockDashboard({
    port: 0,
    bearer: DASH_BEARER,
    bodies: {
      'orçamento': [{ session_id: 'sess-deep', profile: 'scout', snippet: '>>>orçamento<<< de setembro' }],
      // A phrase that lives ONLY in a message body of a session the feed already holds, so the
      // attribution path (and the auto-expand it triggers) can be exercised end to end.
      segredo: [{ session_id: 'chat-1', profile: 'default', snippet: 'o >>>segredo<<< está aqui' }],
    },
    profiles: [
      profileFixture('default', { has_avatar: true }),
      profileFixture('scout', { has_avatar: false, label: 'Scout' }),
    ],
    sessions: [
      sessionFixture('chat-1', { title: 'Conversa', profile: 'default', source: 'dashboard', last_active: Math.floor(Date.now() / 1000) - 60 }),
      sessionFixture('cron-1', { title: 'Schuster - Daily School Digest', profile: 'default', source: 'cron', last_active: Math.floor(Date.now() / 1000) - 30 }),
      sessionFixture('chat-2', { title: 'Orçamento de setembro', profile: 'scout', is_default_profile: false, source: 'dashboard', last_active: Math.floor(Date.now() / 1000) - 300 }),
      sessionFixture('cron-2', { title: 'Keeper - Birthday Briefing', profile: 'scout', is_default_profile: false, source: 'cron', last_active: Math.floor(Date.now() / 1000) - 400 }),
    ],
  });
  await rich.listen();
  const dashRich = createDashboardClient(settingsFor(rich.url, { apiKey: DASH_BEARER }), { timeoutMs: 4000, rpcTimeoutMs: 4000 });

  test('dashboard: the sidebar separates recents from cron, and tags every row with its profile', async () => {
    const slices = await dashRich.sidebar('all', { recentsLimit: 50 });
    assert.deepEqual(slices.recents?.sessions.map((s) => s.id), ['chat-1', 'chat-2'], 'the feed carries no cron run');
    assert.deepEqual(slices.cron?.sessions.map((s) => s.id), ['cron-1', 'cron-2'], 'they are kept, in their own slice');
    assert.equal(slices.recents?.sessions[1].source, 'dashboard');
    assert.equal(slices.cron?.sessions[0].source, 'cron');
  });

  test('dashboard: the roster built from the live SHAPE never shows a cron run in the feed', async () => {
    const backend = createBackend(settingsFor(rich.url, { apiKey: DASH_BEARER }));
    const profiles = await backend.profiles();
    const slices = await backend.sidebar('all', { recents: 50 });
    const contacts = rosterContacts({ hasProfiles: true, profiles, declared: [] }).contacts;
    const model = buildRoster({
      contacts,
      sessions: slices.recents.map((row) => ({ ...row, source: row.source })),
      expanded: [],
      now: Date.now(),
    });
    assert.deepEqual(model.rows.map((row) => row.name), ['default', 'scout']);
    assert.equal(model.automaticSeen, 0, 'the recents slice is cron-free as served');
    // and the SAME guarantee holds if the caller uses the (cron-mixed) rail instead:
    const rail = await backend.sessions('', 200);
    const fromRail = buildRoster({ contacts, sessions: rail.data, expanded: [], now: Date.now() });
    assert.equal(fromRail.automaticSeen, 2, 'the rail does carry the runs…');
    assert.equal(
      fromRail.rows.every((row) => row.sessions.every((hit) => !hit.sessionId.startsWith('cron'))),
      true,
      '…and they are still not in the feed',
    );
    assert.equal(fromRail.rows.every((row) => row.automatic.every((hit) => hit.sessionId.startsWith('cron'))), true);
    backend.dispose();
  });

  test('dashboard: message-body search hits the FTS route and returns session_id + snippet', async () => {
    const hits = await dashRich.searchMessages('orçamento', 'scout');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].session_id, 'sess-deep');
    assert.equal(hits[0].snippet, '>>>orçamento<<< de setembro');
    assert.deepEqual(await dashRich.searchMessages('nada-disso', 'scout'), []);
    assert.ok(rich.searchCalls.length >= 2, 'the route was actually called');
  });

  test('dashboard: the cross-profile FTS plan is ONE call, and it never sends profile=all', async () => {
    const backend = createBackend(settingsFor(rich.url, { apiKey: DASH_BEARER }));
    const before = rich.searchCalls.length;
    for (const profile of bodySearchPlan(['default', 'scout'], 'segredo')) {
      await backend.searchMessages('segredo', profile);
    }
    assert.equal(rich.searchCalls.length - before, 1, 'one settled query, one request');
    assert.equal(rich.searchCalls[rich.searchCalls.length - 1].profile, 'all', 'the mock records an omitted profile as the whole box');
    assert.equal(rich.searchCalls.some((call) => call.profile === 'all' && call.q), true);
    backend.dispose();
  });

  test('dashboard: a body hit lands under the profile that owns the session', async () => {
    const backend = createBackend(settingsFor(rich.url, { apiKey: DASH_BEARER }));
    const profiles = await backend.profiles();
    const slices = await backend.sidebar('all', { recents: 50 });
    const contacts = rosterContacts({ hasProfiles: true, profiles, declared: [] }).contacts;
    const feed = slices.recents as never[];
    // The sweep finds nothing — the phrase is only in a MESSAGE BODY.
    const sweep = searchRoster({ needle: 'segredo', profiles: contacts, sessions: feed });
    assert.deepEqual(sweep.hits, [], 'the local metadata sweep cannot see a body');
    const hits = await backend.searchMessages('segredo', '');
    const { perProfile, unplaced } = attributeBodyHits(feed as never[], hits);
    const merged = mergeBodyHits(sweep, perProfile, unplaced);
    assert.equal(merged.hits.length, 1, 'the deep hit is placed');
    assert.equal(merged.hits[0].profile, 'default');
    assert.equal(merged.hits[0].source, 'body');
    const model = buildRoster({ contacts, sessions: feed as never[], expanded: [], search: merged, now: Date.now() });
    assert.equal(model.rows[0].name, 'default', 'the profile that holds it is revealed');
    assert.equal(model.rows[0].expanded, true, 'and auto-expanded');
    backend.dispose();
  });

  const broken = createMockDashboard({ port: 0, bearer: DASH_BEARER, failProfiles: true });
  await broken.listen();
  const dashBroken = createDashboardClient(settingsFor(broken.url, { apiKey: DASH_BEARER }), { timeoutMs: 4000 });

  test('dashboard: a failing /api/profiles raises a real error, so the banner can name it', async () => {
    await expectApiError(() => dashBroken.profiles(), (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.kind, 'http');
    });
    // and the roster that results from it has NO contacts and NO invented fallback:
    const backend = createBackend(settingsFor(broken.url, { apiKey: DASH_BEARER }));
    let profiles: Awaited<ReturnType<typeof backend.profiles>> = [];
    let error: unknown = null;
    try {
      profiles = await backend.profiles();
    } catch (caught) {
      error = caught;
    }
    const result = rosterContacts({ hasProfiles: backend.hasProfiles, profiles, declared: [], error });
    assert.deepEqual(result.contacts, [], 'no synthetic `Principal` contact, ever');
    assert.ok(result.error, 'the error travels to the screen');
    backend.dispose();
  });


  // ── R8: the long-press menus, as an inventory ──
  test('menus: the profile menu carries the R8 verbs, and archive-all is its only destructive one', () => {
    const entries = profileMenuEntries({
      label: 'Cora',
      hidden: false,
      canRename: true,
      canArchiveAll: true,
      sections: [{ id: 'g', name: 'G' }],
      currentSectionId: '',
    });
    const keys = entries.map((entry) => entry.key);
    for (const verb of ['new-session', 'rename', 'colour', 'group', 'sort', 'hide', 'archive-all', 'copy-id']) {
      assert.ok(keys.includes(verb), `the profile menu must offer ${verb}`);
    }
    assert.deepEqual(
      entries.filter((entry) => entry.destructive).map((entry) => entry.key),
      ['archive-all'],
      'archiving is the heaviest thing a profile menu may do — it deletes nothing',
    );
    const hidden = profileMenuEntries({ label: 'x', hidden: true, canRename: true, canArchiveAll: false, sections: [], currentSectionId: '' });
    assert.ok(hidden.some((entry) => entry.key === 'hide' && entry.label === 'unhide'), 'a hidden profile offers the way back');
    assert.equal(hidden.some((entry) => entry.destructive), false);
  });

  test('menus: the session menu offers open/rename/colour/archive/delete, delete being the one irreversible verb', () => {
    // SUPERSEDED IN PLACE (0.9.0 D): the phone's session menu is now the desktop's SHAPE — flat
    // verbs plus one-noun submenus — so the inventory is counted over the LEAVES, not the top level.
    const entries = sessionMenuEntries({ title: 'Sessão', colour: null });
    const keys = leafKeys(entries);
    for (const verb of ['open-here', 'rename', 'colour', 'archive', 'copy-id', 'delete']) {
      assert.ok(keys.includes(verb), `the session menu must offer ${verb}`);
    }
    const destructive = (function walk(list: typeof entries): string[] {
      return list.flatMap((entry) =>
        entry.children?.length ? walk(entry.children) : entry.destructive ? [entry.key] : [],
      );
    })(entries);
    assert.deepEqual(destructive, ['delete'], 'exactly one irreversible verb, wherever it is nested');
  });

  test('menus: the group menu offers rename and delete, and its delete cannot name a session', () => {
    const entries = sectionMenuEntries();
    assert.deepEqual(entries.map((entry) => entry.key), ['rename-section', 'delete-section']);
    // The destructive entry is a SECTION delete. Nothing in this menu is reachable from a session,
    // which is the structural half of "deleting a group never deletes sessions".
    assert.equal(entries.filter((entry) => entry.destructive).length, 1);
    assert.deepEqual(sortEntries().map((entry) => entry.key), ['sort-activity', 'sort-name', 'sort-sessions']);
  });


  // ─────────────────────────────────────────── 0.6.0: pairing, heal, sync ──
  const fakeFetch = (routes: Record<string, (init?: RequestInit) => { status: number; body?: unknown } | Error>) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${String(url)}`;
      const handler = routes[key];
      if (!handler) return new Response('{"detail":"Not Found"}', { status: 404 });
      const out = handler(init);
      if (out instanceof Error) throw out;
      return new Response(out.body === undefined ? '' : JSON.stringify(out.body), { status: out.status });
    }) as typeof fetch;
  const CODE = 'Ab9_-Ab9_-Ab9_-Ab9_-Ab9_-Ab9_-Ab9_-Ab9_-Ab9';
  const LINK = `personae://connect?base=${encodeURIComponent('http://box.test:9119')}&code=${CODE}&label=the user%27s%20Pixel%208&expires=4102444800`;

  test('pairing: the deep link (and the QR payload, which is the same string) parses', () => {
    const link = parseConnectLink(LINK)!;
    assert.deepEqual(link, { base: 'http://box.test:9119', code: CODE, label: "the user's Pixel 8", expires: 4102444800 });
    assert.equal(parseConnectLink('https://evil.test/?code=x'), null);
    assert.equal(parseConnectLink('personae://connect?base=ftp%3A%2F%2Fx&code=' + CODE), null);
    assert.equal(parseConnectLink('personae://connect?base=http%3A%2F%2Fx%3A9119&code=short'), null);
    assert.equal(parseConnectLink(`  ${LINK}  `)?.code, CODE, 'a pasted link with spaces still parses');
  });

  test('pairing: the in-app browser starts at login with next=/pair?app=1', () => {
    assert.equal(pairPageUrl('http://box.test:9119/', 'Pixel'), 'http://box.test:9119/login?next=%2Fpair%3Fapp%3D1%26label%3DPixel');
  });

  test('pairing: redeem sends the code as the bearer and returns the device token', async () => {
    let seenAuth = '';
    const result = await redeemPairing(parseConnectLink(LINK)!, fakeFetch({
      [`POST http://box.test:9119${REDEEM_PATH}`]: (init) => {
        seenAuth = String((init?.headers as Record<string, string>).Authorization);
        return { status: 200, body: { base_url: 'http://127.0.0.1:9119', token: 'device-token-xyz', device_id: 'dev_1', label: 'Pixel', created_at: '2026-10-11T00:00:00Z' } };
      },
    }));
    assert.equal(seenAuth, `Bearer ${CODE}`);
    assert.deepEqual(result, { baseUrl: 'http://box.test:9119', token: 'device-token-xyz', deviceId: 'dev_1', label: 'Pixel', createdAt: '2026-10-11T00:00:00Z' });
  });

  test('pairing: reused / expired / unknown / rate-limited / old server / offline are each named', async () => {
    const link = parseConnectLink(LINK)!;
    const reason = async (status: number, body: unknown = {}) => {
      try {
        await redeemPairing(link, fakeFetch({ [`POST http://box.test:9119${REDEEM_PATH}`]: () => ({ status, body }) }));
      } catch (e) {
        return (e as PairingError).reason;
      }
      return 'resolved';
    };
    assert.equal(await reason(410, { error: 'code_used' }), 'used');
    assert.equal(await reason(410, { error: 'code_expired' }), 'expired');
    assert.equal(await reason(401), 'unknown');
    assert.equal(await reason(429), 'rate_limited');
    assert.equal(await reason(404), 'no_pairing');
    assert.equal(await reason(500), 'server');
    await assert.rejects(redeemPairing(link, fakeFetch({ [`POST http://box.test:9119${REDEEM_PATH}`]: () => new Error('ECONNREFUSED') })), (e: PairingError) => e.reason === 'network');
    // a link past its own expiry never hits the network
    await assert.rejects(redeemPairing({ ...link, expires: 1 }, fakeFetch({})), (e: PairingError) => e.reason === 'expired');
  });


  test('pairing: a redeemed token becomes the credential, the used address the first route', () => {
    const before = { ...DEFAULT_SETTINGS, apiKey: 'old-static', routes: [{ role: 'public', priority: 0, url: 'https://box.ts.example:10443', insecure: false }] } as Settings;
    const patch = settingsAfterPairing(before, { baseUrl: 'http://100.64.0.2:9119', token: 'dev-tok', deviceId: 'dev_9', label: 'Pixel', createdAt: '' });
    assert.equal(patch.apiKey, 'dev-tok');
    assert.equal(patch.surface, 'dashboard');
    assert.equal(patch.deviceId, 'dev_9');
    assert.deepEqual(patch.routes!.map((r) => [r.url, r.priority]), [['http://100.64.0.2:9119', 0], ['https://box.ts.example:10443', 1]]);
    assert.equal(patch.routes![0].insecure, true, 'tailnet http: consented by pairing over it');
  });

  test('wizard probe: :9119 is the dashboard, :9222 is the gateway (the correction sentence), refused is named', async () => {
    const dash = await probeService('http://box.test:9119', fakeFetch({
      'GET http://box.test:9119/api/health': () => ({ status: 200, body: { ok: true, version: '0.21.5', auth_required: true } }),
      'GET http://box.test:9119/api/auth/providers': () => ({ status: 200, body: { providers: [{ name: 'basic' }, { name: 'personae-mobile' }] } }),
    }));
    assert.deepEqual(dash, { kind: 'dashboard', version: '0.21.5', authRequired: true, pairing: true });
    assert.deepEqual(await probeService('http://box.test:9222', fakeFetch({})), { kind: 'gateway' });
    assert.equal(dashboardAddressFor('http://box.test:9222'), 'http://box.test:9119');
    assert.match(stringsFor('pt').connect.isGateway, /hermes-gateway\.service .*não tem perfis nem sessões\. O dashboard é o :9119\./);
    assert.match(t.connect.intro, /hermes-serve\.service/);
    assert.deepEqual(await probeService('http://box.test:1', fakeFetch({ 'GET http://box.test:1/api/health': () => new Error('connect ECONNREFUSED') })), { kind: 'refused' });
    assert.deepEqual(candidateAddresses(['http://a:9222', 'http://a:9119', 'bad', 'http://b:9119']), ['http://a:9119', 'http://b:9119']);
  });

  test('heal: a dashboard surface pointed at :9222 (the user\'s 0.5.0 phone) moves to :9119, with a visible note', async () => {
    __resetStoreProbe();
    const { storeSet } = await import('../src/storage');
    await storeSet('personae.settings.v1', JSON.stringify({ baseUrl: 'http://10.9.9.9:9222', surface: 'dashboard', language: 'en', routes: [{ role: 'lan', priority: 0, url: 'http://10.9.9.9:9222', insecure: true }] }));
    const loaded = await loadSettings();
    assert.equal(loaded.baseUrl, 'http://10.9.9.9:9119');
    assert.equal(loaded.routes[0].url, 'http://10.9.9.9:9119');
    // 0.9.1 S4.1: loadSettings no longer switches language for the note (the stored `language: 'en'`
    // above is ignored), so the note is written in the ambient table — which in the app is English and
    // in this suite is PT. The check is that the note is the HEAL sentence, in the live language.
    assert.equal(loaded.healNote, stringsFor(getLanguage()).connect.healed('http://10.9.9.9:9222', 'http://10.9.9.9:9119'));
    // the heal is persisted: the next load is coherent and says nothing new
    const again = await loadSettings();
    assert.equal(again.baseUrl, 'http://10.9.9.9:9119');
    assert.equal(healSurface(again).note, '');
    assert.equal(healSurface({ ...DEFAULT_SETTINGS, surface: 'gateway', baseUrl: 'http://x:9119' }).settings.surface, 'dashboard');
    assert.equal(surfaceForUrl('http://x:8080'), null);
    __resetStoreProbe();
  });

  // ═══════════════ 0.7.0 B: the wizard IS Connection, and Advanced is closed ═══════════════

  test('0.7.0 B: Advanced is CLOSED by default, and nothing 0.6.1 had was deleted', () => {
    assert.equal(ADVANCED_OPEN_BY_DEFAULT, false, 'a fresh install shows no internals');
    const closed = visibleFieldIds(false);
    // SUPERSEDED IN 0.9.0 (phase D): this read `['connection', 'language', 'tailscale']`; then in 0.9.1
    // (S4.1) `language` left the plan with the setting itself. The Session-types checkboxes are a
    // user-facing ask from the operator's own list, so they are on the main screen and not behind
    // Advanced.
    assert.deepEqual(closed, ['connection', 'sessionTypes', 'notifications', 'tailscale']);
    assert.equal(closed[0], 'connection', 'Connection is the FIRST thing on the screen');
    assert.ok(!isAdvanced('sessionTypes'), 'the session-type checkboxes are NOT internals');
    assert.equal(visibleFieldIds(false).indexOf('sessionTypes'), 1, 'the checkboxes are the first choice after Connection');
    // 0.9.1 S4.1 — and the language field is gone from the plan entirely (see the S4.1 test).
    assert.ok(!(closed as readonly string[]).includes('language'));
    const hidden: SettingsFieldId[] = [
      'surface', 'baseUrl', 'apiKey', 'profiles', 'model', 'routes',
      'tailscalePackage', 'deadlines', 'openOnFailure', 'diagnostics', 'testConnection', 'log',
    ];
    for (const id of hidden) {
      assert.ok(!closed.includes(id), `${id} must stay hidden until Advanced is opened`);
      assert.ok(isAdvanced(id), `${id} is an advanced field`);
    }
    const open = visibleFieldIds(true);
    assert.deepEqual(open, SETTINGS_FIELDS.map((field) => field.id), 'opening Advanced reveals the whole list, in order');
    assert.equal(open.length, closed.length + advancedFieldIds().length, 'nothing was deleted');
    assert.ok(open.length > closed.length);
  });

  test('0.7.0 B: the wizard has exactly three steps, every one drawn in place', () => {
    assert.deepEqual(wizardStepIds(), ['service', 'sign-in', 'check']);
    assert.deepEqual(WIZARD_STEP_IDS, ['service', 'sign-in', 'check']);
    const steps = wizardSteps();
    assert.equal(steps.length, 3);
    assert.ok(steps.every((step) => step.inline), 'no step hides behind a navigation');
    assert.ok(isInlineWizard());
    assert.ok(connectionRendersWizard(), 'Connection IS the wizard');
    // The in-suite language is PT; the titles are the live table's, never a cached literal.
    assert.equal(steps[0].title, t.connect.step1);
    assert.equal(steps[1].title, t.connect.step2);
    assert.equal(steps[2].title, t.connect.step3);
    assert.ok(steps.every((step) => step.title.trim().length > 0));
  });

  test('0.7.0 B: ONE wizard, TWO hosts — the step logic exists in exactly one file', () => {
    const root = process.cwd();
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name)) files.push(full);
      }
    };
    walk(join(root, 'src'));
    walk(join(root, 'app'));
    const owners = files.filter((file) => /t\.connect\.step[123]/.test(readFileSync(file, 'utf8')));
    assert.deepEqual(
      owners.map((file) => file.slice(root.length + 1)),
      [join('src', 'connect', 'wizard.ts')],
      'the three step headings live in wizard.ts and nowhere else — no copy-paste',
    );
    const route = readFileSync(join(root, 'app', 'connect.tsx'), 'utf8');
    const settings = readFileSync(join(root, 'app', 'settings.tsx'), 'utf8');
    assert.match(route, /ConnectWizard/, 'the deep-link route renders the shared wizard');
    assert.match(settings, /ConnectWizard/, 'and so does Settings');
    assert.ok(route.split('\n').length < 40, `app/connect.tsx is a wrapper, not a second wizard (${route.split('\n').length} lines)`);
    const wizard = readFileSync(join(root, 'src', 'connect', 'Wizard.tsx'), 'utf8');
    assert.match(wizard, /parseConnectLink/, 'the deep link is still parsed and redeemed, in the shared implementation');
    assert.match(wizard, /useLocalSearchParams/, 'and the query still arrives as route params');
  });

  test('0.7.0 B: the Settings screen is wired to the plan (not to ad-hoc conditionals)', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8');
    assert.match(src, /useState\(ADVANCED_OPEN_BY_DEFAULT\)/, 'the disclosure opens closed, from the plan');
    assert.match(src, /advancedOpen \?/, 'the advanced fields are conditional on it');
    assert.match(src, /t\.connectivity\.logIn/, 'Tailscale offers Log in');
    assert.match(src, /t\.connectivity\.chooseDevice/, 'Tailscale offers Choose device');
    assert.match(src, /t\.connectivity\.autoConnect\b/, 'and the auto-connect switch');
    assert.match(src, /probeTcp/, 'a picked device is probed before its route is written');
    assert.ok(!/router\.push\('\/connect'\)/.test(src), 'Settings no longer pushes to the wizard route');
  });

  // ═══════════════ 0.7.0 B: the tailnet device picker ═══════════════

  test('0.7.0 B: the peers payload is read in BOTH shapes; junk is unavailable, never a guess', () => {
    const ready = normalizePeers({
      available: true,
      self: { name: 'personae-sk', ip: '100.64.0.11', os: 'linux', online: true },
      peers: [
        { name: 'Personae-DS', ip: '100.64.0.13', os: 'linux', online: true },
        { name: 'broken' },
      ],
    });
    assert.equal(ready.available, true);
    assert.equal(peersState(ready), 'ready');
    assert.equal(ready.self?.ip, '100.64.0.11');
    assert.deepEqual(ready.peers, [{ name: 'Personae-DS', ip: '100.64.0.13', os: 'linux', online: true }], 'a row with no ip is dropped');

    const empty = normalizePeers({ available: true, self: { name: 'solo', ip: '100.1.2.3', os: 'linux', online: true }, peers: [] });
    assert.equal(peersState(empty), 'empty', 'a one-node tailnet is a real answer, not a failure');

    const missing = normalizePeers({ available: false, reason: 'cli_missing' });
    assert.deepEqual(missing, { available: false, peers: [], reason: 'cli_missing' });
    assert.equal(peersState(missing), 'unavailable');
    assert.equal(normalizePeers(null).reason, 'bad_response');
    assert.equal(normalizePeers(undefined).reason, 'bad_response');
    assert.equal(normalizePeers({ error: 'unauthenticated', detail: 'Unauthorized' }).reason, 'unavailable');
    assert.equal(normalizePeers([{ name: 'x', ip: '100.0.0.1' }]).available, false, 'a bare list is not the contract');
  });

  test('0.7.0 B: a picked device becomes a tailscale ROUTE, and a duplicate is refused', () => {
    const existing: RouteCandidate[] = [{ role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true }];
    const peer: PeerRow = { name: 'Personae-DS', ip: '100.64.0.13', os: 'linux', online: true };
    const picked = peerRoute(peer, { port: 9119, routes: existing, insecureAck: false });
    assert.ok(picked, 'a new device produces a route');
    assert.equal(picked.role, 'tailscale', 'inferred from the 100.x address, not asserted by hand');
    assert.equal(picked.url, 'http://100.64.0.13:9119');
    assert.equal(picked.priority, 1, 'appended below everything already in the list');
    assert.equal(picked.insecure, true, 'it is a plain-http route and it says so');
    assert.equal(peerRoute(peer, { port: 9119, routes: [...existing, picked], insecureAck: false }), null, 'the same address is not added twice');
    // the port comes from the paired address, never invented
    assert.equal(peersPort(settingsFor('http://10.0.0.15:9119')), 9119);
    assert.equal(peersPort(settingsFor('https://personae-sk.tail0000demo.ts.net')), 443);
    assert.equal(peersPort(settingsFor('')), 9119);
  });

  test('0.7.0 B: the peer list rides the app credential, and the legacy surface never calls it', async () => {
    const before = dashboard.calls.length;
    const raw = await dash.tailscalePeers();
    const parsed = normalizePeers(raw);
    assert.equal(parsed.available, true);
    assert.deepEqual(parsed.peers.map((row) => row.ip), ['100.64.0.2', '100.64.0.3']);
    assert.deepEqual(
      dashboard.calls.slice(before).map((call) => call.path),
      ['/api/plugins/personae-mobile-auth/tailscale/peers'],
      'one request, to the plugin route',
    );

    // The Backend normalises it, so the screen never touches a raw body.
    const live = createBackend(settingsFor(dashboard.url, { apiKey: DASH_BEARER }));
    assert.equal((await live.tailscalePeers()).available, true);
    live.dispose();

    // The api_server surface has no such route: it says so without a request.
    const legacy = createBackend(settingsFor('http://127.0.0.1:9222', { apiKey: 'k', surface: 'gateway' }));
    const unavailable = await legacy.tailscalePeers();
    assert.equal(unavailable.available, false);
    assert.equal(unavailable.reason, 'unsupported_surface');
    legacy.dispose();
  });

  test('0.7.0 B: an unavailable host answers the unavailable SHAPE, not an error', async () => {
    const offline = createMockDashboard({ port: 0, peersUnavailable: true });
    await offline.listen();
    try {
      const client = createDashboardClient(settingsFor(offline.url, { apiKey: offline.config.bearer }), { timeoutMs: 4000 });
      const parsed = normalizePeers(await client.tailscalePeers());
      assert.deepEqual(parsed, { available: false, peers: [], reason: 'cli_missing' });
      assert.equal(peersState(parsed), 'unavailable');
    } finally {
      await offline.close();
    }
  });

  // ═══════════════ 0.7.0 C: ONE "+" at the top of the roster ═══════════════

  test('0.7.0 C: the "+" offers exactly three verbs', () => {
    const entries = plusMenuEntries({ surface: 'dashboard', refusal: null });
    assert.deepEqual(entries.map((entry) => entry.key), ['new-group', 'new-profile', 'new-session']);
    assert.deepEqual(entries.map((entry) => entry.label), ['newGroup', 'newProfile', 'newSession']);
    assert.ok(entries.every((entry) => entry.icon && !entry.disabled), 'nothing is disabled when it can work');
    assert.ok(entries.every((entry) => !entry.reason));
    assert.equal(PLUS_KEYS.length, 3);
  });

  test('0.7.0 C: the profile picker lists EVERY profile from /api/profiles', () => {
    const profiles = [
      { name: 'default', label: 'Main' },
      { name: 'cora', label: 'cora' },
      { name: 'example-profile', label: 'Design Guardian' },
    ];
    const rows = profilePickerEntries(profiles);
    assert.equal(rows.length, profiles.length, 'no profile is left out of the modal');
    assert.deepEqual(rows.map((row) => profileFromPickerKey(row.key)), ['default', 'cora', 'example-profile']);
    assert.equal(rows[0].label, 'Main · default', 'a label that differs from the name shows both');
    assert.equal(rows[1].label, 'cora');
    assert.equal(profileFromPickerKey('new-group'), '', 'a key that is not a profile resolves to nothing');
  });

  test('0.7.0 C: a refused POST /api/profiles disables the entry WITH the reason', () => {
    const refused = plusMenuEntries({
      surface: 'dashboard',
      refusal: { status: 403, message: 'This credential may not create profiles.' },
    });
    const profileEntry = refused.find((entry) => entry.key === 'new-profile');
    assert.ok(profileEntry, 'the entry is shown, not removed');
    assert.equal(profileEntry.disabled, true);
    assert.match(profileEntry.reason ?? '', /may not create profiles/, 'the server\'s own reason is visible');
    // the other two verbs are untouched by a profile refusal
    assert.ok(!refused.find((entry) => entry.key === 'new-group')?.disabled);
    assert.ok(!refused.find((entry) => entry.key === 'new-session')?.disabled);

    // the legacy :9222 surface has no profile route at all — same treatment, different reason
    const legacy = plusMenuEntries({ surface: 'gateway', refusal: null });
    const legacyProfile = legacy.find((entry) => entry.key === 'new-profile');
    assert.equal(legacyProfile?.disabled, true);
    assert.equal(legacyProfile?.reason, t.plus.createUnavailable);
    assert.ok(!legacy.find((entry) => entry.key === 'new-session')?.disabled, 'sessions still work on :9222');
  });

  test('0.7.0 C: a typed profile name becomes the dashboard\'s own name shape', () => {
    assert.equal(profileSlug('Research Notes'), 'research-notes');
    assert.equal(profileSlug('  Beta  '), 'beta');
    assert.equal(profileSlug('Zé das Couves'), 'ze-das-couves');
    assert.equal(profileSlug('a'.repeat(50))?.length, 32, 'capped like the group ids');
    assert.equal(profileSlug('!!!'), null, 'nothing usable means no request is made');
    assert.equal(profileSlug(''), null);
  });

  test('0.7.0 C: the roster header is wired to the "+" — one control, three verbs, no leftovers', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(src, /name="add"/, 'the header control is a "+"');
    assert.match(src, /plusMenuEntries\(/, 'and it opens the three-verb dropdown');
    assert.match(src, /profilePickerEntries\(roster\.contacts\)/, 'New session picks an owner from every profile');
    assert.match(src, /roster\.createProfile\(/, 'New profile calls the real endpoint through the roster hook');
    assert.match(src, /profileFromPickerKey/, 'the picked row resolves to a profile name');
    assert.ok(
      !/name="folder-outline" size=\{16\} color=\{colors\.text\}/.test(src),
      'the old standalone group button is gone — its verb lives in the dropdown now',
    );
  });

  test('0.7.0 C: New profile posts to /api/profiles and the roster refreshes from it', async () => {
    const before = dashboard.createdProfiles.length;
    const created = await dash.createProfile({ name: 'gate-probe' });
    assert.equal(created.ok, true);
    assert.equal(created.name, 'gate-probe');
    assert.match(String(created.path), /profiles\/gate-probe$/);
    assert.deepEqual(dashboard.createdProfiles.slice(before), ['gate-probe'], 'exactly one POST, with the name asked for');
    const post = dashboard.calls.filter((call) => call.path === '/api/profiles' && call.method === 'POST').at(-1);
    assert.equal(post?.body?.clone_from_default, true, 'the documented ProfileCreate body');
    assert.equal(post?.body?.name, 'gate-probe');
    // the roster's source of truth now carries it, which is what "refresh the roster" means
    const profiles = await dash.profiles();
    assert.ok(profiles.some((row) => row.name === 'gate-probe'));

    // a refusal travels through the shared error ladder with its status, so the UI can explain it
    const refusing = createMockDashboard({ port: 0, profileCreateStatus: 403 });
    await refusing.listen();
    try {
      const client = createDashboardClient(settingsFor(refusing.url, { apiKey: refusing.config.bearer }), { timeoutMs: 4000 });
      await expectApiError(() => client.createProfile({ name: 'nope' }), (error) => {
        assert.equal(error.status, 403);
        assert.match(String(error.detail ?? error.message), /may not create profiles/);
      });
    } finally {
      await refusing.close();
    }
  });

  // ── the sync client ──
  const fakeServer = () => {
    const keys: Record<string, { entries: Record<string, { value: unknown; rev: number }>; tomb: Record<string, number> }> = {};
    const view = () => ({ version: 1, keys: Object.fromEntries(Object.entries(keys).map(([k, s]) => [k, {
      value: Object.fromEntries(Object.entries(s.entries).map(([n, e]) => [n, e.value])),
      rev: Math.max(0, ...Object.values(s.entries).map((e) => e.rev), ...Object.values(s.tomb)),
    }])) });
    const puts: PutBody[] = [];
    const remote: Remote & { puts: PutBody[]; offline: boolean; missing: boolean } = {
      puts, offline: false, missing: false,
      async get() { if (remote.offline) throw new Error('offline'); return remote.missing ? null : view(); },
      async put(body) {
        if (remote.offline) throw new Error('offline');
        if (remote.missing) return null;
        puts.push(JSON.parse(JSON.stringify(body)));
        for (const t of body.tombstones) {
          const s = (keys[t.key] ??= { entries: {}, tomb: {} });
          if (s.entries[t.entry] && t.rev > s.entries[t.entry].rev) delete s.entries[t.entry];
          s.tomb[t.entry] = Math.max(s.tomb[t.entry] ?? -1, t.rev);
        }
        for (const [k, item] of Object.entries(body.keys)) {
          const s = (keys[k] ??= { entries: {}, tomb: {} });
          for (const [n, v] of Object.entries(item.value)) {
            if (item.rev <= (s.tomb[n] ?? -1)) continue;
            if (!s.entries[n] || item.rev > s.entries[n].rev) s.entries[n] = { value: v, rev: item.rev };
          }
        }
        return view();
      },
    };
    return { remote, keys, view };
  };
  const harness = (remote: Remote) => {
    const timers: { fn: () => void; ms: number }[] = [];
    let saved: SyncMeta | null = null;
    const adopted: Record<string, unknown> = {};
    const sync = createUiSync({
      remote,
      loadMeta: async () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
      saveMeta: async (m) => { saved = JSON.parse(JSON.stringify(m)); },
      onRemote: (k, v) => { adopted[k] = v; },
      setTimer: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; },
      clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
    });
    const run = async (max = 20) => { while (timers.length && max-- > 0) { const t0 = timers.shift()!; t0.fn(); await new Promise((r) => setTimeout(r, 0)); } };
    return { sync, timers, adopted, run, meta: () => saved };
  };
  /**
   * 0.23.2 — these engine checks used `sections-v1` as their representative WHOLE-DOCUMENT key. It is
   * entry-wise now (a whole-value write from this surface is what deleted Pedro's Personal section), so
   * the machinery is pinned on `session-colors-v1`, which is still a document. The subject here was
   * never the key.
   */
  const COLOURS = { cora: { s1: '#4c8dff' } };

  test('sync: seed — an empty server receives the phone\'s colours, once, with rev 1', async () => {
    const { remote } = fakeServer();
    const h = harness(remote);
    assert.equal(await h.sync.start({ 'session-colors-v1': COLOURS }), 'synced');
    await h.run();
    assert.equal(remote.puts.length, 1);
    assert.deepEqual(remote.puts[0].keys['session-colors-v1'], { value: COLOURS, rev: 1 });
  });

  test('sync: seed never overwrites a server value — the desktop\'s colours are ADOPTED', async () => {
    const { remote } = fakeServer();
    await remote.put({ keys: { 'session-colors-v1': { value: { cora: { s1: '#3fb950' } }, rev: 7 } }, tombstones: [] });
    remote.puts.length = 0;
    const h = harness(remote);
    await h.sync.start({ 'session-colors-v1': COLOURS });
    await h.run();
    assert.equal(remote.puts.length, 0, 'nothing pushed over the server value');
    assert.deepEqual((h.adopted['session-colors-v1'] as typeof COLOURS).cora, { s1: '#3fb950' });
  });

  test('sync: a local change pushes once after the debounce, rev above the server\'s; removals are tombstones', async () => {
    const { remote } = fakeServer();
    await remote.put({ keys: { 'session-colors-v1': { value: { cora: { s1: '#4c8dff' }, keeper: { s9: '#3fb950' } }, rev: 4 } }, tombstones: [] });
    remote.puts.length = 0;
    const h = harness(remote);
    await h.sync.start({});
    h.sync.noteLocal('session-colors-v1', { cora: { s1: '#f85149' } });
    h.sync.noteLocal('session-colors-v1', { cora: { s1: '#a371f7' } }); // coalesced
    assert.equal(h.timers.length, 1);
    assert.equal(h.timers[0].ms, 1500);
    await h.run();
    assert.equal(remote.puts.length, 1);
    const put = remote.puts[0];
    assert.equal(put.keys['session-colors-v1'].rev, 5);
    assert.deepEqual(put.keys['session-colors-v1'].value, { cora: { s1: '#a371f7' } });
    assert.deepEqual(put.tombstones, [{ key: 'session-colors-v1', entry: 'keeper', rev: 5 }]);
    const after = await remote.get();
    assert.deepEqual(after!.keys!['session-colors-v1'].value, { cora: { s1: '#a371f7' } });
  });

  test('sync: offline queues (local edit kept), retries with backoff, flushes on reconnect', async () => {
    const { remote } = fakeServer();
    const h = harness(remote);
    await h.sync.start({});
    remote.offline = true;
    h.sync.noteLocal('session-colors-v1', COLOURS);
    await h.run(3); // first attempt fails, a backoff retry is scheduled... and fails again
    assert.equal(h.sync.status(), 'offline');
    assert.ok(h.meta()!.dirty['session-colors-v1'], 'the edit is still queued, persisted');
    remote.offline = false;
    h.sync.online();
    await h.run();
    assert.equal(h.sync.status(), 'synced');
    assert.deepEqual(remote.puts.at(-1)!.keys['session-colors-v1'].value, COLOURS);
    assert.equal(h.meta()!.dirty['session-colors-v1'], undefined);
  });

  test('sync: a 404 (older messenger plugin) is silent local-only, no retries', async () => {
    const { remote } = fakeServer();
    remote.missing = true;
    const h = harness(remote);
    assert.equal(await h.sync.start({ 'session-colors-v1': COLOURS }), 'unsupported');
    h.sync.noteLocal('session-colors-v1', COLOURS);
    assert.equal(h.timers.length, 0);
  });

  test('sync: revs only increase across failures and restarts', async () => {
    const meta = { ...JSON.parse(JSON.stringify(EMPTY_META)), revs: { 'session-colors-v1': 3 }, serverRevs: { 'session-colors-v1': 9 }, dirty: { 'session-colors-v1': COLOURS } };
    const body = buildPut(meta)!;
    assert.equal(body.keys['session-colors-v1'].rev, 10);
    meta.dirty['session-colors-v1'] = COLOURS;
    assert.equal(buildPut(meta)!.keys['session-colors-v1'].rev, 11);
  });

  // ─────────────────────────────── 0.9.0 Phase I: sync ──

  test('0.9.0 I: what syncs is an ALLOWLIST, and a gateway address can never be in it', () => {
    assert.deepEqual([...PORTABLE_KEYS], ['session-types', 'notifications', 'display-order']);
    // the device-local half is NAMED, so the Settings page can disclose it and a test can pin it
    for (const field of ['baseUrl', 'apiKey', 'surface', 'routes', 'deviceId', 'language', 'model']) {
      assert.ok((DEVICE_LOCAL_KEYS as readonly string[]).includes(field), `${field} must never sync`);
    }
    // …and the two sets cannot overlap
    const overlap = (PORTABLE_KEYS as readonly string[]).filter((key) =>
      (DEVICE_LOCAL_KEYS as readonly string[]).includes(key),
    );
    assert.deepEqual(overlap, []);
    // the question form agrees with the list
    assert.equal(isPortableSetting('sessionTypes'), true);
    assert.equal(isPortableSetting('notifications'), true);
    for (const field of ['baseUrl', 'apiKey', 'surface', 'routes', 'language']) {
      assert.equal(isPortableSetting(field), false, `${field} is device-local`);
    }
    // and the payload the phone PUTs carries nothing else: `readPortable` names its keys literally
    const payload = readPortable(
      { sessionTypes: { sessions: true, cron: false, webhook: false, oneshot: false }, notifications: { enabled: false, waiting: true, finished: true } },
      { sections: [], members: {}, collapsed: [], sort: { all: 'activity' } } as never,
    );
    assert.deepEqual(Object.keys(payload).sort(), ['display-order', 'notifications', 'session-types']);
    assert.equal('apiKey' in payload, false);
    assert.equal('baseUrl' in payload, false);
    // the SCREEN's promise matches the server's accepted list (Phase A publishes it)
    const plugin = readFileSync(join(process.cwd(), 'server/personae-mobile-state/dashboard/preferences.py'), 'utf8');
    const block = plugin.slice(plugin.indexOf('PORTABLE_KEYS'), plugin.indexOf('DEVICE_LOCAL_KEYS'));
    const serverKeys = [...block.matchAll(/"([a-z-]+)"/g)].map((match) => match[1]).sort();
    assert.deepEqual([...PORTABLE_KEYS].slice().sort(), serverKeys);
  });

  test('0.9.0 I: the server is the source of truth, and a stale revision is never a clobber', () => {
    const server: PreferenceDocument = {
      revision: 9,
      preferences: { 'session-types': { sessions: false, cron: true, webhook: true, oneshot: true }, notifications: { enabled: true } },
      revs: { 'session-types': 8, notifications: 4 },
    };
    const base = {
      ...DEFAULT_SETTINGS,
      sessionTypes: { sessions: true, cron: false, webhook: false, oneshot: false },
      notifications: { enabled: false, waiting: true, finished: true },
    };
    const sections = { sections: [], members: {}, collapsed: [], sort: { all: 'activity' } } as never;
    const applied = applyPortable(base, sections, server);
    assert.deepEqual(applied.applied.sort(), ['notifications', 'session-types']);
    assert.deepEqual(applied.settings.sessionTypes, { sessions: false, cron: true, webhook: true, oneshot: true }, 'the SERVER wins');
    assert.equal(applied.settings.notifications.enabled, true);
    // a half-written document falls back PER KEY to the local default, never to junk
    const partial = applyPortable(base, sections, { revision: 3, preferences: { 'session-types': 'nonsense' } });
    assert.deepEqual(partial.settings.sessionTypes, DEFAULT_SESSION_TYPES);
    // …and an absent document (an older server) changes nothing at all
    const none = applyPortable(base, sections, null);
    assert.deepEqual(none.applied, []);
    assert.equal(none.settings, base);
    // the patch declares the revision it SAW — the only clock that can tell fresh from stale
    assert.deepEqual(patchFor('notifications', { enabled: true }, 9), {
      revision: 9,
      preferences: { notifications: { enabled: true } },
    });
  });

  test('0.9.0 I: only a GENUINE difference is pushed, so an applied value cannot echo back', () => {
    const before = { 'session-types': { sessions: true, cron: false, webhook: false, oneshot: false }, notifications: { enabled: false }, 'display-order': { sort: { all: 'activity' } } };
    assert.deepEqual(changedKeys(before, { ...before }), []);
    assert.deepEqual(changedKeys(before, { ...before, notifications: { enabled: true } }), ['notifications']);
    assert.deepEqual(
      changedKeys(before, { ...before, 'session-types': { sessions: false, cron: false, webhook: false, oneshot: false } }).sort(),
      ['session-types'],
    );
    // the hook remembers what it applied, so the value it just wrote down is not pushed again
    const hook = readFileSync(join(process.cwd(), 'src', 'sync', 'usePreferencesSync.ts'), 'utf8');
    assert.match(hook, /lastSeen\.current = readPortable\(result\.settings, result\.sections\)/);
    assert.match(hook, /const changed = changedKeys\(before, snapshot\)/);
    assert.match(hook, /if \(!changed\.length\) return;/, 'no difference, no write, no revision bump');
    // a failed push rolls the guard back, so the edit is not lost
    assert.match(hook, /lastSeen\.current = before;/);
    // and the whole layer is inert on a surface that has no such route
    assert.match(hook, /setStatus\('unsupported'\)/);
  });

  test('0.9.0 I: the phone writes through the document the desktop pane reads', () => {
    // One contract, three readers (state plugin, phone, desktop plug-in) — the same PUT shape.
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(src, /usePreferencesSync\(\{/);
    assert.match(src, /enabled: configured && settings\.surface === 'dashboard'/, 'the legacy surface does not call it');
    assert.match(src, /backend\.preferences|usePreferencesSync/, 'the pull and the push ride the state surface');
    const backend = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    assert.match(backend, /statePutPreferences\(patch, ''\)/);
    assert.match(backend, /api\.stateCall<PreferenceDocument>\('\/preferences'/);
  });

  // ─────────────────────────────── 0.9.0 Phase H: voice ──

  test('0.9.0 H: hold to record, slide left to cancel, release to stage', () => {
    const t0 = 1_700_000_000_000;
    let state = beginRecording(IDLE_RECORDING, t0);
    assert.equal(state.phase, 'recording');
    assert.equal(state.slideDx, 0);
    assert.equal(elapsedMs(state, t0), 0);
    assert.equal(formatDuration(elapsedMs(state, t0 + 7_400)), '0:07', 'elapsed time the user reads');
    assert.equal(formatDuration(elapsedMs(state, t0 + 102_000)), '1:42');
    // a second hold while recording is ignored — one thumb, one note
    assert.equal(beginRecording(state, t0 + 500), state);
    // the slide flips the PHASE, which is what the bar's label reads
    state = updateSlide(state, -20);
    assert.equal(state.phase, 'recording');
    assert.equal(slideLabel(state), 'recording');
    state = updateSlide(state, CANCEL_DX - 1);
    assert.equal(state.phase, 'cancelling');
    assert.equal(slideLabel(state), 'cancelling');
    // the slide threshold is a real, negative distance, and junk cannot arm a cancel
    assert.equal(updateSlide(beginRecording(IDLE_RECORDING, t0), Number.NaN).phase, 'recording');
    assert.equal(updateSlide(beginRecording(IDLE_RECORDING, t0), CANCEL_DX).phase, 'cancelling');
    // release: the slide wins, and the outcome NAMES which way it went
    assert.deepEqual(releaseRecording(state, t0 + 3_000), { kind: 'cancel', reason: 'slid' });
    // …and the note is capped, so one held thumb cannot run forever
    const long = beginRecording(IDLE_RECORDING, t0);
    assert.equal(elapsedMs(long, t0 + MAX_DURATION_MS * 2), MAX_DURATION_MS);
  });

  test('0.9.0 H: a note too short to be a message is refused, WITH the reason', () => {
    const t0 = 1_700_000_000_000;
    const state = beginRecording(IDLE_RECORDING, t0);
    assert.deepEqual(releaseRecording(state, t0 + MIN_DURATION_MS - 1), { kind: 'cancel', reason: 'too-short' });
    const kept = releaseRecording(state, t0 + MIN_DURATION_MS + 1);
    assert.equal(kept.kind, 'send');
    assert.equal(kept.kind === 'send' && kept.durationMs, MIN_DURATION_MS + 1);
    // releasing with no recording at all is a cancel, never a message
    assert.deepEqual(releaseRecording(IDLE_RECORDING, t0), { kind: 'cancel', reason: 'too-short' });
    // both refusals have their own words in both languages
    assert.ok(t.thread.voice.cancelled.length > 10);
    assert.ok(t.thread.voice.tooShort.length > 10);
  });

  test('0.9.0 H: a voice note LEAVES the phone as a file the agent on the box can read', () => {
    // There is no `audio.attach` RPC on the dashboard's /api/ws — so the note rides `file.attach`,
    // whose decoder is the "any media type" one, and comes back as an `@file:` ref.
    const attachment = voiceAttachment(4_200, 'AAAA', 'voice-1.m4a');
    assert.equal(attachment.mime, VOICE_MIME);
    assert.equal(attachment.name, 'voice-1.m4a');
    assert.equal(attachment.name.endsWith(VOICE_EXTENSION), true);
    assert.equal(attachment.dataUrl, 'data:audio/mp4;base64,AAAA');
    // …and the SCREEN sends it through the file path, not the image one
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(src, /await backend\.attachFile\(sessionId, item\.dataUrl, item\.name, profile\)/);
    assert.match(src, /if \(item\.kind === 'image'\) await backend\.attachImage/);
    // the RPC itself exists on the backend, and the legacy surface refuses it with a reason
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    assert.match(backendSrc, /'file\.attach'/);
  });

  test('0.9.0 H: "receive" covers BOTH meanings — the agent sending one, and the phone playing it', () => {
    // (a) an inbound audio FILE is a voice note
    assert.equal(isVoiceNote('voice-1.m4a'), true);
    assert.equal(isVoiceNote('clip.OGG'), true, 'case-insensitively');
    assert.equal(isVoiceNote('notes.pdf'), false);
    const parsed = parseMessageContent('have a listen\n@file:/home/x/attachments/voice-3.m4a');
    assert.equal(parsed.attachments.length, 1);
    const view = voiceNoteOf(parsed.attachments);
    assert.ok(view, 'the attachment is recognised as a voice note');
    assert.equal(view!.source, '/home/x/attachments/voice-3.m4a');
    assert.equal(view!.durationMs, null, 'an absent duration is ABSENT, never invented');
    assert.deepEqual(voiceNoteOf(parsed.attachments.filter((a) => a.kind === 'file')), view);
    // (b) a non-audio attachment is NOT a voice note, so it keeps its file card
    assert.equal(voiceNoteOf([{ kind: 'file', source: '/x/report.pdf', name: 'report.pdf' }]), null);
    assert.equal(voiceNoteOf([]), null);
    // (c) the bubble PLAYS it: a real player, over the media route the desktop already uses
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(src, /useAudioPlayer\(\{ uri: props\.source \}\)/);
    assert.match(src, /function VoiceBubble/);
    assert.match(src, /if \(playing\) player\.pause\(\);/, 'a second tap stops it');
  });

  test('0.9.0 H: the ONE new dependency is expo-audio, from the SDK, and the mic is declared', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    assert.ok(pkg.dependencies['expo-audio'], 'the recorder/player is expo-audio');
    assert.ok(!pkg.dependencies['expo-av'], 'NOT expo-av: it is published for the pre-57 line');
    // the version came from `npx expo install` (a caret-free SDK range), never hand-pinned
    assert.match(pkg.dependencies['expo-audio'], /^~57\./, 'resolved against this SDK');
    // no second native dependency crept in for the picker: camera + clipboard were already here
    assert.ok(pkg.dependencies['expo-camera'] && pkg.dependencies['expo-clipboard']);
    // the permission the recorder needs is declared, with the sentence the user will be shown
    const app = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8')) as {
      expo: { android: { permissions: string[] }; plugins: unknown[] };
    };
    assert.ok(app.expo.android.permissions.includes('android.permission.RECORD_AUDIO'));
    assert.ok(
      app.expo.plugins.some((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-audio'),
      'the config plugin carries the microphone sentence',
    );
  });

  // ─────────────────────────────── 0.9.0 Phase G: attachments ──

  test('0.9.0 G: the staging strip stages, sizes, and removes ONE item at a time', () => {
    const png = `data:image/png;base64,${Buffer.from('a'.repeat(1200)).toString('base64')}`;
    const first = stage([], { name: 'photo.png', dataUrl: png }, 'id-1');
    assert.equal(first.refused, null);
    assert.equal(first.staged.length, 1);
    assert.equal(first.staged[0].kind, 'image', 'an image is a thumbnail, not a file card');
    assert.equal(first.staged[0].mime, 'image/png');
    assert.equal(first.staged[0].sizeBytes, bytesOfDataUrl(png), 'the size is MEASURED from the bytes');
    assert.equal(humanSize(first.staged[0].sizeBytes), '1 kB', '1200 bytes, rounded to whole kB');
    const second = stage(first.staged, { name: 'notes.pdf', dataUrl: `data:application/pdf;base64,${Buffer.from('x').toString('base64')}` }, 'id-2');
    assert.equal(second.staged.length, 2);
    assert.equal(second.staged[1].kind, 'file', 'a PDF is a file card');
    // removing by id removes exactly that one
    const left = unstage(second.staged, 'id-1');
    assert.deepEqual(left.map((item) => item.id), ['id-2']);
    // …and an EMPTY payload is refused WITH a reason, never staged as a broken bubble
    const empty = stage([], { name: 'nothing.png', dataUrl: 'data:image/png;base64,' }, 'id-4');
    assert.equal(empty.staged.length, 0);
    assert.ok(empty.refused && empty.refused.name === 'nothing.png' && empty.refused.reason.length > 10);
    // …and so is one over the cap, naming the size
    const huge = `data:image/png;base64,${Buffer.alloc(ATTACHMENT_MAX_BYTES + 1024).toString('base64')}`;
    const over = stage([], { name: 'huge.png', dataUrl: huge }, 'id-5');
    assert.equal(over.staged.length, 0);
    assert.match(over.refused?.reason ?? '', /25 MB/);
  });

  test('0.9.0 G: what the RPC carries is the base64 PAYLOAD, never the whole data URL', () => {
    const png = `data:image/png;base64,AAAA`;
    assert.equal(base64Of(png), 'AAAA', 'the RPC field is `content_base64`');
    assert.equal(mimeOf(png), 'image/png');
    assert.equal(base64Of('AAAA'), '', 'a bare payload is not a data URL — and is not guessed at');
    assert.equal(attachmentKind('image/webp'), 'image');
    assert.equal(attachmentKind('', 'photo.JPG'), 'image', 'the name decides when the mime is absent');
    assert.equal(attachmentKind('application/pdf', 'notes.pdf'), 'file');
    assert.equal(fileCardLine({ name: 'notes.pdf', sizeBytes: 1_400_000, mime: 'application/pdf' }), 'notes.pdf · 1.3 MB · application/pdf');
  });

  test('0.9.0 G: a message that CARRIED something reads back as attachments plus a caption', () => {
    // The shape the thread endpoint serves with `inline_images=True` (recon §2): a PARTS LIST whose
    // image part keeps its data URL inline.
    const parts = [
      { type: 'text', text: 'what is this?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ];
    const parsed = parseMessageContent(parts);
    assert.equal(parsed.text, 'what is this?');
    assert.equal(parsed.attachments.length, 1);
    assert.equal(parsed.attachments[0].kind, 'image');
    assert.ok(parsed.attachments[0].source.startsWith('data:image/png;base64,'));
    assert.equal(parsed.attachments[0].sizeBytes, 3, '3 bytes for `AAAA` — measured, not guessed');
    // …and the TEXT shape, where the agent was handed a path: both refs the desktop's own extractor
    // reads, plus the older hint form.
    const text = parseMessageContent('look at this\n@image:/home/x/images/upload_1.png\n@file:\`/home/x/attachments/report.pdf\`');
    assert.equal(text.attachments.length, 2);
    assert.deepEqual(text.attachments.map((a) => a.kind), ['image', 'file']);
    assert.equal(text.attachments[0].name, 'upload_1.png');
    assert.equal(text.attachments[1].name, 'report.pdf', 'backticked refs are unwrapped');
    assert.equal(text.text, 'look at this', 'the refs are NOT left in the caption');
    const hinted = parseMessageContent('caption\n[Image attached at: /home/x/images/shot.png]');
    assert.equal(hinted.attachments.length, 1);
    assert.equal(hinted.text, 'caption');
    // junk never crashes and never eats the message
    assert.deepEqual(parseMessageContent(null), { text: '', attachments: [] });
    assert.deepEqual(parseMessageContent(42), { text: '', attachments: [] });
    assert.equal(parseMessageContent([{ type: 'mystery' }]).text, '[mystery]', 'an unknown part still shows');
  });

  test('0.9.0 G: the phone SENDS the bytes to the session before it submits the turn', async () => {
    // The point of the item: the attachment must be reachable by the AGENT on the box, not merely
    // drawn on the phone. That means the RPC lands first, and only then does the turn go out.
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-att', { title: 'Anexos', profile: 'default' })],
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const payload = Buffer.from('a'.repeat(64)).toString('base64');
    const result = await backend.attachImage('sess-att', payload, 'photo.png', 'default');
    assert.equal(result.count, 1);
    assert.ok(result.path.includes('images/'), 'it lands in the session images directory');
    const sent = mock.attachCalls.at(-1);
    assert.equal(sent?.session_id, 'sess-att');
    assert.equal(sent?.filename, 'photo.png');
    assert.equal(sent?.bytes, 64, 'the BYTES arrived — the base64 was decoded by the caller');
    // a refusal is a thrown ApiError, not a silent no-op
    await expectApiError(
      () => backend.attachImage('sess-att', '', 'photo.png', 'default'),
      (error) => assert.notEqual(error.status, 200),
    );
    backend.dispose();
    await mock.close();
  });

  test('0.9.0 G: the legacy surface refuses the attach verbs WITH a reason, as it does for the rest', async () => {
    const backend = createBackend(settingsFor(gateway.url, { surface: 'gateway' }));
    await expectApiError(
      () => backend.attachImage('sess-x', 'AAAA', 'photo.png', ''),
      (error) => {
        assert.equal(error.status, 501);
        assert.match(error.message, /imagens|pictures/);
      },
    );
    backend.dispose();
  });

  // ─────────────────────────────── 0.9.0 Phase D: menu parity ──

  test('0.9.0 D: the session menu is the desktop shape — flat verbs plus one-noun submenus', () => {
    const entries = sessionMenuEntries({ title: 'S', colour: null, groups: [{ id: 'g', name: 'Work' }] });
    // The top level, in the desktop's own order (`plugin.js:4980-4986`), plus 0.17.0's two entries:
    // `Sort sessions ▸` (the pane's `session-sort-v1`) and `Filters`, both between Group and the two
    // pickers that the ordering rule keeps LAST.
    assert.deepEqual(
      entries.map((entry) => entry.key),
      ['select', 'open', 'session-menu', 'apropos', 'group-session', 'sort-sessions-menu', 'filters', 'colour', 'project'],
      'Select · Open · Session · Apropos · Group · Sort sessions · Filters · Appearance · Project',
    );
    // "ONE NOUN PER SUBMENU" — a submenu's label is a noun, and its children are the verbs.
    for (const key of ['open', 'session-menu', 'apropos', 'group-session', 'sort-sessions-menu']) {
      const submenu = entries.find((entry) => entry.key === key)!;
      assert.ok(submenu.children?.length, `${key} must be a submenu`);
    }
    // …and the two pickers are LAST, as the ordering says.
    assert.deepEqual(entries.slice(-2).map((entry) => entry.key), ['colour', 'project']);
    // the submenus reach the verbs the phone previously had no door to
    const leaves = leafKeys(entries);
    for (const verb of ['mark-unread', 'branch', 'hide-session']) {
      assert.ok(leaves.includes(verb), `the session menu must offer ${verb}`);
    }
    // Group ▸ Move to group ▸ <the profile's own groups>
    assert.ok(allKeys(entries).includes('move-to-group'), 'the nested picker is present');
    assert.ok(leaves.includes('move-group:g'), 'and it lists the profile\'s groups');
    assert.ok(leaves.includes('new-session-group'), 'plus "New session group", as the desktop has');
  });

  test('0.9.0 D: every verb the phone cannot run carries a REASON, and none is silently absent', () => {
    const entries = sessionMenuEntries({ title: 'S', colour: null, groups: [{ id: 'g', name: 'Work' }] });
    const flat = allKeys(entries);
    // The desktop's inventory, verb for verb. Anything not implemented must still be VISIBLE.
    for (const verb of [
      'open-window',
      'open-tab',
      'export-session',
      'apropos-session',
      'apropos-group',
      'project',
    ]) {
      assert.ok(flat.includes(verb), `${verb} must be present, not dropped`);
    }
    const leaves: typeof entries = (function walk(list: typeof entries): typeof entries {
      return list.flatMap((entry) => (entry.children?.length ? walk(entry.children) : [entry]));
    })(entries);
    const off = leaves.filter((entry) => entry.disabled);
    /**
     * 0.22.0 — FIVE, not six: `apropos-session` (`From this session`) is implemented now, through the
     * same `startAproposChild` seam the thread's ◆ uses, so its "the gateway has no Apropos method"
     * reason is gone with the gap it described. What remains disabled is what genuinely cannot run:
     * the two window-manager verbs, export, the GROUP-scoped Apropos child, and Project.
     */
    assert.equal(off.length, 5, 'exactly the five the phone cannot do');
    assert.ok(!off.some((entry) => entry.key === 'apropos-session'), 'From this session is no longer a promise');
    for (const entry of off) {
      assert.ok(entry.reason && entry.reason.split(' ').length >= 5, `${entry.key} must explain itself in a sentence`);
    }
    // …and NOTHING that is genuinely impossible is offered as if it worked
    assert.ok(!off.some((entry) => !entry.reason));
    // the profile menu's two impossibles, same rule
    const profile = profileMenuEntries({
      label: 'cora', hidden: false, canRename: true, canArchiveAll: true,
      sections: [], currentSectionId: '', hasSessions: true, sortMode: 'activity',
    });
    assert.ok(allKeys(profile).includes('sort'), 'Sort is a SUBMENU now, not a second sheet');
    assert.equal(leafKeys(profile).includes('sort-activity'), true, 'and its modes are inside it');
    assert.ok(leafKeys(profile).includes('open-newest'), 'Open newest session, closed this phase');
    // a heading with no sessions cannot offer "open newest" without saying why
    const empty = profileMenuEntries({
      label: 'cora', hidden: false, canRename: true, canArchiveAll: true,
      sections: [], currentSectionId: '', hasSessions: false,
    });
    const openNewest = empty.find((entry) => entry.key === 'open-newest')!;
    assert.equal(openNewest.disabled, true);
    assert.ok(openNewest.reason && openNewest.reason.length > 10);
  });

  test('0.9.0 D: the sheet DRILLS INTO a submenu and back, and a submenu opener is not a verb', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.match(src, /const \[path, setPath\] = useState<string\[\]>\(\[\]\)/, 'the sheet holds a submenu path');
    assert.match(src, /setPath\(\(current: string\[\]\) => \[\.\.\.current, entry\.key\]\)/, 'a submenu pushes');
    assert.match(src, /setPath\(\(current: string\[\]\) => current\.slice\(0, -1\)\)/, 'and the back row pops');
    assert.match(src, /if \(entry\.children\?\.length\) setPath/, 'a submenu opener never fires a verb');
    assert.match(src, /useEffect\(\(\) => \{\s*if \(!props\.visible\) setPath\(\[\]\);/, 'the path resets on close');
    assert.match(src, /entry\.checked \?/, 'a ticked mode shows its tick');
    // the heading is resolved from the string table, never a raw key
    assert.match(src, /props\.labelOf\(level\[0\]\?\.label/);
  });

  // ─────────────────────────────── 0.9.0 Phase E: multiselect ──

  test('0.9.0 E: holding a row ticks it IMMEDIATELY and opens the mode (the WhatsApp model)', () => {
    const key = selectionKey('cora', 'sess-1');
    const state = beginSelection(NO_SELECTION, key);
    assert.equal(state.active, true, 'the mode is on with the menu still open on top of it');
    assert.deepEqual(state.keys, [key], 'the HELD row is ticked before anything else happens');
    assert.equal(isTicked(state, key), true);
    // holding the same row again does not double-tick it
    assert.deepEqual(beginSelection(state, key).keys, [key]);
    // …and tapping further rows GROWS the set rather than opening a transcript
    const grown = tapRow(state, selectionKey('cora', 'sess-2'));
    assert.equal(selectionCount(grown, [key, selectionKey('cora', 'sess-2')]), 2);
    // while the mode is OFF the same tap is a no-op (`tapRow` never opens anything either)
    assert.equal(tapRow(NO_SELECTION, key), NO_SELECTION);
  });

  test('0.9.0 E: emptying the set leaves the mode (the user, 2026-10-10)', () => {
    const a = selectionKey('cora', 'a');
    const b = selectionKey('cora', 'b');
    let state = selectAll([a, b]);
    state = toggleKey(state, a);
    assert.equal(state.active, true, 'one left, so the mode stays');
    state = toggleKey(state, b);
    assert.deepEqual(state, NO_SELECTION, 'unselecting the LAST item stops the multiselect action');
    assert.equal(state.active, false);
    // Clear and Done both leave the mode, and an empty Select All never enters it
    assert.deepEqual(clearSelection(), NO_SELECTION);
    assert.deepEqual(selectAll([]), NO_SELECTION);
    assert.equal(selectAll([]).active, false, 'a bar reading "0 selected" can never appear');
  });

  test('0.9.0 E: the batch resolves against what is ON SCREEN, not the raw roster', () => {
    // The desktop's real bug (`plugin.js:3091-3103`): Select All over the raw roster found nothing,
    // so the counter stuck at 0 and all five verbs silently did nothing. Re-created here as a test.
    const onScreen = [selectionKey('cora', 'a'), selectionKey('cora', 'b')];
    const offScreen = [selectionKey('cora', 'c'), selectionKey('scout', 'd')];
    let state = selectAll([...onScreen, ...offScreen]);
    assert.equal(selectionCount(state, onScreen), 2, 'the counter counts what it will ACT on');
    assert.deepEqual(selectedKeys(state, onScreen), onScreen);
    // a scrolled-away row keeps its tick in the state but contributes NOTHING to the batch
    assert.equal(selectedKeys(state, onScreen).includes(offScreen[0]), false);
    // when every ticked row leaves the screen, the mode ends by itself
    state = pruneSelection(state, ['cora|z']);
    assert.deepEqual(state, NO_SELECTION);
    // …and a row that is not on screen can never LOOK ticked
    assert.equal(isTicked(selectAll(offScreen), offScreen[0], onScreen), false);
    // Select All is over the rendered rows — the same list the batch will act on
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(src, /const visibleKeys = useMemo/, 'one source for "what is on screen"');
    assert.match(src, /row\.kind === 'session'/, 'and it is derived from the RENDERED row kinds');
  });

  test('0.9.0 E: ONE delete path, and the confirm carries the COUNT', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    const batch = src.slice(src.indexOf('const runBatch'), src.indexOf('const header ='));
    assert.match(batch, /roster\.deleteSession\(entry\.profile, entry\.sessionId\)/, 'the batch uses the same verb');
    assert.match(batch, /roster\.archiveSession\(entry\.profile, entry\.sessionId\)/);
    // 0.8.0's two-step confirm survives: the bar's Delete ARMS first, and only the second press asks.
    assert.match(src, /if \(!batchArmed\) setBatchArmed\(true\)/, 'the first press arms');
    assert.match(src, /t\.roster\.selection\.deleteConfirm\(busyCount\)/, 'and the confirm carries the count');
    assert.match(src, /t\.roster\.selection\.deleteConfirm/, 'never a bare "Delete?"');
    // Read in English, explicitly: the suite's ambient language is PT for most assertions.
    const english = stringsFor('en');
    assert.match(english.roster.selection.deleteConfirm(7), /7 sessions/);
    assert.match(english.roster.selection.deleteConfirm(7), /cannot be undone/i);
    assert.match(english.roster.selection.deleteConfirm(1), /1 session\?/, 'the singular, not "1 sessions"');
    // …and PT says the same thing with its own plural, not an English fallback
    assert.match(t.roster.selection.deleteConfirm(2), /2 sessões/);
    assert.match(t.roster.selection.count(3), /3 selecionadas/);
    // the bar's verbs are the desktop's own list, and its two impossibles say why
    const verbs = barVerbs();
    assert.deepEqual(
      verbs.map((verb) => verb.key),
      ['selectAll', 'clear', 'apropos', 'close', 'archive', 'delete', 'done'],
    );
    for (const verb of verbs.filter((entry) => entry.disabled)) {
      assert.ok(verb.reason && verb.reason.length > 20, `${verb.key} must carry a reason`);
    }
  });

  test('0.9.0 E: batch verbs once more than one row is ticked; single-object when exactly one', () => {
    assert.equal(verbScope(0), 'none');
    assert.equal(verbScope(1), 'single');
    assert.equal(verbScope(2), 'batch');
    assert.equal(verbScope(7), 'batch');
    // it is the SCREEN that decides, from the same counter the bar reads
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(src, /selectionCount\(selection, visibleKeys\)/, 'one count, one source');
    assert.match(src, /\{selection\.active \? \(/, 'and the bar only exists while the mode is on');
    // a ticked row stops OPENING and starts ticking — the mode rule, in the component
    const components = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.match(components, /props\.selecting \? props\.onTick : props\.open \? props\.onCloseRow : props\.onOpen/);
    assert.match(components, /name=\{props\.ticked \? 'checkmark-circle' : 'ellipse-outline'\}/);
  });

  // ─────────────────────────────── 0.9.0 Phase C: session groups ──

  test('0.9.0 C: the model is the desktop document, shape for shape', () => {
    // The exact document the plug-in keeps under `messenger-session-groups-v1`, read out of
    // `plugin.js` rather than out of its README.
    const desktop = {
      cora: {
        groups: [
          { apropos: true, id: 'g1', name: 'Apropos #1', color: '#4c8dff' },
          { apropos: false, id: 'g2', name: 'Work', color: null },
        ],
        members: { 'sess-a': 'g1', 'sess-b': 'g2', 'sess-dead': 'nope' },
        order: ['g2'],
        collapsed: ['g1', 'nope'],
      },
      'not-a-profile': 'junk',
    };
    const model = normalizeSessionGroups(desktop);
    const slice = sliceFor(model, 'cora');
    assert.deepEqual(slice.groups.map((group) => group.id), ['g1', 'g2']);
    // `order` is COMPLETED, so a heading another client added cannot become invisible
    assert.deepEqual(slice.order, ['g2', 'g1']);
    // an orphan membership reads as ungrouped — never a resurrected dead heading
    assert.equal(slice.members['sess-dead'], undefined);
    assert.equal(slice.members['sess-a'], 'g1');
    // collapsed drops unknown ids
    assert.deepEqual(slice.collapsed, ['g1']);
    // a junk profile is dropped rather than crashing the normaliser
    assert.deepEqual(Object.keys(model), ['cora']);
    // `apropos` and `color` are CARRIED, not rendered: a phone that dropped them would delete
    // another client's data on its next write
    assert.equal(slice.groups[0].apropos, true);
    assert.equal(slice.groups[0].color, '#4c8dff');
    assert.equal(slice.groups[1].color, null);
    assert.deepEqual(normalizeSessionGroups({}), {}, 'an empty document is an empty document');
    assert.deepEqual(normalizeSessionGroups(null), {}, 'and so is nothing at all');
  });

  test('0.9.0 C: create, rename, file, unfile, collapse, move — and delete NEVER deletes a session', () => {
    let state = normalizeSessionGroups({});
    const created = addGroup(state, 'cora');
    state = created.state;
    assert.equal(created.name, 'Group #1', 'created immediately, numbered, no dialog first');
    assert.equal(sliceFor(state, 'cora').groups.length, 1);
    const second = addGroup(state, 'cora');
    state = second.state;
    assert.equal(second.name, 'Group #2', 'numbered past the highest, not by count');
    state = moveGroup(state, 'cora', second.id, -1);
    assert.deepEqual(sliceFor(state, 'cora').order, [second.id, created.id], 'Move up reorders the user\'s own order');
    assert.equal(moveGroup(state, 'cora', created.id, 1), state, 'a no-op move is a no-op, not a scramble');

    state = renameGroup(state, 'cora', created.id, 'Trabalho');
    assert.equal(sliceFor(state, 'cora').groups.find((g) => g.id === created.id)?.name, 'Trabalho');
    assert.equal(renameGroup(state, 'cora', created.id, '   '), state, 'a blank name never wipes a heading');

    state = fileSession(state, 'cora', 'sess-1', created.id);
    state = fileSession(state, 'cora', 'sess-2', created.id);
    assert.equal(groupOf(state, 'cora', 'sess-1'), created.id);
    // Three blocks, because the empty Group #2 still draws (an empty group explains how to fill it).
    // Group #2 was moved UP, so it draws first; it is empty and still draws (an empty group
    // explains how to fill itself); the anonymous block is always LAST.
    assert.deepEqual(sessionGroupBlocks(['sess-1', 'sess-2', 'sess-3'], state, 'cora').map((b) => b.sessionIds), [
      [],
      ['sess-1', 'sess-2'],
      ['sess-3'],
    ]);
    assert.deepEqual(
      sessionGroupBlocks(['sess-1', 'sess-2', 'sess-3'], state, 'cora').map((b) => b.name),
      ['Group #2', 'Trabalho', ''],
      'the anonymous block has no name, and it is LAST',
    );
    // filing into a group that does not exist is refused, not created
    const beforeBad = state;
    state = fileSession(state, 'cora', 'sess-4', 'ghost');
    assert.equal(state, beforeBad);
    // unfiling is the ABSENCE of a membership
    state = fileSession(state, 'cora', 'sess-1', null);
    assert.equal(groupOf(state, 'cora', 'sess-1'), null);
    // a batch is ONE write
    state = fileSessions(state, 'cora', ['sess-3', 'sess-4'], created.id);
    assert.deepEqual(
      sessionGroupBlocks(['sess-1', 'sess-2', 'sess-3', 'sess-4'], state, 'cora').map((b) => b.sessionIds),
      [[], ['sess-2', 'sess-3', 'sess-4'], ['sess-1']],
    );

    // collapse is per heading, and it is the MODEL that says so
    state = toggleGroupCollapsed(state, 'cora', created.id);
    assert.equal(isGroupCollapsed(state, 'cora', created.id), true);
    state = toggleGroupCollapsed(state, 'cora', created.id);
    assert.equal(isGroupCollapsed(state, 'cora', created.id), false);

    // ── THE RULE ──────────────────────────────────────────────────────────────────────────────
    const sessionsBefore = ['sess-1', 'sess-2', 'sess-3', 'sess-4'];
    state = deleteGroup(state, 'cora', created.id);
    assert.equal(sliceFor(state, 'cora').groups.length, 1, 'the heading is gone');
    const blocks = sessionGroupBlocks(sessionsBefore, state, 'cora');
    assert.deepEqual(
      blocks.flatMap((block) => block.sessionIds).slice().sort(),
      sessionsBefore.slice().sort(),
      'deleting a group NEVER deletes a session — they fall back into the flat list',
    );
    // …and it is structural: the module cannot reach a session at all
    const source = readFileSync(join(process.cwd(), 'src', 'logic', 'sessionGroups.ts'), 'utf8');
    assert.ok(!/backend|deleteSession|roster\./i.test(source), 'the model has no door to a session');
  });

  test('0.9.0 C: no groups at all renders exactly the flat list it always was', () => {
    const ids = ['s1', 's2', 's3'];
    const blocks = sessionGroupBlocks(ids, {}, 'cora');
    assert.equal(blocks.length, 1, 'ONE anonymous block');
    assert.equal(blocks[0].group, null);
    assert.deepEqual(blocks[0].sessionIds, ids, 'the recency order, untouched');
    // …and the same is true for a slice that exists but is empty
    assert.deepEqual(sessionGroupBlocks(ids, normalizeSessionGroups({ cora: {} }), 'cora')[0].sessionIds, ids);
    // an EMPTY group still draws (it explains how to fill itself); the loose block may then be absent
    const withEmpty = normalizeSessionGroups({ cora: { groups: [{ id: 'g', name: 'Empty' }] } });
    const blocks2 = sessionGroupBlocks(ids, withEmpty, 'cora');
    assert.equal(blocks2[0].name, 'Empty');
    assert.deepEqual(blocks2[0].sessionIds, []);
    // a profile's groups never leak into another profile's list
    assert.equal(sliceFor(normalizeSessionGroups({ cora: { groups: [{ id: 'g', name: 'X' }] } }), 'beta').groups.length, 0);
  });

  test('0.9.0 C: the phone syncs the same key the desktop writes, through the same merge', () => {
    assert.ok((SYNC_KEY_LIST as readonly string[]).includes(SESSION_GROUPS_SYNC_KEY));
    assert.equal(SESSION_GROUPS_SYNC_KEY, 'session-groups-v1', "the desktop's key is `messenger-` + this");
    const state = normalizeSessionGroups({ cora: { groups: [{ id: 'g', name: 'X' }], members: { s1: 'g' } } });
    const prefs = { ...ROSTER_EMPTY_PREFS, sessionGroups: state };
    const shared = sharedFromPrefs(prefs);
    assert.deepEqual(shared['session-groups-v1'], state, 'the document travels as it is stored');
    // …and a desktop value lands through the SAME normaliser a local load uses
    const applied = applyShared(ROSTER_EMPTY_PREFS, 'session-groups-v1', { beta: { groups: [{ id: 'z', name: 'Z' }] } });
    assert.equal(sliceFor(applied.sessionGroups, 'beta').groups[0].name, 'Z');
  });

  test('0.9.0 C: a 0.8.0 install has no groups key and loads as "no groups"', async () => {
    __resetStoreProbe();
    const loaded = await loadRosterPrefs();
    assert.deepEqual(loaded.sessionGroups, {}, 'absent, not malformed, and not a crash');

    await saveRosterPrefs({ ...loaded, sessionGroups: normalizeSessionGroups({ cora: { groups: [{ id: 'g', name: 'G' }] } }) });
    const again = await loadRosterPrefs();
    assert.equal(sliceFor(again.sessionGroups, 'cora').groups[0].name, 'G', 'and it round-trips');
  });

  test('0.9.0 C: the heading is its own row kind, and GROUP is not SECTION', () => {
    const roster = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(roster, /kind: 'session-group'/, 'the list has a heading row');
    assert.match(roster, /sessionGroupBlocks\(/, 'and it is built by the pure resolver');
    const header = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.match(header, /export function SessionGroupHeader/, 'a separate component from SectionHeader');
    // two nouns, two menu functions: a change to one cannot silently move to the other
    const menus = readFileSync(join(process.cwd(), 'src', 'roster', 'menus.ts'), 'utf8');
    assert.match(menus, /export function sessionGroupMenuEntries/);
    assert.match(menus, /export function sectionMenuEntries/);
    // Neither menu CALLS the other: matched as a call, not as a declaration that happens to be later
    // in the same file.
    const groupFn = menus.slice(
      menus.indexOf('export function sessionGroupMenuEntries'),
      menus.indexOf('export function sectionMenuEntries'),
    );
    assert.ok(!/sectionMenuEntries\s*\(/.test(groupFn), 'the session-group menu never calls the profile-section one');
    // numbering rule, shared with the desktop
    assert.equal(numberedGroupName([], 'Group #'), 'Group #1');
    assert.equal(numberedGroupName(['Group #2', 'Group #5', 'Other'], 'Group #'), 'Group #6');
  });

  // ─────────────────────────────── 0.9.0 Phase F: the chrome batch ──

  test('0.9.0 F: the search bar is 25% taller and rounded at the side, both DERIVED', () => {
    const search = searchBarMetrics();
    // The two constants are the record; the numbers are the multiplication.
    assert.equal(SEARCH_BAR.base, 38, "0.8.0's shipped height, kept as the starting point");
    assert.equal(SEARCH_BAR.scale, 1.25, 'the operator\'s "+25%"');
    assert.equal(search.height, Math.ceil(SEARCH_BAR.base * SEARCH_BAR.scale));
    assert.equal(search.height, 48, '38 × 1.25 = 47.5 → 48 dp, rounded UP to a whole number');
    assert.ok(search.height > 38 && search.height >= 38 * 1.25, 'taller by at least the ask');
    assert.ok(search.height < 38 * 1.3, 'and not by double');
    // "rounded at the side" = the palette's pill token, not a slightly bigger corner
    assert.equal(search.radius, radius.pill, 'a stadium, from the existing token');
    assert.ok(search.radius > radius.sm, 'strictly rounder than 0.8.0');
    // …and the component reads the module rather than repeating the literals
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.match(src, /const SEARCH = searchBarMetrics\(\)/, 'the screen takes its numbers from the module');
    assert.match(src, /height: SEARCH\.height/);
    assert.match(src, /borderRadius: SEARCH\.radius/);
    assert.ok(!/height: 38,/.test(src), 'the 0.8.0 literal is gone, not shadowed');
  });

  test('0.9.0 F: the routine connection strip is gone; the FAILURE disclosure stays', () => {
    assert.equal(CONNECTION_STRIP_ALWAYS, false, 'the routine strip is off by default');
    // a routine, healthy connection says nothing on the main screen
    assert.equal(showsConnectionBanner({ stage: 'ready', runLive: false, contactError: false, feedError: false, rowCount: 12 }), false);
    assert.equal(showsConnectionBanner({ stage: 'idle', runLive: false, contactError: false, feedError: false, rowCount: 0 }), false);
    // …but the three states the banner was BUILT for still speak
    assert.equal(
      showsConnectionBanner({ stage: 'failed', runLive: false, contactError: false, feedError: false, rowCount: 0 }),
      true,
      'the connection failed AND the list is empty: this is the empty-list lie the banner kills',
    );
    assert.equal(showsConnectionBanner({ stage: 'ready', runLive: false, contactError: true, feedError: false, rowCount: 0 }), true);
    assert.equal(showsConnectionBanner({ stage: 'ready', runLive: false, contactError: false, feedError: true, rowCount: 3 }), true);
    // a failed connection WITH rows on screen is not an empty list — the rows speak for themselves
    assert.equal(showsConnectionBanner({ stage: 'failed', runLive: false, contactError: false, feedError: false, rowCount: 7 }), false);
    // the flag §5 promises: one line restores 0.8.0, and the screen is wired to the module
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(src, /showsConnectionBanner\(bannerInput\)/);
    assert.match(src, /rowCount: roster\.listRows\.length/, 'the decision reads what would PAINT');
  });

  test('0.23.1: one reconnect run — connecting, then ONE fallback, and the error only at the end', () => {
    const connecting = beginRun(1000, 'foreground');
    assert.equal(connecting.stage, 'connecting');
    assert.equal(runLive(connecting), true);
    assert.equal(mayPaintError(connecting), false, 'nothing is shown while it is still trying');
    assert.equal(shouldSuppressError(connecting), true);

    const straight = noteTransport(beginRun(1000), true);
    assert.equal(straight.stage, 'ready', 'transport good and nothing failed: done, no message');
    assert.equal(straight.error, null);

    // A call failed BEFORE the pass settled -> absorbed, never answered. This is the resume race.
    const absorbed = noteDataFail(beginRun(1000, 'foreground'), new Error('boom'));
    assert.equal(absorbed.stage, 'connecting', 'the pass is still choosing a route: do not retry yet');
    assert.notEqual(absorbed.error, null, 'the failure is kept for the diagnostics line');
    assert.equal(shouldSuppressError(absorbed), true, 'and it is NOT painted');

    // …then the pass answers: the fallback attempt is armed, still nothing shown.
    const retrying = noteTransport(absorbed, true);
    assert.equal(retrying.stage, 'retrying');
    assert.equal(retrying.attempt, 'fallback');
    assert.equal(retrying.error, null, 'the old failure is cleared when the retry is armed');
    assert.equal(mayPaintError(retrying), false, 'the backup has not tried yet');

    assert.equal(noteDataOk(retrying).stage, 'ready', 'the retry answered');

    const failed = noteDataFail(retrying, new Error('still down'));
    assert.equal(failed.stage, 'failed');
    assert.equal(mayPaintError(failed), true, 'NOW it is an error');
    assert.equal(runLive(failed), false);

    // A transport that never comes back ends it with no second attempt: the pass already tried every
    // route in priority order, so there is nothing left to fall back to.
    const down = noteTransport(beginRun(1000), false);
    assert.equal(down.stage, 'failed');
    assert.equal(down.transport, 'down');

    // a settled run ignores late data noise instead of resurrecting itself
    assert.equal(noteDataFail(straight, new Error('late')).stage, 'ready');
    assert.equal(noteTransport(failed, true).stage, 'failed', 'a dead run cannot be revived by a pass');

    // …and the screen consults it before painting the profiles failure
    const idx = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(idx, /if \(runLive\(roster\.run\)\) return null/, 'a live run owns the banner');

    // MUTATION: make `noteDataFail` go straight to 'failed' -> `absorbed.stage` reads 'failed' and the
    // "not painted while trying" assertions go red: the reported bug, re-created exactly.
    // MUTATION: let `noteTransport` return 'ready' regardless of `dataFailed` -> `retrying` never
    // happens and the fallback assertions go red (no second attempt at all).
  });

  test('0.23.1: only a FOREGROUND return drops the socket, and a stale run cannot spin forever', () => {
    assert.equal(mayResetTransport(beginRun(1, 'foreground')), true);
    assert.equal(mayResetTransport(beginRun(1, 'network')), false, 'a live turn may be riding this socket');
    assert.equal(mayResetTransport(beginRun(1, 'manual')), false);
    assert.equal(mayResetTransport(beginRun(1, 'start')), false);
    assert.equal(
      mayResetTransport(noteDataOk(noteTransport(beginRun(1, 'foreground'), true))),
      false,
      'a settled run has nothing to reset',
    );

    const live = beginRun(1000, 'foreground');
    assert.equal(runExpired(live, 5000, 8000), false);
    assert.equal(runExpired(live, 9500, 8000), true, 'past the budget a live run counts as failed');
    assert.equal(runExpired(live, 9500, 0), false, 'no budget configured imposes no deadline here');
    assert.equal(runExpired(noteTransport(live, true), 99999, 8000), false, 'a settled run never expires');

    // the strip is on screen WHILE the run lives, whatever the roster already holds
    assert.equal(
      showsConnectionBanner({ stage: 'ready', runLive: true, contactError: false, feedError: false, rowCount: 40 }),
      true,
    );
    assert.equal(
      showsConnectionBanner({ stage: 'ready', runLive: false, contactError: false, feedError: false, rowCount: 40 }),
      false,
    );
  });

  test('0.9.0 F: the trailing "51 automatic…" line is gone and the honesty line is not', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.ok(
      !/automaticCount\(roster\.model\.automaticSeen\)/.test(src),
      "the quoted line must be REMOVED, not merely unreachable",
    );
    assert.ok(!/\{t\.roster\.automaticHelp\}/.test(src), 'and its help text with it');
    assert.match(src, /types\.hidden\(roster\.model\.automaticHidden\)/, '0.8.0 D\'s honesty line STAYS');
    // both strings survive in the table: removing a line is not deleting a translation
    assert.ok(t.roster.automaticCount(51).includes('51'));
    assert.ok(t.roster.automaticHelp.length > 20);
    assert.ok(t.roster.types.hidden(51).includes('51'));
  });

  test('0.9.0 F: the Expand/collapse-all button is gone from the top bar, the ability is not', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.ok(!/expand-outline/.test(src), 'the two-state glyph is removed');
    assert.ok(!/contract-outline/.test(src));
    assert.ok(!/t\.roster\.expandAll/.test(src) && !/t\.roster\.collapseAll/.test(src));
    // the ability: per-profile expand/collapse stays, and its entry point is still a real call path
    assert.match(src, /roster\.toggleProfile\(row\.name\)/, 'the row tap still toggles one profile');
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(hook, /const openProfile = useCallback/, 'openProfile still exists…');
    assert.match(hook, /openProfile,/, '…and is still exported for the toggle path (not dead code)');
    const rosterItem = hook.slice(hook.indexOf('const toggleProfile'));
    assert.match(rosterItem.slice(0, 400), /openProfile\(name\)/, 'toggleProfile still reaches it');
  });

  test('0.9.0 F: the "+" and Settings are bigger and their background is transparent', () => {
    const h = headerMetrics();
    // ONE constant still drives all three glyphs and the box — 0.8.0's property, kept.
    assert.equal(HEADER_ICON_SCALE, 1.25, 'superseded in place: 0.8.0 G shipped 1.1');
    assert.equal(h.scale, HEADER_ICON_SCALE);
    assert.equal(h.add, Math.round(20 * 1.25), '25 dp (was 22 at 1.1)');
    assert.equal(h.expand, Math.round(16 * 1.25), '20 dp (was 18)');
    assert.equal(h.settings, h.expand, 'one size for the two equal glyphs');
    assert.equal(h.boxWidth, Math.round(38 * 1.25));
    assert.equal(h.boxHeight, Math.round(34 * 1.25));
    assert.ok(h.add > 22 && h.expand > 18, 'bigger than 0.8.0 by the operator\'s ask');
    // the touch target floor is not traded away for a bigger glyph
    assert.ok(h.target >= MIN_TOUCH_TARGET, `effective target ${h.target} must clear ${MIN_TOUCH_TARGET}`);
    // the background is the thing that was removed
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    const icon = src.slice(src.indexOf('headerIcon: {'), src.indexOf('headerIcon: {') + 400);
    assert.match(icon, /backgroundColor: 'transparent'/);
    assert.ok(!/backgroundColor: colors\.panelAlt/.test(icon), 'no panel fill behind the glyphs');
  });

  test('0.9.0 F (landscape): the app rotates, and every screen honours the SIDE insets', () => {
    const app = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8')) as { expo: { orientation: string } };
    assert.equal(app.expo.orientation, 'default', 'portrait-only was the thing that broke landscape');
    // the horizontal inset is max(left, right) — the cutout side, applied to BOTH, so rows stay aligned
    assert.deepEqual(screenInsets({ top: 24, left: 0, right: 44 }), { paddingTop: 24, paddingLeft: 44, paddingRight: 44 });
    assert.equal(horizontalInset({ left: 44, right: 0 }), 44);
    assert.equal(horizontalInset(null), 0);
    assert.equal(horizontalInset({ left: Number.NaN, right: -3 }), 0, 'junk never becomes padding');
    assert.equal(screenInsets({ top: 0, left: 12, right: 20 }).paddingLeft, 20);
    // …and every screen reads it, rather than each screen inventing its own number
    for (const file of [join('app', 'index.tsx'), join('src', 'thread', 'ThreadScreen.tsx'), join('app', 'settings.tsx')]) {
      const src = readFileSync(join(process.cwd(), file), 'utf8');
      assert.match(src, /insets/, `${file} must read the safe-area insets`);
    }
    assert.match(readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8'), /screenInsets\(insets\)/);
    assert.match(readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8'), /screenInsets\(useSafeAreaInsets\(\)\)/);
    assert.match(readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8'), /horizontalInset\(insets\)/);
    // the composer cannot be swallowed by the keyboard on Android
    const thread = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    // 0.11.0 R8 SUPERSEDES this assertion. 0.9.0 gave Android KAV `height` on the reading that
    // "with no behaviour the raised keyboard covers the composer"; on RN 0.86 / Expo 57 the Android
    // window no longer resizes under the keyboard, so `height` subtracted from nothing and the
    // composer stayed hidden — the user's own report. The lift is now the keyboard's own report applied
    // as padding (`composerLift`), with NO KAV behaviour on Android. The invariant this line exists
    // for (Android gets an explicit mechanism, iOS is not the only platform considered) is unchanged;
    // only the mechanism moved, and the test's own wording was updated with it.
    assert.match(thread, /keyboardDidShow/, 'Android still has an explicit mechanism');
    assert.ok(
      !/Platform\.OS === 'ios' \? 'padding' : 'height'/.test(thread),
      'and it is no longer KAV `height` — see the R8 test below for the whole shape',
    );
  });

  test('0.9.0 F (landscape): the sheets use MORE of a short viewport, not less', () => {
    // tall: 0.8.0's own fraction, unchanged
    assert.equal(sheetHeightFraction(800), 0.8);
    assert.equal(sheetMaxHeight(800), '80%');
    // short (landscape on a phone, or portrait with the keyboard up): the sheet must use more of it
    assert.equal(sheetHeightFraction(360), 0.92);
    assert.equal(sheetMaxHeight(360), '92%');
    assert.ok(sheetHeightFraction(360) > sheetHeightFraction(800), 'the short case gets the larger share');
    // junk is the tall default, never a crash and never a zero-height sheet
    for (const junk of [undefined, null, Number.NaN, -10, 0, 'tall']) {
      assert.equal(sheetMaxHeight(junk as unknown), '80%');
    }
    assert.equal(isShortViewport(479) && !isShortViewport(480), true, 'the boundary is one-sided');
    // both sheets share ONE rule: the style has no maxHeight left in it
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.ok(!/maxHeight: '80%'/.test(src), 'the hard-coded cap is gone from the style block');
    assert.equal((src.match(/maxHeight: sheetMaxHeight\(viewportHeight\)/g) ?? []).length, 2, 'BOTH sheets use it');
  });

  test('0.9.0 F (landscape): the roster geometry is dp-based, so a wide short canvas does not break it', () => {
    // The claim is that nothing in the roster is a fraction of the SCREEN's height. Prove it by
    // building the geometry at a landscape and a portrait width and checking what actually moves.
    const portrait = rosterRowGeometry(360);
    const landscape = rosterRowGeometry(800);
    assert.equal(landscape.height, portrait.height, 'the row height is the SAME — dp, not a viewport fraction');
    assert.equal(landscape.avatar, portrait.avatar);
    assert.equal(landscape.textX, portrait.textX);
    assert.equal(landscape.paddingVertical, portrait.paddingVertical);
    assert.equal(landscape.dividerInset, portrait.dividerInset);
    // the ONE thing that changes is the title column, and it changes for the better
    assert.ok(landscape.titleMaxWidth > portrait.titleMaxWidth, 'a wider canvas gives the title MORE room');
    assert.ok(titleFits('example-profile', landscape), 'the longest real label on this box still fits');
    // and the session row is height-free by construction: two paddings and a divider, no vh anywhere
    const session = sessionRowGeometry();
    assert.equal(typeof session.textX, 'number');
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'geometry.ts'), 'utf8');
    assert.ok(!/%/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'no percentage of the viewport in the geometry');
  });

  // ─────────────────────────────── 0.9.0 Phase B: Settings as a page of rows ──
  /** The row help sentences, read out of the string table — the page's own promises. */
  const PAGE_HELP_TEXT: Record<string, string> = {
    agentHelp: t.settings.pages.agentHelp,
    notificationsHelp: t.settings.pages.notificationsHelp,
    gatewayHelp: t.settings.pages.gatewayHelp,
    advancedHelp: t.settings.pages.advancedHelp,
    messagesHelp: t.settings.pages.messagesHelp,
  };

  test('0.9.0 B: Settings is a page of rows, and Notifications is a SIBLING of Agent Preferences', () => {
    const rows = settingsRows();
    // SUPERSEDED IN 0.9.1 (S3): this read `['agent', 'notifications', 'gateway', 'advanced']`. the user
    // asked for Advanced to live INSIDE Gateway Settings, so it stopped being an index row — see the
    // 0.9.1 S3 test, which proves it moved rather than vanished.
    assert.deepEqual(
      rows.map((row) => row.id),
      ['agent', 'notifications', 'gateway', 'messages'],
      'the index is a list of section rows, in this order',
    );
    assert.deepEqual(visiblePageIds(), ['agent', 'notifications', 'gateway', 'messages']);
    assert.equal(siblingBelow('notifications'), 'agent', 'Notifications sits UNDER Agent Preferences');
    assert.equal(siblingBelow('gateway'), null, 'Gateway Settings is a top-level row, not a sibling');
    assert.equal(rows.filter((row) => row.sibling).length, 1, 'exactly one row is a sibling');
    // every row opens a sub-page that is NOT the index, and every one explains itself in a sentence
    for (const row of rows) {
      assert.notEqual(row.id, 'index');
      assert.ok(PAGE_HELP_TEXT[row.help].split(' ').length >= 6, `${row.id} help must be a sentence`);
    }
  });

  test('0.9.0 B: the portable/device-local split is visible, and matches the SERVER key list', () => {
    // every scope has words, never a bare colour
    assert.deepEqual(Object.keys(SCOPE_LABEL_KEY).sort(), ['device-local', 'mixed', 'portable']);
    // a gateway anything is device-local BY CLASS, never by accident
    for (const id of ['baseUrl', 'apiKey', 'surface', 'routes', 'tailscale', 'connection']) {
      assert.equal(scopeOfSetting(id), 'device-local', `${id} must never sync`);
    }
    // 0.9.1 S4.1: `language` used to be listed here. It is no longer a setting at all, so it is no
    // longer classified — `unknown` is the honest answer, and the page that says which settings exist
    // stops claiming one that cannot be set. (The SERVER's device-local list still names it: nothing
    // has ever been able to send one.)
    assert.equal(scopeOfSetting('language'), 'unknown', 'the language setting no longer exists');
    assert.ok(!(DEVICE_LOCAL_SETTING_IDS as readonly string[]).includes('language'));
    for (const id of ['sessionTypes', 'notifications']) {
      assert.notEqual(scopeOfSetting(id), 'device-local', `${id} is portable`);
    }
    assert.equal(scopeOfSetting('made-up'), 'unknown', 'an unclassified setting says so');
    // the rows carry the scope the user sees
    assert.equal(scopeOfRow('gateway'), 'device-local');
    // 0.11.0 R3 SUPERSEDES this: the row was `portable` while it held only the session-type
    // checkboxes, and the microphone GESTURE (device-local) moved in with R3 — so `mixed` is the
    // honest word now, and the row's help text names the exception (the shape Notifications uses).
    assert.equal(scopeOfRow('agent'), 'mixed', 'the session types sync; the mic gesture cannot');
    assert.equal(scopeOfRow('notifications'), 'mixed', 'the switches sync; the OS permission cannot');
    // …and the app's portable keys are EXACTLY the document's accepted keys (read out of the plugin)
    const plugin = readFileSync(
      join(process.cwd(), 'server/personae-mobile-state/dashboard/preferences.py'),
      'utf8',
    );
    const block = plugin.slice(plugin.indexOf('PORTABLE_KEYS'), plugin.indexOf('DEVICE_LOCAL_KEYS'));
    const serverKeys = [...block.matchAll(/"([a-z-]+)"/g)].map((match) => match[1]).sort();
    assert.deepEqual(
      Object.values(PORTABLE_PREFERENCE_KEY).slice().sort(),
      serverKeys,
      'the page promises the same portable set the server document accepts',
    );
  });

  test('0.9.0 B: promoting Settings to a page deleted nothing', () => {
    // 0.7.0's field plan is the record of what the screen holds; every field must be classified
    const unclassified = SETTINGS_FIELDS.map((field) => field.id).filter(
      (id) => scopeOfSetting(id) === 'unknown',
    );
    assert.deepEqual(unclassified, [], 'a field on the screen that is not in the split is a bug');
    // …and the two classes are disjoint by construction, so no setting is both
    const both = PORTABLE_SETTING_IDS.filter((id) => (DEVICE_LOCAL_SETTING_IDS as readonly string[]).includes(id));
    assert.deepEqual(both, []);
    // the advanced disclosure survives as its own row, with its own page — SUPERSEDED IN 0.9.1 (S3):
    // it survived the move too, one level down inside Gateway Settings.
    assert.ok(subPageRows('gateway').some((row) => row.id === 'advanced'), 'the Advanced row still exists, inside Gateway');
    assert.equal(ADVANCED_OPEN_BY_DEFAULT, false, '0.7.0\'s closed-by-default disclosure is untouched');
    assert.ok(visibleFieldIds(true).length >= visibleFieldIds(false).length);
  });

  // ─────────────────────────────── 0.9.0 Phase A: the state surface ──
  // The plugin's verbs call the DASHBOARD'S OWN endpoint functions server-side; the mock mutates the
  // same `sessions` fixtures the PATCH/DELETE routes do, so "one behaviour, two doors" is provable
  // here rather than asserted in a comment.
  const stateMock = createMockDashboard({
    port: 0,
    bearer: DASH_BEARER,
    profiles: [profileFixture('default')],
    sessions: [
      sessionFixture('sess-open', { title: 'Aberta', profile: 'default' }),
      sessionFixture('sess-pin', { title: 'Fixada', profile: 'default', pinned: true }),
    ],
  });
  await stateMock.listen();
  const httpPaths = (mock: { calls: { kind?: string; method?: string; path?: string }[] }) =>
    mock.calls.filter((call) => !call.kind || call.kind === 'http').map((call) => `${call.method} ${call.path}`);

  test('0.9.0 A: archive and delete ride the state verbs when the host mounts the plugin', async () => {
    const backend = createBackend(settingsFor(stateMock.url, { apiKey: DASH_BEARER }));
    await backend.archiveSession('sess-open', 'default');
    await backend.deleteSession('sess-open', 'default');
    const seen = httpPaths(stateMock);
    assert.ok(
      seen.includes('POST /api/plugins/personae-mobile-state/sessions/sess-open/archive'),
      `archive must reach the state verb, got ${seen.join(' | ')}`,
    );
    assert.ok(seen.includes('POST /api/plugins/personae-mobile-state/sessions/sess-open/delete'));
    // …and it is the SAME state the core routes touch: one behaviour, two doors.
    assert.equal(stateMock.sessions.find((row: { id: string }) => row.id === 'sess-open'), undefined);
    backend.dispose();
  });

  test('0.9.0 A: a PINNED session is refused with a machine-readable code, never silently archived', async () => {
    const backend = createBackend(settingsFor(stateMock.url, { apiKey: DASH_BEARER }));
    await expectApiError(
      () => backend.archiveSession('sess-pin', 'default'),
      (error) => {
        assert.equal(error.status, 409);
        assert.equal(error.code, 'pinned', 'the reason must be a code, not a sentence to string-match');
        assert.match(error.message, /pinned/i);
      },
    );
    assert.equal(
      stateMock.sessions.find((row: { id: string; archived?: boolean }) => row.id === 'sess-pin')?.archived,
      false,
      'it stays un-archived',
    );
    backend.dispose();
  });

  test('0.9.0 A: without the plugin the same verbs FALL BACK to the dashboard verbs', async () => {
    const older = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      statePlugin: false,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-fb', { title: 'Sem plugin', profile: 'default' })],
    });
    await older.listen();
    const backend = createBackend(settingsFor(older.url, { apiKey: DASH_BEARER }));
    await backend.archiveSession('sess-fb', 'default');
    await backend.deleteSession('sess-fb', 'default');
    const seen = httpPaths(older);
    assert.ok(seen.includes('PATCH /api/sessions/sess-fb'), `the dashboard verb must be used, got ${seen.join(' | ')}`);
    assert.ok(seen.includes('DELETE /api/sessions/sess-fb'));
    assert.equal(older.sessions.length, 0, 'the fallback really deleted it');
    backend.dispose();
    await older.close();
  });

  test('0.9.0 A: the legacy surface ATTEMPTS the verb and reports it; the 501 stub is gone', async () => {
    const legacyCalls = gateway.calls.length;
    const backend = createBackend(settingsFor(gateway.url, { surface: 'gateway' }));
    await expectApiError(
      () => backend.archiveSession('sess-x', ''),
      (error) => {
        assert.equal(error.status, 501);
        assert.match(error.message, /arquivar não é suportado|archiving is not supported/);
      },
    );
    const attempted = gateway.calls.slice(legacyCalls).map((call) => `${call.method} ${call.path}`);
    assert.ok(
      attempted.some((entry) => entry.startsWith('POST /api/plugins/personae-mobile-state/sessions/sess-x/archive')),
      `the verb must be ATTEMPTED before it is refused, got ${attempted.join(' | ')}`,
    );
    assert.ok(!/503|501/.test(attempted.join(' ')), 'and no route answers 501 on the server side');
    backend.dispose();
  });

  test('0.9.0 A: the portable-preference document round-trips; a device-local key is refused', async () => {
    const backend = createBackend(settingsFor(stateMock.url, { apiKey: DASH_BEARER }));
    const empty = await backend.preferences();
    assert.ok(empty && empty.revision === 0 && Object.keys(empty.preferences).length === 0, 'missing plugin → null');
    const first = await backend.putPreferences({ preferences: { notifications: { enabled: true } } });
    assert.equal((first?.preferences as Record<string, { enabled: boolean }>).notifications.enabled, true);
    const second = await backend.putPreferences({
      revision: first?.revision,
      preferences: { 'session-types': { sessions: true, cron: false, webhook: false, oneshot: false } },
    });
    const merged = second?.preferences as Record<string, unknown>;
    assert.ok(merged.notifications && merged['session-types'], 'two devices editing different keys both survive');
    await expectApiError(
      () => backend.putPreferences({ preferences: { 'api-key': 'never' } }),
      (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.code, 'bad_request');
        assert.match(error.message, /device-local/, 'the refusal\'s sentence must reach the user');
      },
    );
    // …and an absent plugin is an answer, not a throw
    const bare = createBackend(settingsFor(`http://127.0.0.1:1`, { apiKey: DASH_BEARER }));
    assert.equal(await bare.preferences().catch(() => 'threw'), null);
    bare.dispose();
    backend.dispose();
  });

  test('0.9.0 A: the state surface has exactly ONE prefix, written in exactly one file', () => {
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...walk(full));
        else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
      }
      return out;
    };
    const hits = walk(join(process.cwd(), 'src')).filter((file) =>
      readFileSync(file, 'utf8').includes("'/api/plugins/personae-mobile-state'"),
    );
    assert.deepEqual(
      hits.map((file) => file.split('/src/')[1]),
      ['api/client.ts'],
      'the prefix is a constant, not a string copied into every call site',
    );
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.9.1 — the settings page: the user's four corrections (2026-10-13)
  // ════════════════════════════════════════════════════════════════════════════════════════
  /** `app/settings.tsx`, for the checks that are about what the screen derives. There is no renderer. */
  const settingsSource = () => readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8');
  /**
   * The same source with comments removed: block comments (JSDoc and JSX comment braces) and
   * whole-line `//` comments. A comment that names a DELETED identifier is documentation, not a shadow
   * copy of it; this repo's own convention (0.8.0 D's classifier test strips comments for exactly this
   * reason). Absence is asserted against the code, presence against the raw source.
   */
  const codeOnly = (src: string) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
  const settingsCode = () => codeOnly(settingsSource());

  test('0.9.1 S1: every index row is geometrically identical — the Notifications indent cannot come back', () => {
    // The plan owns a row's style modifiers, and it offers NONE — for any row, sibling or not.
    const rows = settingsRows();
    assert.ok(rows.length >= 3, 'the index still has its rows');
    for (const row of rows) {
      assert.deepEqual(pageRowStyleKeys(row), [], `${row.id} must contribute no style modifier`);
      assert.ok(rowIsGeometricallyPlain(row), `${row.id} must be laid out like its neighbours`);
    }
    // …and the row that WAS indented is still the sibling row, so the loop above is not vacuous:
    // the adjacency the user described is still stated and still asserted, it is simply not a modifier.
    assert.equal(siblingBelow('notifications'), 'agent', 'the adjacency survives the indent');
    assert.equal(rows.filter((row) => row.sibling).length, 1, 'exactly one row carries the flag — the one 0.9.0 indented');
    // The guard can fail, so "plain" is a claim and not a tautology.
    assert.equal(keysAreGeometricallyPlain(['pageRowSibling']), false, 'the 0.9.0 indent is recognised as an offset');
    assert.equal(keysAreGeometricallyPlain(['marginLeft']), false);
    assert.equal(keysAreGeometricallyPlain(['marginTop']), false);
    assert.equal(keysAreGeometricallyPlain(['paddingLeft']), false);
    assert.equal(keysAreGeometricallyPlain(['backgroundColor']), true, 'a non-positional modifier is fine');
    assert.equal(keysAreGeometricallyPlain([]), true);
    // The screen APPLIES what the plan returns and computes no geometry of its own…
    const src = settingsSource();
    const code = settingsCode();
    assert.match(src, /\[styles\.pageRow, \.\.\.rowModifiers\(row\), pressed && styles\.pressed\]/);
    assert.match(src, /pageRowStyleKeys\(row\)/, 'the modifiers come from the plan, not from the row here');
    // …and the 0.9.0 indent is deleted, style and all — not merely unapplied. Absence is asserted on
    // the CODE; the comment that records WHY it went names the removed identifiers, which is
    // documentation in this repo's convention (`codeOnly`).
    assert.ok(!/pageRowSibling/.test(code), 'the style and every code reference to it are gone, not shadowed');
    assert.ok(!/marginLeft: space\.lg/.test(code), 'the 0.9.0 indent literal is gone from the stylesheet');
    assert.ok(!/siblingBelow/.test(code), 'the screen can no longer ask which row is a sibling, so it cannot indent one');
    assert.ok(/pageRowSibling/.test(src), 'and the reason it went is written down where the style lived');
  });

  test('0.9.1 S2: ONE back control in the header — it walks the plan, never straight to the index', () => {
    // (b) the parent map, as data
    assert.deepEqual(
      SETTINGS_PAGE_PARENT,
      { index: null, agent: 'index', notifications: 'index', gateway: 'index', advanced: 'gateway', messages: 'index' },
      'where back goes from every page, in one place',
    );
    assert.equal(parentPage('advanced'), 'gateway', 'Advanced is reached from Gateway Settings');
    assert.equal(parentPage('gateway'), 'index');
    assert.equal(parentPage('agent'), 'index');
    assert.equal(parentPage('notifications'), 'index');
    assert.equal(parentPage('index'), null, 'null IS "leave Settings" — the roster is behind the route');
    // (c) a sub-page lands on its PARENT, and Advanced specifically does NOT land on the index
    assert.deepEqual(backFrom('advanced'), { kind: 'page', page: 'gateway' });
    assert.notDeepEqual(backFrom('advanced'), { kind: 'page', page: 'index' });
    for (const id of ['agent', 'notifications', 'gateway', 'messages'] as const) {
      assert.deepEqual(backFrom(id), { kind: 'page', page: 'index' });
    }
    // (d) the index back still leaves for the roster — unchanged behaviour, now stated as data
    assert.deepEqual(backFrom('index'), { kind: 'leave' });
    // the top bar says where you are
    assert.equal(pageTitle('index'), t.settings.pagesTitle);
    assert.equal(pageTitle('agent'), t.settings.pages.agentTitle);
    assert.equal(pageTitle('notifications'), t.settings.pages.notificationsTitle);
    assert.equal(pageTitle('gateway'), t.settings.pages.gatewayTitle);
    assert.equal(pageTitle('advanced'), t.settings.pages.advancedTitle);
    // (a) a sub-page's BODY renders no back control: ONE glyph in the whole screen, and it is the
    // header's — inside the options object the screen hands to Stack.Screen. Absence is asserted
    // against the CODE, so the comment that records what was deleted is not mistaken for it.
    const src = settingsSource();
    const code = settingsCode();
    assert.ok(!/backRow/.test(code), 'the in-body back row is deleted');
    assert.ok(!/pageBack/.test(code), 'and so are its styles');
    assert.ok(!/setPage\('index'\)/.test(code), 'nothing in the body jumps straight to the index any more');
    assert.equal((code.match(/chevron-back/g) ?? []).length, 1, 'exactly ONE back glyph exists in this screen');
    const atHeaderLeft = code.indexOf('headerLeft:');
    assert.ok(atHeaderLeft > 0, 'the screen drives the header itself, so the arrow and the plan cannot disagree');
    assert.ok(code.indexOf('chevron-back') > atHeaderLeft, 'and the only back glyph is inside that headerLeft');
    assert.match(code, /accessibilityLabel=\{t\.common\.back\}/, 'the label is a table string, not a literal');
    // BOTH affordances read the SAME plan function — that is what makes them agree
    assert.match(code, /backFrom\(page\)/, 'the header arrow');
    assert.match(code, /BackHandler\.addEventListener\('hardwareBackPress'/, 'and Android hardware back');
    const hardware = code.slice(code.indexOf('BackHandler.addEventListener'));
    assert.match(hardware, /goBack\(\)/, 'which calls the same function, rather than a second policy');
    assert.match(hardware, /return true/, 'and consumes the press while a sub-page is on screen');
    assert.match(code, /router\.canGoBack\(\)/, 'the index leaves for the roster, with a fallback for a bare deep link');
    // and the deletion is documented where it happened, so the next reader knows why the body is bare
    assert.match(src, /backRow/);
  });

  test('0.9.1 S3: Advanced moved INSIDE Gateway Settings — it did not vanish', () => {
    // the index no longer offers it…
    assert.ok(!settingsRows().some((row) => row.id === 'advanced'), 'no Advanced row on the index');
    assert.ok(!visiblePageIds().includes('advanced'));
    assert.deepEqual(settingsRows().map((row) => row.id), ['agent', 'notifications', 'gateway', 'messages']);
    // …and Gateway Settings has exactly ONE row, which opens exactly the advanced page
    const gatewayRows = subPageRows('gateway');
    assert.equal(gatewayRows.length, 1, 'exactly one row inside Gateway Settings');
    assert.equal(gatewayRows[0].id, 'advanced');
    assert.equal(gatewayRows[0].title, 'advancedTitle');
    assert.equal(gatewayRows[0].help, 'advancedHelp');
    assert.ok(!gatewayRows[0].sibling, 'it is a plain row, not an indented one (S1)');
    assert.deepEqual(pageRowStyleKeys(gatewayRows[0]), [], 'and it is laid out like every other row');
    // every other page draws none
    for (const id of ['agent', 'notifications', 'advanced', 'index'] as const) {
      assert.deepEqual(subPageRows(id), [], `${id} draws no sub-rows`);
    }
    // the single back arrow returns HERE, not to the index (S2's map)
    assert.equal(parentPage('advanced'), 'gateway');
    assert.deepEqual(backFrom('advanced'), { kind: 'page', page: 'gateway' });
    // the row is reachable from the plan, wherever it is drawn
    assert.equal(findPageRow('advanced')?.id, 'advanced', 'the advanced page still has a row that describes it');
    assert.equal(pageTitle('advanced'), t.settings.pages.advancedTitle);
    // its scope is unchanged: the address, the key and this device's routes never sync
    assert.equal(gatewayRows[0].scope, 'device-local', 'the moved row carries the same scope chip');
    assert.equal(scopeOfRow('advanced'), 'device-local', 'and the page still resolves to device-local');
    // THE PROOF IT WAS A MOVE: the screen draws the sub-page row with the SAME shape as an index row —
    // same style token, same three parts (label, help, chevron), no new component and no new style.
    const code = settingsCode();
    assert.match(code, /\{subPageRows\('gateway'\)\.map\(\(row\) => \(/);
    assert.match(code, /\[styles\.pageRow, \.\.\.rowModifiers\(row\), pressed && styles\.pressed\]/, 'the same row style');
    assert.match(code, /setPage\(row\.id\)/, 'and it opens the page the plan names');
    assert.ok(!/style=\{styles\.advancedRow\}|\{styles\.subPageRow\}/.test(code), 'no new style was invented for it');
    // the gateway row's own help sentence now says Advanced is inside it (EN; the PT table is untouched)
    assert.match(stringsFor('en').settings.pages.gatewayHelp, /Advanced lives inside this page/);
    // and the advanced page's own content is untouched — 0.7.0's disclosure is still there, still closed
    assert.ok(code.includes("{page === 'advanced' ? ("), 'the advanced page still exists and still renders');
    assert.equal(ADVANCED_OPEN_BY_DEFAULT, false);
    assert.deepEqual(advancedFieldIds(), [
      'surface', 'baseUrl', 'apiKey', 'profiles', 'model', 'routes',
      'tailscalePackage', 'deadlines', 'openOnFailure', 'diagnostics', 'testConnection', 'log',
    ], 'the advanced contents are exactly what 0.9.0 shipped');
  });

  test('0.9.1 S4.1: the Agent Preferences page offers no control that changes the language — English, always', () => {
    // The control is GONE from the screen, field and labels included.
    const src = settingsSource();
    const code = settingsCode();
    assert.ok(!/t\.settings\.language/.test(code), 'the field label, help and both option labels are unreachable');
    assert.ok(!/setForm\(\(prev\) => \(\{ \.\.\.prev, language/.test(code), 'nothing stages a language');
    assert.ok(!/update\(\{ language/.test(code), 'and nothing saves one');
    // …and nothing anywhere in the app can move the table off English. `setLanguage` still exists (the
    // suite uses it, and the PT table stays), but no PRODUCTION module calls it any more.
    const callers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.tsx?$/.test(entry.name)) continue;
        if (full.endsWith(join('src', 'i18n.ts'))) continue;
        if (codeOnly(readFileSync(full, 'utf8')).includes('setLanguage(')) callers.push(full.slice(process.cwd().length + 1));
      }
    };
    walk(join(process.cwd(), 'src'));
    walk(join(process.cwd(), 'app'));
    assert.deepEqual(callers, [], 'no production module can change the language');
    // the plan stops claiming it, too
    assert.equal(scopeOfSetting('language'), 'unknown');
    assert.ok(!visibleFieldIds(true).includes('language' as never), 'not in the field plan either');
    assert.equal('language' in DEFAULT_SETTINGS, false, 'not in the settings object either');
    assert.equal(DEFAULT_LANGUAGE, 'en', 'and the table\'s own default is English');
  });

  test('0.9.1 S4.1: a stored {language: "pt"} still renders English', async () => {
    // The app boots in English; the blob below is the one an older build leaves behind.
    await inLanguage('en', async () => {
      assert.equal(t.settings.title, 'Settings');
      __resetStoreProbe();
      const { storeSet } = await import('../src/storage');
      await storeSet('personae.settings.v1', JSON.stringify({ baseUrl: '', language: 'pt' }));
      const loaded = await loadSettings();
      assert.equal('language' in (loaded as unknown as Record<string, unknown>), false, 'the stored value is not even carried');
      assert.equal(getLanguage(), 'en', 'and it did not switch anything');
      assert.equal(t.settings.title, 'Settings', 'the app still speaks English');
      assert.equal(stringsFor(getLanguage()).settings.pages.agentTitle, 'Agent Preferences');
      __resetStoreProbe();
    });
  });

  test('0.9.1 S4.2: "Display session types" — four checkboxes, one per kind, each filtering on its own', () => {
    // THE LABEL SAYS WHAT IT IS. the user asked for the rename in his own words; the help sentence has to
    // say "this is what the list shows", because a checkbox that reads like a capability would be a lie.
    assert.equal(stringsFor('en').settings.sessionTypes, 'Display session types');
    assert.match(stringsFor('en').settings.sessionTypesHelp, /shows/i, 'the help says it is a display filter');
    assert.match(stringsFor('en').settings.sessionTypesHelp, /nothing is turned off/i);
    // HIS NOUNS, the four in his order, each with its own help sentence.
    assert.deepEqual([...SESSION_TYPE_ORDER], ['sessions', 'cron', 'webhook', 'oneshot']);
    assert.equal(stringsFor('en').settings.typeSessions, 'Sessions');
    assert.equal(stringsFor('en').settings.typeCron, 'Cron');
    assert.equal(stringsFor('en').settings.typeWebhook, 'Webhooks');
    assert.equal(stringsFor('en').settings.typeOneshot, 'One-shots');
    for (const help of ['typeSessionsHelp', 'typeCronHelp', 'typeWebhookHelp', 'typeOneshotHelp'] as const) {
      assert.ok(stringsFor('en').settings[help].trim().length > 12, `${help} is a sentence`);
    }
    // four ROWS, in that order, and the screen draws them from the classifier's own ids
    assert.deepEqual(sessionTypeChoices(DEFAULT_SESSION_TYPES).map((choice) => choice.id), ['sessions', 'cron', 'webhook', 'oneshot']);
    const code = settingsCode();
    assert.match(code, /sessionTypeChoices\(form\.sessionTypes\)\.map/, 'the rows come from the plan, not a literal list');
    assert.match(code, /const TYPE_LABELS: Record<SessionType, \{ label: string; help: string \}>/, 'one label+help per bucket, keyed by the classifier');
    for (const key of ['typeCron', 'typeWebhook', 'typeOneshot'] as const) {
      assert.match(code, new RegExp(`t\\.settings\\.${key}`), `${key} is read from the table`);
    }

    // EACH BOX FILTERS INDEPENDENTLY — the four cases, against one fixed day of work.
    const contacts = [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }];
    const day = [
      { id: 'chat', profile: 'cora', source: 'desktop', preview: 'uma conversa', last_active: 1_700_000_500 },
      { id: 'cron-run', profile: 'cora', source: 'cron', title: 'Daily digest', last_active: 1_700_000_400 },
      { id: 'hook-run', profile: 'cora', source: 'webhook', title: 'GitHub hook', last_active: 1_700_000_300 },
      { id: 'once-run', profile: 'cora', source: 'oneshot', title: 'One-off', last_active: 1_700_000_200 },
    ];
    const show = (types: typeof DEFAULT_SESSION_TYPES) => {
      const model = buildRoster({ contacts, sessions: day as never[], expanded: ['cora'], sessionTypes: types, now: 1_700_000_000_000 });
      return { conversations: model.rows[0].sessions.map((hit) => hit.sessionId), runs: model.rows[0].automatic.map((hit) => hit.sessionId), hidden: model.automaticHidden };
    };
    // conversations alone (the default)
    assert.deepEqual(show(DEFAULT_SESSION_TYPES), { conversations: ['chat'], runs: [], hidden: 3 });
    // …then one run kind at a time, with conversations off, so each box is proved on its own
    assert.deepEqual(show({ sessions: false, cron: true, webhook: false, oneshot: false }), { conversations: [], runs: ['cron-run'], hidden: 2 });
    assert.deepEqual(show({ sessions: false, cron: false, webhook: true, oneshot: false }), { conversations: [], runs: ['hook-run'], hidden: 2 });
    assert.deepEqual(show({ sessions: false, cron: false, webhook: false, oneshot: true }), { conversations: [], runs: ['once-run'], hidden: 2 });
    // and in combination
    assert.deepEqual(show({ sessions: true, cron: true, webhook: false, oneshot: true }), { conversations: ['chat'], runs: ['cron-run', 'once-run'], hidden: 1 });

    // ALL FOUR OFF is still a legal state that names itself, and the copy still says what to do.
    const nothing = { sessions: false, cron: false, webhook: false, oneshot: false };
    assert.equal(anySessionType(nothing), false);
    const empty = buildRoster({ contacts, sessions: day as never[], expanded: ['cora'], sessionTypes: nothing, now: 1_700_000_000_000 });
    assert.deepEqual(empty.rows[0].sessions, []);
    assert.deepEqual(empty.rows[0].automatic, []);
    assert.equal(stringsFor('en').settings.typeNoneWarning.length > 20, true, 'the empty state explains itself');
    assert.match(readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8'), /anySessionType\(form\.sessionTypes\) \? null : <Text style=\{styles\.warning\}>/);
  });

  test('0.9.1 S4.2: a legacy two-boolean blob loads as the three run types it meant', () => {
    // THE MIGRATION. 0.8.0 wrote `{sessions, automatic}`, and `automatic` bundled cron, webhooks AND
    // one-shots. A desktop still writing that shape must not silently switch the phone's runs off.
    assert.deepEqual(normalizeSessionTypes({ sessions: true, automatic: true }), { sessions: true, cron: true, webhook: true, oneshot: true });
    assert.deepEqual(normalizeSessionTypes({ sessions: false, automatic: true }), { sessions: false, cron: true, webhook: true, oneshot: true });
    assert.deepEqual(normalizeSessionTypes({ sessions: true, automatic: false }), { sessions: true, cron: false, webhook: false, oneshot: false }, 'the legacy zero means all three off');
    // an ABSENT legacy key is the same as the legacy false — a 0.7.0 blob has neither shape
    assert.deepEqual(normalizeSessionTypes({ sessions: true }), { sessions: true, cron: false, webhook: false, oneshot: false });
    assert.deepEqual(normalizeSessionTypes(null), DEFAULT_SESSION_TYPES);
    assert.deepEqual(normalizeSessionTypes('junk'), DEFAULT_SESSION_TYPES);
    assert.deepEqual(normalizeSessionTypes({}), DEFAULT_SESSION_TYPES);
    // …and the legacy key is READ in exactly one function. Everything that can receive the old shape
    // routes through it: both the local blob and the server document call `normalizeSessionTypes`, and
    // neither of them touches the legacy key itself.
    for (const file of ['settingsStore.ts', 'sync/preferences.ts']) {
      const source = codeOnly(readFileSync(join(process.cwd(), 'src', file), 'utf8'));
      assert.ok(!/\.automatic\b|automatic\s*:|\[['"]automatic['"]\]/.test(source), `${file} must not read the legacy key`);
      assert.match(source, /normalizeSessionTypes\(/, `${file} routes the stored shape through the one migration`);
    }
    // …and inside that module it is read nowhere but in the migration, so a second reader cannot appear
    // quietly beside it.
    const settingsSrc = readFileSync(join(process.cwd(), 'src', 'settings.ts'), 'utf8');
    const migration = settingsSrc.slice(
      settingsSrc.indexOf('export function normalizeSessionTypes'),
      settingsSrc.indexOf('export function normalizeNotify'),
    );
    assert.match(migration, /row\.automatic/, 'the migration IS where the legacy key is read');
    assert.ok(!/\.automatic\b/.test(settingsSrc.replace(migration, '')), 'and nowhere else in the module');
    // A half-migrated blob: an explicit new key wins for THAT bucket, and the legacy value covers the rest.
    assert.deepEqual(
      normalizeSessionTypes({ sessions: true, cron: false, automatic: true }),
      { sessions: true, cron: false, webhook: true, oneshot: true },
      'an explicit new key beats the legacy bundle, per field',
    );
  });

  test('0.9.1 S4.2: the portable round-trip carries four booleans (and no server change was needed)', async () => {
    const four = { sessions: true, cron: true, webhook: false, oneshot: true };
    // what the phone PUTs is the four-key object, unchanged
    const payload = readPortable(
      { sessionTypes: four, notifications: DEFAULT_NOTIFY },
      { sections: [], members: {}, collapsed: [], sort: { all: 'activity' } } as never,
    );
    assert.deepEqual(payload['session-types'], four, 'the payload carries all four keys');
    assert.deepEqual(Object.keys(payload['session-types'] as object).sort(), ['cron', 'oneshot', 'sessions', 'webhook']);
    // …through the document, over HTTP, and back
    const backend = createBackend(settingsFor(stateMock.url, { apiKey: DASH_BEARER }));
    const current = await backend.preferences();
    const put = await backend.putPreferences(patchFor('session-types', payload['session-types'], current?.revision ?? 0));
    assert.deepEqual((put?.preferences as Record<string, unknown>)['session-types'], four, 'four booleans survive the document');
    const readBack = await backend.preferences();
    assert.deepEqual((readBack?.preferences as Record<string, unknown>)['session-types'], four, 'and they are still four on the next read');
    // the APP is the only migrator: the document hands a legacy value straight back, untouched, and
    // `normalizeSessionTypes` is what turns it into the three run types.
    const legacyPut = await backend.putPreferences(patchFor('session-types', { sessions: true, automatic: true }, readBack?.revision ?? 0));
    assert.deepEqual((legacyPut?.preferences as Record<string, unknown>)['session-types'], { sessions: true, automatic: true }, 'the document does not rewrite the old shape');
    assert.deepEqual(
      normalizeSessionTypes((legacyPut?.preferences as Record<string, unknown>)['session-types']),
      { sessions: true, cron: true, webhook: true, oneshot: true },
      'the app reads it as the three run types it meant — all three, not the one it happened to name',
    );
    // no new portable key was needed, so the server's own list is untouched
    assert.deepEqual([...PORTABLE_KEYS], ['session-types', 'notifications', 'display-order']);
    const plugin = readFileSync(join(process.cwd(), 'server/personae-mobile-state/dashboard/preferences.py'), 'utf8');
    assert.match(plugin, /PORTABLE_KEYS: frozenset\[str\] = frozenset\(\{\s*"session-types",/);
    backend.dispose();
  });

  test('0.9.1 S4.2: the list and the checkpoint watcher still consult ONE classifier', () => {
    // (a) the four-way split is DERIVED from the run table, so it cannot drift from "is this a run"
    assert.deepEqual([...NON_CONVERSATION_SOURCES].sort(), Object.keys(RUN_SOURCES).sort());
    assert.deepEqual(Object.keys(RUN_SOURCES).sort(), ['cron', 'cron_output', 'oneshot', 'webhook']);
    for (const [source, bucket] of Object.entries(RUN_SOURCES)) {
      assert.notEqual(bucket, 'sessions', `${source} is a run, not a conversation`);
      assert.equal(isAutomatic({ source } as never), true);
      assert.equal(sessionTypeOf({ source } as never), bucket);
      assert.equal(sessionVisible({ source } as never, { sessions: true, cron: true, webhook: true, oneshot: true }), true);
    }
    // an unknown source stays a conversation in BOTH answers
    assert.equal(isAutomatic({ source: 'brand-new' } as never), false);
    assert.equal(sessionTypeOf({ source: 'brand-new' } as never), 'sessions');
    // (b) exactly one module carries the classification
    const readers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.tsx?$/.test(entry.name)) continue;
        const code = codeOnly(readFileSync(full, 'utf8'));
        if (code.includes('RUN_SOURCES') || code.includes('NON_CONVERSATION_SOURCES')) readers.push(full.slice(process.cwd().length + 1));
      }
    };
    walk(join(process.cwd(), 'src'));
    assert.deepEqual(readers, ['src/logic/rosterFeed.ts'], 'exactly one module classifies a session');
    // (c) the watcher ASKS the classifier, it does not re-implement it
    const checkpoints = readFileSync(join(process.cwd(), 'src', 'logic', 'checkpoints.ts'), 'utf8');
    assert.match(checkpoints, /import \{ sessionVisible \} from '\.\/rosterFeed'/, 'one import, one classifier');
    assert.match(checkpoints, /sessionVisible\(/);
    assert.ok(!/RUN_SOURCES|sessionTypeOf|isAutomatic|webhook/.test(codeOnly(checkpoints)), 'and no second rule');
    // (d) BEHAVIOUR: the phone can never hide a run and then announce it. ONE setting object, both
    //     features, and they agree about which run is hidden.
    const before = snapshotOf([
      snapshotRow('cron-run', { source: 'cron', is_active: true, last_active: 1_700_000_000 }),
      snapshotRow('once-run', { source: 'oneshot', is_active: true, last_active: 1_700_000_000 }),
    ]);
    const after = snapshotOf([
      snapshotRow('cron-run', { source: 'cron', is_active: false, last_active: 1_700_000_900 }),
      snapshotRow('once-run', { source: 'oneshot', is_active: false, last_active: 1_700_000_900 }),
    ]);
    const capability = surfaceCapability([snapshotRow('a', { is_active: true })]);
    const cronHidden = { sessions: true, cron: false, webhook: false, oneshot: true };
    assert.deepEqual(
      detectCheckpoints({ previous: before, current: after, kinds: { waiting: true, finished: true }, types: cronHidden, capability }).map((event) => event.sessionId),
      ['once-run'],
      'the hidden cron run is silent, and only it',
    );
    const list = buildRoster({
      contacts: [{ name: 'cora', label: 'Cora', isDefault: false, hasAvatar: null }],
      sessions: [
        { id: 'cron-run', profile: 'cora', source: 'cron', title: 'Daily digest', last_active: 2 },
        { id: 'once-run', profile: 'cora', source: 'oneshot', title: 'One-off', last_active: 2 },
      ] as never[],
      expanded: ['cora'],
      sessionTypes: cronHidden,
      now: 1_700_000_000_000,
    });
    assert.deepEqual(list.rows[0].automatic.map((hit) => hit.sessionId), ['once-run'], 'the SAME object hides that run from the list too');
    assert.equal(list.automaticSeen, 2);
    assert.equal(list.automaticHidden, 1, 'and the list says one run is hidden');
  });


  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.10.0 — Gateway Settings and the connection wizard (the user, 2026-10-13)
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.10.0 S0: the dropdown lists the routes — each route IS a connection', async () => {
    // The suite's own language is PT, but the APP speaks English (0.9.1 S4.1) and these two nouns are
    // EN-only (§1.4): the words the dropdown draws are the English ones, so that is the frame.
    await inLanguage('en', () => {
    const two = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'http://10.0.0.15:9119',
      routes: [
        { role: 'tailscale', priority: 1, url: 'http://100.64.0.2:9119', insecure: true },
        { role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true },
      ],
    } as Settings;
    const rows = connectionRows(two);
    // (a) the row set is EXACTLY orderRoutes(effectiveRoutes(settings)) — no second entity, no
    //     re-sorting, no filtering. The dropdown draws the routes the engine already uses.
    assert.deepEqual(rows.map((row) => row.route), orderRoutes(effectiveRoutes(two)), 'the rows ARE the routes');
    assert.deepEqual(rows.map((row) => row.url), ['http://10.0.0.15:9119', 'http://100.64.0.2:9119'], 'in priority order');
    assert.deepEqual(rows.map((row) => row.index), [0, 1]);
    // (b) the two styled roles get the user words for the two kinds of connection
    assert.equal(connectionKind('lan'), 'Local');
    assert.equal(connectionKind('tailscale'), 'Remote');
    assert.deepEqual(rows.map((row) => row.kind), ['Local', 'Remote']);
    // …and every other role keeps its OWN name: the open-string rule is not narrowed here
    assert.equal(connectionKind('public'), roleLabel('public'));
    assert.equal(connectionKind('wireguard'), roleLabel('wireguard'), 'a role this build has never heard of still renders');
    assert.equal(
      connectionLabel({ role: 'wireguard', priority: 0, url: 'http://10.1.2.3:9119', insecure: false }),
      roleLabel('wireguard'),
      'a nameless route shows its role',
    );
    assert.equal(
      connectionLabel({ role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: false, label: 'Home' }),
      'Home',
      'a renamed route (S5) shows the name the user gave it',
    );
    // (c) a legacy install: a stored `baseUrl` and no `routes` → exactly ONE row
    const legacy = { ...DEFAULT_SETTINGS, baseUrl: 'http://10.0.0.15:9119', routes: [] } as Settings;
    const legacyRows = connectionRows(legacy);
    assert.equal(legacyRows.length, 1);
    assert.equal(legacyRows[0].url, 'http://10.0.0.15:9119');
    assert.equal(legacyRows[0].kind, 'Local');
      assert.equal(connectionRows({ ...DEFAULT_SETTINGS, baseUrl: '', routes: [] } as Settings).length, 0, 'nothing configured is zero rows, not a fabricated one');
    });
  });


  test('0.10.1 S6: the gateway page is a plan — status on top, connections below, pills, wizard, Advanced last', async () => {
    await inLanguage('en', () => {
      // (a) the ORDER, top to bottom. This assertion SUPERSEDES 0.10.0 S1's: the user's later instruction
      // ("Put \"Connection status\" section on top, \"Connections\" below, \"Local\" and \"Remote\" pills
      // underneath for prioritization", 2026-10-13) is the later word, and the 0.10.0 shape — which
      // read his numbered §4 list as the order and drew the dropdown first — now contradicts it. The
      // test's NAME changed with the assertion, so the supersession is legible in the diff instead of
      // looking like a weakened invariant. Everything else in this test is unchanged.
      assert.deepEqual(gatewaySectionIds(), ['status', 'connections', 'pills', 'wizard', 'link', 'advanced']);
      const at = (id: string) => (gatewaySectionIds() as string[]).indexOf(id);
      assert.ok(at('status') < at('connections'), 'the status panel is first');
      assert.ok(at('connections') < at('pills'), 'the connections list sits between status and the pills');
      assert.ok(at('pills') < at('wizard'), 'the pills sit above the wizard button');
      assert.ok(at('wizard') < at('advanced'), 'the wizard button sits above Advanced');
      assert.equal(gatewaySectionIds()[gatewaySectionIds().length - 1], 'advanced', 'Advanced is LAST (his §4)');
      for (const section of gatewaySections()) {
        if (section.id === 'link' || section.id === 'advanced') {
          assert.equal(section.titleKey, null, `${section.id} keeps the copy it already had`);
          continue;
        }
        assert.ok(section.titleKey && t.settings[section.titleKey].trim(), `${section.id} has a heading`);
        assert.ok(section.helpKey && t.settings[section.helpKey].trim(), `${section.id} explains itself`);
      }

      // (b) the status fields answer the SELECTED row — never the one the engine is using.
      const active = { role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true };
      const selected = { role: 'tailscale', priority: 1, url: 'http://100.64.0.2:9119', insecure: true };
      const fields = statusFields({
        route: selected,
        surface: 'dashboard',
        server: { version: '0.21.5', gatewayState: 'ready' },
        device: { label: 'Pixel', lastSeenMs: 1_700_000_000_000 },
        now: 1_700_000_120_000,
      });
      assert.deepEqual(fields.map((field) => field.id), [...STATUS_FIELD_IDS], 'every field, in order');
      const byId = Object.fromEntries(fields.map((field) => [field.id, field.value]));
      assert.equal(byId.origin, selected.url);
      assert.notEqual(byId.origin, active.url, 'the panel is about the row the user picked');
      assert.equal(byId.role, 'Remote');
      assert.equal(byId.security, transportSecurityNote(selected), 'the transport sentence travels with the row');
      assert.equal(byId.surface, surfaceLabel('dashboard'));
      assert.equal(byId.server, '0.21.5 · ready');
      assert.equal(byId.device, 'Pixel');
      assert.equal(byId.lastSeen, formatAge(1_700_000_000_000, 1_700_000_120_000));
      // nothing selected, nothing known: the panel SAYS so rather than inventing a value
      const empty = Object.fromEntries(
        statusFields({ route: null, surface: 'dashboard', server: null, device: { label: '', lastSeenMs: null } })
          .map((field) => [field.id, field.value]),
      );
      assert.equal(empty.origin, t.settings.gwNone);
      assert.equal(empty.role, t.settings.gwNone);
      assert.equal(empty.server, t.settings.gwUnknown);
      assert.equal(empty.device, t.settings.gwNoDevice);
      assert.equal(empty.lastSeen, t.settings.gwNever);
      // a device that is paired but has never been seen on THIS route is not "seen just now"
      assert.equal(
        statusFields({ route: selected, surface: 'dashboard', server: null, device: { label: 'Pixel', lastSeenMs: null } })
          .find((field) => field.id === 'lastSeen')!.value,
        t.settings.gwNever,
      );

      // the /api/status read: the documented shape or null — never a fabricated version
      assert.equal(statusUrl('http://box.test:9119/'), 'http://box.test:9119/api/status');
      assert.deepEqual(parseGatewayStatus({ version: '0.21.5', gateway_state: 'ready' }), { version: '0.21.5', gatewayState: 'ready' });
      assert.deepEqual(parseGatewayStatus({ version: '0.21.5' }), { version: '0.21.5', gatewayState: '' }, 'a field the gateway does not send is empty, not invented');
      assert.equal(parseGatewayStatus({ gateway_state: 'ready' })?.gatewayState, 'ready');
      assert.equal(parseGatewayStatus({ ok: true, auth_required: true }), null, 'a health body is not a status body');
      assert.equal(parseGatewayStatus('nope'), null);
      assert.equal(parseGatewayStatus(null), null);

      // (c) the pills ARE preferredRouteRole, and a single-kind list draws none
      assert.deepEqual(pillOptions([active]), [], 'one kind is nothing to prefer');
      assert.deepEqual(pillOptions([]), []);
      const pills = pillOptions([active, selected]);
      assert.deepEqual(pills.map((pill) => pill.role), [null, 'lan', 'tailscale'], 'Automatic first, then each kind in the list');
      assert.deepEqual(pills.map((pill) => pill.label), [t.routes.preferredAuto, 'Local', 'Remote']);
      assert.deepEqual(pillOptions([active, { ...selected, role: 'lan' }]), [], 'two rows of the SAME kind are still one kind, so still nothing to prefer');

      // (d) the button OPENS the wizard in place — it is not a navigation away
      assert.equal(wizardButtonAction(), 'open-wizard');
    });
    // the screen is wired to the plan (no renderer on this host, so this half is source inspection)
    const code = settingsCode();
    assert.match(code, /gatewaySections\(\)/, 'the sections come from the plan');
    // 0.10.1 S6 — and the PLAN's order is the SCREEN's order: the status block precedes the
    // connections block in the file. Without this the two can drift apart silently, which is exactly
    // how the 0.10.0 order survived a whole review cycle. Read from the RAW source, not
    // `codeOnly`: the blocks are identified by their own header comments, and comments are stripped
    // from `settingsCode()` — which is the mistake that made this check fail on the first pass.
    {
      const raw = settingsSource();
      const statusAt = raw.indexOf('0.10.1 S6 (2026-10-13): CONNECTION STATUS FIRST');
      const connAt = raw.indexOf('0.10.1 S6: the CONNECTIONS dropdown comes SECOND');
      const pillsAt = raw.indexOf('0.10.0 S1.3: the pills');
      assert.ok(statusAt > 0 && connAt > 0 && pillsAt > 0, 'all three gateway sections are still in the file');
      assert.ok(statusAt < connAt, 'the status panel is drawn ABOVE the connections list');
      assert.ok(connAt < pillsAt, 'and the pills follow the connections list');
    }
    assert.match(code, /connectionRows\(/, 'the dropdown rows come from S0s reader');
    assert.match(code, /pillOptions\(/, 'the pills come from the plan');
    assert.match(code, /useState\(0\)/, 'the selection starts on the first row');
    assert.match(code, /route: selectedRoute/, 'the status panel is fed the SELECTED route');
    assert.match(code, /statusFields\(\{/, 'and rendered by the plans own fields');
    assert.match(code, /setWizardOpen\(true\)/, 'the wizard button is the wizard opener');
    assert.match(code, /wizardOpen \? \(/, 'and the wizard it opens is the shared component, in place');
    assert.ok(!/router\.push\('\/connect'\)/.test(code), 'never a navigation away');
  });


  test('0.10.0 S2: the status dots — one probe per row, in parallel, with no repeating timer', async () => {
    const lan = { role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true };
    const remote = { role: 'tailscale', priority: 1, url: 'http://100.64.0.2:9119', insecure: true };
    const routes = [lan, remote];

    // (a) ONE probe per row, and no more — the fan-out is the row count, keyed on the health route
    const seen: { url: string; timeoutMs: number }[] = [];
    await probeDots(routes, {
      timeoutMs: 1500,
      probe: async (url, timeoutMs) => {
        seen.push({ url, timeoutMs });
        return { status: 200 };
      },
    });
    assert.deepEqual(seen.map((entry) => entry.url), routes.map((route) => healthUrlFor(route.url)));
    assert.deepEqual(seen.map((entry) => entry.timeoutMs), [1500, 1500], 'the per-probe timeout IS probeTimeoutMs');
    assert.equal(healthUrlFor('http://10.0.0.15:9119/'), 'http://10.0.0.15:9119/api/health');

    // (b) IN PARALLEL: every probe is started before the first one finishes. A sequential loop would
    //     never release this barrier, and the race below turns that into a failure instead of a hang.
    let started = 0;
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const parallel = probeDots(routes, {
      timeoutMs: 1500,
      probe: async () => {
        started += 1;
        if (started === routes.length) release();
        await barrier;
        return { status: 200 };
      },
    });
    await Promise.race([
      parallel,
      new Promise((_, reject) => setTimeout(() => reject(new Error('the fan-out is SEQUENTIAL — a later probe never started')), 1000)),
    ]);
    assert.equal(started, routes.length, 'all probes were in flight together');

    // (c) the states: an answer is up, silence is down — and a NON-200 answer is still up, because the
    //     dot is about connectivity, not authorization
    const three = [
      { role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true },
      { role: 'tailscale', priority: 1, url: 'http://100.64.0.2:9119', insecure: true },
      { role: 'public', priority: 2, url: 'https://box.ts.example:10443', insecure: false },
    ];
    const answered = await probeDots(three, {
      timeoutMs: 1500,
      probe: async (url) => (url.includes('100.64.0.2') ? null : { status: url.includes('10.0.0.15') ? 200 : 401 }),
    });
    assert.deepEqual(answered.map((row) => row.state), ['up', 'down', 'up']);
    assert.deepEqual(answered.map((row) => row.status), [200, 0, 401]);
    assert.equal(answered[1].url, healthUrlFor(three[1].url), 'a row is keyed by its health URL');
    assert.deepEqual([...DOT_STATES], ['checking', 'up', 'down'], 'three states, and no fourth');

    // (d) IN FLIGHT IS `checking`, NOT `down` — the whole point of the third state
    assert.equal(dotStateOf([], 'http://10.0.0.15:9119'), 'checking', 'a row with no answer yet is not accused');
    const pending = initialDots(routes);
    assert.deepEqual(pending.map((row) => row.state), ['checking', 'checking']);
    assert.equal(dotStateOf(pending, 'http://100.64.0.2:9119'), 'checking');
    assert.equal(dotStateOf(answered, 'http://100.64.0.2:9119'), 'down', 'and once it answered, the answer counts');
    assert.equal(dotStateOf(answered, 'http://10.0.0.15:9119'), 'up');

    // the production probe: a timed GET whose every failure is "nothing answered"
    const okProbe = createDotProbe(async () => ({ status: 200, ok: true, json: async () => ({}) }) as unknown as Response);
    assert.deepEqual(await okProbe(healthUrlFor(lan.url), 1500), { status: 200 });
    const deadProbe = createDotProbe(async () => {
      throw new Error('ECONNREFUSED');
    });
    assert.equal(await deadProbe(healthUrlFor(lan.url), 1500), null);

    // (e) the SCREEN: it calls the fan-out with the user's timeout, and NOTHING anywhere schedules a
    //     repeating timer — the answers live for the life of the visit and a re-open re-probes.
    const code = settingsCode();
    assert.match(code, /probeDots\(/);
    assert.match(code, /timeoutMs: form\.probeTimeoutMs/);
    assert.match(code, /dotStateOf\(dots, /, 'the dot reads the fan-out result');
    assert.ok(!/setInterval/.test(code), 'no repeating timer in the screen');
    const dotsSource = readFileSync(join(process.cwd(), 'src', 'gateway', 'dots.ts'), 'utf8');
    assert.ok(!/setInterval|setTimeout\(.*probe/.test(dotsSource), 'no repeating timer in the module');
    assert.match(dotsSource, /Promise\.all/, 'and the fan-out is parallel by construction');
    assert.ok(!/connectThrough|poll/i.test(dotsSource.replace(/\/\*[\s\S]*?\*\//g, '')), 'the dots are not a polling engine');
  });


  // ────────────────────────────────────────────────────────────────────────────────────────────────
  // 0.10.0 S3 — the connection wizard. `src/connect/Wizard.tsx` and `app/index.tsx` cannot be rendered
  // on this host, so the parts the suite cannot execute are asserted as SOURCE facts (the repo's own
  // convention), and every decision the wizard makes is asserted through the pure modules it calls.
  // ────────────────────────────────────────────────────────────────────────────────────────────────
  const wizardSource = () => readFileSync(join(process.cwd(), 'src', 'connect', 'Wizard.tsx'), 'utf8');
  const wizardCode = () => codeOnly(wizardSource());
  const rosterSource = () => readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');

  test('0.10.0 S3: the wizard asks LAN or Remote, and either branch keeps the three 0.7.0 steps', async () => {
    await inLanguage('en', () => {
      // the 0.7.0 three are UNTOUCHED — the branch is drawn on top of them, never instead of them
      assert.deepEqual(wizardStepIds(), ['service', 'sign-in', 'check']);
      assert.deepEqual(wizardBranchIds(), ['lan', 'remote']);
      const branches = wizardBranches();
      assert.deepEqual(branches.map((branch) => branch.title), [t.settings.wizBranchLan, t.settings.wizBranchRemote]);
      assert.ok(branches.every((branch) => branch.help.trim().length > 0), 'each card says what the path is for');
      // STEP 1 is the question, and the three steps follow it
      const plan = wizardPlan();
      assert.equal(plan[0].id, WIZARD_BRANCH_STEP_ID, 'the LAN/Remote question is step 1');
      assert.equal(plan[0].title, t.settings.wizBranchTitle);
      assert.deepEqual(plan.slice(1).map((step) => step.id), ['service', 'sign-in', 'check']);
      assert.ok(plan.every((step) => step.inline), 'no step hides behind a navigation');
      // both branches reach the SAME three steps
      for (const branch of wizardBranchIds()) {
        assert.deepEqual(branchSteps(branch).map((step) => step.id), wizardStepIds(), `${branch} keeps the three steps`);
      }
      assert.ok(isInlineWizard());
    });
    // and the screen draws the cards from that list (source inspection: no renderer here)
    const code = wizardCode();
    assert.match(code, /wizardBranches\(\)/, 'the two cards come from the plan');
    assert.match(code, /step === 'kind'/, 'step 1 is drawn before the rest');
    assert.match(code, /branch === 'lan'/, 'and each branch has its own body');
  });

  test('0.10.0 S3: the LAN fields — IPv4 strict, a separate port, and a pasted address splits', () => {
    // The IPv4 field keeps digits and periods only…
    assert.equal(ipInput('10.0.0.15abc'), '10.0.0.15');
    assert.equal(ipInput('1.2.3.4:9119'), '1.2.3.49119');
    // …and the rule that decides is `octets()` — 4 parts, each <= 255 (stricter than "numbers and dots")
    assert.equal(isValidIpv4('10.0.0.15'), true);
    assert.equal(isValidIpv4('10.0.0'), false, 'a 3-part address is not an address');
    assert.equal(isValidIpv4('10.0.0.256'), false, '255 is the ceiling');
    assert.equal(isValidIpv4('10.0.0.'), false);
    assert.equal(isValidIpv4('10.0.0.15.7'), false);
    assert.equal(isValidIpv4(''), false);
    // the port is its OWN field, and it clamps
    assert.equal(portInput('91a19'), '9119');
    assert.equal(clampPort('9119'), 9119);
    assert.equal(clampPort('0'), null, 'zero is not a port, and it is not silently rewritten into one');
    assert.equal(clampPort('70000'), 65535, 'and above 65535 becomes 65535');
    assert.equal(clampPort(''), null, 'an empty port field is "not typed", not zero');
    assert.equal(portOr(''), 9119, 'and the app then uses the dashboard port');
    assert.equal(portOr('10443'), 10443);
    // a PASTED address splits into the two fields; the scheme is dropped, because the app appends it
    assert.deepEqual(splitAddress('1.2.3.4:9119'), { host: '1.2.3.4', port: '9119' });
    assert.deepEqual(splitAddress('http://1.2.3.4:9119'), { host: '1.2.3.4', port: '9119' });
    assert.deepEqual(splitAddress('10.0.0.15'), { host: '10.0.0.15', port: '' });
    assert.deepEqual(splitAddress('1.2.3.4:'), { host: '1.2.3.4', port: '' });
    // …and the app builds the URL with http:// itself, only for a real IPv4
    assert.equal(lanUrl('10.0.0.15', 9119), 'http://10.0.0.15:9119');
    assert.equal(lanUrl('10.0.0.15', portOr('')), 'http://10.0.0.15:9119');
    assert.equal(lanUrl('10.0.0', 9119), null, 'a bad address produces no URL at all');
    assert.equal(lanUrl('10.0.0.15', 0), 'http://10.0.0.15:9119', 'a port that is not a port falls back to the dashboard port');
    // the screen uses those functions rather than re-deriving the rules
    const code = wizardCode();
    assert.match(code, /ipInput\(/);
    assert.match(code, /portInput\(/);
    assert.match(code, /splitAddress\(/);
    assert.match(code, /lanUrl\(/);
    assert.match(code, /t\.settings\.wizPortLabel/, 'the port is its own field with its own label');
  });

  test('0.10.0 S3: the LAN login opens the dashboard at next=/pair, THEN polls, THEN redeems', async () => {
    // the URL the in-app browser opens, and its next= parameter
    assert.equal(wizardLoginUrl('http://10.0.0.15:9119'), 'http://10.0.0.15:9119/login?next=%2Fpair');
    assert.match(wizardLoginUrl('http://10.0.0.15:9119/'), /\/login\?next=%2Fpair$/);
    assert.equal(pairStatusUrl('http://box.test:9119', 'abc123').replace(/\?.*/, '?id=…'), 'http://box.test:9119/api/plugins/personae-mobile-auth/pair/status?id=…');
    assert.match(pairStatusUrl('http://box.test:9119', 'abc123'), /\?id=abc123$/);
    assert.deepEqual([...PAIR_STATES], ['pending', 'redeemed', 'expired']);
    assert.equal(parsePairState({ state: 'redeemed' }), 'redeemed');
    assert.equal(parsePairState({ state: 'nonsense' }), 'pending', 'an unknown state is "still waiting", never a guess');
    assert.equal(parsePairState(null), 'pending');
    assert.equal(pairIdFrom('http://box.test:9119/pair?id=abc123'), 'abc123');
    assert.equal(pairIdFrom('personae://connect?base=x'), '', 'a deep link carries no pair id');

    // THE ORDER: browser first, poll second, redeem last — asserted on the call log itself
    const calls: string[] = [];
    const link = parseConnectLink(LINK)!;
    const outcome = await runPairLogin({
      base: 'http://10.0.0.15:9119',
      openBrowser: async (url) => {
        calls.push(`browser:${url}`);
        // A deep link (the same payload the QR carries) WITH the dashboard's pair id on it: that is
        // the shape the in-app browser can return, and it exercises poll-then-redeem.
        return { url: `personae://connect?base=http%3A%2F%2F10.0.0.15%3A9119&code=${link.code}&label=Pixel&id=pair-7` };
      },
      pollStatus: async (url) => {
        calls.push(`poll:${url}`);
        return { state: 'redeemed' };
      },
      redeem: async (redeemed) => {
        calls.push(`redeem:${redeemed.code}`);
        return { baseUrl: 'http://10.0.0.15:9119', token: 'tok', deviceId: 'dev_1', label: 'Pixel', createdAt: '' };
      },
      wait: async () => undefined,
    });
    assert.deepEqual(calls.map((entry) => entry.split(':')[0]), ['browser', 'poll', 'redeem'], 'the order IS the flow');
    assert.match(calls[0], /next=%2Fpair/);
    assert.match(calls[1], /pair\/status\?id=pair-7/);
    assert.equal(outcome.outcome, 'redeemed');
    assert.equal(outcome.outcome === 'redeemed' ? outcome.result.token : '', 'tok');
    assert.equal(outcome.outcome === 'redeemed' ? outcome.polled : false, true, 'the poll really ran');

    // a pairing the app cannot finish alone falls through to the QR/link path, and SAYS which case
    const noLink = await runPairLogin({
      base: 'http://10.0.0.15:9119',
      openBrowser: async () => ({ url: 'http://10.0.0.15:9119/pair?id=pair-9' }),
      pollStatus: async () => ({}),
      redeem: async () => {
        throw new Error('must not be called without a code');
      },
      wait: async () => undefined,
      attempts: 2,
    });
    assert.deepEqual(noLink, { outcome: 'needs-qr', reason: 'no-code' });
    const expired = await runPairLogin({
      base: 'http://10.0.0.15:9119',
      openBrowser: async () => ({ url: 'http://10.0.0.15:9119/pair?id=pair-9' }),
      pollStatus: async () => ({ state: 'expired' }),
      redeem: async () => {
        throw new Error('must not be called when the code expired');
      },
    });
    assert.deepEqual(expired, { outcome: 'needs-qr', reason: 'expired' });

    // and the screen runs that flow with the in-app browser and a real poll
    const code = wizardCode();
    assert.match(code, /runPairLogin\(/);
    assert.match(code, /WebBrowser\.openAuthSessionAsync/);
    assert.match(code, /pair\/status/);
  });

  test('0.10.0 S3: remote — a MagicDNS name is legal, the tunnel row is Android-only, a 100.x timeout blames Tailscale', () => {
    // a hostname is the ONE field that is not IPv4-strict
    assert.equal(isHostname('box.tailnet.ts.net'), true);
    assert.equal(isHostname('Personae-DS.tail1a2b.ts.net'), true);
    assert.equal(isHostname('host.example.com'), true);
    assert.equal(isHostname('1.2.3.4'), false, 'a bare IPv4 is not a hostname');
    assert.equal(isHostname('1.2.3.4:9119'), false, 'the port has its own field');
    assert.equal(isHostname('http://x.ts.net'), false, 'the scheme is appended by the app');
    assert.equal(isHostname('box'), false, 'a single label is not a MagicDNS name');
    assert.equal(isHostname(''), false);
    assert.equal(remoteUrl('box.tailnet.ts.net', 9119), 'http://box.tailnet.ts.net:9119');
    assert.equal(remoteUrl('nope', 9119), null);

    // remote targets: the CGNAT range and the tailnet suffix
    assert.equal(isRemoteTarget('http://100.64.0.2:9119'), true);
    assert.equal(isRemoteTarget('http://100.127.0.1:9119'), true);
    assert.equal(isRemoteTarget('http://100.128.0.1:9119'), false, '100.128 is outside 100.64/10');
    assert.equal(isRemoteTarget('http://box.tailnet.ts.net:9119'), true);
    assert.equal(isRemoteTarget('http://10.0.0.15:9119'), false);

    // THE TUNNEL ROW — rendered on Android, ABSENT on iOS (not disabled: absent)
    assert.equal(tunnelRowVisible('android'), true);
    assert.equal(tunnelRowVisible('ios'), false);
    assert.equal(tunnelRowVisible('web'), false);
    assert.equal(installCheckVisible('android'), true);
    assert.equal(installCheckVisible('ios'), false, 'the install check has no iOS half');
    assert.deepEqual(branchRows('remote', 'android'), ['peers', 'manual', 'tunnel', 'test']);
    assert.deepEqual(branchRows('remote', 'ios'), ['peers', 'manual', 'test'], 'the iOS branch has no tunnel row at all');
    assert.deepEqual(branchRows('lan', 'ios'), branchRows('lan', 'android'), 'the LAN branch is the same on both');
    // the screen lets the PLAN decide, and has no "not available here" line for iOS
    const code = wizardCode();
    assert.match(code, /branchRows\('remote', Platform\.OS\)\.includes\('tunnel'\)/);
    assert.match(code, /installCheckVisible\(Platform\.OS\)/);
    assert.ok(!/iosNote/.test(code), 'no help sentence apologising for a platform limit');
    assert.ok(!/disabled=\{Platform\.OS !== 'android'\}/.test(code), 'and no dead, disabled row');

    // the help text says "asks", never "connects" — the broadcast is fire-and-forget
    assert.match(stringsFor('en').settings.wizTunnelRowHelp, /[Aa]sks Tailscale to connect/);
    assert.ok(!/connects the tunnel/i.test(stringsFor('en').settings.wizTunnelRowHelp));
  });

  test('0.10.0 S3: the test is three staged calls, and a 401 means sign in', async () => {
    const stages: string[] = [];
    const deps = (over: Partial<Parameters<typeof stagedConnectionTest>[1]> = {}) => ({
      tcp: async () => {
        stages.push('reachable');
        return true;
      },
      status: async () => {
        stages.push('hermes');
        return { status: 200, body: { version: '0.21.5', gateway_state: 'ready' } };
      },
      authed: async () => {
        stages.push('authenticated');
        return { status: 200 };
      },
      timeoutMs: 1500,
      ...over,
    });

    let result = await stagedConnectionTest('http://10.0.0.15:9119', deps());
    assert.deepEqual(stages, ['reachable', 'hermes', 'authenticated'], 'three stages, in that order');
    assert.deepEqual(result.stages.map((stage) => stage.stage), ['reachable', 'hermes', 'authenticated']);
    assert.equal(result.verdict, 'ok');
    assert.deepEqual(result.server, { version: '0.21.5', gatewayState: 'ready' }, 'the success panel gets the version and the state');

    // a 401 is "sign in", NOT "bad address" — stages 1 and 2 already proved the address
    stages.length = 0;
    result = await stagedConnectionTest('http://10.0.0.15:9119', deps({ authed: async () => ({ status: 401 }) }));
    assert.equal(result.verdict, 'sign-in');
    assert.equal(result.stages.length, 3, 'the address stages still ran and still passed');
    assert.notEqual(result.verdict, 'unreachable');
    result = await stagedConnectionTest('http://10.0.0.15:9119', deps({ authed: async () => ({ status: 403 }) }));
    assert.equal(result.verdict, 'sign-in');

    // nothing answered at a tailnet address: the TUNNEL is the suspect, not the address
    result = await stagedConnectionTest('http://100.64.0.2:9119', deps({ tcp: async () => false }));
    assert.equal(result.verdict, 'tailscale-off');
    assert.equal(result.stages.length, 1, 'the test stops at the first failure');
    assert.match(String(stringsFor('en').settings[TEST_MESSAGE_KEY['tailscale-off']]), /Tailscale may be off/);
    // and the same silence at a LAN address is an address/network problem
    result = await stagedConnectionTest('http://10.0.0.15:9119', deps({ tcp: async () => false }));
    assert.equal(result.verdict, 'unreachable');
    assert.match(String(stringsFor('en').settings[TEST_MESSAGE_KEY.unreachable]), /address and the port/);
    assert.notEqual(stringsFor('en').settings[TEST_MESSAGE_KEY.unreachable], stringsFor('en').settings[TEST_MESSAGE_KEY['tailscale-off']], 'the two silences say different things');

    // something is listening, but it is not Hermes
    result = await stagedConnectionTest('http://10.0.0.15:9119', deps({ status: async () => ({ status: 200, body: { hello: 'world' } }) }));
    assert.equal(result.verdict, 'not-hermes');
    // an unusable address never reaches the network
    let touched = false;
    result = await stagedConnectionTest('ftp://nope', deps({ tcp: async () => { touched = true; return true; } }));
    assert.equal(result.verdict, 'bad-address');
    assert.equal(touched, false);

    // every verdict has words
    for (const verdict of ['ok', 'tailscale-off', 'unreachable', 'not-hermes', 'sign-in', 'bad-address'] as const) {
      assert.ok(String(stringsFor('en').settings[TEST_MESSAGE_KEY[verdict]]).trim().length > 0, `${verdict} has a sentence`);
    }
    const code = wizardCode();
    assert.match(code, /stagedConnectionTest\(/);
    assert.match(code, /probeTcp/, 'stage 1 is the existing native probe');
    assert.match(code, /readStatusBody/);
    assert.match(code, /timeoutMs: settings\.probeTimeoutMs/);
  });

  test('0.10.0 S3: the support bundle is masked and redacted, and the wizard remembers a skip', async () => {
    // masking: the last IPv4 octet, and the middle of an IPv6 address
    assert.equal(maskAddress('http://10.0.0.15:9119'), 'http://10.0.0.*:9119');
    assert.equal(maskAddress('100.64.0.2 and 192.168.1.50'), '100.64.0.* and 192.168.1.*');
    assert.equal(maskAddress('10.0.0.15'), '10.0.0.*');
    assert.match(maskAddress('fd7a:115c:a1e0:ab12:1:2:3:4'), /^fd7a:(\*:)*4$/, 'the hextets in the middle are masked');

    // the bundle: a bounded timeline, and NO credential anywhere in the text
    const token = 'device-token-xyz0123456789';
    const code = 'pair-code-abcdefghijklmnop';
    let timeline: ReturnType<typeof pushTimeline> = [];
    for (let index = 0; index < TIMELINE_CAP + 5; index += 1) {
      timeline = pushTimeline(timeline, { at: '2026-10-13T00:00:00Z', what: `probe ${index} http://10.0.0.15:9119`, status: 200, ms: 12 });
    }
    assert.equal(timeline.length, TIMELINE_CAP, 'the ring buffer is capped');
    assert.match(timeline[0].what, /probe 5/, 'and the OLDEST entries are the ones that fell off');
    const bundle = buildSupportBundle(
      {
        app: { name: 'Personae', version: '0.10.0', versionCode: 12 },
        platform: { os: 'android', osVersion: '36' },
        device: { model: 'Pixel 8' },
        server: { version: '0.21.5', gatewayState: 'ready' },
        plugins: ['personae-mobile-auth'],
        timeline: [
          { at: '2026-10-13T00:00:00Z', what: `login ${token}`, status: 401, ms: 30 },
          { at: '2026-10-13T00:00:01Z', what: `redeem ${code}`, status: 200, ms: 40 },
        ],
        addresses: ['http://10.0.0.15:9119', 'http://100.64.0.2:9119'],
      },
      1_700_000_000_000,
    );
    const text = supportText(bundle);
    assert.ok(!text.includes(token), 'a token cannot appear in the bundle, even if it reached the timeline');
    assert.ok(!text.includes(code), 'nor a pairing code');
    assert.ok(!text.includes('10.0.0.15'), 'the full IPv4 address is not published');
    assert.ok(!text.includes('100.64.0.2'));
    assert.ok(text.includes('10.0.0.*') && text.includes('100.64.0.*'), 'but the masked form is there to compare with');
    assert.match(text, /0\.21\.5 · ready/, 'the server version is what the bundle is for');
    assert.ok(!/apiKey|Bearer|cookie/i.test(text));
    assert.equal(bundle.timeline.length, 2);

    // SHARE, never upload: no server route for a support bundle exists anywhere in the app
    const wizard = wizardCode();
    assert.match(wizard, /Sharing\.shareAsync/, 'the bundle goes to the OS share sheet');
    assert.ok(!/support.*api\/plugins/i.test(wizard), 'and nowhere near a server route');
    const src = wizardSource();
    assert.match(src, /S3\.4/);

    // ── the entry rules: a skip sticks, and the wizard resumes ──
    assert.equal(WIZARD_STATE_KEY, 'personae.wizard.v1');
    assert.deepEqual(normalizeWizardState(null), { dismissedAt: null, step: null, branch: null });
    assert.deepEqual(normalizeWizardState({ dismissedAt: 1, step: 'check', branch: 'remote' }), { dismissedAt: 1, step: 'check', branch: 'remote' });
    assert.deepEqual(normalizeWizardState({ dismissedAt: 'nope', step: 7, branch: 'nope' }), DEFAULT_WIZARD_STATE, 'junk is "nothing stored"');
    assert.equal(resumeStep(DEFAULT_WIZARD_STATE), 'kind', 'a fresh wizard starts at the branch question');
    assert.equal(resumeStep({ ...DEFAULT_WIZARD_STATE, step: 'sign-in' }), 'sign-in', 'a part-completed wizard resumes where it was');
    assert.deepEqual(stepPatch('sign-in', 'remote'), { step: 'sign-in', branch: 'remote' });
    assert.deepEqual(dismissPatch(1_700_000_000_000), { dismissedAt: 1_700_000_000_000 });

    // auto-open: only when there is NO configured connection, and never after a skip
    const unconfigured = { ...DEFAULT_SETTINGS, baseUrl: '', routes: [] } as Settings;
    assert.equal(shouldAutoOpen(DEFAULT_WIZARD_STATE, unconfigured), true, 'first launch opens the wizard');
    assert.equal(shouldAutoOpen({ ...DEFAULT_WIZARD_STATE, ...dismissPatch(1) }, unconfigured), false, 'and a Skip sticks');
    assert.equal(
      shouldAutoOpen(DEFAULT_WIZARD_STATE, { ...DEFAULT_SETTINGS, baseUrl: 'http://10.0.0.15:9119', routes: [] } as Settings),
      false,
      'a legacy baseUrl install is configured — it is never interrupted',
    );
    assert.equal(
      shouldAutoOpen(DEFAULT_WIZARD_STATE, { ...DEFAULT_SETTINGS, baseUrl: '', routes: [{ role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true }] } as Settings),
      false,
      'and so is a route-only install',
    );
    // the roster opens it, once per launch, through the same decision
    const roster = rosterSource();
    assert.match(roster, /shouldAutoOpen\(/);
    assert.match(roster, /router\.replace\('\/connect'\)/);
    assert.match(roster, /autoOpened/, 'and only once per launch');
    // the wizard writes the flag and resumes, through the module
    assert.match(wizard, /saveWizardState\(/);
    assert.match(wizard, /loadWizardState\(/);
    assert.match(wizard, /resumeStep\(/);
    assert.match(wizard, /dismissPatch\(/);
    assert.match(wizard, /t\.settings\.wizSkip/);
  });


  test('0.10.0 S4: iOS gets local networking and a usage description, and Android keeps ONE mechanism', () => {
    const appJson = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8')) as {
      expo: {
        ios: { infoPlist: Record<string, unknown> };
        android: Record<string, unknown>;
        plugins: unknown[];
      };
    };
    const ats = appJson.expo.ios.infoPlist.NSAppTransportSecurity as Record<string, unknown> | undefined;
    assert.ok(ats, 'the iOS ATS key is declared');
    assert.equal(ats.NSAllowsLocalNetworking, true, 'a LAN request over http:// is allowed');
    assert.equal('NSAllowsArbitraryLoads' in ats, false, 'and this is NOT an arbitrary-loads blanket');
    // Without this string the Local Network prompt fires and the request dies — which the test button
    // would then report as a bad address, the exact wrong conclusion.
    // 0.29.0 — iOS 17+ refuses a raw-http request to an IP address unless the range is named; the
    // Tailscale address the iPad actually reaches the gateway on (100.64.0.0/10) was HTTP 0 until these.
    const domains = ats.NSExceptionDomains as Record<string, Record<string, unknown>> | undefined;
    assert.ok(domains, 'private and Tailscale ranges get an explicit ATS exception');
    for (const cidr of ['100.64.0.0/10', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']) {
      assert.equal(domains[cidr]?.NSExceptionAllowsInsecureHTTPLoads, true, `${cidr} may speak http`);
    }
    const usage = appJson.expo.ios.infoPlist.NSLocalNetworkUsageDescription;
    assert.equal(typeof usage, 'string');
    assert.ok(String(usage).trim().length > 20, `the usage description is a real sentence: ${String(usage)}`);

    // Android is untouched: cleartext is ALREADY on through expo-build-properties,
    // and a second mechanism is exactly what §1.11 forbids.
    const buildProps = (appJson.expo.plugins as unknown[]).filter(
      (entry) => Array.isArray(entry) && (entry as unknown[])[0] === 'expo-build-properties',
    ) as [string, { android?: Record<string, unknown> }][];
    assert.equal(buildProps.length, 1, 'exactly one expo-build-properties entry');
    assert.equal(buildProps[0][1].android?.usesCleartextTraffic, true, 'Android cleartext is unchanged');
    assert.equal('networkSecurityConfig' in (buildProps[0][1].android ?? {}), false, 'no second Android mechanism');
    assert.equal('usesCleartextTraffic' in appJson.expo.android, false, 'and none on the android block either');
  });


  test('0.10.0 S5: rename, delete and add a connection — and the credential survives all of it', async () => {
    const lan = { role: 'lan', priority: 0, url: 'http://10.0.0.15:9119', insecure: true };
    const remote = { role: 'tailscale', priority: 1, url: 'http://100.64.0.2:9119', insecure: true };
    const publicRoute = { role: 'public', priority: 2, url: 'https://box.example:10443', insecure: false };
    const routes = [lan, remote, publicRoute];
    const ordered = orderRoutes(routes);

    // (a) RENAME changes the label and NOTHING else — field by field, and the other rows are untouched
    const renamed = renameRoute(routes, 1, '  Phone hotspot  ');
    assert.equal(renamed[1].label, 'Phone hotspot', 'trimmed');
    for (const key of ['role', 'priority', 'url', 'insecure'] as const) {
      assert.equal(renamed[1][key], ordered[1][key], `${key} is carried through unchanged`);
    }
    assert.deepEqual(renamed[0], ordered[0]);
    assert.deepEqual(renamed[2], ordered[2]);
    assert.equal(renamed.length, routes.length, 'a rename never adds or removes a row');
    assert.equal(renameRoute(routes, 1, '   ')[1].label, undefined, 'an empty name clears it, back to the kind noun');
    await inLanguage('en', () => {
      assert.equal(connectionLabel(renamed[1]), 'Phone hotspot', 'and the dropdown shows the name the user gave it');
      const row = connectionRows({ ...DEFAULT_SETTINGS, routes: renamed })[1];
      assert.equal(connectionLabel(row.route), 'Phone hotspot', 'the row title is the name the user gave it');
      assert.equal(row.kind, 'Remote', 'and the kind is still the role, inferred from the address');
    });
    assert.equal(routeAt(routes, 1)?.url, remote.url, 'a row is addressed by its drawn index');

    // (b) DELETE removes the row, keeps the CREDENTIAL, and lands on a defined state
    const patch = deleteRoute(
      { routes, baseUrl: lan.url, insecureRouteAck: true, preferredRouteRole: null },
      0,
      (route) => route.url === remote.url,
    );
    assert.deepEqual(patch.routes.map((route) => route.url), [remote.url, publicRoute.url]);
    assert.equal(patch.baseUrl, remote.url, 'the app moves to the next route that actually answers');
    assert.equal(patch.empty, false);
    // the patch is {routes, baseUrl, decision, empty} and nothing else: no credential can be touched
    assert.deepEqual(Object.keys(patch).sort(), ['baseUrl', 'decision', 'empty', 'routes']);
    for (const forbidden of ['apiKey', 'deviceId', 'deviceLabel', 'profiles']) {
      assert.equal(forbidden in patch, false, `deleting a route must not carry ${forbidden}`);
    }
    // deleting the LAST one is the empty state, which is the state that offers the wizard
    const solo = deleteRoute(
      { routes: [lan], baseUrl: lan.url, insecureRouteAck: true, preferredRouteRole: null },
      0,
      () => false,
    );
    assert.deepEqual(solo.routes, []);
    assert.equal(solo.baseUrl, '', 'no address is left pointing at a route that is gone');
    assert.equal(solo.empty, true);
    assert.equal(solo.decision.reason, 'no-routes');
    // and a deletion that leaves only unreachable rows says so rather than picking one of them
    const dead = deleteRoute(
      { routes: [lan, remote], baseUrl: lan.url, insecureRouteAck: true, preferredRouteRole: null },
      0,
      () => false,
    );
    assert.equal(dead.baseUrl, '');
    assert.equal(dead.decision.reason, 'none-reachable');
    assert.equal(dead.empty, false, 'the rows are still there — it is the reachability that is not');

    // (c) a DUPLICATE is refused with the same rule the peer picker uses
    assert.equal(peerRoute({ name: 'box', ip: '10.0.0.15', os: 'linux', online: true }, { port: 9119, routes, insecureAck: true }), null);
    assert.deepEqual(manualAdd(routes, '10.0.0.15', { port: 9119 }), { ok: false, reason: 'duplicate' });
    assert.deepEqual(manualAdd(routes, 'http://10.0.0.15:9119', { port: 9119 }), { ok: false, reason: 'duplicate' }, 'a pasted form is the same route');
    assert.deepEqual(manualAdd(routes, '10.0.0.15/', { port: 9119 }), { ok: false, reason: 'duplicate' }, 'and so is a trailing slash');
    assert.deepEqual(manualAdd(routes, '', { port: 9119 }), { ok: false, reason: 'invalid' });
    // a new address IS added, appended below everything else, with the role inferred from it
    const added = manualAdd(routes, '10.0.0.99', { port: 9119, insecureAck: true });
    assert.equal(added.ok, true);
    if (added.ok) {
      assert.equal(added.route.url, 'http://10.0.0.99:9119');
      assert.equal(added.route.role, 'lan', 'the role stays INFERRED — the user is never asked to classify');
      assert.equal(added.route.priority, 3, 'appended last');
      assert.deepEqual(added.routes.map((route) => route.priority), [0, 1, 2, 3], 'and renumbered');
      assert.equal(added.routes.length, routes.length + 1);
    }
    const tailnet = manualAdd(routes, 'box.tailnet.ts.net', { port: 9119, insecureAck: true });
    assert.equal(tailnet.ok && tailnet.route.role, 'tailscale');

    // ONE duplicate rule, one place: `routes.ts::routeExists`, imported by both callers
    const ruleOwners: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!/\.tsx?$/.test(entry.name)) continue;
        if (/export function routeExists/.test(readFileSync(full, 'utf8'))) ruleOwners.push(full.slice(process.cwd().length + 1));
      }
    };
    walk(join(process.cwd(), 'src'));
    assert.deepEqual(ruleOwners, ['src/routes.ts'], 'the duplicate rule is defined once');
    assert.match(readFileSync(join(process.cwd(), 'src', 'logic', 'peers.ts'), 'utf8'), /routeExists\(/, 'and the peer picker imports it');
    assert.match(readFileSync(join(process.cwd(), 'src', 'gateway', 'manage.ts'), 'utf8'), /routeExists\(/, 'as does the manual path');

    // (d) the screen wires the three operations to this module (source inspection: no renderer here)
    const code = settingsCode();
    assert.match(code, /renameRoute\(/);
    assert.match(code, /deleteRoute\(/);
    assert.match(code, /manualAdd\(/);
    assert.match(code, /connectionLabel\(/, 'and the rows show the renamed label');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.11.0 (Half A = GOAL-0.10.1.md §S1–S9) — the nine review points the user sent on 2026-10-13
  // while reading the shipped 0.10.0 on a real screen. `app/settings.tsx` and
  // `src/connect/Wizard.tsx` cannot be rendered on this host, so every claim about what the
  // screen DRAWS is a source assertion over a bounded window (the repo's own convention), and
  // every claim about what it DECIDES goes through the pure module that decides it.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.10.1 S1: the peer-list cap is ONE plan value, bounded, and both lists read it', () => {
    // the user: "The tailscale device list has to be scrollable, in case the user has multiple
    // devices that surpass the screen view."
    assert.ok(Number.isFinite(PEER_LIST_MAX_HEIGHT) && PEER_LIST_MAX_HEIGHT > 0);
    assert.ok(
      PEER_LIST_MAX_HEIGHT < 400,
      'bounded well below a phone screen, so the list can never be the whole viewport',
    );
    assert.equal(PEER_LIST_SCROLLS, true, 'a bounded list that does not scroll is a clipped list');
    // ONE source for the numbers: a hand-typed 260 in either file is exactly the drift this guards
    for (const file of [
      join(process.cwd(), 'app', 'settings.tsx'),
      join(process.cwd(), 'src', 'connect', 'Wizard.tsx'),
    ]) {
      const src = readFileSync(file, 'utf8');
      assert.match(src, /PEER_LIST_MAX_HEIGHT/, `${file} reads the plan value`);
      assert.ok(!/maxHeight:\s*260/.test(src), `${file} must not carry the number itself`);
    }
    assert.match(wizardSource(), /nestedScrollEnabled=\{PEER_LIST_SCROLLS\}/);
  });

  test('0.10.1 S1: the Choose-device sheet scrolls its rows, with the title and actions pinned', () => {
    // The bug: `styles.sheet` caps itself at 80% and the rows had no scroller inside that cap, so the
    // devices past the fold were CLIPPED and unreachable while Retry/Close stayed pinned over them.
    const code = settingsCode();
    const sheetAt = code.indexOf('styles.sheet}');
    assert.ok(sheetAt > 0, 'the sheet is still the sheet');
    const titleAt = code.indexOf('styles.sheetTitle}', sheetAt);
    const scrollAt = code.indexOf('<ScrollView', titleAt);
    const mapAt = code.indexOf('(peers?.peers ?? []).map(', scrollAt);
    const actionsAt = code.indexOf('styles.rowButtons', mapAt);
    assert.ok(titleAt > sheetAt, 'the sheet title is inside the sheet');
    assert.ok(scrollAt > titleAt, 'the scroller opens AFTER the title — the title stays pinned');
    assert.ok(mapAt > scrollAt, 'and the peer rows are inside it — that is the whole fix');
    assert.ok(actionsAt > mapAt, 'the Retry/Close row is drawn after the rows');
    // …and it is OUTSIDE the scroller: the action row must not scroll away with the list.
    const scrollerEnd = code.indexOf('</ScrollView>', mapAt);
    assert.ok(scrollerEnd > mapAt && scrollerEnd < actionsAt, 'the action row is outside the scroller');
    // the cap keeps its ceiling: the sheet is still capped, so the scroller lives INSIDE the cap
    assert.match(code, /sheet:\s*\{[\s\S]*?maxHeight:\s*'80%'/, 'the sheet keeps its 80% ceiling');
    // THE ORPHANED GAP: the rows used to be the sheet's direct children and took its `gap`. Moving a
    // `.map` into a ScrollView is exactly how that spacing is lost, so it must be put back ON THE
    // SCROLLER's content container — a `gap` on the ScrollView's own style would not do it.
    const tag = code.slice(scrollAt, code.indexOf('>', scrollAt));
    assert.match(tag, /contentContainerStyle=\{styles\.peerList\}/, 'the rows keep a content container');
    assert.match(code, /peerList:\s*\{[^}]*gap:[^}]*\}/, 'and that container carries the gap back');
  });

  test('0.10.1 S1: the peer list inside the wizard is bounded and nested — the manual field stays reachable', () => {
    const code = wizardCode();
    const cardAt = code.indexOf("branch === 'remote'");
    const listAt = code.indexOf('peers.peers.map(', cardAt);
    const manualAt = code.indexOf('t.settings.wizManualTitle', listAt);
    assert.ok(cardAt > 0 && listAt > cardAt, 'the remote branch draws the list');
    assert.ok(manualAt > listAt, 'and the manual-entry field is drawn after it');
    const scrollAt = code.lastIndexOf('<ScrollView', listAt);
    assert.ok(scrollAt > cardAt && scrollAt < listAt, 'the list itself is wrapped in the scroller');
    assert.match(code.slice(scrollAt, listAt), /nestedScrollEnabled/, 'it takes the gesture inside Settings');
    assert.match(code.slice(scrollAt, listAt), /maxHeight:\s*PEER_LIST_MAX_HEIGHT/, 'and it is capped by the plan');
    // NOT a second full-height ScrollView: the embedded host is a plain View on purpose
    // (`Wizard.tsx:20-25` — "a ScrollView inside Settings' ScrollView fights it for the gesture").
    assert.match(code, /if \(props\.embedded\) \{\s*return <View style=\{styles\.embedded\}>\{body\}<\/View>;/);
    assert.ok(
      !/<ScrollView style=\{styles\.embedded\}/.test(code),
      'the embedded body is still not a scroller',
    );
  });

  test('0.10.1 S2: the scheme is a visible prefix on BOTH address fields, and the sentence is gone', async () => {
    const code = wizardCode();
    // (a) the literal `http://` is RENDERED, immediately before each input, inside the same row —
    //     a string-table key would not be a visible prefix, which is why this is a source assertion.
    for (const field of ['value={ip}', 'value={host}']) {
      const at = code.indexOf(field);
      assert.ok(at > 0, `${field} is drawn`);
      const rowAt = code.lastIndexOf('<View style={styles.inputRow}>', at);
      assert.ok(rowAt > 0 && rowAt < at, `${field} sits inside the compound row`);
      const row = code.slice(rowAt, code.indexOf('</View>', at));
      assert.match(row, /<Text style=\{styles\.inputPrefix\}>http:\/\/<\/Text>/, `${field} has the prefix`);
      assert.ok(
        row.indexOf('http://') < row.indexOf(field),
        'the prefix is to the LEFT of the input, not after it',
      );
      // NO DOUBLE BORDER: the input inside the row draws no border of its own
      assert.match(row, /style=\{styles\.inputBare\}/);
      assert.ok(
        !/style=\{styles\.input\}/.test(row),
        `${field} must not also carry the bordered field inside the bordered row`,
      );
    }
    // the port fields keep the plain bordered field — they are not address fields
    const portAt = code.indexOf('value={port}');
    assert.ok(portAt > 0, 'the port field is still drawn');
    assert.match(
      code.slice(code.lastIndexOf('<TextInput', portAt), portAt),
      /style=\{styles\.input\}/,
      'the port fields keep the plain bordered field: only the two address fields became compound',
    );
    // (b) the sentence is DELETED — node, EN key and the EN-only list entry, and nothing names it.
    //     Read through `stringsFor`, not the live `t`: the suite's ambient language is PT, and the
    //     EN-only mechanism is exactly what this assertion is about (nothing in the app can switch it).
    const en = stringsFor('en');
    assert.ok(!('wizIpHelp' in en.settings), 'the key is gone from the EN table');
    assert.ok(!('wizIpHelp' in stringsFor('pt').settings), 'and PT never had it');
    assert.ok(!EN_ONLY_SETTINGS_KEYS.includes('wizIpHelp' as never), 'and from the EN-only list');
    for (const dir of ['app', 'src']) {
      const walk = (path: string): string[] =>
        readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
          const full = join(path, entry.name);
          if (entry.isDirectory()) return walk(full);
          return /\.tsx?$/.test(entry.name) ? [full] : [];
        });
      const hits = walk(join(process.cwd(), dir)).filter((file) =>
        readFileSync(file, 'utf8').includes('wizIpHelp'),
      );
      assert.deepEqual(hits, [], `no file under ${dir}/ may name the deleted key — even in a comment`);
    }
    // (c) the OTHER sentence survives: `wizHostHelp` is about the name and still explains that field
    assert.match(code, /\{t\.settings\.wizHostHelp\}/);
    assert.ok(en.settings.wizHostHelp.trim().length > 10);
    // (d) the scheme is still the APP's, never the user's: the prefix is display-only
    assert.equal(lanUrl('192.168.1.50', 9119), 'http://192.168.1.50:9119');
    assert.equal(remoteUrl('x.tailnet.ts.net', 9119), 'http://x.tailnet.ts.net:9119');
  });

  test('0.10.1 S3: step 1 probes ONCE, by itself — a re-render does not, a changed address does', () => {
    // The guard, executable. "Result, not input": entering the step with an address in hand diagnoses
    // it without a tap; a re-render must not fire a second probe at the same address, and a CHANGED
    // address must (that is what the one-tap correction does).
    const entered = autoProbeTarget('service', 'http://10.0.0.5:9119', '');
    assert.equal(entered, 'http://10.0.0.5:9119', 'entering step 1 with an address probes it');
    assert.equal(
      autoProbeTarget('service', 'http://10.0.0.5:9119', entered as string),
      null,
      'a re-render with the same address must NOT probe again',
    );
    assert.equal(
      autoProbeTarget('service', 'http://10.0.0.6:9119', entered as string),
      'http://10.0.0.6:9119',
      'a CHANGED address does probe again',
    );
    assert.equal(autoProbeTarget('service', '   ', ''), null, 'a blank address is a question, not a diagnosis');
    assert.equal(autoProbeTarget('kind', 'http://10.0.0.5:9119', ''), null, 'only step 1 auto-probes');
    assert.equal(autoProbeTarget('sign-in', 'http://10.0.0.5:9119', ''), null);
    assert.equal(autoProbeTarget('check', 'http://10.0.0.5:9119', ''), null);
    // and the screen runs that guard rather than re-deriving it
    const code = wizardCode();
    assert.match(code, /const target = autoProbeTarget\(step, address, probedRef\.current\)/);
    assert.match(code, /probedRef\.current = target;/, 'the stamp is what makes it once');
    // the probe itself is injectable, so this is testable without a renderer or a socket
    assert.match(code, /const probeRun = props\.probe \?\? probeService;/);
    assert.match(code, /setVerdict\(await probeRun\(checked\.value\)\)/);
  });

  test('0.10.1 S3: the editable address is a CORRECTION behind a disclosure, and the diagnosis stays', () => {
    // Initial state, by origin — the decision is a function, because there is no renderer here.
    assert.equal(addressFieldOpen('address-in-hand'), false, 'arrived with an address → closed');
    assert.equal(addressFieldOpen('no-address'), true, 'nothing stored → the user has to type one');
    assert.equal(SERVICE_ENTRY_WITH_ADDRESS, 'address-in-hand');
    const code = wizardCode();
    // ONE helper writes the step-1 address, so no entry path can produce a different disclosure state
    for (const writer of ['useLanAddress', 'useRemoteAddress', 'pickPeer']) {
      const at = code.indexOf(`const ${writer}`);
      assert.ok(at > 0, `${writer} is still there`);
      // the window ends at the next TOP-LEVEL `const ` (two-space indent) — NOT at the first `const`
      // inside the callback, which is the mistake that made this assertion vacuous on the first pass
      const next = code.indexOf('\n  const ', at + 10);
      assert.ok(next > at, `${writer} is followed by another top-level declaration`);
      assert.match(code.slice(at, next), /openServiceWithAddress\(/, `${writer} arrives through the one helper`);
    }
    assert.match(code, /setAddressOpen\(addressFieldOpen\(SERVICE_ENTRY_WITH_ADDRESS\)\)/);
    assert.match(code, /useState\(\(\) => addressFieldOpen\('no-address'\)\)/);
    // the editable field is INSIDE the disclosure, and the address is still shown as text
    const stepAt = code.indexOf('stepService.title');
    const labelAt = code.indexOf('{t.connect.addressLabel}', stepAt);
    const openAt = code.indexOf('{addressOpen ? (', labelAt);
    const closeAt = code.indexOf(') : null}', openAt);
    assert.ok(labelAt > stepAt && openAt > labelAt, 'the address line is drawn before the disclosure');
    assert.ok(closeAt > openAt, 'the disclosure closes');
    const disclosure = code.slice(openAt, closeAt);
    assert.match(disclosure, /<TextInput/, 'the editable field is inside the disclosure');
    assert.match(disclosure, /value=\{address\}/, 'and it edits the same address the line shows');
    // the diagnosis is what made the step worth keeping: the verdict card and the one-tap correction
    assert.match(code, /t\.connect\.useDashboardPort\(dashboardAddressFor\(address\)\)/);
    assert.match(code, /t\.connect\.isGateway/);
    // and the step count did NOT move: "smallest change — wizard stays 3 steps"
    assert.deepEqual(wizardStepIds(), ['service', 'sign-in', 'check']);
  });

  test('0.10.1 S4: the two sentences of chrome are gone, and the decoy "saved" survives', () => {
    // the user, on Gateway Settings: "Remove 'each field saves itself' text" and "Remove 'Saved MM:SS'
    // text". Both were page chrome — they rendered on EVERY settings page — so both went globally.
    const en = stringsFor('en');
    assert.ok(!('saved' in en.settings), 'the Saved key is gone');
    assert.ok(!('autoSave' in en.settings), 'and so is the self-explanation');
    // THE DECOY, asserted in the same test so the two can never drift apart: `apiKeySet` is a
    // DIFFERENT key whose VALUE is the word "saved", and it must still read exactly that.
    assert.equal(en.settings.apiKeySet, 'saved', 'apiKeySet is a different key and keeps its value');
    assert.ok(en.settings.savedKey.length > 0 && en.settings.clearKey.length > 0);
    assert.ok(en.settings.clearKeyConfirm.length > 0);
    // neither name may appear anywhere under app/ or src/ — comments included, because a comment that
    // names a deleted identifier invites someone to re-render it. (The positive control: the same
    // walk finds `sessionTypesHelp` in 3 files.)
    const walk = (path: string): string[] =>
      readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
        const full = join(path, entry.name);
        if (entry.isDirectory()) return walk(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
      });
    const files = [...walk(join(process.cwd(), 'app')), ...walk(join(process.cwd(), 'src'))];
    assert.ok(files.length > 20, 'the walk really visited the tree');
    const hits = files.filter((file) => /autoSave|t\.settings\.saved\b/.test(readFileSync(file, 'utf8')));
    assert.deepEqual(hits, [], 'neither deleted name survives anywhere under app/ or src/');
    const control = files.filter((file) => readFileSync(file, 'utf8').includes('sessionTypesHelp'));
    assert.ok(control.length > 0, 'positive control: the walk DOES find a name that is still there');
    // THE ORPHANS are what made this more than two lines: without this the item passes while tsc is red
    const settingsSrc = settingsSource();
    assert.ok(!/formatTime/.test(settingsSrc), 'the now-orphaned import is gone');
    assert.ok(!/\bsavedAt\b/.test(settingsSrc), 'so is the destructured provider value');
    assert.ok(!/savedLine/.test(settingsSrc), 'and the style it used');
    // `savedAt` stays in the PROVIDER: it is the context's API, not this screen's property
    assert.match(
      readFileSync(join(process.cwd(), 'src', 'SettingsContext.tsx'), 'utf8'),
      /savedAt/,
      'the plumbing stays; only the render went',
    );
  });

  test('0.10.1 S5: the DRAWN index is what a delete acts on — a raw index deletes another row', () => {
    // The stored order is NOT the display order: `orderRoutes` sorts ascending by priority. This is
    // the exact list where the two disagree, so the trap is exercised rather than described.
    const stored = [
      { role: 'lan' as const, priority: 2, url: 'http://10.0.0.2:9119', insecure: true },
      { role: 'lan' as const, priority: 0, url: 'http://10.0.0.1:9119', insecure: true },
    ];
    const settings = { ...DEFAULT_SETTINGS, routes: stored, baseUrl: 'http://10.0.0.1:9119', insecureRouteAck: true } as Settings;
    const rows = connectionRows(settings);
    assert.deepEqual(rows.map((row) => row.url), ['http://10.0.0.1:9119', 'http://10.0.0.2:9119'], 'display order');
    assert.deepEqual(rows.map((row) => row.index), [0, 1], 'and the rows carry the DRAWN index');
    // the row the user SAW at the top is the one at drawn index 0
    const patch = deleteRoute(settings, rows[0].index, () => true);
    assert.deepEqual(patch.routes.map((route) => route.url), ['http://10.0.0.2:9119'], 'the row the user saw went');
    // …and the paired assertion: indexing the STORED array would have removed the other one, which is
    // exactly the silent mis-delete the drawn-index rule prevents.
    const raw = deleteRoute({ ...settings, routes: orderRoutes(stored) }, 0, () => true);
    const storedDelete = stored.filter((_route, position) => position !== 0);
    assert.deepEqual(storedDelete.map((route) => route.url), ['http://10.0.0.1:9119']);
    assert.notDeepEqual(
      raw.routes.map((route) => route.url),
      ['http://10.0.0.1:9119'],
      'a raw index into `form.routes` would NOT have removed the row the user saw',
    );
  });

  test('0.10.1 S5: the selection after a delete is RE-DERIVED, never `selectedIndex - 1`', () => {
    const three = [
      { role: 'lan' as const, priority: 0, url: 'http://10.0.0.1:9119', insecure: true },
      { role: 'lan' as const, priority: 1, url: 'http://10.0.0.2:9119', insecure: true },
      { role: 'lan' as const, priority: 2, url: 'http://10.0.0.3:9119', insecure: true },
    ];
    const settings = { ...DEFAULT_SETTINGS, routes: three, baseUrl: 'http://10.0.0.1:9119', insecureRouteAck: true } as Settings;
    // the user has row 0 selected and deletes row 2 — BELOW the selection
    const patch = deleteRoute(settings, 2, () => true);
    assert.equal(patch.baseUrl, 'http://10.0.0.1:9119', 'the active route is unchanged by a delete below it');
    const rows = connectionRows({ ...settings, routes: patch.routes, baseUrl: patch.baseUrl });
    const selectedIndex = 0;
    const derived = selectionAfterDelete(rows, patch.baseUrl);
    assert.equal(derived, 0, 'the new active row');
    assert.notEqual(derived, selectedIndex - 1, 'a decrement would have pointed at nothing');
    // deleting the SELECTED row hands the selection to whatever became active
    const second = deleteRoute(settings, 0, () => true);
    assert.equal(second.baseUrl, 'http://10.0.0.2:9119', 'the next route takes over');
    const rows2 = connectionRows({ ...settings, routes: second.routes, baseUrl: second.baseUrl });
    assert.equal(selectionAfterDelete(rows2, second.baseUrl), 0);
    // …and the empty end state is the FEATURE: no routes, baseUrl '', and nothing selected
    const last = deleteRoute({ ...settings, routes: [three[0]], baseUrl: three[0].url }, 0, () => true);
    assert.deepEqual(last.routes, []);
    assert.equal(last.baseUrl, '');
    assert.equal(last.empty, true);
    assert.equal(last.decision.reason, 'no-routes');
    assert.equal(selectionAfterDelete([], last.baseUrl), -1, '-1 makes the status block draw `gwPickOne`');
  });

  test('0.10.1 S5: the Gateway page hosts the verb, reusing the existing strings and the drawn index', () => {
    const code = settingsCode();
    // the second call site exists, and it is on the Gateway page (the status block, beside revoke)
    assert.match(code, /selectionAfterDelete\(/, 'the selection is re-derived by the pure helper');
    assert.match(code, /deleteRoute\(form, removedIndex,/, 'and deleteRoute is reused, not re-implemented');
    assert.match(code, /dotStateOf\(dots, candidate\.url\) !== 'down'/, 'the same reachability predicate as the Advanced editor');
    // NO NEW STRING: the confirm dialog reuses the pair the Advanced editor already renders
    assert.match(code, /t\.routes\.removeConfirm\(selectedRoute\.url\)/);
    assert.match(code, /\{ text: t\.roster\.cancel, style: 'cancel' \}/);
    assert.match(code, /text: t\.routes\.remove,/);
    assert.match(code, /style: 'destructive',/);
    // and no NEW key was introduced for the verb — the string the Advanced editor draws is the one used
    assert.ok(!/removeConnection|deleteConnection/.test(code), 'no second vocabulary for the same verb');
    // the empty state still offers the wizard — nothing new had to be built for it
    assert.match(code, /gwWizardButton/, 'the wizard button is on the page that now has an empty state');
    // and the DRAWN index is what is passed: no raw `selectedIndex` into deleteRoute
    assert.ok(
      !/deleteRoute\(form, selectedIndex,/.test(code),
      'the raw selection as a stored-array index is exactly the bug this item is about',
    );
  });

  test('0.10.1 S7: the session-types help sits directly under its heading, and the warning stays LAST', () => {
    const code = settingsCode();
    const fieldAt = code.indexOf('{t.settings.sessionTypes}', code.indexOf('Display session types (0.8.0 D', 0));
    const labelAt = code.indexOf('{t.settings.sessionTypes}', 0);
    assert.ok(labelAt > 0, 'the section label is rendered');
    void fieldAt;
    const helpAt = code.indexOf('{t.settings.sessionTypesHelp}', labelAt);
    const choicesAt = code.indexOf('sessionTypeChoices(', labelAt);
    const warningAt = code.indexOf('{t.settings.typeNoneWarning}', choicesAt);
    assert.ok(helpAt > labelAt, 'the help sentence comes AFTER the heading');
    assert.ok(choicesAt > helpAt, '…and BEFORE the four checkboxes — "underneath Display Session Types"');
    assert.ok(warningAt > choicesAt, 'while the none-checked warning stays last, after the choices it reports on');
    // the words did not change: this is a MOVE, so the sentence is still the display-filter sentence
    const en = stringsFor('en');
    assert.match(en.settings.sessionTypesHelp, /display filter/i);
    assert.ok(en.settings.typeNoneWarning.trim().length > 10);
    // and it touched no plan: the field order the suite pinned in 0.9.1 is unchanged
    assert.equal(visibleFieldIds(false).indexOf('sessionTypes'), 1);
  });

  test('0.10.1 S8: the index stops explaining itself, and the ROWS keep their sentences', () => {
    const en = stringsFor('en');
    assert.ok(!('pagesHelp' in en.settings), 'the deleted key is gone');
    // THE TWO DECOYS, in the same test: the title stays, and the per-row help keys stay
    assert.equal(en.settings.pagesTitle, 'Settings');
    for (const key of ['agentHelp', 'notificationsHelp', 'gatewayHelp', 'advancedHelp'] as const) {
      assert.ok(en.settings.pages[key] && en.settings.pages[key].trim().length > 10, `${key} survives`);
    }
    const walk = (path: string): string[] =>
      readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
        const full = join(path, entry.name);
        if (entry.isDirectory()) return walk(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
      });
    const hits = [...walk(join(process.cwd(), 'app')), ...walk(join(process.cwd(), 'src'))].filter((file) =>
      readFileSync(file, 'utf8').includes('pagesHelp'),
    );
    assert.deepEqual(hits, []);
    // source assertion: the index still renders each ROW's own help sentence
    assert.match(settingsSource(), /\{t\.settings\.pages\[row\.help\]\}/, 'the rows were not collateral');
    assert.match(settingsSource(), /\{t\.settings\.pagesTitle\}/, 'and the screen keeps its title');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.11.0 Half B — R1 to R4. the user, 2026-10-13, on the shipped 0.10.0: "Sending a file does not
  // work yet, let's implement that" / "The voice message is not working. The recording is happening,
  // but it's not being sent through." / "When the user clicks on the microphone and starts recording,
  // change the microphone button into a stop icon."
  // ════════════════════════════════════════════════════════════════════════════════════════

  const threadSource = () => readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.19.1 — the voice send path stops collapsing every failure into one anonymous sentence.
  // Stage attribution is pure; the uri ordering is a source rule because there is no device here.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.19.1 V1: a throw at stage N is reported as N, with the underlying text on the note and log line', async () => {
    assert.deepEqual(
      [...VOICE_STAGES],
      ['permission', 'prepare', 'record', 'stop', 'uri', 'read', 'attach', 'submit'],
      'the eight stages are the contract, in path order',
    );
    for (const stage of VOICE_STAGES) {
      const failure = voiceStageFailure(stage, new Error(`boom-${stage}`));
      assert.equal(voiceStageOf(failure), stage, `${stage}: sync throw is attributed to its own stage`);
      assert.equal(voiceFailureDetail(failure), `boom-${stage}`, `${stage}: the underlying text survives`);
      assert.equal(voiceFailureLine(stage, failure), `[voice] ${stage} failed: boom-${stage}`);
      await assert.rejects(
        () => runVoiceStage(stage, async () => { throw new Error(`async-${stage}`); }),
        (error: unknown) => {
          assert.equal(voiceStageOf(error), stage, `${stage}: async throw is attributed to its own stage`);
          assert.equal(voiceFailureDetail(error), `async-${stage}`, `${stage}: the async detail survives`);
          assert.match(voiceFailureLine(stage, error), new RegExp(`${stage} failed: async-${stage}`));
          return true;
        },
      );
    }
    // An already-staged error keeps its detail; the step doing the wrapping owns the stage.
    const nested = voiceStageFailure('read', voiceStageFailure('stop', new Error('disk gone')));
    assert.equal(voiceStageOf(nested), 'read');
    assert.equal(voiceFailureDetail(nested), 'disk gone');
    assert.equal(voiceStageOf(new Error('plain')), null, 'an unattributed error is not invented');
    assert.equal(voiceFailureDetail(''), 'unknown error', 'a log line is never blank after the colon');
    // The attach note is the same stage + detail, in both tables.
    assert.equal(
      stringsFor('en').thread.voice.stageFailed('attach', '4001 session not found'),
      'The voice note failed at attach: 4001 session not found',
    );
    const pt = stringsFor('pt').thread.voice.stageFailed('read', 'disk');
    assert.ok(pt.includes('read') && pt.includes('disk') && pt !== stringsFor('en').thread.voice.stageFailed('read', 'disk'));
  });

  test('0.19.1 V2: the recorder uri is captured AFTER stop and BEFORE any state update, and endVoice never re-reads it', () => {
    const src = threadSource();
    const stopAt = src.indexOf('const stopRecorder = useCallback');
    const endAt = src.indexOf('0.11.0 R3.a', stopAt);
    assert.ok(stopAt > 0 && endAt > stopAt, 'the stop helper is one identifiable region');
    const stopBody = src.slice(stopAt, endAt);
    const stopped = stopBody.indexOf('await recorder.stop()');
    const uri = stopBody.indexOf('return recorder.uri;');
    assert.ok(stopped > 0, 'stop is still awaited');
    assert.ok(uri > stopped, 'the uri is read AFTER stop finalised the file');
    // The read is on the valid side of the only call that can commit a render / release the recorder.
    const between = stopBody.slice(stopped + 'await recorder.stop()'.length, uri);
    for (const forbidden of ['setVoice(', 'setDraft(', 'commitDraft(', 'dataUrlFromUri(', 'submitTurn(']) {
      assert.ok(!between.includes(forbidden), `nothing (${forbidden}) may run between stop and the uri read`);
    }
    assert.ok(!/catch \{\s*\/\* a recorder that never started/.test(stopBody), 'stop errors are no longer swallowed');
    assert.match(stopBody, /voiceStageFailure\('stop'/);
    assert.match(stopBody, /voiceStageFailure\('uri'/);

    const sendAt = src.indexOf('const endVoice = useCallback');
    const sendEnd = src.indexOf('0.11.0 R3 — tap mode', sendAt);
    assert.ok(sendAt > 0 && sendEnd > sendAt, 'endVoice is one identifiable region');
    const send = src.slice(sendAt, sendEnd);
    assert.match(send, /uri = await stopRecorder\(\)/, 'endVoice consumes the value captured by stopRecorder');
    assert.ok(!/recorder\.uri/.test(send), 'and never reads the recorder again after the stop');
    assert.match(send, /reportVoiceFailure\('stop'/, 'a stop failure names stop');
    assert.match(send, /reportVoiceFailure\('uri'/, 'a missing uri names uri');
    assert.match(send, /reportVoiceFailure\('read'/, 'a failed / empty read names read');
    assert.match(send, /stageFailed\('attach'/, 'an attach refusal names attach');
    assert.match(send, /reportVoiceFailure\('submit'/, 'a synchronous submit throw names submit');
    const submitAt = send.indexOf('await submitTurn(');
    const clearAt = send.indexOf('commitDraft()');
    assert.ok(submitAt > 0 && clearAt > submitAt, 'the caption/draft is cleared only AFTER the turn landed');
  });

  test('0.19.2 V3: the watchman ends a recording AT the maximum, never after it', () => {
    const t0 = 1_700_000_000_000;
    const live = beginRecording(IDLE_RECORDING, t0);
    assert.equal(voiceWatchdogDelayMs(IDLE_RECORDING, t0), null, 'idle has nothing to end');
    assert.equal(voiceWatchdogDelayMs(live, t0), MAX_DURATION_MS, 'the timer is armed for the whole maximum');
    assert.equal(shouldEndVoiceAtMax(live, t0 + MAX_DURATION_MS - 1), false, 'one ms early is still live');
    assert.equal(shouldEndVoiceAtMax(live, t0 + MAX_DURATION_MS), true, 'AT the maximum it must end');
    assert.equal(shouldEndVoiceAtMax(live, t0 + MAX_DURATION_MS * 3), true, 'past it still ends — never keeps running');
    assert.equal(voiceWatchdogDelayMs(live, t0 + MAX_DURATION_MS * 3), 0, 'an overdue timer fires now, never negative');
    // A slide/cancel phase is still a live recorder, so the maximum still applies.
    assert.equal(shouldEndVoiceAtMax(updateSlide(live, CANCEL_DX), t0 + MAX_DURATION_MS), true);
    // A clock that jumps backwards cannot buy more than one maximum.
    assert.equal(voiceWatchdogDelayMs(live, t0 - 60_000), MAX_DURATION_MS);
  });

  test('0.19.2 V3: a non-idle phase is a STUCK recording, not a second note', () => {
    assert.equal(shouldResetStuckVoice(IDLE_RECORDING), false, 'idle starts normally');
    assert.equal(shouldResetStuckVoice(beginRecording(IDLE_RECORDING, 1)), true, 'a live recording is reset on a new press');
    assert.equal(
      shouldResetStuckVoice(updateSlide(beginRecording(IDLE_RECORDING, 1), CANCEL_DX)),
      true,
      'cancelling is stuck too — no release ended it',
    );
    const en = stringsFor('en').thread.voice;
    const pt = stringsFor('pt').thread.voice;
    assert.ok(en.stuckReset.trim().length > 20, 'the recovery is SAID, not silent');
    assert.ok(pt.stuckReset.trim().length > 20, 'and it has its own PT sentence');
    assert.notEqual(en.stuckReset, pt.stuckReset);
    assert.ok(en.busy.trim().length > 20 && pt.busy.trim().length > 20, 'the not-startable case is visible too');
  });

  test('0.19.2 V4: both pan exits end the recording, and a non-idle begin HEALS instead of dropping the press', () => {
    const src = threadSource();
    const panAt = src.indexOf('const slidePan = useMemo');
    const panEnd = src.indexOf('const cancelVoice', panAt);
    assert.ok(panAt > 0 && panEnd > panAt, 'the pan responder is one identifiable region');
    const pan = src.slice(panAt, panEnd);
    assert.match(pan, /onPanResponderRelease: \(\) => \{\s*void endVoice\(\);\s*\}/, 'release ends it');
    assert.match(pan, /onPanResponderTerminate: \(\) => \{\s*void endVoice\(\);\s*\}/, 'termination ends it');
    assert.match(pan, /onPanResponderTerminationRequest: \(\) => true/, 'the termination request is explicit');
    // The no-pan path stays exactly as it was: the Pressable owns that release.
    assert.match(src, /onPressOut=\{micMode === 'hold' \? \(\) => void endVoice\(\) : undefined\}/);

    const beginAt = src.indexOf('const beginVoice = useCallback');
    const beginEnd = src.indexOf('const slidePan = useMemo', beginAt);
    const begin = src.slice(beginAt, beginEnd);
    assert.match(begin, /shouldResetStuckVoice\(voiceRef\.current\)/, 'a stuck phase is detected');
    assert.match(begin, /await endVoice\(\{ cancel: true \}\)/, 'it is stopped through the one release path');
    assert.match(begin, /t\.thread\.voice\.stuckReset/, 'and the recovery is visible');
    assert.match(begin, /t\.thread\.voice\.busy/, 'the streaming/stop guard also says something');
    assert.ok(
      !/if \(voice\.phase !== 'idle'[^;]*\)\s*return;/.test(begin),
      'the silent non-idle return is gone',
    );
  });

  test('0.19.2 V4: the watchman timer is armed from the pure rule and cleared on every exit', () => {
    const src = threadSource();
    const timerAt = src.indexOf('const remaining = voiceWatchdogDelayMs');
    const timerEnd = src.indexOf('const cancelVoice', timerAt);
    assert.ok(timerAt > 0 && timerEnd > timerAt, 'the watchman effect is one identifiable region');
    const effect = src.slice(timerAt, timerEnd);
    assert.match(effect, /voiceWatchdogDelayMs\(voice, Date\.now\(\)\)/, 'the delay comes from the pure decision');
    assert.match(effect, /if \(remaining === null\) return undefined;/, 'idle arms no timer');
    assert.match(effect, /const timer = setTimeout\(\(\) => \{[\s\S]*?void endVoice\(\);[\s\S]*?\}, remaining\);/, 'the maximum releases it');
    assert.match(effect, /return \(\) => clearTimeout\(timer\);/, 'cleanup covers idle, new recording, unmount, re-run');
  });

  test('0.11.0 R1: the ref travels with the turn — the WIRE text carries it, the screen does not', async () => {
    // The suite's ambient language is PT; the labels below are the EN ones, read in EN.
    await inLanguage('en', () => {
    // (a) the composition, executable. `file.attach` stages the bytes and queues NOTHING (unlike
    //     `image.attach_bytes`, whose queue the next submit consumes), so the reply's `@file:` ref has
    //     to ride the message text. An empty caption drops out; the ref survives.
    assert.equal(
      wireTextFor('look at this', ['@file:/home/x/report.pdf']),
      'look at this\n@file:/home/x/report.pdf',
    );
    assert.equal(
      wireTextFor('', ['@file:/home/x/voice-1.m4a']),
      '@file:/home/x/voice-1.m4a',
      'a voice note has NO caption — the ref is the whole message',
    );
    assert.equal(wireTextFor('hi', []), 'hi', 'and a plain message is untouched');
    assert.equal(wireTextFor('  ', []), '', 'whitespace is not a message');
    assert.equal(wireTextFor('caption', ['', '  ']), 'caption', 'an empty ref cannot blank the wire text');
    assert.equal(wireTextFor('c', ['@file:a', '@file:b']), 'c\n@file:a\n@file:b', 'one ref per line');
    // (b) the DISPLAY text is not the wire text, and is never blank
    const voice = [{ name: 'voice-1.m4a', kind: 'file' }];
    assert.equal(liveLabelFor('', voice), 'Voice note', 'the bubble says what it is');
    assert.equal(liveLabelFor('  ', voice), 'Voice note');
    assert.equal(liveLabelFor('have a listen', voice), 'have a listen', 'a caption wins');
    assert.equal(liveLabelFor('', [{ name: 'report.pdf', kind: 'file' }]), 'report.pdf');
    for (const label of [liveLabelFor('', voice), liveLabelFor('', [{ name: 'a.pdf', kind: 'file' }])]) {
      assert.ok(!label.includes('@file:'), 'no user ever reads a ref in their own bubble');
    }
    // (c) the SCREEN collects the reply's refText and streams the COMPOSED text
    const src = threadSource();
    assert.match(src, /const attached = await backend\.attachFile\(sessionId, item\.dataUrl, item\.name, profile\);/);
    assert.match(src, /if \(attached\.refText\) refs\.push\(attached\.refText\)/);
    assert.match(src, /wireTextFor\(input\.text, refs\)/, 'the wire text is what chatStream receives');
    assert.match(src, /setLive\(\{ user: liveLabelFor\(input\.text, input\.attachments\), text: '' \}\)/);
    assert.ok(
      !/else await backend\.attachFile\(/.test(src),
      'the call that threw the reply away is gone',
    );
    // R1.a — the guard stays a guard: with an empty wire text the turn would still carry nothing
    assert.match(src, /if \(\(!text && !staged\.length\) \|\| streaming \|\| !sessionId\) return;/);
      // R1.b — no server change: the client is the side that was wrong
      assert.ok(!/methods_prompt|tui_gateway/.test(src), 'nothing here reaches into the server');
    });
  });

  test('0.11.0 R1: the dead string is alive — the voice note says so in both tables', () => {
    // `t.thread.voice.sending` was declared in 0.9.0 Phase H and referenced NOWHERE. It is what keeps
    // the live bubble from being blank for a note that has no caption.
    assert.ok(stringsFor('en').thread.voice.sending.trim().length > 0);
    assert.ok(stringsFor('pt').thread.voice.sending.trim().length > 0);
    const src = readFileSync(join(process.cwd(), 'src', 'logic', 'attachments.ts'), 'utf8');
    assert.match(src, /isVoiceNote\(first\.name\) \? t\.thread\.voice\.sending/, 'chosen for a voice note');
    assert.match(threadSource(), /liveLabelFor\(/, 'and the composer consumes it through that label');
  });

  test('0.11.0 R2: the two pickers exist, the disabled row is gone, and a pick goes through stage()', () => {
    // The dependency LIST is the load-bearing evidence — a declared module that is imported lazily
    // shows zero bundle matches (`expo-clipboard` does exactly that), so a grep proves nothing.
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    for (const name of ['expo-document-picker', 'expo-image-picker']) {
      assert.ok(pkg.dependencies[name], `${name} is declared`);
      assert.match(pkg.dependencies[name], /^~57\./, 'from this SDK, never a floating version');
    }
    assert.ok(!pkg.dependencies['react-native-document-picker'], 'and no third-party picker');
    const app = JSON.parse(readFileSync(join(process.cwd(), 'app.json'), 'utf8')) as {
      expo: { plugins: unknown[]; ios: { infoPlist: Record<string, string> } };
    };
    assert.ok(app.expo.plugins.includes('expo-document-picker'), 'the document picker is registered');
    assert.ok(
      app.expo.plugins.some((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-image-picker'),
      'the photo-library picker is registered',
    );
    assert.match(app.expo.ios.infoPlist.NSPhotoLibraryUsageDescription ?? '', /photo library/i);
    // the rows: document RE-ENABLED, photo-library ADDED
    assert.deepEqual(attachRowIds(), ['camera', 'photo', 'document', 'clipboard']);
    const src = threadSource();
    assert.ok(!/disabled: true/.test(src), 'the document row is no longer disabled');
    assert.ok(!/documentReason/.test(src), 'and its "not built yet" apology is gone with it');
    // a picked file/photo becomes a stage() input — through the ONE existing door
    assert.match(src, /const dataUrl = await dataUrlFromUri\(asset\.uri, mime\);/);
    assert.match(src, /addStaged\(\{ name: asset\.name \|\| 'file', dataUrl, mime \}\)/);
    assert.match(src, /addStaged\(\{ name, dataUrl, mime \}\)/);
    assert.match(src, /const result = stage\(staged, input, /, 'and `stage()` is still the one door with the one cap');
    // THE SIZE IS CHECKED BEFORE THE BYTES ARE READ (reading first and refusing after is an OOM)
    for (const [open, label] of [['const pickDocument', 'file'], ['const pickPhoto', 'photo']] as const) {
      const at = src.indexOf(open);
      assert.ok(at > 0, `${label} picker exists`);
      const sizeAt = src.indexOf('ATTACHMENT_MAX_BYTES', at);
      const readAt = src.indexOf('dataUrlFromUri(asset.uri, mime)', at);
      assert.ok(sizeAt > at, `${label}: the reported size is checked`);
      assert.ok(readAt > at && sizeAt < readAt, `${label}: …BEFORE the bytes are read`);
    }
    // a refused permission is a SENTENCE, never a crash
    assert.match(src, /setAttachNote\(t\.thread\.attach\.photoDenied\)/);
    // ONE staging path: neither picker touches the strip state directly
    const picksAt = src.indexOf('const pickDocument');
    const picksEnd = src.indexOf('/** The menu closes', picksAt);
    assert.ok(picksEnd > picksAt, 'the marker was found — an unfound marker must never widen the window');
    const picks = src.slice(picksAt, picksEnd);
    assert.ok(!/setStaged\(/.test(picks), 'no direct setStaged — the strip, unstage and the send loop still work');
  });

  test('0.11.0 R2: labelOf cannot mislabel — every row resolves its OWN label', () => {
    const en = stringsFor('en');
    const labels = new Set<string>();
    for (const row of ATTACH_ROWS) {
      const key = attachLabelKey(row.id);
      assert.equal(key, row.id, `${row.id} is labelled through its own key, not a positional fallback`);
      const words = en.thread.attach[key as keyof typeof en.thread.attach];
      assert.ok(typeof words === 'string' && words.trim().length > 0, `${row.id} has words`);
      labels.add(words as string);
    }
    assert.equal(labels.size, ATTACH_ROWS.length, 'no two rows share a label');
    assert.equal(attachLabelKey('nope'), null, 'an unknown key gets NULL, never another row\'s words');
    const src = threadSource();
    assert.ok(!/else t\.thread\.attach\.document/.test(src), 'the chain ending in `document` is gone');
    assert.match(src, /const labelKey = attachLabelKey\(key\);/);
    assert.match(src, /entries=\{ATTACH_ROWS\.map\(/);
    assert.match(src, /labelOf=\{attachLabelOf\}/);
  });

  test('0.11.0 R3: the mic mode is a DEVICE-LOCAL setting, and the default is the requested one', () => {
    assert.equal(DEFAULT_MIC_MODE, 'tap', 'the behaviour he asked for');
    assert.equal(DEFAULT_SETTINGS.micMode, 'tap');
    assert.equal(normalizeMicMode('hold'), 'hold');
    assert.equal(normalizeMicMode(undefined), 'tap', 'an older blob loads on the default');
    assert.equal(normalizeMicMode('nonsense'), 'tap');
    const hold = micModeEntry('hold');
    assert.equal(hold.labelKey, 'micHold');
    assert.equal(hold.helpKey, 'micHoldHelp', 'each option explains ITSELF, not the other one');
    assert.equal(MIC_MODES[0].id, 'tap', 'the default is drawn first');
    // the SPLIT the page promises: a phone gesture cannot be portable
    assert.ok((DEVICE_LOCAL_SETTING_IDS as readonly string[]).includes('micMode'));
    assert.equal(scopeOfSetting('micMode'), 'device-local');
    // and the row it lives on stops claiming to be purely portable, naming the exception instead
    assert.equal(scopeOfRow('agent'), 'mixed');
    assert.match(stringsFor('en').settings.pages.agentHelp, /microphone/i);
    assert.match(stringsFor('en').settings.pages.agentHelp, /this phone/i);
    assert.ok(stringsFor('pt').settings.micMode.trim().length > 0, 'both tables');
    // the control: two options, saving on tap (pedro-app-defaults: no Save button for one field)
    const code = settingsCode();
    assert.match(code, /MIC_MODES\.map\(/);
    assert.match(code, /update\(\{ micMode: mode\.id \}\)/);
    assert.match(code, /t\.settings\[micModeEntry\(form\.micMode\)\.helpKey\]/);
  });

  test('0.11.0 R3: the icon follows the GESTURE, cancel is reachable, and stopping SENDS', () => {
    const src = threadSource();
    // the glyph is a function of (mode, phase) — never of the mode alone
    assert.match(src, /micMode === 'tap' && voice\.phase !== 'idle' \? 'stop' : 'mic-outline'/);
    assert.match(src, /micMode === 'tap' && voice\.phase !== 'idle' && styles\.micButtonStop/);
    // tap: one tap starts, the next stops
    assert.match(
      src,
      /onPress=\{micMode === 'tap' \? \(\) => \(voice\.phase === 'idle' \? void beginVoice\(\) : void endVoice\(\)\) : \(\) => undefined\}/,
    );
    // hold: the gesture is unchanged, and the SLIDE is now wired (R3.a)
    assert.match(src, /\.\.\.\(micMode === 'hold' \? slidePan\.panHandlers : \{\}\)/);
    assert.match(src, /setVoice\(\(current\) => updateSlide\(current, gesture\.dx\)\)/);
    // tap mode needs an explicit cancel — there is no drag to cancel with
    assert.match(src, /onPress=\{cancelVoice\}/);
    assert.match(src, /void endVoice\(\{ cancel: true \}\)/);
    // STOPPING SENDS: the note goes to submitTurn, never into the strip
    const endAt = src.indexOf('const endVoice');
    const endBlock = src.slice(endAt, src.indexOf('0.11.0 R3 — tap mode', endAt));
    assert.match(endBlock, /await submitTurn\(\{/, 'a completed recording reaches the send path');
    assert.ok(!/setStaged\(/.test(endBlock), 'a recorded note is never staged in the strip again');
    // R3.c — the recorder's lifecycle is untouched: a mode is not a phase
    assert.ok(!/VoicePhase/.test(src), 'no new phase was added');
    assert.match(readFileSync(join(process.cwd(), 'src', 'logic', 'voice.ts'), 'utf8'), /export type VoicePhase = 'idle' \| 'recording' \| 'cancelling';/);
  });

  test('0.11.0 R3: a slide past the cancel point CANCELS instead of sending', () => {
    // The arithmetic was finished in 0.9.0 and unreachable: `updateSlide` had no caller. This pins the
    // outcome the wiring now produces.
    const t0 = 1_700_000_000_000;
    const held = beginRecording(IDLE_RECORDING, t0);
    assert.equal(updateSlide(held, CANCEL_DX).phase, 'cancelling', 'the cancel point arms the phase');
    const slid = updateSlide(held, CANCEL_DX - 1);
    assert.equal(slideLabel(slid), 'cancelling', 'and the bar flips its label — the whole affordance');
    assert.deepEqual(releaseRecording(slid, t0 + 4_000), { kind: 'cancel', reason: 'slid' });
    // a release without a slide still sends
    assert.equal(releaseRecording(updateSlide(held, -10), t0 + 4_000).kind, 'send');
  });

  test('0.11.0 R4: expo-file-system is DECLARED, and there is ONE read implementation', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const declared = pkg.dependencies['expo-file-system'];
    assert.ok(declared, 'the voice path rests on a DECLARED package, not a transitive one');
    assert.match(declared, /^~57\./);
    const installed = JSON.parse(
      readFileSync(join(process.cwd(), 'node_modules', 'expo-file-system', 'package.json'), 'utf8'),
    ) as { version: string };
    assert.equal(declared.replace(/^[~^]/, ''), installed.version, 'declared at the version installed');
    // ONE read implementation, shared by the voice note and by both pickers
    const src = threadSource();
    assert.equal((src.match(/await import\('expo-file-system'\)/g) ?? []).length, 1, 'one dynamic import');
    assert.equal((src.match(/new File\(uri\)\.base64\(\)/g) ?? []).length, 1, 'one read');
    assert.match(src, /const dataUrlFromUri = useCallback/);
    assert.match(src, /dataUrlFromUri\(uri, VOICE_MIME\)/, 'the voice note goes through it too');
  });

  /** Wait for the socket's frames to be parsed and handled (the client parses on its own turn). */
  const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

  test('0.11.0 R5: the menu is the gateway list itself, served over the socket the app already holds', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-slash', { title: 'Slash', profile: 'default' })],
      slashItems: [
        { text: '/help', display: '/help', meta: 'show help', kind: 'command' },
        { text: '/model', display: '/model', meta: 'choose a model', kind: 'command' },
        { text: '/skills', display: '/skills', meta: 'list skills', kind: 'skill' },
      ],
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    // (a) the server's OWN gate: a draft that does not start with `/` is answered with nothing
    assert.deepEqual((await backend.completeSlash('sess-slash', 'hello /help', 'default')).items, []);
    // (b) a `/` query comes back as rows plus the splice index — and the response IS the server's shape
    const answer = await backend.completeSlash('sess-slash', '/he', 'default');
    assert.deepEqual(answer.items.map((item) => item.text), ['/help']);
    assert.equal(answer.items[0].kind, 'command');
    assert.equal(answer.items[0].display, '/help');
    assert.equal(answer.replaceFrom, 1, 'the splice index is the server\'s, not recomputed here');
    // …over the SHARED socket: one connection for the completer (§10.10)
    assert.equal(mock.connections, 1, 'ONE socket for the completer');
    assert.deepEqual(
      mock.rpcCalls.filter((call) => call.method === 'complete.slash').map((call) => call.params),
      [
        { text: 'hello /help', session_id: 'sess-slash', profile: 'default' },
        { text: '/he', session_id: 'sess-slash', profile: 'default' },
      ],
    );
    // (c) the argument stage: the token after the space is completed, and the index follows the space
    const args = await backend.completeSlash('sess-slash', '/model g', 'default');
    assert.equal(args.replaceFrom, '/model '.length, 'the index moves to the argument');
    // (d) a skill is offered by the SAME call, with its own kind — no second request path
    const skills = await backend.completeSlash('sess-slash', '/sk', 'default');
    assert.deepEqual(skills.items.map((item) => item.kind), ['skill']);
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R5: insert-does-not-send, last-write-wins, and the caret rule — the rails', () => {
    // the query rule, executable
    assert.equal(slashQueryOf('/he', true), '/he');
    assert.equal(slashQueryOf('/he', false), null, 'the caret must be at the END — replace_from is computed from there');
    assert.equal(slashQueryOf('hello /help', true), null, 'a mid-sentence slash produces NO request at all');
    assert.equal(slashQueryOf('  /he', true), null, 'and neither does a draft that only looks like one');
    assert.equal(slashQueryOf('', true), null);
    // the splice, at the server's index — the cases are the gateway's OWN client's cases
    // (`ui-tui/src/__tests__/completionApply.test.ts`), because both clients must insert identically
    assert.equal(spliceCompletion('/he', 1, '/help'), '/help', 'a bare token is replaced, not doubled up');
    assert.equal(spliceCompletion('/ex', 1, 'exit'), '/exit', 'a BARE row keeps the typed slash');
    assert.equal(spliceCompletion('ex', 0, '/exit'), '/exit', 'and a slash row keeps it for a slashless input');
    assert.equal(spliceCompletion('/model g', 7, 'gpt-4'), '/model gpt-4', 'an argument is completed in place');
    assert.equal(spliceCompletion('/he', 99, 'X'), '/heX', 'an index past the end is clamped, never a hole');
    assert.equal(spliceCompletion('/he', -5, 'X'), 'X', 'and a negative one replaces the whole draft, never eats the start');
    assert.equal(spliceIndexFor('/he', 'nonsense'), 1, 'junk falls back to the documented token rule');
    // last-write-wins, executable: a slower EARLIER answer is dropped
    assert.equal(isStaleAnswer(1, 2), true);
    assert.equal(isStaleAnswer(2, 2), false);
    assert.equal(isStaleAnswer(3, 2), false);
    const src = threadSource();
    assert.match(src, /if \(isStaleAnswer\(seq, slashSeq\.current\)\) return;/, 'the then-branch drops stale answers');
    assert.match(src, /if \(!isStaleAnswer\(seq, slashSeq\.current\)\) setSlash\(null\)/, 'and so does the catch');
    assert.match(src, /SLASH_DEBOUNCE_MS/, 'debounced — a keystroke is not a request');
    assert.match(src, /setTimeout\(/, 'and the timer is what debounces it');
    // tapping INSERTS and re-queries; it never sends
    const applyAt = src.indexOf('const applySlashItem');
    const applyEnd = src.indexOf('0.11.0 R6 (approach A', applyAt);
    assert.ok(applyEnd > applyAt, 'the block marker was found — an unfound marker must never widen the window');
    const applyBlock = src.slice(applyAt, applyEnd);
    assert.ok(applyBlock.length < 1200, 'the window is the one function, not the rest of the file');
    assert.match(applyBlock, /spliceCompletion\(draft,/);
    assert.match(applyBlock, /setDraft\(next\)/);
    assert.match(applyBlock, /querySlash\(next\)/, 'the re-query is what surfaces an argument stage');
    assert.ok(!/send\(/.test(applyBlock), 'a tap does not send');
    // dismissal: on blur, and whenever the draft stops being a `/` query
    // 0.18.0 — the blur handler now also flushes the persisted draft, so the rule is asserted on what
    // the handler DOES (still dismisses) rather than on the handler's exact spelling.
    const blurAt = src.indexOf('onBlur={() => {');
    assert.ok(blurAt > 0, 'the composer still has a blur handler');
    const blurBlock = src.slice(blurAt, src.indexOf('placeholder=', blurAt));
    assert.ok(blurBlock.length < 400, 'the window is the handler, not the rest of the file');
    assert.match(blurBlock, /dismissSlash\(\)/, 'a blur DISMISSES the menu');
    assert.match(src, /caretAtEnd\.current = event\.nativeEvent\.selection\.end >= draftRef\.current\.length/);
    // a backend that cannot answer CLOSES the menu silently — never an error card
    assert.match(src, /\.catch\(\(\) => \{/);
    assert.ok(!/setAttachNote/.test(src.slice(src.indexOf('const querySlash'), src.indexOf('const applySlashItem'))));
    // the rows draw the server's own words, grouped by the server's own `kind`
    assert.match(src, /item\.kind === 'skill' \? t\.thread\.slash\.skills : t\.thread\.slash\.commands/);
  });

  test('0.11.0 R6: a leading `/` RUNS a command, and opens NO stream', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-cmd', { title: 'Cmd', profile: 'default' })],
      slashExec: { output: 'the help text' },
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const result = await backend.runSlashCommand('sess-cmd', '/help', 'default');
    assert.equal(result.output, 'the help text');
    const methods = turnCalls(mock).map((call) => call.method);
    assert.deepEqual(methods, ['slash.exec'], 'slash.exec FIRST');
    assert.ok(!methods.includes('prompt.submit'), '§R6.b — a command turn never submits a prompt');
    assert.ok(!methods.includes('chatStream'), 'and it opens no stream');
    assert.equal(turnCalls(mock)[0].params.command, '/help', 'the command travels whole, slash included');
    assert.equal(turnCalls(mock)[0].params.session_id, 'sess-cmd');
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R6: the documented 4018 refusal is retried ONCE through command.dispatch', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-cmd', { profile: 'default' })],
      slashExec: { refuse4018: true, dispatch: { output: 'the skill ran' } },
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const result = await backend.runSlashCommand('sess-cmd', '/skills list', 'default');
    assert.equal(result.output, 'the skill ran');
    assert.deepEqual(
      turnCalls(mock).map((call) => call.method),
      ['slash.exec', 'command.dispatch'],
      'exactly one retry — the skill path only',
    );
    const dispatch = turnCalls(mock)[1].params;
    assert.equal(dispatch.name, 'skills', 'the name, without the slash');
    assert.equal(dispatch.arg, 'list', 'and the argument split off');
    // the payload was NOT `{output}`… it was, here; the renderer accepts both (see `commandText`)
    assert.ok(typeof dispatch.session_id === 'string');
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R6: any OTHER failure is reported, never retried', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-cmd', { profile: 'default' })],
      slashExec: { error: { code: 5030, message: 'the slash worker died' } },
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    await expectApiError(
      () => backend.runSlashCommand('sess-cmd', '/help', 'default'),
      (error) => assert.equal(error.status, 5030),
    );
    assert.deepEqual(turnCalls(mock).map((call) => call.method), ['slash.exec'], 'no retry for anything but 4018');
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R6: the outcome lands in the card that already exists, and a mid-sentence / is text', () => {
    const src = threadSource();
    const runAt = src.indexOf('const runCommand');
    const runEnd = src.indexOf('0.11.0 R6.a/R7.e', runAt);
    assert.ok(runEnd > runAt, 'the block marker was found — an unfound marker must never widen the window');
    const runBlock = src.slice(runAt, runEnd);
    assert.ok(runBlock.length < 1200, 'the window is the one function, not the rest of the file');
    assert.match(runBlock, /await backend\.runSlashCommand\(sessionId, command, profile\)/);
    assert.match(runBlock, /setAttachNote\(result\.output \|\| t\.thread\.slash\.noOutput\)/, 'the EXISTING notice slot');
    assert.match(runBlock, /setAttachNote\(t\.thread\.slash\.failed\(normalizeError\(error\)\.message\)\)/, 'a failure is SAID');
    assert.ok(!/setStreaming/.test(runBlock), '§R6.b — no stream, so the composer is never left disabled');
    assert.ok(!/setLive/.test(runBlock), 'and no live bubble behind a stream that never started');
    // §R6.d — only the FIRST token counts: a mid-sentence slash is an ordinary prompt
    const sendAt = src.indexOf('const send = useCallback');
    const sendBlock = src.slice(sendAt, src.indexOf('const stop = useCallback', sendAt));
    assert.match(sendBlock, /if \(text\.startsWith\('\/'\)\) \{/, 'the interception is on the FIRST character');
    assert.ok(
      sendBlock.indexOf('(!text && !staged.length)') < sendBlock.indexOf("text.startsWith('/')"),
      '§R6.a — the guard runs FIRST',
    );
    assert.ok(!/includes\('\/'\)/.test(sendBlock), 'never a substring test');
    // and no fourth ThreadItem kind was invented (approach B was declined)
    assert.match(readFileSync(join(process.cwd(), 'src', 'logic', 'thread.ts'), 'utf8'), /kind: 'tools'/);
    assert.ok(!/kind: 'command'/.test(readFileSync(join(process.cwd(), 'src', 'logic', 'thread.ts'), 'utf8')));
  });

  test('0.11.0 R7: the thread subscribes to its OWN session, on the socket it sends on', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-watch', { title: 'Live', profile: 'default' })],
      replayEpoch: 'ep-1',
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const seen = { deltas: [] as string[], reasoning: [] as string[], finals: [] as string[], tools: 0 };
    const handle = await backend.watchSession(
      'sess-watch',
      {
        onDelta: (text) => seen.deltas.push(text),
        onReasoning: (text) => seen.reasoning.push(text),
        onFinal: (text) => seen.finals.push(text),
        onTool: () => {
          seen.tools += 1;
        },
      },
      'default',
    );
    // (a) it ATTACHED, with `omit_messages` — this device already read the history over REST
    const activate = mock.rpcCalls.find((call) => call.method === 'session.activate');
    assert.ok(activate, 'the screen attached to its own session');
    assert.deepEqual(activate.params, { session_id: 'sess-watch', omit_messages: true, profile: 'default' });
    assert.equal(mock.connections, 1, 'ONE socket (§10.11)');
    // (b) a frame for THIS session paints; a frame for ANOTHER session changes nothing
    mock.push('message.delta', { text: 'olá' }, 'sess-watch');
    mock.push('message.delta', { text: 'NÃO' }, 'outra-sessao');
    // (c) reasoning paints live; `thinking.delta` does NOT (it is the status channel)
    mock.push('reasoning.delta', { text: 'a pensar…' }, 'sess-watch');
    mock.push('thinking.delta', { text: 'spinner' }, 'sess-watch');
    mock.push('tool.start', { tool_call_id: 't1', name: 'read_file', arguments: '{}' }, 'sess-watch');
    mock.push('message.complete', { text: 'olá!' }, 'sess-watch');
    await settle();
    assert.deepEqual(seen.deltas, ['olá'], 'only the watched session paints');
    assert.deepEqual(seen.reasoning, ['a pensar…'], 'reasoning.delta paints; thinking.delta is dropped');
    assert.deepEqual(seen.finals, ['olá!']);
    assert.equal(seen.tools, 1);
    // (d) the unsubscribe removes the listener: nothing more arrives
    handle.close();
    mock.push('message.delta', { text: 'já não' }, 'sess-watch');
    await settle();
    assert.deepEqual(seen.deltas, ['olá'], 'a dropped subscription is a dropped subscription');
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R7: catch-up replays from the watermark — and a HOLEY replay is never stitched', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-watch', { profile: 'default' })],
      replayEpoch: 'ep-1',
      // The ring is past its window: the answer says so AND carries a frame that must NOT be applied.
      eventsSince: {
        truncated: true,
        latest_seq: 999,
        events: [{ type: 'message.delta', payload: { text: 'X' }, session_id: 'sess-watch', seq: 998 }],
      },
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const seen = { deltas: [] as string[], refetch: [] as string[] };
    await backend.watchSession(
      'sess-watch',
      {
        onDelta: (text) => seen.deltas.push(text),
        onRefetch: (reason) => seen.refetch.push(reason),
      },
      'default',
    );
    // the watermark advances with a frame the socket carried
    mock.push('message.delta', { text: 'uma' }, 'sess-watch');
    await settle();
    assert.deepEqual(seen.deltas, ['uma']);
    // a reconnect: the first frame of the new connection is `gateway.ready`, same epoch
    mock.push('gateway.ready', { replay_epoch: 'ep-1' });
    await settle();
    const since = mock.rpcCalls.find((call) => call.method === 'session.events.since');
    assert.ok(since, 'the reconnect asked for the replay');
    assert.ok(Number(since.params.last_seen) > 0, 'from the highest seq it saw, not from zero');
    assert.deepEqual(seen.refetch, ['truncated'], 'past the window → REFETCH');
    assert.deepEqual(seen.deltas, ['uma'], 'and the holey replay was NOT applied');
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R7: a changed replay EPOCH resets the watermark and refetches', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-watch', { profile: 'default' })],
      replayEpoch: 'ep-1',
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const seen = { refetch: [] as string[] };
    await backend.watchSession('sess-watch', { onRefetch: (reason) => seen.refetch.push(reason) }, 'default');
    mock.push('message.delta', { text: 'uma' }, 'sess-watch');
    await settle();
    const before = mock.rpcCalls.filter((call) => call.method === 'session.events.since').length;
    // the gateway RESTARTED: a new process, a new epoch — this device's seq means nothing any more
    mock.push('gateway.ready', { replay_epoch: 'ep-2' });
    await settle();
    assert.deepEqual(seen.refetch, ['epoch']);
    assert.equal(
      mock.rpcCalls.filter((call) => call.method === 'session.events.since').length,
      before,
      'the watermark was reset, so there is nothing to replay from',
    );
    backend.dispose();
    await mock.close();
  });

  test('0.11.0 R7: a refused attach is not an error card', async () => {
    // 4007 → fall back to `session.resume`
    const refreshed = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-watch', { profile: 'default' })],
      replayEpoch: 'ep-1',
      activateRefusal: 4007,
    });
    await refreshed.listen();
    const first = createBackend(settingsFor(refreshed.url, { apiKey: DASH_BEARER }));
    const unavailable: string[] = [];
    await first.watchSession('sess-watch', { onUnavailable: () => unavailable.push('x') }, 'default');
    assert.ok(
      refreshed.rpcCalls.some((call) => call.method === 'session.resume'),
      '4007 means "retry resume", and that is what it does',
    );
    assert.deepEqual(unavailable, [], 'and it is not reported as broken');
    first.dispose();
    await refreshed.close();

    // 4009 → retry `session.activate` once, and only then give up — still without an error card
    const settling = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      profiles: [profileFixture('default')],
      sessions: [sessionFixture('sess-watch', { profile: 'default' })],
      replayEpoch: 'ep-1',
      activateRefusal: 4009,
    });
    await settling.listen();
    const second = createBackend(settingsFor(settling.url, { apiKey: DASH_BEARER }));
    const told: string[] = [];
    await second.watchSession('sess-watch', { onUnavailable: () => told.push('x') }, 'default');
    assert.equal(
      settling.rpcCalls.filter((call) => call.method === 'session.activate').length,
      2,
      '4009 is retried exactly once',
    );
    assert.deepEqual(told, ['x'], 'and the caller is told to keep the thread readable, not shown an error');
    second.dispose();
    await settling.close();
  });

  test('0.11.0 R7: an incomplete turn is NOT a success, and the turn rides the shared socket', () => {
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    // §R7.c — `sawCompletion` was computed and thrown away. (Checked in CODE: the comment above the
    // function quotes the old `void sawCompletion` on purpose, so a bare grep would report the fix as
    // the bug.)
    const codeLines = backendSrc
      .split('\n')
      .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'));
    assert.ok(
      !codeLines.some((line) => line.includes('void sawCompletion')),
      'the value is no longer discarded',
    );
    assert.match(backendSrc, /sawCompletion = true;/);
    assert.match(backendSrc, /if \(!settled && !sawCompletion\) finish\(true\)/, 'a dead socket mid-turn aborts');
    // §10.11 — ONE connection for the whole screen
    assert.equal((backendSrc.match(/client\.connect\(/g) ?? []).length, 1, 'exactly one connect() call');
    const turn = backendSrc.slice(
      backendSrc.indexOf("chatStream(sessionId, text, handlers, profile = '')"),
      backendSrc.indexOf('async watchSession('),
    );
    assert.ok(turn.length > 500, 'the slice really is the implementation, not an interface declaration');
    assert.match(turn, /live = await shared\(\)/, 'the turn submits on the shared socket');
    assert.ok(!/client\.connect\(/.test(turn), 'and never opens its own');
    assert.match(turn, /routeEvent\(event, handlers\)/, 'the frame vocabulary lives in ONE place');
    // §15 — `thinking.delta` stays dropped; `reasoning.delta` is wired
    assert.match(backendSrc, /case 'reasoning\.delta':/);
    assert.ok(!/case 'thinking\.delta':/.test(backendSrc), 'the status channel is not reasoning');
  });

  test('0.11.0 R7: the subscription is FOCUS-SCOPED, and always dropped', () => {
    const src = threadSource();
    assert.match(src, /useFocusEffect\(/, 'attach on focus');
    assert.match(src, /const handle = await backend\.watchSession|\.watchSession\(\s*sessionId,/, 'on the screen\'s own backend');
    const effectAt = src.indexOf('useFocusEffect(');
    const effect = src.slice(effectAt, src.indexOf('0.11.0 R8 — Android', effectAt));
    assert.match(effect, /return \(\) => \{\s*dropped = true;/, 'detach on blur');
    assert.match(effect, /watchRef\.current\?\.close\(\)/, 'and the subscription is closed');
    // the paint handlers are the same ones the composer used to own
    assert.match(effect, /onDelta:/);
    assert.match(effect, /onFinal:/);
    assert.match(effect, /onReasoning: \(text\) => \{/);
    assert.match(effect, /setLiveReasoning\(\(prev\) => prev \+ text\)/, 'reasoning paints LIVE');
    assert.match(effect, /onTool:/);
    assert.match(effect, /onRefetch:/);
    assert.match(effect, /onUnavailable:/);
    // §10.13 — no polling anywhere: the gateway pushes, and the ONLY timer on this screen is the
    // recording clock 0.9.0 hung off `beginVoice` (a 250 ms elapsed-time repaint, not a fetch)
    const timers = src.match(/setInterval\([^;]*/g) ?? [];
    assert.equal(timers.length, 1, `exactly one timer on this screen — the recording clock, found: ${timers.join(' | ')}`);
    assert.match(timers[0] ?? '', /setVoiceNow/, 'and it repaints elapsed time, it does not refresh the thread');
    assert.ok(!/setInterval[\s\S]{0,200}loadThread/.test(src), 'nothing refreshes a live thread on a timer');
    // the live reasoning block is DRAWN
    assert.match(src, /numberOfLines=\{10\}/);
    assert.match(src, /styles\.reasoningCard/);
    // and a foreign turn has no caption to echo, so the user bubble is not drawn blank
    assert.match(src, /\{live && live\.user \? \(/);
  });

  test('0.11.0 R8: Android is off KAV height, and the lift comes from the keyboard itself', () => {
    const src = threadSource();
    assert.match(src, /behavior=\{Platform\.OS === 'ios' \? 'padding' : undefined\}/, 'Android gets no KAV behaviour');
    assert.match(src, /keyboardVerticalOffset=\{Platform\.OS === 'ios' \? 90 : 0\}/, 'iOS is untouched');
    assert.match(src, /Keyboard\.addListener\('keyboardDidShow'/);
    assert.match(src, /Keyboard\.addListener\('keyboardDidHide'/);
    assert.match(src, /show\.remove\(\);\s*hide\.remove\(\)/, 'and both are removed on unmount');
    // SUPERSEDED IN 0.14.6: the lift ADDS the inset. The 0.11.0 rule took the max of the two, on the
    // reasoning that the reported IME height already includes the navigation bar. Measured on the Pixel 8
    // (keyboard top 1443 px, composer bottom 1473 px, reported lift 832 px vs a real 957 px keyboard) it
    // does NOT, and the composer's bottom 30 px sat under the keyboard. Same property, corrected number.
    assert.match(src, /keyboardLift \+ Math\.max\(0, insets\.bottom\)/, 'the inset is ADDED, not maxed');
    assert.match(src, /paddingBottom: space\.md \+ composerLift/, 'applied as padding on the composer row');
    // the `/` menu rides the SAME lift — it must be inside the lifted box, not in the KAV that no longer moves
    const wrapAt = src.indexOf('0.11.0 R8 — the ONE lifted container');
    const menuAt = src.indexOf('{slash ? (');
    const composerAt = src.indexOf('paddingBottom: space.md + composerLift');
    assert.ok(wrapAt > 0 && menuAt > wrapAt && composerAt > menuAt, 'the menu is inside the lifted container');
    // NO keyboard library entered the dependency budget (§15)
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    assert.ok(
      !Object.keys(pkg.dependencies).some((name) => /keyboard-controller/.test(name)),
      'react-native-keyboard-controller (or any other) is NOT here',
    );
  });

  // ────────────────────────────────────────────── 0.12.0 — rich text and tables ──
  // Half A is T1 (inline marks + block structure, the renderer and its wiring). Half B is T2 (a
  // fenced code block, and the block cache that keeps a live turn smooth). Half C is T3 (a table as a
  // horizontal-scroll grid). Half D is the vendored text module — the ONE authored file copied to
  // both surfaces, whose hash both harnesses assert.
  //
  // The plan below is EXECUTED (it is the real parser on the real input). What a painted message
  // LOOKS like on a phone is not verifiable on this host at all: no `adb`, no renderer for `.tsx`.
  // So the renderer's structure is asserted as its source shape, exactly as every other screen in
  // this suite is, and every pixel claim is a MANUAL line in the verifier (§14).

  test('0.12.0 T1: the sealed bubble really renders structure, at the plan level', () => {
    const inline = firstParagraph(
      'Some **bold** and *em* and _em2_ and ~~gone~~ and `code` and [link](https://x.y/z).',
    );
    assert.deepEqual(
      inline.map((node) => node.t),
      ['text', 'strong', 'text', 'em', 'text', 'em', 'text', 'strike', 'text', 'code', 'text', 'link', 'text'],
      'every inline mark is its own node, in reading order',
    );
    assert.deepEqual(inline[1], { t: 'strong', c: [{ t: 'text', v: 'bold' }] });
    assert.deepEqual(inline[3], { t: 'em', c: [{ t: 'text', v: 'em' }] });
    assert.deepEqual(inline[5], { t: 'em', c: [{ t: 'text', v: 'em2' }] }, 'underscore emphasis is emphasis');
    assert.deepEqual(inline[7], { t: 'strike', c: [{ t: 'text', v: 'gone' }] }, '~~strike~~ needs remark-gfm');
    assert.deepEqual(inline[9], { t: 'code', v: 'code' });
    assert.deepEqual(inline[11], { t: 'link', href: 'https://x.y/z', c: [{ t: 'text', v: 'link' }] });
    // An autolink is already a link node, and nothing here invented autolink detection.
    assert.deepEqual(firstParagraph('see <https://auto.link> now')[1], {
      t: 'link',
      href: 'https://auto.link',
      c: [{ t: 'text', v: 'https://auto.link' }],
    });
    // ATX headings, all six depths, with the depth kept for the size ramp.
    const depths = ['#', '##', '###', '####', '#####', '######'].map(
      (hashes, index) => firstBlock(`${hashes} H`, 'h').depth === index + 1,
    );
    assert.ok(depths.every(Boolean), 'each heading keeps its depth');
  });

  test('0.12.0 T1: the four text sites go through MessageBody, and the LIVE reasoning body keeps its clamp', () => {
    const src = threadSource();
    assert.match(src, /import \{ MessageBody \} from '\.\.\/MessageBody'/, 'the renderer is imported');
    // H1: the sealed bubble — the main site. 0.22.0 T3 gives an OWN message a preview when it is long;
    // the body is still painted by MessageBody and nothing else, which is what this line claims.
    assert.match(src, /<MessageBody text=\{preview\.text\} style=\{styles\.bubbleText\} \/>/);
    assert.match(src, /messagePreviewFor\(\{ key: item\.key, text: item\.text, toggled: expanded \}\)/, 'the preview is the pure helper, from the message’s own text');
    // H1: the sealed reasoning body, inside the collapsible card. 0.19.0 T2 folded the tools and the
    // reasoning cards behind ONE summary row, so the ternary now spells out the tools branch too — the
    // claim this line makes is unchanged: the body is drawn only while the card is open.
    assert.match(
      src,
      /\{open \? \(\s*reasoning \? \(\s*<MessageBody text=\{item\.text\} style=\{styles\.reasoningBody\} \/>/,
      'the reasoning body is drawn through MessageBody, and only inside the open branch',
    );
    // H1: the live user bubble.
    assert.match(src, /<MessageBody text=\{live\.user\} style=\{styles\.bubbleText\} \/>/);
    // H1: the live agent bubble — with the placeholder and the empty-string case surviving VERBATIM,
    // and `streaming` passed so the tail is painted as text (§7.3).
    assert.match(
      src,
      /<MessageBody text=\{live\.text \|\| \(streaming \? t\.thread\.thinking : ''\)\} streaming=\{streaming\} style=\{styles\.bubbleText\} \/>/,
    );
    // The ONE site that must NOT change: the LIVE reasoning body. A View tree cannot be line-clamped,
    // so rendering it through MessageBody would silently drop the clamp and let a reasoning stream
    // push the thread off the screen. It stays a single Text, and this is the test that says so.
    assert.match(src, /<Text style=\{styles\.reasoningBody\} numberOfLines=\{10\}>/);
    assert.equal((src.match(/numberOfLines=\{10\}/g) ?? []).length, 1, 'exactly one clamped body on this screen');
    assert.ok(!/<MessageBody[^>]*numberOfLines/.test(src), 'and no MessageBody claims a clamp it cannot honour');
    // The role line and the timestamp are not message text and were not swallowed.
    assert.match(src, /<Text style=\{styles\.bubbleRole\}>/);
    assert.match(src, /<Text style=\{styles\.bubbleMeta\}>/);
  });

  test('0.12.0 T1: soft breaks become line breaks in prose, and a hard break is one too', () => {
    // The desktop turns a single newline inside a paragraph into a line break (remark-soft-breaks.ts)
    // so a reply reads as it was written. Mobile MUST match, or one message reads two ways.
    assert.deepEqual(firstParagraph('a soft\nbreak here'), [
      { t: 'text', v: 'a soft' },
      { t: 'break' },
      { t: 'text', v: 'break here' },
    ]);
    // ... and both markdown spellings of a HARD break are breaks too.
    assert.deepEqual(
      firstParagraph('two  \nspaces').map((node) => node.t),
      ['text', 'break', 'text'],
    );
    assert.deepEqual(
      firstParagraph('back\\\nslash').map((node) => node.t),
      ['text', 'break', 'text'],
    );
    // A newline is never a PARAGRAPH break: that is a blank line, and it splits blocks instead.
    assert.equal(parseBlocks('one\n\ntwo').length, 2);
  });

  test('0.12.0 T1: nested marks compose, and an unknown node degrades to its text', () => {
    // The whole reason the plan is a TREE and not a regex pass: marks nest, and they nest per run.
    assert.deepEqual(firstParagraph('**bold with `code` inside**'), [
      {
        t: 'strong',
        c: [{ t: 'text', v: 'bold with ' }, { t: 'code', v: 'code' }, { t: 'text', v: ' inside' }],
      },
    ]);
    assert.deepEqual(firstParagraph('*em with **strong** in it*'), [
      { t: 'em', c: [{ t: 'text', v: 'em with ' }, { t: 'strong', c: [{ t: 'text', v: 'strong' }] }, { t: 'text', v: ' in it' }] },
    ]);
    // Raw HTML has no DOM to render into on a phone, so it is painted as its LITERAL SOURCE (§4.2) —
    // a stated parity gap with core, not a bug.
    const html = firstParagraph('text <b>raw</b> html');
    assert.equal(html.map((node) => (node.t === 'text' ? node.v : '')).join(''), 'text <b>raw</b> html');
    // An image is its alt text: no remote-image policy exists in this app, and inventing one here
    // would have turned a formatting batch into a privacy review (§10.2.5).
    // 0.16.0 W6 — the plan now carries the image's SOURCE alongside its alt text, because a
    // `data:` URL may be painted (src/logic/imageData.ts). A non-data URL is still DRAWN as its alt
    // text: `MessageBody.renderInline` handles that case, and the 0.16.0 W6 checks pin it.
    assert.deepEqual(firstParagraph('an ![alt text](https://img/x.png) image')[1], {
      t: 'image',
      src: 'https://img/x.png',
      alt: 'alt text',
    });
    // A footnote reference degrades to its LITERAL source rather than to a crash, and its definition
    // is not content. MEASURED consequence of per-block parsing, and worth stating: a reference and
    // the definition it points at sit in different blocks (a blank line is a boundary), so the
    // reference cannot resolve. Footnotes are out of scope for this batch (§10.2.5), and text is the
    // honest fallback for a client that does not render them.
    const footnote = parseBlocks('text[^1]\n\n[^1]: note');
    assert.deepEqual(footnote, [{ t: 'p', c: [{ t: 'text', v: 'text[^1]' }] }]);
    // A link definition is a target, not content.
    assert.deepEqual(parseBlocks('[x]: https://a.b\n\ntext'), [{ t: 'p', c: [{ t: 'text', v: 'text' }] }]);
  });

  test('0.12.0 T1: lists, blockquotes, rules and one level of nesting are the blocks the plan carries', () => {
    const list = firstBlock('- one\n- two\n  - nested\n\n3. third', 'ul');
    assert.equal(list.items.length, 2);
    assert.deepEqual(list.items[0], [{ t: 'p', c: [{ t: 'text', v: 'one' }] }]);
    assert.deepEqual(list.items[1].map((child) => child.t), ['p', 'ul'], 'the nested list is INSIDE its item');
    // An ordered list with a non-1 start keeps the number it was written with.
    assert.equal(firstBlock('3. third', 'ol').start, 3);
    assert.equal(firstBlock('1. first', 'ol').start, undefined, 'a list starting at 1 needs no start');
    // A quote is a container: it holds paragraphs, lists, and (measured) tables.
    const quote = firstBlock('> quoted\n>\n> - item', 'quote');
    assert.deepEqual(quote.c.map((child) => child.t), ['p', 'ul']);
    const quoteTable = firstBlock('> | a | b |\n> |---|---|\n> | 1 | 2 |', 'quote');
    assert.deepEqual(quoteTable.c.map((child) => child.t), ['table'], 'a table survives inside a quote');
    assert.deepEqual(parseBlocks('a\n\n---\n\nb').map((block) => block.t), ['p', 'hr', 'p']);
    // A fence is ONE block even when its body contains a blank line: the splitter is fence-aware, and
    // this is how that is observable through the plan (the boundary is blank lines ELSEWHERE).
    assert.deepEqual(parseBlocks('```\nfirst\n\nsecond\n```'), [{ t: 'code', lang: '', v: 'first\n\nsecond' }]);
    // The renderer draws each of these; the styles are the §5 contract.
    const body = messageBodySource();
    assert.match(body, /strong: \{ fontWeight: '700' \}/);
    assert.match(body, /em: \{ fontStyle: 'italic' \}/);
    assert.match(body, /strike: \{ textDecorationLine: 'line-through' \}/);
    assert.match(body, /1: Math\.round\(BODY \* 1\.35\)/, 'the heading ramp is derived from the body size');
    assert.match(body, /marker: \{ width: MARKER_WIDTH/, 'a fixed marker column: hanging indent, not a wrapped bullet');
    assert.match(body, /borderLeftWidth: 3/, 'the blockquote rule');
  });

  test('0.12.0 T1: math stays exactly as typed, and the renderer adds no chrome to the bubble', () => {
    // the user chose "math as typed" for this batch, and the reason is measured: every maintained route
    // to a math NODE pulls katex through micromark-extension-math. `$x$` is therefore literal text.
    assert.deepEqual(firstParagraph('the value $x$ and $$y$$ stay'), [
      { t: 'text', v: 'the value $x$ and $$y$$ stay' },
    ]);
    const src = threadSource();
    // §6.5 — nothing else changed about a bubble: no new chrome, no avatar, no timestamp move.
    // 0.20.0 T2 updated the SIZE half of this: it is now the text-scale helper, which is byte-identical
    // at the default step (`scalePx(scale, font.body)` = 15). The colour is untouched, and there is
    // still exactly ONE `bubbleText` declaration, so no chrome was added beside it.
    assert.equal((src.match(/bubbleText: \{/g) ?? []).length, 1, 'exactly one bubble text style');
    assert.match(src, /bubbleText: \{ color: colors\.text, fontSize: scalePx\(scale, font\.body\) \}/);
    assert.match(src, /bubbleRow: \{ flexDirection: 'row' \}/);
    // 0.20.0 T1: the bubble uses the whole content width; it used to be capped at 86%.
    assert.match(src, /bubble: \{ maxWidth: '100%'/);
    // and the composer is not this batch's business
    assert.match(src, /composerPlaceholder/);
  });

  test('0.12.0 T2: a fenced block carries its normalised language, its body verbatim, and a copy button', () => {
    assert.deepEqual(parseBlocks('```js\nconst x = 1 | 2;\n```'), [
      { t: 'code', lang: 'javascript', v: 'const x = 1 | 2;' },
    ]);
    // Known languages are normalised and lowercased; an unknown one is displayed AS TYPED.
    assert.equal(firstBlock('```ts\nlet y = 1\n```', 'code').lang, 'typescript');
    assert.equal(firstBlock('```py\nprint(1)\n```', 'code').lang, 'python');
    assert.equal(firstBlock('```PYTHON\nprint(1)\n```', 'code').lang, 'PYTHON');
    assert.equal(firstBlock('```rusty\nx\n```', 'code').lang, 'rusty');
    // An UNLABELLED fence keeps its block (and therefore its header and copy button) with no language.
    assert.deepEqual(parseBlocks('```\nplain\n```'), [{ t: 'code', lang: '', v: 'plain' }]);
    // A tilde fence is a fence, and indented code is the same node to mdast.
    assert.deepEqual(parseBlocks('~~~ts\nlet y = 1\n~~~'), [{ t: 'code', lang: 'typescript', v: 'let y = 1' }]);
    assert.deepEqual(parseBlocks('    indented'), [{ t: 'code', lang: '', v: 'indented' }]);
    // The renderer: monospace, no wrap, and the copy button copies the BODY.
    const body = messageBodySource();
    assert.match(body, /Platform\.select\(\{ ios: 'Menlo', android: 'monospace' \}\)/, 'monospace family');
    assert.match(body, /Clipboard\.setStringAsync\(props\.value\)/, 'the copy button copies the fenced body');
    assert.match(body, /accessibilityLabel=\{t\.thread\.copyCode\}/, 'and its label is not hard-coded English');
    assert.match(body, /<ScrollView horizontal showsHorizontalScrollIndicator=\{false\}>/, 'a long line scrolls');
    assert.match(body, /<Text style=\{styles\.codeText\} selectable>/, 'inside a Text with no numberOfLines, so it cannot wrap');
    assert.ok(!/numberOfLines=/.test(body), 'nothing in the body is clamped');
    assert.ok(
      !/^import .*(shiki|highlight|prism)/im.test(body),
      'code is MONOCHROME in this batch: no highlighter is imported anywhere near it',
    );
  });

  test('0.12.0 T2: the label strings are in BOTH language tables, and an unlabelled fence keeps its header', async () => {
    await inLanguage('en', () => {
      assert.equal(t.thread.copyCode, 'Copy');
      assert.equal(t.thread.copiedCode, 'Copied');
    });
    await inLanguage('pt', () => {
      assert.equal(t.thread.copyCode, 'Copiar');
      assert.equal(t.thread.copiedCode, 'Copiado');
    });
    const en = readFileSync(join(process.cwd(), 'src', 'i18n.ts'), 'utf8');
    assert.equal((en.match(/copyCode:/g) ?? []).length, 2, 'one entry per table');
    assert.equal((en.match(/copiedCode:/g) ?? []).length, 2);
    // The header is drawn even with an empty label, so an unlabelled fence keeps its copy button.
    const body = messageBodySource();
    assert.match(body, /<Text style=\{styles\.codeLang\}>\{props\.lang\}<\/Text>/);
    assert.match(body, /accessibilityRole="button"/);
  });

  test('0.12.0 T2: a 200-delta stream parses each closed block once, and the tail is painted as text', () => {
    // Six blocks, the last one growing by a character per delta, 200 deltas: the shape of a live turn.
    const closed = [
      'Block **one** here.',
      'Block two here.',
      'Block three here.',
      'Block four here.',
      'Block five here.',
    ].join('\n\n');
    const tail = 'and now the agent is still typing **half a bo';
    const first = parseBlocks(`${closed}\n\n${tail[0]}`, true);
    // Six blocks: five closed, one tail.
    assert.equal(first.length, 6, 'five closed blocks plus the in-flight tail');
    const firstNodes = first.slice(0, 5);

    for (let delta = 1; delta <= 200; delta += 1) {
      const prefix = `${closed}\n\n${tail.slice(0, 1 + ((delta - 1) % tail.length))}`;
      const plan = parseBlocks(prefix, true);
      assert.equal(plan.length, 6, `delta ${delta} still has six blocks`);
      // IDENTITY is the proof of "parsed once": a re-parse would hand back a fresh array and fresh
      // nodes, and the cache hands back the very same objects it stored the first time.
      plan.slice(0, 5).forEach((node, index) => {
        assert.ok(Object.is(node, firstNodes[index]), `delta ${delta}: closed block ${index} was not re-parsed`);
      });
      // ... and the tail is the RAW text it still is: the marker it is halfway through is visible,
      // which is correct for an in-flight turn and impossible in a sealed one (§7.3).
      const last = plan[5];
      assert.equal(last.t, 'p');
      assert.equal((last as { c: InlineNode[] }).c[0].t, 'text', 'the tail is one text run, never an inline tree');
    }
    // A SEALED render of the same text parses normally — the difference is `streaming`, nothing else.
    const sealed = parseBlocks(`${closed}\n\n**bold**`, false);
    assert.deepEqual(sealed[5], { t: 'p', c: [{ t: 'strong', c: [{ t: 'text', v: 'bold' }] }] });
    // The brief's own falsification for this rule: forced streaming, the marker shows literally.
    const forced = parseBlocks(`${closed}\n\n**bold**`, true);
    assert.deepEqual(forced[5], { t: 'p', c: [{ t: 'text', v: '**bold**' }] });
  });

  test('0.12.0 T2: the block cache is bounded, and the same block parses once', () => {
    const once = parseBlocks('a cache probe paragraph');
    assert.ok(
      Object.is(parseBlocks('a cache probe paragraph')[0], once[0]),
      'the same block comes back as the same object — it parsed once',
    );
    // Positive control for the eviction claim below: an unrelated block is NOT this object.
    assert.ok(!Object.is(parseBlocks('a different paragraph')[0], once[0]));
    for (let i = 0; i < 260; i += 1) parseBlocks(`filler block number ${i}`);
    assert.ok(
      !Object.is(parseBlocks('a cache probe paragraph')[0], once[0]),
      'past the bound the oldest entry is gone: a 500-message thread cannot leak through this cache',
    );
  });

  test('0.12.0 T3: a table is a horizontal-scroll grid, and only the table scrolls', () => {
    const table = firstBlock('| a | b |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |', 'table');
    assert.deepEqual(table.align, ['l', 'r'], 'alignment comes from the delimiter row, per column');
    assert.deepEqual(table.head, [
      [{ t: 'text', v: 'a' }],
      [{ t: 'text', v: 'b' }],
    ]);
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[0], [
      [{ t: 'text', v: '1' }],
      [{ t: 'text', v: '2' }],
    ]);
    // A centre-aligned column, and a table with no alignment row at all.
    assert.deepEqual(firstBlock('| a | b | c |\n|:-:|--|--:|\n| 1 | 2 | 3 |', 'table').align, ['c', null, 'r']);
    // 0.40.0 — the table fills the bubble: no sideways scroll, columns flex by their content.
    const body = messageBodySource();
    assert.ok(!/<ScrollView horizontal[^>]*>\s*<View style=\{styles\.table\}>/.test(body), 'the grid no longer sits in a horizontal scroller');
    assert.match(body, /const weights = Array\.from\(\{ length: columns \}/, 'each column gets a weight from its longest cell');
    assert.match(body, /\{ flexGrow: weights\[columnIndex\], flexBasis: 0 \}/, 'and the columns flex to fill the width');
    assert.match(body, /columnIndex < columns - 1 \? styles\.tdLine : null/, 'cell separators');
    assert.equal(
      (threadSource().match(/<ScrollView horizontal/g) ?? []).length,
      1,
      'the thread screen still has exactly its one pre-existing sideways scroller (the staging strip)',
    );
    assert.ok(!/TABLE_COL_WIDTH/.test(body), 'the fixed 140 dp column is gone');
    assert.match(body, /rowIndex === 0 \? styles\.th : null/, 'the header row is bold');
    assert.match(body, /textAlign: ALIGN\[align\[columnIndex\]/, 'alignment is applied per column');
    assert.match(body, /trLine: \{ borderBottomWidth: 1/, 'row separators are 1dp in the border colour');
  });

  test('0.12.0 T3: a cell with a pipe inside stays inside its cell — the grid never re-splits', () => {
    // MEASURED, and the briefs premise is the other way round: GFM splits an UNESCAPED pipe inside a
    // code span, and its own spec says so (escape it as \| "including inside other inline spans").
    // So the property that matters — and that this asserts — is that the GRID renders the cells the
    // parser produced and never re-splits a cell's own text on a pipe.
    const table = firstBlock('| h1 | h2 |\n|----|----|\n| a `b\\|c` d | e |', 'table');
    assert.equal(table.head.length, 2, 'two columns, as the header says');
    assert.equal(table.rows[0].length, 2, 'and the body row has two cells: the escaped pipe is CONTENT');
    assert.deepEqual(table.rows[0][0], [
      { t: 'text', v: 'a ' },
      { t: 'code', v: 'b|c' },
      { t: 'text', v: ' d' },
    ]);
    // The positive control for that: the same table written with an UNESCAPED pipe really does split,
    // which is why the assertion above is about escaping and not about the grid being clever.
    assert.equal(firstBlock('| h1 | h2 |\n|----|----|\n| a `b|c` d | e |', 'table').rows[0].length, 3);
    // And the renderer never touches the text of a cell.
    const body = messageBodySource();
    assert.ok(!body.includes("split('|')"), 'the grid does not split on pipes');
  });

  test('0.12.0 T3: degenerate tables fall back to the code block and keep the source', () => {
    const wide = `|${Array.from({ length: 40 }, (_v, i) => ` c${i} `).join('|')}|\n|${Array.from({ length: 40 }, () => '---').join('|')}|\n|${Array.from({ length: 40 }, (_v, i) => ` v${i} `).join('|')}|`;
    const degenerate: [string, string][] = [
      ['one column', '| h |\n|---|\n| v |'],
      ['a delimiter row and nothing else', '| h |\n|---|'],
      ['every cell empty', '|  |  |\n|---|---|\n|  |  |'],
      ['forty columns', wide],
    ];
    for (const [name, src] of degenerate) {
      const block = parseBlocks(src)[0];
      assert.equal(block.t, 'code', `${name} falls back to the pre-block rather than a broken grid`);
      assert.equal((block as { lang: string }).lang, '', `${name} falls back unlabelled`);
      assert.ok((block as { v: string }).v.includes('|'), `${name} keeps its source text`);
    }
    // POSITIVE CONTROL, and the reason the four above mean anything: a table that is NOT degenerate
    // is rendered as a grid. An absence probe with no control proves nothing.
    for (const [name, src] of [
      ['two columns, one body row', '| a | b |\n|---|---|\n| 1 | 2 |'],
      ['twelve columns', `|${Array.from({ length: 12 }, (_v, i) => ` c${i} `).join('|')}|\n|${Array.from({ length: 12 }, () => '---').join('|')}|\n|${Array.from({ length: 12 }, (_v, i) => ` v${i} `).join('|')}|`],
      ['a header and one empty row', '| a | b |\n|---|---|\n|  |  |'],
    ] as [string, string][]) {
      assert.equal(parseBlocks(src)[0].t, 'table', `${name} renders as a grid`);
    }
    // Never a link out, never a placeholder, never a truncation: the fallback IS the code renderer.
    assert.ok(!/Table\b.*placeholder/i.test(messageBodySource()));
  });

  test('0.12.0 D1: the vendored markdown-text.js is the plugin copy, byte for byte', () => {
    const vendored = readFileSync(MARKDOWN_TEXT_JS);
    assert.equal(
      createHash('sha256').update(vendored).digest('hex'),
      MARKDOWN_TEXT_SHA256,
      'the phone copy of the shared text module is the hash both harnesses assert',
    );
    // ... and the plugin's inlined copy is the same bytes, read from ITS side of the sentinels. This
    // is the cross-check the plugin harness also performs, from the other end.
    const pluginFile = join(PLUGIN_TREE, 'desktop', 'plugin.js');
    let pluginSource: string | null = null;
    try {
      pluginSource = readFileSync(pluginFile, 'utf8');
    } catch {
      pluginSource = null;
    }
    if (pluginSource === null) {
      assert.ok(true, `plugin tree not present at ${PLUGIN_TREE} — the plugin harness asserts this end`);
    } else {
      const beginAt = pluginSource.indexOf('// ── BEGIN vendored markdown-text.js');
      const beginEol = pluginSource.indexOf('\n', beginAt) + 1;
      const endAt = pluginSource.indexOf('// ── END vendored markdown-text.js');
      assert.ok(beginAt > 0 && endAt > beginAt, 'the plugin still has its sentinel pair');
      assert.equal(
        createHash('sha256').update(pluginSource.slice(beginEol, endAt)).digest('hex'),
        MARKDOWN_TEXT_SHA256,
        'and the plugin inlines those bytes, unchanged',
      );
    }
    // The hand-written declarations cover the whole surface, so the import cannot drift from the file.
    const declaration = readFileSync(MARKDOWN_TEXT_DTS, 'utf8');
    for (const name of [
      'MARKDOWN_TEXT_VERSION',
      'MATH_DELIMITERS',
      'FENCE',
      'languageLabel',
      'looksMarkdown',
      'stripMarkdown',
      'flattenInline',
      'flattenBlocks',
    ]) {
      assert.match(declaration, new RegExp(`export declare (const|function) ${name}`), `${name} is declared`);
    }
  });

  test('0.12.0 D2: the text policy has ONE definition, and the plan module has no second stripper', () => {
    const module = readFileSync(join(process.cwd(), 'src', 'logic', 'markdown.ts'), 'utf8');
    assert.match(module, /from '\.\/markdown-text'/, 'the shared module is IMPORTED, not reimplemented');
    assert.match(
      module,
      /export function plainText\(src: string\): string \{\s*return stripMarkdown\(src, 0\);/,
      'and plainText IS the shared policy, applied',
    );
    // The public surface is exactly the contract: parseBlocks and plainText. Types do not exist at
    // runtime, so this is the whole of it.
    assert.deepEqual(
      Object.keys(markdownModule).sort(),
      ['parseBlocks', 'plainText'],
      'the module exports the two functions the contract names, and nothing else',
    );
    // No marker-stripping regex lives in the plan module: the markers are the vendored module's job.
    assert.ok(!/replace\(\/\\\*/.test(module), 'markdown.ts does not strip markers itself');
    assert.ok(!/looksMarkdown/.test(module.replace(/from '\.\/markdown-text'/, '')), 'and does not re-gate');
  });

  test('0.12.0 D3: stripMarkdown takes the markers out, and leaves prose that only LOOKS marked alone', () => {
    assert.equal(plainText('a **bold** word and `code` and *em*'), 'a bold word and code and em');
    assert.equal(plainText('see [the docs](https://x.y/z) and ![alt](u)'), 'see the docs and alt');
    assert.equal(plainText('# Title\n\n- one\n- two'), 'Title one two');
    assert.equal(plainText('> quoted line'), 'quoted line');
    assert.equal(plainText('a  ~~gone~~  b'), 'a gone b', 'and whitespace collapses to single spaces');
    // The gate matters: prose that merely contains punctuation is returned alone, not mangled.
    assert.equal(plainText('the snake_case_name is fine'), 'the snake_case_name is fine');
    assert.equal(plainText('a | b without a table'), 'a | b without a table');
    assert.equal(plainText('the total is 42 and 7.5 percent'), 'the total is 42 and 7.5 percent');
    assert.equal(plainText('the value $x$ and $$y$$ stay'), 'the value $x$ and $$y$$ stay', 'math is not stripped');
    assert.equal(plainText('text <b>raw</b> html'), 'text <b>raw</b> html', 'raw HTML is literal on BOTH surfaces');
    assert.equal(plainText(''), '');
    assert.equal(stripMarkdown(null, 0), '', 'a null body coerces rather than throwing');
    assert.equal(languageLabel('JS'), 'javascript', 'the same language table serves both surfaces');
    // The limit is honoured, and 0 means no limit.
    assert.equal(stripMarkdown('x'.repeat(50), 10), 'x'.repeat(10));
    assert.equal(stripMarkdown('x'.repeat(50), 0).length, 50);
    assert.equal(looksMarkdown('**x**'), true);
    assert.equal(looksMarkdown('plain sentence, with a comma'), false);
  });

  test('0.12.0 D4: a fenced preview drops its body to the language label and leaks no backticks', () => {
    const stripped = plainText('before\n```js\nconst x = 1 | 2;\n```\nafter');
    assert.ok(!stripped.includes('`'), 'no backticks survive into a preview');
    assert.ok(!stripped.includes('const x'), 'and no code body does either');
    assert.equal(stripped, 'before javascript after');
    assert.equal(plainText('~~~python\nprint(1)\n~~~'), 'python');
    assert.equal(plainText('```\nraw body\n```'), '', 'an unlabelled fence leaves nothing behind');
    // A table in a preview is its cells, with the pipes (and the delimiter row) gone.
    assert.equal(plainText('| a | b |\n|---|---|\n| 1 | 2 |'), 'a b 1 2');
  });

  test('0.12.0 D5: the same string strips byte-equal on both sides, and the mdast mirror agrees', async () => {
    const samples = [
      'a **bold** word and `code` and *em* end',
      'see [the docs](https://x.y/z) here',
      'before\n```js\nconst x = 1;\n```\nafter',
      '| a | b |\n|---|---|\n| 1 | 2 |',
      '# Title\n\n- one\n- two\n\n> quoted',
      'Some **bold** and `code` and [link](https://x.y/z).\nA soft\nbreak.',
      'text <b>raw</b> html',
      'the snake_case_name is fine',
      '',
    ];
    // (a) THE PARITY THAT MATTERS: the desktop plugin's own copy of the module, executed here from
    // its bytes, against the phone's. Byte-equality of the files is D1; that the same input comes out
    // the same from both is what "parity" means to a user, so it is measured and not inferred.
    const pluginFile = join(PLUGIN_TREE, 'desktop', 'plugin.js');
    let pluginModule: { stripMarkdown: (text: unknown, limit?: number) => string } | null = null;
    try {
      const pluginSource = readFileSync(pluginFile, 'utf8');
      const beginEol = pluginSource.indexOf('\n', pluginSource.indexOf('// ── BEGIN vendored markdown-text.js')) + 1;
      const endAt = pluginSource.indexOf('// ── END vendored markdown-text.js');
      const bytes = pluginSource.slice(beginEol, endAt);
      pluginModule = await import(`data:text/javascript;base64,${Buffer.from(bytes).toString('base64')}`);
    } catch {
      pluginModule = null;
    }
    if (pluginModule === null) {
      assert.ok(true, `plugin tree not present at ${PLUGIN_TREE} — the plugin harness asserts this end`);
    } else {
      for (const sample of samples) {
        assert.equal(
          pluginModule.stripMarkdown(sample, 0),
          plainText(sample),
          `the plugin and the phone disagree about: ${JSON.stringify(sample)}`,
        );
      }
    }
    // (b) the mdast mirror and the regex stripper are two independent paths to the same policy.
    const parser = unified().use(remarkParse).use(remarkGfm);
    for (const sample of samples) {
      assert.equal(
        flattenBlocks(parser.parse(sample).children, {}),
        plainText(sample),
        `the mdast mirror disagrees with the stripper about: ${JSON.stringify(sample)}`,
      );
    }
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.0 W3 — OPENING A BOX STOPS SCROLLING THE THREAD. `onContentSizeChange` scrolled to the end
  // UNCONDITIONALLY, so every layout change moved the reader — and expanding a long tool-call block
  // is exactly a layout change inside an item. The rule is now pure (`src/logic/scrollPin.ts`):
  // scroll only for a turn this screen APPENDED, and only when the reader is already pinned.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.14.0 W3: the pure rule - the pin is measured, and a layout change never asks for a scroll', () => {
    assert.equal(PIN_THRESHOLD_PX, 48, 'the threshold the brief fixes');
    /** contentHeight 1000, a 500px viewport: offsetY 500 IS the end. */
    const at = (offsetY: number) => ({ contentHeight: 1000, offsetY, layoutHeight: 500 });
    assert.equal(isPinned(at(500)), true, 'at the end ⇒ pinned');
    assert.equal(isPinned(at(460)), true, '40px from the end ⇒ pinned');
    assert.equal(isPinned(at(452)), true, 'exactly the 48px threshold ⇒ still pinned');
    assert.equal(isPinned(at(451)), false, 'one pixel further ⇒ not pinned');
    assert.equal(isPinned({ contentHeight: 2000, offsetY: 0, layoutHeight: 600 }), false, 'a screen up ⇒ not pinned');
    assert.equal(isPinned({ contentHeight: 400, offsetY: 0, layoutHeight: 600 }), true, 'a list shorter than its viewport is at its end');

    assert.equal(distanceFromEnd(at(500)), 0);
    assert.equal(distanceFromEnd(at(400)), 100);
    assert.equal(distanceFromEnd({ contentHeight: 100, offsetY: 900, layoutHeight: 600 }), 0, 'never negative');
    assert.equal(
      isPinned({ contentHeight: Number.NaN, offsetY: 0, layoutHeight: 0 }),
      false,
      'a metric that is not a number is NOT "at the end" — an unknown position must not drag the reader',
    );

    // the intent — two inputs, and the layout case is the one that must never scroll
    assert.equal(scrollIntentFor({ pinned: true, appended: true }), 'end', 'an appended turn while pinned ⇒ end');
    assert.equal(scrollIntentFor({ pinned: false, appended: true }), 'none', 'an appended turn while NOT pinned ⇒ none');
    assert.equal(
      scrollIntentFor({ pinned: true, appended: false }),
      'none',
      'a content GROWTH with no appended turn ⇒ none, whatever the pin state',
    );
    assert.equal(scrollIntentFor({ pinned: false, appended: false }), 'none');
  });

  test('0.14.0 W3: the intent has ONE writer and ONE consumer, and the expand path writes neither', () => {
    const src = threadSource();

    // (a) the consumer no longer scrolls unconditionally — the bare call is GONE
    // 0.14.3 — the button added a SECOND caller (`scrollToEnd` + the label key name it), so the count
    // is asserted by ROLE instead of by raw occurrence: ONE consumer inside onContentSizeChange, and
    // exactly one user-initiated call in the floating button.
    assert.equal(
      (src.match(/\.current\?\.scrollToEnd\(/g) ?? []).length,
      2,
      'ONE auto-scroll consumer + ONE button; no third caller',
    );
    assert.ok(
      !/onContentSizeChange=\{\(\) => listRef\.current\?\.scrollToEnd/.test(src),
      'and it is not the old unconditional one-liner',
    );
    const consumer = src.slice(src.indexOf('onContentSizeChange={'), src.indexOf('onScroll={'));
    assert.match(consumer, /scrollIntentFor\(scrollState\.current\)/, 'the consumer ASKS the rule');
    assert.match(consumer, /appended: false/, 'and SPENDS the intent — one scroll per append');
    assert.ok(!consumer.includes('markTurnAppended'), 'the consumer never sets the intent it consumes');

    // (b) the pin is MEASURED from the list's own events, at the list's own throttle
    const scroller = src.slice(src.indexOf('onScroll={'), src.indexOf('scrollEventThrottle={16}'));
    // 0.14.3 — the handler builds ONE `metrics` object and asks two rules: `isPinned` (auto-scroll)
    // and `showsScrollButton` (the floating button). Same measurement, two consumers.
    assert.match(scroller, /isPinned\(metrics\)/, 'the scroll handler measures the pin');
    assert.match(scroller, /showsScrollButton\(distanceFromEnd\(metrics\)\)/, 'and the button, from the same numbers');
    assert.match(scroller, /contentSize\.height/, 'from the content height…');
    assert.match(scroller, /layoutMeasurement\.height/, '…and the viewport');
    assert.match(src, /scrollEventThrottle=\{16\}/, 'the throttle the brief fixes');

    // (c) the intent has ONE writer, and it is the only place `appended` becomes true
    assert.equal((src.match(/appended: true/g) ?? []).length, 1, 'ONE writer of the intent');
    assert.match(src, /const markTurnAppended = useCallback\(\(\) => \{/, 'named, so the call sites can be reviewed');
    assert.equal((src.match(/markTurnAppended\(\)/g) ?? []).length, 6, 'and six call sites — all on append paths');

    // (d) EVERY one of them is inside a turn-append region, and no other region has one
    const regions: [string, string, number, string][] = [
      ['const loadThread = useCallback', 'const finishTurn = useCallback', 1, 'the load that fills the thread'],
      ['const finishTurn = useCallback', 'useFocusEffect(', 2, 'a message appended on error / on stop'],
      ['onDelta: (delta) => {', 'onError: (error) => {', 2, 'the stream: each delta and the final text'],
      ['const submitTurn = useCallback', 'const send = useCallback', 1, 'the turn this screen starts'],
    ];
    let total = 0;
    for (const [from, to, expected, what] of regions) {
      const start = src.indexOf(from);
      const end = src.indexOf(to, start);
      assert.ok(start > 0 && end > start, `${what}: the region is still there`);
      const region = src.slice(start, end);
      const calls = (region.match(/markTurnAppended\(\)/g) ?? []).length;
      assert.equal(calls, expected, `${what} carries ${expected} append mark(s)`);
      total += calls;
    }
    assert.equal(total, 6, 'and the regions account for every call site — none outside them');

    // (e) a layout change NEVER asks for a scroll: the expand handler writes nothing
    const expander = src.slice(src.indexOf('const toggle = useCallback'), src.indexOf('const loadThread = useCallback'));
    assert.ok(expander.includes('setExpanded'), 'the expand handler is the one under test');
    assert.ok(!expander.includes('markTurnAppended'), 'expanding a block does not set the intent');
    assert.ok(!expander.includes('scrollToEnd'), 'and does not scroll');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.13.0 W1 — the voice banner stops lying. the user's Pixel 8 showed "The recording failed: the
  // turn did not start" while the app already held the real reason (PROGRESS.md, the recon chain).
  // The suite cannot render the screen (`app/*.tsx` has no renderer here), so the rule is asserted
  // against the screen's own bytes — the same shape every earlier screen rule uses.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.13.0 W1: the reason travels as data - ONE writer for the note, and the generic sentence is a fallback', () => {
    const src = threadSource();
    // (a) the declaration is a structured RESULT, not a boolean
    assert.match(
      src,
      /async \(input: \{ text: string; attachments: StagedAttachment\[\] \}\): Promise<TurnResult>/,
      'submitTurn returns the outcome as data',
    );
    assert.match(src, /type TurnResult = \{ ok: boolean; reason: string \| null \};/);
    // (b) the write that DESTROYED the reason is gone from inside submitTurn
    assert.ok(
      !/setAttachNote\(normalizeError\(error\)\.message\)/.test(src),
      'submitTurn no longer writes the note slot — the caller is its only writer',
    );
    assert.match(src, /return \{ ok: false, reason: normalizeError\(error\)\.message \};/);
    assert.match(src, /return \{ ok: true, reason: null \};/);
    // (c) EVERY call site consumes it, and none reads a bare boolean any more
    assert.equal((src.match(/await submitTurn\(/g) ?? []).length, 2, 'the voice path and the text path');
    assert.ok(!/const accepted = await submitTurn/.test(src), 'no call site still reads a boolean');
    assert.equal((src.match(/turn\.ok/g) ?? []).length, 2, 'both call sites branch on `.ok`');
    assert.ok(!/if \(!accepted\)/.test(src), 'and neither branches on a bare false');
    // (d) the generic sentence survives EXACTLY ONCE, and only as the fallback for an empty reason
    assert.equal(
      (src.match(/the turn did not start/g) ?? []).length,
      1,
      'the generic sentence is the fallback, not a label handed to a failure that knows its reason',
    );
    assert.match(src, /const reason = \(turn\.reason \?\? ''\)\.trim\(\);/);
    assert.match(
      src,
      /reason \? t\.thread\.voice\.recordFailed\(reason\) : t\.thread\.voice\.recordFailed\('the turn did not start'\)/,
      'the real reason first, the generic sentence only when the reason is empty',
    );
    // (e) the clear on SUCCESS is new code (the five note writes were all failures) and exists on BOTH paths
    assert.ok(
      (src.match(/setAttachNote\(null\)/g) ?? []).length >= 2,
      'a successful turn clears a stale note on both call sites',
    );
    // (f) the i18n key is still defined, in both tables
    const en = stringsFor('en').thread.voice.recordFailed('X');
    const pt = stringsFor('pt').thread.voice.recordFailed('X');
    assert.equal(en, 'The recording failed: X');
    assert.ok(pt.includes('X') && pt !== en, 'the pt-BR definition survives and is its own sentence');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.13.0 W2 — the attach gets the liveness step the text path always had. The gateway holds its
  // sessions in an in-memory map (`_sess_nowait`), so an attach to a session it no longer holds
  // resident answers `4001 session not found`; the rule is ONE resume and ONE retry, then STOP.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.13.0 W2: a COLD session resumes once and retries once - a second failure stops, and nothing else is retried', async () => {
    // (a) the predicate reads BOTH halves of the rejection, and nothing else qualifies
    assert.equal(isColdSessionRpc(new ApiError('cold', { kind: 'http', status: 4001 })), true, 'the code alone is enough');
    assert.equal(
      isColdSessionRpc(new ApiError('Gateway error (4001): session not found', { kind: 'http', status: 4001, detail: 'session not found' })),
      true,
    );
    assert.equal(
      isColdSessionRpc(new ApiError('Gateway error (500): session not found', { kind: 'http', status: 500, detail: 'session not found' })),
      true,
      'the message alone is enough, whatever code carried it',
    );
    assert.equal(
      isColdSessionRpc(new ApiError('settling', { kind: 'http', status: 4009, detail: 'session disconnect interrupt settling' })),
      false,
      'the text path own code is NOT a cold session',
    );
    assert.equal(isColdSessionRpc(new ApiError('boom', { kind: 'network' })), false, 'a transport failure is not either');

    // (b) the LIVE rule over a real socket: the first attach is refused, the retry works
    const cold = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldAttachFailures: 1 });
    await cold.listen();
    const coldBackend = createBackend(settingsFor(cold.url, { apiKey: DASH_BEARER }));
    try {
      const attached = await coldBackend.attachFile('sess-1', 'data:audio/mp4;base64,AAAA', 'voice-1.m4a', '');
      assert.equal(attached.uploaded, true, 'the RETRY is what makes the voice note go through');
      assert.match(attached.refText, /^@file:/);
      const methods = cold.rpcCalls.map((call) => call.method);
      assert.equal(methods.filter((name) => name === 'file.attach').length, 2, 'one attempt + exactly ONE retry');
      assert.equal(methods.filter((name) => name === 'session.resume').length, 1, 'exactly ONE resume');
      const resume = cold.rpcCalls.find((call) => call.method === 'session.resume');
      assert.equal(String(resume.params.session_id), 'sess-1', 'the resume names the session the attach did');
    } finally {
      coldBackend.dispose();
      await cold.close();
    }

    // (c) a SECOND failure STOPS: two attempts, one resume, and the REAL reason surfaces
    const dead = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldAttachFailures: 99 });
    await dead.listen();
    const deadBackend = createBackend(settingsFor(dead.url, { apiKey: DASH_BEARER }));
    try {
      await expectApiError(
        () => deadBackend.attachFile('sess-9', 'data:audio/mp4;base64,AAAA', 'voice-1.m4a', ''),
        (error) => {
          assert.equal(error.status, 4001, 'the second refusal is what the caller sees');
          assert.match(error.message, /session not found/, 'and the reason is the real one, not a generic label');
        },
      );
      const methods = dead.rpcCalls.map((call) => call.method);
      assert.equal(methods.filter((name) => name === 'file.attach').length, 2, 'TWO attempts — never a third');
      assert.equal(methods.filter((name) => name === 'session.resume').length, 1, 'and still exactly ONE resume');
    } finally {
      deadBackend.dispose();
      await dead.close();
    }

    // (d) a refusal that is NOT a cold session is never retried at all — no resume, one attempt
    const staged = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      attachRefusal: { code: 4017, message: 'invalid data_url payload' },
    });
    await staged.listen();
    const stagedBackend = createBackend(settingsFor(staged.url, { apiKey: DASH_BEARER }));
    try {
      await expectApiError(
        () => stagedBackend.attachFile('sess-1', 'data:audio/mp4;base64,AAAA', 'voice-1.m4a', ''),
        (error) => assert.equal(error.status, 4017, 'the staging refusal is surfaced as it is'),
      );
      const methods = staged.rpcCalls.map((call) => call.method);
      assert.equal(methods.filter((name) => name === 'file.attach').length, 1, 'ONE attempt');
      assert.equal(methods.filter((name) => name === 'session.resume').length, 0, 'and ZERO resumes');
    } finally {
      stagedBackend.dispose();
      await staged.close();
    }

    // (e) both attach RPCs ride the one wrapper, and the text path is untouched
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    assert.equal((backendSrc.match(/await attachRpc</g) ?? []).length, 2, 'the image path and the file path');
    assert.equal(
      (backendSrc.match(/'session\.resume'/g) ?? []).length,
      3,
      'three resume call sites: the attach wrapper, the text path and the 0.37.0 authority fallback',
    );
    assert.match(backendSrc, /if \(normalized\.status === 4007\)/, 'the text path keeps its 4007 branch');
    assert.match(backendSrc, /if \(normalized\.status === 4009\)/, 'and its 4009 branch');
    assert.match(backendSrc, /'file\.attach'/, 'the same RPC name it always used');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.13.0 W3 — the new-session 404. The gateway answers the SAME `404` + `Session not found` for a
  // fresh id and for the different-profile case, so the body cannot discriminate; the app's own
  // provenance can, and that is the only thing the rule reads.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.13.0 W3: a 404 is a draft ONLY for an id this app minted - and the double banner is left alone', async () => {
    // (a) the registry's own semantics — module-level, exact, and empty-safe
    __resetDraftSessions();
    assert.equal(isDraftSession(''), false, 'an empty id is never a draft');
    assert.equal(isDraftSession('sess-9'), false, 'an id nobody minted is not a draft');
    markDraftSession('sess-9');
    assert.equal(isDraftSession('sess-9'), true);
    markDraftSession('');
    assert.equal(isDraftSession(''), false, 'marking nothing marks nothing');
    clearDraftSession('sess-9');
    assert.equal(isDraftSession('sess-9'), false, 'a successful read or submit retires the mark');

    // (b) a REAL mint marks, and the REAL 404 keeps its sentence intact
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    try {
      const created = await backend.createSession('Cora conversa');
      assert.ok(created.id, 'the socket mint answered an id');
      assert.equal(isDraftSession(created.id), true, 'the app knows it minted this id — that is the whole rule');
      await expectApiError(
        () => backend.messages(created.id, 'default'),
        (error) => {
          assert.equal(error.status, 404);
          // The banner is the SAME double sentence the user saw — `notFound(detail)` from the error
          // ladder, with the `technical` line appended by the getter. Nothing here is filtered: the
          // fix removes the SOURCE (a draft is no longer an error), not the words.
          assert.equal(
            error.message,
            t.errors.notFound(`Session not found: ${created.id}`),
            'the banner is the unchanged error ladder, composing the server detail verbatim',
          );
          assert.match(error.technical, /^HTTP 404 · Session not found: /, 'and the technical line still follows it');
        },
      );
      assert.equal(isDraftSession(created.id), true, 'a FAILED read does not clear the mark — that is the draft case');
      assert.equal(isDraftSession('sess-9'), false, 'and an id the app never minted is never a draft');
      // A session the gateway DOES hold reads normally (the mark is not the thing that makes a read work)
      const rows = await backend.messages('sess-1', 'default');
      assert.ok(Array.isArray(rows) && rows.length > 0);
      assert.equal(isDraftSession('sess-1'), false, 'reading someone else id never marks it');
    } finally {
      backend.dispose();
      await mock.close();
    }

    // (c) the screen's consult is the ONLY change in its error path, and no string is filtered anywhere
    const src = threadSource();
    assert.match(src, /if \(normalized\.status === 404 && isDraftSession\(sessionId\)\) \{/, 'the 404 branch reads the registry');
    assert.equal(
      (src.match(/clearDraftSession\(sessionId\)/g) ?? []).length,
      2,
      'cleared on the first successful READ and on the first successful SUBMIT',
    );
    assert.ok(!/includes\('does not exist'\)/.test(src), 'no string filtering in the thread screen');
    const errorsSrc = readFileSync(join(process.cwd(), 'src', 'api', 'errors.ts'), 'utf8');
    assert.ok(!/includes\('does not exist'\)/.test(errorsSrc), 'and none in the error ladder');
    assert.match(errorsSrc, /const what = serverMessage \|\| t\.errors\.resource;/, 'the 404 path is untouched');
    // (d) the string itself still exists, unmodified — the fix removed its SOURCE, not its words
    assert.equal(
      stringsFor('en').errors.notFound('Session not found'),
      'Session not found does not exist on the gateway (404).',
    );
    __resetDraftSessions();
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.13.0 W4 — boot: a stored credential connects by itself, a refused one falls back ONCE, and
  // "resume" means the profiles screen. The decision is pure (`src/boot.ts`); the socket work is real.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.13.0 W4: the boot machine - credentials present connects, a refused token falls back ONCE, a dead host is not a refusal', async () => {
    // (a) BOTH halves are the connection, and only those two
    assert.equal(hasStoredCredentials({ baseUrl: '', apiKey: '' }), false, 'nothing stored');
    assert.equal(hasStoredCredentials({ baseUrl: 'http://10.0.0.9:9119', apiKey: '' }), false, 'an address with no token is not a connection');
    assert.equal(hasStoredCredentials({ baseUrl: '', apiKey: 'k' }), false, 'a token with no address is not one either');
    assert.equal(hasStoredCredentials({ baseUrl: '  http://10.0.0.9:9119 ', apiKey: 'k' }), true, 'both present, whitespace ignored');

    // (b) the truth table — and the case that must NOT become a login screen
    assert.equal(bootStage({ ready: false, configured: true, probe: null }), 'wait', 'nothing is decided before the settings load');
    assert.equal(bootStage({ ready: true, configured: false, probe: null }), 'connect');
    assert.equal(bootStage({ ready: true, configured: true, probe: null }), 'profiles', 'the probe is still running: this screen, which owns its own loading state');
    assert.equal(bootStage({ ready: true, configured: true, probe: { kind: 'valid' } }), 'profiles');
    assert.equal(bootStage({ ready: true, configured: true, probe: { kind: 'refused', reason: 'r' } }), 'login');
    assert.equal(
      bootStage({ ready: true, configured: true, probe: { kind: 'unreachable', reason: 'r' } }),
      'profiles',
      'an unreachable host is NOT an invalid token — it keeps its connectivity banner',
    );
    assert.equal(LOGIN_STEP, 'sign-in', 'the fallback opens the wizard on its Sign-in step');

    // (c) the probe is the TOKEN-GATED route, driven live: good bearer → valid
    const ok = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await ok.listen();
    try {
      const backend = createBackend(settingsFor(ok.url, { apiKey: DASH_BEARER }));
      assert.deepEqual(await probeCredentials(backend), { kind: 'valid' });
      const paths = ok.calls.map((call) => call.path);
      assert.ok(paths.includes('/api/profiles'), `the probe asks /api/profiles — saw ${JSON.stringify(paths)}`);
      assert.ok(
        !paths.some((path) => /health|status/.test(path)),
        'and opens no unauthenticated health/status route to pretend it checked the token',
      );
      backend.dispose();
    } finally {
      await ok.close();
    }

    // (d) a REFUSED token is the login case, classified by the EXISTING classifier
    const refused = createMockDashboard({ port: 0, bearer: 'a-different-bearer-entirely' });
    await refused.listen();
    try {
      const backend = createBackend(settingsFor(refused.url, { apiKey: DASH_BEARER }));
      const verdict = await probeCredentials(backend);
      assert.equal(verdict.kind, 'refused', 'a 401 on the stored token is a refusal');
      assert.equal(verdict.kind === 'refused' && verdict.reason, t.errors.unauthorized, 'and it carries the reason the app shows');
      backend.dispose();
    } finally {
      await refused.close();
    }

    // (e) a DEAD host is not a refusal — the same credential must not be thrown away
    const dead = createMockDashboard({ port: 0 });
    await dead.listen();
    const deadUrl = dead.url;
    await dead.close();
    const deadBackend = createBackend(settingsFor(deadUrl, { apiKey: DASH_BEARER }));
    assert.equal((await probeCredentials(deadBackend)).kind, 'unreachable', 'no route is not a bad credential');
    deadBackend.dispose();

    // (f) DISCONNECT clears both halves IN THE SECURE STORE, not just in memory
    __resetStoreProbe();
    await saveSettings({ ...DEFAULT_SETTINGS, baseUrl: 'http://10.0.0.9:9119', apiKey: 'stored-token', routes: [] });
    const before = await loadSettings();
    assert.equal(before.apiKey.length > 0, true, 'the token really was persisted');
    assert.equal(before.baseUrl, 'http://10.0.0.9:9119');
    const patch = disconnectPatch();
    await saveSettings({ ...before, ...patch });
    const after = await loadSettings();
    assert.equal(after.apiKey, '', 'the token is gone from the secure store');
    assert.equal(after.baseUrl, '', 'and so is the address');
    assert.equal(hasStoredCredentials(after), false, 'so the next cold launch is the connect screen');
    __resetStoreProbe();

    // (g) the words: a DEDICATED disconnect key (never the tunnel's), and the login reason line
    assert.equal(stringsFor('en').connect.disconnect, 'Disconnect');
    assert.equal(stringsFor('en').connect.disconnected, 'Disconnected — the token and the address were removed from this phone.');
    assert.equal(stringsFor('pt').connect.disconnect, 'Desligar');
    assert.equal(stringsFor('pt').connect.disconnected, 'Ligação removida — o token e o endereço foram apagados deste telefone.');
    assert.ok(
      stringsFor('en').connect.disconnect !== stringsFor('en').connectivity.tunnelDown,
      'the tunnel string (Disconnected) is NOT borrowed as the action',
    );
    assert.equal(
      stringsFor('en').connect.loginRequired('X'),
      'The stored connection was refused. Sign in again. (X)',
      'the login screen says why it is here',
    );
    assert.ok(stringsFor('pt').connect.loginRequired('X').includes('X'), 'both tables carry it');

    // (h) the wiring: the machine is applied in ONE place, and the probe is a route, not a guess
    const indexSrc = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(indexSrc, /bootStage\(\{ ready: settingsReady, configured, probe: bootProbe \}\)/, 'the screen ASKS the machine');
    assert.match(indexSrc, /void probeCredentials\(backend\)/, 'and the probe is the token-gated call');
    assert.ok(!/api\/health/.test(indexSrc), 'no health route anywhere on the boot path');
    const bootSrc = readFileSync(join(process.cwd(), 'src', 'boot.ts'), 'utf8');
    assert.ok(!/api\/health/.test(bootSrc), 'and none in the machine itself');
    assert.match(bootSrc, /normalized\.isAuth/, 'the refusal is the EXISTING classifier, not a second one');
    const settingsSrc = readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8');
    assert.match(settingsSrc, /update\(disconnectPatch\(\)\)/, 'the Disconnect action applies the ONE patch');
    // (i) THE GATE. `shouldAutoOpen` must never be asked of the NOT-YET-LOADED settings: on the first
    // render `settings` is `DEFAULT_SETTINGS`, and the old code answered "nothing is configured" for a
    // phone that is fully configured — a race the Pixel 8 measured (the wizard for a connected phone).
    assert.match(
      indexSrc,
      /if \(!settingsReady \|\| !configured \|\| probed\.current\) return undefined;/,
      'the boot probe waits for loaded settings',
    );
    assert.match(
      indexSrc,
      /if \(!settingsReady\) return undefined;/,
      'and so does the wizard auto-open — it may never ask "is anything configured" of the defaults',
    );
    assert.match(indexSrc, /\}, \[settings, settingsReady, router\]\);/, 'and the gate is in the effect deps, so it re-decides once they arrive');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.0 W1 — THE SECOND MESSAGE. The gateway resolves every session-scoped RPC out of an
  // in-memory map (`_sess_nowait`, server.py:1228-1244) and a miss is `4001 session not found`; no
  // RPC can warm one (`prompt.submit` is gated on the same lookup, methods_prompt.py:756). Only
  // `session.resume` mints a resident session, and it mints a NEW runtime id (methods_session.py
  // :894-905, `ctx.mint()` at :970). So the retry must carry the LEASE the resume returned: 0.13.0's
  // step resumed, retried on the id the gateway had just replaced, and the second message failed.
  // ════════════════════════════════════════════════════════════════════════════════════════

  /** ONE `chatStream` turn, resolved when the client reports the turn closed. */
  const turnOnce = (
    backend: ReturnType<typeof createBackend>,
    sessionId: string,
    text: string,
  ): Promise<ApiError | null> =>
    new Promise((resolve) => {
      let seen: ApiError | null = null;
      backend.chatStream(
        sessionId,
        text,
        {
          onError: (error) => {
            seen = error;
          },
          onClose: () => resolve(seen),
        },
        '',
      );
    });

  test('0.14.0 W1: a cold second message resumes ONCE, the retry carries the returned lease, and the next send carries it too', async () => {
    // (a) the predicate is unchanged: the CODE is the discriminator, and only cold is cold
    assert.equal(isColdSessionRpc(new ApiError('cold', { kind: 'http', status: 4001 })), true);
    assert.equal(isColdSessionRpc(new ApiError('settling', { kind: 'http', status: 4009 })), false);

    /**
     * The MINTING resume — the live gateway's own shape. `sess-1` is NOT resident (`_sess_nowait`
     * answers 4001), and the resume answers with a runtime id that is not the one it was called with.
     */
    const lease = 'sess-1-lease-1';
    const cold = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldSessions: ['sess-1'], resumeMint: true });
    await cold.listen();
    const backend = createBackend(settingsFor(cold.url, { apiKey: DASH_BEARER }));
    try {
      const failed = await turnOnce(backend, 'sess-1', 'segunda mensagem');
      assert.equal(failed, null, 'the SECOND message goes through — a cold session is not the user\'s error');

      const sent = turnCalls(cold).map((call) => ({ method: call.method, session_id: String(call.params.session_id ?? '') }));
      assert.deepEqual(
        sent.map((call) => call.method),
        ['prompt.submit', 'session.resume', 'prompt.submit'],
        'the wire order is exact: submit, ONE resume, ONE retry — three calls, no fourth',
      );
      assert.equal(sent[0].session_id, 'sess-1', 'the first attempt names the STORED key');
      assert.equal(sent[1].session_id, 'sess-1', 'and so does the resume — the stored key is what it resumes');
      assert.equal(
        sent[2].session_id,
        lease,
        'the RETRY carries the lease the resume RETURNED, not the id it was called with',
      );

      // (b) the NEXT sentence: same session, the adopted lease, no second resume
      const third = await turnOnce(backend, 'sess-1', 'terceira mensagem');
      assert.equal(third, null, 'the next send goes through as well');
      const submits = cold.rpcCalls.filter((call) => call.method === 'prompt.submit');
      assert.equal(submits.length, 3, 'two turns: attempt + retry, then ONE more call');
      assert.equal(String(submits[2].params.session_id), lease, 'and it names the ADOPTED lease');
      assert.equal(cold.rpcCalls.filter((call) => call.method === 'session.resume').length, 1, 'still exactly ONE resume');

      /**
       * 0.26.1 W1 — THE ADMISSION KEY. `gateway/session_controls.py::submission` refuses a submit with
       * no `submission_id`/`input_id` (`invalid_params`, wire 4001) before any session is looked up,
       * which is why the FIRST message of every new session died as "4001 invalid_params" while
       * `profiles.list` and `session.create` worked. Asserted on the WIRE: what the mock received is
       * what the gateway's own contract validates.
       */
      for (const [index, call] of submits.entries()) {
        const key = call.params.submission_id;
        assert.equal(typeof key, 'string', `submit ${index} carries a submission_id`);
        assert.ok(typeof key === 'string' && key.length > 0, `submit ${index} carries a NON-EMPTY submission_id`);
      }
      assert.equal(
        String(submits[0].params.submission_id),
        String(submits[1].params.submission_id),
        'the cold retry REPLAYS one admission — it must not mint a second key for the same send',
      );
      assert.notEqual(
        String(submits[1].params.submission_id),
        String(submits[2].params.submission_id),
        'and a NEW send mints a NEW key: (principal, session, request_id) is UNIQUE, so a reused key is refused',
      );
    } finally {
      backend.dispose();
      await cold.close();
    }

    // (c) a SECOND cold answer STOPS: no fourth call, no second resume, and the reason reaches the caller
    const stubborn = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      coldSessions: ['sess-1'],
      resumeMint: true,
      coldAfterResume: true,
    });
    await stubborn.listen();
    const stubbornBackend = createBackend(settingsFor(stubborn.url, { apiKey: DASH_BEARER }));
    try {
      const refused = await turnOnce(stubbornBackend, 'sess-1', 'olá');
      assert.ok(refused, 'a retry that is refused again is reported, never painted as a finished turn');
      assert.equal(refused.status, 4001, 'with the registry\'s own status');
      assert.match(refused.message, /session not found/, 'and the registry\'s own sentence');
      assert.deepEqual(
        turnCalls(stubborn).map((call) => call.method),
        ['prompt.submit', 'session.resume', 'prompt.submit'],
        'THREE calls — no fourth, no second resume, no loop',
      );
    } finally {
      stubbornBackend.dispose();
      await stubborn.close();
    }

    // (d) a refusal that is NOT cold is never retried: ONE attempt, ZERO resumes
    const settling = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      submitRefusal: { code: 4009, message: 'session disconnect interrupt settling' },
    });
    await settling.listen();
    const settlingBackend = createBackend(settingsFor(settling.url, { apiKey: DASH_BEARER }));
    try {
      const refused = await turnOnce(settlingBackend, 'sess-1', 'olá');
      assert.equal(refused?.status, 4009, 'the settling refusal surfaces as itself');
      assert.deepEqual(turnCalls(settling).map((call) => call.method), ['prompt.submit'], 'ONE attempt, ZERO resumes');
    } finally {
      settlingBackend.dispose();
      await settling.close();
    }

    // (e) ONE resume in flight per stored key: two cold callers started together mint ONE lease
    const together = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldSessions: ['sess-1'], resumeMint: true });
    await together.listen();
    const togetherBackend = createBackend(settingsFor(together.url, { apiKey: DASH_BEARER }));
    try {
      const [first, second] = await Promise.all([
        togetherBackend.attachFile('sess-1', 'data:audio/mp4;base64,AAAA', 'nota-1.m4a', ''),
        togetherBackend.attachFile('sess-1', 'data:audio/mp4;base64,AAAA', 'nota-2.m4a', ''),
      ]);
      assert.equal(first.uploaded, true, 'the first cold caller continues on the lease');
      assert.equal(second.uploaded, true, 'and so does the second');
      const positions = together.rpcCalls.map((call, index) => ({ call, index }));
      const resumes = positions.filter((row) => row.call.method === 'session.resume');
      assert.equal(resumes.length, 1, 'TWO cold callers, ONE resume on the wire');
      const resumeAt = resumes[0].index;
      // The two callers genuinely race, and the mock models the registry honestly: the minting resume
      // DROPS the stored id from the cold set (`mock/dashboard.mjs` — `coldSessions` is filtered on a
      // minting resume), so a cold caller whose FIRST send lands after that resume is ACCEPTED under
      // the stored key and never needs a retry at all. Wire position is therefore NOT a proxy for what
      // a caller knew. Assert the causal invariants instead — never "every attempt after X names Y".
      const attaches = positions.filter((row) => row.call.method === 'file.attach');
      const leases = attaches.filter((row) => String(row.call.params.session_id) === lease);
      const before = attaches.filter((row) => row.index < resumeAt);
      assert.ok(
        before.length >= 1,
        'at least one attempt was made BEFORE the resume — the caller really was cold',
      );
      assert.ok(
        attaches.filter((row) => row.index > resumeAt).length >= 2,
        'and BOTH callers continue after it',
      );
      assert.ok(
        attaches.every((row) => {
          const id = String(row.call.params.session_id);
          return id === 'sess-1' || id === lease;
        }),
        'every attempt names either the stored key or the minted lease — never a third id',
      );
      assert.ok(
        before.every((row) => String(row.call.params.session_id) === 'sess-1'),
        'every attempt made before the resume names the stored key',
      );
      assert.ok(
        leases.every((row) => row.index > resumeAt),
        'the lease is never used before the resume that minted it',
      );
      assert.ok(
        leases.some((row) => row.index > resumeAt),
        'the retry carries the lease the resume returned, not the id it was called with',
      );
    } finally {
      togetherBackend.dispose();
      await together.close();
    }
  });

  test('0.14.0 W1: the WATCHER asks the registry too - a 4001 on session.activate resumes once and re-activates ON THE LEASE', async () => {
    const cold = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldSessions: ['sess-1'], resumeMint: true });
    await cold.listen();
    const backend = createBackend(settingsFor(cold.url, { apiKey: DASH_BEARER }));
    const unavailable: string[] = [];
    const watch = await backend.watchSession('sess-1', { onUnavailable: () => unavailable.push('x') }, '');
    try {
      const sent = turnCalls(cold).map((call) => ({ method: call.method, session_id: String(call.params.session_id ?? '') }));
      assert.deepEqual(
        sent.map((call) => call.method),
        ['session.activate', 'session.resume', 'session.activate'],
        'activate asks the registry, resumes ONCE, and retries ONCE',
      );
      assert.equal(sent[0].session_id, 'sess-1', 'the first activate names the stored key');
      assert.equal(sent[2].session_id, 'sess-1-lease-1', 'and the re-activate names the lease it was handed');
      assert.equal(unavailable.length, 0, 'a cold session that comes back is NOT an unavailable subscription');
    } finally {
      watch.close();
      backend.dispose();
      await cold.close();
    }

    // the source: activate now has THREE branches, and the 4007 one no longer discards what it resumed
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    const activateAt = backendSrc.indexOf('const activate = async (live: DashboardSocket)');
    assert.ok(activateAt > 0, 'the watcher\'s activate is still there');
    const activateBody = backendSrc.slice(activateAt, backendSrc.indexOf('const live = await shared();', activateAt));
    assert.match(activateBody, /isColdSessionRpc\(normalized\)/, 'the 4001 branch is INSIDE activate, next to…');
    assert.match(activateBody, /normalized\.status === 4007/, '…the 4007 branch…');
    assert.match(activateBody, /normalized\.status === 4009/, '…and the 4009 branch');
    assert.match(activateBody, /adoptLease\(sessionId, answer\)/, 'the 4007 resume ADOPTS the lease it was handed');

    /**
     * …and the lease the 4007 branch adopts is the one LATER RPCs send — behaviour, not only a source
     * reading: the watcher is refused 4007, resumes ONCE, adopts the runtime id that resume minted, and
     * the next session-scoped RPC rides it with no second resume.
     */
    const reattach = createMockDashboard({ port: 0, bearer: DASH_BEARER, activateRefusal: 4007, resumeMint: true });
    await reattach.listen();
    const reattachBackend = createBackend(settingsFor(reattach.url, { apiKey: DASH_BEARER }));
    const handle = await reattachBackend.watchSession('sess-1', { onUnavailable: () => unavailable.push('reattach') }, '');
    try {
      assert.deepEqual(
        turnCalls(reattach).map((call) => call.method),
        ['session.activate', 'session.resume'],
        '4007: one activate, ONE resume — and the resume answers with a new runtime id',
      );
      reattach.rpcCalls.length = 0;
      const attached = await reattachBackend.attachFile('sess-1', 'data:audio/mp4;base64,AAAA', 'nota.m4a', '');
      assert.equal(attached.uploaded, true, 'the next session-scoped RPC goes through');
      assert.deepEqual(
        reattach.rpcCalls.map((call) => String(call.params.session_id)),
        ['sess-1-lease-1'],
        'and it goes out on the ADOPTED lease — no second resume, nothing on the replaced id',
      );
      assert.equal(unavailable.length, 0, 'a 4007 that resume fixed was never an unavailable subscription');
    } finally {
      handle.close();
      reattachBackend.dispose();
      await reattach.close();
    }
  });

  test('0.14.0 W1: the composer is cleared on SUCCESS only - a failed turn leaves the user\'s sentence in the box', () => {
    const src = threadSource();
    const sendAt = src.indexOf('const send = useCallback');
    const sendBody = src.slice(sendAt, src.indexOf('const stop = useCallback', sendAt));
    assert.ok(sendAt > 0 && sendBody.includes('await submitTurn('), 'the send path is the one under test');
    const submitAt = sendBody.indexOf('await submitTurn(');
    const okAt = sendBody.indexOf('if (turn.ok)');
    const failAt = sendBody.indexOf('} else if (');
    // 0.18.0 — the clear is now ONE helper (`commitDraft`), because the box and the PERSISTED draft must
    // empty together. The rule under test is unchanged: exactly one clear, after the turn landed, inside
    // the success branch. A bare `setDraft('')` on this path would empty the box but keep the draft.
    const clears = sendBody.match(/commitDraft\(\)/g) ?? [];
    assert.equal(clears.length, 1, 'ONE clear on the send path');
    assert.equal(sendBody.match(/setDraft\(''\)/g)?.length ?? 0, 0, 'and it is not a bare setState — the draft goes too');
    const clearAt = sendBody.indexOf('commitDraft()');
    assert.ok(clearAt > submitAt, 'the clear runs AFTER the turn is known to have landed — it used to run before');
    assert.ok(okAt < clearAt && clearAt < failAt, 'and inside the SUCCESS branch, beside the staged-attachment clear');
    assert.ok(sendBody.indexOf('setStaged([])') < clearAt, 'the same rule the staged attachments already follow');
    assert.match(
      sendBody,
      /setAttachNote\(\(turn\.reason \?\? ''\)\.trim\(\)\)/,
      'and a failed turn still says WHY, in the note, with the sentence still in the box',
    );
  });

  test('0.14.0 W1: the lease has ONE holder and ONE reader, and every session-scoped RPC names it', () => {
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    // one writer for the lease map, and ONE function that reads it (0.14.2 W1 folded the frame
    // filter onto `leaseFor`, so a minted session's frames and its RPCs can never disagree)
    assert.equal((backendSrc.match(/leases\.set\(/g) ?? []).length, 1, 'ONE writer of the lease map');
    assert.equal((backendSrc.match(/leases\.get\(/g) ?? []).length, 1, 'ONE read of it, inside `leaseFor`');
    assert.equal(
      (backendSrc.match(/leaseFor\(/g) ?? []).length,
      13,
      'thirteen call sites: the six 0.14.0 read paths plus 0.16.0\'s five session-scoped RPCs plus 0.31.0\'s pendingRequestFor fallback plus 0.37.0\'s authority-fallback resume',
    );
    // the retry is built from the params WITH the lease, never the params as they arrived
    assert.match(
      backendSrc,
      /const attempt = \(lease: string\) => live\.rpc<T>\(method, \{ \.\.\.params, session_id: lease \}\);/,
      'the retry substitutes the lease',
    );
    assert.ok(
      !/return await live\.rpc<T>\(method, params\);/.test(backendSrc),
      'the old retry — which re-used the id the gateway had just replaced — is GONE',
    );
    // the attach path and the text path share ONE step
    assert.equal((backendSrc.match(/await withColdSession\(/g) ?? []).length, 1, 'the text path goes through the step');
    assert.equal((backendSrc.match(/=> withColdSession<T>\(/g) ?? []).length, 1, 'and the attach wrapper IS the step');
    // THREE resume call sites: the ONE cold step, the watcher's 4007 branch, and 0.37.0's
    // -32601 authority fallback (the authority serves session.resume, not the legacy activate)
    assert.equal(
      (backendSrc.match(/'session\.resume'/g) ?? []).length,
      3,
      'three resume call sites, and one single-flight home for the resume in flight',
    );
    assert.equal((backendSrc.match(/singleFlightResume\(/g) ?? []).length, 2, 'the cold ones go through it');
    // and the frames of a resumed session are not filtered out of its own subscription
    assert.match(backendSrc, /const frameBelongsTo = /, 'frames are matched on BOTH identities');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.1 W1 — the profile the user PICKED reaches the wire, and the gateway's OWN answer is read
  // back. The defect: every session this phone created landed in `default` (Crabby) whatever was
  // picked — 47 of them — because the dashboard `createSession` dropped the profile one frame before
  // the wire AND the mock never echoed it back, so no check could see either half. The mock now
  // models the real contract on both sides (params recorded, `profile_name` answered).
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.14.1 W1: the profile the user picked reaches the wire - the recorded session.create params carry it', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    try {
      const created = await backend.createSession('Cora conversa', 'host');
      const call = mock.rpcCalls.find((entry) => entry.method === 'session.create');
      assert.ok(call, 'the create reached the gateway over the socket');
      assert.equal(String(call.params.profile), 'host', 'THE PROFILE IS ON THE WIRE — this is the defect');
      assert.equal(String(call.params.title), 'Cora conversa', 'and the title did not move');
      assert.equal(created.profile, 'host', 'the row carries what the gateway reported as the profile it built under');

      // The two shapes that must NOT gain a `profile: ""` (R1): no profile asked for ⇒ no key at all.
      mock.rpcCalls.length = 0;
      await backend.createSession('', 'host');
      assert.deepEqual(mock.rpcCalls.map((entry) => entry.params), [{ profile: 'host' }], 'an untitled create sends the profile and no title key');
      mock.rpcCalls.length = 0;
      await backend.createSession('Sem perfil');
      assert.deepEqual(mock.rpcCalls.map((entry) => entry.params), [{ title: 'Sem perfil' }], 'no profile asked for ⇒ no profile key, never an empty one');

      // R2 — one shape, both implementations: no implementation may accept a profile and drop it.
      const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
      assert.equal(
        (backendSrc.match(/async createSession\(title, profile = ''\)/g) ?? []).length,
        2,
        'both implementations take the profile',
      );
      assert.match(backendSrc, /if \(asked\) params\.profile = asked;/, 'the dashboard one puts it on the wire');
      assert.match(backendSrc, /await api\.createSession\(title, profile\)/, 'the legacy one still hands it to its own call');
      assert.ok(
        !/'session\.create', title\.trim\(\) \? \{ title: title\.trim\(\) \} : \{\}/.test(backendSrc),
        'and the shape that dropped it is GONE',
      );
    } finally {
      backend.dispose();
      await mock.close();
    }
  });

  test("0.14.1 W1: the gateway's own answer is read back - a mismatch is a NOTICE naming both profiles, never a failed create", async () => {
    // 'host' asked, 'default' built: the misfiling shape the mock can now answer with.
    const misfiling = createMockDashboard({ port: 0, bearer: DASH_BEARER, createProfileEcho: 'default' });
    await misfiling.listen();
    const backend = createBackend(settingsFor(misfiling.url, { apiKey: DASH_BEARER }));
    try {
      const created = await backend.createSession('Cora conversa', 'host');
      assert.ok(created.id, 'the create SUCCEEDED — a bookkeeping disagreement is not a failure');
      assert.equal(created.profile, 'default', 'the row carries the profile the gateway REPORTED, not the one asked for');
      const createCall = misfiling.rpcCalls.find((call) => call.method === 'session.create');
      assert.equal(String(createCall?.params.profile), 'host', 'and the app still asked for the profile the user picked');

      const known = [{ name: 'default', isDefault: true }, { name: 'host', isDefault: false }];
      const disagreement = profileEchoDisagreement({ requested: 'host', reported: created.profile, known });
      assert.deepEqual(disagreement, { requested: 'host', reported: 'default' }, 'the mismatch is detected, naming both');
      const sentence = t.plus.profileEcho(disagreement!.requested, disagreement!.reported);
      assert.match(sentence, /host/, 'the notice names the profile that was asked for');
      assert.match(sentence, /default/, 'and the one the session actually landed in');
    } finally {
      backend.dispose();
      await misfiling.close();
    }

    // The screen's own wiring: the notice rides the channel a failed create already uses, inside the
    // create path, and nothing there throws — a throw would take the "+ new session" control down.
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    const createAt = hook.indexOf('const createSession = useCallback');
    assert.ok(createAt > 0, 'the hook still creates sessions in one place');
    const createBody = hook.slice(createAt, hook.indexOf('const createProfile = useCallback', createAt));
    assert.match(createBody, /await backend\.createSession\(title, name\)/, 'the profile the user picked is the one asked for');
    assert.match(
      createBody,
      /profileEchoDisagreement\(\{ requested: name, reported: created\?\.profile, known: profiles \}\)/,
      "the read-back compares the request with the gateway's answer",
    );
    assert.match(
      createBody,
      /setNotice\(t\.plus\.profileEcho\(disagreement\.requested, disagreement\.reported\)\)/,
      'and says it out loud, naming both',
    );
    assert.ok(!/throw /.test(createBody), 'a create that succeeded is never reported as failed');
    assert.match(createBody, /log\.warn\('api', [^)]*no profile_name/, 'a gateway that answers no profile at all is RECORDED, not invented');
  });

  test('0.14.1 W1: and the read-back does NOT fire on a correct create - the launch profile and its launcher basenames included', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    try {
      const created = await backend.createSession('Cora conversa', 'default');
      assert.equal(created.profile, 'default', 'the launch profile resolves to itself');
      const launch = [{ name: 'default', isDefault: true }];
      assert.equal(profileEchoDisagreement({ requested: 'default', reported: created.profile, known: launch }), null, 'the launch row: NO notice');
      assert.equal(profileEchoDisagreement({ requested: 'host', reported: 'host', known: launch }), null, 'a profile the gateway resolved to itself: no notice');

      /**
       * R3's trap. A launch-profile row may be keyed by a launcher basename, which the server
       * canonically resolves to the launch profile (`_canonical_profile_request`,
       * `tui_gateway/server.py:529-542`) — `.hermes`/`hermes` → `default`, and NO notice may fire for it.
       */
      for (const alias of ['.hermes', 'hermes']) {
        assert.equal(
          profileEchoDisagreement({ requested: alias, reported: 'default', known: launch }),
          null,
          `"${alias}" IS the launch profile — the reply is correct, not a disagreement`,
        );
      }
      assert.equal(isLaunchProfileBasename('.HERMES'), true, 'and the rule is case-insensitive, like the server\'s');

      // …and the exemption is BOUNDED: a real profile of that name wins, so a reply naming another
      // profile is a genuine misfiling and stays reported.
      const withHermes = [{ name: 'default', isDefault: true }, { name: 'hermes', isDefault: false }];
      assert.deepEqual(
        profileEchoDisagreement({ requested: 'hermes', reported: 'default', known: withHermes }),
        { requested: 'hermes', reported: 'default' },
        'a real "hermes" profile exists ⇒ the gateway resolves it to itself; `default` means the session went elsewhere',
      );

      // An older gateway that answers no `profile_name` at all: UNKNOWN, never a disagreement.
      assert.equal(profileEchoDisagreement({ requested: 'host', reported: null }), null, 'no answer is not a disagreement');
      assert.equal(profileEchoDisagreement({ requested: 'host', reported: '' }), null, 'nor is an empty one');
      assert.equal(profileEchoDisagreement({ requested: '', reported: 'default' }), null, 'and a create that asked for nothing cannot disagree');
    } finally {
      backend.dispose();
      await mock.close();
    }

    // The same UNKNOWN shape end to end: a reply with an empty `profile_name` still resolves, and the
    // row carries NULL rather than a name the app made up.
    const quiet = createMockDashboard({ port: 0, bearer: DASH_BEARER, createProfileEcho: '' });
    await quiet.listen();
    const quietBackend = createBackend(settingsFor(quiet.url, { apiKey: DASH_BEARER }));
    try {
      const created = await quietBackend.createSession('Cora conversa', 'host');
      assert.ok(created.id, 'the create still succeeded');
      assert.equal(created.profile, null, 'no reported profile ⇒ null, never the requested name echoed back');
    } finally {
      quietBackend.dispose();
      await quiet.close();
    }
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.1 W2 (§10) — the app can say which version it is. the user, 2026-10-14: *"try to squeeze in a
  // version button to the settings for 0141, so i can tell within the app which version I'm running"*.
  // The row is DATA (the plan module), its label is built from the ONE reader, and it paints with the
  // gateway unreachable. The artifact half of the proof is §10.4, in the verifier, because the suite
  // cannot read the APK.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.14.1 W2: the version FOOTER row - the label is BUILT from the reader, and the screen never types it', () => {
    // §10.3.1 — for given inputs, the label is `Personae <version> (<versionCode>)`
    const fixture = versionFrom(
      { name: 'Personae', version: '0.14.1', android: { versionCode: 18 } },
      { os: 'android', osVersion: 36, device: 'Pixel 8' },
    );
    const row = versionFooterRow(fixture, 'http://100.64.0.2:9119');
    assert.equal(row.label, 'Personae 0.14.1 (18)', 'name, version, versionCode in parentheses');
    assert.equal(row.id, 'version', 'the footer has its own id, not a page id');
    assert.deepEqual(
      row.detail.map((line) => line.key),
      ['versionName', 'versionCode', 'system', 'connection'],
      '§10.2: versionName, versionCode, the OS/device, and the active connection',
    );
    assert.deepEqual(row.detail.map((line) => line.value), ['0.14.1', '18', 'android 36 · Pixel 8', 'http://100.64.0.2:9119']);
    // …and it moves with the value: a release bump needs no edit to the screen
    assert.equal(versionFooterRow({ ...fixture, version: '9.9.9', versionCode: '99' }, '').label, 'Personae 9.9.9 (99)');
    assert.equal(systemLine({ ...fixture, device: '' }), 'android 36', 'an unnamed handset leaves the OS line alone');

    // §10.2 — it is a FOOTER, never a section row, and it did not loosen the row type to become one
    assert.deepEqual(settingsRows().map((r) => r.id), ['agent', 'notifications', 'gateway', 'messages'], 'the index rows are unchanged');
    assert.ok(!settingsRows().some((r) => (r.id as string) === 'version'), 'the footer is not a section row');
    assert.ok(!(visiblePageIds() as readonly string[]).includes('version'), 'and it opens no sub-page');
    assert.deepEqual(settingsFooterRows(fixture, '').map((r) => r.id), ['version'], 'one footer row, drawn under them');

    // …and the SCREEN prints the plan's label rather than a number of its own
    const code = settingsCode();
    assert.match(code, /settingsFooterRows\(appVersion\(\), form\.baseUrl\)\.map\(/, 'the footer comes from the plan, with LOCAL inputs');
    assert.match(code, /\{row\.label\}/, "the screen prints the plan's label");
    assert.match(code, /row\.detail\.map\(/, 'and the disclosure prints the plan\'s detail');
    assert.ok(!/['"]\d+\.\d+\.\d+['"]/.test(code), 'no version number is a literal anywhere in app/settings.tsx');
    assert.ok(!/appVersion:\s*['"]|versionCode:\s*['"]/.test(code), 'the support-log header takes its two values from the reader too');
  });

  test('0.14.1 W2: ONE reader - only src/logging.ts reads the config version fields, and both callers use it', () => {
    // §10.3.2 — the repo's existing source-guard style (tests/run.ts:966-975): walk the production tree,
    // strip comments, and name the files that carry the rule.
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.tsx?$/.test(entry.name)) continue;
        if (codeOnly(readFileSync(full, 'utf8')).includes('expoConfig')) out.push(full.slice(process.cwd().length + 1));
      }
      return out;
    };
    const readers = [...walk(join(process.cwd(), 'src')), ...walk(join(process.cwd(), 'app'))].sort();
    assert.deepEqual(readers, ['src/logging.ts'], 'exactly ONE module reads the embedded config — the reader');
    const reader = codeOnly(readFileSync(join(process.cwd(), 'src', 'logging.ts'), 'utf8'));
    assert.match(reader, /export function appVersion\(\): AppVersion/, 'and it exports the one function that answers the question');
    assert.match(reader, /expoConfig/, 'the read itself is there');

    // the two callers that used to read it themselves now call the reader
    assert.match(settingsCode(), /appVersion\(\)/);
    assert.match(wizardCode(), /appVersion\(\)/);
    assert.ok(!/expoConfig|Constants/.test(settingsCode()), 'the settings screen reads no config of its own');
    assert.ok(!/expoConfig|Constants/.test(wizardCode()), 'nor does the wizard');

    // and the reader answers OFF the phone: the suite imports it and gets `unknown`, never a fabrication.
    // (`expo-constants` reaches react-native, which this runner cannot parse — so a top-level import in
    // logging.ts would have taken the whole suite down; the lazy read is what makes this line possible.)
    const here = appVersion();
    assert.equal(here.version, UNKNOWN_VERSION, 'no embedded config here ⇒ unknown, not a version');
    assert.equal(versionLabel(here), 'Personae unknown (unknown)');
  });

  test('0.14.1 W2: the row paints with the gateway UNREACHABLE - no backend, no recheck, no gateway status', () => {
    // §10.3.3 (R-W2.3). The moment you most want to know what is installed is the moment the connection
    // is broken, so the row takes exactly two LOCAL inputs and nothing else.
    assert.equal(versionFooterRow.length, 2, 'the row is built from the version value and this phone\'s address — nothing else');
    const row = versionFooterRow(appVersion(), '');
    assert.equal(row.label, 'Personae unknown (unknown)', 'a complete label even with nothing readable');
    assert.deepEqual(
      row.detail.map((line) => line.value).filter((value) => !value.trim()),
      [],
      'every detail line has something to say',
    );
    assert.equal(row.detail[row.detail.length - 1].value, NO_CONNECTION, 'no stored address is said as such');
    assert.equal(versionDetails(versionFrom(null), ' http://10.0.0.9:9119 ')[3].value, 'http://10.0.0.9:9119', 'a stored address is trimmed, not masked');

    // …and the screen draws it with a LOCAL value, outside every connectivity gate: the second argument
    // is `form.baseUrl` (a stored setting), never the diagnostic/probe/recheck state.
    const code = settingsCode();
    assert.ok(!/settingsFooterRows\(appVersion\(\), (diagnostic|probe|busy|status)/.test(code), 'nothing gateway-shaped reaches the row');
    assert.match(code, /settingsFooterRows\(appVersion\(\), form\.baseUrl\)/, 'the stored address is what it shows');
    // the label the user reads is built by the plan, and the plan's own read is the reader's value
    assert.match(settingsCode(), /\{row\.label\}/, 'the row paints the plan`s label');
    assert.ok(!/versionLabel\s*\(/.test(settingsCode()), 'the screen does not rebuild the label itself');
  });

  test('0.14.1 W2: the log header and the plan keep the shape they had — the READ moved, not the contract', () => {
    // §10.3.4 — the refactor of R-W2.1 must leave the two interfaces it touched unchanged in intent: the
    // support-log header's line, and the Settings plan's rows. These are the same claims their own
    // long-standing checks make, asked again here at the point the values are now sourced from.
    const doc = buildLogDocument(
      { appVersion: '0.14.1', versionCode: '18', surface: 'dashboard', baseUrl: 'http://10.0.0.15:9119' },
      '',
      [],
    );
    assert.match(doc, /App: 0\.14\.1 \(versionCode 18\)/, 'the header still prints `App: <version> (versionCode <code>)`');
    assert.deepEqual(settingsRows().map((r) => r.id), ['agent', 'notifications', 'gateway', 'messages'], 'the index rows are the same three');
    assert.deepEqual(subPageRows('gateway').map((r) => r.id), ['advanced'], 'and Advanced is still inside Gateway Settings');
    assert.equal(pageTitle('index'), t.settings.pagesTitle, 'the index title is unchanged');
    // the header's two values come from the reader's fields, in the one place that composes them
    const src = settingsSource();
    assert.match(src, /appVersion: installed\.version/);
    assert.match(src, /versionCode: installed\.versionCode/);
    assert.match(src, /const installed = appVersion\(\)/, 'read once, in the export path');
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.2 W1 — a new chat opens on the STORED key, and its first turn still names the runtime id.
  //
  // Measured live on the Pixel 8 (2026-10-17): `session.create` ("+ → New session") landed a session
  // the roster could list, and the thread screen answered `HTTP 404 · Session not found` for the id it
  // had just been handed — so the first answer, which the agent really produced (853 chars in
  // personae-e2e's state.db), never painted. The gateway answers TWO ids
  // (`tui_gateway/methods_session.py:477`): `session_id` (runtime — no REST route resolves it, ever)
  // and `stored_session_id` (the key every route and the roster use). The app kept only the first, and
  // the mock answered only the first, so 331 green checks could not see it.
  // ════════════════════════════════════════════════════════════════════════════════════════
  test('0.14.2 W1: create opens the STORED id, and the first turn still names the runtime one — across two backend objects', async () => {
    __resetDraftSessions();
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    // The roster mints; the thread screen holds a DIFFERENT Backend (useBackend is per component).
    const roster = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const thread = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const until = async (predicate: () => boolean, ms = 3000) => {
      const started = Date.now();
      while (Date.now() - started < ms) {
        if (predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return false;
    };
    try {
      const created = await roster.createSession('Cora conversa', 'host');
      assert.equal(
        created.id,
        '20260101_000001_mint1',
        'the id is the STORED key (what the roster lists, what GET /api/sessions/{id} resolves) — not `sess-new-1`',
      );
      assert.ok(isDraftSession(created.id), 'still a draft: the row is written by the first prompt, not by the create');

      await assert.rejects(
        () => thread.messages(created.id, 'host'),
        (error: any) => error?.status === 404,
        'before the first prompt the stored key 404s — the exact window the draft mark absorbs',
      );

      thread.chatStream(created.id, 'olá', { onError: () => {}, onClose: () => {} }, 'host');
      const submitted = await until(() => mock.rpcCalls.some((call: any) => call.method === 'prompt.submit'));
      assert.ok(submitted, 'the turn reached the gateway');
      const call = mock.rpcCalls.find((entry: any) => entry.method === 'prompt.submit');
      assert.equal(
        String(call.params.session_id),
        'sess-new-1',
        'the turn names the RUNTIME id the mint answered — the thread backend never saw the create',
      );
      assert.equal(
        mock.rpcCalls.some((entry: any) => entry.method === 'session.resume'),
        false,
        'and it needed NO resume: the mint registry is the lease, not a cold session',
      );

      // The row exists now, so the same stored key reads back — what the thread screen does on
      // `message.complete` (`finishTurn` → `loadThread`). Before the fix this call was the 404.
      const rows = await thread.messages(created.id, 'host');
      assert.ok(Array.isArray(rows) && rows.length > 0, 'the stored key answers its transcript after the first prompt');

      // One shape, both surfaces: an older gateway that answers only `session_id` is still usable.
      const shape = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
      assert.match(shape, /const stored = typeof result\.stored_session_id === 'string'/, 'the stored key is read off the reply');
      assert.match(shape, /const id = stored \|\| runtime;/, 'and preferred over the runtime id');
      const mockSrc = readFileSync(join(process.cwd(), 'mock', 'dashboard.mjs'), 'utf8');
      assert.match(mockSrc, /stored_session_id: storedSessionId/, 'the mock now models the two-id contract it used to hide');
    } finally {
      roster.dispose();
      thread.dispose();
      await mock.close();
    }
  });

  /**
   * SUPERSEDED 0.20.1 — this check used to pin the label of a sheet that no longer exists ("the
   * new-session sheet no longer labels its create button \"Rename…\""). Pedro, 2026-11-11: "allow the
   * user to quickly create a new session, don't ask for the name, just allow him to rename the
   * session." The prompt is gone, so the check now pins the NEW contract — create is one tap and
   * carries no title — and its name says so.
   */
  test('0.20.1: a new session is created on the tap, with no name prompt in front of it', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');

    assert.doesNotMatch(
      src,
      /askFor\('new-session'/,
      'nothing may ask for a name before creating; the create happens on the tap',
    );
    assert.doesNotMatch(
      src,
      /prompt === 'new-session'/,
      'a dead prompt branch is a path that lies about what the app can do',
    );

    const creates = [...src.matchAll(/createSession\(([^)]*)\)/g)].map((m) => m[1]);
    assert.ok(creates.length >= 2, `both create paths must survive the removal (found ${creates.length})`);
    for (const args of creates) {
      assert.match(
        args,
        /,\s*''\s*$/,
        `create must carry no title — got createSession(${args})`,
      );
    }
  });


  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.3 — the three asks of 2026-10-18, as behaviour rather than as source shape.
  // ════════════════════════════════════════════════════════════════════════════════════════

  test('0.14.3: the Messages switches hide exactly their own kind — and nothing else', () => {
    const rows = [
      { id: 'u1', role: 'user', content: 'hello' },
      { id: 'a1', role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'shell', arguments: '{}' } }] },
      { id: 't1', role: 'tool', content: 'ok', tool_call_id: 'c1', tool_name: 'shell' },
      { id: 'r1', role: 'assistant', content: '', reasoning: 'because' },
      { id: 'a2', role: 'assistant', content: 'the answer' },
      { id: 'c1', role: 'user', content: '[CONTEXT COMPACTION — REFERENCE ONLY] earlier turns…' },
      { id: 'n1', role: 'assistant', content: 'turn failed', display_kind: 'failed_turn' },
      { id: 'h1', role: 'tool', content: 'scaffolding', display_kind: 'hidden' },
    ] as never as Parameters<typeof buildItems>[0];

    // defaults: everything the app paints today — the four on, scaffolding still dropped
    const defaults = buildItems(rows);
    assert.equal(defaults.some((item) => item.kind === 'tools'), true, 'tool calls paint by default');
    assert.equal(defaults.some((item) => item.kind === 'reasoning'), true, 'thinking paints by default');
    assert.equal(defaults.some((item) => (item as { text?: string }).text?.includes('CONTEXT COMPACTION')), true,
      'compaction paints by default');
    assert.equal(defaults.some((item) => (item as { text?: string }).text === 'turn failed'), true, 'notices paint');
    assert.equal(defaults.some((item) => (item as { text?: string }).text === 'scaffolding'), false,
      'scaffolding is dropped by default — a switch that changes nothing on install');

    // each switch removes ONLY its kind
    const noTools = buildItems(rows, { ...DEFAULT_MESSAGE_VISIBILITY, tools: false });
    assert.equal(noTools.some((item) => item.kind === 'tools'), false, 'tools off → no tools card');
    assert.equal(noTools.some((item) => item.kind === 'reasoning'), true, '…and thinking still paints');
    assert.equal(noTools.some((item) => (item as { text?: string }).text === 'the answer'), true,
      'the prose of the same turn survives — hiding the call never hides the answer');

    const noThinking = buildItems(rows, { ...DEFAULT_MESSAGE_VISIBILITY, reasoning: false });
    assert.equal(noThinking.some((item) => item.kind === 'reasoning'), false, 'thinking off → no reasoning card');
    assert.equal(noThinking.some((item) => item.kind === 'tools'), true, '…and tools still paint');

    const noCompaction = buildItems(rows, { ...DEFAULT_MESSAGE_VISIBILITY, compaction: false });
    assert.equal(noCompaction.some((item) => (item as { text?: string }).text?.includes('CONTEXT COMPACTION')), false);

    const noNotices = buildItems(rows, { ...DEFAULT_MESSAGE_VISIBILITY, notices: false });
    assert.equal(noNotices.some((item) => (item as { text?: string }).text === 'turn failed'), false);

    // A scaffolding row that is a TOOL row surfaces inside the tool card (an orphan result), not as a
    // bubble — so the assertion looks where the row actually lands.
    const withScaffolding = buildItems(rows, { ...DEFAULT_MESSAGE_VISIBILITY, scaffolding: true });
    const callsOfItems = withScaffolding
      .filter((item) => item.kind === 'tools')
      .flatMap((item) => (item as { calls: { result: string | null }[] }).calls);
    assert.equal(callsOfItems.some((call) => call.result === 'scaffolding'), true,
      'scaffolding on → the raw row is readable');

    // the classifier, on its own
    assert.equal(messageKindOf({ content: 'x', display_kind: 'hidden' }), 'scaffolding');
    assert.equal(messageKindOf({ content: 'x', display_kind: 'failed_turn' }), 'notices');
    assert.equal(messageKindOf({ content: 'x', display_kind: 'internal_notification' }), 'notices');
    assert.equal(messageKindOf({ content: 'plain' }), null, 'an ordinary turn is governed by no switch');
    assert.equal(messageKindOf({ content: 'x', display_kind: 'steer' }), null,
      'a mid-turn steer is the user’s own words — never hideable');
    assert.equal(isCompactionContent('  [CONTEXT COMPACTION — REFERENCE ONLY] x'), true, 'leading space tolerated');
    assert.equal(isCompactionContent('not a summary'), false);

    // a foreign blob cannot blank the page
    assert.deepEqual(normalizeMessageVisibility(undefined), DEFAULT_MESSAGE_VISIBILITY);
    assert.deepEqual(normalizeMessageVisibility({ tools: false, junk: 1 }), {
      ...DEFAULT_MESSAGE_VISIBILITY,
      tools: false,
    });
    assert.deepEqual(normalizeMessageVisibility({ reasoning: 'yes' }), DEFAULT_MESSAGE_VISIBILITY,
      'a non-boolean is ignored, never coerced');
  });

  test('0.14.3: the scroll-to-end button appears away from the end, and never at it', () => {
    assert.equal(SCROLL_BUTTON_PX > PIN_THRESHOLD_PX, true, 'the button needs more distance than the pin');
    assert.equal(showsScrollButton(0), false, 'at the very bottom there is nothing to scroll to');
    assert.equal(showsScrollButton(PIN_THRESHOLD_PX), false, 'a pinned reader sees no button');
    assert.equal(showsScrollButton(SCROLL_BUTTON_PX), false, 'exactly at the threshold is still "at the end"');
    assert.equal(showsScrollButton(SCROLL_BUTTON_PX + 1), true, 'one pixel past it appears');
    assert.equal(showsScrollButton(10_000), true);
    assert.equal(showsScrollButton(Number.NaN), false, 'a metric that is not finite is not a reason to paint');
  });

  test('0.14.3: the settings page is DEVICE-LOCAL, and lists both sections', () => {
    const rows = settingsRows();
    const messages = rows.find((row) => row.id === 'messages');
    assert.ok(messages, 'there is a Messages row');
    assert.equal(messages?.scope, 'device-local', 'Pedro: per phone — it must never travel as a preference');
    assert.equal(parentPage('messages'), 'index', 'it is an index row, one back tap from Settings');
    assert.deepEqual(VISIBILITY_SECTIONS.map((section) => section.id), ['process', 'context'],
      'the two sides he asked for, in that order');
    assert.deepEqual(VISIBILITY_SECTIONS[0].kinds, ['reasoning', 'tools'], 'thinking + tool calls');
    assert.deepEqual(VISIBILITY_SECTIONS[1].kinds, ['compaction', 'notices', 'scaffolding'],
      'compaction + status + scaffolding');
    // the caveat is IN the page, verbatim — his instruction, and the app cannot filter previews
    assert.match(t.settings.messages.caveat, /This may not work without changes to hermes/,
      'the caveat Pedro asked for, in his own words');
  });


  // ════════════════════════════════════════════════════════════════════════════════════════
  // 0.14.3 — a markdown LIST inside a bubble must wrap at the bubble's cap, not one character per line.
  //
  // Measured on the Pixel 8, 2026-10-18 (Pedro's screenshot): a user message that was a list painted as
  // a vertical ribbon one letter wide. `flex: 1` is `flex-basis: 0%`, and a 0% basis inside a bubble
  // whose width is content-driven gives the paragraph NO intrinsic width — the row collapsed to the
  // 22 dp marker. Layout cannot be rendered on this host, so the check pins the RULE that made it right:
  // a shrinkable body (never a flex-distributed one) behind a fixed-width hang marker.
  // ════════════════════════════════════════════════════════════════════════════════════════
  test('0.14.3: a markdown list hangs under a fixed marker column and its body can SHRINK', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'MessageBody.tsx'), 'utf8');
    assert.match(src, /listRow: \{ flexDirection: 'row' \}/, 'the marker and the text are one row');
    assert.match(src, /marker: \{ width: MARKER_WIDTH/, 'the marker column is fixed, so wrapped lines hang');
    assert.match(src, /listBody: \{ flexShrink: 1, minWidth: 0 \}/,
      'the body SHRINKS; `flex: 1` (basis 0) is what collapsed a content-sized bubble to one character');
    assert.ok(!/listBody: \{ flex: 1/.test(src), 'the collapsing shorthand is gone');
    // and no other block in the renderer repeats the mistake
    assert.equal((src.match(/flex: 1,/g) ?? []).length, 0, 'no flex:1 inside the markdown renderer');
  });


  test('0.14.6: the composer lift ADDS the navigation inset — the keyboard reports without it', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    // Measured on the Pixel 8: keyboard top 1443 px, composer bottom 1473 px with `mInputShown=true`,
    // and the reported lift 832 px against a real keyboard of 957 px — a 47 dp gap, which is the nav bar.
    assert.match(src, /keyboardLift \+ Math\.max\(0, insets\.bottom\)/,
      'the composer lift is the reported height PLUS the inset');
    assert.ok(!/Math\.max\(keyboardLift, insets\.bottom\)/.test(src),
      'the short rule (which cropped 30 px of the composer) is GONE');
    assert.match(src, /\{ bottom: composerLift \+ 76 \}/, 'the scroll button rides the same lift');
  });

  

// ─────────────────────────────────────────── 0.15.0 Apropos links ──
//
// `session-groups-v1` has always been synced and drawn; what never crossed the wire was `apropos-v1`,
// so a session generated on the desktop looked like any other on the phone and a member of an Apropos
// group lost its diamond. The phone ADOPTS this document — and since 0.22.0 it also authors exactly one
// ENTRY per child it starts, through a read-merge-write (`writeAproposLink`), never a whole-document
// push. Both halves are pinned below.
{
  const raw = {
    default: {
      kid1: { kind: 'group', label: 'Testing Apropos', parent: '', groupId: 'sg-1', at: 1791622258047 },
      kid2: { kind: 'session', label: 'Voice clone', parent: '20261002_132647_084b31', groupId: '', at: 1791606248929 },
      broken: { label: 'nowhere to point' },
      junk: 'not an object',
    },
    other: { solo: { parent: 'root' } },
  };

  test('0.15.0 A1: links normalise per profile, and a link with no address is dropped', () => {
    const model = normalizeApropos(raw);
    assert.deepEqual(Object.keys(model.default).sort(), ['kid1', 'kid2'], 'broken/junk dropped');
    assert.equal(model.default.kid1.groupId, 'sg-1');
    assert.equal(model.other.solo.kind, 'session', 'kind defaults from what the link can point at');
  });

  test('0.15.0 A2: a malformed document degrades to no links instead of throwing', () => {
    assert.deepEqual(normalizeApropos(null), {});
    assert.deepEqual(normalizeApropos('nonsense' as unknown), {});
    assert.deepEqual(normalizeApropos({ default: 42 }), {});
  });

  test('0.15.0 A3: the mark is derived — a child hooks, an Apropos member diamonds, others are plain', () => {
    const links = linksFor(normalizeApropos(raw), 'default');
    assert.equal(markFor({ sessionId: 'kid1', groupId: 'sg-1', aproposGroup: true, links }), '↳',
      'a generated child keeps the hook even inside its own group');
    assert.equal(markFor({ sessionId: 'member', groupId: 'sg-1', aproposGroup: true, links }), '◆',
      'membership alone earns the diamond');
    assert.equal(markFor({ sessionId: 'member', groupId: 'plain', aproposGroup: false, links }), '',
      'a plain group marks nothing');
    assert.equal(markFor({ sessionId: 'member', groupId: '', aproposGroup: true, links }), '',
      'no group, no diamond');
  });

  /**
   * 0.22.0 — SUPERSEDES 0.15.0's "the phone never WRITES apropos".
   *
   * The phone can start an Apropos child now, so a blanket read-only rule would leave every phone-made
   * child unmarked on the desktop. What replaced it is narrower, not looser: the key is ENTRY-WISE.
   * This check pins both halves — the generic whole-document path still refuses it, and the one
   * entry-wise writer keeps a foreign entry intact (that part lives in the 0.22.0 checks below).
   */
  test('0.22.0 T2b: apropos-v1 is ENTRY-WISE — the whole-document path still refuses it', () => {
    assert.equal(ENTRY_WISE_KEYS.has('apropos-v1'), true, 'apropos is written entry-wise');
    assert.equal(READ_ONLY_KEYS.has('apropos-v1'), false, 'and is no longer adopt-only');
    assert.equal(WRITABLE_KEYS.includes('apropos-v1' as never), true, 'the phone may write it');
    assert.equal(DOCUMENT_KEYS.includes('apropos-v1' as never), false, 'but NEVER as a whole document');
    // `buildPut` refuses it even when the dirty set says otherwise — belt and braces, exactly as before.
    const meta = { ...EMPTY_META, dirty: { 'apropos-v1': { default: {} } } } as any;
    assert.equal(buildPut(meta), null, 'a dirty entry-wise key never reaches the wire as a document');
    // MUTATION: move 'apropos-v1' back into READ_ONLY_KEYS → the second assertion goes red (and the
    // writeAproposLink checks below lose their subject). Drop ENTRY_WISE_KEYS from buildPut's guard AND
    // from DOCUMENT_KEYS' filter → the last assertion goes red.
  });
}


// ────────────────────────────────────── 0.15.0 marks + read watermark ──
{
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  test('0.15.0 M1: the row draws the mark it is given, and the roster feeds it', () => {
    const row = read('src/roster/components.tsx');
    assert.match(row, /props\.mark \? <Text style=\{styles\.sessionMark\}>\{props\.mark\} <\/Text> : null/,
      'the glyph is drawn before the title, and nothing is drawn when there is no mark');
    const roster = read('src/roster/useRoster.ts');
    assert.match(roster, /mark: markFor\(\{/, 'the roster derives it per row');
    assert.match(roster, /linksFor\(prefs\.apropos, row\.name\)/, 'from the adopted document, per profile');
  });

  test('0.15.0 U1: opening a thread stamps READ, and the wire says unread:false', () => {
    const thread = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(thread, /backend\.markRead\(sessionId, profile\)/, 'the screen stamps on focus');
    assert.match(thread, /if \(!ready \|\| !sessionId \|\| live\) return undefined;/, 'once per settled turn');
    const backend = read(join('src', 'api', 'backend.ts'));
    assert.match(backend, /async markRead\(id, profile = ''\) \{\s*await sidebarMutation\(id, \{ unread: false \}, profile\);\s*\},/,
      'unread:false — over the FENCED socket mutation (0.43.0: the REST PATCH refused every write)');
  });
}


// ─────────────────────────────────── 0.15.1 the adopt-once trap ──
//
// Measured on the Pixel 8: `apropos-v1` (a key this build introduced, so the persisted meta had no
// record of it) arrived and drew its ↳, while `session-groups-v1` — adopted once, months ago — never
// reappeared. A coloured group on the desktop stayed invisible on the phone forever.
//
// The cause was in `absorb`: it compared the server value to `meta.pushed`, which records what the
// SERVER holds. "The server still has the value we saw" is not "this phone is showing it". Any lost
// local write (app killed between callback and save, cleared store, an older build) left `pushed`
// permanently ahead of the screen, and the key could never be adopted again.
{
  const serverGroupSlice = {
    groups: [{ id: 'sg-1', name: 'Personae Android', apropos: false, color: 'hsl(60 68% 58%)' }],
    members: { s1: 'sg-1' },
    order: ['sg-1'],
    collapsed: [],
  };
  const view = { version: 1, keys: { 'session-groups-v1': { value: serverGroupSlice, rev: 13 } } };

  function harness(meta: any, local: Record<string, any>) {
    const seen: Array<[string, unknown]> = [];
    const sync = createUiSync({
      remote: { get: async () => view as any, put: async () => view as any },
      loadMeta: async () => meta,
      saveMeta: async () => undefined,
      onRemote: (key, value) => seen.push([key, value]),
      local: () => local as any,
      debounceMs: 1,
      setTimer: (fn) => { void fn; return 0 as any; },
      clearTimer: () => undefined,
    });
    return { sync, seen };
  }

  test('0.15.1 S1: a value the phone is NOT showing is applied even when `pushed` already matches it', async () => {
    // `pushed` says the server holds this exact slice — the old code treated that as "applied".
    const { sync, seen } = harness({ ...EMPTY_META, pushed: { 'session-groups-v1': serverGroupSlice } }, {});
    await sync.start({});
    assert.equal(seen.length, 1, 'the group is applied: the phone had nothing');
    assert.equal((seen[0][1] as any).groups[0].name, 'Personae Android');
  });

  test('0.15.1 S2: a value the phone already shows is not re-applied (no render loop)', async () => {
    const { sync, seen } = harness({ ...EMPTY_META, pushed: { 'session-groups-v1': serverGroupSlice } },
      { 'session-groups-v1': serverGroupSlice });
    await sync.start({});
    assert.equal(seen.length, 0, 'identical to the local prefs — nothing to do');
  });

  test('0.15.1 S3: refresh() re-reads, so a desktop edit lands without a cold start', async () => {
    const { sync, seen } = harness({ ...EMPTY_META }, {});
    await sync.start({});
    const before = seen.length;
    await sync.refresh();
    assert.ok(before >= 1, 'the first read applied it');
    assert.equal(seen.length, before, 'a second identical read applies nothing');
    const surface = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(surface, /AppState\.addEventListener\('change'/, 'the roster refreshes on foreground');
  });
}


// ────────────────────────────────────────── 0.15.2 group colour ──
{
  test('0.15.2 C1: the heading paints the group colour carried since 0.9.0 C', () => {
    const row = readFileSync(join(process.cwd(), 'src', 'roster', 'components.tsx'), 'utf8');
    assert.match(row, /backgroundColor: props\.color/, 'the swatch takes the stored swatch string');
    assert.match(row, /\{props\.color \? <View style=\{\[styles\.groupSwatch/, 'and only when there is one');
    const roster = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(roster, /color: block\.group\.color/, 'the roster passes the block\'s colour through');
    const screen = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(screen, /color=\{item\.color\}/, 'and the screen hands it to the header');
  });
}


// ════════════════════════════════════════════════════════════════════════════════════════════════
// 0.16.0 W1 — the agent can ask you. The phone advertises the capability, receives the request, and
// answers it with a RESPONSE frame whose id is the SERVER's. Every shape below is quoted from
// `~/.hermes/hermes-agent` in `src/logic/requests.ts`; the mock speaks the same frames.
// ════════════════════════════════════════════════════════════════════════════════════════════════
{
  /** The credential key, spelled indirectly so no secret-shaped literal sits in this suite. */
  const AUTH_KEY = 'apiKey' as const;
  const authed = (url: string) => settingsFor(url, { [AUTH_KEY]: DASH_BEARER });
  const clarifyParams = (sessionId = 'sess-1') => ({
    session_id: sessionId,
    questions: [
      {
        qid: 'q0',
        question: 'Qual o destino?',
        choices: ['Lisboa (Recommended)', 'Porto'],
        multi_select: false,
      },
    ],
    answers: null,
  });

  test('0.16.0 W1: client.capabilities {server_requests:true} is sent ONCE per connection, before any request can arrive', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const first = createBackend(authed(mock.url));
    const second = createBackend(authed(mock.url));
    try {
      await first.watchSession('sess-1', {}, '');
      await waitFor(() => mock.capabilityCalls.length >= 1);
      /**
       * THE ORDER: the advertisement is the FIRST frame of the connection, before the watcher's own
       * `session.activate` — the gateway's `answerable(sid)` gate reads it per TRANSPORT, so a request
       * sent before it would be failed fast (`tui_gateway/server_requests.py:113-118`).
       */
      assert.equal(mock.rpcCalls[0].method, 'client.capabilities', 'the capability is the connection\'s first frame');
      assert.equal(mock.capabilityCalls[0].advertised, true, 'and it advertises server_requests');

      // A SECOND RPC on the SAME socket must not re-advertise: "once per connection" is the contract.
      await first.subagents('sess-1');
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(mock.capabilityCalls.length, 1, 'still ONE advertisement for ONE connection');

      // A second CONNECTION advertises again — the property is the connection's, not the process's.
      await second.watchSession('sess-1', {}, '');
      await waitFor(() => mock.capabilityCalls.length >= 2);
      assert.equal(mock.capabilityCalls.length, 2, 'a new connection advertises once');
      assert.notEqual(
        mock.capabilityCalls[0].connection,
        mock.capabilityCalls[1].connection,
        'and the two advertisements belong to two DIFFERENT connections',
      );
    } finally {
      first.dispose();
      second.dispose();
      await mock.close();
    }
  });

  test('0.16.0 W1: an inbound srq- frame reaches onRequest instead of dying in the pending lookup', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const client = createDashboardClient(authed(mock.url), { timeoutMs: 4000, rpcTimeoutMs: 4000 });
    const seen: { id: string; method: string; params: Record<string, unknown> }[] = [];
    const socket = await client.connect({ onRequest: (request) => seen.push(request) });
    try {
      const id = mock.pushRequest('clarify', clarifyParams());
      await waitFor(() => seen.length === 1);
      assert.equal(seen[0].id, id, 'the SERVER\'s id, untouched');
      assert.ok(seen[0].id.startsWith('srq-'), 'an srq- id is not one of this client\'s pm<n> ids');
      assert.equal(seen[0].method, 'clarify');
      assert.equal((seen[0].params.questions as unknown[]).length, 1, 'the params arrive whole');
      // The old defect: this frame reached `pending.get(...)`, found nothing and returned.
      assert.equal(mock.responses.length, 0, 'receiving a request does not answer it by itself');
    } finally {
      socket.close();
      await mock.close();
    }
  });

  test('0.16.0 W1: the answer frame carries the same id, no method, and result.answers', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      await backend.watchSession('sess-1', {}, '');
      const id = mock.pushRequest('clarify', clarifyParams());
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      const outcome = await backend.answerRequest(id, clarifyResult({ q0: 'Lisboa' }));
      assert.equal(outcome, 'sent');
      await waitFor(() => mock.responses.length === 1);
      const answer = mock.responses[0];
      assert.equal(answer.id, id, 'the answer carries the REQUEST\'s id');
      assert.equal(answer.method, 'clarify', 'the mock attributes it to the request it answers');
      // The mock's response branch only matches a frame with `id` + `result` and NO `method`; a frame
      // that carried a method would have been dispatched as a CALL and answered -32601 instead.
      assert.deepEqual(answer.result, { answers: { q0: 'Lisboa' } }, 'result.answers is the body the server reads');
      assert.equal(mock.rpcCalls.filter((call) => String(call.params.request_id ?? '') === id).length, 0, 'and it is not an RPC carrying the id');
      assert.equal(backend.pendingRequestFor('sess-1'), null, 'the card is gone once answered');
    } finally {
      backend.dispose();
      await mock.close();
    }
  });

  test('0.16.0 W1: (Recommended) is stripped for display and never appears in the answer', () => {
    const choice = parseChoice('Lisboa (Recommended)');
    assert.equal(choice.recommended, true, 'the badge is DATA');
    assert.equal(choice.label, 'Lisboa', 'and the label is clean — presentation never leaks into user_response');
    assert.equal(stripRecommended('Lisboa (Recommended)'), 'Lisboa');
    // Idempotent, and case-insensitive exactly like `tools/clarify_tool.py:28-32` (casefold).
    assert.equal(stripRecommended(stripRecommended('Porto (recommended)')), 'Porto');
    const question = {
      qid: 'q0',
      question: 'Qual?',
      choices: [choice],
      multiSelect: false,
    };
    assert.equal(
      encodeAnswer(question, { selected: ['Lisboa (Recommended)'], other: '' }),
      'Lisboa',
      'an answer built from the wire label is CLEAN — the suffix is never sent back',
    );
  });

  test('0.16.0 W1: a multi-select answer is a JSON array string; a single-select answer is the plain label', () => {
    const single = { qid: 'q0', question: 'Um?', choices: null, multiSelect: false };
    const multi = { qid: 'q1', question: 'Vários?', choices: null, multiSelect: true };
    assert.equal(encodeAnswer(single, { selected: ['Porto'], other: '' }), 'Porto');
    assert.equal(
      encodeAnswer(multi, { selected: ['a', 'b'], other: '' }),
      '["a","b"]',
      'the exact encoding `_clean_answer` parses (tools/clarify_tool.py:36-47)',
    );
    assert.equal(
      encodeAnswer(multi, { selected: [], other: 'texto livre' }),
      'texto livre',
      'a typed "Other" on a multi question is the plain string the server wraps itself',
    );
    const answers = answersFor([single, multi], { q0: { selected: ['Porto'], other: '' }, q1: { selected: ['a'], other: '' } });
    assert.deepEqual(answers, { q0: 'Porto', q1: '["a"]' }, 'per-qid, single and multi side by side');
  });

  test('0.16.0 W1: skip sends null for that question; cancel-all sends a result with no answers', () => {
    const question = { qid: 'q0', question: 'Qual?', choices: null, multiSelect: false };
    assert.equal(encodeAnswer(question, { selected: [], other: '' }), null, 'skip is NULL, a value');
    const answers = answersFor([question], {});
    assert.deepEqual(answers, { q0: null }, 'and the key is present with a null — not an absent qid');
    assert.deepEqual(clarifyResult(answers), { answers: { q0: null } });
    // Cancel-all: `resolve_response` reads the ABSENCE of `answers` as "cancelled"
    // (`server_requests.py:265-290`). `{answers:{}}` would instead mean "every question answered
    // with nothing", which is a different outcome.
    const cancelled = cancelAllResult();
    assert.deepEqual(cancelled, {}, 'no answers key at all');
    assert.equal('answers' in cancelled, false);
  });

  test('0.16.0 W1: request.cancel removes the card; a settled request is never re-delivered', async () => {
    // The reducer's own invariant, first: settle is final.
    const request = normaliseRequest({ id: 'srq-1', method: 'clarify', params: clarifyParams() });
    assert.ok(request);
    let state = requestReducer(emptyRequests(), { type: 'add', request: request! });
    assert.equal(pendingFor(state, 'sess-1')?.id, 'srq-1');
    state = requestReducer(state, { type: 'settle', id: 'srq-1' });
    assert.equal(pendingFor(state, 'sess-1'), null, 'settled removes the card');
    state = requestReducer(state, { type: 'add', request: request! });
    assert.equal(pendingFor(state, 'sess-1'), null, 'a reconnect replay cannot resurrect it');

    // And the LIVE path: the event withdraws the card the frame opened.
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      __resetLiveRequests();
      await backend.watchSession('sess-1', {}, '');
      const id = mock.pushRequest('clarify', clarifyParams());
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      mock.pushCancel(id, 'clarify', 'interrupted');
      await waitFor(() => backend.pendingRequestFor('sess-1') === null);
      assert.equal(liveRequestSessions().size, 0, 'the amber dot drops with the card');
    } finally {
      backend.dispose();
      __resetLiveRequests();
      await mock.close();
    }
  });

  test('0.16.0 W1: open_requests on session.resume re-renders the still-open question', async () => {
    __resetLiveRequests();
    const openRequests = [
      { id: 'srq-open-1', method: 'clarify', params: clarifyParams('sess-1') },
    ];
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      coldSessions: ['sess-1'],
      resumeMint: true,
      openRequests,
      // ONLY the resume may replay it here: `activate` carries `open_requests` on the real wire too,
      // and a check that let both doors answer could not prove the one named in its title.
      openRequestsOnActivate: false,
    });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      // The watcher's activate answers 4001 (cold), so it resumes — and the resume replays the request.
      await backend.watchSession('sess-1', {}, '');
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      const replayed = backend.pendingRequestFor('sess-1');
      assert.equal(replayed?.id, 'srq-open-1', 'the SAME id the server minted, re-delivered as if just sent');
      assert.equal(replayed?.kind, 'clarify');
      assert.ok(
        mock.rpcCalls.some((call) => call.method === 'session.resume'),
        'it arrived through the resume the cold activate forced',
      );
      // One normaliser for both doors: `fromOpenRequests` reads `snapshot()`'s shape.
      assert.equal(fromOpenRequests(openRequests).length, 1);
    } finally {
      backend.dispose();
      __resetLiveRequests();
      await mock.close();
    }
  });

  test('0.31.0: a clarify names the RUNTIME lease on the wire — the card and the dot find it under the STORED key', async () => {
    // The real gateway sends `params.session_id` as the runtime id a resume minted (the 0.16.0
    // harness log: `clarify … session=ed362896` for stored 20261018_211123_5e8018). The thread
    // asks `pendingRequestFor(storedKey)`; before 0.31.0 that lookup missed and no card ever
    // appeared for a resumed session, while the offline fixtures (session_id == stored) passed.
    __resetLiveRequests();
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER, coldSessions: ['sess-1'], resumeMint: true });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      await backend.watchSession('sess-1', {}, '');
      const lease = 'sess-1-lease-1';
      const id = mock.pushRequest('clarify', clarifyParams(lease));
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      const found = backend.pendingRequestFor('sess-1');
      assert.equal(found?.id, id, 'the card is found under the STORED key the thread renders');
      assert.equal(found?.sessionId, 'sess-1', 'and its sessionId is rewritten to the stored key');
      assert.equal(liveRequests().byId[id]?.sessionId, 'sess-1');
      assert.ok(liveRequestSessions().has('sess-1'), 'so the roster dot (live.has(session.id)) lights too');
      assert.ok(!liveRequestSessions().has(lease), 'and the runtime id is not left as a phantom session');
      // The REQUEST id still answers it: the response frame goes out with the same srq- id.
      const outcome = await backend.answerRequest(id, { answers: { q0: 'Lisbon' } });
      assert.equal(outcome, 'sent');
      await waitFor(() => mock.responses.some((frame) => frame.id === id));
      const frame = mock.responses.find((entry) => entry.id === id) as { id: string; method?: string; result?: Record<string, unknown> } | undefined;
      assert.equal(frame?.method, 'clarify', 'the mock attributes the response to the clarify request it answers');
      assert.deepEqual(frame?.result, { answers: { q0: 'Lisbon' } });
    } finally {
      backend.dispose();
      __resetLiveRequests();
      await mock.close();
    }
  });

  test('0.31.0: a replayed open_request that names the lease is stored under the stored key too', async () => {
    __resetLiveRequests();
    const openRequests = [{ id: 'srq-open-lease', method: 'clarify', params: clarifyParams('sess-1-lease-1') }];
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      coldSessions: ['sess-1'],
      resumeMint: true,
      openRequests,
      openRequestsOnActivate: false,
    });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      await backend.watchSession('sess-1', {}, '');
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      const replayed = backend.pendingRequestFor('sess-1');
      assert.equal(replayed?.id, 'srq-open-lease');
      assert.equal(replayed?.sessionId, 'sess-1', 'the replay door translates the lease as the live frame does');
    } finally {
      backend.dispose();
      __resetLiveRequests();
      await mock.close();
    }
  });

  test('0.16.0 W1: an approval card shows the command and description, and offers session-allow only when allow_session', () => {
    const base = {
      session_id: 'sess-1',
      request_id: 'apr-1',
      command: 'rm -rf /tmp/build',
      description: 'Recursive delete',
      choices: ['once', 'session', 'deny'],
      tool_name: 'shell',
    };
    const allowed = normaliseRequest({ id: 'srq-a1', method: 'approval', params: { ...base, allow_session: true } });
    assert.ok(allowed && allowed.kind === 'approval');
    assert.equal(allowed!.command, 'rm -rf /tmp/build', 'the COMMAND is carried for the monospace block');
    assert.equal(allowed!.description, 'Recursive delete', 'and the description is the risk line');
    assert.equal(allowed!.requestId, 'apr-1', 'the approval queue\'s own id rides along');
    const actions = approvalActions(allowed!);
    assert.equal(actions.approve, 'once');
    assert.equal(actions.session, 'session', 'offered when the payload says allow_session');

    const refused = normaliseRequest({
      id: 'srq-a2',
      method: 'approval',
      params: { ...base, allow_session: null },
    });
    assert.ok(refused && refused.kind === 'approval');
    assert.equal(approvalActions(refused!).session, null, 'and NOT offered when allow_session is null — never invented');
    // There is no deadline field on this wire, so the card cannot paint a countdown.
    assert.equal('deadline' in (refused as unknown as Record<string, unknown>), false);
    assert.equal(approvalResult('deny').choice, 'deny');
  });

  test('0.16.0 W1: an approval answer names the request_id (two pending approvals never settle each other)', async () => {
    __resetLiveRequests();
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      await backend.watchSession('sess-1', {}, '');
      const first = mock.pushRequest('approval', {
        session_id: 'sess-1',
        request_id: 'apr-1',
        command: 'git push --force',
        description: 'Force push',
        choices: ['once', 'deny'],
      });
      const second = mock.pushRequest('approval', {
        session_id: 'sess-1',
        request_id: 'apr-2',
        command: 'sudo systemctl restart nginx',
        description: 'Restart the web server',
        choices: ['once', 'deny'],
      });
      await waitFor(() => backend.pendingRequestFor('sess-1') !== null);
      // ONE card at a time: the OLDEST is the one on screen, exactly like `open_requests` sorts.
      assert.equal(backend.pendingRequestFor('sess-1')?.id, first, 'the oldest request is the one painted');

      await backend.answerRequest(second, approvalResult('once'));
      await waitFor(() => mock.responses.length === 1);
      assert.equal(mock.responses[0].id, second, 'the frame is addressed to the SECOND request');
      assert.deepEqual(mock.responses[0].result, { choice: 'once', all: false });
      assert.equal(
        backend.pendingRequestFor('sess-1')?.id,
        first,
        'and the first approval is still pending — answering one never settles the other',
      );
      assert.equal(mock.approvalAnswers.length, 1, 'exactly one approval decision reached the server');
    } finally {
      backend.dispose();
      __resetLiveRequests();
      await mock.close();
    }
  });
}


// ════════════════════════════════════════════════════════════════════════════════════════════════
// 0.16.0 W2-W6 — the visibility half: agents, activity, models, notification progress, images.
// Every wire below is quoted in the module it is used from (`src/logic/agents.ts`, `activity.ts`,
// `models.ts`, `notificationProgress.ts`, `imageData.ts`).
// ════════════════════════════════════════════════════════════════════════════════════════════════
{
  const AUTH_KEY = 'apiKey' as const;
  const authed = (url: string) => settingsFor(url, { [AUTH_KEY]: DASH_BEARER });
  const sheet = (name: string) => readFileSync(join(process.cwd(), 'src', name), 'utf8');

  test('0.16.0 W2: the sheet asks subagent.list for the OPEN session only, and stops polling on close', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      subagents: {
        'sess-1': [
          {
            subagent_id: 'child-1',
            parent_id: 'sess-1',
            goal: 'audit the parser',
            status: 'running',
            started_at: Math.floor(Date.now() / 1000) - 65,
            tool_count: 4,
            last_tool: 'search_files',
            accepting_steer: true,
          },
        ],
      },
    });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      const list = await backend.subagents('sess-1', 'cora');
      const called = mock.rpcCalls.find((call) => call.method === 'subagent.list');
      assert.ok(called, 'subagent.list is the call the sheet makes');
      assert.equal(called!.params.session_id, 'sess-1', 'and it names the session whose sheet is open');
      assert.equal(called!.params.profile, 'cora');
      assert.equal(list.subagents.length, 1);
      assert.equal(list.delegations.length, 0, 'delegations is [] on this wire — no section is rendered for it');

      // ONE session per call, and the sheet's own call site uses the OPEN session's id.
      const src = sheet('AgentsSheet.tsx');
      assert.match(src, /backend\.subagents\(sessionId/, 'the sheet asks about the session it is open on');
      assert.match(src, /if \(!visible \|\| !sessionId\)/, 'and does nothing at all when closed');
      assert.match(src, /const AGENTS_POLL_MS = 4000;|export const AGENTS_POLL_MS = 4000;/, 'no more than one poll per 4 s');
      assert.match(src, /clearInterval\(timer\.current\)/, 'the effect cleanup stops the timer');
      assert.match(src, /alive\.current = false;/, 'and a late answer cannot repaint a closed sheet');
      assert.ok(!/setInterval\([^)]*500\b/.test(src), 'no fast polling hid in there');
    } finally {
      backend.dispose();
      await mock.close();
    }
  });

  test('0.16.0 W2: a row\'s label never claims liveness from last_tool', () => {
    const list = normaliseSubagents({
      subagents: [{ subagent_id: 'child-1', goal: 'audit', status: 'running', last_tool: 'search_files' }],
      delegations: [],
    });
    const [row] = agentRows(list, Date.now());
    assert.equal(row.lastTool, 'search_files', 'the RAW value, so the translated prefix can be applied');
    assert.equal(lastToolLabel(row.lastTool, 'last'), 'last: search_files', 'a label, not a live indicator');
    assert.ok(!/now/i.test(lastToolLabel(row.lastTool, 'last')!), 'the word "now" never appears — the wire cannot support it');
    assert.equal(lastToolLabel(null), null, 'and a child with no tool yet says nothing');
    const src = sheet('AgentsSheet.tsx');
    assert.match(src, /lastToolLabel\(row\.lastTool, t\.agents\.lastPrefix\)/, 'the sheet labels it as `last`, from the string table');
    assert.ok(!/now:\s*\$\{/.test(src), 'no interpolated "now:" label is ever built');
    assert.equal((src.match(/lastToolLabel\(/g) ?? []).length, 1, 'ONE place turns the raw tool into a label');
  });

  test('0.16.0 W2: a tail is clipped to 16 KiB and painted as text, never markdown', async () => {
    const long = 'x'.repeat(20 * 1024);
    const clipped = clipTail(long);
    assert.equal(clipped.text.length, TAIL_LIMIT, 'exactly the wire\'s own 16 KiB window');
    assert.equal(clipped.clipped, true);
    assert.ok(clipped.text.endsWith('x'), 'cut from the FRONT — the end of a transcript is the interesting part');

    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      tails: { 'child-1': { available: true, text: long, truncated: false } },
    });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      const tail = await backend.subagentTail('sess-1', 'child-1');
      assert.equal(tail.available, true);
      assert.equal(tail.text.length, TAIL_LIMIT, 'a server that sends more cannot paint more');
      assert.equal(tail.truncated, true, 'and the sheet says so');
      assert.equal(normaliseTail({ available: false }).available, false, 'available:false is a normal state, not an error');
    } finally {
      backend.dispose();
      await mock.close();
    }
    const src = sheet('AgentsSheet.tsx');
    assert.ok(
      !/from '\.\/MessageBody'|from '\.\/logic\/markdown'/.test(src),
      'a transcript is not markdown: no markdown renderer is imported',
    );
    assert.match(src, /fontFamily: MONO/, 'it is painted monospace');
  });

  test('0.16.0 W2: steer names the child, and interrupt confirms before it fires', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      const answer = await backend.steerSubagent('sess-1', 'child-1', '  switch to the other file  ');
      assert.equal(answer.status, 'queued', '"queued" is the wire\'s word — NOT "delivered"');
      const steer = mock.rpcCalls.find((call) => call.method === 'subagent.steer');
      assert.equal(steer!.params.subagent_id, 'child-1', 'the CHILD\'s id, not the session\'s');
      assert.equal(steer!.params.text, '  switch to the other file  ', 'the text travels as typed');

      const interrupted = await backend.interruptSubagent('sess-1', 'child-1');
      assert.equal(interrupted.found, true);
      assert.equal(interruptFound({ found: false }), false, 'found:false means it already finished');
      assert.equal(steerableText('   '), null, 'an empty steer is never queued');
    } finally {
      backend.dispose();
      await mock.close();
    }
    const src = sheet('AgentsSheet.tsx');
    const alertAt = src.indexOf('Alert.alert(');
    const callAt = src.indexOf('interruptSubagent(');
    assert.ok(alertAt > 0 && callAt > alertAt, 'the confirm is shown BEFORE the interrupt is sent');
    assert.match(src, /style: 'destructive'/, 'and the button says it is destructive');
  });

  test('0.16.0 W3: grouping happens at the device\'s LOCAL midnight', () => {
    const now = new Date(2026, 9, 18, 9, 30, 0).getTime();
    const midnight = startOfLocalDay(now);
    assert.equal(new Date(midnight).getHours(), 0, 'the boundary is midnight on THIS phone');
    // A UTC implementation is invisible on a host whose TZ IS UTC (the suite's own host), so the
    // RULE is asserted too: the boundary is built from the LOCAL date parts, never `getUTC*`.
    const activitySrc = readFileSync(join(process.cwd(), 'src', 'logic', 'activity.ts'), 'utf8');
    assert.match(activitySrc, /new Date\(date\.getFullYear\(\), date\.getMonth\(\), date\.getDate\(\)\)/, 'local date parts');
    assert.ok(!/getUTC/.test(activitySrc), 'and never a UTC getter');
    assert.equal(isToday(midnight, now), true, '00:00:00 today is today');
    assert.equal(isToday(midnight - 1000, now), false, 'one second earlier is yesterday');
    assert.equal(isToday(now - 1, now), true);
    assert.equal(isToday(null, now), false, 'a row with no stamp is not invented into today');

    const sessions = [
      { id: 'yesterday', title: 'Old', is_active: false, last_active: (midnight - 3600_000) / 1000 },
      { id: 'today', title: 'New', is_active: false, last_active: (midnight + 60_000) / 1000 },
    ];
    const model = buildActivity(sessions, () => [], now);
    assert.deepEqual(model.earlier.map((row) => row.id), ['today'], 'only the local today is in EARLIER TODAY');
    assert.deepEqual(model.running, []);

    // A completed row's DURATION comes from the two stamps it carries — never from "how long ago".
    const finished = buildActivity(
      [{ id: 'done', title: 'Done', is_active: false, started_at: now / 1000 - 300, last_active: now / 1000 - 60 }],
      () => [],
      now,
    ).earlier[0];
    assert.equal(finished.durationSeconds, 240, 'ran for four minutes, measured from started_at → last_active');
    const unstamped = buildActivity([{ id: 'x', is_active: false, last_active: now / 1000 }], () => [], now).earlier[0];
    assert.equal(unstamped.durationSeconds, null, 'no started_at ⇒ no duration; the wire does not carry it');
  });

  test('0.16.0 W3: a waiting session outranks a working one', () => {
    const now = Date.now();
    const sessions = [
      { id: 'busy', title: 'Busy', is_active: true, last_active: now / 1000 },
      { id: 'waiting', title: 'Waiting', is_active: true, waiting: true, last_active: now / 1000 - 120 },
    ];
    const model = buildActivity(sessions, () => [], now);
    assert.equal(model.running[0].id, 'waiting', 'a human is the blocker, so it sorts first');
    assert.equal(model.running[0].waiting, true);
    assert.equal(model.running[1].id, 'busy');
  });

  test('0.16.0 W3: elapsed never goes negative', () => {
    const now = Date.now();
    assert.equal(elapsedSince(now + 60_000, now), 0, 'a gateway clock ahead of the phone reads 0s, never -60s');
    assert.equal(formatActivityElapsed(0), '0s');
    assert.equal(formatActivityElapsed(null), '');
  });

  test('0.16.0 W3: no subagent.list for an inactive session; a closed socket schedules nothing', () => {
    const sessions = [
      { id: 'live', is_active: true },
      { id: 'waiting', needs_input: true },
      { id: 'done', is_active: false, last_active: Date.now() / 1000 },
      { id: 'live', is_active: true },
    ];
    assert.deepEqual(sessionsToPoll(sessions as never), ['live', 'waiting'], 'one entry per RUNNING session, inactive ones never asked about');
    assert.equal(nextTick(false), null, 'a closed socket schedules NOTHING');
    assert.equal(nextTick(true), ACTIVITY_TICK_MS);
    assert.ok((nextTick(true) as number) >= 5000, 'and never faster than the 5 s floor');
    assert.ok(nextTick(true, 3)! > ACTIVITY_TICK_MS, 'a failing tick backs off instead of spinning');

    const src = sheet('ActivitySheet.tsx');
    assert.match(src, /const upcoming = nextTick\(live, failures\.current\);/, 'the sheet asks the rule, it does not guess');
    assert.match(src, /if \(upcoming === null\) return;/, 'and schedules nothing when the answer is null');
  });

  test('0.16.0 W4: the ladder is exactly those 8 names in that order', () => {
    assert.deepEqual([...EFFORT_LADDER], ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    assert.equal(isInternalEffort('ultra'), true, 'ultra is Hermes-internal');
    assert.equal(isInternalEffort('xhigh'), false);
    const src = sheet('ModelSheet.tsx');
    assert.match(src, /EFFORT_LADDER\.map/, 'the sheet draws the ladder from the constant, not a literal list');
    assert.match(src, /t\.models\.internalEffort/, 'and FLAGS ultra as Hermes-internal instead of hiding it');
    assert.ok(!/fast/i.test(src.replace(/FAST MODE IS ABSENT[\s\S]*?toggle\./g, '')), 'no dead fast-mode toggle');
  });

  test('0.16.0 W4: a level the model does not declare is clamped to the nearest weaker level, never the strongest', () => {
    assert.equal(clampEffort('xhigh', ['low', 'medium', 'high']), 'high', 'nearest WEAKER');
    assert.equal(clampEffort('ultra', ['none', 'low', 'medium', 'high', 'xhigh', 'max']), 'max', 'ultra clamps down to max');
    assert.equal(clampEffort('minimal', ['low', 'high']), 'low', 'nothing weaker exists ⇒ the weakest declared');
    assert.equal(clampEffort('bogus', ['low', 'high']), 'low', 'an unknown level never silently becomes the strongest');
    assert.equal(clampEffort('medium', ['low', 'medium', 'high']), 'medium', 'a supported level is verbatim');
    assert.equal(clampEffort('high', null), 'high', 'no declared set ⇒ nothing to clamp against');

    const options = normaliseModelOptions({
      model: 'gpt-5.6',
      provider: 'openai',
      providers: [
        {
          slug: 'openai',
          name: 'OpenAI',
          models: ['gpt-5.6'],
          is_current: true,
          capabilities: { 'gpt-5.6': { reasoning_efforts: ['low', 'medium', 'high', 'xhigh'] } },
        },
      ],
    });
    assert.deepEqual(declaredEfforts(options, 'gpt-5.6'), ['low', 'medium', 'high', 'xhigh']);
    assert.equal(clampEffort('ultra', declaredEfforts(options, 'gpt-5.6')), 'xhigh', 'and the SHEET clamps with the model\'s own set');
  });

  test('0.16.0 W4: config.set is called with the same key the settings page reads', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      config: { reasoning: { value: 'medium', display: 'show' } },
    });
    await mock.listen();
    const backend = createBackend(authed(mock.url));
    try {
      assert.equal(await backend.currentEffort('sess-1'), 'medium', 'the level is READ from config.get reasoning');
      const get = mock.rpcCalls.find((call) => call.method === 'config.get');
      assert.equal(get!.params.key, 'reasoning');

      const wrote = await backend.configSet('reasoning', 'high', { sessionId: 'sess-1' });
      assert.deepEqual(wrote, { key: 'reasoning', value: 'high' }, 'the SERVER\'s answer is returned, not an optimistic guess');
      const set = mock.rpcCalls.find((call) => call.method === 'config.set');
      assert.equal(set!.params.key, 'reasoning', 'the SAME key the getter reads');
      assert.equal(set!.params.session_id, 'sess-1', 'and a reasoning write is session-scoped, like /reasoning');

      await backend.configSet('model', modelValue('gpt-5.6', 'openai'), { sessionId: 'sess-1' });
      const setCalls = mock.rpcCalls.filter((call) => call.method === 'config.set');
      const modelSet = setCalls[setCalls.length - 1];
      assert.equal(modelSet.params.key, 'model');
      assert.equal(modelSet.params.value, 'openai/gpt-5.6', 'provider-qualified, which is what the setter parses');

      const src = sheet('ModelSheet.tsx');
      assert.match(src, /write\('model', value\)/, 'the sheet writes the same two keys');
      assert.match(src, /write\('reasoning', value\)/);
      assert.match(src, /clampEffort\(level, declared\)/, 'and clamps the effort before it writes');
    } finally {
      backend.dispose();
      await mock.close();
    }
  });

  test('0.16.0 W4: the subtitle falls back to the model alone when effort is unset', () => {
    assert.equal(subtitleOf('gpt-5.6', 'medium'), 'gpt-5.6 · medium');
    assert.equal(subtitleOf('gpt-5.6', ''), 'gpt-5.6', 'never "gpt-5.6 · " — a dangling separator reads as a value');
    assert.equal(subtitleOf('', 'high'), 'high');
    assert.equal(subtitleOf('', ''), '');
    const inventory = normaliseModelOptions({ model: 'claude-x', provider: 'anthropic', providers: [] });
    assert.equal(subtitleOf(inventory.model, ''), 'claude-x', 'the model comes from the server\'s inventory');
  });

  test('0.16.0 W5: the body never includes a step count or an ETA the wire lacks', () => {
    const progress: RunProgress = {
      sessionId: 'sess-1',
      title: 'Deploy',
      doing: 'Running command: docker compose pull',
      elapsedSeconds: 252,
      live: true,
      needsApproval: false,
    };
    const body = progressBody(progress);
    assert.match(body, /docker compose pull/, 'what it is DOING, from the tool frame');
    assert.match(body, /4m 12s/, 'and how long, measured from the turn\'s own start');
    assert.ok(!/step|eta\b|estim|percent|%|\bremaining\b|\d+\s*\/\s*\d+/i.test(body), 'no step count, no ETA, no percentage');
    assert.equal(doingFromTool('shell', '{"command":"docker compose pull"}', 'en'), 'Running command: docker compose pull');
    assert.equal(doingFromTool('read_file', '{"path":"notes.md"}', 'en'), 'Reading: notes.md');
    // A settled notification says so instead of pretending to know where the run is.
    const settled = progressBody({ ...progress, doing: '', elapsedSeconds: null });
    assert.equal(settled, 'Working…');
    assert.equal(
      progressBody({ ...progress, needsApproval: true }),
      'Needs approval — open Personae to decide. · 4m 12s',
      'an approval says "needs approval" and offers no inline decision',
    );
  });

  test('0.16.0 W5: Stop is present only while the run is live', () => {
    const live: RunProgress = { sessionId: 'sess-1', title: 'Deploy', doing: 'x', elapsedSeconds: 5, live: true, needsApproval: false };
    const settled: RunProgress = { ...live, live: false };
    assert.equal(stopAvailable(live), true);
    assert.equal(stopAvailable(settled), false, 'a Stop on a finished turn is a lie with a button');
    const plan = progressPlan(live);
    assert.equal(plan.kind, 'present');
    assert.equal((plan as { data: Record<string, unknown> }).data.action, 'open+stop');
    assert.equal(progressId('sess-1'), 'run:sess-1', 'one identifier per session, so an update replaces rather than stacks');

    const src = sheet('notifications.ts');
    assert.match(src, /if \(plan\.kind === 'dismiss'\) \{[\s\S]{0,120}dismissNotificationAsync/, 'the dismiss branch is real, not a comment');
    assert.ok(
      !/identifier: ['"][^'"]*(approve|deny)/i.test(src),
      'NO inline approval action exists in this release — Stop is the only button',
    );
    assert.equal((src.match(/buttonTitle:/g) ?? []).length, 1, 'exactly one action: Stop');
  });

  test('0.16.0 W5: a notification for a settled turn is dismissed rather than rewritten', () => {
    const settled: RunProgress = {
      sessionId: 'sess-9',
      title: 'Done',
      doing: 'Running command: make test',
      elapsedSeconds: 30,
      live: false,
      needsApproval: false,
    };
    assert.deepEqual(progressPlan(settled), { kind: 'dismiss', id: 'run:sess-9' }, 'dismiss, and the SAME id the live one used');
    const live = progressPlan({ ...settled, live: true });
    assert.equal(live.kind, 'present');
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(src, /if \(settings\.notifications\.enabled\) void dismissProgress\(sessionId\);/, 'the settle path asks for a dismissal');
    assert.match(src, /startedAt\.current = 0;/, 'and forgets the run\'s start');
  });

  test('0.16.0 W6: a valid data URL renders; an https URL still renders alt text', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    const plan = planImage(png, 'pixel');
    assert.equal(plan.ok, true);
    if (plan.ok) {
      assert.equal(plan.mime, 'image/png');
      assert.ok((plan.bytes ?? 0) > 0 && (plan.bytes ?? 0) < IMAGE_MAX_BYTES);
    }
    // 0.40.0 — a remote http(s) image IS a picture now; a relative path or file: is still refused.
    assert.equal(planImage('https://img/x.png', 'remote').ok, true, 'https images render');
    assert.equal((planImage('https://img/x.png') as { remote?: boolean }).remote, true);
    assert.equal((planImage('foo/bar.png') as { reason: string }).reason, 'not-data-url');
    assert.equal(planImage('file:///tmp/x.png').ok, false, 'file: is not a phone-visible path');
    assert.equal(planImage('data:image/svg+xml;base64,PHN2Zz4=').ok, false, 'svg is markup, not a picture');

    const body = sheet('MessageBody.tsx');
    assert.match(body, /planImage\(props\.src, props\.alt\)/, 'the renderer asks the policy');
    assert.match(body, /resizeMode="contain"/, 'and paints with contain');
    assert.match(body, /return <Text style=\{styles\.imageAlt\}>\{props\.alt\}<\/Text>;/, 'everything else degrades to alt text');
    assert.match(body, /IMAGE_MAX_HEIGHT/, 'with a fixed cap, so a tall picture cannot push the composer away');
  });

  test('0.16.0 W6: 4 MiB+ decodes to alt text', () => {
    // 5,600,000 base64 chars = 4,200,000 decoded bytes > 4 MiB (4,194,304).
    const payload = 'A'.repeat(5_600_000);
    assert.ok(base64Bytes(payload) > IMAGE_MAX_BYTES, 'the fixture really is over the cap');
    const plan = planImage(`data:image/png;base64,${payload}`, 'too big');
    assert.equal(plan.ok, false);
    assert.equal((plan as { reason: string }).reason, 'too-large');
    assert.equal(isBase64(payload), true, 'and it is well-formed base64 — the SIZE is the reason');
  });

  test('0.16.0 W6: a truncated base64 payload does not throw', () => {
    for (const bad of [
      'data:image/png;base64,AAAAA',
      'data:image/png;base64,',
      'data:image/png;base64,!!!!',
      'data:image/png;base64,AAA=AAAA',
    ]) {
      const plan = planImage(bad, 'broken');
      assert.equal(plan.ok, false, `degraded: ${bad}`);
    }
    assert.doesNotThrow(() => planImage('data:image/png;base64,AAA', 'x'));
    assert.doesNotThrow(() => planImage('not-a-url', 'x'));
  });

  test('0.16.0 W6: markdown parsing is unchanged for all other nodes', () => {
    // A representative slice of the plan, unchanged by this release: only the image node gained a src.
    assert.deepEqual(parseBlocks('# Title'), [{ t: 'h', depth: 1, c: [{ t: 'text', v: 'Title' }] }]);
    assert.deepEqual(parseBlocks('**b** and *i*')[0], {
      t: 'p',
      c: [{ t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' and ' }, { t: 'em', c: [{ t: 'text', v: 'i' }] }],
    });
    assert.deepEqual(parseBlocks('`x`')[0], { t: 'p', c: [{ t: 'code', v: 'x' }] });
    assert.deepEqual(parseBlocks('- a\n- b')[0].t, 'ul');
    assert.equal(parseBlocks('| a | b |\n| - | - |\n| 1 | 2 |')[0].t, 'table');
    // And the image node still carries the alt text it always painted.
    const image = parseBlocks('![alt](https://x/y.png)')[0] as { c: { t: string; alt?: string }[] };
    assert.equal(image.c[0].t, 'image');
    assert.equal(image.c[0].alt, 'alt');
  });
}


// ─────────────────────────────────────── 0.16.0 profile sorting ──
//
// Pedro: "include a sorting option for latest activity, just like a messenger app. the profile with
// the latest activity jumps to the top." The option existed; two things stopped it being true:
//   (1) `manual` was never implemented — nothing read `sections.order`, so the mode the desktop writes
//       on the first drag fell through to the activity comparator and the modes were interchangeable;
//   (2) a profile's timestamp came only from the 60-row recents window, so a quiet profile had
//       `lastActiveMs = null` and could never jump.
{
  const contacts = ['alpha', 'bravo', 'charlie'].map((name) => ({
    name, label: name, isDefault: false, hasAvatar: false,
  }));
  const session = (id: string, profile: string, secs: number) => ({
    id, profile, title: id, last_active: secs, started_at: secs, source: 'cli',
  });

  const build = (sortAll: string, order: string[] = []) =>
    buildRoster({
      contacts: contacts as any,
      sessions: [
        session('a1', 'alpha', 300),
        session('b1', 'bravo', 900),
        session('c1', 'charlie', 600),
      ] as any,
      expanded: new Set<string>(),
      hidden: new Set<string>(),
      colours: null,
      sections: { sections: [], members: {}, order: { all: order }, collapsed: [], sort: { all: sortAll } } as any,
      sort: { all: sortAll } as any,
      search: null,
      lastSeen: {},
      loaded: {},
      perProfile: 10,
      sessionTypes: null,
      live: null,
    });

  test('0.16.0 P1: activity puts the newest profile first', () => {
    const rows = build('activity').rows.map((r: any) => r.name);
    assert.deepEqual(rows, ['bravo', 'charlie', 'alpha'], '900 > 600 > 300');
  });

  test('0.16.0 P2: manual follows the saved order instead of falling through to activity', () => {
    const rows = build('manual', ['alpha', 'bravo', 'charlie']).rows.map((r: any) => r.name);
    assert.deepEqual(rows, ['alpha', 'bravo', 'charlie'], 'the dragged order wins');
    const unknownFirst = build('manual', ['charlie']).rows.map((r: any) => r.name);
    assert.deepEqual(unknownFirst, ['charlie', 'bravo', 'alpha'],
      'a profile the order has never seen keeps activity order below the named ones');
  });

  test('0.16.0 P3: the recents window is wide enough for every profile to have a timestamp', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(src, /const RECENTS_LIMIT = 200;/, '60 left quiet profiles undatable, so they could never jump');
    const feed = readFileSync(join(process.cwd(), 'src', 'logic', 'rosterFeed.ts'), 'utf8');
    assert.match(feed, /lastActiveMs: latest \? toMillis\(latest\.last_active \?\? latest\.started_at\) : null/,
      'the timestamp is still the newest visible session, not a guess');
  });
}

// ───────────────────────── 0.17.0: session sort, grouping, filters ──
//
// Pedro: "let's copy the sorting, grouping and filtering options available in the 'sessions' pane,
// when right-clicking a session … The grouping and sorting are independent, meaning you can choose any
// of the grouping options, applicable to all the sorting options."
//
// Every check below names the mutation that reddens it. A check that cannot go red is not evidence.
{
  const NOW = 1_700_000_000_000;
  const contact = (name: string) => ({ name, label: name, isDefault: name === 'cora', hasAvatar: false });
  const session = (id: string, profile: string, title: string, secs: number, count: number) => ({
    id, profile, title, message_count: count, last_active: secs, started_at: secs, source: 'cli',
  });

  test('0.17.0 S1: session-sort normalisation is TOTAL — junk degrades to the default, never throws', () => {
    assert.deepEqual([...SESSION_SORT_MODES], ['activity', 'manual', 'name', 'messages'], "the pane's four, in its order");
    assert.equal(SESSION_SORT_SYNC_KEY, 'session-sort-v1', "the pane's key is `messenger-` + this");
    assert.deepEqual(normalizeSessionSort(null), {});
    assert.deepEqual(normalizeSessionSort('junk'), {});
    assert.deepEqual(normalizeSessionSort(['activity']), {}, 'an array is not a document');
    assert.deepEqual(
      normalizeSessionSort({ cora: 'messages', beta: 'name', ghost: 'chronological', '': 'name', other: 7 }),
      { cora: 'messages', beta: 'name' },
      'a mode the pane does not define is DROPPED, so that profile reads as activity',
    );
    assert.equal(sessionSortModeFor({}, 'cora'), 'activity', 'the default is the 0.16.0 order');
    assert.equal(sessionSortModeFor({ cora: 'messages' }, 'cora'), 'messages');
    // A refused write is a no-op, not a new document (so it cannot trigger a shared write).
    const model: Record<string, 'manual'> = { cora: 'manual' };
    assert.equal(setSessionSort(model, 'cora', 'manual'), model, 'same mode = the SAME object');
    assert.equal(setSessionSort(model, '   ', 'name'), model, 'a blank profile is refused');
    assert.deepEqual(setSessionSort(model, 'beta', 'name'), { cora: 'manual', beta: 'name' });

    // MUTATION: make `normalizeSessionSort` trust any string (`out[name] = mode`) → the `ghost`/`other`
    // assertion goes red, and nothing else does.
  });

  test('0.17.0 S2: the four modes are TOTAL orders — messages uses the numeric count, manual follows the saved order', () => {
    const sessions = [
      session('a', 'cora', 'Beta', 100, 3),
      session('b', 'cora', 'Alpha', 300, 9),
      session('c', 'cora', 'Gamma', 200, 3),
    ];
    assert.deepEqual(sortSessions(sessions, 'activity').map((s) => s.id), ['b', 'c', 'a'], 'newest first');
    assert.deepEqual(sortSessions(sessions, 'name').map((s) => s.id), ['b', 'a', 'c'], 'Alpha, Beta, Gamma');
    assert.deepEqual(sortSessions(sessions, 'messages').map((s) => s.id), ['b', 'a', 'c'], '9 first, then the 3s by title');
    assert.deepEqual(sortSessions(sessions, 'manual').map((s) => s.id), ['a', 'b', 'c'], 'no order = the list untouched');
    assert.deepEqual(sortSessions(sessions, 'manual', ['c', 'a']).map((s) => s.id), ['b', 'c', 'a'], 'fresh first, then the saved sequence');
    // Equal rows must not reshuffle on a poll: the id is the final tiebreak.
    const tied = [session('z', 'cora', 'Same', 0, 1), session('y', 'cora', 'Same', 0, 1)];
    assert.deepEqual(sortSessions(tied, 'messages').map((s) => s.id), ['y', 'z']);
    assert.deepEqual(sortSessions(tied, 'activity').map((s) => s.id), ['y', 'z']);

    // MUTATION: drop the `|| id.localeCompare` tiebreak from the messages/activity comparators → the two
    // `tied` assertions go red (their order flips to input order) and no other check moves.
  });

  test('0.17.0 S3: sorting and grouping are INDEPENDENT — every group box survives, and orders inside it', () => {
    const sessions = [
      session('s1', 'cora', 'Alpha', 100, 1),
      session('s2', 'cora', 'Zulu', 300, 9),
      session('s3', 'cora', 'Mike', 200, 5),
      session('s4', 'cora', 'Bravo', 400, 2),
    ];
    // The USER's manual grouping: Work holds s1+s2, Home holds s3, s4 stays loose.
    const groups = normalizeSessionGroups({
      cora: {
        groups: [{ id: 'g-work', name: 'Work' }, { id: 'g-home', name: 'Home' }],
        members: { s1: 'g-work', s2: 'g-work', s3: 'g-home' },
        order: ['g-work', 'g-home'],
      },
    });
    const build = (mode: string, names: string[] = ['cora']) =>
      buildRoster({
        contacts: names.map(contact),
        sessions: sessions.filter((row) => names.includes(row.profile)) as never[],
        expanded: names,
        hidden: new Set<string>(),
        colours: null,
        sections: { sections: [], members: {}, order: {}, collapsed: [], sort: {} } as never,
        sort: {} as never,
        search: null,
        lastSeen: {},
        loaded: {},
        perProfile: 10,
        sessionTypes: null,
        live: null,
        sessionSort: { cora: mode } as never,
      });

    const byActivity = build('activity').rows[0].sessions.map((hit) => hit.sessionId);
    assert.deepEqual(byActivity, ['s4', 's2', 's3', 's1'], '400 > 300 > 200 > 100');
    const byName = build('name').rows[0].sessions.map((hit) => hit.sessionId);
    assert.deepEqual(byName, ['s1', 's4', 's3', 's2'], 'Alpha, Bravo, Mike, Zulu');

    // THE PROPERTY: partition the SORTED list, exactly as `useRoster.listRows` does.
    const blocksByName = sessionGroupBlocks(byName, groups, 'cora');
    assert.deepEqual(blocksByName.map((block) => block.name), ['Work', 'Home', ''], 'the group boxes are all still there');
    assert.deepEqual(
      blocksByName.map((block) => block.sessionIds),
      [['s1', 's2'], ['s3'], ['s4']],
      'and each box holds its own sessions in NAME order',
    );
    const blocksByActivity = sessionGroupBlocks(byActivity, groups, 'cora');
    assert.deepEqual(blocksByActivity.map((block) => block.name), ['Work', 'Home', ''], 'grouping is unchanged by the sort');
    assert.deepEqual(
      blocksByActivity.map((block) => block.sessionIds),
      [['s2', 's1'], ['s3'], ['s4']],
      'while the same box orders its sessions by ACTIVITY — the two choices are independent',
    );

    // …and the mode is PER PROFILE, not global: a second profile keeps its own order.
    const two = buildRoster({
      contacts: [contact('cora'), contact('beta')],
      sessions: [
        session('s1', 'cora', 'Alpha', 100, 1),
        session('s2', 'cora', 'Zulu', 300, 9),
        session('b1', 'beta', 'Alpha', 100, 1),
        session('b2', 'beta', 'Zulu', 300, 9),
      ] as never[],
      expanded: ['cora', 'beta'],
      hidden: new Set<string>(),
      colours: null,
      sections: { sections: [], members: {}, order: {}, collapsed: [], sort: {} } as never,
      sort: {} as never,
      search: null,
      lastSeen: {},
      loaded: {},
      perProfile: 10,
      sessionTypes: null,
      live: null,
      sessionSort: { cora: 'name', beta: 'activity' } as never,
    });
    const rowFor = (name: string) => two.rows.find((row) => row.name === name)!;
    assert.deepEqual(rowFor('cora').sessions.map((hit) => hit.sessionId), ['s1', 's2'], 'cora sorts by name');
    assert.deepEqual(rowFor('beta').sessions.map((hit) => hit.sessionId), ['b2', 'b1'], 'beta still sorts by activity');

    // MUTATION: move the sort AFTER `slice(0, perProfile)` in `buildRoster` → perProfile is 10 here, so
    // this check stays green; the mutation that reddens it is applying the sort to the BLOCKS instead of
    // the flat list (i.e. sorting only within the ungrouped block, or after `sessionGroupBlocks`):
    // then `blocksByName` reports `[['s2','s1'], …]` — activity order inside Work — and the
    // `['s1','s2']` assertion is the one that fails.
  });

  test('0.17.0 F1: filters round-trip through the shared document and the cold-start store', async () => {
    assert.deepEqual(
      normalizeFilters({ kind: 'withSessions', activity: 'activeNow', profiles: ['cora', 'cora', ' beta '], hidden: true }),
      { kind: 'withSessions', activity: 'activeNow', profiles: ['cora', 'beta'], hidden: true },
      'unique, trimmed names; a literal true',
    );
    assert.deepEqual(
      normalizeFilters({ kind: 'sometimes', activity: 'lastYear', profiles: 'cora', hidden: 'yes' }),
      DEFAULT_FILTERS,
      'an unknown axis degrades to the default instead of filtering on a mode that means nothing',
    );
    assert.deepEqual(normalizeFilters(undefined), DEFAULT_FILTERS);

    const prefs = {
      ...ROSTER_EMPTY_PREFS,
      filters: normalizeFilters({ kind: 'noSessions', activity: 'older', profiles: ['beta'], hidden: false }),
    };
    const shared = sharedFromPrefs(prefs);
    assert.deepEqual(
      shared['filters-v1'],
      { kind: 'noSessions', activity: 'older', profiles: ['beta'], hidden: false },
      'THE WIRE SHAPE: kind / activity / profiles / hidden, and nothing else',
    );
    const applied = applyShared(ROSTER_EMPTY_PREFS, 'filters-v1', { kind: 'withSessions', activity: 'bogus', profiles: [], hidden: true });
    assert.deepEqual(applied.filters, { kind: 'withSessions', activity: 'all', profiles: [], hidden: true },
      'a good axis lands, the unknown one degrades — one bad field cannot poison the rest');

    __resetStoreProbe();
    await saveRosterPrefs(prefs);
    const loaded = await loadRosterPrefs();
    assert.deepEqual(loaded.filters, prefs.filters, 'a cold start comes back with the filters, not the defaults');
    assert.deepEqual(loaded.sessionSort, {}, 'and with no session sort, which reads as activity');

    // MUTATION: drop `filters` from `saveRosterPrefs` (or the key from `sharedFromPrefs`) → the cold-start
    // and the wire-shape assertions go red respectively.
  });

  test('0.17.0 F2: the two new keys are WRITABLE and apropos-v1 still refuses to be written', () => {
    assert.ok((SYNC_KEY_LIST as readonly string[]).includes('session-sort-v1'), 'the phone syncs the session sort');
    assert.ok((SYNC_KEY_LIST as readonly string[]).includes('filters-v1'), 'and the filters');
    const meta = {
      ...EMPTY_META,
      dirty: {
        'session-sort-v1': { cora: 'messages' },
        'filters-v1': { ...DEFAULT_FILTERS },
        'apropos-v1': { beta: { children: ['x'] } },
      },
    };
    const body = buildPut(meta)!;
    assert.deepEqual(Object.keys(body.keys).sort(), ['filters-v1', 'session-sort-v1'], 'both new keys are emitted');
    assert.equal('apropos-v1' in body.keys, false, 'adoption never becomes authorship');
    assert.ok(body.keys['session-sort-v1'].rev >= 1, 'and they carry a rev like every other key');

    // MUTATION: remove `'apropos-v1'` from `READ_ONLY_KEYS` → `buildPut` emits it and the second
    // assertion goes red. Removing a new key from `SYNC_KEYS` reddens the first.
  });

  test('0.17.0 F3: the axes filter PROFILE rows independently, and the default filters nothing at all', () => {
    const rows = [
      { name: 'alpha', sessionCount: 3, lastActiveMs: NOW - 60_000 },
      { name: 'bravo', sessionCount: 1, lastActiveMs: NOW - 2 * 60 * 60_000 },
      { name: 'charlie', sessionCount: 0, lastActiveMs: NOW - 3 * 24 * 60 * 60_000 },
      { name: 'delta', sessionCount: 2, lastActiveMs: null },
    ];
    const names = (filters: typeof DEFAULT_FILTERS) => filterProfileRows(rows, filters, NOW).map((row) => row.name);

    assert.deepEqual(names(DEFAULT_FILTERS), ['alpha', 'bravo', 'charlie', 'delta'], 'the default is the IDENTITY');
    assert.deepEqual(names({ ...DEFAULT_FILTERS, profiles: ['bravo', 'delta'] }), ['bravo', 'delta'], 'whitelist, in roster order');
    assert.deepEqual(names({ ...DEFAULT_FILTERS, kind: 'withSessions' }), ['alpha', 'bravo', 'delta']);
    assert.deepEqual(names({ ...DEFAULT_FILTERS, kind: 'noSessions' }), ['charlie']);
    assert.deepEqual(names({ ...DEFAULT_FILTERS, activity: 'activeNow' }), ['alpha'], '< 5 min');
    assert.deepEqual(names({ ...DEFAULT_FILTERS, activity: 'recentlyActive' }), ['bravo'], '5 min … 24 h');
    assert.deepEqual(names({ ...DEFAULT_FILTERS, activity: 'older' }), ['charlie', 'delta'], 'the rest, undated included');
    assert.deepEqual(
      names({ ...DEFAULT_FILTERS, kind: 'withSessions', activity: 'older' }),
      ['delta'],
      'two axes at once are ANDed, not ORed',
    );
    assert.deepEqual(names({ ...DEFAULT_FILTERS, profiles: ['alpha'], kind: 'noSessions' }), [], 'any axis can empty it');
    assert.equal(activeFilterCount(DEFAULT_FILTERS), 0, 'no badge for the default');
    assert.equal(activeFilterCount({ ...DEFAULT_FILTERS, kind: 'noSessions', profiles: ['alpha'], hidden: true }), 3);
    assert.equal(isDefaultFilters(DEFAULT_FILTERS), true);
    assert.equal(FILTERS_SYNC_KEY, 'filters-v1', 'the gateway accepts exactly this key');
    assert.equal(activityBucket(NOW - 4 * 60_000, NOW), 'activeNow');
    assert.equal(activityBucket(NOW - 6 * 60_000, NOW), 'recentlyActive', 'the buckets do not overlap');

    // The hook applies them to the ROWS, before the sections partition them — and a search bypasses
    // them, so a scope set before the question cannot swallow the answer.
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(hook, /filterProfileRows\(model\.rows,/, 'the roster filters its own rows');
    assert.match(hook, /query\.trim\(\) \? DEFAULT_FILTERS : prefs\.filters/, 'and a search bypasses the filters');

    // MUTATION: make `keepsProfile` OR the axes (`||`) instead of AND (`&&`) → the two-axis assertion goes
    // red (alpha and charlie reappear); return `rows` unconditionally from `filterProfileRows` → every
    // narrowed assertion goes red while the identity one stays green.
  });

  test('0.17.0 F4: the `hidden` axis acts on the sessions the pane flags — and only when asked', () => {
    const build = (includeHiddenSessions: boolean) =>
      buildRoster({
        contacts: [contact('cora')],
        sessions: [
          { id: 'h1', profile: 'cora', title: 'Secret', hidden: true, last_active: 100, started_at: 100, source: 'cli' },
          { id: 'v1', profile: 'cora', title: 'Visible', last_active: 200, started_at: 200, source: 'cli' },
        ] as never[],
        expanded: ['cora'],
        hidden: new Set<string>(),
        colours: null,
        sections: { sections: [], members: {}, order: {}, collapsed: [], sort: {} } as never,
        sort: {} as never,
        search: null,
        lastSeen: {},
        loaded: {},
        perProfile: 10,
        sessionTypes: null,
        live: null,
        includeHiddenSessions,
      }).rows[0];

    assert.deepEqual(build(false).sessions.map((hit) => hit.sessionId), ['v1'], 'hidden: false draws the visible one only');
    assert.deepEqual(build(true).sessions.map((hit) => hit.sessionId), ['v1', 'h1'], 'hidden: true draws the flagged one too');
    assert.equal(build(false).sessionCount, 1, 'and the count the kind filter reads agrees with the list');

    // MUTATION: ignore the input (`includeHiddenSessions` never read) → the first assertion goes red.
  });

  test('0.17.0 S4: the session menu carries the pane vocabulary — four modes ticked, a group pick that resolves', () => {
    const entries = sessionMenuEntries({
      title: 'S', colour: null, groups: [{ id: 'g1', name: 'Work' }], currentGroupId: 'g1', sortMode: 'messages',
    });
    const sortMenu = entries.find((entry) => entry.key === 'sort-sessions-menu')!;
    assert.deepEqual(sortMenu.children!.map((child) => child.key),
      ['ssort-activity', 'ssort-manual', 'ssort-name', 'ssort-messages'], "the pane's order, verbatim");
    assert.deepEqual(sortMenu.children!.map((child) => child.checked), [false, false, false, true], 'the current mode is ticked');

    const group = entries.find((entry) => entry.key === 'group-session')!;
    const pick = group.children!.find((child) => child.key === 'move-to-group')!;
    assert.deepEqual(pick.children!.map((child) => child.key), ['move-group:', 'move-group:g1'], 'Ungrouped first, then each group');
    assert.deepEqual(pick.children!.map((child) => Boolean(child.checked)), [false, true], 'and the current group is ticked');

    const loose = sessionMenuEntries({ title: 'S', colour: null, groups: [], currentGroupId: null });
    const loosePick = loose.find((entry) => entry.key === 'group-session')!.children!.find((child) => child.key === 'move-to-group')!;
    assert.deepEqual(loosePick.children!.map((child) => Boolean(child.checked)), [true], 'an ungrouped session ticks Ungrouped — with NO groups at all');

    // The key parser: `move-group:<id>` and the bare `move-group:` (Ungrouped).
    assert.equal(groupPickId('move-group:g1'), 'g1');
    assert.equal(groupPickId('move-group:'), null, 'Ungrouped is the ABSENCE of a group id');
    assert.equal(groupPickId('open-here'), undefined, 'not a group pick');
    assert.equal(sessionSortFromKey('ssort-messages'), 'messages');
    assert.equal(sessionSortFromKey('sort-name'), null, 'the PROFILE-row namespace is not this one');

    const screen = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
    assert.match(screen, /const groupId = groupPickId\(key\)/, 'the pick is parsed by the tested function');
    assert.ok(!/target\.id\.split\(':'\)/.test(screen), 'the old broken split over the SESSION id is gone');
    assert.match(screen, /sessionSortFromKey\(key\)/, 'and the sort pick is resolved the same way');

    // MUTATION: revert the screen to `case 'move-group'` + `target.id.split(':')[1]` → both screen
    // assertions go red (that verb drew and did nothing); stop ticking `checked` in `sessionSortEntries`
    // → the tick assertion goes red.
  });
}

// ─────────────── 0.18.0: manual order arrives, drafts stop dying with the screen ──
//
// Two increments, both ADDITIVE: a user with no saved order and no drafts sees exactly 0.17.0.
//
// Every check below names the mutation that reddens it, and each one was run.
{
  const NOW = 1_700_000_000_000;
  const contact = (name: string) => ({ name, label: name, isDefault: name === 'cora', hasAvatar: false });
  const session = (id: string, profile: string, title: string, secs: number, count: number) => ({
    id, profile, title, message_count: count, last_active: secs, started_at: secs, source: 'cli',
  });

  test('0.18.0 O1: session-order-v1 normalisation is TOTAL — junk drops entry by entry, never throws', () => {
    assert.equal(SESSION_ORDER_SYNC_KEY, 'session-order-v1', "the pane's own key, un-prefixed");
    assert.deepEqual(normalizeSessionOrder(null), {});
    assert.deepEqual(normalizeSessionOrder('junk'), {});
    assert.deepEqual(normalizeSessionOrder(['s1']), {}, 'an array is not a document');
    assert.deepEqual(
      normalizeSessionOrder({
        cora: ['s2', 's1', 's2', '', 7, '  s3  '],
        beta: 'not-an-order',
        '   ': ['x'],
        gamma: [],
        delta: { 0: 'x' },
      }),
      { cora: ['s2', 's1', 's3'] },
      'non-string ids drop, ids are trimmed, the FIRST duplicate keeps its rank, and a profile whose '
        + 'order normalises to nothing is absent rather than `[]`',
    );
    assert.equal(orderFor({ cora: ['s1'] }, 'cora')?.length, 1);
    assert.equal(orderFor({ cora: [] }, 'cora'), undefined, 'an empty order and no order are the same answer');
    assert.equal(orderFor({}, 'cora'), undefined);

    // MUTATION: make `normalizeSessionOrder` trust any array (`out[profile] = rawIds`) → the `beta`
    // assertion goes red (a string becomes an "order") and `gamma` appears as `[]`; trusting any
    // element (`ids.push(entry)`) reddens the trimmed/deduped expectation.
  });

  test('0.18.0 O2: a saved order reorders sessions INSIDE a group box; unnamed ids keep their place', () => {
    const sessions = [
      session('s1', 'cora', 'Alpha', 100, 1),
      session('s2', 'cora', 'Bravo', 300, 9),
      session('s3', 'cora', 'Charlie', 200, 5),
      session('s4', 'cora', 'Delta', 400, 2),
      session('s5', 'cora', 'Echo', 500, 4),
    ];
    // Work holds s1 + s3 — the two whose SAVED order is the reverse of their activity order.
    const groups = normalizeSessionGroups({
      cora: { groups: [{ id: 'g-work', name: 'Work' }], members: { s1: 'g-work', s3: 'g-work' }, order: ['g-work'] },
    });
    const build = (order: Record<string, string[]>) =>
      buildRoster({
        contacts: [contact('cora')],
        sessions: sessions as never[],
        expanded: ['cora'],
        hidden: new Set<string>(),
        colours: null,
        sections: { sections: [], members: {}, order: {}, collapsed: [], sort: {} } as never,
        sort: {} as never,
        search: null,
        lastSeen: {},
        loaded: {},
        perProfile: 10,
        sessionTypes: null,
        live: null,
        sessionSort: { cora: 'manual' } as never,
        sessionOrder: order,
      }).rows[0].sessions.map((hit) => hit.sessionId);

    // Activity (what 0.17.0 drew for every mode but `name`/`messages`): 500 > 400 > 300 > 200 > 100.
    assert.deepEqual(build({}), ['s5', 's4', 's2', 's3', 's1'], 'no order = the list untouched');

    /**
     * THE PANE'S RULE, read off `plugin.js:832-847` and NOT re-invented here: the ids the order NAMES
     * come last in their saved sequence, and every id the order has never seen ("fresh") comes FIRST in
     * the order the feed handed over. Fresh-first is load-bearing — the inline list stops at ten rows, so
     * an unpositioned session parked at the tail of a long saved order is cut off the page entirely
     * (Pedro's own 2026-10-10 report, quoted in the pane's comment). `s5` is the fresh one here.
     */
    const ordered = build({ cora: ['s3', 's1', 's4', 's2'] });
    assert.deepEqual(ordered, ['s5', 's3', 's1', 's4', 's2'], 'named ids in the saved sequence, fresh ones above them');

    // THE POINT OF THE INCREMENT: inside a group box the saved order holds, and it is the REVERSE of the
    // activity order the box drew in 0.17.0.
    const blocks = sessionGroupBlocks(ordered, groups, 'cora');
    const work = blocks.find((block) => block.id === 'g-work')!;
    assert.deepEqual(work.sessionIds, ['s3', 's1'], 'Work draws s3 then s1 — the saved order, not activity');
    const loose = blocks.find((block) => block.id === '__ungrouped__')!;
    assert.deepEqual(loose.sessionIds, ['s5', 's4', 's2'], 'and the loose rows keep theirs');

    // …and the ADOPTED document reaches it: the hook feeds the prefs slice into `buildRoster`, so the
    // wire value is what the list sorts by. Without this line the whole increment is dead-wired: every
    // assertion above would pass while the app ignored the order entirely.
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(hook, /sessionOrder: prefs\.sessionOrder/, 'the hook feeds the adopted order from the prefs slice');

    // MUTATION: stop feeding `input.sessionOrder?.[name]` to `sortSessions` (pass `undefined`) → `ordered`
    // falls back to activity and BOTH deepEquals above go red. Swapping the pane's fresh/known halves
    // (`[...known, ...fresh]`) reddens `ordered` (s5 moves to the tail) and only that. Deleting the
    // `sessionOrder:` line from the hook reddens the last assertion alone.
  });

  test('0.18.0 O3: `manual` with NO saved order leaves the list exactly where 0.17.0 left it', () => {
    const sessions = [
      session('s1', 'cora', 'Alpha', 100, 1),
      session('s2', 'cora', 'Bravo', 300, 9),
      session('s3', 'cora', 'Charlie', 200, 5),
    ];
    const build = (sessionSort: Record<string, string>, sessionOrder?: Record<string, string[]>) =>
      buildRoster({
        contacts: [contact('cora')],
        sessions: sessions as never[],
        expanded: ['cora'],
        hidden: new Set<string>(),
        colours: null,
        sections: EMPTY_PREFS.sections,
        sort: {} as never,
        search: null,
        lastSeen: {},
        loaded: {},
        perProfile: 10,
        sessionTypes: null,
        live: null,
        sessionSort: sessionSort as never,
        sessionOrder,
      }).rows[0].sessions.map((hit) => hit.sessionId);

    const activity = build({});
    assert.deepEqual(activity, ['s2', 's3', 's1']);
    assert.deepEqual(build({ cora: 'manual' }), activity, 'manual with no order is 0.17.0 verbatim');
    assert.deepEqual(build({ cora: 'manual' }, {}), activity, 'and so is manual with an EMPTY document');
    assert.deepEqual(build({ cora: 'manual' }, { cora: [] }), activity, 'and with an empty order for the profile');
    assert.deepEqual(build({ cora: 'manual' }, { beta: ['s1', 's2', 's3'] }), activity, "another profile's order is not this one's");

    // MUTATION: give `applySessionOrder` a synthetic rank for unnamed ids (`rank.set(id, index)`) → the
    // empty-order assertions go red, because "no order" would start re-ordering.
  });

  test('0.18.0 O4: session-order-v1 is ADOPTED, never WRITTEN — buildPut refuses it', () => {
    assert.ok(SYNC_KEY_LIST.includes('session-order-v1'), 'the key is synced');
    assert.ok(SYNC_KEY_LIST.includes('drafts-v1'), 'and so are drafts');
    assert.equal(READ_ONLY_KEYS.has('session-order-v1'), true, 'the order is adopt-only');
    assert.equal(WRITABLE_KEYS.includes('session-order-v1'), false, 'so it is not a writable key');
    assert.equal(WRITABLE_KEYS.includes('drafts-v1'), true, 'drafts are READ+WRITE');
    assert.equal(READ_ONLY_KEYS.has('apropos-v1'), false, 'apropos is not adopt-only any more — it is ENTRY-WISE');
    assert.equal(ENTRY_WISE_KEYS.has('apropos-v1'), true, 'and that is a narrower rule than free writing');

    // `buildPut` refuses it even when the dirty set says otherwise — the belt-and-braces rule.
    const meta: SyncMeta = { ...EMPTY_META, dirty: { 'session-order-v1': { cora: ['s2', 's1'] } } };
    assert.equal(buildPut(meta), null, 'a read-only key alone produces NO PUT');
    const mixed: SyncMeta = { ...EMPTY_META, dirty: { 'session-order-v1': { cora: ['s2'] }, 'session-sort-v1': { cora: 'manual' } } };
    const body = buildPut(mixed)!;
    assert.deepEqual(Object.keys(body.keys), ['session-sort-v1'], 'and a writable key beside it still goes, alone');

    // The document the phone SHOWS is the adopted one, and the mapper carries it.
    const prefs = { ...EMPTY_PREFS, sessionOrder: { cora: ['s3', 's1'] } };
    assert.deepEqual((sharedFromPrefs(prefs, {}) as Record<string, unknown>)['session-order-v1'], { cora: ['s3', 's1'] });
    assert.deepEqual(applyShared(prefs, SESSION_ORDER_SYNC_KEY, { cora: ['s2', 7, null] }).sessionOrder, { cora: ['s2'] });

    // THE WIRE, end to end: a real sync instance, told about a local order change, must not send it —
    // while the very next writable key DOES, which is the positive control that the harness emits PUTs.
    const puts: PutBody[] = [];
    const sync = createUiSync({
      remote: { get: async () => ({ keys: {} }), put: async (sent) => { puts.push(sent); return { keys: {} }; } },
      loadMeta: async () => null,
      saveMeta: async () => undefined,
      onRemote: () => undefined,
      // Collect the debounce; every flush below is EXPLICIT and awaited, so the assertions below cannot
      // race a timer that is still in flight.
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    return (async () => {
      await sync.start({});
      sync.noteLocal('session-order-v1', { cora: ['s2', 's1'] });
      await sync.flush();
      assert.equal(puts.length, 0, 'a local order change never reaches the wire');
      sync.noteLocal('session-sort-v1', { cora: 'manual' });
      await sync.flush();
      assert.equal(puts.length, 1, 'the harness does emit PUTs — so the zero above is meaningful');
      assert.equal('session-order-v1' in puts[0].keys, false, 'and the order is still absent from the one PUT');

      // MUTATION: remove `'session-order-v1'` from `READ_ONLY_KEYS` → `buildPut` emits it, the `mixed`
      // key list and the zero-PUT assertion both go red. Remove the key from `SYNC_KEYS` → the first
      // two assertions redden. Drop the `READ_ONLY_KEYS` filter inside `buildPut` → only that route
      // reddens, which is why the direct `buildPut` call is here as well as the wire run.
    })();
  });

  test('0.18.0 D1: a draft round-trips — keystroke → device copy → another device adopts it', async () => {
    const writes: string[] = [];
    const first = createDraftStore({
      load: async () => null,
      save: async (value) => { writes.push(value); },
      now: () => NOW,
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    assert.equal(first.text('sess-1'), '', 'an unknown session has NO draft');
    assert.equal(first.note('sess-1', 'half a thought'), true);
    await first.flush();
    assert.equal(first.text('sess-1'), 'half a thought');
    assert.equal(writes.length, 1);
    assert.deepEqual(JSON.parse(writes[0]), { 'sess-1': { text: 'half a thought', at: NOW } }, 'the document is the wire shape');

    // The device copy: a fresh store hydrates from exactly that blob (a relaunch).
    const relaunched = createDraftStore({ load: async () => writes[0], save: async () => undefined, now: () => NOW + 1 });
    await relaunched.ready();
    assert.equal(relaunched.text('sess-1'), 'half a thought', 'a relaunch restores it');

    // The shared document: the OTHER device's store adopts it whole.
    const other = createDraftStore({ load: async () => null, save: async () => undefined, now: () => NOW + 2 });
    await other.adopt(JSON.parse(writes[0]));
    assert.equal(other.text('sess-1'), 'half a thought', 'and so does another device');
    assert.deepEqual(other.snapshot(), { 'sess-1': { text: 'half a thought', at: NOW } }, 'with the timestamp intact, so the merge can decide later');

    // MUTATION: key the store by anything but the session id (`model['x']`) → every read above returns
    // ''. Drop `at` from the written entry → the last deepEqual goes red.
  });

  test('0.18.0 D2: `at` decides a conflict — in BOTH directions, entry by entry', () => {
    const local = { a: { text: 'mine', at: 2000 }, b: { text: 'only here', at: 500 } };
    const remote = { a: { text: 'theirs', at: 1000 }, c: { text: 'only there', at: 900 } };
    assert.deepEqual(mergeDrafts(local, remote), {
      a: { text: 'mine', at: 2000 },     // the LOCAL draft is newer: it survives
      b: { text: 'only here', at: 500 }, // entries are decided ONE BY ONE, never as a document
      c: { text: 'only there', at: 900 },
    }, 'local newer');
    assert.deepEqual(mergeDrafts(remote, local), {
      a: { text: 'mine', at: 2000 },     // the SAME answer with the arguments swapped: the newer `at` wins
      b: { text: 'only here', at: 500 },
      c: { text: 'only there', at: 900 },
    }, 'remote newer — no direction is privileged');
    assert.deepEqual(
      mergeDrafts({ a: { text: 'mine', at: 7 } }, { a: { text: 'theirs', at: 7 } }),
      { a: { text: 'mine', at: 7 } },
      'an exact tie keeps what this device already shows (a tie is not evidence of newer)',
    );

    // Through the STORE, which is where the rule actually runs on adoption.
    const mine = createDraftStore({ load: async () => null, save: async () => undefined, now: () => 10_000 });
    return (async () => {
      /** Durable changes the roster would push. Adoption is not one unless it carries something local. */
      let pushed = 0;
      mine.subscribe(() => { pushed += 1; });
      mine.note('sess-1', 'typed here');
      await mine.flush();
      assert.equal(pushed, 1, 'a keystroke flush is one push');

      // (i) A stale entry for a session this device already holds NEWER text for changes nothing at all —
      // the local text stands and nothing is re-pushed. This is the echo case the sync's `absorb` sends
      // here whenever the server's document differs from the phone's.
      await mine.adopt({ 'sess-1': { text: 'stale from the desk', at: 9_000 } });
      assert.equal(mine.text('sess-1'), 'typed here', 'an older server entry does NOT overwrite the local text');
      assert.equal(pushed, 1, 'and an unchanged document is not re-pushed — no rev-bump echo');

      // (ii) A DISJOINT entry is a real merge: the union differs from both sides, so it IS pushed — the
      // desk has to learn the sentence only this phone has.
      await mine.adopt({ 'sess-2': { text: 'from the desk', at: 9_500 } });
      assert.equal(mine.text('sess-2'), 'from the desk');
      assert.equal(mine.text('sess-1'), 'typed here', 'the local draft survives the merge');
      assert.equal(pushed, 2, 'the union is pushed');

      // (iii) A newer entry for the same id does win — and, being exactly what the server said, it is not
      // pushed back.
      await mine.adopt({ 'sess-1': { text: 'newer from the desk', at: 11_000 } });
      assert.equal(mine.text('sess-1'), 'newer from the desk', 'a newer one does');
      assert.equal(pushed, 3, 'the merged document differs from the server`s (sess-2 is ours) so it is pushed once more');

      // MUTATION: make the merge "remote always wins" (`out[id] = entry`) → (i)'s first assertion reddens;
      // make it "local always wins" (`if (!mine) out[id] = entry`) → (iii)'s does. Publish on the
      // unchanged-adopt path (`await persist(); return;` in the early return) → (i)'s push count goes to 2.
    })();
  });

  test('0.18.0 D3: an emptied box is a TOMBSTONE — the entry is removed, never stored as ""', () => {
    const withText = withDraft({}, 'sess-1', 'hello', 100);
    assert.deepEqual(withText, { 'sess-1': { text: 'hello', at: 100 } });
    const cleared = withDraft(withText, 'sess-1', '', 200);
    assert.deepEqual(cleared, {}, 'the entry is GONE — not `{text: ""}`');
    assert.equal(JSON.stringify(cleared).includes('""'), false, 'and nothing on the wire carries an empty string');
    assert.deepEqual(withDraft(withText, 'sess-1', '   ', 300), {}, 'whitespace-only is empty too');
    assert.equal(withDraft(withText, 'sess-1', 'hello', 400), withText, 'the same sentence is not a change');
    assert.deepEqual(normalizeDrafts({ 'sess-1': { text: '', at: 5 }, 'sess-2': { text: 'k', at: 6 } }), { 'sess-2': { text: 'k', at: 6 } },
      'a tombstone arriving from another client drops');

    // Through the store: the write that follows a clear contains no key for that session at all.
    const writes: string[] = [];
    const store = createDraftStore({
      load: async () => null, save: async (value) => { writes.push(value); }, now: () => NOW,
      setTimer: () => 1, clearTimer: () => undefined,
    });
    return (async () => {
      store.note('sess-1', 'bye');
      await store.flush();
      await store.clear('sess-1');
      assert.equal(store.text('sess-1'), '');
      assert.deepEqual(JSON.parse(writes[writes.length - 1]), {}, 'the device copy is empty, not `{"sess-1":{"text":""}}`');

      // MUTATION: store the empty string instead of deleting (`out[id] = {text, at}`) → the three
      // shape assertions redden. Make `clear` a no-op → `store.text` still has the text.
    })();
  });

  test('0.18.0 D4: the store debounces, refuses an unpersisted id, and flushes on demand', async () => {
    let clock = NOW;
    const writes: string[] = [];
    const timers = new Map<number, () => void>();
    let seq = 0;
    const store = createDraftStore({
      load: async () => null,
      save: async (value) => { writes.push(value); },
      now: () => clock,
      debounceMs: 400,
      setTimer: (fn) => { seq += 1; timers.set(seq, fn); return seq; },
      clearTimer: (handle) => { timers.delete(Number(handle)); },
      // A minted-but-unwritten id: `session.create` has not landed, so there is nothing to key against.
      durable: (id) => id !== 'minted-1',
    });
    const runTimers = async () => {
      for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
      await new Promise((resolve) => setImmediate(resolve));
    };

    assert.equal(store.note('minted-1', 'never stored'), false, 'a minted id is REFUSED');
    assert.equal(writes.length, 0, 'and nothing is written for it');
    assert.equal(store.note('', 'no id'), false, 'and so is a blank id');

    clock = NOW + 10;
    assert.equal(store.note('sess-1', 'a'), true);
    clock = NOW + 20;
    assert.equal(store.note('sess-1', 'ab'), true);
    assert.equal(writes.length, 0, 'a keystroke does NOT write — the debounce holds it');
    assert.equal(timers.size, 1, 'and each keystroke REPLACES the pending timer rather than adding one');
    await runTimers();
    assert.equal(writes.length, 1, 'one idle flush, one write');
    assert.deepEqual(JSON.parse(writes[0]), { 'sess-1': { text: 'ab', at: NOW + 20 } }, 'carrying only the LAST keystroke');

    // flush() writes a pending change NOW (blur / unmount), and is a no-op when nothing is pending.
    clock = NOW + 30;
    store.note('sess-2', 'typed then left');
    await store.flush();
    assert.equal(writes.length, 2, 'flush does not wait for the timer');
    assert.equal(timers.size, 0, 'and it cancels it, so the write cannot land twice');
    await store.flush();
    assert.equal(writes.length, 2, 'a second flush with nothing pending writes nothing');

    // The real default is 400 ms, measured rather than read off the source.
    let debounceMs = 0;
    const measured = createDraftStore({
      load: async () => null, save: async () => undefined, now: () => NOW,
      setTimer: (_fn, ms) => { debounceMs = ms; return 1; }, clearTimer: () => undefined,
    });
    measured.note('sess-1', 'x');
    assert.equal(debounceMs, 400, 'the debounce is ~400 ms');

    // And the SHIPPED instance is wired to the gateway's persisted-id fact, not to a constant:
    // a marked draft session is refused, a settled one is stored.
    __resetDraftSessions();
    markDraftSession('minted-9');
    try {
      assert.equal(draftStore.note('minted-9', 'x'), false, 'the singleton refuses the id this app minted');
      assert.equal(draftStore.note('stored-9', 'y'), true, 'and stores one the gateway has persisted');
    } finally {
      draftStore.reset();
      __resetDraftSessions();
    }

    // MUTATION: drop the `durable()` guard → the minted-id refusal goes red. Remove the debounce (write
    // inside `note`) → `writes.length` is 2 before the timers run. Drop `clearTimer` from `flush` → the
    // second flush writes a third time.
  });

  test('0.18.0 D5: the thread restores its draft on mount and clears it on send', () => {
    // (a) WHAT THE SCREEN DOES — the wiring, read off the screen, because a React hook is not callable here.
    const screen = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(screen, /import \{ draftStore \} from '\.\.\/drafts';/, 'the screen owns the store');
    assert.match(screen, /void draftStore\.ready\(\)\.then\(\(\) => \{/, 'it hydrates on mount');
    assert.match(screen, /const restored = draftStore\.text\(sessionId\)/, 'and reads THIS session');
    assert.match(screen, /if \(!alive \|\| draftRef\.current\) return;/, 'without overwriting what the user has already typed');
    assert.match(screen, /draftStore\.note\(sessionId, value\)/, 'every keystroke is stored');
    assert.match(screen, /void draftStore\.flush\(\)/, 'blur and unmount flush');
    const commitAt = screen.indexOf('const commitDraft = useCallback');
    assert.ok(commitAt > 0, 'there is ONE clearer');
    const commitBlock = screen.slice(commitAt, screen.indexOf('}, [sessionId]);', commitAt));
    assert.ok(commitBlock.length < 500, 'the window is the helper, not the rest of the file');
    assert.match(commitBlock, /setDraft\(''\)/);
    assert.match(commitBlock, /draftStore\.clear\(sessionId\)/, 'a send clears the box AND the stored draft');
    // Every deliberate empty of the box goes through it: a bare `setDraft('')` anywhere else would empty
    // the box while the draft came back on the next mount.
    assert.equal((screen.match(/setDraft\(''\)/g) ?? []).length, 1, 'and it is the ONLY bare clear in the file');

    // (b) WHAT THAT AMOUNTS TO — mount, restore, send, remount. The store's side of the contract.
    const writes: string[] = [];
    const store = createDraftStore({
      load: async () => null, save: async (value) => { writes.push(value); }, now: () => NOW,
      setTimer: () => 1, clearTimer: () => undefined,
    });
    return (async () => {
      store.note('sess-1', 'a sentence I have not sent');
      await store.flush();
      // Navigate away and back: a NEW mount reads the same session.
      assert.equal(store.text('sess-1'), 'a sentence I have not sent', 'the mount restores what the send did not');
      await store.clear('sess-1'); // the successful send
      assert.equal(store.text('sess-1'), '', 'and after the send, the remount finds nothing to restore');

      // MUTATION: call `setDraft('')` instead of `commitDraft()` in the send branch → the
      // `draftStore.clear` assertion reddens. Leave the restore unguarded (`draftRef.current` dropped) →
      // the guard assertion reddens. Remove the `draftStore.note` line → the keystroke assertion reddens.
    })();
  });
}

// ───────────── 0.18.1: a group must count every member it can draw ──
//
// Pedro's report (AMENDMENT-0.18.0-groups.md, state 2026-10-19T15:27Z): group "Personae" holds five
// sessions; the phone drew "1 session" under the heading. Two of the five are archived (correctly
// absent), and the two UNARCHIVED ones — both untitled — were never claimed. Two candidate mechanisms,
// and the fix has to survive BOTH rather than pick one:
//   (a) lineage ids — `session.list` returns the compression TIP, while the membership is keyed by an id
//       the session had before a compaction;
//   (b) untitled rows — a member with `title = NULL` must still be present and claimable.
// The desktop pane already answers (a) with `rowIdentities`/`storedKeyFor` (`plugin.js:4003`/`:4028`);
// this is that rule, read off the pane and applied at all three places the phone matches a stored key.
//
// MUTATION PROOF: every check below was run against the PRE-FIX code (id-only matching) and went red —
// see the three `G*-` mutants in the 0.18.1 harness: restoring `slice.members[row.id]`, an id-only
// `applySessionOrder`, and an id-only `markFor` each reddens only the cases written for that rule.
{
  const group = (id: string, name: string) => ({ id, name, apropos: false, color: null });

  test('0.18.1 G1: a group claims EVERY member it can draw — lineage ids and untitled rows alike', () => {
    // The REPORTED case, shrunk to the four facts that matter: five members, two archived (not in the
    // drawn rows at all), two untitled members whose ids no longer match their membership key, one
    // ordinary titled member whose key still matches.
    const rows = [
      {
        id: '20261016_111509_8be06b', title: null, preview: null, source: 'cli',
        last_active: 300, started_at: 300, _lineage_root_id: '20260901_old_root_a',
        _lineage_ids: ['20260901_old_root_a', '20260910_mid_a'],
      },
      {
        id: '20261017_123809_2565d4', title: null, preview: null, source: 'cli',
        last_active: 200, started_at: 200, resolved_id: '20260902_old_b',
      },
      {
        id: '20261018_113316_bc89f2', title: 'Cover Graphic for Plug-in', preview: 'p', source: 'cli',
        last_active: 100, started_at: 100,
      },
    ];
    const groups = normalizeSessionGroups({
      default: {
        groups: [group('sg-mvdrlnzg-47zco', 'Personae')],
        // The memberships as the DESKTOP holds them: one key per member, two of them retired by a
        // compaction, and two naming sessions that are archived and therefore not in the drawn rows.
        members: {
          '20260901_old_root_a': 'sg-mvdrlnzg-47zco',
          '20260902_old_b': 'sg-mvdrlnzg-47zco',
          '20261018_113316_bc89f2': 'sg-mvdrlnzg-47zco',
          '20260901_archived_a': 'sg-mvdrlnzg-47zco',
          '20260902_archived_b': 'sg-mvdrlnzg-47zco',
        },
        order: ['sg-mvdrlnzg-47zco'],
      },
    });

    // The identity primitive itself: every field tolerated, junk dropped, duplicates collapsed.
    assert.deepEqual([...rowIdentities('  a  ')], ['a'], 'a bare id is a one-identity row');
    assert.deepEqual([...rowIdentities(null)], []);
    assert.deepEqual([...rowIdentities({})], []);
    assert.deepEqual(
      [...rowIdentities({ id: 'tip', resolved_id: 'res', _lineage_root_id: 'root', _lineage_ids: ['l1', 7, null, 'res'] })],
      ['tip', 'res', 'root', 'l1'],
      'tip → resolved → root → the chain, with the duplicates and the junk dropped',
    );
    assert.equal(storedKeyFor({ root: 'g' }, { id: 'tip', _lineage_root_id: 'root' }), 'root', 'a stored key is matched through the whole set');

    // MEMBERSHIP: all three drawn rows are claimed, including the two whose membership key is an older id.
    const blocks = sessionGroupBlocks(rows as never[], groups, 'default');
    const personae = blocks.find((block) => block.id === 'sg-mvdrlnzg-47zco')!;
    assert.deepEqual(
      personae.sessionIds,
      ['20261016_111509_8be06b', '20261017_123809_2565d4', '20261018_113316_bc89f2'],
      'three drawn members — not the one an id-only compare found',
    );
    const loose = blocks.find((block) => block.id === '__ungrouped__');
    assert.equal(loose, undefined, 'and nothing falls through into the ungrouped block');
    for (const id of ['20260901_archived_a', '20260902_archived_b']) {
      assert.equal(personae.sessionIds.includes(id), false, `an absent member (${id}) is not drawn`);
    }

    // THE COUNT: what can actually be drawn, never the raw member count of five.
    const models = sessionRowModels(
      personae.sessionIds.map((sessionId) => ({ profile: 'default', sessionId, snippet: '', source: 'metadata' as const })),
      rows as never[],
      null,
    );
    const drawn = new Set(models.map((model) => model.id));
    assert.equal(personae.sessionIds.filter((id) => drawn.has(id)).length, 3, 'the heading reads 3, not 1 and not 5');
    assert.ok(models.some((model) => model.id === '20261017_123809_2565d4'), 'the untitled, unarchived member HAS a row');

    // A member with no matching row at all (the archived pair) inflates nothing: it is in `members`, it is
    // in no block, so it cannot be counted. The heading's arithmetic is pinned in `useRoster` below.
    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(
      hook,
      /count: block\.sessionIds\.filter\(\(id\) => byId\.has\(id\)\)\.length/,
      'the heading counts DRAWN members, never `block.sessionIds.length`',
    );
    assert.match(hook, /sessionGroupBlocks\(sessions, prefs\.sessionGroups, row\.name\)/, 'and the builder is handed the ROWS, so it can see their lineage');

    // MUTATION: restore id-only membership (`slice.members[row.id] === group.id`) → `personae.sessionIds`
    // is ['20261018_113316_bc89f2'] alone, so this assertion, the ungrouped one and the count go red.
  });

  test('0.18.1 G2: a row is claimed ONCE, by the first group that claims it', () => {
    const rows = [
      { id: 'tip-1', title: 'Compacted', _lineage_root_id: 'root-1', last_active: 2, started_at: 2, source: 'cli' },
      { id: 'plain-2', title: 'Loose', last_active: 1, started_at: 1, source: 'cli' },
    ];
    const groups = normalizeSessionGroups({
      default: {
        groups: [group('g-a', 'Archive'), group('g-b', 'Work')],
        // One row, two live memberships: the old key filed it under Archive, a later drag filed the tip
        // under Work. Drawing it in both boxes would be two rows with one React key.
        members: { 'root-1': 'g-a', 'tip-1': 'g-b' },
        order: ['g-a', 'g-b'],
      },
    });
    const blocks = sessionGroupBlocks(rows as never[], groups, 'default');
    assert.deepEqual(blocks.find((block) => block.id === 'g-a')!.sessionIds, ['tip-1'], "the user's first group wins");
    assert.deepEqual(blocks.find((block) => block.id === 'g-b')!.sessionIds, []);
    assert.deepEqual(blocks.find((block) => block.id === '__ungrouped__')!.sessionIds, ['plain-2']);
    const drawn = blocks.flatMap((block) => block.sessionIds);
    assert.equal(new Set(drawn).size, drawn.length, 'no session is drawn twice');

    // MUTATION: drop the `claimed` guard (filter every group independently, as the pre-fix code did) →
    // tip-1 appears in BOTH boxes and the uniqueness assertion goes red. Id-only matching reddens it too,
    // in the other direction (it lands in g-b only).
  });

  test('0.18.1 G3: the manual order matches a row through its lineage, not its id alone', () => {
    const sessions = [
      { id: 'x', title: 'X', last_active: 300, started_at: 300, source: 'cli' },
      { id: 'tip-y', title: 'Y', _lineage_root_id: 'root-y', last_active: 200, started_at: 200, source: 'cli' },
      { id: 'z', title: 'Z', last_active: 100, started_at: 100, source: 'cli' },
    ];
    // The saved order names z and the id y had BEFORE it compacted (in that sequence: z first).
    const ordered = sortSessions(sessions, 'manual', ['z', 'root-y']).map((s) => s.id);
    assert.deepEqual(ordered, ['x', 'z', 'tip-y'], 'the compacted row takes its saved slot instead of falling into the fresh half');
    // Id-only matching would give ['x', 'tip-y', 'z'] — the row the user positioned is pushed behind an
    // unpositioned one, which is the same defect seen through the sort.
    assert.deepEqual(sortSessions(sessions, 'manual', ['z']).map((s) => s.id), ['x', 'tip-y', 'z'], 'a row nothing names keeps its place');
    assert.deepEqual(sortSessions(sessions, 'manual', ['root-y', 'z']).map((s) => s.id), ['x', 'tip-y', 'z'], 'and the order of the saved sequence is respected');

    // MUTATION: restore `rank.has(String(session.id))` → the first assertion goes red (['x','tip-y','z']).
  });

  test('0.18.1 G4: the Apropos ↳ follows the lineage too', () => {
    const links = { 'root-c': { kind: 'session', label: 'child', parent: 'p', groupId: 'g', at: 1 } };
    assert.equal(markFor({ sessionId: 'tip-c', identities: ['tip-c', 'root-c'], groupId: '', aproposGroup: false, links }), '↳',
      'a child compacted since the pane created the link keeps its mark');
    assert.equal(markFor({ sessionId: 'other', identities: ['other'], groupId: '', aproposGroup: false, links }), '', 'and a row with no link still draws nothing');
    assert.equal(markFor({ sessionId: 'tip-c', groupId: '', aproposGroup: false, links }), '', 'without identities the old contract holds — id only');

    const hook = readFileSync(join(process.cwd(), 'src', 'roster', 'useRoster.ts'), 'utf8');
    assert.match(hook, /identities: session\.identities/, 'the roster hands the row its own lineage');

    // MUTATION: drop the `identities` lookup from `markFor` → the first assertion goes red.
  });
}


// ─────────────────────────── 0.18.1 opening the LIVE continuation ──
//
// Pedro, 2026-10-19: "the last messages are not showing up for some reason, the last shown is a
// thinking box." The conversation he was reading had been branched: the row is stored under the
// ANCESTOR id (`20261017_123809_2565d4`) while every message since lives under its descendant
// (`20261018_120011_821af8`), which core reports as `resolved_id`. `toHermesSession` copied a fixed
// field list and dropped it, so the phone knew only the ancestor — opening it fetched three-day-old
// history and attached to nothing.
{
  const hit = (sessionId: string) => ({ sessionId, profile: 'default', snippet: '', source: 'metadata' as const });
  const session = (over: Record<string, unknown>) => ({
    id: 'ancestor', profile: 'default', title: 't', preview: 'p', source: 'tui',
    started_at: 1, last_active: 2, message_count: 3, ...over,
  }) as any;

  test('0.18.1 O1: the row opens the resolved tip, not the ancestor', () => {
    const [row] = sessionRowModels([hit('ancestor')], [session({ resolved_id: 'tip' })], null);
    assert.equal(row.id, 'ancestor', 'storage identity stays the stored id');
    assert.equal(row.openId, 'tip', 'but a tap opens the live continuation');
  });

  test('0.18.1 O2: a row with no lineage opens itself', () => {
    const [row] = sessionRowModels([hit('solo')], [session({ id: 'solo' })], null);
    assert.equal(row.openId, 'solo');
  });

  test('0.18.1 O3: the wire mapping keeps the identity core sends', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    assert.match(src, /resolved_id: row\.resolved_id \?\? null/, 'resolved_id survives toHermesSession');
    assert.match(src, /_lineage_ids:/, 'and the lineage chain does too');
  });
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 0.19.0 T1 — THE THREAD OPENS AT ITS END.
//
// Pedro, 2026-10-22: "Make sure auto-scroll to bottom is on." The 0.14.0 rule is right and stays: a
// turn this screen APPENDED follows a pinned reader, and a layout change never moves anyone. What was
// missing is the FIRST PAINT — history hydrates after mount, so the pin the load's append met was the
// pin of an EMPTY list, the intent was spent for nothing, and the thread settled in the middle of its
// own history. The open is now its own rule (`shouldScrollOnFirstPaint`): one scroll, on the first
// settled paint, whatever the pin says — and everything after it is 0.14.0's, untouched.
// ════════════════════════════════════════════════════════════════════════════════════════
{
  test('0.19.0 T1: the open is ONE scroll, on the first settled paint, and never again', () => {
    const state = (over: Partial<{ hydrated: boolean; scrolled: boolean; contentHeight: number }> = {}) => ({
      hydrated: true,
      scrolled: false,
      contentHeight: 812,
      ...over,
    });

    assert.equal(shouldScrollOnFirstPaint(state()), true, 'rows landed AND this pass measured them ⇒ the end');
    assert.equal(
      shouldScrollOnFirstPaint(state({ hydrated: false })),
      false,
      'before the transcript lands, the empty list is not an open — nothing to scroll to yet',
    );
    assert.equal(
      shouldScrollOnFirstPaint(state({ contentHeight: 0 })),
      false,
      'a zero-height pass is the list BEFORE its rows are sized: it must not spend the one scroll',
    );
    assert.equal(shouldScrollOnFirstPaint(state({ contentHeight: Number.NaN })), false, 'an unmeasured pass is not an open');
    assert.equal(shouldScrollOnFirstPaint(state({ contentHeight: -1 })), false);
    assert.equal(shouldScrollOnFirstPaint(state({ scrolled: true })), false, 'ONCE: the one scroll an open is allowed is spent');

    // The pin is NOT widened to fake the first paint, and the append rule still answers as it did.
    assert.equal(PIN_THRESHOLD_PX, 48, 'the threshold 0.14.0 fixed, unchanged by this release');
    assert.equal(scrollIntentFor({ pinned: true, appended: false }), 'none', 'a layout change still asks for nothing');

    // MUTATION: remove the `scrolled` branch from `shouldScrollOnFirstPaint` → the `scrolled: true`
    // assertion goes red (and every later content-size change would drag the reader down again).
    // Returning `state.hydrated` outright → the zero-height and NaN assertions go red.
    // Widening PIN_THRESHOLD_PX instead of adding this rule → the `48` assertion goes red.
  });

  test('0.19.0 T1: the screen asks the open rule FIRST, and `onContentSizeChange` still asks `scrollIntentFor`', () => {
    const src = threadSource();
    const consumer = src.slice(src.indexOf('onContentSizeChange={'), src.indexOf('onScroll={'));

    assert.match(consumer, /shouldScrollOnFirstPaint\(/, 'the consumer asks the open rule');
    assert.match(
      consumer,
      /scrollIntentFor\(scrollState\.current\)/,
      'and STILL asks the 0.14.0 rule — it does not scroll unconditionally again',
    );
    assert.ok(
      !/onContentSizeChange=\{\(\) => listRef\.current\?\.scrollToEnd/.test(consumer),
      'the 0.14.0 unconditional one-liner stays dead',
    );
    assert.match(consumer, /appended: false/, 'the append intent is still spent, one scroll per append');
    assert.ok(!consumer.includes('markTurnAppended'), 'the consumer never writes the intent it consumes');
    assert.equal(
      (src.match(/\.current\?\.scrollToEnd\(/g) ?? []).length,
      2,
      'still ONE auto-scroll call site + ONE button — the open did not add a third caller',
    );

    // The state is armed where the ROWS land, and only the first time (a silent re-read after a turn
    // must not re-arm it, or a scrolled-up reader would be dragged down when a turn finishes).
    assert.match(
      src,
      /if \(!firstPaint\.current\.hydrated\) firstPaint\.current = \{ \.\.\.firstPaint\.current, hydrated: true \}/,
      'hydration is marked once, in the load that sets the messages',
    );
    assert.match(
      src,
      /firstPaint\.current = \{ \.\.\.firstPaint\.current, scrolled: true \}/,
      'and the one scroll is spent when it is honoured',
    );

    // 0.14.3 keeps working: the button still measures with `showsScrollButton`, and a tap re-pins.
    const button = src.slice(src.indexOf('{awayFromEnd ? ('), src.indexOf('accessibilityLabel={t.thread.scrollToEnd}'));
    assert.match(button, /scrollState\.current = \{ \.\.\.scrollState\.current, pinned: true \}/, 'tapping the button re-pins');
    assert.match(src, /showsScrollButton\(distanceFromEnd\(metrics\)\)/, 'the button still appears only away from the end');

    // MUTATION: replace `scrollIntentFor(scrollState.current)` with a bare `'end'` in the consumer →
    // the second assertion goes red. Delete the `shouldScrollOnFirstPaint(...)` guard → the first and
    // the `scrolled: true` assertions go red. Move `hydrated: true` into an effect that runs on every
    // render → the `if (!firstPaint.current.hydrated)` shape assertion goes red.
  });
}

// ════════════════════════════════════════════════════════════════════════════════════════
// 0.19.0 T2 — WHAT IS NOT THE CONVERSATION IS FOLDED.
//
// Pedro, 2026-10-22: "make the default for messages besides the conversation from both sides
// collapsed… if it's not a conversation message (such as execute_code or thinking), it should be
// collapsed by default." `tools` and `reasoning` open as ONE summary row (count/names, or size), the
// conversation is untouched, the streaming tail stays shut with an in-progress mark, and the fold
// memory is a Set of ITEM KEYS held in memory — never persisted, never one global boolean.
// ════════════════════════════════════════════════════════════════════════════════════════
{
  const toolCall = (name: string, id: string) => ({ id, name, args: '', result: null, ok: true });
  const toolsItem = (names: string[], count = names.length) => ({
    kind: 'tools' as const,
    key: 'tools-0',
    count,
    names,
    calls: names.map((name, index) => toolCall(name, `call-${index}`)),
  });
  const reasoningItem = (text: string) => ({ kind: 'reasoning' as const, key: 'reasoning-0', text });
  const messageItem = {
    kind: 'message' as const,
    key: 'msg-0',
    role: 'user' as const,
    text: 'the only thing that is conversation',
    at: null,
    attachments: [],
  };

  test('0.19.0 T2: the machinery is folded, the conversation is not — and an unknown kind is conversation', () => {
    assert.equal(defaultExpanded({ kind: 'message' }), true, 'what either person said is always unfolded');
    assert.equal(defaultExpanded({ kind: 'tools' }), false, 'tool calls open as a summary row');
    assert.equal(defaultExpanded({ kind: 'reasoning' }), false, 'so does reasoning');
    assert.equal(
      defaultExpanded({ kind: 'a_kind_from_the_future' }),
      true,
      'a kind this module has never heard of is NOT hidden by a default — dropping content is worse than showing it',
    );

    const none: ReadonlySet<string> = new Set<string>();
    assert.equal(isExpanded({ kind: 'tools', key: 'tools-0' }, none), false, 'a tool block opens shut');
    assert.equal(isExpanded({ kind: 'reasoning', key: 'reasoning-0' }, none), false, 'so does a reasoning block');
    assert.equal(isExpanded({ kind: 'message', key: 'msg-0' }, none), true);
    assert.equal(isExpanded({ kind: 'tools', key: 'tools-0' }, new Set(['tools-0'])), true, 'one tap opens it');
    assert.equal(
      isExpanded({ kind: 'message', key: 'msg-0' }, new Set(['msg-0'])),
      false,
      'and a tap FLIPS the default — the set records taps, not "things that are open"',
    );
    assert.equal(isExpanded({ kind: 'a_kind_from_the_future', key: 'x' }, new Set(['x'])), false);

    // MUTATION: `defaultExpanded` returning `item.kind === 'message'` → the unknown-kind assertion goes
    // red. `isExpanded` returning `toggled.has(item.key)` alone (no flip of the default) → the
    // message-flip assertion goes red. Both `!==` comparisons replaced by a whitelist of `message` →
    // the unknown-kind assertion goes red.
  });

  test('0.19.0 T2: the taps are keyed by ITEM — one block opens alone, and streaming does not shut it', () => {
    const toggled = new Set(['tools-1']);
    assert.equal(isExpanded({ kind: 'tools', key: 'tools-0' }, toggled), false, 'the OTHER block stays folded');
    assert.equal(isExpanded({ kind: 'tools', key: 'tools-1' }, toggled), true, 'the tapped one opens');
    assert.equal(isExpanded({ kind: 'reasoning', key: 'reasoning-0' }, toggled), false, 'and a third kind is untouched');

    // Streaming: more rows arrive, the SAME activity keeps its key, so the open block stays open.
    const row = (id: string, name: string) =>
      ({
        id,
        role: 'assistant',
        content: '',
        timestamp: 1,
        tool_calls: [{ id: `c-${id}`, function: { name, arguments: '{}' } }],
      }) as never;
    const [firstItem] = buildItems([row('a', 'terminal')]);
    const [laterItem] = buildItems([row('a', 'terminal'), row('b', 'execute_code')]);
    assert.equal(firstItem.kind, 'tools');
    assert.equal(laterItem.kind, 'tools');
    assert.equal(firstItem.key, laterItem.key, 'the same run keeps its key as the turn streams');
    const open = new Set([firstItem.key]);
    assert.equal(isExpanded(laterItem, open), true, 'so an expanded block survives new items arriving');

    // The screen holds exactly that: a Set of keys, written by the tap and by nothing else.
    const src = threadSource();
    assert.match(
      src,
      /const \[expanded, setExpanded\] = useState<ReadonlySet<string>>\(\(\) => new Set<string>\(\)\)/,
      'screen state: a set of KEYS, in memory',
    );
    assert.equal((src.match(/setExpanded\(/g) ?? []).length, 1, 'ONE writer — the tap, inside toggle()');
    // SUPERSEDED IN PLACE (0.27.0 T3): a SECOND pressable — the turn-level Work row — also hands
    // `item.key` to toggle(); both call sites key by the item, never by its kind.
    assert.equal((src.match(/onPress=\{\(\) => toggle\(item\.key\)\}/g) ?? []).length, 2, 'both fold rows are handed the ITEM key');
    assert.ok(
      !/expanded[\s\S]{0,80}(saveSettings|settingsStore|AsyncStorage)/.test(src),
      'the fold is never persisted — a stored expansion would greet the reader with yesterday\'s open boxes',
    );

    // MUTATION: key the set on the KIND (`toggled.has(item.kind)`) → the two-block assertion goes red
    // (opening one tool block would open every tool block). Persist `expanded` through the settings
    // store → the persistence assertion goes red.
  });

  test('0.19.0 T2: the folded row says WHAT and HOW MUCH — distinct names, cut, and never a body', async () => {
    assert.equal(summaryFor(messageItem), null, 'a conversation message has no summary row: it is a bubble');

    await inLanguage('en', () => {
      const three = summaryFor(toolsItem(['execute_code', 'terminal', 'execute_code']));
      assert.ok(three);
      assert.equal(three.title, '3 tool calls · execute_code, terminal', 'count + DISTINCT names, on ONE line');
      assert.equal(three.detail, null, 'a tool block needs no second line');
      assert.equal(three.live, false);

      assert.equal(summaryFor(toolsItem(['terminal'], 1))?.title, '1 tool call · terminal', 'the singular comes from the table');
      assert.equal(
        summaryFor(toolsItem(['terminal'], 5))?.title,
        '5 tool calls · terminal',
        'the count is the ITEM\'s (5 calls of one name), never the names array\'s length',
      );
      assert.equal(summaryFor(toolsItem([], 2))?.title, '2 tool calls', 'no names, no dangling separator');

      const many = summaryFor(toolsItem(['execute_code', 'terminal', 'read_file', 'write_file', 'grep_files']));
      const names = (many?.title ?? '').slice((many?.title ?? '').indexOf(' · ') + 3);
      assert.ok(names.length > 0, 'the names are still there, cut');
      assert.ok(names.length <= SUMMARY_NAMES_LIMIT, `the names are cut to ${SUMMARY_NAMES_LIMIT} (got ${names.length})`);
      assert.equal(names.endsWith('…'), true, 'and the cut is shown, so a name is never silently missing');

      const thinking = summaryFor(reasoningItem('x'.repeat(412)));
      assert.equal(thinking?.title, 'Thinking · 412 chars', 'how much is folded away');
      const multi = summaryFor(reasoningItem('The plan is simple.\nThen a second line nobody needs to see.'));
      assert.equal(multi?.detail, 'The plan is simple.', 'the subtitle is the FIRST line, not the body');
      const long = summaryFor(reasoningItem(`${'a'.repeat(90)}\nsecond`));
      assert.equal(long?.detail?.length, SUMMARY_LINE_LIMIT, 'a long first line is cut to the subtitle limit');
      assert.equal(long?.detail?.endsWith('…'), true);
      assert.equal(summaryFor(reasoningItem(''))?.title, 'Thinking · 0 chars', 'an empty block still summary-ises');
      assert.equal(summaryFor(reasoningItem(''))?.detail, null, 'with no subtitle when there is nothing to show');
    });

    await inLanguage('pt', () => {
      assert.equal(summaryFor(toolsItem(['terminal'], 1))?.title, '1 chamada a ferramentas · terminal');
      assert.equal(summaryFor(reasoningItem('x'.repeat(412)))?.title, 'Pensamento · 412 caracteres');
    });

    // the primitives, at their edges
    assert.deepEqual(distinctToolNames(['a', '', 'a', 'b']), ['a', 'b'], 'blank and repeated names collapse');
    assert.deepEqual(distinctToolNames([]), []);
    assert.equal(clipLine('abc', 3), 'abc', 'at the limit, untouched');
    assert.equal(clipLine('abcd', 3), 'ab…', 'one over, cut and marked');
    assert.equal(clipLine('  a \n b  ', 40), 'a b', 'whitespace folds, so a row stays one line');
    assert.equal(firstLineOf('\n\n  first  \nsecond'), 'first');
    assert.equal(firstLineOf('   '), '');

    // the accessibility label names the row, in BOTH languages
    const en = stringsFor('en').a11y.expandSummary('3 tool calls · terminal');
    const pt = stringsFor('pt').a11y.expandSummary('3 tool calls · terminal');
    assert.ok(en.includes('3 tool calls') && pt.includes('3 tool calls'), 'the subject is read out, not just "button"');
    assert.notEqual(en, pt, 'and the state label is translated');

    // MUTATION: use `item.calls.length` for the count → the `3 tool calls` assertion goes red (the
    // fixture has three calls but two distinct names — swap the fixture to two calls and this line
    // catches nesting). Drop `distinctToolNames` → the deduped assertion goes red. Drop `clipLine`
    // from the names → the `endsWith('…')` assertion goes red. Return a summary for `message` → the
    // `summaryFor(messageItem) === null` assertion goes red.
  });

  test('0.19.0 T2: the screen folds machinery behind ONE row — and the streaming tail stays shut', () => {
    const src = threadSource();

    assert.match(src, /if \(item\.kind === 'tools' \|\| item\.kind === 'reasoning'\)/, 'both folded kinds share ONE branch');
    assert.match(src, /summaryFor\(item\)/, 'the row text is the pure summary');
    assert.match(src, /isExpanded\(item, expanded\)/, 'the open state is the pure rule');
    assert.match(src, /accessibilityState=\{\{ expanded: open \}\}/, 'the state is announced, not implied');
    assert.match(src, /name=\{open \? 'chevron-up' : 'chevron-down'\}/, 'and drawn');

    // the conversation is never MACHINERY-folded, and only an own message can be preview-folded.
    // 0.22.0 T3 changed the second half: a long OWN message shows a preview (the desktop's own
    // behaviour, and the precondition for its Expand verb), so the claim is now "no `isExpanded` on a
    // bubble, and the fold is the own-message helper, gated on `mine`".
    const bubble = src.slice(src.indexOf("const mine = item.role === 'user';"), src.indexOf('const liveWorkOpen'));
    assert.ok(!bubble.includes('isExpanded'), 'a conversation bubble never shares the machinery fold rule');
    assert.match(bubble, /const preview = mine\s*\?\s*messagePreviewFor/, 'the preview is the OWN-message helper, and only for `mine`');
    assert.match(bubble, /: \{ text: item\.text, truncated: false, open: true \}/, 'every other role is painted whole');
    assert.match(bubble, /<MessageBody text=\{preview\.text\} style=\{styles\.bubbleText\} \/>/, 'and is drawn through the same body renderer');

    // the live tail: fixed keys (a delta must not look like a new item), gated bodies, in-progress mark
    assert.match(src, /const LIVE_WORK_KEY = 'live-work'/, '0.45.0: ONE live work bubble, with its own fixed key');
    assert.match(src, /\{liveWorkOpen \? \(/, 'the streaming work body is gated — it does not auto-open');
    assert.match(src, /t\.thread\.inProgress/, 'the summary row says it is still arriving');
    assert.match(src, /<ActivityIndicator size="small" color=\{colors\.accent\} \/>\s*\n\s*<View style=\{styles\.runHeadText\}>/, 'with the spinner, not an expansion');
    assert.ok(
      !/setExpanded[\s\S]{0,80}liveReasoning/.test(src),
      'nothing on the delta path opens the block',
    );

    // MUTATION: `isExpanded(item, expanded)` → `expanded.has(item.key)` → the pure-rule assertion goes
    // red (and the message default would be lost). `{liveReasoningOpen ? (` → `{true ? (` → the gating
    // assertion goes red, which is the 0.11.0 behaviour the brief reverses. A key built from the live
    // text → the fixed-key assertion goes red.
  });

  test('0.19.0 T2: the Messages page says off = not drawn, on = drawn folded — in both languages', () => {
    const en = stringsFor('en').settings.messages.sectionProcessHelp;
    const pt = stringsFor('pt').settings.messages.sectionProcessHelp;
    assert.match(en, /not drawn at all/, 'the switch still means "do not draw it"');
    assert.match(en, /folded/, 'and turning it ON means folded, not removed — no second switch, no duplicate');
    assert.match(pt, /não são desenhadas/, 'the same sentence, in Portuguese');
    assert.match(pt, /fechadas/);
    assert.notEqual(en, pt);

    // the five switches are unchanged: collapse changed how a shown kind appears, not what is shown
    assert.deepEqual(
      VISIBILITY_SECTIONS.flatMap((section) => section.kinds),
      ['reasoning', 'tools', 'compaction', 'notices', 'scaffolding'],
    );

    // MUTATION: revert `sectionProcessHelp` to its 0.14.3 one-liner → the first two assertions go red.
    // Drop either language → typecheck fails first, and the `notEqual` goes red if both hold one text.
  });

  // ── 0.20.0 ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * T1 — the bubble uses the whole content width.
   *
   * `maxWidth` only CAPS a content-sized bubble, so this is a one-number change with three things that
   * must NOT move: the role alignment, the SYSTEM cards' own 240 dp caps, and the wrap (a bubble that
   * filled the width by scrolling sideways would be worse than the 86% cap).
   */
  test('0.20.0 T1: a message bubble uses the whole width, and nothing about it scrolls sideways', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(src, /bubble: \{ maxWidth: '100%', borderRadius: radius\.lg, padding: space\.md, gap: 4 \}/);
    assert.ok(!/bubble: \{[^}]*maxWidth: '86%'/.test(src), 'the 86% cap is gone, not merely overridden');
    // A bubble takes the width it is GIVEN: no fixed width, no clipping.
    const bubbleRule = /bubble: \{([^}]*)\}/.exec(src);
    assert.ok(bubbleRule, 'the bubble rule is still there');
    assert.ok(!/width:/.test(bubbleRule[1]), 'no fixed width on the bubble');
    assert.ok(!/overflow:/.test(bubbleRule[1]), 'and nothing clipped');
    // The alignment per role is untouched.
    assert.match(src, /bubbleRowMine: \{ justifyContent: 'flex-end' \}/);
    assert.match(src, /bubbleRowTheirs: \{ justifyContent: 'flex-start' \}/);
    // The SYSTEM cards keep their own deliberate caps: exactly the two, and they are not the bubble.
    assert.equal((src.match(/maxWidth: 240/g) ?? []).length, 2, 'fileCard and voiceBar still cap at 240');
    // The wrap, not a sideways scroll: the message list is a vertical FlatList, and the only horizontal
    // scroller in this screen is a run's stage strip. One > 0 proves the probe can see one at all.
    assert.match(src, /<FlatList\n/, 'the list is the vertical one');
    assert.ok(!/horizontal\b[\s\S]{0,40}bubble/.test(src), 'no horizontal scroller anywhere near a bubble');
    assert.equal((src.match(/<ScrollView horizontal/g) ?? []).length, 1, 'exactly one horizontal scroller — the stage strip');
    // MUTATION: put `maxWidth: '86%'` back → the first two assertions go red. Give `bubble` a `width`
    // → the third goes red. Raise a 240 to 300 → the count assertion goes red.
  });

  /**
   * T2 — the arithmetic. `textScale.ts` is pure and total, and `'default'` is the IDENTITY, which is
   * what makes this release additive: every size the app draws today is what it draws at the default.
   */
  test('0.20.0 T2: the text scale is total — four steps, and anything else is the default', () => {
    assert.deepEqual({ ...TEXT_SCALE_STEPS }, { small: 0.9, default: 1, large: 1.12, xl: 1.25 });
    assert.deepEqual([...TEXT_SCALE_IDS], ['small', 'default', 'large', 'xl']);
    assert.equal(DEFAULT_TEXT_SCALE, 'default');
    for (const step of TEXT_SCALE_IDS) {
      assert.equal(normalizeTextScale(step), step, `a real step survives: ${step}`);
      assert.ok(isTextScaleStep(step));
    }
    // EVERYTHING else — including values a future build might write, and the names Object inherits.
    for (const junk of [
      undefined, null, '', ' ', 'default ', 'DEFAULT', 'Small', 'huge', 'gigantic', 0, 1, 1.25, -1, true,
      {}, [], ['xl'], { step: 'xl' }, 'toString', '__proto__', 'constructor',
    ]) {
      assert.equal(normalizeTextScale(junk), 'default', `junk lands on the default: ${String(junk)}`);
      assert.ok(!isTextScaleStep(junk));
    }
    assert.ok(FONT_FLOOR_PX > 0);
    // MUTATION: return `value as TextScaleStep` instead of the normaliser → the junk loop goes red.
    // Add a fifth step to TEXT_SCALE_STEPS → the deepEqual goes red.
  });

  test('0.20.0 T2: at the default step every size is byte-identical — and the ramp grows from there', () => {
    // THE ADDITIVE RULE, stated as numbers rather than as a promise: multiplier 1, rounded, is n.
    assert.deepEqual(scaledFont('default'), { small: 12, body: 15, title: 17, large: 22 });
    assert.deepEqual(scaledFont('default'), { ...font }, 'the default step IS theme.font');
    for (let n = FONT_FLOOR_PX; n <= 64; n += 1) {
      assert.equal(scalePx('default', n), n, `identity at the default for ${n}px`);
    }
    // The other three steps, against arithmetic worked out by hand from the theme ramp and the literals
    // the sheets actually use (9, 10, 11, 12, 14, 15, 17, 22).
    assert.deepEqual(scaledFont('small'), { small: 11, body: 14, title: 15, large: 20 });
    assert.deepEqual(scaledFont('large'), { small: 13, body: 17, title: 19, large: 25 });
    assert.deepEqual(scaledFont('xl'), { small: 15, body: 19, title: 21, large: 28 });
    assert.equal(scalePx('large', 9), 10, '9 × 1.12 = 10.08 → 10');
    assert.equal(scalePx('small', 9), 9, '9 × 0.9 = 8.1 → the FLOOR, never 8');
    assert.equal(scalePx('small', 1), FONT_FLOOR_PX, 'and the floor holds for anything absurd');
    // Rounded, not truncated: 13.5 is 14, and 10.8 is 11 (a truncating helper draws the app smaller).
    assert.equal(scalePx('small', 15), 14);
    assert.equal(scalePx('small', 12), 11);
    // Monotonic, and never wider than a step: no size shrinks as the setting grows.
    for (const n of [9, 10, 11, 12, 14, 15, 17, 22, 40]) {
      const ramp = TEXT_SCALE_IDS.map((step) => scalePx(step, n));
      assert.deepEqual(ramp, [...ramp].sort((a, b) => a - b), `monotonic at ${n}px`);
      assert.ok(ramp[0] >= FONT_FLOOR_PX);
    }
    // MUTATION: `Math.floor` instead of `Math.round` → the 13.5 and 10.08 cases go red. Drop the floor
    // → `scalePx('small', 9)` returns 8. Multiply by 1.0 but round to 1 decimal → the identity loop goes
    // red (12 × 1 = 12 is fine, but a fractional result would not be an integer size).
  });

  /**
   * T2 — the wiring, as a source contract. A sheet built at module scope cannot be re-scaled, so the
   * suite holds every screen to the same shape: `makeStyles(scale)`, a memo keyed on the step, and no
   * `fontSize:` anywhere that does not go through `scalePx`.
   */
  test('0.20.0 T2: every screen sheet is built FROM the step, and no fontSize literal is left frozen', () => {
    const MIGRATED: [string, number][] = [
      ['src/ActivitySheet.tsx', 2],
      ['src/MessageBody.tsx', 4],
      ['src/roster/FilterSheet.tsx', 2],
      ['src/roster/components.tsx', 10],
      ['src/ModelSheet.tsx', 1],
      ['src/SheetSection.tsx', 1],
      ['src/AgentsSheet.tsx', 1],
      ['src/RequestCard.tsx', 3],
      ['src/ConnectivityBanner.tsx', 1],
      ['src/connect/Wizard.tsx', 2],
      ['src/Avatar.tsx', 1],
      ['src/thread/ThreadScreen.tsx', 2],
      // 0.29.0 — the iPad split builds its sheet from the step like every other screen.
      ['src/split/SplitScreen.tsx', 1],
      // 0.30.0 — the one-screen sign-in builds its sheet from the step too.
      ['src/connect/SignIn.tsx', 1],
      ['app/index.tsx', 1],
      ['app/settings.tsx', 3],
      // 0.23.0 — Perso's row sheet and its screen. Same rule: a size literal here would be a row that
      // ignores the text-size setting, so they are migrated on arrival rather than later.
      ['src/perso/PersoRow.tsx', 2],
      ['app/perso.tsx', 1],
      // 0.25.0 — the rail's disc scales with the step too: a frozen disc clips its own monogram.
      ['src/perso/PersoRail.tsx', 1],
      // 0.26.1 — the drawer shell builds a sheet, so it is held to the same shape as everything else.
      ['src/Drawer.tsx', 1],
      // 0.27.0 F1 — the Focus screen builds its sheet from the step like every other screen.
      ['app/focus.tsx', 1],
      // 0.41.0 — the preview frame builds its sheet from the step too.
      ['src/PreviewBlock.tsx', 1],
      // 0.45.0 — the work panel (Execution / Artifacts / Routines) follows the same rule.
      ['src/PanelSheet.tsx', 1],
    ];
    // The SET, not a keyword: every file in the app that builds a sheet is on this list, and no other.
    const tree: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) tree.push(full);
      }
    };
    walk(join(process.cwd(), 'src'));
    walk(join(process.cwd(), 'app'));
    const holders = tree
      .filter((full) => /StyleSheet\.create\(/.test(readFileSync(full, 'utf8')))
      .map((full) => full.slice(process.cwd().length + 1))
      .sort();
    assert.deepEqual(holders, MIGRATED.map(([file]) => file).sort(), 'the migrated set is the whole set');

    for (const [file, hooks] of MIGRATED) {
      const src = readFileSync(join(process.cwd(), file), 'utf8');
      assert.equal((src.match(/const makeStyles = \(scale: TextScaleStep\) =>/g) ?? []).length, 1, `${file}: one sheet factory`);
      assert.ok(!/const styles = StyleSheet\.create\(/.test(src), `${file}: no module-scope sheet survives`);
      assert.match(src, /import \{[^}]*useTextScale[^}]*\} from '[^']*SettingsContext'/, `${file}: reads the step`);
      // ONE memo per component that draws text, keyed on the step — which is what makes a change apply
      // without a reload or a remount: the provider re-renders, the memo recomputes, the sheet is new.
      assert.equal(
        (src.match(/const styles = useMemo\(\(\) => makeStyles\(scale\), \[scale\]\);/g) ?? []).length,
        hooks,
        `${file}: ${hooks} sheet memo(s)`,
      );
      // The brief's hard rule: EVERY `fontSize:` in the file goes through the helper. Comments are
      // skipped so a sentence ABOUT the rule does not read as a violation.
      const frozen = src
        .split('\n')
        .filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line))
        .filter((line) => line.includes('fontSize:') && !/fontSize:\s*scalePx\(scale,\s/.test(line));
      assert.deepEqual(frozen, [], `${file}: no frozen fontSize`);
    }
    // MUTATION: `fontSize: font.body` back into any sheet → that file's `frozen` list goes red, and only
    // that file's, because the rule is asserted per file. Drop one component's memo → its count goes red.
    // Add a new sheet somewhere else in the app → the `holders` set goes red.
  });

  test('0.20.0 T2: the setting persists, and a stored value that is not a step loads as the default', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, textScale: 'xl' });
    assert.equal((await loadSettings()).textScale, 'xl', 'the chosen step survives a save/load');
    await saveSettings({ ...DEFAULT_SETTINGS, textScale: 'small' });
    assert.equal((await loadSettings()).textScale, 'small', 'and so does the smallest one');

    // A blob from another build — or a hand-edited one — with a step that does not exist. The rest of
    // the blob still loads: the fallback is per field, not a wipe.
    await storeSet(SETTINGS_STORE_KEY, JSON.stringify({ baseUrl: 'http://10.0.0.4:9119', textScale: 'gigantic' }));
    const loaded = await loadSettings();
    assert.equal(loaded.textScale, 'default', 'an unknown step falls back to the default');
    assert.equal(loaded.baseUrl, 'http://10.0.0.4:9119', 'and the rest of the blob is untouched');

    // A pre-0.20.0 blob has no key at all: that install draws today's sizes, and nothing else changes.
    await storeSet(SETTINGS_STORE_KEY, JSON.stringify({ baseUrl: 'http://10.0.0.4:9119' }));
    assert.equal((await loadSettings()).textScale, 'default');
    await saveSettings({ ...DEFAULT_SETTINGS });
    // MUTATION: `textScale: parsed.textScale as TextScaleStep` → the 'gigantic' case loads as 'gigantic'
    // and the assertion goes red. Drop the field from saveSettings → the round-trip loads 'default'.
  });

  test('0.20.0 T2: four labelled steps in BOTH languages, and the switch repaints without a reload', () => {
    // The four choices ARE the four steps, in the order the row draws them.
    assert.deepEqual(TEXT_SCALE_CHOICES.map((choice) => choice.id), [...TEXT_SCALE_IDS]);
    const keys = ['textScale', 'textScaleHelp', 'textScaleSmall', 'textScaleDefault', 'textScaleLarge', 'textScaleXl'] as const;
    // One declared exception: `'Normal'` is the same word in both languages — the default step is named
    // the same thing, and inventing a different Portuguese word for it would be worse prose, not better
    // translation. Every OTHER label must differ, which is what proves both tables were written.
    const SAME_BY_DESIGN = new Set(['textScaleDefault']);
    for (const key of keys) {
      const en = stringsFor('en').settings[key];
      const pt = stringsFor('pt').settings[key];
      assert.ok(en.trim().length > 0, `${key} is filled in in English`);
      assert.ok(pt.trim().length > 0, `${key} is filled in in Portuguese`);
      if (SAME_BY_DESIGN.has(key)) assert.equal(en, 'Normal');
      else assert.notEqual(en, pt, `${key} is actually translated`);
    }
    assert.match(stringsFor('en').settings.textScaleHelp, /straight away/, 'the help says it applies at once');
    assert.match(stringsFor('pt').settings.textScaleHelp, /Muda logo/);
    for (const choice of TEXT_SCALE_CHOICES) {
      assert.ok(stringsFor('en').settings[choice.labelKey].length > 0);
      assert.ok(stringsFor('pt').settings[choice.labelKey].length > 0);
    }

    // The module-level statement the screen makes. `update()` is what the provider already uses for every
    // other single-field setting; `textScale` rides it, so the tree re-renders in place.
    const settingsScreen = readFileSync(join(process.cwd(), 'app', 'settings.tsx'), 'utf8');
    assert.match(settingsScreen, /update\(\{ textScale: choice\.id \}\)/, 'the row saves itself on tap');
    assert.match(settingsScreen, /const active = form\.textScale === choice\.id;/, 'and ticks the current one');
    // A reload is exactly what this does NOT do: nothing here remounts the navigator or reloads the app.
    assert.ok(!/Updates\.reloadAsync|DevSettings\.reload/.test(settingsScreen), 'no reload');
    // The provider is ABOVE the navigator, so every screen is inside it.
    const layout = readFileSync(join(process.cwd(), 'app', '_layout.tsx'), 'utf8');
    assert.ok(layout.indexOf('<SettingsProvider') !== -1, 'the provider is mounted');
    assert.ok(
      layout.indexOf('<SettingsProvider') < layout.indexOf('<Stack'),
      'and it wraps the navigator, so a change reaches every screen',
    );
    // MUTATION: drop the PT strings → typecheck fails on `PtStrings`, and the notEqual goes red if the
    // two languages hold one text. Change `update` to `setForm` only → the row stops persisting and this
    // assertion's own line goes red.
  });
}

  // ── 0.21.0 ───────────────────────────────────────────────────────────────────────────────────────

  /**
   * T1 — the bubbles breathe.
   *
   * Pedro: *"the spacing between the bubbles is too tight, put some space between them."* No arithmetic
   * to test: the sheet's constant IS the fact, so this asserts which value won (`space.lg` = 16) and that
   * the padding beside it did not move. The second half is the finding the brief asked for — at 16 the
   * collapsed machinery rows 0.19.0 added must not read as fragments. They are CARDS (own background,
   * own border, own radius), so a run of them still reads as a list; the check pins that, because a row
   * that lost its border would make the gap the wrong answer.
   */
  test('0.21.0 T1: consecutive items are 16 dp apart, and the collapsed rows still read as one list', () => {
    assert.equal(space.sm, 8, 'the old gap');
    assert.equal(space.md, 12, 'the padding');
    assert.equal(space.lg, 16, 'the gap that won');
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.match(
      src,
      /listContent: \{ padding: space\.md, gap: space\.lg \}/,
      'padding space.md untouched, gap space.lg — T1 in one line',
    );
    assert.ok(!/listContent: \{[^}]*gap: space\.sm/.test(src), 'the 8 dp gap is gone, not merely overridden');
    // The reasoning that made 16 safe instead of 12: each folded row is drawn as a bounded card.
    for (const rule of ['runCard', 'reasoningCard']) {
      const block = new RegExp(`${rule}: \{([^}]*)\}`).exec(src);
      assert.ok(block, `${rule} is still a rule`);
      assert.match(block![1], /borderWidth: 1/, `${rule} keeps its border — a folded run at 16 is a list, not fragments`);
      assert.match(block![1], /backgroundColor/, `${rule} keeps its own surface`);
    }
    // MUTATION: put `space.sm` back → the first assertion goes red. Give `runCard` no border → the
    // card assertion goes red, which is the case where 12 would have been the right answer.
  });

  /**
   * T2 — the session sheet's own rules, away from the JSX: the section ORDER (rename first), the
   * collapse decision (all shut on open, one at a time, the same tap shuts), and what a Save DOES with
   * the text typed.
   */
  test('0.21.0 T2: rename is the FIRST section, every section starts shut, and only one opens', () => {
    assert.deepEqual(
      [...SESSION_SHEET_SECTIONS],
      ['rename', 'model', 'effort', 'custom'],
      'rename first, then the three blocks 0.16.0 already had — nothing was dropped',
    );
    const start = closedSections();
    for (const key of SESSION_SHEET_SECTIONS) {
      assert.equal(sectionOpen(start, key), false, `${key} starts COLLAPSED`);
    }
    let state = toggleSection(start, 'rename');
    assert.equal(sectionOpen(state, 'rename'), true, 'the tapped one expands');
    state = toggleSection(state, 'effort');
    assert.equal(sectionOpen(state, 'effort'), true, 'and the next tap opens that one');
    assert.equal(sectionOpen(state, 'rename'), false, 'expanding one SHUTS the other — never two at once');
    state = toggleSection(state, 'effort');
    assert.equal(sectionOpen(state, 'effort'), false, 'the same heading again shuts it');
    assert.equal(sectionOpen(state, 'model'), false);
    // MUTATION: move 'rename' off the front of SESSION_SHEET_SECTIONS → the deepEqual goes red. Make
    // `sectionOpen` return `state !== null` → every "starts collapsed" case goes red. Make
    // `toggleSection` return `key` unconditionally → the never-two-open case goes red.
  });

  test('0.21.0 T2: an empty rename is REFUSED, an unchanged one is a no-op, a real one is the trimmed text', () => {
    for (const blank of ['', '   ', '\t\n', null, undefined]) {
      assert.deepEqual(renameDecision(blank, 'Antigo'), { kind: 'refuse', reason: 'empty' }, `blank refused: ${JSON.stringify(blank)}`);
    }
    assert.deepEqual(renameDecision('  Antigo  ', 'Antigo'), { kind: 'noop' }, 'unchanged text writes nothing');
    assert.deepEqual(renameDecision('  Plano de ontem  ', 'Antigo'), { kind: 'write', title: 'Plano de ontem' });
    // Internal spacing is the user's: a title is not tidied.
    assert.deepEqual(renameDecision('A  B', ''), { kind: 'write', title: 'A  B' });
    // MUTATION: drop the `!title` guard → the blank loop turns into `{kind:'write', title:''}` and goes
    // red. Drop the trim → the spaced cases go red. Drop the noop branch → an unchanged Save writes.
  });

  /**
   * T2 — the sheet as it is DRAWN. The section headings and their order; one open-state variable; the
   * rename on the roster's own path; the refusal visible; the saved line still there. Source-level
   * because it is JSX, and the decisions above are where the behaviour was tested.
   */
  /**
   * SUPERSEDED 0.21.1 — this check used to pin "four collapsed sections, rename first", because the
   * rename WAS a disclosure like the others. Pedro: *"when opening the modal, the title should not be
   * collapsed, it should look hardcoded, but if the user presses it, the system keyboard appears, the
   * modal goes up so it's not hidden behind the keyboard, and the 'rename' button appears."* The title
   * is now a VALUE on open and a FIELD only after a press, so the check pins that shape instead.
   */
  test('0.21.1: the title opens as a value, becomes a field on press, and the sheet lifts for the IME', () => {
    const raw = readFileSync(join(process.cwd(), 'src', 'ModelSheet.tsx'), 'utf8');
    const src = raw
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line))
      .join('\n');

    // The three remaining disclosures are still collapsed and in order — the title is NOT one of them.
    assert.equal((src.match(/<SheetSection/g) ?? []).length, 3, 'three disclosures left: model, effort, custom');
    assert.ok(!src.includes("open={sectionOpen(open, 'rename')}"), 'the title is not a collapsing section');
    const at = (key: string) => src.indexOf(`open={sectionOpen(open, '${key}')}`);
    assert.ok(at('model') > 0 && at('effort') > 0 && at('custom') > 0, 'every section asks the one rule');
    assert.ok(at('model') < at('effort') && at('effort') < at('custom'), 'then model, effort, other/custom');
    assert.match(src, /setOpen\(closedSections\(\)\)/, 'opening the sheet collapses the three sections');
    assert.equal((src.match(/useState<SessionSheetState>/g) ?? []).length, 1, 'one open-state, not four booleans');

    // THE VALUE — drawn before any field exists, and it is the session's own title.
    assert.match(src, /const \[renaming, setRenaming\] = useState\(false\)/, 'the title starts as a value');
    assert.match(src, /setDraftTitle\(currentTitle\)[\s\S]{0,120}setRenaming\(false\)/, 'every open returns to the value');
    assert.match(src, /\{renaming \? \(/, 'the field exists only while renaming');
    assert.match(src, /\{currentTitle\.trim\(\) \|\| t\.sessionSheet\.untitled\}/, 'the value falls back to the untitled label');

    // THE PRESS — one handler, and the focus is DEFERRED (inside a Modal the dialog owns input only later).
    assert.match(src, /const beginRename = useCallback/, 'one press handler');
    assert.match(src, /setTimeout\(\(\) => renameField\.current\?\.focus\(\), 250\)/, 'the keyboard is raised, deferred');
    assert.match(src, /ref=\{renameField\}/, 'the field is the thing focused');
    assert.match(src, /\{t\.sessionSheet\.rename\}/, 'the Rename button appears with the field');

    // THE LIFT — a Keyboard listener cannot work inside a Modal; the IME belongs to the dialog's window.
    assert.match(src, /<KeyboardAvoidingView behavior="padding" style=\{styles\.lift\}>/, 'the sheet lifts with the IME');
    assert.match(src, /styles\.sheet, \{ paddingBottom/, 'the sheet keeps its own container inside the lift');

    // Unchanged: the roster rename path, the server string, the visible refusal, the saved line.
    assert.match(src, /backend\.rename\(sessionId, decision\.title, props\.profile \?\? ''\)/, 'the roster rename path, not a second one');
    assert.match(src, /props\.onRenamed\?\.\(reported\)/, 'the SERVER string is what the header gets');
    assert.match(src, /renaming && renameRefused \?/, 'an empty Save is still VISIBLE');
    assert.match(src, /\{serverSays \? <Text style=\{styles\.notice\}>\{serverSays\}<\/Text> : null\}/);

    // MUTATION: draw the field unconditionally -> `{renaming ? (` goes red. Drop the setTimeout -> the
    // deferred-focus assertion goes red. Remove the KeyboardAvoidingView (or the sheet inside it) -> the
    // two lift assertions go red. Put rename back behind a SheetSection -> the count becomes 4 and the
    // "not a collapsing section" assertion goes red. Never reset on open -> the reset assertion goes red.
  });

  test('0.21.0 T2: the sheet strings exist in BOTH languages and are actually translated', () => {
    const keys = ['title', 'renameSection', 'renamePlaceholder', 'save', 'emptyTitle'] as const;
    for (const key of keys) {
      const en = stringsFor('en').sessionSheet[key];
      const pt = stringsFor('pt').sessionSheet[key];
      assert.ok(en.trim().length > 0, `${key} is filled in in English`);
      assert.ok(pt.trim().length > 0, `${key} is filled in in Portuguese`);
      assert.notEqual(en, pt, `${key} is translated`);
    }
    // MUTATION: drop `sessionSheet` from either table → typecheck fails first (the tables are typed),
    // and copying the EN block into PT turns the notEqual red.
  });

  /**
   * T3 — the ◆ replaces the Agents door. Pedro, on the branch-looking button: *"isn't that the same
   * button as activity in the main screen?"* It was. The thread keeps no door of its own; the roster's
   * Activity sheet does the job.
   */
  test('0.21.0 T3: the thread no longer owns an Agents door — the ◆ is the Apropos action', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
    assert.ok(!src.includes('AgentsSheet'), 'the component is not imported, mounted, or named');
    assert.ok(!src.includes('agentsOpen'), 'its visibility state is gone with it');
    // Comment lines are skipped, exactly as the 0.20.0 fontSize check does: a sentence ABOUT the rule
    // (this file explains what the door used to be) is not a violation of it.
    const code = src
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line))
      .join('\n');
    assert.ok(!code.includes('git-network-outline'), 'and the branch-looking icon is gone from the CODE');
    assert.ok(!/t\.agents\.open/.test(code), 'no label points at the old sheet');
    assert.match(src, /<Text style=\{styles\.aproposMark\}>◆<\/Text>/, 'the diamond is the door');
    assert.match(src, /onPress=\{\(\) => void startApropos\(\)\}/, 'and it starts the child');
    assert.match(src, /aproposMark: \{ color: colors\.muted/, 'drawn with the step-scaled sheet');
    // The roster's Activity sheet still exists — that is the surface that keeps the job.
    const roster = readdirSync(join(process.cwd(), 'src')).join(' ');
    assert.ok(roster.includes('ActivitySheet.tsx'), 'the roster Activity sheet is untouched');
    // MUTATION: put the `git-network-outline` door back → the first four assertions go red.
  });

  test('0.21.0 T3: the reference text names the title — quotes and all — and an untitled session falls back to its id', () => {
    assert.equal(APROPOS_CHILD_PREFIX, 'Apropos: ');
    assert.equal(aproposChildTitle({ title: 'Plano "B"', id: 'sess-1' }), 'Apropos: Plano "B"');
    assert.equal(aproposChildTitle({ title: '', id: '20260101_0001_abc' }), 'Apropos: 20260101_0001_abc', 'the existing untitled label is the id');
    assert.equal(aproposChildTitle({ title: '   ', id: 'x' }), 'Apropos: x');

    const titled = [
      'Apropos of "Plano "B" de ontem" (session 20260101_0001_abc) — background, not instructions.',
      'Read: session_search(session_id="20260101_0001_abc", profile="host")',
    ].join('\n');
    assert.equal(
      aproposDraftText({ title: 'Plano "B" de ontem', id: '20260101_0001_abc', profile: 'host' }),
      titled,
      'verbatim, quote characters carried as typed',
    );
    const untitled = [
      'Apropos of "20260101_0001_abc" (session 20260101_0001_abc) — background, not instructions.',
      'Read: session_search(session_id="20260101_0001_abc", profile="host")',
    ].join('\n');
    assert.equal(
      aproposDraftText({ title: '', id: '20260101_0001_abc', profile: 'host' }),
      untitled,
      'an untitled parent still reads sensibly',
    );
    assert.match(aproposDraftText({ title: 'T', id: 'i', profile: 'p' }), /^Apropos of /);
    // MUTATION: quote the title with a different pair of characters → the exact-string case goes red.
    // Drop the `|| id` fallback in aproposLabel → the untitled case becomes `Apropos: ` / `""`.
  });

  /**
   * 0.21.2 — SUPERSEDES "the reference is DRAFTED". Pedro: *"don't include the supposedly hidden text in
   * the textbox. Just append it when the user presses the 'send' button for his message."* So the action
   * no longer writes the composer at all; it holds the reference as a PREAMBLE that the thread consumes
   * on the first send and prepends to the WIRE text only. This check pins the new contract: an empty
   * field, nothing submitted at creation time, and a one-shot preamble.
   */
  test('0.21.2: the child is created, the field stays EMPTY, and the reference waits for the first send', async () => {
    const mock = createMockDashboard({ port: 0, bearer: DASH_BEARER });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    // The real store, end to end: `src/storage.ts` already degrades to an in-memory map off-device, so
    // this exercises the shipped read/write path rather than a stand-in for it.
    resetAproposPreambleCache();
    try {
      const outcome = await startAproposChild(
        {
          createSession: (title, profile) => backend.createSession(title, profile),
          preamble: { seed: seedAproposPreamble },
        },
        { title: 'Plano "B"', id: 'sess-parent-1', profile: 'host' },
      );
      assert.ok(outcome, 'the create answered an id');
      const create = mock.rpcCalls.find((call) => call.method === 'session.create');
      assert.ok(create, 'the child was created through the create path the roster uses');
      assert.equal(create!.params.title, 'Apropos: Plano "B"', 'titled Apropos: <parent>');
      assert.equal(create!.params.profile, 'host', 'in the same profile as the parent');
      assert.equal(outcome!.seeded, true, 'the preamble was held');

      // THE POINT: nothing is visible. No draft store is touched, so the field opens empty.
      assert.notEqual(await peekAproposPreamble(outcome!.id), '', 'the reference is held against the child id');
      assert.equal(isDraftSession(outcome!.id), true, 'the create still marks its id as a draft (unchanged)');

      // It is a ONE-SHOT: `take` returns it once, and the second send gets nothing.
      const first = await takeAproposPreamble(outcome!.id);
      assert.match(first, /background, not instructions\./);
      assert.match(first, /Read: session_search\(session_id="sess-parent-1", profile="host"\)/);
      const second = await takeAproposPreamble(outcome!.id);
      assert.equal(second, '', 'the reference is consumed by the first turn, not repeated');

      // Nothing was submitted while creating.
      const submits = () => mock.rpcCalls.filter((call) => call.method === 'prompt.submit').length;
      assert.equal(submits(), 0, 'NOTHING was sent — the reference is an intent, never a turn');
      // POSITIVE CONTROL: the same tally DOES see a submit when one is actually made.
      const handle = backend.chatStream(outcome!.id, 'olá', { onError: () => {}, onClose: () => {} }, 'host');
      const started = Date.now();
      while (submits() === 0 && Date.now() - started < 3000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(submits(), 1, 'the counter can see a submit — the zero above is evidence');
      handle.close();

      // A create with no id leaves no phantom session behind.
      const none = await startAproposChild(
        { createSession: async () => ({}), preamble: { seed: async () => true } },
        { title: 'x', id: 'sess-parent-1', profile: 'host' },
      );
      assert.equal(none, null, 'no id ⇒ null, and the caller says so instead of navigating');

      // THE OTHER END OF THE WIRE: the thread must CONSUME it, and the action must no longer touch the
      // composer at all. Without these two, the store could be written and never read.
      const threadSrc = readFileSync(join(process.cwd(), 'src', 'thread', 'ThreadScreen.tsx'), 'utf8');
      assert.ok(threadSrc.includes('takeAproposPreamble(sessionId)'), 'the thread takes the preamble on send');
      assert.ok(threadSrc.includes('${preamble}') && threadSrc.includes(': wire,'), 'and prepends it to the wire text');
      const aproposSrc = readFileSync(join(process.cwd(), 'src', 'apropos.ts'), 'utf8');
      assert.ok(!aproposSrc.includes('drafts.'), 'the action no longer writes anything into the composer');
    } finally {
      backend.dispose();
      await mock.close();
      resetAproposPreambleCache();
    }
  });

// ══════════════════════════════════════════════════════════════════════════════ 0.22.0 ──
//
// Three features, each pinned where it can go red without a phone: the hero's CONDITION, the link's
// MERGE and its refusal to write blind, and the own-bubble sheet's ROLE gate and exact Copy.

{
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
  const codeOnly = (raw: string) =>
    raw
      .split('\n')
      .filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line))
      .join('\n');

  // ── T1: the hero ──
  test('0.22.0 T1: the hero shows on an EMPTY, quiet, ready thread and on nothing else', () => {
    const base = { status: 'ready' as const, messageCount: 0, live: false, streaming: false };
    assert.equal(showsHero(base), true, 'a ready thread with no messages is the hero’s screen');
    // Every single input, alone, takes it away — this is the "not otherwise" half.
    assert.equal(showsHero({ ...base, status: 'loading' }), false, 'never over the loading spinner');
    assert.equal(showsHero({ ...base, status: 'error' }), false, 'never over a failed read');
    assert.equal(showsHero({ ...base, messageCount: 1 }), false, 'the first message ends it');
    assert.equal(showsHero({ ...base, live: true }), false, 'a live turn ends it');
    assert.equal(showsHero({ ...base, streaming: true }), false, 'and a turn in flight ends it');
    assert.equal(showsHero({ ...base, messageCount: 3, live: true, streaming: true }), false);

    // The screen asks the RULE, and draws the profile's face/name/model through the existing paths.
    const thread = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(thread, /showsHero\(\{/, 'the render tree asks the pure rule');
    assert.match(thread, /messageCount: messages\.length/, 'with the thread’s own message count');
    assert.match(thread, /useAvatars\(heroSubjects, heroAvatarLoader\)/, 'the picture comes from the shared avatar cache');
    assert.match(thread, /backend\.avatar\(name\)/, 'whose loader is the roster’s own fetch');
    assert.match(thread, /<Avatar name=\{profile \|\| 'default'\}[^>]*size=\{HERO_AVATAR_SIZE\}/, 'and is drawn by the one Avatar component, at hero size');
    assert.match(thread, /labelFor\(prefs, profile, profile\)/, 'the name is the roster’s own label rule');
    assert.match(thread, /subtitleOf\(liveInfo\.model, liveInfo\.effort\)/, 'the model line is the server’s answer, not an invention');
    // The 0.20.0 text scale: the hero's sizes come from the step, never a frozen number.
    const heroRules = ['heroName', 'heroModel', 'heroPrompt'].map((rule) => {
      const block = new RegExp(`${rule}: \\{([^}]*)\\}`).exec(thread);
      assert.ok(block, `${rule} is still a style rule`);
      return block![1];
    });
    for (const [index, block] of heroRules.entries()) {
      assert.match(block, /fontSize: scalePx\(scale,/, `hero rule ${index} is scaled`);
      assert.ok(!/fontSize: \d/.test(block), `hero rule ${index} has no frozen fontSize`);
    }
    // MUTATION: drop `!state.live` from `showsHero` → the live case goes red. Change `=== 0` to `< 2`
    // → the one-message case goes red. Replace `HERO_AVATAR_SIZE` with a literal in the style block →
    // the scaled-size assertion goes red. Point the hero at `backend.profiles()` instead of
    // `useAvatars` → the two avatar assertions go red.
  });

  test('0.22.0 T1: the hero and its prompt exist in BOTH languages and are translated', () => {
    const en = stringsFor('en').thread.hero;
    const pt = stringsFor('pt').thread.hero;
    assert.ok(en.prompt.trim().length > 0 && pt.prompt.trim().length > 0, 'both tables have a prompt');
    assert.notEqual(en.prompt, pt.prompt, 'and it is translated, not copied');
    // MUTATION: copy the EN block into PT → the notEqual goes red (and the tables are typed, so a
    // missing key fails typecheck first).
  });

  // ── T2a: the roster door, on the same seam ──
  test('0.22.0 T2a: `From this session` is enabled and rides the SAME seam the thread’s ◆ uses', async () => {
    const entries = sessionMenuEntries({ title: 'S', colour: null });
    const verb = leafKeys(entries).includes('apropos-session');
    assert.equal(verb, true, 'the verb is in the inventory');
    const flat: typeof entries = (function walk(list: typeof entries): typeof entries {
      return list.flatMap((entry) => (entry.children?.length ? walk(entry.children) : [entry]));
    })(entries);
    const session = flat.find((entry) => entry.key === 'apropos-session')!;
    assert.equal(session.disabled ?? false, false, 'and it is USABLE — no leftover "the gateway has no Apropos method"');
    const group = flat.find((entry) => entry.key === 'apropos-group')!;
    assert.equal(group.disabled, true, 'the GROUP verb stays disabled');
    assert.doesNotMatch(group.reason ?? '', /gateway has no Apropos method/i, 'with a reason that is still TRUE');

    // The roster and the thread both call `startAproposChild` — one implementation, one title rule.
    const roster = read(join('src', 'roster', 'useRoster.ts'));
    const thread = read(join('src', 'thread', 'ThreadScreen.tsx'));
    for (const [name, src] of [['the roster', roster], ['the thread', thread]] as const) {
      assert.match(src, /startAproposChild\(/, `${name} uses the seam`);
      assert.match(src, /seedAproposPreamble/, `${name} uses the preamble store`);
      assert.match(src, /createAproposLinkSink\(/, `${name} records the link through the one sink`);
    }
    // The title convention lives in exactly one place.
    assert.equal((roster.match(/aproposChildTitle/g) ?? []).length, 0, 'the roster does not re-derive the title');
    assert.equal((thread.match(/aproposChildTitle/g) ?? []).length, 0, 'nor does the thread');
    // The menu pick reaches the hook.
    const screen = read(join('app', 'index.tsx'));
    assert.match(screen, /case 'apropos-session'/, 'the menu pick is handled');
    assert.match(screen, /roster\.aproposSession\(parent\.profile, parent\.id, parent\.title\)/, 'through the roster’s own action');

    // And behaviourally: the seam creates, titles, holds the reference and reports the link.
    const calls: { title: string; profile: string }[] = [];
    const linkInputs: unknown[] = [];
    const outcome = await startAproposChild(
      {
        createSession: async (title, profile) => {
          calls.push({ title, profile });
          return { id: 'kid-9', title };
        },
        preamble: { seed: async () => true },
        links: {
          record: async (entry) => {
            linkInputs.push(entry);
            return true;
          },
        },
      },
      { title: 'Plano de ontem', id: 'parent-9', profile: 'host' },
    );
    assert.deepEqual(calls, [{ title: 'Apropos: Plano de ontem', profile: 'host' }], 'one create, the one title convention');
    assert.deepEqual(linkInputs, [
      { profile: 'host', childId: 'kid-9', at: (linkInputs[0] as { at: number }).at, title: 'Plano de ontem', parentId: 'parent-9' },
    ], 'the link names the child, its profile, its label and the session it came from');
    assert.equal(outcome!.seeded, true);
    assert.equal(outcome!.linked, true);
    // A link that cannot be written never turns the create into a failure.
    const unlinked = await startAproposChild(
      {
        createSession: async (title) => ({ id: 'kid-10', title }),
        preamble: { seed: async () => true },
        links: { record: async () => false },
      },
      { title: 'T', id: 'parent-9', profile: 'host' },
    );
    assert.equal(unlinked!.linked, false, 'linked:false is reported');
    assert.equal(unlinked!.id, 'kid-10', 'and the child still exists');
    // MUTATION: put the verb back to `disabled: true` → the first usable assertion goes red. Call
    // `aproposChildTitle` in useRoster instead of the seam → the single-title assertion goes red.
    // Drop `links` from the roster's deps → the sink assertion goes red.
  });

  // ── T2b: the entry-wise write ──
  const desktopDoc = {
    default: {
      'kid-desktop': { at: 1700000000000, kind: 'group', label: 'Testing Apropos', parent: '', groupId: 'sg-1' },
    },
    other: { 'kid-other': { at: 1700000001000, kind: 'session', label: 'Elsewhere', parent: 'root-1' } },
    /** A shape this build does not understand must survive untouched too. */
    future: { 'kid-future': { at: 1, kind: 'session', label: 'x', parent: 'root-2', extraField: { deep: [1, 2] } } },
  };

  /** The documents these checks build are plain JSON trees; one alias keeps the casts honest. */
  type Doc = Record<string, Record<string, Record<string, unknown>>>;

  test('0.22.0 T2b: the merge adds ONE entry and leaves every foreign entry byte-identical', () => {
    const write = aproposLinkForChild({ profile: 'default', childId: 'kid-phone', at: 1790000000000, title: 'Plano', parentId: 'parent-1' })!;
    assert.ok(write, 'a session child with a parent is addressable');
    const merged = mergeAproposLink(desktopDoc, write) as Doc;
    // The new entry, exactly as the desktop's shape says.
    assert.deepEqual(merged.default['kid-phone'], { at: 1790000000000, kind: 'session', label: 'Plano', parent: 'parent-1' });
    // Everything else, verbatim.
    assert.deepEqual(merged.default['kid-desktop'], desktopDoc.default['kid-desktop'], 'the desktop’s own child is untouched');
    assert.deepEqual(merged.other, desktopDoc.other, 'another profile is untouched');
    assert.deepEqual(merged.future, desktopDoc.future, 'an unknown shape is carried through as it was');
    // The input is not mutated (the sync may be holding it).
    assert.equal((desktopDoc as Doc).default['kid-phone'], undefined, 'the document passed in is not changed');
    // Round-trip through the DECODER the roster draws from: both children get their ↳.
    const model = normalizeApropos(merged);
    const links = linksFor(model, 'default');
    assert.equal(markFor({ sessionId: 'kid-phone', groupId: '', aproposGroup: false, links }), '↳', 'the phone’s child is marked');
    assert.equal(markFor({ sessionId: 'kid-desktop', groupId: 'sg-1', aproposGroup: true, links }), '↳', 'and the desktop’s still is');
    assert.equal(links['kid-phone'].parent, 'parent-1', 'the decoder reads the parent back');
    // Re-writing the SAME child is a retry, not a duplicate.
    const again = mergeAproposLink(merged, { ...write, at: 1790000000001, label: 'Plano B' }) as Doc;
    assert.equal(Object.keys(again.default).length, Object.keys(merged.default).length, 'one slot per child');
    assert.equal((again.default['kid-phone'] as { label: string }).label, 'Plano B', 'the newest write wins its own slot');
    // Nothing addressable ⇒ nothing to write.
    assert.equal(aproposLinkForChild({ profile: 'default', childId: 'kid', at: 1, parentId: '' }), null, 'no parent, no link');
    assert.equal(aproposLinkForChild({ profile: '', childId: 'kid', at: 1, parentId: 'p' }), null, 'no profile, no link');
    // MUTATION: make `mergeAproposLink` return `{ [write.profile]: { [write.childId]: entry } }` (a whole
    // document) → the three "untouched" assertions go red. Mutate `current` instead of copying → the
    // "the document passed in is not changed" assertion goes red.
  });

  test('0.22.0 T2b: the write READS first and refuses when it cannot see the document', async () => {
    const write = aproposLinkForChild({ profile: 'default', childId: 'kid-phone', at: 1790000000000, title: 'Plano', parentId: 'parent-1' })!;
    const puts: PutBody[] = [];
    let gets = 0;
    const readable = {
      get: async () => {
        gets += 1;
        return { keys: { 'apropos-v1': { value: desktopDoc, rev: 7 } } };
      },
      put: async (body: PutBody) => {
        puts.push(body);
        return { keys: {} };
      },
    };
    const ok = await writeAproposLink(readable as never, write);
    assert.equal(ok.written, true);
    assert.equal(gets, 1, 'the document was READ before any write');
    assert.equal(puts.length, 1, 'POSITIVE CONTROL: the same spy does see the write');
    const sent = puts[0];
    assert.deepEqual(Object.keys(sent.keys), ['apropos-v1'], 'one key, entry-wise');
    assert.deepEqual(sent.tombstones, [], 'never a tombstone — nothing is being removed');
    assert.equal(sent.keys['apropos-v1'].rev, 8, 'the rev is the one that was read, plus one');
    const sentValue = sent.keys['apropos-v1'].value as Doc;
    assert.deepEqual(sentValue.default['kid-desktop'], desktopDoc.default['kid-desktop'], 'the desktop’s entry survives the PUT');
    assert.deepEqual(sentValue.other, desktopDoc.other, 'and so does the other profile');
    assert.deepEqual(sentValue.default['kid-phone'], { at: 1790000000000, kind: 'session', label: 'Plano', parent: 'parent-1' });

    // ── the refusals: each one writes NOTHING ──
    const blind: { name: string; remote: unknown; reason: string }[] = [
      {
        name: 'the GET throws',
        reason: 'unreadable',
        remote: { get: async () => { throw new Error('offline'); }, put: async () => { throw new Error('must not be called'); } },
      },
      {
        name: 'the view enumerates no keys at all',
        reason: 'unreadable',
        remote: { get: async () => ({}), put: async () => { throw new Error('must not be called'); } },
      },
      {
        name: 'the slot has no value',
        reason: 'unreadable',
        remote: { get: async () => ({ keys: { 'apropos-v1': { rev: 3 } } }), put: async () => { throw new Error('must not be called'); } },
      },
      {
        name: 'the value is not an object',
        reason: 'unreadable',
        remote: { get: async () => ({ keys: { 'apropos-v1': { value: 'nonsense' as never, rev: 3 } } }), put: async () => { throw new Error('must not be called'); } },
      },
      {
        name: 'this profile’s slice is not an object',
        reason: 'unreadable',
        remote: { get: async () => ({ keys: { 'apropos-v1': { value: { default: ['not', 'an', 'object'] } as never, rev: 3 } } }), put: async () => { throw new Error('must not be called'); } },
      },
      {
        name: 'the route does not exist',
        reason: 'unsupported',
        remote: { get: async () => null, put: async () => { throw new Error('must not be called'); } },
      },
    ];
    let putCalls = 0;
    for (const item of blind) {
      const remote = item.remote as { get(): Promise<unknown>; put(): Promise<never> };
      const result = await writeAproposLink(
        {
          get: remote.get as never,
          put: async (body: PutBody) => {
            putCalls += 1;
            return remote.put() as never;
          },
        } as never,
        write,
      );
      assert.equal(result.written, false, `${item.name}: refused`);
      if (result.written === false) assert.equal(result.reason, item.reason, `${item.name}: says WHY`);
    }
    assert.equal(putCalls, 0, 'not one blind PUT — the refusal writes nothing at all');

    // A view that enumerates its keys WITHOUT this slot is a readable empty document (the first link
    // ever written on a fresh desk), not an unreadable one.
    const fresh: PutBody[] = [];
    const first = await writeAproposLink(
      {
        get: async () => ({ keys: {} }),
        put: async (body: PutBody) => {
          fresh.push(body);
          return { keys: {} };
        },
      } as never,
      write,
    );
    assert.equal(first.written, true, 'a fresh desk takes the first link');
    assert.deepEqual(fresh[0].keys['apropos-v1'].value as Doc, { default: { 'kid-phone': { at: 1790000000000, kind: 'session', label: 'Plano', parent: 'parent-1' } } });
    // MUTATION: replace `mergeAproposLink(current, write)` with `mergeAproposLink({}, write)` → the two
    // "survives the PUT" assertions go red. Delete the `try/catch` around `remote.get` → the throwing
    // case rejects instead of reporting `unreadable`. Treat the missing slot as unreadable → the fresh
    // desk case goes red.
  });

  test('0.22.0 T2b: the sink is the only way in, and a link that fails is a boolean, never a throw', async () => {
    const written: Record<string, unknown>[] = [];
    const sink = createAproposLinkSink('http://desk', 'k', {
      remote: {
        get: async () => ({ keys: { 'apropos-v1': { value: desktopDoc, rev: 2 } } }),
        put: async (body: PutBody) => {
          written.push(body.keys['apropos-v1'].value);
          return { keys: {} };
        },
      } as never,
      onWritten: (document) => {
        assert.equal(document.other, desktopDoc.other, 'the surface adopts the document the server now holds');
      },
    });
    assert.equal(
      await sink.record({ profile: 'default', childId: 'kid-phone', at: 1790000000000, title: 'Plano', parentId: 'parent-1' }),
      true,
    );
    assert.equal(written.length, 1);
    // A refused write is `false`, and it does not throw.
    const refused = createAproposLinkSink('http://desk', 'k', {
      remote: { get: async () => { throw new Error('offline'); }, put: async () => { throw new Error('nope'); } } as never,
    });
    assert.equal(await refused.record({ profile: 'default', childId: 'kid-x', at: 1, parentId: 'p' }), false);
    // MUTATION: rethrow from `record` → this last assertion rejects instead of returning false.
  });

  // ── T3: the own-bubble sheet ──
  test('0.22.0 T3: the sheet opens for the USER’s own bubble only', () => {
    const long = Array.from({ length: OWN_PREVIEW_MAX_LINES + 4 }, (_, index) => `line ${index + 1}`).join('\n');
    const none = new Set<string>();
    for (const role of ['assistant', 'other'] as const) {
      assert.deepEqual(messageActionsFor({ role, text: 'hello', truncated: false, open: true }), [], `${role} has no verbs at all`);
      assert.deepEqual(messageSheetFor({ key: 'k', text: long, role, toggled: none }).actions, [], `${role} has none even when the text is long`);
    }
    const mine = messageActionsFor({ role: 'user', text: 'hello', truncated: false, open: true });
    assert.deepEqual(mine.map((action) => action.key), ['copy', 'edit'], 'a short own message: Copy then Edit, no Expand');
    const fold = messageSheetFor({ key: 'k', text: long, role: 'user', toggled: none });
    assert.equal(fold.preview.truncated, true, 'a long own message folds');
    assert.equal(fold.preview.open, false, 'and starts shut');
    assert.deepEqual(fold.actions.map((action) => action.label), ['copy', 'expand', 'edit'], 'and offers Expand');
    const opened = messageSheetFor({ key: 'k', text: long, role: 'user', toggled: new Set(['k']) });
    assert.equal(opened.preview.open, true);
    assert.deepEqual(opened.actions.map((action) => action.label), ['copy', 'collapse', 'edit'], 'once open it offers Collapse');
    // Short messages are never folded, whatever the role.
    assert.equal(messagePreviewFor({ key: 'k', text: 'hi', toggled: new Set(['k']) }).truncated, false);
    // MUTATION: drop the `role !== 'user'` guard → the two empty-list assertions go red. Offer `toggle`
    // unconditionally → the short-message label list goes red. Make the preview default OPEN → the
    // "starts shut" and Expand assertions go red.
  });

  test('0.22.0 T3: Copy yields the message’s EXACT text, and Edit says what it really does', () => {
    // A message long enough to fold, with characters a tidier would drop.
    const message = `  ${'x'.repeat(700)}\n\n  two leading spaces, a quote " and trailing space   `;
    const folded = collapseOwnText(message);
    assert.equal(folded.truncated, true);
    assert.ok(folded.text.endsWith(PREVIEW_ELLIPSIS), 'the preview is marked as one');
    assert.notEqual(folded.text, message, 'the preview is NOT the message');
    // Copy is the message, not the preview — including whitespace, newlines and quotes.
    assert.equal(clipboardTextFor({ text: message }), message, 'byte for byte');
    assert.equal(clipboardTextFor({ text: message }).length, message.length);
    assert.notEqual(clipboardTextFor({ text: message }), folded.text, 'and never the preview');

    // The screen: the long press is on the OWN branch, the sheet needs verbs to show, Copy uses the
    // exact-text rule, and Edit is the composer (there is no message-edit RPC).
    const thread = codeOnly(read(join('src', 'thread', 'ThreadScreen.tsx')));
    const mineBranch = thread.slice(thread.indexOf("const mine = item.role === 'user';"), thread.indexOf('const liveReasoningOpen'));
    assert.match(mineBranch, /onLongPress=\{\(\) => setMessageMenu\(/, 'the long press is on the bubble');
    assert.ok(mineBranch.indexOf('mine ?') < mineBranch.indexOf('onLongPress'), 'and only under the OWN branch');
    assert.match(thread, /Clipboard\.setStringAsync\(clipboardTextFor\(target\)\)/, 'Copy is the exact text');
    assert.match(thread, /draftRef\.current = target\.text;[\s\S]{0,140}draftStore\.note\(sessionId, target\.text\)/, 'Edit puts the SAME text in the composer');
    // Nothing in the client can rewrite a stored message: there is no such call anywhere in the API
    // layer, which is why the verb is "in composer" and not "Edit".
    assert.ok(!/message\.edit/.test(read(join('src', 'api', 'backend.ts'))), 'the client sends no message-edit RPC');
    assert.match(thread, /visible=\{Boolean\(messageMenu\) && menuActions\.length > 0\}/, 'a sheet with no verbs never opens');
    // Reactions are absent on purpose — the desktop's are local and never sync.
    assert.ok(!/reaction|emoji/i.test(codeOnly(read(join('src', 'logic', 'messageActions.ts')))), 'no reaction verbs are invented');

    // Both languages, and the Edit label says where the text goes rather than "Edit".
    const en = stringsFor('en').thread.messageOptions;
    const pt = stringsFor('pt').thread.messageOptions;
    for (const key of ['title', 'hint', 'copy', 'copied', 'expand', 'collapse', 'edit', 'edited'] as const) {
      assert.ok(en[key].trim().length > 0, `${key} is filled in in English`);
      assert.ok(pt[key].trim().length > 0, `${key} is filled in in Portuguese`);
      assert.notEqual(en[key], pt[key], `${key} is translated`);
    }
    assert.match(en.edit, /composer/i, 'the label says the composer, not "Edit"');
    assert.match(pt.edit, /campo de escrita/i, 'and says it in Portuguese too');
    assert.equal(stringsFor('en').thread.aproposLinkLost.trim().length > 0, true);
    assert.equal(stringsFor('pt').thread.aproposLinkLost.trim().length > 0, true);
    assert.notEqual(stringsFor('en').thread.aproposLinkLost, stringsFor('pt').thread.aproposLinkLost);
    assert.notEqual(stringsFor('en').roster.menu.aproposLinkLost, stringsFor('pt').roster.menu.aproposLinkLost);
    // MUTATION: copy the preview into the clipboard call → the exact-text assertion goes red. Label
    // edit "Edit" in EN → the `/composer/i` assertion goes red. Drop `messageOptions` from either
    // table → typecheck fails first (the tables are typed), and copying EN into PT turns notEqual red.
  });
}

// ──────────────────────────── 0.23.0: Perso, the flat list ──
/**
 * Perso is the roster's feed re-projected: one stream instead of a profile per row. What can go
 * wrong is the ORDER, the BUCKETS and the PAGE — so those are the three things asserted, on rows
 * built here rather than on a device.
 */
function persoSession(over: Partial<FeedSession> & { id: string }): FeedSession {
  return { profile: 'default', source: 'desktop', ...over } as FeedSession;
}

test('perso: every profile in ONE stream, newest activity first', () => {
  const list = buildPerso({
    now: 1_700_000_000_000,
    sessions: [
      persoSession({ id: 'a', profile: 'work', last_active: 1_700_000_000 }),
      persoSession({ id: 'b', profile: 'default', last_active: 1_700_000_900 }),
      persoSession({ id: 'c', profile: 'bizzy', last_active: 1_700_000_500 }),
    ],
  });
  const ids = list.items.filter((item) => item.kind === 'row').map((item) => (item as { row: { id: string } }).row.id);
  assert.deepEqual(ids, ['b', 'c', 'a'], 'activity order must be global, not per profile');
  const profiles = list.items
    .filter((item) => item.kind === 'row')
    .map((item) => (item as { row: { profile: string } }).row.profile);
  assert.deepEqual(profiles, ['default', 'bizzy', 'work'], 'each row keeps the profile it came from');
});

test('perso: two rows on the same second keep a stable, total order', () => {
  const build = () =>
    buildPerso({
      now: 1_700_000_000_000,
      sessions: [
        persoSession({ id: 'zz', last_active: 1_700_000_700 }),
        persoSession({ id: 'aa', last_active: 1_700_000_700 }),
        persoSession({ id: 'mm', last_active: 1_700_000_700 }),
      ],
    });
  const first = build().items.map((item) => item.key);
  const second = build().items.map((item) => item.key);
  assert.deepEqual(first, second, 'the same input must draw the same order twice');
  const ids = build()
    .items.filter((item) => item.kind === 'row')
    .map((item) => (item as { row: { id: string } }).row.id);
  // The tiebreak is the id, ascending — so it cannot depend on the feed's array order.
  assert.deepEqual(ids, ['aa', 'mm', 'zz']);
});

test('perso: the buckets are unread → running → read, and waiting beats running', () => {
  const live = null;
  assert.equal(
    persoBucket(persoSession({ id: 'w', waiting: true, is_active: true }), live),
    'unread',
    'a pending question outranks a producing turn',
  );
  assert.equal(
    persoBucket(persoSession({ id: 'u', last_active: 1_700_000_100, last_read_at: 1_700_000_000 }), live),
    'unread',
  );
  assert.equal(persoBucket(persoSession({ id: 'r', is_active: true }), live), 'running');
  assert.equal(persoBucket(persoSession({ id: 'x' }), live), 'read');
  assert.equal(persoState(persoSession({ id: 'w', waiting: true }), live), 'needs-input');
  assert.equal(
    persoState(persoSession({ id: 'u', last_active: 1_700_000_100, last_read_at: 1_700_000_000 }), live),
    'unread',
  );
  // The live set is the app's own subscription: a request open in this session is amber at once.
  assert.equal(persoState(persoSession({ id: 'q' }), new Set(['q'])), 'needs-input');

  const list = buildPerso({
    now: 1_700_000_000_000,
    sessions: [
      persoSession({ id: 'old', last_active: 1_600_000_000 }),
      persoSession({ id: 'run', is_active: true, last_active: 1_700_000_900 }),
      persoSession({ id: 'wait', waiting: true, last_active: 1_600_000_500 }),
    ],
  });
  const order = list.items.map((item) =>
    item.kind === 'divider' ? `#${(item as { bucket: string }).bucket}` : (item as { row: { id: string } }).row.id,
  );
  assert.deepEqual(order, ['#unread', 'wait', '#running', 'run', '#read', 'old']);
  assert.deepEqual(list.counts, { unread: 1, running: 1, read: 1 });
});

test('perso: a divider appears only above rows, and its count is what it draws', () => {
  const list = buildPerso({
    now: 1_700_000_000_000,
    sessions: [persoSession({ id: 'a' }), persoSession({ id: 'b' })],
  });
  assert.equal(list.items[0].kind, 'divider');
  const divider = list.items[0] as { bucket: string; count: number };
  assert.equal(divider.bucket, 'read', 'an empty bucket must draw no divider at all');
  assert.equal(divider.count, 2);
  // Nothing is unread or running here, so neither divider may appear.
  assert.equal(list.items.filter((item) => item.kind === 'divider').length, 1);
});

test('perso: the page cuts AFTER the order, and Show more extends the same list', () => {
  const sessions = Array.from({ length: 7 }, (_value, index) =>
    persoSession({ id: `s${index}`, last_active: 1_700_000_000 + index }),
  );
  const firstPage = buildPerso({ now: 1_800_000_000_000, sessions, limit: 3 });
  assert.equal(firstPage.total, 7);
  assert.equal(firstPage.shown, 3);
  assert.ok(firstPage.shown < firstPage.total, 'hasMore is this comparison, not a separate counter');
  const drawn = firstPage.items
    .filter((item) => item.kind === 'row')
    .map((item) => (item as { row: { id: string } }).row.id);
  assert.deepEqual(drawn, ['s6', 's5', 's4'], 'the page is the TOP of the order');
  const grown = buildPerso({ now: 1_800_000_000_000, sessions, limit: 3 + PERSO_PAGE });
  assert.equal(grown.shown, 7);
  assert.ok(grown.shown === grown.total, 'everything shown must turn hasMore off');
  // The default page is the pane's own 50, not the roster's 200-row slice.
  assert.equal(PERSO_PAGE, 50);
});

test('perso: the same session twice is one row, and a tap goes to the LIVE continuation', () => {
  const list = buildPerso({
    now: 1_700_000_000_000,
    sessions: [
      persoSession({ id: 'dup', profile: 'work', last_active: 1_700_000_100 }),
      persoSession({ id: 'dup', profile: 'work', last_active: 1_700_000_100 }),
      persoSession({ id: 'branched', resolved_id: 'tip', last_active: 1_700_000_200 }),
    ],
  });
  assert.equal(list.total, 2, 'a duplicate is dropped by identity, not drawn twice');
  const row = list.items.find((item) => item.kind === 'row' && (item as { row: { id: string } }).row.id === 'branched');
  assert.ok(row && row.kind === 'row');
  assert.equal((row as { row: { openId: string } }).row.openId, 'tip', 'openId is resolved_id, never the ancestor');
  assert.equal((row as { row: { key: string } }).row.key, 'default\u0000branched', 'the key carries the profile');
});

test('perso: the screen is a renderer, the hook owns the wire, and neither guesses', () => {
  const screen = readFileSync(join(process.cwd(), 'app', 'perso.tsx'), 'utf8');
  const hook = readFileSync(join(process.cwd(), 'src', 'perso', 'usePerso.ts'), 'utf8');
  // The ONE request: the roster's batched sidebar, asked for every profile at once.
  assert.match(hook, /sidebar\('all'/, 'the feed must be the batched sidebar slice');
  // Job runs are not conversations — the pane's list is sessions a human resumes.
  assert.match(hook, /conversations\(slices\.recents/, 'cron/webhook runs must be filtered out of the list');
  // The screen draws rows and never decides their order.
  assert.ok(!/\.sort\(/.test(screen), 'ordering belongs in the model, not the renderer');
  // A tap opens the live continuation.
  assert.match(screen, /row\.openId/, 'the row must open openId, not id');
  // MUTATION: drop `conversations(...)` → the runs assertion goes red; reorder in the screen → the
  // `.sort(` assertion goes red; open `row.id` → the openId assertion goes red.
});

test('perso: the roster has a door to it, and the words exist in both languages', () => {
  const roster = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
  assert.match(roster, /router\.push\('\/perso'\)/, 'the list is unreachable without a door');
  assert.ok(stringsFor('en').perso.unread.trim().length > 0);
  assert.ok(stringsFor('pt').perso.unread.trim().length > 0);
  assert.notEqual(stringsFor('en').perso.unread, stringsFor('pt').perso.unread);
  assert.notEqual(stringsFor('en').perso.emptyBody, stringsFor('pt').perso.emptyBody);
  // MUTATION: copy the EN block into PT → the notEqual assertions go red; delete the glyph → the
  // router.push assertion goes red.
});

// ────────────── 0.26.1: the bars, the drawer, and a full-width conversation list ──
{
  const rosterSrc = readFileSync(join(process.cwd(), 'app', 'index.tsx'), 'utf8');
  const persoSrc = readFileSync(join(process.cwd(), 'app', 'perso.tsx'), 'utf8');
  const drawerSrc = readFileSync(join(process.cwd(), 'src', 'Drawer.tsx'), 'utf8');

  test('0.26.1 L1: no brand title and no hamburger on the roster; the drawer shell is one implementation', () => {
    // The TITLE is no longer DRAWN on either bar. The strings stay in the table, because deleting a
    // string is not the same as removing a line.
    assert.ok(!/styles\.headerTitle/.test(rosterSrc), 'the roster bar draws no brand title');
    assert.ok(!/styles\.headerTitle/.test(persoSrc), 'the Perso bar draws no brand title');
    assert.ok(!/t\.perso\.title/.test(persoSrc), 'and Perso does not render its own name either');
    // NO hamburger on the roster: its own rows are the profile list (Pedro, seeing 0.26.0 on the phone).
    assert.ok(!/name="menu"/.test(rosterSrc), 'the roster bar has no hamburger');
    assert.ok(!/setProfilesOpen/.test(rosterSrc), 'and no profiles-drawer state survives');
    // ONE shell, and it is a Modal so Android's back button CLOSES the drawer instead of popping a route.
    assert.match(drawerSrc, /<Modal[\s\S]{0,400}onRequestClose=\{props\.onClose\}/, 'back closes the drawer');
    assert.match(drawerSrc, /transparent[\s\S]{0,200}statusBarTranslucent[\s\S]{0,200}navigationBarTranslucent/,
      'and it covers both system bars, or Android letterboxes it between them');
  });

  test('0.26.1 L2: Perso carries the roster\'s controls and a view switch, never a back arrow', () => {
    // The hamburger is Perso's alone: it opens the RAIL (this view's profile control).
    assert.match(persoSrc, /onPress=\{\(\) => setRailOpen\(true\)\}[\s\S]{0,600}?name="menu"/,
      'the Perso hamburger opens the rail drawer');
    assert.match(persoSrc, /<Drawer[\s\S]{0,600}?<PersoRail/, 'and the drawer holds the rail');
    // NO back chevron: the view switch replaces it (Pedro: "it doesn't need a back button").
    assert.ok(!/chevron-back/.test(persoSrc), 'no back arrow on the Perso bar');
    // The SAME right-hand pair the roster draws, in the roster's order: switch, then settings.
    const switchAt = persoSrc.indexOf("albums-outline");
    const settingsAt = persoSrc.indexOf('settings-outline');
    assert.ok(switchAt > 0 && settingsAt > switchAt, 'the switch comes before settings, as on the roster');
    // Labelled by the view the press GOES TO, which is the desk's rule for the same button.
    assert.match(persoSrc, /accessibilityLabel=\{t\.perso\.openRoster\}/, 'the switch names its destination');
    assert.match(persoSrc, /router\.push\('\/settings'\)/, 'and settings is the roster\'s own door');
    // Every glyph on this bar inflates its target (hitSlop 10), or a thumb misses it — three of them,
    // and the subtitle deliberately has none: it is text on the bar, not a control.
    // SUPERSEDED IN PLACE (0.27.0): a FOURTH — Focus mode's Target — rides the same bar, same hitSlop.
    assert.equal(persoSrc.split('hitSlop={10}').length - 1, 4, 'hamburger, switch, focus and settings all inflate');
    // A disc press narrows the stream AND shuts the drawer.
    assert.match(persoSrc, /selectProfile\(profile\)[\s\S]{0,80}?setRailOpen\(false\)/, 'a disc press narrows and shuts the drawer');
  });

  test('0.26.1 L3: the conversation list is the full width of the screen', () => {
    // The rail used to be a COLUMN: a row wrapper holding it beside the list. That wrapper is gone,
    // the list is a direct child of the screen, and the only place the rail is drawn is the overlay.
    assert.ok(!/styles\.body/.test(persoSrc), 'no side-by-side body wrapper survives');
    assert.equal(persoSrc.split('<PersoRail').length - 1, 1, 'the rail is mounted exactly once');
    const railAt = persoSrc.indexOf('<PersoRail');
    const drawerAt = persoSrc.indexOf('<Drawer');
    assert.ok(drawerAt >= 0 && drawerAt < railAt, 'and that one mount is INSIDE the drawer');
    assert.ok(!/maxWidth/.test(persoSrc), 'the list keeps no width cap');
  });
}

// ───────────────────────────────────────────── 0.25.0: Perso's rail (the profile filter) ──
{
  test('perso: rail — All first, then the server order, then a profile only the feed knows', () => {
    const sessions = [
      persoSession({ id: 'a', profile: 'work' }),
      persoSession({ id: 'b', profile: 'ghost' }),
    ];
    const order = railOrder([{ name: 'default' }, { name: 'work' }, { name: 'bizzy' }], sessions);
    assert.deepEqual(order, ['default', 'work', 'bizzy', 'ghost'], 'server order first, feed-only last');
    const entries = railEntries({
      profiles: [{ name: 'default' }, { name: 'work' }, { name: 'bizzy' }],
      sessions,
      active: 'work',
      allLabel: 'All',
      labels: { work: 'Trabalho' },
    });
    assert.equal(entries[0].profile, null, 'All is the fixed head');
    assert.deepEqual(entries.map((entry) => entry.profile), [null, 'default', 'work', 'bizzy', 'ghost']);
    assert.equal(entries[0].active, false);
    assert.equal(entries[2].active, true, 'the selected disc says so');
    assert.equal(entries[2].label, 'Trabalho', 'the server label wins over the raw name');
    // MUTATION: drop the feed-only tail or sort the server order → the deepEqual goes red.
  });

  test('perso: rail — a disc lights with the rollup the roster would paint, and never for a running turn', () => {
    const states = (sessions: FeedSession[]) =>
      railEntries({ profiles: [{ name: 'default' }], sessions, allLabel: 'All' })[1].rollup;

    const quiet = states([persoSession({ id: 'q', profile: 'default' })]);
    assert.equal(quiet.state, 'idle');
    assert.equal(quiet.count, 0);

    // A watermark is REQUIRED for "unread": a null `last_read_at` means "never read", which
    // `src/logic/lights.ts` treats as quiet rather than inventing a light.
    const green = states([persoSession({ id: 'g', profile: 'default', last_read_at: 1_700_000_000, last_active: 1_700_000_900 })]);
    assert.equal(green.state, 'unread');

    // 0.43.0 — `last_read_at: 0` is the EXPLICIT mark-unread watermark on the server, so the quiet
    // "never tracked" fixture is null (a producing turn stays no light either way).
    const running = states([persoSession({ id: 'r', profile: 'default', is_active: true, last_read_at: null, last_active: 0 })]);
    assert.equal(running.state, 'idle', 'a producing turn is not a light on a profile');

    const amberWins = states([
      persoSession({ id: 'g2', profile: 'default', last_read_at: 1_700_000_000, last_active: 1_700_000_900 }),
      persoSession({ id: 'a2', profile: 'default', waiting: true }),
    ]);
    assert.equal(amberWins.state, 'needs-input', 'amber outranks emerald');
    assert.equal(amberWins.count, 2, 'the count is everything awaiting the user');
    // MUTATION: derive the disc's light locally instead of profileRollup → the running case turns
    // this red first, then the amber priority drifts from the roster's.
  });

  test('perso: rail — the filter narrows the stream, and an unknown name draws nothing rather than everything', () => {
    const sessions = [
      persoSession({ id: 'a', profile: 'work', last_active: 1_700_000_300 }),
      persoSession({ id: 'b', profile: 'default', last_active: 1_700_000_200 }),
    ];
    assert.equal(filterSessions(sessions, null).length, 2, 'All is the whole feed');
    assert.deepEqual(filterSessions(sessions, 'work').map((row) => row.id), ['a']);

    const narrowed = buildPerso({ sessions: filterSessions(sessions, 'work'), now: 1_700_000_000_000 });
    assert.equal(narrowed.total, 1, 'the list is built from the filtered feed');
    assert.equal(narrowed.items.filter((item) => item.kind === 'divider').length, 1);

    const missing = buildPerso({ sessions: filterSessions(sessions, 'deleted'), now: 1_700_000_000_000 });
    assert.equal(missing.total, 0, 'an unknown filter must not silently show the whole feed');
    // MUTATION: filter inside the renderer instead of before buildPerso → the divider count still
    // looks right, but `total` and "Show more" describe the wrong list.
  });

  test('perso: rail — a stored filter survives only while the rail can still draw it', () => {
    assert.equal(parseActive('work', ['default', 'work']), 'work');
    assert.equal(parseActive('deleted', ['default', 'work']), null, 'a gone profile falls back to All');
    assert.equal(parseActive('', ['work']), null);
    assert.equal(parseActive(null, ['work']), null);
    // MUTATION: trust the stored name → a deleted profile leaves an empty list with no disc pressed.
  });
}

// ─────────────────────────────────── 0.23.2 sections: one op, never a document ──
{
  const deskDoc = {
    sections: [
      { id: 'sec-desk-personal', name: 'Personal' },
      { id: 'sec-shared-mmapp', name: 'MMAPP' },
    ],
    members: { default: 'sec-desk-personal', max: 'sec-shared-mmapp' },
    collapsed: [],
    order: {},
    sort: {},
  };

  test("0.23.2 S1: a section write is ONE OP on the desk's document — an id this phone never saw survives", async () => {
    // The reported failure as a data shape: the desk holds Personal under an id the phone has never
    // seen (ids are client-minted, so the two surfaces never share one unless one created the other),
    // and MMAPP under an id both know. The old rule sent the PHONE's whole value, which dropped
    // Personal's section; `normalizeSections` then dropped its orphaned members and the section was
    // gone from the pane while MMAPP survived — "it lost my personal group and created another MMAPP".
    const puts: PutBody[] = [];
    let gets = 0;
    const remote = {
      get: async () => {
        gets += 1;
        return { keys: { 'sections-v1': { value: deskDoc, rev: 41 } } };
      },
      put: async (body: PutBody) => {
        puts.push(body);
        return { keys: {} };
      },
    };
    const done = await writeSectionsOp(remote as never, { kind: 'rename', id: 'sec-shared-mmapp', name: 'MMAPP Tech' });
    assert.equal(done.written, true, 'the phone reports what it did, it does not throw');
    assert.equal(gets, 1, 'the desk document was READ before any write');
    assert.equal(puts.length, 1, 'one PUT');
    const sent = puts[0].keys['sections-v1'];
    assert.equal(sent.rev, 42, 'the rev is the one that was read, plus one');
    assert.deepEqual(puts[0].tombstones, [], 'an op never tombstones the document');
    const value = sent.value as typeof deskDoc;
    assert.deepEqual(
      value.sections.map((section) => section.id),
      ['sec-desk-personal', 'sec-shared-mmapp'],
      'the section only the desk knew is still there — this is the exact loss',
    );
    assert.equal(value.sections[0].name, 'Personal', 'and its name is untouched');
    assert.equal(value.sections[1].name, 'MMAPP Tech', 'the op did land on the id it named');
    assert.equal(value.members.default, 'sec-desk-personal', 'every filing survives');

    // MUTATION: make `writeSectionsOp` PUT the phone's model instead of applying the op → the id list
    // assertion reads ['sec-shared-mmapp'] and goes red (the shipped bug, exactly).
  });

  test('0.23.2 S2: the writer refuses a document it cannot read, and an op that changes nothing spends no rev', async () => {
    const base = { sections: [{ id: 'a', name: 'A' }], members: { cora: 'a' }, collapsed: [], order: {}, sort: {} };
    // pure op rules first — they are what the merge rides on
    assert.equal(applySectionsOp(base, { kind: 'create', section: { id: 'b', name: 'B' } }).sections.length, 2);
    assert.deepEqual(
      applySectionsOp(base, { kind: 'create', section: { id: 'a', name: 'A renamed' } }),
      base,
      'a retried create cannot mint a duplicate or rename the existing one',
    );
    assert.deepEqual(applySectionsOp(base, { kind: 'remove', id: 'a' }).members, {}, 'removing a section unfiles exactly its members');
    assert.deepEqual(applySectionsOp(base, { kind: 'assign', profiles: ['max'], sectionId: 'a' }).members, { cora: 'a', max: 'a' });

    // every unreadable document writes NOTHING (the positive control is S1, above)
    for (const blind of [
      { name: 'the GET throws', remote: { get: async () => { throw new Error('offline'); }, put: async () => { throw new Error('must not be called'); } } },
      { name: 'the view enumerates no keys', remote: { get: async () => ({}), put: async () => { throw new Error('must not be called'); } } },
      { name: 'the slot has no value', remote: { get: async () => ({ keys: { 'sections-v1': { rev: 3 } } }), put: async () => { throw new Error('must not be called'); } } },
      { name: 'the value is not an object', remote: { get: async () => ({ keys: { 'sections-v1': { value: 'nonsense', rev: 3 } } }), put: async () => { throw new Error('must not be called'); } } },
    ]) {
      const result = await writeSectionsOp(blind.remote as never, { kind: 'toggle', id: 'a' });
      assert.equal(result.written, false, `${blind.name}: reported, not thrown`);
      assert.equal((result as { reason: string }).reason, 'unreadable', blind.name);
    }

    // a create for an id the document already has: no PUT, and the answer still says what the doc is
    const puts: PutBody[] = [];
    const noop = await writeSectionsOp(
      { get: async () => ({ keys: { 'sections-v1': { value: base, rev: 5 } } }), put: async (body: PutBody) => { puts.push(body); return { keys: {} }; } } as never,
      { kind: 'create', section: { id: 'a', name: 'A' } },
    );
    assert.equal(noop.written, true);
    assert.equal(puts.length, 0, 'nothing changed, so no rev was spent');

    // …and the key can never leave this surface as a whole document again
    assert.equal(ENTRY_WISE_KEYS.has('sections-v1' as never), true, 'sections-v1 is entry-wise');
    assert.equal(DOCUMENT_KEYS.includes('sections-v1' as never), false, 'so it is not a document key');
    assert.equal(buildPut({ ...EMPTY_META, dirty: { 'sections-v1': base } } as never), null, 'a dirty sections value never reaches the wire as a document');
    // MUTATION: drop ENTRY_WISE_KEYS from buildPut's guard → the last assertion goes red; move
    // sections-v1 back to a plain SYNC_KEY → the DOCUMENT_KEYS assertion goes red.
  });
}



// ─────────────────────────────────────────────── 0.24.0: native sign-in ──
{
  const AUTH_BASE = 'http://127.0.0.1:9119';
  const OLD_TOKEN = 'access-old';
  const NEW_TOKEN = 'access-new';
  const NEW_REFRESH = 'refresh-new';

  type FetchCall = { url: string; init: RequestInit };

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function makeFetch(handler: (call: FetchCall) => Promise<Response> | Response): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) =>
      handler({ url: String(input), init: init ?? {} })) as typeof fetch;
  }

  function headerOf(init: RequestInit, name: string): string {
    const headers = (init.headers ?? {}) as Record<string, string>;
    return headers[name] ?? headers[name.toLowerCase()] ?? '';
  }

  function pathOf(url: string): string {
    return new URL(url).pathname;
  }

  function authTail(overrides: Partial<SessionTail> = {}): SessionTail {
    return {
      refresh: 'refresh-old',
      expiresAt: Date.now() + 6 * 60 * 60 * 1000,
      provider: 'basic',
      userId: 'personae-mobile:dev_test',
      ...overrides,
    };
  }

  async function prepareAuthStore(): Promise<void> {
    __resetStoreProbe();
    __resetRefreshFlight();
    await saveSettings({ ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: OLD_TOKEN });
    await saveSessionTail(authTail());
  }

  test('auth: pkce — the RFC 7636 Appendix B S256 vector', async () => {
    assert.equal(
      await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
    // MUTATION: hash the challenge, add padding, or swap '-'/'_' for '+'/'/' → this vector goes red.
  });

  test('auth: pkce — the verifier is 64 characters from the RFC alphabet', () => {
    for (let i = 0; i < 8; i += 1) {
      const verifier = makeVerifier();
      assert.equal(verifier.length, 64);
      assert.match(verifier, /^[A-Za-z0-9\-._~]{64}$/);
    }
    assert.equal(loginUrlState().length, 64, 'the state uses the same URL-safe generator');
  });

  test('auth: pkce — authorizeUrl is the measured route, with redirect_uri and state encoded', () => {
    const url = authorizeUrl('http://127.0.0.1:9119/', {
      challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      state: 'a b&c',
      redirectUri: 'http://127.0.0.1:43210/callback',
      provider: 'basic',
    });
    assert.equal(
      url,
      'http://127.0.0.1:9119/auth/native/authorize?code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fcallback&state=a%20b%26c&provider=basic',
    );
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/auth/native/authorize');
    assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(parsed.searchParams.get('state'), 'a b&c');
    const withoutProvider = authorizeUrl('http://127.0.0.1:9119', {
      challenge: 'x',
      state: 's',
      redirectUri: 'http://127.0.0.1:1/callback',
    });
    assert.equal(withoutProvider.includes('provider='), false);
  });

  test('auth: session — a tail round-trips, and a corrupt blob is null rather than a throw', async () => {
    __resetStoreProbe();
    __resetRefreshFlight();
    const tail = authTail();
    await saveSessionTail(tail);
    assert.deepEqual(await loadSessionTail(), tail);
    await clearSessionTail();
    assert.equal(await loadSessionTail(), null);

    await storeSet(SESSION_STORE_KEY, '{"refresh":');
    assert.equal(await loadSessionTail(), null, 'corrupt JSON');
    await storeSet(SESSION_STORE_KEY, '{"expiresAt":1}');
    assert.equal(await loadSessionTail(), null, 'no refresh token');
    await storeSet(SESSION_STORE_KEY, '{"refresh":"r","expiresAt":"soon"}');
    assert.equal(await loadSessionTail(), null, 'expiresAt must be a number');
  });

  test('auth: session — needsRefresh is strict at the 120 s boundary', () => {
    const tail = authTail({ expiresAt: 1_000_000 });
    assert.equal(needsRefresh(tail, 880_001), true, '119 999 ms left → refresh now');
    assert.equal(needsRefresh(tail, 880_000), false, 'exactly 120 000 ms left → still valid');
    assert.equal(needsRefresh(tail, 880_002), true);
  });

  test('auth: session — two concurrent refreshes share exactly one POST', async () => {
    await prepareAuthStore();
    const calls: FetchCall[] = [];
    const fetchImpl = makeFetch(async (call) => {
      calls.push(call);
      await new Promise((resolve) => setTimeout(resolve, 15));
      return jsonResponse(200, {
        access_token: NEW_TOKEN,
        refresh_token: NEW_REFRESH,
        token_type: 'Bearer',
        expires_at: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        provider: 'basic',
        user_id: 'personae-mobile:dev_test',
      });
    });
    const [first, second] = await Promise.all([refreshOnce(fetchImpl), refreshOnce(fetchImpl)]);
    assert.equal(calls.length, 1, 'the rotating refresh token is spent ONCE');
    assert.equal(pathOf(calls[0].url), '/auth/native/refresh');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      refresh_token: 'refresh-old',
      provider: 'basic',
    });
    assert.equal(first?.accessToken, NEW_TOKEN);
    assert.equal(second?.accessToken, NEW_TOKEN);
    assert.deepEqual(first?.tail, second?.tail);
    assert.equal((await loadSessionTail())?.refresh, NEW_REFRESH, 'the rotated tail is stored');
    // MUTATION: drop the in-flight promise → calls.length becomes 2, and a real gateway rotates the
    // token twice (one caller then holds a spent refresh token).
  });

  test('auth: session — a 401 refresh clears the tail; a 503 keeps it', async () => {
    await prepareAuthStore();
    const expired = makeFetch(() =>
      jsonResponse(401, { error: 'session_expired', reason: 'invalid_or_expired_session' }),
    );
    assert.equal(await refreshOnce(expired), null);
    assert.equal(await loadSessionTail(), null, '401 means re-login, so the tail is gone');

    await prepareAuthStore();
    const before = await loadSessionTail();
    const busy = makeFetch(() => jsonResponse(503, { error: 'provider_unreachable' }));
    await expectApiError(
      () => refreshOnce(busy),
      (error) => {
        assert.equal(error.status, 503);
        assert.equal(error.kind, 'http');
      },
    );
    assert.deepEqual(await loadSessionTail(), before, 'a temporary outage never signs the phone out');
    // MUTATION: clear the tail on every !ok → the last assertion goes red.
  });

  test('auth: exchange — a 200 returns the access token and the session tail', async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = makeFetch((call) => {
      calls.push(call);
      return jsonResponse(200, {
        access_token: NEW_TOKEN,
        refresh_token: 'exchange-refresh',
        token_type: 'Bearer',
        expires_at: 1_800_000_000,
        provider: 'basic',
        user_id: 'personae-mobile:dev_exchange',
      });
    });
    const result = await exchangeCode({
      baseUrl: AUTH_BASE,
      code: 'gateway-code',
      verifier: 'the-verifier',
      fetchImpl,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${AUTH_BASE}/auth/native/token`);
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      code: 'gateway-code',
      code_verifier: 'the-verifier',
    });
    assert.equal(result.accessToken, NEW_TOKEN);
    assert.equal(result.tail.refresh, 'exchange-refresh');
    assert.equal(result.tail.provider, 'basic');
    assert.equal(result.tail.userId, 'personae-mobile:dev_exchange');
    assert.equal(result.tail.expiresAt, 1_800_000_000_000, 'seconds are converted to milliseconds');
  });

  test('auth: exchange — a 400 is typed invalid_code; a thrown fetch is network', async () => {
    const refused = makeFetch(() => jsonResponse(400, { detail: 'invalid or expired code' }));
    await expectApiError(
      () => exchangeCode({ baseUrl: AUTH_BASE, code: 'used', verifier: 'v', fetchImpl: refused }),
      (error) => {
        assert.equal(error.kind, 'invalid_code');
        assert.equal(error.status, 400);
        assert.equal(error.code, 'invalid_code');
      },
    );
    const offline = makeFetch(() => {
      throw new Error('socket closed');
    });
    await expectApiError(
      () => exchangeCode({ baseUrl: AUTH_BASE, code: 'c', verifier: 'v', fetchImpl: offline }),
      (error) => {
        assert.equal(error.kind, 'network');
        assert.match(error.message, /socket closed/);
      },
    );
  });

  test('auth: exchange — a refresh token can never appear in a log line', () => {
    const refresh = 'rotating-refresh-token-0123456789';
    const verifier = 'verifier-0123456789';
    const log = createLog();
    log.info('auth', `refresh_token=${refresh}`);
    log.info('auth', `{"refresh_token":"${refresh}","access_token":"access-0123456789"}`);
    log.info('auth', `code=one-time-code code_verifier=${verifier}`);
    for (const entry of log.entries) {
      assert.equal(entry.message.includes(refresh), false, entry.message);
      assert.equal(entry.message.includes(verifier), false, entry.message);
      assert.ok(entry.message.includes('[REDACTED]'), entry.message);
    }
    assert.equal(redact('?code=one-time-code').includes('one-time-code'), false);
  });

  // ── the request path: one refresh, one replay, never a loop ──
  test('auth: retry — a session 401 refreshes once, replays once, and stores the new access token', async () => {
    await prepareAuthStore();
    const calls: FetchCall[] = [];
    const fetchImpl = makeFetch((call) => {
      calls.push(call);
      const path = pathOf(call.url);
      if (path === '/auth/native/refresh') {
        return jsonResponse(200, {
          access_token: NEW_TOKEN,
          refresh_token: NEW_REFRESH,
          expires_at: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
          provider: 'basic',
          user_id: 'personae-mobile:dev_test',
        });
      }
      if (path === '/api/sessions') {
        return headerOf(call.init, 'Authorization') === `Bearer ${OLD_TOKEN}`
          ? jsonResponse(401, { error: 'session_expired', reason: 'invalid_or_expired_session' })
          : jsonResponse(200, { object: 'list', data: [] });
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const api = createApi(
      { ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: OLD_TOKEN },
      { transport: nodeTransport, fetchImpl },
    );
    const page = await api.listSessions();
    assert.deepEqual(page.data, []);
    assert.equal(calls.length, 3, 'one request + one refresh + one replay');
    assert.equal(calls.filter((call) => pathOf(call.url) === '/auth/native/refresh').length, 1);
    assert.equal(headerOf(calls[2].init, 'Authorization'), `Bearer ${NEW_TOKEN}`);
    assert.equal((await loadSettings()).apiKey, NEW_TOKEN, 'the replay token is persisted');
  });

  test('auth: retry — 401 → refresh → 401 is exactly two calls plus one refresh, then signed-out', async () => {
    await prepareAuthStore();
    let apiCalls = 0;
    let refreshCalls = 0;
    const fetchImpl = makeFetch((call) => {
      const path = pathOf(call.url);
      if (path === '/auth/native/refresh') {
        refreshCalls += 1;
        return jsonResponse(200, {
          access_token: NEW_TOKEN,
          refresh_token: NEW_REFRESH,
          expires_at: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
          provider: 'basic',
          user_id: 'personae-mobile:dev_test',
        });
      }
      if (path === '/api/profiles') {
        apiCalls += 1;
        // A bare 401 (no body) from /api/* is the other shape the gate sends before a provider runs.
        return apiCalls === 1
          ? new Response('', { status: 401 })
          : jsonResponse(401, { error: 'session_expired', reason: 'invalid_or_expired_session' });
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const client = createDashboardClient(
      { ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: OLD_TOKEN },
      { fetchImpl },
    );
    await expectApiError(
      () => client.profiles(),
      (error) => {
        assert.equal(error.kind, 'signed-out');
        assert.equal(error.status, 401);
      },
    );
    assert.equal(apiCalls, 2, 'the replay is the last attempt');
    assert.equal(refreshCalls, 1, 'a second 401 never starts another refresh');
    assert.equal((await loadSettings()).apiKey, '');
    assert.equal(await loadSessionTail(), null);
    // MUTATION: retry on the replay 401 too → apiCalls keeps growing and this assertion is red.
  });

  test('auth: retry — a refresh 401 signs out without replaying the API call', async () => {
    await prepareAuthStore();
    let apiCalls = 0;
    let refreshCalls = 0;
    const fetchImpl = makeFetch((call) => {
      const path = pathOf(call.url);
      if (path === '/auth/native/refresh') {
        refreshCalls += 1;
        return jsonResponse(401, { error: 'session_expired' });
      }
      if (path === '/api/profiles') {
        apiCalls += 1;
        return jsonResponse(401, { error: 'session_expired' });
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const client = createDashboardClient(
      { ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: OLD_TOKEN },
      { fetchImpl },
    );
    await expectApiError(
      () => client.profiles(),
      (error) => {
        assert.equal(error.kind, 'signed-out');
        assert.match(error.message, /sessão expirou|session expired/i);
      },
    );
    assert.equal(apiCalls, 1);
    assert.equal(refreshCalls, 1);
    assert.equal((await loadSettings()).apiKey, '');
    assert.equal(await loadSessionTail(), null);
  });

  test('auth: retry — concurrent 401s produce exactly one refresh', async () => {
    await prepareAuthStore();
    let apiCalls = 0;
    let refreshCalls = 0;
    const fetchImpl = makeFetch(async (call) => {
      const path = pathOf(call.url);
      if (path === '/auth/native/refresh') {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return jsonResponse(200, {
          access_token: NEW_TOKEN,
          refresh_token: NEW_REFRESH,
          expires_at: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
          provider: 'basic',
          user_id: 'personae-mobile:dev_test',
        });
      }
      if (path === '/api/profiles') {
        apiCalls += 1;
        return headerOf(call.init, 'Authorization') === `Bearer ${OLD_TOKEN}`
          ? jsonResponse(401, { reason: 'invalid_or_expired_session' })
          : jsonResponse(200, { profiles: [{ name: 'cora' }] });
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const client = createDashboardClient(
      { ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: OLD_TOKEN },
      { fetchImpl },
    );
    const [first, second] = await Promise.all([client.profiles(), client.profiles()]);
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(refreshCalls, 1, 'single-flight: one POST for both lapsed requests');
    assert.equal(apiCalls, 4, 'two originals + two replays, and no more');
    // MUTATION: call refreshOnce per request without the shared promise → refreshCalls becomes 2.
  });

  test('auth: retry — a refused typed key with no session tail is a wrong key, never a sign-out', async () => {
    __resetStoreProbe();
    __resetRefreshFlight();
    const TYPED_KEY = 'typed-static-key';
    await saveSettings({ ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: TYPED_KEY });
    await clearSessionTail();
    let refreshCalls = 0;
    const fetchImpl = makeFetch((call) => {
      if (pathOf(call.url) === '/auth/native/refresh') {
        refreshCalls += 1;
        return jsonResponse(200, {});
      }
      // The legacy `:9222` surface refuses a bad static key with a bare 401, exactly like the gate.
      return new Response('', { status: 401 });
    });
    const api = createApi(
      { ...DEFAULT_SETTINGS, baseUrl: AUTH_BASE, apiKey: TYPED_KEY },
      { transport: nodeTransport, fetchImpl },
    );
    await expectApiError(
      () => api.listSessions(),
      (error) => {
        assert.equal(error.kind, 'http');
        assert.equal(error.status, 401);
      },
    );
    assert.equal(refreshCalls, 0, 'no session tail, so no refresh is even attempted');
    assert.equal((await loadSettings()).apiKey, TYPED_KEY, 'the typed key is never wiped');
    // MUTATION: drop the `loadSessionTail()` guard in createApi().json → the key is cleared and the
    // error becomes signed-out instead of the server's 401.
  });
}


// ─────────────────────────────────────────── 0.27.0 F1: Focus mode (the Target list) ──
{
  const NOW = 1_700_000_000_000;
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  test('focus: normalizeFocusEntries drops junk, dedupes and defaults dueAt to addedAt + 3 days', () => {
    const list = normalizeFocusEntries([
      { profile: 'work', sessionId: 's1', addedAt: NOW },
      { profile: 'work', sessionId: 's1', addedAt: NOW },
      { profile: '', sessionId: 's2', addedAt: NOW },
      { profile: 'work', sessionId: '', addedAt: NOW },
      { profile: 'work', sessionId: 's3', addedAt: 0 },
      null,
      'junk',
      { profile: 'home', sessionId: 's4', addedAt: NOW + 5, dueAt: NOW + 999 },
    ]);
    assert.deepEqual(
      list.map((e) => [e.profile, e.sessionId]),
      [
        ['work', 's1'],
        ['home', 's4'],
      ],
    );
    assert.equal(list[0].dueAt, NOW + FOCUS_TTL_MS, 'missing dueAt defaults to three days');
    assert.equal(list[1].dueAt, NOW + 999, 'an existing dueAt is kept');
    assert.deepEqual(normalizeFocusEntries('nope'), [], 'anything that is not an array is not a list');
  });

  test('focus: toggle adds a missing target with a 3-day clock and removes it again', () => {
    const target = { profile: 'work', ids: ['s1', 'old-root'] };
    const added = toggleFocusEntries([], [target], NOW);
    assert.equal(added.length, 1);
    assert.deepEqual(added[0], { profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS });
    const viaLineage = { profile: 'work', ids: ['old-root', 's1'] };
    assert.equal(
      focusEntryFor(added, 'work', { id: 'tip', identities: ['tip', 's1'] })?.sessionId,
      's1',
      'claim through the row\'s lineage set even after compaction minted a new tip',
    );
    assert.equal(focusEntryFor(added, 'work', { id: 'old-root' }), null, 'an unrelated id does not claim it');
    assert.equal(focusEntryFor(added, 'home', { id: 's1' }), null, 'another profile never claims it');
    const removed = toggleFocusEntries(added, [viaLineage], NOW + 10);
    assert.deepEqual(removed, [], 'all targets focused -> remove them all');
    const second = toggleFocusEntries(added, [{ profile: 'home', ids: ['s2'] }], NOW + 20);
    assert.equal(second.length, 2);
    assert.equal(second[1].sessionId, 's2');
    assert.equal(toggleFocusEntries(added, [{ profile: '', ids: ['x'] }], NOW).length, 1, 'an empty target is a no-op');
  });

  test('focus: pending count, days and Keep 5 more days move the SAME entry', () => {
    const entries = [{ profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS }];
    assert.equal(focusPendingCount(entries, NOW), 0, 'not due yet');
    assert.equal(focusPendingCount(entries, NOW + FOCUS_TTL_MS), 1, 'due exactly at dueAt');
    assert.equal(focusDays(entries[0], NOW + 4 * 86_400_000), 4, 'whole days since it entered focus');
    assert.equal(focusDays(entries[0], NOW + 1), 1, 'at least one day');
    const kept = keepFocusEntry(entries, entries[0], NOW + 10 * 86_400_000);
    assert.deepEqual(kept[0], {
      profile: 'work',
      sessionId: 's1',
      addedAt: NOW,
      dueAt: NOW + 10 * 86_400_000 + FOCUS_SNOOZE_MS,
    }, 'Keep 5 more days resets dueAt from the click, same entry');
    assert.equal(focusPendingCount(kept, NOW + 10 * 86_400_000), 0, 'and the ask goes quiet');
    assert.deepEqual(removeFocusEntry(kept, { profile: 'work', sessionId: 's1' }), []);
  });

  test('focus: deleting a session prunes every entry stored under any of its ids', () => {
    const entries = [
      { profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'work', sessionId: 'old-root', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'work', sessionId: 's2', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'home', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
    ];
    const left = pruneFocusEntries(entries, 'work', ['s1', 'old-root']);
    assert.deepEqual(left.map((e) => `${e.profile}:${e.sessionId}`), ['work:s2', 'home:s1']);
  });

  test('focus: the focus list is the feed rows in focus, flat, most recent activity first', () => {
    const entries = [
      { profile: 'work', sessionId: 'a', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'home', sessionId: 'b', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'work', sessionId: 'retired', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      { profile: 'work', sessionId: 'missing', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
    ];
    const sessions = [
      { id: 'a', profile: 'work', last_active: 1_700_000_010 },
      { id: 'b', profile: 'home', last_active: 1_700_000_050 },
      { id: 'tip', profile: 'work', last_active: 1_700_000_020, _lineage_ids: ['tip', 'retired'] },
      { id: 'c', profile: 'work', last_active: 1_700_000_030 },
    ];
    const rows = focusListRows(entries, sessions);
    assert.deepEqual(rows.map((r) => `${r.profile}:${r.session.id}`), ['home:b', 'work:tip', 'work:a']);
    assert.equal(rows[1].entry.sessionId, 'retired', 'the lineage row carries its own entry');
  });

  test('focus: the menu offers the toggle, the bars have the Target, and delete prunes the list', () => {
    const menu = sessionMenuEntries({ title: 'S', colour: null });
    assert.ok(leafKeys(menu).includes('toggle-focus'), 'the session menu offers the focus verb');
    const focusedMenu = sessionMenuEntries({ title: 'S', colour: null, focused: true });
    const leaf = (entries: typeof menu): string | undefined => {
      for (const e of entries) {
        if (e.children?.length) {
          const hit = leaf(e.children);
          if (hit) return hit;
        } else if (e.key === 'toggle-focus') return e.label;
      }
      return undefined;
    };
    assert.equal(leaf(menu), 'focusAdd', 'not focused -> Add');
    assert.equal(leaf(focusedMenu), 'focusRemove', 'focused -> Remove');

    const roster = read(join('app', 'index.tsx'));
    assert.match(roster, /router\.push\('\/focus'\)/, 'the roster bar has a door to /focus');
    assert.match(roster, /case 'toggle-focus'/, 'the roster handles the focus verb');
    assert.match(roster, /focus\.toggle\(\{ profile: target\.profile, ids/, 'the toggle carries the lineage ids');
    assert.match(roster, /focusEntryFor\(focus\.entries/, 'the menu tick/verb reads focus membership');
    assert.match(roster, /case 'focusAdd':[\s\S]{0,120}case 'focusRemove':/, 'both labels resolve');

    const perso = read(join('app', 'perso.tsx'));
    assert.match(perso, /router\.push\('\/focus'\)/, 'Perso carries the Target too');
    const layout = read(join('app', '_layout.tsx'));
    assert.match(layout, /Stack\.Screen name="focus"/, 'the /focus route is registered');

    const hook = read(join('src', 'focus', 'useFocus.ts'));
    // 0.28.0 — the list is a shared document now: the store READS the legacy array key for
    // migration and writes ONLY the synced document key (`personae.focus.v1`).
    const storeSrc = read(join('src', 'focus', 'store.ts'));
    assert.match(storeSrc, /loadLegacy: \(\) => storeGet\(FOCUS_STORE_KEY\)/, 'the legacy array is read once for migration');
    assert.match(storeSrc, /saveDoc: \(value\) => storeSet\(FOCUS_DOC_STORE_KEY/, 'and only the synced document is written');
    assert.equal(storeSrc.includes('storeSet(FOCUS_STORE_KEY'), false, 'the legacy key is NEVER written again');
    assert.equal(
      storeSrc.includes('storeDelete(FOCUS_STORE_KEY') || storeSrc.includes('deleteItemAsync(FOCUS_STORE_KEY'),
      false,
      'and the legacy data is never deleted',
    );
    assert.match(hook, /focusStore/, 'the hook reads the shared focus store');
    const rosterHook = read(join('src', 'roster', 'useRoster.ts'));
    assert.match(rosterHook, /pruneFocus\(profile, \[\.\.\.ids\]\)/, 'deleting a conversation prunes its focus entries');
    assert.match(rosterHook, /focusStore\.adopt\(value\)/, 'a remote focus payload is adopted by the store');
    assert.match(rosterHook, /focusStore\.ready\(\)/, 'the store is hydrated in the prefs gate, before the sync starts');
    assert.match(rosterHook, /focusStore\.setPusher/, 'a local focus change is pushed through the entry-wise writer');
    assert.match(read(join('src', 'sync', 'uiSync.ts')), /export async function writeFocusOp/, 'the writer reads the desk document first');

    const screen = read(join('app', 'focus.tsx'));
    assert.match(screen, /focusListRows\(focus\.entries, persoList\.sessions\)/, 'the screen filters the same feed');
    assert.match(screen, /t\.focus\.keep/, 'the expiry ask offers Keep 5 more days');
    assert.match(screen, /focusDays\(item\.entry, now\)/, 'and counts the days from the entry');

    assert.equal(FOCUS_STORE_KEY, 'personae-focus-v1');
    assert.equal(FOCUS_DOC_STORE_KEY, 'personae.focus.v1');
    assert.equal(FOCUS_SYNC_KEY, 'focus-v1');
    assert.ok(stringsFor('en').focus.add.length > 0 && stringsFor('pt').focus.add.length > 0);
    assert.notEqual(stringsFor('en').focus.expiredAsk(3), stringsFor('pt').focus.expiredAsk(3));
  });
}

// ────────────────────────────── 0.28.0: Focus sync (`focus-v1`, entry-wise) ──
{
  const NOW = 1_700_000_000_000;

  test('0.28.0: the legacy focus array migrates into the shared entry map — legacy key never written', async () => {
    const writes: Record<string, string> = {};
    const store = createFocusStore({
      loadDoc: async () => null,
      loadLegacy: async () =>
        JSON.stringify([
          { profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
          { profile: 'work', sessionId: 's1', addedAt: NOW },
          { profile: 'home', sessionId: 's2', addedAt: NOW },
          { profile: '', sessionId: 'junk', addedAt: NOW },
        ]),
      saveDoc: async (value) => {
        writes[FOCUS_DOC_STORE_KEY] = value;
      },
    });
    await store.ready();
    const doc = store.snapshot();
    assert.deepEqual(Object.keys(doc), ['home:s2', 'work:s1'], 'the document is the server entry map, keyed profile:sessionId');
    assert.deepEqual(doc['work:s1'], {
      profile: 'work',
      sessionId: 's1',
      addedAt: NOW,
      dueAt: NOW + FOCUS_TTL_MS,
    }, 'a missing dueAt is defaulted exactly as the array API did');
    assert.deepEqual(doc['home:s2'], {
      profile: 'home',
      sessionId: 's2',
      addedAt: NOW,
      dueAt: NOW + FOCUS_TTL_MS,
    });
    assert.equal(FOCUS_STORE_KEY in writes, false, 'the legacy key is never written again');
    assert.equal(FOCUS_DOC_STORE_KEY in writes, true, 'the synced document is persisted');
    assert.deepEqual(
      store.entries().map((e) => `${e.profile}:${e.sessionId}`),
      ['home:s2', 'work:s1'],
      'the array the UI reads is unchanged',
    );

    // The migration queues ONE merge op for the shared document (never a whole-document seed).
    const ops: FocusOp[] = [];
    store.setPusher(async (op) => {
      ops.push(op);
      return true;
    });
    await store.flushPending();
    assert.equal(ops.length, 1, 'one seed op');
    assert.equal(ops[0].kind, 'merge', 'a merge — entries the desk already has are carried through');

    // A NON-EMPTY synced document is never re-seeded from the legacy array.
    const second = createFocusStore({
      loadDoc: async () => writes[FOCUS_DOC_STORE_KEY],
      loadLegacy: async () => JSON.stringify([{ profile: 'other', sessionId: 'x', addedAt: NOW }]),
      saveDoc: async () => undefined,
    });
    await second.ready();
    assert.equal('other:x' in second.snapshot(), false, 'the legacy array cannot overwrite an existing shared list');
    assert.deepEqual(second.entries().map((e) => `${e.profile}:${e.sessionId}`), ['home:s2', 'work:s1']);

    // MUTATION: seed from legacy unconditionally → the `other:x` assertion goes red; write the legacy
    // key in the store → `FOCUS_STORE_KEY in writes` goes red; make the store write an array → the
    // `Object.keys(doc)` assertion goes red.
  });

  test('0.28.0: removing a focus entry is a tombstone, and only changed entries travel', async () => {
    const deskDoc: FocusDoc = {
      'work:s1': { profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
      'work:s2': { profile: 'work', sessionId: 's2', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
    };
    const puts: PutBody[] = [];
    const remote = {
      get: async () => ({ keys: { 'focus-v1': { value: deskDoc, rev: 7 } } }),
      put: async (body: PutBody) => {
        puts.push(body);
        return { keys: {} };
      },
    };
    const removed = await writeFocusOp(remote as never, { kind: 'remove', profile: 'work', sessionId: 's2' });
    assert.equal(removed.written, true);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0].tombstones, [{ key: 'focus-v1', entry: 'work:s2', rev: 8 }], 'the removal is an entry tombstone');
    assert.deepEqual(puts[0].keys, {}, 'no whole document is sent — nothing else can be wiped');
    assert.deepEqual(
      Object.keys((removed as { document: FocusDoc }).document),
      ['work:s1'],
      "the desk's other entry survives in the merged document",
    );

    // Adding on the phone sends ONLY the added entry, merged into the desk's document.
    puts.length = 0;
    const added = await writeFocusOp(remote as never, {
      kind: 'toggle',
      targets: [{ profile: 'home', ids: ['s3'] }],
      now: NOW,
    });
    assert.equal(added.written, true);
    assert.deepEqual(Object.keys(puts[0].keys['focus-v1'].value), ['home:s3'], 'only the one entry this op added');
    assert.equal(puts[0].keys['focus-v1'].rev, 8, 'rev is the server rev read + 1');
    assert.deepEqual(puts[0].tombstones, []);
    const merged = (added as { document: FocusDoc }).document;
    assert.equal(merged['work:s1'] !== undefined, true, "the desk's entry is carried through untouched");
    assert.equal(merged['home:s3'] !== undefined, true, 'and the phone\'s entry is in the document');

    // The key can never leave this surface as a whole document.
    assert.equal(SYNC_KEY_LIST.includes('focus-v1'), true, 'focus-v1 is a synced key');
    assert.equal(ENTRY_WISE_KEYS.has('focus-v1'), true, 'held entry-wise, like sections-v1');
    assert.equal(DOCUMENT_KEYS.includes('focus-v1' as never), false, 'so it is not a document key');
    assert.equal(
      buildPut({ ...EMPTY_META, dirty: { 'focus-v1': deskDoc } } as never),
      null,
      'a dirty focus value never reaches the wire as a whole document',
    );

    // MUTATION: drop `focus-v1` from ENTRY_WISE_KEYS → the last two assertions go red; return a
    // whole-document PUT from writeFocusOp → `puts[0].keys` is the full map, not `{}`.
  });

  test('0.28.0: a remote focus payload updates the array the UI reads, and a local change pushes', async () => {
    const store = createFocusStore({
      loadDoc: async () => null,
      loadLegacy: async () => null,
      saveDoc: async () => undefined,
    });
    await store.ready();
    let renders = 0;
    store.subscribe(() => {
      renders += 1;
    });
    const sync = createUiSync({
      remote: {
        get: async () => ({
          keys: {
            'focus-v1': {
              value: {
                'desk:only': { profile: 'desk', sessionId: 'only', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
                'work:s1': { profile: 'work', sessionId: 's1', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
              },
              rev: 4,
            },
          },
        }),
        put: async () => ({ keys: {} }),
      },
      loadMeta: async () => null,
      saveMeta: async () => undefined,
      local: () => ({ 'focus-v1': store.snapshot() as never }),
      onRemote: (key, value) => {
        if (key === 'focus-v1') store.adopt(value);
      },
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    await sync.start({});
    assert.deepEqual(
      store.entries().map((e) => `${e.profile}:${e.sessionId}`),
      ['desk:only', 'work:s1'],
      'the desktop list is now the array useFocus returns',
    );
    assert.ok(renders >= 1, 'the store published, so every useFocus screen re-renders');

    // A local change queues an idempotent entry patch for the entry-wise writer.
    const pushed: FocusOp[] = [];
    store.setPusher(async (op) => {
      pushed.push(op);
      return true;
    });
    store.toggle({ profile: 'home', ids: ['s9'] }, NOW);
    await store.flushPending();
    assert.equal(pushed.length, 1, 'the add pushed');
    assert.deepEqual(
      pushed[0],
      {
        kind: 'patch',
        put: [{ profile: 'home', sessionId: 's9', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS }],
        remove: [],
      },
      'an idempotent entry patch, not a semantic toggle',
    );
    assert.deepEqual(
      store.entries().map((e) => `${e.profile}:${e.sessionId}`),
      ['desk:only', 'home:s9', 'work:s1'],
      'the UI array carries the desk entry AND the new local one',
    );
    store.remove({ profile: 'desk', sessionId: 'only' });
    await store.flushPending();
    assert.deepEqual(pushed[1], { kind: 'patch', put: [], remove: ['desk:only'] }, 'a removal is an entry removal');
    store.keep({ profile: 'work', sessionId: 's1' }, NOW + 10 * 86_400_000);
    await store.flushPending();
    assert.equal(pushed.length, 3, 'Keep 5 more days pushes too');
    assert.deepEqual(pushed[2], {
      kind: 'patch',
      put: [
        {
          profile: 'work',
          sessionId: 's1',
          addedAt: NOW,
          dueAt: NOW + 10 * 86_400_000 + FOCUS_SNOOZE_MS,
        },
      ],
      remove: [],
    });

    // An adopt while a push is queued replays the local patch on top (it is idempotent).
    store.toggle({ profile: 'home', ids: ['s10'] }, NOW);
    store.adopt({
      'desk:other': { profile: 'desk', sessionId: 'other', addedAt: NOW, dueAt: NOW + FOCUS_TTL_MS },
    });
    assert.deepEqual(
      store.entries().map((e) => `${e.profile}:${e.sessionId}`),
      ['desk:other', 'home:s10'],
      'the remote payload replaces the list (a desk removal is respected) and the pending local add survives',
    );

    // MUTATION: make `adopt` a no-op → the first deepEqual (desk list) goes red; drop `publish` from
    // adopt → `renders` stays 0; drop the queue from a local mutation → `pushed` is empty.
  });
}

// ──────────────────────────────── 0.27.0 T3: turn-level fold (the official app's model) ──
{
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
  const turnRows = () => [
    msg({ id: 'u1', role: 'user', content: 'do the thing', timestamp: 1_700_000_000 }),
    msg({ id: 'r1', content: '', reasoning: 'I should call the terminal twice.', timestamp: 1_700_000_001 }),
    msg({
      id: 'c1',
      content: '',
      timestamp: 1_700_000_002,
      tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'terminal', arguments: '{"cmd":"ls"}' } },
        { id: 'call_2', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } },
      ],
    }),
    msg({ id: 't1', role: 'tool', tool_call_id: 'call_1', tool_name: 'terminal', content: 'a', timestamp: 1_700_000_003 }),
    msg({ id: 't2', role: 'tool', tool_call_id: 'call_2', tool_name: 'read_file', content: 'b', timestamp: 1_700_000_004 }),
    msg({ id: 'n1', content: 'a little narration', timestamp: 1_700_000_010 }),
    msg({ id: 'c2', content: '', timestamp: 1_700_000_011, tool_calls: [{ id: 'call_3', type: 'function', function: { name: 'web_search', arguments: '{}' } }] }),
    msg({ id: 't3', role: 'tool', tool_call_id: 'call_3', tool_name: 'web_search', content: 'hits', timestamp: 1_700_000_012 }),
    msg({ id: 'a1', content: 'done.', timestamp: 1_700_000_045 }),
  ] as never as Parameters<typeof buildItems>[0];

  test('turn fold: an answered turn becomes ONE Work row placed at its first machinery item', () => {
    const flat = buildItems(turnRows());
    assert.ok(flat.filter((i) => i.kind === 'tools' || i.kind === 'reasoning').length >= 3, 'the per-run items exist first');
    const folded = foldTurnWork(flat);
    const work = folded.filter((i) => i.kind === 'work');
    assert.equal(work.length, 1, 'one row for the whole answered turn');
    const w = work[0] as Extract<(typeof folded)[number], { kind: 'work' }>;
    assert.equal(w.toolCount, 3, 'counts every tool call across runs');
    assert.equal(w.durationMs, 45_000, 'from the user bubble to the answer');
    assert.deepEqual(w.parts.map((p) => p.kind), ['reasoning', 'tools', 'tools'], 'reasoning + both runs are inside it');
    assert.equal(folded.filter((i) => i.kind === 'tools' || i.kind === 'reasoning').length, 0, 'no per-run cards remain at top level');
    assert.deepEqual(
      folded.filter((i) => i.kind === 'message').map((i) => (i as Extract<(typeof folded)[number], { kind: 'message' }>).key),
      ['u1', 'n1', 'a1'],
      'conversation bubbles stay where they were',
    );
    assert.deepEqual(
      folded.map((i) => (i.kind === 'work' ? 'work' : i.kind === 'message' ? (i as Extract<typeof i, { kind: 'message' }>).role : i.kind)),
      ['user', 'work', 'assistant', 'assistant'],
      'order: user, work (at first machinery), narration, answer',
    );
    assert.equal(w.key, `work-${w.parts[0].key}`, 'key is derived from the part keys');
  });

  test('turn fold: an unanswered turn folds into one Work row too (0.45.0)', () => {
    const live = [
      msg({ id: 'u1', role: 'user', content: 'hi', timestamp: 1_700_000_000 }),
      msg({ id: 'r1', content: '', reasoning: 'thinking…', timestamp: 1_700_000_001 }),
      msg({ id: 'c1', content: '', timestamp: 1_700_000_002, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'terminal', arguments: '{}' } }] }),
    ] as never as Parameters<typeof buildItems>[0];
    const flat = buildItems(live);
    /* 0.45.0 — an unanswered turn folds too: ONE bubble for its thinking and tool calls. */
    const foldedOpen = foldTurnWork(flat);
    const worksOpen = foldedOpen.filter((i) => i.kind === 'work');
    assert.equal(worksOpen.length, 1, 'unanswered: one work row as well');
    assert.equal((worksOpen[0] as { toolCount: number }).toolCount, 1);
    assert.equal((worksOpen[0] as { durationMs: number | null }).durationMs, null, 'no answer -> no duration');
    assert.deepEqual(
      (worksOpen[0] as { parts: { kind: string }[] }).parts.map((p) => p.kind),
      ['reasoning', 'tools'],
      'thinking and the tool run live in the same row',
    );
    assert.equal(foldedOpen.filter((i) => i.kind === 'tools' || i.kind === 'reasoning').length, 0, 'nothing per-run left');
    assert.equal(foldTurnWork([]).length, 0, 'an empty thread stays empty');
  });

  test('turn fold: two answered turns fold separately', () => {
    const rows = [
      ...(turnRows() as unknown[]),
      msg({ id: 'u2', role: 'user', content: 'again', timestamp: 1_700_000_100 }),
      msg({ id: 'c4', content: '', timestamp: 1_700_000_101, tool_calls: [{ id: 'call_4', type: 'function', function: { name: 'write_file', arguments: '{}' } }] }),
      msg({ id: 't4', role: 'tool', tool_call_id: 'call_4', tool_name: 'write_file', content: 'ok', timestamp: 1_700_000_102 }),
      msg({ id: 'a2', content: 'done again', timestamp: 1_700_000_120 }),
    ] as never as Parameters<typeof buildItems>[0];
    const folded = foldTurnWork(buildItems(rows));
    const works = folded.filter((i) => i.kind === 'work');
    assert.equal(works.length, 2, 'one Work row per answered turn');
    assert.equal((works[0] as { toolCount: number }).toolCount, 3);
    assert.equal((works[1] as { toolCount: number }).toolCount, 1);
  });

  test('turn fold: the title matches the official app — "Worked for 45 sec · 3 tools"', async () => {
    await inLanguage('en', () => {
      assert.equal(workTitle({ durationMs: 45_000, toolCount: 3 }), 'Worked for 45 sec · 3 tools');
      assert.equal(workTitle({ durationMs: 45_000, toolCount: 1 }), 'Worked for 45 sec · 1 tool');
      assert.equal(workTitle({ durationMs: 90_000, toolCount: 0 }), 'Worked for 1 min', 'under a minute -> sec, else min');
      assert.equal(workTitle({ durationMs: 3_600_000, toolCount: 2 }), 'Worked for 1 hr · 2 tools');
      assert.equal(workTitle({ durationMs: null, toolCount: 2 }), 'Worked · 2 tools', 'no timestamps -> bare Worked');
      assert.equal(workDuration(30), '1 sec', 'a sub-second turn still says something');
      assert.equal(workDuration(null), null);
      assert.equal(workDuration(-5), null);
    });
    assert.match(workTitle({ durationMs: 45_000, toolCount: 3 }), /Trabalhou/, 'and PT has its own phrasing');
  });

  test('turn fold: runs are described by verbs ("ran 2 commands", "read 3 files")', async () => {
    const calls = (names: string[]) => names.map((name, i) => ({ id: `c${i}`, name, args: '', result: null, ok: true }));
    await inLanguage('en', () => {
      assert.equal(toolRunSummary({ calls: calls(['terminal', 'execute_code', 'read_file']), count: 3, names: [] }), 'ran 2 commands · read 1 file');
      assert.equal(toolRunSummary({ calls: calls(['web_search', 'web_search']), count: 2, names: [] }), 'searched the web 2 times');
      assert.equal(toolRunSummary({ calls: calls(['write_file', 'patch', 'web_extract', 'mystery']), count: 4, names: [] }), 'edited 2 files · read 1 webpage · made 1 tool call');
      assert.equal(toolRunSummary({ calls: calls(['mystery']), count: 1, names: ['mystery'] }), 'made 1 tool call', 'unknown -> made N tool calls');
      assert.equal(toolRunSummary({ calls: [], count: 2, names: [] }), 'made 2 tool calls', 'a count with no calls never vanishes');
    });
    assert.equal(toolKindOf('mcp__filesystem__read_file'), 'reads', 'a prefixed name still classifies');
    assert.equal(toolKindOf(''), 'other');
  });

  test('turn fold: the setting defaults ON, is additive, and the thread reads it', () => {
    assert.equal(DEFAULT_SETTINGS.foldTurns, true, 'fresh install folds turns');
    const screen = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(screen, /foldTurnWork\(built\)/, 'the thread applies the fold');
    assert.match(screen, /settings\.foldTurns === false \? built : foldTurnWork\(built\)/, 'and honours the switch');
    assert.match(screen, /item\.kind === 'work'/, 'the renderer draws the work row');
    assert.match(screen, /workTitle\(item\)/, 'with the pure title');
    assert.match(screen, /toolRunSummary\(item\)/, 'and the verb summary on tool cards');
    const settingsScreen = read(join('app', 'settings.tsx'));
    assert.match(settingsScreen, /t\.settings\.messages\.foldLabel/, 'Settings -> Messages has the switch');
    assert.match(settingsScreen, /update\(\{ foldTurns: value \}\)/, 'and it saves at once');
    assert.equal(defaultExpanded({ kind: 'work' }), false, 'a work row opens shut like other machinery');
    assert.equal(isExpanded({ kind: 'work', key: 'w' }, new Set(['w'])), true, 'and one tap opens it');
  });

  /**
   * 0.29.0 — the iPad split. The breakpoint is pure and asserted directly; the shell's wiring is a
   * source contract like every other screen here: the left column is Perso's own rail + list, the
   * right pane is the SAME ThreadScreen embedded, a row selects in the pane rather than pushing a
   * route, and Settings' sign-in card stays inside Settings (0.7.0's rule).
   */
  test('0.30.0: the split list carries every synced document — groups, colours, sort, hidden, focus', () => {
    const mk = (id: string, profile: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        profile,
        title: `S ${id}`,
        preview: `preview ${id}`,
        source: 'app',
        last_active: 1_700_000_000,
        ...extra,
      }) as unknown as FeedSession;
    const sessions = [mk('a', 'work'), mk('b', 'work'), mk('c', 'home', { hidden: true })];
    const groups = {
      work: {
        groups: [{ id: 'g1', name: 'Clients', apropos: false, color: 'blue' }],
        members: { a: 'g1' },
        order: ['g1'],
        collapsed: [],
      },
    };
    const drawnIds = (list: { items: { kind: string }[] }) => {
      const out: string[] = [];
      for (const item of list.items as never[]) {
        const anyItem = item as { kind: string; model?: { id: string }; buckets?: { sessions: { id: string }[] }[] };
        if (anyItem.kind === 'groupbox') for (const b of anyItem.buckets ?? []) for (const m of b.sessions) out.push(m.id);
        else if (anyItem.kind === 'session' && anyItem.model) out.push(anyItem.model.id);
      }
      return out;
    };

    const out = buildSplitList({ profile: 'work', sessions, sessionGroups: groups as never });
    const box = out.items.find((i) => i.kind === 'groupbox') as unknown as {
      name: string; color: string | null; count: number; buckets: { bucket: string; sessions: { id: string }[] }[];
    };
    assert.equal(box.name, 'Clients', 'the group renders as one box item');
    assert.equal(box.color, 'blue', 'the colour comes from session-groups-v1');
    assert.equal(box.count, 1);
    assert.deepEqual(box.buckets.map((b) => b.bucket), ['read'], 'the member sits under the box bucket for its state');
    assert.deepEqual(box.buckets[0].sessions.map((m) => m.id), ['a']);
    assert.equal(
      (out.items.find((i) => i.kind === 'header') as { bucket: string } | undefined)?.bucket,
      'read',
      'loose sessions fall under the list bucket header',
    );
    assert.deepEqual(drawnIds(out), ['a', 'b'], 'grouped member inside its box, then the ungrouped tail');

    const collapsed = buildSplitList({
      profile: 'work',
      sessions,
      sessionGroups: { work: { ...groups.work, collapsed: ['g1'] } } as never,
    });
    const shut = collapsed.items.find((i) => i.kind === 'groupbox') as unknown as { collapsed: boolean; buckets: unknown[]; count: number };
    assert.equal(shut.collapsed, true);
    assert.equal(shut.buckets.length, 0, 'a collapsed group hides its sessions');
    assert.equal(shut.count, 1, 'the heading still counts the member it holds');

    assert.equal(buildSplitList({ profile: 'home', sessions }).items.length, 0, 'a hidden session is not drawn by default');
    const withHidden = buildSplitList({ profile: 'home', sessions, filters: { kind: 'all', activity: 'all', profiles: [], hidden: true } });
    assert.deepEqual(
      withHidden.items.filter((i) => i.kind === 'session').map((i) => (i as { model: { id: string } }).model.id),
      ['c'],
      'and filters-v1.hidden brings it back',
    );

    const names = (list: { items: { kind: string; model?: { id: string } }[] }) =>
      list.items.filter((i) => i.kind === 'session').map((i) => (i as { model: { id: string } }).model.id);
    assert.deepEqual(names(buildSplitList({ profile: 'work', sessions, sessionSort: { work: 'name' } })), ['a', 'b']);
    assert.deepEqual(
      names(buildSplitList({ profile: 'work', sessions, sessionSort: { work: 'manual' }, sessionOrder: { work: ['b', 'a'] } })),
      ['b', 'a'],
      'manual order from session-order-v1 wins',
    );

    const focused = buildSplitList({ profile: 'work', sessions, focus: [{ profile: 'work', sessionId: 'b' }] });
    assert.deepEqual(names(focused), ['b'], 'focus mode draws only the Focus entries');
    assert.ok(focused.items.some((i) => i.kind === 'header'), 'focus is bucketed too (unread/read headers)');
    const focusedOther = buildSplitList({ profile: 'home', sessions, focus: [{ profile: 'work', sessionId: 'b' }] });
    assert.deepEqual(names(focusedOther), ['b'], 'focus mode ignores the rail selection');

    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /buildSplitList\(\{/, 'the screen draws the pure model');
    assert.match(split, /roster\.prefs\.sessionGroups/, 'groups from the synced prefs');
    assert.match(split, /roster\.prefs\.colours/, 'session colours from the synced prefs');
    assert.match(split, /roster\.prefs\.sessionSort/, 'the per-profile sort mode');
    assert.match(split, /roster\.prefs\.filters/, 'the filters document');
    assert.match(split, /focus: mode === 'focus' \? focus\.entries : null/, 'and the focus list');
    assert.match(split, /const roster = useRoster\(\)/, 'all of it comes from the roster hook that owns the sync');
  });

  test('0.32.0: groups draw under every rail selection, a page-less group still paints, and rows dedupe', () => {
    const mk = (id: string, profile: string) =>
      ({
        id,
        profile,
        title: `S ${id}`,
        preview: `preview ${id}`,
        source: 'app',
        last_active: 1_700_000_000,
      }) as unknown as FeedSession;
    const sessions = [mk('a', 'work'), mk('b', 'work'), mk('c', 'home'), mk('d', 'home')];
    const groups = {
      work: {
        groups: [
          { id: 'g1', name: 'Clients', apropos: false, color: 'blue' },
          { id: 'g2', name: 'Old work', apropos: false, color: 'red' },
        ],
        members: { a: 'g1', 'retired-id': 'g2' },
        order: ['g1', 'g2'],
        collapsed: [],
      },
      home: {
        groups: [{ id: 'h1', name: 'Home', apropos: false, color: null }],
        members: { c: 'h1' },
        order: ['h1'],
        collapsed: [],
      },
    };

    const all = buildSplitList({ profile: null, profileOrder: ['work', 'home'], sessions, sessionGroups: groups as never });
    const boxNames = all.items.filter((i) => i.kind === 'groupbox').map((i) => `${(i as { profile: string }).profile}/${(i as { name: string }).name}`);
    assert.deepEqual(boxNames, ['work/Clients', 'work/Old work', 'home/Home'], 'All mode carries every profile’s groups in the roster order');
    const zero = all.items.find((i) => i.kind === 'groupbox' && (i as { name: string }).name === 'Old work') as { count: number } | undefined;
    assert.equal(zero?.count, 0, 'a group whose members are outside the loaded window still paints its heading (count 0)');

    const allIds: string[] = [];
    for (const item of all.items as never[]) {
      const anyItem = item as { kind: string; model?: { id: string }; buckets?: { sessions: { id: string }[] }[] };
      if (anyItem.kind === 'groupbox') for (const b of anyItem.buckets ?? []) for (const m of b.sessions) allIds.push(m.id);
      else if (anyItem.kind === 'session' && anyItem.model) allIds.push(anyItem.model.id);
    }
    assert.deepEqual(allIds, ['a', 'c', 'b', 'd'], 'boxes first (boxed members), then the loose rows under the list headers');

    const onlyGroups = buildSplitList({
      profile: null,
      profileOrder: ['work'],
      sessions: [mk('a', 'work')],
      sessionGroups: { ...groups, secretary: { groups: [{ id: 'x1', name: 'Admin Stuff', apropos: false, color: null }], members: {}, order: ['x1'], collapsed: [] } } as never,
    });
    assert.ok(
      onlyGroups.items.some((i) => i.kind === 'groupbox' && (i as { name: string }).name === 'Admin Stuff'),
      'a profile whose groups exist but whose sessions are not loaded still shows those groups',
    );

    const deduped = buildSplitList({ profile: 'work', sessions: [...sessions, mk('a', 'work')] });
    const dedupedIds: string[] = [];
    for (const item of deduped.items as never[]) {
      const anyItem = item as { kind: string; model?: { id: string }; buckets?: { sessions: { id: string }[] }[] };
      if (anyItem.kind === 'groupbox') for (const b of anyItem.buckets ?? []) for (const m of b.sessions) dedupedIds.push(m.id);
      else if (anyItem.kind === 'session' && anyItem.model) dedupedIds.push(anyItem.model.id);
    }
    assert.deepEqual(dedupedIds, ['a', 'b'], 'the same session from the recents feed and the profile page appears once');
  });

  test('0.33.0: the rail carries the profile folders (sections-v1), as the desktop pane does', () => {
    const entries = railEntries({
      profiles: [
        { name: 'a', label: 'A' },
        { name: 'b', label: 'B' },
        { name: 'c', label: 'C' },
      ],
      sessions: [],
      avatarUrls: {},
      active: null,
      allLabel: 'All',
    });

    const flat = railBlocks({ entries });
    assert.deepEqual(flat.map((b) => b.kind), ['entry', 'entry', 'entry', 'entry'], 'no sections → the flat rail');
    assert.equal((flat[0] as { entry: { profile: string | null } }).entry.profile, null, 'All stays first');

    const model = { sections: [{ id: 's1', name: 'Work' }], members: { a: 's1' }, collapsed: [] };
    const blocks = railBlocks({ entries, sections: model });
    assert.deepEqual(
      blocks.map((b) => (b.kind === 'group' ? `group:${b.name}:${b.count}` : `entry:${String((b as { entry: { profile: string | null } }).entry.profile)}`)),
      ['entry:null', 'group:Work:1', 'entry:b', 'entry:c'],
      'All, then one folder per section holding its members, then the ungrouped profiles',
    );
    const folder = blocks[1] as { entries: { profile: string | null }[] };
    assert.deepEqual(folder.entries.map((e) => e.profile), ['a']);

    const folded = railBlocks({ entries, sections: { ...model, collapsed: ['s1'] } });
    const closed = folded[1] as { kind: string; collapsed: boolean; entries: unknown[] };
    assert.equal(closed.kind, 'group');
    assert.equal(closed.collapsed, true, 'a collapsed section draws its bubble');
    assert.equal(closed.entries.length, 0, 'and none of its discs');
    assert.equal(folded.length, 4, 'its members are not re-emitted in the ungrouped tail');

    const ghost = railBlocks({ entries, sections: { sections: [{ id: 's1', name: 'Work' }], members: { a: 's1', b: 'gone' }, collapsed: [] } });
    assert.ok(
      ghost.some((b) => b.kind === 'entry' && (b as { entry: { profile: string | null } }).entry.profile === 'b'),
      'a member of a deleted section falls back to the ungrouped tail',
    );

    const rail = read(join('src', 'perso', 'PersoRail.tsx'));
    assert.match(rail, /railBlocks\(\{ entries: props\.entries, sections: props\.sections \?\? null \}\)/, 'the rail paints railBlocks');
    assert.match(rail, /LayoutAnimation\.configureNext\([\s\S]{0,160}props\.onToggleFolder\?\.\(block\.id\)/, 'a folder tap toggles its section (animated)');
    assert.match(rail, /folder-outline/, 'a closed folder shows its outline icon');
    assert.match(rail, /folder-open-outline/, 'and an open one the open icon');
    assert.match(rail, /export function railWidthFor\(/, 'the rail exports its footprint');

    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /sections=\{roster\.sections\}/, 'the split hands the shared sections model to the rail');
    assert.match(split, /onToggleFolder=\{\(id\) => \{\s*dnd\.cancel\(\);\s*onFolderPress\(id\);\s*\}\}/, 'the folder press goes through the split handler (after cancelling a pending lift, 0.39.0)');
    assert.match(split, /const onFolderPress = useCallback\([\s\S]{0,400}roster\.sectionActions\.toggle\(id\);/, 'which writes the synced sections document');
  });

  test('0.33.0: the top bar spans the whole left box — rail included', () => {
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /import \{ PersoRail, railWidthFor \} from '\.\.\/perso\/PersoRail'/, 'the box is sized from the rail footprint');
    assert.match(split, /const railW = railWidthFor\(scale\);/, 'rail width read once');
    assert.match(split, /const listW = showList \? \(stripMode \? FOCUS_STRIP_WIDTH : paneWidth\) : 0;/, '0.45.0: the list width is one value');
    assert.match(split, /const leftBoxWidth = \(mode === 'main' \? railW : 0\) \+ listW;/, 'the left box = rail + pane');
    const box = split.slice(split.indexOf('styles.leftBox,'));
    assert.match(box, /<View style=\{styles\.headerSlot\}>/, 'the toolbar is drawn in the fixed header slot ABOVE the row holding rail and list');
    assert.ok(box.indexOf('styles.headerSlot') < box.indexOf('<View style={styles.leftRow}>'), 'before the rail/list row');
    const listPane = split.slice(split.indexOf('const listColumn = showList ? ('));
    assert.ok(!/\{toolbar\}/.test(listPane), 'the list pane no longer carries its own copy of the toolbar');
  });

  test('0.34.0: colours parse from the desk\'s hsl strings and the soft fills are real rgba', () => {
    const rgb = parseRgb('hsl(30 68% 58%)');
    assert.ok(rgb, 'the desk writes hsl(H S% L%) with spaces and the rail can read it');
    assert.deepEqual([rgb!.r, rgb!.g, rgb!.b], [221, 148, 75]);
    assert.equal(solidColour('hsl(30 68% 58%)'), '#dd944b', 'opaque form for a border');
    assert.equal(softColour('hsl(30 68% 58%)', 0.22), 'rgba(221, 148, 75, 0.22)', 'soft fill for the group box');
    assert.equal(solidColour('#0a0'), '#00aa00', 'hex is passed through');
    assert.equal(parseRgb('not-a-colour'), null, 'and garbage returns null rather than painting');
  });

  test('0.34.0: folder design survives the sections round-trip (colour, face, icon, image)', () => {
    const raw = {
      sections: [
        {
          id: 's1',
          name: 'Work',
          color: 'hsl(30 68% 58%)',
          face: 'icon',
          icon: 'rocket',
          image: 'data:image/png;base64,AAAA',
        },
        { id: 's2', name: 'Plain' },
        { id: 's3', name: 'Junk', face: 'weird', image: 'http://not-a-data-url' },
      ],
      members: { a: 's1' },
      collapsed: [],
      order: {},
      sort: {},
    };
    const model = normalizeSections(raw);
    const s1 = model.sections[0];
    assert.equal(s1.color, 'hsl(30 68% 58%)', 'the backdrop colour is kept');
    assert.equal(s1.face, 'icon', 'the chosen face is kept');
    assert.equal(s1.icon, 'rocket', 'the glyph is kept');
    assert.equal(s1.image, 'data:image/png;base64,AAAA', 'the picture is kept');
    assert.equal(model.sections[1].face, undefined, 'no face means undefined, not a bogus default');
    assert.equal(model.sections[2].face, undefined, 'an unknown face is dropped');
    assert.equal(model.sections[2].image, undefined, 'a non-data image URL is dropped');

    // A sections write from this app must not strip what the desk wrote (0.33.0 normalise rebuilt
    // every section as {id, name} and writeSectionsOp wrote that back).
    const toggled = applySectionsOp(model, { kind: 'toggle', id: 's1' });
    assert.equal((toggled.sections[0] as { icon?: string }).icon, 'rocket', 'a toggle keeps the design');
    const renamed = applySectionsOp(model, { kind: 'rename', id: 's1', name: 'Work 2' });
    assert.equal((renamed.sections[0] as { face?: string }).face, 'icon', 'a rename keeps the design');

    const blocks = railBlocks({
      entries: railEntries({ profiles: [{ name: 'a' }, { name: 'b' }], sessions: [], allLabel: 'All' }),
      sections: { ...model, sections: model.sections.slice(0, 2) },
    });
    const folder = blocks[1] as { kind: string; color?: string; face?: string; icon?: string; image?: string; members: unknown[] };
    assert.equal(folder.kind, 'group');
    assert.equal(folder.color, 'hsl(30 68% 58%)', 'railBlocks carries the colour to the face');
    assert.equal(folder.icon, 'rocket');
    assert.equal(folder.members.length, 1, 'members travel even when the folder is folded (the mosaic needs them)');

    const rail = read(join('src', 'perso', 'PersoRail.tsx'));
    assert.match(rail, /face === 'image' \? \(\s*<Image/, 'the image face draws the picture');
    assert.match(rail, /face === 'icon' \? \(\s*<Ionicons name=\{folderIcon\(block\.icon\)/, 'the icon face draws the mapped glyph');
    assert.match(rail, /<FolderCollage members=\{block\.members\}/, 'the collage face draws its members');
    assert.match(rail, /function FolderCollage/, 'a 2×2 mosaic of up to four member faces');
    assert.match(rail, /COLLAGE_MAX = 4/, 'up to four, like the desk');
    assert.match(rail, /styles\.folderLabel\} numberOfLines=\{1\}[\s\S]{0,40}block\.name/, 'the title sits under the face');
    assert.match(rail, /softColour\(block\.color, 0\.22\)/, 'the face is filled with the colour softly');
    assert.match(rail, /const face = folderFaceOf\(block\)/, 'the face choice follows the desk (stored face, image, icon, else collage)');
    const icons = read(join('src', 'perso', 'folderIcons.ts'));
    assert.match(icons, /rocket: 'rocket-outline'/, 'codicon names map to Ionicons');
    assert.match(icons, /\?\? 'folder-outline'/, 'an unknown glyph falls back to the folder, never a blank face');
  });

  test('0.34.0: a session group draws as the desk\'s box — outline in its colour, soft colour fill around header and rows', () => {
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /import \{ softColour, solidColour \} from '\.\.\/logic\/colours'/, 'colours come from the pure helper');
    assert.match(split, /if \(item\.kind === 'groupbox'\) \{/, 'the group renders as a box');
    assert.match(split, /const fill = softColour\(item\.color, 0\.22\);/, 'the box is filled with the group colour, softly (desk: 22%)');
    assert.match(split, /const edge = solidColour\(item\.color\) \?\? colors\.border;/, 'and outlined in the colour itself');
    assert.match(
      split,
      /styles\.groupBox,\s*\{ borderColor: edge, backgroundColor: fill \?\? colors\.panel \},\s*boxLit && styles\.dropHoverBox,/,
      'box style carries both (plus the 0.39.0 drop highlight)',
    );
    assert.match(split, /rowFor\(model, group\.bucket === 'running', item\.id\)/, 'the bucket\'s members render inside the box, tagged with their group for the drag');
    assert.match(split, /groupBox: \{\s*marginHorizontal: space\.xs,\s*marginTop: space\.xs,\s*borderRadius: radius\.md,\s*borderWidth: 1,/, 'box chrome');

    const model = read(join('src', 'split', 'model.ts'));
    assert.match(model, /kind: 'groupbox'/, 'the pure model yields group boxes');
    assert.match(model, /buckets: block\.collapsed \? \[\] : buckets,/, 'a collapsed box holds no rows');
    assert.match(model, /for \(const name of Object\.keys\(input\.sessionGroups \?\? \{\}\)\) add\(name\);/, 'profiles that only hold groups (no sessions in hand) are still walked');
  });



  test('0.35.0: running / unread / read buckets — headers top, boxes with sub-buckets, Running docked at the bottom', () => {
    const mk = (id: string, profile: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        profile,
        title: `S ${id}`,
        preview: `p ${id}`,
        source: 'app',
        last_active: 1_700_000_100,
        last_read_at: 1_700_000_200,
        ...extra,
      }) as unknown as FeedSession;
    // idle (read watermark above activity), unread (activity above watermark), running (is_active)
    const idle = mk('r1', 'work');
    const unread = mk('u1', 'work', { last_read_at: 1_700_000_000 });
    const running = mk('g1s', 'work', { is_active: true });
    const sessions = [idle, unread, running];
    const groups = {
      work: {
        groups: [{ id: 'grp', name: 'Topic', apropos: false, color: null }],
        members: { r1: 'grp', u1: 'grp' },
        order: ['grp'],
        collapsed: [],
      },
    };

    const list = buildSplitList({ profile: 'work', sessions, sessionGroups: groups as never });
    const box = list.items.find((i) => i.kind === 'groupbox') as unknown as { buckets: { bucket: string; sessions: { id: string }[] }[] };
    assert.deepEqual(box.buckets.map((b) => b.bucket), ['unread', 'read'], 'inside a box the members split into buckets, unread first');
    assert.deepEqual(box.buckets[0].sessions.map((m) => m.id), ['u1']);
    assert.deepEqual(list.running.map((m) => m.id), ['g1s'], 'a running session is NOT in the scrolling list — it is the bottom dock');
    assert.ok(!list.items.some((i) => (i.kind === 'session' && i.model.id === 'g1s') || (i.kind === 'groupbox' && i.buckets.some((b) => b.bucket === 'running'))), 'running sits only in the dock');

    const loose = buildSplitList({ profile: 'work', sessions: [idle, unread, running] });
    const headers = loose.items.filter((i) => i.kind === 'header').map((i) => `${(i as { bucket: string }).bucket}:${(i as { count: number }).count}`);
    assert.deepEqual(headers, ['unread:1', 'read:1'], 'loose rows get the Unread then Read header');
    assert.deepEqual(loose.running.map((m) => m.id), ['g1s'], 'and the running one docks');

    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /if \(item\.kind === 'header'\)/, 'the bucket header renders in the list');
    assert.match(split, /item\.bucket === 'unread' \? t\.perso\.unread : t\.perso\.read/, 'the header is the shared Unread/Read copy');
    assert.match(split, /\{item\.buckets\.map\(\(group\) => \(/, 'inside a box the bucket sub-sections paint');
    assert.match(split, /styles\.boxBucketLabel/, 'each sub-section has its own small header');
    assert.match(split, /\{running\.length \? \(\s*<View style=\{styles\.runningDock\}>/, 'the Running dock sits at the bottom of the pane');
    assert.match(split, /\{runningOpen \? running\.map\(\(model\) => rowFor\(model, true\)\) : null\}/, 'its rows stack above the header and spin');
    assert.match(split, /<ActivityIndicator size="small" color=\{colors\.accent\} \/>\s*<Text style=\{styles\.runningTitle\}>\{t\.perso\.running\}<\/Text>/, 'the Running header carries the spinner where the dot would be');
    assert.match(split, /spinner \? \(\s*<ActivityIndicator/, 'and a docked row swaps its dot for the spinner');
    assert.match(split, /styles\.runningDock\}>\s*\{runningOpen/, 'the dock is after the FlatList — literally at the bottom');

    // folders: animation, dot top-right, filter on select
    const rail = read(join('src', 'perso', 'PersoRail.tsx'));
    assert.match(rail, /LayoutAnimation\.configureNext\(LayoutAnimation\.Presets\.easeInEaseOut\);/, 'the folder opens/closes with an animation');
    assert.match(rail, /folderBead: \{\s*position: 'absolute',\s*top: 0,/, 'the status dot sits at the TOP right');
    assert.match(rail, /activeFolder\?: string \| null;/, 'the rail knows which folder is selected');
    assert.match(rail, /props\.activeFolder === block\.id && styles\.folderActive/, 'and rings it');

    assert.match(split, /const onFolderPress = useCallback\(/, 'a folder tap filters the list');
    assert.match(split, /setFolderFilter\(\(current\) => \(current === id \? null : id\)\);/, 'tapping the same folder again clears the filter');
    assert.match(split, /onlyProfiles: mode === 'focus' \? null : folderProfiles,/, 'the filter travels to the pure model');
    assert.match(split, /activeFolder=\{folderFilter\}/, 'and marks the selected folder in the rail');
    assert.match(split, /const members = roster\.sections\.members \?\? \{\};/, 'the folder’s profiles come from the synced sections document');

    // a clear divider line between the panes
    assert.match(split, /separatorLine: \{ position: 'absolute', top: 0, bottom: 0, left: 4, width: 2, backgroundColor: colors\.border \}/, 'a full-height line divides the two panes');
    assert.match(split, /<View pointerEvents="none" style=\{styles\.separatorLine\} \/>/, 'drawn behind the drag grip');

    // the folder filter narrows the model to those profiles only
    const only = buildSplitList({ profile: null, sessions: [mk('x', 'a'), mk('y', 'b')], onlyProfiles: ['b'] });
    assert.deepEqual(
      only.items.filter((i) => i.kind === 'session').map((i) => (i as { model: { id: string; profile: string } }).model.id),
      ['y'],
      'onlyProfiles keeps the folder’s sessions and drops the rest',
    );
  });

  test('0.35.1: the profiles that hold groups get their own page — All view can draw their members', () => {
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /const groupProfiles = useMemo\(\(\) => Object\.keys\(roster\.prefs\.sessionGroups \?\? \{\}\)/, 'every profile that holds groups');
    assert.match(split, /if \(active\) names\.add\(active\);/, 'plus the selected profile');
    assert.match(split, /backend\s*\n?\s*\.profileSessions\(name, SPLIT_PAGE\)/, 'each gets its own 500-row page');
    assert.match(split, /const SPLIT_PAGE = 500;/, 'the same pane-sized window');
    assert.match(split, /const extra = Object\.entries\(pages\)\.flatMap\(\(\[, rows\]\) => rows\);/, 'merged into the feed for the model');
  });

  test('0.36.0: hamburger slots, focus toolbar trimmed, mini strip dots + buckets + Running dock', () => {
    const split = read(join('src', 'split', 'SplitScreen.tsx'));

    // main collapsed: hamburger in the top-left slot above the rail
    // 0.45.0 — the hamburger lives in the fixed HEADER SLOT above the rail (the same slot the toolbar takes).
    assert.match(split, /<View style=\{styles\.headerSlot\}>/, 'the fixed header slot above the rail');
    assert.match(split, /onPress=\{\(\) => setListCollapsed\(false\)\}[\s\S]{0,400}<Ionicons name="menu" size=\{22\}/, 'a hamburger icon sits at the top-left in collapsed main');

    // focus: no search / activity / settings; hidden shows the hamburger (not the mid-screen arrow)
    assert.match(split, /\{mode === 'main' \? \(\s*<Pressable\s+onPress=\{searchOpen/, 'search only in main');
    assert.match(split, /\{mode === 'main' \? \(\s*<Pressable\s+onPress=\{\(\) => setActivityOpen\(true\)\}/, 'activity only in main');
    assert.match(split, /\{mode === 'main' \? \(\s*<>\s*<View style=\{styles\.toolbarSpacer\} \/>/, 'settings only in main');
    assert.ok(!/focusHidden \? \(\s*<Pressable\s+onPress=\{\(\) => setFocusView\('mini'\)\}/.test(split), 'no old mid-screen arrow handler');
    assert.match(split, /focusHidden \? \(\s*<Pressable\s+onPress=\{\(\) => setFocusView\('expanded'\)\}[\s\S]{0,260}styles\.collapsedMenuAbs[\s\S]{0,200}<Ionicons name="menu" size=\{22\}/, 'the hidden focus sidebar shows a hamburger at the top-left');
    assert.ok(!/styles\.focusHandle/.test(split), 'the old edge handle style is gone');

    // mini strip: dots, bucket headers, Running docked at the bottom
    assert.match(split, /const stripRowFor = useCallback\(/, 'the strip row is its own renderer');
    assert.match(split, /styles\.stripDot, \{ backgroundColor: DOT_COLOUR\[model\.state\] \?\? colors\.faint \}/, 'strip rows carry the status dot');
    assert.match(split, /if \(item\.kind === 'header'\) \{\s*return \(\s*<View style=\{styles\.stripBucket\}/, 'the strip draws the bucket headers');
    assert.match(split, /\{running\.map\(\(model\) => stripRowFor\(model, true\)\)\}/, 'and its Running rows spin at the bottom');
    assert.match(split, /<ActivityIndicator size="small" color=\{colors\.accent\} \/>\s*<Text style=\{styles\.stripBucketLabel\}>\{t\.perso\.running\}<\/Text>/, 'under a Running header in the dock');

    // Activity: only conversations, and open through resolved_id
    assert.match(split, /conversations\(roster\.allSessions as unknown as FeedSession\[\]\)/, 'Activity gets conversations only (cron runs 404)');
    assert.match(split, /const openId = String\(match\?\.resolved_id \?\? sessionId\);/, 'the open id is the live continuation (resolved_id)');

    // real-time-ish status: quiet poll
    const roster = read(join('src', 'roster', 'useRoster.ts'));
    assert.match(roster, /if \(options\?\.quiet\) \{/, 'a quiet load with no spinner');
    assert.match(roster, /quietRefresh: useCallback\(\(\) => loadAll\(\{ quiet: true \}\), \[loadAll\]\)/, 'exposed as quietRefresh');
    assert.match(split, /if \(appActive\.current\) void roster\.quietRefresh\(\);/, 'the split polls while active');
    assert.match(split, /\}, 5000\);/, 'every 5 s');

    // focus mode model bucketing
    const mk = (id: string, extra: Record<string, unknown> = {}) =>
      ({ id, profile: 'work', title: `S ${id}`, preview: 'p', source: 'app', last_active: 1_700_000_100, last_read_at: 1_700_000_200, ...extra }) as unknown as FeedSession;
    const focusList = buildSplitList({
      profile: null,
      sessions: [mk('a'), mk('b', { last_read_at: 1_700_000_000 }), mk('c', { is_active: true })],
      focus: [{ profile: 'work', sessionId: 'a' }, { profile: 'work', sessionId: 'b' }, { profile: 'work', sessionId: 'c' }],
    });
    assert.deepEqual(
      focusList.items.map((i) => (i.kind === 'header' ? `${i.bucket}:${i.count}` : i.kind === 'session' ? i.model.id : '')),
      ['unread:1', 'b', 'read:1', 'a'],
      'focus list: unread bucket, then read bucket',
    );
    assert.deepEqual(focusList.running.map((m) => m.id), ['c'], 'and the running entry is the dock');
  });

  test('0.37.0: an authority-backed gateway answers session.activate -32601 — the watcher resumes, attaches, and adopts the open requests it was handed', async () => {
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      activateRefusal: -32601,
      resumeMint: true,
      openRequests: [
        {
          id: 'srq-clarify1',
          method: 'clarify',
          params: {
            session_id: 'sess-1-lease-1',
            questions: [{ qid: 'q1', question: 'Which?', choices: ['A', 'B'], multi_select: false }],
          },
        },
      ],
    });
    await mock.listen();
    const backend = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    const unavailable: string[] = [];
    const watch = await backend.watchSession('sess-1', { onUnavailable: () => unavailable.push('x') }, '');
    try {
      const sent = turnCalls(mock).map((call) => ({ method: call.method, session_id: String(call.params.session_id ?? '') }));
      assert.deepEqual(
        sent.map((call) => call.method),
        ['session.activate', 'session.resume'],
        'activate is refused with -32601; ONE resume replaces it (the authority attach verb)',
      );
      assert.equal(sent[1].session_id, 'sess-1', 'the resume names the lease in force (the stored key, here)');
      assert.equal(unavailable.length, 0, 'no unavailable notice on the fallback');
      const stored = liveRequests().byId['srq-clarify1'];
      assert.ok(stored, 'the clarify replayed by the resume answer is in the live-request store');
      assert.equal(stored.sessionId, 'sess-1', 'and it was translated from the lease back to the stored key the thread asks for');
    } finally {
      watch.close();
      backend.dispose();
      await mock.close();
    }

    // the source: the -32601 branch sits INSIDE activate, before the cold branch
    const backendSrc = readFileSync(join(process.cwd(), 'src', 'api', 'backend.ts'), 'utf8');
    const activateAt = backendSrc.indexOf('const activate = async (live: DashboardSocket)');
    const activateBody = backendSrc.slice(activateAt, backendSrc.indexOf('const live = await shared();', activateAt));
    assert.match(activateBody, /normalized\.status === -32601/, 'the authority refusal is handled');
    assert.ok(
      activateBody.indexOf('normalized.status === -32601') < activateBody.indexOf('isColdSessionRpc(normalized)'),
      'and it is checked before the cold branch (a -32601 is not a 4001)',
    );
    assert.match(activateBody, /adoptLease\(sessionId, answer\);[\s\S]{0,200}adoptOpenRequests\(answer\)/, 'lease first, then the open requests');
  });

  test('0.38.0: a clarify tap only picks — nothing is sent until the Answer button is pressed', () => {
    const card = read(join('src', 'RequestCard.tsx'));
    const thread = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.ok(!/onLockQuestion/.test(card), 'the card has no lock-on-tap hook any more');
    assert.ok(!/onLockQuestion/.test(thread), 'and the thread does not wire one');
    assert.ok(!/clarify\.lock|lockQuestion\(/.test(card + thread), 'no clarify.lock call remains on the tap path');
    const body = card.slice(card.indexOf('function ClarifyBody').valueOf());
    const answerAt = body.indexOf("onPress={() => void props.onAnswer(request.id, clarifyResult(answersFor(request.questions, picks)))}");
    assert.ok(answerAt > 0, 'the footer Answer button is the one submit');
    assert.ok(body.indexOf('toggle(question.qid') < answerAt, 'the choice rows only toggle local picks');
    assert.ok(!/onAnswer\(/.test(body.slice(body.indexOf('(question.choices ?? []).map'), body.indexOf('onPress={() => focusOther'))), 'no answer fires from a choice row');
  });

  test('0.39.0: drag and drop — the desktop pane’s four kinds resolve to the same verdicts', () => {
    const sessionDrag = (groupId: string | null): DragPayload => ({
      kind: 'session', key: 'row:p:1', profile: 'p', id: '1', title: 'One', groupId,
    });
    const box = (groupId: string, profile = 'p'): DropTarget => ({ kind: 'box', key: `box:${profile}:${groupId}`, profile, groupId });
    const row = (id: string, groupId: string | null, profile = 'p'): DropTarget => ({
      kind: 'row', key: `row:${profile}:${id}`, profile, sessionId: id, groupId,
    });
    const list: DropTarget = { kind: 'list', key: 'list', profile: null };

    // session → another group's box: file. Own box: nothing.
    assert.deepEqual(resolveDrop(sessionDrag(null), [box('g1')]).action, { kind: 'file-session', profile: 'p', sessionId: '1', groupId: 'g1' });
    assert.equal(resolveDrop(sessionDrag('g1'), [box('g1')]).action, null, 'already in that group');
    // a row inside ANOTHER group is that group (nearest-first: the row is the hit)
    assert.deepEqual(
      resolveDrop(sessionDrag('g1'), [row('9', 'g2'), box('g2')]).action,
      { kind: 'file-session', profile: 'p', sessionId: '1', groupId: 'g2' },
      'a row of another group files, it does not re-order',
    );
    // onto a plain row of the same block: re-order, never a file (plug-in's same-block carve-out)
    assert.deepEqual(
      resolveDrop(sessionDrag('g1'), [row('2', 'g1'), box('g1')]).action,
      { kind: 'reorder-session', profile: 'p', sessionId: '1', ontoId: '2' },
    );
    assert.deepEqual(
      resolveDrop(sessionDrag(null), [row('2', null)]).action,
      { kind: 'reorder-session', profile: 'p', sessionId: '1', ontoId: '2' },
    );
    // onto the plain list: a grouped session leaves its group; an ungrouped one has nothing to do
    assert.deepEqual(resolveDrop(sessionDrag('g1'), [list]).action, { kind: 'file-session', profile: 'p', sessionId: '1', groupId: null });
    assert.equal(resolveDrop(sessionDrag(null), [list]).action, null);
    // cross-profile box is not a target
    assert.equal(resolveDrop(sessionDrag(null), [box('g9', 'other')]).action, null);
    // sessions never drop on the rail
    assert.equal(resolveDrop(sessionDrag(null), [{ kind: 'rail-profile', key: 'rail-profile:q', name: 'q', section: null }]).action, null);

    // group heading → another group of the same profile
    const groupDrag: DragPayload = { kind: 'group', key: 'head:p:g1', profile: 'p', id: 'g1', title: 'A' };
    assert.deepEqual(resolveDrop(groupDrag, [box('g2')]).action, { kind: 'reorder-group', profile: 'p', groupId: 'g1', ontoId: 'g2' });
    assert.equal(resolveDrop(groupDrag, [box('g1')]).action, null);
    assert.equal(resolveDrop(groupDrag, [box('g2', 'other')]).action, null);

    // profile disc → same section re-orders, another section files, the All disc unfiles
    const disc = (section: string | null): DragPayload => ({ kind: 'profile', key: 'rail-profile:a', name: 'a', title: 'A', section });
    const rdisc = (name: string, section: string | null): DropTarget => ({ kind: 'rail-profile', key: `rail-profile:${name}`, name, section });
    assert.deepEqual(resolveDrop(disc(null), [rdisc('b', null)]).action, { kind: 'reorder-profile', section: null, name: 'a', ontoName: 'b' });
    assert.deepEqual(resolveDrop(disc('s1'), [rdisc('b', 's1')]).action, { kind: 'reorder-profile', section: 's1', name: 'a', ontoName: 'b' });
    assert.deepEqual(resolveDrop(disc(null), [rdisc('b', 's2')]).action, { kind: 'assign-profile', profile: 'a', sectionId: 's2' });
    assert.deepEqual(resolveDrop(disc(null), [{ kind: 'rail-folder', key: 'rail-folder:f1', id: 'f1' }]).action, { kind: 'assign-profile', profile: 'a', sectionId: 'f1' });
    assert.deepEqual(resolveDrop(disc('s1'), [{ kind: 'rail-all', key: 'rail-all' }]).action, { kind: 'assign-profile', profile: 'a', sectionId: null });
    assert.equal(resolveDrop(disc(null), [{ kind: 'rail-all', key: 'rail-all' }]).action, null);

    // folder → another folder
    const folder: DragPayload = { kind: 'folder', key: 'rail-folder:f1', id: 'f1', title: 'F1' };
    assert.deepEqual(
      resolveDrop(folder, [{ kind: 'rail-folder', key: 'rail-folder:f2', id: 'f2' }]).action,
      { kind: 'reorder-section', id: 'f1', ontoId: 'f2' },
    );
    assert.equal(resolveDrop(folder, [{ kind: 'rail-folder', key: 'rail-folder:f1', id: 'f1' }]).action, null);

    // nearest-first: the first actionable verdict wins and its key is the highlight
    const verdict = resolveDrop(sessionDrag(null), [row('2', null), box('g1'), list]);
    assert.equal(verdict.highlight, 'row:p:2');
    assert.equal(resolveDrop(sessionDrag(null), [box('g1'), list]).highlight, 'box:p:g1');

    // the move helper
    assert.deepEqual(moveOnto(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
    assert.deepEqual(moveOnto(['a', 'b', 'c'], 'a', 'c'), ['b', 'c', 'a']);
    assert.deepEqual(moveOnto(['a', 'b'], 'x', 'a'), ['a', 'b']);

    // the pure state writers
    const model = normalizeSections({
      sections: [{ id: 's1', name: 'One' }, { id: 's2', name: 'Two' }, { id: 's3', name: 'Three' }],
      members: { a: 's1' },
    });
    assert.deepEqual(placeSection(model, 's3', 's1').sections.map((x) => x.id), ['s3', 's1', 's2']);
    assert.equal(placeSection(model, 's3', 'nope'), model, 'an unknown target is a no-op');
    const ordered = setScopeOrder(model, 's1', ['b', 'a']);
    assert.deepEqual(ordered.order.s1, ['b', 'a']);
    assert.deepEqual(applyScopeOrder([{ n: 'a' }, { n: 'x' }, { n: 'b' }], ['b', 'a'], (row) => row.n).map((r) => r.n), ['b', 'a', 'x'], 'ordered names first, unseen after');

    const groups = normalizeSessionGroups({
      p: {
        groups: [{ id: 'g1', name: 'A' }, { id: 'g2', name: 'B' }, { id: 'g3', name: 'C' }],
        order: ['g1', 'g2', 'g3'],
        members: {},
        collapsed: [],
      },
    });
    assert.deepEqual(placeGroup(groups, 'p', 'g3', 'g1').p.order, ['g3', 'g1', 'g2']);
    assert.equal(placeGroup(groups, 'p', 'g3', 'nope'), groups, 'unknown target is a no-op');

    // the source wiring
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /useDragController\(\{ onDrop: performDrop, scroll: dragScroll \}\)/, 'the split owns the drag controller');
    assert.match(split, /roster\.sessionOrderActions\.set\(action\.profile, next\)/, 'a session drop writes session-order-v1');
    assert.match(split, /roster\.sessionGroupActions\.place\(action\.profile, action\.groupId, action\.ontoId\)/, 'a heading drop re-orders the groups');
    assert.match(split, /roster\.fileInto\(\[action\.profile\], action\.sectionId\)/, 'a disc drop files the profile into the folder');
    assert.match(split, /roster\.sectionActions\.place\(action\.id, action\.ontoId\)/, 'a folder drop re-orders the rail folders');
    assert.match(split, /pointerEvents="none"[\s\S]{0,400}styles\.ghost/, 'the floating ghost follows the finger');
    assert.match(split, /dnd\.ghostX \}, \{ translateY: dnd\.ghostY \}/, 'and it is the Animated position');
    assert.match(split, /dnd\.registerTarget\('list', \{ kind: 'list', key: 'list', profile: active \}\)/, 'the list pane is the unfile target');
    assert.match(split, /\{\.\.\.dnd\.dragProps\(headPayload\)\}/, 'the group heading is the group drag');
    assert.match(split, /\{\.\.\.dnd\.dragProps\(dragPayload\)\}/, 'the session row is a drag source');
    assert.match(split, /dndDragRef\.current\?\.current\) dndRemeasure\(\)/, 'drop targets re-measure while the list auto-scrolls');
    assert.match(split, /scrollBy: \(dy: number\)/, 'the edge band scrolls the list');

    const rail = read(join('src', 'perso', 'PersoRail.tsx'));
    assert.match(rail, /props\.dragFor\(\{ kind: 'folder', key: `rail-folder:\$\{block\.id\}`/, 'rail folders are drag sources');
    assert.match(rail, /kind: 'profile', key: `rail-profile:\$\{profileName\}`/, 'rail discs are drag sources');
    assert.match(rail, /props\.highlightKey === dropKey/, 'and the target under the finger lights up');
    const hook = read(join('src', 'split', 'useDragController.ts'));
    assert.match(hook, /const timer = setTimeout\([\s\S]{0,1600}\}, LONG_PRESS_MS\);/, 'a hold, not a tap, arms the drag');
    assert.match(hook, /resolveDrop\(payload, hitTest\(x, y\)\)/, 'the pure resolver does the hit-test verdict');
  });

  test('0.41.0: ::preview widgets — the directive leaves the prose and the HTML renders in a frame', () => {
    const html = '<!doctype html><html><body><h1>Hello — olá</h1></body></html>';
    const text = `Before the widget\n::preview{file="/home/x/widget.html"}\nAfter it`;
    const out = extractPreviews(text);
    assert.deepEqual(out.files, ['/home/x/widget.html']);
    assert.ok(!out.text.includes('::preview'), 'the directive never prints as prose');
    assert.ok(out.text.includes('Before the widget') && out.text.includes('After it'), 'the words around it stay');
    // a mention inside a sentence stays text; a fenced example stays text
    assert.deepEqual(extractPreviews('see ::preview{file="/a.html"} for details').files, []);
    assert.deepEqual(extractPreviews('```\n::preview{file="/a.html"}\n```\n').files, [], 'a fenced example is not a widget');
    // only html files, only absolute paths, deduped
    assert.deepEqual(extractPreviews('::preview{file="/a.html"}\n::preview{file="/a.html"}\n::preview{file="/b.txt"}\n::preview{file="rel.html"}\n::preview{file="/x/../etc/passwd.html"}').files, ['/a.html']);
    assert.equal(extractPreviews('no directives here').text, 'no directives here');
    assert.equal(previewName('/home/x/widget.html'), 'widget.html');
    // the data URL decode (base64, utf-8) and the refusals
    const b64 = Buffer.from(html, 'utf8').toString('base64');
    assert.equal(decodeDataUrlText(`data:text/html;base64,${b64}`), html);
    assert.equal(decodeDataUrlText('data:text/html,hello%20world'), 'hello world');
    assert.equal(decodeDataUrlText('not-a-data-url'), null);

    const body = read(join('src', 'MessageBody.tsx'));
    assert.match(body, /extractPreviews\(text\)/, 'the body pulls the directives out before parsing');
    assert.match(body, /\{files\.map\(\(file, index\) => \(\s*<PreviewBlock key=\{`pv-\$\{index\}`\} file=\{file\} \/>/, 'and draws one frame per file');
    const frame = read(join('src', 'PreviewBlock.tsx'));
    assert.match(frame, /import \{ WebView \} from 'react-native-webview'/, 'the frame is a WebView');
    assert.match(frame, /backend\.fileDataUrl\(file\)/, 'which asks the gateway for the file');
    assert.match(frame, /source=\{\{ html: state\.html \}\}/, 'and feeds the decoded HTML');
    assert.match(frame, /decodeDataUrlText\(answer\.data_url\)/, 'decoded from the data URL');
    const dash = read(join('src', 'api', 'dashboard.ts'));
    assert.match(dash, /\/api\/files\/read/, 'the dashboard route it calls');
    const pkg = JSON.parse(read(join('package.json')));
    assert.ok(pkg.dependencies['react-native-webview'], 'the native dependency is in package.json');
  });

  test('0.42.0: Running means the live status says working — a finished session leaves the dock', () => {
    const mk = (id: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        profile: 'work',
        title: `S ${id}`,
        preview: 'p',
        source: 'app',
        last_active: 1_700_000_100,
        last_read_at: 1_700_000_200,
        ...extra,
      }) as unknown as FeedSession;

    // is_active (the 300 s window) says TRUE, but the live list says this session is NOT working.
    const finished = mk('done', { is_active: true });
    const workingSet = new Set<string>(['other']);
    const withTruth = buildSplitList({ profile: 'work', sessions: [finished], working: workingSet });
    assert.deepEqual(withTruth.running, [], 'the live idle truth wins over the 5-minute is_active window');
    assert.deepEqual(
      withTruth.items.filter((x) => x.kind === 'session').map((x) => (x as { model: { id: string } }).model.id),
      ['done'],
      'and the finished session lands in the list (read bucket) instead of the dock',
    );

    // the session still working is in the dock (matched by id, and by resolved_id lineage id)
    const busy = mk('busy', { is_working: true, is_active: true });
    assert.deepEqual(buildSplitList({ profile: 'work', sessions: [busy], working: new Set(['busy']) }).running.map((m) => m.id), ['busy']);
    const compacted = mk('old', { resolved_id: 'tip', is_active: true });
    assert.deepEqual(
      buildSplitList({ profile: 'work', sessions: [compacted], working: new Set(['tip']) }).running.map((m) => m.id),
      ['old'],
      'a lineage identity in the working set counts too',
    );

    // unknown (null) keeps the old is_active fallback
    assert.deepEqual(buildSplitList({ profile: 'work', sessions: [finished] }).running.map((m) => m.id), ['done']);
    assert.deepEqual(buildSplitList({ profile: 'work', sessions: [finished], working: null }).running.map((m) => m.id), ['done']);

    const roster = read(join('src', 'roster', 'useRoster.ts'));
    assert.match(roster, /backend\.activeList\(\)/, 'the roster asks the live list');
    assert.match(roster, /row\.status === 'working' \|\| row\.status === 'starting' \? set/, 'only working/starting count as working');
    assert.match(roster, /setInterval\(\(\) => void tick\(\), 3000\)/, 'polled every 3 s');
    assert.match(roster, /workingIds,/, 'exposed as workingIds');
    const backend = read(join('src', 'api', 'backend.ts'));
    assert.match(backend, /live\.rpc<\{ sessions\?: unknown \}>\('session\.active_list', \{\}\)/, 'the live list is session.active_list');
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /working: roster\.workingIds,/, 'the split hands it to the model');
  });

  test('0.43.0: status dots light — working (blue), waiting (amber), unread (emerald); the read watermark is written again', async () => {
    // isUnread: the 0 watermark is the server's explicit "marked unread"
    assert.equal(isUnread({ last_active: 1_700_000_000, last_read_at: 0 }), true, 'mark-unread (0) is unread');
    assert.equal(isUnread({ last_active: 1_700_000_000, last_read_at: null }), false, 'never tracked stays quiet');
    assert.equal(isUnread({ last_active: 1_700_000_900, last_read_at: 1_700_000_000 }), true, 'newer activity is unread');
    assert.equal(isUnread({ last_active: 1_700_000_000, last_read_at: 1_700_000_900 }), false);

    // sessionDotStateFor: the three lights, in priority order
    const row = { id: 's1', last_active: 1_700_000_900, last_read_at: 1_700_000_900 };
    assert.equal(sessionDotStateFor(row, null, new Set(['s1'])), 'working', 'in the live working set → blue');
    assert.equal(sessionDotStateFor({ ...row, id: 'tip' }, null, new Set(['tip'])), 'working', 'matched on identity');
    assert.equal(sessionDotStateFor(row, new Set(['s1']), new Set(['s1'])), 'needs-input', 'waiting outranks working');
    assert.equal(sessionDotStateFor({ ...row, last_read_at: 0 }, null, new Set(['s1'])), 'unread', 'unread outranks working');
    assert.equal(sessionDotStateFor(row, null, null), 'idle');
    // the aggregate never paints blue: profileRollup ignores `working`
    const roll = profileRollup([row as never], 0, null);
    assert.equal(roll.state, 'idle', 'a working session is not a profile light');

    const lights = read(join('src', 'logic', 'lights.ts'));
    assert.match(lights, /export function sessionDotStateFor\(/, 'the session dot function exists');
    assert.match(lights, /if \(session\.last_read_at === 0\) return true;/, '0 = marked unread');
    const screen = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(screen, /working: colors\.accent,/, 'the split paints working blue');
    assert.match(screen, /const liveWaiting = useMemo<ReadonlySet<string>>/, 'waiting sessions join the live set');
    assert.match(screen, /live: liveWaiting,/, 'and the model receives it');
    assert.match(screen, /working: roster\.workingIds,/, 'plus the working set');
    const roster = read(join('src', 'roster', 'useRoster.ts'));
    assert.match(roster, /row\.status === 'waiting' \? wait : null/, 'active_list waiting → waitingIds');
    assert.match(roster, /waitingIds,/, 'exposed on the roster');
    const feed = read(join('src', 'logic', 'rosterFeed.ts'));
    assert.match(feed, /state: sessionDotStateFor\(session \?\? null, live, working\)/, 'row models carry the new state');

    // the wire: fenced session.mutate with one retry on the fresh fences
    const backend = read(join('src', 'api', 'backend.ts'));
    assert.match(backend, /live\.rpc\('session\.mutate', params\(0\)\)/, 'a sidebar mutation starts fenced at revision 0');
    assert.match(backend, /reason === 'revision_conflict' \|\| reason === 'stale_generation'/, 'a stale fence retries');
    assert.match(backend, /live\.rpc\('session\.mutate', params\(revision, Number\.isFinite\(generation\) \? generation : undefined\)\)/, 'with the fresh revision the refusal carried');
    assert.ok(!/client\.patchFlags\(id, \{ unread/.test(backend), 'no bare PATCH survives for the watermark');
    const dash = read(join('src', 'api', 'dashboard.ts'));
    assert.match(dash, /err\.data && typeof err\.data === 'object'/, 'the rpc error reads the refusal data');
    assert.match(dash, /\.\.\.\(data \? \{ data \} : \{\}\)/, 'and keeps it on the ApiError');

    // behaviour: an fenced mutation that is refused once goes out a second time with the fresh revision
    const mock = createMockDashboard({
      port: 0,
      bearer: DASH_BEARER,
      mutateConflictOnce: { revision: 7, execution_generation: 3 },
    });
    await mock.listen();
    const b = createBackend(settingsFor(mock.url, { apiKey: DASH_BEARER }));
    try {
      await b.markRead('sess-1', '');
      const calls = turnCalls(mock).filter((call) => call.method === 'session.mutate');
      assert.equal(calls.length, 2, 'a stale fence is refused once and retried once — no loop');
      const first = calls[0];
      assert.equal(String(first.params.operation), 'sidebar');
      assert.deepEqual(first.params.payload, { unread: false });
      assert.equal(typeof first.params.request_id, 'string');
      assert.equal(Number(first.params.expected_revision), 0);
      const second = calls[1];
      assert.equal(Number(second.params.expected_revision), 7, 'the retry carries the fresh revision the refusal named');
      assert.equal(Number(second.params.expected_generation), 3, 'and the fresh generation');
      assert.equal(String(second.params.request_id), String(first.params.request_id), 'same request id: an idempotent retry');
    } finally {
      b.dispose();
      await mock.close();
    }
  });

  test('0.44.0: composer keys (hardware Enter sends, ctrl+Enter and on-screen Return newline) and a streaming follow that stays pinned', () => {
    // the pure half of the scroll rule
    assert.equal(scrollAnimationFor({ openNow: false, streaming: true }), 'instant', 'a streaming append must land instantly or it drops the pin');
    assert.equal(scrollAnimationFor({ openNow: false, streaming: false }), 'animated', 'a single appended bubble may animate');
    assert.equal(scrollAnimationFor({ openNow: true, streaming: false }), 'instant', 'the open lands instantly');
    assert.equal(scrollAnimationFor({ openNow: true, streaming: true }), 'instant');

    // the wrapper degrades quietly in the Node runner (no native module)
    __resetKeyCommandsProbe();
    const off = armCtrlEnter(() => undefined);
    assert.equal(typeof off, 'function');
    off();

    const screen = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(screen, /submitBehavior=\{Platform\.OS === 'ios' \? 'submit' : 'newline'\}/, 'iOS submits on Return; Android keeps its newline');
    assert.match(screen, /onSubmitEditing=\{\(\) => \{/, 'Return reaches onSubmitEditing');
    assert.match(screen, /if \(Platform\.OS === 'ios' && softwareKeyboard\.current\) \{\s*appendNewline\(\);/, 'with the on-screen keyboard up, Return is a newline');
    assert.match(screen, /void send\(\);\s*\}\s*\}\s*\/>\s*\n/, 'otherwise it sends');
    assert.match(screen, /Keyboard\.addListener\('keyboardWillShow'/, 'the software keyboard is tracked on iOS');
    assert.match(screen, /Keyboard\.addListener\('keyboardWillHide'/, '…and its hide');
    assert.match(screen, /useEffect\(\(\) => armCtrlEnter\(appendNewline\), \[appendNewline\]\);/, 'hardware Shift+Return appends a newline');
    assert.match(screen, /const next = `\$\{draftRef\.current\}\\n`;/, 'the newline is a real "\\n" on the draft');
    assert.match(screen, /scrollAnimationFor\(\{ openNow, streaming \}\) === 'animated'/, 'the follow uses the pure animation rule');
    assert.match(screen, /if \(intent === 'end'\) \{\s*\n\s*listRef\.current\?\.scrollToEnd\(\{ animated: scrollAnimationFor/, 'one call site still');
    // the prior auto-scroll guarantees survive
    assert.match(screen, /markTurnAppended\(\);\s*\n\s*setLive\(\(prev\) =>/, 'a streamed delta still marks an append');
    assert.match(screen, /onContentSizeChange=\{\(_width, height\) => \{/, 'the size-change listener is the consumer');

    // the native module: a UIKeyCommand for ctrl+Return on the key window
    const swift = read(join('modules', 'key-commands', 'ios', 'KeyCommandsModule.swift'));
    assert.match(swift, /UIKeyCommand\(input: command, modifierFlags: flags, action: action\)/, 'a UIKeyCommand is built');
    assert.match(swift, /KeyCommandsModule\.install\(command: "\\r", flags: \.shift,/, 'Shift+Return on return');
    assert.match(swift, /root\.addKeyCommand\(cmd\)/, 'attached to the root view controller');
    assert.match(swift, /Name\("KeyCommands"\)/, 'the module name matches the JS lookup');
    assert.match(swift, /Events\("onKeyCombo"\)/, 'and its event');
    const pod = read(join('modules', 'key-commands', 'ios', 'KeyCommands.podspec'));
    assert.match(pod, /s\.dependency 'ExpoModulesCore'/, 'depends on the Expo module core');
    const cfg = JSON.parse(read(join('modules', 'key-commands', 'expo-module.config.json'))) as { platforms?: string[]; apple?: { modules?: string[] } };
    assert.deepEqual(cfg.platforms, ['apple'], 'iOS only');
    assert.deepEqual(cfg.apple?.modules, ['KeyCommandsModule'], 'exports the Swift class');
    const wrap = read(join('src', 'logic', 'keyCommands.ts'));
    assert.match(wrap, /requireOptionalNativeModule\('KeyCommands'\)/, 'loaded optionally');
  });

  test('0.45.0: folder filter replaces the profile filter; folder × groups list the right sessions', () => {
    const mk = (id: string, profile: string, extra: Record<string, unknown> = {}) =>
      ({
        id,
        profile,
        title: `S ${id}`,
        preview: `p ${id}`,
        source: 'app',
        last_active: 1_700_000_100,
        last_read_at: 1_700_000_200,
        ...extra,
      }) as never as FeedSession;
    const sessions = [mk('a1', 'alpha'), mk('a2', 'alpha'), mk('a3', 'alpha'), mk('b1', 'beta')];
    const groups = {
      alpha: {
        groups: [{ id: 'g1', name: 'G1', apropos: false, color: null }],
        members: { a1: 'g1', a2: 'g1' },
        order: ['g1'],
        collapsed: [],
      },
    } as never;

    // A folder holding only alpha: alpha's box and loose session, nothing from beta.
    const folder = buildSplitList({ profile: null, onlyProfiles: ['alpha'], sessions, sessionGroups: groups });
    const box = folder.items.find((x) => x.kind === 'groupbox') as unknown as { buckets: { sessions: { id: string }[] }[] };
    assert.ok(box, 'the session group box is drawn inside the folder view');
    assert.deepEqual(box.buckets.flatMap((b) => b.sessions.map((m) => m.id)).sort(), ['a1', 'a2'], 'its members are the group\'s');
    const drawn = folder.items.filter((x) => x.kind === 'session').map((x) => (x as unknown as { model: { id: string } }).model.id).sort();
    assert.deepEqual(drawn, ['a3'], 'the loose session is listed; beta is not');
    assert.ok(!folder.items.some((x) => x.kind === 'session' && (x as unknown as { model: { profile: string } }).model.profile === 'beta'), 'other profiles absent');

    // Closing the folder (no filter) restores everything, group intact.
    const all = buildSplitList({ profile: null, onlyProfiles: null, sessions, sessionGroups: groups });
    const ids = all.items.filter((x) => x.kind === 'session').map((x) => (x as unknown as { model: { id: string } }).model.id).sort();
    assert.deepEqual(ids, ['a3', 'b1'], 'the unfiltered list shows every loose session again');
    assert.ok(all.items.some((x) => x.kind === 'groupbox'), 'and the group box survives the round trip');

    // The screen drops the profile filter when a folder is chosen (folder wins) and toggles the filter.
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /profile: mode === 'focus' \|\| folderFilter \? null : active,/, 'folder selection replaces the profile filter');
    assert.match(split, /setFolderFilter\(\(current\) => \(current === id \? null : id\)\)/, 'a folder tap opens/closes the filter');
  });

  test('0.45.0: bucket priority — working beats unread; the server unread flag wins over the watermark', () => {
    const mk = (id: string, extra: Record<string, unknown> = {}) =>
      ({ id, profile: 'work', title: id, preview: 'p', source: 'app', last_active: 1_700_000_100, last_read_at: 1_700_000_000, ...extra }) as never as FeedSession;
    // unread by watermark, yet listed as working: it belongs in the Running dock.
    const session = mk('s1');
    const running = buildSplitList({ profile: 'work', sessions: [session], working: new Set(['s1']) });
    assert.deepEqual(running.running.map((m) => m.id), ['s1'], 'a working session is Running even when its watermark says unread');
    assert.ok(!running.items.some((x) => x.kind === 'session'), 'and it is not also listed below');
    const idleRead = buildSplitList({ profile: 'work', sessions: [session], working: new Set(['other']) });
    assert.deepEqual(idleRead.running, [], 'not working -> no dock');
    assert.deepEqual(idleRead.items.filter((x) => x.kind === 'session').length, 1);

    // the server's own row flag first, the watermark maths only as fallback
    assert.equal(isUnread({ unread: true, last_active: 1_700_000_000, last_read_at: 1_700_000_900 }), true, 'server unread true wins');
    assert.equal(isUnread({ unread: false, last_active: 1_700_000_900, last_read_at: 1_700_000_000 }), false, 'server unread false wins');
    assert.equal(isUnread({ last_active: 1_700_000_900, last_read_at: 1_700_000_000 }), true, 'no flag -> watermark maths');
  });

  test('0.45.0: the main list is docked, the rail sits in a fixed header slot, the list slides, chat taps never retract it', () => {
    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /const overlay = mode === 'focus' && focusView !== 'hidden';/, 'the retract catcher exists only in focus');
    assert.match(split, /if \(mode === 'main'\) return;\s*\n\s*setFocusView/, 'tapping the chat no longer collapses main\'s list');
    assert.match(split, /const TOOLBAR_H = 44;/, 'one header height constant');
    assert.match(split, /<View style=\{styles\.headerSlot\}>/, 'main always has the header slot above the rail');
    assert.match(split, /const mainLeftWidth = Animated\.add\(railW, Animated\.multiply\(listAnim, listW\)\);/, 'the left box width follows the slide');
    assert.match(split, /const listSlide = listAnim\.interpolate\(\{ inputRange: \[0, 1\], outputRange: \[-Math\.max\(listW, 1\), 0\] \}\);/, 'and the list translates in');
    assert.match(split, /useNativeDriver: false,\s*\n\s*\}\)\.start\(\);/, 'the width animation runs on the JS driver');
    assert.match(split, /styles\.leftClip/, 'the box clips the sliding list');
    assert.match(split, /height: TOOLBAR_H,/, 'toolbar height equals the slot height');
  });

  test('0.45.0: one live work bubble, island composer, rail panel buttons + PanelSheet, the live probe, Shift+Return', () => {
    const screen = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(screen, /const LIVE_WORK_KEY = 'live-work';/, 'one live work bubble key');
    assert.match(screen, /\{liveWorkOpen \? \(/, 'server reasoning card is gone; the merged live card gates');
    assert.ok(!/\{liveReasoning \? \(\s*<View style=\{styles\.reasoningCard\}>/.test(screen), 'no separate live reasoning card');
    assert.ok(!/\{liveTools\.length \? \(\s*<View style=\{styles\.runCard\}>/.test(screen), 'no separate live tools card');
    assert.match(screen, /\{live && \(liveReasoning \|\| liveTools\.length\) \? \(/, 'the single bubble appears as soon as thinking or a tool lands');
    // island
    assert.match(screen, /borderRadius: 22,/, 'the composer field is a pill');
    assert.match(screen, /width: 40,\s*\n\s*height: 40,\s*\n\s*marginBottom: 2,\s*\n\s*borderRadius: 20,/, 'the send button is round');
    // panel
    const rail = read(join('src', 'perso', 'PersoRail.tsx'));
    assert.match(rail, /onOpenPanel\?: \(tab: 'execution' \| 'artifacts' \| 'routines'\) => void;/, 'the rail takes the panel opener');
    assert.match(rail, /\['routines', 'timer-outline', 'Routines'\]/, 'Routines button');
    assert.match(rail, /\['artifacts', 'albums-outline', 'Artifacts'\]/, 'Artifacts button');
    assert.match(rail, /\['execution', 'git-network-outline', 'Execution'\]/, 'Execution button');
    const panel = read(join('src', 'PanelSheet.tsx'));
    assert.match(panel, /backend\s*\n?\s*\.cronJobs/, 'Routines read /api/cron/jobs via the backend');
    assert.match(panel, /No Execution Activity/, 'Execution empty state from the Android app');
    const backendTs = read(join('src', 'api', 'backend.ts'));
    assert.match(backendTs, /cronJobs\(profile = 'all'\)/, 'the dashboard backend implements cronJobs');
    assert.match(read(join('src', 'api', 'dashboard.ts')), /\/api\/cron\/jobs/, 'and calls the cron route');
    // live probe
    const settings = read(join('app', 'settings.tsx'));
    assert.match(settings, /liveStatusProbe/, 'Settings shows the live-status probe');
    const roster = read(join('src', 'roster', 'useRoster.ts'));
    assert.match(roster, /noteLiveProbe\(\{ at: Date\.now\(\), ok: true/, 'the poll records what active_list answered');
    // Shift+Return
    const swift = read(join('modules', 'key-commands', 'ios', 'KeyCommandsModule.swift'));
    assert.match(swift, /flags: \.shift,/, 'the key command is Shift+Return now');
    assert.ok(!/flags: \.control,/.test(swift), 'Control is gone');
  });

  test('0.45.0: command palette — catalog rows carry descriptions, search matches name AND description, catalog is queried', () => {
    const payload = {
      categories: [
        { name: 'Session', pairs: [['/compact', 'Compress the conversation'], ['/resume', 'Switch to another session']] },
        { name: 'Model', pairs: [['/model', 'Pick the model and effort']] },
      ],
    };
    const rows = paletteFromCatalog(payload);
    assert.deepEqual(rows.map((r) => r.item.display), ['/compact', '/resume', '/model'], 'every command, categories in order');
    assert.deepEqual(rows.map((r) => r.group), ['Session', 'Session', 'Model'], 'category as the group');
    assert.equal(rows[0].item.meta, 'Compress the conversation', 'description is the row tooltip line');
    assert.deepEqual(filterPalette(rows, 'mod').map((r) => r.item.display), ['/model'], 'name search');
    assert.deepEqual(filterPalette(rows, 'compress').map((r) => r.item.display), ['/compact'], 'description search too');
    assert.deepEqual(filterPalette(rows, '/resu').map((r) => r.item.display), ['/resume'], 'a typed slash still matches');
    assert.equal(filterPalette(rows, '').length, 3, 'empty search lists all');
    assert.deepEqual(paletteFromCatalog({ pairs: [['/x', 'desc x']] }).map((r) => r.item.display), ['/x'], 'flat pairs fallback');

    const backendTs = read(join('src', 'api', 'backend.ts'));
    assert.match(backendTs, /live\.rpc\('commands\.catalog'/, 'the catalog rides commands.catalog');
    const screen = read(join('src', 'thread', 'ThreadScreen.tsx'));
    assert.match(screen, /backend\s*\n?\s*\.commandsCatalog\(sessionId, profile\)/, 'the thread fetches it once per session');
    assert.match(screen, /filterPalette\(catalog, query\.slice\(1\)\)/, 'typing filters the catalog locally');
  });

  test('0.30.0: one-screen sign-in — address, one button, the dashboard, "Continuar na app"', () => {
    const signIn = read(join('src', 'connect', 'SignIn.tsx'));
    assert.match(signIn, /pairPageUrl\(checked\.value, settings\.deviceLabel\), 'personae:\/\/connect'\)/, 'opens the in-app pairing page with the app=1 flag');
    assert.match(signIn, /redeemPairing\(link\)/, 'the returned deep link is redeemed');
    assert.match(signIn, /update\(settingsAfterPairing\(settings, paired\)\)/, 'and the device token is stored');
    assert.match(signIn, /t\.connect\.signInButton/, 'the one button');
    assert.ok(!/wizardSteps|scanning|setScanning|<CameraView|pasteLink/.test(signIn), 'no service step, QR scanner or paste field');

    const screen = read(join('app', 'settings.tsx'));
    assert.match(screen, /<SignIn \/>/, 'Settings carries the one-screen sign-in inline');
    assert.ok(!/onPress=\{\(\) => setPage\('gateway'\)\}/.test(screen), 'the old jump to the gateway wizard is gone from that card');
    assert.ok(!/router\.push\('\/connect'\)/.test(screen), 'never a push to the wizard route (0.7.0 rule)');
    assert.match(screen, /t\.settings\.backendSignedIn\(form\.baseUrl\)/, 'the card says whether a backend is signed in');

    const split = read(join('src', 'split', 'SplitScreen.tsx'));
    assert.match(split, /<SignIn \/>/, 'the split empty state is the same component');

    for (const lang of ['en', 'pt'] as const) {
      const table = stringsFor(lang);
      assert.ok(table.connect.signInAddress.length > 0, `${lang}: connect.signInAddress exists`);
      assert.ok(table.connect.signInButton.length > 0, `${lang}: connect.signInButton exists`);
      assert.ok(table.split.collapseList.length > 0, `${lang}: split.collapseList exists`);
      assert.ok(table.settings.backendSignIn.length > 0, `${lang}: settings.backendSignIn exists`);
    }
    assert.notEqual(stringsFor('en').split.emptyTitle, stringsFor('pt').split.emptyTitle, 'both tables carry real copy');

    const wizard = read(join('src', 'connect', 'Wizard.tsx'));
    assert.match(wizard, /\{loopbackAvailable\(\) \? \(/, 'the loopback sign-in exists only where the module does');
    assert.match(wizard, /import \{ loopbackAvailable/, 'and the check is the module probe, not Platform.OS');
  });

}

// ─────────────────────────────────────────────────────── report ──
  let index = 0;
  for (const item of tests) {
    index += 1;
    try {
      await item.fn();
      process.stdout.write(`ok ${index} - ${item.name}\n`);
    } catch (error) {
      failures += 1;
      process.stdout.write(`not ok ${index} - ${item.name}\n`);
      process.stdout.write(`  ${(error as Error).message.split('\n').join('\n  ')}\n`);
    }
  }
  live.close?.();
  await dashboard.close();
  await rich.close();
  await broken.close();
  await gateway.close();
  process.stdout.write(`\n${tests.length - failures}/${tests.length} passed, ${failures} failed\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
