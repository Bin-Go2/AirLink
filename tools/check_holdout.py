"""Independent window-power and holdout check with unequal observation lengths.
The synthetic receiver sees a stationary, pulsating source. Its accumulated
energy is evaluated analytically over each window, independently of the
simulator's radio slots, window splitting code and carrier weighting arrays.
"""

import csv
import json
import math
import random
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
source = json.loads((ROOT / "examples/scene0.json").read_text())["sources"][0]
cfg = json.loads((ROOT / "examples/scene4.json").read_text())
events = [[i * 0.071 + 0.003, i * 0.071 + 0.023] for i in range(845)]
cfg["sources"] = [
    dict(
        source,
        center=2440,
        bw=20,
        exponent=2,
        extraLoss=0,
        x=0,
        y=50,
        z=1.6,
        leakageDb=24,
        windows=events,
    )
]
cfg["traces"][0] = dict(
    name="excluded",
    center=2440,
    bw=20,
    direction="down",
    points=[dict(t=t, signal=-11, disturbance=-55) for t in (0, 60)],
)
cfg["traces"][1] = dict(
    name="excluded",
    center=5800,
    bw=20,
    direction="down",
    points=[dict(t=t, signal=-10, disturbance=-54) for t in (0, 60)],
)


def friis(mhz, distance):
    return (299792458 / (4 * math.pi * mhz * 1e6 * distance)) ** 2


def db(x):
    return 10 * math.log10(x) if x > 0 else -math.inf


def intersect(t, dt, a, b):
    return max(0, min(t + dt, b) - max(t, a))


# Scalar discrete energy for the moving signal. Freeze each Friis gain at
# the slot start. No interpolation of adjacent dB values is involved.
def predict(t, dt, mhz):
    k = 1.380649e-23
    n = 1e3 * k * 290 * 20e6 * 10**0.6
    on = math.fsum(intersect(t, dt, a, b) for a, b in events)
    q = 10 ** (-2.4)
    received = (
        10 ** (source["eirp"] / 10) * friis(2440, 50) * (1 - q + q * 10 ** (-3.2))
    )
    i = received * on / dt if mhz == 2440 else 0
    ps = (
        10**1.9
        * math.fsum(
            intersect(t, dt, j / 50, (j + 1) / 50) * friis(mhz, 100 + 15 * j / 50)
            for j in range(3000)
        )
        / dt
    )
    return [db(ps), db(i + n), db(i), db(n), db(ps / (i + n))]


def check():
    rng = random.Random(3752)
    with tempfile.TemporaryDirectory() as d:
        folder = Path(d)
        scene = folder / "scene.json"
        scene.write_text(json.dumps(cfg))
        windows = folder / "windows.csv"
        with windows.open("w") as f:
            writer = csv.writer(f)
            writer.writerow(
                [
                    "time_s",
                    "duration_s",
                    "direction",
                    "freq_mhz",
                    "bw_mhz",
                    "signal_dbm",
                    "i_plus_n_dbm",
                    "decoded",
                ]
            )
            t = 0
            while t < 60000000:
                dt = min(60000000 - t, rng.randint(3130, 342215))
                for mhz in (2440, 5800):
                    writer.writerow([t / 1e6, dt / 1e6, "down", mhz, 20, -75, -92, 1])
                t += dt
        subprocess.run(
            ["node", ROOT / "dist/holdout.mjs", scene, windows, folder],
            capture_output=True,
            check=True,
        )
        assert json.loads((folder / "prediction-scene.json").read_text())["traces"] == [
            None,
            None,
        ]
        summary = json.loads((folder / "holdout-summary.json").read_text())
        assert summary["bypassed"] == 2
        keys = [
            "signal_dbm",
            "i_plus_n_dbm",
            "interference_dbm",
            "noise_dbm",
            "sinr_db",
        ]
        maximum = {k: 0.0 for k in keys}
        zero = 0
        with (folder / "holdout-residuals.csv").open(encoding="utf-8-sig") as f:
            rows = list(csv.DictReader(f))
        assert len(rows) == summary["groups"]["all"]["count"]
        for row in rows:
            t, dt, mhz = [float(row[k]) for k in ["time_s", "duration_s", "freq_mhz"]]
            for k, target in zip(keys, predict(t, dt, mhz)):
                val = float(row["predicted_" + k])
                if target == -math.inf:
                    assert val == target and k == "interference_dbm", (
                        t,
                        dt,
                        k,
                        val,
                        target,
                    )
                    zero += 1
                else:
                    assert math.isfinite(val) and abs(val - target) < 1e-7, (
                        t,
                        dt,
                        k,
                        val,
                        target,
                    )
                    maximum[k] = max(maximum[k], abs(val - target))
        return dict(
            status="pass",
            method="analytic co-channel pulse intersections and Friis power on a moving 60 s route",
            excluded_replays=2,
            windows=len(rows),
            zero_interference_windows=zero,
            max_abs_error_db=maximum,
        )


if __name__ == "__main__":
    report = check()
    print(json.dumps(report, indent=2))
    (ROOT / "results/independent-holdout.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )
