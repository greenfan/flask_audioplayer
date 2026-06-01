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
| **viz** | **240px** canvas · `burning ship`, `radial`, `diamond`, `fractal`, `bars`, `wave`, `mirror`, `peaks` (sessionStorage) |

![Player UI](Screenshot_00.png)

iOS: Media Session, wake lock, silent keep-alive oscillator — background playback on LAN.

## Offline MP3 caching

- Playback stays network-first while online: the player streams from `/api/stream/<id>`.
- When a track is requested, the client also downloads the full MP3 in the background.
- **Service Worker path** (HTTPS/localhost): stores responses in Cache API (`mp3-offline-v1`).
- **IndexedDB fallback** (iOS / no service worker): stores MP3 blobs in browser IndexedDB temp storage.
- If network fails, cached tracks replay locally; uncached tracks show `offline not cached`.
- Status `available (temp)` means IndexedDB storage — survives reloads, but browser may evict under storage pressure until persistent storage is enabled later.

Notes:
- iOS in-app browsers often lack service workers; IndexedDB fallback still works in Safari.
- The app requests durable storage when supported (`navigator.storage.persist()`).

Quick verification:
1. Play a track online and confirm cache status becomes `available` or `available (temp)`.
2. Disable network and replay the same track; playback should continue from local storage.
3. Disable network and play an uncached track; UI should report `offline not cached`.
4. Click **dump cache** to upload cached MP3s from the browser to `.local/offline-cache/` on the server (`00042.mp3`, etc.) plus `manifest.json`.

## Burning Ship visualizer

Pre-rendered **Burning Ship** fractal zoom plays in the **burning ship** viz mode (first in dropdown). A 15s preview ships in-repo; generate the full ~2min HQ clip locally:

```bash
make install-dev
make render-burning-ship-lite        # recommended: 640×420, fast zoom, low CPU (~2 min render)
make render-burning-ship-preview   # 15s preview
make render-burning-ship           # 2min HQ (heavy render, gitignored)
```

Requires **ffmpeg**. Edit zoom pacing in `scripts/burning-ship-path.json`. Full render is CPU-heavy (2880 frames @ 1440×480).

## API (short)

- Library: `GET /api/stats`, `/api/playlist`, `/api/browse/{genres,artists,tracks}`, `/api/track/<id>`, `/api/stream/<id>`
- Saved: `GET /api/playlists`, `GET|POST /api/playlists/<NAME>`, `POST .../add`, `POST .../remove`

## Stack

Python 3.10+, Flask, Gunicorn · vanilla JS + Web Audio canvas · JSON playlists under `data/playlists/`

## Layout

`src/web/` app · `static/` · `templates/` · `scripts/` · `deploy/gunicorn.conf.py` · `docs/CUSTOM_VISUALIZERS.md`

**Limits:** No auth — trusted LAN or reverse proxy. Missing files skipped at play time.
