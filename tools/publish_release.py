"""Publish verified archives through GitHub's draft API using the job-scoped token."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from versions import ASSETS, REPO, SHA, marker, stable, version


def require(ok, message):
    if not ok:
        raise ValueError(message)


def checksum(path):
    return sha256(path.read_bytes()).hexdigest()


def validate(folder, tag, commit):
    version(tag)
    require(SHA.fullmatch(commit), "Invalid commit")
    require(
        {p.name for p in folder.iterdir()} == {*ASSETS, "RELEASE.md"}
        and all(p.is_file() and not p.is_symlink() for p in folder.iterdir()),
        "Unexpected release files",
    )
    notes = (folder / "RELEASE.md").read_text(encoding="utf-8")
    require(notes.startswith(marker(tag, commit) + "\n"), "Notes do not match the tag and commit")
    require("## 本版更新" in notes and "## 变更明细" in notes, "Missing generated changelog")
    expected = "".join(
        f"{checksum(folder / name)}  {name}\n" for name in sorted(ASSETS[:-1])
    )
    require((folder / ASSETS[-1]).read_bytes() == expected.encode(), "Checksum mismatch")
    return notes


class GitHub:
    """Use structured API arguments, never evaluate tag names or generated notes as shell."""

    @staticmethod
    def api(endpoint, method="GET", data=None):
        cmd = ["gh", "api", "--method", method, f"repos/{REPO}/{endpoint}"]
        if data is not None:
            cmd.extend(["--input", "-"])
        return json.loads(subprocess.check_output(
            cmd, input=json.dumps(data).encode() if data is not None else None
        ))

    def releases(self):
        items = []
        while True:
            batch = self.api(f"releases?per_page=100&page={len(items) // 100 + 1}")
            items.extend(batch)
            if len(batch) < 100:
                return items

    def tag_commit(self, tag):
        ref = self.api(f"git/ref/tags/{tag}")["object"]
        for _ in range(8):
            if ref["type"] == "commit":
                return ref["sha"]
            require(ref["type"] == "tag", "Tag does not reference a commit")
            ref = self.api("git/tags/" + ref["sha"])["object"]
        raise ValueError("Too many nested tags")

    def upload(self, tag, files):
        subprocess.run(
            ["gh", "release", "upload", tag, "--repo", REPO, *(str(p) for p in files)],
            check=True,
        )

    def download(self, tag, folder):
        subprocess.run(
            ["gh", "release", "download", tag, "--repo", REPO, "--dir", str(folder)],
            check=True,
        )


def verify_assets(release, folder, *, partial=False):
    names = set()
    for asset in release["assets"]:
        name = asset["name"]
        require(name in ASSETS and name not in names, f"Unexpected asset: {name}")
        names.add(name)
        path = folder / name
        require(asset["state"] == "uploaded" and asset["size"] == path.stat().st_size,
                f"Invalid asset: {name}")
        if asset.get("digest"):
            require(asset["digest"] == "sha256:" + checksum(path), f"Different asset: {name}")
    if not partial:
        require(names == set(ASSETS), "Not all expected assets are present")
    return names


def publish(api, tag, commit, folder):
    notes = validate(folder, tag, commit)
    number, suffix = version(tag)
    pre = suffix is not None
    require(api.tag_commit(tag) == commit, "Remote tag changed during testing")
    existing = [r for r in api.releases() if r["tag_name"] == tag]
    require(len(existing) <= 1, "Ambiguous release")
    if existing:
        release = existing[0]
    else:
        release = api.api("releases", "POST", {
            "tag_name": tag, "target_commitish": commit, "name": f"AirLink {tag}",
            "body": notes, "draft": True, "prerelease": pre,
        })
    endpoint = "releases/" + str(release["id"])

    def inspect():
        result = api.api(endpoint)
        require(
            result["tag_name"] == tag and result["target_commitish"] == commit
            and (result.get("body") or "").replace("\r\n", "\n").strip() == notes.strip()
            and result["name"] == f"AirLink {tag}" and result["prerelease"] == pre,
            "Release is not the expected generated draft or published version. No changes made.",
        )
        return result

    release = inspect()
    names = verify_assets(release, folder, partial=release["draft"])
    missing = [folder / name for name in ASSETS if name not in names]
    if missing:
        require(release["draft"], "Will not alter a published release")
        api.upload(tag, missing)
    verify_assets(inspect(), folder)
    with TemporaryDirectory() as tmp:
        downloaded = Path(tmp)
        api.download(tag, downloaded)
        require({p.name for p in downloaded.iterdir()} == set(ASSETS), "Wrong download set")
        for name in ASSETS:
            require(checksum(downloaded / name) == checksum(folder / name), f"Mismatch: {name}")
            print(f"Verified {name}")
    require(api.tag_commit(tag) == commit, "Remote tag moved before publication")
    ready = inspect()
    verify_assets(ready, folder)
    if ready["draft"]:
        # Backports and prereleases must never take over /releases/latest.
        previous = stable(api.releases())
        newest = not pre and (not previous or number > version(previous[0]["tag_name"])[0])
        api.api(endpoint, "PATCH", {"draft": False, "make_latest": str(newest).lower()})
    result = inspect()
    require(not result["draft"], "Release is still a draft")
    verify_assets(result, folder)
    return result["html_url"], pre


def main():
    require(os.environ["GITHUB_REPOSITORY"] == REPO and os.environ["GITHUB_REF_TYPE"] == "tag",
            "Only publish repository version tags")
    url, pre = publish(
        GitHub(), os.environ["GITHUB_REF_NAME"], os.environ["GITHUB_SHA"], Path(sys.argv[1])
    )
    report_result(os.environ["GITHUB_REF_NAME"], url, pre)


def report_result(tag, url, pre):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        print(f"stable={str(not pre).lower()}", file=out)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        print(f"Verified all {len(ASSETS)} assets at [AirLink {tag}]({url}).",
              file=summary)
    print(url)


if __name__ == "__main__":
    main()
