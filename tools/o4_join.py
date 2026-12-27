"""Assemble one AirLink O4 campaign from one folder per run (standard library).
Each directory contains runs.csv, sync.csv, events.csv, rf.csv. If present,
monitor_audit.json is cross-checked against the declared uncertainty."""

import argparse
import csv
import json
import shutil
import tempfile
import math
from pathlib import Path
from contextlib import ExitStack


def join(inputs, dest, blind=False):
    if dest.exists() and any(dest.iterdir()):
        raise ValueError("Use an empty output folder.")
    names = ["runs", "sync", "rf"] + ([] if blind else ["events"])
    ids = set()
    headers = {}
    sinks = {}
    counts = {s: 0 for s in names}
    dest.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as root:
        with ExitStack() as stack:
            for folder in inputs:
                current = None
                for name in names:
                    with (folder / (name + ".csv")).open(
                        encoding="utf-8-sig", newline=""
                    ) as file:
                        data = csv.reader(file)
                        header = next(data)
                        if name not in headers:
                            headers[name] = header
                            sinks[name] = csv.writer(
                                stack.enter_context(
                                    (Path(root) / (name + ".csv")).open(
                                        "w", encoding="utf-8-sig", newline=""
                                    )
                                )
                            )
                            sinks[name].writerow(header)
                        if headers[name] != header:
                            raise ValueError(
                                f"{folder} {name}: different column order or header"
                            )
                        j = header.index("run_id")
                        n = 0
                        for row in data:
                            if not row or all(not s.strip() for s in row):
                                continue
                            if len(row) != len(header):
                                raise ValueError(f"{folder} {name} bad row")
                            n += 1
                            if current is None:
                                current = row[j]
                                if current in ids:
                                    raise ValueError("Duplicate run_id " + current)
                                ids.add(current)
                                stamps = folder / "sync_audit.json"
                                if stamps.is_file():
                                    sa = json.loads(stamps.read_text())
                                    if current != sa["run_id"]:
                                        raise ValueError(
                                            "Marker and video run IDs differ"
                                        )
                                    bound = float(row[header.index("sync_error_ms")])
                                    if (
                                        not math.isfinite(bound)
                                        or bound + 1e-7 < sa["minimum_sync_error_ms"]
                                    ):
                                        raise ValueError(
                                            "Declared timing error below LED bound."
                                        )
                                audit = folder / "monitor_audit.json"
                                if audit.is_file():
                                    m = json.loads(audit.read_text())
                                    if current != m["run_id"]:
                                        raise ValueError(
                                            "Monitor and video run IDs differ"
                                        )
                                    for label, expected in [
                                        ("d_error_db", m["max_d_error_db"]),
                                        ("n_error_db", m["u_receiver_noise_db"]),
                                    ]:
                                        v = float(row[header.index(label)])
                                        if not math.isfinite(v) or v + 1e-7 < expected:
                                            raise ValueError(
                                                f"{current}: {label} below monitor bound {expected:.5f}"
                                            )
                            if row[j] != current:
                                raise ValueError("Mismatching run_id in " + str(folder))
                            counts[name] += 1
                            sinks[name].writerow(row)
                        if (
                            name == "runs"
                            and n != 1
                            or name == "sync"
                            and n < 3
                            or name == "rf"
                            and n < 1
                        ):
                            raise ValueError(f"Check {folder}/{name}.csv count")
        dest.mkdir(exist_ok=True)
        for item in Path(root).iterdir():
            shutil.move(str(item), str(dest / item.name))
    return counts


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("dest", type=Path)
    p.add_argument("runs", type=Path, nargs="+")
    p.add_argument("--blind", action="store_true", help="Do not load event tables.")
    a = p.parse_args()
    print(join(a.runs, a.dest, a.blind))
