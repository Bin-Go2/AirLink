"""Reduce two public NIST passive spectra to relative powers. No raw dBm
calibration or transmitter identification is inferred. Usage in README."""

import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.request
import numpy as np

root = Path(__file__).resolve().parents[1]
data = Path(sys.argv[1]) if len(sys.argv) > 1 else root / ".cache" / "nist"
data.mkdir(parents=True, exist_ok=True)
base = "https://s3.amazonaws.com/nist-ics-wireless/measurements/passive_meas/NIST%20MachineShop/"
meta = {
    "doi": "https://doi.org/10.18434/T44S3N",
    "directory": base,
    "sha256": {},
    "run": "Loc1_MidSouth / 001",
    "date": "2015-04-07",
    "channels": [],
}
output = {"timeMs": [], "records": []}


def source(name):
    p = data / name
    if not p.is_file():
        print("Retrieving", name)
        urllib.request.urlretrieve(base + name, p)
    with p.open("rb") as f:
        meta["sha256"][name] = hashlib.file_digest(f, "sha256").hexdigest()
    return p


for i, (part, centres) in enumerate(
    [("one", [2412, 2437, 2462]), ("two", [5745, 5789.5, 5825])]
):
    fp = source("Loc1_MidSouth_freqs_" + str(i + 1) + ".txt").read_text()

    def number(name):
        return float(re.search(name + r"\s*=\s*([.\d]+)", fp)[1])

    count = int(number("trace pts"))
    freqs = np.linspace(number("start F"), number("stop F"), count) / 1e6
    step = freqs[1] - freqs[0]
    assert (
        abs(number("step F") - step * 1e6) < 1e-3
        and number("RBW") == 100000
        and "SAMP" in fp
    )
    timestamps = []
    powers = []
    with source("Loc1_MidSouth_r_" + part + "_001.csv").open() as f:
        for row in f:
            stamp, values = row.split(",", 1)
            timestamps.append(dt.datetime.strptime(stamp, "%I:%M:%S.%f %p %m/%d/%Y"))
            x = np.fromstring(values, dtype=float, sep=",")
            assert x.shape == (count,) and np.isfinite(x).all()
            powers.append(10 ** (x / 10))
    powers = np.array(powers)
    times = [round((t - timestamps[0]).total_seconds() * 1000) for t in timestamps]
    assert len(times) == 601 and np.min(np.diff(times)) > 0
    if i == 0:
        output["timeMs"] = times
    else:
        assert output["timeMs"] == times
    meta["median_interval_s"] = float(np.median(np.diff(times)) / 1000)
    meta["n"] = len(times)
    meta["span_s"] = times[-1] / 1000
    for centre in centres:
        # Same RBW along a sweep. Bin width differs from RBW. Integrate the
        # intersection length in MHz, including the two fractional end bins.
        def integral(a, b):
            overlap = np.maximum(
                0, np.minimum(freqs + step / 2, b) - np.maximum(freqs - step / 2, a)
            )
            assert abs(overlap.sum() - (b - a)) < 1e-7
            use = overlap > 0
            return powers[:, use] @ overlap[use]

        grid = np.linspace(centre - 10, centre + 10, 17)
        total = integral(grid[0], grid[-1])
        matrix = np.array([integral(l, h) for l, h in zip(grid[:-1], grid[1:])]).T
        assert np.allclose(total, matrix.sum(axis=1), rtol=1e-10, atol=0)
        # Relative to same-channel sweep median. Unknown calibration and
        # constant RBW cancel. Each cell uses its own temporal median.
        q = 10 * np.log10(total / np.median(total))
        bins = 10 * np.log10(matrix / np.median(matrix, axis=0))
        rec = dict(
            center=centre,
            rbwHz=number("RBW"),
            stepHz=number("step F"),
            sweepS=number("swp time"),
            bins=16,
            p05=float(np.quantile(q, 0.05)),
            p95=float(np.quantile(q, 0.95)),
            maximum=float(q.max()),
            above3=int((q > 3).sum()),
            above6=int((q > 6).sum()),
            above10=int((q > 10).sum()),
        )
        meta["channels"].append(rec)
        print(
            centre,
            np.round(rec["p95"], 3),
            np.round(rec["maximum"], 3),
            rec["above3"],
            rec["above6"],
            rec["above10"],
        )
        output["records"].append(
            dict(
                center=centre,
                deltaMilliDb=np.rint(q * 1000).astype(int).tolist(),
                subDeciDb=np.rint(bins * 10).astype(int).tolist(),
            )
        )
        for th in [3, 6, 10]:
            assert int((np.rint(q * 1000) > th * 1000).sum()) == rec["above" + str(th)]
(root / "results" / "nist-observation.json").write_text(
    json.dumps(meta, indent=2) + "\n"
)
(root / "src" / "nist.json").write_text(
    json.dumps(output, separators=(",", ":")) + "\n"
)
