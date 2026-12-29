#!/usr/bin/env bash
# tools/check.sh - the automated gate named in AGENTS.md.
# Exits 0 only when every REQUIRED check passes. Optional checks that need a
# browser or PHP are reported as SKIP and never fail the run.
#
#   bash tools/check.sh          required checks only
#   bash tools/check.sh --all    also run sprites, PHP and the ERD check
#
# Env (only needed for --all, defaults are the sandbox paths):
#   PLAYWRIGHT_CORE  path to playwright-core        CHROME  Chromium binary
#   PHP_BIN          php 8.4 binary                 LD_LIBRARY_PATH  for libgd
set -uo pipefail
cd "$(dirname "$0")/.."

ALL=0; [ "${1:-}" = "--all" ] && ALL=1
FAILED=(); SKIPPED=()

run() {                       # run <label> <command...>
  local label="$1"; shift
  printf '  %-30s ' "$label"
  local out rc
  out=$("$@" 2>&1); rc=$?
  if [ $rc -eq 0 ]; then
    printf 'ok    %s\n' "$(printf '%s' "$out" | grep -E 'passed|entries|check|keys' | tail -1)"
  else
    printf 'FAIL\n'
    printf '%s\n' "$out" | tail -15 | sed 's/^/        /'
    FAILED+=("$label")
  fi
}
skip() { printf '  %-30s skip  %s\n' "$1" "$2"; SKIPPED+=("$1"); }

echo "== required: node suites =="
for t in store shared audio mascot fx layout landing pets signin-rule generate_poses; do
  run "tests/$t" node "tests/$t.test.mjs"
done

echo "== required: assets and design =="
run "tools/check_mascots"  node tools/check_mascots.mjs
run "tools/contrast"       node tools/contrast.mjs
run "tools/storage-keys"   node tools/storage-keys.mjs

if [ $ALL -eq 1 ]; then
  echo "== optional =="
  PW="${PLAYWRIGHT_CORE:-/inner_container/opt/toolchains/.nvm/versions/node/v24.24.0/lib/node_modules/@playwright/mcp/node_modules/playwright-core}"
  CR="${CHROME:-/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome}"
  if [ -d "$PW" ] && [ -x "$CR" ]; then
    PLAYWRIGHT_CORE="$PW" CHROME="$CR" run "tests/sprites" node tests/sprites.test.mjs
  else
    skip "tests/sprites" "no playwright-core or Chromium"
  fi
  if command -v python3 >/dev/null 2>&1; then
    run "tools/build_erd --check" python3 tools/build_erd.py --check
  else
    skip "tools/build_erd --check" "no python3"
  fi
  PHPB="${PHP_BIN:-$(command -v php || true)}"
  if [ -n "$PHPB" ] && [ -x "$PHPB" ]; then
    PHP_BIN="$PHPB" run "tests/run-php-tests" bash tests/run-php-tests.sh
  else
    skip "tests/run-php-tests" "no php binary"
  fi
else
  skip "tests/sprites" "needs --all"
  skip "tests/run-php-tests" "needs --all"
fi

echo
if [ ${#SKIPPED[@]} -gt 0 ]; then echo "skipped: ${SKIPPED[*]}"; fi
if [ ${#FAILED[@]} -gt 0 ]; then
  echo "FAILED: ${FAILED[*]}"
  exit 1
fi
echo "check.sh: all required checks passed"
