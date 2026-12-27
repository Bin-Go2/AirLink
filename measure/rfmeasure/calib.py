"""Fit analogue transfer and direction witnesses. All references are external."""

from pathlib import Path

import numpy as np

from .common import (
    BANDS,
    PORTS,
    digest,
    identifier,
    mw,
    number,
    read_csv,
    read_json,
    require,
    write_json,
)
from .physics import solve

SCHEMA = {
    "levels": "port,stage,trial,freq_mhz,stimulus,known_dbm,code",
    "gates": "port,stage,trial,truth,code",
    "ratios": "band,stage,trial,component,m_excess_dbm,y_excess_dbm",
    "noise": "port,kind,n_dbm,u_db,evidence",
    "holdout": "band,trial,m_code,y_code,s_truth_dbm,i_truth_dbm",
}


def asfloat(rows, k, lo, hi):
    return np.array([number(r[k], lo, hi, k) for r in rows])


def partition(rows):
    tr = [r for r in rows if r["stage"] == "fit"]
    va = [r for r in rows if r["stage"] == "check"]
    require(
        tr and va and len(tr) + len(va) == len(rows),
        "Need fit and independent check rows",
    )
    names = [{identifier(r["trial"]) for r in rr} for rr in (tr, va)]
    require(not names[0] & names[1], "Repeated trial across fit and check")
    return tr, va


def subset(rows, key, values):
    require(
        set(r[key] for r in rows) == set(values), "Expected exactly: " + str(values)
    )
    return [[r for r in rows if r[key] == item] for item in values]


def fit_level(rows, extra):
    tr, va = partition(rows)
    port = rows[0]["port"]
    band = port[1:]
    lo, hi = (2400, 2483.5) if band == "24" else (5725, 5850)
    spans = []
    for rr, c in ((tr, 5), (va, 3)):
        freqs = asfloat(rr, "freq_mhz", lo - 30, hi + 30)
        require(
            len(np.unique(freqs)) >= 3
            and np.min(abs(freqs - lo)) <= 3
            and np.min(abs(freqs - hi)) <= 3
            and np.min(abs(freqs - (lo + hi) * 0.5)) <= (hi - lo) / 5,
            "Need at least three frequencies through both band edges",
        )
        for f in set(freqs):
            ps = {v["known_dbm"] for v in rr if float(v["freq_mhz"]) == f}
            band_levels = set(map(float, ps))
            spans.append((min(band_levels), max(band_levels)))
            require(len(band_levels) >= c, "Too few levels at " + str(f))
            if rr is va:
                require(
                    {"wideband", "mixture"}.issubset(
                        {r["stimulus"] for r in rr if float(r["freq_mhz"]) == f}
                    ),
                    "Need held-out waveform and mixture at each frequency",
                )
    codes = asfloat(tr, "code", 1, 32760)
    powers = asfloat(tr, "known_dbm", -155, 5)
    require(np.ptp(powers) >= 20 and np.ptp(codes) >= 300, "Insufficient span")
    slope, intercept = np.polyfit(powers, codes, 1)
    require(6 < abs(slope) < 1200, "Implausible V/dB slope or polarity")
    y = asfloat(va, "known_dbm", -155, 5)
    # The represented range must be common to every calibration and check frequency.
    lo = max(s[0] for s in spans)
    hi = min(s[1] for s in spans)
    require(hi - lo >= 18, "Narrow verification range")
    residual = (asfloat(va, "code", 1, 32760) - intercept) / slope - y
    fit_error = np.max(np.abs((codes - intercept) / slope - powers))
    u = max(fit_error, float(np.max(np.abs(residual)))) + extra
    require(u < 10, "Calibrate a narrower level/frequency range")
    return dict(
        code_per_db=float(slope),
        zero_code=float(intercept),
        lo_dbm=lo,
        hi_dbm=hi,
        n_fit=len(tr),
        n_check=len(va),
        check_max_db=np.max(np.abs(residual)),
        check_mae_db=np.mean(np.abs(residual)),
        u_db=u,
    )


def level(raw, cal):
    est = (raw - cal["zero_code"]) / cal["code_per_db"]
    belongs = (
        np.isfinite(est)
        & (est >= cal["lo_dbm"])
        & (est <= cal["hi_dbm"])
        & (raw > 0)
        & (raw < 32761)
    )
    return np.where(belongs, est, np.nan)


def fit_gate(rows):
    tr, va = partition(rows)

    def get(rr):
        for r in rr:
            require(r["truth"] in ("on", "off"), "Gate truth must be on/off")
        parts = subset(rr, "truth", ["off", "on"])
        for g in parts:
            require(
                len(g) >= 10 and len(set(r["trial"] for r in g)) >= 2,
                "Gate requires at least 10 points from two trials for each state",
            )
        return [asfloat(g, "code", 1, 32760) for g in parts]

    cold, hot = get(tr)
    low, high = get(va)
    sign = np.sign(np.median(hot) - np.median(cold))
    relhigh = np.min(hot * sign)
    rellow = np.max(cold * sign)
    span = relhigh - rellow
    require(span >= 50, "No stable witness separation")
    off = rellow + span * 0.25
    on = relhigh - span * 0.25
    require(
        (low * sign <= off).all() and (high * sign >= on).all(),
        "Held-out witness errors. Reject this gate.",
    )
    # Below/above the validated witness domain we cannot trust even a strong detection.
    return dict(
        min_code=float(min(cold.min(), hot.min(), low.min(), high.min())),
        max_code=float(max(cold.max(), hot.max(), low.max(), high.max())),
        sign=float(sign),
        off=float(off),
        on=float(on),
        n_fit=len(tr),
        n_check=len(va),
        check_gap_codes=float(np.min(high * sign) - np.max(low * sign)),
    )


def gate_state(raw, g):
    oriented = raw * g["sign"]
    return np.select(
        [
            (raw <= 0) | (raw >= 32761) | (raw < g["min_code"]) | (raw > g["max_code"]),
            oriented >= g["on"],
            oriented <= g["off"],
        ],
        [-1, 1, 0],
        -1,
    ).astype(np.int8)


def fit_ratios(rows, component, margin):
    rr = [r for r in rows if r["component"] == component]
    fit, check = partition(rr)

    def vector(group):
        require(
            len(group) >= 6 and len(set(r["trial"] for r in group)) >= 2,
            "Insufficient independent transfer checks",
        )
        return asfloat(group, "y_excess_dbm", -150, 10) - asfloat(
            group, "m_excess_dbm", -150, 10
        )

    f = vector(fit)
    test = vector(check)
    low = np.min(f) - margin
    high = np.max(f) + margin
    require(
        np.min(test) >= low and np.max(test) <= high,
        "Transfer ratio failed holdout. Change geometry or downgrade.",
    )
    return [float(low), float(high)]


def coverage_hull(s, i):
    """2-D convex hull of independently checked mixtures in (S dBm, I dBm)."""
    pts = sorted({(float(x), float(y)) for x, y in zip(s, i)})

    def chain(coords):
        result = []
        for v in coords:
            while len(result) > 1:
                a, b = result[-2:]
                if (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (
                    v[0] - a[0]
                ) > 1e-10:
                    break
                result.pop()
            result.append(v)
        return result[:-1]

    h = chain(pts) + chain(reversed(pts))
    require(len(h) >= 3, "Check cases need to span a nonzero area in the S and I plane")
    return h


def within_hull(s, i, hull):
    valid = np.isfinite(s) & np.isfinite(i)
    for a, b in zip(hull, hull[1:] + hull[:1]):
        valid &= (b[0] - a[0]) * (i - a[1]) - (b[1] - a[1]) * (s - a[0]) >= -1.0e-9
    return valid


def validate_mixture(rows, coeff, cals, band, truth_error):
    """Holdout observations are not used to estimate or tighten attenuation."""
    require(
        len(rows) >= 12 and len(set(r["trial"] for r in rows)) >= 3,
        "Need 12 mixtures in >=3 withheld trials per band",
    )
    x = level(asfloat(rows, "m_code", 1, 32760), cals["M" + band])
    y = level(asfloat(rows, "y_code", 1, 32760), cals["Y" + band])
    s = asfloat(rows, "s_truth_dbm", -155, 0)
    i = asfloat(rows, "i_truth_dbm", -155, 0)
    require(
        np.sum(s > i) >= 3 and np.sum(i > s) >= 3, "Verify both dominance directions"
    )
    out = solve(x, y, coeff)
    ok = out["ok"]
    require(
        np.count_nonzero(ok) >= max(8, 0.5 * len(rows)),
        "Mixture check has too few usable pairs",
    )
    require(
        np.sum(ok & (s > i)) >= 3 and np.sum(ok & (s < i)) >= 3,
        "Only one dominance direction validated",
    )
    result = dict(
        support_dbm=coverage_hull(s[ok], i[ok]),
        s_min=float(s[ok].min()),
        s_max=float(s[ok].max()),
        i_min=float(i[ok].min()),
        i_max=float(i[ok].max()),
        sir_min=float((s - i)[ok].min()),
        sir_max=float((s - i)[ok].max()),
        trials=len(set(r["trial"] for r in rows)),
        n=len(rows),
        joint_usable=int(ok.sum()),
        joint_coverage=float(ok.mean()),
    )
    for tag, t in [("s", s), ("i", i)]:
        within = (out[tag + "_mw_lo"] <= mw(t - truth_error)) & (
            out[tag + "_mw_hi"] >= mw(t + truth_error)
        )
        error = np.abs(out[tag + "_dbm"][ok] - t[ok]) + truth_error
        result[tag + "_mae_plus_bound_db"] = error.mean()
        result[tag + "_max_plus_bound_db"] = error.max()
        result[tag + "_contained"] = int(within[ok].sum())
        require(
            np.all(within[ok]) and np.max(error) <= 3.0,
            "External holdout truth not contained, or mean model off by >3 dB",
        )
    return result


def fit_profile(source, out):
    src = Path(source)
    meta = read_json(src / "protocol.json")
    require(
        not any(str(meta[j]).startswith("SET_") for j in ("rig", "profile")),
        "Choose rig and profile identifiers",
    )
    require(
        meta["kind"] in ("simulation", "bench", "field"),
        "Choose bench, field or simulation",
    )
    identifier(meta["rig"])
    identifier(meta["profile"])
    require(
        meta["kind"] == "simulation"
        or not any("SYNTHETIC" in str(v).upper() for v in meta.values()),
        "Synthetic evidence cannot be reused on real data",
    )
    seen = set()
    trial_split = {}

    def read(k):
        p = src / (k + ".csv")
        r = read_csv(p, SCHEMA[k])
        require(r, k + " empty")
        if k == "holdout":
            require(
                not seen.intersection({identifier(o["trial"]) for o in r}),
                "Mixture check must have its own reserved trials",
            )
        else:
            for row in r:
                if "trial" in row:
                    tid = identifier(row["trial"])
                    require(
                        trial_split.setdefault(tid, row["stage"]) == row["stage"],
                        "A trial appears on both sides of a split",
                    )
                    seen.add(tid)
        return r

    def asserted(key):
        require(
            isinstance(meta.get(key), str)
            and meta[key].strip() not in ["", "TODO", "unknown", "TBD"],
            "Evidence ID missing: " + key,
        )

    nb = meta["channels"]
    require(nb in (2, 4, 6, 8), "Channels 2/4/6/8")
    require(
        meta["kind"] != "field" or nb <= 4,
        "Field mode supports only the stationary M and R probes",
    )
    do_split = meta.get("separation") is True
    model = {
        "schema": 1,
        "meta": meta,
        "levels": {},
        "gates": {},
        "split": {},
        "verification": {},
    }
    if meta.get("absolute") is True:
        asserted("level_evidence")
        names = list(PORTS[:2]) + (["Y24", "Y58"] if nb == 8 else [])
        margin = number(meta["u_instrument_and_drift_db"], 0.01, 10)
        for name, rr in zip(names, subset(read("levels"), "port", names)):
            model["levels"][name] = fit_level(rr, margin)
    if meta.get("gating") is True:
        require(nb >= 4, "No witness connected")
        asserted("direction_evidence")
        names = list(PORTS[2 : min(nb, 6)])
        for name, rr in zip(names, subset(read("gates"), "port", names)):
            model["gates"][name] = fit_gate(rr)
    if do_split:
        require(
            meta["kind"] != "field" and nb == 8 and model["levels"] and model["gates"],
            "Separation requires all 8 channels, a fixed verified bench, levels and both witnesses",
        )
        for k in (
            "isolation_evidence",
            "geometry",
            "holdout_reference",
            "noise_evidence",
            "incoherent_addition",
            "before_after_reference",
        ):
            asserted(k)
        margin = number(meta["ratio_guard_db"], 0.05, 15)
        u = number(meta["truth_error_db"], 0.01, 3)
        nr = read("noise")
        require(
            len(nr) == 4 and {a["port"] for a in nr} == {"M24", "M58", "Y24", "Y58"},
            "Need four distinct noise references",
        )
        require(
            all(
                o["evidence"].strip() not in ("", "TODO")
                and o["kind"] in ("characterized", "assumption")
                for o in nr
            ),
            "Unknown noise basis",
        )
        noises = {o["port"]: o for o in nr}
        ratios = subset(read("ratios"), "band", BANDS)
        validation = subset(read("holdout"), "band", BANDS)
        for b, rr, t in zip(BANDS, ratios, validation):
            require(
                set(v["component"] for v in rr) == {"S", "I"}, "Invalid ratio component"
            )
            coeff = {
                "a_db": fit_ratios(rr, "S", margin),
                "b_db": fit_ratios(rr, "I", margin),
                "limit_db": number(meta["max_width_db"], 0.01, 6),
            }
            for role in ("m", "y"):
                port = role.upper() + b
                coeff["u_" + role + "_db"] = model["levels"][port]["u_db"]
                coeff["noise_" + role + "_dbm"] = number(
                    noises[port]["n_dbm"], -180, -20
                )
                coeff["u_noise_" + role + "_db"] = number(
                    noises[port]["u_db"], 0.01, 30
                )
                coeff["noise_" + role + "_basis"] = noises[port]["kind"]
            model["verification"][b] = validate_mixture(t, coeff, model["levels"], b, u)
            model["split"][b] = coeff
    require(model["levels"] or model["gates"], "Empty profile; use raw mode")
    if not do_split and meta.get("quiet_noise") is True:
        require(
            meta["kind"] != "field" and nb >= 6 and model["levels"] and model["gates"],
            "Require two witnesses and calibration",
        )
        asserted("noise_evidence")
        noise = read("noise")
        for b in BANDS:
            r = [s for s in noise if s["port"] == "M" + b]
            require(
                len(r) == 1
                and r[0]["kind"] in ("characterized", "assumption")
                and r[0]["evidence"].strip() not in ("", "TODO"),
                "M noise requires a description",
            )
            model.setdefault("quiet", {})[b] = dict(
                u_m_db=model["levels"]["M" + b]["u_db"],
                noise_m_dbm=number(r[0]["n_dbm"], -180, -20),
                u_noise_m_db=number(r[0]["u_db"], 0.01, 30),
                noise_m_basis=r[0]["kind"],
            )
    model["provenance"] = {
        p.name: digest(p)
        for p in sorted(src.iterdir())
        if p.suffix in [".csv", ".json"] and p.is_file()
    }
    write_json(out, model)
    return model
