# Stealth Web Audio Player

Minimal Flask player for remote browser playback of a large XSPF playlist, with HTML5 canvas visualizers.

## Requirements

- Python 3.10+
- Audio files at paths listed in the playlist (on the server host)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## Run

```bash
cd /mnt/Delta/Bash_Projects/web_mp3_player
.venv/bin/python app.py
```

| Variable | Default | Description |
|----------|---------|-------------|
| `XSPF_PATH` | `/home/red/Desktop/urang_cleaned.xspf` | Playlist |
| `HOST` | `0.0.0.0` | Bind (LAN) |
| `PORT` | `8888` | HTTP port |

- Local: `http://127.0.0.1:8888/`
- LAN: `http://<server-ip>:8888/`

Production:

```bash
.venv/bin/gunicorn -b 0.0.0.0:8888 -w 2 app:app
```

## UI

| Control | Effect |
|---------|--------|
| **viz mode dropdown** | HTML5 Web Audio canvas visualizer (diamond radial default, bars, wave, mirror, peaks) |
| **DEFAULT tab** | Saved playlist; use **+** on tracks to add |

Visualizers use the browser `<audio>` element and Web Audio API.

## API

Playlist (path allowlist only):

- `GET /api/stats`, `/api/playlist`, `/api/track/<id>`, `/api/stream/<id>`
- `GET /api/playlists/DEFAULT`, `POST /api/playlists/DEFAULT/add`

## iOS / iPad background playback

Safari and iPadOS aggressively suspend `<audio>` when the screen locks or the tab is hidden. This player is tuned to keep playback going when possible:

| Mechanism | Purpose |
|-----------|---------|
| `preload="auto"` + `playsinline` | Load ahead; avoid fullscreen takeover on iOS |
| `userPaused` flag | Only user-initiated pause is honored when hidden |
| Spurious-pause resume | If Safari pauses while hidden and the user did not pause, playback resumes |
| Media Session API | Lock-screen / Control Center metadata and transport |
| Silent Web Audio keep-alive | Near-silent oscillator keeps the audio session active while playing |
| Screen Wake Lock | Optional `navigator.wakeLock` while playing (where supported) |

**Tips for iPad**

1. Start playback with a tap (required by iOS autoplay policy).
2. Add the site to the Home Screen for a more app-like session.
3. Use wired or Bluetooth output; some routes behave better than speaker-only.
4. Background playback is best-effort — iOS may still stop audio under memory pressure or after long idle periods.

## Limitations

- ~16k tracks indexed at startup (~1s).
- No authentication — use on trusted LAN or behind a proxy.

## Layout

```
app.py                 Flask routes
playlist.py            XSPF index + whitelist
saved_playlist.py      DEFAULT saved playlist
templates/index.html
static/js/player.js
static/css/style.css
```
