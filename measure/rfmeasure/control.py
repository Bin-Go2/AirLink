"""Descriptive controls. Independent of the RF values, no labels imputed.
A window before the earliest plausible display onset is compared with the
closest clean time on each side, using a fixed step and annotations only.
No interference/fault classification or direction is inferred here.
"""

import numpy as np

from .common import export, pct, show

HEADER = "run_id,event_id,event,band_ghz,role,status,start_ms,end_ms,offset_ms,m_valid_fraction,m_p10_mv,m_p50_mv,m_p90_mv,r_valid_fraction,r_p10_mv,r_p50_mv,r_p90_mv,m_energy_dbm_total,rc_flagged_fraction,conditional_fraction,delta_m_p50_mv,delta_r_p50_mv,delta_total_db"
PERIOD = 250
EXCLUDE = 2000
HORIZON = 30000


def stats(z, lo, hi):
    features = {}
    section = slice(lo, hi)
    for k in ("m", "r"):
        data = z[k + "_mv"][section]
        frac = np.isfinite(data).mean()
        features[k + "_valid_fraction"] = frac
        for q in (10, 50, 90):
            if frac >= 0.9:
                features[k + "_p" + str(q) + "_mv"] = pct(data, q)
    # Absolute comparison is allowed only if every calibrated sample is valid.
    d = z["m_dbm"][section]
    if np.isfinite(d).all():
        features["m_energy_dbm_total"] = 10 * np.log10(np.power(10.0, d * 0.1).mean())
    gate = z["r_gate"][section]
    if (gate >= 0).all():
        features["rc_flagged_fraction"] = (gate == 1).mean()
    features["conditional_fraction"] = (z["status"][section] == "conditional").mean()
    return features


def matching(rows, clk, bands):
    """One before-onset window and up to two controls, with full-window exclusion."""
    begin, end = clk["valid_rf_ms"]
    err = clk["total_bound_ms"]

    def start(row):
        return row["video_start_ms"] * clk["slope"] + clk["intercept_ms"] - err

    def finish(row):
        return row["video_end_ms"] * clk["slope"] + clk["intercept_ms"] + err

    masks = [(start(r), finish(r)) for r in rows]

    def clean(x, y, extra, skip=None):
        return all(
            idx == skip or (x >= v + extra or y <= u - extra)
            for idx, (u, v) in enumerate(masks)
        )

    for idx, event in enumerate(rows):
        if event["status"] != "aligned":
            continue
        hi = int(np.floor(start(event)))
        lo = hi - PERIOD
        status = "ok" if lo >= begin else "outside_sync"
        if not clean(lo, hi, 0, idx):
            status = "other_event"
        windows = [("pre", lo, hi, 0, status)]
        if status == "ok":
            for direction, role in ((-1, "control_earlier"), (1, "control_later")):
                for ms in range(PERIOD, HORIZON + PERIOD, PERIOD):
                    offset = ms * direction
                    x = lo + offset
                    y = hi + offset
                    if x < begin or y > end:
                        break
                    if clean(x, y, EXCLUDE):
                        windows.append((role, x, y, offset, "ok"))
                        break
                if windows[-1][0] != role:
                    windows.append((role, None, None, None, "no_control"))
        for band, z in bands.items():
            pre = None
            for role, x, y, offset, label in windows:
                item = dict(
                    run_id=event["run_id"],
                    event_id=event["event_id"],
                    event=event["event"],
                    role=role,
                    band_ghz=float(band) / 10,
                    status=label,
                    start_ms=x,
                    end_ms=y,
                    offset_ms=offset,
                )
                if label == "ok":
                    v = stats(z, x, y)
                    if v["m_valid_fraction"] < 0.9:
                        item["status"] = "coverage_low"
                    if role == "pre":
                        pre = v
                    else:
                        for key, field in [
                            ("m_p50_mv", "delta_m_p50_mv"),
                            ("r_p50_mv", "delta_r_p50_mv"),
                            ("m_energy_dbm_total", "delta_total_db"),
                        ]:
                            if key in pre and key in v:
                                v[field] = pre[key] - v[key]
                    item.update({k: show(val) for k, val in v.items()})
                yield [item.get(key, "") for key in HEADER.split(",")]


def write_controls(out, rows, clk, bands):
    export(out / "matched-controls.csv", HEADER, matching(rows, clk, bands))
