#!/usr/bin/env bash
# 0.14.1 verifier — W1 (the profile reaches the wire) + W2 (the app can say which version it is).
# One PASS/FAIL/MANUAL line per item, ending with a RESULT line.
#
#   bash logs/verify-0.14.1.sh > /tmp/verify-0.14.1.txt 2>&1; cp /tmp/verify-0.14.1.txt logs/verify-0.14.1.txt
#
# **Redirect the run OUTSIDE the tree, then copy the transcript in.** That is not a style preference: a
# tracked transcript that the shell truncates at start is a file this run has MODIFIED before its first
# check, so step 0 sees a dirty tree (correctly), the restore in step 7 rewrites the very inode bash is
# streaming to, and the run then exits non-zero while the file on disk shows the PREVIOUS run's verdict —
# observed exactly once here (`RESULT: PASS` on disk, rc 1, and the run's real output lost). The verifier
# also excludes its own stdout from the two cleanliness checks, and restores ONLY the paths its reverts
# touched, so a transcript that does live in the tree can no longer be clobbered underneath it.
#
# RUN IT ON A CLEAN TREE. Steps 2, 3, 6b and 7 mutate tracked files and restore them: steps 2, 3 and 6b
# from their own backups (proven with `cmp`), step 7 with `git revert --no-commit` followed by an
# enumerated restore of exactly what the revert changed. Two of step 7's measurements happen in a
# TEMPORARY GIT WORKTREE, so the main tree is never touched by them. An uncommitted tracked change would
# be destroyed by a restore, so step 0 refuses to continue if one exists. (Measured the hard way on this
# release: a conflicted revert left in the tree was followed by a full BUILD, and `git revert --abort`
# then discarded an uncommitted script edit — hence the APK-freshness check in step 5 and the worktrees.)
#
# **The per-step logs this script writes under logs/ are NOT tracked** — suite, typecheck, payload,
# revert and mutant logs. Their content is a function of the tree the run gates on (the suite grew from
# 327 to 331 checks between W1 and W2, and the committed copies went dirty, making both cleanliness
# checks below fail for a reason that is not a defect). The transcript is the committed evidence; the
# build logs and `logs/wire-0.14.1.txt` record ONE specific build/run and stay tracked.
#
# What it measures, in order:
#   1. `npm test` (floor 324, 0 failed, and every 0.14.1 check of BOTH workstreams EXECUTED by name) + tsc;
#   2. THE PAYLOAD CHECK AGAINST THE UNFIXED TREE — backend.ts from the W1 commit's parent, mock and
#      checks kept: the failures must be EXACTLY W1's three checks, by name, everything else green;
#   3. the read-back's teeth — three mutants of `src/logic/profileEcho.ts` (W1);
#   4. the wire log, re-run, with its four essential frames grepped out;
#   5. the artifact — versionCode / versionName / signer SHA-256 read FROM the APK, its own sha256, and
#      its FRESHNESS against the W2 commit (an APK older than the tree is not this tree's APK);
#   5b. §10.4 — THE THREE-WAY VERSION AGREEMENT: the APK's own `assets/app.config`, its badging, and
#      `app.json`, printed raw and required to agree (both version and versionCode);
#   6. the build log's release-signing line, and the absence of the debug-signed fallback;
#   6b. W2's teeth — four mutants (hardcoded label, a second reader, a gateway-shaped input, a changed
#      header line), each caught by the case written for it;
#   7. the revert measurements — W1 alone on ITS OWN tip (a worktree of `W2^`, where it applies cleanly),
#      W1 alone at the FINAL tip (which conflicts, reported as an explicitly weaker claim), and the
#      newest-first sequence in the main tree (W2, then W1), restored and proven;
#   8. the device items, every one MANUAL while `adb devices` is empty.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
TMP="$(mktemp -d)"
PASS=0; FAIL=0; MANUAL=0
pass()   { printf 'PASS   %s\n' "$1"; PASS=$((PASS + 1)); }
failed() { printf 'FAIL   %s\n' "$1"; FAIL=$((FAIL + 1)); }
manual() { printf 'MANUAL %s\n' "$1"; MANUAL=$((MANUAL + 1)); }
note()   { printf '       %s\n' "$1"; }
trap 'git worktree prune 2>/dev/null; rm -rf "$TMP" 2>/dev/null || true' EXIT

# This run's own transcript, as a path relative to the tree (empty when stdout is a pipe/terminal).
# Both cleanliness checks ignore it: it is being written while they look, and a tracked transcript must
# never be mistaken for a dirty working tree.
OUT_ABS="$(readlink -f /proc/$$/fd/1 2>/dev/null || true)"
OUT_REL="${OUT_ABS#"$PWD"/}"
[ -n "$OUT_ABS" ] && [ "$OUT_REL" = "$OUT_ABS" ] && OUT_REL=''
dirty_paths() { git status --porcelain | grep -v '^?? ' | { if [ -n "$OUT_REL" ]; then grep -vF -- " $OUT_REL"; else cat; fi; } || true; }

W1="$(git log --format=%H --grep='^0.14.1 W1:' -1)"
W2="$(git log --format=%H --grep='^0.14.1 W2:' -1)"
W1_TIP="$(git rev-parse "${W2}^")"
UNFIXED="$(git rev-parse "${W1}^")"
APK="dist/personae-0.14.1.apk"
SIGNER="bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26"
SUITE_FLOOR=324
CASES=(
  'the profile the user picked reaches the wire - the recorded session.create params carry it|325'
  "the gateway's own answer is read back - a mismatch is a NOTICE naming both profiles, never a failed create|326"
  'and the read-back does NOT fire on a correct create - the launch profile and its launcher basenames included|327'
  'the version FOOTER row - the label is BUILT from the reader, and the screen never types it|328'
  'ONE reader - only src/logging.ts reads the config version fields, and both callers use it|329'
  'the row paints with the gateway UNREACHABLE - no backend, no recheck, no gateway status|330'
  'the log header and the plan keep the shape they had — the READ moved, not the contract|331'
)

summary() { grep -E '^[0-9]+/[0-9]+ passed, [0-9]+ failed$' "$1" | tail -1; }
failed_names() { grep '^not ok' "$1"; }
failed_case_ids() { failed_names "$1" | awk '{print $3}' | sort -n | tr '\n' ' '; }

printf 'verify-0.14.1 — W1: the profile the user picked reaches the wire · W2: the app can say which version it is\n'
# The header names the stable commits and NOT the tip: this transcript is committed, and a tip sha in it
# would be stale the moment it is (the commit that carries the file moves HEAD).
printf 'W1 %s · W2 %s · W1’s own tip %s · the unfixed tree W1 is measured against %s\n' \
  "${W1:0:7}" "${W2:0:7}" "${W1_TIP:0:7}" "${UNFIXED:0:7}"

printf '\n── 0. the tree this verifier starts from ──\n'
DIRTY="$(dirty_paths)"
if [ -z "$DIRTY" ]; then pass 'no tracked file is modified before the run (the revert step restores exactly what it changed)'
else failed 'tracked files are modified before the run — refusing to restore over them:'; printf '%s\n' "$DIRTY"; fi

printf '\n── 1. the suite ──\n'
npm test > logs/verify-0.14.1-suite.log 2>&1
SUITE="$(summary logs/verify-0.14.1-suite.log)"
note "npm test: ${SUITE:-<no summary line>}"
N_PASSED="${SUITE%%/*}"; N_FAILED="${SUITE##*, }"; N_FAILED="${N_FAILED%% *}"
if [ "${N_FAILED:-x}" = "0" ] && [ "${N_PASSED:-0}" -ge "$SUITE_FLOOR" ] 2>/dev/null; then
  pass "npm test ${N_PASSED} passed / 0 failed (floor ${SUITE_FLOOR})"
else
  failed "npm test is ${SUITE:-<no summary>} — wanted ≥${SUITE_FLOOR} passed and 0 failed"
  failed_names logs/verify-0.14.1-suite.log | sed 's/^/       /'
fi
for entry in "${CASES[@]}"; do
  name="${entry%|*}"; id="${entry##*|}"
  if grep -F -- "- 0.14.1 W" logs/verify-0.14.1-suite.log | grep -F -- "$name" | grep -q '^ok'; then
    pass "executed and green, by name: ${id} — ${name}"
  else
    failed "NOT executed (or red): ${id} — ${name}"
  fi
done
npx tsc --noEmit > logs/verify-0.14.1-typecheck.log 2>&1
TSC=$?
note "tsc --noEmit rc=${TSC}"
if [ "$TSC" -eq 0 ]; then pass 'tsc --noEmit rc 0'; else failed "tsc --noEmit rc ${TSC}"; cat logs/verify-0.14.1-typecheck.log; fi

printf '\n── 2. the payload check against the UNFIXED tree ──\n'
cp src/api/backend.ts "$TMP/backend.fixed.ts"
git show "${UNFIXED}:src/api/backend.ts" > src/api/backend.ts
note "src/api/backend.ts replaced by ${UNFIXED:0:7}'s (the createSession that dropped the profile); mock and checks kept"
npm test > logs/red-0.14.1-payload.log 2>&1
note "npm test on the unfixed tree: $(summary logs/red-0.14.1-payload.log)"
WANT_IDS='325 326 327 '
GOT_IDS="$(failed_case_ids logs/red-0.14.1-payload.log)"
note "the failing checks, by id: ${GOT_IDS:-<none>}"
if [ "$GOT_IDS" = "$WANT_IDS" ]; then
  pass "the failures on the unfixed tree are EXACTLY W1's three checks (325 326 327) — the check is not a tautology and nothing else moved"
  failed_names logs/red-0.14.1-payload.log | sed 's/^/       /'
else
  failed "the unfixed tree failed '${GOT_IDS:-<nothing>}' — wanted exactly '${WANT_IDS}'"
  failed_names logs/red-0.14.1-payload.log | sed 's/^/       /'
fi
cp "$TMP/backend.fixed.ts" src/api/backend.ts
if cmp -s "$TMP/backend.fixed.ts" src/api/backend.ts; then pass 'the fixed backend.ts is restored byte-identical'
else failed 'THE RESTORE FAILED — src/api/backend.ts is not the fixed file'; fi

printf '\n── 3. W1 teeth: three mutants of the read-back, each caught by the case written for it ──\n'
mutant() { # file, anchor, replacement, the case id that MUST fail, what it proves, log label
  local file="$1" anchor="$2" replacement="$3" case_id="$4" what="$5" label="$6"
  local backup="$TMP/$(basename "$file").${label}.bak"
  cp "$file" "$backup"
  ANCHOR="$anchor" REPLACEMENT="$replacement" TARGET="$file" python3 - <<'PY'
import os, pathlib
path = pathlib.Path(os.environ['TARGET'])
src = path.read_text()
old, new = os.environ['ANCHOR'], os.environ['REPLACEMENT']
assert src.count(old) == 1, f'the mutation anchor is not unique in {path}: {old!r}'
path.write_text(src.replace(old, new))
PY
  local log="logs/mut-0.14.1-${label}.log"
  npm test > "$log" 2>&1
  note "mutant (${label}) against case ${case_id}: $(summary "$log") | failing: $(failed_case_ids "$log")"
  if failed_case_ids "$log" | tr ' ' '\n' | grep -qx "$case_id"; then
    pass "mutant caught BY NAME — case ${case_id} is among the failures: ${what}"
  else
    failed "mutant NOT caught by case ${case_id} — the check has no teeth"
  fi
  cp "$backup" "$file"
  if cmp -s "$backup" "$file"; then :; else failed "THE RESTORE FAILED — ${file} is not the original"; fi
}
cp src/logic/profileEcho.ts "$TMP/profileEcho.orig.ts"
mutant src/logic/profileEcho.ts 'if (got === want) return null;' \
  'if (got === want) return null;
  return null; // MUTANT: never fires' \
  '326' 'the mismatch case is what proves the rule fires' 'W1-326-never-fires'
mutant src/logic/profileEcho.ts 'if (got === want) return null;' \
  'if (got === want) return { requested: want, reported: got }; // MUTANT: always fires' \
  '327' 'the positive control is what proves the rule does not fire on a correct create' 'W1-327-always-fires'
mutant src/logic/profileEcho.ts 'if (isLaunchProfileBasename(want) && !real) return null;' \
  '// MUTANT: the launcher-basename exemption removed' \
  '327' 'the launch-profile trap is what proves the exemption is real' 'W1-327-exemption-removed'
if cmp -s "$TMP/profileEcho.orig.ts" src/logic/profileEcho.ts; then pass 'src/logic/profileEcho.ts is restored byte-identical after the mutants'
else failed 'THE RESTORE FAILED — src/logic/profileEcho.ts is not the original'; fi

printf '\n── 4. the wire log, re-run ──\n'
npx tsx logs/wire-0.14.1.ts > logs/verify-0.14.1-wire.log 2> "$TMP/wire.err"
if grep -qF '"params":{"title":"Cora conversa","profile":"host"}' logs/verify-0.14.1-wire.log; then
  pass 'the raw session.create frame carries profile:"host" in its params'
else failed 'the raw frame does not show the profile'; fi
if grep -qF '"profile_name":"host"' logs/verify-0.14.1-wire.log; then pass "the reply's profile_name is in the frame"
else failed 'the reply carries no profile_name'; fi
if grep -qF 'the notice the screen shows: The new session was filed under "default", not "host".' logs/verify-0.14.1-wire.log; then
  pass 'the mismatch branch FIRES: the notice names both profiles'
else failed 'the mismatch branch did not fire'; fi
if grep -qF 'the read-back: null' logs/verify-0.14.1-wire.log; then pass 'and it does NOT fire for the launch profile or its launcher basename'
else failed 'the launch-profile case did not resolve to no-disagreement'; fi

printf '\n── 5. the artifact ──\n'
if [ -f "$APK" ]; then
  note "file: $(ls -l "$APK" | awk '{print $5" bytes"}')"
  sha256sum "$APK" | awk '{print "       sha256: "$1}'
  docker run --rm -v "$ROOT":/work -w /work personae-android:1 bash -lc \
    'BT=$ANDROID_HOME/build-tools/36.0.0; $BT/aapt2 dump badging dist/personae-0.14.1.apk | head -2; echo "--certs--"; $BT/apksigner verify --print-certs dist/personae-0.14.1.apk' \
    > "$TMP/badging.txt" 2>&1
  sed 's/^/       /' "$TMP/badging.txt"
  if grep -qF "versionCode='18'" "$TMP/badging.txt"; then pass "versionCode='18' read from the APK"; else failed 'versionCode is not 18'; fi
  if grep -qF "versionName='0.14.1'" "$TMP/badging.txt"; then pass "versionName='0.14.1' read from the APK"; else failed 'versionName is not 0.14.1'; fi
  if grep -qiF "$SIGNER" "$TMP/badging.txt"; then pass 'signer SHA-256 = bd40e005…dd37f26 — the same key as 0.14.0, so it installs in place'
  else failed 'the APK is NOT signed with the 0.14.0 release key'; fi
  APK_TS="$(stat -c %Y "$APK")"; W2_TS="$(git log -1 --format=%ct "$W2")"
  note "the APK's mtime $(date -u -d "@${APK_TS}" '+%Y-%m-%dT%H:%M:%SZ') vs the W2 commit $(date -u -d "@${W2_TS}" '+%Y-%m-%dT%H:%M:%SZ')"
  if [ "$APK_TS" -gt "$W2_TS" ]; then
    pass 'the APK is FRESHER than the W2 commit — it was built from this tree, not from an earlier one'
  else
    failed 'the APK PREDATES the W2 commit: it cannot contain W2. Rebuild it — this is not the deliverable.'
  fi
else
  failed "$APK does not exist"
fi

printf '\n── 5b. §10.4 the three-way version agreement (the value the row shows, proven against the artifact) ──\n'
docker run --rm -v "$ROOT":/work -w /work alpine:latest sh -c \
  'unzip -p /work/dist/personae-0.14.1.apk assets/app.config' > "$TMP/app.config.json" 2>/dev/null
if [ -s "$TMP/app.config.json" ]; then
  CFG_VERSION="$(python3 -c "import json;print(json.load(open('$TMP/app.config.json')).get('version',''))")"
  CFG_CODE="$(python3 -c "import json;c=json.load(open('$TMP/app.config.json'));print((c.get('android') or {}).get('versionCode',''))")"
  APP_VERSION="$(python3 -c "import json;print(json.load(open('app.json'))['expo']['version'])")"
  APP_CODE="$(python3 -c "import json;print(json.load(open('app.json'))['expo']['android']['versionCode'])")"
  BADGE_VERSION="$(grep -o "versionName='[^']*'" "$TMP/badging.txt" | head -1 | cut -d"'" -f2)"
  BADGE_CODE="$(grep -o "versionCode='[^']*'" "$TMP/badging.txt" | head -1 | cut -d"'" -f2)"
  note "unzip -p dist/personae-0.14.1.apk assets/app.config  ->  version = \"${CFG_VERSION}\" | android.versionCode = ${CFG_CODE}"
  note "aapt2 dump badging dist/personae-0.14.1.apk            ->  versionName='${BADGE_VERSION}' | versionCode='${BADGE_CODE}'"
  note "app.json                                               ->  expo.version = \"${APP_VERSION}\" | android.versionCode = ${APP_CODE}"
  if [ -n "$CFG_VERSION" ] && [ "$CFG_VERSION" = "$APP_VERSION" ] && [ "$APP_VERSION" = "$BADGE_VERSION" ] && [ "$CFG_VERSION" = "0.14.1" ]; then
    pass "version agrees three ways: assets/app.config = app.json = badging = ${CFG_VERSION}"
  else
    failed "version does NOT agree three ways: app.config='${CFG_VERSION}' app.json='${APP_VERSION}' badging='${BADGE_VERSION}'"
  fi
  if [ -n "$CFG_CODE" ] && [ "$CFG_CODE" = "$APP_CODE" ] && [ "$APP_CODE" = "$BADGE_CODE" ] && [ "$CFG_CODE" = "18" ]; then
    pass "versionCode agrees three ways: assets/app.config = app.json = badging = ${CFG_CODE}"
  else
    failed "versionCode does NOT agree three ways: app.config='${CFG_CODE}' app.json='${APP_CODE}' badging='${BADGE_CODE}'"
  fi
  note 'the runtime path that reads this value is the one reader the suite exercises (src/logging.ts:appVersion())'
else
  failed "$APK carries no readable assets/app.config — the displayed version would have nothing to read"
fi

printf '\n── 6. the build log ──\n'
if grep -qF 'Personae: release build signed with' logs/gradle-0141-w2.log; then
  pass "release signing was in use: $(grep -m1 'Personae: release build signed with' logs/gradle-0141-w2.log)"
else failed 'no release-signing line in logs/gradle-0141-w2.log — the silent debug-signed fallback may have fired'; fi
if grep -qF 'DEBUG-signed' logs/gradle-0141-w2.log; then failed 'the debug-signing fallback FIRED in this build'
else pass 'the debug-signing fallback did not fire'; fi
if grep -qF 'BUILD SUCCESSFUL' logs/gradle-0141-w2.log; then pass 'BUILD SUCCESSFUL in the build log'; else failed 'no BUILD SUCCESSFUL in logs/gradle-0141-w2.log'; fi

printf '\n── 6b. W2 teeth: four mutants, each caught by the case written for it ──\n'
mutant src/logic/appVersion.ts '  return `${version.name} ${version.version} (${version.versionCode})`;' \
  "  return 'Personae 0.14.1 (18)'; // MUTANT: a typed constant" \
  '328' 'the label is BUILT, not typed — the second value (9.9.9/99) is what catches a constant' 'W2-label-hardcoded'
mutant app/settings.tsx '    const installed = appVersion();' \
  "    const installed = { ...appVersion(), version: String(Constants.expoConfig?.version ?? 'unknown') }; // MUTANT: second reader" \
  '329' 'the ONE-reader guard is what catches a screen reading the config again' 'W2-second-reader'
mutant src/settingsPages.ts 'export function versionFooterRow(version: AppVersion, connection: string): SettingsFooterRow {' \
  'export function versionFooterRow(version: AppVersion, connection: string, _status?: unknown): SettingsFooterRow { // MUTANT: a gateway-shaped input' \
  '330' 'the offline check is what catches the row growing a gateway input' 'W2-gateway-input'
mutant src/logging.ts '  lines.push(`App: ${header.appVersion} (versionCode ${header.versionCode})`);' \
  '  lines.push(`App: ${header.appVersion} build ${header.versionCode}`); // MUTANT: the header line moved' \
  '331' 'the unchanged-contract check is what catches a moved header line' 'W2-header-shape'

printf '\n── 7. the revert measurements ──\n'
# 7.0a — W1 ALONE, on ITS OWN tip (a worktree of $W2^): the pre-W2 tree, where W1 is the newest thing.
# Measured fresh here rather than quoted from the preserved W1 transcript.
git worktree add --detach "$TMP/w1tip" "$W1_TIP" > "$TMP/wt-add.log" 2>&1
if [ -d "$TMP/w1tip" ]; then
  ln -s "$ROOT/node_modules" "$TMP/w1tip/node_modules"
  if ( cd "$TMP/w1tip" && git revert --no-commit "$W1" ) > "$TMP/w1tip-revert.log" 2>&1; then
    ( cd "$TMP/w1tip" && npm test ) > logs/verify-0.14.1-revert-w1-tip.log 2>&1
    note "npm test with W1 reverted on its OWN tip (${W1_TIP:0:7}): $(summary logs/verify-0.14.1-revert-w1-tip.log)"
    if printf '%s' "$(summary logs/verify-0.14.1-revert-w1-tip.log)" | grep -qE '^324/324 passed, 0 failed$'; then
      pass "W1 reverts ALONE and cleanly on its own tip (${W1_TIP:0:7}) — the reverted tree is 324/324, the pre-0.14.1 count"
    else
      failed "W1's own-tip revert is not 324/324 green: $(summary logs/verify-0.14.1-revert-w1-tip.log)"
      failed_names logs/verify-0.14.1-revert-w1-tip.log | sed 's/^/       /'
    fi
  else
    failed "git revert --no-commit of W1 did not apply cleanly on its own tip (${W1_TIP:0:7})"
    sed 's/^/       /' "$TMP/w1tip-revert.log"
  fi
  git worktree remove --force "$TMP/w1tip" > /dev/null 2>&1
else
  failed 'could not create the worktree for the W1-own-tip revert measurement'
fi

# 7.0b — W1 ALONE at the FINAL tip. Reported because it is NOT clean, and the reason is named: both
# workstreams appended to the same two files (tests/run.ts, src/i18n.ts). Measured in a worktree, so the
# main tree never sees the conflict.
git worktree add --detach "$TMP/tip" HEAD > /dev/null 2>&1
if [ -d "$TMP/tip" ]; then
  TIP_LOG="$( cd "$TMP/tip" && git revert --no-commit "$W1" 2>&1 )"
  TIP_RC=$?
  TIP_CONFLICTS="$( cd "$TMP/tip" && git diff --name-only --diff-filter=U | tr '\n' ' ' )"
  if [ "$TIP_RC" -eq 0 ]; then
    pass 'W1 alone also applies cleanly at the final tip'
  else
    note "W1 alone at the FINAL tip: rc=${TIP_RC} | conflicted: ${TIP_CONFLICTS:-<none>}"
    manual "W1's revert ALONE at the final tip (${W1:0:7}) does NOT apply cleanly — it conflicts in ${TIP_CONFLICTS:-the shared files}, the files W2 also edited. That is a WEAKER claim than 7.0a and it is reported rather than hidden: W1 is individually revertable on its own tip (measured above), and the two workstreams are individually revertable at the final tip NEWEST-FIRST (measured below). What is not true at the tip is 'revert the OLDER workstream first, alone, with no merge'."
  fi
  git worktree remove --force "$TMP/tip" > /dev/null 2>&1
else
  failed 'could not create the worktree for the final-tip revert attempt'
fi
if [ -z "$(dirty_paths)" ]; then pass 'both worktree measurements left the main tree untouched'
else failed 'the worktree measurements modified the main tree'; dirty_paths | sed 's/^/       /'; fi

# 7a/7b — the newest-first sequence in the MAIN tree: W2 alone, then W1 on top of it.
REVERTED_ALL=''
if git revert --no-commit "$W2" > logs/verify-0.14.1-revert-w2-git.log 2>&1; then
  REVERTED_W2="$(git diff --cached --name-only)"
  REVERTED_ALL="$REVERTED_ALL $REVERTED_W2"
  note "W2's revert rewrote: $(printf '%s' "$REVERTED_W2" | tr '\n' ' ')"
  npm test > logs/verify-0.14.1-revert-w2.log 2>&1
  note "npm test with W2 reverted: $(summary logs/verify-0.14.1-revert-w2.log)"
  if printf '%s' "$(summary logs/verify-0.14.1-revert-w2.log)" | grep -qE '^327/327 passed, 0 failed$'; then
    pass "W2 reverts alone at the final tip and the suite is green (327/327 — W2's four checks leave with it, W1's three stay)"
  else
    failed "the W2-reverted tree is not 327/327 green: $(summary logs/verify-0.14.1-revert-w2.log)"
    failed_names logs/verify-0.14.1-revert-w2.log | sed 's/^/       /'
  fi
  if git revert --no-commit "$W1" > logs/verify-0.14.1-revert-git.log 2>&1; then
    REVERTED_W1="$(git diff --cached --name-only)"
    REVERTED_ALL="$REVERTED_ALL $REVERTED_W1"
    note "W1's revert (on the W2-reverted tree) rewrote: $(printf '%s' "$REVERTED_W1" | tr '\n' ' ')"
    npm test > logs/verify-0.14.1-revert.log 2>&1
    note "npm test with W2 and W1 reverted: $(summary logs/verify-0.14.1-revert.log)"
    if printf '%s' "$(summary logs/verify-0.14.1-revert.log)" | grep -qE '^324/324 passed, 0 failed$'; then
      pass "W1 reverts alone on the W2-reverted tree and the suite is green (324/324 — the pre-0.14.1 count): both workstreams are individually revertable, newest first"
    else
      failed "the W2+W1-reverted tree is not 324/324 green: $(summary logs/verify-0.14.1-revert.log)"
      failed_names logs/verify-0.14.1-revert.log | sed 's/^/       /'
    fi
  else
    failed 'git revert --no-commit of W1 did not apply cleanly on the W2-reverted tree'
  fi
else
  failed 'git revert --no-commit of W2 did not apply cleanly'
fi
git reset -q
for path in $REVERTED_ALL; do
  [ -n "$path" ] || continue
  if git cat-file -e "HEAD:$path" 2>/dev/null; then git checkout -q -- "$path"; else rm -f -- "$path"; fi
done
DIRTY_AFTER="$(dirty_paths)"
if [ -z "$DIRTY_AFTER" ]; then pass 'the tree is restored after the revert measurements (no tracked modification left)'
else failed 'the tree is NOT clean after the revert measurements'; printf '%s\n' "$DIRTY_AFTER"; fi
if cmp -s "$TMP/backend.fixed.ts" src/api/backend.ts; then pass 'and the fixed backend.ts is still in place after the restore'
else failed 'backend.ts did not survive the revert/restore cycle'; fi

printf '\n── 8. the device items (nothing is claimed about a phone) ──\n'
DEVICES="$(adb devices 2>/dev/null | sed '1d' | grep -v '^$' || true)"
note "adb devices: ${DEVICES:-<none>}"
if [ -z "$DEVICES" ]; then
  manual 'install over 0.14.0 (same key, versionCode 17→18, firstInstallTime unchanged) — no device attached'
  manual 'a session created under `host` lands in ~/.hermes/profiles/host/state.db with profile_name=host — no device attached'
  manual 'the mismatch notice is visible on the roster screen — no device attached'
  manual 'the Settings index footer reads `Personae 0.14.1 (18)`, and its disclosure shows versionName, versionCode, the system and the connection — no device attached'
fi
manual "the LIVE gateway's own session.create frames were not captured (no box reachable from here) — the wire log is the mock's"

printf '\n── NOT verified ──\n'
note 'no phone was attached (adb devices empty): every device item above is MANUAL, never PASS'
note 'the live gateway was not called: its reply is read from its source (server.py:545-553), not measured on the box'
note 'the plugin (personae desktop plugin) was not touched and is out of scope by the brief'
note 'iOS parity is out of scope: only Android was built'

printf '\n%s PASS / %s FAIL / %s MANUAL\n' "$PASS" "$FAIL" "$MANUAL"
if [ "$FAIL" -eq 0 ]; then
  printf 'RESULT: PASS — 0.14.1 verified\n'
  exit 0
else
  printf 'RESULT: FAIL — 0.14.1 NOT verified (%s failing item(s))\n' "$FAIL"
  exit 1
fi
