"""Public user flows against a temporary local Node server and offline HTML.
Run python3 tests/browser_smoke.py after building. No external site opened."""

import csv, io, json, os, shutil, socket, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS = Path(os.environ["AIRLINK_SHOTS"]) if "AIRLINK_SHOTS" in os.environ else None
if SHOTS:
    SHOTS.mkdir(exist_ok=True, parents=True)


def log(*s):
    print(*s, flush=True)


def shoot(p, n):
    if SHOTS:
        p.screenshot(path=SHOTS / (n + ".png"), full_page=True, animations="disabled")


def verify_width(p):
    x = p.evaluate(
        """() => ({frame:window.innerWidth,page:document.documentElement.scrollWidth,content:document.body.scrollWidth})"""
    )
    assert x["page"] <= x["frame"] and x["content"] <= x["frame"], x


def main(browser, url, tmp):
    errors = []
    requests = []
    p = browser.new_page(
        viewport={"width": 1440, "height": 960},
        locale="zh-CN",
        accept_downloads=True,
        device_scale_factor=1,
    )
    p.set_default_timeout(9500)

    def watch(page):
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "console",
            lambda msg: errors.append(msg.text[:300]) if msg.type == "error" else None,
        )
        page.on("dialog", lambda d: (errors.append(d.message), d.dismiss()))
        page.on(
            "request",
            lambda r: (
                requests.append(r.url)
                if r.url.startswith("http") and not r.url.startswith(url)
                else None
            ),
        )

    watch(p)

    def btn(key, root=None):
        return (root or p).get_by_role("button", name=key, exact=True).first

    def click(key, root=None):
        btn(key, root).click()

    def wait(page=None):
        page = page or p
        page.locator(".blocking").wait_for(state="hidden", timeout=60000)
        page.locator(".toolbar").wait_for(state="visible", timeout=60000)
        assert not page.locator(".toast.error").count(), page.locator(
            ".toast"
        ).all_inner_texts()

    def has(s, root=None):
        (root or p).get_by_text(s, exact=False).first.wait_for(timeout=50000)

    def grab(control):
        with p.expect_download(timeout=15000) as info:
            control.click()
        dl = info.value
        assert dl.failure() is None
        path = tmp / dl.suggested_filename
        dl.save_as(path)
        assert path.stat().st_size > 40
        return path

    def export(key):
        p.locator(".export .pop-trigger").click()
        return grab(btn(key))

    def load(f):
        click("导入")
        p.locator("#scenario-file").set_input_files(f)
        p.locator("dialog").wait_for(state="hidden")
        wait()
        p.locator(".desk").wait_for()

    def screen(w, h, name):
        p.set_viewport_size({"width": w, "height": h})
        p.evaluate(
            "()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))"
        )
        verify_width(p)
        shoot(p, name)

    try:
        p.goto(url, wait_until="load")
        wait()
        has("17.2", p.locator(".budget"))
        for w, h in [
            (320, 780),
            (390, 844),
            (768, 1024),
            (1024, 760),
            (1280, 720),
            (1440, 960),
        ]:
            screen(w, h, "home-" + str(w))
        first = export("完整场景 JSON")
        cfg = json.loads(first.read_text())
        assert cfg["name"] == "滨江园区"
        detail = export("逐时隙数据 CSV")
        raw = list(csv.DictReader(io.StringIO(detail.read_text(encoding="utf-8-sig"))))
        assert (
            len(raw) == 6150
            and raw[1500]["time_s"] == "30"
            and raw[1500]["direction"] == "down"
        )
        live = json.loads(export("统计摘要 JSON").read_text())
        expected = json.loads((ROOT / "results/ablation.json").read_text())["scene0"][
            "auto"
        ]
        assert abs(live["summary"]["auto"]["outage"] - expected["outage"]) < 1e-7
        assert abs(live["summary"]["auto"]["meanRate"] - expected["meanRate"]) < 1e-5
        assert len(export("策略对比 CSV").read_text().splitlines()) == 4
        assert len(export("航迹 CSV").read_text().splitlines()) == 10
        geometry = export("地物与航线 GeoJSON")
        assert json.loads(geometry.read_text())["type"] == "FeatureCollection"
        pdfbytes = p.pdf(print_background=True, prefer_css_page_size=True)
        assert pdfbytes.startswith(b"%PDF") and len(pdfbytes) > 14000
        if SHOTS:
            (SHOTS / "print-test.pdf").write_bytes(pdfbytes)
        log("PASS scene, dashboard widths, policy data, 6 exports and print")
        for policy in ["2.4 GHz", "5.8 GHz", "双频自适应"]:
            click(policy, p.locator(".toolbar"))
            assert (
                btn(policy, p.locator(".toolbar")).get_attribute("aria-pressed")
                == "true"
            )
        for title in ["S / I / N", "可用速率", "排队时延", "信道损耗", "SINR"]:
            click(title, p.locator(".tabs"))
        click("回到起点")
        progress = p.get_by_label("航迹进度")
        assert progress.input_value() == "0"
        click("播放航迹")
        p.wait_for_function("()=>+document.querySelector('.rail input').value>1")
        click("暂停回放")
        assert int(progress.input_value()) >= 1
        click("下次切频或终点")
        p.locator('.timeline svg[role="img"]').first.click(position={"x": 305, "y": 55})
        assert int(progress.input_value()) > 50
        click("上行控制")
        wait()
        has("地面发射站")
        click("下行图传")
        wait()
        has("地面接收站")
        log("PASS timeline, transport, policy and direction")
        load(first)
        click("覆盖热图")
        stock = btn("下载热图网格 CSV")
        p.wait_for_function(
            "()=>!document.querySelector('.heat-settings button').disabled"
        )
        p.get_by_label("热图频段").select_option("1")
        p.get_by_label("热图指标").select_option("interference")
        p.get_by_label("热图高度").fill("70")
        p.wait_for_function(
            "()=>!document.querySelector('.heat-settings button').disabled"
        )
        heat = grab(stock)
        grid = csv.DictReader(io.StringIO(heat.read_text(encoding="utf-8-sig")))
        row = next(grid)
        assert (
            row["height_m"] == "70"
            and row["band"] == "5.8 GHz"
            and "interference_dbm" in row
        ), row
        assert sum(1 for _ in grid) > 5000
        shoot(p, "coverage")
        click("场景地图")
        click("切换坐标网格")
        click("显示场景底图")
        click("全屏地图")
        assert p.locator(".map.expanded").count()
        p.keyboard.press("Escape")
        p.locator(".map.expanded").wait_for(state="hidden")
        click("放大")
        click("缩小")
        click("回到全图")
        click("编辑位置")

        def drag(sel, dx, dy):
            box = p.locator(sel).first.bounding_box()
            x = box["x"] + box["width"] / 2
            y = box["y"] + box["height"] / 2
            p.mouse.move(x, y)
            p.mouse.down()
            p.mouse.move(x + dx, y + dy, steps=9)
            p.mouse.up()
            wait()

        drag("button.station", -44, -11)
        drag("g.wp:nth-last-of-type(6) circle", 31, 0)
        click("完成编辑")
        edited = json.loads(export("完整场景 JSON").read_text())
        assert edited["ground"]["x"] < 0 and edited["track"] != cfg["track"], edited[
            "ground"
        ]
        click("撤销上次场景更改")
        wait()
        log("PASS heatmap CSV, fullscreen, grid, zoom, drag two pins and undo")
        load(ROOT / "examples/scene5.json")
        click("参数设置")
        p.get_by_role("dialog").get_by_label("中心频率", exact=True).fill("5000")
        assert btn("应用并重算").is_disabled()
        click("还原当前配置")
        assert btn("应用并重算").is_enabled()
        for tab in ["传播信道", "场景", "业务", "共存设备"]:
            click(tab, p.locator(".configtabs"))
        p.locator("#interval-upload").set_input_files(ROOT / "examples/on-air-A.csv")
        has("350 段")
        click("应用并重算")
        wait()
        windows = json.loads(export("完整场景 JSON").read_text())["sources"][0][
            "windows"
        ]
        assert len(windows) == 350
        click("信道剖析")
        has("干扰与噪声分解")
        click("多径与频谱")
        has("快衰落时间放大")
        click("星座与误码")
        p.get_by_label("调制阶数").select_option("4")
        p.get_by_label("均衡器").select_option("MMSE")
        assert p.get_by_label("调制阶数").input_value() == "4"
        assert p.locator("canvas").count() or p.locator("circle").count()
        click("OFDM 检验")
        has("0.022 个百分点")
        p.get_by_label("循环前缀 CP").select_option("0")
        p.get_by_label("残余频偏 / 载波间隔").fill("0.05")
        click("运行波形检验")
        has("同一串数据的三次接收")
        screen(390, 820, "phone-ofdm")
        screen(1440, 960, "waveform")
        assert len(grab(btn("逐载波 CSV")).read_text().splitlines()) == 129
        click("回到起点")
        assert btn("运行波形检验").is_visible()
        log(
            "PASS finite-prefix OFDM, per-tone exports, public AWGN comparison and mobile"
        )
        log("PASS settings bounds, activity upload, channel, spectra and baseband")
        load(ROOT / "examples/scene0.json")
        click("实验对比")
        has("同一航程的三种策略")
        click("干扰归因")
        has("干扰新增中断")
        has("9.550")
        shoot(p, "attribution")
        cap = grab(btn("归因 CSV"))
        assert len(cap.read_text().splitlines()) == 5
        click("5.8 GHz", p.locator(".toolbar"))
        has("干扰新增中断")
        click("单因素实验")
        click("运行 9 组对照")
        has("重新运行")
        shoot(p, "variation")
        click("蒙特卡洛")
        p.get_by_label("试验次数", exact=False).fill("2")
        click("开始试验")
        has("下载逐次结果")
        assert len(grab(btn("下载逐次结果")).read_text().splitlines()) == 7
        click("时间细分")
        p.get_by_label("每时隙射频采样").select_option("2")
        click("运行细分")
        p.wait_for_function(
            "()=>document.querySelectorAll('table.policytable tbody tr').length===6",
            timeout=45000,
        )
        shoot(p, "refined")
        click("逐帧图传")
        p.get_by_label("速率序列的射频步长").select_option("2")
        assert "q2" in grab(btn("逐帧结果 CSV")).name
        click("前往时间细分")
        click("参数设置")
        p.get_by_label("等效带宽").fill("10")
        click("应用并重算")
        wait()
        assert p.locator("table.policytable tbody tr").count() == 3
        click("蒙特卡洛")
        assert btn("开始试验").is_visible()
        click("单因素实验")
        assert btn("运行 9 组对照").is_visible()
        screen(390, 844, "phone-sources")
        screen(1440, 960, "paired")
        for pick, key in [
            ("同步占用", "sync"),
            ("交替占用", "alternate"),
            ("短突发", "short"),
            ("长突发", "long"),
        ]:
            click("载入" + pick)
            wait()
            result = json.loads(export("统计摘要 JSON").read_text())
            ex = json.loads((ROOT / "results/pairs.json").read_text())[key]["summary"]
            assert abs(result["summary"]["low"]["outage"] - ex["outage"]) < 1e-6
            click("实验对比")
            click("单因素实验")
        log("PASS four independent, reproducible occupancy and burst examples")
        log(
            "PASS source/time attribution, 9 variants, Monte Carlo, subslots and cache invalidation"
        )
        load(ROOT / "examples/scene0.json")
        click("实验对比")
        click("逐帧图传")
        has("最长无更新")
        frame_input = grab(btn("导出帧输入"))
        assert len(frame_input.read_text().splitlines()) == 3691
        frame_log = grab(btn("逐帧结果 CSV"))
        rv = list(
            csv.DictReader(io.StringIO(frame_log.read_text(encoding="utf-8-sig")))
        )
        ref = json.loads((ROOT / "results/video.json").read_text())["base"]["D175G30"][
            "auto"
        ]
        for status, key in [
            ("on_time", "decodable"),
            ("expired", "missed"),
            ("reference", "ref"),
            ("censored", "censored"),
        ]:
            assert sum(x["status"] == status for x in rv) == ref[key]
        screen(1440, 960, "video")
        screen(320, 800, "phone-video")
        screen(1440, 960, "video")
        p.get_by_role("switch", name="依赖前一帧").click()
        assert "reference" not in grab(btn("逐帧结果 CSV")).read_text()
        p.locator("#video-upload").set_input_files(frame_input)
        has("恢复合成帧")
        assert p.get_by_label("视频帧率").is_disabled()
        p.locator("#video-upload").set_input_files(
            dict(
                name="bad.csv",
                mimeType="text/csv",
                buffer=b"time_s,size_bytes,key_frame\n0,1200,0\n",
            )
        )
        has("本次导入未生效")
        click("恢复合成帧")
        p.get_by_label("关键帧间隔").fill("20")
        click("上行控制")
        wait()
        has("切换至下行图传")
        click("切换至下行图传")
        wait()
        has("能按时显示")
        log(
            "PASS frame queue, chain, playback exports, custom trace, error recovery and direction"
        )
        load(ROOT / "examples/scene0.json")
        click("2.4 GHz", p.locator(".toolbar"))
        click("数据校准")
        p.locator("#fit-upload").set_input_files(ROOT / "examples/synthetic-fit.csv")
        has("2.146")
        assert len(grab(btn("下载残差")).read_text().splitlines()) == 121
        shoot(p, "fit")
        click("应用 2.4 GHz 拟合结果")
        wait()
        has("数据拟合")
        click("数据校准")
        click("测量回放")
        p.locator("#trace-upload").set_input_files(
            dict(
                name="bad.csv",
                mimeType="text/csv",
                buffer=b"time_s,direction,freq_mhz,bw_mhz,rssi_dbm\n0,down,2437,20,-72\n",
            )
        )
        has("RSSI 可能")
        p.locator("#cir-upload").set_input_files(ROOT / "examples/synthetic-cir.csv")
        has("含复数抽头")
        click("应用至 2.4 GHz")
        wait()
        has("复信道回放")
        click("数据校准")
        click("测量回放")
        p.locator("#spectrum-upload").set_input_files(
            ROOT / "examples/synthetic-spectrum.csv"
        )
        click("与原回放合并预览")
        has("频谱按带宽积分")
        has("含复数抽头")
        click("替换至 2.4 GHz")
        wait()
        click("信道剖析")
        has("采用测量 I+N")
        click("多径与频谱")
        has("输入 CIR 经过")
        saved = export("完整场景 JSON")
        z = json.loads(saved.read_text())["traces"][0]["points"][0]
        assert len(z["taps"]) == 3 and len(z["spectrum"]) == 32
        load(saved)
        has("复信道回放")
        click("上行控制")
        wait()
        assert not p.locator(".endbar").get_by_text("复信道回放").count()
        click("数据校准")
        click("航迹与地物")
        p.locator("#route-upload").set_input_files(ROOT / "examples/route.csv")
        click("应用场景")
        wait()
        click("数据校准")
        click("航迹与地物")
        p.locator("#geo-upload").set_input_files(geometry)
        has("导入预览")
        click("应用场景")
        wait()
        sj = json.loads(export("完整场景 JSON").read_text())
        assert (
            not sj["sources"]
            and sj["traces"] == [None, None]
            and sj["track"] == cfg["track"]
        )
        click("数据校准")
        click("功率分离")
        has("从两次功率读数")
        p.locator("#gates-upload").set_input_files(
            ROOT / "examples/synthetic-gates.csv"
        )
        has("方向、频率或带宽不匹配")
        click("下行图传", p.locator(".toolbar"))
        wait()
        has("从两次功率读数")
        p.get_by_label("含目标的总功率").fill("-80")
        p.get_by_label("静默窗 I + N").fill("-80.2")
        has("无法区分目标与背景")
        click("2.4 GHz", p.get_by_role("group", name="分离频段"))
        p.locator("#gates-upload").set_input_files(
            ROOT / "examples/synthetic-gates.csv"
        )
        has("应用 2.4 GHz 配对回放")
        assert len(grab(btn("分离诊断 CSV")).read_text().splitlines()) == 302
        assert len(grab(btn("导出 S 与 I+N")).read_text().splitlines()) == 302
        click("从当前快照填入")
        screen(320, 820, "phone-gates")
        screen(1440, 960, "gates")
        click("应用 2.4 GHz 配对回放")
        wait()
        click("信道剖析")
        has("采用测量 I+N")
        log("PASS paired power measurement bounds, export and replay")
        log(
            "PASS fit, residual export, RSSI rejection, CIR, PSD merge, direction guard, JSON, ENU and GeoJSON"
        )
        click("数据校准")
        click("独立验证")
        has("忽略 1 份回放")
        click("试用合成验证")
        has("各量的验证误差")
        assert "origin" in grab(btn("合成验证数据")).read_text()
        assert json.loads(grab(btn("分组摘要 JSON")).read_text())["bypassed"] == 1
        p.locator("#holdout-upload").set_input_files(
            dict(
                name="bad.csv", mimeType="text/csv", buffer=b"time_s,rssi_dbm\n0,-80\n"
            )
        )
        has("RSSI 不能直接拆成")
        assert not btn("全部残差 CSV").count()
        load(ROOT / "examples/scene0.json")
        click("数据校准")
        click("独立验证")
        assert "duration_s" in grab(btn("验证空表")).read_text()
        p.locator("#holdout-upload").set_input_files(
            ROOT / "examples/synthetic-windows.csv"
        )
        has("各量的验证误差")
        actual = json.loads(grab(btn("分组摘要 JSON")).read_text())
        expected = json.loads((ROOT / "results/holdout-demo.json").read_text())

        # V8 builds are allowed roundoff in sin/exp/log, never in counts or labels.
        def match(actual, expected, where=""):
            if type(expected) == float:
                assert type(actual) in (float, int) and abs(actual - expected) < 1e-8, (
                    where,
                    actual,
                    expected,
                )
                return abs(actual - expected)
            if type(expected) == dict:
                assert set(actual) == set(expected), where
                return max(
                    match(actual[k], e, where + "." + k) for k, e in expected.items()
                )
            if type(expected) == list:
                assert len(actual) == len(expected), where
                return max(
                    match(a, e, where + str(i))
                    for i, (a, e) in enumerate(zip(actual, expected))
                )
            assert actual == expected, (where, actual, expected)
            return 0.0

        log(
            "Browser vs Node holdout summary max ABS difference",
            match(actual, expected),
        )
        assert len(grab(btn("全部残差 CSV")).read_text().splitlines()) == 361
        has("漏报 40")
        click("噪声 N", p.locator("table.audit-table").first)
        has("噪声 N 的时间残差")
        p.get_by_label("验证分组").select_option("high")
        has("180", p.locator(".metrics").first)
        screen(320, 840, "phone-holdout")
        screen(550, 930, "mid-holdout")
        screen(1024, 820, "lap-holdout")
        p.get_by_label("验证分组").select_option("all")
        click("宽带 SINR", p.locator("table.audit-table").first)
        screen(1440, 960, "holdout")
        log(
            "PASS dual-band holdout without replay, grouped metrics, invalid inputs and three exports"
        )
        click("方法与资料")
        if (ROOT / "docs/manual.pdf").is_file():
            assert p.locator('a[href$="manual.pdf"]').count() == 1
        click("北交大平台")
        assert p.locator(".research tbody tr").count() == 13
        click("有实测")
        assert p.locator(".research tbody tr").count() == 7
        assert p.locator(".modelrow").count() == 9
        assert len(grab(btn("公开索引 CSV")).read_text().splitlines()) == 35
        click("实测频谱")
        has("15.64%")
        click("5789.5 MHz")
        has("7.32%")
        click("10 dB")
        has("1.33%")
        assert len(grab(btn("相对谱 CSV")).read_text().splitlines()) == 3607
        click("参考资料")
        p.get_by_label("检索资料").fill("P.525")
        assert p.locator(".refrow").count() >= 1
        click("模型验证")
        has("8.139 dB")
        for width in (320, 390, 768, 1024, 1366):
            p.set_viewport_size({"width": width, "height": 880})
            for x in ["快速上手", "北交大平台", "实测频谱", "模型验证", "参考资料"]:
                click(x)
                verify_width(p)
        log(
            "PASS BJTU catalogue, NIST window statistics, literature filters, validation and mobile layouts"
        )
        assert not errors and not requests, (errors, requests)
        # The page is constructed from the single file's bytes with networking
        # disabled. This tests self-containment independent of file:// policies.
        context = browser.new_context(
            viewport={"width": 390, "height": 844}, locale="zh-CN", offline=True
        )
        a = context.new_page()
        watch(a)
        a.set_content(
            (ROOT / "dist/index.html").read_text(encoding="utf-8"), wait_until="load"
        )
        wait(a)
        verify_width(a)
        has("17.2", a.locator(".budget"))
        click("实验对比", a)
        click("干扰归因", a)
        has("干扰新增中断", a)
        verify_width(a)
        click("仿真工作台", a)
        a.locator(".scenario .pop-trigger").click()
        a.locator(".scenario .menu").get_by_text("开阔水面", exact=True).click()
        wait(a)
        click("参数设置", a)
        click("传播信道", a.locator(".configtabs"))
        assert a.get_by_label("频域积分子带数").input_value() == "64"
        click("取消", a)
        click("信道剖析", a)
        click("多径与频谱", a)
        has("频率选择性", a)
        verify_width(a)
        shoot(a, "phone-multipath")
        context.close()
        assert not errors and not requests, (errors, requests)
        log(
            "PASS standalone HTML in an offline context, dedicated worker and switching presets"
        )
        log(
            "PASS zero external HTTP requests, browser exceptions, dialogs or console errors"
        )
    except Exception:
        shoot(p, "FAIL")
        log(
            "BROWSER ERRORS",
            errors,
            "EXTERNAL REQUESTS",
            requests,
            "LAST PAGE",
            p.locator("body").inner_text()[:400],
        )
        raise
    finally:
        p.close()


if __name__ == "__main__":
    with socket.socket() as sk:
        sk.bind(("127.0.0.1", 0))
        port = sk.getsockname()[1]
    srv = subprocess.Popen(
        ["node", "tools/serve.mjs"],
        cwd=ROOT,
        env={**os.environ, "PORT": str(port), "HOST": "127.0.0.1"},
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert "ready" in srv.stdout.readline()
        with sync_playwright() as w, tempfile.TemporaryDirectory() as directory:
            b = w.chromium.launch(
                headless=True,
                executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
            )
            log("Testing Chromium", b.version)
            main(b, f"http://127.0.0.1:{port}/", Path(directory))
            b.close()
    finally:
        srv.terminate()
        srv.wait(timeout=10)
