"""USB CDC recorder. The MCU timestamp just before the LED and CONVST writes, never USB arrival,
is used for the data clock. Binary file is an exact copy of validated USB frames."""

import struct
import time
import zlib
from pathlib import Path

import numpy as np

from .common import (
    PORTS,
    digest,
    export,
    folder,
    identifier,
    read_json,
    require,
    write_json,
)

LED, BUSY, FRAME, LATE, SYNTH, PPS = 1, 2, 4, 8, 16, 32
N = 32
READ = np.dtype([("us", "<u4"), ("flags", "<u2"), ("v", "<i2", 8)])
BLOCK = np.dtype(
    [
        ("magic", "S4"),
        ("first", "<u4"),
        ("period", "<u4"),
        ("count", "<u4"),
        ("r", READ, N),
        ("crc", "<u4"),
    ]
)
SIZE = BLOCK.itemsize
assert SIZE == 724 and READ.itemsize == 22


def marks(times, total_us):
    pad = 2000000 if total_us >= 24000000 else total_us // 15
    return np.array(
        [pad + (total_us - 2 * pad) // 100 * q for q in [0, 22, 50, 77, 100]]
    )


def mark_array(total, period):
    ticks = np.arange(total, dtype=np.int64) * period
    edges = marks(ticks, total * period)
    led = np.zeros(total, dtype=bool)
    for e in edges:
        led |= (ticks >= e) & (ticks < e + 150000)
    return led


def frames(readings, period):
    for i in range(0, len(readings), N):
        b = np.zeros(1, dtype=BLOCK)
        data = readings[i : i + N]
        b["magic"] = b"RF81"
        b["first"] = i
        b["period"] = period
        b["count"] = len(data)
        b["r"][0, : len(data)] = data
        b["crc"] = zlib.crc32(b.tobytes()[:-4])
        yield b.tobytes()


def check_packet(b, i, period, count):
    require(len(b) == SIZE, f"USB packet truncated at {i}")
    require(
        struct.unpack_from("<4sIII", b) == (b"RF81", i, period, count),
        f"Unexpected sequence/timing at {i}",
    )
    require(
        zlib.crc32(b[:-4]) == struct.unpack_from("<I", b, SIZE - 4)[0],
        f"CRC mismatch at {i}",
    )


def scan(p, seconds, rate, kind):
    require(
        rate in [5000, 10000] and isinstance(seconds, int) and 5 <= seconds <= 600,
        "Unsupported sample settings",
    )
    total = rate * seconds
    step = 1000000 // rate
    require(
        Path(p).stat().st_size == ((total + N - 1) // N) * SIZE, "File length mismatch"
    )
    with Path(p).open("rb") as f:
        for i in range(0, total, N):
            check_packet(f.read(SIZE), i, step, min(N, total - i))
    b = np.memmap(p, dtype=BLOCK, mode="r")
    d = b["r"].reshape(-1)[:total]
    flags = d["flags"]
    require(
        kind in ["simulation", "usb_test", "capture", "pps_capture"], "Unknown run type"
    )
    require(
        np.all((flags & SYNTH) == (0 if kind in ["capture", "pps_capture"] else SYNTH)),
        "Hardware / simulated format mismatch",
    )
    require(
        not np.any(flags & (0xFFC0 if kind == "pps_capture" else 0xFFE0)),
        "Unexpected sample flag",
    )
    us = d["us"].astype(np.int64)
    error = us - np.arange(total, dtype=np.int64) * step
    require(
        np.all((error >= 0) & (error < step / 2))
        and np.all((error > 4) == ((flags & LATE) > 0)),
        "Invalid device clock or unreported sampling gap",
    )
    led = (flags & LED) != 0
    require(
        np.array_equal(led, mark_array(total, step)), "Optical marker sequence mismatch"
    )
    if kind == "usb_test":
        for c in range(8):
            require(
                np.array_equal(d["v"][:, c], (np.arange(total) + 997 * c) & 0x7FFF),
                "USB self-test data mismatch",
            )
    edges = us[led & ~np.roll(led, 1)] / 1000.0
    require(len(edges) == 5, "Incomplete sync")
    return d, edges


def pps_table(d, seconds, rate):
    b = (d["flags"] & PPS) != 0
    u = d["us"].astype(np.int64)
    edges = np.flatnonzero(b & ~np.r_[False, b[:-1]])
    # The oscillator can drift into the next PPS during the final fraction of a run.
    require(
        len(edges) in (seconds, seconds + 1) and edges[0] == 0,
        "PPS count or initial edge mismatch",
    )
    times = u[edges]
    require(
        np.all(np.abs(np.diff(times) - 1e6) <= 800), "Missing, unstable or extra PPS"
    )
    falling = np.flatnonzero(~b & np.r_[False, b[:-1]])
    require(len(falling) >= seconds - 1, "PPS width invalid")
    widths = u[falling[: seconds - 1]] - times[: seconds - 1]
    require(
        np.all((widths >= 1500) & (widths <= 510000)),
        "Condition the 3V3 PPS to 2..500ms",
    )
    return times / 1000.0


def finalize(out, run, seconds, rate, kind):
    out = Path(out)
    p = out / "raw.rf8"
    d, e = scan(p, seconds, rate, kind)
    fl = d["flags"]
    export(out / "edges.csv", "run_id,rf_ms", [(run, x) for x in e])
    export(
        out / "adc.csv",
        "port,min_code,q01,median,q99,max_code,mean_volts,sd_mv",
        [
            (
                port,
                int(x.min()),
                *np.round(np.percentile(x, [1, 50, 99]), 3),
                int(x.max()),
                round(x.mean() * 5 / 32768, 6),
                round(x.std() * 5000 / 32768, 3),
            )
            for port, x in zip(PORTS, d["v"].T)
        ],
    )
    q = dict(
        schema=1,
        run=identifier(run),
        kind=kind,
        seconds=seconds,
        rate=rate,
        samples=len(d),
        adc_range_v=5,
        edges_ms=e,
        raw_sha256=digest(p),
        edges_sha256=digest(out / "edges.csv"),
        late=int(np.count_nonzero(fl & LATE)),
        busy=int(np.count_nonzero(fl & BUSY)),
        frame=int(np.count_nonzero(fl & FRAME)),
        bad_samples=int(np.count_nonzero(fl & (LATE | BUSY | FRAME))),
        max_delay_us=int(np.max(d["us"] - np.arange(len(d)) * (1000000 // rate))),
    )
    if kind == "pps_capture":
        times = pps_table(d, seconds, rate)
        export(out / "pps.csv", "second,local_ms", enumerate(times))
        q["pps_ms"] = times
    write_json(out / "session.json", q)
    return q


def load_capture(folder):
    p = Path(folder)
    m = read_json(p / "session.json")
    require(m["schema"] == 1 and m["adc_range_v"] == 5, "Wrong schema")
    identifier(m["run"])
    require(
        m["raw_sha256"] == digest(p / "raw.rf8")
        and m["edges_sha256"] == digest(p / "edges.csv"),
        "Capture or timing file changed",
    )
    d, e = scan(p / "raw.rf8", m["seconds"], m["rate"], m["kind"])
    require(list(e) == m["edges_ms"] and len(d) == m["samples"], "Timing mismatch")
    if m["kind"] == "pps_capture":
        require(
            m["pps_ms"] == list(pps_table(d, m["seconds"], m["rate"])),
            "PPS metadata changed",
        )
    return m, d


INFO = b"RF81 PICO AD7606 8 5V 5000 10000"


def receive(port, out, run, seconds, rate, selftest, lab=None):
    identifier(run)
    require(
        5 <= seconds <= 600 and rate in (5000, 10000), "Wrong capture duration or rate"
    )
    p = folder(out)
    write_json(
        p / "request.json", dict(run=run, seconds=seconds, rate=rate, test=selftest)
    )
    port.reset_input_buffer()
    port.write(b"INFO\n")
    require(
        port.readline().strip() == INFO,
        "Expected Pico RF81. Verify USB port, DTR and firmware.",
    )
    step = 1000000 // rate
    total = seconds * rate
    if lab:
        lab.wait_request()
    command = "ARM" if lab else ("TEST" if selftest else "START")
    port.write(f"{command} {seconds} {rate}\n".encode())
    require(
        port.readline().strip()
        == f"RF81 BEGIN {total} {step} {2 if lab else int(selftest)}".encode(),
        "No RF81 capture acknowledgement",
    )
    if lab:
        lab.armed()
    partial = p / "raw.partial"
    with partial.open("xb") as f:
        for i in range(0, total, N):
            frame = port.read(SIZE)
            if lab and i == 0:
                lab.first_block()
            f.write(frame)
            check_packet(frame, i, step, min(N, total - i))
    require(
        port.readline().strip() == f"RF81 END {(total + N - 1) // N}".encode(),
        "No valid END record; file incomplete",
    )
    partial.rename(p / "raw.rf8")
    m = finalize(
        p,
        run,
        seconds,
        rate,
        "pps_capture" if lab else ("usb_test" if selftest else "capture"),
    )
    return m


def record(args):
    try:
        import serial
    except ImportError:
        raise ValueError("Install pyserial 3.5")
    identifier(args.run)
    require(not Path(args.out).exists(), "Choose a new output path")
    require(
        5 <= args.seconds <= 600 and 0 <= args.delay <= 120,
        "Use 5..600 seconds and 0..120 s delayed start",
    )
    if args.delay:
        print(
            f"Starting the session after {args.delay} seconds. LED timestamps define measurement time.",
            flush=True,
        )
        time.sleep(args.delay)
    with serial.Serial(args.port, 115200, timeout=3, write_timeout=2) as conn:
        time.sleep(0.35)
        meta = receive(conn, args.out, args.run, args.seconds, args.rate, args.selftest)
    print(
        f"{meta['kind']} {meta['samples']} samples, {meta['bad_samples']} bad, max delay {meta['max_delay_us']} us"
    )
    require(
        not meta["busy"] and not meta["frame"],
        "Incomplete electrical check. Data preserved; inspect BUSY/FRSTDATA before use.",
    )
    require(
        not args.selftest or not meta["bad_samples"],
        "USB self-test timing failed. Inspect session.json.",
    )
    return meta
