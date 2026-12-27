"""Additional predeclared holdout: 900 ms at late, previously excluded timestamps.

For each of 4 files, the main plan sets aside 6 time indices with a 900 ms
offset in the late portion. The original [900,1000) ms has missing values and
is still disqualified. Here read [0,900) in the SAME recording, never the
failed tail. These 24 timestamps had zero weight in all main fit/test metrics.
Measures raw ranges from NIST mds2-2731 via o4_nist; saves only power.
Usage: python3 tools/o4_collect_long.py CACHE  [--workers 1]
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from o4_nist import H5, SAMPLE_BYTES, measure_one, use_plan

ROOT = Path(__file__).resolve().parents[1]


def long_plan():
    records = json.loads((ROOT / "results/o4_iq_plan.json").read_text("utf-8"))
    rows = []
    for m in records:
        if m["offset_ms"] != 900 or m["index"] < 120:
            continue
        assert (
            m["base"] + SAMPLE_BYTES * 9 == m["start"] and m["nbytes"] == SAMPLE_BYTES
        )
        for s in range(9):
            rows.append(
                dict(
                    m, segment=s, offset_ms=100 * s, start=m["base"] + s * SAMPLE_BYTES
                )
            )
    assert all(sum(r["file"] == name for r in rows) == 54 for name in H5)
    return sorted(rows, key=lambda x: (x["index"], x["segment"], x["file"]))


def collect(cache, workers):
    cache.mkdir(parents=True, exist_ok=True)
    use_plan(cache)
    (cache / "long_power").mkdir(exist_ok=True)
    plan = long_plan()
    with ThreadPoolExecutor(workers) as pool:
        # Limit pending work so a server failure never results in a long queue.
        for n in range(0, len(plan), workers):
            list(pool.map(measure_one, ((cache, r) for r in plan[n : n + workers])))
            if n % 12 == 0:
                print("Long IQ:", n + workers, "/", len(plan), flush=True)
    print("All records", len(plan), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path)
    p.add_argument("--workers", type=int, choices=(1, 2), default=2)
    a = p.parse_args()
    collect(a.cache, a.workers)
