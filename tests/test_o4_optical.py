"""Generate *test instrumentation only*, with no real device footage."""

import csv
import sys
import tempfile
import subprocess
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_optical as optical


def code(tick):
    v = tick ^ (tick >> 1)
    bits = [int(b) for b in f"{v:020b}"]
    x = np.array([1] + bits + [sum(bits) % 2, 0, 1], dtype=np.uint8)
    return np.repeat(np.repeat(np.stack([x, 1 - x]), 20, axis=0), 16, axis=1) * 230 + 10


def clip(path):
    # 60 fps reference observed by a 60 fps idealized camera. Display leads
    # update every two frames, delayed by 8 frames. One staged freeze.
    args = [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-video_size",
        "432x180",
        "-framerate",
        "60",
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "20",
        "-an",
        str(path),
    ]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as p:
        for i in range(360):
            x = np.full((180, 432), 60, dtype=np.uint8)
            x[24:64, 24:408] = code(i + 100)
            t = min(i // 2 * 2, 118) if i < 150 else i // 2 * 2
            x[116:156, 24:408] = (
                code(t + 92) if not 275 <= i < 279 else np.full((40, 384), 90)
            )
            p.stdin.write(x.tobytes())
        p.stdin.close()
        assert p.wait() == 0


class OpticalTests(unittest.TestCase):
    def test_symbol_and_bad_parity(self):
        for v in [0, 1, 3, 2027, 123456, (1 << 20) - 1]:
            x = code(v)[None, ...]
            self.assertEqual(optical.decode(x)[0][0], v)
            x[:, :, 160:176] = 250 - x[:, :, 160:176]
            self.assertIsNone(optical.decode(x)[0][0])
            self.assertIsNone(optical.decode(x * 0 + 100)[0][0])

    def test_pts_mask(self):
        pts = np.arange(60) * 10.0
        t = np.delete(pts, np.arange(20, 38))
        z = optical.candidate_ranges(t, [8] * len(t), None, 60, 10)
        self.assertTrue(any(k == "unknown" for a, b, k in z))
        self.assertFalse(any(k == "freeze" for a, b, k in z))
        ref = np.arange(100) * 10.0
        z = optical.candidate_ranges(
            ref, [1] * 60 + [2] * 40, [10] * 60 + [11] * 40, 60, 10
        )
        self.assertTrue(all(k == "unknown" for _, _, k in z))

    def test_partial_and_left_censored_stalls(self):
        t = np.arange(100) * 10.0
        for rc in [
            [4] * 44 + list(range(5, 61)),
            [1, 2] + [3] * 32 + [None] + list(range(65)),
        ]:
            z = optical.candidate_ranges(t, rc, list(range(100)), 60, 10)
            self.assertTrue(all(k == "unknown" for a, b, k in z))
            self.assertGreaterEqual(z[0][1] - z[0][0], 300)

    def test_bracketing_prevents_ambiguous_duration_and_unknown_start(self):
        # At a 10 ms camera cadence a nominal 253.33 ms stalled update
        # can still be under 250 ms. At least 263.33 ms is needed here.
        t = np.arange(100) * 10.0
        for last, expected, event in [
            (32, "near_250", "unknown"),
            (33, "above_nominal_min", "freeze"),
        ]:
            seq = list(range(5)) + [5] * (last - 5) + list(range(6, 6 + 100 - last))
            a = []
            z = optical.candidate_ranges(t, seq, list(range(100)), 60, 10, a)
            self.assertEqual(a[0]["check"], expected)
            self.assertEqual(z[0][2], event)
            self.assertAlmostEqual(a[0]["upper_ms"] - a[0]["lower_ms"], 20)
        seq = list(range(4)) + [None] + [5] * 40 + list(range(55))
        a = []
        z = optical.candidate_ranges(t, seq, list(range(100)), 60, 10, a)
        self.assertEqual(a[0]["check"], "left_censored")
        self.assertTrue(all(q[2] == "unknown" for q in z))

    def test_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = root / "clip.mp4"
            clip(p)
            meta = optical.process(
                p,
                (24, 116, 384, 40),
                (24, 24, 384, 40),
                "SIM",
                30,
                45,
                root / "decoded",
            )
            self.assertAlmostEqual(
                meta["latency_p10_p50_p95_ms"][1], 8000 / 60, delta=0.01
            )
            self.assertEqual(meta["freeze_candidates"], 1)
            with (root / "decoded/duration-check.csv").open() as f:
                durations = list(csv.DictReader(f))
                self.assertEqual(len(durations), 1)
                self.assertAlmostEqual(
                    float(durations[0]["nominal_extra_ms"]), 500, delta=0.02
                )
                self.assertAlmostEqual(
                    float(durations[0]["lower_ms"]), 500 - 1000 / 60, delta=0.02
                )
                self.assertAlmostEqual(
                    float(durations[0]["upper_ms"]), 500 + 1000 / 60, delta=0.02
                )
            self.assertEqual(meta["unknown_masks"], 1)
            with (root / "decoded/candidates.csv").open() as h:
                rows = list(csv.DictReader(h))
            self.assertTrue(all(r["review"] == "uncertain" for r in rows))
            self.assertAlmostEqual(
                float(rows[0]["end_video_ms"]) - float(rows[0]["start_video_ms"]),
                500,
                delta=0.02,
            )
            fallback = optical.process(
                p, (24, 116, 384, 40), None, "SIM", 30, 45, root / "single"
            )
            self.assertIsNone(fallback["latency_p10_p50_p95_ms"])


if __name__ == "__main__":
    unittest.main()
