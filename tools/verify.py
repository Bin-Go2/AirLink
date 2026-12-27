"""Black-box cross-check of the distributed Node CLI using NumPy.
No TypeScript implementation, fitted data, or internal numerical helpers are imported.
Usage: python3 tools/verify.py [optional persistent output folder for raw runs].
"""

import json, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
C = 299792458.0
K = 1.380649e-23


def db(x):
    return 10 * np.log10(x)


def mw(x):
    return 10 ** (x / 10)


checks = {}


def verify(k, delta, tol):
    err = float(np.max(np.abs(np.asarray(delta))))
    if not np.isfinite(err) or err > tol:
        raise AssertionError((k, err, tol))
    checks[k] = max(checks.get(k, 0), err)


def validate_case(scenario, out):
    case = out / scenario
    key = scenario if scenario.isdecimal() else "examples/" + scenario + ".json"
    subprocess.run(
        ["node", str(ROOT / "dist/airlink.mjs"), key, str(case), "0", "10.0"],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=ROOT,
    )
    cfg = json.loads((case / "scenario.json").read_text())
    stats = json.loads((case / "summary.json").read_text())["summary"]
    alloc = json.loads((case / "attribution.json").read_text())
    mandatory = cfg["service"]
    load = mandatory["videoMbps"]
    end = cfg["track"][-1]["t"]
    verify(
        "allocated_seconds",
        sum(u["shareS"] for u in alloc["components"])
        + alloc["weakS"]
        - end * stats[cfg["policy"]]["outage"],
        1e-7,
    )
    verify(
        "route_duration_s",
        alloc["okS"] + alloc["weakS"] + alloc["interferenceS"] - end,
        1e-8,
    )
    n_frames = 0
    sv = []
    for p in ["low", "high", "auto"]:
        m = stats[p]
        data = pd.read_csv(case / (p + ".csv"), encoding="utf-8-sig")
        col = lambda k: data[k].to_numpy()
        t, dt = col("time_s"), col("dt_s")
        n_frames += len(t)
        verify("end_time_s", t[-1] + dt[-1] - end, 1e-9)
        verify("tick_s", np.diff(t) - dt[:-1], 1e-8)
        f = col("center_mhz") * 1e6
        bw = col("bw_mhz") * 1e6
        A, B = cfg["bands"]
        nf = np.where(f < 3e9, A["nfGround"], B["nfGround"])
        n = 1000 * K * (cfg["channel"]["noiseTemp"] + 290 * (mw(nf) - 1)) * bw
        s = col("signal_dbm")
        i = mw(col("interference_dbm"))
        assert np.isfinite(i).all()
        verify("noise_db", db(n) - col("noise_dbm"), 1.2e-8)
        verify("sinr_db", s - db(n + i) - col("sinr_db"), 1.2e-8)
        verify("snr_db", s - db(n) - col("snr_db"), 1.2e-8)
        verify(
            "capacity_mbps",
            bw / 1e6 * np.log2(1 + mw(col("effective_db"))) - col("capacity_mbps"),
            1e-7,
        )
        # Reconstruct from waypoints, no reuse of projected distance or velocity
        # columns from the engine. The right derivative applies at a knot.
        way = np.array([[v[k] for k in ("t", "x", "y", "z")] for v in cfg["track"]])
        u = np.stack([np.interp(t, way[:, 0], w) for w in way[:, 1:].T], axis=1)
        g = np.array([cfg["ground"][key] for key in "xyz"])
        r = np.linalg.norm(u - g, axis=1)
        vel = np.diff(way[:, 1:], axis=0) / np.diff(way[:, 0])[:, None]
        seg = np.searchsorted(way[:, 0], t, side="right") - 1
        fd = -np.sum(vel[seg] * (u - g), axis=1) * f / (r * C)
        verify("slant_m", col("distance_m") - r, 2e-8)
        verify("direct_doppler_hz", col("doppler_hz") - fd, 1e-8)
        if scenario in ("2", "4"):
            fs = 20 * np.log10(4 * np.pi * f * r / C)
            gain = (
                np.where(
                    f < 3e9,
                    A["groundGain"] + A["airEirp"],
                    B["groundGain"] + B["airEirp"],
                )
                - cfg["antenna"]["miscLoss"]
            )
            verify("path_loss_db", col("large_scale_loss_db") - fs, 2e-8)
            assert np.all(i == 0)
            if scenario == "4":
                verify("friis_db", s - (gain - fs), 2e-8)
                sv.append(s)
            else:
                # Full complex two-ray reference. Geometric reflection by
                # an image source. Use complex sqrt and direct exponentials.
                cfgc = cfg["channel"]
                image = g * np.array([1, 1, -1])
                rr = np.linalg.norm(u - image, axis=1)
                sg = (u[:, 2] + g[2]) / rr
                eps = cfgc["groundEps"] - 1j * cfgc["conductivity"] / (
                    2 * np.pi * f * 8.8541878128e-12
                )
                q = np.sqrt(eps - 1 + sg**2)
                z = sg if cfgc["polarization"] == "TE" else eps * sg
                gamma = (z - q) / (z + q)
                rough = np.exp(-2 * (2 * np.pi * f * cfgc["roughness"] * sg / C) ** 2)
                delay = (rr - r) / C
                M = cfgc["bins"]
                tone = f[:, None] + bw[:, None] * ((np.arange(M) + 0.5) / M - 0.5)
                b = gamma * rough * r / rr
                h = 1 + b[:, None] * np.exp(-2j * np.pi * tone * delay[:, None])
                integrated = np.mean(np.abs(h) ** 2, axis=1)
                verify("two_ray_signal_db", s - (gain - fs + db(integrated)), 5e-7)
                # Closed integral over a continuum of rectangular-spectrum tones
                exact = (
                    1
                    + abs(b) ** 2
                    + 2
                    * np.real(b * np.exp(-2j * np.pi * f * delay))
                    * np.sinc(bw * delay)
                )
                verify(
                    "max_difference_to_continuous_integral_db",
                    db(integrated / exact),
                    0.01,
                )
        verify(
            "outage_fraction",
            np.average(col("outage_fraction"), weights=dt) - m["outage"],
            1e-8,
        )
        verify(
            "avg_rate_mbps",
            np.average(col("service_mbps"), weights=dt) - m["meanRate"],
            1e-8,
        )
        verify(
            "power_average_S_db", db(np.average(mw(s), weights=dt)) - m["avgS"], 1e-8
        )
        if i.any():
            verify(
                "power_average_I_db", db(np.average(i, weights=dt)) - m["avgI"], 1e-8
            )
        # Recover departures from backlog before service and incoming data.
        queue = load * col("queue_age_ms") / 1000
        work = np.r_[0, queue[:-1]] + dt * load
        departed = np.minimum(work, col("service_mbps") * dt)
        expired = work - departed - queue
        verify("expired_mbit", expired - col("expired_mbit"), 1e-8)
        verify("delivered_mbit", np.sum(departed) - m["delivered"], 1e-6)
        verify(
            "conserved_mbit",
            m["queued"] + m["delivered"] + load * end * m["lost"] - load * end,
            1e-6,
        )
        if (
            np.min(queue) < 0
            or np.max(queue) > load * mandatory["deadlineMs"] / 1000 + 1e-9
        ):
            raise AssertionError("queue domain")
    if scenario == "4":
        verify(
            "equal_power_penalty_db", sv[0] - sv[1] - 20 * np.log10(5800 / 2440), 2e-8
        )
    taps = pd.read_csv(case / "rays.csv")
    tones = pd.read_csv(case / "tones.csv")
    offset = tones.freq_mhz.to_numpy() - tones.freq_mhz.mean()
    h = (
        np.exp(
            -2j * np.pi * offset[:, None] * taps.excess_ns.to_numpy()[None, :] / 1000
        )
        @ (taps.re + 1j * taps.im).to_numpy()
    )
    verify("complex_h_absolute", h - (tones.h_re + 1j * tones.h_im).to_numpy(), 5e-8)
    return n_frames, stats["low"]


def main(out):
    rows = {}
    stats = {}
    for c in ["0", "1", "2", "3", "4", "5", "sync", "alternate", "short", "long"]:
        rows[c], stats[c] = validate_case(c, out)
        print(c, rows[c], flush=True)
    verify("equal_mean_I_db", stats["sync"]["avgI"] - stats["alternate"]["avgI"], 1e-9)
    verify("coincident_outage", stats["sync"]["outage"] - 0.5, 1e-9)
    verify("alternating_outage", stats["alternate"]["outage"] - 1, 1e-9)
    assert stats["short"]["lost"] == 0 and stats["long"]["lost"] > 0.04
    data = dict(
        status="pass",
        cases=len(rows),
        rows_by_case=rows,
        all_policy_rows=sum(rows.values()),
        max_abs_error=checks,
    )
    print(json.dumps(data, indent=2))
    (ROOT / "results" / "independent-check.json").write_text(
        json.dumps(data, indent=2) + "\n"
    )


if __name__ == "__main__":
    if len(sys.argv) > 1:
        main(Path(sys.argv[1]).resolve())
    else:
        with tempfile.TemporaryDirectory() as d:
            main(Path(d))
