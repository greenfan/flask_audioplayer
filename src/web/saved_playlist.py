"""Persist user playlists as JSON lists of XSPF track ids."""

from __future__ import annotations

import json
import re
from pathlib import Path

from src.web.paths import PLAYLISTS_DIR

NAME_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def validate_name(name: str) -> str:
    name = name.strip()
    if not name or not NAME_RE.match(name):
        raise ValueError("invalid playlist name")
    return name.upper()


def _file_for(name: str) -> Path:
    name = validate_name(name)
    PLAYLISTS_DIR.mkdir(parents=True, exist_ok=True)
    return PLAYLISTS_DIR / f"{name}.json"


def list_playlists() -> list[dict[str, int | str]]:
    PLAYLISTS_DIR.mkdir(parents=True, exist_ok=True)
    out: list[dict[str, int | str]] = []
    for path in sorted(PLAYLISTS_DIR.glob("*.json")):
        name = path.stem.upper()
        ids = load_track_ids(name)
        out.append({"name": name, "count": len(ids)})
    return out


def create_playlist(name: str) -> tuple[str, bool]:
    """Return (name, created). created is False when the playlist already exists."""
    path = _file_for(name)
    name = path.stem.upper()
    if path.is_file():
        return name, False
    save_track_ids(name, [])
    return name, True


def load_track_ids(name: str) -> list[int]:
    path = _file_for(name)
    if not path.is_file():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    raw = data.get("track_ids", [])
    out: list[int] = []
    for item in raw:
        if isinstance(item, bool):
            continue
        try:
            tid = int(item)
        except (TypeError, ValueError):
            continue
        if tid >= 0:
            out.append(tid)
    return out


def save_track_ids(name: str, track_ids: list[int]) -> None:
    name = validate_name(name)
    path = _file_for(name)
    path.write_text(
        json.dumps({"name": name, "track_ids": track_ids}, indent=2) + "\n",
        encoding="utf-8",
    )


def add_track_id(name: str, track_id: int) -> tuple[list[int], bool]:
    """Return (ids, added). added is False when track_id was already present."""
    ids = load_track_ids(name)
    if track_id in ids:
        return ids, False
    ids.append(track_id)
    save_track_ids(name, ids)
    return ids, True


def remove_track_id(name: str, track_id: int) -> tuple[list[int], bool]:
    """Return (ids, removed). removed is False when track_id was not present."""
    ids = load_track_ids(name)
    if track_id not in ids:
        return ids, False
    ids = [i for i in ids if i != track_id]
    save_track_ids(name, ids)
    return ids, True
