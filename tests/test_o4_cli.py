"""Blind review integration test. All files are synthetic."""

from pathlib import Path
import unittest
import csv
import json
import tempfile
import subprocess
from collections import Counter

BASE = Path(__file__).resolve().parents[1]


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def execute(*argv, works=True):
    p = subprocess.run(
        ["node", str(BASE / "dist/o4.mjs"), *map(str, argv)],
        capture_output=True,
        text=True,
    )
    if (p.returncode == 0) != works:
        raise AssertionError(f"{argv}\n{p.stdout}\n{p.stderr}")
    return p.stdout if works else p.stderr


def partition(source, dev, test, review):
    for folder in (dev, test, review):
        folder.mkdir()
    flags = {z["run_id"]: z["split"] == "test" for z in read(source / "runs.csv")}
    for name in ["runs.csv", "sync.csv", "events.csv", "rf.csv"]:
        with (
            (source / name).open(encoding="utf-8-sig", newline="") as f,
            (dev / name).open("w", newline="") as g,
            (review / name).open("w", newline="") as h,
        ):
            all_rows = csv.reader(f)
            header = next(all_rows)
            a, b = csv.writer(g), csv.writer(h)
            a.writerow(header)
            b.writerow(header)
            for row in all_rows:
                (b if flags[row[0]] else a).writerow(row)
        if name == "events.csv":
            continue
        if name != "runs.csv":
            (test / name).write_bytes((review / name).read_bytes())
            continue
        with (
            (review / name).open(newline="") as f,
            (test / name).open("w", newline="") as g,
        ):
            table = csv.reader(f)
            header = next(table)
            writer = csv.writer(g)
            writer.writerow(header)
            for row in table:
                row[header.index("reviewed")] = "0"
                writer.writerow(row)


class Blind(unittest.TestCase):
    def test_locked_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mixed, dev, test, review, res, hold, final, ref, init = [
                root / q
                for q in "mixed dev test review fit sealed final ref init".split()
            ]
            execute("init", init)
            self.assertEqual(len(list(init.glob("*.csv"))), 4)
            execute("demo", mixed)
            partition(mixed, dev, test, review)
            self.assertFalse((test / "events.csv").exists())
            execute("fit", dev, res, 6)
            digest = execute("blind", test, res / "report.json", hold)
            self.assertIn("SHA-256", digest)
            commit = json.loads((hold / "commit.json").read_text())
            self.assertEqual(len(commit["rf_sha256"]), 64)
            scores = read(hold / "predictions.csv")
            self.assertTrue(all(x["split"] == "test" for x in scores))
            self.assertTrue(all(not x["video_down_p"] for x in scores))
            self.assertIn(
                "封存校验失败",
                self.tamper(hold / "predictions.csv", review, hold, final),
            )
            self.assertIn(
                "封存校验失败", self.tamper(review / "rf.csv", review, hold, final)
            )
            self.assertIn(
                "封存校验失败", self.tamper(review / "sync.csv", review, hold, final)
            )
            self.assertFalse(final.exists())
            execute("reveal", review, hold, final)
            self.assertEqual(
                (hold / "commit.json").read_bytes(),
                (final / "verified-commit.json").read_bytes(),
            )
            execute("fit", mixed, ref, 6)
            self.assertEqual(
                (res / "model.json").read_bytes(), (ref / "model.json").read_bytes()
            )
            self.assertEqual(
                (final / "model.json").read_bytes(), (ref / "model.json").read_bytes()
            )
            self.assertEqual(
                (final / "metrics.csv").read_bytes(), (ref / "metrics.csv").read_bytes()
            )
            self.assertEqual(
                (final / "events-test.csv").read_bytes(),
                (ref / "events-test.csv").read_bytes(),
            )
            self.assertIn(
                "开发报告",
                execute("blind", test, ref / "report.json", root / "bad", works=False),
            )
            self.assertEqual(
                (final / "scores.csv").read_bytes(),
                (hold / "predictions.csv").read_bytes(),
            )
            replay = [r for r in read(ref / "scores.csv") if r["split"] == "test"]
            shared = {(x["run_id"], x["decision_rf_ms"]): x for x in scores}
            self.assertEqual(len(shared) - len(replay), 80)
            for x in replay:
                self.assertEqual(x, shared[x["run_id"], x["decision_rf_ms"]])
            events = read(final / "events-test.csv")
            report = json.loads((final / "report.json").read_text())
            self.assertTrue(report["locked"])
            for z in report["results"]:
                selected = [r for r in events if r["target"] == z["kind"]]
                counts = Counter(x["outcome"] for x in selected)
                self.assertEqual(
                    sum(r["record"] == "event" for r in selected),
                    z["sizes"]["test"]["events"],
                )
                if z["models"] and (a := z["models"][-1]["alarms"]):
                    self.assertEqual(counts["hit"], a["hit"])
                    self.assertEqual(counts["false_alarm"], a["falseCount"])
                    self.assertEqual(counts["ignored"], a["ignored"])
                print("synthetic only:", z["kind"], counts)
            print(
                "matched blind predictions",
                len(replay),
                "extra forecasts beyond labelled horizon",
                len(scores) - len(replay),
            )

    @staticmethod
    def tamper(path, review, hold, dest):
        old = path.read_bytes()
        try:
            path.write_bytes(old + b"\n")
            return execute("reveal", review, hold, dest, works=False)
        finally:
            path.write_bytes(old)


if __name__ == "__main__":
    unittest.main()
