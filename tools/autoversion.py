"""Prepare a local release, then reproduce and install the tested commit in a fresh job.

The test runner never needs write permission. The publisher uses Git's atomic ref
update and GITHUB_TOKEN. It calls the same publisher as a manually pushed tag.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import publish_release as publisher
import version_plan
import versions
from publish_release import require

BOT = "github-actions[bot]"
MAIL = "41898282+github-actions[bot]@users.noreply.github.com"


@dataclass(frozen=True)
class Candidate:
    mode: str
    tag: str = ""
    commit: str = ""
    epoch: int = 0
    base: str = ""
    level: str = ""


def message(tag, source):
    return f"chore(release): {tag}\n\nAirLink-Source: {source}"


def tagged_commit(tag, root):
    versions.version(tag)
    return versions.git("rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}", root=root)


def installed(source, commit, root):
    """Recognize only the bot's tagged, single-parent, metadata-only child of this push."""
    if subprocess.run(
        ["git", "cat-file", "-e", commit + "^{commit}"], cwd=root, stderr=subprocess.DEVNULL, check=False
    ).returncode:
        return None
    info = versions.git("show", "-s", "--format=%P%x00%ae%x00%B", commit, root=root)
    parent, email, body = info.split("\0", 2)
    tag = body.split("\n")[0].removeprefix("chore(release): ")
    if parent != source or email != MAIL or body != message(tag, source):
        return None
    if versions.version(tag)[1] or tagged_commit(tag, root) != commit:
        raise ValueError("Unexpected automatic release tag")
    changed = versions.git("diff", "--name-only", "-z", source, commit, root=root)
    names = set(changed.rstrip("\0").split("\0"))
    require(names <= set(versions.METADATA), "Unexpected release commit contents")
    return tag


def materialize(decision, epoch, root):
    """Produce the same commit in two clean runners given the same inputs."""
    day = datetime.fromtimestamp(epoch, UTC).date().isoformat()
    files = {name: root / name for name in versions.METADATA}
    require(all(f.is_file() and f.resolve() == f for f in files.values()), "Unsafe metadata path")
    require(
        not versions.git("status", "--porcelain", "--untracked-files=no", root=root),
        "Expected a clean checkout",
    )
    log = version_plan.journal(files["CHANGELOG.md"].read_text("utf-8"), decision, day)
    # Validate every transformation before replacing even a local file.
    with TemporaryDirectory() as tmp:
        staged = versions.write_metadata(files, Path(tmp), decision.tag, day, log)
        for name, path in files.items():
            path.write_bytes(staged[name].read_bytes())
    versions.git("add", "--", *versions.METADATA, root=root)
    tree = versions.git("write-tree", root=root)
    env = os.environ.copy()
    for role in ("AUTHOR", "COMMITTER"):
        env[f"GIT_{role}_NAME"] = BOT
        env[f"GIT_{role}_EMAIL"] = MAIL
        env[f"GIT_{role}_DATE"] = f"@{epoch} +0000"
    commit = subprocess.check_output(
        [
            "git",
            "commit-tree",
            tree,
            "-p",
            decision.source,
            "-m",
            message(decision.tag, decision.source),
        ],
        cwd=root,
        env=env,
        text=True,
    ).strip()
    versions.git("switch", "-q", "--detach", commit, root=root)
    versions.git("tag", "--no-sign", decision.tag, commit, root=root)
    require(installed(decision.source, commit, root) == decision.tag, "Invalid version commit")
    return Candidate("create", decision.tag, commit, epoch, decision.base, decision.level)


def prepare(records, source, live, epoch, root=versions.ROOT):
    require(versions.SHA.fullmatch(source) and versions.SHA.fullmatch(live), "Invalid main commit")
    require(versions.git("rev-parse", "HEAD", root=root) == source, "Wrong checkout")
    if source != live:
        # A retry after an atomic push must not increment the version twice.
        tag = installed(source, live, root)
        if tag is None:
            return Candidate("superseded")
        if any(r["tag_name"] == tag for r in versions.stable(records)):
            return Candidate("unchanged")
        versions.git("switch", "-q", "--detach", live, root=root)
        return Candidate("resume", tag, live, epoch)
    decision = version_plan.plan(records, root)
    if not decision.tag:
        return Candidate("unchanged")
    pending = versions.stable(version_plan.stable_tags(root))
    if pending and versions.version(pending[0]["tag_name"])[0] > versions.version(decision.base)[0]:
        raise ValueError(f"Finish publishing {pending[0]['tag_name']} before cutting another release")
    if versions.git("tag", "--list", decision.tag, root=root):
        raise ValueError(f"Refusing to move existing tag {decision.tag}")
    return materialize(decision, epoch, root)


def main_head(api):
    return api.api("git/ref/heads/main")["object"]["sha"]


def push_atomic(tag, root):
    """One ordinary fast-forward plus a new tag, or neither. Never force either ref."""
    require(versions.version(tag)[1] is None, "Expected a stable tag")
    ref = "refs/tags/" + tag
    subprocess.run(
        [
            "git",
            "-c",
            "credential.https://github.com.helper=!gh auth git-credential",
            "push",
            "--atomic",
            "origin",
            "HEAD:refs/heads/main",
            f"{ref}:{ref}",
        ],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    )


def install(api, source, tag, commit, epoch, packages, root=versions.ROOT):
    """Rebuild and check the tested commit before changing remote refs."""
    publisher.validate(packages, tag, commit)
    require(versions.git("rev-parse", "HEAD", root=root) == source, "Wrong publication source")
    live = main_head(api)
    if live != source:
        if installed(source, commit, root) == tag:
            # Upload recovery. The remote tag is checked before publishing any assets.
            return True
        require(live != commit, "The candidate tag is missing or changed")
        return False

    other = prepare(api.releases(), source, live, epoch, root)
    require((other.tag, other.commit) == (tag, commit), "Recomputed version differs from tested version")
    if main_head(api) != source:
        return False
    try:
        push_atomic(tag, root)
    except subprocess.CalledProcessError as exc:
        # A concurrent ordinary push can win after the last head check.
        latest = main_head(api)
        if latest == source:
            print(exc.stderr, file=sys.stderr)
            raise
        return latest == commit
    return True


def summary(line):
    print(line)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
        print(line, file=out)


def main():
    env = os.environ
    require(
        env["GITHUB_REPOSITORY"] == versions.REPO
        and env["GITHUB_EVENT_NAME"] == "push"
        and env["GITHUB_REF"] == "refs/heads/main"
        and env["GITHUB_ACTIONS"] == "true",
        "Only run this in the AirLink main push workflow. For previews use tools/version_plan.py.",
    )
    api = publisher.GitHub()
    source = env["GITHUB_SHA"]
    path = Path(sys.argv[2])
    if sys.argv[1] == "prepare":
        item = prepare(json.loads(path.read_text("utf-8")), source, main_head(api), int(time.time()))
        with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            for key in ("mode", "tag", "commit", "epoch"):
                print(f"{key}={getattr(item, key)}", file=out)
        if item.mode == "create":
            summary(
                f"**{item.base} → {item.tag}** ({item.level}) from `{source[:8]}`. "
                f"Testing local candidate `{item.commit[:8]}` before changing any refs."
            )
        else:
            summary(f"Version decision: {item.mode} {item.tag}")
    elif sys.argv[1] == "publish":
        tag, commit = env["TESTED_TAG"], env["TESTED_COMMIT"]
        if not install(api, source, tag, commit, int(env["TESTED_EPOCH"]), path):
            summary("Skipped an older push. A newer main commit will include the remaining changes.")
            return
        summary(f"Confirmed version commit [{commit[:8]}]({versions.URL}/commit/{commit}) for {tag}.")
        url, pre = publisher.publish(api, tag, commit, path)
        publisher.report_result(tag, url, pre)
    else:
        raise ValueError("Expected prepare or publish")


if __name__ == "__main__":
    main()
