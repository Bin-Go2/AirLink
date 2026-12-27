"""Known-truth synthetic traces ONLY. No signal generation or device connection."""

import numpy as np

from .calib import SCHEMA, fit_profile
from .common import db, export, folder, mw, write_json
from .wire import FRAME, LED, READ, SYNTH, finalize, frames, mark_array


def make_demo(dst, rate=10000, drift=False):
    root = folder(dst)
    p = folder(root / "mock-bench-cal")
    run = "SIM_A3S"
    seconds = 12
    rng = np.random.default_rng(30272)

    # A deliberately well-conditioned synthetic bench. Real instruments can be worse.
    def code(z, eps=0.08):
        return np.clip(
            np.rint(4400 - 155 * (z + rng.normal(0.0, eps, size=np.shape(z)))), 1, 32500
        ).astype(np.int16)

    spec = dict(
        kind="simulation",
        channels=8,
        rig="MOCK8",
        profile="fixture",
        absolute=True,
        gating=True,
        separation=True,
        u_instrument_and_drift_db=0.15,
        ratio_guard_db=0.4,
        max_width_db=6,
        truth_error_db=0.08,
    )
    for name in (
        "level_evidence",
        "direction_evidence",
        "geometry",
        "holdout_reference",
        "noise_evidence",
        "incoherent_addition",
        "isolation_evidence",
        "before_after_reference",
    ):
        spec[name] = "SYNTHETIC ONLY"
    write_json(p / "protocol.json", spec)
    levels = []
    gates = []
    ratios = []
    noise = []
    validation = []
    for band, alpha, beta in [("24", -15.0, -0.4), ("58", -12.0, 0.6)]:
        for role in ["M", "Y"]:
            noise.append([role + band, "assumption", -83.0, 2.0, "synthetic"])
            for stage in ["fit", "check"]:
                for j, f in enumerate(
                    [2401, 2442, 2482] if band == "24" else [5727, 5788, 5848]
                ):
                    for k, z in enumerate([-55, -47, -39, -31, -23, -15, -7]):
                        levels.append(
                            [
                                role + band,
                                stage,
                                "lamp_" + stage + str(j),
                                f,
                                "wideband" if k % 2 else "mixture",
                                z,
                                code(z),
                            ]
                        )
        for role in ["A", "R"]:
            for stage in ["fit", "check"]:
                for truth, z in [("off", -48), ("on", -19)]:
                    for k in range(50):
                        gates.append(
                            [
                                role + band,
                                stage,
                                "gate_" + stage + str(k % 5),
                                truth,
                                code(z, 1.8),
                            ]
                        )
        for name, nom in [("S", alpha), ("I", beta)]:
            for stage in ["fit", "check"]:
                for k in range(20):
                    m = -18 - k % 12
                    ratios.append(
                        [
                            band,
                            stage,
                            "path_" + stage + str(k % 4),
                            name,
                            m,
                            m + nom + 0.09 * np.sin(k),
                        ]
                    )
        for j in range(105):
            sx = [-41.0, -37.0, -33.0, -29.0, -25.0, -21.0, -17.0][j // 15]
            ix = (
                sx
                + [-17, -15, -13, -11, -9, -7, -6, -4, -3, -1, 0.5, 1.0, 2, 4, 5][
                    j % 15
                ]
            )
            m = db(mw(sx) + mw(ix) + mw(-83.0))
            y = db(mw(sx + alpha) + mw(ix + beta) + mw(-83.0))
            validation.append(
                [band, "independent" + str(j % 5), code(m, 0.04), code(y, 0.04), sx, ix]
            )
    for k, v in zip(SCHEMA, [levels, gates, ratios, noise, validation]):
        export(p / (k + ".csv"), SCHEMA[k], v)
    fit_profile(p, root / "mock.json")
    n = seconds * rate
    step = 1000000 // rate
    trace = np.zeros(n, dtype=READ)
    trace["us"] = np.arange(n) * step
    trace["flags"] = SYNTH + LED * mark_array(n, step)
    t = trace["us"] * 1e-6
    trace["flags"][(t >= 5.4) & (t < 5.401)] |= FRAME
    truth = []
    for j, (band, a, b) in enumerate([("24", -15.0, -0.4), ("58", -12.0, 0.6)]):
        phase = (trace["us"] + 3000 * j) % 20000
        rc = (phase >= 16000) & (phase < 18000)
        air = phase < 13000
        s = -28.0 + 2.5 * np.sin(t * 2 + j) - 10.0 * ((t > 7.9) & (t < 8.52))
        i = (
            -36.0
            + 3.0 * np.cos(t * 3 + 2 * j)
            + 12.0 * ((t > 2.8 + 0.16 * j) & (t < 3.42))
            + 8.0 * ((t > 5.05) & (t < 5.39))
        )
        i = np.where((t > 6.0) & (t < 6.55), -75.0, i)
        actual_s = np.where(air, mw(s), 0.0)
        actual_i = mw(i)
        m = db(actual_s + actual_i + mw(-83) + mw(-12) * rc)
        y = db(actual_s * mw(a) + actual_i * mw(b) + mw(-83) + mw(-14) * rc)
        # Deliberately incompatible observation and overload
        y = np.where((t > 9.25) & (t < 9.5) & (air | drift), m + 6.0, y)
        m = np.where((t > 9.9) & (t < 10.05), -4.0, m)
        ports = trace["v"]
        ports[:, j] = code(m)
        ports[:, j + 2] = code(np.where(rc, -19, -48), 1.0)
        ports[:, j + 4] = code(np.where(air, -19, -48), 1.0)
        ports[:, j + 6] = code(y)
        sxx = db(actual_s.reshape(-1, rate // 1000).mean(axis=1))
        ixx = db(actual_i.reshape(-1, rate // 1000).mean(axis=1))
        truth.extend(
            (band, k, round(v, 5) if np.isfinite(v) else "", round(w, 5))
            for k, (v, w) in enumerate(zip(sxx, ixx))
        )
    d = folder(root / "raw")
    with (d / "raw.rf8").open("xb") as f:
        for packet in frames(trace, step):
            f.write(packet)
    meta = finalize(d, run, seconds, rate, "simulation")
    export(root / "truth.csv", "band,start_ms,s_dbm,i_dbm", truth)

    def video(ms):
        return (ms + 140.0) / 1.0001

    export(
        root / "sync.csv",
        "run_id,video_ms,rf_ms",
        [(run, round(video(ms), 6), ms) for ms in meta["edges_ms"]],
    )
    events = [
        (0, 360, "freeze", "confirmed"),
        (3104, 3530, "freeze", "confirmed"),
        (5270, 5330, "artifact", "confirmed"),
        (6900, 7230, "unknown", "uncertain"),
        (8250, 8870, "video_down", "confirmed"),
        (8530, 9130, "rc_lost", "confirmed"),
        (9430, 9690, "freeze", "confirmed"),
        (11410, 11700, "freeze", "confirmed"),
    ]
    export(
        root / "events.csv",
        "run_id,start_video_ms,end_video_ms,event,review",
        [
            (run, max(0, round(video(a), 6)) if a else 0, round(video(b), 6), c, d)
            for a, b, c, d in events
        ],
    )
    return root
