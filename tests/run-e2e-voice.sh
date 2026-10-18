#!/usr/bin/env bash
# Drive the Personae MOBILE voice path on a real phone: send a voice note, get a reply, send another.
#
#   ./run-e2e-voice.sh                     # two notes, ~2s each, two real model turns
#   PERSONAE_VOICE_SECONDS=3 ./run-e2e-voice.sh
#
# Needs the same things as the typed run: wireless debugging (or ADB_SERIAL), the phone UNLOCKED, and a
# live gateway. Shares the driver with `run-e2e-mobile.sh` — see tests/e2e_mobile.py for the plumbing
# and tests/e2e_voice.py for what a voice note has to prove (a `file.attach` ref riding the message
# text, an answer, twice).
set -euo pipefail
cd "$(dirname "$0")"

PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || { echo "no python3 on PATH (set PYTHON=…)" >&2; exit 2; }
command -v adb >/dev/null 2>&1 || { echo "no adb on PATH" >&2; exit 2; }

exec "$PY" ./e2e_voice.py "$@"
