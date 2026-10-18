#!/usr/bin/env bash
# Drive the Personae MOBILE end-to-end on a real phone over adb.
#
#   ./run-e2e-mobile.sh                     # the flow against the attached device
#   ./run-e2e-mobile.sh --install-if-behind # install dist/ first when the phone is older than the tree
#   ./run-e2e-mobile.sh --keep              # leave the session unarchived, for eyeballing
#
# What it needs, and what it costs:
#   * a Pixel (or any Android 11+) with wireless debugging on, reachable over adb;
#     `adb connect <ip>:<port>` once, or set ADB_SERIAL;
#   * TWO real model turns on the test profile (default `personae-e2e`) — the same cost the desktop
#     harness pays;
#   * the phone pointed at a live gateway. The gate is the roster: it never paints without one.
#
# The pane's own logic is covered by `npm test` (333 checks). This answers a different question: does
# the phone, tapped the way a person taps it, still create / send / rename / archive / search — and
# does the STORE agree afterwards. `tests/e2e_mobile.py` holds the steps and every assertion.
set -euo pipefail
cd "$(dirname "$0")"

PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || { echo "no python3 on PATH (set PYTHON=…)" >&2; exit 2; }
command -v adb >/dev/null 2>&1 || { echo "no adb on PATH" >&2; exit 2; }

exec "$PY" ./e2e_mobile.py "$@"
