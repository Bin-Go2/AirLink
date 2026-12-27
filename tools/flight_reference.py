"""Relative checks from reported experimental summaries, never raw packets.
The two secondary calculations are intentionally not used to tune the simulator.
Source and transformations are captured in each output record.
"""

import math
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
# Nekrasov et al., Sensors 2019, 19(16), 3479 (CC BY 4.0).
# Table 1: one-variable changes from a horizontal receiver and elevated
# transmitter at the road site. RSSI = GLM and reception = ZINB predictions.
levels = [
    (9, -84.1888, 0.1859),
    (12, -84.2479, 0.2025),
    (15, -84.5907, 0.2147),
    (18, -85.2649, 0.2117),
    (21, -85.1696, 0.2025),
    (24, -85.8722, 0.2234),
    (27, -85.6163, 0.2100),
    (30, -85.7763, 0.2130),
    (46, -87.2114, 0.2040),
    (61, -86.8529, 0.1897),
    (76, -88.1146, 0.1563),
    (91, -87.4706, None),
    (122, -87.7332, None),
]
ref = levels[8]


def delta(height, range_m, tx=0.5):
    return -20 * math.log10(
        math.hypot(range_m, height - tx) / math.hypot(range_m, ref[0] - tx)
    )


points = [
    dict(
        height_m=h,
        rssi_glm_dbm=r,
        prr_zinb=p,
        relative_db=r - ref[1],
        friis_relative_db=delta(h, 113),
    )
    for h, r, p in levels
]
stats = []
for d in [101, 113, 125]:
    e = [delta(h, d) - (v - ref[1]) for h, v, _ in levels if h != ref[0]]
    stats.append(
        dict(
            horizontal_m=d,
            other_heights=len(e),
            rms_curve_difference_db=math.sqrt(sum(x * x for x in e) / len(e)),
            max_abs_difference_db=max(map(abs, e)),
        )
    )
case = dict(
    source="https://doi.org/10.3390/s19163479",
    table=1,
    credit="Nekrasov, Allen, Artamonova & Belding (2019), CC BY 4.0",
    data_catalog="https://doi.org/10.25349/D9KS3W",
    method="Rounded altitude labels, 46 m anchor (150 ft), elevated TX 0.5 m, horizontal RX, road. Treat baseline range class 101–125 m at its midpoint, then test endpoints. 12 non-anchor heights, uniformly weighted. GLM estimates conditioned on received packets, not raw RSSI. ZINB values are a distinct model. No calibration of the drone video link.",
    reference_height_m=46,
    ground_height_m=0.5,
    baseline_rssi_glm_dbm=ref[1],
    vertical_minus_horizontal_db=-89.6226 - ref[1],
    vertical_prr=0.125,
    horizontal_prr=ref[2],
    points=points,
    range_checks=stats,
)
# Smith et al., aviation propagation study, NTRS 20180005226:
# table 2, L = L_fs + F. Only a subset, in dB, at C band, not 5.8 GHz.
nasa = dict(
    source="https://ntrs.nasa.gov/citations/20180005226",
    table=2,
    method="C-band 5030–5091 MHz. Selected published fade depths F at 1%, 50%, 99% of time. Loss L=FSPL+F. Not an extrapolation to 5.8 GHz.",
    F_db={
        "seawater": [-7.76, -2.08, 5.90],
        "freshwater": [-6.99, -1.14, 7.03],
        "suburban": [-6.97, -0.42, 9.61],
        "near_urban": [-6.82, -0.37, 6.18],
        "hilly": [-3.93, 1.70, 11.16],
    },
)
assert len(points) == 13 and len([p for p in points if p["prr_zinb"] is not None]) == 11
assert points[8]["relative_db"] == 0 and points[8]["friis_relative_db"] == 0
assert all(a < b < c for a, b, c in nasa["F_db"].values())
(ROOT / "results").mkdir(exist_ok=True)
(ROOT / "results" / "flight-reference.json").write_text(
    json.dumps(dict(ucsb=case, nasa=nasa), ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)
print("Relative RSSI curves, not raw packet errors", stats)
