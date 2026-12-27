"""An event registry and two aligned sensor histories, never a causal assignment."""

import numpy as np

from .common import (
    db,
    digest,
    export,
    mw,
    number,
    pct,
    read_csv,
    read_json,
    require,
    show,
)

EVENTS = {
    "freeze": "卡顿",
    "artifact": "花屏",
    "video_down": "图传中断",
    "rc_lost": "遥控失联",
    "unknown": "无法判定",
}


def clock(info, sync, audit, duration, manual_bound, onset_bound):
    pairs = read_csv(sync, "run_id,video_ms,rf_ms")
    require(
        len(pairs) == 5 and all(r["run_id"] == info["run"] for r in pairs),
        "Use the same run and all five direct markers",
    )
    video = np.array([number(r["video_ms"], 0, 3600000) for r in pairs])
    rf = np.array([number(r["rf_ms"], 0, 3600000) for r in pairs])
    require(
        np.all(np.diff(video) > 0) and np.all(np.diff(rf) > 0),
        "Sync rows are not ordered",
    )
    require(
        max(abs(rf - info["edges_ms"])) < 0.0011,
        "LED matching does not correspond to this raw capture",
    )
    if audit:
        require(manual_bound is None, "Do not override the LED audit")
        a = read_json(audit)
        require(
            a["source"] == "direct_wired_led"
            and a["run_id"] == info["run"]
            and a["n"] == 5,
            "LED audit run mismatch",
        )
        spans = np.asarray(a["brackets_video_ms"], float)
        require(
            spans.shape == (5, 2)
            and np.all(np.diff(spans, axis=1) > 0)
            and np.max(abs(spans.mean(axis=1) - video)) < 0.0011,
            "LED time brackets mismatch",
        )
        duration = (
            number(duration, 1000, 3600000, "video_ms")
            if duration is not None
            else (video[-1] - video[0]) / number(a["marker_coverage"], 0.8, 1)
        )
        require(
            abs((video[-1] - video[0]) / duration - a["marker_coverage"]) < 0.002,
            "Video duration does not match LED audit",
        )
        source = "led"
    else:
        require(
            duration is not None and manual_bound is not None,
            "Need sync_audit.json or manual video duration and marker error bound",
        )
        duration = number(duration, 1000, 3600000)
        source = "manual"
    cover = (video[-1] - video[0]) / duration
    require(
        cover >= 0.8 - 1e-10 and duration > video[-1],
        "LED span below 80% or outside video",
    )
    x = video - video.mean()
    rate = np.dot(x, rf - rf.mean()) / np.dot(x, x)
    intercept = rf.mean() - rate * video.mean()
    err = np.max(abs(rate * video + intercept - rf))
    require(
        abs(rate - 1) <= 0.002,
        "Clock rate mismatch >2000 ppm; verify real-time frame timestamps",
    )
    if audit:
        measured = max(spans[:, 1] - spans[:, 0]) * 0.5 * rate + number(
            a["additional_ms"], 0.000001, 50.0
        )
        require(
            abs(a["slope"] - rate) < 0.00001
            and abs(a["intercept_ms"] - intercept) < 0.02
            and measured <= a["minimum_sync_error_ms"] + 0.0011,
            "Inconsistent LED audit",
        )
        base = number(a["minimum_sync_error_ms"], 0.000001, 50.0)
    else:
        base = number(manual_bound, 0.000001, 50.0, "marker error")
    # Event bracket is distinct from clock calibration. Include frame picking and any remaining classification error.
    onset = number(onset_bound, 0.01, 1000, "onset bound")
    require(base + err <= 50, "Clock error >50ms; re-check timing")
    return dict(
        slope=float(rate),
        intercept_ms=float(intercept),
        duration_ms=duration,
        calibration=source,
        preview=a.get("preview") if audit else None,
        interval_ms=a.get("interval_ms") if audit else None,
        first_pts_ms=a.get("first_pts_ms") if audit else None,
        first_edge_video_ms=float(video[0]),
        coverage=float(cover),
        maximum_residual_ms=float(err),
        clock_bound_ms=float(base + err),
        event_bracket_ms=onset,
        total_bound_ms=float(base + err + onset * rate + 0.001),
        valid_rf_ms=[float(rf[0]), float(rf[-1])],
        sync_sha256=digest(sync),
        audit_sha256=digest(audit) if audit else None,
    )


def align(info, ev, clk, lag=None):
    entries = read_csv(ev, "run_id,start_video_ms,end_video_ms,event,review")
    ordered = []
    for j, r in enumerate(entries, 1):
        name = r["event"]
        review = r["review"]
        require(
            r["run_id"] == info["run"]
            and name in EVENTS
            and review in ("confirmed", "uncertain"),
            "Invalid event / review / run",
        )
        a, b = [
            number(r[k], 0, clk["duration_ms"] + 1.0, k)
            for k in ("start_video_ms", "end_video_ms")
        ]
        require(b > a, "Event interval must be positive")
        require(
            review != "confirmed" or name != "freeze" or b - a >= 249.9999,
            "Confirmed freezes require >=250 ms of delay",
        )
        ordered.append((a, b, name, review, j))
    bad = [(a, b) for a, b, k, r, j in ordered if k == "unknown" or r == "uncertain"]
    require(
        len({r[:3] for r in ordered}) == len(ordered),
        "Duplicate event type and interval",
    )
    if lag is not None:
        require(
            len(lag) == 2 and 0 <= lag[0] <= lag[1] <= 5000,
            "Require 0<=delay_low<=delay_high<=5000ms",
        )
    lo, hi = clk["valid_rf_ms"]
    err = clk["total_bound_ms"]
    rows = []
    for a, b, k, r, j in sorted(ordered):
        u, v = [z * clk["slope"] + clk["intercept_ms"] for z in (a, b)]
        flag = "aligned"
        if k == "unknown" or r == "uncertain":
            flag = "uncertain"
        elif a < 0.0001:
            flag = "left_censored"
        elif any(
            x <= a + err / clk["slope"] and y > a - err / clk["slope"] for x, y in bad
        ):
            flag = "masked"
        elif not lo <= u - err <= u + err <= hi:
            flag = "outside_sync"
        sound = flag == "aligned"
        end_in = lo <= v - err <= v + err <= hi
        # Preserve unsupported events without reporting extrapolated onset or a spurious match.
        pl = u - err - lag[1] if lag else None
        pr = u + err - lag[0] if lag else None
        allowed = bool(lag and sound and pl >= lo and pr <= hi and k != "rc_lost")
        rows.append(
            dict(
                run_id=info["run"],
                event_id=f"{info['run']}-E{j:04d}",
                event=k,
                review=r,
                status=flag,
                video_start_ms=a,
                video_end_ms=b,
                rf_start_ms=show(u) if sound else "",
                rf_end_ms=show(v) if sound and end_in else "",
                rf_onset_lo_ms=show(u - err) if sound else "",
                rf_onset_hi_ms=show(u + err) if sound else "",
                possible_input_lo_ms=show(pl) if allowed else "",
                possible_input_hi_ms=show(pr) if allowed else "",
                later_unknown=any(x < b and y > a for x, y in bad),
                clock_bound_ms=show(clk["clock_bound_ms"]),
                total_bound_ms=show(err),
            )
        )
    return rows


EVENT_FIELDS = "run_id,event_id,event,review,status,video_start_ms,video_end_ms,rf_start_ms,rf_end_ms,rf_onset_lo_ms,rf_onset_hi_ms,possible_input_lo_ms,possible_input_hi_ms,later_unknown,clock_bound_ms,total_bound_ms".split(
    ","
)
WINDOW_FIELDS = "run_id,event_id,band_ghz,window,requested_start_ms,requested_end_ms,support,start_ms,end_ms,rows,raw_fraction,calibrated_fraction,rc_blocked_fraction,conditional_fraction,m_mv_p10,m_mv_p50,m_mv_p90,m_dbm_energy_mean_total,m_dbm_max_total,s_dbm_energy_mean_cond,i_dbm_energy_mean_cond,sinr_db_median_cond,sinr_db_min_cond".split(
    ","
)


def mean_power(values):
    x = np.asarray(values)
    x = x[np.isfinite(x)]
    return show(db(mw(x).mean())) if len(x) else ""


def intervals(rows, clk, bands):
    lo, hi = clk["valid_rf_ms"]
    for e in rows:
        if e["status"] != "aligned":
            continue
        u = e["rf_start_ms"]
        v = e["rf_end_ms"]
        # Timing and sensor context only. Windows refer to display time unless explicitly labelled.
        for name, a, b in [
            ("before_2s", u - 2000, u),
            ("before_250ms", u - 250, u),
            ("onset_uncertainty", e["rf_onset_lo_ms"], e["rf_onset_hi_ms"]),
            ("after_250ms", u, u + 250),
            ("visible_event", u, v),
            ("delay_scenario", e["possible_input_lo_ms"], e["possible_input_hi_ms"]),
        ]:
            if a == "" or b == "":
                continue
            for band, z in bands.items():
                # Only complete 1 ms bins. Never silently replace a truncated window with a shorter one.
                sa = int(np.ceil(max(lo, a)))
                sb = int(np.floor(min(hi, b)))
                note = "inside" if a >= lo and b <= hi else "clipped"
                prefix = [
                    e["run_id"],
                    e["event_id"],
                    float(band) / 10,
                    name,
                    show(a),
                    show(b),
                ]
                if sb <= sa:
                    yield [
                        *prefix,
                        "no_full_bin",
                        "",
                        "",
                        0,
                        *([""] * (len(WINDOW_FIELDS) - 10)),
                    ]
                    continue
                ix = slice(sa, sb)
                m = z["m_mv"][ix]
                q = z["m_dbm"][ix]
                status = z["status"][ix]
                cond = status == "conditional"
                vals = z["sinr_db"][ix][cond]
                yield [
                    *prefix,
                    note,
                    sa,
                    sb,
                    sb - sa,
                    show(np.isfinite(m).mean()),
                    show(np.isfinite(q).mean()),
                    show((status == "own").mean())
                    if (z["r_gate"][ix] >= 0).any()
                    else "",
                    show(cond.mean()),
                    pct(m, 10),
                    pct(m),
                    pct(m, 90),
                    mean_power(q),
                    show(np.nanmax(q)) if np.isfinite(q).any() else "",
                    mean_power(z["s_dbm"][ix]),
                    mean_power(z["i_dbm"][ix]),
                    pct(vals),
                    pct(vals, 0),
                ]


def save_events(out, entries, clk, bands):
    export(
        out / "event-map.csv",
        EVENT_FIELDS,
        ([e[c] for c in EVENT_FIELDS] for e in entries),
    )
    export(out / "event-windows.csv", WINDOW_FIELDS, intervals(entries, clk, bands))
