"""Version selection and atomic Git integration. No network, secrets or real pushes."""

import json
import shutil
import subprocess
import sys
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import autoversion
import version_plan
import versions


class Classification(unittest.TestCase):
    def test_major_only_with_explicit_intent(self):
        for title in (
            "feat!: new telemetry schema",
            "fix(rf8)!: replace wire format",
            "refactor（接口）！：新采样格式",
            "major: reset calibration",
            "修复接收器\n\nBREAKING CHANGE: drop the previous CSV format",
            "perf: update\n\nBREAKING-CHANGE: incompatible samples",
            "破坏性变更：替换字段",
            "修改接口\n\n不兼容更新：不再接受旧格式",
        ):
            with self.subTest(title=title):
                self.assertEqual(version_plan.classify(title).level, "major")

    def test_features(self):
        for title in (
            "feat: add a spectrum view",
            "Feat(O4): new chart",
            "feature: H.264",
            "新增（图表）：功率曲线",
            "新增对照实验",
            "添加频谱视图",
            "支持自动回放",
            "Implement multi-band charts",
            "Add tracking",
            "Introduce a new estimator",
        ):
            with self.subTest(title=title):
                self.assertEqual(version_plan.classify(title).level, "minor")

    def test_defaults_are_conservative(self):
        for title in (
            "fix: 新增回归测试",
            "perf(ui): speed up playback",
            "docs: add a guide",
            "修复新增按钮的颜色",
            "优化：时钟同步",
            "fix: prevent a breaking change!",
            "docs: how to use BREAKING CHANGE: in a message",
            'Revert "feat!: experiment"',
            "Something else",
            "Address a regression",
            "",
            "bump: 99.0.0",
        ):
            with self.subTest(title=title):
                self.assertEqual(version_plan.classify(title).level, "patch")

    def test_pr_body_and_merge_noise(self):
        self.assertEqual(
            version_plan.classify(
                "Merge pull request #31 from owner/topic\n\nfeat: New chart", merge=True
            ),
            version_plan.Change("minor", "New chart"),
        )
        self.assertEqual(version_plan.classify("Merge branch 'topic'", merge=True).level, "none")

    def test_semver_resets_lower_components(self):
        for level, expected in [("patch", "v2.9.20"), ("minor", "v2.10.0"), ("major", "v3.0.0")]:
            self.assertEqual(version_plan.increment("v2.9.19", level), expected)
        for tag, level in [("v2.0.0-rc.1", "major"), ("v1.0", "minor"), ("v1.0.0", "none")]:
            with self.assertRaises(ValueError):
                version_plan.increment(tag, level)


def published(tag, **kwargs):
    return {"tag_name": tag, "published_at": "2026-01-01", **kwargs}


class LocalGit:
    """The same remote refs are seen by the two independent runner clones."""

    def __init__(self, bare, records):
        self.bare = bare
        self.records = records

    def releases(self):
        return self.records.copy()

    def api(self, endpoint):
        if endpoint != "git/ref/heads/main":
            raise AssertionError(endpoint)
        return {"object": {"sha": self.head()}}

    def head(self):
        return versions.git("rev-parse", "refs/heads/main", root=self.bare)


class Repository(unittest.TestCase):
    epoch = 1798401000

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.root = self.folder / "author"
        self.root.mkdir()
        self.git("init", "-q", "-b", "main")
        for key, value in (
            ("user.name", "Tests"),
            ("user.email", "tests@example.invalid"),
            ("commit.gpgSign", "false"),
            ("tag.gpgSign", "false"),
        ):
            self.git("config", key, value)
        for name in versions.METADATA:
            shutil.copyfile(versions.ROOT / name, self.root / name)
        self.commit("baseline")
        self.git("tag", "-a", "v7.9.3", "-m", "Previous version")
        self.base = self.git("rev-parse", "HEAD")
        self.records = [
            published("v7.9.3", target_commitish=self.base),
            published("v8.0.0-beta.1", prerelease=True),
            published("v9.0.0", draft=True),
        ]

    def git(self, *args):
        return versions.git(*args, root=self.root)

    def commit(self, title):
        with (self.root / "sample.txt").open("a", encoding="utf-8") as f:
            f.write(title + "\n")
        self.git("add", ".")
        self.git("commit", "-q", "-m", title)
        return self.git("rev-parse", "HEAD")

    def decision(self):
        return version_plan.plan(self.records, self.root)

    def clone(self, repository, name):
        path = self.folder / name
        subprocess.run(["git", "clone", "--quiet", str(repository), str(path)], check=True)
        return path

    def remote(self):
        bare = self.folder / "origin.git"
        subprocess.run(["git", "clone", "-q", "--bare", str(self.root), str(bare)], check=True)
        return LocalGit(bare, self.records)

    def test_one_increment_per_range(self):
        self.commit("fix: 处理空输入")
        self.assertEqual(self.decision().tag, "v7.9.4")
        self.commit("新增对照试验")
        self.commit("docs: 更新说明")
        self.assertEqual(self.decision().tag, "v7.10.0")
        self.commit("refactor!: 移除旧版")
        self.commit("feat: new view")
        decision = self.decision()
        self.assertEqual(decision.tag, "v8.0.0")
        self.assertEqual(
            [c.level for c in decision.changes], ["major", "minor", "minor", "patch", "patch"]
        )
        self.assertNotIn("baseline", [c.title for c in decision.changes])

    def test_non_linear_graph_includes_merged_commits(self):
        self.git("switch", "-q", "-c", "topic")
        self.commit("feat: graph")
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--no-ff", "topic", "-m", "Merge branch 'topic'")
        plan = self.decision()
        self.assertEqual(plan.tag, "v7.10.0")
        self.assertEqual(len(plan.changes), 1)

    def test_no_release_for_empty_commit_or_reverted_tree(self):
        self.git("commit", "--allow-empty", "-q", "-m", "feat!: no net change")
        self.assertEqual(self.decision().level, "none")
        self.commit("feat: change")
        self.git("revert", "--no-edit", "HEAD")
        head = self.git("rev-parse", "HEAD")
        result = autoversion.prepare(self.records, head, head, self.epoch, self.root)
        self.assertEqual(result.mode, "unchanged")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("tag", "--list"), "v7.9.3")

    def test_markdown_is_data_and_notes_are_sorted_and_deduplicated(self):
        self.commit("feat: @someone [link](bad) <script>")
        self.commit("feat: @someone [link](bad) <script>")
        self.commit("fix: Example")
        text = version_plan.journal("# 版本记录\n\n", self.decision(), "2026-01-03")
        self.assertNotIn("<script>", text)
        self.assertNotIn("@someone", text)
        self.assertNotIn("](bad)", text)
        self.assertEqual(text.count("someone"), 1)
        self.assertLess(text.index("someone"), text.index("Example"))

    def test_curated_notes_survive(self):
        self.commit("feat: new")
        text = "# 版本记录\n\n## 7.10.0 · 2026-01-01\n\n- Release highlights\n"
        self.assertEqual(version_plan.journal(text, self.decision(), "2026-01-03"), text)

    def test_moved_or_divergent_base_fails_closed(self):
        self.commit("fix: patch")
        with self.assertRaisesRegex(ValueError, "no longer matches"):
            version_plan.plan([published("v7.9.3", target_commitish="0" * 40)], self.root)
        self.git("switch", "-q", "-c", "patch", "v7.9.3")
        self.commit("fix: patch for a separate line")
        self.git("tag", "v7.9.4")
        self.git("switch", "-q", "main")
        with self.assertRaisesRegex(ValueError, "not an ancestor"):
            version_plan.plan(self.records + [published("v7.9.4")], self.root)
        with self.assertRaisesRegex(ValueError, "No stable"):
            version_plan.plan([], self.root)

    def test_colliding_tag_is_not_replaced(self):
        source = self.commit("fix: patch")
        self.git("tag", "v7.9.4")
        with self.assertRaisesRegex(ValueError, "Finish publishing"):
            autoversion.prepare(self.records, source, source, self.epoch, self.root)
        self.assertEqual(self.git("rev-parse", "v7.9.4"), source)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_preview_does_not_modify_checkout(self):
        source = self.commit("feat: timeline")
        decision = version_plan.plan(version_plan.stable_tags(self.root), self.root)
        self.assertEqual(decision.tag, "v7.10.0")
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertEqual(self.git("rev-parse", "HEAD"), source)
        self.assertEqual(self.git("tag", "--list"), "v7.9.3")

    def runners(self):
        source = self.commit("feat: 增加合成演示")
        api = self.remote()
        test = self.clone(api.bare, "test")
        writer = self.clone(api.bare, "writer")
        candidate = autoversion.prepare(self.records, source, api.head(), self.epoch, test)
        # The real notes and receipt, with small stand-in archives for speed.
        report = versions.generate(candidate.tag, self.records, test)
        packages = self.folder / "packages"
        packages.mkdir()
        for asset in versions.ZIPS:
            (packages / asset).write_bytes(asset.encode())
        (packages / "RELEASE.md").write_bytes(report.notes.encode())
        (packages / "CHANGELOG.md").write_bytes(report.changelog.encode())
        hashes = "".join(
            f"{sha256((packages / name).read_bytes()).hexdigest()}  {name}\n"
            for name in sorted(versions.ASSETS[:-1])
        )
        (packages / "SHA256SUMS.txt").write_bytes(hashes.encode())
        self.assertEqual(api.head(), source)
        self.assertFalse(versions.git("tag", "--list", candidate.tag, root=api.bare))
        return api, source, candidate, writer, packages

    def test_two_clean_runners_install_one_identical_commit_and_tag(self):
        api, source, item, writer, packages = self.runners()
        self.assertEqual(item.mode, "create")
        self.assertEqual(item.tag, "v7.10.0")
        self.assertTrue(
            autoversion.install(api, source, item.tag, item.commit, item.epoch, packages, writer)
        )
        self.assertEqual(api.head(), item.commit)
        self.assertEqual(autoversion.tagged_commit(item.tag, api.bare), item.commit)
        self.assertEqual(versions.git("rev-parse", "HEAD^", root=writer), source)
        changed = set(versions.git("diff", "--name-only", source, item.commit, root=writer).splitlines())
        self.assertEqual(changed, set(versions.METADATA))
        self.assertEqual(json.loads((writer / "package.json").read_bytes())["version"], "7.10.0")
        self.assertIn("v7.10.0　/　离线实验室", (writer / "Start.html").read_text("utf-8"))
        notes = (packages / "RELEASE.md").read_text("utf-8")
        self.assertNotIn("chore(release)", notes)
        self.assertIn(source, notes)
        self.assertIn("增加合成演示", notes)

    def test_resume_unpublished_tag_then_noop_after_publication(self):
        api, source, item, writer, packages = self.runners()
        self.assertTrue(
            autoversion.install(api, source, item.tag, item.commit, item.epoch, packages, writer)
        )
        retry = self.clone(api.bare, "retry")
        versions.git("switch", "-q", "--detach", source, root=retry)
        again = autoversion.prepare(self.records, source, api.head(), item.epoch + 100, retry)
        self.assertEqual((again.mode, again.commit, again.tag), ("resume", item.commit, item.tag))
        versions.git("switch", "-q", "--detach", source, root=retry)
        with patch.object(autoversion, "push_atomic", side_effect=AssertionError("duplicate push")):
            self.assertTrue(
                autoversion.install(api, source, item.tag, item.commit, again.epoch, packages, retry)
            )
        done = self.records + [published(item.tag, target_commitish=item.commit)]
        self.assertEqual(
            autoversion.prepare(done, source, api.head(), self.epoch, retry).mode, "unchanged"
        )
        versions.git("switch", "-q", "--detach", api.head(), root=retry)
        self.assertEqual(version_plan.plan(done, retry).level, "none")

    def test_tampered_or_irreproducible_result_cannot_be_pushed(self):
        api, source, item, writer, packages = self.runners()
        with self.assertRaisesRegex(ValueError, "Recomputed version"):
            autoversion.install(api, source, item.tag, item.commit, item.epoch + 1, packages, writer)
        writer2 = self.clone(api.bare, "writer2")
        (packages / "CHANGELOG.md").write_text("unexpected")
        with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
            autoversion.install(api, source, item.tag, item.commit, item.epoch, packages, writer2)
        self.assertEqual(api.head(), source)
        self.assertEqual(versions.git("tag", "--list", root=api.bare), "v7.9.3")

    def test_newer_main_supersedes_older_run(self):
        api, source, item, writer, packages = self.runners()
        head = self.commit("fix: later patch")
        self.git("push", "-q", str(api.bare), "main")
        self.assertFalse(
            autoversion.install(api, source, item.tag, item.commit, item.epoch, packages, writer)
        )
        self.assertEqual(api.head(), head)
        self.assertEqual(
            autoversion.prepare(self.records, source, head, self.epoch, writer).mode, "superseded"
        )
        self.assertEqual(self.decision().level, "minor")  # both changes still counted

    def test_concurrent_push_rejects_both_refs_atomically(self):
        api, source, item, writer, packages = self.runners()
        remote_push = autoversion.push_atomic
        head = self.commit("fix: a later commit wins the race")

        def collide(tag, root):
            self.git("push", "-q", str(api.bare), "main")
            remote_push(tag, root)

        with patch.object(autoversion, "push_atomic", side_effect=collide):
            self.assertFalse(
                autoversion.install(api, source, item.tag, item.commit, item.epoch, packages, writer)
            )
        self.assertEqual(api.head(), head)
        self.assertEqual(versions.git("tag", "--list", root=api.bare), "v7.9.3")


if __name__ == "__main__":
    unittest.main()
