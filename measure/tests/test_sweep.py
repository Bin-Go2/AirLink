import tempfile
import unittest
from pathlib import Path

import numpy as np

from rfmeasure.sweep import metrics, touchstone


class Sweep(unittest.TestCase):
    def test_units(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            for k, a in [
                ("RI", "0.3 0.4"),
                ("MA", "0.5 -45"),
                ("DB", "-6.0205999133 34"),
            ]:
                f = p / (k + ".s2p")
                f.write_text(
                    "! test\n# GHz S "
                    + k
                    + " R 50\n"
                    + "".join(
                        f"{i / 1000.0} {a} {a} {a} {a} ! simple\n"
                        for i in range(2200, 2700)
                    )
                )
                ff, r, v = touchstone(f)
                self.assertAlmostEqual(v[0], 0.25)
                self.assertAlmostEqual(ff[0], 2200.0)
                result = metrics(ff, r, v, "24", 30.0, 0.5)
                self.assertAlmostEqual(result["swept_normalized_area_mhz"], 499.0)
                self.assertAlmostEqual(result["in_target_normalized_area_mhz"], 83.5)
                self.assertAlmostEqual(result["min_rejection_db"], 39.1357, places=3)
                self.assertIsNone(result["other_bands"]["51"])
                with self.assertRaises(ValueError):
                    metrics(ff, r, v, "58")

    def test_blocker_and_maximum(self):
        f = np.arange(2000, 6000.1, 0.5)
        target = np.exp(-0.5 * ((f - 5785.0) / 60.0) ** 2) + 1e-6
        target[np.where(f == 5220)] = 0.25
        result = metrics(f, np.full_like(f, 0.04), target, "58", 25.0, 0.3)
        self.assertLess(
            result["other_bands"]["51"]["minimum_sampled_rejection_db"], 6.1
        )
        self.assertGreater(
            result["other_bands"]["24"]["minimum_sampled_rejection_db"], 55.0
        )
        self.assertTrue(any("budget at 51" in w for w in result["warnings"]))

    def test_reject(self):
        with tempfile.TemporaryDirectory() as tmp:
            for fmt in ("# Hz S DB R 75", "# Hz S DB R 50", "# MHz S RI R 50"):
                p = Path(tmp) / "bad.s2p"
                p.write_text(fmt + "\n" + ("2441 -3 0 -4 0 -3 0 -4 0\n" * 9))
                with self.assertRaises(ValueError):
                    touchstone(p)
