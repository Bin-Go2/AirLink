"""Operator-marked calibration windows. No matching by predicted RF outcome."""

from pathlib import Path

import numpy as np

from .calib import SCHEMA
from .common import (
    PORTS,
    digest,
    export,
    folder,
    identifier,
    number,
    read_csv,
    require,
    write_json,
)
from .wire import BUSY, FRAME, LATE, load_capture

FIELDS = (
    "capture,port,stage,trial,type,start_ms,end_ms,freq_mhz,stimulus,known_dbm,truth"
)


def extract(root, table, out):
    """One row per stable reference segment, one result per independently gated millisecond."""
    plan = read_csv(table, FIELDS)
    require(plan, "Empty segment list")
    root = Path(root).resolve(strict=True)
    batch = {}
    for i, r in enumerate(plan):
        run = identifier(r["capture"])
        require(
            r["port"] in PORTS
            and r["stage"] in ("fit", "check")
            and r["type"] in ("levels", "gates"),
            "Check segment port, stage and type",
        )
        identifier(r["trial"])
        batch.setdefault(run, []).append((i + 1, r))
    levels = []
    gates = []
    audit = []
    runs = {}
    split_dict = {}
    for run, items in batch.items():
        p = (root / run).resolve(strict=True)
        require(p.is_relative_to(root), "Run outside working directory")
        meta, data = load_capture(p)
        require(
            meta["kind"] in ("capture", "pps_capture") and meta["run"] == run,
            "Only local, real, named calibration runs",
        )
        require(meta["raw_sha256"] not in runs.values(), "Reused capture")
        runs[run] = meta["raw_sha256"]
        require(
            len({x[1]["stage"] for x in items}) == 1,
            "Do not split one recording into development and check",
        )
        require(len({x[1]["trial"] for x in items}) == 1, "One trial ID per recording")
        occupied = set()
        for row, r in items:
            trial, kind, port, stage = r["trial"], r["type"], r["port"], r["stage"]
            require(
                split_dict.setdefault(trial, stage) == stage,
                "A trial cannot cross splits",
            )
            role = port[0]
            a = int(r["start_ms"])
            b = int(r["end_ms"])
            require(0 <= a < b <= meta["seconds"] * 1000, "Out-of-capture range")
            ix = PORTS.index(port)
            ks = meta["rate"] // 1000
            d = data[a * ks : b * ks]
            code = d["v"][:, ix]
            require(
                not np.any(d["flags"] & (FRAME | LATE | BUSY))
                and int(code.min()) > 0
                and int(code.max()) < 32761,
                "Clipping/timing fault in calibration segment",
            )
            for ms in range(a, b):
                require((port, ms) not in occupied, "Overlapping calibration labels")
                occupied.add((port, ms))
            # Never average V over different RF powers. Only the steady reference permits a median code.
            if kind == "levels":
                require(
                    role in ("M", "Y")
                    and b - a >= 10
                    and r["stimulus"] in ("cw", "wideband", "mixture"),
                    "Need a stable M/Y reference, >=10ms",
                )
                power = number(r["known_dbm"], -155, 5)
                f = number(r["freq_mhz"], 2300, 6000)
                levels.append(
                    [
                        port,
                        stage,
                        trial,
                        f,
                        r["stimulus"],
                        power,
                        float(np.median(code)),
                    ]
                )
            else:
                require(
                    role in ("A", "R") and r["truth"] in ("on", "off"),
                    "Need direction truth from another instrument",
                )
                for cell in code.reshape(-1, ks):
                    gates.extend(
                        [
                            [port, stage, trial, r["truth"], int(cell.min())],
                            [port, stage, trial, r["truth"], int(cell.max())],
                        ]
                    )
            audit.append(
                [
                    row,
                    run,
                    port,
                    b - a,
                    *np.round(np.percentile(code, [0, 1, 50, 99, 100]), 3),
                ]
            )
    dst = folder(out)
    if levels:
        export(dst / "levels.csv", SCHEMA["levels"], levels)
    if gates:
        export(dst / "gates.csv", SCHEMA["gates"], gates)
    export(
        dst / "windows.csv",
        "source_row,run,port,duration_ms,min_code,p01,median,p99,max_code",
        audit,
    )
    write_json(dst / "provenance.json", dict(plan_sha256=digest(table), runs=runs))
    print("Segment references", dst)
