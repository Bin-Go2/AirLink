"""Passive US NIST spectra. Compare an in-band share estimate conditional on
a *known band total*, never an estimate of DJI receiver dBm or packet loss.
Read the three consecutive files per band/location under an external cache.
"""

import argparse
import csv
import datetime as dt
import hashlib
import json
import re
import subprocess
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
S3 = "https://s3.amazonaws.com/nist-ics-wireless/measurements/passive_meas/"
SITES = {
    "Loc2_WNorth": ("NIST%20MachineShop/", "机加工车间 · 西北"),
    "Run1_": ("TransmissionAssembly/TX2%20position%20P10_Q10/", "装配线 · P10/Q10"),
    "Run2_": ("TransmissionAssembly/TX1%20position%20M18/", "装配线 · M18"),
}
BANDS = [
    (2400, 2483.5, [2412.5, 2437.5, 2462.5]),
    (5725, 5850, [5735.5, 5787.5, 5839.5]),
]


def read_series(name, band, cache, refs):
    def blob(suffix):
        fn = name + "_" + suffix
        path = cache / ("N" + fn)
        url = S3 + SITES[name][0] + fn
        if not path.is_file():
            subprocess.run(
                [
                    "curl",
                    "-fsSL",
                    "--retry",
                    "2",
                    "--max-time",
                    "240",
                    "-o",
                    str(path),
                    url,
                ],
                check=True,
            )
        refs.append(
            dict(
                key=name,
                filename=fn,
                url=url,
                sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
            )
        )
        return path

    meta = blob("freqs_" + str(band + 1) + ".txt").read_text()

    def num(q):
        return float(re.search(q + r"\s*=\s*([\d.]+)", meta)[1])

    n = int(num("trace pts"))
    f = np.linspace(num("start F"), num("stop F"), n) / 1e6
    step = f[1] - f[0]
    assert (
        abs(step * 1e6 - num("step F")) < 0.001 and num("RBW") == 1e5 and "SAMP" in meta
    )
    lo, hi, cs = BANDS[band]
    use = (f >= lo - step) & (f <= hi + step)
    freq = f[use]

    def weights(a, b):
        # midpoint cells, clipped to the requested limits
        w = np.maximum(
            0, np.minimum(freq + step / 2, b) - np.maximum(freq - step / 2, a)
        )
        assert abs(w.sum() - (b - a)) < 1e-7
        return w

    w = np.stack(
        [weights(lo, hi) / (hi - lo)]
        + [weights(c - 10 + j, c - 9 + j) for c in cs for j in range(20)]
    )
    series = []
    comparison = {}
    for k in (1, 2, 3):
        path = blob("r_" + ("one", "two")[band] + "_00" + str(k) + ".csv")
        t = []
        rows = []
        with path.open() as h:
            for r in h:
                label, body = r.split(",", 1)
                t.append(dt.datetime.strptime(label, "%I:%M:%S.%f %p %m/%d/%Y"))
                row = np.fromstring(body, dtype=float, sep=",")
                if len(row) != n or not np.isfinite(row).all():
                    raise ValueError(path)
                rows.append(row[use])
        assert len(t) == 601 and all(y > x for x, y in zip(t, t[1:]))
        if series:
            assert t[0] > series[-1][0][-1]
        pw = 10 ** (np.stack(rows) / 10)
        mass = pw @ w.T
        broad = mass[:, 0:1]
        sub = mass[:, 1:].reshape(len(rows), 3, 20)
        ratio = 10 * np.log10(sub.mean(axis=-1) / broad)
        beff = (sub.sum(axis=-1) ** 2) / (sub**2).sum(axis=-1)
        assert np.isfinite(ratio).all() and (beff <= 20.00001).all()
        # Third record only. Aggregate raw cells into coarse energy bins
        # first, then assume flat PSD only inside each bin. No use of the
        # 20 MHz target integral or future samples in these reconstructions.
        if k == 3:
            for width in [1, 5, 10, 20, 40]:
                left_edges = np.arange(lo, hi, width)
                h = np.minimum(left_edges + width, hi)
                area = np.stack([weights(ll, hh) for ll, hh in zip(left_edges, h)])
                density = (pw @ area.T) / (h - left_edges)
                overlap = np.stack(
                    [
                        np.maximum(
                            0, np.minimum(c + 10, h) - np.maximum(c - 10, left_edges)
                        )
                        for c in cs
                    ]
                )
                est = density @ overlap.T / 20
                assert np.allclose(
                    ((density * (h - left_edges)).sum(axis=1) / (hi - lo))
                    / broad[:, 0],
                    1,
                    atol=1e-7,
                )
                comparison[str(width)] = 10 * np.log10(est / broad)
        series.append((t, ratio, beff))
    return dict(
        centers=cs, step=step, comparison=comparison, swp=num("swp time"), record=series
    )


def val(x):
    return round(float(x), 5)


def err(a):
    return dict(
        n=a.size,
        mean=val(a.mean()),
        mae=val(np.abs(a).mean()),
        p95=val(np.quantile(np.abs(a), 0.95)),
        rmse=val(np.sqrt((a * a).mean())),
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path)
    p.add_argument("--out", type=Path, default=ROOT)
    a = p.parse_args()
    a.cache.mkdir(exist_ok=True, parents=True)
    refs = []
    rows = []
    summary = []
    scores = []
    bins = []
    bins_by_location = []
    for d in ["src", "results", "docs"]:
        (a.out / d).mkdir(parents=True, exist_ok=True)
    data = {(k, i): read_series(k, i, a.cache, refs) for k in SITES for i in [0, 1]}
    for i in [0, 1]:
        agg = [[], [], []]
        ncovered = []
        spectral = {}
        for k in SITES:
            z = data[k, i]
            (t, train, b0), (u, target, b1), (v, third, b2) = z["record"]
            # The stale estimate uses the *previous* spectral shape, scaled
            # to the known current band total. Align all methods on 600 sweeps.
            rec = z["comparison"]
            estimates = {
                "flat": np.zeros_like(third[1:]),
                **{w: est[1:] for w, est in rec.items()},
                "stale5": rec["5"][:-1],
            }
            for method, predicted in estimates.items():
                diff = predicted - third[1:]
                spectral.setdefault(method, []).extend(diff.ravel())
                bins_by_location.append(
                    dict(site=k, band=5.8 if i else 2.4, method=method, **err(diff))
                )
            offsets = np.median(train, axis=0)
            foreign = np.median(
                np.concatenate([data[x, i]["record"][0][1] for x in SITES if x != k]),
                axis=0,
            )
            low, high = np.quantile(train, [0.05, 0.95], axis=0)
            incl = (low <= target) & (target <= high)
            ncovered.extend(incl.ravel())
            losses = [-target, offsets - target, foreign - target]
            for col, loss in zip(agg, losses):
                col.extend(loss.ravel())
            for j, c in enumerate(z["centers"]):
                summary.append(
                    dict(
                        site=SITES[k][1],
                        id=k,
                        band=5.8 if i else 2.4,
                        center=c,
                        start=t[0].isoformat(),
                        test=u[0].isoformat(),
                        end=u[-1].isoformat(),
                        sweepMs=val(z["swp"] * 1000),
                        stepMs=val(
                            np.median(
                                [(b - a).total_seconds() for a, b in zip(u, u[1:])]
                            )
                            * 1000
                        ),
                        train=[val(low[j]), val(offsets[j]), val(high[j])],
                        testQuantile=[
                            val(x) for x in np.quantile(target[:, j], [0.05, 0.5, 0.95])
                        ],
                        flat=err(losses[0][:, j]),
                        fitted=err(losses[1][:, j]),
                        foreign=err(losses[2][:, j]),
                        coverage=val(incl[:, j].mean()),
                        effectiveMHz=val(np.median(b1[:, j])),
                    )
                )
            for num, (tt, r, be) in enumerate(z["record"], 1):
                for h, date in enumerate(tt):
                    row = dict(
                        run=k,
                        band=5.8 if i else 2.4,
                        part=num,
                        local_timestamp=date.isoformat(),
                    )
                    for j, label in enumerate(["low", "mid", "high"]):
                        row[label + "_delta_dB"] = val(r[h, j])
                        row[label + "_beff_MHz"] = val(be[h, j])
                    rows.append(row)
        bins.append(
            dict(
                band=5.8 if i else 2.4,
                **{w: err(np.array(d)) for w, d in spectral.items()},
            )
        )
        print(
            "vs. raw scan",
            i,
            [
                (
                    w,
                    str(val(np.mean(np.abs(d)))),
                    str(val(np.quantile(np.abs(d), 0.95))),
                )
                for w, d in spectral.items()
            ],
        )
        s = dict(
            band=5.8 if i else 2.4,
            flat=err(np.array(agg[0])),
            fitted=err(np.array(agg[1])),
            foreign=err(np.array(agg[2])),
            coverage=val(np.mean(ncovered)),
        )
        scores.append(s)
        print(s)
    for name, r in [
        ("results/o4_resolution_site.csv", bins_by_location),
        ("results/o4_sweep.csv", rows),
        ("docs/o4_sweep_sources.csv", refs),
    ]:
        with (a.out / name).open("w", newline="") as h:
            w = csv.DictWriter(h, fieldnames=r[0])
            w.writeheader()
            w.writerows(r)
    result = dict(
        doi="https://doi.org/10.18434/T44S3N",
        nRows=len(rows),
        stats=scores,
        resolution=bins,
        locations=summary,
    )
    for path in ["results/o4_spectrum.json", "src/o4_spectrum.json"]:
        (a.out / path).write_text(
            json.dumps(
                result,
                ensure_ascii=False,
                indent=2 if path.startswith("results/") else None,
            )
            + "\n",
            encoding="utf8",
        )


if __name__ == "__main__":
    main()
