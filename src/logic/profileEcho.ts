/**
 * 0.14.1 W1 — reading the gateway's OWN answer to a create back, without inventing a disagreement.
 *
 * Why this module exists. `session.create` answers `profile_name` = `_response_profile_name`
 * (`tui_gateway/server.py:545-553`): the canonical name of the profile the session was BUILT under —
 * the requested name when `_profile_home` resolves it, else the LAUNCH profile's name. The app asked
 * for one profile and the store got another for 47 sessions; the repair is not only to put the profile
 * on the wire (`src/api/backend.ts`) but to READ BACK what the gateway says it did, and to say so out
 * loud when the two differ. This is that comparison, and it is pure, so the rule is testable without a
 * renderer, a socket or a phone.
 *
 * The trap it must not fall into (`GOAL-0.14.1.md` §4.3, the positive control): ONE input is
 * canonically not the requested name and is NOT a misfiling. `_canonical_profile_request`
 * (`tui_gateway/server.py:529-542`) maps the launcher basenames `.hermes` / `hermes` onto the launch
 * profile — "unless a real named profile of that name exists (hermes is a legal id), in which case it
 * wins". Those basenames are installation details that older session-info payloads emitted as a profile
 * id, so a launch-profile row keyed by one of them answers the launch profile's name, correctly.
 * Resolving the requested name through that same rule first is what keeps the notice from firing on the
 * app's own launch profile, which would be worse than no notice at all: a warning that is always on is
 * a warning nobody reads.
 *
 * What the comparison is NOT gated on: whether the requested name is in the roster's profile list.
 * `useRoster`/`app/index.tsx` only ever put a SERVER profile name on this path — `pendingProfile.current`
 * is a `ProfileInfo.name` (`src/logic/rosterFeed.ts:194-202`), never a local `rosterPrefs` label and
 * never a display alias — so a name the gateway did not resolve to itself means the session was filed
 * somewhere else, which is exactly the defect this release exists to make visible. Gating on the list
 * would silence it for a profile the phone cannot see.
 */

/** The launcher basenames `_canonical_profile_request` resolves to the launch profile (`server.py:536`). */
export const LAUNCH_PROFILE_BASENAMES = ['.hermes', 'hermes'] as const;

export function isLaunchProfileBasename(name: string): boolean {
  const folded = name.trim().toLowerCase();
  return (LAUNCH_PROFILE_BASENAMES as readonly string[]).includes(folded);
}

export type ProfileEchoInput = {
  /** The profile the app asked the create to be filed under (a `ProfileInfo.name`). */
  requested: string;
  /** `profile_name` from the reply — the profile the gateway says it BUILT the session under. */
  reported: string | null | undefined;
  /**
   * The roster's own rows (`{name, isDefault}`), used for the one refinement the gateway's own
   * canonicalizer makes: a launcher basename that IS a real profile wins, and then a reply naming a
   * different profile is a real disagreement, not a canonicalization.
   */
  known?: readonly { name: string; isDefault?: boolean }[];
};

/**
 * The disagreement, naming BOTH profiles, or `null` when there is nothing to report.
 *
 * `null` covers three genuinely different situations, and the caller can tell them apart from
 * `input.reported`: the two names agree; the reply carries no `profile_name` at all (an older gateway,
 * or the legacy surface — UNKNOWN, not agreement, and never a mismatch); or the requested name is a
 * launcher basename the gateway canonically resolves to the launch profile.
 */
export function profileEchoDisagreement(input: ProfileEchoInput): { requested: string; reported: string } | null {
  const want = (input.requested ?? '').trim();
  const got = (input.reported ?? '').trim();
  if (!want || !got) return null;
  if (got === want) return null;
  // `.hermes` / `hermes` → the launch profile, unless a real profile of that name exists
  // (`_canonical_profile_request`, `tui_gateway/server.py:529-542`). Same rule, so no false notice on
  // the launch row; and when a real profile of that name DOES exist, the gateway resolves it to itself,
  // so a reply naming anything else stays a disagreement.
  const real = (input.known ?? []).some((row) => row.name === want);
  if (isLaunchProfileBasename(want) && !real) return null;
  return { requested: want, reported: got };
}
