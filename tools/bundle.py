"""Assemble the offline build, source project and public references.

Usage: python3 tools/bundle.py [output_dir]
Only named paths in this repository are included. Runtime third-party
licenses are present in the executable HTML and the source package.
"""

from __future__ import annotations
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import csv
import json
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / "output"


def collect():
    # Releases and the legacy O4 packager share an explicit, reviewed inventory.
    manifest = (
        (ROOT / "tools/release-files.txt").read_text(encoding="utf-8").splitlines()
    )
    files = [ROOT / name for name in manifest]
    paths = {p.relative_to(ROOT).as_posix(): p for p in files}
    for path, p in paths.items():
        assert (
            p.resolve().is_relative_to(ROOT)
            and not p.is_symlink()
            and p.stat().st_size > 0
        ), path
        if p.suffix in (".json", ".geojson"):
            json.loads(p.read_text("utf-8"))
        if p.suffix == ".md":
            for uri in re.findall(r"\]\(([^)]+)\)", p.read_text("utf-8")):
                if uri.startswith(("http://", "https://", "#")):
                    continue
                target = (p.parent / uri.split("#")[0]).resolve()
                rel = target.relative_to(ROOT).as_posix()
                assert rel in paths or any(s.startswith(rel + "/") for s in paths), (
                    path,
                    uri,
                )
    return paths


def digest(items):
    return "".join(
        f"{sha256(p.read_bytes()).hexdigest()}  {path}\n"
        for path, p in sorted(items.items())
    )


def pack():
    assert not OUTPUT.is_relative_to(ROOT), (
        "Choose an output folder outside the source tree."
    )
    paths = collect()
    (OUTPUT / "pdf").mkdir(parents=True, exist_ok=True)
    tests = paths["results/tests.log"].read_text("utf-8")
    assert "fail 0" in tests and re.search(r"pass\s+[1-9]", tests)
    browser = paths["results/browser.log"].read_text("utf-8")
    assert (
        "PASS zero external HTTP requests" in browser
        and "PASS dual-band holdout" in browser
    )
    with paths["docs/sources.csv"].open(encoding="utf-8-sig") as f:
        sources = list(csv.DictReader(f))
        assert len(sources) == len(set(r["url"] for r in sources))
    exports = {
        "AirLink.html": "dist/index.html",
        "pdf/AirLink-Guide.pdf": "docs/manual.pdf",
        "AirLink-Sources.csv": "docs/sources.csv",
        "AirLink-Guide.html": "docs/manual.html",
    }
    for destination, source in exports.items():
        shutil.copyfile(paths[source], OUTPUT / destination)
    archive = OUTPUT / "AirLink-Lab.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as z:

        def put(name, data):
            info = ZipInfo("AirLink/" + name, (2026, 12, 24, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)

        for relative, p in sorted(paths.items()):
            put(relative, p.read_bytes())
        put("SHA256SUMS.txt", digest(paths))
    with ZipFile(archive) as z:
        assert z.testzip() is None and len(z.namelist()) == len(paths) + 1
        for relative, p in paths.items():
            assert z.read("AirLink/" + relative) == p.read_bytes()
    public = {filename: OUTPUT / filename for filename in [*exports, archive.name]}
    (OUTPUT / "AirLink-Checksums.txt").write_bytes(digest(public).encode())
    print(
        f"{len(paths) + 1} files in archive, {len(sources)} unique sources, {archive.stat().st_size:,} bytes"
    )
    print(digest(public), end="")


if __name__ == "__main__":
    pack()
