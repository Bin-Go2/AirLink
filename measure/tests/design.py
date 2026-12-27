"""Check offline design aid against rfmeasure.physics and exercise four cases.
Usage: python tests/design.py
"""

import csv
import os
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from rfmeasure.physics import solve  # noqa: E402


def verify(page, p):
    outputs = page.evaluate("p=>series(p)", p)
    assert len(outputs) == 221
    if p["g"] - 2 * p["r"] < 6 - 1e-8:
        assert all(w["state"] in ["rank", "range"] for w in outputs)
        return 0
    use = [w for w in outputs if w["state"] != "range"]
    s, r, g, u, n, drift = [p[k] for k in ("s", "r", "g", "u", "n", "drift")]
    x = np.array([w["d"] for w in use])
    I = s - x
    m = 10 * np.log10(10 ** (0.1 * s) + 10 ** (0.1 * I) + 10 ** (0.1 * n))
    y = 10 * np.log10(
        10 ** (0.1 * (s - g + max(0, drift)))
        + 10 ** (0.1 * (I + min(0, drift)))
        + 10 ** (0.1 * n)
    )
    assert np.all(m >= -58) and np.all(y >= -58)
    specs = dict(
        a_db=[-g - r, -g + r],
        b_db=[-r, r],
        noise_m_dbm=n,
        noise_y_dbm=n,
        u_noise_m_db=2,
        u_noise_y_db=2,
        u_m_db=u,
        u_y_db=u,
    )
    expected = solve(m, y, specs)
    for j, w in enumerate(use):
        assert w["state"] == expected["status"][j], (w, expected["status"][j], p)
        assert w["pass"] == expected["ok"][j]
        for a, k in zip(
            ["sl", "sh", "il", "ih"], ["s_lo_dbm", "s_hi_dbm", "i_lo_dbm", "i_hi_dbm"]
        ):
            z = expected[k][j]
            if np.isfinite(z):
                assert abs(w[a] - z) < 1e-5, (w, a, k, z)
            else:
                assert w.get(a) is None
    return len(use)


def main():
    with sync_playwright() as pw:
        b = pw.chromium.launch(
            headless=True,
            executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
        )
        page = b.new_page(offline=True, locale="zh-CN")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "request",
            lambda x: errors.append(x.url) if x.url.startswith("http") else None,
        )
        page.set_content((ROOT / "Design.html").read_text(encoding="utf8"))
        cases = ["条件通过", "仅有单边界", "方向差不足", "通过却漏掉真值"]
        checked = 0
        for j, w in enumerate([1240, 390, 720, 320, 900, 860, 518, 1120]):
            page.set_viewport_size({"width": w, "height": 870})
            page.emulate_media(color_scheme="dark" if j > 3 else "light")
            page.locator("#cases button").nth(j % 4).click()
            page.wait_for_timeout(90)
            assert page.locator("#status").inner_text() == cases[j % 4]
            assert page.evaluate("document.body.scrollWidth") <= w
            if j < 4:
                checked += verify(page, page.evaluate("config()"))
        rng = np.random.default_rng(42)
        for _ in range(48):
            p = dict(
                s=int(rng.integers(-73, -24)),
                n=int(rng.integers(-105, -59)),
                g=int(rng.integers(7, 31)),
                r=float(rng.integers(2, 55)) * 0.05,
                u=float(rng.integers(2, 37)) * 0.05,
                drift=int(rng.choice([-3, 0, 6])),
            )
            checked += verify(page, p)
        page.locator("#cases button").nth(0).click()
        page.locator("#sir").press("ArrowRight")
        assert "6.25" in page.locator("#sirValue").inner_text()
        page.wait_for_timeout(60)
        page.locator("#plot").click(position={"x": 110, "y": 60})
        assert "6.25" not in page.locator("#sirValue").inner_text()
        with tempfile.TemporaryDirectory() as td:
            with page.expect_download(timeout=5000) as saved:
                page.locator("#download").click()
            dest = Path(td) / "export.csv"
            saved.value.save_as(dest)
            with dest.open(encoding="utf-8-sig", newline="") as f:
                rows = list(csv.DictReader(f))
            assert (
                len(rows) == 221
                and sum(int(r["widths_and_nominal_pass"]) for r in rows) == 50
            )
            assert all(r["design_only"] == "1" for r in rows)
        assert not errors, errors
        print(
            f"Design viewer OK. {checked} in-range, rank-qualified cases matched Python solver, including bounds and rejection states. 221 rows in download."
        )
        b.close()


if __name__ == "__main__":
    main()
