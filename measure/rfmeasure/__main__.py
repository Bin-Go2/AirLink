"""AirLink RF8 | Passive dual-band external observers. Python 3.11+."""

import argparse
import sys
from pathlib import Path

from .baseline import ROLES, baseline
from .calib import SCHEMA, fit_profile
from .commission import dc
from .common import digest, export, folder, identifier, require, write_json
from .control import write_controls
from .demo import make_demo
from .events import align, clock, save_events
from .physics import noise_demo
from .reduce import export_band, process, sample_cut
from .report import viewer
from .segments import FIELDS, extract
from .sweep import audit as audit_sweep
from .wire import record


def build(
    raw,
    out,
    scene,
    channels,
    profile=None,
    rig=None,
    sync=None,
    events=None,
    audit=None,
    video_ms=None,
    marker_ms=None,
    onset_ms=None,
    lag_ms=None,
):
    if rig:
        identifier(rig)
    meta, t, z = process(raw, profile, channels, scene, rig)
    pairs = []
    clk = None
    if sync or events:
        require(
            sync and events and onset_ms is not None,
            "Pass both --events and --sync plus --onset-ms",
        )
        clk = clock(meta, sync, audit, video_ms, marker_ms, onset_ms)
        pairs = align(meta, events, clk, lag_ms)
        meta["events_sha256"] = digest(events)
        meta["event_count"] = len(pairs)
        meta["aligned_count"] = sum(r["status"] == "aligned" for r in pairs)
        meta["lag_scenario_ms"] = lag_ms
    else:
        require(
            not any(
                x is not None for x in [audit, video_ms, marker_ms, onset_ms, lag_ms]
            ),
            "Missing sync/events inputs",
        )
    out = folder(out)
    for b in z:
        export_band(out, t, z[b], b)
    if meta.get("noise_ref"):
        export(
            out / "noise-reference.csv",
            "run_id,port,valid_from_ms,valid_until_ms,kind,assumed_constant,n_dbm,u_n_db",
            [
                (
                    meta["run"],
                    port,
                    0,
                    len(t),
                    value["basis"],
                    True,
                    value["dbm"],
                    value["u_db"],
                )
                for port, value in meta["noise_ref"].items()
            ],
        )
    if clk:
        save_events(out, pairs, clk, z)
        write_controls(out, pairs, clk, z)
    viewer(out, meta, pairs, clk, z)
    write_json(
        out / "quality.json",
        dict(
            meta=meta,
            clock=clk,
            event_map_sha256=digest(out / "event-map.csv") if clk else None,
        ),
    )
    for b in ["24", "58"]:
        p = meta["quality"][b]
        print(
            f"{int(b) / 10} GHz, raw {p['raw_fraction']:.3%}, conditional {p['usable_fraction']:.1%}."
        )
    print(out / "timeline.html")
    return meta


def init(dst):
    out = folder(dst)
    cal = folder(out / "cal")
    for key, value in SCHEMA.items():
        export(cal / (key + ".csv"), value, [])
    write_json(
        cal / "protocol.json",
        dict(
            kind="bench",
            channels=8,
            rig="SET_RIG_ID",
            profile="SET_PROFILE_ID",
            absolute=False,
            gating=False,
            quiet_noise=False,
            separation=False,
            before_after_reference="TODO",
            level_evidence="TODO",
            direction_evidence="TODO",
            geometry="TODO",
            isolation_evidence="TODO",
            incoherent_addition="TODO",
            noise_evidence="TODO",
            holdout_reference="TODO",
            u_instrument_and_drift_db=None,
            ratio_guard_db=None,
            truth_error_db=None,
            max_width_db=6,
        ),
    )
    export(out / "events.csv", "run_id,start_video_ms,end_video_ms,event,review", [])
    export(out / "sync.csv", "run_id,video_ms,rf_ms", [])
    export(
        out / "noise-y.csv",
        "port,enr_db,u_enr_db,hot_dbm,u_hot_dbm,cold_dbm,u_cold_dbm,cold_k,u_cold_k,enbw_hz,u_enbw_hz,antenna_k,u_antenna_k",
        [],
    )
    export(out / "segments.csv", FIELDS, [])
    export(
        out / "record.csv",
        "run_id,air_firmware,rc_firmware,fly_version,site_day,region,enhanced_4g,scene,mode,band_evidence,center_mhz,bw_mhz,temperature_c,rig,geometry,orientation,filter_id,monitor,video_original_fps,video_start,notes",
        [],
    )
    print(out)


def parser():
    ap = argparse.ArgumentParser(description=__doc__)
    s = ap.add_subparsers(dest="command", required=True)
    sub = s.add_parser("init", help="Create empty calibration and video templates")
    sub.add_argument("out", type=Path)
    sub = s.add_parser("ports", help="List serial devices (does not open any port)")
    sub = s.add_parser(
        "capture", help="Read RF81 from a dedicated Pico, not from the RC or aircraft"
    )
    sub.add_argument("out", type=Path)
    sub.add_argument("--port", required=True)
    sub.add_argument("--run", required=True)
    sub.add_argument("--seconds", type=int, default=60)
    sub.add_argument(
        "--delay",
        type=int,
        default=0,
        help="Wait 0..120 s before opening the Pico, to bring the optical target forward",
    )
    sub.add_argument("--rate", type=int, choices=[5000, 10000], default=10000)
    sub.add_argument(
        "--selftest",
        action="store_true",
        help="Generate an MCU test ramp; never treated as a measurement",
    )
    sub = s.add_parser(
        "dc",
        help="Check ADC wiring against eight independently measured DC ladder taps in volts",
    )
    sub.add_argument("raw", type=Path)
    sub.add_argument("out", type=Path)
    sub.add_argument("--volts", nargs=8, required=True, type=float)
    sub.add_argument("--tol-mv", type=float, default=25.0)
    sub.add_argument("--ripple-mv", type=float, default=10.0)
    sub = s.add_parser(
        "baseline",
        help="Check two loads and two backgrounds bracketing a normal ground link. Voltages only.",
    )
    for stage in ROLES:
        sub.add_argument(stage, type=Path)
    sub.add_argument("out", type=Path)
    sub.add_argument("--channels", choices=[2, 4, 6, 8], type=int, required=True)
    sub.add_argument("--polarity", choices=["rising", "falling"], required=True)
    sub = s.add_parser(
        "slice", help="Export up to five seconds of ADC codes from a sample interval"
    )
    sub.add_argument("raw", type=Path)
    sub.add_argument("out", type=Path)
    sub.add_argument(
        "--ms", nargs=2, type=float, required=True, metavar=("START", "END")
    )
    sub = s.add_parser(
        "segments",
        help="Extract calibration codes from time intervals with independent reference labels",
    )
    sub.add_argument("root", type=Path)
    sub.add_argument("plan", type=Path)
    sub.add_argument("out", type=Path)
    sub = s.add_parser(
        "fit", help="Fit external receiver references using independent checks"
    )
    sub.add_argument("cal", type=Path)
    sub.add_argument("out", type=Path)
    sub = s.add_parser(
        "sweep", help="Integrate the measured S21 in a two-port Touchstone 1.x sweep"
    )
    sub.add_argument("s2p", type=Path)
    sub.add_argument("out", type=Path)
    sub.add_argument("--band", choices=["24", "58"], required=True)
    sub.add_argument(
        "--blocker-db",
        type=float,
        help="Worst blocker level above desired reference in dB",
    )
    sub.add_argument(
        "--bias-db",
        type=float,
        default=1.0,
        help="Tolerated increase in total power in dB",
    )
    sub = s.add_parser(
        "noise", help="Compute Y-factor intervals from characterised reference powers"
    )
    sub.add_argument("csv", type=Path)
    sub.add_argument("out", type=Path)
    sub = s.add_parser(
        "analyze", help="Produce dual-band CSV, QC and a local interactive HTML report"
    )
    sub.add_argument("raw", type=Path)
    sub.add_argument("out", type=Path)
    sub.add_argument("--scene", choices=["bench", "field"], required=True)
    sub.add_argument("--channels", type=int, choices=[2, 4, 6, 8], required=True)
    sub.add_argument(
        "--profile",
        type=Path,
        help="Checked profile JSON. Omit for uncalibrated millivolts",
    )
    sub.add_argument("--rig", help="Anonymous identity of the actual measurement chain")
    for arg in ("sync", "audit", "events"):
        sub.add_argument("--" + arg, type=Path)
    for arg in ("video-ms", "marker-ms", "onset-ms"):
        sub.add_argument("--" + arg, type=float)
    sub.add_argument(
        "--lag-ms",
        type=float,
        nargs=2,
        metavar=("MIN", "MAX"),
        help="Optional display delay scenario only",
    )
    sub = s.add_parser(
        "demo", help="Run a 12 s synthetic test through calibration and alignment"
    )
    sub.add_argument("out", type=Path)
    sub.add_argument(
        "--drift",
        action="store_true",
        help="Also violate the transfer bound during quiet slots; suppress all point estimates",
    )
    sub.add_argument("--rate", choices=[5000, 10000], type=int, default=10000)
    return ap


def main():
    args = parser().parse_args()
    c = args.command
    if c == "ports":
        import serial.tools.list_ports

        for p in serial.tools.list_ports.comports():
            print(p.device, p.description)
    elif c == "capture":
        record(args)
    elif c == "init":
        init(args.out)
    elif c == "dc":
        dc(args.raw, args.out, args.volts, args.tol_mv, args.ripple_mv)
    elif c == "slice":
        sample_cut(args.raw, args.out, *args.ms)
    elif c == "baseline":
        baseline(
            [getattr(args, stage) for stage in ROLES],
            args.out,
            args.channels,
            args.polarity,
        )
    elif c == "segments":
        extract(args.root, args.plan, args.out)
    elif c == "fit":
        info = fit_profile(args.cal, args.out)
        print(
            "New profile",
            args.out,
            ", level fits:",
            list(info["levels"]),
            ", gates:",
            list(info["gates"]),
            ", validated bands:",
            list(info["split"]),
        )
    elif c == "sweep":
        audit_sweep(args.s2p, args.band, args.out, args.blocker_db, args.bias_db)
    elif c == "noise":
        noise_demo(args.csv, args.out)
    elif c == "analyze":
        build(**{k: v for k, v in vars(args).items() if k != "command"})
    elif c == "demo":
        p = make_demo(args.out, args.rate, args.drift)
        print("Synthetic data only. Not a DJI test.")
        build(
            p / "raw",
            p / "report",
            "simulation",
            8,
            p / "mock.json",
            "MOCK8",
            p / "sync.csv",
            p / "events.csv",
            None,
            12380,
            6,
            9,
            [100, 250],
        )
    else:
        raise ValueError("Unsupported command")


if __name__ == "__main__":
    try:
        main()
    except (
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        OSError,
        ImportError,
        OverflowError,
    ) as exc:
        print("Stopped:", exc, file=sys.stderr)
        sys.exit(2)
