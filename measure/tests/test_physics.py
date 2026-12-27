import unittest

import numpy as np

from analysis.stress import experiment, ratio_comparison
from rfmeasure.physics import db, mw, solve, thermal_dbm, y_factor

try:
    from scipy.optimize import linprog
except ImportError:
    linprog = None


def coeff():
    return {
        "a_db": [-16, -14],
        "b_db": [-1, 1],
        "u_m_db": 0.5,
        "u_y_db": 0.5,
        "noise_m_dbm": -95,
        "noise_y_dbm": -95,
        "u_noise_m_db": 2,
        "u_noise_y_db": 2,
    }


def ycase():
    t0 = 290
    f = 10**0.6
    te = t0 * (f - 1)
    enr = 15.0
    th = t0 * (1 + 10 ** (enr / 10))
    cold = -59
    d = dict(
        enr_db=enr,
        hot_dbm=cold + float(db((th + te) / (t0 + te))),
        cold_dbm=cold,
        cold_k=290,
        enbw_hz=20e6,
        antenna_k=290,
    )
    return {**d, **{"u_" + k: 0 for k in d}}


class Physical(unittest.TestCase):
    def test_thermal_and_y(self):
        self.assertAlmostEqual(thermal_dbm(20e6), -100.9649, places=3)
        c = ycase()
        v = y_factor(c)
        np.testing.assert_allclose(v["nf_db"], [6] * 3)
        self.assertAlmostEqual(v["n_dbm"][0], -94.9649, places=3)
        c.update(
            u_hot_dbm=0.05,
            u_cold_dbm=0.05,
            u_enr_db=0.1,
            u_enbw_hz=1e5,
            u_cold_k=3,
            u_antenna_k=20,
        )
        r = y_factor(c)
        for k in r:
            self.assertLess(r[k][0], r[k][1])
            self.assertLess(r[k][1], r[k][2])

    def test_nonphysical(self):
        c = ycase()
        c["hot_dbm"] = c["cold_dbm"]
        with self.assertRaises(ValueError):
            y_factor(c)
        c["hot_dbm"] += 20
        with self.assertRaises(ValueError):
            y_factor(c)
        h = coeff()
        h["b_db"] = [-10, 1]
        with self.assertRaises(ValueError):
            solve(-58, -55, h)

    def test_known_answer_and_rank(self):
        d, x, o = experiment()
        j = d == 6
        self.assertTrue(o["ok"][j])
        np.testing.assert_allclose(o["s_dbm"][j], -38, atol=1e-8)
        np.testing.assert_allclose(o["i_dbm"][j], -44, atol=1e-8)
        self.assertEqual(o["status"][d == 20][0], "one_sided")
        self.assertEqual(o["i_mw_lo"][d == 20][0], 0)
        self.assertTrue(np.isnan(o["i_dbm"][d == 20][0]))
        self.assertTrue(
            np.all(o["s_mw_lo"] <= mw(-38)) and np.all(o["s_mw_hi"] >= mw(-38))
        )
        self.assertTrue(np.all(o["i_mw_lo"] <= mw(x)) and np.all(o["i_mw_hi"] >= mw(x)))

    def test_incompatible_negative_and_nan(self):
        answer = solve([-70, -140, np.nan], [-20, -135, -80], coeff())
        self.assertEqual(
            list(answer["status"]), ["incompatible", "incompatible", "not_measured"]
        )
        self.assertTrue(np.isnan(answer["i_dbm"]).all())

    def test_real_support_vs_bounding_box(self):
        from rfmeasure.calib import coverage_hull, within_hull

        h = coverage_hull([-46, -36, -36], [-40, -40, -30])
        self.assertEqual(
            within_hull(
                np.array([-38, -44, -36]), np.array([-36, -32, -40]), h
            ).tolist(),
            [True, False, True],
        )
        with self.assertRaises(ValueError):
            coverage_hull([-46, -36, -26], [-44, -34, -24])

    def test_multiple_sources_identical_readings(self):
        # The same X and Y can result from a different background response.
        total = 0.001
        aux = 0.00025
        a = mw(-15)
        solutions = []
        for b in (1.0, 0.5):
            i = (aux - a * total) / (b - a)
            s = total - i
            self.assertAlmostEqual(a * s + b * i, aux)
            solutions.append(float(db(i)))
        self.assertGreater(abs(solutions[0] - solutions[1]), 3.0)

    def test_no_hidden_guarantee(self):
        d, x, z = experiment(da=6)
        errs = np.abs(z["i_dbm"] - x)
        self.assertTrue(np.any((errs > 10) & z["ok"]))

    def test_envelope_random(self):
        rng = np.random.default_rng(791)

        def u(a, b):
            return rng.uniform(a, b, 10000)

        s = mw(u(-109, -27))
        i = mw(u(-118, -20))
        a = mw(u(-16, -14))
        b = mw(u(-1, 1))
        nm = mw(u(-97, -93))
        ny = mw(u(-97, -93))
        mx = db(s + i + nm) + u(-0.5, 0.5)
        ay = db(s * a + i * b + ny) + u(-0.5, 0.5)
        z = solve(mx, ay, coeff())
        self.assertTrue(z["feasible"].all())
        for name, t in [("s", s), ("i", i)]:
            self.assertTrue(
                np.all(z[name + "_mw_lo"] <= t * (1 + 1e-6))
                and np.all(z[name + "_mw_hi"] >= t * (1 - 1e-6))
            )

    @unittest.skipUnless(linprog, "install SciPy for second implementation")
    def test_linear_program(self):
        rng = np.random.default_rng(231)
        x = rng.uniform(-99, -28, 80)
        y = x + rng.uniform(-21, 6, len(x))
        o = solve(x, y, coeff())
        for j, (u, v) in enumerate(zip(x, y)):
            # Scale both linear powers by the first observed reading before LP.
            aa = [[-1, -1], [1, 1], [-mw(-14), -mw(1)], [mw(-16), mw(-1)]]
            bb = [
                mw(-93 - u) - mw(-0.5),
                mw(0.5) - mw(-97 - u),
                mw(-93 - u) - mw(v - u - 0.5),
                mw(v - u + 0.5) - mw(-97 - u),
            ]
            for c, key, sgn in [
                ([1, 0], "s_mw_lo", 1),
                ([-1, 0], "s_mw_hi", -1),
                ([0, 1], "i_mw_lo", 1),
                ([0, -1], "i_mw_hi", -1),
            ]:
                r = linprog(c, A_ub=aa, b_ub=bb, bounds=(0, None), method="highs")
                self.assertEqual(r.success, o["feasible"][j])
                if r.success:
                    self.assertAlmostEqual(r.fun * sgn, o[key][j] / mw(u), places=6)

    def test_nist_partition(self):
        rr = [r for r in ratio_comparison() if r[2] == "full" and r[1] == 1]
        self.assertEqual(len(rr), 2)
        self.assertEqual(rr[0][6], 5400)
        self.assertAlmostEqual(rr[0][10], 0.290926, places=5)
        self.assertAlmostEqual(rr[1][10], 0.105556, places=5)
