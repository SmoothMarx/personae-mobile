/**
 * 0.39.0 — drag and drop, the desktop pane's four kinds, as PURE arithmetic (no React Native).
 *
 * The plug-in drags four things (plugin.js `dropAction`): a session row, a session-group heading,
 * a profile disc and a rail folder. The same four here, with the same verdicts:
 *
 *   session  → onto a group box (member of another group)   … file into that group
 *            → onto a row of its OWN block                  … re-order (never a file)
 *            → onto the plain list                          … unfile (leave its document group)
 *   group    → onto another group heading of the same profile … re-order the groups
 *   profile  → onto a profile in the SAME section             … re-order (manual order[scope])
 *            → onto a profile / folder of another section     … file into that section
 *   folder   → onto another folder                            … re-order the rail folders
 *
 * A hit list arrives NEAREST-FIRST (smallest rect first): the screen measures every registered
 * target, filters to the ones under the finger and sorts them by area, so the first actionable
 * verdict wins — a row inside a box beats the box, and a box with another group's id beats the
 * re-order the row would have produced (the plug-in's cross-block rule).
 */

export type DragPayload =
  | { kind: 'session'; key: string; profile: string; id: string; title: string; groupId: string | null }
  | { kind: 'group'; key: string; profile: string; id: string; title: string }
  | { kind: 'profile'; key: string; name: string; title: string; section: string | null }
  | { kind: 'folder'; key: string; id: string; title: string };

export type DropTarget =
  | { kind: 'box'; key: string; profile: string; groupId: string }
  | { kind: 'row'; key: string; profile: string; sessionId: string; groupId: string | null }
  | { kind: 'list'; key: string; profile: string | null }
  | { kind: 'rail-profile'; key: string; name: string; section: string | null }
  | { kind: 'rail-folder'; key: string; id: string }
  | { kind: 'rail-all'; key: string };

export type DropAction =
  | { kind: 'file-session'; profile: string; sessionId: string; groupId: string | null }
  | { kind: 'reorder-session'; profile: string; sessionId: string; ontoId: string }
  | { kind: 'reorder-group'; profile: string; groupId: string; ontoId: string }
  | { kind: 'assign-profile'; profile: string; sectionId: string | null }
  | { kind: 'reorder-profile'; section: string | null; name: string; ontoName: string }
  | { kind: 'reorder-section'; id: string; ontoId: string };

export type DropVerdict = { action: DropAction | null; highlight: string | null };

/**
 * What dropping `drag` over the target under the finger does. `targets` is nearest-first.
 * `highlight` is the key of the target that would receive it (null when nothing would).
 */
export function resolveDrop(drag: DragPayload, targets: readonly DropTarget[]): DropVerdict {
  for (const target of targets) {
    const action = dropOn(drag, target);
    if (action) return { action, highlight: target.key };
  }
  return { action: null, highlight: null };
}

function dropOn(drag: DragPayload, target: DropTarget): DropAction | null {
  if (drag.kind === 'session') {
    if (target.kind === 'row') {
      if (target.profile !== drag.profile) return null;
      if (target.groupId && target.groupId !== drag.groupId) {
        // A row inside ANOTHER group is that group's box: joining wins over sorting.
        return { kind: 'file-session', profile: drag.profile, sessionId: drag.id, groupId: target.groupId };
      }
      if (target.sessionId === drag.id) return null;
      return { kind: 'reorder-session', profile: drag.profile, sessionId: drag.id, ontoId: target.sessionId };
    }
    if (target.kind === 'box') {
      if (target.profile !== drag.profile) return null;
      if (target.groupId === drag.groupId) return null; // already in this group
      return { kind: 'file-session', profile: drag.profile, sessionId: drag.id, groupId: target.groupId };
    }
    if (target.kind === 'list') {
      if (target.profile && target.profile !== drag.profile) return null;
      return drag.groupId ? { kind: 'file-session', profile: drag.profile, sessionId: drag.id, groupId: null } : null;
    }
    return null;
  }

  if (drag.kind === 'group') {
    const gid = target.kind === 'box' ? target.groupId : target.kind === 'row' ? target.groupId : null;
    const profile = target.kind === 'box' || target.kind === 'row' ? target.profile : null;
    if (!gid || gid === drag.id || profile !== drag.profile) return null;
    return { kind: 'reorder-group', profile: drag.profile, groupId: drag.id, ontoId: gid };
  }

  if (drag.kind === 'profile') {
    if (target.kind === 'rail-profile') {
      if (target.name === drag.name) return null;
      if ((target.section ?? null) !== (drag.section ?? null)) {
        return { kind: 'assign-profile', profile: drag.name, sectionId: target.section ?? null };
      }
      return { kind: 'reorder-profile', section: drag.section ?? null, name: drag.name, ontoName: target.name };
    }
    if (target.kind === 'rail-folder') {
      if (target.id === drag.section) return null;
      return { kind: 'assign-profile', profile: drag.name, sectionId: target.id };
    }
    if (target.kind === 'rail-all') {
      return drag.section ? { kind: 'assign-profile', profile: drag.name, sectionId: null } : null;
    }
    return null;
  }

  // folder
  if (target.kind === 'rail-folder' && target.id !== drag.id) {
    return { kind: 'reorder-section', id: drag.id, ontoId: target.id };
  }
  return null;
}

/** Move `moved` to where `onto` sits (drop-onto semantics, like the plug-in's plan). */
export function moveOnto<T>(list: readonly T[], moved: T, onto: T): T[] {
  if (moved === onto) return [...list];
  const from = list.indexOf(moved);
  const to = list.indexOf(onto);
  if (from < 0 || to < 0) return [...list];
  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** How long the finger must rest before a row lifts. */
export const LONG_PRESS_MS = 350;
/** Movement (px) that turns a lifted row into a drag. */
export const DRAG_SLOP_PX = 6;
/** Edge band (px) that drives the auto-scroll while dragging. */
export const EDGE_SCROLL_BAND = 56;
