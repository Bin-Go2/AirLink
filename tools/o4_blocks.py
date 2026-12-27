"""Matched 100 vs 500 ms window study (NIST mds2-2731). See docs/o4_block_protocol.md.
Use CACHE after o4_collect_blocks.py or --replay for the included energy samples.
"""

from pathlib import Path
import argparse
import hashlib
import json

import numpy as np

from o4_collect_blocks import block_plan, ROOT
from o4_long import observations, extract, WINDOWS, model_pmfs, w1
from o4_iq import rounded, writecsv, H5


def counts(arr, width):
    # All chosen windows partition each 500 ms observation exactly.
    assert 15000 % width == 0 and arr.shape[1] == 5000
    return (
        np.repeat(arr, 3, axis=1)
        .reshape(len(arr), -1, width)
        .sum(axis=-1, dtype=np.int64)
    )


def predict_next(old, new):
    x = old[:, :-1].ravel()
    y = old[:, 1:].ravel()
    dx = x - x.mean()
    var = dx @ dx
    beta = float(dx @ (y - y.mean()) / var) if var > 1e-15 else 0.0
    intercept = float(y.mean() - beta * x.mean())
    testx = new[:, :-1].ravel()
    target = new[:, 1:].ravel()

    def rmse(estimated):
        return rounded(np.sqrt(np.mean((estimated - target) ** 2)))

    return dict(
        pairs=len(target),
        target=rounded(target.mean()),
        base=rounded(y.mean()),
        beta=rounded(beta),
        intercept=rounded(intercept),
        rmse_prior=rmse(y.mean()),
        rmse_persist=rmse(testx),
        rmse_linear=rmse(np.clip(intercept + beta * testx, 0, 1)),
    )


def statistics(train, test, tag, width):
    old = counts(train, width)
    new = counts(test, width)

    def law(k):
        return np.bincount(k.ravel(), minlength=width + 1) / k.size

    chain, short = model_pmfs(train.reshape(-1, 1000), width, 15000, train)
    long = law(old)
    if width == 3000:
        np.testing.assert_allclose(short, long, atol=1e-13)
    actual = law(new)
    short_distance = w1(actual, short)
    long_distance = w1(actual, long)
    differences = []
    for j in range(len(new)):
        omit = law(np.delete(new, j, axis=0))
        differences.append(w1(omit, long) - w1(omit, short))
    return dict(
        window=tag,
        step_ms=rounded(width / 30),
        train=len(train),
        test=len(test),
        windows=new.size,
        train_mean=rounded(train.mean()),
        test_mean=rounded(test.mean()),
        constant=rounded(np.mean(abs(new / width - train.mean()))),
        markov=rounded(w1(actual, chain)),
        short=rounded(short_distance),
        long=rounded(long_distance),
        delta=rounded(long_distance - short_distance),
        omit_min=rounded(min(differences)),
        omit_max=rounded(max(differences)),
        **predict_next(old / width, new / width),
    )


def run(folder, out):
    checksum = (ROOT / "results/o4_protocol.sha256").read_text().split()[0]
    assert (
        hashlib.sha256((ROOT / "docs/o4_block_protocol.md").read_bytes()).hexdigest()
        == checksum
    )
    source = observations(folder, "blocks", block_plan, 5)
    baseline = json.loads((ROOT / "src/o4_iq.json").read_text())
    ui = []
    rows = []
    assert baseline["complete"] and baseline["train"] == 120
    for name, ref in zip(H5, baseline["files"], strict=True):
        assert name == ref["file"]
        seq = source[name]
        old = np.stack([t for i, t in seq if i < 120]) / 100 >= ref["threshold_dBr"]
        new = np.stack([t for i, t in seq if i >= 120]) / 100 >= ref["threshold_dBr"]
        assert len(old) > 1 and len(new) > 1
        stats = [statistics(old, new, tag, width) for tag, width in WINDOWS]
        rows.extend([dict(file=name, **s) for s in stats])
        ui.append(
            dict(
                file=name,
                fit_idx=[i for i, _ in seq if i < 120],
                test_idx=[i for i, _ in seq if i >= 120],
                fit_bits=[
                    np.packbits(mask, bitorder="big").tobytes().hex() for mask in old
                ],
                stats=stats,
            )
        )
        print(name, stats[-1])
    outdata = dict(
        protocol_sha256=checksum,
        primary="250 ms",
        mean_delta=rounded(np.mean([d["stats"][-1]["delta"] for d in ui])),
        files=ui,
    )
    writecsv(out / "results/o4_blocks.csv", rows)
    (out / "src/o4_blocks.json").write_text(
        json.dumps(outdata, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    print("Primary 250 ms equal-weight mean delta", outdata["mean_delta"])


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
        extract(args.cache, args.out, "blocks", block_plan)
    run(ROOT if args.replay else args.out, args.out)
