"""Synthetic optical recording. Exercises CLI timing against synthetic ADC edges."""

import shutil
import subprocess as sp
import sys
import tempfile
import unittest
from pathlib import Path

from rfmeasure.common import read_csv, read_json
from rfmeasure.demo import make_demo
from rfmeasure.events import align, clock
from tools.rehearsal import clip

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(
    shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg with libx264"
)
class Optical(unittest.TestCase):
    def test_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = make_demo(Path(tmp) / "SIM", 5000)
            meta = read_json(p / "raw/session.json")
            path = p / "screen.mp4"
            clip(path, meta["edges_ms"])

            def cmd(tool, *params):
                return sp.run(
                    [
                        sys.executable,
                        str(ROOT / "tools" / tool),
                        str(path),
                        "--run",
                        "SIM_A3S",
                        *map(str, params),
                    ],
                    capture_output=True,
                    text=True,
                )

            stat = cmd(
                "o4_sync.py",
                "--led",
                "432,122,24,24",
                "--out",
                p / "led",
                "--edges",
                p / "raw/edges.csv",
                "--other-ms",
                "6",
            )
            self.assertEqual(stat.returncode, 0, stat.stderr)
            clk = clock(
                meta, p / "led/sync.csv", p / "led/sync_audit.json", None, None, 9
            )
            self.assertLess(clk["clock_bound_ms"], 18.0)
            rows = align(meta, p / "events.csv", clk, [100, 250])
            self.assertLessEqual(rows[1]["rf_onset_lo_ms"], 3104)
            self.assertGreaterEqual(rows[1]["rf_onset_hi_ms"], 3104)
            bad = cmd(
                "o4_sync.py",
                "--led",
                "412,4,8,8",
                "--out",
                p / "bad",
                "--edges",
                p / "raw/edges.csv",
                "--other-ms",
                "6",
            )
            self.assertNotEqual(bad.returncode, 0)
            stat = cmd(
                "o4_optical.py",
                "--rc",
                "24,116,384,40",
                "--source",
                "24,24,384,40",
                "--view-fps",
                "30",
                "--out",
                p / "opt",
            )
            self.assertEqual(stat.returncode, 0, stat.stderr)
            opt = read_json(p / "opt/optical.json")
            self.assertEqual(opt["freeze_candidates"], 1)
            self.assertAlmostEqual(
                opt["latency_p10_p50_p95_ms"][1], 14 * 1000 / 120, delta=0.02
            )
            candidates = read_csv(p / "opt/candidates.csv")
            self.assertTrue(all(r["review"] == "uncertain" for r in candidates))
            self.assertTrue(
                all(
                    r["status"] == "uncertain"
                    for r in align(meta, p / "opt/candidates.csv", clk)
                )
            )
            print(
                "SYNTHETIC: clock bound %.3f ms. Event %.3f +/- %.3f ms. Delay %.3f ms."
                % (
                    clk["clock_bound_ms"],
                    rows[1]["rf_start_ms"],
                    clk["total_bound_ms"],
                    opt["latency_p10_p50_p95_ms"][1],
                )
            )
