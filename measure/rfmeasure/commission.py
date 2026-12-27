"""Commission an AD7606 assembly with eight different DC taps, NO RF connected."""

import numpy as np

from .common import PORTS, number, require, write_json
from .wire import BUSY, FRAME, LATE, load_capture


def dc(raw, out, volts, tol_mv=25.0, ripple_mv=10.0):
    reference = np.array([number(z, 0.1, 3.4, "tap V") * 1000 for z in volts])
    require(
        len(reference) == 8 and np.min(np.diff(np.sort(reference))) >= 150,
        "Provide eight measured voltages separated by at least 150 mV",
    )
    tol = number(tol_mv, 1, 60, "tolerance mV")
    ripple = number(ripple_mv, 1, 50, "ripple mV")
    m, d = load_capture(raw)
    require(
        m["kind"] == "capture",
        "DC input commissioning requires a real ADC-mode capture",
    )
    # Skip half a second at the ends. Reference must be constant for the entire capture.
    w = d[m["rate"] // 2 : -m["rate"] // 2]
    bad = (w["flags"] & (LATE | BUSY | FRAME)) != 0
    estimates = np.median(w["v"], axis=0) * 5000 / 32768
    v = np.percentile(w["v"], [0.5, 99.5], axis=0) * 5000 / 32768
    span = v[1] - v[0]
    deviation = estimates - reference
    wrong = (np.abs(deviation) > tol) | (span > ripple)
    match = np.argmin(np.abs(estimates[:, None] - reference[None, :]), axis=1)
    details = []
    for ix, port in enumerate(PORTS):
        details.append(
            dict(
                channel=ix + 1,
                port=port,
                meter_mv=reference[ix],
                adc_mv=estimates[ix],
                error_mv=deviation[ix],
                p005_p995_span_mv=span[ix],
                closest_meter_tap=int(match[ix]) + 1,
                within_limits=bool(not wrong[ix]),
            )
        )
    ok = not wrong.any() and not bad.any()
    qc = dict(
        run=m["run"],
        raw_sha256=m["raw_sha256"],
        median_tolerance_mv=tol,
        p005_p995_limit_mv=ripple,
        bad_samples=int(bad.sum()),
        dc_wiring_check=ok,
        measurements=details,
        scope="DC inputs and ordering only. Does not test detector accuracy, aperture, front end or isolation.",
    )
    write_json(out, qc)
    require(
        ok,
        "DC wiring check failed. See JSON, inspect jumpers, clock, ground, levels and channel order.",
    )
    print("DC wiring check passed. No RF calibration implied.")
    return qc
