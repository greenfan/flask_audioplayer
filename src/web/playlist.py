"""XSPF playlist index with path whitelist for safe streaming."""

from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from typing import Iterator

XSPF_NS = "http://xspf.org/ns/0/"
TRACK_TAG = f"{{{XSPF_NS}}}track"


@dataclass(frozen=True, slots=True)
class Track:
    id: int
    path: str
    title: str
    creator: str
    album: str
    genre: str
    duration_ms: int

    @property
    def artist(self) -> str:
        return self.creator

    @property
    def exists(self) -> bool:
        return os.path.isfile(self.path)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "title": self.title or os.path.basename(self.path),
            "creator": self.creator,
            "album": self.album,
            "genre": self.genre,
            "duration_ms": self.duration_ms,
            "exists": self.exists,
        }


def _text(parent: ET.Element | None, tag: str) -> str:
    if parent is None:
        return ""
    child = parent.find(f"{{{XSPF_NS}}}{tag}")
    if child is None or child.text is None:
        return ""
    return child.text.strip()


def _normalize_path(raw: str) -> str:
    path = raw.strip()
    if path.startswith("file://"):
        path = path[7:]
    return os.path.realpath(os.path.abspath(path))


def _genre_from_path(path: str) -> str:
    """Top-level library folder after known archive roots (no ID3 scan)."""
    parts = path.replace("\\", "/").split("/")
    for i, seg in enumerate(parts):
        if seg == "Untitled_Major_music_Archive" and i + 1 < len(parts):
            return parts[i + 1]
    for i, seg in enumerate(parts):
        if seg == "Music Folder" and i + 1 < len(parts):
            return parts[i + 1]
    if len(parts) >= 2:
        return parts[-2]
    return "Unknown"


def _artist_from_path(path: str, title: str) -> str:
    """Fallback when XSPF has no <creator>."""
    base = os.path.basename(path)
    m = re.match(r"^\d+\.\s*(.+?)\s*[–\-]\s*.+\.mp3$", base, re.I)
    if m:
        return m.group(1).strip()
    if title and title != base:
        return ""
    parent = os.path.basename(os.path.dirname(path))
    if parent and parent not in (".", "Music", "CD1", "CD2"):
        return parent
    return "Unknown"


def load_playlist(xspf_path: str) -> tuple[list[Track], set[str]]:
    """Stream-parse XSPF; build track list and allowed path set."""
    if not os.path.isfile(xspf_path):
        raise FileNotFoundError(xspf_path)

    tracks: list[Track] = []
    allowed: set[str] = set()
    track_id = 0

    for _event, elem in ET.iterparse(xspf_path, events=("end",)):
        if elem.tag != TRACK_TAG:
            continue

        location = _text(elem, "location")
        if not location:
            elem.clear()
            continue

        path = _normalize_path(location)
        allowed.add(path)

        duration_raw = _text(elem, "duration")
        try:
            duration_ms = int(duration_raw) if duration_raw else 0
        except ValueError:
            duration_ms = 0

        title = _text(elem, "title")
        creator = _text(elem, "creator") or _artist_from_path(path, title)
        if not creator:
            creator = "Unknown"

        tracks.append(
            Track(
                id=track_id,
                path=path,
                title=title,
                creator=creator,
                album=_text(elem, "album"),
                genre=_genre_from_path(path),
                duration_ms=duration_ms,
            )
        )
        track_id += 1
        elem.clear()

    return tracks, allowed


class PlaylistIndex:
    """In-memory index with search and whitelist lookup."""

    def __init__(self, xspf_path: str):
        self.xspf_path = xspf_path
        self.tracks, self.allowed_paths = load_playlist(xspf_path)
        self.by_genre: dict[str, list[int]] = {}
        self.by_artist: dict[str, list[int]] = {}
        self._search_blob: list[str] = []
        for t in self.tracks:
            self.by_genre.setdefault(t.genre, []).append(t.id)
            self.by_artist.setdefault(t.creator, []).append(t.id)
            blob = " ".join(
                (t.title, t.creator, t.album, t.genre, t.path, os.path.basename(t.path))
            ).lower()
            self._search_blob.append(blob)

    def __len__(self) -> int:
        return len(self.tracks)

    def get(self, track_id: int) -> Track | None:
        if 0 <= track_id < len(self.tracks):
            return self.tracks[track_id]
        return None

    def resolve_path(self, track_id: int) -> str | None:
        track = self.get(track_id)
        if track is None:
            return None
        if track.path not in self.allowed_paths:
            return None
        return track.path

    def search_ids(
        self, query: str, offset: int = 0, limit: int = 200
    ) -> tuple[list[int], int]:
        q = query.strip().lower()
        if not q:
            return [], 0
        tokens = [t for t in re.split(r"\s+", q) if t]
        out: list[int] = []
        for i, blob in enumerate(self._search_blob):
            if all(tok in blob for tok in tokens):
                out.append(i)
        total = len(out)
        start = max(0, offset)
        return out[start : start + limit], total

    def slice(self, offset: int = 0, limit: int = 50) -> list[dict]:
        end = min(offset + limit, len(self.tracks))
        return [self.tracks[i].to_dict() for i in range(offset, end)]

    def browse_groups(self, index: dict[str, list[int]]) -> list[dict]:
        groups = [
            {"name": name, "count": len(ids)}
            for name, ids in index.items()
        ]
        groups.sort(key=lambda g: (-g["count"], g["name"].lower()))
        return groups

    def browse_genres(self) -> list[dict]:
        return self.browse_groups(self.by_genre)

    def browse_artists(self) -> list[dict]:
        return self.browse_groups(self.by_artist)

    def tracks_for_ids(
        self, ids: list[int], offset: int = 0, limit: int = 100
    ) -> tuple[list[dict], int]:
        total = len(ids)
        start = max(0, offset)
        chunk = ids[start : start + limit]
        items = []
        for i in chunk:
            t = self.get(i)
            if t:
                items.append(t.to_dict())
        return items, total
