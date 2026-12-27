"""Power extraction, timing masks, forecasting and count recursion."""

from pathlib import Path
import sys
import unittest
import itertools
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_iq as iq
import o4_nist as raw
import o4_shape as shape


class Temporal(unittest.TestCase):
    def test_power_and_scaling(self):
        # 100-ms synthetic data with in-band and rejected components.
        k = np.arange(3000)
        v = 0.5 * np.exp(2j * np.pi * 325 * k / 3000) + 0.125 * np.exp(
            2j * np.pi * 1400 * k / 3000
        )
        pairs = np.rint(32768 * v.view(np.float64)).astype("<i2")
        x = raw.extract(np.tile(pairs, 1000).tobytes())
        self.assertTrue(np.allclose(x["bands"][:, 5:25].sum(axis=1), 0.25, atol=2e-6))
        self.assertTrue(np.allclose(x["bands"].sum(axis=1), 0.25 + 0.125**2, atol=2e-6))
        self.assertFalse(x["missing"].any())
        self.assertLess(x["peak"].max(), 0.63)

    def test_frequency_filters_and_transfer(self):
        b = np.full((8, 30), 1e-6)
        b[:, 19] = 1e-3
        z = shape.condense(b) / 100
        self.assertEqual(z.shape, (7, 8))
        for idx, (w, ofs) in enumerate([(30, 0), *shape.FILTERS]):
            included = 15 + ofs - w // 2 <= 19 < 15 + ofs + w // 2
            expected = iq.db(w * 1e-6 + (0.001 - 0.000001 if included else 0))
            self.assertAlmostEqual(z[idx, 0], expected, delta=0.00501)
        # A flat PSD has an exactly known in-band ratio, quantized to 0.01 dB.
        b[:] = 1e-6
        z = shape.condense(b) / 100
        groups = {
            k: (np.array([0, 2, 123, 150]), np.stack([z, z, z, z])) for k in iq.H5
        }
        rows = shape.evaluate(groups)
        self.assertEqual(len(rows), 24)
        for r in rows:
            self.assertLess(r["flat_mae"], 0.01)
            self.assertEqual(r["conditional_mae"], 0)
            self.assertEqual(r["transfer_mae"], 0)

    def test_temporal_averaging(self):
        z = np.tile([1, 9, 1, 1], (2, 250)).astype(float)
        q = iq.coarse(z, 2)
        np.testing.assert_allclose(q[0, :4], [5, 5, 1, 1])
        self.assertAlmostEqual(q.mean(), z.mean())
        m = iq.resolution(iq.db(z), 6, 2)
        self.assertAlmostEqual(m["disagreement"], 0.25)
        self.assertAlmostEqual(m["busy"], 0.5)
        self.assertAlmostEqual(m["high_to_low"], 0)

    def test_no_future_ages_or_synthetic_runs_between_captures(self):
        x = np.array([[1, 1, 0, 0, 0, 1, 1, 1], [1, 1, 1, 1, 1, 0, 1, 1]], dtype=bool)
        a = iq.age_key(x)
        self.assertTrue((a[:, :6] == iq.age_key(x[:, :6])).all())
        self.assertEqual(a[0, 0], 19)
        self.assertEqual(a[1, 0], 19)
        self.assertEqual(a[0, 2], 0)
        self.assertEqual(a[0, 4], 2)
        d = iq.durations(x)
        self.assertEqual(d[0]["n"], 2)
        self.assertEqual(d[1]["n"], 0)
        self.assertAlmostEqual(d[0]["mean_ms"], 0.2)

    def test_markov_wasserstein_matches_brute_force_recursion(self):
        x = np.array([[0, 0, 1, 0, 1, 1, 0, 0], [1, 0, 0, 0, 0, 1, 1, 1]], dtype=bool)
        p, q = iq.markov(x)
        a, b = iq.chain(x, 1)
        self.assertAlmostEqual(a, p)
        self.assertAlmostEqual(1 - b, q)
        res = iq.fraction_w1(x, x, 4)
        vals = np.zeros(5)
        for s in itertools.product([0, 1], repeat=4):
            w = (p if s[0] else q) / (p + q)
            for i, j in zip(s, s[1:]):
                w *= ((1 - p, p), (q, 1 - q))[i][j]
            vals[sum(s)] += w
        obs = np.bincount(x.reshape(-1, 4).sum(axis=1), minlength=5) / 4
        self.assertAlmostEqual(
            res["markov"], abs(vals.cumsum() - obs.cumsum()).sum() / 4
        )
        self.assertEqual(res["block"], 0)

    def test_test_partition_does_not_set_prior_or_age_bins(self):
        x = np.random.default_rng(8).integers(0, 2, size=(35, 1000)).astype(bool)
        levels = x[:20]
        y = x[20:]
        h = 10
        choice = iq.conditional(levels, h)
        straight = iq.direct(levels, h)
        for flag in range(2):
            keep = levels[:, :-h] == flag
            expect = (levels[:, h:][keep].sum() + 20 * iq.chain(levels, h)[flag]) / (
                keep.sum() + 20
            )
            self.assertAlmostEqual(straight[flag], expect)
        r = iq.forecast(levels, y, list(range(15)), h)
        expected = np.mean(
            (choice[iq.age_key(y)[:, :-h]] - y[:, h:].astype(float)) ** 2
        )
        self.assertAlmostEqual(expected, r["age"])
        self.assertEqual(r["n"], 15 * 990)
        self.assertIsNone(r["age_minus_markov_lo"])


if __name__ == "__main__":
    unittest.main()
