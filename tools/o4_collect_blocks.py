"""Read only the extra 500 ms selections specified in docs/o4_block_protocol.md.
NIST mds2-2731. No raw I/Q is kept. Run with CACHE (2 workers by default).
"""

import argparse
import hashlib
import json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from o4_nist import use_plan, measure_one, SAMPLE_BYTES, H5
from o4_collect_long import ROOT, long_plan


def block_plan():
    source = ROOT / "results/o4_iq_plan.json"
    assert (
        hashlib.sha256(source.read_bytes()).hexdigest()
        == "a0f03a7ec17ed437afc6cf3fa7c82ab1fddff159e2b4276b0ecd52212323a042"
    )
    plan = json.loads(source.read_text())
    used = {(p["file"], p["start"]) for p in plan + long_plan()}
    new = []
    for p in plan:
        fit = p["index"] < 120
        if (fit and p["offset_ms"] != 900) or (
            not fit and p["offset_ms"] not in (600, 800)
        ):
            continue
        for i in range(5):
            start = p["base"] + i * SAMPLE_BYTES
            assert (p["file"], start) not in used and start + SAMPLE_BYTES <= p["start"]
            new.append(
                dict(
                    p,
                    segment=i,
                    offset_ms=i * 100,
                    start=start,
                    part="fit" if fit else "test",
                )
            )
    for f in H5:
        for part in ["fit", "test"]:
            assert sum(p["file"] == f and p["part"] == part for p in new) == 60
    assert len(new) == len(set((r["file"], r["start"]) for r in new)) == 480
    return sorted(new, key=lambda p: (p["index"], p["segment"], p["file"]))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path)
    p.add_argument("--workers", type=int, choices=(1, 2), default=2)
    a = p.parse_args()
    a.cache.mkdir(exist_ok=True, parents=True)
    use_plan(a.cache)
    (a.cache / "long_power").mkdir(exist_ok=True)
    plan = block_plan()
    with ThreadPoolExecutor(a.workers) as pool:
        for n in range(0, len(plan), a.workers):
            list(pool.map(measure_one, ((a.cache, r) for r in plan[n : n + a.workers])))
            if n % 20 == 0:
                print("Segment study:", n + a.workers, "/", len(plan), flush=True)
    print("All blocks", len(plan), flush=True)
