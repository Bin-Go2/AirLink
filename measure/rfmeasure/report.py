"""Offline, local-only event viewer. All data are recorded at 1 ms spacing."""

import base64
import json
from pathlib import Path

import numpy as np

from .common import BANDS, read_csv
from .events import EVENTS
from .reduce import LABELS

SERIES = (
    "m_mv",
    "r_mv",
    "a_mv",
    "y_mv",
    "m_dbm",
    "s_dbm",
    "i_dbm",
    "s_lo_dbm",
    "s_hi_dbm",
    "i_lo_dbm",
    "i_hi_dbm",
    "sinr_db",
    "sinr_lo_db",
    "sinr_hi_db",
    "y_dbm",
    "n_dbm",
    "n_lo_dbm",
    "n_hi_dbm",
)


def viewer(out, meta, rows, clk, bands):
    n = meta["seconds"] * 1000
    buf = np.empty((2, len(SERIES) + 1, n), "<i2")
    for j, b in enumerate(BANDS):
        for k, f in enumerate(SERIES):
            scale = 1 if f.endswith("mv") else 100
            a = bands[b][f] * scale
            buf[j, k] = np.where(
                np.isfinite(a), np.clip(np.rint(a), -32767, 32767), -32768
            )
        buf[j, -1].fill(-1)
        for i, s in enumerate(LABELS):
            buf[j, -1, bands[b]["status"] == s] = i
    controls = read_csv(out / "matched-controls.csv") if clk else []
    payload = dict(
        controls=controls,
        meta=meta,
        events=rows,
        clock=clk,
        status=list(LABELS.values()),
        codes=list(LABELS),
        eventNames=EVENTS,
        n=n,
        cols=SERIES,
        data=base64.b64encode(buf.tobytes()).decode("ascii"),
    )
    html = Path(__file__).with_name("template.html").read_text(encoding="utf8")
    value = json.dumps(
        payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).replace("<", "\\u003c")
    with (out / "timeline.html").open("x", encoding="utf8") as f:
        f.write(html.replace("/*RF8_DATA*/", value))
