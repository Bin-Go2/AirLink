"""Reproducible diagnostics for the two external probes, not a DJI score."""

import argparse
import csv
from itertools import product
from pathlib import Path

import numpy as np

from rfmeasure.common import db, digest, export, folder, mw, require, show
from rfmeasure.physics import solve

root = Path(__file__).resolve().parent


def observations():
    a = root / "input" / "o4_iq_sources.csv"
    b = root / "input" / "o4_iq_trace.csv"
    require(
        digest(a) == "13bd0156dca59fddbbc56e30940962db9187396410f448b3865e782f8c0fdca8"
        and digest(b)
        == "225d5c1b7be6736aee93cfaf64957ec96acd22ec55a9fe3a5072809a705e0449",
        "Trace digest mismatch",
    )
    data = {}
    with a.open() as f, b.open() as g:
        rec = csv.DictReader(f)
        val = csv.reader(g)
        next(val)
        for m, r in zip(rec, val, strict=True):
            require([m["file"], m["index"], m["valid"]] == r[:3], "Wrong source rows")
            if m["valid"] == "1":
                data[m["file"], int(m["index"])] = (
                    m["key"],
                    m["offset_ms"],
                    np.array(r[3:], float) / 100,
                )
    for band, fc in [("2_4ghz", 2437), ("5ghz", 5825)]:
        pairs = []
        idx = []
        for n in range(180):
            x = data.get((band + "_indoor", n))
            y = data.get((band + "_outdoor", n))
            if x is None or y is None:
                continue
            require(x[:2] == y[:2], "Different key or offset")
            pairs.append([x[2], y[2]])
            idx.append(n)
        obs = np.stack(pairs)
        train = np.array(idx) < 120
        require(obs.shape == (162, 2, 1000) and train.sum() == 108, "Partition")
        yield fc, mw(obs), train


def ratio_comparison():
    for fc, x, fit in observations():
        for count in [1, 10, 100, 1000]:
            p = db(x.reshape(len(x), 2, -1, count).mean(axis=-1))
            delta = p[:, 1] - p[:, 0]
            med = np.median(delta[fit])
            errors = np.abs(delta[~fit] - med)

            def entry(d, mode, shift, fc=fc, count=count, fit=fit, med=med):
                frac = (d <= 1).mean(axis=1)
                deleted = (frac.sum() - frac) / (len(frac) - 1)
                return [
                    fc,
                    count / 10,
                    mode,
                    shift,
                    fit.sum(),
                    (~fit).sum(),
                    d.size,
                    *[
                        show(z, 6)
                        for z in [
                            med,
                            np.median(d),
                            np.quantile(d, 0.95, method="inverted_cdf"),
                            frac.mean(),
                            (d <= 3).mean(),
                            min(deleted),
                            max(deleted),
                        ]
                    ],
                ]

            yield entry(errors, "full", 0)
            if count == 10:
                for shift in (-20, -5, 0, 5, 20):
                    yield entry(
                        np.abs(
                            p[~fit, 1, 20 + shift : 80 + shift]
                            - p[~fit, 0, 20:80]
                            - med
                        ),
                        "middle60",
                        shift,
                    )


def experiment(alpha=-15, ratio_error=1, level_error=0.5, da=0, dbias=0):
    delta = np.arange(-15, 40.01, 0.25)
    sx = np.full(len(delta), -38.0)
    ix = sx - delta
    m = db(mw(sx) + mw(ix) + mw(-95))
    y = db(mw(sx + alpha + da) + mw(ix + dbias) + mw(-95))
    params = dict(
        a_db=[alpha - ratio_error, alpha + ratio_error],
        b_db=[-ratio_error, ratio_error],
        noise_m_dbm=-95,
        noise_y_dbm=-95,
        u_noise_m_db=2,
        u_noise_y_db=2,
        u_m_db=level_error,
        u_y_db=level_error,
    )
    z = solve(m, y, params)
    return delta, ix, z


def bands(ok, delta):
    if not ok.any():
        return ""
    start = np.where(ok & ~np.r_[False, ok[:-1]])[0]
    end = np.where(ok & ~np.r_[ok[1:], False])[0]
    return " / ".join(f"{delta[i]:.2f}..{delta[j]:.2f}" for i, j in zip(start, end))


def run(out):
    require(
        digest(root / "method.md") == (root / "method.sha256").read_text().split()[0],
        "Method modified",
    )
    out = folder(out)
    export(
        out / "transfer.csv",
        "center_MHz,window_ms,coverage,relative_shift_ms,train_keys,test_keys,windows,offset_db,mae_median_db,abs_p95_db,within_1db,within_3db,delete_min_1db,delete_max_1db",
        ratio_comparison(),
    )
    delta, ix, z = experiment()
    require(np.all(np.isclose(z["s_dbm"][z["ok"]], -38, atol=1e-8)), "Nominal S")
    require(
        np.all(np.isclose(z["i_dbm"][z["ok"]], ix[z["ok"]], atol=1e-8)), "Nominal I"
    )
    names = ["s_lo_dbm", "s_hi_dbm", "i_lo_dbm", "i_hi_dbm", "sinr_lo_db", "sinr_hi_db"]
    export(
        out / "range.csv",
        ["s_minus_i_db", "true_s_dbm", "true_i_dbm", "state", *names],
        (
            [v, -38, ix[j], z["status"][j], *[show(z[name][j]) for name in names]]
            for j, v in enumerate(delta)
        ),
    )
    rows = []
    for a, g, h in product(
        [-10, -15, -20, -25, -30], [0.25, 0.5, 1, 2], [0.1, 0.25, 0.5, 1]
    ):
        delta, ix, z = experiment(a, g, h)
        rows.append([a, g, h, int(z["ok"].sum()), len(z["ok"]), bands(z["ok"], delta)])
    export(
        out / "sensitivity.csv",
        "a_db,ratio_uncertainty_db,meter_uncertainty_db,n_accepted,n_grid,accepted_s_minus_i_db",
        rows,
    )
    rows = []
    for da, b in [(0, 0), (3, 0), (6, 0), (10, 0), (0, 2), (0, -3), (0, -6), (0, 6)]:
        delta, ix, z = experiment(da=da, dbias=b)
        ok = z["ok"]
        error = np.maximum(abs(z["s_dbm"][ok] + 38.0), abs(z["i_dbm"][ok] - ix[ok]))
        missing = (
            (z["i_hi_dbm"][ok] < ix[ok])
            | (z["i_lo_dbm"][ok] > ix[ok])
            | (z["s_hi_dbm"][ok] < -38.0)
            | (z["s_lo_dbm"][ok] > -38.0)
        )
        rows.append(
            [
                da,
                b,
                int(ok.sum()),
                len(ok),
                int(missing.sum()),
                int((error > 3).sum()),
                show(np.max(error)) if len(error) else "",
            ]
        )
    export(
        out / "misspecification.csv",
        "delta_a_db,delta_b_db,n_accepted,n_grid,n_truth_outside,n_accepted_error_above_3db,max_abs_error_db",
        rows,
    )
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("out", type=Path)
    run(ap.parse_args().out)
