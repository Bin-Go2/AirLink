"""Translate external camera timestamps into verified RF-clock marker pairs.

Observe a separate *wired* timing LED directly next to the RC screen. An
independent capture of the same trigger edge in the RF clock is mandatory.
No flight or drone interface. Requires NumPy and ffmpeg/ffprobe 6+.
Accepts only a one-to-one, in-order match. Does not guess missed flashes.
"""

import argparse
import hashlib
import csv
import json
import math
import re
import subprocess
from pathlib import Path
import numpy as np
from o4_optical import times


def box(arg):
    coords = tuple(map(int, arg.split(",")))
    if len(coords) != 4 or min(coords[:2]) < 0 or min(coords[2:]) < 4:
        raise argparse.ArgumentTypeError(
            "Supply LED ROI left,top,width,height at least 4×4 px."
        )
    return coords


def brightness(path, coords):
    x, y, w, h = coords
    # The LED is selected with the same display orientation as in the browser.
    crop = f"crop=w={w}:h={h}:x={x}:y={y}:exact=1,scale=8:8:flags=area,format=gray"
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-threads",
        "2",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-filter_threads",
        "1",
        "-vf",
        crop,
        "-an",
        "-sn",
        "-fps_mode",
        "passthrough",
        "-pix_fmt",
        "gray",
        "-threads",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    result = subprocess.run(cmd, capture_output=True, check=True)
    return np.frombuffer(result.stdout, np.uint8).reshape(-1, 64).mean(axis=1)


def extract(t, brightness, low, high):
    """Rising edges bracketed by a clear off and clear on frame. No interpolation."""
    if len(brightness) != len(t):
        raise ValueError("Video frame and timestamp counts differ.")
    if not (0 <= low < high <= 255 and high - low >= 20):
        raise ValueError(
            "Require thresholds 0..255 separated by at least 20 gray levels."
        )
    dt = np.median(np.diff(t))
    if not 0 < dt <= 50:
        raise ValueError("Check real-time video timestamps and frame rate.")
    if brightness[0] > low or brightness[-1] > low:
        raise ValueError("The marker must be off at both recording boundaries.")
    off = 0
    start = None
    flashes = []
    for i, level in enumerate(brightness):
        if level <= low:
            if start is not None:
                if i - start < 2 or t[i] - t[start] < 20:
                    raise ValueError(
                        "Flash too short, extra transition or clock dropout."
                    )
                if (
                    i - start > 1
                    and np.max(np.diff(t[start : i + 1])) > 1.75 * dt + 0.05
                ):
                    raise ValueError("Missing video frame near a pulse.")
                if t[i] - t[start] > 1500:
                    raise ValueError("Unexpectedly long pulse.")
                start = None
            off = i
        if level >= high and start is None:
            if i - off > 3 or t[i] - t[off] > 3.25 * dt:
                raise ValueError("Unresolved transition near a marker.")
            if np.max(np.diff(t[off : i + 1])) > 1.75 * dt + 0.05:
                raise ValueError("Missing video frame near a rising edge.")
            start = i
            flashes.append([float(t[off]), float(t[i])])
    if len(flashes) < 3:
        raise ValueError("Need at least three observed pulses.")
    if np.min(np.diff(np.asarray(flashes)[:, 0])) < 250:
        raise ValueError("Double transition or excessive pulse rate.")
    return np.asarray(flashes)


def register(marks, rf, length, other_ms):
    if not math.isfinite(other_ms) or not 0 < other_ms <= 50:
        raise ValueError("Supply a positive bound for all other timing errors in ms.")
    if len(rf) != len(marks):
        raise ValueError(
            "LED count differs from the RF trigger count. Do not impute missing flashes."
        )
    video = marks.mean(axis=1)
    if (
        not np.isfinite(rf).all()
        or not np.all(np.diff(rf) > 0)
        or np.max(abs(rf)) > 86400000
    ):
        raise ValueError("RF-clock marker times must be finite, increasing ms.")
    coverage = (video[-1] - video[0]) / length
    if coverage < 0.80:
        raise ValueError("Direct markers do not span 80% of the recording.")
    x = video - video.mean()
    a = np.dot(x, rf - rf.mean()) / np.dot(x, x)
    b = rf.mean() - a * video.mean()
    residual = rf - a * video - b
    if abs(a - 1) > 0.002:
        raise ValueError(
            "Clock rate differs by more than 2000 ppm. Check slow-motion playback or missed flashes."
        )
    # Worst possible location of any optical crossing in the time bracket.
    half = float(0.5 * max(marks[:, 1] - marks[:, 0]) * abs(a))
    limit = math.ceil((half + other_ms) * 1000) / 1000
    total = limit + float(np.max(abs(residual)))
    if total > 50:
        raise ValueError("Maximum residual plus timing uncertainty exceeds 50 ms.")
    return video, dict(
        slope=float(a),
        intercept_ms=float(b),
        residual_ms=residual.tolist(),
        marker_coverage=float(coverage),
        bracket_half_max_ms=half,
        additional_ms=other_ms,
        minimum_sync_error_ms=limit,
        combined_bound_ms=total,
    )


def preview_fingerprint(path):
    """Detect an accidental video swap without buffering a multi-GB movie in the browser."""
    size = path.stat().st_size
    length = min(65536, size)
    check = hashlib.sha256()
    with path.open("rb") as stream:
        for i in range(4):
            stream.seek(i * (size - length) // 3)
            check.update(stream.read(length))
    return dict(bytes=size, sample_sha256=check.hexdigest())


def process(path, led, run, rf_file, out, other, low=60, high=170):
    if not re.fullmatch(r"[a-zA-Z0-9_][\w.-]{0,63}", run):
        raise ValueError("Use an anonymous run ID.")
    if out.exists() and any(out.iterdir()):
        raise ValueError("Use an empty output directory.")
    with rf_file.open(encoding="utf-8-sig") as f:
        data = csv.DictReader(f)
        if data.fieldnames != ["run_id", "rf_ms"]:
            raise ValueError("Expected run_id,rf_ms")
        rows = list(data)
        if any(r["run_id"] != run for r in rows):
            raise ValueError("Expected a single matching run ID.")
        rf = np.asarray([float(r["rf_ms"]) for r in rows])
    path = path.resolve(strict=True)
    if not path.is_file():
        raise ValueError("Use a local recording.")
    t, start = times(path)
    y = brightness(path, led)
    marks = extract(t, y, low, high)
    video, meta = register(marks, rf, t[-1] + np.median(np.diff(t)), other)
    meta.update(
        run_id=run,
        source="direct_wired_led",
        preview=preview_fingerprint(path),
        interval_ms=float(np.median(np.diff(t))),
        roi_xywh=led,
        first_pts_ms=float(start),
        gray_low=low,
        gray_high=high,
        brackets_video_ms=marks.tolist(),
        n=len(marks),
    )
    out.mkdir(exist_ok=True, parents=True)
    with (out / "sync.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["run_id", "video_ms", "rf_ms"])
        w.writerows([[run, float(a), float(b)] for a, b in zip(video, rf)])
    with (out / "brightness.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["video_ms", "mean_gray"])
        w.writerows(zip(t, y))
    (out / "sync_audit.json").write_text(json.dumps(meta, indent=2) + "\n")
    return meta


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("recording", type=Path)
    p.add_argument("--led", type=box, required=True)
    p.add_argument("--run", required=True)
    p.add_argument("--edges", type=Path, required=True)
    p.add_argument(
        "--other-ms",
        type=float,
        required=True,
        help="Nonzero bound on other timing errors incl. exposure, display and rolling shutter, marker electronics, RF timestamps.",
    )
    p.add_argument("--low", type=int, default=60)
    p.add_argument("--high", type=int, default=170)
    p.add_argument("--out", required=True, type=Path)
    args = p.parse_args()
    summary = process(
        args.recording,
        args.led,
        args.run,
        args.edges,
        args.out,
        args.other_ms,
        args.low,
        args.high,
    )
    print(json.dumps(summary, indent=2))
