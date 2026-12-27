"""Offline numerical checks for the delivered Air 3 / 3S evidence.

This only checks arithmetic, consistency and blind-forecast implementation.
No paired DJI measurement is bundled or claimed. Run from the repo root.
"""

from pathlib import Path
from collections import Counter, defaultdict
import math
import csv
import json
import statistics
import re
import subprocess
import tempfile
import sys
import hashlib
import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    with (ROOT / path).open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def load(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def near(x, y, tol=1.0e-6):
    if not math.isclose(x, y, rel_tol=0.0, abs_tol=tol):
        raise ValueError((x, y, tol))


def check(value, label):
    if not value:
        raise ValueError(label)


def power():
    rows = read("results/o4_power.csv")
    refs = read("docs/o4_exhibits.csv")
    report = load("results/o4_lab.json")
    lookup = {a["exhibit_id"]: a for a in refs}
    check(len(rows) == 414 and len(refs) == 14, "Unexpected RF source count")
    sub = [x for x in rows if x["model"] == "Air 3S"]
    check(len(sub) == 369, "Air 3S count")

    def key(a):
        return (
            a["band_GHz"],
            a["mode_MHz"],
            a["center_MHz"],
            a["tx_a"] + "+" + a["tx_b"],
        )

    direct = {key(r): float(r["conducted_dBm"]) for r in sub}
    check(len(direct) == len(sub), "Repeated Air 3S power entry")
    trial = read("results/o4_pair_holdout.csv")
    check(len(trial) == len(sub), "Holdout size")

    def mwsum(x, y):
        return 10 * math.log10(math.pow(10, x / 10.0) + math.pow(10, y / 10.0))

    max_error = 0
    for r in rows:
        k = r["exhibit_id"]
        check(
            k in lookup
            and r["model"] == lookup[k]["product"]
            and int(r["printed_page"]) >= int(lookup[k]["first_page"]),
            "Location mismatch",
        )
        a, b, g, h, t = map(
            float,
            (
                r["port_a_dBm"],
                r["port_b_dBm"],
                r["gain_a_dBi"],
                r["gain_b_dBi"],
                r["conducted_dBm"],
            ),
        )
        max_error = max(max_error, abs(mwsum(a, b) - t))
        near(mwsum(a + g, b + h), float(r["peak_proxy_dBm"]), 0.000051)
    check(max_error <= 0.00501, "Rounded power sum")
    errors = []
    for z in trial:
        k = (z["band_GHz"], z["mode_MHz"], z["center_MHz"], z["held_pair"])
        rest = {
            ky: v for ky, v in direct.items() if ky[:2] == k[:2] and ky[-1] != k[-1]
        }
        same = [v for key0, v in rest.items() if key0[2] == k[2]]
        check(len(same) == 8, "Pair fold leakage")
        estimate = statistics.median(same)
        near(estimate, float(z["frequency"]))
        near(float(z["observed"]), direct[k])
        near(statistics.median(rest.values()), float(z["constant"]))
        errors.append(abs(estimate - direct[k]))
    stat = next(r for r in report["check"] if r["bw"] is None and r["band"] is None)
    near(statistics.mean(errors), stat["frequency"]["mae"], 0.000051)
    return dict(
        by_product=dict(Counter(z["model"] for z in rows)),
        max_port_sum_error_dB=max_error,
        folds=len(errors),
        air3s_conditional_mae_dB=statistics.mean(errors),
    )


def sweep():
    data = read("results/o4_sweep.csv")
    report = load("results/o4_spectrum.json")
    check(len(data) == report["nRows"] == 10818, "Sweep count")
    store = defaultdict(list)
    for d in data:
        store[(float(d["band"]), d["run"], int(d["part"]))].append(
            [float(d[k + "_delta_dB"]) for k in ["low", "mid", "high"]]
        )
    out = []
    for i, b in enumerate([2.4, 5.8]):
        training, heldout, flat = [], [], []
        for site in sorted({k[1] for k in store if k[0] == b}):
            x, y, z = (np.array(store[b, site, k]) for k in [1, 2, 3])
            p = np.median(x, axis=0)
            training.extend((p - y).ravel())
            heldout.extend(y.flatten())
            flat.extend(z[1:].flatten())
        values = [float(np.mean(np.abs(x))) for x in (training, heldout, flat)]
        for value, ref in zip(
            values,
            [
                report["stats"][i]["fitted"],
                report["stats"][i]["flat"],
                report["resolution"][i]["flat"],
            ],
        ):
            near(value, ref["mae"], 0.000011)
        out.append(
            dict(
                band=b,
                n2=len(training),
                n3=len(flat),
                fitted_mae=values[0],
                flat_mae=values[2],
            )
        )
    return out


def ages(seq):
    # Independent scalar run-length encoder. The first run is left censored.
    last = None
    length = 0
    seen = False
    for b in seq:
        if b != last:
            if last is not None:
                seen = True
            length = 0
            last = b
        code = min(length.bit_length(), 8) if seen else 9
        yield int(b) * 10 + code
        length += 1


def iq():
    ref = load("results/o4_iq.json")
    plan = load("results/o4_iq_plan.json")
    trace = defaultdict(list)
    pairs = read("docs/o4_iq_sources.csv")
    index = {(r["file"], r["index"]): r for r in plan}
    check(len(index) == 720, "Plan size")
    check(len(pairs) == 4 * ref["total"], "Acquired range count")
    for k in {r["file"] for r in plan}:
        for first in range(0, 180, 10):
            check(
                sorted(index[k, j]["offset_ms"] for j in range(first, first + 10))
                == list(range(0, 1000, 100)),
                "Offset balance",
            )
    with (ROOT / "results/o4_iq_trace.csv").open() as f:
        rows = csv.reader(f)
        next(rows)
        for r, md in zip(rows, pairs, strict=True):
            k, i, valid = r[:3]
            idx = int(i)
            check(
                [k, i, valid] == [md["file"], md["index"], md["valid"]],
                "Trace vs manifest",
            )
            check(
                all(md[a] == str(x) for a, x in index[k, idx].items()),
                "Plan vs requested region",
            )
            check(
                int(md["start"]) == int(md["base"]) + 120000 * int(md["offset_ms"]),
                "Byte region",
            )
            check(
                re.fullmatch("[0-9a-f]{64}", md["region_sha256"]), "Source hash format"
            )
            check((idx < ref["train"]) == (md["part"] == "fit"), "Unexpected split")
            check(len(r) == 1003, "Length")
            if valid == "1":
                check(
                    int(md["missing_cells"]) + int(md["rail_cells"]) == 0,
                    "Invalid input retained",
                )
                trace[k].append((idx, np.array(r[3:], float) / 100))
    result = []
    for item in ref["files"]:
        data = trace[item["file"]]
        early = np.array([x for i, x in data if i < ref["train"]])
        later = np.array([x for i, x in data if i >= ref["train"]])
        th = float(np.percentile(early, 10)) + 6
        near(th, item["threshold_dBr"])
        a = early >= th
        b = later >= th
        near(float(b.mean()), item["test_fraction"])
        r = next(i for i in item["resolution"] if i["step_ms"] == 1)
        # Direct count, without upsampling or log-domain averaging.
        sums = np.sum(10 ** (later.reshape(-1, 10) / 10.0), axis=1)
        coarse = sums >= 10 * 10 ** (th / 10)
        bad = (coarse[:, None] != b.reshape(-1, 10)).mean()
        near(float(bad), r["disagreement"])
        counts = np.ones((2, 2)) * 0.5
        for seq in a.astype(int):
            np.add.at(counts, (seq[:-1], seq[1:]), 1)
        markov = np.linalg.matrix_power(counts / counts.sum(axis=1, keepdims=True), 10)[
            :, 1
        ]
        totals = 20 * np.ones(20)
        hits = np.array([20 * markov[i // 10] for i in range(20)])
        for seq in a:
            ix = np.fromiter(ages(seq[:-10]), int)
            np.add.at(totals, ix, 1)
            np.add.at(hits, ix, seq[10:])
        forecast = hits / totals
        residual = np.vstack(
            [
                forecast[np.fromiter(ages(seq[:-10]), int)] - seq[10:].astype(float)
                for seq in b
            ]
        )
        actual = float((residual**2).mean())
        target = next(x for x in item["forecast"] if x["horizon_ms"] == 1)
        near(actual, target["age"])
        result.append(
            dict(
                file=item["file"],
                fit=len(a),
                test=len(b),
                occupancy=float(b.mean()),
                disagreement_1ms=float(bad),
                brier_age_1ms=actual,
            )
        )
    return dict(
        total=len(pairs),
        valid=sum(map(len, trace.values())),
        original_split=ref["complete"],
        files=result,
    )


def long_observations():
    import base64

    main = read("docs/o4_iq_sources.csv")
    extra = read("docs/o4_long_sources.csv")
    ui = load("src/o4_long.json")
    ref = load("src/o4_iq.json")["files"]
    primary = {(m["file"], m["index"]): m for m in main}
    raw = defaultdict(list)
    check(len(extra) == 216, "Long selection count")
    groups = set()
    for e in extra:
        k = (e["file"], e["index"])
        orig = primary[k]
        check(
            orig["valid"] == "0"
            and orig["part"] == "test"
            and orig["offset_ms"] == "900",
            "Long sample overlaps primary dataset",
        )
        check(
            int(e["start"]) >= int(orig["base"])
            and int(e["start"]) + int(e["nbytes"]) <= int(orig["start"]),
            "Long range",
        )
        check(
            e["valid"] == "1" and re.fullmatch("[0-9a-f]{64}", e["region_sha256"]),
            "Missing long validation region",
        )
        groups.add(k)
    check(len(groups) == 24, "Long record count")
    with (ROOT / "results/o4_long_trace.csv").open() as f:
        records = csv.reader(f)
        next(records)
        for r, m in zip(records, extra, strict=True):
            check(
                r[:4] == [m[k] for k in ("file", "index", "segment", "valid")],
                "Long trace order",
            )
            key = tuple(r[:2])
            check(len(raw[key]) == int(m["segment"]) * 1000, "Rate or adjacency")
            raw[key].extend(map(int, r[4:]))
    result = []
    for d, r in zip(ui, ref, strict=True):
        check(r["file"] == d["file"], "Source order")
        data = []
        for s in d["series"]:
            seq = raw[(d["file"], str(s["index"]))]
            check(
                len(seq) == 9000
                and np.array_equal(
                    np.frombuffer(base64.b64decode(s["relative_db100"]), "<i2"), seq
                ),
                "Waveform mismatch",
            )
            data.append([int(v / 100 >= r["threshold_dBr"]) for v in seq])
        # Integrate using a cumulative function, with interpolation at
        # partial last samples instead of expanding to the report lattice.
        curve = np.pad(np.cumsum(data, axis=1), ((0, 0), (1, 0)))
        t = np.arange(9001)
        checks = []
        for fps, v in zip([60, 30, 10, 4], d["stats"], strict=True):
            grid = np.arange(int(fps * 0.9) + 1) * 10000 / fps
            rates = np.concatenate(
                [np.diff(np.interp(grid, t, row)) * fps / 10000 for row in curve]
            )
            check(len(rates) == v["n"], "Window count")
            near(rates.mean(), v["observed"])
            near(np.mean(abs(rates - r["fit_fraction"])), v["constant"])
            near(np.quantile(rates, 0.95, method="inverted_cdf"), v["observed_p95"])
            near(np.mean(rates >= 0.9 - 1e-10), v["observed_ge90"])
            if fps == 10:
                # Equal-size empirical samples via repetition of order statistics.
                mask = np.unpackbits(
                    np.array([list(bytes.fromhex(s)) for s in r["fit_bits"]], np.uint8),
                    axis=1,
                )
                x = np.sort(mask.mean(axis=1))
                y = np.sort(rates)
                n = math.lcm(len(x), len(y))
                near(
                    np.abs(
                        np.repeat(x, n // len(x)) - np.repeat(y, n // len(y))
                    ).mean(),
                    v["block"],
                )
            checks.append(v["n"])
        result.append(dict(file=d["file"], windows=checks))
    return dict(regions=len(extra), records=len(groups), files=result)


def matched_study():
    rows = read("docs/o4_blocks_sources.csv")
    main = read("docs/o4_iq_sources.csv")
    long = read("docs/o4_long_sources.csv")
    brief = load("src/o4_blocks.json")
    signature = hashlib.sha256(
        (ROOT / "docs/o4_block_protocol.md").read_bytes()
    ).hexdigest()
    check(brief["protocol_sha256"] == signature, "Protocol fingerprint")
    regions = defaultdict(list)
    for row in main + long + rows:
        begin = int(row["start"])
        regions[row["file"]].append((begin, begin + int(row["nbytes"])))
    for bounds in regions.values():
        bounds.sort()
        check(
            all(a[1] <= b[0] for a, b in zip(bounds, bounds[1:])),
            "Duplicate source bytes across studies",
        )
    check(len(rows) == 480 and len(regions) == 4, "Study coverage")
    clips = defaultdict(list)
    good = defaultdict(lambda: True)
    with (ROOT / "results/o4_blocks_trace.csv").open() as f:
        trace = csv.reader(f)
        next(trace)
        for s, d in zip(rows, trace, strict=True):
            k = s["file"], int(s["index"])
            check(
                d[:4] == [s[x] for x in ("file", "index", "segment", "valid")]
                and len(d) == 1004
                and 1000 * int(s["segment"]) == len(clips[k]),
                "Clip metadata",
            )
            check(re.fullmatch("[0-9a-f]{64}", s["region_sha256"]), "Digest")
            good[k] &= s["valid"] == "1"
            clips[k].extend(map(int, d[4:]))
    findings = []
    for v, ref in zip(brief["files"], load("src/o4_iq.json")["files"], strict=True):
        name = v["file"]
        ids = [i for (s, i) in sorted(clips) if s == name and good[(s, i)]]
        check(
            name == ref["file"] and ids == v["fit_idx"] + v["test_idx"],
            "Active partitions",
        )
        check(max(v["fit_idx"]) < 120 <= min(v["test_idx"]), "Split")
        binary = np.array([clips[(name, i)] for i in ids]) / 100 >= ref["threshold_dBr"]
        fit, test = np.split(binary, [len(v["fit_idx"])])
        check(
            np.array_equal(
                fit,
                np.unpackbits(
                    np.frombuffer(bytes.fromhex("".join(v["fit_bits"])), np.uint8)
                ).reshape(fit.shape),
            ),
            "UI training bits",
        )
        row = v["stats"][-1]
        # Direct counts on native cells. 250 ms means two full 100 ms blocks
        # plus either an initial or a final 50 ms excerpt with equal weight.
        train = fit.reshape(-1, 2500).sum(axis=1)
        target = test.reshape(-1, 2500).sum(axis=1)
        n = math.lcm(len(train), len(target))
        observed = np.repeat(np.sort(target), n // len(target))
        resampled = np.repeat(np.sort(train), n // len(train))
        wide = np.mean(abs(observed - resampled)) / 2500
        near(wide, row["long"])
        full = fit.reshape(-1, 1000).sum(axis=1)
        half = fit.reshape(-1, 500).sum(axis=1)
        # Enumerate every ordered draw, without FFT, lattice or pmf convolution.
        draws = (
            full[:, None, None] + full[None, :, None] + half[None, None, :]
        ).ravel()
        empirical = np.bincount(target, minlength=2501).cumsum() / target.size
        model = np.bincount(draws, minlength=2501).cumsum() / draws.size
        short = np.abs(empirical - model).sum() / 2500
        near(short, row["short"])
        near(wide - short, row["delta"])
        for data, key in [(fit, "train_mean"), (test, "test_mean")]:
            near(data.mean(), row[key])
        # Independent linear fit via least squares, no observations jump across clips.
        x, y = train.reshape(-1, 2).T / 2500
        u, z = target.reshape(-1, 2).T / 2500
        beta, alpha = (
            np.linalg.lstsq(np.stack([x, np.ones_like(x)], axis=1), y, rcond=None)[0]
            if np.ptp(x) > 0
            else (0, y.mean())
        )
        for estimate, key in [
            (alpha + beta * u, "linear"),
            (u, "persist"),
            (y.mean(), "prior"),
        ]:
            near(
                np.linalg.norm(z - np.clip(estimate, 0, 1)) / np.sqrt(z.size),
                row["rmse_" + key],
            )
        for sub in v["stats"][:-1]:
            near(sub["short"], sub["long"])
        findings.append(
            dict(
                file=name,
                explicit_draws=int(draws.size),
                records=len(ids),
                delta=float(wide - short),
            )
        )
    near(np.mean([v["delta"] for v in findings]), brief["mean_delta"])
    return dict(read_regions=len(rows), protocol=signature, files=findings)


def paired_proxy():
    report = load("src/o4_proxy.json")
    q = {v["file"]: v["threshold_dBr"] for v in load("src/o4_iq.json")["files"]}
    meta = read("docs/o4_iq_sources.csv")
    measurements = {}
    with (ROOT / "results/o4_iq_trace.csv").open() as f:
        reader = csv.reader(f)
        next(reader)
        for line, v in zip(reader, meta, strict=True):
            if line[2] != "1":
                continue
            name = line[0]
            levels = [int(x) / 100 for x in line[3:]]
            key = (v["key"], int(v["offset_ms"]))
            energy = 10 * math.log10(
                statistics.fmean(math.pow(10, z / 10) for z in levels)
            )
            binary = [u >= q[name] for u in levels]
            measurements[(name, key)] = (int(line[1]), energy, binary)
    records = []
    for a in report["files"]:
        x, y = a["observed_at"], a["target"]
        matched = [
            (measurements[x, k], measurements[y, k])
            for s, k in measurements
            if s == x and (y, k) in measurements
        ]
        check(all(u[0] == v[0] for u, v in matched), "Probe key mismatch")
        fit = [(u, v) for u, v in matched if u[0] < 120]
        test = [(u, v) for u, v in matched if u[0] >= 120]
        check(len(fit) == 108 and len(test) == 54, "Probe counts")
        k = a["power"]
        offset = statistics.median(v[1] - u[1] for u, v in fit)
        avg = statistics.median(v[1] for u, v in fit)
        near(offset, k["offset"])
        errors = [abs(u[1] + offset - v[1]) for u, v in test]
        near(statistics.fmean(errors), k["transfer_mae"])
        near(sorted(errors)[math.ceil(0.95 * len(errors)) - 1], k["transfer_p95"])
        near(statistics.fmean(abs(v[1] - avg) for u, v in test), k["local_mae"])
        # Reconstruct all timing diagnostics without numpy correlation or matrix operations.
        for c in a["clocks"]:
            lag = c["offset_ms"] * 10

            def counts(rows):
                return Counter(
                    (r[2][j + lag], t[2][j]) for r, t in rows for j in range(200, 800)
                )

            early = counts(fit)
            held = counts(test)
            dist = (held[0, 1] + held[1, 0]) / held.total()
            near(dist, c["disagreement"])
            predicted = [early[i, 1] / (early[i, 0] + early[i, 1]) for i in (0, 1)]
            near(
                sum(v * (predicted[i] - j) ** 2 for (i, j), v in held.items())
                / held.total(),
                c["conditional_brier"],
            )
        records.append(
            dict(
                target=y,
                holdout=len(test),
                train=len(fit),
                lag_scenarios=len(a["clocks"]),
            )
        )
    return records


def replay():
    with tempfile.TemporaryDirectory() as dst:
        out = Path(dst)
        for tool in [
            "o4_iq.py",
            "o4_shape.py",
            "o4_long.py",
            "o4_blocks.py",
            "o4_proxy.py",
        ]:
            subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "tools" / tool),
                    "--replay",
                    "--out",
                    str(out),
                ],
                check=True,
                capture_output=True,
            )
        hashes = {}
        for f in sorted(out.glob("*/*")):
            r = f.relative_to(out)
            check(f.read_bytes() == (ROOT / r).read_bytes(), f"Replay mismatch {r}")
            hashes[r.as_posix()] = hashlib.sha256(f.read_bytes()).hexdigest()
        check(len(hashes) >= 10, "Incomplete traces")
        return hashes


if __name__ == "__main__":
    record = dict(
        note="Arithmetic and file integrity only. No independent DJI receiver data.",
        fcc=power(),
        sweeps=sweep(),
        temporal=iq(),
        continuous=long_observations(),
        matched=matched_study(),
        remote_probe=paired_proxy(),
        replay=replay(),
    )
    text = json.dumps(record, indent=2) + "\n"
    (ROOT / "results/o4_verification.json").write_text(text)
    print(text)
