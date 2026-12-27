"""Temporal-frequency consistency test using selected NIST mds2-2731 RF records.

After o4_iq.py, run with extraction CACHE. To rebuild from included power-only
tables instead, use --replay. No absolute gain or protocol assumption is made.
"""

from pathlib import Path
import json
import argparse
import csv
import numpy as np
import o4_iq as base_iq
from o4_iq import ROOT, H5, TICKS, load, db, rounded, block_ci, writecsv

# All passbands are fully observed and align to 1 MHz bin edges.
FILTERS = [(10, -10), (10, 0), (10, 10), (20, -5), (20, 0), (20, 5)]


def condense(bands):
    data = [db(bands.sum(axis=1))]
    for bw, ofs in FILTERS:
        i = 15 + ofs - bw // 2
        data.append(db(bands[:, i : i + bw].sum(axis=1)))
    return np.rint(np.array(data) * 100).astype(np.int32)


def generate(cache, path, series):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(
            ["file", "index", "width_mhz", "offset_mhz"]
            + [f"dBr_x100_{i}" for i in range(TICKS)]
        )
        for name in H5:
            for r, signal in series[name]:
                if r["valid"] != "1":
                    continue
                i = int(r["index"])
                with np.load(
                    cache / "power" / f"{name}_{i:03}.npz", allow_pickle=False
                ) as z:
                    if str(z["sha256"]) != r["region_sha256"]:
                        raise ValueError("Power provenance mismatch")
                    a = condense(z["bands"])
                assert np.allclose(a[5] / 100, signal)
                for (width, offset), vals in zip([(30, 0), *FILTERS], a):
                    if width == 20 and offset == 0:
                        continue  # already in o4_iq_trace.csv
                    w.writerow([name, i, width, offset, *vals.tolist()])


def read(path, series):
    records = {}
    with path.open(encoding="utf-8") as f:
        r = csv.reader(f)
        assert len(next(r)) == TICKS + 4
        for name in H5:
            ids = []
            arrays = []
            for m, central in series[name]:
                if m["valid"] != "1":
                    continue
                i = int(m["index"])
                row = []
                for w, o in [(30, 0), *FILTERS]:
                    if w == 20 and o == 0:
                        row.append(central)
                        continue
                    z = next(r)
                    expected = [name, str(i), str(w), str(o)]
                    if z[:4] != expected or len(z) != TICKS + 4:
                        raise ValueError(f"Channel table mismatch {expected}")
                    row.append(np.array(z[4:], dtype=float) / 100)
                x = np.stack(row)
                assert np.isfinite(x).all() and np.all(x[1:] <= x[:1] + 1.0e-9)
                ids.append(i)
                arrays.append(x)
            records[name] = (np.asarray(ids), np.stack(arrays))
        if next(r, None) is not None:
            raise ValueError("Extra records")
    return records


def calibration(group):
    ids, levels = group
    train = levels[ids < base_iq.TRAIN]
    # Learn using only available 30 MHz energy, never a target band,
    # to assign the high or low background state.
    threshold = np.quantile(train[:, 0], 0.10) + 6
    flags = train[:, 0] >= threshold
    result = []
    for z, (w, o) in enumerate(FILTERS):
        ratio = train[:, 1 + z] - train[:, 0]
        value = np.median(ratio)
        x = [
            np.median(ratio[flags == k]) if np.any(flags == k) else value
            for k in [0, 1]
        ]
        result.append((value, x))
    return threshold, result


def statistics(delta):
    err = abs(delta)
    return dict(
        mae=rounded(err.mean()),
        p95=rounded(np.quantile(err, 0.95)),
        bias=rounded(delta.mean()),
    )


def evaluate(records):
    profiles = {k: calibration(v) for k, v in records.items()}
    rows = []
    for j, name in enumerate(H5):
        freq = 2437 if j < 2 else 5825
        ids, all_y = records[name]
        observed = all_y[ids >= base_iq.TRAIN]
        threshold, model = profiles[name]
        # Spatial transfer keeps local low-reference labeling, but uses
        # the other receiver's learnt fractions, from training captures only.
        foreign = profiles[H5[j ^ 1]][1]
        active = (observed[:, 0] >= threshold).astype(int)
        for z, (bw, ofs) in enumerate(FILTERS):
            base, by_level = model[z]
            ratio = observed[:, z + 1] - observed[:, 0]
            errors = dict(
                flat=db(bw / 30) - ratio,
                constant=base - ratio,
                conditional=np.take(by_level, active) - ratio,
                transfer=np.take(foreign[z][1], active) - ratio,
            )
            ci = block_ci(
                (abs(errors["conditional"]) - abs(errors["flat"])).mean(axis=1),
                ids[ids >= base_iq.TRAIN],
            )
            rows.append(
                dict(
                    file=name,
                    ref_mhz=freq,
                    bw_mhz=bw,
                    offset_mhz=ofs,
                    center_mhz=freq + ofs,
                    n=ratio.size,
                    threshold30_dBr=rounded(threshold),
                    high_fraction=rounded(active.mean()),
                    constant_dB=rounded(base),
                    low_dB=rounded(by_level[0]),
                    high_dB=rounded(by_level[1]),
                    ci_low=ci[0] if ci else None,
                    ci_high=ci[1] if ci else None,
                    **{
                        key + "_" + stat: v
                        for key, x in errors.items()
                        for stat, v in statistics(x).items()
                    },
                )
            )
    return rows


def run(cache, out, replay):
    path = "results/o4_iq_channels.csv"
    data = load(cache if replay else out)
    if not replay:
        generate(cache, out / path, data)
    rows = evaluate(read((cache if replay else out) / path, data))
    writecsv(out / "results/o4_iq_shape.csv", rows)
    (out / "src/o4_shape.json").write_text(
        json.dumps(rows, separators=(",", ":")) + "\n"
    )
    for r in rows:
        if r["bw_mhz"] == 20 and not r["offset_mhz"]:
            print(
                r["file"],
                r["n"],
                r["flat_mae"],
                r["constant_mae"],
                r["conditional_mae"],
                r["transfer_mae"],
            )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path, nargs="?")
    p.add_argument("--replay", action="store_true")
    p.add_argument("--out", type=Path, default=ROOT)
    args = p.parse_args()
    if not args.replay and args.cache is None:
        p.error("Supply cache or --replay.")
    for k in ("results", "src"):
        (args.out / k).mkdir(parents=True, exist_ok=True)
    run(args.cache or ROOT, args.out, args.replay)
