"""Keep both observed bands separate. No inference about the active DJI channel."""

from pathlib import Path

import numpy as np

from .calib import gate_state, level, within_hull
from .common import (
    BANDS,
    PORTS,
    calibrated_range,
    db,
    digest,
    export,
    mw,
    read_json,
    require,
)
from .physics import solve
from .wire import BUSY, FRAME, LATE, load_capture

VALS = (
    "s_lo_dbm",
    "s_dbm",
    "s_hi_dbm",
    "i_lo_dbm",
    "i_dbm",
    "i_hi_dbm",
    "n_lo_dbm",
    "n_dbm",
    "n_hi_dbm",
    "sinr_lo_db",
    "sinr_db",
    "sinr_hi_db",
)
QUIET = ("quiet_d_dbm", "quiet_i_lo_dbm", "quiet_i_hi_dbm")
LABELS = {
    "relative": "仅 ADC 电压",
    "total_only": "仅总量",
    "own": "疑似遥控端发射",
    "guard": "转换边缘或门控不明",
    "no_air_witness": "没有机端参考",
    "no_air": "机端参考静默",
    "unqualified": "缺少分离验证",
    "bad_adc": "采样不合格",
    "out_of_range": "超出标定范围",
    "incompatible": "与假设冲突",
    "one_sided": "只有单边界",
    "wide": "误差范围过宽",
    "extrapolation": "超出验证范围",
    "drift": "空间比值失效",
    "conditional": "有条件估计",
    "nominal_outside": "中心解超界",
    "not_measured": "缺观测",
}


def process(raw, profile=None, channels=2, scene="field", rig=None):
    p = Path(raw)
    meta, d = load_capture(p)
    require(meta["kind"] != "usb_test", "TEST patterns are for validating USB only.")
    require(
        scene in ("field", "bench", "simulation")
        and (meta["kind"] == "simulation") == (scene == "simulation"),
        "Cannot mix simulated and captured runs",
    )
    require(
        channels in (2, 4, 6, 8),
        "Specify 2, 4, 6 or 8 in the documented connector order",
    )
    require(
        scene != "field" or channels <= 4,
        "Field runs support M or M+R only; no airborne installation",
    )
    cal = dict(levels={}, gates={}, split={})
    info = dict(
        run=meta["run"],
        seconds=meta["seconds"],
        kind=meta["kind"],
        scene=scene,
        rig=rig,
        channels=channels,
        raw_sha256=meta["raw_sha256"],
        rate=meta["rate"],
        step_ms=1,
        planes="external_band_sensors",
        quality={},
        active_link="unobserved",
        edges_ms=meta["edges_ms"],
    )
    if profile:
        cal = read_json(profile)
        cfg = cal["meta"]
        require(
            cfg["kind"] == scene and cfg["channels"] == channels and cfg["rig"] == rig,
            "Mismatch in scene, rig ID or number of channels",
        )
        require(cal["schema"] == 1, "Profile schema")
        require(
            not cal["split"]
            or (
                scene in ("bench", "simulation")
                and channels == 8
                and cfg["separation"] is True
            ),
            "No separation outside qualified bench",
        )
        info.update(
            quiet_basis={
                b: v["noise_m_basis"] for b, v in cal.get("quiet", {}).items()
            },
            profile=cfg["profile"],
            profile_hash=digest(profile),
            noise={b: v["noise_m_basis"] for b, v in cal["split"].items()},
        )
    k = meta["rate"] // 1000
    n = len(d) // k
    t = np.arange(n)
    invalid = (d["flags"] & (FRAME | BUSY | LATE)) != 0
    aerr = invalid.reshape(n, k).any(axis=1)
    sensors = {}
    gates = {}
    abs_p = {}
    rails = {}

    def pad(mask):
        # ±0.2 ms guard against missed edges / filter settling. Two-sided, not an online feature.
        ambiguous = (
            np.convolve(
                mask.astype(np.int16), np.ones(2 * (k // 5) + 1, dtype=np.int16), "same"
            )
            > 0
        )
        ambiguous[: k // 5] = True
        ambiguous[-(k // 5) :] = True
        return ambiguous

    for ix, port in enumerate(PORTS[:channels]):
        raw = d["v"][:, ix].astype(float)
        v = raw.reshape(n, k)
        rail = ((v <= 0) | (v >= 32761)).any(axis=1)
        rails[port] = rail
        sensors[port] = np.where(aerr | rail, np.nan, v.mean(axis=1) * 5000 / 32768)
        if port in cal["levels"]:
            q = level(raw, cal["levels"][port]).reshape(n, k)
            abs_p[port] = np.where(aerr | rail, np.nan, db(mw(q).mean(axis=1)))
        if port in cal["gates"] and not (port[0] == "A" and scene == "field"):
            z = gate_state(raw, cal["gates"][port])
            z[invalid] = -1
            # 1 = confidently active, 0 = confidently idle, -1 = unknown/guard.
            g = np.select([~pad(z != 0), ~pad(z != 1)], [0, 1], -1)
            ms = g.reshape(n, k)
            gates[port] = np.select(
                [(ms == 1).all(axis=1), (ms == 0).all(axis=1)], [1, 0], -1
            )
            if port[0] == "R":
                gates[port][(z.reshape(n, k) == 1).any(axis=1)] = 1
    bands = {}
    for band in BANDS:
        nan = np.full(n, np.nan)
        M, R, A, Y = (role + band for role in "MRAY")
        missing = np.full(n, -1)
        m = abs_p.get(M, nan)
        y = abs_p.get(Y, nan)
        r = gates.get(R, missing)
        a = gates.get(A, missing)
        state = np.full(n, "relative" if M not in abs_p else "total_only", dtype="U22")
        z = dict(
            m_mv=sensors[M],
            r_mv=sensors.get(R, nan),
            a_mv=sensors.get(A, nan),
            y_mv=sensors.get(Y, nan),
            m_dbm=m,
            y_dbm=y,
            r_gate=r,
            a_gate=a,
            **{f: nan.copy() for f in (VALS + QUIET)},
        )
        if R in gates:
            state[:] = "no_air_witness" if A not in gates else "unqualified"
            if A in gates:
                state[a < 0] = "guard"
                state[a == 0] = "no_air"
            state[r < 0] = "guard"
            state[r > 0] = "own"
        quiet = (a == 0) & (r == 0) & np.isfinite(m)
        z["quiet_d_dbm"][quiet] = m[quiet]
        condition = cal["split"].get(band, cal.get("quiet", {}).get(band))
        if condition and scene != "field":
            for key in ("m", "y"):
                if "noise_" + key + "_dbm" in condition:
                    info.setdefault("noise_ref", {})[key.upper() + band] = dict(
                        basis=condition["noise_" + key + "_basis"],
                        dbm=condition["noise_" + key + "_dbm"],
                        u_db=condition["u_noise_" + key + "_db"],
                    )
            nm, nM = calibrated_range(
                condition["noise_m_dbm"], condition["u_noise_m_db"]
            )
            ml, mh = calibrated_range(m, condition["u_m_db"])
            il = np.maximum(0, ml - nM)
            ih = mh - nm
            z["quiet_i_lo_dbm"][quiet] = db(il[quiet])
            z["quiet_i_hi_dbm"][quiet] = db(ih[quiet])
            state[quiet & (ih <= 0)] = "incompatible"
        if band in cal["split"]:
            require(
                R in gates
                and A in gates
                and M in abs_p
                and Y in abs_p
                and cal["verification"][band]["joint_usable"] >= 8,
                "Missing supporting calibrations",
            )
            active = (r == 0) & (a == 1)
            eligible = active & np.isfinite(m) & np.isfinite(y)
            state[active & ~eligible] = "out_of_range"
            ans = solve(m[eligible], y[eligible], cal["split"][band])
            state[eligible] = ans["status"]
            for key in VALS:
                z[key][eligible] = ans[key]
            # Independent-veto check: in marked quiet slots the two measured
            # interference bounds must be mutually compatible. Never fill active slots from quiet ones.
            yl, yh = calibrated_range(y, condition["u_y_db"])
            nly, nhy = calibrated_range(
                condition["noise_y_dbm"], condition["u_noise_y_db"]
            )
            bl, bh = mw(condition["b_db"])
            usable = quiet & np.isfinite(y) & (il > 0) & (yl > nhy)
            conflict = usable & ((yl - nhy > bh * ih) | (yh - nly < bl * il))
            # Design guard, not a false-positive guarantee or an online predictor.
            reject = (
                usable.sum() < 10 or conflict.sum() > 0 or np.any(quiet & (ih <= 0))
            )
            info.setdefault("quiet_check", {})[band] = dict(
                n=int(usable.sum()), mismatch=int(conflict.sum()), withheld=bool(reject)
            )
            if reject:
                state[active & eligible] = "drift"
                for key in VALS:
                    z[key][:] = np.nan
            else:
                h = cal["verification"][band]
                s = z["s_dbm"]
                i = z["i_dbm"]
                outside = (state == "conditional") & (
                    (s < h["s_min"])
                    | (s > h["s_max"])
                    | (i < h["i_min"])
                    | (i > h["i_max"])
                    | ((s - i) < h["sir_min"])
                    | ((s - i) > h["sir_max"])
                )
                outside |= (state == "conditional") & ~within_hull(
                    s, i, h["support_dbm"]
                )
                state[outside] = "extrapolation"
                for key in ("s_dbm", "i_dbm", "sinr_db"):
                    z[key][outside] = np.nan
        elif M in abs_p:
            state[(r != 1) & ~np.isfinite(m)] = "out_of_range"
        state[aerr | rails[M]] = "bad_adc"
        for key in VALS:
            z[key][state == "bad_adc"] = np.nan
        z["status"] = state
        bands[band] = z
        names, counts = np.unique(state, return_counts=True)
        info["quality"][band] = dict(
            ms=dict(zip(names.tolist(), counts.tolist())),
            usable_fraction=float(np.mean(state == "conditional")),
            total_calibrated_fraction=float(np.mean(np.isfinite(m))),
            raw_fraction=float(np.mean(np.isfinite(sensors[M]))),
        )
    info["invalid_adc_ms"] = int(aerr.sum())
    info["guard_us"] = 200
    info["calibrated_ports"] = list(cal["levels"])
    info["gated_ports"] = list(cal["gates"])
    return info, t, bands


def export_band(folder, t, z, band):
    headers = [
        "m_mv",
        "r_mv",
        "a_mv",
        "y_mv",
        "m_dbm",
        "y_dbm",
        "r_gate",
        "a_gate",
        *VALS,
        *QUIET,
    ]

    def generate():
        arrays = [np.round(z[key], 4).tolist() for key in headers]
        for k, items in enumerate(zip(*arrays)):
            yield (
                k,
                k + 1,
                z["status"][k],
                *("" if val != val else val for val in items),
            )

    export(
        folder / f"band-{band}.csv",
        ["start_ms", "end_ms", "status", *headers],
        generate(),
    )


def sample_cut(raw, out, start, end):
    m, d = load_capture(raw)
    require(
        0 <= start < end <= m["seconds"] * 1000 and end - start <= 5000,
        "Choose a raw interval up to 5 s",
    )
    s = d[(d["us"] >= start * 1000) & (d["us"] < end * 1000)]
    export(
        out,
        ["run_id", "us", "flags", *PORTS],
        (
            (m["run"], int(a), int(b), *c.tolist())
            for a, b, c in zip(s["us"], s["flags"], s["v"])
        ),
    )
