"""Exercise the offline entry point with the same server used by npm run lab."""

import http.client
import os
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


def check():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    host = "127.0.0.1"
    url = f"http://{host}:{port}"
    server = subprocess.Popen(
        ["node", "tools/serve.mjs", "--lab"],
        cwd=ROOT,
        env={**os.environ, "PORT": str(port), "HOST": host},
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert "ready" in server.stdout.readline()
        with sync_playwright() as pw:
            br = pw.chromium.launch(
                headless=True,
                executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
            )
            ctx = br.new_context(locale="zh-CN", accept_downloads=True)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on(
                "request",
                lambda req: (
                    errors.append(req.url)
                    if req.url.startswith("http") and not req.url.startswith(url + "/")
                    else None
                ),
            )
            page.set_default_timeout(10000)
            page.goto(url + "/")
            assert "无人机图传" in page.title()
            for j, w in enumerate([1440, 1024, 901, 780, 550, 390, 320]):
                page.emulate_media(color_scheme="dark" if j in (1, 5) else "light")
                page.set_viewport_size({"width": w, "height": 980})
                page.evaluate("document.fonts.ready")
                assert page.evaluate("document.documentElement.scrollWidth") <= w, w
                if os.environ.get("HUB_SHOTS") and w in (1440, 390, 320, 780):
                    a = Path(os.environ["HUB_SHOTS"])
                    a.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(a / f"hub-{w}.png"), full_page=True)
            links = page.locator("a").evaluate_all(
                'es=>es.map(e=>e.getAttribute("href"))'
            )
            assert len(set(links)) >= 12
            conn = http.client.HTTPConnection(host, port, timeout=10)

            def query(path, method="GET"):
                conn.request(method, path)
                res = conn.getresponse()
                return res.status, res.read()

            for link in set(links):
                f = (ROOT / link).resolve()
                assert f.is_relative_to(ROOT) and f.is_file(), link
                expected = f.read_bytes()
                if link == "dist/index.html":
                    expected = expected.replace(
                        b"<head>",
                        b'<head><meta name="airlink-guide" content="available">',
                        1,
                    )
                assert query("/" + link) == (200, expected), link
                assert query("/" + link, "HEAD") == (200, b""), link
            for path in [
                "/.git/config",
                "/captures/raw.rf8",
                "/measure/raw/session.json",
                "/../package.json",
                "/%2e%2e/.env",
            ]:
                assert query(path)[0] == 404
            assert query("/", "POST")[0] == 404
            assert query("/dist/manual.pdf") == (
                200,
                (ROOT / "docs/manual.pdf").read_bytes(),
            )
            conn.close()
            page.set_viewport_size({"width": 1220, "height": 900})
            for j, t in enumerate(["空链", "Air 3S", "双频"]):
                page.goto(url + "/Start.html")
                page.locator("a.go").nth(j).click()
                page.wait_for_load_state("domcontentloaded")
                assert t in page.title(), (t, page.title())
                if j < 2:
                    page.locator("#root button").first.wait_for(state="attached")
                else:
                    page.locator("#history button").first.wait_for(state="visible")
            page.goto(url + "/Start.html")
            with tempfile.TemporaryDirectory() as directory:
                with page.expect_download() as item:
                    page.locator("a[download]").first.click()
                f = Path(directory) / "book.xlsx"
                item.value.save_as(f)
                assert f.read_bytes() == (ROOT / "measure/BOM.xlsx").read_bytes()
            ctx.set_offline(True)
            page.set_content((ROOT / "Start.html").read_text(encoding="utf-8"))
            assert page.locator("a.go").count() == 3
            assert not errors, errors
            print(
                f"PASS offline hub, {len(set(links))} destinations, 3 workbenches, downloads, 320–1440 CSS px, local-only allowlist."
            )
            br.close()
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    check()
