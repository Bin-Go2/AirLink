"""Offline browser smoke test of the synthetic video and control viewer."""

import os
import shutil
import sys
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def media_ready(q, cond):
    end = time.monotonic() + 10
    while not q.locator("video").evaluate(cond):
        assert time.monotonic() < end, "Video metadata or seek timeout"
        q.wait_for_timeout(30)


p = Path(sys.argv[1]).resolve()
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        headless=True, executable_path=os.getenv("CHROMIUM") or shutil.which("chromium")
    )
    ctx = browser.new_context(offline=True, locale="zh-CN")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    origin = "https://rf8.invalid/offline"
    page.route(
        origin,
        lambda route: route.fulfill(
            status=200,
            content_type="text/html;charset=utf-8",
            body=(p / "report/timeline.html").read_text(encoding="utf8"),
        ),
    )
    page.on(
        "request",
        lambda r: (
            errors.append(r.url)
            if r.url.startswith("http") and r.url != origin
            else None
        ),
    )
    page.set_default_timeout(8000)
    page.goto(origin)
    movie = p / "Sync-test.mp4"
    page.locator("#filmFile").set_input_files(
        {"name": "Sync-test.mp4", "mimeType": "video/mp4", "buffer": movie.read_bytes()}
    )
    page.locator("#filmDeck").wait_for(state="visible")
    media_ready(page, "e=>!e.seeking && e.currentTime>3")
    assert "抽样摘要一致" in page.inner_text("#filmNote")
    assert abs(page.locator("video").evaluate("e=>e.currentTime") - 388 / 120) < 0.001
    for w in [320, 390, 850, 1440]:
        page.set_viewport_size({"width": w, "height": 1120})
        page.wait_for_timeout(100)
        assert page.evaluate("document.body.scrollWidth") <= w
    if len(sys.argv) > 2:
        folder = Path(sys.argv[2])
        folder.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(folder / "film.png"), full_page=True)
    assert page.locator(".match button").count() == 6
    page.locator(".match button").nth(2).click()
    assert float(page.locator("#stamp").inner_text().split()[0]) > 5000
    page.locator("#firstFlash").click()
    page.locator("#correctFlash").click()
    assert 790 < int(page.locator("#stamp").inner_text().split()[0]) < 810
    page.locator("#original").click()
    page.locator("#history button").first.click()
    page.locator("video").evaluate("e=>e.currentTime=5.2")
    page.locator("#readMovie").click()
    assert 5045 < int(page.inner_text("#stamp").split()[0]) < 5070
    page.locator("#release").click()
    assert not page.is_visible("#filmDeck")
    data = bytearray(movie.read_bytes())
    data[128] ^= 1
    page.locator("#filmFile").set_input_files(
        {"name": "wrong.mp4", "mimeType": "video/mp4", "buffer": bytes(data)}
    )
    expect(page.locator("#filmNote")).to_contain_text("不一致")
    assert not page.is_visible("#filmDeck")
    assert not errors, errors
    print(
        "Browser: file association, fingerprint rejection, linked video seeks, flash correction & controls passed"
    )
    # Confirm that the offline reviewer imports this clip's uncertain candidate
    # and that the export is readable by the event clock.
    review = ctx.new_page()
    review.set_default_timeout(8000)
    review.on("pageerror", lambda e: errors.append(str(e)))
    review.on(
        "request", lambda u: errors.append(u.url) if u.url.startswith("http") else None
    )
    review.set_content(
        (Path(__file__).resolve().parents[1] / "O4-Field.html").read_text(
            encoding="utf8"
        )
    )
    review.locator('[data-v="review"]').click()
    review.locator("#run").fill("SIM_A3S")
    review.locator("#videoInput").set_input_files(
        {"name": "Sync-test.mp4", "mimeType": "video/mp4", "buffer": movie.read_bytes()}
    )
    media_ready(review, "e=>e.duration>12")
    review.locator("#annImport").set_input_files(
        {
            "name": "candidates.csv",
            "mimeType": "text/csv",
            "buffer": (p / "decoded/candidates.csv").read_bytes(),
        }
    )
    expect(review.locator("#count")).to_contain_text("待复核 1")
    review.locator("#annList").get_by_role("button", name="修改").first.click()
    review.locator("#status").select_option("confirmed")
    review.locator("#add").click()
    with review.expect_download() as grab:
        review.locator("#annExport").click()
    data = grab.value.path().read_text(encoding="utf-8-sig")
    assert "SIM_A3S" in data and "freeze,confirmed" in data and "3233.333" in data, data
    assert not errors, errors
    print(
        "Browser: reviewer imports uncertain candidate, edits, exports matching event"
    )
    browser.close()
