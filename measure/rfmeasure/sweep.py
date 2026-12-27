"""Passive RX filter audit for a real Touchstone 1.x two-port sweep.
Only sample-domain metrics. Measured dynamic range and stopband coverage
are independent checks; no output asserts receiver-wide effective ENBW.
"""

from pathlib import Path

import numpy as np

from .common import db, digest, mw, number, require, write_json

RANGES = {"24": (2400.0, 2483.5), "51": (5170.0, 5250.0), "58": (5725.0, 5850.0)}


def touchstone(path):
    scale = {"HZ": 1e-6, "KHZ": 1e-3, "MHZ": 1.0, "GHZ": 1000.0}
    mode = None
    points = []
    for count, s in enumerate(
        Path(path).read_text(encoding="utf-8-sig", errors="replace").splitlines(), 1
    ):
        s = s.split("!", 1)[0].strip().upper()
        if not s:
            continue
        fields = s.split()
        if s.startswith("#"):
            require(mode is None and not points, "Repeated Touchstone options")
            fields = s[1:].split()
            require(
                len(fields) == 5
                and fields[0] in scale
                and fields[1] == "S"
                and fields[2] in ("DB", "MA", "RI")
                and fields[3] == "R"
                and float(fields[4]) == 50.0,
                "Use Touchstone 1.x with an explicit S, RI/MA/DB, R 50 header",
            )
            unit = scale[fields[0]]
            mode = fields[2]
        else:
            require(
                mode and len(fields) == 9,
                f"Require one complete 2-port row (f S11 S21 S12 S22) per line: {count}",
            )
            nums = [float(s) for s in fields]
            require(np.isfinite(nums).all() and nums[0] > 0, "Bad S2P numeric data")
            f = nums[0] * unit
            require(
                not points or f > points[-1][0],
                "Ascending frequency required; do not duplicate the ends of spans",
            )

            def power(z, w, mode=mode):
                if mode == "RI":
                    return z * z + w * w
                if mode == "DB":
                    return float(mw(z))
                require(z >= 0, "Invalid magnitude")
                return z * z

            points.append([f, power(*nums[1:3]), power(*nums[3:5])])
    require(len(points) >= 5, "No usable two-port sweep")
    f, s11, g = np.array(points).T
    require(
        np.isfinite(g).all() and np.isfinite(s11).all() and 0 < g.max() < 1e10,
        "Check measurement units or cable orientation",
    )
    return f, s11, g


def integrate(f, t):
    return float(np.sum(0.5 * (t[1:] + t[:-1]) * np.diff(f)))


def part(f, g, lo, hi):
    require(f[0] <= lo and f[-1] >= hi, "Sweep must cover requested band")
    x = np.r_[lo, f[(f > lo) & (f < hi)], hi]
    v = np.interp(x, f, g)
    # Also detect very coarse segments where only a small piece intersects the band.
    span = np.diff(f)[(f[1:] > lo) & (f[:-1] < hi)]
    return x, v, float(np.max(span))


def metrics(f, s11, g, band, margin=None, spare=1.0):
    lo, hi = RANGES[band]
    x, signal, h = part(f, g, lo, hi)
    _, z, _ = part(f, s11, lo, hi)
    require(signal.min() > 0, "Zero throughput inside requested band")
    peak = signal.max()
    worst = signal.min()
    all_area = integrate(f, g)
    in_area = integrate(x, signal)
    result = {
        "band": band,
        "target_mhz": [lo, hi],
        "sweep_mhz": [float(f.min()), float(f.max())],
        "points": len(f),
        "largest_step_in_target_mhz": h,
        "target_gain_db_min_max": [float(db(worst)), float(db(peak))],
        "ripple_db": float(db(peak / worst)),
        "min_return_loss_db": float(-db(z.max())) if z.max() > 0 else None,
        "in_target_normalized_area_mhz": in_area / peak,
        "swept_normalized_area_mhz": all_area / peak,
        "flat_psd_fraction_outside_target": float(max(0, 1 - in_area / all_area)),
        "other_bands": {},
        "interpretation": "S21, normalised to peak in target. Swept region only. Not the overall receiver ENBW.",
        "warnings": [],
    }
    warnings = result["warnings"]
    if h > 1.00001:
        warnings.append("Repeat passband sweep at <=1 MHz step")
    if f[0] > lo - 50 or f[-1] < hi + 50:
        warnings.append("Measure both skirts and wider stopbands")
    if np.max(np.diff(f)) > 5.00001:
        warnings.append("Coarse stopband samples can miss leaks and distort integral")
    if peak > mw(0.5):
        warnings.append("Check fixture reference, passive gain seems too high")
    if result["ripple_db"] > 2:
        warnings.append(
            "Target ripple >2 dB. One calibration may not cover all signals"
        )
    if result["flat_psd_fraction_outside_target"] > 0.1:
        warnings.append("Over 10% of projected flat-spectrum power is out of target")
    if g[0] / peak > 0.001 or g[-1] / peak > 0.001:
        warnings.append("At least one sweep endpoint is within 30 dB of passband")
    if margin is not None:
        ratio = number(margin, -100, 160, "blocker excess dB")
        budget = number(spare, 0.001, 3, "allowed power bias dB")
        need = ratio - float(db(mw(budget) - 1))
        result.update(blocker_excess_db=ratio, bias_db=budget, min_rejection_db=need)
    for key, (u, v) in RANGES.items():
        if key == band:
            continue
        if f[0] > u or f[-1] < v:
            result["other_bands"][key] = None
            warnings.append("Band " + key + " was not fully checked")
            continue
        t, o, step = part(f, g, u, v)
        rej = float(db(worst / o.max())) if o.max() > 0 else None
        result["other_bands"][key] = {
            "max_step_mhz": step,
            "minimum_sampled_rejection_db": rej,
        }
        if rej is None or step > 1.00001:
            warnings.append("Check VNA floor or narrow leaks at " + key)
        if margin is not None and (rej is None or rej < need):
            warnings.append("Insufficient evidence for blocker budget at " + key)
    return result


def audit(source, band, out, margin=None, spare=1.0):
    a = metrics(*touchstone(source), band, margin, spare)
    a.update(sha256=digest(source))
    write_json(out, a)
    print("Measured target gain range (dB)", a["target_gain_db_min_max"])
    print(
        "Normalized area over measured sweep (MHz)",
        round(a["swept_normalized_area_mhz"], 3),
    )
    for w in a["warnings"]:
        print("Review:", w)
    return a
