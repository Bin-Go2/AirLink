"""Independent check of the shipped frame CLI using cumulative-service inversion.
No simulator import. Read only the executable outputs and known test profiles.
"""

from pathlib import Path
import json
import subprocess
import tempfile
import numpy as np
import pandas as pd

root = Path(__file__).resolve().parents[1]
stats = {}


def cli(args):
    subprocess.run(["node", *args], cwd=root, stdout=subprocess.PIPE, check=True)


def check(name, out):
    source = root / "examples" / (name + ".json")
    link = out / "link"
    target = out / "playback"
    cli(["dist/airlink.mjs", source, link])
    cli(["dist/video.mjs", source, target])
    units = pd.read_csv(target / "video_input.csv")
    deadline = (
        json.loads((target / "video_summary.json").read_text())["deadlineMs"] / 1000
    )
    diff = []
    for p in ("low", "high", "auto"):
        service = pd.read_csv(link / (p + ".csv"))
        video = pd.read_csv(target / ("video_" + p + ".csv"))
        ends = np.r_[0, np.cumsum(service.dt_s.values)]
        payload = np.r_[
            0, np.cumsum(service.dt_s.values * service.service_mbps.values * 125000)
        ]
        assert (
            len(units) == len(video)
            and abs(ends[-1] - (123 if name == "scene0" else 35)) < 1e-6
        )
        present = False
        free = 0.0
        outcomes = []
        for i, (t, byte, key) in enumerate(units.itertuples(index=False, name=None)):
            due = t + deadline
            if due > ends[-1] + 1e-8:
                outcomes.append("censored")
                continue
            start = max(free, t)
            a, b = np.interp([start, due], ends, payload)
            if b + 1e-4 < a + byte:
                present = False
                outcomes.append("expired")
                free = due
            else:
                # Earliest time at which cumulative payload reaches a + bytes.
                k = int(np.searchsorted(payload, a + byte, side="left"))
                k = min(k, len(ends) - 1)
                lo, hi = payload[k - 1], payload[k]
                assert hi > lo
                free = ends[k - 1] + (ends[k] - ends[k - 1]) * (a + byte - lo) / (
                    hi - lo
                )
                diff.append(abs(video.finished_s.iat[i] - free))
                present = bool(key) or present
                outcomes.append("on_time" if present else "reference")
        assert outcomes == video.status.tolist(), (
            name,
            p,
            [
                (i, z, video.status.iat[i])
                for i, z in enumerate(outcomes)
                if z != video.status.iat[i]
            ][:5],
        )
    worst = max(diff, default=0.0)
    assert worst < 5e-6, (name, worst)
    stats[name] = dict(
        rows=3 * len(units), mismatched_labels=0, max_finish_difference_s=worst
    )
    print(name, stats[name], flush=True)


with tempfile.TemporaryDirectory() as folder:
    for case in ("scene0", "short", "long", "sync", "alternate"):
        check(case, Path(folder))
data = {
    "method": "Cumulative payload curve inversion vs slot-wise service integration",
    "rows": sum(x["rows"] for x in stats.values()),
    "cases": stats,
}
(root / "results" / "independent-video.json").write_text(
    json.dumps(data, indent=2) + "\n"
)
