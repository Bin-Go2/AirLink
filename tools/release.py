"""Build audited offline archives from an explicit inventory, never a working directory glob.

Run from any directory with Python 3.11+. The Windows checkout preserves byte-exact
CSV fixtures through .gitattributes. Refreshing the inventory or building a tagged release also requires a Git checkout.
"""

import argparse
import json
import posixpath
from tempfile import TemporaryDirectory
from urllib.parse import quote, urlsplit
import csv
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import re
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from bundle import ROOT, collect, digest
from o4_bundle import check as check_legacy
import versions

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
    ensure(check_local_links(files) >= len(links.refs), "Application links missing")
    print(f"Verified {len(files)} files and {len(links.refs)} offline destinations.")
    return files, links.refs


MARKDOWN_LINK = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")


def internal(name, url):
    path = urlsplit(url)
    if path.netloc or path.scheme or not path.path:
        return None
    return posixpath.normpath(posixpath.join(posixpath.dirname(name), path.path))


def check_local_links(files):
    count = 0
    for name, f in files.items():
        if name.endswith(".md"):
            hrefs = [match[1] for match in MARKDOWN_LINK.findall(f.read_text("utf-8"))]
        elif name.endswith(".html"):
            parser = Links()
            parser.feed(f.read_text("utf-8"))
            hrefs = parser.refs
        else:
            continue
        for ref in hrefs:
            loc = internal(name, ref)
            if loc is not None:
                ensure(
                    loc in files or any(p.startswith(loc + "/") for p in files),
                    f"{name} points outside the package: {ref}",
                )
                count += 1
    return count


def compact_notices(files, directory):
    """Link references to omitted source files to the same public release tag."""
    version = json.loads(files["package-lock.json"].read_text(encoding="utf8"))["version"]
    base = f"https://github.com/Bin-Go2/AirLink/blob/v{version}/"

    def rewrite(match, current):
        title, url = match.groups()
        path = internal(current, url)
        if (
            path is None
            or path in files
            or any(k.startswith(path + "/") for k in files)
        ):
            return match.group(0)
        ensure(
            (ROOT / path).is_file() and (ROOT / path).resolve().is_relative_to(ROOT),
            path,
        )
        return f"[{title}（在线）]({base}{quote(path)})"

    for name, f in list(files.items()):
        if not name.endswith(".md"):
            continue
        src = f.read_text(encoding="utf8")
        content = MARKDOWN_LINK.sub(lambda m, n=name: rewrite(m, n), src)
        if content != src:
            dest = directory / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content.encode("utf-8"))
            files[name] = dest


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


def package(out, files, links, report=None):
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
        "measure/O4-Field.html",
        "measure/analysis/input/o4_iq_sources.csv",
        "measure/analysis/method.md",
        "docs/sources.csv",
        "docs/o4_sources.csv",
        "docs/o4_exhibits.csv",
        "docs/o4_sweep_sources.csv",
        "docs/research.md",
        "package-lock.json",
        "results/nist-observation.json",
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
    if report:
        for subset in sets.values():
            subset["CHANGELOG.md"] = files["CHANGELOG.md"]
    with TemporaryDirectory(dir=out) as staging:
        compact_notices(sets["AirLink-Offline"], Path(staging))
        for name, subset in sets.items():
            print(name, check_local_links(subset), "internal links checked")
            archive(out / (name + ".zip"), name, subset)
    assets = {name: out / name for name in versions.ZIPS}
    if report:
        (out / "RELEASE.md").write_bytes(report.notes.encode("utf-8"))
        (out / "CHANGELOG.md").write_bytes(report.changelog.encode("utf-8"))
        assets["CHANGELOG.md"] = out / "CHANGELOG.md"
    sums = digest(assets)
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
    p.add_argument("--tag", help="Stamp the checked-out tag into the packages")
    p.add_argument("--releases", type=Path, help="Published GitHub release metadata as JSON")
    opts = p.parse_args()
    if bool(opts.tag) != bool(opts.releases) or (opts.tag and not opts.output):
        p.error("Use --tag and --releases together with --output")
    if opts.refresh:
        names = tracked() | {INDEX}
        valid_names(names)
        (ROOT / INDEX).write_bytes(("\n".join(sorted(names)) + "\n").encode())
        print(f"Review {len(names)} paths in {INDEX} and stage the manifest.")
        return
    files, links = check_project()
    if opts.tag:
        records = json.loads(opts.releases.read_text(encoding="utf-8"))
        report = versions.generate(opts.tag, records)
        with TemporaryDirectory() as tmp:
            stamped = versions.stamp(files, Path(tmp), report)
            package(opts.output, stamped, links, report)
    elif opts.output:
        package(opts.output, files, links)


if __name__ == "__main__":
    main()
