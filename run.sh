#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -x .venv/bin/gunicorn ]]; then
  GUNICORN=.venv/bin/gunicorn
else
  GUNICORN=gunicorn
fi
exec "$GUNICORN" -b 0.0.0.0:8888 -w 2 app:app
