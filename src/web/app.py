#!/usr/bin/env python3
"""Stealth Flask web audio player — XSPF playlist, Range streaming, API."""

from __future__ import annotations

import logging
import mimetypes
import os

from flask import Flask, Response, jsonify, render_template, request, send_file

from src.web.offline_dump import list_dumps, save_manifest, save_track_dump
from src.web.paths import (
    DEFAULT_XSPF as DEFAULT_XSPF_PATH,
    PRIMARY_XSPF,
    SECONDARY_XSPF,
    STATIC_DIR,
    TEMPLATES_DIR,
)
from src.web.playlist import PlaylistIndex
from src.web.saved_playlist import (
    add_track_id,
    create_playlist,
    list_playlists,
    load_track_ids,
    remove_track_id,
    validate_name,
)

DEFAULT_XSPF = str(DEFAULT_XSPF_PATH)
_PLACEHOLDER_XSPF = "/path/to/your/library.xspf"
ENV = os.environ.get("ENV", "production").strip().lower()
DEBUG = os.environ.get("DEBUG", "1" if ENV == "development" else "0") == "1"


def _resolve_xspf_path() -> str:
    configured = os.environ.get("XSPF_PATH", DEFAULT_XSPF).strip()
    if configured in ("", _PLACEHOLDER_XSPF):
        configured = DEFAULT_XSPF
    if os.path.isfile(configured):
        return configured
    if configured != DEFAULT_XSPF and os.path.isfile(DEFAULT_XSPF):
        logging.warning(
            "XSPF not found at %s — falling back to %s", configured, DEFAULT_XSPF
        )
        return DEFAULT_XSPF
    return configured


XSPF_PATH = _resolve_xspf_path()
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8888"))

_log_level = logging.DEBUG if DEBUG else logging.INFO
logging.basicConfig(
    level=_log_level,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("web_mp3_player")

app = Flask(
    __name__,
    template_folder=str(TEMPLATES_DIR),
    static_folder=str(STATIC_DIR),
)
app.config["ENV"] = ENV
app.config["DEBUG"] = DEBUG

playlist: PlaylistIndex | None = None


def get_playlist() -> PlaylistIndex:
    global playlist
    if playlist is None:
        primary = str(PRIMARY_XSPF)
        secondary = str(SECONDARY_XSPF)
        if os.environ.get("XSPF_PATH", "").strip() not in ("", _PLACEHOLDER_XSPF):
            logger.info("Loading playlist from %s", XSPF_PATH)
            playlist = PlaylistIndex(XSPF_PATH)
        else:
            logger.info("Loading merged playlists: %s + %s", primary, secondary)
            playlist = PlaylistIndex.from_merged(primary, secondary)
    return playlist


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/offline")
def offline_player():
    return send_file(STATIC_DIR / "offline.html")


@app.route("/sw.js")
def service_worker():
    resp = send_file(STATIC_DIR / "sw.js", mimetype="application/javascript")
    resp.headers["Service-Worker-Allowed"] = "/"
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.route("/api/stats")
def api_stats():
    pl = get_playlist()
    existing = sum(1 for t in pl.tracks if t.exists)
    return jsonify(
        {
            "total": len(pl),
            "existing": existing,
            "xspf": pl.xspf_path,
            "env": ENV,
        }
    )


@app.route("/api/browse/genres")
def api_browse_genres():
    pl = get_playlist()
    return jsonify({"items": pl.browse_genres(), "total": len(pl.by_genre)})


@app.route("/api/browse/artists")
def api_browse_artists():
    pl = get_playlist()
    return jsonify({"items": pl.browse_artists(), "total": len(pl.by_artist)})


@app.route("/api/browse/tracks")
def api_browse_tracks():
    pl = get_playlist()
    genre = request.args.get("genre", "").strip()
    artist = request.args.get("artist", "").strip()
    offset = max(0, request.args.get("offset", 0, type=int))
    limit = min(200, max(1, request.args.get("limit", 100, type=int)))
    q = request.args.get("q", "").strip()

    if genre and artist:
        return jsonify({"error": "use genre or artist, not both"}), 400
    if genre:
        ids = pl.by_genre.get(genre)
        if ids is None:
            return jsonify({"error": "genre not found"}), 404
        filter_name, filter_key = genre, "genre"
    elif artist:
        ids = pl.by_artist.get(artist)
        if ids is None:
            return jsonify({"error": "artist not found"}), 404
        filter_name, filter_key = artist, "artist"
    else:
        return jsonify({"error": "genre or artist required"}), 400

    if q:
        matched, _ = pl.search_ids(q, offset=0, limit=len(pl))
        id_set = set(ids)
        ids = [i for i in matched if i in id_set]

    items, total = pl.tracks_for_ids(ids, offset=offset, limit=limit)
    return jsonify(
        {
            "items": items,
            "total": total,
            "offset": offset,
            "limit": limit,
            filter_key: filter_name,
            "query": q or None,
        }
    )


@app.route("/api/playlist")
def api_playlist():
    pl = get_playlist()
    offset = max(0, request.args.get("offset", 0, type=int))
    limit = min(200, max(1, request.args.get("limit", 100, type=int)))
    q = request.args.get("q", "").strip()

    if q:
        ids, total = pl.search_ids(q, offset=offset, limit=limit)
        items = [pl.get(i).to_dict() for i in ids if pl.get(i)]
        return jsonify(
            {
                "items": items,
                "total": total,
                "query": q,
                "offset": offset,
                "limit": limit,
            }
        )

    return jsonify(
        {
            "items": pl.slice(offset=offset, limit=limit),
            "total": len(pl),
            "offset": offset,
            "limit": limit,
        }
    )


@app.route("/api/track/<int:track_id>")
def api_track(track_id: int):
    track = get_playlist().get(track_id)
    if track is None:
        return jsonify({"error": "not found"}), 404
    return jsonify(track.to_dict())


def _stream_file(path: str):
    size = os.path.getsize(path)
    mime, _ = mimetypes.guess_type(path)
    if not mime:
        mime = "audio/mpeg"

    range_header = request.headers.get("Range")
    if not range_header:
        return send_file(
            path,
            mimetype=mime,
            conditional=True,
            download_name=os.path.basename(path),
        )

    match = range_header.replace("bytes=", "").split("-")
    start = int(match[0]) if match[0] else 0
    end = int(match[1]) if len(match) > 1 and match[1] else size - 1
    end = min(end, size - 1)
    length = end - start + 1

    def generate():
        with open(path, "rb") as f:
            f.seek(start)
            remaining = length
            chunk = 64 * 1024
            while remaining > 0:
                data = f.read(min(chunk, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    resp = Response(generate(), status=206, mimetype=mime, direct_passthrough=True)
    resp.headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    resp.headers["Accept-Ranges"] = "bytes"
    resp.headers["Content-Length"] = str(length)
    return resp


@app.route("/api/stream/<int:track_id>")
def api_stream(track_id: int):
    pl = get_playlist()
    path = pl.resolve_path(track_id)
    if path is None:
        return jsonify({"error": "not found"}), 404
    if not os.path.isfile(path):
        return jsonify({"error": "file missing on server"}), 404
    return _stream_file(path)


def _valid_track_id(track_id: int) -> bool:
    return get_playlist().get(track_id) is not None


@app.route("/api/playlists", methods=["GET"])
def api_playlists_list():
    return jsonify({"playlists": list_playlists()})


@app.route("/api/playlists", methods=["POST"])
def api_playlists_create():
    data = request.get_json(silent=True) or {}
    raw_name = data.get("name")
    if not raw_name or not str(raw_name).strip():
        return jsonify({"error": "name required"}), 400
    try:
        name, created = create_playlist(str(raw_name))
    except ValueError:
        return jsonify({"error": "invalid playlist name"}), 400
    return jsonify({"name": name, "count": 0, "created": created})


@app.route("/api/playlists/<name>")
def api_saved_playlist(name: str):
    try:
        name = validate_name(name)
    except ValueError:
        return jsonify({"error": "not found"}), 404

    pl = get_playlist()
    ids = load_track_ids(name)
    offset = max(0, request.args.get("offset", 0, type=int))
    limit_arg = request.args.get("limit", type=int)
    q = request.args.get("q", "").strip()

    if limit_arg is not None:
        limit = min(200, max(1, limit_arg))
        work_ids = ids
        if q:
            matched, _ = pl.search_ids(q, offset=0, limit=len(pl))
            id_set = set(ids)
            work_ids = [i for i in matched if i in id_set]
        items, total = pl.tracks_for_ids(work_ids, offset=offset, limit=limit)
        return jsonify(
            {
                "name": name,
                "count": len(ids),
                "track_ids": ids,
                "items": items,
                "total": total,
                "offset": offset,
                "limit": limit,
                "query": q or None,
            }
        )

    return jsonify({"name": name, "count": len(ids), "track_ids": ids})


def _track_id_from_request() -> int | tuple[Response, int]:
    data = request.get_json(silent=True) or {}
    raw = data.get("track_id")
    if raw is None:
        return jsonify({"error": "track_id required"}), 400
    try:
        return int(raw)
    except (TypeError, ValueError):
        return jsonify({"error": "invalid track_id"}), 400


@app.route("/api/playlists/<name>/add", methods=["POST"])
def api_saved_playlist_add(name: str):
    try:
        name = validate_name(name)
    except ValueError:
        return jsonify({"error": "not found"}), 404

    track_id = _track_id_from_request()
    if isinstance(track_id, tuple):
        return track_id

    if not _valid_track_id(track_id):
        return jsonify({"error": "track_id not in playlist whitelist"}), 400

    ids, added = add_track_id(name, track_id)
    return jsonify({"name": name, "count": len(ids), "added": added, "track_id": track_id})


@app.route("/api/playlists/<name>/remove", methods=["POST"])
def api_saved_playlist_remove(name: str):
    try:
        name = validate_name(name)
    except ValueError:
        return jsonify({"error": "not found"}), 404

    track_id = _track_id_from_request()
    if isinstance(track_id, tuple):
        return track_id

    if not _valid_track_id(track_id):
        return jsonify({"error": "track_id not in playlist whitelist"}), 400

    ids, removed = remove_track_id(name, track_id)
    return jsonify({"name": name, "count": len(ids), "removed": removed, "track_id": track_id})


@app.route("/api/offline-cache", methods=["GET"])
def api_offline_cache_list():
    tracks = list_dumps()
    return jsonify({"dir": ".local/offline-cache", "count": len(tracks), "tracks": tracks})


@app.route("/api/offline-cache/dump/<int:track_id>", methods=["POST"])
def api_offline_cache_dump(track_id: int):
    if not _valid_track_id(track_id):
        return jsonify({"error": "track_id not in playlist whitelist"}), 400

    data = request.get_data(cache=False)
    if not data:
        return jsonify({"error": "empty body"}), 400

    source = request.headers.get("X-Cache-Source", "browser")
    try:
        entry = save_track_dump(track_id, data, source=source)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    return jsonify({"ok": True, "track": entry})


@app.route("/api/offline-cache/manifest", methods=["POST"])
def api_offline_cache_manifest():
    data = request.get_json(silent=True) or {}
    tracks = data.get("tracks")
    if not isinstance(tracks, list):
        return jsonify({"error": "tracks array required"}), 400

    cleaned = []
    for item in tracks:
        if not isinstance(item, dict):
            continue
        try:
            tid = int(item.get("track_id"))
        except (TypeError, ValueError):
            continue
        if not _valid_track_id(tid):
            continue
        cleaned.append(
            {
                "track_id": tid,
                "bytes": int(item.get("bytes") or 0),
                "storage": item.get("storage"),
                "cached_at": item.get("cached_at"),
            }
        )

    manifest = save_manifest(cleaned, client=data.get("client"))
    return jsonify({"ok": True, "manifest": manifest})


if __name__ == "__main__":
    print(f"ENV={ENV} DEBUG={DEBUG}")
    print(f"Loading playlist: {XSPF_PATH}")
    pl = get_playlist()
    print(f"Tracks: {len(pl)} | Existing files: {sum(1 for t in pl.tracks if t.exists)}")
    print(f"Listen: http://{HOST}:{PORT}/  (LAN: http://<this-machine-ip>:{PORT}/)")
    app.run(host=HOST, port=PORT, debug=DEBUG, threaded=True)
