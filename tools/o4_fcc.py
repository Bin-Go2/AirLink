"""Rebuild derived RF reference points from public certification test exhibits.

Run from AirLink with Python 3.10+, curl and Poppler pdftotext. Reference PDFs
stay in an external cache. No radio or network access needed for simulation.
"""

from pathlib import Path
import re
import json
import csv
import math
import statistics
import subprocess
import argparse
import hashlib
from collections import defaultdict

ROOT = Path(__file__).resolve().parents[1]
ID = {"A": "SS3-EB3WBC2303", "B": "SS3-CZ3SCL24", "R": "SS3-RC3312303"}
NAMES = {"A": "Air 3", "B": "Air 3S", "R": "RC 2"}
# Public report identifiers, first printed page and digital exhibit identifier.
FILES = {
    "A6642608": (346, "SZCR230400101304"),
    "A6642609": (398, "SZCR230400101304"),
    "A6642854": (256, "SZCR230400101305"),
    "A6642855": (312, "SZCR230400101305"),
    "B7666819": (1, "4791371445-1-RF-4"),
    "B7666820": (131, "4791371445-1-RF-4"),
    "B7667421": (193, "4791371445-1-RF-5"),
    "B7667422": (231, "4791371445-1-RF-5"),
    "R6643246": (298, "SZCR230400100905"),
    "R6643456": (364, "SZCR230400100907"),
}
ANTS = {
    "A6642800": "Antenna-Information",
    "B7667438": "Antenna-Spec",
    "R6643454": "Antenna-Information",
    "R6643453": "Antenna-Information",
}
# Rated peak single-element gains. For RC 2, the higher of the two antenna
# datasheets is used as an optimistic reference, not a measured array pattern.
GAINS = {
    "A": ([1.5] * 4 + [1] * 2, [2, 2, 3, 3, 2.5, 2.5]),
    "B": ([1.5] * 2 + [1] * 4, [2, 2, 2.5, 2.5, 2.5, 2.5]),
    "R": ([1, 1.5, 1.5, 1], [2, 3, 3, 2]),
}
FREQS = [
    {
        10: [2407.5, 2437.5, 2465.5, 2466.5, 2467.5],
        20: [2412.5, 2414.5, 2416.5, 2437.5, 2453.5, 2456.5, 2458.5, 2462.5],
        40: [2422.5, 2437.5, 2452.5],
        60: [2432.5, 2436.5, 2437.5, 2442.5],
    },
    {
        10: [5730.5, 5787.5, 5844.5],
        20: [5735.5, 5787.5, 5839.5],
        40: [5745.5, 5751.5, 5757.5, 5763.5, 5775.5, 5805.5, 5817.5, 5825.5, 5829.5],
        60: [5755.5, 5787.5, 5819.5],
        80: [5765.5, 5787.5, 5809.5],
    },
]


def freq_list(dev, band):
    result = []
    for mode, fs in FREQS[band].items():
        if dev == "A" and mode > 40:
            continue
        for f in fs if dev == "B" else [fs[0], 5787.5 if band else 2437.5, fs[-1]]:
            result.append((mode, f))
    return result


def url(key):
    slug = "Test-Report"
    if key in ANTS:
        slug = ANTS[key]
    elif key[0] == "B":
        slug += "-SRD-" + {"B7667421": "2", "B7667422": "3"}.get(key, "1")
    return (
        "https://fccid.io/"
        + ID[key[0]]
        + "/Test-Report/"
        + slug
        + "-"
        + key[1:]
        + ".pdf"
    )


def table_text(key, cache):
    f = cache / key
    if not f.exists():
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "2",
                "--max-time",
                "180",
                "-o",
                str(f),
                url(key),
            ],
            check=True,
        )
    data = f.read_bytes()
    if data[:4] != b"%PDF":
        raise ValueError("Missing public exhibit " + key)
    return hashlib.sha256(data).hexdigest(), subprocess.run(
        ["pdftotext", "-layout", str(f), "-"], check=True, capture_output=True
    ).stdout.decode("utf8").split("\f")


def writecsv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def dbadd(a, b):
    return 10 * math.log10(10 ** (a / 10) + 10 ** (b / 10))


def sig(x):
    return round(x, 4)


def errstats(errors):
    return dict(
        n=len(errors),
        mae=sig(statistics.mean(map(abs, errors))),
        rmse=sig(math.sqrt(statistics.mean(z * z for z in errors))),
        max=sig(max(map(abs, errors))),
    )


def read(cache):
    powers = []
    widths = []
    refs = []
    pages = {}
    for key in [*FILES, *ANTS]:
        h, seq = table_text(key, cache)
        first, report = FILES.get(key, (1, "Antenna datasheet"))
        refs.append(
            dict(
                product=NAMES[key[0]],
                fcc_id=ID[key[0]],
                report=report,
                exhibit_id=key[1:],
                first_page=first,
                url=url(key),
                sha256=h,
            )
        )
        for i, page in enumerate(seq, first):
            if not page.strip():
                continue
            pages[key, i] = page

    def lines(key, i):
        pg = pages[key, i]
        assert (
            re.search(r"Page:?\s+" + str(i) + r"\s+of\s+", pg) and FILES[key][1] in pg
        ), (key, i)
        return [" ".join(s.split()) for s in pg.splitlines() if s.strip()]

    def pwr(k, i, band, pair, count, freq, x, y, z):
        dev = k[0]
        mode, nom = freq_list(dev, band)[count]
        assert nom == freq, (k, i, count, nom, freq)
        a, b = pair
        check = dbadd(x, y)
        g, g2 = [GAINS[dev][band][t] for t in pair]
        powers.append(
            dict(
                model=NAMES[dev],
                band_GHz=5.8 if band else 2.4,
                mode_MHz=mode,
                center_MHz=freq,
                tx_a=a,
                tx_b=b,
                port_a_dBm=x,
                port_b_dBm=y,
                conducted_dBm=z,
                sum_error_dB=sig(check - z),
                gain_a_dBi=g,
                gain_b_dBi=g2,
                peak_proxy_dBm=sig(dbadd(x + g, y + g2)),
                exhibit_id=k[1:],
                printed_page=i,
            )
        )

    def width(k, i, band, kind, ant, count, f, w):
        mode, nom = freq_list(k[0], band)[count]
        assert f == nom, (k, i, count, nom, f)
        widths.append(
            dict(
                model=NAMES[k[0]],
                band_GHz=5.8 if band else 2.4,
                mode_MHz=mode,
                center_MHz=f,
                tx=ant,
                metric=kind,
                width_MHz=w,
                ratio=sig(w / mode),
                exhibit_id=k[1:],
                printed_page=i,
            )
        )

    for k, i, band, pair in [
        ("A6642609", 399, 0, (0, 1)),
        ("A6642855", 320, 1, (2, 3)),
        ("R6643246", 344, 0, (1, 2)),
        ("R6643456", 418, 1, (1, 2)),
    ]:
        ls = lines(k, i)
        assert ("ANT%d ANT%d MIMO" % pair) in " ".join(ls)
        rows = [
            s.split()[-6:-2]
            for s in ls
            if s.endswith("<=30 Pass") and re.search(r"\d{4}\.\d+\s+", s)
        ]
        rows = rows[-len(freq_list(k[0], band)) :]
        assert len(rows) == len(freq_list(k[0], band)), (k, i, rows)
        for j, r in enumerate(rows):
            pwr(k, i, band, pair, j, *map(float, r))
    for k, ifr, ito, band in [("B7666820", 138, 146, 0), ("B7667422", 260, 276, 1)]:
        counts = defaultdict(int)
        for i in range(ifr, ito + 1):
            for s in lines(k, i):
                q = re.search(r"Ant(\d) Ant(\d) Total", s, re.I)
                if q:
                    pair = tuple(map(int, q.groups()))
                r = re.search(
                    r"((?:24|5[78])\d{2}\.\d+) (\d+\.\d+) (\d+\.\d+) (\d+\.\d+) 30$", s
                )
                if not r:
                    continue
                pwr(k, i, band, pair, counts[pair], *map(float, r.groups()))
                counts[pair] += 1
        assert len(counts) == 9 and set(counts.values()) == {
            len(freq_list("B", band))
        }, counts
    for k, page0, band in [("A6642608", 379, 0), ("A6642854", 300, 1)]:
        for i, kind in [(page0, "OBW99"), (page0 + 10, "BW6")]:
            rows = []
            for s in lines(k, i):
                r = re.search(r"(\d{4}\.\d+) (\d) (\d+\.\d+)(?: >=0.5)? Pass$", s)
                if r:
                    rows.append(r.groups())
            assert len(rows) >= 9, (k, i, rows)
            for j, (f, ant, w) in enumerate(rows[-9:]):
                width(k, i, band, kind, int(ant), j, float(f), float(w))
    for k, pgs, kind, band in [
        ("B7666819", [108], "BW6", 0),
        ("B7666819", [123], "OBW99", 0),
        ("B7667421", [212, 213], "OBW99", 1),
        ("B7667422", [245], "BW6", 1),
    ]:
        counts = defaultdict(int)
        for i in pgs:
            for s in lines(k, i):
                r = re.search(r"Ant(\d) ((?:24|5[78])\d{2}\.\d+) (\d+\.\d+) ", s)
                if not r:
                    continue
                ant, f, w = r.groups()
                width(k, i, band, kind, int(ant), counts[ant], float(f), float(w))
                counts[ant] += 1
        assert len(counts) == 2 and set(counts.values()) == {
            len(freq_list("B", band))
        }, counts
    return powers, widths, refs, antenna_rows(pages)


def antenna_rows(pages):
    """Keep the antenna number from each sheet. Report order isn't numeric.
    No RC 2 port-to-page mapping is inferred from the pattern illustrations."""
    out = []
    for k in ANTS:
        ant = None
        dev = k[0]
        for (doc, i), t in sorted(pages.items()):
            if doc != k:
                continue
            match = re.search(r"WA23\d\s+UAV\s+S[DR][DR].*?ANT(\d)", t, re.I)
            if match:
                ant = int(match[1])
            for freq, eff, gain in re.findall(
                r"(\d{4})\s*MHz\s+(\d+)%\s+(-?[.\d]+)", t
            ):
                f = float(freq)
                if 4900 < f < 5300:
                    continue
                if dev != "R" and ant is None:
                    raise ValueError("Unknown antenna")
                b = 0 if f < 3000 else 1
                ref = GAINS[dev][b][ant if dev != "R" else int(k.endswith("54"))]
                out.append(
                    dict(
                        model=NAMES[dev],
                        antenna=ant if dev != "R" else "sheet-" + k[1:],
                        band_GHz=5.8 if b else 2.4,
                        freq_MHz=f,
                        efficiency_pct=float(eff),
                        reported_dBi=float(gain),
                        rated_dBi=ref,
                        exhibit_id=k[1:],
                        pdf_page=i,
                    )
                )
        if dev != "R" and {
            a["antenna"] for a in out if a["model"] == NAMES[dev]
        } != set(range(6)):
            raise ValueError(k)
    if len(out) != 130:
        raise ValueError("Antenna table changed " + str(len(out)))
    return out


def table_gain(curve, f):
    # Interpolate reported dB values only inside the tabulated frequency range.
    a = max((p for p in curve if p["freq_MHz"] <= f), key=lambda r: r["freq_MHz"])
    b = min((p for p in curve if p["freq_MHz"] >= f), key=lambda r: r["freq_MHz"])
    x, y = a["freq_MHz"], b["freq_MHz"]
    if x == y:
        return a["reported_dBi"]
    return a["reported_dBi"] + (b["reported_dBi"] - a["reported_dBi"]) * (f - x) / (
        y - x
    )


def apply_antenna(ant, powers):
    curves = defaultdict(list)
    for r in ant:
        curves[r["model"], r["band_GHz"], r["antenna"]].append(r)
    leftout = []
    for kk, c in curves.items():
        c.sort(key=lambda p: p["freq_MHz"])
        for i, r in enumerate(c[1:-1], 1):
            est = table_gain(c[:i] + c[i + 1 :], r["freq_MHz"])
            leftout.append(
                {
                    **r,
                    "linear_pred_dBi": sig(est),
                    "linear_error_dB": sig(est - r["reported_dBi"]),
                    "rated_error_dB": sig(r["rated_dBi"] - r["reported_dBi"]),
                }
            )
    for r in powers:
        f = r["center_MHz"]
        b = r["band_GHz"]
        m = r["model"]
        rc = [
            table_gain(curves["RC 2", b, "sheet-" + x], f)
            for x in ["6643453", "6643454"]
        ]
        r.update(
            rc_sheet_min_dBi=sig(min(rc)),
            rc_sheet_max_dBi=sig(max(rc)),
            tx_table_proxy_dBm="",
        )
        if m == "RC 2":
            continue
        a, y = [table_gain(curves[m, b, r["tx_" + k]], f) for k in "ab"]
        r["tx_table_proxy_dBm"] = sig(dbadd(r["port_a_dBm"] + a, r["port_b_dBm"] + y))
    groups = []
    for dev in ["Air 3", "Air 3S", "RC 2", None]:
        g = [r for r in leftout if dev is None or r["model"] == dev]
        groups.append(
            dict(
                model=dev,
                **{
                    key: errstats([a[key + "_error_dB"] for a in g])
                    for key in ["rated", "linear"]
                },
            )
        )
    return groups, leftout


def transfer_gap(P):
    shared = []
    for a in P:
        if a["model"] != "Air 3":
            continue
        rows = [
            b
            for b in P
            if b["model"] == "Air 3S"
            and all(b[k] == a[k] for k in ("band_GHz", "mode_MHz", "center_MHz"))
        ]
        if not rows:
            continue
        same = [r for r in rows if (r["tx_a"], r["tx_b"]) == (a["tx_a"], a["tx_b"])]
        assert len(same) == 1
        value = same[0]["conducted_dBm"]
        median = statistics.median(r["conducted_dBm"] for r in rows)
        power = a["conducted_dBm"]
        shared.append(
            dict(
                band_GHz=a["band_GHz"],
                mode_MHz=a["mode_MHz"],
                center_MHz=a["center_MHz"],
                pair="%d+%d" % (a["tx_a"], a["tx_b"]),
                air3_dBm=power,
                air3s_matched_dBm=value,
                air3s_median_dBm=median,
                air3s_minus_air3_dB=sig(value - power),
                median_minus_air3_dB=sig(median - power),
            )
        )
    stats = []
    for mode in [10, 20, 40, None]:
        rows = [r for r in shared if not mode or r["mode_MHz"] == mode]
        stats.append(
            dict(
                bw=mode,
                matched=errstats([r["air3s_minus_air3_dB"] for r in rows]),
                median=errstats([r["median_minus_air3_dB"] for r in rows]),
            )
        )
    assert len(shared) == 17
    return stats, shared


def summarize(powers, widths):
    # No interpolation. For each exact mode/centre aggregate only across the
    # reported antenna pairs. A peak gain is not a measured OTA link gain.
    def key(a):
        return a["model"], a["band_GHz"], a["mode_MHz"], a["center_MHz"]

    def pair(a):
        return a["tx_a"], a["tx_b"]

    def summary(group, prop):
        xs = [r[prop] for r in group]
        return list(map(sig, [min(xs), statistics.median(xs), max(xs)]))

    points = []
    for target in sorted(set(map(key, powers))):
        model, band, mode, freq = target
        rows = [r for r in powers if key(r) == target]
        obs = [r for r in widths if key(r) == target and r["metric"] == "OBW99"]
        bw6 = [r for r in widths if key(r) == target and r["metric"] == "BW6"]
        points.append(
            dict(
                model=model,
                band=band,
                bw=mode,
                center=freq,
                pairs=len(rows),
                power=summary(rows, "conducted_dBm"),
                proxy=summary(rows, "peak_proxy_dBm"),
                table=summary(rows, "tx_table_proxy_dBm") if model != "RC 2" else None,
                rcRange=[rows[0]["rc_sheet_min_dBi"], rows[0]["rc_sheet_max_dBi"]],
                obw=summary(obs, "width_MHz") if obs else None,
                bw6=summary(bw6, "width_MHz") if bw6 else None,
                exhibit=rows[0]["exhibit_id"],
                pages=sorted(set(r["printed_page"] for r in rows)),
            )
        )
    trials = []
    data = [r for r in powers if r["model"] == "Air 3S"]
    for r in data:
        domain = [o for o in data if key(r)[:3] == key(o)[:3] and pair(o) != pair(r)]
        exact = [o for o in domain if key(o) == key(r)]
        assert len(exact) == 8

        def pred(train):
            return statistics.median(a["conducted_dBm"] for a in train)

        trials.append(
            dict(
                band_GHz=r["band_GHz"],
                mode_MHz=r["mode_MHz"],
                center_MHz=r["center_MHz"],
                held_pair="%d+%d" % pair(r),
                observed=r["conducted_dBm"],
                constant=sig(pred(domain)),
                frequency=sig(pred(exact)),
            )
        )
    checks = []
    for b in [2.4, 5.8, None]:
        for m in [None, 10, 20, 40, 60, 80]:
            samples = [
                a
                for a in trials
                if (not b or a["band_GHz"] == b) and (not m or a["mode_MHz"] == m)
            ]
            if not samples:
                continue
            checks.append(
                dict(
                    band=b,
                    bw=m,
                    **{
                        k: errstats([a[k] - a["observed"] for a in samples])
                        for k in ["constant", "frequency"]
                    },
                )
            )
    return dict(
        points=points,
        check=checks,
        rows=len(powers),
        widths=len(widths),
        maxSumDiff=max(abs(x["sum_error_dB"]) for x in powers),
    ), trials


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "cache",
        type=Path,
        help="Folder holding original exhibits, fetched on first use",
    )
    parser.add_argument("--out", type=Path, default=ROOT, help="Output project root")
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    for sub in ["results", "src", "docs"]:
        (args.out / sub).mkdir(parents=True, exist_ok=True)
    P, W, refs, ant = read(args.cache)
    ac, ap = apply_antenna(ant, P)
    tc, tp = transfer_gap(P)
    result, trials = summarize(P, W)
    result.update(antennaRows=len(ant), antennaCheck=ac, transfer=tc)
    assert (
        result["rows"] == 414
        and result["widths"] == 200
        and result["maxSumDiff"] <= 0.011
    )
    for name, rows in [
        ("results/o4_power.csv", P),
        ("results/o4_bandwidth.csv", W),
        ("docs/o4_exhibits.csv", refs),
        ("results/o4_pair_holdout.csv", trials),
        ("results/o4_antennas.csv", ant),
        ("results/o4_antenna_holdout.csv", ap),
        ("results/o4_transfer.csv", tp),
    ]:
        writecsv(args.out / name, rows)
    (args.out / "src/o4.json").write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf8",
    )
    (args.out / "results/o4_lab.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )
    print("power / bandwidth / combinations", len(P), len(W), len(trials))
    for r in result["check"]:
        if r["bw"] in (None, 20):
            print(
                r["band"],
                r["bw"],
                r["constant"]["n"],
                r["constant"]["mae"],
                r["frequency"]["mae"],
            )


if __name__ == "__main__":
    main()
