#!/usr/bin/env bash
# Deprecated: use `make prod` or scripts/run-prod.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
exec "$ROOT/scripts/run-prod.sh" "$@"
