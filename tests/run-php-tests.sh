#!/usr/bin/env bash
# Runs the API tests against the PHP backend using throwaway databases.
# Your local hospital.db is never touched.
# Optional: PHP_BIN=/path/to/php PORT=8000
set -u
cd "$(dirname "$0")/.."
PHP_BIN=${PHP_BIN:-php}
PORT=${PORT:-8000}
PORT2=$((PORT + 1))
SCRATCH=$(mktemp -d "${PWD}/.scratch-XXXXXX")
SRV=""
trap 'kill $SRV 2>/dev/null; rm -rf "$SCRATCH"' EXIT

"$PHP_BIN" -v | head -1
for f in php/*.php api/*.php; do "$PHP_BIN" -l "$f" || exit 1; done

# A missing DB file is created from schema.sql, then migrations/ are applied.
# Each suite gets its own fresh database.
OCCUAID_DB="$SCRATCH/test.db" "$PHP_BIN" -S "localhost:$PORT" php/router.php >"$SCRATCH/server.log" 2>&1 &
SRV="$!"
OCCUAID_DB="$SCRATCH/room-first.db" "$PHP_BIN" -S "localhost:$PORT2" php/router.php >"$SCRATCH/server2.log" 2>&1 &
SRV="$SRV $!"
sleep 1

STATUS=0
echo "--- tests/php-api.test.mjs"
BASE="http://localhost:$PORT" node tests/php-api.test.mjs || STATUS=1
echo "--- tests/room-first.test.mjs"
BASE="http://localhost:$PORT2" node tests/room-first.test.mjs || STATUS=1
exit $STATUS
