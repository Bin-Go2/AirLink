import csv
import sys
import tempfile
import unittest
import json
from pathlib import Path
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import o4_plan as plan
import o4_agreement as check


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def project(events, reviewed=True):
    return dict(
        format="AirLink-Review-1",
        info=dict(run_id="A01", duration_ms="4000"),
        reviewed=reviewed,
        media_identity="123-abc",
        events=[dict(a=a, b=b, k=k, review="confirmed") for a, b, k in events],
    )


class Audit(unittest.TestCase):
    def test_agreement_and_mask(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            x = root / "A.json"
            y = root / "B.json"
            x.write_text(
                json.dumps(
                    project(
                        [
                            (100, 500, "freeze"),
                            (1400, 1700, "freeze"),
                            (2000, 2150, "artifact"),
                            (2650, 3000, "unknown"),
                        ]
                    )
                )
            )
            y.write_text(
                json.dumps(
                    project(
                        [
                            (200, 600, "freeze"),
                            (2000, 2140, "artifact"),
                            (2750, 3150, "freeze"),
                        ]
                    )
                )
            )
            a = check.process(x, y, root / "report", 100)
            self.assertEqual(a[0]["matched"], 1)
            self.assertAlmostEqual(a[0]["onset_F1"], 2 / 3)
            self.assertAlmostEqual(a[0]["common_visible_ms"], 3650)
            self.assertAlmostEqual(a[0]["time_iou"], 300 / 950)
            self.assertAlmostEqual(a[1]["onset_F1"], 1)
            self.assertAlmostEqual(a[1]["time_iou"], 140 / 150)
            self.assertIsNone(a[2]["onset_F1"])
            self.assertIsNone(a[2]["time_kappa"])
            self.assertGreater(len(read(root / "report/adjudication.csv")), 3)
            y.write_text(json.dumps(project([], False)))
            with self.assertRaises(ValueError):
                check.load(y)
            y.write_text(json.dumps({**project([]), "media_identity": "123-xyz"}))
            with self.assertRaises(ValueError):
                check.process(x, y, root / "bad", 100)

    def test_plan_balance(self):
        with tempfile.TemporaryDirectory() as d:
            for j, v in enumerate(("Air3", "Air3S")):
                for phase, n in [("study", 180), ("pilot", 12)]:
                    out = Path(d) / (phase + str(j))
                    r = plan.write(out, v, "fixed", phase, 404)
                    self.assertEqual(r["total_runs"], n)
                    rows = read(out / "schedule.csv")
                    self.assertEqual(len(set(x["run_id"] for x in rows)), n)
                    for k in (
                        ("train", "cal", "test") if phase == "study" else ("pilot",)
                    ):
                        sel = [x for x in rows if x["split"] == k]
                        self.assertEqual(
                            len(sel) // 6, len(set(x["block_id"] for x in sel))
                        )
                        self.assertEqual(
                            len(
                                set(
                                    Counter(
                                        (x["position"], x["planned_GHz"]) for x in sel
                                    ).values()
                                )
                            ),
                            1,
                        )
                    with self.assertRaises(ValueError):
                        plan.write(out, v, "fixed", phase, 404)


if __name__ == "__main__":
    unittest.main()
