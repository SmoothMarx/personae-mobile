# AMENDMENT to 0.18.0 — a group must count every member it can draw

Same repo, same session, same build. Pedro re-checked the group and it has changed; the defect stands.

## The evidence (state as of 2026-10-19T15:27Z)

Group **"Personae"** (`sg-mvdrlnzg-47zco`, profile `default`, rev 19) now holds **five** members:

| session | archived | title |
|---|---|---|
| `20261013_205824_25a3d3` | **yes** | Testing the new version |
| `20261016_111509_8be06b` | no | **(untitled)** |
| `20261017_123809_2565d4` | no | **(untitled)** |
| `20261018_113316_bc89f2` | no | Cover Graphic for Plug-in |
| `20261018_114516_29ec10` | **yes** | Slogans for Personae |

The phone draws the heading with **`1 session`** and only *Cover Graphic* beneath it. Two archived members
are correctly absent; the two **untitled, unarchived** members are not claimed.

## Two candidate mechanisms — fix must survive BOTH

**(a) Lineage ids.** `session.list` returns a row whose `resolved_id` is the compression **lineage tip**,
and every compaction mints a new tip. A member filed under an older id stops matching a raw string
compare. The desktop pane hit exactly this and fixed it with lineage-aware identity (`rowIdentities`:
`id` + `_lineage_root_id` + `_lineage_ids`). The phone has **no** lineage handling anywhere in
`src/api/`.

**(b) Untitled rows.** Both missing members have `title = NULL`. Whatever the row model does with a null
title (`toRow`, `sessionLabel`), the row must still be *present* and claimable — a member must not
disappear because it has not been named.

I have not been able to prove which of the two it is (the phone went to sleep before I could read the
gateway payload), so implement a claim that is correct under both rather than picking one.

## What to build

1. A pure identity helper in the feed layer — `rowIdentities(row)` returning the set {`id`,
   `resolved_id`, `_lineage_root_id`, …`_lineage_ids`} — tolerating every field being absent.
2. Membership becomes a set intersection: a row belongs to a group when **any** of its identities is a
   key in `slice.members` with that group id. Apply the same rule to `sessionSort`'s manual order and to
   the Apropos `↳` lookup, which share the same failure mode.
3. The heading's count is **the number of members actually drawn**, never the raw member count — a member
   that cannot be rendered must not inflate the number.
4. Tests, both red before the fix:
   - a row whose `resolved_id` differs from the member key is claimed and drawn;
   - a row with `title: null` is claimed and drawn, and the heading counts it;
   - a member with no matching row at all is not counted;
   - the manual order still matches a row by any of its identities.

## Unchanged rules

Baseline `992d8cd` + whatever the main brief produced; `npm run typecheck` silent; suite ≥388 and green;
no version bump; no APK; leave the tree dirty and report the file list, the suite count, and which mutation
reddens each new check.
