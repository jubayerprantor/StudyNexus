#!/usr/bin/env bash
# Starts StudyNexus in smoke test mode and checks that Home opened and the app closed cleanly.
# Usage: smoke-test.sh <command that starts the app> [arguments...]
set -euo pipefail

LIMIT_SECS=45
dir="$(mktemp -d)"
out="$dir/result.txt"
if command -v cygpath > /dev/null; then out="$(cygpath -w "$out")"; fi

echo "Starting: $*"
STUDYNEXUS_SMOKE_TEST=1 STUDYNEXUS_SMOKE_TEST_OUT="$out" "$@" > "$dir/log.txt" 2>&1 &
pid=$!

code=""
for ((i = 0; i < LIMIT_SECS * 2; i++)); do
  if ! kill -0 "$pid" 2> /dev/null; then
    code=0
    wait "$pid" || code=$?
    break
  fi
  sleep 0.5
done
if [ -z "$code" ]; then
  kill -9 "$pid" 2> /dev/null || true
fi

result="$(cat "$dir/result.txt" 2> /dev/null | tr -d '\r' || true)"
echo "Result: ${result:-none}"
echo "Exit code: ${code:-none, stopped after ${LIMIT_SECS}s}"

if [ "$result" = "SMOKE_TEST_OK" ] && [ "$code" = "0" ]; then
  exit 0
fi

echo "::error::StudyNexus did not start correctly (${result:-no result}, exit code ${code:-none})."
echo "If this release is older than v0.2.0-rc.1, it has no smoke test mode and cannot pass."
echo "--- App output"
cat "$dir/log.txt"
for base in "${APPDATA:-}" "$HOME/.local/share" "$HOME/Library/Application Support" "$HOME/Library/Logs"; do
  if [ -n "$base" ] && [ -d "$base/com.studynexus.smoketest/logs" ]; then
    echo "--- App log"
    cat "$base/com.studynexus.smoketest/logs/"* || true
  fi
done
exit 1
