#!/usr/bin/env bash
# Runs the API suites against the PHP backend on throwaway SQLite databases
# (OCCUAID_DB). MySQL cannot be exercised here: SQL that differs between the
# two drivers (FOR UPDATE, generated-column guards) is reviewed by hand.
# Optional: PHP_BIN=/path/to/php PORT=8000
set -u
cd "$(dirname "$0")/.."
PHP_BIN=${PHP_BIN:-php}
PORT=${PORT:-8000}
SCRATCH=$(mktemp -d "${PWD}/.scratch-XXXXXX")
PIDS=""
trap 'kill $PIDS 2>/dev/null; rm -rf "$SCRATCH"' EXIT

"$PHP_BIN" -v | head -1
for f in php/*.php api/*.php tests/*.php; do "$PHP_BIN" -l "$f" >/dev/null || { echo "lint failed: $f"; exit 1; }; done
echo "Database driver for all suites: SQLite (OCCUAID_DB)"

"$PHP_BIN" tests/policy.test.php || exit 1

SUITES="rbac validation workflow rooms-admin"
i=0
for s in $SUITES; do
  OCCUAID_DB="$SCRATCH/$s.db" "$PHP_BIN" tests/prepare-db.php || exit 1
  OCCUAID_CLOCK_OFFSET_FILE="$SCRATCH/$s.clock" OCCUAID_DB="$SCRATCH/$s.db" PHP_CLI_SERVER_WORKERS=4 "$PHP_BIN" -S "localhost:$((PORT + i))" php/router.php >"$SCRATCH/$s.log" 2>&1 &
  PIDS="$PIDS $!"
  i=$((i + 1))
done
sleep 1

STATUS=0
i=0
for s in $SUITES; do
  echo "--- tests/$s.test.mjs"
  OCCUAID_CLOCK_OFFSET_FILE="$SCRATCH/$s.clock" BASE="http://localhost:$((PORT + i))" node "tests/$s.test.mjs" || STATUS=1
  i=$((i + 1))
done
[ $STATUS -eq 0 ] && echo "ALL SUITES PASSED (SQLite)" || echo "SOME CHECKS FAILED"
exit $STATUS
