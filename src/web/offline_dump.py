"""Persist browser-offloaded MP3 cache dumps under repo .local/offline-cache/."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from src.web.paths import OFFLINE_CACHE_DIR

MANIFEST_NAME = "manifest.json"
TRACK_FILE = re.compile(r"^(\d{1,6})\.mp3$")


def ensure_dir() -> Path:
    OFFLINE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return OFFLINE_CACHE_DIR


def track_path(track_id: int) -> Path:
    return ensure_dir() / f"{int(track_id):05d}.mp3"


def save_track_dump(track_id: int, data: bytes, *, source: str | None = None) -> dict:
    if track_id < 0:
        raise ValueError("invalid track_id")
    if not data:
        raise ValueError("empty payload")

    path = track_path(track_id)
    path.write_bytes(data)
    entry = {
        "track_id": track_id,
        "file": path.name,
        "bytes": len(data),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "source": source or "browser",
    }
    _upsert_manifest_entry(entry)
    return entry


def list_dumps() -> list[dict]:
    root = ensure_dir()
    manifest = _load_manifest()
    by_id = {item["track_id"]: item for item in manifest.get("tracks", [])}

    for path in sorted(root.glob("*.mp3")):
        match = TRACK_FILE.match(path.name)
        if not match:
            continue
        track_id = int(match.group(1))
        stat = path.stat()
        by_id[track_id] = {
            "track_id": track_id,
            "file": path.name,
            "bytes": stat.st_size,
            "updated_at": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
            **({"source": by_id[track_id]["source"]} if track_id in by_id and "source" in by_id[track_id] else {}),
        }

    tracks = sorted(by_id.values(), key=lambda item: item["track_id"])
    return tracks


def save_manifest(tracks: list[dict], *, client: str | None = None) -> dict:
    root = ensure_dir()
    manifest = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "client": client,
        "tracks": tracks,
    }
    (root / MANIFEST_NAME).write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def _manifest_path() -> Path:
    return ensure_dir() / MANIFEST_NAME


def _load_manifest() -> dict:
    path = _manifest_path()
    if not path.is_file():
        return {"tracks": []}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"tracks": []}


def _upsert_manifest_entry(entry: dict) -> None:
    manifest = _load_manifest()
    tracks = [t for t in manifest.get("tracks", []) if t.get("track_id") != entry["track_id"]]
    tracks.append(entry)
    manifest["tracks"] = sorted(tracks, key=lambda item: item["track_id"])
    manifest["updated_at"] = datetime.now(timezone.utc).isoformat()
    _manifest_path().write_text(json.dumps(manifest, indent=2), encoding="utf-8")
