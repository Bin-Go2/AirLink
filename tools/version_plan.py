"""Read-only version preview. Inspect all commits after the latest stable release."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

import versions

IMPACT = ("none", "patch", "minor", "major")
PUNCTUATION = str.maketrans("（）：！", "():!")
HEADER = re.compile(r"^(?P<type>[\w-]+)(?:\([^()\n]+\))?(?P<bang>!)?\s*:\s*(?P<text>.+)$")
BREAKING = re.compile(
    r"^(?:breaking[ -]change|破坏性变更|破坏性更新|不兼容变更|不兼容更新)\s*:\s*(.*)$", re.IGNORECASE
)
MAJOR = {"major", "breaking", "破坏性变更", "不兼容变更", "大版本"}
MINOR = {
    "feat",
    "feature",
    "features",
    "minor",
    "新增",
    "增加",
    "添加",
    "新功能",
    "新增功能",
    "功能",
    "支持",
    "引入",
    "实现",
    "小版本",
}
NEW_FEATURE = re.compile(
    r"^(?:新增|增加|添加|支持|新功能|引入|实现|推出|加入|上线|"
    r"(?:(?:add|implement)(?:s|ed)?|(?:introduce|enable)(?:s|d)?|launch(?:es|ed)?)\b)",
    re.IGNORECASE,
)
MERGE = re.compile(r"^Merge (?:pull request #\d+|branch |remote-tracking branch |tag )", re.IGNORECASE)


@dataclass(frozen=True)
class Change:
    level: str
    title: str


@dataclass(frozen=True)
class Plan:
    base: str
    tag: str
    level: str
    source: str
    changes: tuple[Change, ...]


def classify(message, merge=False):
    """Use explicit intent first. Don't infer incompatibility from a word in prose."""
    lines = [line.strip() for line in message.splitlines() if line.strip()]
    original = lines[0] if lines else ""
    if merge and original.lower().startswith("merge pull request #") and len(lines) > 1:
        original = lines[1]  # GitHub's standard PR merge message includes the PR title.
    subject = original.translate(PUNCTUATION)
    header = HEADER.fullmatch(subject)
    kind = header["type"].casefold() if header else ""
    summary = original[header.start("text") :].strip() if header else original
    for i, line in enumerate(lines):
        marker = BREAKING.fullmatch(line.translate(PUNCTUATION))
        if marker:
            explanation = line[marker.start(1) :] or (lines[i + 1] if i + 1 < len(lines) else summary)
            return Change("major", "破坏性变更 · " + explanation)
    if header and (header["bang"] or kind in MAJOR):
        return Change("major", "破坏性变更 · " + summary)
    if kind in MINOR or (not header and NEW_FEATURE.match(subject)):
        return Change("minor", summary)
    if merge and MERGE.match(original):
        return Change("none", "")
    return Change("patch", summary)


def increment(tag, level):
    (major, minor, patch), suffix = versions.version(tag)
    if suffix or level not in IMPACT[1:]:
        raise ValueError("Increment requires a stable version and patch, minor or major")
    if level == "major":
        return f"v{major + 1}.0.0"
    if level == "minor":
        return f"v{major}.{minor + 1}.0"
    return f"v{major}.{minor}.{patch + 1}"


def stable_tags(root):
    """Local preview only. CI supplies the published GitHub catalogue instead."""
    names = versions.git("tag", "--merged", "HEAD", "--list", "v*.*.*", root=root)
    return [{"tag_name": name, "published_at": "local"} for name in names.splitlines()]


def plan(records, root=versions.ROOT):
    published = versions.stable(records)
    if not published:
        raise ValueError("No stable release baseline. Check the release catalogue and fetch tags.")
    base = published[0]["tag_name"]
    ref = f"refs/tags/{base}^{{commit}}"
    source = versions.git("rev-parse", "HEAD", root=root)
    ancestor = versions.git("rev-parse", "--verify", ref, root=root)
    target = published[0].get("target_commitish") or ""
    if versions.SHA.fullmatch(target) and target != ancestor:
        raise ValueError(f"The tag {base} no longer matches its release commit")
    if subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, source], cwd=root, check=False
    ).returncode:
        raise ValueError(f"Latest release {base} is not an ancestor of HEAD. Check the branch history.")
    if versions.git("rev-parse", "HEAD^{tree}", root=root) == versions.git(
        "rev-parse", ancestor + "^{tree}", root=root
    ):
        return Plan(base, "", "none", source, ())

    # NULs separate fields even for multiline messages, unusual subjects and merge bodies.
    data = (
        versions.git(
            "log", "--topo-order", "-z", "--format=%P%x00%B", f"{ancestor}..{source}", root=root
        )
        .removesuffix("\0")
        .split("\0")
    )
    changes = []
    for parents, message in zip(data[::2], data[1::2], strict=True):
        change = classify(message, merge=len(parents.split()) > 1)
        if change.level != "none":
            changes.append(change)
    changes.sort(key=lambda c: IMPACT.index(c.level), reverse=True)
    level = changes[0].level if changes else "patch"
    return Plan(base, increment(base, level), level, source, tuple(changes))


def journal(content, decision, day):
    """Keep curated notes when present, or add an ordered summary of the new range."""
    if not decision.tag:
        raise ValueError("Cannot record an empty release")
    if any(tag == decision.tag for tag, _, _ in versions.journal(content)):
        return content
    if not content.startswith("# 版本记录\n"):
        raise ValueError("Expected the AirLink changelog heading")
    titles = dict.fromkeys(
        versions.safe_markdown(" ".join(c.title.split())[:210]) for c in decision.changes if c.title
    )
    points = list(titles)[:10] or ["更新项目文件。"]
    logs = "\n".join("- " + line for line in points)
    title, _, old = content.partition("\n")
    return f"{title}\n\n## {decision.tag[1:]} · {day}\n\n{logs}\n\n{old.lstrip()}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--releases", type=Path, help="Published GitHub releases JSON")
    args = parser.parse_args()
    records = (
        json.loads(args.releases.read_text("utf-8")) if args.releases else stable_tags(versions.ROOT)
    )
    decision = plan(records)
    print(f"{decision.base} -> {decision.tag or 'no release'} ({decision.level})")
    for change in decision.changes[:20]:
        print(f"  {change.level:5}  {json.dumps(change.title, ensure_ascii=False)}")


if __name__ == "__main__":
    main()
