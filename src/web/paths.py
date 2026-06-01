"""Project root and asset paths (repo layout)."""

from pathlib import Path

# src/web/paths.py -> repo root
PROJECT_ROOT = Path(__file__).resolve().parents[2]
TEMPLATES_DIR = PROJECT_ROOT / "templates"
STATIC_DIR = PROJECT_ROOT / "static"
DATA_DIR = PROJECT_ROOT / "data"
PLAYLISTS_DIR = DATA_DIR / "playlists"
LOCAL_DIR = PROJECT_ROOT / ".local"
OFFLINE_CACHE_DIR = LOCAL_DIR / "offline-cache"
