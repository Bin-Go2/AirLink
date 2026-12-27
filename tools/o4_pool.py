"""Register independent, blinded test batches and combine verified results.

python3 tools/o4_pool.py register batches.json sealed/B01 sealed/B02
python3 tools/o4_pool.py combine batches.json revealed combined

The second step expects revealed/B01, revealed/B02, etc. from 'reveal'.
No training or test-time threshold selection. Uses only Python stdlib and
NumPy. Store the registry hash outside this folder before examining labels.
"""

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import re
import numpy as np

TARGETS = ("freeze", "artifact", "video_down", "rc_lost")
MODELS = ("prior", "signal", "average", "burst")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.write("\n")
    print(path.name, digest(path))


def key(name):
    check(
        re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._-]{0,63}", name),
        "Use short anonymous batch names",
    )
    return name


def register(out, folders):
    """Make the complete sparse-event study roster before unblinding."""
    entries = {}
    source = None
    for folder in folders:
        name = key(folder.name)
        record = read(folder / "commit.json")
        check(
            record["version"] == 1
            and digest(folder / "development.json") == record["development_sha256"]
            and digest(folder / "predictions.csv") == record["predictions_sha256"],
            "Mismatched blind files",
        )
        if source is None:
            source = record["development_sha256"]
        check(
            source == record["development_sha256"],
            "All batches must share frozen development",
        )
        identity = digest(folder / "commit.json")
        check(
            name not in entries and identity not in entries.values(),
            "Duplicate name or identical commitment",
        )
        entries[name] = identity
    check(len(entries) > 0, "No batches")
    out.parent.mkdir(parents=True, exist_ok=True)
    save(out, dict(format="AirLink-Pool-1", development=source, batches=entries))


def close(u, v):
    return (
        (u is v)
        if u is None or v is None
        else math.isclose(u, v, rel_tol=1e-10, abs_tol=1e-12)
    )


def inspect_batch(folder, commit, development):
    """Verify all checksums and cross-check additive quantities."""
    f = folder / "verified-commit.json"
    c = read(f)
    check(
        c["version"] == 1
        and digest(f) == commit
        and c["development_sha256"] == development
        and c["predictions_sha256"] == digest(folder / "scores.csv"),
        "Commitment mismatch",
    )
    p = folder / "pool-rows.json"
    check(
        digest(p) == (folder / "pool-rows.sha256").read_text().split()[0],
        "Review rows digest mismatch",
    )
    a = read(p)
    check(
        a["version"] == 1
        and a["commit_sha256"] == commit
        and a["report_sha256"] == digest(folder / "report.json")
        and a["ledger_sha256"] == digest(folder / "events-test.csv"),
        "Review manifest mismatch",
    )
    b = read(folder / "report.json")
    check(
        b["locked"]
        and b["runs"]
        and all(r["split"] == "test" and r["reviewed"] for r in b["runs"]),
        "Only verified test sessions",
    )
    lookup = {r["id"]: r for r in b["runs"]}
    rows = a["rows"]
    check(
        len(lookup) == len(b["runs"])
        and len(rows) == len(lookup) * 4
        and {(r["id"], r["kind"]) for r in rows}
        == {(i, k) for i in lookup for k in TARGETS},
        "Incomplete test rows",
    )
    for r in rows:
        x = lookup[r["id"]]
        check(all(x[y] == r[y] for y in ("block", "date", "site")), "Group mismatch")
        check(
            0 <= r["positives"] <= r["decisions"] <= r["eligible"]
            and 0 <= r["visible"] <= r["events"]
            and r["events"] + r["excluded"] == x["events"][r["kind"]],
            "Invalid counts",
        )
        check(r["band"] in (2.4, 5.8, None), "Unknown frequency")
        check(
            all(0 <= u <= r["decisions"] + 1e-8 for u in r["loss"].values()),
            "Invalid squared loss",
        )
        active = b["model"]["targets"].get(r["kind"], {})
        check(
            active.get("threshold") == r["threshold"]
            and set(r["loss"]) == (set(MODELS) if active else set()),
            "Changed model or threshold",
        )
        if r["threshold"] is None:
            check(
                all(r[n] is None for n in ("hit", "falseCount", "useful", "ignored")),
                "Invented alarm performance",
            )
        else:
            check(
                0 <= r["useful"] <= r["hit"] <= r["visible"]
                and r["falseCount"] >= 0
                and r["ignored"] >= 0,
                "Invalid alarm totals",
            )
    for item in b["results"]:
        selected = [r for r in rows if r["kind"] == item["kind"]]
        z = item["sizes"]["test"]
        for k, v in [
            ("n", "decisions"),
            ("visible", "visible"),
            ("events", "events"),
            ("eligible", "eligible"),
            ("pos", "positives"),
        ]:
            check(z[k] == sum(r[v] for r in selected), "Inconsistent row counts")
        for m in item["models"]:
            n = z["n"]
            check(
                close(
                    m["summary"]["brier"],
                    math.fsum(r["loss"][m["variant"]] for r in selected) / n
                    if n
                    else None,
                ),
                "Inconsistent Brier score",
            )
            if m["variant"] == "burst" and m["alarms"]:
                for col in ["useful", "hit", "falseCount", "ignored"]:
                    check(
                        m["alarms"][col] == sum(r[col] for r in selected),
                        "Inconsistent locked operating point",
                    )
    return (
        b,
        rows,
        dict(
            name=folder.name,
            review_sha256=digest(p),
            labels_sha256=a["events_sha256"],
            runs=len(lookup),
        ),
    )


def div(a, b):
    return a / b if b else None


def bootstrap(blocks):
    """Paired 95% percentile intervals, 2,000 draws of whole groups.
    Include unscorable groups in the all-onset recall denominator.
    """
    names = [
        "average_minus_signal",
        "burst_minus_average",
        "recall_all",
        "useful_recall",
        "false_per_hour",
        "recall_scorable",
    ]
    answer = {name: None for name in names}
    x = np.asarray(list(blocks.values()), dtype=float)
    # n, SSE_delta1, SSE_delta2, events, hits, useful, false, visible
    if len(x) < 8 or np.count_nonzero(x[:, 0]) < 8:
        return answer
    rng = np.random.default_rng(90459)

    def sample(u):
        # Avoid a groups x draws x features tensor for a long campaign.
        return np.concatenate(
            [u[rng.integers(len(u), size=(50, len(u)))].sum(axis=1) for _ in range(40)]
        )

    def limits(a, b):
        ok = (b > 0) & np.isfinite(a)
        if np.sum(ok) < 1900:
            return None
        q = a[ok] / b[ok]
        if np.ptp(q) < 1e-12:
            return None
        return np.quantile(q, [0.025, 0.975]).tolist()

    chosen = sample(x[x[:, 0] > 0])
    allstarts = sample(x[(x[:, 0] > 0) | (x[:, 3] > 0)])
    for j, metric in enumerate(names[:2]):
        answer[metric] = limits(chosen[:, j + 1], chosen[:, 0])
    answer["recall_all"] = limits(allstarts[:, 4], allstarts[:, 3])
    answer["useful_recall"] = limits(allstarts[:, 5], allstarts[:, 3])
    answer["false_per_hour"] = limits(chosen[:, 6] * 36000.0, chosen[:, 0])
    answer["recall_scorable"] = limits(chosen[:, 4], chosen[:, 7])
    return answer


def one(rows, target, band):
    sel = [
        r for r in rows if r["kind"] == target and (band == "all" or r["band"] == band)
    ]
    if not sel:
        return None
    blocks = {}
    has_model = bool(sel[0]["loss"])
    alarm = sel[0]["threshold"] is not None
    for u in sel:
        check(
            (bool(u["loss"]) == has_model and u["threshold"] == sel[0]["threshold"]),
            "Different models or thresholds",
        )
        v = blocks.setdefault(u["block"], np.zeros(8))
        loss = u["loss"]
        v += np.array(
            [
                u["decisions"],
                loss["average"] - loss["signal"] if has_model else np.nan,
                loss["burst"] - loss["average"] if has_model else np.nan,
                u["events"],
                u["hit"] if alarm else np.nan,
                u["useful"] if alarm else np.nan,
                u["falseCount"] if alarm else np.nan,
                u["visible"],
            ]
        )

    def total(col):
        return sum(r[col] for r in sel)

    B = bootstrap(blocks)
    n = total("decisions")
    vis = total("visible")
    all_events = total("events")
    positive = total("positives")
    valid = sum(v[0] > 0 for v in blocks.values())
    scores = {
        k: div(math.fsum(u["loss"][k] for u in sel), n) if has_model else None
        for k in MODELS
    }

    def delta(a, b):
        return scores[a] - scores[b] if has_model and n else None

    hours = n / 36000
    coverage = div(n, total("eligible"))
    row = dict(
        kind=target,
        band=band,
        runs=len(sel),
        groups=len(blocks),
        effective_groups=int(valid),
        events=all_events,
        visible=vis,
        excluded=total("excluded"),
        n=n,
        positive=positive,
        hours=hours,
        coverage=coverage,
        **{k + "_brier": v for k, v in scores.items()},
        average_minus_signal=delta("average", "signal"),
        burst_minus_average=delta("burst", "average"),
        threshold=sel[0]["threshold"],
        hit=total("hit") if alarm else None,
        false=total("falseCount") if alarm else None,
        ignored=total("ignored") if alarm else None,
        recall_all=div(total("hit"), all_events) if alarm else None,
        recall_scorable=div(total("hit"), vis) if alarm else None,
        useful_recall=div(total("useful"), all_events) if alarm else None,
        precision=div(total("hit"), total("hit") + total("falseCount"))
        if alarm
        else None,
        false_per_hour=div(total("falseCount"), hours) if alarm else None,
        zero_false_upper95=-math.log(0.05) / hours
        if alarm and hours and total("falseCount") == 0
        else None,
    )
    for name, v in B.items():
        row[name + "_lo"] = v[0] if v else None
        row[name + "_hi"] = v[1] if v else None
    issues = []
    if not has_model:
        issues.append("no_model")
    elif not alarm:
        issues.append("no_threshold")
    if valid < 8:
        issues.append("fewer_than_8_effective_groups")
    if vis < 30:
        issues.append("fewer_than_30_scorable_events")
    if not (0 < positive < n):
        issues.append("missing_class")
    if not coverage or coverage < 0.9:
        issues.append("low_rf_coverage")
    if not B["burst_minus_average"]:
        issues.append("unstable_delta_interval")
    row["limits"] = " ".join(issues)
    return row


def combine(manifest, reviewed, out):
    roster = read(manifest)
    check(
        roster["format"] == "AirLink-Pool-1" and roster["batches"],
        "Invalid frozen batch list",
    )
    use = roster["batches"]
    check(
        {p.name for p in reviewed.iterdir() if p.is_dir()} == set(use),
        "Missing or unregistered batch",
    )
    data = []
    info = []
    seen_runs = set()
    seen_groups = set()
    seen_days = set()
    basis = None
    warnings = set()
    counts = set()
    for folder, sha in sorted(use.items()):
        check(sha not in counts, "Repeated commitment")
        counts.add(sha)
        b, rows, entry = inspect_batch(
            reviewed / key(folder), sha, roster["development"]
        )
        calc = (b["model"], b["maxFph"], b["substrate"], b["monitor"])
        if basis is None:
            basis = calc
        check(
            calc == basis and b["substrate"]["tick"] == 100,
            "Changed model, time reference or setup",
        )
        runs = {r["id"] for r in rows}
        groups = {r["block"] for r in rows}
        days = {(r["site"], r["date"]) for r in rows}
        check(
            not (runs & seen_runs or groups & seen_groups or days & seen_days),
            "Overlapping runs, groups or site-days across batches",
        )
        seen_runs.update(runs)
        seen_groups.update(groups)
        seen_days.update(days)
        data.extend(rows)
        info.append(entry)
        warnings.update(b["warnings"])
    check(bool(data), "Empty test")
    if len({s for s, d in seen_days}) < len(seen_days):
        warnings.add("跨日使用相同测点，站点日可能仍有相关性。")
    if any(r["band"] is None for r in data):
        warnings.add("不能归入固定频段的场次仅进合计，不得用固定频段的资料量代替全批。")
    summary = []
    for k in TARGETS:
        for band in ("all", 2.4, 5.8):
            row = one(data, k, band)
            if row is not None:
                row = dict(monitor=basis[3], profile=basis[0]["profile"], **row)
                if (
                    row["false_per_hour"] is not None
                    and row["false_per_hour"] > basis[1]
                ):
                    row["limits"] = (row["limits"] + " over_false_alarm_budget").strip()
                summary.append(row)
    check(
        not out.exists() or not any(out.iterdir()), "Output must be an empty directory"
    )
    out.mkdir(parents=True, exist_ok=True)
    with (out / "pooled.csv").open("x", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(summary[0]))
        w.writeheader()
        w.writerows(summary)
    body = dict(
        scope="Fixed development, test batches only. No refitting, pooling APs or probability calibration.",
        registry_sha256=digest(manifest),
        development_sha256=roster["development"],
        batches=info,
        monitor=basis[3],
        max_fph=basis[1],
        time_settings=basis[2],
        warnings=sorted(warnings),
        runs=len(seen_runs),
        groups=len(seen_groups),
        distinct_site_days=len(seen_days),
        metrics=summary,
    )
    save(out / "pooled.json", body)
    return body


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    cmds = p.add_subparsers(dest="command", required=True)
    spec = cmds.add_parser("register")
    spec.add_argument("registry", type=Path)
    spec.add_argument("sealed", nargs="+", type=Path)
    run = cmds.add_parser("combine")
    run.add_argument("registry", type=Path)
    run.add_argument("reviewed", type=Path)
    run.add_argument("output", type=Path)
    args = p.parse_args()
    if args.command == "register":
        register(args.registry, args.sealed)
    else:
        b = combine(args.registry, args.reviewed, args.output)
        print(
            "Verified test batches:",
            len(b["batches"]),
            "runs:",
            b["runs"],
            "groups:",
            b["groups"],
        )
