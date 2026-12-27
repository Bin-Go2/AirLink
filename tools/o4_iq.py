"""NIST mds2-2731. Temporal validation on normalized receiver power only.

No DJI telemetry, receiver calibration, protocol labels or picture faults.
Recreate from o4_nist.py extracts with CACHE, or replay the included power-only
table via 'python3 tools/o4_iq.py --replay'. Requires NumPy >= 1.24.
"""

from pathlib import Path
import csv
import json
import argparse
import numpy as np
from o4_nist import H5, ROOT as HOST, FFT, N

ROOT = Path(__file__).resolve().parents[1]
TOTAL = N
TRAIN = 120
TICKS = 1000
STEP = 0.1
SEED = 2237


def db(mw):
    return 10 * np.log10(np.maximum(mw, 1e-30))


def linear(db):
    return 10 ** (np.asarray(db) / 10.0)


def rounded(x):
    return round(float(x), 7)


def writecsv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def source_data(cache, out):
    # These are not dBm. Keep centi-dB values relative
    # to a unit-amplitude complex exponential in normalized samples.
    rows = json.loads((cache / "index.json").read_text())
    kept = []
    with (out / "results/o4_iq_trace.csv").open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["file", "index", "valid"] + [f"dB_x100_{j}" for j in range(TICKS)])
        for r in rows:
            name = r["file"]
            idx = r["index"]
            if idx >= TOTAL:
                continue
            path = cache / "power" / f"{name}_{idx:03}.npz"
            with np.load(path, allow_pickle=False) as p:
                assert str(p["key"]) == r["key"] and int(p["start"]) == r["start"]
                y = p["bands"][:, 5:25].sum(axis=1)
                peak = p["peak"]
                missing = int(p["missing"].sum())
                clipped = int((peak >= (32767 / 32768)).sum())
                good = not (missing or clipped) and bool(np.all(y > 0))
                yt = db(y)
                record = dict(
                    **r,
                    url=HOST + name + ".h5",
                    region_sha256=str(p["sha256"]),
                    tuning_MHz=2437 if name.startswith("2") else 5825,
                    part="fit" if idx < TRAIN else "test",
                    valid=int(good),
                    missing_cells=missing,
                    rail_cells=clipped,
                    longest_zero_pairs=int(p["max_zero"]),
                    component_peak=rounded(peak.max()),
                    median_dc_fraction=rounded(
                        np.median(p["dc"] / np.maximum(1.0e-30, y))
                    ),
                    mean_dBr=rounded(db(y.mean())),
                    hann_change_mae_dB=rounded(np.mean(abs(yt - db(p["hann"])))),
                )
                kept.append(record)
                w.writerow(
                    [name, idx, int(good), *np.rint(yt * 100).astype(int).tolist()]
                )
    writecsv(out / "docs/o4_iq_sources.csv", kept)


def load(folder):
    global TOTAL, TRAIN
    with (folder / "docs/o4_iq_sources.csv").open() as f:
        manifest = list(csv.DictReader(f))
    data = {name: [] for name in H5}
    with (folder / "results/o4_iq_trace.csv").open() as f:
        rows = csv.reader(f)
        header = next(rows)
        assert len(header) == TICKS + 3
        for r, m in zip(rows, manifest, strict=True):
            name = r[0]
            assert (
                m["file"] == name
                and m["index"] == r[1]
                and m["valid"] == r[2]
                and len(r) == TICKS + 3
            )
            assert int(r[1]) == len(data[name])
            data[name].append((m, np.array(r[3:], dtype=float) / 100.0))
    TOTAL = len(data[H5[0]])
    TRAIN = sum(m["part"] == "fit" for m, _ in data[H5[0]])
    if not (5 <= TRAIN <= TOTAL - 5 <= N - 5) or any(
        len(ds) != TOTAL for ds in data.values()
    ):
        raise ValueError(
            "Each file must have the same number of leading selections and a holdout."
        )
    for items in data.values():
        for i, (m, x) in enumerate(items):
            if (
                m["part"] != ("fit" if i < TRAIN else "test")
                or not np.isfinite(x).all()
            ):
                raise ValueError("Temporal split or power data mismatch.")
    return data


def coarse(power, step):
    return np.repeat(power.reshape(len(power), -1, step).mean(axis=2), step, axis=1)


def resolution(db_test, threshold, step):
    ref = db_test >= threshold
    x = db(coarse(linear(db_test), step))
    y = x >= threshold
    a = abs(x - db_test)
    return dict(
        step_ms=rounded(step * STEP),
        mae_dB=rounded(a.mean()),
        p95_dB=rounded(np.quantile(a, 0.95)),
        low_to_high=rounded((y & ~ref).mean()),
        high_to_low=rounded((~y & ref).mean()),
        disagreement=rounded((y != ref).mean()),
        busy=rounded(y.mean()),
        busy_delta=rounded(y.mean() - ref.mean()),
    )


def durations(labels):
    # Exclude runs censored by either end of a randomly located 100 ms region.
    periods = [[], []]
    for x in labels:
        changes = np.flatnonzero(x[1:] != x[:-1]) + 1
        for a, b in zip(changes, changes[1:]):
            periods[int(x[a])].append(b - a)
    result = []
    for values in periods:
        result.append(
            dict(
                n=len(values),
                mean_ms=rounded(np.mean(values) * STEP) if values else None,
                quantile_ms=[
                    rounded(q * STEP)
                    for q in np.quantile(values, [0.5, 0.9, 0.95, 0.99])
                ]
                if values
                else [],
            )
        )
    return result


def markov(train):
    a = train[:, :-1]
    b = train[:, 1:]
    # Discrete-time two-state chain: row-wise estimates with Jeffreys smoothing.
    return (
        (int((~a & b).sum()) + 0.5) / (int((~a).sum()) + 1),
        (int((a & ~b).sum()) + 0.5) / (int(a.sum()) + 1),
    )


def chain(train, steps):
    p, q = markov(train)
    pstar = p / (p + q)
    return pstar + (np.arange(2) - pstar) * (1 - p - q) ** steps


def age_key(y):
    """0,1,2–3,4–7,...,>=128 steps since last observed change, plus
    a separate censored-first-run level. Only use the past within each clip."""
    j = np.arange(y.shape[1])
    transitions = np.zeros(y.shape, dtype=int)
    transitions[:, 1:] = (y[:, 1:] != y[:, :-1]) * j[1:]
    idx = np.maximum.accumulate(transitions, axis=1)
    age = j - idx
    b = np.searchsorted([1, 2, 4, 8, 16, 32, 64, 128], age, side="right")
    return np.where(idx == 0, 9, b) + 10 * y.astype(int)


def direct(train, h):
    """Predict the same future cell from the binary state directly at lag h.
    Match the age model's prior and smoothing, without any run information."""
    x = train[:, :-h].ravel().astype(int)
    count = np.bincount(x, minlength=2)
    hits = np.bincount(x, weights=train[:, h:].ravel(), minlength=2)
    return (hits + 20 * chain(train, h)) / (count + 20)


def conditional(train, h):
    state = age_key(train)[:, :-h].ravel()
    y = train[:, h:].ravel()
    count = np.bincount(state, minlength=20)
    hits = np.bincount(state, weights=y, minlength=20)
    # Direct h-step probabilities shrink to a first-order chain for rare ages.
    return (hits + 20 * np.repeat(chain(train, h), 10)) / (count + 20)


def block_ci(delta, ids):
    # Paired consecutive blocks of five captures. Intervals describe this one
    # room/session and do not account for external site or device variation.
    groups = np.array(ids) // 5
    a = np.unique(groups)
    if len(a) < 8:
        return None
    xs = [delta[groups == g] for g in a]
    draw = np.random.default_rng(SEED).integers(len(a), size=(2000, len(a)))
    w = np.array([x.sum() for x in xs])[draw].sum(axis=1) / np.array(
        [len(x) for x in xs]
    )[draw].sum(axis=1)
    return [rounded(v) for v in np.quantile(w, [0.025, 0.975])]


def forecast(train, test, ids, h):
    y = test[:, h:].astype(float)
    # Predict a future single cell using observations through the current cell.
    preds = {
        "prior": train.mean(),
        "persist": test[:, :-h].astype(float),
        "markov": chain(train, h)[test[:, :-h].astype(int)],
        "direct": direct(train, h)[test[:, :-h].astype(int)],
        "age": conditional(train, h)[age_key(test)[:, :-h]],
    }
    errors = {k: ((v - y) ** 2).mean(axis=1) for k, v in preds.items()}
    out = dict(horizon_ms=rounded(h * STEP), n=y.size, base=rounded(y.mean()))
    for k, x in errors.items():
        out[k] = rounded(x.mean())
    for a, b in [
        ("markov", "prior"),
        ("age", "markov"),
        ("age", "prior"),
        ("age", "direct"),
        ("age", "persist"),
    ]:
        d = errors[a] - errors[b]
        out[f"{a}_minus_{b}"] = rounded(d.mean())
        ci = block_ci(d, ids)
        out[f"{a}_minus_{b}_lo"] = ci[0] if ci else None
        out[f"{a}_minus_{b}_hi"] = ci[1] if ci else None
    return out


def fraction_w1(train, test, step):
    """Wasserstein distance on the fraction of high-energy cells per block.
    Compare a constant and a fitted discrete Markov process to empirical blocks.
    The Markov calculation uses the exact finite-count recursion, no simulation.
    """

    def cdf(z):
        counts = z.reshape(len(z), -1, step).sum(axis=2).ravel()
        return np.bincount(counts, minlength=step + 1).cumsum() / len(counts)

    ref = cdf(test)
    emp = cdf(train)
    p, q = markov(train)
    # Start each window in fitted stationary distribution.
    states = np.zeros((2, step + 1))
    states[0, 0] = q / (p + q)
    states[1, 1] = p / (p + q)
    for _ in range(1, step):
        off, h = states
        states = np.stack([off * (1 - p) + h * q, np.roll(off * p + h * (1 - q), 1)])
    assert abs(states.sum() - 1) < 1.0e-8
    a = states.sum(axis=0).cumsum()
    t = test.reshape(len(test), -1, step).mean(axis=2)
    return dict(
        step_ms=rounded(step * STEP),
        constant=rounded(abs(t - train.mean()).mean()),
        markov=rounded(abs(a[:-1] - ref[:-1]).sum() / step),
        block=rounded(abs(emp[:-1] - ref[:-1]).sum() / step),
    )


def analyze(name, rows):
    samples = [(int(r["index"]), x) for r, x in rows if int(r["valid"])]
    train = np.stack([x for i, x in samples if i < TRAIN])
    test = np.stack([x for i, x in samples if i >= TRAIN])
    trainid = [i for i, _ in samples if i < TRAIN]
    testid = [i for i, _ in samples if i >= TRAIN]
    origin = np.quantile(train, 0.1)
    threshold = origin + 6
    levels = train >= threshold
    held = test >= threshold
    p, q = markov(levels)
    rec = dict(
        file=name,
        center=2437 if name.startswith("2") else 5825,
        site=name.split("_")[-1],
        valid_fit=len(train),
        valid_test=len(test),
        excluded=len(rows) - len(train) - len(test),
        train_q10_dBr=rounded(origin),
        threshold_dBr=rounded(threshold),
        range_test_dBr=[rounded(u) for u in np.quantile(test, [0.05, 0.5, 0.95])],
        fit_fraction=rounded(levels.mean()),
        test_fraction=rounded(held.mean()),
        clip_fraction=[
            rounded(a) for a in np.quantile(held.mean(axis=1), [0.05, 0.5, 0.95])
        ],
        p01=rounded(p),
        p10=rounded(q),
        geometric_on_ms=rounded(STEP / q),
        geometric_off_ms=rounded(STEP / p),
        observed_fit=durations(levels),
        observed_test=durations(held),
        resolution=[
            resolution(test, threshold, h) for h in [2, 5, 10, 20, 50, 100, 200]
        ],
        forecast=[
            forecast(levels, held, testid, h) for h in [1, 2, 5, 10, 20, 50, 100, 200]
        ],
        fraction=[fraction_w1(levels, held, h) for h in [10, 50, 200]],
    )
    sensitivity = []
    for m in [3, 6, 10, 15]:
        a = train >= origin + m
        b = test >= origin + m
        pred = forecast(a, b, testid, 10)
        sensitivity.append(
            dict(
                margin_dB=m,
                train_fraction=rounded(a.mean()),
                test_fraction=rounded(b.mean()),
                err_1ms=resolution(test, origin + m, 10)["disagreement"],
                err_20ms=resolution(test, origin + m, 200)["disagreement"],
                prior_1ms=pred["prior"],
                markov_1ms=pred["markov"],
                direct_1ms=pred["direct"],
                age_1ms=pred["age"],
            )
        )
    rec["sensitivity"] = sensitivity
    # These are predetermined examples, not the most impaired intervals.
    chosen = []
    stride = (TOTAL - TRAIN + 2) // 3
    for k in range(TRAIN, TOTAL, stride):
        valid = next((i for i in testid if k <= i < k + stride), None)
        if valid is None:
            continue
        meta, trace = rows[valid]
        chosen.append(
            dict(
                index=valid,
                key=meta["key"],
                offsetMs=int(meta["offset_ms"]),
                deciDb=np.rint((trace - origin) * 10).astype(int).tolist(),
            )
        )
    bits = [np.packbits(mask, bitorder="big").tobytes().hex() for mask in levels]
    return rec, dict(**rec, examples=chosen, fit_idx=trainid, fit_bits=bits)


def transfer(data):
    """Can a binary duration law be transplanted? Use only earlier
    records of each source, keep a local threshold for each deployment.
    No time alignment across files. Score every alternative, no selection."""
    sets = {}
    for name, items in data.items():
        archived = [(int(r["index"]), x) for r, x in items if r["valid"] == "1"]
        train = np.stack([x for k, x in archived if k < TRAIN])
        test = np.stack([x for k, x in archived if k >= TRAIN])
        q = np.quantile(train, 0.10) + 6
        sets[name] = train >= q, test >= q
    rows = []
    for i, name in enumerate(H5):
        local, test = sets[name]
        age = age_key(test)
        for h in [1, 10, 50, 200]:
            target = test[:, h:].astype(float)
            for j, other in enumerate(H5):
                fit = sets[other][0]
                y = conditional(fit, h)[age[:, :-h]]
                delta = (target - y) ** 2
                ref = (target - conditional(local, h)[age[:, :-h]]) ** 2
                by_clip = (delta - ref).mean(axis=1)
                rows.append(
                    dict(
                        destination=name,
                        source=other,
                        transfer=[
                            "local",
                            "other_position",
                            "other_band",
                            "other_position_and_band",
                        ][i ^ j],
                        horizon_ms=rounded(STEP * h),
                        n=target.size,
                        source_fraction=rounded(fit.mean()),
                        destination_fraction=rounded(target.mean()),
                        brier=rounded(delta.mean()),
                        minus_local=rounded(by_clip.mean()),
                        clips_improved=int(np.count_nonzero(by_clip < 0)),
                        clips=len(test),
                    )
                )
    return rows


def run(folder, out, build):
    if build:
        source_data(folder, out)
    all_data = load(out if build else folder)
    res = []
    ui = []
    for name, rows in all_data.items():
        a, b = analyze(name, rows)
        res.append(a)
        ui.append(b)
        print(
            name,
            a["valid_fit"],
            a["valid_test"],
            a["fit_fraction"],
            a["test_fraction"],
            a["forecast"][3],
            flush=True,
        )
    basic = dict(
        doi="https://doi.org/10.18434/mds2-2731",
        note="https://doi.org/10.6028/NIST.TN.2237",
        reference="Unit complex amplitude in normalized IQ, no dBm calibration, not DJI",
        step_ms=STEP,
        clip_ms=TICKS * STEP,
        train=TRAIN,
        total=TOTAL,
        available_per_file=N,
        complete=TOTAL == N and TRAIN == 120,
        fft=FFT,
    )
    transfers = transfer(all_data)
    writecsv(out / "results/o4_iq_transfer.csv", transfers)
    for r in ui:
        r["transfer"] = [
            z
            for z in transfers
            if z["destination"] == r["file"] and z["horizon_ms"] == 1
        ]
    for key in ["resolution", "sensitivity", "fraction", "forecast"]:
        writecsv(
            out / f"results/o4_iq_{key}.csv",
            [dict(file=a["file"], **r) for a in res for r in a[key]],
        )
    (out / "results/o4_iq.json").write_text(
        json.dumps(dict(**basic, files=res), indent=2) + "\n"
    )
    (out / "src/o4_iq.json").write_text(
        json.dumps(dict(**basic, files=ui), separators=(",", ":")) + "\n"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path, nargs="?")
    p.add_argument(
        "--replay",
        action="store_true",
        help="Rebuild summaries from provided normalized power traces.",
    )
    p.add_argument("--out", type=Path, default=ROOT)
    p.add_argument(
        "--prefix",
        type=int,
        nargs=2,
        metavar=("COUNT", "TRAIN"),
        help="Optional exploratory prefix and training split per file, e.g. 60 40. Default study uses 180 120.",
    )
    args = p.parse_args()
    if args.prefix:
        if args.replay:
            p.error("The replay split is read from the provided data.")
        TOTAL, TRAIN = args.prefix
        if not 5 <= TRAIN <= TOTAL - 5 <= N - 5:
            p.error(
                "Every subset needs at least five captures, at most 180 total per file."
            )
    if not args.replay and args.cache is None:
        p.error("Specify the extraction cache or --replay.")
    for k in ("results", "src", "docs"):
        (args.out / k).mkdir(parents=True, exist_ok=True)
    run(args.cache or ROOT, args.out, not args.replay)
