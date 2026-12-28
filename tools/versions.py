"""Release metadata shared by the packager, publisher and static homepage.

The git tag identifies an archive. Only records returned by GitHub as published
stable releases may populate the public homepage. No writes to the source tree.
"""

from __future__ import annotations

import json
import re
import subprocess
from dataclasses import dataclass
from datetime import date
from html import escape, unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "Bin-Go2/AirLink"
URL = f"https://github.com/{REPO}"
SITE = "https://bin-go2.github.io/AirLink/"
NUMBER = r"(?:0|[1-9][0-9]*)"
TAG = re.compile(rf"v({NUMBER})\.({NUMBER})\.({NUMBER})(?:-([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*))?")
SHA = re.compile("[0-9a-f]{40}")
SECTION = re.compile(r"^## (\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?) · (\d{4}-\d\d-\d\d)\s*$", re.MULTILINE)
ZIPS = ("AirLink.zip", "AirLink-Offline.zip", "AirLink-RF8.zip")
ASSETS = (*ZIPS, "CHANGELOG.md", "SHA256SUMS.txt")
METADATA = ("CHANGELOG.md", "package.json", "package-lock.json", "Start.html", "CITATION.cff")


def version(tag: str):
    """Validate vMAJOR.MINOR.PATCH and optional SemVer prerelease identifiers."""
    match = TAG.fullmatch(tag)
    if not match or len(tag) > 100:
        raise ValueError(f"Expected vX.Y.Z or vX.Y.Z-rc.1, got {tag!r}")
    suffix = match[4]
    if suffix and any(
        part.isdigit() and len(part) > 1 and part.startswith("0") for part in suffix.split(".")
    ):
        raise ValueError("Numeric prerelease identifiers cannot start with a redundant zero")
    return tuple(int(match[i]) for i in (1, 2, 3)), suffix


def stable(records):
    """Stable releases sorted by version, not by publication date of backports."""
    public = {}
    for row in records:
        tag = row["tag_name"]
        if row.get("draft") or row.get("prerelease") or not row.get("published_at"):
            continue
        try:
            number, suffix = version(tag)
        except ValueError:
            continue
        if suffix is None:
            public[number] = row
    return [public[k] for k in sorted(public, reverse=True)]


def clean(text):
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    return " ".join(unescape(text).replace("`", "").replace("**", "").split())[:240]


def bullets(section):
    return [clean(line[2:]) for line in section.splitlines() if line.startswith("- ") and clean(line[2:])]


def journal(content):
    sections = list(SECTION.finditer(content))
    for i, match in enumerate(sections):
        stop = sections[i + 1].start() if i + 1 < len(sections) else len(content)
        yield "v" + match[1], match[2], content[match.end():stop].strip()


def history(records=None, content=None):
    """Use the committed journal for local previews and older release descriptions."""
    if content is None:
        content = (ROOT / "CHANGELOG.md").read_text("utf-8")
    local = {tag: (day, bullets(text.split("\n### ")[0])) for tag, day, text in journal(content)}
    if records is None:
        records = [
            {"tag_name": tag, "published_at": day} for tag, (day, _) in local.items()
        ]
    result = []
    for item in stable(records):
        tag = item["tag_name"]
        body = (item.get("body") or "").replace("\r\n", "\n")
        summary = re.search(r"^## 本版更新\n(.*?)(?=^## |\Z)", body, re.MULTILINE | re.DOTALL)
        lines = bullets(summary[1]) if summary else []
        lines = lines or local.get(tag, (None, []))[1]
        if not lines:
            lines = [clean(item.get("name") or f"查看 {tag} 的发行说明。")]
        result.append({
            "tag": tag,
            "date": date.fromisoformat(item["published_at"][:10]).isoformat(),
            "changes": lines[:4],
        })
    if not result:
        raise ValueError("No published stable releases in the supplied catalogue")
    return result


def git(*args, root=ROOT):
    return subprocess.check_output(["git", *args], cwd=root, text=True).strip()


def tag_info(tag, root=ROOT):
    version(tag)
    sha = git("rev-parse", "HEAD", root=root)
    ref = f"refs/tags/{tag}"
    if git("rev-parse", "--verify", f"{ref}^{{commit}}", root=root) != sha:
        raise ValueError(f"{tag} does not identify this checkout")
    day = git("for-each-ref", "--format=%(creatordate:short)", ref, root=root)
    return sha, date.fromisoformat(day).isoformat()


def previous(tag, records, root=ROOT):
    for row in stable(records):
        candidate = row["tag_name"]
        if version(candidate)[0] >= version(tag)[0]:
            continue
        # Release checkouts fetch all refs. An unrelated maintenance line is not a base.
        result = subprocess.run(
            ["git", "merge-base", "--is-ancestor", f"refs/tags/{candidate}^{{commit}}", "HEAD"],
            cwd=root, check=False,
        )
        if result.returncode == 0:
            return candidate
        if result.returncode != 1:
            raise ValueError(f"Cannot resolve previous release {candidate}. Fetch full tags and history.")
    return None


def safe_markdown(text):
    # Commit subjects are data. Prevent raw links, markup, issue references or mentions.
    return re.sub(
        r"[\\`*_\[\]#|~@]", lambda m: f"&#{ord(m[0])};", escape(text, quote=False)
    )


def marker(tag, sha):
    return f"<!-- airlink-release {tag} {sha} -->"


@dataclass(frozen=True)
class Report:
    tag: str
    sha: str
    day: str
    notes: str
    changelog: str


def generate(tag, records, root=ROOT):
    """Combine optional editorial bullets with actual commit history on the tagged ref."""
    sha, day = tag_info(tag, root)
    baseline = previous(tag, records, root)
    first = f"refs/tags/{baseline}..HEAD" if baseline else "HEAD"
    rows = git("log", "--no-merges", "--format=%H%x09%s", first, root=root).splitlines()
    commits = []
    for row in rows:
        oid, _, subject = row.partition("\t")
        if not SHA.fullmatch(oid):
            raise ValueError("Unexpected git log format")
        if oid == sha and subject == f"chore(release): {tag}":
            continue  # The generated metadata commit is not a user-facing change.
        commits.append((oid, " ".join(subject.split())[:210] or oid[:9]))
    local = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    journal_entries = {key: (stamp, value) for key, stamp, value in journal(local)}
    intro = journal_entries.get(tag, ("", ""))[1].split("\n### ")[0]
    points = bullets(intro) or [s for _, s in commits[:6]] or ["发行包版本与校验信息更新。"]
    overview = "\n".join("- " + safe_markdown(line) for line in points[:10])
    comparison = (
        f"[比较 {baseline} 与 {tag}]({URL}/compare/{baseline}...{tag})" if baseline
        else f"[查看提交记录]({URL}/commits/{tag}/)"
    )
    changes = "\n".join(
        f"- [`{oid[:8]}`]({URL}/commit/{oid}) {safe_markdown(message)}"
        for oid, message in commits[:50]
    )
    if not changes:
        changes = "此版本沿用基准提交。"
    if len(commits) > 50:
        changes += f"\n\n另有 {len(commits)-50} 项提交，详见完整比较。"
    detail = f"{comparison}　·　[源码 {sha[:8]}]({URL}/tree/{sha})\n\n{changes}"
    notes = f"""{marker(tag, sha)}
## 本版更新

{overview}

## 变更明细

{detail}

## 使用与下载

[在线实验室]({SITE})　·　[使用指南]({URL}/blob/{tag}/USER_GUIDE.zh-CN.md)　·　[许可与来源]({URL}/blob/{tag}/THIRD_PARTY_NOTICES.md)

| 下载 | 内容与入口 |
| --- | --- |
| `AirLink-Offline.zip` | 离线应用。解压后打开 `Start.html` |
| `AirLink.zip` | 完整源码、手册、示例、测试与采集工具 |
| `AirLink-RF8.zip` | 双频采集套件。先读 `Start.txt` |
| `CHANGELOG.md` | 本次变更与历史版本 |
| `SHA256SUMS.txt` | 三个 ZIP 和更新日志的 SHA-256 校验值 |

网页跟踪主分支。复现实验请使用本标签的下载包。仿真和合成演练尚不能给出真机故障预测准确率。
"""
    # Retain older auto-generated versions even when there is no matching entry in git.
    for entry in history(records, local) if stable(records) else []:
        text = "\n".join("- " + safe_markdown(s) for s in entry["changes"])
        journal_entries.setdefault(entry["tag"], (entry["date"], text))
    prior = []
    for name, (stamp, text) in journal_entries.items():
        if name == tag:
            continue
        if TAG.fullmatch(name) and version(name)[0] >= version(tag)[0]:
            continue
        text = re.sub(
            r"\]\((?!https?://|#)([^)]+)\)", lambda m: f"]({URL}/blob/{tag}/{m[1]})", text
        )
        prior.append((stamp, f"## {name[1:]} · {stamp}\n\n{text}"))
    earlier = "\n\n".join(x[1] for x in sorted(prior, reverse=True))
    log = f"# 版本记录\n\n## {tag[1:]} · {day}\n\n{overview}\n\n### 变更明细\n\n{detail}"
    return Report(tag, sha, day, notes, (log + "\n\n" + earlier).strip() + "\n")


def stamp(files, folder, report):
    """Set release metadata in a staging directory for the archives."""
    return write_metadata(files, folder, report.tag, report.day, report.changelog)


def write_metadata(files, folder, tag, day, changelog):
    """Use the same five version fields in the source tree and all distributions."""
    version(tag)
    date.fromisoformat(day)
    files = files.copy()

    def put(name, data):
        target = folder / name
        target.write_bytes(data.encode("utf-8"))
        files[name] = target

    label = tag[1:]
    put("CHANGELOG.md", changelog)
    for name in ["package.json", "package-lock.json"]:
        data = json.loads(files[name].read_text(encoding="utf-8"))
        data["version"] = label
        if name == "package-lock.json":
            data["packages"][""]["version"] = label
        put(name, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    start = files["Start.html"].read_text("utf-8")
    start, count = re.subn(r"v[\w.-]+(?=　/　离线实验室)", tag, start)
    if count != 1:
        raise ValueError("Missing offline version field")
    put("Start.html", start)
    citation = files["CITATION.cff"].read_text("utf-8")
    for key, value in [
        ("version", f'"{label}"'),
        ("date-released", day),
        ("url", f'"{URL}/releases/tag/{tag}"'),
    ]:
        citation, count = re.subn(f"^{key}: .*", f"{key}: {value}", citation, flags=re.MULTILINE)
        if count != 1:
            raise ValueError(f"Missing {key} in citation")
    put("CITATION.cff", citation)
    return files
