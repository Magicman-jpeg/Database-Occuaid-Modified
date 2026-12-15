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
for f in php/*.php deploy/vercel-php/*.php tests/*.php; do "$PHP_BIN" -l "$f" >/dev/null || { echo "lint failed: $f"; exit 1; }; done
echo "Database driver for all suites: SQLite (OCCUAID_DB)"

"$PHP_BIN" tests/policy.test.php || exit 1
"$PHP_BIN" tests/demo-reset.test.php || exit 1
"$PHP_BIN" tests/schema.test.php || exit 1
"$PHP_BIN" tests/staff-migration.test.php || exit 1

SUITES="rbac validation workflow rooms-admin reset demo-seed audit staff"
i=0
for s in $SUITES; do
  OCCUAID_DB="$SCRATCH/$s.db" "$PHP_BIN" tests/prepare-db.php || exit 1
  OCCUAID_ENV=demo OCCUAID_CLOCK_OFFSET_FILE="$SCRATCH/$s.clock" OCCUAID_DB="$SCRATCH/$s.db" PHP_CLI_SERVER_WORKERS=4 "$PHP_BIN" -S "localhost:$((PORT + i))" php/router.php >"$SCRATCH/$s.log" 2>&1 &
  PIDS="$PIDS $!"
  i=$((i + 1))
done
# Two more servers on the reset suite's database, one with OCCUAID_ENV unset and one set to production,
# to prove the backend refuses Reset Demo Data and Load Simulated Data outside a demo environment.
NOENV_PORT=$((PORT + i))
env -u OCCUAID_ENV OCCUAID_DB="$SCRATCH/reset.db" "$PHP_BIN" -S "localhost:$NOENV_PORT" php/router.php >"$SCRATCH/reset-noenv.log" 2>&1 &
PIDS="$PIDS $!"
PROD_PORT=$((PORT + i + 1))
OCCUAID_ENV=production OCCUAID_DB="$SCRATCH/reset.db" "$PHP_BIN" -S "localhost:$PROD_PORT" php/router.php >"$SCRATCH/reset-prod.log" 2>&1 &
PIDS="$PIDS $!"
# The demo-seed suite also checks that the retired OCCUAID_SEED_DEMO=1 no longer seeds anything.
LEGACY_PORT=$((PORT + i + 2))
OCCUAID_ENV=demo OCCUAID_SEED_DEMO=1 OCCUAID_DB="$SCRATCH/legacy.db" "$PHP_BIN" -S "localhost:$LEGACY_PORT" php/router.php >"$SCRATCH/legacy.log" 2>&1 &
PIDS="$PIDS $!"
sleep 1

STATUS=0
i=0
for s in $SUITES; do
  echo "--- tests/$s.test.mjs"
  PHP_BIN="$PHP_BIN" OCCUAID_DB="$SCRATCH/$s.db" BASE_NOENV="http://localhost:$NOENV_PORT" BASE_PROD="http://localhost:$PROD_PORT" BASE_LEGACY="http://localhost:$LEGACY_PORT" OCCUAID_CLOCK_OFFSET_FILE="$SCRATCH/$s.clock" BASE="http://localhost:$((PORT + i))" node "tests/$s.test.mjs" || STATUS=1
  i=$((i + 1))
done
[ $STATUS -eq 0 ] && echo "ALL SUITES PASSED (SQLite)" || echo "SOME CHECKS FAILED"
exit $STATUS
