"""Offline and local user flows. Uses generated optical and RF fixtures."""

from pathlib import Path
from playwright.sync_api import sync_playwright
from test_o4_optical import clip, optical
from test_o4_cli import execute, read
from browser_smoke import verify_width
import json
import subprocess
import tempfile
import os
import shutil
import socket
import csv

ROOT = Path(__file__).resolve().parents[1]


def shot(p, name):
    if os.environ.get("O4_SHOTS"):
        directory = Path(os.environ["O4_SHOTS"])
        directory.mkdir(exist_ok=True, parents=True)
        p.screenshot(path=str(directory / (name + ".png")), animations="disabled")


def log(*a):
    print(*a, flush=True)


def test(browser, url, tmp):
    p = browser.new_page(
        viewport=dict(width=1400, height=940), accept_downloads=True, locale="zh-CN"
    )
    errors = []
    calls = []
    p.set_default_timeout(15000)
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.on(
        "request",
        lambda req: (
            calls.append(req.url)
            if req.url.startswith("http") and not req.url.startswith(url)
            else None
        ),
    )
    p.on("dialog", lambda d: d.accept())

    def b(name):
        return p.get_by_role("button", name=name, exact=True).first

    def save(button, file=None):
        with p.expect_download(timeout=30000) as record:
            button.click()
        item = record.value
        data = tmp / (file or item.suggested_filename)
        item.save_as(data)
        assert data.stat().st_size > 0
        return data

    def sizes(tag):
        for width in (1360, 1024, 780, 550, 390, 320):
            p.set_viewport_size({"width": width, "height": 940})
            p.wait_for_timeout(90)
            verify_width(p)
            if width in [1360, 390]:
                shot(p, tag + str(width))
        p.set_viewport_size({"width": 1360, "height": 940})

    def tab(name):
        p.locator("#tabs").get_by_role("button", name=name, exact=True).click()

    def field(k):
        return p.locator("#" + k)

    def body():
        return p.locator("body").inner_text()

    try:
        p.goto(url + "#o4", wait_until="load")
        p.locator(".o4").wait_for()
        assert "414" in body() and "28.19" in body() and "28.17" in body()
        sizes("lab")
        p.get_by_label("2.4 GHz 台架频点").select_option("2462.5")
        assert "24.23" in p.locator(".o-b0").inner_text()
        b("Air 3").click()
        assert "27.64" in p.locator(".o-b0").inner_text()
        p.get_by_label("预算来源").select_option("sheet")
        b("较低").click()
        data = json.loads(save(b("仅下载该场景 JSON")).read_text())
        assert data["bands"][0]["groundGain"] < 1.5 and data["direction"] == "down"
        p.get_by_label("预算来源").select_option("SRRC")
        data = json.loads(save(b("仅下载该场景 JSON")).read_text())
        assert [r["airEirp"] for r in data["bands"]] == [19, 29]
        log("PASS product, matched RF points, antenna sheet, SRRC cap and scene export")
        b("干扰检验").click()
        sizes("background")
        assert len(json.loads(save(b("通带检验 JSON")).read_text())) == 24
        assert len(read(save(b("空间重叠对照表")))) == 101
        b("1 支路").click()
        assert len(read(save(b("空间重叠对照表")))) == 1
        b("5825 MHz").click()
        b("室外").click()
        b("20 ms").click()
        ex = p.get_by_label("留出片段")
        ex.select_option(index=1)
        assert len(read(save(b("片段相对功率")))) == 1000
        jsoncase = json.loads(save(b("下载条件场景")).read_text())
        assert jsoncase["policy"] == "high"
        assert (
            jsoncase["traces"][1]["exclusiveEnd"]
            and len(jsoncase["traces"][1]["points"]) == 1001
        )
        bootstrap = read(save(p.get_by_role("button", name="合成时段").first))
        assert all(float(r["end_s"]) > float(r["start_s"]) for r in bootstrap)
        b("900 ms 连续观测").click()
        pointer = p.get_by_label("波形光标（0.1 ms 格）")
        pointer.press("End")
        assert pointer.get_attribute("aria-valuetext") == "899.9 ms"
        pointer.press("Home")
        b("250 ms").click()
        assert len(read(save(b("片段相对功率")))) == 9000
        windows = read(save(b("分窗占比 CSV")))
        assert len(windows) == 3 and float(windows[-1]["end_ms"]) == 750
        b("60 fps").click()
        assert len(read(save(b("分窗占比 CSV")))) == 54
        b("30 fps").click()
        assert len(read(save(b("分窗占比 CSV")))) == 27
        jsonlong = json.loads(save(b("下载条件场景")).read_text())
        assert (
            len(jsonlong["traces"][1]["points"]) == 9001
            and jsonlong["track"][-1]["t"] == 0.9
        )
        assert len(json.loads(save(b("连续检验 JSON")).read_text())) == 4
        sizes("900ms")
        log(
            "PASS 900 ms per-frame fractions, quarter-second windows and continuous replay export"
        )
        probe = p.locator("article.o-panel").filter(
            has_text="能用另一位置的探头代替接收点吗"
        )
        assert len(read(save(b("留出测点对 CSV")))) == 54
        probe.get_by_role("button", name="高能量比例", exact=True).click()
        measurement = read(save(b("留出测点对 CSV")))
        assert all(
            x["metric"] == "fraction" and 0 <= float(x["linear"]) <= 1
            for x in measurement
        )
        probe.locator("summary").click()
        assert "40.05%" in probe.inner_text()
        sizes("proxy")
        log("PASS paired-site holdout points, delay sensitivity and export")
        check_area = p.locator("article.o-panel").filter(
            has_text="同样的记录，拼接多长才合适"
        )
        check_area.get_by_role("button", name="100 ms", exact=True).click()
        assert "边际分布相同" in check_area.inner_text()
        check_area.get_by_role("button", name="250 ms", exact=True).click()
        assert "四个测点等权差值" in check_area.inner_text()
        brief = read(save(b("导出 100 ms 拆段时段")))
        full = read(save(b("导出 500 ms 整段时段")))
        assert brief and full and brief != full
        assert all(
            0 <= float(row["start_s"]) < float(row["end_s"]) <= 15
            for row in brief + full
        )
        sizes("blocks")
        log("PASS matched training clips and the two synthetic mask exports")
        b("100 ms 样例").click()
        b("打开 100 ms 条件场景").click()
        p.get_by_text("S 与 I+N 回放", exact=False).first.wait_for()
        verify_width(p)
        log(
            "PASS power-only example, 1,000 intervals, timing law and half-open RF scenario"
        )
        b("O4 实证").click()
        b("采集工具").click()
        sizes("form")
        target_count = json.loads(save(b("保存规划假设")).read_text())
        assert [d["groups"] for d in target_count["rows"]] == [276, 280]
        p.get_by_label("假设每有效小时事件数").fill("0")
        assert (
            json.loads(save(b("保存规划假设")).read_text())["rows"][0]["groups"] is None
        )
        p.get_by_label("假设每有效小时事件数").fill("1")
        log("PASS conditional fixed-band planning, including zero-rate scenario")
        p.get_by_text("已有正常飞行录像，怎样检查外推？", exact=True).click()
        obs = read(save(b("下载 Air 3S 自动选频观察排程")))
        assert len(obs) == 12 and all(
            q["split"] == "test" and q["mode"] == "auto" for q in obs
        )
        plan = save(b("下载试采排程"))
        assert len(read(plan)) == 12
        assert (
            plan.read_bytes()
            == (ROOT / "examples/o4/pilot-S/schedule.csv").read_bytes()
        )
        folder = tmp / "pilot"
        folder.mkdir()
        planned = read(plan)
        projects = []
        for j, row in enumerate(planned):
            row.update(
                site_id="LAB",
                date="2026-05-01" if j < 6 else "2026-05-02",
                actual_GHz=row["planned_GHz"],
                verified_by="SYNTHETIC",
                actual_duration_ms="60000",
                qc_status="ok",
            )
            project = folder / (row["run_id"] + "-review.json")
            item = dict(
                format="AirLink-Review-1",
                media_identity="512-" + str(j).zfill(64),
                info=dict(
                    **row,
                    air_fw="A",
                    rc_fw="B",
                    fly_version="C",
                    region="SIM",
                    profile_id="X",
                    fps="30",
                    enhanced_4g="off",
                    duration_ms="60000",
                ),
                events=[]
                if row["planned_GHz"] == "2.4"
                else [dict(k="freeze", a=3000, b=3600, review="confirmed")],
                reviewed=True,
                weak_video=dict(reviewed=True, times_ms=[2400, 2560, 8000]),
                field_log=dict(
                    actual_ghz=row["planned_GHz"],
                    qc_status="ok",
                    verified_by="SYNTHETIC",
                ),
            )
            project.write_text(json.dumps(item))
            projects.append(str(project))
        schedule = tmp / "schedule-complete.csv"
        with schedule.open("w", encoding="utf-8-sig", newline="") as f:
            wr = csv.DictWriter(f, fieldnames=planned[0].keys())
            wr.writeheader()
            wr.writerows(planned)
        p.get_by_label("已填试采排程").set_input_files(schedule)
        p.get_by_label("试采进度 JSON").set_input_files(projects)
        b("汇总画面").click()
        b("画面对照 JSON").wait_for()
        result = json.loads(save(b("画面对照 JSON")).read_text())
        execute("video", schedule, folder, tmp / "video-result")
        assert result == json.loads((tmp / "video-result/video-study.json").read_text())
        assert (
            result["usable"] == 12
            and result["strata"][0]["comparisons"][0]["affectedPp"]["difference"] == 1
        )
        summary = next(x for x in result["strata"][0]["counts"] if x["band"] == "5.8")[
            "warnings"
        ][0]
        assert (
            summary["medianLeadMs"] == 600
            and summary["falseCount"] == 6
            and summary["hit"] == 6
        )
        native = save(b("文字提示明细"))
        assert (
            native.read_bytes()
            == (tmp / "video-result/native-warnings.csv").read_bytes()
        )
        b("移除排程").click()
        b("从进度生成试采排程并汇总").click()
        b("保存已填排程").wait_for()
        auto_schedule = read(save(b("保存已填排程")))
        assert len(auto_schedule) == 12 and auto_schedule == planned
        assert json.loads(save(b("画面对照 JSON")).read_text()) == result
        log(
            "PASS prepare the schedule from 12 local video reviews without filling planned frequencies"
        )
        sizes("pilot-ready")
        log(
            "PASS 12 reviewed video-only runs match CLI with paired site-day differences"
        )
        kit = save(b("下载离线采集工具"))
        assert kit.read_bytes() == (ROOT / "dist/O4-Field.html").read_bytes()
        for j, name in enumerate(["runs", "sync", "events", "rf"]):
            template = save(p.get_by_role("button", name="空白模板").nth(j))
            assert template.name == name + ".csv"
        b("事件盲测").click()
        samples = tmp / "simulation"
        execute("demo", samples)
        for name in ["runs", "sync", "events", "rf"]:
            p.get_by_label(name + ".csv", exact=True).set_input_files(
                samples / (name + ".csv")
            )
        b("评估实测记录").click()
        p.get_by_text("合成试运行 · 无实机准确率", exact=True).wait_for(timeout=90000)
        b("花屏").click()
        scores = read(save(b("指标 CSV")))
        assert len(scores) == 10 and scores[0]["monitor"] == "synthetic"
        ledger = read(save(b("盲测事件明细")))
        assert any(z["outcome"] == "no_model" for z in ledger)
        b("遥控失联").click()
        assert "控制上行 SINR" in body()
        b("图传中断").click()
        assert "不可拟合" in body()
        sizes("risk")
        b("卡顿").click()
        b("合成试运行").click()
        p.get_by_text("合成试运行 · 无实机准确率", exact=True).wait_for(timeout=90000)
        assert "无可用阈值" in body()
        log(
            "PASS local CSV stream, worker, synthetic demo, results, ledger and insufficient-event guard"
        )
        p.goto("about:blank")
        p.set_content(kit.read_text(), wait_until="load")
        sizes("target")
        field("start").click()
        p.wait_for_timeout(260)
        assert (
            p.evaluate(
                "()=>document.querySelector('#clock').getContext('2d').getImageData(108,380,1,1).data[0]"
            )
            > 100
        )
        shot(p, "ruler")
        tab("录像复核")
        movie = tmp / "test.mp4"
        clip(movie)
        optical.process(
            movie, (24, 116, 384, 40), (24, 24, 384, 40), "SIM", 30, 45, tmp / "opt"
        )
        field("run").fill("SIM")
        if not p.evaluate(
            """document.querySelector('video').canPlayType('video/mp4; codecs="avc1.42E01E"')"""
        ):
            compatible = tmp / "test.webm"
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    str(movie),
                    "-an",
                    "-c:v",
                    "libvpx-vp9",
                    "-lossless",
                    "1",
                    str(compatible),
                ],
                check=True,
            )
            movie = compatible
        field("videoInput").set_input_files(movie)
        p.wait_for_function('()=>document.querySelector("video").duration>5.9')
        p.wait_for_function('()=>document.querySelector("video").readyState>=1')
        field("cameraFps").select_option("60")
        field("next").click()
        p.wait_for_function('()=>document.querySelector("video").currentTime>0')
        field("annImport").set_input_files(tmp / "opt/candidates.csv")
        p.wait_for_function(
            "()=>document.getElementById('count').innerText.includes('待复核 2')"
        )
        field("annList").get_by_role("button", name="修改").first.click()
        field("status").select_option("confirmed")
        field("add").click()
        for i in (30, 3000, 5900):
            field("videoMs").fill(str(i))
            field("rfMs").fill(str(i + 50))
            field("addSync").click()
        assert "1.00000000" in field("syncText").inner_text()
        assert len(read(save(field("syncExport"), "synced.csv"))) == 3
        assert (
            read(save(field("annExport"), "labelled.csv"))[0]["review"] == "confirmed"
        )
        field("roi1").click()
        area = field("video").bounding_box()
        for j, (x, y) in enumerate(((24, 116), (408, 156))):
            p.mouse.move(
                area["x"] + area["width"] * x / 432,
                area["y"] + area["height"] * y / 180,
            )
            if j == 0:
                p.mouse.down()
            else:
                p.mouse.up()
        assert "--rc" in field("roi").inner_text()
        field("roi3").click()
        area = field("video").bounding_box()
        p.mouse.move(area["x"] + 8, area["y"] + 5)
        p.mouse.down()
        p.mouse.move(area["x"] + 24, area["y"] + 25)
        p.mouse.up()
        assert "--led" in field("roi").inner_text()
        field("captureWarning").click()
        field("warningMs").fill("1302.5")
        field("addWarning").click()
        assert "1302.5" in field("warningList").inner_text()
        field("warningDone").check()
        sizes("review")
        tab("场次登记")
        field("f_run_id").fill("PSF01R1")
        field("scheduleImport").set_input_files(plan)
        p.wait_for_function("()=>document.getElementById('f_block_id').value==='PSF01'")
        assert field("log_actual_ghz").input_value() == ""
        field("f_run_id").fill("SIM")
        field("log_actual_ghz").select_option("2.4")
        field("log_qc_status").select_option("ok")
        field("log_verified_by").fill("DUMMY")
        field("reviewed").check()
        assert (
            json.loads(save(field("saveHere")).read_text())["field_log"]["actual_ghz"]
            == "2.4"
        )
        q = read(save(field("videoSummary")))
        assert len(q) == 5 and q[0]["observable_starts"] == "1"
        field("runExport").click()
        assert "仅画面" in field("msg").inner_text()
        field("f_monitor").select_option("observer")
        field("f_enhanced_4g").select_option("off")
        for k, z in dict(
            block_id="G1",
            site_id="LabA",
            date="2026-03-15",
            air_fw="a01",
            rc_fw="b02",
            fly_version="v03",
            profile_id="P01",
            sync_error_ms="8",
            s_error_db="2",
            d_error_db="2",
            n_error_db="1",
        ).items():
            field("f_" + k).fill(z)
        run = read(save(field("runExport"), "register.csv"))[0]
        assert (
            run["reviewed"] == "1"
            and run["run_id"] == "SIM"
            and float(run["duration_ms"]) >= 5999
        )
        sizes("registry")
        tab("录像复核")
        state = save(field("saveProject"))
        project = json.loads(state.read_text())
        assert project["weak_video"] == dict(reviewed=True, times_ms=[1302.5])
        assert project["media_identity"] and "test.mp4" not in state.read_text()
        field("run").fill("NEXT")
        field("loadProject").set_input_files(state)
        p.wait_for_function("()=>document.querySelector('#run').value==='SIM'")
        assert (
            field("warningDone").is_checked()
            and "1302.5" in field("warningList").inner_text()
        )
        wrong = tmp / "not-the-same.mp4"
        wrong.write_bytes(movie.read_bytes() + b"changed")
        field("videoInput").set_input_files(wrong)
        p.wait_for_function(
            "()=>document.querySelector('#msg').innerText.includes('不匹配')"
        )
        assert not errors and not calls, (errors, calls)
        log(
            "PASS local optical target, video playback, ROI, candidate review, clock, CSV and wrong-file rejection"
        )
        log(
            "PASS 320–1360 px mobile and desktop, zero external HTTP requests and console or page errors"
        )
    except Exception:
        shot(p, "failure")
        log("FAIL", errors, calls, body()[-400:])
        raise
    finally:
        p.close()


if __name__ == "__main__":
    with socket.socket() as sk:
        sk.bind(("127.0.0.1", 0))
        port = sk.getsockname()[1]
    service = subprocess.Popen(
        ["node", "tools/serve.mjs"],
        cwd=ROOT,
        env={**os.environ, "PORT": str(port), "HOST": "127.0.0.1"},
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert "ready" in service.stdout.readline()
        with sync_playwright() as w, tempfile.TemporaryDirectory() as d:
            browser = w.chromium.launch(
                headless=True,
                executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
            )
            log("Chromium", browser.version)
            local = browser.new_context(offline=True, locale="zh-CN")
            tab = local.new_page()
            tab.set_content(
                (ROOT / "dist/AirLink-O4.html").read_text(), wait_until="load"
            )
            tab.locator(".o4").wait_for()
            assert "28.19" in tab.locator("body").inner_text()
            tab.get_by_role("button", name="干扰检验", exact=True).click()
            assert "高能量" in tab.locator("body").inner_text()
            local.close()
            log(
                "PASS standalone O4 markup via offline in-memory load, default page and RF tab"
            )
            test(browser, f"http://127.0.0.1:{port}/", Path(d))
            browser.close()
    finally:
        service.terminate()
        service.wait(timeout=10)
