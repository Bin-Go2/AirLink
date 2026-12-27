"""All generated fixtures are synthetic. Their packet format is tested in a temporary folder."""

import shutil
import tempfile
import unittest
from pathlib import Path

import numpy as np
from test_wire import binary, pattern_data

from lab.paired import finalize_pair, lab_join, verified_rows
from rfmeasure.__main__ import build
from rfmeasure.calib import SCHEMA, fit_profile
from rfmeasure.common import export, read_csv, read_json, write_json
from rfmeasure.demo import make_demo
from rfmeasure.events import align, clock
from rfmeasure.reduce import process
from rfmeasure.segments import FIELDS, extract
from rfmeasure.wire import PPS, finalize

ROOT = Path(__file__).resolve().parents[1]
SYNC = "run_id,video_ms,rf_ms"
LABELS = "run_id,start_video_ms,end_video_ms,event,review"


def trace(target, mode="pps_capture"):
    x = pattern_data(10000, 10, False)
    x["v"] = 7500
    x["v"][10000:20000, 0] = 9400
    if mode == "pps_capture":
        x["flags"][(x["us"] % 1000000) < 20000] |= PPS
    target.mkdir()
    (target / "raw.rf8").write_bytes(binary(x))
    return finalize(target, "SIM", 10, 10000, mode)


class HardwareFormat(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.p = Path(self.dir.name)

    def tearDown(self):
        self.dir.cleanup()

    def test_voltage_ladder(self):
        from rfmeasure.commission import dc

        p = self.p
        raw = p / "dc"
        raw.mkdir()
        tap = np.arange(1, 9) * 3.3 / 9.0
        x = pattern_data(5000, 5, False)
        x["v"] = np.rint(tap[None, :] * 32768 / 5).astype(np.int16)
        (raw / "raw.rf8").write_bytes(binary(x, 200))
        finalize(raw, "SIM", 5, 5000, "capture")
        self.assertTrue(dc(raw, p / "pass.json", tap)["dc_wiring_check"])
        with self.assertRaises(ValueError):
            dc(raw, p / "fail.json", tap[::-1])
        self.assertEqual(
            read_json(p / "fail.json")["measurements"][0]["closest_meter_tap"], 8
        )

    def test_labels_from_segments(self):
        p = self.p
        trace(p / "SIM", "capture")
        rows = [
            ["SIM", "M24", "fit", "T01", "levels", 1000, 1200, 2440, "cw", -35, ""],
            ["SIM", "R58", "fit", "T01", "gates", 500, 515, "", "", "", "on"],
        ]
        export(p / "plan.csv", FIELDS, rows)
        extract(p, p / "plan.csv", p / "out")
        self.assertEqual(float(read_csv(p / "out/levels.csv")[0]["code"]), 9400)
        self.assertEqual(len(read_csv(p / "out/gates.csv")), 30)
        export(p / "overlap.csv", FIELDS, rows + rows)
        with self.assertRaises(ValueError):
            extract(p, p / "overlap.csv", p / "bad")
        rows[-1][2] = "check"
        export(p / "reuse.csv", FIELDS, rows)
        with self.assertRaises(ValueError):
            extract(p, p / "reuse.csv", p / "bad")

    def test_pps_and_both_bands(self):
        p = self.p
        meta = trace(p / "raw")
        centers = [2437.5, 5787.5]
        fmt = "pps_start_ms,center_mhz,main_dbfs,ref_dbfs,residual_dbfs,explained_fraction,rail_samples,status"
        for b, fc in zip(["24", "58"], centers):

            def rows(b=b, fc=fc):
                for n in range(2000, 9000):
                    if b == "58" and 5750 <= n < 5900:
                        yield [n, fc, "", "", "", "", 1, "rail_or_zero"]
                    else:
                        yield [n, fc, -32, -29, -35.01029995664, 0.5, 0, "ok"]

            export(p / (b + ".partial"), fmt, rows())
        res = finalize_pair(p, meta, centers, [1] * 4, 1.0)
        self.assertEqual(res["58"]["invalid_ms"], 150)
        export(p / "sync.csv", SYNC, [("SIM", v + 100, v) for v in meta["edges_ms"]])
        export(
            p / "events.csv",
            LABELS,
            [
                ("SIM", 1100, 1480, "freeze", "confirmed"),
                ("SIM", 6100, 6400, "artifact", "confirmed"),
                ("SIM", 7800, 7900, "unknown", "uncertain"),
            ],
        )
        report = p / "report"
        build(
            p / "raw",
            report,
            "field",
            4,
            sync=p / "sync.csv",
            events=p / "events.csv",
            video_ms=10200,
            marker_ms=6,
            onset_ms=8,
        )
        result = lab_join(p, report, p / "lab.csv", 1)
        self.assertEqual(
            [r[4] for r in result],
            [
                "outside_rx",
                "context",
                "uncertain",
                "outside_rx",
                "coverage_low",
                "uncertain",
            ],
        )
        self.assertAlmostEqual(result[1][5], 6000)
        self.assertAlmostEqual(result[1][10], -32)
        self.assertEqual(len(read_csv(p / "lab.csv")), 6)
        (p / "rx58.csv").write_bytes(b"INVALID\n")
        with self.assertRaises(ValueError):
            lab_join(p, report, p / "tamper.csv", 1)
        export(p / "jump.csv", fmt, [[2001, centers[0], -10, -15, -20, 0.9, 0, "ok"]])
        with self.assertRaises(ValueError):
            list(verified_rows(p / "jump.csv", 10, centers[0]))

    def test_raw_and_untouched_controls(self):
        p = self.p
        m = trace(p / "raw", "capture")
        export(p / "marks.csv", SYNC, [("SIM", v + 100, v) for v in m["edges_ms"]])
        export(p / "event.csv", LABELS, [("SIM", 5000, 5390, "freeze", "confirmed")])
        report = p / "report"
        info = build(
            p / "raw",
            report,
            "field",
            2,
            sync=p / "marks.csv",
            events=p / "event.csv",
            video_ms=10200,
            marker_ms=5,
            onset_ms=8,
        )
        self.assertEqual(info["quality"]["58"]["usable_fraction"], 0)
        for f in ("24", "58"):
            records = read_csv(report / f"band-{f}.csv")
            self.assertTrue(
                all(
                    not r["s_dbm"]
                    and not r["i_dbm"]
                    and not r["m_dbm"]
                    and not r["r_mv"]
                    for r in records
                )
            )
        x = read_csv(report / "matched-controls.csv")
        self.assertEqual(len(x), 6)
        self.assertEqual(x[0]["status"], "ok")
        self.assertEqual(x[1]["role"], "control_earlier")
        self.assertEqual(x[2]["role"], "control_later")
        self.assertLess(int(x[0]["end_ms"]), 4900 - 13)
        self.assertTrue(
            int(x[1]["end_ms"]) <= 4900 - 13 - 2000
            and int(x[2]["start_ms"]) >= 5290 + 13 + 2000
        )
        self.assertAlmostEqual(float(x[1]["delta_m_p50_mv"]), 0)
        with self.assertRaises(ValueError):
            process(p / "raw", channels=8, scene="field")


class Bench(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.p = make_demo(Path(cls.tmp.name) / "d")
        cls.bench = cls.p / "mock-bench-cal"
        cls.meta = read_json(cls.p / "raw/session.json")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_demo_support_and_bounds(self):
        p = self.p
        args = (p / "raw", p / "mock.json", 8, "simulation", "MOCK8")
        qc, t, z = process(*args)
        self.assertEqual(qc["invalid_adc_ms"], 1)
        truths = read_csv(p / "truth.csv")
        for key, b in z.items():
            self.assertFalse(qc["quiet_check"][key]["withheld"])
            self.assertTrue(0.3 < qc["quality"][key]["usable_fraction"] < 0.6)
            ix = b["status"] == "conditional"
            self.assertTrue(((b["a_gate"][ix] == 1) & (b["r_gate"][ix] == 0)).all())
            self.assertEqual(b["status"][5400], "bad_adc")
            self.assertTrue(np.isnan(b["s_dbm"][~ix]).all())
            for tag in ("s", "i"):
                truth = np.array(
                    [
                        float(r[tag + "_dbm"] or "nan")
                        for r in truths
                        if r["band"] == key
                    ]
                )
                known = truth[ix]
                self.assertTrue(
                    np.all(
                        (known >= b[tag + "_lo_dbm"][ix])
                        & (known <= b[tag + "_hi_dbm"][ix])
                    )
                )
            self.assertTrue(np.isnan(b["quiet_d_dbm"][ix]).all())
        for scene, rig in [
            ("field", "MOCK8"),
            ("bench", "MOCK8"),
            ("simulation", "WRONG"),
        ]:
            with self.assertRaises(ValueError):
                process(p / "raw", p / "mock.json", 8, scene, rig)

    def test_drift(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = make_demo(Path(tmp) / "drift", 5000, True)
            q, t, z = process(p / "raw", p / "mock.json", 8, "simulation", "MOCK8")
            self.assertTrue(
                all(
                    q["quiet_check"][k]["withheld"] and np.isnan(b["i_dbm"]).all()
                    for k, b in z.items()
                )
            )

    def test_timing_and_censoring(self):
        p = self.p
        c = clock(self.meta, p / "sync.csv", None, 12380, 6, 9)
        ev = align(self.meta, p / "events.csv", c, (100, 250))
        self.assertEqual(sum(r["status"] == "aligned" for r in ev), 5)
        self.assertEqual(ev[0]["status"], "left_censored")
        self.assertEqual(ev[-1]["status"], "outside_sync")
        self.assertAlmostEqual(ev[1]["rf_start_ms"], 3104)
        self.assertTrue(ev[1]["possible_input_lo_ms"] < 3104 - 250)
        self.assertEqual(ev[5]["possible_input_lo_ms"], "")
        with self.assertRaises(ValueError):
            clock(self.meta, p / "sync.csv", None, 19800, 6, 9)
        with self.assertRaises(ValueError):
            clock(self.meta, p / "sync.csv", None, 12380, 56, 9)
        with self.assertRaises(ValueError):
            clock({**self.meta, "run": "WRONG"}, p / "sync.csv", None, 12380, 6, 9)
        with tempfile.TemporaryDirectory() as tmp:
            x = Path(tmp)
            export(
                x / "s.csv",
                SYNC,
                [("SIM_A3S", 0.98 * v, v) for v in self.meta["edges_ms"]],
            )
            with self.assertRaises(ValueError):
                clock(self.meta, x / "s.csv", None, 11350, 6, 9)
            export(
                x / "e.csv",
                LABELS,
                [
                    ("SIM_A3S", 4800, 5150, "freeze", "confirmed"),
                    ("SIM_A3S", 4790, 4900, "unknown", "uncertain"),
                ],
            )
            self.assertEqual(align(self.meta, x / "e.csv", c)[1]["status"], "masked")
            export(
                x / "bad.csv", LABELS, [("SIM_A3S", 4800, 5049, "freeze", "confirmed")]
            )
            with self.assertRaises(ValueError):
                align(self.meta, x / "bad.csv", c)

    def test_partial_calibration(self):
        p = self.p
        for nb in (2, 4, 6):
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                path = root / "q"
                path.mkdir()
                cfg = read_json(self.bench / "protocol.json")
                cfg.update(
                    channels=nb, separation=False, gating=nb >= 4, quiet_noise=nb == 6
                )
                write_json(path / "protocol.json", cfg)
                for key, roles in [
                    ("levels", "M"),
                    ("gates", "RA" if nb == 6 else "R"),
                    ("noise", "M"),
                ]:
                    rr = read_csv(self.bench / (key + ".csv"))
                    export(
                        path / (key + ".csv"),
                        SCHEMA[key],
                        [list(r.values()) for r in rr if r["port"][0] in roles],
                    )
                fit_profile(path, root / "profile.json")
                q, t, z = process(
                    p / "raw", root / "profile.json", nb, "simulation", "MOCK8"
                )
                a = z["24"]
                self.assertTrue(np.isnan(a["s_dbm"]).all())
                self.assertEqual(np.isfinite(a["quiet_i_hi_dbm"]).any(), nb == 6)
                self.assertEqual((a["status"] == "own").any(), nb >= 4)

    def test_foreign_truth_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "a"
            shutil.copytree(self.bench, path)
            cfg = read_json(path / "protocol.json")
            (path / "protocol.json").unlink()
            cfg.update(kind="bench")
            write_json(path / "protocol.json", cfg)
            with self.assertRaises(ValueError):
                fit_profile(path, root / "bad.json")
            with self.assertRaises(ValueError):
                extract(self.p, self.p / "events.csv", root / "fail")
