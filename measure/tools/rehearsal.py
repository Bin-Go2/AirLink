"""Generate a purely synthetic instrument check. Never opens an RF port."""

import argparse
import subprocess as sp
import sys
from pathlib import Path

import numpy as np

from rfmeasure.__main__ import build
from rfmeasure.common import export, read_json
from rfmeasure.demo import make_demo

ROOT = Path(__file__).resolve().parents[1]


def tile(tick):
    bits = [int(b) for b in f"{tick ^ (tick >> 1):020b}"]
    x = np.array([1, *bits, sum(bits) % 2, 0, 1], dtype=np.uint8)
    return np.repeat(np.repeat(np.stack([x, 1 - x]), 20, axis=0), 16, axis=1) * 230 + 10


def clip(filename, marks):
    args = [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-video_size",
        "480x180",
        "-framerate",
        "120",
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "19",
        "-an",
        str(filename),
    ]
    with sp.Popen(args, stdin=sp.PIPE) as proc:
        for i in range(1486):
            rf = 1.0001 * i * (1000 / 120) - 140.0
            x = np.full((180, 480), 60, dtype=np.uint8)
            x[24:64, 24:408] = tile(i + 100)
            j = i // 4 * 4
            if 388 <= j < 444:
                j = 384
            x[116:156, 24:408] = tile(
                j + 86
            )  # decoded output updates at 30 Hz, 14 camera frames of delay
            x[122:146, 432:456] = 235 if any(0 <= (rf - e) < 150 for e in marks) else 15
            # Scanning tick under each ruler. Rows use the same source index.
            for tick, row in [(i + 100, 70), (j + 86, 162)]:
                start = 24 + (3 * tick) % 352
                x[row : row + 9, 24:408] = 35
                x[row : row + 9, start : start + 32] = 210
                x[row : row + 9, start + 13 : start + 19] = 110
            proc.stdin.write(x.tobytes())
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError("ffmpeg")


def run(dst):
    root = make_demo(dst, 5000)
    traces = root / "synthetic-events-extra.csv"
    (root / "events.csv").rename(traces)
    (root / "sync.csv").rename(root / "ideal-sync.csv")
    meta = read_json(root / "raw/session.json")
    mov = root / "Sync-test.mp4"
    clip(mov, meta["edges_ms"])

    def run_tool(tool, *params):
        sp.run(
            [
                sys.executable,
                str(ROOT / "tools" / tool),
                str(mov),
                "--run",
                "SIM_A3S",
                *map(str, params),
            ],
            check=True,
        )

    run_tool(
        "o4_sync.py",
        "--led",
        "432,122,24,24",
        "--out",
        root / "aligned",
        "--edges",
        root / "raw/edges.csv",
        "--other-ms",
        "6",
    )
    run_tool(
        "o4_optical.py",
        "--rc",
        "24,116,384,40",
        "--source",
        "24,24,384,40",
        "--view-fps",
        "30",
        "--out",
        root / "decoded",
    )
    export(
        root / "events.csv",
        "run_id,start_video_ms,end_video_ms,event,review",
        [["SIM_A3S", 388 * 1000 / 120, 444 * 1000 / 120, "freeze", "confirmed"]],
    )
    build(
        root / "raw",
        root / "report",
        "simulation",
        8,
        root / "mock.json",
        "MOCK8",
        root / "aligned/sync.csv",
        root / "events.csv",
        root / "aligned/sync_audit.json",
        onset_ms=9,
    )
    print(
        "Synthetic only. Use report/timeline.html with Sync-test.mp4. No DJI hardware was connected."
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folder", type=Path)
    run(ap.parse_args().folder)
