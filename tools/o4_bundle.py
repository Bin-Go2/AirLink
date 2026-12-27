"""Package AirLink and the smaller field sampler. This never fetches data.
python3 tools/o4_bundle.py PATH                  # e.g. ../output/O4
"""

from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import argparse
import csv
import json
import re
import shutil
from bundle import ROOT, collect, digest

START = "先读我.txt"
TOOLS = ("agreement", "join", "monitor", "optical", "plan", "pool", "sync")
EXPORTS = {
    "AirLink-O4.html": "dist/AirLink-O4.html",
    "O4-Field.html": "dist/O4-Field.html",
    "pdf/O4-Guide.pdf": "docs/O4-Guide.pdf",
    "O4-Guide.html": "docs/O4-Guide.html",
    "O4-Start.txt": "docs/O4-Start.txt",
    "O4-Sources.csv": "docs/o4_sources.csv",
    "O4-Search.csv": "docs/o4_queries.csv",
    "O4-Lab-Power.csv": "results/o4_power.csv",
    "O4-Pilot-Air3.csv": "examples/o4/pilot-A/schedule.csv",
    "O4-Pilot-Air3S.csv": "examples/o4/pilot-S/schedule.csv",
    "O4-Pilot-Air3-auto.csv": "examples/o4/pilot-A-auto/schedule.csv",
    "O4-Pilot-Air3S-auto.csv": "examples/o4/pilot-S-auto/schedule.csv",
    "O4-Observation-Air3.csv": "examples/o4/observation-A/schedule.csv",
    "O4-Observation-Air3S.csv": "examples/o4/observation-S/schedule.csv",
    "O4-Probe.csv": "results/o4_proxy.csv",
    "O4-Probe-Timing.csv": "results/o4_proxy_clocks.csv",
    "O4-Resolution.csv": "results/o4_iq_resolution.csv",
}


def build_zip(path, root, files):
    names = sorted(files)
    manifest = ""
    with ZipFile(path, "w", compression=ZIP_DEFLATED, compresslevel=9) as z:

        def put(name, raw):
            item = ZipInfo(root + "/" + name, (2026, 12, 25, 0, 0, 0))
            item.compress_type = ZIP_DEFLATED
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            z.writestr(item, raw, compress_type=ZIP_DEFLATED, compresslevel=9)

        for name in names:
            p = files[name]
            raw = p.read_bytes() if isinstance(p, Path) else p
            assert (
                raw
                and ".." not in name.split("/")
                and not name.startswith("/")
                and (
                    not name.endswith(".mp4")
                    or name == "measure/Practice/Sync-test.mp4"
                )
            )
            manifest += sha256(raw).hexdigest() + "  " + name + "\n"
            put(name, raw)
        put("SHA256SUMS.txt", manifest.encode("utf-8"))
    with ZipFile(path) as z:
        assert len(z.namelist()) == len(names) + 1 and z.testzip() is None
        assert z.read(root + "/SHA256SUMS.txt").decode() == manifest
        for s in manifest.splitlines():
            fingerprint, name = s.split("  ", 1)
            assert sha256(z.read(root + "/" + name)).hexdigest() == fingerprint
    print(path.name, len(names) + 1, "entries", path.stat().st_size, "bytes")


def field(files):
    keep = {
        k: files[k] for k in files if k.startswith(("examples/o4/", "docs/licenses/"))
    }
    public = [
        "dist/AirLink-O4.html",
        "dist/O4-Field.html",
        "dist/o4.mjs",
        "docs/O4-Guide.pdf",
        "docs/o4_sources.csv",
        "docs/o4_exhibits.csv",
        "docs/o4_queries.csv",
        "tools/serve.mjs",
    ]
    public += [f"tools/o4_{tool}.py" for tool in TOOLS]
    for name in public:
        keep[name] = files[name]
    keep["LICENSE"] = files["LICENSE"]
    keep[START] = files["docs/O4-Start.txt"]
    keep["dist/index.html"] = files["dist/AirLink-O4.html"]
    s = files["docs/o4.md"].read_text(encoding="utf-8")
    intro = s.split("## 2　")[0].replace("　[公开结果与实际数据覆盖](o4-data.md)", "")
    book = (
        intro
        + "> 本现场版保留完整包的章节编号。射频校准公式、复算、研究数据和代码测试另见完整包。\n\n"
        + "## 4　"
        + s.split("## 4　", 1)[1].split("## 7　", 1)[0]
    )
    keep["docs/o4.md"] = book.encode("utf-8")
    for ref in re.findall(r"\]\(([^)]+)\)", book):
        if ref.startswith(("https:", "http:", "#")):
            continue
        name = (ROOT / "docs" / ref).resolve().relative_to(ROOT).as_posix()
        assert name in keep or any(k.startswith(name + "/") for k in keep), ref
    notes = files["THIRD_PARTY_NOTICES.md"].read_text(encoding="utf-8")
    notes = re.sub(
        r"\[([^]]+)\]\((?!https?://)[^)]+\)", r"\1（材料索引见完整版）", notes
    )
    keep["THIRD_PARTY_NOTICES.md"] = notes.encode("utf-8")
    keep["requirements.txt"] = (
        b"# Optional tools: Python 3.12. System ffmpeg and ffprobe for optical work.\nnumpy==2.3.5\n"
    )
    return keep


def check(files):
    power = list(
        csv.DictReader(files["results/o4_power.csv"].open(encoding="utf-8-sig"))
    )
    assert len(power) == 414
    for dep in ("tests", "browser", "o4-tests", "o4-browser"):
        log = files[f"results/{dep}.log"].read_text(encoding="utf-8")
        if dep == "tests":
            assert "fail 0" in log and int(re.search(r"pass\s+(\d+)", log)[1]) >= 104
        elif dep == "o4-tests":
            assert "\nOK\n" in log and "FAILED" not in log and "test_two_batches" in log
        else:
            assert "zero external HTTP requests" in log
            if dep == "o4-browser":
                assert "PASS matched training" in log and "PASS paired-site" in log
    calc = json.loads(files["results/o4_verification.json"].read_text())
    assert calc["matched"]["read_regions"] == 480 and len(calc["remote_probe"]) == 4
    for k, v in calc["replay"].items():
        assert sha256(files[k].read_bytes()).hexdigest() == v, k
    load = json.loads(files["results/o4_scale.json"].read_text())
    assert load["full"] and load["test_scores_verified"] and load["pool_consistency"]
    assert sha256(files["dist/o4.mjs"].read_bytes()).hexdigest() == load["cli_sha256"]
    for sha in ["results/o4_protocol.sha256", "results/o4_proxy.sha256"]:
        expected, record = files[sha].read_text().strip().split()
        assert sha256(files[record].read_bytes()).hexdigest() == expected
    for k, p in files.items():
        if k.startswith("examples/o4/") and k.endswith("/plan.json"):
            assert (
                sha256((p.parent / "schedule.csv").read_bytes()).hexdigest()
                == json.loads(p.read_text())["schedule_sha256"]
            )


def package(out):
    assert not out.is_relative_to(ROOT) and out != ROOT.parent / "output"
    files = collect()
    check(files)
    (out / "pdf").mkdir(exist_ok=True, parents=True)
    for name, source in EXPORTS.items():
        shutil.copyfile(files[source], out / name)
        assert (out / name).read_bytes() == files[source].read_bytes()
    lab = out / "AirLink-O4-Lab.zip"
    kit = out / "O4-Field-Kit.zip"
    build_zip(lab, "AirLink", {**files, START: files["docs/O4-Start.txt"]})
    build_zip(kit, "O4-Field-Kit", field(files))
    checks = digest({k: out / k for k in [*EXPORTS, lab.name, kit.name]})
    (out / "O4-Checksums.txt").write_text(checks, encoding="utf-8")
    print(checks, end="")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out", type=Path, nargs="?", default=ROOT.parent / "output/O4")
    package(p.parse_args().out.resolve())
