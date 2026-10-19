/**
 * Apropos LINKS on the phone — the read half.
 *
 * The desktop pane keeps `apropos-v1` in the shared options document: one entry per generated child,
 * `{kind, label, parent, groupId, at}`. Members of an Apropos group carry ◆ before the name; the
 * generated child carries ↳ (`→` in the pane's own wording). Both are DERIVED from this document plus
 * group membership — the pane's rule from round 5, and the reason a session dragged into the group
 * earns the diamond with no flag to set.
 *
 * The phone does not create links: the gateway exposes no `apropos.*` method (measured against
 * `tui_gateway/`), which is why the roster's Apropos entries are present but disabled. It therefore
 * ADOPTS this key and must never write it — a client that cannot author a document cannot be allowed
 * to overwrite one. `READ_ONLY_KEYS` in `sync/uiSync.ts` is what enforces that; this module only
 * decodes.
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
