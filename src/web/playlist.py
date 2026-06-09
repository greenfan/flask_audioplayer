"""XSPF playlist index with path whitelist for safe streaming."""

from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from typing import Iterator
from urllib.parse import unquote, urlparse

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
    """Resolve XSPF locations: plain paths (urang) or file:// with % encoding (rockyou)."""
    path = raw.strip()
    if path.startswith("file://"):
        path = unquote(urlparse(path).path)
    elif "%" in path:
        path = unquote(path)
    path = os.path.abspath(path)
    try:
        return os.path.realpath(path)
    except OSError:
        return path


def _genre_from_path(path: str) -> str:
    """Top-level library folder after known archive roots (no ID3 scan)."""
    parts = [unquote(p) for p in path.replace("\\", "/").split("/") if p]
    for i, seg in enumerate(parts):
        if seg == "Untitled_Major_music_Archive" and i + 1 < len(parts):
            return parts[i + 1]
    for i, seg in enumerate(parts):
        if seg == "Music Folder" and i + 1 < len(parts):
            return parts[i + 1]
    for i, seg in enumerate(parts):
        if seg in ("All Ebooks", "All%20Ebooks") and i + 2 < len(parts):
            return parts[i + 2]
        if seg == "pdx" and i + 1 < len(parts):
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


def load_merged_playlists(
    primary_path: str,
    secondary_path: str,
) -> tuple[list[Track], set[str], set[str], set[str]]:
    """Load primary library first; append secondary tracks (skip duplicate paths)."""
    tracks: list[Track] = []
    allowed: set[str] = set()
    seen_paths: set[str] = set()
    primary_genres: set[str] = set()
    primary_artists: set[str] = set()

    def ingest(path: str, *, is_primary: bool) -> None:
        if not os.path.isfile(path):
            return
        batch, batch_allowed = load_playlist(path)
        allowed.update(batch_allowed)
        for t in batch:
            if t.path in seen_paths:
                continue
            seen_paths.add(t.path)
            new_id = len(tracks)
            tracks.append(
                Track(
                    id=new_id,
                    path=t.path,
                    title=t.title,
                    creator=t.creator,
                    album=t.album,
                    genre=t.genre,
                    duration_ms=t.duration_ms,
                )
            )
            if is_primary:
                primary_genres.add(t.genre)
                primary_artists.add(t.creator)

    ingest(primary_path, is_primary=True)
    ingest(secondary_path, is_primary=False)
    return tracks, allowed, primary_genres, primary_artists


class PlaylistIndex:
    """In-memory index with search and whitelist lookup."""

    def __init__(
        self,
        xspf_path: str,
        *,
        tracks: list[Track] | None = None,
        allowed_paths: set[str] | None = None,
        primary_genres: set[str] | None = None,
        primary_artists: set[str] | None = None,
    ):
        self.xspf_path = xspf_path
        if tracks is not None and allowed_paths is not None:
            self.tracks = tracks
            self.allowed_paths = allowed_paths
            self.primary_genres = primary_genres or set()
            self.primary_artists = primary_artists or set()
        else:
            self.tracks, self.allowed_paths = load_playlist(xspf_path)
            self.primary_genres = set()
            self.primary_artists = set()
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

    @classmethod
    def from_merged(cls, primary_path: str, secondary_path: str) -> PlaylistIndex:
        tracks, allowed, p_genres, p_artists = load_merged_playlists(
            primary_path, secondary_path
        )
        label = f"{primary_path} + {secondary_path}"
        return cls(
            label,
            tracks=tracks,
            allowed_paths=allowed,
            primary_genres=p_genres,
            primary_artists=p_artists,
        )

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

    def browse_groups(
        self, index: dict[str, list[int]], primary_names: set[str] | None = None
    ) -> list[dict]:
        primary = primary_names or set()
        groups = [
            {"name": name, "count": len(ids)}
            for name, ids in index.items()
        ]

        def sort_key(g: dict) -> tuple:
            tier = 0 if g["name"] in primary else 1
            return (tier, -g["count"], g["name"].lower())

        groups.sort(key=sort_key)
        return groups

    def browse_genres(self) -> list[dict]:
        return self.browse_groups(self.by_genre, self.primary_genres)

    def browse_artists(self) -> list[dict]:
        return self.browse_groups(self.by_artist, self.primary_artists)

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
