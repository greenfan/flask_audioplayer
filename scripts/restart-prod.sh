#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/load-env.sh
source "$ROOT/scripts/load-env.sh"
load_env production
: "${PORT:=8888}"

stop_prod() {
  local pids
  pids=$(
    pgrep -f "${ROOT}/.venv/bin/gunicorn.*(src\\.web\\.app:app|app:app)" 2>/dev/null || true
  )
  if [[ -n "$pids" ]]; then
    echo "stopping gunicorn: $pids"
    kill $pids 2>/dev/null || true
    sleep 1
  fi
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${PORT}/tcp" 2>/dev/null || true
    sleep 1
  fi
}

stop_prod
exec "$ROOT/scripts/run-prod.sh" --daemon
