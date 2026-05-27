# Stealth Web Audio Player

Flask + HTML5 player for a large **XSPF** library on the server. Browse, stream (HTTP Range), canvas visualizers. **Personal playlist: `DEFAULT`** — curated track IDs in `data/playlists/DEFAULT.json` (not the full XSPF).

## Run

```bash
make install && make dev    # 127.0.0.1:5000, reload
make prod                   # 0.0.0.0:8888
```

Copy `config/development.env.example` or `config/production.env.example` → repo-root `.env` (never commit). Scripts merge `.env` + `config/${ENV}.env.example`.

| `ENV` | Bind | Server |
|-------|------|--------|
| `development` | `127.0.0.1:5000` | gunicorn `--reload` |
| `production` | `0.0.0.0:8888` | gunicorn, `GUNICORN_WORKERS` |

## What loads what

| Source | Role | Change via |
|--------|------|------------|
| **XSPF** | Full library index (~16k tracks, paths on disk) | `XSPF_PATH` in `.env` (default in `src/web/app.py`: `urang_cleaned.xspf`) |
| **`DEFAULT`** | Your saved subset (track IDs only) | Edit `data/playlists/DEFAULT.json`, or UI **+** / **-** / tab **DEFAULT** |
| **Other saved** | Extra JSON playlists | `data/playlists/<NAME>.json` or **++** menu → create |

Restart after changing `XSPF_PATH` (index loads once at startup). Saved JSON updates live via API.

**Key env:** `XSPF_PATH`, `HOST`, `PORT`, `ENV`, `DEBUG`, `GUNICORN_*`, log paths — see `config/*.env.example`.

## UI

| Area | Behavior |
|------|----------|
| **Genres / Artists / All** | Drill or paginated list; search filters tracks |
| **DEFAULT** | Saved playlist; row **-** removes; elsewhere row **+** adds |
| **+** | Add now-playing → `DEFAULT` |
| **++** | Add to another playlist or create (`A-Za-z0-9_-`) |
| **viz** | `radial`, `diamond`, `bars`, `wave`, `mirror`, `peaks` (sessionStorage) |

![Player UI](Screenshot_00.png)

iOS: Media Session, wake lock, silent keep-alive oscillator — background playback on LAN.

## API (short)

- Library: `GET /api/stats`, `/api/playlist`, `/api/browse/{genres,artists,tracks}`, `/api/track/<id>`, `/api/stream/<id>`
- Saved: `GET /api/playlists`, `GET|POST /api/playlists/<NAME>`, `POST .../add`, `POST .../remove`

## Stack

Python 3.10+, Flask, Gunicorn · vanilla JS + Web Audio canvas · JSON playlists under `data/playlists/`

## Layout

`src/web/` app · `static/` · `templates/` · `scripts/` · `deploy/gunicorn.conf.py` · `docs/CUSTOM_VISUALIZERS.md`

**Limits:** No auth — trusted LAN or reverse proxy. Missing files skipped at play time.
