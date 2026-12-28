"""Exercise the real git range and publisher, without network or repository writes."""

from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import pages
import publish_release as publisher
import versions


def record(tag, **fields):
    return dict({"tag_name": tag, "published_at": "2026-04-17T12:00:00Z"}, **fields)


class Metadata(unittest.TestCase):
    def test_valid_tags(self):
        self.assertEqual(versions.version("v0.2.13"), ((0, 2, 13), None))
        self.assertEqual(versions.version("v21.0.0-rc.1"), ((21, 0, 0), "rc.1"))

    def test_invalid_tags(self):
        for bad in (
            "1.2.3", "v01.2.3", "v2.0", "v2.0.0-", "v2.0.0-01", "v2.0.0-rc..1",
            "v2.0.0-rc.02", "v1.2.3/other", "v1.2.3\n", "v1.2.3+meta", "v1.2.3$(id)",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                versions.version(bad)

    def test_only_published_stable_in_semantic_order(self):
        records = [
            record("v2.9.0"), record("v2.10.0", published_at="2025-11-01"),
            record("v3.0.0", draft=True), record("v4.0.0", prerelease=True),
            record("v5.0.0-alpha"), record("v6.0.0", published_at=None), record("other"),
        ]
        entries = versions.history(records, "")
        self.assertEqual([e["tag"] for e in entries], ["v2.10.0", "v2.9.0"])
        self.assertEqual(entries[0]["date"], "2025-11-01")

    def test_empty_public_catalogue_never_promotes_local_notes(self):
        with self.assertRaises(ValueError):
            versions.history([], "## 3.4.5 · 2026-05-01\n\n- Future release")

    def test_published_summary_and_legacy_fallback(self):
        content = "## 2.0.0 · 2026-05-01\n\n- Local.\n\n## 1.0.0 · 2025-10-10\n\n- [Old](site.html)"
        records = [
            record("v2.0.0", body="## 本版更新\r\n\r\n- `Remote`\r\n## 变更明细\r\n- Skip"),
            record("v1.0.0", body=None),
        ]
        self.assertEqual([e["changes"] for e in versions.history(records, content)], [["Remote"], ["Old"]])

    def test_homepage_escapes_release_text_and_limits_history(self):
        rows = [
            record(f"v1.0.{i}", body="## 本版更新\n- <img src=x onerror=alert(1)> & A")
            for i in range(9)
        ]
        html = pages.homepage(versions.history(rows, ""), "d" * 40).decode()
        self.assertIn("&lt;img src=x onerror=alert(1)&gt; &amp; A", html)
        self.assertNotIn("<img src=x", html)
        self.assertIn("releases/tag/v1.0.8", html)
        self.assertIn("/commit/" + "d" * 40, html)
        self.assertEqual(html.count("<details"), 6)
        self.assertEqual(html.count("<details open"), 1)
        self.assertNotIn("v1.0.2", html)

    def test_homepage_rejects_prerelease_and_invalid_revision(self):
        entry = {"tag": "v1.0.0-rc.1", "date": "2026-03-02", "changes": []}
        with self.assertRaises(ValueError):
            pages.homepage([entry])
        with self.assertRaises(ValueError):
            pages.homepage([dict(entry, tag="v1.0.0")], '" bad')


class TagBuild(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "AirLink tests")
        self.git("config", "user.email", "tests@example.invalid")
        self.git("config", "commit.gpgSign", "false")
        self.git("config", "tag.gpgSign", "false")
        (self.root / "CHANGELOG.md").write_text(
            "## 1.2.0 · 2026-01-01\n\n- [Hello](Start.html)\n", encoding="utf-8"
        )
        self.git("add", "CHANGELOG.md")
        self.commit("Old baseline subject")
        self.git("tag", "v1.2.0")
        self.commit("First change")
        self.git("tag", "v1.3.0-rc.1")
        self.commit("Fix [link](x) @name #42 <b> & test")
        self.git("tag", "-a", "v1.3.0", "-m", "Annotated tag")
        self.records = [record("v1.2.0"), record("v1.3.0-rc.1", prerelease=True)]

    def git(self, *args):
        return versions.git(*args, root=self.root)

    def commit(self, message):
        self.git("commit", "-q", "--allow-empty", "-m", message)

    def test_annotated_tag_uses_actual_range_and_sanitizes_subjects(self):
        report = versions.generate("v1.3.0", self.records, self.root)
        self.assertEqual(report.sha, self.git("rev-parse", "HEAD"))
        self.assertIn("/compare/v1.2.0...v1.3.0", report.notes)
        self.assertIn("/blob/v1.3.0/Start.html", report.changelog)
        self.assertIn("First change", report.notes)
        self.assertIn("&#64;name &#35;42 &lt;b&gt; &amp; test", report.notes)
        for fragment in ("Old baseline subject", "@name", "[link](x)", "<b>"):
            self.assertNotIn(fragment, report.notes)
        summary = versions.history([record(report.tag, body=report.notes)], "")[0]
        self.assertIn("First change", summary["changes"])

    def test_reject_wrong_checkout(self):
        with self.assertRaisesRegex(ValueError, "does not identify"):
            versions.generate("v1.2.0", self.records, self.root)

    def test_manual_summary_does_not_replace_generated_diff(self):
        path = self.root / "CHANGELOG.md"
        path.write_text(
            "## 1.3.1 · 2026-01-02\n\n- Release highlights\n\n" + path.read_text("utf-8"),
            encoding="utf-8",
        )
        self.git("add", "CHANGELOG.md")
        self.commit("New fix")
        self.git("tag", "v1.3.1")
        records = self.records + [record("v1.3.0", body="## 本版更新\n- Previous generated summary")]
        report = versions.generate("v1.3.1", records, self.root)
        self.assertEqual(versions.history([record(report.tag, body=report.notes)], "")[0]["changes"],
                         ["Release highlights"])
        self.assertIn("New fix", report.notes)
        self.assertNotIn("First change", report.notes)
        self.assertIn("Previous generated summary", report.changelog)
        self.assertEqual(report.changelog.count("## 1.3.1 · "), 1)

    def test_skip_higher_but_unrelated_baseline(self):
        self.git("switch", "-q", "-c", "patch", "v1.2.0")
        self.commit("backport")
        self.git("tag", "v1.2.9")
        self.git("switch", "-q", "main")
        self.assertEqual(versions.previous(
            "v1.3.0", self.records + [record("v1.2.9")], self.root
        ), "v1.2.0")

    def test_stamp_is_confined_to_packaging_directory(self):
        self.git("tag", "v1.4.0-rc.1")
        report = versions.generate("v1.4.0-rc.1", self.records, self.root)
        names = ("package.json", "package-lock.json", "CITATION.cff", "Start.html", "CHANGELOG.md")
        original = {name: versions.ROOT / name for name in names}
        before = {name: path.read_bytes() for name, path in original.items()}
        dest = self.root / "staging"
        dest.mkdir()
        stamped = versions.stamp(original, dest, report)
        self.assertEqual({name: path.read_bytes() for name, path in original.items()}, before)
        self.assertTrue(all(path.parent == dest for path in stamped.values()))
        self.assertEqual(stamped["CHANGELOG.md"].read_text("utf-8"), report.changelog)
        self.assertIn("v1.4.0-rc.1　/　离线实验室", stamped["Start.html"].read_text("utf-8"))
        for name in names[:2]:
            self.assertEqual(json.loads(stamped[name].read_text("utf-8"))["version"], "1.4.0-rc.1")
        lock = json.loads(stamped["package-lock.json"].read_text("utf-8"))
        self.assertEqual(lock["packages"][""]["version"], "1.4.0-rc.1")
        citation = stamped["CITATION.cff"].read_text("utf-8")
        self.assertIn("cff-version: 1.2.0", citation)
        self.assertIn('version: "1.4.0-rc.1"', citation)
        self.assertIn("date-released: " + report.day, citation)
        self.assertIn("/releases/tag/v1.4.0-rc.1", citation)


class FakeGitHub:
    """A stateful draft with interruptible uploads and a separate download path."""

    def __init__(self, commit):
        self.sha = commit
        self.release = None
        self.assets = {}
        self.writes = []
        self.interrupt = False
        self.corrupt = False
        self.move_during_download = False
        self.existing = [record("v1.2.0")]

    def tag_commit(self, tag):
        return self.sha

    def releases(self):
        return self.existing + ([self.release] if self.release else [])

    def api(self, endpoint, method="GET", data=None):
        if method == "POST" and endpoint == "releases" and self.release is None:
            assert data["draft"]
            self.writes.append("draft")
            self.release = dict(data, id=17, html_url="https://example.invalid/17", assets=[])
        elif endpoint != "releases/17":
            raise AssertionError(endpoint)
        elif method == "PATCH":
            assert not data["draft"] and self.release["draft"]
            self.writes.append("publish")
            self.release.update(data, published_at="2026-04-18")
        elif method != "GET":
            raise AssertionError(method)
        return self.release.copy()

    def upload(self, tag, files):
        assert self.release["draft"]
        for path in files:
            name = path.name
            assert name not in self.assets
            self.writes.append(name)
            self.assets[name] = path.read_bytes()
            self.release["assets"].append({
                "name": name, "size": len(self.assets[name]), "state": "uploaded",
                "digest": "sha256:" + sha256(self.assets[name]).hexdigest(),
            })
            if self.interrupt:
                raise ConnectionError("upload interrupted")

    def download(self, tag, folder):
        for name, data in self.assets.items():
            (folder / name).write_bytes(data)
        if self.corrupt:
            (folder / versions.ASSETS[0]).write_bytes(b"bad")
        if self.move_during_download:
            self.sha = "0" * 40


class Publication(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.commit = "d" * 40
        self.api = FakeGitHub(self.commit)
        for name in versions.ASSETS[:-1]:
            (self.folder / name).write_bytes(name.encode())
        sums = "".join(
            publisher.checksum(self.folder / name) + "  " + name + "\n"
            for name in sorted(versions.ASSETS[:-1])
        )
        (self.folder / "SHA256SUMS.txt").write_bytes(sums.encode())
        self.tag("v1.3.0")

    def tag(self, tag):
        self.version = tag
        notes = versions.marker(tag, self.commit) + "\n## 本版更新\n- Example\n## 变更明细\n"
        (self.folder / "RELEASE.md").write_text(notes, encoding="utf-8")

    def publish(self):
        return publisher.publish(self.api, self.version, self.commit, self.folder)

    def test_publish_then_retry_without_writes(self):
        self.assertEqual(self.publish(), ("https://example.invalid/17", False))
        self.assertEqual(self.api.release["make_latest"], "true")
        self.assertFalse(self.api.release["draft"])
        self.publish()
        self.assertEqual(self.api.writes, ["draft", *versions.ASSETS, "publish"])

    def test_resume_interrupted_draft_only_adds_missing_files(self):
        self.api.interrupt = True
        with self.assertRaises(ConnectionError):
            self.publish()
        self.assertTrue(self.api.release["draft"])
        self.api.interrupt = False
        self.publish()
        self.assertEqual(self.api.writes, ["draft", *versions.ASSETS, "publish"])

    def test_checksum_mismatch_blocks_draft(self):
        (self.folder / "AirLink.zip").write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
            self.publish()
        self.assertFalse(self.api.writes)

    def test_wrong_notes_and_extra_files_block_draft(self):
        self.version = "v1.3.1"
        with self.assertRaisesRegex(ValueError, "Notes do not match"):
            self.publish()
        (self.folder / "unexpected.txt").touch()
        with self.assertRaisesRegex(ValueError, "Unexpected release files"):
            self.publish()
        self.assertFalse(self.api.writes)

    def test_wrong_tag_before_upload(self):
        self.api.sha = "b" * 40
        with self.assertRaisesRegex(ValueError, "Remote tag changed"):
            self.publish()
        self.assertFalse(self.api.writes)

    def test_tag_moved_while_downloading_blocks_publication(self):
        self.api.move_during_download = True
        with self.assertRaisesRegex(ValueError, "Remote tag moved"):
            self.publish()
        self.assertTrue(self.api.release["draft"])

    def test_corrupted_download_keeps_draft_private(self):
        self.api.corrupt = True
        with self.assertRaisesRegex(ValueError, "Mismatch: AirLink.zip"):
            self.publish()
        self.assertTrue(self.api.release["draft"])

    def test_existing_draft_with_different_body_is_preserved(self):
        self.api.interrupt = True
        with self.assertRaises(ConnectionError):
            self.publish()
        self.api.release["body"] = "Edited by hand"
        with self.assertRaisesRegex(ValueError, "not the expected"):
            self.publish()
        self.assertEqual(self.api.writes, ["draft", "AirLink.zip"])

    def test_never_replace_published_assets(self):
        self.publish()
        self.api.release["assets"][0]["digest"] = "sha256:" + "0" * 64
        with self.assertRaisesRegex(ValueError, "Different asset"):
            self.publish()
        self.assertEqual(self.api.writes, ["draft", *versions.ASSETS, "publish"])

    def test_prerelease_does_not_advance_latest(self):
        self.tag("v2.0.0-beta.1")
        self.assertTrue(self.publish()[1])
        self.assertTrue(self.api.release["prerelease"])
        self.assertEqual(self.api.release["make_latest"], "false")

    def test_backport_does_not_advance_latest(self):
        self.tag("v1.1.5")
        self.assertFalse(self.publish()[1])
        self.assertFalse(self.api.release["prerelease"])
        self.assertEqual(self.api.release["make_latest"], "false")


if __name__ == "__main__":
    unittest.main()
