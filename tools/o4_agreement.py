"""Audit two independent optical reviews before RF unblinding.
python3 tools/o4_agreement.py A-review.json B-review.json NEW_FOLDER
Agreement does not establish ground truth. No video or signal data needed.
"""

import json
import csv
import re
import argparse
from pathlib import Path

KINDS = ("freeze", "artifact", "video_down", "rc_lost")


def load(path):
    j = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if j.get("format") != "AirLink-Review-1" or j.get("reviewed") is not True:
        raise ValueError(
            "Both readers must finish independent reviews before comparing."
        )
    ident = j["info"]["run_id"]
    if not re.fullmatch(r"[\w\u3400-\u9fff][\w. /:+\-\u3400-\u9fff]{0,95}", ident):
        raise ValueError("Invalid run ID.")
    length = float(j["info"]["duration_ms"])
    if not 0 < length <= 14400000:
        raise ValueError("Bad recording length.")
    events = {k: [] for k in (*KINDS, "unknown")}
    for e in j["events"]:
        a, b = float(e["a"]), float(e["b"])
        if (
            e["k"] not in events
            or e["review"] not in ("confirmed", "uncertain")
            or not 0 <= a < b <= length + 0.01
        ):
            raise ValueError(e)
        kind = e["k"] if e["review"] == "confirmed" else "unknown"
        if kind == "freeze" and b - a < 249.9999:
            raise ValueError("Confirmed freeze shorter than 250 ms")
        events[kind].append((a, min(b, length)))
    return ident, length, j.get("media_identity", ""), events


def merge(spans, gap=0):
    z = []
    for a, b in sorted(spans):
        if z and a <= z[-1][1] + gap:
            z[-1] = (z[-1][0], max(z[-1][1], b))
        else:
            z.append((a, b))
    return z


def ms(s):
    return sum(b - a for a, b in s)


def fraction(a, b):
    return a / b if b > 1.0e-7 else None


def intersect(a, b):
    x = y = 0
    out = []
    while x < len(a) and y < len(b):
        start = max(a[x][0], b[y][0])
        end = min(a[x][1], b[y][1])
        if end > start:
            out.append((start, end))
        if a[x][1] <= b[y][1]:
            x += 1
        else:
            y += 1
    return out


def agreement(one, two, tolerance=100):
    if not 0 <= tolerance <= 250:
        raise ValueError("Tolerance must be between 0 and 250 ms.")
    name, total, file, a = one
    if name != two[0] or abs(total - two[1]) > 0.01:
        raise ValueError("Different run or duration.")
    file2 = two[2]
    if (
        file
        and file2
        and (
            file.split("-")[0] != file2.split("-")[0]
            or ("-" in file and "-" in file2 and file != file2)
        )
    ):
        raise ValueError("Different recording fingerprints.")
    b = two[3]
    verified = bool(file and file == file2 and "-" in file)
    masked = merge(a["unknown"] + b["unknown"])
    ok = total - ms(masked)
    if ok <= 0:
        raise ValueError("No jointly reviewed time.")

    def valid(interval):
        return interval[0] > 0 and not any(x <= interval[0] < y for x, y in masked)

    def visible(intervals):
        return ms(intervals) - ms(intersect(intervals, masked))

    pairs = []
    summary = []

    def record(k, status, u=None, v=None):
        pairs.append(
            dict(
                run_id=name,
                event=k,
                status=status,
                first_start_ms=u[0] if u else None,
                first_end_ms=u[1] if u else None,
                second_start_ms=v[0] if v else None,
                second_end_ms=v[1] if v else None,
                second_minus_first_ms=v[0] - u[0] if u and v else None,
            )
        )

    for u in masked:
        record("unknown", "mask_union", u)
    for k in KINDS:
        raw1, raw2 = merge(a[k]), merge(b[k])
        # Do not turn the 500 ms episode-merging rule into extra impaired time.
        left = visible(raw1)
        right = visible(raw2)
        both = visible(intersect(raw1, raw2))
        expected = (left * right + (ok - left) * (ok - right)) / ok**2
        po = 1 - (left + right - 2 * both) / ok
        kappa = fraction(po - expected, 1 - expected)
        u = merge(raw1, 500)
        v = merge(raw2, 500)
        for t in u:
            if not valid(t):
                record(k, "first_masked_or_left", t)
        for t in v:
            if not valid(t):
                record(k, "second_masked_or_left", None, t)
        x = [z for z in u if valid(z)]
        y = [z for z in v if valid(z)]
        # Ordered one-to-one: onsets within a list are strictly >500 ms
        # apart after merging, so tolerance <=250 cannot create a tie.
        i = j = 0
        dt = []
        while i < len(x) or j < len(y):
            if j >= len(y) or (i < len(x) and x[i][0] + tolerance < y[j][0]):
                record(k, "first_only", x[i])
                i += 1
            elif i >= len(x) or x[i][0] > y[j][0] + tolerance:
                record(k, "second_only", None, y[j])
                j += 1
            else:
                dt.append(abs(y[j][0] - x[i][0]))
                record(
                    k,
                    "end_disagreement"
                    if abs(y[j][1] - x[i][1]) > tolerance
                    else "matched",
                    x[i],
                    y[j],
                )
                i += 1
                j += 1
        summary.append(
            dict(
                run_id=name,
                event=k,
                duration_ms=total,
                sample_hash_match=int(verified),
                common_visible_ms=ok,
                mask_union_ms=ms(masked),
                tolerance_ms=tolerance,
                first_starts=len(x),
                second_starts=len(y),
                matched=len(dt),
                onset_F1=fraction(2 * len(dt), len(x) + len(y)),
                mean_abs_onset_ms=fraction(sum(dt), len(dt)),
                first_affected_ms=left,
                second_affected_ms=right,
                both_ms=both,
                time_iou=fraction(both, left + right - both),
                time_kappa=kappa,
            )
        )
    return summary, pairs


def process(a, b, d, tol):
    if Path(a).resolve() == Path(b).resolve():
        raise ValueError("Use two independently created review files.")
    results, pairs = agreement(load(a), load(b), tol)
    if d.is_dir() and any(d.iterdir()):
        raise ValueError("Use a new output folder.")
    d.mkdir(parents=True, exist_ok=True)
    for key, rr, cols in [
        ("agreement", results, list(results[0])),
        (
            "adjudication",
            pairs,
            [
                "run_id",
                "event",
                "status",
                "first_start_ms",
                "first_end_ms",
                "second_start_ms",
                "second_end_ms",
                "second_minus_first_ms",
            ],
        ),
    ]:
        with (d / (key + ".csv")).open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            w.writerows(rr)
    return results


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("first", type=Path)
    p.add_argument("second", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument(
        "--tolerance", type=float, default=100, help="Symmetric onset tolerance, ms"
    )
    a = p.parse_args()
    print(
        json.dumps(
            process(a.first, a.second, a.out, a.tolerance), indent=2, ensure_ascii=False
        )
    )
