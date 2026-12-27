"""Paired, bracketed voltage checks. This module has no RF attribution logic."""

import numpy as np

from .common import PORTS, export, folder, require, show, write_json
from .wire import BUSY, FRAME, LATE, LED, load_capture

ROLES = ("load_before", "ambient_before", "linked", "ambient_after", "load_after")


def inspect(raw, channels):
    meta, d = load_capture(raw)
    require(meta["kind"] == "capture", "Use ordinary ADC-mode captures only")
    step = meta["rate"] // 1000
    flags = d["flags"]
    invalid = ((flags & (LATE | BUSY | FRAME)) != 0).reshape(-1, step).any(axis=1)
    first_led = (flags[::step] & LED) > 0
    rises = np.flatnonzero(first_led & ~np.r_[False, first_led[:-1]])
    require(len(rises) == 5, "Need all five light markers")
    values = {}
    light = {}
    for j, port in enumerate(PORTS[:channels]):
        col = d["v"][:, j].reshape(-1, step)
        bad = invalid | ((col <= 0) | (col >= 32761)).any(axis=1)
        mv = col.mean(axis=1) * (5000.0 / 32768)
        mv[bad] = np.nan
        # Use a baseline on both sides of the LED pulse to cancel a linear drift.
        # Nominal light interval [0,150) ms. Sample all three regions symmetrically.
        jumps = []
        for t in rises:
            pre = mv[t - 65 : t - 15]
            mid = mv[t + 50 : t + 100]
            post = mv[t + 165 : t + 215]
            if len(post) == 50 and len(pre) == 50 and len(mid) == 50:
                jumps.append(
                    float(np.median(mid) - 0.5 * (np.median(pre) + np.median(post)))
                )
            else:
                jumps.append(np.nan)
        values[port] = mv
        light[port] = jumps
    return meta, values, light


def high(v):
    return np.percentile(v, 99.5)


def baseline(paths, out, channels, polarity):
    require(
        len(paths) == 5 and channels in (2, 4, 6, 8),
        "Use five sessions and 2, 4, 6 or 8 ports",
    )
    require(polarity in ("rising", "falling"), "Confirm polarity first")
    sign = 1 if polarity == "rising" else -1
    profiles = {}
    counts = []
    leds = []
    lengths = set()
    for role, path in zip(ROLES, paths):
        meta, signals, jumps = inspect(path, channels)
        item = {k: meta[k] for k in ("run", "seconds", "rate", "raw_sha256")}
        lengths.add((item["rate"], item["seconds"]))
        require(len(lengths) == 1, "Match capture durations and sample rates")
        for prev in profiles.values():
            require(
                item["run"] != prev[0]["run"]
                and item["raw_sha256"] != prev[0]["raw_sha256"],
                "Reused session ID or identical raw trace",
            )
        profiles[role] = (item, signals)
        for name, v in signals.items():
            w = v[np.isfinite(v)]
            pp = np.percentile(w, [0.5, 50, 99.5]) if w.size else [np.nan] * 3
            jj = np.asarray(jumps[name])
            valid = jj[np.isfinite(jj)]
            counts.append(
                [
                    role,
                    item["run"],
                    name,
                    len(v),
                    w.size,
                    len(v) - w.size,
                    *[show(x) for x in pp],
                    valid.size,
                    show(np.median(valid) if valid.size else np.nan),
                ]
            )
            leds.extend(
                [role, item["run"], name, j + 1, show(a)] for j, a in enumerate(jj)
            )
    detail = []
    for port in PORTS[:channels]:
        z = [sign * profiles[r][1][port] for r in ROLES]
        if not all(np.isfinite(x).all() for x in z):
            reason = "invalid_ms"
        elif any(np.ptp(x) == 0 for x in z):
            reason = "flat_trace"
        else:
            reason = "inspect_only"
        if reason != "inspect_only":
            detail.append([port, reason] + [""] * 8)
            continue
        a, b, x, c, d = z
        # Do not pool across sessions. Retain each side, then use the larger
        # oriented background quantile for a descriptive comparison only.
        floor = max(high(a), high(d))
        ambient = max(high(b), high(c))
        med = np.median
        row = (
            med(d) - med(a),
            med(c) - med(b),
            high(x) - floor,
            high(x) - ambient,
            np.mean(b > ambient),
            np.mean(x > ambient),
            np.mean(c > ambient),
            np.mean(x > floor),
        )
        detail.append([port, reason, *[show(v, 6) for v in row]])
    dest = folder(out)
    export(
        dest / "sessions.csv",
        "stage,run_id,port,total_ms,valid_ms,bad_ms,p005_mv,median_mv,p995_mv,valid_led_comparisons,led_median_delta_mv",
        counts,
    )
    export(dest / "led.csv", "stage,run_id,port,flash,led_delta_mv", leds)
    export(
        dest / "compare.csv",
        "port,status,load_drift_mv,ambient_drift_mv,linked_high_minus_load_mv,linked_high_minus_ambient_mv,before_above_ambient,linked_above_ambient,after_above_ambient,linked_above_load",
        detail,
    )
    write_json(
        dest / "checks.json",
        {
            "sessions": {k: x[0] for k, x in profiles.items()},
            "polarity": polarity,
            "channels": channels,
            "units": "mV and fractions of 1 ms bins. Positive comparison shifts point toward more RF at declared polarity.",
            "note": "No dBm, noise, direction, S, I, occupancy, or proof of detection. Inspect the load and ambient trends before use.",
        },
    )
    print(
        "Voltage diagnostics only. Inspect",
        dest / "sessions.csv",
        dest / "compare.csv",
        dest / "led.csv",
    )
    return detail
