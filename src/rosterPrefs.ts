/**
 * Every roster preference, behind ONE module (§4).
 *
 * Groups, the expanded set, hidden profiles and colours are the pane's own local layout on the
 * desktop (`messenger-sections-v1`, `messenger-expanded-v1`, …): no network route owns them yet.
 * The gateway-side store that will eventually own them (PLAN-UI.md §6, "S1") is out of scope for
 * 0.5.0 — but the *backing* is not allowed to leak into the screens, so nothing outside this file
 * knows whether the data comes from secure-store, AsyncStorage or a server. Replacing the backing
 * means editing this module alone.
 *
 * Keys are deliberately one-per-concept and named after the plugin's own, so the future server
 * store maps 1:1 instead of needing a translation layer:
 *
 *   personae.sections.v1   ← messenger-sections-v1
 *   personae.expanded.v1   ← messenger-expanded-v1
 *   personae.hidden.v1     ← (the pane's hidden set; there it is core's `hidden` flag)
 *   personae.colours.v1    ← messenger-session-colors-v1 + the Bots store's profile colour
 */

import { SECTIONS_STORE_KEY, normalizeSections, type SectionsModel } from './logic/sections';
import {
  SESSION_GROUPS_STORE_KEY,
  normalizeSessionGroups,
  type SessionGroupsModel,
} from './logic/sessionGroups';
import { storeGet, storeSet } from './storage';
import type { ColourModel } from './logic/rosterFeed';
import { normalizeApropos, type AproposModel } from './logic/aproposMarks';
import {
  SESSION_SORT_STORE_KEY,
  normalizeSessionSort,
  type SessionSortModel,
} from './logic/sessionSort';
import { DEFAULT_FILTERS, FILTERS_STORE_KEY, normalizeFilters, type RosterFilters } from './logic/rosterFilters';
import {
  SESSION_ORDER_STORE_KEY,
  normalizeSessionOrder,
  type SessionOrderModel,
} from './logic/sessionOrder';

export const EXPANDED_STORE_KEY = 'personae.expanded.v1';
export const HIDDEN_STORE_KEY = 'personae.hidden.v1';
export const COLOURS_STORE_KEY = 'personae.colours.v1';
export const LABELS_STORE_KEY = 'personae.labels.v1';
/** Adopted from the desktop's `apropos-v1`; cached so the marks survive a cold start offline. */
export const APROPOS_STORE_KEY = 'personae.apropos.v1';
// 0.17.0 — `SESSION_SORT_STORE_KEY` and `FILTERS_STORE_KEY` (declared in the two `logic/` modules) are
// the cold-start caches for the shared documents this release adds. A phone that starts offline must
// come back with the user's own sort and filters rather than the defaults.

/**
 * The palette. A fixed set (never a free colour picker): the plugin validates against its own
 * swatch list, and a fixed set is what keeps a session's tint readable against the dark theme.
 * Eight hues plus "none" — "no fill is always an option: the status dot still carries the identity".
 */
export const SWATCHES = [
  '#4c8dff',
  '#3fb950',
  '#d29922',
  '#f85149',
  '#a371f7',
  '#39c5cf',
  '#db61a2',
  '#e3793a',
] as const;

export type RosterPrefs = {
  sections: SectionsModel;
  /** Only OPEN profiles are stored: closed is the default (plugin.js:301-316). */
  expanded: Record<string, true>;
  hidden: string[];
  /**
   * Apropos LINKS, adopted from the desktop through `apropos-v1`.
   *
   * The phone authors ONE entry now (0.22.0): a child it starts from a session is recorded with an
   * entry-wise write, and the document then arrives back here like any other adopted value, so a row
   * can draw ◆ (member of an Apropos group) or ↳ (generated child) the way the pane does.
   */
  apropos: AproposModel;
  colours: ColourModel;
  /**
   * A phone-local display name per profile.
   *
   * Why it is local, and not a rename: the dashboard's `PATCH /api/profiles/{name}` is read
   * (`web_routers/profiles.py:951`) and it does something far heavier than rename a label — it stops
   * the running gateway, **renames the profile's directory on disk** and regenerates its wrapper
   * script. Wiring that behind a long-press on a phone would be a destructive host action wearing a
   * rename's clothes, so the profile menu labels this verb as this-phone-only and stores a local
   * label here instead. Saying so is the honest option; the alternative was a silent directory move.
   */
  labels: Record<string, string>;
  /**
   * 0.9.0 C — session groups: which SESSIONS are filed under which user-authored heading. The same
   * document the desktop pane keeps in `messenger-session-groups-v1`, so a slice written here is a
   * slice the desktop reads (and vice versa). See `src/logic/sessionGroups.ts`.
   */
  sessionGroups: SessionGroupsModel;
  /**
   * 0.17.0 — SESSION sort, per profile (`session-sort-v1`). A DIFFERENT vocabulary from
   * `sections.sort` above: that one orders profile rows, this one orders the sessions underneath a
   * profile. See `src/logic/sessionSort.ts`.
   */
  sessionSort: SessionSortModel;
  /**
   * 0.18.0 — a profile's SAVED SESSION ORDER (`session-order-v1`), adopted from the desktop pane and
   * never written back. It is the document `manual` sorts by: without it `manual` was a mode that could
   * be selected and read back but changed nothing. See `src/logic/sessionOrder.ts`.
   */
  sessionOrder: SessionOrderModel;
  /**
   * 0.17.0 — the roster's filters (`filters-v1`): kind / activity / profiles / hidden, three
   * independent axes. Defaults are the identity, so an untouched install lists exactly what 0.16.0
   * listed. See `src/logic/rosterFilters.ts`.
   */
  filters: RosterFilters;
};

export const EMPTY_PREFS: RosterPrefs = {
  sections: normalizeSections(null),
  expanded: {},
  hidden: [],
  colours: { profiles: {}, sessions: {}, groups: {} },
  labels: {},
  sessionGroups: {},
  apropos: {},
  sessionSort: {},
  sessionOrder: {},
  filters: DEFAULT_FILTERS,
};

/**
 * Anything truthy opens the row (`{zulu: 'yes'}` is a yes); everything else is dropped, so a blob
 * that once held `false` for every profile the user ever tried does not grow without bound.
 */
export function normalizeExpanded(value: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [name, open] of Object.entries(value as Record<string, unknown>)) {
      if (open) out[String(name)] = true;
    }
  }
  return out;
}

export function normalizeHidden(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const name = String(entry ?? '').trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Tolerates a missing/partial model: an unknown swatch becomes no colour rather than a raw string. */
export function normalizeColours(value: unknown): ColourModel {
  const out: ColourModel = { profiles: {}, sessions: {}, groups: {} };
  if (!value || typeof value !== 'object') return out;
  const source = value as Record<string, unknown>;
  const profiles = source.profiles;
  if (profiles && typeof profiles === 'object') {
    for (const [name, colour] of Object.entries(profiles as Record<string, unknown>)) {
      if (colour) out.profiles[String(name)] = String(colour);
    }
  }
  const sessions = source.sessions;
  if (sessions && typeof sessions === 'object') {
    for (const [name, map] of Object.entries(sessions as Record<string, unknown>)) {
      if (!map || typeof map !== 'object') continue;
      const inner: Record<string, string> = {};
      for (const [sessionId, colour] of Object.entries(map as Record<string, unknown>)) {
        if (colour) inner[String(sessionId)] = String(colour);
      }
      if (Object.keys(inner).length) out.sessions[String(name)] = inner;
    }
  }
  const groups = source.groups;
  if (groups && typeof groups === 'object') {
    for (const [id, colour] of Object.entries(groups as Record<string, unknown>)) {
      if (colour) out.groups![String(id)] = String(colour);
    }
  }
  return out;
}

function parse<T>(raw: string | null, fallback: T, read: (value: unknown) => T): T {
  if (!raw) return fallback;
  try {
    return read(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

/** A local display name: a trimmed non-empty string, or nothing at all. */
export function normalizeLabels(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [name, label] of Object.entries(value as Record<string, unknown>)) {
      const clean = String(label ?? '').trim();
      if (name && clean) out[String(name)] = clean;
    }
  }
  return out;
}

/** One read of every key. A corrupt blob degrades to the default rather than crashing the roster. */
export async function loadRosterPrefs(): Promise<RosterPrefs> {
  const [sectionsRaw, expandedRaw, hiddenRaw, coloursRaw, labelsRaw, groupsRaw, aproposRaw, sessionSortRaw, filtersRaw, sessionOrderRaw] = await Promise.all([
    storeGet(SECTIONS_STORE_KEY),
    storeGet(EXPANDED_STORE_KEY),
    storeGet(HIDDEN_STORE_KEY),
    storeGet(COLOURS_STORE_KEY),
    storeGet(LABELS_STORE_KEY),
    storeGet(SESSION_GROUPS_STORE_KEY),
    storeGet(APROPOS_STORE_KEY),
    storeGet(SESSION_SORT_STORE_KEY),
    storeGet(FILTERS_STORE_KEY),
    // 0.18.0 — adopted from the desktop pane's drag; absent on a 0.17.x install, which reads as "no
    // saved order" and therefore leaves `manual` behaving exactly as it did.
    storeGet(SESSION_ORDER_STORE_KEY),
  ]);
  return {
    sections: parse(sectionsRaw, EMPTY_PREFS.sections, normalizeSections),
    expanded: parse(expandedRaw, {}, normalizeExpanded),
    hidden: parse(hiddenRaw, [], normalizeHidden),
    colours: parse(coloursRaw, EMPTY_PREFS.colours, normalizeColours),
    labels: parse(labelsRaw, {}, normalizeLabels),
    // A 0.8.0 install has no such key at all and loads as "no groups", which renders the flat list.
    sessionGroups: parse(groupsRaw, {}, normalizeSessionGroups),
    // Adopted, never authored: a 0.14.x install has no links and loads as "none", which marks nothing.
    apropos: parse(aproposRaw, {}, normalizeApropos),
    // A 0.16.x install has neither key: no sort (activity) and no filters (the identity list).
    sessionSort: parse(sessionSortRaw, {}, normalizeSessionSort),
    sessionOrder: parse(sessionOrderRaw, {}, normalizeSessionOrder),
    filters: parse(filtersRaw, DEFAULT_FILTERS, normalizeFilters),
  };
}

/** One write per key. */
export async function saveRosterPrefs(prefs: RosterPrefs): Promise<void> {
  await Promise.all([
    storeSet(SECTIONS_STORE_KEY, JSON.stringify(prefs.sections)),
    storeSet(EXPANDED_STORE_KEY, JSON.stringify(prefs.expanded)),
    storeSet(HIDDEN_STORE_KEY, JSON.stringify(prefs.hidden)),
    storeSet(COLOURS_STORE_KEY, JSON.stringify(prefs.colours)),
    storeSet(LABELS_STORE_KEY, JSON.stringify(prefs.labels)),
    storeSet(SESSION_GROUPS_STORE_KEY, JSON.stringify(prefs.sessionGroups)),
    storeSet(APROPOS_STORE_KEY, JSON.stringify(prefs.apropos)),
    storeSet(SESSION_SORT_STORE_KEY, JSON.stringify(prefs.sessionSort)),
    storeSet(SESSION_ORDER_STORE_KEY, JSON.stringify(prefs.sessionOrder)),
    storeSet(FILTERS_STORE_KEY, JSON.stringify(prefs.filters)),
  ]);
}

/** Set (or clear, with a null/blank value) the local display name for a profile. */
export function setProfileLabel(prefs: RosterPrefs, profile: string, label: string | null): RosterPrefs {
  const labels = { ...prefs.labels };
  const clean = String(label ?? '').trim();
  if (clean) labels[profile] = clean;
  else delete labels[profile];
  return { ...prefs, labels };
}

/** The label a row paints: the user's own local name first, then whatever the surface said. */
export function labelFor(prefs: RosterPrefs, profile: string, fallback: string): string {
  const local = prefs.labels[profile];
  return local || fallback;
}

// ── expansion: a per-profile SET, several may be open at once (R2) ──

export function expandedNames(prefs: RosterPrefs): string[] {
  return Object.keys(prefs.expanded).filter((name) => prefs.expanded[name]);
}

export function isExpanded(prefs: RosterPrefs, profile: string): boolean {
  return Boolean(prefs.expanded[profile]);
}

export function toggleExpanded(prefs: RosterPrefs, profile: string): RosterPrefs {
  const expanded = { ...prefs.expanded };
  if (expanded[profile]) delete expanded[profile];
  else expanded[profile] = true;
  return { ...prefs, expanded };
}

/** Open these profiles without closing the others (what a search hit does). */
export function expandAll(prefs: RosterPrefs, profiles: string[]): RosterPrefs {
  if (!profiles.length) return prefs;
  const expanded = { ...prefs.expanded };
  for (const profile of profiles) expanded[profile] = true;
  return { ...prefs, expanded };
}

// ── hiding: a profile the user put away. Never touches its sessions. ──

export function toggleHidden(prefs: RosterPrefs, profile: string): RosterPrefs {
  const hidden = prefs.hidden.includes(profile)
    ? prefs.hidden.filter((name) => name !== profile)
    : [...prefs.hidden, profile];
  return { ...prefs, hidden };
}

export function isHidden(prefs: RosterPrefs, profile: string): boolean {
  return prefs.hidden.includes(profile);
}

// ── colours: a known swatch, or none. Nothing else is ever stored. ──

export function isSwatch(colour: string | null | undefined): boolean {
  return Boolean(colour) && (SWATCHES as readonly string[]).includes(String(colour));
}

export function setProfileColour(prefs: RosterPrefs, profile: string, colour: string | null): RosterPrefs {
  const profiles = { ...prefs.colours.profiles };
  if (isSwatch(colour)) profiles[profile] = String(colour);
  else delete profiles[profile];
  return { ...prefs, colours: { ...prefs.colours, profiles } };
}

export function setSessionColour(prefs: RosterPrefs, profile: string, sessionId: string, colour: string | null): RosterPrefs {
  const inner = { ...(prefs.colours.sessions[profile] ?? {}) };
  if (isSwatch(colour)) inner[sessionId] = String(colour);
  else delete inner[sessionId];
  const sessions = { ...prefs.colours.sessions };
  if (Object.keys(inner).length) sessions[profile] = inner;
  else delete sessions[profile];
  return { ...prefs, colours: { ...prefs.colours, sessions } };
}

export function setGroupColour(prefs: RosterPrefs, sectionId: string, colour: string | null): RosterPrefs {
  const groups = { ...(prefs.colours.groups ?? {}) };
  if (isSwatch(colour)) groups[sectionId] = String(colour);
  else delete groups[sectionId];
  return { ...prefs, colours: { ...prefs.colours, groups } };
}
