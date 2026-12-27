"""Exercise the O4 CLI on synthetic schedules; no device or propagation inference.

python3 tools/o4_scale.py --full --out PATH.json
Uses temporary disk (about 2 GB) and the prebuilt Node CLI. No network.
A full run writes 32.4 million 1 ms rows. The default is a quick dry run.
"""

import argparse
import csv
from hashlib import sha256
import json
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile
import time
from o4_pool import register, combine

try:
    import resource
except ImportError:
    resource = None

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "dist/o4.mjs"
KINDS = ("freeze", "artifact", "video_down", "rc_lost")


def read(path):
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def call(*args):
    start = time.monotonic()
    p = subprocess.run(
        ["node", str(CLI), *args], capture_output=True, text=True, encoding="utf-8"
    )
    if p.returncode:
        raise RuntimeError(p.stderr)
    return round(time.monotonic() - start, 2)


def make(dst, rows, step):
    call("init", dst)
    with (
        (dst / "runs.csv").open("a") as runs,
        (dst / "events.csv").open("a") as events,
        (dst / "sync.csv").open("a") as sync,
        (dst / "rf.csv").open("a", buffering=1048576) as rf,
    ):
        for j, r in enumerate(rows):
            i = "SIM" + r["run_id"]
            day = int(r["block_id"][-2:])
            part = r["split"]
            f = "2437.5" if r["planned_GHz"] == "2.4" else "5787.5"
            runs.write(
                f"{i},SIM{r['block_id']},{part},SIM_SITE{day},2025-11-{day:02d},Air3S,sim,sim,sim,SIM,scale,synthetic,fixed,30,180000,1,1,1,0.5,8,off\n"
            )
            for v in [0, 45000, 90000, 135000, 180000]:
                sync.write(f"{i},{v},{v}\n")
            for k, kind in enumerate(KINDS):
                t = 30000 + 40000 * k + 10 * (j % 7)
                events.write(f"{i},{t},{t + 500},{kind},confirmed\n")
            # Repeated deterministic values are for testing CPU/memory only.
            for a in range(0, 180000, 5000):
                s = -70 - ((j + a // 5000) % 5)
                rf.write(
                    "".join(
                        f"{i},{b},{b + step},{f},20,{s},{-81 if (j + b // 200) % 7 == 0 else -92},-95,ok\n"
                        for b in range(a, a + 5000, step)
                    )
                )
    return (dst / "rf.csv").stat().st_size


def run(tmp, full):
    step = 1 if full else 20
    sched = read(ROOT / "examples/o4/study-S/schedule.csv")
    dev = [r for r in sched if r["split"] in ("train", "cal")]
    held = [r for r in sched if r["split"] == "test"]
    assert len(dev) == 108 and len(held) == 72
    if not full:
        dev = dev[:7] + dev[-7:]
        held = held[:2]
    nr = len(dev) + len(held)
    d = tmp / "dev"
    t = tmp / "test"
    trained = tmp / "trained"
    sealed = tmp / "sealed" / "B01"
    results = tmp / "revealed" / "B01"
    start = time.monotonic()
    size = make(d, dev, step) + make(t, held, step)
    timing = dict(generate=round(time.monotonic() - start, 2))
    print("Generated RF bytes:", size, flush=True)
    timing["fit"] = call("fit", d, trained)
    print("Trained", timing, flush=True)
    # Make labels unavailable for the blind process.
    truth = t / "events.csv"
    truth.rename(tmp / "labels.csv")
    run_data = (t / "runs.csv").read_bytes()
    trial = run_data.replace(b"180000,1,1,1,0.5,8,off", b"180000,0,1,1,0.5,8,off")
    assert trial != run_data
    (t / "runs.csv").write_bytes(trial)
    timing["blind"] = call("blind", t, trained / "report.json", sealed)
    print("Sealed", timing, flush=True)
    register(tmp / "roster.json", [sealed])
    (tmp / "labels.csv").rename(truth)
    (t / "runs.csv").write_bytes(run_data)
    timing["reveal"] = call("reveal", t, sealed, results)
    assert (sealed / "commit.json").read_bytes() == (
        results / "verified-commit.json"
    ).read_bytes()
    a, b = [
        json.loads((p / "report.json").read_text(encoding="utf-8"))
        for p in [trained, results]
    ]
    assert b["locked"] and b["monitor"] == "synthetic"
    assert not a["locked"] and a["model"] == b["model"]
    if full:
        assert set(b["model"]["targets"]) == set(KINDS)
        assert (sealed / "predictions.csv").read_bytes() == (
            results / "scores.csv"
        ).read_bytes()
    aggregate = combine(tmp / "roster.json", results.parent, tmp / "combined")
    assert aggregate["runs"] == len(held)
    for r in b["results"]:
        d = next(
            row
            for row in aggregate["metrics"]
            if row["kind"] == r["kind"] and row["band"] == "all"
        )
        assert (
            d["n"] == r["sizes"]["test"]["n"]
            and d["visible"] == r["sizes"]["test"]["visible"]
        )
        assert abs(d["burst_brier"] - r["models"][-1]["summary"]["brier"]) < 1e-10
    assert len(a["runs"] + b["runs"]) == nr
    for r in a["runs"] + b["runs"]:
        assert (
            r["audit"]["validRows"] == 180000 // step
            and r["audit"]["validMs"] == 180000
        )
        assert all(r["events"][k] == 1 for k in KINDS)
    return dict(
        scope="Synthetic stress and integrity test only. Not DJI performance.",
        cli_sha256=sha256(CLI.read_bytes()).hexdigest(),
        node=subprocess.check_output(["node", "-v"], text=True).strip(),
        system=platform.system(),
        full=full,
        runs=nr,
        pool_consistency=True,
        modelled_targets=len(b["model"]["targets"]),
        step_ms=step,
        rf_rows=nr * (180000 // step),
        rf_bytes=size,
        dev_runs=len(dev),
        test_runs=len(held),
        development_features=sum(r["features"] for r in a["runs"]),
        test_features=sum(r["features"] for r in b["runs"]),
        test_scores_verified=bool(b["model"]["targets"]),
        peak_child_rss_kib=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        if resource and platform.system() == "Linux"
        else None,
        wall_seconds=timing,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--full", action="store_true")
    p.add_argument("--out", type=Path)
    args = p.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        if args.full and shutil.disk_usage(temp).free < 2500000000:
            raise ValueError("Full smoke test needs 2.5 GB free temporary disk space")
        result = run(Path(temp), args.full)
    body = json.dumps(result, indent=2) + "\n"
    print(body)
    if args.out:
        args.out.write_text(body, encoding="utf-8")
