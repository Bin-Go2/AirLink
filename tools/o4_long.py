"""Check energy-occupancy models on disjoint contiguous 900 ms NIST readings.

Use o4_collect_long.py CACHE then o4_long.py CACHE, or pass --replay to
recover the published results using relative powers only. No DJI observations.
The 1/30 ms integer lattice is an integration grid, not extra RF measurements.
"""

import argparse
import base64
from collections import Counter
import csv
import json
import math
from pathlib import Path

import numpy as np
from o4_nist import H5, ROOT as HOST
from o4_iq import db, rounded, load, writecsv, markov
from o4_collect_long import long_plan

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = (("60 fps", 500), ("30 fps", 1000), ("100 ms", 3000), ("250 ms", 7500))
T = 27000


def extract(cache, out, name_key="long", plan=long_plan):
    manifest = []
    with (out / f"results/o4_{name_key}_trace.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            ["file", "index", "segment", "valid"]
            + [f"dB_x100_{j}" for j in range(1000)]
        )
        for r in plan():
            name = r["file"]
            i = r["index"]
            seg = r["segment"]
            path = cache / "long_power" / f"{name}_{i:03}_{seg:02}.npz"
            with np.load(path, allow_pickle=False) as p:
                assert str(p["key"]) == r["key"] and int(p["start"]) == r["start"]
                y = p["bands"][:, 5:25].sum(axis=1)
                gaps = int(p["missing"].sum())
                rail = int((p["peak"] >= (32767 / 32768)).sum())
                valid = int(not (gaps or rail) and np.all(y > 0))
                manifest.append(
                    dict(
                        **r,
                        url=HOST + name + ".h5",
                        region_sha256=str(p["sha256"]),
                        valid=valid,
                        missing_cells=gaps,
                        rail_cells=rail,
                        longest_zero_pairs=int(p["max_zero"]),
                        component_peak=rounded(p["peak"].max()),
                    )
                )
                w.writerow(
                    [name, i, seg, valid, *np.rint(db(y) * 100).astype(int).tolist()]
                )
    writecsv(out / f"docs/o4_{name_key}_sources.csv", manifest)


def observations(folder, name_key="long", plan=long_plan, segments=9):
    groups = {}
    with (
        (folder / f"docs/o4_{name_key}_sources.csv").open() as f,
        (folder / f"results/o4_{name_key}_trace.csv").open() as g,
    ):
        u = csv.DictReader(f)
        v = csv.reader(g)
        assert len(next(v)) == 1004
        for a, b, r in zip(u, v, plan(), strict=True):
            key = (r["file"], r["index"])
            assert all(str(z) == a[k] for k, z in r.items())
            assert len(b) == 1004 and b[:4] == [
                a[k] for k in ("file", "index", "segment", "valid")
            ]
            assert len(a["region_sha256"]) == 64
            assert r["offset_ms"] + 100 <= 100 * segments
            groups.setdefault(key, []).append(
                (int(r["segment"]), int(a["valid"]), np.array(b[4:], dtype=np.int32))
            )
    result = {k: [] for k in H5}
    for (name, idx), parts in groups.items():
        assert [p[0] for p in parts] == list(range(segments))
        if all(p[1] for p in parts):
            y = np.concatenate([p[2] for p in parts])
            if y.min() < -32768 or y.max() > 32767:
                raise ValueError("Relative power range error")
            result[name].append((idx, y))
    return result


def empirical_distribution(train, width, start):
    """Independent draws of 100ms training masks. Exact pmf by convolution."""
    # Integer ticks at 1/30 ms; 0.1 ms observations have 3 ticks each.
    assert train.ndim == 2
    unit = 3 * train.shape[1]
    pos = start % unit
    remain = width
    dist = np.array([1.0])
    while remain:
        take = min(remain, unit - pos)
        left = pos // 3
        right = (pos + take + 2) // 3
        weights = np.full(right - left, 3, dtype=np.int32)
        weights[0] -= pos % 3
        weights[-1] -= right * 3 - pos - take
        assert weights.sum() == take
        counts = train[:, left:right].astype(np.int32) @ weights
        part = np.bincount(counts, minlength=take + 1) / train.shape[0]
        if len(dist) == 1:
            dist = part
        elif np.count_nonzero(part) < 60:
            tmp = np.zeros(len(dist) + take)
            for val in np.flatnonzero(part):
                tmp[val : val + len(dist)] += part[val] * dist
            dist = tmp
        else:
            dist = np.convolve(dist, part)
        remain -= take
        pos = 0
    return dist


def chain_distribution(p, q, width, start):
    """Exact count law of a stationary two-state process with partial cells."""
    left = start % 3
    size = (left + width + 2) // 3
    weights = np.full(size, 3, dtype=np.int32)
    weights[0] -= left
    weights[-1] -= size * 3 - left - width
    assert weights.sum() == width and min(weights) > 0
    stride = int(np.gcd.reduce(weights))
    weights //= stride
    length = width // stride + 1
    a = np.zeros(length)
    b = np.zeros(length)
    a[0] = q / (p + q)
    b[weights[0]] = p / (p + q)
    for w in weights[1:]:
        next0 = a * (1 - p) + b * q
        next1 = np.zeros_like(b)
        next1[w:] = a[:-w] * p + b[:-w] * (1 - q)
        a, b = next0, next1
    pmf = np.zeros(width + 1)
    pmf[::stride] = a + b
    return pmf


def model_pmfs(train, width, ticks=T, chain_training=None):
    """Starting phases match all non-overlapping, source-aligned windows."""
    p, q = markov(train if chain_training is None else chain_training)
    phases = Counter((j * width) % (train.shape[1] * 3) for j in range(ticks // width))
    counts = sum(phases.values())
    blocks = np.zeros(width + 1)
    for z, k in phases.items():
        blocks += empirical_distribution(train, width, z) * k / counts
    # 100ms is an integer count of measurement cells, so identical fractions
    # of a measurement cell imply an identical stationary Markov distribution.
    chain = np.zeros(width + 1)
    for z in range(3):
        share = sum(k for pos, k in phases.items() if pos % 3 == z) / counts
        if share:
            chain += chain_distribution(p, q, width, z) * share
    for v in [blocks, chain]:
        assert np.isclose(v.sum(), 1, rtol=1e-10) and v.min() >= 0
    assert abs(np.dot(chain, np.arange(width + 1)) / width - p / (p + q)) < 1e-8
    return chain, blocks


def w1(ref, pred):
    assert len(ref) == len(pred)
    return np.abs(np.cumsum(ref - pred)[:-1]).mean()


def analyze(train, test, title, width):
    sub = np.repeat(test, 3, axis=1)
    assert sub.shape[1] == T
    windows = T // width
    counts = sub[:, : windows * width].reshape(len(test), windows, width).sum(axis=2)
    counts = counts.astype(np.int64)
    observed = np.bincount(counts.ravel(), minlength=width + 1) / counts.size
    mk, emp = model_pmfs(train, width)

    def q95(z):
        return rounded(np.searchsorted(np.cumsum(z), 0.95) / width)

    def heavy(z):
        return rounded(z[math.ceil(width * 0.9) :].sum())

    wd1 = w1(observed, mk)
    wd2 = w1(observed, emp)
    differences = []
    if len(test) > 1:
        for i in range(len(test)):
            subcount = np.delete(counts, i, axis=0).ravel()
            subref = np.bincount(subcount, minlength=width + 1) / len(subcount)
            differences.append(w1(subref, emp) - w1(subref, mk))
    return dict(
        window=title,
        step_ms=rounded(width / 30),
        n=counts.size,
        clips=len(test),
        observed=rounded(counts.mean() / width),
        mean_train=rounded(train.mean()),
        constant=rounded(np.mean(abs(counts / width - train.mean()))),
        markov=rounded(wd1),
        block=rounded(wd2),
        delta=rounded(wd2 - wd1),
        omit_min=rounded(min(differences)) if differences else None,
        omit_max=rounded(max(differences)) if differences else None,
        observed_p95=q95(observed),
        markov_p95=q95(mk),
        block_p95=q95(emp),
        observed_ge90=heavy(observed),
        markov_ge90=heavy(mk),
        block_ge90=heavy(emp),
    )


def run(folder, out):
    primary = load(ROOT)
    records = observations(folder)
    saved = json.loads((ROOT / "src/o4_iq.json").read_text())
    assert saved["complete"] and saved["train"] == 120 and len(H5) == 4
    ui = []
    rows = []
    for name, ref in zip(H5, saved["files"], strict=True):
        assert name == ref["file"]
        training = np.stack(
            [x for m, x in primary[name] if m["valid"] == "1" and m["part"] == "fit"]
        )
        level = np.quantile(training, 0.1)
        assert abs(level - ref["train_q10_dBr"]) < 1e-6
        train = training >= level + 6
        assert np.abs(train.mean() - ref["fit_fraction"]) < 1e-6
        series = []
        test = []
        for index, db100 in records[name]:
            m = primary[name][index][0]
            assert m["part"] == "test" and m["valid"] == "0" and m["offset_ms"] == "900"
            test.append(db100.astype(float) / 100 >= level + 6)
            series.append(
                dict(
                    index=index,
                    key=m["key"],
                    relative_db100=base64.b64encode(
                        db100.astype("<i2").tobytes()
                    ).decode("ascii"),
                )
            )
        assert test
        stats = [analyze(train, np.stack(test), t, w) for t, w in WINDOWS]
        rows.extend([dict(file=name, **r) for r in stats])
        ui.append(
            dict(file=name, train_q10_dBr=rounded(level), series=series, stats=stats)
        )
        last = stats[-1]
        print(
            name,
            len(test),
            last["n"],
            "250 ms W1",
            last["constant"],
            last["markov"],
            last["block"],
        )
    writecsv(out / "results/o4_long.csv", rows)
    (out / "src/o4_long.json").write_text(
        json.dumps(ui, separators=(",", ":")) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", nargs="?", type=Path)
    p.add_argument("--out", type=Path, default=ROOT)
    p.add_argument("--replay", action="store_true")
    args = p.parse_args()
    for d in ("src", "docs", "results"):
        (args.out / d).mkdir(parents=True, exist_ok=True)
    if not args.replay:
        if args.cache is None:
            p.error("Pass CACHE or --replay")
        extract(args.cache, args.out)
    run(ROOT if args.replay else args.out, args.out)
