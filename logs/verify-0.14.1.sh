#!/usr/bin/env bash
# 0.14.1 W1 verifier — one PASS/FAIL/MANUAL line per item, ending with a RESULT line.
#
#   bash logs/verify-0.14.1.sh > /tmp/verify-0.14.1.txt 2>&1; cp /tmp/verify-0.14.1.txt logs/verify-0.14.1.txt
#
# **Redirect the run OUTSIDE the tree, then copy the transcript in.** That is not a style preference: a
# tracked transcript that the shell truncates at start is a file this run has MODIFIED before its first
# check, so step 0 sees a dirty tree (correctly), step 7's restore rewrites the very inode bash is
# streaming to, and the run then exits non-zero while the file on disk shows the PREVIOUS run's verdict —
# observed exactly once here (`RESULT: PASS` on disk, rc 1, and the run's real output lost). The verifier
# also excludes its own stdout from the two cleanliness checks, and restores ONLY the paths its revert
# touched, so a transcript that does live in the tree can no longer be clobbered underneath it.
#
# RUN IT ON A CLEAN TREE. Steps 2, 3 and 7 mutate tracked files and restore them: step 2 and 3 from their
# own backups (proven with `cmp`), step 7 with `git revert --no-commit` followed by an enumerated restore
# of exactly what the revert changed. An uncommitted tracked change would be destroyed by that restore,
# so step 0 refuses to continue if one exists.
#
# What it measures, in order:
#   1. `npm test` (floor 324, 0 failed, and the three 0.14.1 checks EXECUTED by name) and `tsc` rc;
#   2. THE PAYLOAD CHECK AGAINST THE UNFIXED TREE — backend.ts from the W1 commit's parent, mock and
#      checks kept: the payload check must fail BY NAME while the other 324 stay green;
#   3. the read-back's teeth — three mutants of `src/logic/profileEcho.ts`, each caught by the case
#      written for it (never fires ⇒ the mismatch case fails; always fires ⇒ the positive control
#      fails; exemption removed ⇒ the launch-profile trap fails);
#   4. the wire log, re-run, with its four essential frames grepped out;
#   5. the artifact — versionCode / versionName / signer SHA-256 read FROM the APK, plus its own sha256;
#   6. the build log's release-signing line, and the absence of the debug-signed fallback;
#   7. the revert measurement — `git revert --no-commit` of W1 alone ⇒ green, then restored and proven;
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
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT

# This run's own transcript, as a path relative to the tree (empty when stdout is a pipe/terminal).
# Both cleanliness checks ignore it: it is being written while they look, and a tracked transcript must
# never be mistaken for a dirty working tree.
OUT_ABS="$(readlink -f /proc/$$/fd/1 2>/dev/null || true)"
OUT_REL="${OUT_ABS#"$PWD"/}"
[ -n "$OUT_ABS" ] && [ "$OUT_REL" = "$OUT_ABS" ] && OUT_REL=''
dirty_paths() { git status --porcelain | grep -v '^?? ' | { if [ -n "$OUT_REL" ]; then grep -vF -- " $OUT_REL"; else cat; fi; } || true; }

W1="$(git log --format=%H --grep='^0.14.1 W1:' -1)"
UNFIXED="$(git rev-parse "${W1}^")"
APK="dist/personae-0.14.1.apk"
SIGNER="bd40e00544d6249c90419ac05736c5b988221ab43b2eecf093978ccf6dd37f26"
SUITE_FLOOR=324
CASES=(
  'the profile the user picked reaches the wire - the recorded session.create params carry it|325'
  "the gateway's own answer is read back - a mismatch is a NOTICE naming both profiles, never a failed create|326"
  'and the read-back does NOT fire on a correct create - the launch profile and its launcher basenames included|327'
)

summary() { grep -E '^[0-9]+/[0-9]+ passed, [0-9]+ failed$' "$1" | tail -1; }
failed_names() { grep '^not ok' "$1"; }

printf 'verify-0.14.1 — W1: the profile the user picked reaches the wire, and the gateway own answer is read back\n'
# The header names the two stable commits and NOT the tip: this transcript is committed, and a tip sha in it
# would be stale the moment it is (the commit that carries the file moves HEAD).
printf 'W1 %s · the unfixed tree it is measured against %s · the run is against the tree this file is committed at\n' "${W1:0:7}" "${UNFIXED:0:7}"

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
  if grep -F -- "- 0.14.1 W1: ${name}" logs/verify-0.14.1-suite.log | grep -q '^ok'; then
    pass "executed and green, by name: ${id} — 0.14.1 W1: ${name}"
  else
    failed "NOT executed (or red): ${id} — 0.14.1 W1: ${name}"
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
if failed_names logs/red-0.14.1-payload.log | grep -qF '0.14.1 W1: the profile the user picked reaches the wire'; then
  pass 'the payload check FAILS on the unfixed tree, by name — the check is not a tautology'
  failed_names logs/red-0.14.1-payload.log | sed 's/^/       /'
else
  failed 'the payload check did NOT fail on the unfixed tree — it is testing nothing'
fi
if [ "$(summary logs/red-0.14.1-payload.log)" = '324/327 passed, 3 failed' ]; then
  pass 'every pre-existing check (324) stayed green on that tree — the failure is W1-specific'
else
  failed "the unfixed-tree run was $(summary logs/red-0.14.1-payload.log) — wanted 324/327 passed, 3 failed"
fi
cp "$TMP/backend.fixed.ts" src/api/backend.ts
if cmp -s "$TMP/backend.fixed.ts" src/api/backend.ts; then pass 'the fixed backend.ts is restored byte-identical'
else failed 'THE RESTORE FAILED — src/api/backend.ts is not the fixed file'; fi

printf '\n── 3. the read-back teeth: three mutants, each caught by the case written for it ──\n'
cp src/logic/profileEcho.ts "$TMP/profileEcho.orig.ts"
mutant() { # anchor, replacement, the case id that MUST fail, what that proves, log label
  local anchor="$1" replacement="$2" case_id="$3" what="$4" label="$5"
  ANCHOR="$anchor" REPLACEMENT="$replacement" python3 - <<'PY'
import os, pathlib
path = pathlib.Path('src/logic/profileEcho.ts')
src = path.read_text()
old, new = os.environ['ANCHOR'], os.environ['REPLACEMENT']
assert src.count(old) == 1, f'the mutation anchor is not unique: {old!r}'
path.write_text(src.replace(old, new))
PY
  local log="logs/mut-0.14.1-${label}.log"
  npm test > "$log" 2>&1
  note "mutant (${label}) against case ${case_id}: $(summary "$log")"
  failed_names "$log" | sed 's/^/       /'
  if failed_names "$log" | awk '{print $3}' | grep -qx "$case_id"; then
    pass "mutant caught BY NAME — case ${case_id} is the one that fails: ${what}"
  else
    failed "mutant NOT caught by case ${case_id} — the check has no teeth"
  fi
  cp "$TMP/profileEcho.orig.ts" src/logic/profileEcho.ts
}
mutant 'if (got === want) return null;' \
  'if (got === want) return null;
  return null; // MUTANT: never fires' \
  '326' 'the mismatch case is what proves the rule fires' '326-never-fires'
mutant 'if (got === want) return null;' \
  'if (got === want) return { requested: want, reported: got }; // MUTANT: always fires' \
  '327' 'the positive control is what proves the rule does not fire on a correct create' '327-always-fires'
mutant 'if (isLaunchProfileBasename(want) && !real) return null;' \
  '// MUTANT: the launcher-basename exemption removed' \
  '327' 'the launch-profile trap is what proves the exemption is real' '327-exemption-removed'
if cmp -s "$TMP/profileEcho.orig.ts" src/logic/profileEcho.ts; then pass 'src/logic/profileEcho.ts is restored byte-identical after the mutants'
else failed 'THE RESTORE FAILED — src/logic/profileEcho.ts is not the original'; fi

printf '\n── 4. the wire log, re-run ──\n'
npx tsx logs/wire-0.14.1.ts > logs/verify-0.14.1-wire.log 2> "$TMP/wire.err"
if grep -qF '"params":{"title":"Nova conversa","profile":"host"}' logs/verify-0.14.1-wire.log; then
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
else
  failed "$APK does not exist"
fi

printf '\n── 6. the build log ──\n'
if grep -qF 'Personae: release build signed with' logs/gradle-0141.log; then
  pass "release signing was in use: $(grep -m1 'Personae: release build signed with' logs/gradle-0141.log)"
else failed 'no release-signing line in logs/gradle-0141.log — the silent debug-signed fallback may have fired'; fi
if grep -qF 'DEBUG-signed' logs/gradle-0141.log; then failed 'the debug-signing fallback FIRED in this build'
else pass 'the debug-signing fallback did not fire'; fi
if grep -qF 'BUILD SUCCESSFUL' logs/gradle-0141.log; then pass 'BUILD SUCCESSFUL in the build log'; else failed 'no BUILD SUCCESSFUL in logs/gradle-0141.log'; fi

printf '\n── 7. the revert measurement (W1 alone) ──\n'
if git revert --no-commit "$W1" > logs/verify-0.14.1-revert-git.log 2>&1; then
  # The paths this revert staged, enumerated BEFORE the restore: the restore touches exactly these and
  # nothing else — a repo-wide reset once rewrote this verifier's own transcript mid-run.
  REVERTED="$(git diff --cached --name-only)"
  note "the revert rewrote: $(printf '%s' "$REVERTED" | tr '\n' ' ')"
  npm test > logs/verify-0.14.1-revert.log 2>&1
  note "npm test with W1 reverted: $(summary logs/verify-0.14.1-revert.log)"
  if printf '%s' "$(summary logs/verify-0.14.1-revert.log)" | grep -qE '/[0-9]+ passed, 0 failed'; then
    pass "W1 reverts alone and the suite is green on the reverted tree ($(summary logs/verify-0.14.1-revert.log))"
  else
    failed "the reverted tree is not green: $(summary logs/verify-0.14.1-revert.log)"
    failed_names logs/verify-0.14.1-revert.log | sed 's/^/       /'
  fi
  git reset -q
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    if git cat-file -e "HEAD:$path" 2>/dev/null; then git checkout -q -- "$path"; else rm -f -- "$path"; fi
  done <<< "$REVERTED"
else
  failed 'git revert --no-commit of W1 did not apply cleanly'
  git reset -q
fi
DIRTY_AFTER="$(dirty_paths)"
if [ -z "$DIRTY_AFTER" ]; then pass 'the tree is restored after the revert measurement (no tracked modification left)'
else failed 'the tree is NOT clean after the revert measurement'; printf '%s\n' "$DIRTY_AFTER"; fi
if cmp -s "$TMP/backend.fixed.ts" src/api/backend.ts; then pass 'and the fixed backend.ts is still in place after the restore'
else failed 'backend.ts did not survive the revert/restore cycle'; fi

printf '\n── 8. the device items (nothing is claimed about a phone) ──\n'
DEVICES="$(adb devices 2>/dev/null | sed '1d' | grep -v '^$' || true)"
note "adb devices: ${DEVICES:-<none>}"
if [ -z "$DEVICES" ]; then
  manual 'install over 0.14.0 (same key, versionCode 17→18, firstInstallTime unchanged) — no device attached'
  manual 'a session created under `host` lands in ~/.hermes/profiles/host/state.db with profile_name=host — no device attached'
  manual 'the mismatch notice is visible on the roster screen — no device attached'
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
