#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/load-env.sh
source "$ROOT/scripts/load-env.sh"
load_env production

: "${HOST:=0.0.0.0}"
: "${PORT:=8888}"
: "${GUNICORN_WORKERS:=2}"
: "${ACCESS_LOG_FILE:=$ROOT/logs/access.log}"
: "${ERROR_LOG_FILE:=$ROOT/logs/error.log}"
: "${LOG_LEVEL:=info}"

mkdir -p "$ROOT/logs"
export PYTHONPATH="$ROOT"

DAEMON=0
[[ "${1:-}" == "--daemon" || "${1:-}" == "-d" ]] && DAEMON=1

GUNICORN="$(gunicorn_bin)"
ARGS=(
  -b "${HOST}:${PORT}"
  -w "$GUNICORN_WORKERS"
  --log-level "$LOG_LEVEL"
  --access-logfile "$ACCESS_LOG_FILE"
  --error-logfile "$ERROR_LOG_FILE"
  --timeout "${GUNICORN_TIMEOUT:-120}"
  --chdir "$ROOT"
  src.web.app:app
)

echo "prod: ENV=$ENV DEBUG=$DEBUG bind=${HOST}:${PORT} workers=$GUNICORN_WORKERS"

if [[ "$DAEMON" -eq 1 ]]; then
  nohup "$GUNICORN" "${ARGS[@]}" >>"$ROOT/logs/gunicorn.log" 2>&1 &
  echo "started pid $! (logs: $ACCESS_LOG_FILE)"
else
  exec "$GUNICORN" "${ARGS[@]}"
fi
