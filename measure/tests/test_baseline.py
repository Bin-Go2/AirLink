"""Exercise voltage controls with generated binary fixtures, never bench evidence."""

import tempfile
import unittest
from pathlib import Path

import numpy as np
from test_wire import binary, pattern_data

from rfmeasure.baseline import baseline
from rfmeasure.common import read_csv
from rfmeasure.wire import LED, finalize


class BaselineCase(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.addCleanup(self.t.cleanup)
        self.p = Path(self.t.name)
        self.samples = []
        rng = np.random.default_rng(58)
        for idx in range(5):
            raw = self.p / str(idx)
            raw.mkdir()
            x = pattern_data(5000, 5, False)
            x["v"] = rng.integers(10000, 10011, size=(len(x), 8), dtype=np.int16)
            x["v"][:, 1] = 9000
            x["v"][:, 3] += ((x["flags"] & LED) > 0).astype(np.int16) * 200
            if idx == 2:
                x["v"][5000:10000, 0] -= 500
                x["v"][0, 2] = 0
            (raw / "raw.rf8").write_bytes(binary(x, 200))
            finalize(raw, "S" + str(idx), 5, 5000, "capture")
            self.samples.append(raw)

    def test_bracketing_and_led(self):
        out = self.p / "results"
        info = baseline(self.samples, out, 4, "falling")
        self.assertEqual(info[0][:2], ["M24", "inspect_only"])
        self.assertAlmostEqual(info[0][7], 0.2, places=2)
        self.assertGreater(float(info[0][5]), 75.0)
        self.assertEqual(info[1][1], "flat_trace")
        self.assertEqual(info[2][1], "invalid_ms")
        self.assertTrue(all(v == "" for v in info[2][2:]))
        lamps = [q for q in read_csv(out / "led.csv") if q["port"] == "R58"]
        self.assertEqual(len(lamps), 25)
        self.assertTrue(all(abs(float(q["led_delta_mv"]) - 30.52) < 1 for q in lamps))
        flipped = baseline(self.samples, self.p / "flipped", 2, "rising")
        self.assertLess(flipped[0][7], 0.02)

    def test_duplicate_and_polarity(self):
        with self.assertRaises(ValueError):
            baseline(self.samples[:4] + self.samples[:1], self.p / "err", 4, "falling")
        with self.assertRaises(ValueError):
            baseline(self.samples, self.p / "err", 4, "unsure")
        self.assertFalse((self.p / "err").exists())
