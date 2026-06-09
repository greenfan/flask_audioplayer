#!/usr/bin/env python3
"""Pre-render Burning Ship fractal zoom frames and encode to WebM."""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PATH = ROOT / "scripts" / "burning-ship-path.json"
ASSETS = ROOT / "static" / "assets"
FRAMES_DIR = ROOT / "build" / "burning-ship-frames"

BG = (0, 0, 0)
EDGE = (255, 255, 255)
ZOOM_EXPONENT = 0.58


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


def sample_path(keyframes: list[dict], t: float) -> tuple[float, float, float, float, float]:
    if t <= keyframes[0]["t"]:
        k = keyframes[0]
        return k["cx"], k["cy"], k["log_zoom"], k.get("bias_x", 0.0), k.get("bias_y", 0.0)
    if t >= keyframes[-1]["t"]:
        k = keyframes[-1]
        return k["cx"], k["cy"], k["log_zoom"], k.get("bias_x", 0.0), k.get("bias_y", 0.0)

    for i in range(len(keyframes) - 1):
        a, b = keyframes[i], keyframes[i + 1]
        if a["t"] <= t <= b["t"]:
            span = b["t"] - a["t"]
            u = (t - a["t"]) / span if span else 0
            u = ease(u, b.get("ease", "cruise"))
            cx = a["cx"] + (b["cx"] - a["cx"]) * u
            cy = a["cy"] + (b["cy"] - a["cy"]) * u
            bx = a.get("bias_x", 0.0) + (b.get("bias_x", 0.0) - a.get("bias_x", 0.0)) * u
            by = a.get("bias_y", 0.0) + (b.get("bias_y", 0.0) - a.get("bias_y", 0.0)) * u
            # Zoom is driven separately with linear progress for constant dive speed.
            lz = a["log_zoom"] + (b["log_zoom"] - a["log_zoom"]) * (
                (t - a["t"]) / span if span else 0
            )
            return cx, cy, lz, bx, by

    k = keyframes[-1]
    return k["cx"], k["cy"], k["log_zoom"], k.get("bias_x", 0.0), k.get("bias_y", 0.0)


def render_frame(
    width: int,
    height: int,
    cx: float,
    cy: float,
    log_zoom: float,
    max_iter: int,
    bias_x: float = 0.0,
    bias_y: float = 0.0,
) -> np.ndarray:
    aspect = width / height
    scale = 2.5 * math.exp(-log_zoom * ZOOM_EXPONENT)
    # Bias shifts the viewport toward the exterior so the coastline stays in frame.
    cx = cx + bias_x * scale
    cy = cy + bias_y * scale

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

    rgb = np.zeros((height, width, 3), dtype=np.uint8)
    rgb[mask] = EDGE
    return rgb


def iter_for_depth(base: int, log_zoom: float, cap: int = 256) -> int:
    return min(cap, base + int(log_zoom * 7))


def _render_frame_task(payload: dict) -> int:
    i = payload["i"]
    rgb = render_frame(
        payload["width"],
        payload["height"],
        payload["cx"],
        payload["cy"],
        payload["lz"],
        payload["max_iter"],
        payload.get("bias_x", 0.0),
        payload.get("bias_y", 0.0),
    )
    Image.fromarray(rgb).save(Path(payload["out_path"]))
    return i


def render_frames_parallel(
    *,
    total: int,
    duration: float,
    path_duration: float,
    keyframes: list[dict],
    width: int,
    height: int,
    max_iter: int,
    frames_dir: Path,
    jobs: int,
    deep_zoom: bool = True,
    path_speed: float = 1.0,
) -> None:
    lz_start = keyframes[0]["log_zoom"]
    lz_end = keyframes[-1]["log_zoom"]

    tasks = []
    for i in range(total):
        p = i / max(1, total - 1)
        if deep_zoom:
            t_path = p * path_duration
            lz = lz_start + p * (lz_end - lz_start)
        else:
            t = p * duration
            t_path = (t * path_speed) % path_duration
            _, _, lz, _, _ = sample_path(keyframes, t_path)
        cx, cy, _, bx, by = sample_path(keyframes, t_path)
        tasks.append({
            "i": i,
            "width": width,
            "height": height,
            "cx": cx,
            "cy": cy,
            "lz": lz,
            "bias_x": bx,
            "bias_y": by,
            "max_iter": iter_for_depth(max_iter, lz),
            "out_path": str(frames_dir / f"frame_{i:05d}.png"),
        })

    workers = max(1, jobs)
    print(f"Using {workers} parallel workers …")
    done = 0
    with ProcessPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_render_frame_task, task) for task in tasks]
        for fut in as_completed(futures):
            fut.result()
            done += 1
            if done % max(1, total // 20) == 0 or done == total:
                print(f"  {done}/{total} ({100 * done / total:.0f}%)")

    missing = [i for i in range(total) if not (frames_dir / f"frame_{i:05d}.png").is_file()]
    if missing:
        raise RuntimeError(f"missing {len(missing)} rendered frames (first: {missing[0]})")


def encode_webm(frames_dir: Path, output: Path, fps: int, threads: int) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y",
        "-framerate", str(fps),
        "-i", str(frames_dir / "frame_%05d.png"),
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuv420p",
        "-crf", "28",
        "-b:v", "0",
        "-threads", str(max(1, threads)),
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
    parser.add_argument("--frames", type=int, default=0, help="exact frame count (overrides duration)")
    parser.add_argument("--jobs", type=int, default=16, help="parallel CPU workers for frame rendering")
    parser.add_argument("--preview", action="store_true", help="15s preview at lower cost")
    parser.add_argument("--lite", action="store_true", help="640x420 fast loop for low client CPU")
    parser.add_argument(
        "--loop-path",
        action="store_true",
        help="repeat path (zoom resets); default is one continuous deep dive",
    )
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    deep_zoom = not args.loop_path
    path_speed = 1.0

    if args.lite:
        args.width = 640
        args.height = 420
        args.max_iter = 88
        default_out = ASSETS / "burning-ship-lite.webm"
        if args.frames <= 0:
            args.duration = 20.0
            args.fps = 10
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

    if args.frames > 0:
        total = args.frames
        args.duration = total / args.fps
    else:
        total = int(args.duration * args.fps)
    if FRAMES_DIR.exists():
        shutil.rmtree(FRAMES_DIR)
    FRAMES_DIR.mkdir(parents=True)

    jobs = max(1, args.jobs)
    if jobs > os.cpu_count():
        print(f"Note: --jobs {jobs} exceeds detected CPUs ({os.cpu_count()})", file=sys.stderr)

    print(f"Rendering {total} frames ({args.duration:.1f}s @ {args.fps} fps) at {args.width}x{args.height} …")
    render_frames_parallel(
        total=total,
        duration=args.duration,
        path_duration=path_duration,
        keyframes=keyframes,
        width=args.width,
        height=args.height,
        max_iter=args.max_iter,
        frames_dir=FRAMES_DIR,
        jobs=jobs,
        deep_zoom=deep_zoom,
        path_speed=path_speed,
    )

    if not shutil.which("ffmpeg"):
        print("ffmpeg not found — frames saved under build/burning-ship-frames/", file=sys.stderr)
        return 1

    print(f"Encoding {output} (ffmpeg threads={jobs}) …")
    encode_webm(FRAMES_DIR, output, args.fps, jobs)
    print(f"Done: {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
