#!/usr/bin/env python3
"""Pre-render Burning Ship fractal zoom frames and encode to WebM."""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PATH = ROOT / "scripts" / "burning-ship-path.json"
ASSETS = ROOT / "static" / "assets"
FRAMES_DIR = ROOT / "build" / "burning-ship-frames"

BG = (8, 9, 10)
EDGE = (245, 248, 255)
MID = (61, 143, 122)


def ease(t: float, kind: str) -> float:
    t = max(0.0, min(1.0, t))
    if kind == "slow":
        return t * t * (3 - 2 * t)
    if kind == "fast":
        return 1 - (1 - t) ** 3
    return 0.5 - 0.5 * math.cos(math.pi * t)


def load_path(path_file: Path, duration: float) -> list[dict]:
    raw = json.loads(path_file.read_text(encoding="utf-8"))
    return sorted(raw, key=lambda k: k["t"])


def sample_path(keyframes: list[dict], t: float) -> tuple[float, float, float]:
    if t <= keyframes[0]["t"]:
        k = keyframes[0]
        return k["cx"], k["cy"], k["log_zoom"]
    if t >= keyframes[-1]["t"]:
        k = keyframes[-1]
        return k["cx"], k["cy"], k["log_zoom"]

    for i in range(len(keyframes) - 1):
        a, b = keyframes[i], keyframes[i + 1]
        if a["t"] <= t <= b["t"]:
            span = b["t"] - a["t"]
            u = (t - a["t"]) / span if span else 0
            u = ease(u, b.get("ease", "cruise"))
            cx = a["cx"] + (b["cx"] - a["cx"]) * u
            cy = a["cy"] + (b["cy"] - a["cy"]) * u
            lz = a["log_zoom"] + (b["log_zoom"] - a["log_zoom"]) * u
            return cx, cy, lz

    k = keyframes[-1]
    return k["cx"], k["cy"], k["log_zoom"]


def render_frame(
    width: int,
    height: int,
    cx: float,
    cy: float,
    log_zoom: float,
    max_iter: int,
) -> np.ndarray:
    aspect = width / height
    scale = 2.4 * math.exp(-log_zoom * 0.38)

    xs = np.linspace(-aspect, aspect, width, dtype=np.float64)
    ys = np.linspace(1.0, -1.0, height, dtype=np.float64)
    c_real, c_imag = np.meshgrid(xs * scale + cx, ys * scale + cy, indexing="xy")

    z_real = np.zeros((height, width), dtype=np.float64)
    z_imag = np.zeros((height, width), dtype=np.float64)
    escaped = np.zeros((height, width), dtype=bool)
    iters = np.full((height, width), max_iter, dtype=np.float64)

    for n in range(max_iter):
        active = ~escaped
        if not active.any():
            break
        az = np.abs(z_real[active])
        bz = np.abs(z_imag[active])
        tr = az * az - bz * bz + c_real[active]
        ti = 2 * az * bz + c_imag[active]
        z_real[active] = tr
        z_imag[active] = ti
        mag2 = z_real[active] ** 2 + z_imag[active] ** 2
        hit = mag2 > 4.0
        idx = np.where(active)
        hit_idx = np.where(hit)[0]
        if hit_idx.size:
            rr = idx[0][hit_idx]
            cc = idx[1][hit_idx]
            escaped[rr, cc] = True
            smooth = n + 1 - np.log2(np.log2(mag2[hit_idx]))
            iters[rr, cc] = smooth

    inside = iters >= max_iter - 0.5
    edge = np.zeros((height, width), dtype=bool)
    edge[1:, :] |= (inside[1:, :] != inside[:-1, :])
    edge[:-1, :] |= (inside[:-1, :] != inside[1:, :])
    edge[:, 1:] |= (inside[:, 1:] != inside[:, :-1])
    edge[:, :-1] |= (inside[:, :-1] != inside[:, 1:])
    detail = np.zeros((height, width), dtype=bool)
    detail[1:, :] |= np.abs(iters[1:, :] - iters[:-1, :]) > 1.5
    detail[:, 1:] |= np.abs(iters[:, 1:] - iters[:, :-1]) > 1.5
    mask = edge | (detail & ~inside)

    norm = np.clip(iters / max_iter, 0, 1)
    rgb = np.zeros((height, width, 3), dtype=np.uint8)
    rgb[:] = BG
    glow = (norm * 0.35 + 0.05)[:, :, None]
    teal = np.array(MID, dtype=np.float64)
    white = np.array(EDGE, dtype=np.float64)
    mix = teal * (1 - glow) + white * glow
    rgb[~inside] = mix[~inside].astype(np.uint8)
    rgb[mask] = EDGE
    return rgb


def encode_webm(frames_dir: Path, output: Path, fps: int) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y",
        "-framerate", str(fps),
        "-i", str(frames_dir / "frame_%05d.png"),
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuv420p",
        "-crf", "28",
        "-b:v", "0",
        str(output),
    ]
    subprocess.run(cmd, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Render Burning Ship zoom footage")
    parser.add_argument("--path", type=Path, default=DEFAULT_PATH)
    parser.add_argument("--duration", type=float, default=120.0)
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--width", type=int, default=1440)
    parser.add_argument("--height", type=int, default=480)
    parser.add_argument("--max-iter", type=int, default=192)
    parser.add_argument("--preview", action="store_true", help="15s preview at lower cost")
    parser.add_argument("--lite", action="store_true", help="640x420 fast loop for low client CPU")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    path_speed = 1.0

    if args.lite:
        args.duration = 20.0
        args.fps = 10
        args.width = 640
        args.height = 420
        args.max_iter = 72
        path_speed = 3.2
        default_out = ASSETS / "burning-ship-lite.webm"
    elif args.preview:
        args.duration = 15.0
        args.fps = 12
        args.width = 960
        args.height = 320
        args.max_iter = 128
        default_out = ASSETS / "burning-ship-preview.webm"
    else:
        default_out = ASSETS / "burning-ship-zoom.webm"

    output = args.output or default_out
    keyframes = load_path(args.path, args.duration)
    path_duration = keyframes[-1]["t"] if keyframes else args.duration

    if FRAMES_DIR.exists():
        shutil.rmtree(FRAMES_DIR)
    FRAMES_DIR.mkdir(parents=True)

    total = int(args.duration * args.fps)
    print(f"Rendering {total} frames at {args.width}x{args.height} …")
    for i in range(total):
        t = (i / max(1, total - 1)) * args.duration
        t_path = (t * path_speed) % path_duration
        cx, cy, lz = sample_path(keyframes, t_path)
        rgb = render_frame(args.width, args.height, cx, cy, lz, args.max_iter)
        Image.fromarray(rgb).save(FRAMES_DIR / f"frame_{i:05d}.png")
        if i % max(1, total // 20) == 0:
            print(f"  {i}/{total} ({100 * i / total:.0f}%)")

    if not shutil.which("ffmpeg"):
        print("ffmpeg not found — frames saved under build/burning-ship-frames/", file=sys.stderr)
        return 1

    print(f"Encoding {output} …")
    encode_webm(FRAMES_DIR, output, args.fps)
    print(f"Done: {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
