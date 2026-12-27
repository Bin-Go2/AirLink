"""All data are synthetic, no optical or radio performance claims."""

import csv
import sys
import tempfile
import subprocess
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_sync as sync


class Markers(unittest.TestCase):
    def setUp(self):
        self.t = np.arange(600) * 10.0
        self.y = np.full(600, 10.0)
        for k in [20, 155, 300, 455, 580]:
            self.y[k : k + 10] = 230
        self.expected = np.array([195, 1545, 2995, 4545, 5795])
        self.rf = 1.0001 * self.expected + 66.0

    def test_led_and_error_budget(self):
        z = sync.extract(self.t, self.y, 60, 170)
        ts, log = sync.register(z, self.rf, 6000, 3)
        np.testing.assert_array_equal(ts, self.expected)
        self.assertAlmostEqual(log["slope"], 1.0001)
        self.assertAlmostEqual(log["intercept_ms"], 66)
        self.assertAlmostEqual(log["minimum_sync_error_ms"], 8.001)
        with self.assertRaisesRegex(ValueError, "count"):
            sync.register(z, self.rf[:-1], 6000, 3)
        with self.assertRaisesRegex(ValueError, "2000 ppm"):
            sync.register(z, self.rf * 4, 6000, 3)
        with self.assertRaisesRegex(ValueError, "exceeds"):
            sync.register(z, self.rf, 6000, 46)
        with self.assertRaisesRegex(ValueError, "80%"):
            sync.register(z[1:], self.rf[1:], 6000, 3)
        t = np.delete(self.t, 20)
        v = np.delete(self.y, 20)
        with self.assertRaisesRegex(ValueError, "Missing"):
            sync.extract(t, v, 60, 170)

    def test_video_to_sync(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            source = path / "record.mp4"
            cmd = [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "gray",
                "-video_size",
                "48x48",
                "-framerate",
                "100",
                "-i",
                "pipe:0",
                "-c:v",
                "libx264",
                "-threads",
                "1",
                "-pix_fmt",
                "yuv420p",
                str(source),
            ]
            x = np.zeros((600, 48, 48), np.uint8)
            x[:, 12:24, 20:32] = self.y[:, None, None]
            subprocess.run(cmd, input=x.tobytes(), check=True)
            events = path / "pulses.csv"
            events.write_text("run_id,rf_ms\n" + "".join(f"ABC,{q}\n" for q in self.rf))
            log = sync.process(source, (22, 14, 8, 8), "ABC", events, path / "out", 3.0)
            self.assertAlmostEqual(log["slope"], 1.0001)
            with (path / "out/sync.csv").open() as f:
                pairs = list(csv.DictReader(f))
            self.assertEqual(len(pairs), 5)
            self.assertEqual(float(pairs[1]["video_ms"]), 1545.0)
            self.assertEqual(log["source"], "direct_wired_led")


if __name__ == "__main__":
    unittest.main()
