"""Sanity checks for the matched-length study and the frozen protocol."""

import hashlib
import unittest
from pathlib import Path
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_blocks as m
from o4_collect_long import long_plan

ROOT = Path(__file__).resolve().parents[1]


class BlockTests(unittest.TestCase):
    def test_frozen_selection(self):
        expected = (ROOT / "results/o4_protocol.sha256").read_text().split()[0]
        self.assertEqual(
            hashlib.sha256(
                (ROOT / "docs/o4_block_protocol.md").read_bytes()
            ).hexdigest(),
            expected,
        )
        plan = m.block_plan()
        extra = {(r["file"], r["start"]) for r in long_plan()}
        ids = {(r["file"], r["start"]) for r in plan}
        self.assertEqual(len(ids), 480)
        self.assertFalse(ids & extra)
        for f in m.H5:
            fit = {r["index"] for r in plan if r["file"] == f and r["part"] == "fit"}
            test = {r["index"] for r in plan if r["file"] == f and r["part"] == "test"}
            self.assertEqual(len(fit), 12)
            self.assertTrue(all(0 <= i < 120 for i in fit))
            self.assertEqual(
                sorted(test),
                [121, 122, 130, 134, 141, 148, 151, 153, 163, 167, 170, 175],
            )

    def test_forecast(self):
        constant = np.array([[0.4, 0.2], [0.4, 0.8]])
        flat = m.predict_next(constant, np.array([[0, 1], [1, 0]]))
        self.assertEqual(flat["beta"], 0)
        self.assertEqual(flat["rmse_prior"], 0.5)
        self.assertEqual(flat["rmse_linear"], 0.5)
        self.assertEqual(flat["rmse_persist"], 1.0)
        clipped = m.predict_next(
            np.array([[0, 1], [0.5, 0]]), np.array([[1, 0], [0, 1]])
        )
        self.assertEqual(clipped["beta"], -2)
        self.assertEqual(clipped["rmse_linear"], 0.0)
        self.assertEqual(clipped["pairs"], 2)

    def test_no_false_between_record_predictions(self):
        # Half the training records are continuously on, and half off.
        train = np.array([[0] * 5000, [1] * 5000], bool)
        for tag, w in m.WINDOWS:
            data = m.statistics(train, train, tag, w)
            self.assertEqual(data["pairs"], data["windows"] - 2)
            self.assertEqual(data["rmse_linear"], 0)
            self.assertEqual(data["long"], 0)
            if w == 7500:
                # 250 ms -> .4X1+.4X2+.2X3, iid fair binary.
                self.assertAlmostEqual(data["short"], 0.25)
            else:
                self.assertEqual(data["short"], 0)


if __name__ == "__main__":
    unittest.main()
