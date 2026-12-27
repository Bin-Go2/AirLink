"""Standalone offline browser acceptance check. Usage: python tests/viewer.py timeline.html [shot-dir]"""

import os
import shutil
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

p = Path(sys.argv[1])
with sync_playwright() as pw:
    chromium = pw.chromium.launch(
        headless=True, executable_path=os.getenv("CHROMIUM") or shutil.which("chromium")
    )
    c = chromium.new_context(offline=True, locale="zh-CN")
    page = c.new_page()
    errors = []
    web = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on(
        "request", lambda r: web.append(r.url) if r.url.startswith("http") else None
    )
    page.set_default_timeout(5000)
    page.set_content(p.read_text(encoding="utf8"), wait_until="load")
    assert not errors, errors
    for w in (1440, 1024, 850, 768, 520, 390, 320):
        page.set_viewport_size({"width": w, "height": 950})
        page.wait_for_timeout(120)
        assert page.evaluate("document.body.scrollWidth") <= w, w
        if len(sys.argv) > 2 and w in (1440, 390):
            a = Path(sys.argv[2])
            a.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(a / f"view-{w}.png"), full_page=True)
    if page.locator("#history button").count():
        page.locator("#width").select_option("250")
        page.locator("#history button").nth(2).click()
        assert "花屏" in page.locator("#desc").inner_text()
        page.locator("#next").click()
        assert "5280" in page.locator("#stamp").inner_text()
        page.locator("#mode").select_option("m_dbm")
        page.locator("#which").select_option("1")
        page.locator("#pick").select_option("0")
        assert "不做射频匹配" in page.locator("#desc").inner_text()
        page.locator("#width").select_option("0")
        page.locator("#c0").click(position={"x": 100, "y": 80})
        assert "5280" not in page.locator("#stamp").inner_text()
    assert not errors and not web, (errors, web)
    print(
        "Offline event viewer, 320–1440 CSS px, no application errors or external requests",
        chromium.version,
    )
    chromium.close()
