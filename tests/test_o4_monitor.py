import csv
import json
import tempfile
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_monitor as monitor
from o4_monitor import convert, bound_overlap, mw, db
from o4_join import join

ROOT = Path(__file__).resolve().parents[1]

BASE = ROOT / "examples/o4/synthetic-monitor.csv"


def read(p):
    with p.open(encoding="utf-8-sig") as h:
        return list(csv.DictReader(h))


class Monitor(unittest.TestCase):
    def test_spectral_energy_and_trace(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "run"
            s = convert(BASE, out, "SIM", 1, 0.5, 1, 1, 0.6, [0, 100])
            self.assertAlmostEqual(s["busy_fraction"], 0.2)
            self.assertAlmostEqual(s["measured_busy_given_rx"], 1 / 3)
            self.assertEqual(s["trace_exported"], True)
            self.assertAlmostEqual(s["possible_overlap"][1], 1 / 3)
            self.assertEqual(s["possible_overlap"][0], 0)
            self.assertAlmostEqual(bound_overlap(0.8, 0.5)[0], 0.6)
            rf = read(out / "rf.csv")
            self.assertAlmostEqual(
                float(rf[0]["i_plus_n_dbm"]),
                db(mw(-95) + 1e7 * (mw(-136) + mw(-167))),
                6,
            )
            tones = read(out / "spectrum.csv")
            self.assertEqual(len(tones), 404)
            self.assertEqual(len(read(out / "disturbance.csv")), 101)
            for i, r in enumerate(rf):
                p = sum(
                    mw(float(x["psd_dbm_hz"])) * float(x["bin_width_mhz"]) * 1e6
                    for x in tones[i * 4 : i * 4 + 4]
                )
                self.assertAlmostEqual(db(p), float(r["i_plus_n_dbm"]), 6)

    def test_background_only(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            x = read(BASE)[:4]
            for row in x:
                row["signal_dbm"] = ""
            with (root / "bg.csv").open("w", newline="") as f:
                w = csv.DictWriter(f, fieldnames=list(x[0]))
                w.writeheader()
                w.writerows(x)
            r = convert(
                root / "bg.csv", root / "out", "BG", 1, 0.5, 1, 1, background_only=True
            )
            self.assertTrue(r["background_only"])
            self.assertEqual(read(root / "out/rf.csv")[0]["signal_dbm"], "")
            with self.assertRaises(ValueError):
                convert(BASE, root / "out2", "BG", 1, 0.5, 1, 1, background_only=True)

    def test_duplicate_or_gapped_psd(self):
        x = read(BASE)[:4]
        for z in [x[:3], x + x[:1], x[1:], x[1:] + x[:1]]:
            with self.assertRaises(ValueError):
                monitor.energy(z, 1, 1, 1, 1)

    def test_floor_subtraction_before_clipping(self):
        x = read(BASE)[:4]
        for j, t in enumerate(x):
            t["background_dbm_hz"] = str(db(mw(-168) * (0.7 if j % 2 else 1.3)))
        e = monitor.energy(x, 0, 0, 0, 0)
        self.assertAlmostEqual(e["d"], -95, 6)
        self.assertAlmostEqual(e["d_error"], 0, 6)
        e = monitor.energy(x, 1, 0.5, 1, 1)
        self.assertFalse(e["ilo"])
        self.assertGreater(e["ihi"], 0)
        for r in x:
            r["background_dbm_hz"] = "-178"
        with self.assertRaises(ArithmeticError):
            monitor.energy(x, 1, 0.5, 1, 1)

    def test_clip_and_join(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            src = root / "clip.csv"
            t = BASE.read_text().replace(",ok", ",mixed", 4)
            src.write_text(t)
            out = root / "r1"
            s = convert(src, out, "SIM", 1, 0.5, 1, 1, clip=[0, 100])
            self.assertFalse(s["trace_exported"])
            self.assertFalse((out / "spectrum.csv").exists())
            self.assertEqual(read(out / "rf.csv")[0]["status"], "mixed")
            (out / "runs.csv").write_text("run_id,d_error_db,n_error_db\nSIM,1,1\n")
            (out / "events.csv").write_text("run_id,event\n")
            (out / "sync.csv").write_text(
                "run_id,video_ms,rf_ms\nSIM,0,0\nSIM,50,50\nSIM,100,100\n"
            )
            with self.assertRaises(ValueError):
                join([out], root / "joined")
            (out / "runs.csv").write_text("run_id,d_error_db,n_error_db\nSIM,3,1\n")
            with self.assertRaises(ValueError):
                join([out, out], root / "joined")
            result = join([out], root / "joined")
            self.assertEqual(result["events"], 0)
            self.assertEqual(result["rf"], 100)
            self.assertEqual(read(root / "joined" / "rf.csv"), read(out / "rf.csv"))
            self.assertIsNotNone(json.loads((out / "monitor_audit.json").read_text()))


if __name__ == "__main__":
    unittest.main()
