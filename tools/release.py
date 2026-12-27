"""Build audited offline archives from an explicit inventory, never a working directory glob.

Run from any directory with Python 3.11+. The Windows checkout preserves byte-exact
CSV fixtures through .gitattributes. A .git directory is needed only for --refresh.
"""

import argparse
import csv
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import re
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from bundle import ROOT, collect, digest
from o4_bundle import check as check_legacy

INDEX = "tools/release-files.txt"
MEDIA = "measure/Practice/Sync-test.mp4"
UF2 = "measure/firmware/airlink-rf8.uf2"
SKIP_EXT = {
    ".rf8",
    ".partial",
    ".pem",
    ".key",
    ".srt",
    ".gpx",
    ".kml",
    ".dat",
    ".p12",
    ".pfx",
    ".bin",
    ".pcap",
    ".iq",
    ".mov",
    ".webm",
    ".h5",
    ".hdf5",
    ".mkv",
    ".o",
    ".elf",
    ".pyc",
    ".zip",
    ".bundle",
}
FORBIDDEN = {
    "node_modules",
    ".git",
    ".env",
    "__pycache__",
    ".venv",
    ".ruff_cache",
    "captures",
    "private",
    "recordings",
    "raw",
}


def ensure(value, msg):
    if not value:
        raise ValueError(str(msg))


def tracked():
    return set(
        subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
        .decode()
        .strip("\0")
        .split("\0")
    )


def valid_names(names):
    ensure(
        len({s.casefold() for s in names}) == len(names),
        "Case-insensitive name collision",
    )
    for name in names:
        path = PurePosixPath(name)
        ensure(
            not path.is_absolute()
            and path.parts
            and ".." not in path.parts
            and path.as_posix() == name,
            name,
        )
        ensure(not re.search(r"[\x00-\x1f\\:]", name), name)
        ensure(
            all(
                i.lower() not in FORBIDDEN and not i.startswith(".env.")
                for i in path.parts
            ),
            name,
        )
        ext = path.suffix.lower()
        ensure(ext not in SKIP_EXT, name)
        if ext == ".mp4":
            ensure(name == MEDIA, name)
        if ext == ".uf2":
            ensure(name == UF2, name)
        f = ROOT / path
        if name != INDEX:
            ensure(
                f.is_file() and f.resolve() == f and f.stat().st_size < 95 * 1024**2,
                name,
            )
            with f.open("rb") as fp:
                ensure(fp.read(4) != b"\x7fELF", name)


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.refs.add(dict(attrs)["href"])


def check_project():
    if not __debug__:
        raise RuntimeError("Run without -O to enable all historical checks.")
    names = (ROOT / INDEX).read_text(encoding="utf8").splitlines()
    valid_names(names)
    ensure(names == sorted(set(names)), "Duplicate or unsorted inventory")
    if (ROOT / ".git").exists():
        delta = set(names) ^ tracked()
        ensure(
            not delta,
            "Inventory differs from Git index. Review --refresh: "
            + str(sorted(delta)[:12]),
        )
    files = collect()
    check_legacy(files)
    for rel, f in files.items():
        if f.suffix == ".csv":
            with f.open(encoding="utf-8-sig", newline="") as fp:
                rows = csv.reader(fp)
                header = next(rows)
                ensure(header and len(set(header)) == len(header), rel)
                for j, r in enumerate(rows, 2):
                    ensure(len(r) == len(header), f"{rel} line {j}")
    links = Links()
    links.feed(files["Start.html"].read_text(encoding="utf8"))
    ensure(
        len(links.refs) >= 12 and not links.refs.difference(files),
        "Missing offline hub file",
    )
    for l, r in [
        ("dist/O4-Field.html", "measure/O4-Field.html"),
        ("docs/o4_iq_sources.csv", "measure/analysis/input/o4_iq_sources.csv"),
        ("results/o4_iq_trace.csv", "measure/analysis/input/o4_iq_trace.csv"),
    ]:
        ensure(
            files[l].read_bytes() == files[r].read_bytes(),
            f"Shared input mismatch: {l} / {r}",
        )
    for k in [
        "measure/analysis/method.sha256",
        "results/o4_protocol.sha256",
        "results/o4_proxy.sha256",
    ]:
        expected, ref = files[k].read_text().strip().split()
        base = ROOT / "measure" if k.startswith("measure/") else ROOT
        ensure(expected == sha256((base / ref).read_bytes()).hexdigest(), k)
    for k in ["measure/BOM.xlsx"]:
        with ZipFile(files[k]) as z:
            ensure(z.testzip() is None, k)
    for k in [f for f in files if f.endswith(".pdf")]:
        with files[k].open("rb") as fp:
            ensure(fp.read(5) == b"%PDF-", k)
    print(f"Verified {len(files)} files and {len(links.refs)} offline destinations.")
    return files, links.refs


def archive(path, root, files):
    stamp = (2026, 12, 27, 0, 0, 0)
    hashes = digest(files)

    def put(z, name, raw):
        item = ZipInfo(root + "/" + name, stamp)
        item.create_system = 3
        item.external_attr = 0o100644 << 16
        z.writestr(item, raw, compress_type=ZIP_DEFLATED, compresslevel=7)

    with ZipFile(path, "x") as z:
        for name in sorted(files):
            put(z, name, files[name].read_bytes())
        put(z, "SHA256SUMS.txt", hashes.encode())
    with ZipFile(path) as z:
        ensure(z.testzip() is None and len(z.namelist()) == len(files) + 1, path)
        ensure(z.read(root + "/SHA256SUMS.txt") == hashes.encode(), path)
        for line in hashes.splitlines():
            value, name = line.split("  ", 1)
            ensure(sha256(z.read(root + "/" + name)).hexdigest() == value, name)
    print(path.name, len(files), "files + manifest,", path.stat().st_size, "bytes")


def package(out, files, links):
    out = out.resolve()
    ensure(
        not out.is_relative_to(ROOT), "Choose a new directory outside the source tree"
    )
    out.mkdir(parents=True, exist_ok=False)
    offline = links | {
        "Start.html",
        "LICENSE",
        "SECURITY.md",
        "THIRD_PARTY_NOTICES.md",
        "measure/THIRD_PARTY_NOTICES.md",
        "measure/docs/Field-card.pdf",
        "measure/Practice/README.txt",
        "measure/lab/COPYING.txt",
    }
    offline.update(
        k
        for k in files
        if k.startswith(("docs/licenses/", "measure/firmware/licenses/"))
        or k == "measure/analysis/input/nist.txt"
    )
    rx = {
        k.removeprefix("measure/"): v
        for k, v in files.items()
        if k.startswith("measure/")
    }
    rx["LICENSE"] = files["LICENSE"]
    sets = {
        "AirLink": files,
        "AirLink-Offline": {k: files[k] for k in offline},
        "AirLink-RF8": rx,
    }
    for name, subset in sets.items():
        archive(out / (name + ".zip"), name, subset)
    sums = digest({p.name: p for p in out.glob("*.zip")})
    (out / "SHA256SUMS.txt").write_bytes(sums.encode())
    print(sums, end="")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument(
        "--refresh",
        action="store_true",
        help="Update the explicit inventory from reviewed staged names.",
    )
    g.add_argument("--check", action="store_true")
    g.add_argument("--output", type=Path)
    opts = p.parse_args()
    if opts.refresh:
        names = tracked() | {INDEX}
        valid_names(names)
        (ROOT / INDEX).write_bytes(("\n".join(sorted(names)) + "\n").encode())
        print(f"Review {len(names)} paths in {INDEX} and stage the manifest.")
        return
    files, links = check_project()
    if opts.output:
        package(opts.output, files, links)


if __name__ == "__main__":
    main()
