#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/load-env.sh
source "$ROOT/scripts/load-env.sh"
load_env development

: "${HOST:=127.0.0.1}"
: "${PORT:=5000}"
: "${GUNICORN_WORKERS:=1}"
: "${ACCESS_LOG_FILE:=$ROOT/logs/dev-access.log}"
: "${ERROR_LOG_FILE:=$ROOT/logs/dev-error.log}"
: "${LOG_LEVEL:=debug}"

mkdir -p "$ROOT/logs"
export PYTHONPATH="$ROOT"

GUNICORN="$(gunicorn_bin)"
echo "dev: ENV=$ENV DEBUG=$DEBUG http://${HOST}:${PORT}/ (reload on)"
exec "$GUNICORN" \
  -b "${HOST}:${PORT}" \
  -w "$GUNICORN_WORKERS" \
  --reload \
  --log-level "$LOG_LEVEL" \
  --access-logfile "$ACCESS_LOG_FILE" \
  --error-logfile "$ERROR_LOG_FILE" \
  --timeout "${GUNICORN_TIMEOUT:-120}" \
  src.web.app:app
