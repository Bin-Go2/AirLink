"""Test an actual two-batch reveal against the same undivided synthetic data."""

import csv
import json
from pathlib import Path
import sys
import tempfile
import unittest
import shutil

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
from test_o4_cli import partition, execute, read
from o4_pool import register, combine
from o4_plan import schedule


def slice_rows(folder, part, keep):
    part.mkdir(parents=True)
    for p in folder.glob("*.csv"):
        with (
            p.open(encoding="utf-8-sig", newline="") as f,
            (part / p.name).open("w", encoding="utf-8", newline="") as g,
        ):
            source = csv.reader(f)
            w = csv.writer(g)
            w.writerow(next(source))
            w.writerows(row for row in source if row[0] in keep)


class Pooled(unittest.TestCase):
    def test_extension(self):
        def make(a, b):
            return schedule("Air3S", "fixed", "test", 404, a, b)

        a, b = make(12, 1), make(12, 13)
        self.assertEqual(len({r["run_id"] for r in a + b}), 144)
        self.assertEqual(len(set(r["block_id"] for r in a + b)), 24)
        self.assertTrue(all(r["split"] == "test" for r in a + b))
        self.assertEqual(sum(r["planned_GHz"] == "2.4" for r in a + b), 72)
        self.assertEqual(len(make(80, 1)), 480)
        for v in (0, -1, 81):
            self.assertRaises(ValueError, make, v, 1)

    def test_observation(self):
        for aircraft in ["Air3", "Air3S"]:
            template = schedule(aircraft, "auto", "observation", 404)
            self.assertEqual(len(template), 12)
            self.assertEqual(len({r["block_id"] for r in template}), 12)
            self.assertEqual(sum(r["planned_seconds"] for r in template), 2160)
            self.assertTrue(
                all(
                    r["planned_GHz"] == "auto"
                    and not r["actual_GHz"]
                    and r["split"] == "test"
                    for r in template
                )
            )
            fixed = schedule(aircraft, "fixed", "observation", 404)
            self.assertTrue(
                all(
                    r["planned_GHz"] == "unassigned" and not r["actual_GHz"]
                    for r in fixed
                )
            )
            self.assertRaises(
                ValueError, schedule, aircraft, "fixed", "observation", 404, 402
            )

    def test_two_batches(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            execute("demo", t / "demo")
            partition(t / "demo", t / "dev", t / "test", t / "review")
            execute("fit", t / "dev", t / "trained")
            execute("fit", t / "demo", t / "ref")
            ids = [x["run_id"] for x in read(t / "test/runs.csv")]
            names = ["B01", "B02"]
            for j, name in enumerate(names):
                keep = set(ids[j * 4 : (j + 1) * 4])
                for phase in ("test", "review"):
                    slice_rows(t / phase, t / "portions" / phase / name, keep)
                execute(
                    "blind",
                    t / "portions/test" / name,
                    t / "trained/report.json",
                    t / "sealed" / name,
                )
            register(t / "manifest.json", [t / "sealed" / n for n in names])
            for name in names:
                execute(
                    "reveal",
                    t / "portions/review" / name,
                    t / "sealed" / name,
                    t / "revealed" / name,
                )
            results = combine(t / "manifest.json", t / "revealed", t / "all")
            self.assertEqual(results["groups"], 8)
            self.assertEqual(results["runs"], 8)
            full = json.loads((t / "ref/report.json").read_text())
            for e in full["results"]:
                row = next(
                    s
                    for s in results["metrics"]
                    if s["kind"] == e["kind"] and s["band"] == "all"
                )
                for name, k in [
                    ("n", "n"),
                    ("visible", "visible"),
                    ("events", "events"),
                    ("coverage", "coverage"),
                ]:
                    self.assertAlmostEqual(row[name], e["sizes"]["test"][k])
                for variant in e["models"]:
                    self.assertAlmostEqual(
                        variant["summary"]["brier"], row[variant["variant"] + "_brier"]
                    )
                if not e["models"]:
                    self.assertIsNone(row["burst_brier"])
                    self.assertIsNone(row["hit"])
                    continue
                trial = e["models"][-1]["alarms"]
                if trial is not None:
                    for a, b in [
                        ("recall_all", "overallRecall"),
                        ("useful_recall", "usefulRecall"),
                        ("false_per_hour", "fph"),
                        ("hit", "hit"),
                    ]:
                        self.assertAlmostEqual(row[a], trial[b])
                for band in e["byBand"]:
                    v = next(
                        d
                        for d in results["metrics"]
                        if d["kind"] == e["kind"] and d["band"] == band["band"]
                    )
                    self.assertEqual(v["visible"], band["sizes"]["visible"])
                    self.assertAlmostEqual(v["burst_brier"], band["summary"]["brier"])
                    self.assertAlmostEqual(
                        v["burst_minus_average"], band["burstVsMean"]["deltaBrier"]
                    )
            # No duplicate commits, unregistered or modified review results.
            with self.assertRaises(ValueError):
                register(t / "dup.json", [t / "sealed/B01", t / "sealed/B01"])
            (t / "revealed/B02").rename(t / "backup")
            with self.assertRaisesRegex(ValueError, "Missing"):
                combine(t / "manifest.json", t / "revealed", t / "missing")
            shutil.copytree(t / "revealed/B01", t / "revealed/B02")
            with self.assertRaisesRegex(ValueError, "Commitment"):
                combine(t / "manifest.json", t / "revealed", t / "bad")
            p = t / "revealed/B01/pool-rows.json"
            p.write_text(p.read_text() + " ")
            with self.assertRaisesRegex(ValueError, "digest"):
                combine(t / "manifest.json", t / "revealed", t / "wrong")


if __name__ == "__main__":
    unittest.main()
