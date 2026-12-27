"""Read AirLink's 24 × 2 optical reference from a local screen recording.

Requires NumPy and ffmpeg/ffprobe 6+. Uses video presentation timestamps,
not frame index / nominal fps. The direct target is a timing reference; a
screen capture only ever supplies review candidates. No DJI log access.
"""

import argparse
import csv
import json
import math
import re
import subprocess
from pathlib import Path
import numpy as np

WIDTH, HEIGHT = 384, 40
WRAP = 1 << 20


def parse_box(s):
    try:
        x, y, w, h = map(int, s.split(","))
    except Exception as exc:
        raise argparse.ArgumentTypeError("Expected left,top,width,height") from exc
    if min(x, y) < 0 or w < 120 or h < 12:
        raise argparse.ArgumentTypeError("Use an aligned box of at least 120 × 12 px.")
    return x, y, w, h


def times(path):
    out = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            "v:0",
            "-show_entries",
            "frame=best_effort_timestamp_time",
            "-of",
            "csv=p=0",
            str(path),
        ],
        capture_output=True,
        check=True,
        text=True,
    )
    ts = []
    for s in out.stdout.splitlines():
        if s.strip():
            ts.append(float(s.split(",")[0]) * 1000)
    ts = np.asarray(ts)
    if ts.size < 4 or not np.isfinite(ts).all() or np.any(np.diff(ts) <= 0):
        raise ValueError(
            "Need at least four strictly increasing, finite video frame PTS."
        )
    return ts - ts[0], ts[0]


def crop_frames(path, boxes):
    filters = []
    for i, (x, y, w, h) in enumerate(boxes):
        filters.append(
            f"[0:v:0]crop=w={w}:h={h}:x={x}:y={y}:exact=1,scale={WIDTH}:{HEIGHT}:flags=area,format=gray[box{i}]"
        )
    if len(boxes) > 1:
        filters.append("[box0][box1]vstack=2[pair]")
    args = [
        "ffmpeg",
        "-nostdin",
        "-hide_banner",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-threads",
        "2",
        "-i",
        str(path),
        "-filter_complex_threads",
        "1",
        "-filter_complex",
        ";".join(filters),
        "-map",
        "[pair]" if len(boxes) > 1 else "[box0]",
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
    count = len(boxes) * HEIGHT * WIDTH
    with subprocess.Popen(args, stdout=subprocess.PIPE) as p:
        try:
            while True:
                data = p.stdout.read(count)
                if not data:
                    break
                if len(data) != count:
                    raise ValueError("Incomplete decoded frame.")
                yield np.frombuffer(data, dtype=np.uint8).reshape(
                    len(boxes), HEIGHT, WIDTH
                )
            if p.wait():
                raise RuntimeError("FFmpeg decode failed. Verify ROI and video codec.")
        finally:
            if p.poll() is None:
                p.kill()


def decode(crops, minimum=45.0):
    """Reject low contrast, wrong guard bits, polarity and failed parity."""
    a = crops.reshape(-1, 2, 20, 24, 16)[:, :, 5:15, :, 4:12].mean(axis=(2, 4))
    margin = a[:, 0] - a[:, 1]
    out = []
    for d in margin:
        q = float(np.min(np.abs(d)))
        b = (d > 0).astype(int)
        valid = q >= minimum and b[0] and b[-1] and not b[-2] and b[1:22].sum() % 2 == 0
        if not valid:
            out.append((None, q))
            continue
        value = bit = 0
        for g in b[1:21]:
            bit ^= int(g)
            value = (value << 1) | bit
        out.append((value, q))
    return out


def candidate_ranges(t, rc, direct, fps, frame_ms, audit=None):
    """Half-open presentation intervals; never bridge missing frames."""
    masks = []
    freezes = []
    last = None
    start = 0

    def missing(a, b):
        if b - a <= 0:
            return
        masks.append([a, b])

    for i, v in enumerate(rc):
        gap = i > 0 and (t[i] - t[i - 1]) > 1.75 * frame_ms + 0.05
        if gap:
            if last is not None and t[i - 1] - t[start] >= 250:
                missing(t[start], t[i])
            missing(t[i - 1], t[i])
            last = None
        if v is None or direct is not None and direct[i] is None:
            if last is not None and t[i] - t[start] >= 250:
                missing(t[start], t[i])
            missing(t[i], t[i + 1] if i + 1 < len(t) else t[i] + frame_ms)
            last = None
            continue
        if last is None:
            start = i
            last = v
            continue
        if v != last or i == len(rc) - 1:
            end = t[i] if v != last else t[i] + frame_ms
            hold = end - t[start]
            # Bound the two screen update times using their bracketing
            # movie frames. This covers capture quantization only, not
            # clock drift, missed display frames or rolling-shutter delay.
            step_ms = 1000 / fps
            seen_start = (
                start > 0
                and rc[start - 1] is not None
                and rc[start - 1] != last
                and t[start] - t[start - 1] <= 1.75 * frame_ms + 0.05
                and (direct is None or direct[start - 1] is not None)
            )
            seen_end = v != last
            extra = hold - step_ms
            lo = max(0.0, t[i - 1] - t[start] - step_ms)
            hi = end - (t[start - 1] if seen_start else t[start]) - step_ms
            if hi >= 250 - 1e-4 or (not (seen_start and seen_end) and hold >= 250):
                a = t[start] + step_ms
                # Verify direct movement when it is available. Flag source stalls,
                # nonmonotone codes and censoring instead of scoring a freeze.
                moving = True
                if direct is not None:
                    steps = (
                        np.diff(np.array(direct[start : i + 1], dtype=np.int64)) % WRAP
                    )
                    moving = (
                        np.sum(steps) >= 0.65 * hold * 0.06
                        and (steps <= max(6, math.ceil(frame_ms * 0.06 * 3))).all()
                    )
                if not seen_start:
                    state = "left_censored"
                elif not seen_end:
                    state = "right_censored"
                elif not moving:
                    state = "source_ambiguous"
                elif lo < 250 - 1e-4:
                    state = "near_250"
                else:
                    state = "above_nominal_min"
                if audit is not None:
                    audit.append(
                        dict(
                            last_update_ms=round(float(t[start]), 4),
                            first_new_ms=round(float(end), 4) if seen_end else None,
                            nominal_extra_ms=round(float(extra), 4),
                            lower_ms=round(float(lo), 4),
                            upper_ms=round(float(hi), 4)
                            if seen_start and seen_end
                            else None,
                            check=state,
                            source_observed=direct is not None,
                        )
                    )
                if state == "above_nominal_min":
                    freezes.append([a, end])
                else:
                    missing(t[start], end)
            last = v
            start = i
        if direct is not None and i > 0 and not gap and direct[i - 1] is not None:
            step = (direct[i] - direct[i - 1]) % WRAP
            if step > max(6, math.ceil(frame_ms * 0.06 * 3)):
                missing(t[i - 1], t[i])
    # Any long non-moving direct interval is a recording/target ambiguity.
    if direct is not None:
        j = 0
        for i in range(1, len(direct) + 1):
            if i == len(direct) or direct[i] != direct[j]:
                if direct[j] is not None and t[i - 1] - t[j] >= 125:
                    masks.append([t[j], t[i - 1] + frame_ms])
                j = i
    masks.sort()
    combined = []
    for a, b in masks:
        if combined and a <= combined[-1][1] + 1e-6:
            combined[-1][1] = max(b, combined[-1][1])
        else:
            combined.append([a, b])
    return [
        (a, b, "freeze")
        for a, b in freezes
        if not any(c < b and a < d for c, d in combined)
    ] + [(a, b, "unknown") for a, b in combined]


def match_latencies(t, rc, direct, frame_ms):
    """First-seen code matches in a common recording, no temporal warp."""
    seen = {}
    matches = {}
    transitions = 0
    for i, v in enumerate(rc):
        if (
            direct is not None
            and direct[i] is not None
            and (i == 0 or direct[i] != direct[i - 1])
        ):
            seen[direct[i]] = i
        if i == 0 or v is None or v == rc[i - 1] or rc[i - 1] is None:
            continue
        transitions += 1
        if direct is None or v not in seen:
            continue
        j = seen[v]
        if j == 0 or direct[j - 1] is None or not 0 <= t[i] - t[j] <= 2000:
            continue
        if (
            t[i] - t[i - 1] > 1.75 * frame_ms + 0.05
            or t[j] - t[j - 1] > 1.75 * frame_ms + 0.05
        ):
            continue
        matches[i] = t[i] - t[j]
    return matches, transitions


def process(path, rc_box, source_box, run, fps, minimum, out):
    if not re.fullmatch(r"[A-Za-z0-9_][\w.-]{0,63}", run):
        raise ValueError("Use an anonymous run ID.")
    if not 5 <= minimum <= 240:
        raise ValueError("Contrast threshold is out of range.")
    path = Path(path).resolve(strict=True)
    if not path.is_file():
        raise ValueError("Use a local video file.")
    out = Path(out)
    if any(
        (out / x).exists()
        for x in ["candidates.csv", "frames.csv", "optical.json", "duration-check.csv"]
    ):
        raise ValueError("Use a new output directory.")
    pts, first = times(path)
    frame = float(np.median(np.diff(pts)))
    if frame > 50:
        raise ValueError("Frame timestamps imply less than 20 fps.")
    boxes = [rc_box] + ([source_box] if source_box else [])
    observations = [decode(x, minimum) for x in crop_frames(path, boxes)]
    if len(observations) != len(pts):
        raise ValueError("PTS and frame counts differ. Do not infer skipped frames.")
    rc = [r[0][0] for r in observations]
    src = [r[1][0] for r in observations] if source_box else None
    audit = []
    marks = candidate_ranges(pts, rc, src, fps, frame, audit)
    matches, den = match_latencies(pts, rc, src, frame)
    valid = sum(v is not None for v in rc) / len(rc)
    src_valid = sum(v is not None for v in src) / len(rc) if src else None
    eligible = (
        bool(src)
        and valid >= 0.9
        and src_valid >= 0.9
        and len(matches) >= 30
        and len(matches) >= 0.5 * den
    )
    stat = dict(
        run_id=run,
        frames=len(rc),
        fps_estimate=round(1000 / frame, 3),
        first_pts_ms=float(first),
        rc_valid=valid,
        source_valid=src_valid,
        contrast_min=minimum,
        rc_xywh=rc_box,
        source_xywh=source_box,
        display_transitions=den,
        matched=len(matches),
        interval_ms=frame,
        latency_p10_p50_p95_ms=np.percentile(
            list(matches.values()), [10, 50, 95]
        ).tolist()
        if eligible
        else None,
        freeze_candidates=sum(k == "freeze" for a, b, k in marks),
        unknown_masks=sum(k == "unknown" for a, b, k in marks),
        borderline=sum(r["check"] == "near_250" for r in audit),
        duration_note="Frame bracketing only. Near-threshold, missing or censored starts are masked for review.",
        caution="Review candidates only. Counters are not RF time markers. Latency is conditional on matched updates, excluding freezes.",
    )
    out.mkdir(parents=True, exist_ok=True)
    with (out / "frames.csv").open("w", newline="") as fp:
        w = csv.writer(fp)
        w.writerow(
            [
                "video_ms",
                "rc_code",
                "rc_contrast",
                "direct_code",
                "direct_contrast",
                "matched_latency_ms",
            ]
        )
        for i, v in enumerate(rc):
            w.writerow(
                [
                    round(pts[i], 3),
                    v,
                    round(observations[i][0][1], 1),
                    src[i] if src else "",
                    round(observations[i][1][1], 1) if src else "",
                    round(matches[i], 3) if i in matches else "",
                ]
            )
    with (out / "candidates.csv").open("w", newline="") as fp:
        w = csv.writer(fp)
        w.writerow(["run_id", "start_video_ms", "end_video_ms", "event", "review"])
        for a, b, k in sorted(marks):
            # No exact container end time assumed on a final unobserved frame.
            w.writerow(
                [run, round(a, 3), round(min(b, pts[-1] + frame), 3), k, "uncertain"]
            )
    with (out / "duration-check.csv").open("w", newline="") as fp:
        wr = csv.DictWriter(
            fp,
            fieldnames=[
                "run_id",
                "last_update_ms",
                "first_new_ms",
                "nominal_extra_ms",
                "lower_ms",
                "upper_ms",
                "check",
                "source_observed",
            ],
        )
        wr.writeheader()
        for item in audit:
            wr.writerow(dict(run_id=run, **item))
    (out / "optical.json").write_text(json.dumps(stat, indent=2) + "\n")
    return stat


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("video")
    p.add_argument("--rc", required=True, type=parse_box, help="two full rows x,y,w,h")
    p.add_argument(
        "--source",
        type=parse_box,
        help="direct reference in the SAME high-speed recording",
    )
    p.add_argument("--run", required=True)
    p.add_argument("--view-fps", type=int, choices=[30, 60], default=30)
    p.add_argument("--contrast", type=float, default=45)
    p.add_argument("--out", type=Path, required=True)
    a = p.parse_args()
    print(
        json.dumps(
            process(a.video, a.rc, a.source, a.run, a.view_fps, a.contrast, a.out),
            indent=2,
        )
    )
