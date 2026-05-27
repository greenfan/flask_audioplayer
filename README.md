# Stealth Web Audio Player

Minimal Flask player for remote browser playback of a large XSPF playlist, with HTML5 canvas visualizers.

## Requirements

- Python 3.10+
- Audio files at paths listed in the playlist (on the server host)

```bash
make install
# or: python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

## Environments (dev vs prod)

| | **Development** | **Production** |
|---|-----------------|----------------|
| Purpose | Local hacking, auto-reload | LAN server (`0.0.0.0:8888`) |
| `ENV` | `development` | `production` |
| `DEBUG` | `1` | `0` |
| Default bind | `127.0.0.1:5000` | `0.0.0.0:8888` |
| Server | gunicorn `--reload`, 1 worker | gunicorn, no reload, `GUNICORN_WORKERS` (default 2) |
| Logs | `logs/dev-*.log` | `logs/access.log`, `logs/error.log` |

Copy an example env file and edit locally (never commit `.env`):

```bash
cp config/development.env.example .env   # dev machine
cp config/production.env.example .env    # prod host
```

Scripts load **`.env` first**, then merge defaults from `config/${ENV}.env.example`.

### Commands

```bash
make dev       # development: reload on port 5000
make prod      # production: foreground on 8888
make restart   # stop prod gunicorn + daemon on 8888
```

Equivalent:

```bash
./scripts/run-dev.sh
./scripts/run-prod.sh          # foreground
./scripts/run-prod.sh --daemon
./scripts/restart-prod.sh
```

Legacy: `./run.sh` → `scripts/run-prod.sh`.

## Environment variables

| Variable | Dev example | Prod example | Description |
|----------|-------------|--------------|-------------|
| `ENV` | `development` | `production` | Deployment tier |
| `DEBUG` | `1` | `0` | Verbose app logging |
| `HOST` | `127.0.0.1` | `0.0.0.0` | Bind address |
| `PORT` | `5000` | `8888` | HTTP port |
| `XSPF_PATH` | (your playlist) | (your playlist) | XSPF file on server |
| `GUNICORN_WORKERS` | `1` | `2` | Worker processes |
| `GUNICORN_TIMEOUT` | `120` | `120` | Worker timeout (seconds) |
| `ACCESS_LOG_FILE` | `logs/dev-access.log` | `logs/access.log` | Gunicorn access log |
| `ERROR_LOG_FILE` | `logs/dev-error.log` | `logs/error.log` | Gunicorn error log |
| `LOG_LEVEL` | `debug` | `info` | Gunicorn log level |

Optional: `deploy/gunicorn.conf.py` for `gunicorn -c deploy/gunicorn.conf.py src.web.app:app`.

## Git workflow

```text
main                          stable releases (merge from develop)
develop                       integration branch (optional)
feature/*                     e.g. feature/diamond-radial-visualizer
```

1. Branch from `develop` (or `main` if no `develop` yet): `git checkout -b feature/my-change`
2. Commit; open PR into `develop`
3. Release: merge `develop` → `main`, tag, deploy with `make restart` on the server

Never commit `.env` or secrets. Example files live under `config/*.env.example`.

## UI

| Control | Effect |
|---------|--------|
| **viz mode dropdown** | HTML5 Web Audio canvas visualizer (diamond radial default, bars, wave, mirror, peaks) |
| **DEFAULT tab** | Saved playlist; use **+** on tracks to add |

## API

- `GET /api/stats`, `/api/playlist`, `/api/track/<id>`, `/api/stream/<id>`
- `GET /api/playlists/DEFAULT`, `POST /api/playlists/DEFAULT/add`

## iOS / iPad background playback

See previous README section — `userPaused`, Media Session, wake lock, keep-alive oscillator.

## Limitations

- ~16k tracks indexed at startup (~1s).
- No authentication — trusted LAN or reverse proxy only.

## Layout

```text
config/                    ENV example files (committed)
deploy/gunicorn.conf.py    optional gunicorn settings
docs/
logs/                      runtime logs (gitignored)
scripts/                   run-dev.sh, run-prod.sh, restart-prod.sh
src/web/                   Flask app, playlist index, saved playlists
  app.py
  playlist.py
  saved_playlist.py
  paths.py
static/                    Flask static assets
templates/
data/playlists/
Makefile
requirements.txt
run.sh                     → scripts/run-prod.sh
```
