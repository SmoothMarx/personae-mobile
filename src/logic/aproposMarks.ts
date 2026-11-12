/**
 * Apropos LINKS on the phone.
 *
 * The desktop pane keeps `apropos-v1` in the shared options document: one entry per generated child,
 * `{kind, label, parent, groupId, at}`. Members of an Apropos group carry ◆ before the name; the
 * generated child carries ↳ (`→` in the pane's own wording). Both are DERIVED from this document plus
 * group membership — the pane's rule from round 5, and the reason a session dragged into the group
 * earns the diamond with no flag to set.
 *
 * ── 0.22.0: the phone AUTHORS an entry now, and only an entry ──────────────────────────────────
 *
 * Through 0.21.2 this module only decoded, because a create from the phone minted no link: the roster
 * drew the child as an ordinary session and the desktop never learned the child existed. The phone can
 * now start an Apropos child itself (the ◆ in a thread, `Apropos ▸ From this session` on a row), so it
 * has something true to say about this document.
 *
 * What it may say is ONE ENTRY. `mergeAproposLink` adds or replaces exactly one `profile → childId`
 * slot on a copy of the server's document and leaves every other key — another surface's links, an
 * entry shape this build does not understand — untouched. A whole-document write would delete the
 * desktop's links, which is the failure the old read-only rule existed to prevent; the entry-wise
 * write is what replaces it (`writeAproposLink` in `sync/uiSync.ts` is the only writer, and it refuses
 * to write at all when it cannot first READ the document).
 */

export const APROPOS_SYNC_KEY = 'apropos-v1';

export type AproposLink = {
  kind: string; // 'group' (seeded from a group) | 'session' (seeded from one session)
  label: string;
  parent: string;
  groupId: string;
  at: number;
};

/** profile → childId → link. The shape the server stores, normalised and total. */
export type AproposModel = Record<string, Record<string, AproposLink>>;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Normalise the server document.
 *
 * Total, like every other model here: one malformed link is DROPPED, never allowed to take the whole
 * document (and therefore the roster's marks) down with it. A link with no `parent` and no `groupId`
 * says nothing about where the session came from, so it is not a link.
 */
export function normalizeApropos(raw: unknown): AproposModel {
  const out: AproposModel = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [profile, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!entries || typeof entries !== 'object') continue;
    const links: Record<string, AproposLink> = {};
    for (const [sessionId, entry] of Object.entries(entries as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const parent = str(record.parent);
      const groupId = str(record.groupId);
      if (!parent && !groupId) continue;
      links[sessionId] = {
        kind: str(record.kind) || (groupId ? 'group' : 'session'),
        label: str(record.label),
        parent,
        groupId,
        at: num(record.at),
      };
    }
    if (Object.keys(links).length) out[profile] = links;
  }
  return out;
}

/** One profile's links, or an empty map. */
export function linksFor(model: AproposModel | undefined, profile: string): Record<string, AproposLink> {
  return (model ?? {})[profile] ?? {};
}

// ─────────────────────────────────────────────── 0.22.0: the ONE entry a phone writes ──

/**
 * The link a create on this phone mints, in the desktop's own shape.
 *
 * `kind: 'session'` carries `parent` (the session it was started from); `kind: 'group'` would carry
 * `groupId`. Only the session kind is produced here — `Apropos ▸ From this session` is the one verb
 * the phone implements.
 */
export type AproposWrite = {
  profile: string;
  childId: string;
  at: number;
  kind: 'session' | 'group';
  label: string;
  parent?: string;
  groupId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * The link a created child deserves, or `null` when there is nothing addressable to write.
 *
 * A `session` link with no parent is not a link (`normalizeApropos` drops it, and the desktop would
 * draw nothing), so it is refused HERE rather than written and ignored by every reader.
 */
export function aproposLinkForChild(input: {
  profile: string;
  childId: string;
  at: number;
  title?: string | null;
  parentId: string;
}): AproposWrite | null {
  const profile = String(input.profile ?? '').trim();
  const childId = String(input.childId ?? '').trim();
  const parentId = String(input.parentId ?? '').trim();
  if (!profile || !childId || !parentId) return null;
  return {
    profile,
    childId,
    at: Number.isFinite(input.at) ? input.at : 0,
    kind: 'session',
    label: String(input.title ?? '').trim(),
    parent: parentId,
  };
}

/**
 * Add ONE entry to the server's document, leaving every other key alone.
 *
 * The copy is deliberate — the caller's `document` (which may be the very object the sync adopted into
 * prefs) is never mutated. Profiles and child ids this build has never heard of are carried through
 * verbatim rather than normalised: a shape a later desktop version introduces must survive a phone
 * push, which is the whole reason the write is entry-wise.
 *
 * Replacing the SAME child id is the retry case (a lost response, a second tap): the newest write wins
 * for that one slot and nothing else moves.
 */
export function mergeAproposLink(document: unknown, write: AproposWrite): Record<string, unknown> {
  const out: Record<string, unknown> = isRecord(document) ? { ...document } : {};
  const current = isRecord(out[write.profile]) ? { ...(out[write.profile] as Record<string, unknown>) } : {};
  const entry: Record<string, unknown> = {
    at: write.at,
    kind: write.kind,
    label: write.label,
  };
  if (write.parent) entry.parent = write.parent;
  if (write.groupId) entry.groupId = write.groupId;
  current[write.childId] = entry;
  out[write.profile] = current;
  return out;
}

/**
 * The mark a row draws before its title.
 *
 *   ↳  the session is a generated child (it has a link) — whether its group still exists or not
 *   ◆  the session belongs to an Apropos GROUP (membership is the source set)
 *   '' neither
 */
export function markFor(input: {
  sessionId: string;
  /**
   * 0.18.1 — every id the row answers to (`rowIdentities`). A link is keyed by the id the session had
   * when the pane created it; a compaction retires that id, and an `id`-only lookup drops the ↳ from
   * exactly the sessions that have been compacted. Absent → the single `sessionId`, so every pre-0.18.1
   * caller keeps its behaviour.
   */
  identities?: Iterable<string> | null;
  groupId: string;
  aproposGroup: boolean;
  links: Record<string, AproposLink> | undefined;
}): '' | '↳' | '◆' {
  if (input.links) {
    const keys = input.identities ? [...input.identities] : [input.sessionId];
    if (keys.some((id) => Boolean(input.links?.[id]))) return '↳';
    if (input.sessionId && input.links[input.sessionId]) return '↳';
  }
  if (input.aproposGroup && input.groupId) return '◆';
  return '';
}

/** How many links a profile has — the "Apropos: n" count the roster can show. */
export function linkCount(model: AproposModel | undefined, profile: string): number {
  return Object.keys(linksFor(model, profile)).length;
}
