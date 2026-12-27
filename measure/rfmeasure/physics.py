"""All powers before dB conversion use milliwatts. No internal DJI measurements."""

import numpy as np

from .common import calibrated_range, db, export, mw, number, read_csv, require

K = 1.380649e-23
T0 = 290.0


def thermal_dbm(bw_hz, ta_k=290.0, nf_db=0.0):
    bw = number(bw_hz, 1, 1e10, "ENBW")
    ta = number(ta_k, 0.01, 2e4, "Ta")
    f = mw(number(nf_db, 0, 60, "NF"))
    return float(db(1000 * K * bw * (ta + T0 * (f - 1))))


def y_factor(frac):
    """Input equivalent receiver noise with cold/hot source at the SAME plane.
    ENR uses the hot minus 290 K definition. Uncertainties are worst-case bounds."""
    vals = []
    for field, lo, hi in [
        ("enr_db", 0, 40),
        ("hot_dbm", -200, 40),
        ("cold_dbm", -200, 40),
        ("cold_k", 1, 600),
        ("enbw_hz", 1, 1e10),
        ("antenna_k", 1, 1e4),
    ]:
        m = number(frac[field], lo, hi, field)
        w = number(frac["u_" + field], 0, hi - lo, "u_" + field)
        require(lo <= m - w <= m + w <= hi, "Check uncertainty on " + field)
        vals.append([m - w, m, m + w])
    (en, hot, cold, tc, bw, ta) = vals

    # Te increases with Th and decreases with Tc and Y if Th>Tc.
    def hi(j):
        return 2 - j

    nf = []
    n = []
    ys = []
    te = []
    for j in range(3):
        i = hi(j)
        y = mw(hot[i] - cold[j])
        th = T0 * (1 + mw(en[j]))
        require(
            th > tc[i] and y > 1.0,
            "Y not resolvable or source temperatures inconsistent",
        )
        t = (th - y * tc[i]) / (y - 1)
        require(t >= 0, "Negative equivalent noise temperature; check gain and ENR")
        f = float(db(1 + t / T0))
        nf.append(f)
        te.append(t)
        ys.append(float(db(y)))
        n.append(thermal_dbm(bw[j], ta[j], f))
    return dict(nf_db=nf, n_dbm=n, noise_temp_k=te, y_db=ys[::-1])


def noise_demo(inp, out):
    rows = read_csv(inp, "port,enr_db,hot_dbm,cold_dbm,enbw_hz,antenna_k")
    require(
        rows and len(set(r["port"] for r in rows)) == len(rows), "One row per plane"
    )
    results = []
    for r in rows:
        vals = y_factor(r)
        n = vals["n_dbm"]
        results.append(
            [
                r["port"],
                *n,
                max(n[2] - n[1], n[1] - n[0]),
                *vals["nf_db"],
                *vals["noise_temp_k"],
                *vals["y_db"],
            ]
        )
    export(
        out,
        "port,n_lo_dbm,n_dbm,n_hi_dbm,u_n_db,nf_lo_db,nf_db,nf_hi_db,te_lo_k,te_k,te_hi_k,y_lo_db,y_db,y_hi_db",
        results,
    )


def solve(mx, ay, settings):
    """Envelope of all compatible nonnegative S and I.
    M-Nm=S+I, Y-Ny=aS+bI. Ratio bounds include transfer uncertainty.
    Intersect a convex polygon in (S,I), returning exact projected extrema.
    This is conditional on the nuisance intervals and incoherent addition.
    No point estimate if an endpoint is censored or intervals too wide.
    """
    xp = np.atleast_1d(np.asarray(mx, float))
    yp = np.atleast_1d(np.asarray(ay, float))
    require(xp.shape == yp.shape and xp.ndim == 1, "Two equally sized vectors needed")
    ok = np.isfinite(xp) & np.isfinite(yp)

    def obs(p, role):
        u = number(settings["u_" + role + "_db"], 0.00001, 20)
        lo, hi = calibrated_range(p, u)
        n = number(settings["noise_" + role + "_dbm"], -200, -15)
        nl, nh = calibrated_range(
            n, number(settings["u_noise_" + role + "_db"], 0.00001, 30)
        )
        return np.maximum(0.0, lo - nh), hi - nl, nl, nh, n

    xl, xh, nl, nh, n = obs(xp, "m")
    yl, yh, _, _, ny = obs(yp, "y")

    def coeff(key):
        lo, hi = [number(t, -80, 80, key) for t in settings[key + "_db"]]
        require(lo <= hi, "Reversed ratio interval")
        return mw(lo), mw(hi)

    al, ah = coeff("a")
    bl, bh = coeff("b")
    require(
        bl > ah and db(bl / ah) >= 6.0 - 1e-8,
        "Auxiliary probe must discriminate I vs S by >=6 dB AFTER expanding errors",
    )
    w = number(settings.get("limit_db", 6), 0.01, 6)
    # Work in units of the largest input per observation to make comparisons stable.
    scale = np.maximum(1e-35, np.maximum(xh, yh))
    X, Xh, Y, Yh = [z / scale for z in (xl, xh, yl, yh)]
    planes = [
        (-1.0, 0.0, 0.0),
        (0.0, -1.0, 0.0),
        (-1.0, -1.0, -X),
        (1.0, 1.0, Xh),
        (al, bl, Yh),
        (-ah, -bh, -Y),
    ]
    slo = np.full(xp.shape, np.inf)
    shi = -slo
    il = slo.copy()
    ih = shi.copy()
    for j, (p, q, r) in enumerate(planes):
        for a, b, c in planes[:j]:
            d = p * b - a * q
            if abs(d) < 1e-14:
                continue
            s = (r * b - c * q) / d
            i = (p * c - a * r) / d
            valid = ok & (xh >= 0) & (yh >= 0)
            for e, f, g in planes:
                valid &= e * s + f * i <= g + 2e-12 * np.maximum(1.0, np.abs(g))
            s = np.maximum(s, 0.0)
            i = np.maximum(i, 0.0)
            np.minimum(slo, s, out=slo, where=valid)
            np.maximum(shi, s, out=shi, where=valid)
            np.minimum(il, i, out=il, where=valid)
            np.maximum(ih, i, out=ih, where=valid)
    feasible = np.isfinite(slo)
    slo, shi, il, ih = [
        np.where(feasible, x * scale, np.nan) for x in (slo, shi, il, ih)
    ]
    for lower, upper in [(slo, shi), (il, ih)]:
        lower[lower < scale * 1e-12] = 0.0
        upper[upper < scale * 1e-12] = 0.0
    # Nominal inversion, accepted only inside the validated range, not projected onto it.
    a = np.sqrt(al * ah)
    b = np.sqrt(bl * bh)
    x = mw(xp) - mw(n)
    y = mw(yp) - mw(ny)
    s = (b * x - y) / (b - a)
    i = (y - a * x) / (b - a)
    uncensored = feasible & (slo > 0) & (il > 0)
    tight = uncensored & (db(shi) - db(slo) <= w) & (db(ih) - db(il) <= w)
    good = tight & (s >= slo) & (s <= shi) & (i >= il) & (i <= ih)
    state = np.select(
        [~ok, ~feasible, ~uncensored, ~tight, ~good],
        ["not_measured", "incompatible", "one_sided", "wide", "nominal_outside"],
        "conditional",
    )
    return dict(
        status=state,
        feasible=feasible,
        ok=good,
        s_mw_lo=slo,
        s_mw_hi=shi,
        i_mw_lo=il,
        i_mw_hi=ih,
        s_lo_dbm=db(slo),
        s_hi_dbm=db(shi),
        i_lo_dbm=db(il),
        i_hi_dbm=db(ih),
        s_dbm=np.where(good, db(s), np.nan),
        i_dbm=np.where(good, db(i), np.nan),
        n_dbm=np.full(xp.shape, n),
        n_lo_dbm=np.full(xp.shape, db(nl)),
        n_hi_dbm=np.full(xp.shape, db(nh)),
        sinr_lo_db=db(slo / (ih + nh)),
        sinr_hi_db=db(shi / (il + nl)),
        sinr_db=np.where(good, db(s / (i + mw(n))), np.nan),
    )
