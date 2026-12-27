import csv
import hashlib
import json
import math
import re
from pathlib import Path

import numpy as np

PORTS = ("M24", "M58", "R24", "R58", "A24", "A58", "Y24", "Y58")
BANDS = ("24", "58")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def identifier(name):
    require(
        isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,60}", name),
        'run_id must be 1..60 ASCII letters, digits, "_" or "-"',
    )
    return name


def number(x, low, high, name="value"):
    y = float(x)
    require(math.isfinite(y) and low <= y <= high, f"{name} must be in [{low}, {high}]")
    return y


def digest(path):
    with Path(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read_json(path):
    def pairs(p):
        d = dict(p)
        require(len(d) == len(p), "duplicate key in JSON")
        return d

    return json.loads(
        Path(path).read_text(encoding="utf-8-sig"),
        object_pairs_hook=pairs,
        parse_constant=lambda x: number(x, 0, 0),
    )


def write_json(path, obj):
    def cast(z):
        if isinstance(z, np.ndarray):
            return z.tolist()
        if isinstance(z, np.generic):
            return z.item()
        raise TypeError(type(z))

    with Path(path).open("x", encoding="utf8") as f:
        json.dump(obj, f, ensure_ascii=False, default=cast, indent=2, allow_nan=False)
        f.write("\n")


def folder(out):
    p = Path(out)
    p.mkdir(exist_ok=False, parents=True)
    return p


def export(path, fields, rows):
    with Path(path).open("x", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(fields.split(",") if isinstance(fields, str) else fields)
        w.writerows(rows)


def read_csv(path, required=""):
    with Path(path).open(encoding="utf-8-sig", newline="") as f:
        t = csv.DictReader(f)
        keys = t.fieldnames
        require(
            keys
            and len(keys) == len(set(keys))
            and all(k in keys for k in required.split(",") if k),
            f"{path}: missing fields or repeated header, need {required}",
        )
        data = list(t)
        require(
            all(None not in r and None not in r.values() for r in data),
            f"{path}: inconsistent columns",
        )
        return data


def mw(dbm):
    return np.power(10.0, np.asarray(dbm) * 0.1)


def db(x):
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(np.asarray(x) > 0, 10 * np.log10(x), np.nan)


def show(x, d=4):
    return round(float(x), d) if np.isfinite(x) else ""


def pct(x, q=50):
    x = np.asarray(x)
    x = x[np.isfinite(x)]
    return show(np.percentile(x, q)) if len(x) else ""


def calibrated_range(median, err):
    return mw(np.asarray(median) - err), mw(np.asarray(median) + err)
