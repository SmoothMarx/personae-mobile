/**
 * Perso's rail — the phone's version of the pane's left-edge profile strip.
 *
 * The desk draws **All** on top and one disc per profile under it, each carrying that profile's
 * light; clicking a disc narrows the flat list to it, clicking All widens it again. This module is
 * the pure half: which discs exist, in what order, what each one's light says, and which sessions
 * survive the filter. `src/perso/PersoRail.tsx` only paints what this returns, so the order, the
 * light and the filter are all assertable in `tests/run.ts`.
 *
 * Two rules are load-bearing and take no opinion of their own:
 *
 *  1. **The light is `profileRollup`'s**, the same function the roster's profile row calls. A rail
 *     that computed its own would be a second opinion on "is anything waiting for me", and the two
 *     surfaces would eventually disagree. It counts `needs-input + unread` and never a running turn
 *     (`src/logic/lights.ts`).
 *  2. **A profile the feed mentions stays reachable even if the profile list does not.** The
 *     dashboard returns an empty profile list when `GET /api/profiles` fails; the feed can still
 *     carry sessions. Dropping those discs would leave rows on screen with no way to filter to them.
 *
 * What the desk has and the phone deliberately does not: drag-to-reorder, the disc's right-click
 * menu (new session / edit profile / move up / down) and groups folded in the rail. Those are
 * pointer affordances; a phone rail is tap-only, and none of them is needed to answer "show me this
 * profile".
 */

import type { FeedSession } from '../logic/rosterFeed';
import { profileRollup, type Rollup } from '../logic/lights';

export type RailEntry = {
  /** `null` is the All disc: the whole stream. */
  profile: string | null;
  label: string;
  avatarUrl: string | null;
  /** Identical to the roster's profile dot: amber → emerald → neutral, count 2+ only. */
  rollup: Rollup;
  active: boolean;
};

/** Sessions grouped by the profile that owns them, in feed order. */
export function groupByProfile(sessions: FeedSession[]): Record<string, FeedSession[]> {
  const out: Record<string, FeedSession[]> = {};
  for (const session of sessions) {
    if (!session || !session.id) continue;
    const profile = String(session.profile ?? 'default');
    (out[profile] ??= []).push(session);
  }
  return out;
}

/**
 * The order the rail draws: the server's profile order first (that is the roster's order, so the two
 * surfaces agree), then any profile only the feed knows about, alphabetically. No dedupe surprises:
 * a name appears once.
 */
export function railOrder(profiles: { name: string }[], sessions: FeedSession[]): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  for (const row of profiles) {
    const name = String(row?.name ?? '');
    if (!name || seen.has(name)) continue;
    seen.add(name);
    order.push(name);
  }
  const extra = Object.keys(groupByProfile(sessions)).filter((name) => !seen.has(name)).sort();
  return [...order, ...extra];
}

/**
 * Build the rail. `active` is a profile name, or `null` for All; an `active` that is not in the rail
 * still filters the list (the caller never has to clear it) but no disc paints as selected — that is
 * intentional: the rail must not invent a disc for a name it was not given, and the caller's own
 * validation (see `parseActive`) is what keeps that from happening in practice.
 */
export function railEntries(input: {
  profiles: { name: string; label?: string | null }[];
  sessions: FeedSession[];
  live?: ReadonlySet<string> | null;
  avatarUrls?: Record<string, string | null>;
  active?: string | null;
  labels?: Record<string, string>;
  /** Localised "All". */
  allLabel: string;
}): RailEntry[] {
  const active = input.active ?? null;
  const grouped = groupByProfile(input.sessions);
  const byName = new Map(input.profiles.map((row) => [String(row.name), row]));
  const order = railOrder(input.profiles, input.sessions);

  const all: RailEntry = {
    profile: null,
    label: input.allLabel,
    avatarUrl: null,
    rollup: profileRollup(input.sessions, 0, input.live),
    active: active === null,
  };

  const discs = order.map((name) => {
    const row = byName.get(name);
    return {
      profile: name,
      label: input.labels?.[name] ?? row?.label ?? name,
      avatarUrl: input.avatarUrls?.[name] ?? null,
      rollup: profileRollup(grouped[name] ?? [], 0, input.live),
      active: active === name,
    } satisfies RailEntry;
  });

  return [all, ...discs];
}

/**
 * Validate a stored filter: only a name the rail can draw is allowed, everything else falls back to
 * All. A profile deleted between launches must not leave the list permanently empty with no disc to
 * press.
 */
export function parseActive(stored: string | null | undefined, names: string[]): string | null {
  const name = String(stored ?? '').trim();
  if (!name) return null;
  return names.includes(name) ? name : null;
}

/** The sessions the flat list is allowed to draw under the current filter. */
export function filterSessions(sessions: FeedSession[], active: string | null): FeedSession[] {
  if (!active) return sessions;
  return sessions.filter((session) => String(session.profile ?? 'default') === active);
}


/**
 * 0.33.0 — the rail's FOLDERS, the same shape the desktop pane's rail draws: All, then one folder
 * bubble per section (from `sections-v1`: name, members, collapsed), then the profiles that are in
 * no section. A collapsed folder contributes its bubble and no discs; a member whose section id no
 * longer exists falls back to the ungrouped tail rather than vanishing.
 *
 * The desk's own builder is `railBlocks` in the plugin (`desktop/plugin.js`): sections first in the
 * model's order, then ungrouped — this is that ordering without a pointer's drag handle.
 */
/** The folder DESIGN fields a section carries in `sections-v1` (0.34.0 — the desk's own folder face). */
export type RailSectionDesign = {
  color?: string;
  face?: string;
  icon?: string;
  image?: string;
};

export type RailBlock =
  | { kind: 'entry'; key: string; entry: RailEntry }
  | {
      kind: 'group';
      key: string;
      id: string;
      name: string;
      collapsed: boolean;
      count: number;
      /** The discs drawn beneath the folder: its members unless it is folded. */
      entries: RailEntry[];
      /** Every member, folded or not (the collage face draws these). */
      members: RailEntry[];
    } & RailSectionDesign;

export function railBlocks(input: {
  entries: RailEntry[];
  sections?: ({
    sections?: ({ id: string; name: string } & RailSectionDesign)[];
    members?: Record<string, string>;
    collapsed?: string[];
    /** 0.39.0 — the manual profile order per scope, the rail's drag writes it (`sections-v1.order`). */
    order?: Record<string, string[]>;
  }) | null;
}): RailBlock[] {
  const [all, ...discs] = input.entries ?? [];
  const out: RailBlock[] = [];
  if (all) out.push({ kind: 'entry', key: 'entry:__all', entry: all });
  const model = input.sections;
  const sections = model?.sections ?? [];
  if (!sections.length) {
    for (const entry of discs) out.push({ kind: 'entry', key: `entry:${String(entry.profile)}`, entry });
    return out;
  }
  const members = model?.members ?? {};
  const collapsed = new Set(model?.collapsed ?? []);
  const order = model?.order ?? {};
  const claimed = new Set<string>();
  for (const section of sections) {
    const held = discs.filter((entry) => entry.profile !== null && members[String(entry.profile)] === section.id);
    // 0.39.0 — a dragged manual order (`order[sectionId]`) wins over the entries' own order.
    const mine = applyOrder(held, order[section.id]);
    for (const entry of mine) claimed.add(String(entry.profile));
    const folded = collapsed.has(section.id);
    out.push({
      kind: 'group',
      key: `group:${section.id}`,
      id: section.id,
      name: section.name,
      collapsed: folded,
      count: mine.length,
      members: mine,
      entries: folded ? [] : mine,
      ...(section.color ? { color: String(section.color) } : {}),
      ...(section.face ? { face: String(section.face) } : {}),
      ...(section.icon ? { icon: String(section.icon) } : {}),
      ...(section.image ? { image: String(section.image) } : {}),
    });
  }
  const loose = applyOrder(
    discs.filter((entry) => !claimed.has(String(entry.profile))),
    order.__unassigned__,
  );
  for (const entry of loose) {
    out.push({ kind: 'entry', key: `entry:${String(entry.profile)}`, entry });
  }
  return out;
}

/** 0.39.0 — `order[scope]` first (named profiles in that order), then whatever the entries brought. */
function applyOrder(entries: RailEntry[], order: string[] | undefined): RailEntry[] {
  if (!order || !order.length) return entries;
  const rank = new Map(order.map((name, index) => [name, index]));
  const known = entries
    .filter((entry) => rank.has(String(entry.profile)))
    .sort((a, b) => (rank.get(String(a.profile)) ?? 0) - (rank.get(String(b.profile)) ?? 0));
  const fresh = entries.filter((entry) => !rank.has(String(entry.profile)));
  return [...known, ...fresh];
}
