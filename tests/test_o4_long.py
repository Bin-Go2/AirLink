"""Analytic non-radio toy checks of partial frame cells and block boundaries."""

import itertools
import math
import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_long as m
from o4_collect_long import long_plan


class LongWindowTest(unittest.TestCase):
    def test_disjoint(self):
        plan = long_plan()
        self.assertEqual(len(plan), 216)
        self.assertTrue(
            all(r["index"] >= 120 and r["offset_ms"] + 100 <= 900 for r in plan)
        )
        self.assertEqual(len({(r["file"], r["start"]) for r in plan}), 216)
        self.assertEqual(len({(r["file"], r["index"]) for r in plan}), 24)

    def test_partial_cells_against_binary_enumeration(self):
        p = 0.31
        q = 0.22
        for start in range(3):
            for width in (1, 2, 3, 4, 5, 9, 13):
                ref = [0.0] * (width + 1)
                for seq in itertools.product(
                    [0, 1], repeat=math.ceil((start + width) / 3)
                ):
                    mass = (p if seq[0] else q) / (p + q)
                    for a, b in zip(seq, seq[1:]):
                        mass *= ((1 - p, p), (q, 1 - q))[a][b]
                    high = sum(seq[(start + i) // 3] for i in range(width))
                    ref[high] += mass
                np.testing.assert_allclose(
                    m.chain_distribution(p, q, width, start), ref, atol=1e-13
                )

    def test_phase_weight_vs_explicit_finite_block_draws(self):
        training = np.array([[0, 1, 0, 1], [0, 1, 0, 0], [1, 0, 0, 0]], dtype=bool)
        for start in (0, 1, 3, 8, 10, 11):
            for width in (1, 2, 3, 6, 12, 13, 20, 24, 26):
                k = math.ceil((start + width) / 12)
                counts = np.zeros(width + 1)
                for seq in itertools.product(range(3), repeat=k):
                    tape = np.repeat(training[list(seq)].ravel(), 3)
                    counts[tape[start : start + width].sum()] += 1
                np.testing.assert_allclose(
                    m.empirical_distribution(training, width, start),
                    counts / counts.sum(),
                )

    def test_exact_frame_coverage(self):
        self.assertEqual([m.T // w for _, w in m.WINDOWS], [54, 27, 9, 3])
        self.assertAlmostEqual(m.w1(np.array([1, 0, 0]), np.array([0, 1, 0])), 0.5)
        training = np.zeros((4, 1000), dtype=bool)
        training[:2] = True
        test = np.zeros((3, 9000), dtype=bool)
        test[1] = True
        for title, width in m.WINDOWS[:2]:
            r = m.analyze(training, test, title, width)
            self.assertAlmostEqual(r["constant"], 0.5)
            self.assertAlmostEqual(r["block"], 1 / 6, places=6)
            self.assertAlmostEqual(r["observed_ge90"], 1 / 3, places=6)
            self.assertEqual(r["observed_p95"], 1.0)

    def test_published_raw_sources(self):
        f = m.ROOT / "docs/o4_long_sources.csv"
        if not f.exists():
            self.skipTest("Supplementary sample has not been acquired")
        dataset = m.observations(m.ROOT)
        for sub in dataset.values():
            self.assertEqual(len(sub), 6)
            self.assertTrue(all(len(y) == 9000 for _, y in sub))
