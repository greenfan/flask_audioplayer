"""Persist user playlists as JSON lists of XSPF track ids."""

from __future__ import annotations

import json
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parent
PLAYLISTS_DIR = _PROJECT_ROOT / "data" / "playlists"
ALLOWED_NAMES = frozenset({"DEFAULT"})


def _file_for(name: str) -> Path:
    if name not in ALLOWED_NAMES:
        raise ValueError(f"unknown playlist: {name}")
    PLAYLISTS_DIR.mkdir(parents=True, exist_ok=True)
    return PLAYLISTS_DIR / f"{name}.json"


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
