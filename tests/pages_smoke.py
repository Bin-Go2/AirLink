"""Run the Pages acceptance suite against a temporary project subpath or --live."""

import argparse
import functools
import json
import math
import os
import re
import shutil
import sys
import tempfile
import threading
from contextlib import contextmanager
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import pages  # noqa: E402
import versions  # noqa: E402

LIVE = "https://bin-go2.github.io/AirLink/"


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def serve(site):
    handler = functools.partial(Handler, directory=str(site.parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/{site.name}/"
        finally:
            server.shutdown()
            thread.join()


def layout(page):
    for w in [320, 390, 780, 1024, 1440]:
        page.emulate_media(color_scheme="dark" if w in (390, 1024) else "light")
        page.set_viewport_size({"width": w, "height": 940})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        assert page.evaluate("document.documentElement.scrollWidth") <= w, (page.url, w)


def meter(page):
    control = page.locator("#power")
    for v in (-110, -96, -82, -68, -40):
        control.fill(str(v))
        # Independent check in watts, including I=N and I=S.
        watts = [0.001 * 10 ** (x / 10) for x in (-68, v, -96)]
        expected = 10 * math.log10(watts[0] / (watts[1] + watts[2]))
        measured = float(page.inner_text("#ratio").replace("−", "-"))
        assert abs(measured - expected) < 0.051, (v, measured, expected)
    control.press("ArrowLeft")
    expect(page.locator("#level")).to_have_text("−41 dBm")


def simulate(page):
    page.locator(".toolbar").wait_for()
    expect(page.locator(".budget")).to_contain_text("17.2")
    for band in ("2.4 GHz", "5.8 GHz"):
        page.locator(".toolbar").get_by_role("button", name=band, exact=True).click()
        expect(page.locator(".budget")).to_contain_text(band)
    page.get_by_role("button", name="方法与资料", exact=True).click()
    expect(page.locator(".research a[href='./manual.pdf']")).to_have_count(1)


def evidence(page):
    page.locator(".o4").wait_for()
    expect(page.locator(".o4")).to_contain_text("414")
    page.get_by_label("2.4 GHz 台架频点").select_option("2462.5")
    expect(page.locator(".o-b0")).to_contain_text("24.23")
    page.get_by_role("button", name="干扰检验", exact=True).click()
    page.get_by_role("button", name="5825 MHz", exact=True).click()


def kit(page):
    page.locator("button[data-v=review]").click()
    expect(page.locator("#review")).to_be_visible()
    page.locator("button[data-v=target]").click()
    expect(page.locator("#clock")).to_be_visible()


def design(page):
    cases = ("条件通过", "仅有单边界", "方向差不足", "通过却漏掉真值")
    for j, status in enumerate(cases):
        page.locator("#cases button").nth(j).click()
        expect(page.locator("#status")).to_have_text(status)


def events(page):
    page.locator("#history button").nth(2).click()
    expect(page.locator("#desc")).to_contain_text("花屏")
    page.locator("#next").click()
    expect(page.locator("#stamp")).to_contain_text("5280")


def playback(page):
    # No local fixture selection. The hosted file includes an approved synthetic clip.
    def loaded():
        expect(page.locator("#filmDeck")).to_be_visible(timeout=15000)
        expect(page.locator("#filmNote")).to_contain_text("抽样摘要一致")
        page.wait_for_function(
            """()=>{const v=document.querySelector('video')
                return !v.seeking && v.readyState>=2 && Math.abs(v.currentTime-388/120)<0.001}"""
        )

    loaded()
    page.locator("video").evaluate("v=>v.play()")
    page.wait_for_function("()=>document.querySelector('video').currentTime>3.8")
    page.locator("video").evaluate("v=>v.pause()")
    assert float(page.inner_text("#stamp").split()[0]) > 3400
    expect(page.locator(".match button")).to_have_count(6)
    page.locator("#history button").first.click()
    page.locator("#release").click()
    expect(page.locator("#filmDeck")).to_be_hidden()
    page.locator("#choose").click()
    loaded()


def updates(page, entries, revision):
    tag = entries[0]["tag"]
    expect(page.locator(".version-link b")).to_have_text(tag)
    page.locator(".version-link").click()
    assert page.url.endswith("#updates")
    items = page.locator("#updates details")
    expect(items).to_have_count(len(entries))
    assert items.first.evaluate("e=>e.open")
    if revision:
        expect(page.locator(".build-id")).to_have_attribute(
            "href", versions.URL + "/commit/" + revision
        )
    for i, record in enumerate(entries):
        item = items.nth(i)
        if i:
            item.locator("summary").click()
        expect(item.locator("summary b")).to_have_text(record["tag"])
        expect(item.locator("time")).to_have_text(record["date"])
        expect(item.locator("li")).to_have_text(record["changes"])
        expect(item.locator("a")).to_have_attribute(
            "href", versions.URL + "/releases/tag/" + record["tag"]
        )
    layout(page)
    page.evaluate("window.scrollTo(0,0)")


def check(site, url, entries, revision):
    actions = {
        pages.SIM: simulate,
        pages.O4: evidence,
        "dist/O4-Field.html": kit,
        "measure/Design.html": design,
        "measure/Example.html": events,
        pages.REPLAY: playback,
    }
    assert set(actions) == set(pages.TOOLS)
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
        )
        p = browser.new_page(locale="zh-CN", viewport={"width": 1440, "height": 940})
        p.set_default_timeout(45000)
        p.on("pageerror", lambda e: errors.append(str(e)))

        def watch(req):
            if req.url.startswith("http") and (
                req.method != "GET" or not req.url.startswith(url)
            ):
                errors.append((req.method, req.url))

        p.on("request", watch)
        p.on("filechooser", lambda _: errors.append("Unexpected file chooser"))
        resp = p.goto(url)
        assert resp.status == 200 and resp.body() == (site / "index.html").read_bytes()
        assert p.locator("a.go").count() == 3
        layout(p)
        meter(p)
        updates(p, entries, revision)
        print("PASS version and update history", entries[0]["tag"], flush=True)
        print("PASS project home, linear SINR and keyboard control", flush=True)
        for path, action in actions.items():
            with p.expect_response(url + path) as response:
                p.locator(f'a[href="{path}"]').first.click()
            assert response.value.status == 200
            assert response.value.body() == (site / path).read_bytes(), path
            action(p)
            layout(p)
            manual = p.locator("#airlink-sites a").last.evaluate("a=>a.href")
            assert manual == url + pages.TOOLS[path]
            p.locator("#airlink-sites a").first.click()
            expect(p).to_have_url(url)
            expect(p.locator("#power")).to_be_visible()
            assert not errors, errors
            print("PASS", path, flush=True)
        browser.close()


def export_site(site, output, commit, entries):
    """Pass exactly the tested files to the next job, with a deterministic receipt."""
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("A full source commit SHA is required")
    allowed = {"index.html", ".nojekyll", *pages.TOOLS, *pages.STATIC}
    files = {p.relative_to(site).as_posix() for p in site.rglob("*") if p.is_file()}
    if files != allowed or any(p.is_symlink() for p in site.rglob("*")):
        raise ValueError("Unexpected Pages artifact contents")
    receipt = {
        "commit": commit,
        "release": entries[0]["tag"],
        "history": entries,
        "files": {
            name: sha256((site / name).read_bytes()).hexdigest()
            for name in sorted(allowed - {".nojekyll"})
        },
    }
    shutil.copytree(site, output)
    (output / "version.json").write_text(
        json.dumps(receipt, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", action="store_true", help=f"Verify {LIVE} after deployment")
    mode.add_argument("--export", type=Path, help="Save the verified site for deployment")
    parser.add_argument("--releases", type=Path, help="Published GitHub releases JSON")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as root:
        site = Path(root) / "AirLink"
        if args.live:
            with urlopen(LIVE + "version.json", timeout=30) as r:
                manifest = json.load(r)
            entries, revision = manifest["history"], manifest["commit"]
            assert entries[0]["tag"] == manifest["release"]
            pages.build(site, entries, revision)
            for name, digest in manifest["files"].items():
                file = (site / name).resolve()
                assert file.is_relative_to(site.resolve())
                assert sha256(file.read_bytes()).hexdigest() == digest, name
            check(site, LIVE, entries, revision)
        else:
            records = json.loads(args.releases.read_text("utf-8")) if args.releases else None
            entries = versions.history(records)[:6]
            revision = os.environ["GITHUB_SHA"] if args.export else None
            pages.build(site, entries, revision)
            with serve(site) as url:
                check(site, url, entries, revision)
            if args.export:
                export_site(site, args.export, revision, entries)


if __name__ == "__main__":
    main()
