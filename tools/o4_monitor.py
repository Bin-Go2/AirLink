"""Passive measurement adapter, only for a separated receiver input reference.

The background channel MUST exclude both directions of the link under
test. This program cannot separate self-energy, estimate device RSSI
from screen bars, or convert arbitrary dBFS. Standard library, Python 3.10+.
"""

import argparse
import csv
import math
import json
import re
import tempfile
import shutil
from pathlib import Path
from itertools import groupby

FIELDS = "start_ms,end_ms,freq_mhz,bw_mhz,signal_dbm,rx_noise_dbm,bin_center_mhz,bin_width_mhz,background_dbm_hz,monitor_noise_dbm_hz,transfer_db,filter_db,rx_gate,status".split(
    ","
)
OUT = "run_id,start_ms,end_ms,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm,noise_dbm,status".split(
    ","
)
QUALITY = {"unknown", "gap", "clipped", "own", "mixed", "missing_s", "cal_error"}


def mw(x):
    return 10 ** (x / 10)


def db(x):
    return 10 * math.log10(x)


def show(x):
    return round(float(x), 8)


def value(row, k, lo, hi):
    x = float(row[k])
    if not math.isfinite(x) or not lo <= x <= hi:
        raise ValueError(f"{k} must be {lo}..{hi}, got {x}")
    return x


def bound_overlap(duty, gate):
    if not (0 <= duty <= 1 and 0 < gate <= 1):
        raise ValueError("Expected 0 <= occupancy <= 1, 0 < desired duty <= 1.")
    return [max(0.0, duty + gate - 1) / gate, min(duty, gate) / gate]


def energy(rows, u_level, u_floor, u_gain, u_n):
    """Integrated monitor energy after transfer. Keep signed noise
    residuals until *after* frequency integration to reduce clipping bias."""
    r = rows[0]
    f = value(r, "freq_mhz", 2400, 5850)
    b = value(r, "bw_mhz", 1, 80)
    lo, hi = f - b / 2, f + b / 2
    if not (2400 <= lo < hi <= 2483.5 or 5725 <= lo < hi <= 5850):
        raise ValueError("Unknown active channel.")
    n = value(r, "rx_noise_dbm", -240, -25)
    # Splitting spans at the active filter edges is allowed. The in-band
    # weight must include paths from the probe to the declared input plane.
    seg = []
    total = low = high = 0.0
    for row in rows:
        x = value(row, "bin_center_mhz", 2000, 6500)
        w = value(row, "bin_width_mhz", 1e-7, 500)
        left_edge, h = max(lo, x - w / 2), min(hi, x + w / 2)
        if h <= left_edge:
            continue
        if abs(left_edge - (seg[-1][1] if seg else lo)) > 1e-6:
            raise ValueError("Unsorted, overlapping or incomplete PSD bins.")
        p = mw(value(row, "background_dbm_hz", -300, -10))
        floor = mw(value(row, "monitor_noise_dbm_hz", -300, -10))
        g = mw(value(row, "transfer_db", -120, 120) + value(row, "filter_db", -150, 0))
        q = g * (h - left_edge) * 1e6
        inc = (p - floor) * q
        left = (p / mw(u_level) - floor * mw(u_floor)) * q
        right = (p * mw(u_level) - floor / mw(u_floor)) * q
        total += inc
        low += min(left / mw(u_gain), left * mw(u_gain))
        high += max(right / mw(u_gain), right * mw(u_gain))
        seg.append((left_edge, h, max(0.0, inc)))
    if not seg or abs(hi - seg[-1][1]) > 1e-6:
        raise ValueError("PSD bins must cover the entire tuned band.")
    if high < -1e-12 * mw(n):
        raise ArithmeticError(
            "The background is below the instrument floor beyond uncertainty."
        )
    power = max(0.0, total)
    n0 = mw(n)
    d = db(n0 + power)
    d_min = db(n0 / mw(u_n) + max(0.0, low))
    d_max = db(n0 * mw(u_n) + max(0.0, high))
    # Preserve measured total after clipping. Add reference N once, uniform
    # on the equivalent output subbands. Shape near the floor is a proxy.
    pos = sum(x[2] for x in seg)
    psd = [
        (
            (a + z) * 0.5,
            z - a,
            db(n0 / (b * 1e6) + (power * x / pos if pos else 0) / ((z - a) * 1e6)),
        )
        for a, z, x in seg
    ]
    if not all(-300 <= p <= -10 for _, _, p in psd) or not -240 <= d <= 20:
        raise ValueError("Power outside supported range.")
    return dict(
        f=f,
        b=b,
        n=n,
        d=d,
        dmin=d_min,
        dmax=d_max,
        d_error=max(d - d_min, d_max - d),
        i=power,
        ilo=max(0.0, low),
        ihi=max(0.0, high),
        psd=psd,
    )


def convert(
    source,
    dst,
    run,
    u_level,
    u_floor,
    u_gain,
    u_n,
    duty=0.65,
    clip=None,
    background_only=False,
):
    if not re.fullmatch(r"[a-zA-Z0-9_][\w.-]{0,63}", run):
        raise ValueError("Use an anonymous run ID.")
    if (
        not all(0 <= z <= 20 for z in (u_level, u_floor, u_gain, u_n))
        or not 0 < duty <= 1
    ):
        raise ValueError("Invalid uncertainty or gate fraction.")
    if clip is not None and not (len(clip) == 2 and 0 < clip[1] - clip[0] <= 3600000):
        raise ValueError("Trace limits are start_ms end_ms, 0 < duration <= 1 h.")
    if not dst.parent.exists():
        dst.parent.mkdir(parents=True)
    if dst.exists() and any(dst.iterdir()):
        raise ValueError("Use an empty output directory.")
    audit = dict(
        run_id=run,
        background_only=background_only,
        purpose="Separated background only; no instantaneous S inferred from total power",
        u_background_db=u_level,
        u_monitor_noise_db=u_floor,
        u_transfer_filter_db=u_gain,
        u_receiver_noise_db=u_n,
        excluded_ms={},
        valid_ms=0.0,
        noise_unresolved_ms=0.0,
        max_d_error_db=0.0,
        windows=0,
        trace_exported=False,
    )
    busy = known = gated = joint = known_busy = 0.0
    points = []
    tones = []
    prev = None
    trace_problem = None
    trace_freq = None
    trace_last = None
    with tempfile.TemporaryDirectory(dir=dst.parent) as folder:
        tmp = Path(folder)
        with (
            source.open(encoding="utf-8-sig", newline="") as fh,
            (tmp / "rf.csv").open("w", newline="") as fr,
            (tmp / "bounds.csv").open("w", newline="") as fb,
        ):
            rows = csv.DictReader(fh)
            if set(rows.fieldnames or []) != set(FIELDS) or len(rows.fieldnames) != len(
                FIELDS
            ):
                raise ValueError(
                    "Use the calibrated PSD template. Unseparated RSSI is not a valid input."
                )
            rw = csv.writer(fr)
            rw.writerow(OUT)
            bw = csv.writer(fb)
            bw.writerow(
                [
                    "start_ms",
                    "end_ms",
                    "i_dbm",
                    "i_lower_dbm",
                    "i_upper_dbm",
                    "d_min_dbm",
                    "d_max_dbm",
                    "d_error_db",
                    "rx_gate",
                    "busy",
                ]
            )
            for (u, v), group in groupby(
                rows,
                key=lambda r: (
                    value(r, "start_ms", -86400000, 86400000),
                    value(r, "end_ms", -86400000, 86400000),
                ),
            ):
                batch = list(group)
                if len(batch) > 8192:
                    raise ValueError(
                        "Reduce the frequency grid to at most 8192 bins per interval."
                    )
                if v <= u or prev is not None and u < prev - 1e-6:
                    raise ValueError("Expected disjoint chronological intervals.")
                if prev is not None and u - prev > 1e-6:
                    audit["excluded_ms"]["missing"] = (
                        audit["excluded_ms"].get("missing", 0) + u - prev
                    )
                prev = v
                audit["windows"] += 1
                r = batch[0]
                code = r["status"]
                gate = r["rx_gate"]
                if code not in QUALITY | {"ok"} or gate not in [
                    "0",
                    "1",
                    "",
                    "unknown",
                ]:
                    raise ValueError(f"{u} ms: unknown status or rx_gate.")
                if any(
                    any(
                        row[k] != r[k]
                        for k in [
                            "freq_mhz",
                            "bw_mhz",
                            "signal_dbm",
                            "rx_noise_dbm",
                            "rx_gate",
                            "status",
                        ]
                    )
                    for row in batch
                ):
                    raise ValueError(
                        "Inconsistent metadata inside a single integration interval."
                    )
                in_trace = clip is not None and v > clip[0] and u < clip[1]
                if code == "ok":
                    if not 0.099999 <= v - u <= 20.000001:
                        raise ValueError("Valid intervals must be 0.1 to 20 ms.")
                    if background_only and r["signal_dbm"].strip():
                        raise ValueError(
                            "For --background-only leave signal_dbm blank."
                        )
                    s = "" if background_only else value(r, "signal_dbm", -240, 20)
                    try:
                        z = energy(batch, u_level, u_floor, u_gain, u_n)
                    except ArithmeticError:
                        code = "cal_error"
                if code != "ok":
                    audit["excluded_ms"][code] = audit["excluded_ms"].get(code, 0) + (
                        v - u
                    )
                    rw.writerow([run, u, v, "", "", "", "", "", code])
                    if in_trace:
                        trace_problem = "invalid measurement inside requested trace"
                    continue
                width = v - u
                audit["valid_ms"] += width
                audit["max_d_error_db"] = max(audit["max_d_error_db"], z["d_error"])
                if not z["ilo"]:
                    audit["noise_unresolved_ms"] += width
                active = z["d"] - z["n"] >= 6
                if active:
                    busy += width
                if gate in ("0", "1"):
                    known += width
                    known_busy += active * width
                    if gate == "1":
                        gated += width
                        joint += active * width
                rw.writerow([run, u, v, z["f"], z["b"], s, show(z["d"]), z["n"], "ok"])
                bw.writerow(
                    [
                        u,
                        v,
                        *[show(db(z[k])) if z[k] else "" for k in ["i", "ilo", "ihi"]],
                        *[show(z[k]) for k in ["dmin", "dmax", "d_error"]],
                        gate,
                        int(active),
                    ]
                )
                if in_trace and not trace_problem:
                    a = max(u, clip[0])
                    b = min(v, clip[1])
                    meta = (z["f"], z["b"], z["n"])
                    if trace_freq and trace_freq != meta:
                        trace_problem = "change of tuning or reference noise"
                    if (
                        abs((trace_last if trace_last is not None else clip[0]) - a)
                        > 1e-6
                    ):
                        trace_problem = "gap or missing beginning"
                    if len(points) >= 99999:
                        trace_problem = "more than 100000 trace rows"
                    trace_freq = meta
                    trace_last = b
                    t = (a - clip[0]) / 1000
                    points.append([t, "down", z["f"], z["b"], show(z["d"])])
                    if len(tones) <= 250000:
                        tones.extend(
                            [
                                [t, "down", show(c), show(w), show(y)]
                                for c, w, y in z["psd"]
                            ]
                        )
                    last_psd = z["psd"]
        if audit["windows"] == 0:
            raise ValueError("No input intervals.")
        if clip is not None:
            if not points or trace_last is None or abs(trace_last - clip[1]) > 1e-6:
                trace_problem = trace_problem or "gap or missing end"
            audit["trace_status"] = trace_problem or "ok"
            if trace_problem is None:
                end = (clip[1] - clip[0]) / 1000
                points.append([end, *points[-1][1:]])
                with (tmp / "disturbance.csv").open("w", newline="") as fp:
                    w = csv.writer(fp)
                    w.writerow(
                        "time_s,direction,freq_mhz,bw_mhz,i_plus_n_dbm,rx_noise_dbm,end_exclusive".split(
                            ","
                        )
                    )
                    w.writerows([*r, trace_freq[-1], 1] for r in points)
                audit.update(
                    trace_exported=True,
                    trace_start_ms=clip[0],
                    trace_end_ms=clip[1],
                    trace_ref_noise_dbm=trace_freq[-1],
                    trace_freq_mhz=trace_freq[0],
                    trace_bw_mhz=trace_freq[1],
                )
                if len(tones) + len(last_psd) <= 250000:
                    tones.extend(
                        [
                            [end, "down", show(c), show(w), show(y)]
                            for c, w, y in last_psd
                        ]
                    )
                    with (tmp / "spectrum.csv").open("w", newline="") as fp:
                        w = csv.writer(fp)
                        w.writerow(
                            "time_s,direction,bin_center_mhz,bin_width_mhz,psd_dbm_hz,rx_noise_dbm,end_exclusive".split(
                                ","
                            )
                        )
                        w.writerows([*r, trace_freq[-1], 1] for r in tones)
        if audit["valid_ms"]:
            p = min(1.0, busy / audit["valid_ms"])
            audit.update(
                busy_definition="D >= N + 6 dB; proxy not a decoding limit",
                busy_fraction=p,
                assumed_rx_fraction=duty,
                possible_overlap=bound_overlap(p, duty),
                gate_known_ms=known,
                desired_active_ms=gated,
                measured_rx_duty=gated / known if known else None,
                measured_busy_on_known=known_busy / known if known else None,
                measured_busy_given_rx=joint / gated if gated else None,
            )
        audit["minimum_d_error_setting_db"] = (
            math.ceil(audit["max_d_error_db"] * 10000) / 10000
        )
        (tmp / "monitor_audit.json").write_text(json.dumps(audit, indent=2) + "\n")
        dst.mkdir(exist_ok=True)
        for f in tmp.iterdir():
            shutil.move(str(f), str(dst / f.name))
    return audit


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--run", required=True)
    p.add_argument(
        "--bounds",
        nargs=4,
        required=True,
        type=float,
        metavar=(
            "BACKGROUND_DB",
            "INSTRUMENT_FLOOR_DB",
            "TRANSFER_FILTER_DB",
            "RX_N_DB",
        ),
    )
    p.add_argument(
        "--rx-duty",
        type=float,
        default=0.65,
        help="Assumption only for unknown timing.",
    )
    p.add_argument(
        "--background-only",
        action="store_true",
        help="No separate S available. Leave signal_dbm blank and use monitor=background.",
    )
    p.add_argument(
        "--trace",
        nargs=2,
        type=float,
        metavar=("START_MS", "END_MS"),
        help="Also write continuous background replay on this RF-clock interval.",
    )
    a = p.parse_args()
    print(
        json.dumps(
            convert(
                a.input,
                a.output,
                a.run,
                *a.bounds,
                a.rx_duty,
                a.trace,
                a.background_only,
            ),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
