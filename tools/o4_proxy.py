"""Paired-site sensitivity diagnostic. No claim of a common RF sample clock.
All inputs are power-only data already supplied with AirLink.
"""

from pathlib import Path
import csv
import json
import hashlib
import math
import argparse
import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def dump(path, records):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)


def average(a):
    return 10 * np.log10(np.mean(np.power(10.0, a / 10), axis=-1))


def bootstrap_difference(indices, delta):
    ids = indices // 5
    groups = np.unique(ids)
    totals = np.array([[np.sum(delta[ids == g]), np.sum(ids == g)] for g in groups])
    if len(groups) < 8:
        return len(groups), None, None
    rng = np.random.default_rng(26042)
    index = rng.integers(0, len(groups), size=(2000, len(groups)))
    draw = totals[index].sum(axis=1)
    est = draw[:, 0] / draw[:, 1]
    return len(groups), *map(float, np.quantile(est, [0.025, 0.975]))


def paired_metrics(x, y, idx, ratio=False):
    train = idx < 120
    test = ~train
    baseline = np.median(y[train])
    adjustment = np.median((y - x)[train]) if not ratio else 0.0
    centered = x[train] - x[train].mean()
    slope = (
        (centered @ (y[train] - y[train].mean())) / (centered @ centered)
        if np.ptp(x[train]) > 1e-10
        else 0.0
    )
    intercept = y[train].mean() - slope * x[train].mean()
    estimates = {
        "local": np.full_like(x, baseline),
        "transfer": x + adjustment,
        "linear": intercept + slope * x,
    }
    if ratio:
        estimates["linear"] = np.clip(estimates["linear"], 0, 1)

    def corr(x, y):
        if np.ptp(x) <= 1e-10 or np.ptp(y) <= 1e-10:
            return None
        return float(np.corrcoef(x, y)[0, 1])

    stats = dict(
        train=int(train.sum()),
        test=int(test.sum()),
        train_corr=corr(x[train], y[train]),
        test_corr=corr(x[test], y[test]),
        baseline=baseline,
        offset=adjustment,
        slope=slope,
        intercept=intercept,
    )
    errors = {}
    for name, p in estimates.items():
        error = abs(y[test] - p[test])
        errors[name] = error
        stats[name + "_mae"] = error.mean()
        stats[name + "_rmse"] = np.sqrt((error**2).mean())
        stats[name + "_p95"] = np.quantile(error, 0.95, method="inverted_cdf")
    diff = errors["transfer"] - errors["local"]
    g, lo, hi = bootstrap_difference(idx[test], diff)
    stats.update(groups=g, delta_mae=diff.mean(), delta_lo=lo, delta_hi=hi)
    return stats, estimates


def timing(source, target, idx, offset):
    lag = round(offset * 10)
    x = source[:, 200 + lag : 800 + lag].astype(int)
    y = target[:, 200:800].astype(int)
    a = idx < 120
    prior = y[a].mean()
    q = x[a]
    z = y[a]
    table = np.array([z[q == i].mean() if (q == i).any() else prior for i in [0, 1]])
    return dict(
        offset_ms=offset,
        valid_cells=int(y[~a].size),
        train_prior=prior,
        train_p1_low=table[0],
        train_p1_high=table[1],
        disagreement=np.mean(x[~a] != y[~a]),
        prior_brier=np.mean((y[~a] - prior) ** 2),
        conditional_brier=np.mean((y[~a] - table[x[~a]]) ** 2),
    )


def rounded(obj):
    if isinstance(obj, (np.floating, float)):
        assert math.isfinite(obj)
        return round(float(obj), 9)
    if isinstance(obj, (list, tuple)):
        return list(map(rounded, obj))
    if isinstance(obj, dict):
        return {k: rounded(v) for k, v in obj.items()}
    return obj


def run(out):
    sig = hashlib.sha256((ROOT / "docs/o4_proxy_protocol.md").read_bytes()).hexdigest()
    assert sig == (ROOT / "results/o4_proxy.sha256").read_text().split()[0]
    source = json.loads((ROOT / "src/o4_iq.json").read_text())
    ref = source["files"]
    assert source["complete"] and source["train"] == 120
    data = {}
    with (
        (ROOT / "docs/o4_iq_sources.csv").open() as a,
        (ROOT / "results/o4_iq_trace.csv").open() as b,
    ):
        rows = csv.reader(b)
        next(rows)
        for r, values in zip(csv.DictReader(a), rows, strict=True):
            assert [r[u] for u in ("file", "index", "valid")] == values[:3]
            record = (r["file"], int(r["index"]))
            assert record not in data
            if r["valid"] == "1":
                data[record] = (
                    r["key"],
                    r["offset_ms"],
                    np.array(values[3:], float) / 100,
                )
    results = []
    flat = []
    joined = []
    clocks = []
    for j, to in enumerate(ref):
        other = ref[j ^ 1]
        a, b = other["file"], to["file"]
        ids = []
        v = []
        w = []
        for i in range(180):
            if (a, i) not in data or (b, i) not in data:
                continue
            assert data[a, i][:2] == data[b, i][:2]
            ids.append(i)
            v.append(data[a, i][2])
            w.append(data[b, i][2])
        index = np.asarray(ids)
        x, y = np.stack(v), np.stack(w)
        assert x.shape == y.shape == (len(ids), 1000)
        hf = x >= other["threshold_dBr"]
        ht = y >= to["threshold_dBr"]
        assert other["center"] == to["center"]
        pair = dict(observed_at=a, target=b, center_mhz=to["center"])
        tags = {}
        held = [
            dict(index=i, key=data[b, i][0], offset_ms=int(data[b, i][1]))
            for i in ids
            if i >= 120
        ]
        for metric, inputs, outputs in [
            ("power", average(x), average(y)),
            ("fraction", hf.mean(axis=1), ht.mean(axis=1)),
        ]:
            stats, points = paired_metrics(inputs, outputs, index, metric == "fraction")
            tags[metric] = stats
            flat.append(dict(**pair, metric=metric, **stats))
            for point, n in zip(held, np.flatnonzero(index >= 120), strict=True):
                point[metric] = [inputs[n], outputs[n]]
            for n, i in enumerate(ids):
                key, offset, _ = data[b, i]
                joined.append(
                    dict(
                        **pair,
                        metric=metric,
                        index=i,
                        key=key,
                        offset_ms=offset,
                        part="fit" if i < 120 else "test",
                        source_value=inputs[n],
                        target_value=outputs[n],
                        **{k: t[n] for k, t in points.items()},
                    )
                )
        checks = [timing(hf, ht, index, p) for p in [-20, -5, 0, 5, 20]]
        clocks.extend(dict(**pair, **s) for s in checks)
        results.append(dict(**pair, **tags, clocks=checks, held=held))
        s = tags["power"]
        print(
            a,
            "=>",
            b,
            "dB MAE:",
            *[
                round(s[k], 4)
                for k in (
                    "local_mae",
                    "transfer_mae",
                    "linear_mae",
                    "delta_lo",
                    "delta_hi",
                )
            ],
        )
    for dst in [out / "src", out / "results"]:
        dst.mkdir(parents=True, exist_ok=True)
    dump(out / "results/o4_proxy.csv", rounded(flat))
    dump(out / "results/o4_proxy_pairs.csv", rounded(joined))
    dump(out / "results/o4_proxy_clocks.csv", rounded(clocks))
    (out / "src/o4_proxy.json").write_text(
        json.dumps(
            rounded(dict(protocol=sig, files=results)),
            separators=(",", ":"),
            allow_nan=False,
        )
        + "\n"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--replay", action="store_true", help="Always uses the delivered power traces."
    )
    p.add_argument("--out", type=Path, default=ROOT)
    run(p.parse_args().out)
