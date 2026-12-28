"""Assemble just the approved, browser-ready resources for a GitHub project site."""

import argparse
from base64 import b64encode
from hashlib import sha256
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import versions

ROOT = Path(__file__).resolve().parents[1]
CLIP = "measure/Practice/Sync-test.mp4"
# Only this synthetic clip may be embedded, never a local measurement.
CLIP_SHA = "3a8745e0ef010d56915e34f49cdf66756b631cf11f7d2f9b8d803a6375b12e25"
REPLAY = "measure/Practice/Replay.html"
SIM = "dist/index.html"
O4 = "dist/AirLink-O4.html"
TOOLS = {
    SIM: "dist/manual.pdf",
    O4: "docs/O4-Guide.pdf",
    "dist/O4-Field.html": "docs/O4-Guide.pdf",
    "measure/Example.html": "measure/docs/Guide.pdf",
    "measure/Design.html": "measure/docs/Guide.pdf",
    REPLAY: "measure/docs/Guide.pdf",
}
STATIC = {
    "dist/manual.pdf": "docs/manual.pdf",
    "docs/O4-Guide.pdf": "docs/O4-Guide.pdf",
    "measure/docs/Guide.pdf": "measure/docs/Guide.pdf",
    "measure/BOM.xlsx": "measure/BOM.xlsx",
    "measure/docs/Sources.csv": "measure/docs/Sources.csv",
}
CSP = (
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
    "style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; "
    "worker-src blob:; media-src blob:; base-uri 'none'; form-action 'none'; "
    'object-src \'none\'">'
)
NAV_STYLE = """
#airlink-sites{display:flex;align-items:center;justify-content:space-between;
padding:0 max(14px,3%);background:#0c2339;color:white;gap:8px;
font:13px/1.4 system-ui,"Noto Sans CJK SC",sans-serif;border-bottom:1px solid #34536e}
#airlink-sites a{color:#e0effb;text-decoration:none;padding:9px 0}
#airlink-sites a:first-child{color:#84e9d6;font-weight:650}
#airlink-sites a:hover{text-decoration:underline}
#airlink-sites a:focus-visible{outline:2px solid #ffbd6b}
@media print{#airlink-sites{display:none}}
"""


def source(name):
    path = ROOT / name
    if not path.is_file() or path.resolve() != path or not path.is_relative_to(ROOT):
        raise ValueError(f"Missing or indirect site resource: {name}")
    return path.read_bytes()


def patch(text, anchor, replacement):
    if anchor not in text:
        raise ValueError(f"Source template changed: {anchor[:65]}")
    return text.replace(anchor, replacement, 1)


def practice(text):
    clip = source(CLIP)
    if sha256(clip).hexdigest() != CLIP_SHA:
        raise ValueError("The approved synthetic video has changed")
    # The reviewed file enters the existing duration, sample hash and clock checks.
    # No fetch() permission, upload, autoplay or local file picker is needed.
    text = patch(text, "联动本地原片", "重新载入练习片")
    text = text.replace("只在本机打开原片。", "点击上方按钮可再次联动合成练习片。")
    text = patch(
        text,
        "$('choose').onclick=()=>$('filmFile').click()",
        "const synthetic = new Blob([Uint8Array.from(atob('"
        + b64encode(clip).decode("ascii")
        + "'),c=>c.charCodeAt(0))],{type:'video/mp4'})\n"
        "$('choose').onclick=()=>attach(synthetic)",
    )
    return patch(text, "</script>", "\nattach(synthetic)\n</script>")


def workbench(name, manual):
    text = source(name).decode("utf-8")
    metadata = '<meta name="referrer" content="no-referrer">'
    if name in (SIM, O4):
        metadata += CSP + '<meta name="airlink-guide" content="available">'
        text = text.replace("请在启用 JavaScript 的现代浏览器中打开本地 HTML 文件。", "请启用 JavaScript 以运行此工作台。")
    if name == REPLAY:
        text = practice(text)
    tag = '<meta charset="utf-8">'
    text = patch(text, tag, tag + metadata)
    text = patch(text, "</style>", NAV_STYLE + "</style>")
    back = "../" * name.count("/")
    nav = (
        '<div id="airlink-sites" role="navigation" aria-label="在线实验室">'
        f'<a href="{back}">← 空链首页</a>'
        f'<a href="{back}{manual}" target="_blank" rel="noopener noreferrer">使用手册 ↗</a></div>'
    )
    if "<body>" in text:
        return patch(text, "<body>", "<body>" + nav)
    return patch(text, "<header>", nav + "<header>")


class LocalLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.refs.append(dict(attrs)["href"])


def validate(files):
    # A project site is not hosted at the origin root. Reject root-relative links.
    prefix = "https://example.invalid/project/"
    visited = {"index.html"}
    for name, data in files.items():
        if not name.endswith(".html"):
            continue
        parser = LocalLinks()
        parser.feed(data.decode("utf-8"))
        for ref in parser.refs:
            if ref.startswith("https://github.com/Bin-Go2/AirLink"):
                continue
            absolute = urljoin(prefix + name, ref)
            target = urlsplit(absolute).path.removeprefix("/project/") or "index.html"
            if not absolute.startswith(prefix) or target not in files:
                raise ValueError(f"Invalid project-site link: {name} -> {ref}")
            if name == "index.html":
                visited.add(target)
    if set(files) - visited - {".nojekyll"}:
        raise ValueError(f"Unlinked resources: {set(files) - visited - {'.nojekyll'}}")


def homepage(entries, revision=None):
    """Pre-render published summaries. Visitors never call the GitHub API."""
    if not entries:
        raise ValueError("Release history is empty")
    cards = []
    for i, record in enumerate(entries[:6]):
        tag = record["tag"]
        if versions.version(tag)[1]:
            raise ValueError("The homepage must use stable versions")
        day = escape(record["date"])
        changes = "".join(f"<li>{escape(line)}</li>" for line in record["changes"])
        badge = '<span class="stable">最新正式版</span>' if i == 0 else ""
        attrs = " open" if i == 0 else ""
        cards.append(
            f'<details{attrs}><summary><b>{tag}</b>{badge}<time datetime="{day}">{day}</time>'
            '<span class="disclosure" aria-hidden="true"></span></summary>'
            f'<div class="release-body"><ul>{changes}</ul>'
            f'<a href="{versions.URL}/releases/tag/{tag}">查看 {tag} 详情与下载 ↗</a></div></details>'
        )
    build_link = ""
    if revision:
        if not versions.SHA.fullmatch(revision):
            raise ValueError("Invalid site revision")
        build_link = (
            f'<a class="build-id" href="{versions.URL}/commit/{revision}">'
            f'线上构建 <code>{revision[:8]}</code></a>'
        )
    text = source("web/index.html.in").decode("utf-8")
    text = patch(text, "<!--release-version-->", entries[0]["tag"])
    text = patch(text, "<!--build-link-->", build_link)
    return patch(text, "<!--release-history-->", "\n".join(cards)).encode("utf-8")


def build(output, entries=None, revision=None):
    if entries is None:
        entries = versions.history()
    files = {"index.html": homepage(entries, revision), ".nojekyll": b""}
    for dest, src in STATIC.items():
        files[dest] = source(src)
    for name, manual in TOOLS.items():
        files[name] = workbench(name, manual).encode("utf-8")
    validate(files)
    output.mkdir(parents=True, exist_ok=False)
    for name, data in files.items():
        dest = output / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    print(f"Verified {len(TOOLS)} workbenches, {len(files)} published files in {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New empty site directory to create")
    parser.add_argument("--releases", type=Path, help="Published GitHub releases JSON")
    parser.add_argument("--commit", help="Source commit for the online build")
    args = parser.parse_args()
    records = json.loads(args.releases.read_text("utf-8")) if args.releases else None
    build(args.output, versions.history(records), args.commit)
