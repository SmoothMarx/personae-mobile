/**
 * React glue for the options-sync client (src/sync/uiSync.ts): one instance per (address, key),
 * started once the roster prefs are loaded. The sync never blocks the roster: every failure leaves
 * the phone exactly where 0.5.0 was — local-only.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RosterPrefs } from '../rosterPrefs';
import { normalizeSections } from '../logic/sections';
import { SESSION_GROUPS_SYNC_KEY, normalizeSessionGroups } from '../logic/sessionGroups';
import { normalizeColours } from '../rosterPrefs';
import { APROPOS_SYNC_KEY, normalizeApropos } from '../logic/aproposMarks';
import { SESSION_SORT_SYNC_KEY, normalizeSessionSort } from '../logic/sessionSort';
import { FILTERS_SYNC_KEY, normalizeFilters } from '../logic/rosterFilters';
import { SESSION_ORDER_SYNC_KEY, normalizeSessionOrder } from '../logic/sessionOrder';
import { DRAFTS_SYNC_KEY, type DraftModel } from '../logic/drafts';
import { draftStore } from '../drafts';
import { FOCUS_SYNC_KEY, type FocusDoc, type FocusOp } from '../focus/model';
import { focusStore } from '../focus/store';
import { storeGet, storeSet } from '../storage';
import {
  createUiSync,
  httpRemote,
  writeFocusOp,
  writeSectionsOp,
  writeSessionOrderOp,
  type FocusWriteResult,
  type Obj,
  type SectionsOp,
  type SectionsWriteResult,
  type SyncKey,
  type SyncMeta,
  type SyncStatus,
  type UiSync,
} from './uiSync';

export const SYNC_META_STORE_KEY = 'personae.sync.meta.v1';

/** Every shared key the phone renders, read out of the roster prefs. */
export function sharedFromPrefs(
  prefs: RosterPrefs,
  drafts: DraftModel = draftStore.snapshot(),
  focus: FocusDoc = focusStore.snapshot(),
): Record<SyncKey, Obj> {
  return {
    'sections-v1': prefs.sections as unknown as Obj,
    'session-colors-v1': prefs.colours.sessions as Obj,
    // 0.9.0 C: the same document the desktop pane writes, so filing a session here files it there.
    'session-groups-v1': prefs.sessionGroups as unknown as Obj,
    // 0.17.0 — SESSION sort { profile: mode }. Written as stored: the normaliser already ran on load
    // and on adopt, so what travels is a legal document and the pane can read it unchanged.
    'session-sort-v1': prefs.sessionSort as unknown as Obj,
    // 0.17.0 — FILTERS. The stored value IS the wire shape (kind / activity / profiles / hidden).
    'filters-v1': prefs.filters as unknown as Obj,
    // 0.18.0 — READ-ONLY. The phone has no session drag, so the pane's order is consumed and never
    // authored (`buildPut` refuses it). Normalised on load/adopt, so what reads here is legal.
    'session-order-v1': prefs.sessionOrder as unknown as Obj,
    // 0.18.0 — DRAFTS live in their own store, not in the prefs: they change per keystroke and must not
    // drag a whole prefs object through React on every character. The snapshot is the same document.
    'drafts-v1': drafts as unknown as Obj,
    // 0.22.0 — ENTRY-WISE. The phone can create a link now, but only one entry at a time: this value
    // is here so the sync can ADOPT it, and `buildPut` refuses to emit it as a document. The write goes
    // through `writeAproposLink`, which reads the desk's document first.
    'apropos-v1': prefs.apropos as unknown as Obj,
    // 0.28.0 — ENTRY-WISE. The Focus (Target) list lives in its own store, in the server's own shape
    // (`{ "<profile>:<sessionId>": {profile, sessionId, addedAt, dueAt} }`). This value is here so the
    // sync can ADOPT it; `buildPut` refuses it as a document and the push is `writeFocusOp`.
    [FOCUS_SYNC_KEY]: focus as unknown as Obj,
  };
}

/** Apply a server value to the prefs, through the same normalisers a local load uses. */
export function applyShared(prefs: RosterPrefs, key: SyncKey, value: Obj): RosterPrefs {
  if (key === 'sections-v1') return { ...prefs, sections: normalizeSections(value) };
  // 0.9.0 C — the desktop's slice lands through the same normaliser a local load uses, so a malformed
  // heading from another client degrades to the flat list rather than to a crash.
  if (key === SESSION_GROUPS_SYNC_KEY) return { ...prefs, sessionGroups: normalizeSessionGroups(value) };
  // 0.17.0 — a mode the pane no longer knows (or a hand-edited blob) drops to the default per profile;
  // an unknown kind/activity axis drops to `all`. Neither can throw.
  if (key === SESSION_SORT_SYNC_KEY) return { ...prefs, sessionSort: normalizeSessionSort(value) };
  if (key === FILTERS_SYNC_KEY) return { ...prefs, filters: normalizeFilters(value) };
  // 0.18.0 — READ-ONLY, adopted: the pane's drag order, applied through the total normaliser so a
  // malformed blob degrades to "no saved order" (and `manual` then leaves the list alone) rather than
  // to a thrown error or a guessed sequence.
  if (key === SESSION_ORDER_SYNC_KEY) return { ...prefs, sessionOrder: normalizeSessionOrder(value) };
  // 0.18.0 — drafts are NOT prefs: they live in `src/drafts.ts` and the roster routes this key to
  // `draftStore.adopt` before it ever reaches `applyShared`. Handled explicitly rather than falling
  // through, because the fallthrough below is the COLOURS branch and a draft document must never be
  // read as a colour map.
  if (key === DRAFTS_SYNC_KEY) return prefs;
  // 0.28.0 — the Focus list is NOT prefs either: it lives in `src/focus/store.ts`, and the roster
  // routes this key to `focusStore.adopt` before it ever reaches `applyShared`. Explicit, because the
  // fallthrough below is the COLOURS branch and a focus document must never be read as a colour map.
  if (key === FOCUS_SYNC_KEY) return prefs;
  // Adopted from the desktop; the marks redraw from it, and nothing here is ever pushed back.
  if (key === APROPOS_SYNC_KEY) return { ...prefs, apropos: normalizeApropos(value) };
  // The one remaining key: `session-colors-v1`.
  if (key !== 'session-colors-v1') return prefs;
  const colours = normalizeColours({ ...prefs.colours, sessions: value });
  return { ...prefs, colours: { ...prefs.colours, sessions: colours.sessions } };
}

export function useUiSync(opts: {
  enabled: boolean;
  baseUrl: string;
  token: string;
  prefsReady: boolean;
  prefs: RosterPrefs;
  onRemote: (key: SyncKey, value: Obj) => void;
}): {
  sync: React.MutableRefObject<UiSync | null>;
  status: SyncStatus;
  /**
   * 0.23.2 — the ONLY way this surface writes `sections-v1`. It reads the desk's document, applies one
   * op to it and writes it back, so a section id this phone has never seen survives the write. Returns
   * `null` when there is nothing to write with (not configured yet) rather than throwing at a caller
   * that is in the middle of a tap handler.
   */
  writeSections: (op: SectionsOp) => Promise<SectionsWriteResult | null>;
  /**
   * 0.28.0 — the ONLY way this surface writes `focus-v1`. Like `writeSections`, it reads the desk's
   * document, applies one op to it and writes back only what changed (entry-wise, tombstones on a
   * removal). `null` when the sync is not configured yet.
   */
  writeFocus: (op: FocusOp) => Promise<FocusWriteResult | null>;
  /** 0.39.0 — the only way this surface writes `session-order-v1` (the iPad's session drag). */
  writeSessionOrder: (profile: string, ids: readonly string[]) => Promise<SectionsWriteResult | null>;
} {
  const sync = useRef<UiSync | null>(null);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const prefsRef = useRef(opts.prefs);
  prefsRef.current = opts.prefs;
  const onRemoteRef = useRef(opts.onRemote);
  onRemoteRef.current = opts.onRemote;

  useEffect(() => {
    if (!opts.enabled || !opts.prefsReady || !opts.baseUrl || !opts.token) return;
    const instance = createUiSync({
      remote: httpRemote(opts.baseUrl, opts.token),
      loadMeta: async () => {
        const raw = await storeGet(SYNC_META_STORE_KEY);
        try {
          return raw ? (JSON.parse(raw) as SyncMeta) : null;
        } catch {
          return null;
        }
      },
      saveMeta: (meta) => storeSet(SYNC_META_STORE_KEY, JSON.stringify(meta)),
      // What the phone is ACTUALLY showing — `absorb` needs this to tell "the server moved" from
      // "this phone never applied it" (0.15.1).
      local: () => sharedFromPrefs(prefsRef.current),
      onRemote: (key, value) => onRemoteRef.current(key, value),
    });
    sync.current = instance;
    void instance.start(sharedFromPrefs(prefsRef.current)).then(setStatus).catch(() => setStatus('offline'));
    return () => {
      instance.dispose();
      if (sync.current === instance) sync.current = null;
    };
  }, [opts.enabled, opts.prefsReady, opts.baseUrl, opts.token]);

  /**
   * The writer takes the same address and token the sync instance would use. Deliberately NOT routed
   * through the sync instance: like `writeAproposLink`, it must READ before it writes, and a queued
   * whole-document batch is exactly what it must never become.
   */
  const writeSections = useCallback(
    async (op: SectionsOp) => {
      const baseUrl = opts.baseUrl;
      const token = opts.token;
      if (!opts.enabled || !baseUrl || !token) return null;
      return writeSectionsOp(httpRemote(baseUrl, token), op);
    },
    [opts.enabled, opts.baseUrl, opts.token],
  );

  /** 0.28.0 — the one writer of `focus-v1`, read-merge-write like `writeSections`. */
  const writeFocus = useCallback(
    async (op: FocusOp) => {
      const baseUrl = opts.baseUrl;
      const token = opts.token;
      if (!opts.enabled || !baseUrl || !token) return null;
      return writeFocusOp(httpRemote(baseUrl, token), op);
    },
    [opts.enabled, opts.baseUrl, opts.token],
  );

  const writeSessionOrder = useCallback(
    async (profile: string, ids: readonly string[]) => {
      const baseUrl = opts.baseUrl;
      const token = opts.token;
      if (!opts.enabled || !baseUrl || !token) return null;
      return writeSessionOrderOp(httpRemote(baseUrl, token), profile, ids);
    },
    [opts.enabled, opts.baseUrl, opts.token],
  );

  return { sync, status, writeSections, writeFocus, writeSessionOrder };
}
