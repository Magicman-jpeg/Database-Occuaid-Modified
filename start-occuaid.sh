#!/usr/bin/env bash
# One-click local OccuAid server (PHP built-in server + SQLite). Stop with Ctrl+C.
set -u

usage() {
  cat <<'USAGE'
Usage: ./start-occuaid.sh [--lan] [--help]

Starts OccuAid on this computer and opens it in your browser.

  --lan        Listen on all network interfaces so other devices on the same
               Wi-Fi can open it (they all share this one server). Same as LAN=1.

Environment variables:
  PHP_BIN      Path to the php program (default: php)
  PORT         First port to try (default: 8000; the next free one is used)
  NO_BROWSER=1 Do not open the browser
  LAN=1        Same as --lan
USAGE
}

LAN="${LAN:-0}"
for arg in "$@"; do
  case "$arg" in
    --lan) LAN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

PHP_BIN="${PHP_BIN:-php}"

install_hint() {
  cat >&2 <<'HINT'
Install PHP 8 with the SQLite extension, then run this again:
  Windows: install XAMPP (https://www.apachefriends.org) or download PHP from https://windows.php.net
  macOS:   brew install php
  Linux:   sudo apt install php-cli php-sqlite3
HINT
}

if ! command -v "$PHP_BIN" >/dev/null 2>&1; then
  echo "PHP was not found (looked for: $PHP_BIN)." >&2
  install_hint
  exit 1
fi
if ! "$PHP_BIN" -m 2>/dev/null | grep -qi '^pdo_sqlite$'; then
  echo "PHP is installed ($PHP_BIN) but the pdo_sqlite extension is missing." >&2
  install_hint
  exit 1
fi

cd "$(dirname "$0")" || exit 1
ROOT="$(pwd)"

port_busy() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1
}

PORT="${PORT:-8000}"
START_PORT="$PORT"
tries=0
while port_busy "$PORT"; do
  PORT=$((PORT + 1))
  tries=$((tries + 1))
  if [ "$tries" -ge 100 ]; then
    echo "No free port found between $START_PORT and $PORT." >&2
    exit 1
  fi
done
if [ "$PORT" != "$START_PORT" ]; then
  echo "Port $START_PORT is already in use, using port $PORT instead."
fi

if [ "$LAN" = "1" ]; then HOST=0.0.0.0; else HOST=127.0.0.1; fi

mkdir -p data
export OCCUAID_ENV=demo
export OCCUAID_DB="$ROOT/data/occuaid.db"
export PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-4}"

SERVER_PID=""
cleanup() {
  trap - INT TERM EXIT
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
  echo "OccuAid stopped."
}
trap 'exit 130' INT
trap 'exit 143' TERM
trap cleanup EXIT

"$PHP_BIN" -S "$HOST:$PORT" php/router.php >/dev/null 2>&1 &
SERVER_PID=$!

URL="http://localhost:$PORT/"
ready=0
for _ in $(seq 1 50); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -o /dev/null "http://127.0.0.1:$PORT/api/health" 2>/dev/null && ready=1
  else
    "$PHP_BIN" -r 'exit(@file_get_contents($argv[1]) === false ? 1 : 0);' "http://127.0.0.1:$PORT/api/health" 2>/dev/null && ready=1
  fi
  [ "$ready" = 1 ] && break
  sleep 0.2
done
if [ "$ready" != 1 ]; then
  echo "The server did not start answering on port $PORT." >&2
  exit 1
fi

LAN_IP=""
if [ "$LAN" = "1" ]; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "$LAN_IP" ] || LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || true)"
fi

echo
echo "OccuAid is running at: $URL"
if [ "$LAN" = "1" ]; then
  if [ -n "$LAN_IP" ]; then
    echo "On your network:       http://$LAN_IP:$PORT/"
  else
    echo "On your network:       http://<this-computer-ip>:$PORT/ (IP address not detected)"
  fi
  echo "Other devices on the same Wi-Fi can open that address. They all share this one server."
fi
echo
echo "Demo accounts:"
echo "  admitting   / Admitting2025!"
echo "  supervisor  / Supervisor2025!"
echo "  admin       / Admin2025!"
echo
echo "Press Ctrl+C to stop."

if [ "${NO_BROWSER:-0}" != "1" ]; then
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then open "$URL" >/dev/null 2>&1 &
  elif command -v start >/dev/null 2>&1; then start "$URL" >/dev/null 2>&1 &
  fi
fi

wait "$SERVER_PID"
