# shellcheck shell=bash
# Source from run-*.sh after setting ROOT. Loads .env then ENV-specific example defaults.

load_env() {
  local tier="${1:-${ENV:-production}}"
  if [[ -f "$ROOT/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "$ROOT/.env"
    set +a
  fi
  export ENV="${ENV:-$tier}"
  local example="$ROOT/config/${ENV}.env.example"
  if [[ -f "$example" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "$example"
    set +a
  fi
}

gunicorn_bin() {
  if [[ -x "$ROOT/.venv/bin/gunicorn" ]]; then
    echo "$ROOT/.venv/bin/gunicorn"
  else
    command -v gunicorn
  fi
}

python_bin() {
  if [[ -x "$ROOT/.venv/bin/python" ]]; then
    echo "$ROOT/.venv/bin/python"
  else
    command -v python3
  fi
}
