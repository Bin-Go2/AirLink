# SPDX-License-Identifier: GPL-3.0-or-later
"""Optional Linux lab harness. Passive, no ADC upload or wireless control.
Run from the package root: python -m lab.paired capture --help.
"""

import argparse
import csv
import selectors
import subprocess as sp
import time
from pathlib import Path

import numpy as np

from rfmeasure.common import (
    digest,
    export,
    folder,
    identifier,
    number,
    pct,
    read_csv,
    read_json,
    require,
    show,
    write_json,
)
from rfmeasure.events import mean_power
from rfmeasure.wire import load_capture, receive


class Handshake:
    def __init__(self, proc):
        self.proc = proc
        self.zero = None

    def wait_request(self):
        with selectors.DefaultSelector() as sel:
            sel.register(self.proc.stdout.fileno(), selectors.EVENT_READ)
            require(sel.select(90), "Receiver start timeout")
        require(
            self.proc.stdout.readline().strip() == b"ARM_PICO", "Radio setup not ready"
        )
        self.zero = time.perf_counter()

    def armed(self):
        require(time.perf_counter() - self.zero < 0.4, "PPS command too late")
        self.proc.stdin.write(b"ARMED\n")
        self.proc.stdin.flush()

    def first_block(self):
        # USB is only a guard against a whole-second slip. Hardware PPS timestamps set the alignment.
        self.delay = time.perf_counter() - self.zero
        require(
            0.6 < self.delay < 1.4, "Ambiguous PPS epoch, check fanout and USB delays"
        )


def verified_rows(source, period, center):
    with source.open(encoding="utf-8-sig", newline="") as f:
        rows = csv.DictReader(f)
        require(
            rows.fieldnames
            == [
                "pps_start_ms",
                "center_mhz",
                "main_dbfs",
                "ref_dbfs",
                "residual_dbfs",
                "explained_fraction",
                "rail_samples",
                "status",
            ],
            "Unexpected spectral log format",
        )
        for j in range((period - 3) * 1000):
            r = next(rows, None)
            require(
                r is not None and int(r["pps_start_ms"]) == 2000 + j,
                "RF dropout or wrong interval",
            )
            require(abs(float(r["center_mhz"]) - center) < 0.0001, "Center mismatch")
            require(r["status"] in ("ok", "rail_or_zero"), "Unrecognised lab status")
            vals = [
                r[k]
                for k in (
                    "main_dbfs",
                    "ref_dbfs",
                    "residual_dbfs",
                    "explained_fraction",
                )
            ]
            if r["status"] == "ok":
                require(int(r["rail_samples"]) == 0, "Unmasked clipping")
                m, a, v = [number(x, -305, 80) for x in vals[:3]]
                c = number(vals[3], -1e12, 1.000001)
                require(
                    abs((1 - c) - 10.0 ** ((v - m) / 10)) <= 1e-5 * max(1, 1 - c),
                    "Power consistency check failed",
                )
            else:
                require(all(x == "" for x in vals), "Clipped data must be blank")
            yield r
        require(next(rows, None) is None, "Extra SDR observations")


def finalize_pair(out, meta, centers, gains, delay):
    require(
        meta["kind"] == "pps_capture" and not (meta["busy"] or meta["frame"]),
        "ADC or PPS fault; keep run unusable",
    )
    result = dict(
        kind="lab_observer",
        raw_sha256=meta["raw_sha256"],
        run=meta["run"],
        seconds=meta["seconds"],
        centers_mhz=list(centers),
        gains_db=list(gains),
        handshake_delay_s=delay,
        window_mhz=20,
        complex_sample_rate=25600000,
        instrument="two B210, external PPS + 10 MHz",
    )
    for k, band in enumerate(("24", "58")):
        path = out / (band + ".partial")
        failed = sum(
            r["status"] != "ok"
            for r in verified_rows(path, meta["seconds"], centers[k])
        )
        result[band] = dict(sha256=digest(path), invalid_ms=failed)
    for b in ("24", "58"):
        (out / (b + ".partial")).rename(out / ("rx" + b + ".csv"))
    write_json(out / "joint.json", result)
    return result


def capture(a):
    import serial

    identifier(a.run)
    require(
        10 <= a.seconds <= 600 and a.sn[0] != a.sn[1],
        "Need 10–600 s and two distinct B210s",
    )
    require(
        2410 <= a.centers[0] <= 2473.5 and 5735 <= a.centers[1] <= 5840,
        "20 MHz passbands must fit in study bands",
    )
    require(
        all(0 <= v <= 60 and v % 1 == 0 for v in a.gains),
        "Use fixed integer gain in 0..60 dB",
    )
    out = folder(a.out)
    receiver = Path(__file__).resolve().parent / "dual"
    with serial.Serial(a.port, 115200, timeout=3, write_timeout=2) as port:
        time.sleep(0.45)
        # UHD may emit device IDs on stderr. Keep logs in the lab.
        cmd = [
            str(receiver),
            str(a.seconds),
            *a.sn,
            *map(str, a.centers),
            *map(str, a.gains),
            str(out.resolve()),
        ]
        proc = sp.Popen(cmd, stdin=sp.PIPE, stdout=sp.PIPE)
        try:
            witness = Handshake(proc)
            info = receive(port, out / "raw", a.run, a.seconds, a.rate, False, witness)
            code = proc.wait(timeout=20)
            require(
                code == 0 and proc.stdout.readline().strip() == b"RX_COMPLETE",
                "RF receiver failed; no joint data",
            )
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
            proc.stdin.close()
            proc.stdout.close()
    result = finalize_pair(out, info, a.centers, a.gains, witness.delay)
    print(
        "Validated timestamps and counts. Relative receiver power, not DJI S or I.",
        result,
    )


def lab_join(folder_in, report, out_path, guard):
    """Context windows. Never feed dBFS or coherent residuals into a DJI SINR field."""
    src = Path(folder_in)
    meta, d = load_capture(src / "raw")
    del d
    j = read_json(src / "joint.json")
    qc = read_json(report / "quality.json")
    require(
        meta["kind"] == "pps_capture"
        and qc.get("clock")
        and qc["meta"]["raw_sha256"] == meta["raw_sha256"] == j["raw_sha256"]
        and j["run"] == meta["run"] == qc["meta"]["run"],
        "Timing evidence mismatch",
    )
    require(meta["seconds"] == j["seconds"], "Different duration")
    require(
        qc.get("event_map_sha256") == digest(report / "event-map.csv"),
        "Use unaltered event map",
    )
    ev = read_csv(
        report / "event-map.csv",
        "run_id,event_id,event,rf_start_ms,status,total_bound_ms",
    )
    t = np.array(meta["pps_ms"])
    # This bound must cover the PPS distribution, analog group delay, interpolation residual and time quantisation.
    guard = number(guard, 0.001, 50)
    u = guard + 1.0 / (meta["rate"] / 1000.0) + 0.005
    rows = []
    for k, band in enumerate(("24", "58")):
        path = src / ("rx" + band + ".csv")
        require(j[band]["sha256"] == digest(path), "Spectral log changed")
        center = j["centers_mhz"][k]
        values = np.array(
            [
                [
                    float(r[key] or "nan")
                    for key in (
                        "main_dbfs",
                        "ref_dbfs",
                        "residual_dbfs",
                        "explained_fraction",
                    )
                ]
                for r in verified_rows(path, meta["seconds"], center)
            ]
        )
        for r in ev:
            require(r["run_id"] == j["run"], "Unexpected run")
            base = [r["run_id"], r["event_id"], r["event"], center]
            if r["status"] != "aligned":
                rows.append(base + [r["status"]] + [""] * 9)
                continue
            a = float(r["rf_start_ms"])
            if not t[0] <= a <= t[-1]:
                rows.append(base + ["outside_pps"] + [""] * 9)
                continue
            pps = np.interp(a, t, np.arange(len(t)) * 1000.0)
            bound = float(r["total_bound_ms"]) * max(1000 / np.diff(t)) + u
            # 250 ms preceding the EARLIEST possible display onset, rounded conservatively.
            hi = int(np.floor(pps - bound))
            lo = hi - 250
            if lo < 2000 or pps + bound > (j["seconds"] - 1) * 1000:
                rows.append(base + ["outside_rx"] + [""] * 9)
                continue
            x = values[lo - 2000 : hi - 2000]
            fraction = np.mean(np.isfinite(x[:, 0]))
            rows.append(
                base
                + [
                    "context" if fraction >= 0.9 else "coverage_low",
                    show(pps),
                    show(bound),
                    lo,
                    hi,
                    show(fraction),
                    mean_power(x[:, 0]),
                    mean_power(x[:, 1]),
                    mean_power(x[:, 2]),
                    pct(x[:, 3]),
                ]
            )
    export(
        out_path,
        "run_id,event_id,event,center_mhz,status,pps_onset_ms,bound_ms,pre_start_ms,pre_end_ms,usable_fraction,main_dbfs,ref_dbfs,residual_dbfs,median_explained_fraction",
        rows,
    )
    return rows


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    s = p.add_subparsers(dest="cmd", required=True)
    c = s.add_parser("capture")
    c.add_argument("out", type=Path)
    c.add_argument("--sn", required=True, nargs=2, metavar=("B210_LOW", "B210_HIGH"))
    c.add_argument("--centers", type=float, nargs=2, required=True)
    c.add_argument(
        "--gains",
        type=float,
        nargs=4,
        required=True,
        metavar=("M24", "A24", "M58", "A58"),
    )
    c.add_argument("--port", required=True)
    c.add_argument("--run", required=True)
    c.add_argument("--seconds", type=int, default=60)
    c.add_argument("--rate", type=int, default=10000, choices=[5000, 10000])
    c = s.add_parser("join")
    c.add_argument("capture", type=Path)
    c.add_argument("report", type=Path)
    c.add_argument("csv", type=Path)
    c.add_argument(
        "--other-ms",
        type=float,
        required=True,
        help="Bound on remaining PPS and propagation-chain timing uncertainty",
    )
    a = p.parse_args()
    if a.cmd == "capture":
        capture(a)
    else:
        print("Lab event rows", len(lab_join(a.capture, a.report, a.csv, a.other_ms)))
