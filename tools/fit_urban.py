"""Rebuild AirLink's conditional urban model. Python 3, NumPy and pandas.
Usage: python3 tools/fit_urban.py [dir with 'munich' and 'florence' CSV files]
The public data are simulations, never flight measurements. No notebooks executed.
"""

from pathlib import Path
import sys, json, urllib.request, hashlib
import numpy as np, pandas as pd

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / ".urban_data"
CACHE.mkdir(exist_ok=True)
DATA = {"munich": 70356411, "florence": 70356408}


def load(city):
    src = CACHE / city
    if not src.exists():
        urllib.request.urlretrieve(
            "https://ndownloader.figshare.com/files/" + str(DATA[city]), src
        )
    tab = pd.read_csv(src)
    assert len(tab) == 90000
    # Keep each site together. No rows or repeated frequencies from Florence are used for fitting.
    f = tab.Frequency.str.split().str[0].astype(float).to_numpy()
    r = tab.Distance_3D_m.to_numpy()
    los = tab.LoS.to_numpy().astype(bool)
    n = tab.N_Blockers.to_numpy()
    length = tab.Blocked_Len_m.to_numpy()
    elev = (tab.UAV_Height_m.to_numpy() - 1.5) / r
    x = np.log10(r / 100)
    u = np.log10(f / 2.4)
    fs = 20 * np.log10(4 * np.pi * r * f * 1e9 / 299792458)
    # Shared, differentiable-in-frequency large-scale predictor conditioned on
    # finding a path. Separate LoS and NLoS regressions, fixed before testing.
    basis = [np.ones(len(tab)), x, u, elev, elev * elev]
    xn = basis + [n, np.maximum(0, n - 4), np.log1p(length / 10)]
    X = np.array(xn).T
    return dict(
        n=len(f),
        f=f,
        los=los,
        fs=fs,
        y=tab.Path_Loss_dB.to_numpy(),
        X=X,
        sha256=hashlib.sha256(src.read_bytes()).hexdigest(),
        h=tab.UAV_Height_m.to_numpy(),
    )


def train(a, exclude=None):
    fit = {}
    for los, key in [(True, "los"), (False, "nlos")]:
        idx = (a["los"] == los) & np.isfinite(a["y"])
        if exclude is not None:
            idx &= ~np.isclose(a["f"], exclude)
        x = a["X"][idx, : (5 if los else 8)]
        y = (a["y"] - a["fs"])[idx]
        beta = np.linalg.lstsq(x, y, rcond=None)[0]
        fit[key] = [round(x, 9) for x in beta]
    return fit


def predict(a, coef):
    return a["fs"] + np.where(
        a["los"], a["X"][:, :5] @ coef["los"], a["X"] @ coef["nlos"]
    )


def stats(a, pred):
    results = []
    for band in [None, 2.4, 5.0, 6.0]:
        for l in [None, True, False]:
            idx = np.ones(a["n"], bool)
            if band is not None:
                idx &= a["f"] == band
            if l is not None:
                idx &= a["los"] == l
            valid = idx & np.isfinite(a["y"])
            error = (pred - a["y"])[valid]
            base = (a["fs"] - a["y"])[valid]
            results.append(
                dict(
                    GHz=band,
                    los=l,
                    rows=int(idx.sum()),
                    finite=int(valid.sum()),
                    no_path=int(idx.sum() - valid.sum()),
                    bias=float(error.mean()),
                    mae=float(abs(error).mean()),
                    p90abs=float(np.quantile(abs(error), 0.9)),
                    rmse=float(np.sqrt(np.mean(error**2))),
                    fspl_rmse=float(np.sqrt(np.mean(base**2))),
                )
            )
    return results


def main():
    a = load("munich")
    b = load("florence")
    coef = train(a)
    summary = {
        "source": "https://doi.org/10.6084/m9.figshare.34704303.v1",
        "train": "munich",
        "test": "florence",
        "coef": coef,
        "file_sha256": {k: d["sha256"] for k, d in zip(DATA, [a, b])},
        "fit": stats(a, predict(a, coef)),
        "holdout": stats(b, predict(b, coef)),
    }
    # Proxy test of interpolation at an unobserved frequency. This cannot
    # directly establish the error at 5.8 GHz.
    restricted = train(a, exclude=5.0)
    vals = [r for r in stats(b, predict(b, restricted)) if r["GHz"] == 5.0]
    assert sum(x["rows"] for x in vals[1:]) == 30000
    summary["frequency_holdout"] = {
        "train_ghz": [2.4, 6.0],
        "test_ghz": 5.0,
        "model": restricted,
        "holdout": vals,
    }
    (ROOT / "results").mkdir(exist_ok=True)
    (ROOT / "results" / "urban-validation.json").write_text(
        json.dumps(summary, indent=2) + "\n"
    )
    (ROOT / "src" / "engine" / "urban.json").write_text(
        json.dumps(coef, indent=2) + "\n"
    )
    print(coef)
    print(pd.DataFrame(summary["holdout"]).round(3).to_string(index=False))


if __name__ == "__main__":
    main()
