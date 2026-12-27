"""Build an editable, self-contained Chinese guide and a print-matched PDF.

Run after npm run build. Only trusted repository JSON and one fresh local CLI
simulation are used here. No web page, network data or external font is fetched.
"""

from __future__ import annotations

import base64
import csv
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import unicodedata
from html import escape
from pathlib import Path

from playwright.sync_api import sync_playwright
from pypdf import PdfReader, PdfWriter

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs"
OUT = ROOT / "results"
blue, ink, fire, teal, violet, sub, rule = (
    "#1e5cdd",
    "#122f49",
    "#c75c09",
    "#027e74",
    "#7854cd",
    "#4d657f",
    "#dce6ef",
)


def load(key, folder=OUT):
    return json.loads((folder / (key + ".json")).read_text("utf-8"))


site = load("bjtu", ROOT / "src")
refs = load("references", ROOT / "src")
refinement = load("refinement")
rv = load("refined-video")
abl = load("ablation")
pairs = load("pairs")
movies = load("video")
q0 = load("snapshot30")
base = q0["point"]
mc = load("mc")
attr = pairs["base"]["attribution"]
policies = {"low": "固定 2.4 GHz", "high": "固定 5.8 GHz", "auto": "双频自适应"}
dashboard = base64.b64encode((DOC / "assets/dashboard.png").read_bytes()).decode()
with tempfile.TemporaryDirectory() as temp:
    subprocess.run(
        [
            "node",
            ROOT / "dist/airlink.mjs",
            ROOT / "examples/scene0.json",
            temp,
            "0",
            "30",
        ],
        cwd=ROOT,
        check=True,
        capture_output=True,
    )
    wave = load("ofdm", Path(temp))
    with open(Path(temp) / "auto.csv", encoding="utf-8-sig") as handle:
        slots = list(csv.DictReader(handle))
assert len(slots) == 6150
assert abs(float(slots[1500]["sinr_db"]) - base["sinr"]) < 1e-7
assert (
    abs(
        sum(float(s["dt_s"]) * float(s["outage_fraction"]) for s in slots)
        - attr["weakS"]
        - attr["interferenceS"]
    )
    < 1e-7
)

CSS = """
@page {size:A4;margin:0}
*{box-sizing:border-box}
:root{--ink:#122f49;--blue:#1e5cdd;--teal:#027e74;--sub:#4d657f;--rule:#dce6ef}
html,body{margin:0;padding:0}
body{font-family:Arial,"Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);background:#e9eef7;font-size:14.2px;line-height:1.7;font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.paper{margin:24px auto;width:210mm;height:296.65mm;position:relative;padding:12.8mm 16.5mm 12mm;background:white;box-shadow:0 8px 24px #122f4916;break-after:page}
.paper:last-child{break-after:auto}
header,footer,.rail{display:flex;align-items:center;justify-content:space-between;gap:16px}
header{padding-bottom:12px;border-bottom:1px solid var(--rule);font-size:12px;color:var(--sub)}
.brand{font-weight:800;font-size:17px;display:flex;align-items:center;gap:8px;color:var(--ink)}
.brand span{color:var(--blue);letter-spacing:-.4px}
.brand svg{width:26px;height:26px}
.running{font-weight:600;letter-spacing:1px;font-size:11.7px}
footer{font-size:11.8px;color:#536c83;position:absolute;bottom:11.5mm;left:16.5mm;right:16.5mm;padding-top:10px;border-top:1px solid var(--rule)}
footer b{font-size:13px;letter-spacing:1px;color:var(--ink)}
footer a{color:#536c83}
.overline{font-weight:700;letter-spacing:2px;color:var(--blue);font-size:12.5px;margin-top:22px}
h1,h2,h3,p,figure,pre{margin:0}h1{font-size:29.5px;font-weight:800;line-height:1.36;margin:7px 0 12px;letter-spacing:-.65px}h2{font-size:18.3px;line-height:1.4;margin:23px 0 8px;font-weight:750;letter-spacing:-.12px}h3{margin:4px 0 6px;font-size:15.2px;font-weight:750;color:var(--blue)}
article{display:flow-root} .lead{font-size:15.6px;color:#3d576e;line-height:1.66;margin-bottom:19px}
p{margin:8px 0}strong{font-weight:750}a{text-decoration:none;color:#1457c7}
a:hover{text-decoration:underline}
small,.footnote,figcaption,.fine{font-size:12.4px;color:var(--sub);line-height:1.6}
.fine{margin-top:11px;font-size:13px}
pre{font-size:12.3px;color:#e0edff;line-height:1.9;white-space:pre-wrap;padding:13px 17px;background:#142f49;border-radius:6px}
code,pre{font-family:"DejaVu Sans Mono",Consolas,"Noto Sans CJK SC",monospace}
code{font-size:.88em;background:#f3f6fa;border-radius:3px;padding:2px 4px;color:#23497a}
table{border-collapse:collapse;width:100%;font-size:13.4px;line-height:1.48}
th,td{padding:8px 10px;border-bottom:1px solid #dee7f0;vertical-align:middle;text-align:right}
th{background:#eff4fa;color:#335474;font-weight:650;font-size:12.5px;white-space:nowrap}
td:first-child,th:first-child,.left td,.left th{text-align:left}
td:first-child{font-weight:600}
td:not(:first-child),th:not(:first-child){white-space:nowrap}
.left td{white-space:normal}
.sml td,.sml th{padding:6px 9px;font-size:12.9px}
.tight td,.tight th{padding:5.1px 8px;font-size:12.5px}
.aligned td:first-child{width:24%;white-space:nowrap}
.model td:first-child{width:42%}.model td:nth-child(2){width:25%}
.figure{display:block;margin:13px 0 10px}figure svg{display:block;width:100%;height:auto;overflow:visible}figcaption{margin-top:6px}
.note{padding:12px 16px 13px;margin:18px 0 0;background:#edf4ff;border-left:3px solid var(--blue);font-size:13.8px;line-height:1.7}
.note strong{display:block;color:var(--blue);font-size:14px;margin-bottom:3px}
.note.green{border-color:var(--teal);background:#eaf7f4}.green strong{color:var(--teal)}
.note.warm{border-color:#d87823;background:#fff6e9}.warm strong{color:#9b4904}
.formula{padding:12px 15px;background:#f3f7fa;color:#173f61;line-height:1.65;font-size:15.2px;margin:11px 0;font-weight:500}
.formula sub,.formula sup{font-size:.76em;line-height:0}
.kpis{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:15px;margin:20px 0 18px}
.kpis div{padding:10px 0 9px;border-top:2.5px solid currentColor;border-bottom:1px solid #dce6ef;line-height:1.4}
.kpis span{font-size:12.6px;font-weight:600}.kpis b{display:block;margin-top:4px;font-size:26px;font-weight:750;letter-spacing:-.65px}
.kpis i{font-size:13.5px;font-style:normal;letter-spacing:0;font-weight:500;padding-left:4px}
.grid,.toc{display:grid;grid-template-columns:1fr 1fr;gap:16px 25px}
.grid p{font-size:13.6px;margin-top:5px}.toc{gap:0 25px}
.toc a{display:flex;gap:14px;align-items:center;font-size:13.6px;font-weight:550;color:var(--ink);border-bottom:1px solid #dce6ef;padding:8px 0}
.toc b{color:var(--blue);font-weight:750}
.step{display:flex;gap:14px;align-items:baseline;margin-top:15px}.step div:first-child{color:var(--blue);font-size:16px;font-weight:700;width:24px;flex-shrink:0}.step p{margin:1px 0}
.cover{background:linear-gradient(165deg,#102842 0%,#13355a 38%,#e6efff 38.1%,#f4f8ff 67%,#fff 97%)}
.cover header,.cover .brand,.cover .brand span{color:white;border-color:#ffffff38}.cover .running{color:#c5d7ed}
.cover .overline{margin-top:32px;font-size:14px;letter-spacing:2px;color:#a4daca}
.cover h1{color:white;font-size:39px;letter-spacing:-.4px;margin:12px 0 10px}.cover .deck{color:#d6eaff;font-size:17px;line-height:1.6;margin-bottom:27px}
.hero{width:100%;display:block;border-radius:9px;border:1px solid #dbe6f4;box-shadow:0 11px 27px #112c481c}
.cover .covernote{margin-top:24px;font-size:14px;line-height:1.75;color:#405772}
.cover .covernote b{display:block;color:var(--ink);font-size:18px;margin-bottom:5px}
.legend{font-size:12.5px;color:var(--sub);display:flex;gap:22px;align-items:center;margin-top:10px}
.legend span{display:flex;align-items:center;gap:6px}.legend span:before{content:"";border-top:3px solid var(--c);width:17px;display:inline-block}
.pill{font-size:12.4px;color:#1958c9}

.coverlinks{display:flex;gap:22px;margin:24px 0 17px}.coverlinks a{flex:1;font-size:14px;font-weight:600;padding:8px 0;border-top:2px solid currentColor}
.navtoc{font-weight:550;color:#34587f;font-size:13px}
header{padding-bottom:10px}.overline{margin-top:19px}h1{margin:6px 0 10px}
#p1 h1{margin-bottom:12px}
.lead{margin-bottom:14px}
h2{margin:17px 0 7px}
.note{margin-top:14px}
.sml td,.sml th{padding:5px 9px}
.tight td,.tight th{padding:4.5px 8px}
#p2 .step,#p16 .step,#p17 .step{margin-top:10px}
#p2 .toc a{padding:5.5px 0}
#p2 .lead,#p16 .lead,#p17 .lead{margin-bottom:8px}
#p2 .step p,#p17 .step p{line-height:1.58;font-size:14px}
#p10,#p17,#p18{font-size:13.9px;line-height:1.59}
#p10 .fine,#p17 .fine,#p18 .fine{margin-top:8px;font-size:12.35px;line-height:1.5}
#p10 .note,#p17 .note,#p18 .note{margin-top:12px;padding:10px 14px;line-height:1.57}
#p10 .lead,#p17 .lead,#p18 .lead{margin-bottom:10px}
#p10 h2,#p17 h2,#p18 h2{margin:15px 0 6px}
#p10 .figure{margin:9px 0 7px}
#p11 .sml td,#p11 .sml th{padding:4.6px 9px}
#p11 .note{line-height:1.55;padding:11px 14px}
#p3 .kpis,#p7 .kpis{margin:14px 0}
#p13 .figure{margin-top:9px}
#p9 .note{line-height:1.55;padding:10px 14px}
#p9 .fine{margin-top:7px}
#p9 .lead{margin-bottom:12px}
#p9 .figure{margin:9px 0 8px}
#p18 pre, #p17 pre{line-height:1.72;padding:11px 14px}
#p4 h2, #p5 h2,#p12 h2,#p14 h2,#p16 h2{margin-top:22px}
#p4 .lead,#p5 .lead,#p12 .lead,#p14 .lead,#p16 .lead{margin-bottom:18px}
@media print{body{background:#fff}.paper{margin:0;box-shadow:none}}
@media screen and (max-width:820px){.paper{margin:9px auto;min-height:296.65mm;height:auto;padding-bottom:27mm}}
"""


def link(url, text):
    return f'<a href="{escape(url, quote=True)}">{escape(text)}</a>'


def ref(n, text):
    return link(refs[n]["url"], text)


def tab(headers, rows, cls=""):
    body = "".join(
        "<tr>" + "".join(f"<td>{v}</td>" for v in row) + "</tr>" for row in rows
    )
    return (
        f'<table class="{cls}"><thead><tr>'
        + "".join("<th>" + t + "</th>" for t in headers)
        + "</tr></thead><tbody>"
        + body
        + "</tbody></table>"
    )


def callout(head, copy, tone=""):
    return f'<aside class="note {tone}"><strong>{head}</strong>{copy}</aside>'


def formula(text):
    return f'<div class="formula">{text}</div>'


def kpis(*xs):
    return (
        '<div class="kpis">'
        + "".join(
            f'<div style="color:{c}"><span>{label}</span><b>{value}<i>{unit}</i></b></div>'
            for label, value, unit, c in xs
        )
        + "</div>"
    )


def step(n, title, copy):
    return f'<div class="step"><div>{n:02d}</div><div><strong>{title}</strong><p>{copy}</p></div></div>'


def svg(height, content, caption=""):
    return (
        f'<figure class="figure"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 666 {height}">{content}</svg>'
        + (f"<figcaption>{caption}</figcaption>" if caption else "")
        + "</figure>"
    )


def txt(x, y, label, c=sub, size=12.5, anchor="start", weight=400):
    return f'<text x="{x}" y="{y}" fill="{c}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{escape(str(label))}</text>'


def line(x1, y1, x2, y2, c=rule, width=1, dash=""):
    return f'<path d="M{x1} {y1}L{x2} {y2}" stroke="{c}" stroke-width="{width}" fill="none" stroke-dasharray="{dash or "none"}"/>'


def rect(x, y, w, h, c, rx=0):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{c}" rx="{rx}"/>'


def dot(x, y, c=blue, r=3):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{c}"/>'


def legend(*entries):
    return (
        '<div class="legend">'
        + "".join(f'<span style="--c:{c}">{label}</span>' for c, label in entries)
        + "</div>"
    )


def graph(series, xticks, yticks, xlabel, caption="", height=185, points=False):
    x0 = 43
    x1 = 632
    y0 = 17
    y1 = height - 34

    def xpos(value):
        return x0 + (value - xticks[0]) / (xticks[-1] - xticks[0]) * (x1 - x0)

    def ypos(value):
        return y1 - (value - yticks[0]) / (yticks[-1] - yticks[0]) * (y1 - y0)

    pic = ""
    for y in yticks:
        pic += line(x0, ypos(y), x1, ypos(y), "#9fb0c7" if y == 0 else rule) + txt(
            x0 - 9, ypos(y) + 4, f"{y:g}", anchor="end"
        )
    for t in xticks:
        pic += txt(xpos(t), y1 + 20, f"{t:g}", anchor="middle")
    for c, pairs_ in series:
        assert all(yticks[0] <= v <= yticks[-1] for _, v in pairs_), (
            min(v for _, v in pairs_),
            max(v for _, v in pairs_),
        )
        xy = " ".join(f"{xpos(u):.2f},{ypos(v):.2f}" for u, v in pairs_)
        pic += f'<polyline points="{xy}" stroke="{c}" stroke-width="{2.3 if points else 1.55}" fill="none" stroke-linejoin="round"/>'
        if points:
            pic += "".join(dot(xpos(x), ypos(y), c, 3.2) for x, y in pairs_)
    return svg(height, pic, (xlabel + "　" + caption).strip())


def pct(v, digits=2):
    return f"{100 * v:.{digits}f}%"


sections = []


def section(label, part, title, lead, content):
    sections.append((label, part, title, lead, content))


# 01 / 02. Dashboard and navigation.
section(
    "扉页",
    "图解手册",
    "无人机图传与信道干扰建模",
    "",
    f"""
<div class="overline">2.4 GHz　/　5.8 GHz　　 点对点空地链路</div>
<h1>无人机图传与信道干扰建模</h1>
<div class="deck">从接收功率到视频帧，沿一条航迹追踪信号、干扰与噪声。</div>
<img class="hero" src="data:image/png;base64,{dashboard}" alt="空链仿真工作台，滨江园区第 30 秒"/>
<div class="covernote"><b>空链 AirLink　工程手册与验证报告</b>
上图为合成的滨江园区。默认下行以地面站为接收端，蓝色虚线表示航迹，绿色线段连接收发两端。移动时间指针可同时查看几何、功率预算、共存源与传输记录。</div>
<div class="coverlinks"><a href="#p3" style="color:#1e5cdd">S　目标信号　　03</a><a href="#p5" style="color:#c75c09">I　共存干扰　　05</a><a href="#p8" style="color:#7854cd">N　接收噪声　　08</a></div>
<a href="#p2" class="navtoc">完整目录与操作指南　→</a>
""",
)
section(
    "使用路线",
    "快速开始",
    "先复现一条航迹，再改变一个条件",
    "建议从同一个种子开始。每次只动一个条件，保存带配置的结果。用下列四个操作区分弱信号、干扰、调度滞后和视频参考链中断。",
    step(
        1,
        "仿真工作台　定位接收端",
        "打开滨江园区，保留下行和双频自适应。默认停在 30 s。点击“查看链路预算”，再切到上行，观察接收端位置和共存设备距离的变化。",
    )
    + step(
        2,
        "信道剖析　检查频率选择性",
        "切回下行。查看地形剖面、超额时延、复频响和 OFDM 检验。拖动时间条，找到整带平均值掩盖了某些子带深衰落的时刻。",
    )
    + step(
        3,
        "实验对比　控制变量",
        "先看干扰归因，再依次载入“同步占用”和“交替占用”。用撤销返回默认场景，将传播采样细分 32 倍，再把所得速率序列送入逐帧图传。",
    )
    + step(
        4,
        "数据校准　替换假设",
        "先导入航迹，再导入目标功率、复抽头或静默背景。核对方向、中心频率和带宽。刷新前导出完整场景 JSON，逐帧输入和实验表格另外保存。",
    )
    + '<h2>按问题查阅</h2><nav class="toc">TOC_LINKS</nav>'
    + callout(
        "无需联网即可运行",
        "双击单文件工作台。如果本机浏览器限制本地脚本，解压工程并在目录中运行 <code>node tools/serve.mjs</code>，然后打开 <code>http://127.0.0.1:3000/</code>。站外文献需要联网。",
        "green",
    ),
)

# 03. The printed numbers are read from a checked-in budget snapshot.
bb = q0["budget"]
geo = q0["geometry"]
den = 10 * math.log10(10 ** (base["interference"] / 10) + 10 ** (base["noise"] / 10))
section(
    "接收端与功率预算",
    "第一性原理",
    "17.22 dB 是怎样算出来的",
    f"滨江园区第 30 秒。机载发射机在距地面站 {geo['range']:.3f} m 的位置，地面站正在接收 5789.5 MHz、20 MHz 带宽的下行信号。以下功率统一折算到同一个接收机输入端。",
    kpis(
        ("目标信号 S", f"{base['signal']:.2f}", "dBm", blue),
        ("带内干扰 I", f"{base['interference']:.2f}", "dBm", fire),
        ("接收噪声 N", f"{base['noise']:.2f}", "dBm", violet),
    )
    + "<h2>先算目标功率</h2>"
    + tab(
        ["预算项", "物理含义", "计入 S 的数值"],
        [
            ["发射 EIRP", "已含发射天线的峰值增益", f"{bb['eirp']:.2f} dBm"],
            ["接收峰值增益", "地面站天线", f"+{bb['rxGain']:.2f} dBi"],
            ["自由空间损耗", "球面扩散与接收孔径", f"-{bb['fspl']:.4f} dB"],
            ["阴影修正", "该位置的损耗低于局部均值", f"{-bb['shadow']:+.4f} dB"],
            [
                "机身方向与极化",
                "姿态改变有效方向图及极化投影",
                f"{-bb['airPattern'] - bb['polarLoss']:+.4f} dB",
            ],
            ["其他损耗", "含未单列的系统损耗", f"{-bb['misc']:+.4f} dB"],
            [
                "相干多径修正",
                "各径复数相加，分支选择后整带积分",
                f"{bb['fading']:+.4f} dB",
            ],
            [
                "合计 S",
                "此处无遮挡，绕射和树带附加损耗均为零",
                f"<b>{base['signal']:.4f} dBm</b>",
            ],
        ],
        "sml",
    )
    + "<h2>将干扰和噪声转换成毫瓦再相加</h2>"
    + formula(
        "p(x) = 10<sup>x/10</sup>　　D(p) = 10 log<sub>10</sub> p　　SINR = S / (I + N)<br>"
        + f"D[p({base['interference']:.4f}) + p({base['noise']:.4f})] = {den:.4f} dBm<br><b>SINR = {base['signal']:.4f} - ({den:.4f}) = {base['sinr']:.4f} dB</b>"
    )
    + f"<p>这里 I 比 N 低 {abs(base['inr']):.2f} dB，二者几乎等强。以 5 dB 作为分析门限，这个时隙的宽带裕量为 {base['sinr'] - 5:.2f} dB。接下来还要检查时隙内部是否有更短的突发。</p>"
    + callout(
        "消除干扰能改善多少",
        f"在保持 S 和 N 不变时，无外部干扰的上限为 SNR = {base['snr']:.2f} dB。此时最多改善 {base['snr'] - base['sinr']:.2f} dB。对任意时刻，该改善量都是 10 log₁₀(1 + I/N)，其中 I 和 N 取线性功率。",
        "green",
    )
    + '<p class="fine">复核文件　<code>results/snapshot30.json</code>　　量纲约定　功率用 dBm，功率比用 dB，线性加法用 mW。</p>',
)


# 04. A section view purposely exaggerates height.
def profile():
    pic = (
        rect(0, 0, 666, 191, "#f1f6fb", 8)
        + rect(0, 164, 666, 27, "#d6ebe6")
        + line(0, 164, 666, 164, "#88bcae", 1.5)
    )
    pic += rect(249, 120, 32, 44, "#a7bed7") + rect(246, 118, 38, 4, "#6987a6")
    pic += (
        line(49, 164, 49, 150, ink, 3)
        + dot(49, 150, teal, 5.5)
        + dot(605, 25, blue, 5.5)
    )
    pic += (
        line(49, 150, 605, 25, blue, 2.6)
        + line(49, 150, 72, 164, teal, 1.7, "5 4")
        + line(72, 164, 605, 25, teal, 1.7, "6 4")
    )
    pic += line(605, 25, 605, 164, "#9db1c7", 1, "3 4") + line(
        253, 104, 253, 117, fire, 2.3
    )
    pic += txt(21, 131, "地面接收站", teal, 13, "start", 650) + txt(
        605, 15, "机端发射", blue, 13, "middle", 650
    )
    pic += (
        txt(617, 96, "74 m", sub, 12.4)
        + txt(264, 147, "屋顶", ink, 11.8, "middle")
        + txt(268, 183, "24 m", sub, 12.5, "middle")
    )
    pic += line(253, 104, 216, 72, fire, 1) + txt(
        109, 62, "屋顶净空 5.90 m", fire, 13.2, "start", 600
    )
    pic += txt(339, 65, "直达径", blue, 13, "middle", 650) + txt(
        428, 118, "地面反射径", teal, 13, "middle", 650
    )
    pic += line(410, 103, 410, 78, teal, 1.2) + txt(
        489, 182, "水平距离 454.59 m", ink, 12.5, "middle"
    )
    return svg(
        191,
        pic,
        "图 1　该时刻的几何示意。为便于区分反射径，图中放大了高度、地站天线和屋顶宽度，不能按图量距。",
    )


section(
    "几何、相位与多径",
    "目标信号 S",
    "先相加复电场，再对带宽求和",
    "天线接收的电压来自多条路径。同一波形沿直达径和反射径到达时，相位可以相长或相消。把每径功率直接相加会抹掉水面和近地环境常见的深衰落。",
    profile()
    + "<h2>从距离到复数信道</h2>"
    + formula(
        "λ = c / f　　 L<sub>0</sub> = 20 log<sub>10</sub>(4πd / λ)　　 r<sub>1</sub> = √[λ d u (1 - u)]<br>H<sub>k</sub> = ∑<sub>ℓ</sub> a<sub>ℓ</sub> exp(-j 2π Δf<sub>k</sub> τ<sub>ℓ</sub>)　　 S = (P<sub>0</sub> / M) ∑<sub>k</sub> |H<sub>k</sub>|²"
    )
    + "<p>球面功率通量与接收有效孔径给出自由空间损耗 L<sub>0</sub>。u 是障碍物沿链路的相对位置。第一菲涅耳半径 r<sub>1</sub> 描述直达线周围的敏感区域。按主刃绕射近似估算屋顶附加损耗，树带按穿过长度单独处理。</p>"
    + f"<p>P<sub>0</sub> 为多径修正前整带功率，M 为子带数。复系数 a<sub>ℓ</sub> 含载频相位，τ<sub>ℓ</sub> 为超额时延。此例反射晚到 {q0['paths'][1]['delayNs']:.3f} ns，整组路径的 RMS 时延扩展为 {bb['rmsNs']:.2f} ns，直达多普勒为 {bb['doppler']:.1f} Hz。</p>"
    + "<h2>模型如何取舍</h2>"
    + tab(
        ["任务", "推荐模式", "需要注意"],
        [
            ["核对单位与趋势", "自由空间", "关掉天线修正后与 Friis 对比"],
            ["判断几何遮挡与反射", "几何双径", "仅一个主刃与一次镜面反射"],
            [
                "模拟姿态和频率选择性",
                "几何 + 随机多径",
                "相关阴影、12 个扩散抽头、选择分集",
            ],
            ["有本地损耗样本", "数据拟合", "检查留出误差，避免再叠加几何损耗"],
            ["城市快速估算", "城市射线统计", "依赖遮挡标签，只对可达样本拟合"],
        ],
        "left tight",
    )
    + f'<p class="fine">依据　{ref(3, "ITU-R P.525")}　{ref(4, "P.526")}　{ref(5, "P.2040")}　{ref(6, "P.527")}　{ref(14, "Tse 与 Viswanath，第 2 章")}　　详式见 <code>docs/model.md</code>。</p>',
)


# 05. Compare the receive passband with two simultaneously relevant networks.
def overlap():
    xx = lambda f: 115 + (f - 5770) * 6.86
    pic = ""
    for y, title, left, right, col, lab in [
        (16, "图传接收窗", 5779.5, 5799.5, blue, "5789.5 / 20"),
        (56, "展厅 Wi-Fi", 5775, 5795, fire, "5785 / 20"),
        (96, "路侧接入点", 5805, 5845, teal, "5825 / 40"),
    ]:
        pic += (
            txt(0, y + 18, title, ink, 13.4, "start", 600)
            + rect(115, y, 6.86 * 80, 26, "#eff4fa", 3)
            + rect(xx(left), y, xx(right) - xx(left), 26, col, 3)
        )
        pic += txt((xx(left) + xx(right)) / 2, y + 18, lab, "white", 13, "middle", 600)
    for x in [5779.5, 5799.5]:
        pic += line(xx(x), 12, xx(x), 131, blue, 1.1, "3 3")
    for x in range(5770, 5850, 10):
        pic += txt(xx(x), 149, x, sub, 12, "middle")
    pic += txt(664, 149, "MHz", sub, 12, "end")
    return svg(
        157,
        pic,
        "图 2　方块表示主带，标注为中心频率 / 带宽，单位 MHz。主带之外的泄漏与接收选择性在数值计算中另计。",
    )


halls = q0["sources"][2:]
section(
    "带内与邻频干扰",
    "共存源 I",
    "哪一个接收机听到了干扰",
    "下行图传时，地面站接收。只看热点到无人机的距离可能得出相反的判断。上行时机端接收，路径、方向图、噪声系数和干扰预算都要重算。",
    overlap()
    + "<h2>一台设备的功率如何进入接收窗</h2>"
    + "<p>先算设备开启时到达接收机的整带功率。对发射主带、两侧泄漏和接收端邻道选择性做积分。最后把每个开启组合的功率按该组合在时隙中的持续时间加权。</p>"
    + formula(
        "I<sub>k,a</sub> = ∑<sub>j ∈ A(a)</sub> P<sub>r,j</sub> w<sub>j,k</sub>　　　 I<sub>平均</sub> = ∑<sub>a</sub> ω<sub>a</sub> ∑<sub>k</sub> I<sub>k,a</sub>"
    )
    + "<p>A(a) 是第 a 个组合里活动的设备集合，ω 是持续时间占比。w 是开启时全谱功率中落入第 k 个接收子带的比例。对彼此独立的发射波形按功率相加。</p>"
    + tab(
        ["第 30 秒", "距接收端 m", "收到 dBm", "耦合 dB", "时隙占用", "计入 I dBm"],
        [
            [
                j["name"],
                f"{j['distance']:.1f}",
                f"{j['received']:.2f}",
                f"{j['coupling']:.2f}",
                pct(j["fraction"]),
                f"{j['included']:.2f}",
            ]
            for j in halls
        ],
        "sml",
    )
    + '<p class="fine">展厅源与接收主带重叠 15.5 MHz。计入功率约为 -84.44 - 1.11 + 10 log₁₀(0.12487) = -94.59 dBm。另两台低频源在这一快照按跨段隔离处理。</p>'
    + callout(
        "优先测量接收机实际看到的背景",
        "矩形谱和邻频抑制属于可调近似。若有目标静默时的校准 PSD，应从同一接收参考面积分 I+N，替换匹配时段的仿真背景。不要再扣一次接收滤波，也不要把同一组热点再加一次。",
        "green",
    )
    + '<p class="fine">平台未逐设备模拟 Wi-Fi 退避、接收阻塞、互调和非线性。接收机过载时，线性叠加模型不再可靠。</p>',
)


# 06. A joint-occupancy counterexample.
def onoff():
    pic = ""
    for y, label, on, c in [
        (8, "同步 A", 0, blue),
        (35, "同步 B", 0, teal),
        (76, "交替 A", 0, blue),
        (103, "交替 B", 1, teal),
    ]:
        pic += txt(10, y + 15, label, ink, 13.2, "start", 600) + rect(
            89, y, 552, 21, "#eef3f8", 3
        )
        for j in range(4):
            pic += rect(89 + (2 * j + on) * 69, y, 69, 21, c, 2)
    for j in range(9):
        pic += line(89 + 69 * j, 7, 89 + 69 * j, 126, "#cedbe5", 0.8, "2 4")
        pic += txt(89 + 69 * j, 144, j * 50, sub, 12, "middle")
    return svg(
        150,
        pic,
        "图 3　共用时间轴，横轴为 ms。深色表示设备正在发送。每台设备每 100 ms 开启 50 ms，交替组没有共同静默窗。",
    )


case_names = {
    "sync": "两源同步",
    "alternate": "两源交替",
    "short": "短突发 2 ms",
    "long": "长突发 200 ms",
}


def case_row(key):
    s = pairs[key]["summary"]
    v = movies[key]["D175G30"]["low"]
    return [
        case_names[key],
        f"{s['avgI']:.3f}",
        pct(s["outage"]),
        f"{s['meanRate']:.2f}",
        f"{s['longest']:.3f}",
        pct(s["lost"]),
        pct(v["onTime"] / v["observed"]),
    ]


section(
    "同步占用与长突发",
    "受控实验",
    "平均干扰相同，中断时间能差一倍",
    "将载频、路径、带宽、接收机和负载固定。无人机悬停 35 s，固定 2.4 GHz，调度周期 5 ms。先只改变两个共存源的相对起始时间，再换成单源调整平均发送时长。",
    onoff()
    + "<h2>四个场景的实际运行结果</h2>"
    + tab(
        [
            "场景",
            "平均 I dBm",
            "射频中断",
            "服务 Mbps",
            "最长不足 s",
            "比特过期",
            "帧按时到达",
        ],
        [case_row(k) for k in case_names],
        "tight",
    )
    + '<p class="fine">服务为平均可用服务率。最长不足指连续低于 9 Mbps 业务需求的时长。最后一列按到达截止时间统计，尚未扣除参考帧缺失。表中前两行和后两行分别构成一组对照。</p>'
    + "<h2>为什么会出现两个看似矛盾的结果</h2>"
    + "<p><strong>同步与交替。</strong> 两源单独开启时均足以让此例跌破 5 dB。同步时共同开启的一半时间都中断，另一半空闲。交替时任一时刻都有一个源开启。两种时序的线性平均 I 一致，门限越界的时间分别是 50% 和 100%。</p>"
    + "<p><strong>短突发与长突发。</strong> 单源的期望占用都为 32%，按相同比例改变开启和静默时长。两条有限轨迹的平均 I 仅差约 0.06 dB。长突发的平均服务率更高，但最长服务不足达 745 ms，超过 175 ms 时限，比特过期达到 5.22%。</p>"
    + callout(
        "建议保留时间戳",
        "同一时钟下的每台设备占用区间，比一列平均 RSSI 更能解释连续卡顿。若不知道共存时间关系，至少比较同步、独立和互斥三类假设。",
        "green",
    )
    + '<p class="fine">输入文件　<code>examples/sync.json</code>、<code>alternate.json</code>、<code>short.json</code>、<code>long.json</code>。</p>',
)


# 07. Fixed-policy counterfactuals.
def outage_plot():
    def total(start, end):
        return sum(
            float(s["dt_s"]) * float(s["outage_fraction"])
            for s in slots
            if start <= float(s["time_s"]) < end
        )

    blocks = [total(i, i + 5) for i in range(0, 120, 5)] + [total(120, 123)]
    assert abs(sum(blocks) - attr["weakS"] - attr["interferenceS"]) < 1e-6
    pic = ""
    dx = 598 / 123
    top = math.ceil(max(blocks))
    scale = 92 / top
    for j in range(top + 1):
        pic += line(38, 103 - scale * j, 636, 103 - scale * j) + txt(
            25, 107 - scale * j, str(j), anchor="end"
        )
    for j, n in enumerate(blocks):
        if n > 0:
            pic += rect(
                38 + dx * 5 * j + 1,
                103 - scale * n,
                dx * min(5, 123 - j * 5) - 2,
                scale * n,
                fire if j in (8, 9) else blue,
                1,
            )
    for x in range(0, 121, 20):
        pic += txt(38 + dx * x, 123, x, anchor="middle")
    high = total(40, 50)
    pic += txt(336, 20, f"40 至 50 s 合计中断 {high:.3f} s", fire, 13.7, "start", 650)
    pic += line(327, 17, 293, 31, fire, 1.4)
    return svg(
        132,
        pic,
        "图 4　横轴为飞行时间（s），纵轴为每个 5 s 窗内的门限中断秒数，末窗为 3 s。取自主程序逐时隙输出。",
    )


tot = attr["weakS"] + attr["interferenceS"]
section(
    "中断归因与策略比较",
    "默认航程",
    "9.75 秒中断，有多少由干扰造成",
    "把自适应已经选择的频段逐时隙固定。对每个共同占用的子时段，先判断 S/N 是否低于 5 dB，再加入外部源。该实验只解释门限中断，视频后果另算。",
    kpis(
        ("射频中断总计", f"{tot:.3f}", "s", ink),
        ("仅噪声下仍中断", f"{attr['weakS']:.3f}", "s", violet),
        ("外部干扰新增", f"{attr['interferenceS']:.3f}", "s", fire),
    )
    + outage_plot()
    + "<h2>保留原切频记录，按源分摊新增中断</h2>"
    + tab(
        ["共存源", "有效活动 s", "共同分摊 s", "单源致中断 s", "单独移除可恢复 s"],
        [
            [
                s["name"],
                *[f"{s[k]:.4f}" for k in ("exposureS", "shareS", "soloS", "recoverS")],
            ]
            for s in attr["components"]
        ],
        "sml",
    )
    + f"<p>在此例中，干扰新增中断占总中断的 <strong>{pct(attr['interferenceS'] / tot)}</strong>。共同分摊按加入顺序的边际贡献取平均，即 Shapley 值。分摊列可以相加，单源致中断与移除可恢复两列可能重叠。超过 8 个同时活动的源时采用排列抽样。</p>"
    + "<h2>允许重新选频，策略结果随之改变</h2>"
    + tab(
        ["基准 20 ms", "P05 SINR dB", "中断占比", "服务 Mbps", "比特过期", "切换次数"],
        [
            [
                name,
                f"{v['p05']:.2f}",
                pct(v["outage"]),
                f"{v['meanRate']:.2f}",
                pct(v["lost"]),
                v["switched"],
            ]
            for k, name in policies.items()
            for v in [abl["scene0"][k]]
        ],
        "sml",
    )
    + f"<p>原轨迹仅噪声下的中断占比为 {pct(attr['weakS'] / 123, 4)}。关掉所有合成共存源后重新运行切频器，得到 {pct(abl['noI']['auto']['outage'], 4)}。两种结果分别回答“原选择还能恢复多少”和“策略能否找到更好的选择”。</p>"
    + '<p class="fine">复核　<code>results/pairs.json</code>、<code>results/ablation.json</code>。自动策略只能使用先前观测，不能预知未来的突发。</p>',
)

# 08. Receiver noise and radio ceilings.
section(
    "热噪声与设备边界",
    "接收机 N",
    "噪声无法消除，噪声功率可以改变",
    "先确定接收机的等效噪声带宽和噪声系数，再判断干扰是否占主导。如果使用未经校准的室外背景代替热噪声，容易重复计算外部干扰。",
    formula(
        "N<sub>mW</sub> = 1000 k<sub>B</sub> B [T<sub>a</sub> + (F - 1) T<sub>0</sub>]　　 F = 10<sup>NF/10</sup>　　 T<sub>0</sub> = 290 K"
    )
    + "<p>k<sub>B</sub> 为玻尔兹曼常数，B 取 Hz，T<sub>a</sub> 是天线等效噪声温度。290 K 的热噪声密度约为 -173.98 dBm/Hz。在 20 MHz 内积分约为 -100.96 dBm，加 6.5 dB 接收噪声系数后为 -94.46 dBm。</p>"
    + "<h2>带宽减半，热噪声下降约 3 dB</h2>"
    + tab(
        ["合成带宽", "高频 N dBm", "射频中断", "服务 Mbps", "比特过期"],
        [
            [
                f"{b} MHz",
                f"{10 * math.log10(1000 * 1.380649e-23 * 290 * 1e6 * b) + 6.5:.2f}",
                pct(s["outage"]),
                f"{s['meanRate']:.2f}",
                pct(s["lost"]),
            ]
            for k, b in [("bw10", 10), ("scene0", 20), ("bw40", 40)]
            for s in [abl[k]["auto"]]
        ],
        "sml",
    )
    + "<p>第一项计算固定高频接收机的噪声。其余三项是两频同时调整带宽并重新选频后的全航程结果。带宽缩小还改变频谱耦合和服务上限，门限中断更少时，视频仍可能更容易过期。</p>"
    + "<h2>如何使用 DJI 公开规格</h2>"
    + f"<p>{ref(0, 'Mini 4 Pro')} 与 {ref(1, 'Air 3S')} 的规格列出 2400 至 2483.5、5170 至 5250 和 5725 至 5850 MHz。这里只研究第一和第三段。公开 EIRP 是分地区的上界，模板取低 1 dB 的假设值。</p>"
    + tab(
        ["规格口径", "2.4 GHz 上界", "5.8 GHz 上界", "模板假设 dBm"],
        [
            ["SRRC", "&lt; 20 dBm", "&lt; 30 dBm", "19 / 29"],
            ["CE", "&lt; 20 dBm", "&lt; 14 dBm", "19 / 13"],
            ["FCC", "&lt; 33 dBm", "&lt; 33 dBm", "32 / 32"],
        ],
        "sml",
    )
    + "<p>默认园区自定义机端功率为 19 / 25 dBm。等发射 EIRP 和接收增益时，5800 MHz 相比 2440 MHz 自由空间损耗多约 7.52 dB。实际结果还受方向图、噪声、遮挡、频宽和共存影响。</p>"
    + callout(
        "使用边界",
        f"{ref(2, '独立 O4 Air Unit')} 的工作频段和整机不同。{ref(44, '国际脚注 5.150')} 的 ISM 频带范围不等同于具体设备获准范围。模拟参数不构成发射、飞行、距离或安全建议。",
        "warm",
    )
    + f'<p class="fine">参考　{ref(13, "NIST 物理常数")}　{ref(12, "ITU-R P.372")}　{ref(47, "无人驾驶航空器飞行管理暂行条例")}　{ref(48, "民用无人驾驶航空器运行安全管理规则")}</p>',
)

# 09. Independent waveform check and BJTU references.
awgn = load("awgn")
w = wave["report"]
section(
    "有限前缀与星座校验",
    "基带诊断",
    "同一时刻，128 个载波的误差不同",
    "在 30 s 的复信道上冻结一次波形。用 16-QAM、128 个载波、8 点循环前缀和 128 个符号，先看纯信道，再只加噪声，最后加入带内干扰。三次使用相同发送数据。",
    legend((violet, "仅加入 N 时的 EVM（%）"), (fire, "加入 I 和 N 时的 EVM（%）"))
    + graph(
        [
            (color, [(t["k"], 100 * t[key]) for t in w["tones"]])
            for key, color in [("noise", violet), ("all", fire)]
        ],
        [-64, -48, -32, -16, 0, 16, 32, 48, 64],
        [0, 5, 10, 15, 20, 25],
        "图 5　横轴为子载波编号，实际范围 -64 至 63。",
        "本地 CLI 运行得到，共 65,536 bit。",
        161,
    )
    + tab(
        ["冻结信道", "纯信道", "加 N", "加 I 和 N"],
        [
            ["均方根 EVM", *[pct(w[k]["evm"], 3) for k in ["clean", "noise", "all"]]],
            ["未编码比特差错数", *[w[k]["errors"] for k in ["clean", "noise", "all"]]],
        ],
        "sml",
    )
    + f"<p>当前前缀 {w['cpNs']:.0f} ns，超过 {w['spanNs']:.2f} ns 的路径跨度。缩短前缀可检查上一符号的残余。仿真保留分数时延，使用理想信道信息和逐载波迫零均衡。深衰落会放大均衡后的噪声。</p>"
    + "<h2>用北交大公开的高斯白噪声算例核对归一化</h2>"
    + tab(
        ["调制", "Eₛ/N₀ dB", "理论 EVM", "站方 EVM", "本地 EVM", "差值 / 百分点"],
        [
            [
                "QPSK" if r["qam"] == 4 else str(r["qam"]) + "-QAM",
                r["es_n0_db"],
                *[
                    f"{r[k]:.3f}%"
                    for k in ["theory_pct", "published_pct", "airlink_pct"]
                ],
                f"{r['difference_pp']:+.4f}",
            ]
            for r in awgn["rows"]
        ],
        "sml",
    )
    + f"<p>每点独立仿真 {awgn['rows'][0]['bits']:,} bit，关闭噪声时均无比特差错。对平均能量归一的星座，理论 EVM 为 1/√(Eₛ/N₀)。与{link(awgn['source'], '站方物理层评估示例')}相比，最大绝对差为 {max(abs(r['difference_pp']) for r in awgn['rows']):.4f} 个百分点。</p>"
    + callout(
        "验证到哪一层",
        "这项核对针对星座尺度和白噪声。OFDM 实验在 FFT 后按子带加入独立复高斯 I 和 N，未解调真实共存波形。没有导频、编码、重传或厂商接收机，因此不能从这组 BER 直接得到视频丢帧率。",
    )
    + '<p class="fine">信道剖析 → OFDM 检验　　数值　<code>results/awgn.json</code> 和命令行生成的 <code>ofdm.json</code>。</p>',
)


# 10. Wireless service versus playable frames.
def flow():
    pic = ""
    for i, (title, info, col) in enumerate(
        [
            ("传播与共存", "分子带 SINR", blue),
            ("调度与丢块", "可用服务率", teal),
            ("网络队列", "每帧截止时间", fire),
            ("参考帧链", "可显示与缺口", violet),
        ]
    ):
        x = 171 * i
        pic += (
            rect(x, 3, 151, 66, "#f0f5fb", 6)
            + rect(x, 3, 151, 3, col, 1.5)
            + txt(x + 75, 31, title, col, 14.7, "middle", 650)
            + txt(x + 75, 52, info, sub, 12.4, "middle")
        )
        if i < 3:
            pic += txt(x + 161, 42, "→", sub, 17, "middle")
    return svg(74, pic)


v128 = rv[-1]["auto"]
section(
    "逐帧图传与参考链",
    "视频业务",
    "传到了，画面为什么还没恢复",
    "一帧可能按时到达，却引用了此前缺失的图像。分别统计网络超时和参考帧失效，才能判断是传输能力不足，还是恢复间隔过长。",
    flow()
    + "<h2>从无线服务率开始，不把香农容量当作视频码率</h2>"
    + "<p>平台按子带和设备活动组合计算 log₂(1 + SINR) 的加权均值。按历史质量选档，扣除块错误、协议开销、方向份额与切频停顿。恒定比特流与逐帧队列分别使用同一条服务曲线。</p>"
    + "<p>默认 9 Mbps、30 fps、每 30 帧独立恢复一次，恢复帧为普通帧的 4 倍，每帧网络时限 175 ms。3,690 帧中，末尾 5 帧的截止点超出观察期，统一排除。以下保留 20 ms 调度，时隙内传播采样 128 次。</p>"
    + tab(
        ["策略", "可评估帧", "传输超时", "缺少参考", "可显示帧", "最长无更新 s"],
        [
            [
                name,
                f"{v['observed']:,}",
                v["missed"],
                v["ref"],
                pct(v["readable"]),
                f"{v['longest']:.3f}",
            ]
            for key, name in policies.items()
            for v in [rv[-1][key]]
        ],
        "sml",
    )
    + f"<p>自适应方案有 {v128['onTime']:,} 帧按时到达，其中 {v128['ref']} 帧缺少参考，可显示 {v128['decodable']:,} 帧。模型要求预测帧依赖紧邻前一帧。实际多参考、前向纠错、抢发关键帧和解码器错误隐藏可能改变恢复过程。</p>"
    + "<h2>改变关键帧间隔和时限</h2>"
    + tab(
        ["时间上限", "关键帧间隔", "传输超时", "缺少参考", "可显示帧", "最长无更新 s"],
        [
            [
                f"{d} ms",
                f"{g} 帧",
                v["missed"],
                v["ref"],
                pct(v["readable"]),
                f"{v['longest']:.3f}",
            ]
            for d, g in [(175, 15), (175, 30), (175, 60), (80, 30), (300, 30)]
            for v in [movies["base"][f"D{d}G{g}"]["auto"]]
        ],
        "tight",
    )
    + '<p class="fine">本表采用 20 ms 基准快照与自适应策略。调整关键帧间隔时，全程总字节量固定。</p>'
    + callout(
        "怎样验证真实图传",
        "导入编码结束后的入队时间、帧字节数与恢复标记，先比较网络到达，再用解码日志对齐。无更新按源帧的时间间隔统计，未计显示器、编解码和播放缓存延时。",
        "green",
    )
    + f'<p class="fine">参考　{ref(49, "ITU-T H.264")}　{ref(50, "RFC 6184")}　{ref(51, "RFC 3550")}　　输出　<code>video_summary.json</code> 与 <code>video_auto.csv</code>。</p>',
)


# 11. Refinement and common random numbers.
def row_ref(s, v):
    r = s["auto"]
    return [
        f"{s['factor']} 倍",
        f"{s['sampleMs']:.5f}",
        pct(r["outage"], 4),
        f"{r['meanRate']:.4f}",
        pct(r["lost"], 4),
        r["switched"],
        pct(v["auto"]["readable"], 3),
    ]


def row_mc(k):
    r = mc[k]
    m = r["meanRate"]
    e = r["lost"]
    return [
        policies[k],
        f"{m['avg']:.3f}",
        f"{m['p05']:.2f} 至 {m['p95']:.2f}",
        pct(r["outage"]["avg"]),
        pct(e["avg"]),
        f"{100 * e['se']:.3f}",
    ]


section(
    "采样与种子稳定性",
    "数值可信度",
    "20 ms 足够做决策，未必能跟上快衰落",
    "保持决策周期和占用事件的实际时间不变，只增加每个时隙内的射频采样。航程中可能只有一次切频发生变化，却足以改变后续几秒的服务率。",
    "<h2>先检查时间分辨率</h2>"
    + tab(
        ["细分", "步长 ms", "射频中断", "服务 Mbps", "比特过期", "切频", "可显示帧"],
        [row_ref(s, v) for s, v in zip(refinement, rv)],
        "sml",
    )
    + f"<p>用相对相位变化估计，建议采样间隔不大于 λ/(4v<sub>max</sub>)，该航程约 {refinement[-1]['requiredMs']:.4f} ms。32 倍时为 0.625 ms。64 和 128 倍的服务率差 {abs(refinement[-1]['auto']['meanRate'] - refinement[-2]['auto']['meanRate']):.4f} Mbps，中断差 {abs(refinement[-1]['auto']['outage'] - refinement[-2]['auto']['outage']) * 100:.4f} 个百分点。换速度、频段和环境后需重新检验。</p>"
    + "<h2>再检查随机种子</h2>"
    + "<p>在基准 20 ms 分辨率上改变阴影场、扩散相位和随机占用。每组种子共享同一传播与活动记录，成对比较三种策略。以下为 120 组运行统计。</p>"
    + tab(
        ["策略", "平均 Mbps", "服务 P05 至 P95", "中断均值", "过期均值", "标准误*"],
        [row_mc(k) for k in policies],
        "sml",
    )
    + '<p class="fine">* 标准误指比特过期平均值的标准误，单位为百分点。服务分位数跨重复试验计算，单位为 Mbps。它们无法覆盖传播结构、设备参数和测量偏差。</p>'
    + callout(
        "哪种策略更好取决于指标",
        f"固定 5.8 GHz 相比自适应，平均服务率更高的试验占 {pct(mc['highMinusAuto_meanRate']['fractionHighBetter'])}，中断更少占 {pct(mc['highMinusAuto_outage']['fractionHighBetter'])}，过期更少占 {pct(mc['highMinusAuto_lost']['fractionHighBetter'])}。这些比例仅针对当前设备与环境假设，不代表实机优胜概率。",
    )
    + '<p class="fine">原始记录　<code>results/refinement.json</code>、<code>refined-video.json</code>、<code>mc.csv</code>、<code>mc.json</code>。</p>',
)

# 12. Public platform catalogue.
roles = [
    "路径损耗对照",
    "分场景检查残差",
    "遮挡与环境类别",
    "空间分布与留出",
    "覆盖图网格",
    "时延分布与统计量",
    "5.8 GHz 抽头对照",
    "选址辅助功能",
    "星座、EVM 与 BER",
]
section(
    "北交大平台调查",
    "公开资料核查",
    "AI-CHANNEX 能补上哪一段",
    f"截至 2026 年 12 月 24 日，核查{link(site['pages'][0]['url'], '北京交通大学无线信道智能建模与仿真推演平台')}的 8 个栏目或入口、9 个模型详情、13 个案例配置和 4 个公开回放，另查看介绍视频的代表性画面。",
    tab(
        ["模型名称，点击可查原文", "站方列表频段", "与图传问题的关系"],
        [
            [
                link(m["url"], m["name"]),
                m["band"].replace(" – ", " 至 ").replace("--", "未列出"),
                r,
            ]
            for m, r in zip(site["models"], roles)
        ],
        "left model sml",
    )
    + "<h2>从公开验证案例里优先看什么</h2>"
    + "<p>13 个案例包括 7 个大尺度路径损耗、3 个无线电地图和 3 个功率时延谱。7 个条目有站方“实测”标签。和目标频段最接近的是 "
    + "、".join(
        link(c["url"], label)
        for c, label in zip(
            [s for s in site["cases"] if s["freq"] == 5800],
            ["城区 5.8 GHz 案例一", "案例二"],
        )
    )
    + "。可先比较时延扩展，再看带宽和抽头定义是否一致。</p>"
    + "<p>4 个公开回放频点为 1400、2600、5900、5800 MHz。回放可观察移动节点与链路推演。页面出现的 RSRP 是参考信号量，若没有资源映射及功率分配，不能直接作为宽带视频功率 S。</p>"
    + "<h2>结果接入需要哪些额外信息</h2>"
    + "<p>授权获得的 PL 可以作为 <code>path_loss_db</code> 回放，频点、参考面、天线增益与时刻必须对应。PDP 只有功率，恢复瞬时复频响还需要每径相位。覆盖图与时变干扰必须按照实际接收端重新对齐。</p>"
    + callout(
        "公开范围",
        "站方提示部分计算需审核账号，实时推演和选址计算需管理员权限。没有获取受限权重、私有测量或新任务结果。空链独立运行，没有调用站方后台进行预测。",
        "warm",
    )
    + f'<p class="fine">入口　{link(site["pages"][3]["url"], "模型广场")}　{link(site["pages"][4]["url"], "应用案例")}　{link(site["pages"][6]["url"], "实时推演")}　　完整清单和用途判断见 <code>docs/research.md</code> 与 <code>docs/sources.csv</code>。</p>',
)

# 13. NIST sweep traces. The time coordinates are taken from the raw file timestamps.
nist = load("nist-observation")
observed = load("nist", ROOT / "src")
ndata = observed["records"]
times = [t / 1000 for t in observed["timeMs"]]


def plot_nist():
    # Two panels prevent one band from occluding another.
    pic = ""
    for j, (r, c) in enumerate([(ndata[1], blue), (ndata[4], teal)]):
        x0 = 51
        dx = 589 / 1440
        basey = 104 + 125 * j
        for v in [0, 6, 12, 18]:
            y = basey - 4.25 * v
            pic += line(
                x0, y, 640, y, fire if v == 6 else rule, 1, "5 3" if v == 6 else ""
            ) + txt(x0 - 10, y + 4, v, anchor="end")
        pic += txt(9, 13 + j * 125, f"{r['center']} MHz", c, 12.7, "start", 700)
        pic += "".join(
            line(x0 + x * dx, basey, x0 + x * dx, basey - 4.25 * v / 1000, c, 1.15)
            for x, v in zip(times, r["deltaMilliDb"])
        )
    for v in range(0, 1441, 240):
        pic += txt(x0 + v * dx, 257, v, anchor="middle")
    return svg(
        266,
        pic,
        "图 6　横轴为相对时间（s），纵轴为相对本窗口时间中位数的 dB 值，橙色虚线为 +6 dB。每根线表示一次扫频。",
    )


section(
    "双频实测频谱",
    "外部测量 / NIST",
    "同一车间的不同频窗，变化幅度相差很大",
    f"{ref(26, 'NIST 工业无线测量')}，美国盖瑟斯堡机械车间，2015 年 4 月 7 日。两频段各 {nist['n']} 次扫描，记录跨度 {nist['span_s']:.1f} s，分辨率带宽 100 kHz。每个分析窗宽 20 MHz。",
    plot_nist()
    + "<h2>按各自的时间中位数归一化</h2>"
    + tab(
        ["中心 MHz", "P05 dB", "P95 dB", "最大值 dB", "高于 +6 dB", "次数比例"],
        [
            [
                r["center"],
                f"{r['p05']:.2f}",
                f"{r['p95']:.2f}",
                f"{r['maximum']:.2f}",
                f"{r['above6']} / {nist['n']}",
                pct(r["above6"] / nist["n"]),
            ]
            for r in nist["channels"]
        ],
        "sml",
    )
    + f"<p>先将每个频率单元的对数读数转为线性量，再按窗口重叠长度积分。每个窗口独立减去其时间中位数。相邻时间戳中位差约 {nist['median_interval_s']:.3f} s，一次低频和高频扫描各需约 0.267 和 0.280 s。</p>"
    + callout(
        "扫描次数不等于设备占空比",
        "这些相对读数保留了该地点的时间与频率差异，不能还原毫秒级共同占用，也没有给出真实无人机接收机输入端的绝对 I。图 6 不能用于给两个频段做普遍优劣排序。",
        "warm",
    )
    + f'<p class="fine">入口　方法与资料 → 实测频谱　　{ref(27, "NIST 原始数据目录")}　　处理脚本　<code>tools/prepare_spectrum.py</code>。</p>',
)

# 14. Two published aerial field references.
flight = load("flight-reference")
ucsb = flight["ucsb"]
cf = ucsb["range_checks"][1]
section(
    "空地实飞研究",
    "外部测量 / 实飞论文",
    "接收方向和地面环境会改变结论",
    f"{ref(31, 'Nekrasov 等的 2.4 GHz 试验')}使用 Matrice 100 搭载独立 XBee3 接收机，地面发射。选取道路场地、发射机高 0.5 m、水平接收的条件。这条链路采用 802.15.4，不能代表 O4 视频。",
    legend((blue, "论文表 1 的 GLM 相对 RSSI"), (teal, "只按斜距变化的自由空间预测"))
    + graph(
        [
            (c, [(p["height_m"], p[k]) for p in ucsb["points"]])
            for k, c in [("relative_db", blue), ("friis_relative_db", teal)]
        ],
        [0, 15, 30, 45, 60, 75, 90, 105, 120, 130],
        [-3, -2, -1, 0, 1, 2, 3, 4],
        "图 7　横轴为相对地面的机载接收机高度（m），纵轴为相对 46 m 的变化（dB）。点之间的连线只用于阅读。",
        height=186,
        points=True,
    )
    + f"<p>将论文的 101 至 125 m 水平距离组取中点 113 m。排除归零的 46 m 后，另 12 个高度的两曲线均方根差为 <strong>{cf['rms_curve_difference_db']:.3f} dB</strong>。改取两端点后分别为 1.571 和 1.591 dB。实线连接模型估计，原始逐包记录未纳入复算。</p>"
    + f"<p>在论文基准条件下，接收方向转为垂直，GLM 预测 RSSI 变化 {ucsb['vertical_minus_horizontal_db']:.2f} dB，另一 ZINB 模型预测接收率从 {pct(ucsb['horizontal_prr'], 1)} 降为 {pct(ucsb['vertical_prr'], 1)}。只有成功接收的包才有对应 RSSI，采样时还应保留失败机会。</p>"
    + "<h2>同样的自由空间损耗，不同的衰落尾部</h2>"
    + f"<p>{ref(28, 'Smith、Matolak 与 Kerczewski 的空地测量')}用 L = FSPL + F 表示损耗。以下为表 2 中选取的 C 频段衰落量 F，正值表示额外损耗，单位均为 dB。</p>"
    + tab(
        ["地貌", "1% 分位", "中位数", "99% 分位"],
        [
            [label, *[f"{n:.2f}" for n in flight["nasa"]["F_db"][key]]]
            for key, label in [
                ("seawater", "海面"),
                ("freshwater", "淡水"),
                ("suburban", "郊区"),
                ("near_urban", "近城区"),
                ("hilly", "丘陵"),
            ]
        ],
        "tight",
    )
    + '<p class="fine">测量频率 5030 至 5091 MHz。这些分位数只作跨环境参考，未移植给 5.8 GHz。图 7 根据 Nekrasov、Allen、Artamonova、Belding（2019，'
    + link("https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0")
    + "）表 1 重新计算并绘制。详见 <code>tools/flight_reference.py</code>。</p>",
)

# 15. Urban holdout.
city = load("urban-validation")
hold = city["holdout"]
fr = city["frequency_holdout"]["holdout"][0]


def citybars():
    pic = ""
    for y, word, r in zip([7, 55, 103], ["全部可达", "视距", "非视距"], hold[:3]):
        pic += txt(3, y + 21, word, ink, 13.2, "start", 600)
        for j, (k, c) in enumerate([("fspl_rmse", "#98b1cc"), ("rmse", blue)]):
            length = r[k] * 17.3
            pic += rect(98, y + j * 17, length, 12, c, 2) + txt(
                106 + length, y + j * 17 + 10.5, f"{r[k]:.2f}", ink, 12.5
            )
    return svg(
        147,
        pic,
        "图 8　佛罗伦萨整城留出。横向长度为路径损耗的均方根误差（dB），越短越好。各组只统计射线追踪得到路径的行。",
    )


section(
    "射线数据跨城验证",
    "外部仿真 / 射线追踪",
    "最大的误差仍在非视距链路",
    f"使用 {ref(25, 'Alex 等发布的双城射线追踪表')}。仅用慕尼黑 {city['fit'][0]['finite']:,} 条可达链路训练，把佛罗伦萨全部留出。按视距和非视距分别拟合相对 Friis 的残差。训练集和留出集来自仿真。",
    legend(("#98b1cc", "直接使用自由空间损耗"), (blue, "城市统计回归"))
    + citybars()
    + tab(
        [
            "留出组",
            "可达行数",
            "无路径",
            "RMSE dB",
            "MAE dB",
            "偏差 dB",
            "绝对误差 P90",
        ],
        [
            [
                label,
                f"{hold[i]['finite']:,}",
                f"{hold[i]['no_path']:,}",
                *[f"{hold[i][k]:.3f}" for k in ["rmse", "mae", "bias", "p90abs"]],
            ]
            for i, label in [
                (0, "全部"),
                (1, "视距"),
                (2, "非视距"),
                (3, "2.4 GHz"),
                (6, "5 GHz"),
                (9, "6 GHz"),
            ]
        ],
        "sml",
    )
    + '<p class="fine">后三行按频率拆分，和前面按视距拆分的行存在同一批样本。偏差为预测值减去数据标签，最后一列单位为 dB。无路径的行单列，不用零或人为设定的大损耗代替。</p>'
    + "<h2>再同时留出一个城市和一个频点</h2>"
    + f"<p>仅用慕尼黑的 2.4 和 6 GHz 拟合，测试佛罗伦萨 5 GHz 的 {fr['finite']:,} 条可达样本。自由空间 RMSE 为 {fr['fspl_rmse']:.3f} dB，回归后为 {fr['rmse']:.3f} dB。该组允许观察相邻频率之间的插值表现，没有 5.8 GHz 的直接标签。</p>"
    + callout(
        "三个不能省略的前提",
        "一是只对射线求解得到路径的样本评估。二是验证时使用数据自带的遮挡标签、面数和穿越长度，实际工作台通过地图估算。三是实机天线、动态遮挡和干扰尚未经过同路线的实测校准。",
        "warm",
    )
    + '<p class="fine">复核　<code>tools/fit_urban.py</code>、<code>results/urban-validation.json</code>。工程只附派生系数和统计摘要，未分发外部原始表。</p>',
)

# 16. Paired receiver power with deterministic uncertainty.
with (ROOT / "examples/synthetic-gates.csv").open(encoding="utf-8-sig") as f:
    sample = next(csv.DictReader(f))
a = float(sample["total_on_dbm"])
b = float(sample["total_off_dbm"])


def diff(x, y):
    return 10 * math.log10(10 ** (x / 10) - 10 ** (y / 10))


def ratio(z):
    return 10 * math.log10(10 ** (z / 10) - 1)


u = 1
section(
    "实测分离与不确定性",
    "现场校准",
    "只给 RSSI，无法唯一解出 S、I、N",
    "总功率只给出一个方程。要分别估计目标、外部背景和机内噪声，需要同步的独立观测和接收机标定。先在同一参考面上解决可辨识性，再拟合传播。",
    "<h2>在屏蔽台或已有授权记录里寻找配对窗口</h2>"
    + "<p>用线性均值定义 A 为目标存在时的总接收功率，B 为目标静默时的总功率。假定窗口间的外部背景相同、接收增益不变、波形彼此不相干。以下 A、B、N 用 mW，u 是每次读数允许的绝对误差，单位为 dB。</p>"
    + formula(
        "S = A - B　　　 I = max(0, B - N)　　　 SINR = A/B - 1<br>r = 10<sup>u/10</sup>　　 S<sub>下界</sub> = max(0, A/r - Br)　　 S<sub>上界</sub> = max(0, Ar - B/r)"
    )
    + "<h2>用一组合成读数试算</h2>"
    + tab(
        ["量", "中心值", "每个读数允许 ±1 dB 时的范围"],
        [
            ["开启总功率", f"{a:.3f} dBm", f"{a - u:.3f} 至 {a + u:.3f} dBm"],
            ["静默总功率", f"{b:.3f} dBm", f"{b - u:.3f} 至 {b + u:.3f} dBm"],
            [
                "分离的 S",
                f"{diff(a, b):.3f} dBm",
                f"{diff(a - u, b + u):.3f} 至 {diff(a + u, b - u):.3f} dBm",
            ],
            [
                "估计 SINR",
                f"{ratio(a - b):.3f} dB",
                f"{ratio(a - b - 2 * u):.3f} 至 {ratio(a - b + 2 * u):.3f} dB",
            ],
        ],
        "sml",
    )
    + '<p class="fine">使用 <code>examples/synthetic-gates.csv</code> 首行，2437 MHz 下行、20 MHz。上下界按两个误差取不利组合计算，不含噪声系数和背景变化的不确定性，也没有概率覆盖含义。</p>'
    + "<h2>遇到这些情况要停止分离</h2>"
    + step(
        1,
        "两次读数差小于或等于 2u",
        "S 的下界为零。系统标记为不可辨，保留诊断，但不将这一行作为已校准目标功率整段回放。",
    )
    + step(
        2,
        "静默总功率低于模型噪声",
        "检查测量带宽、RBW、检波、线损、增益档位与 NF。不能用负的干扰功率弥补参考面不一致。",
    )
    + step(
        3,
        "背景、天线或接收增益在两窗间发生改变",
        "需要同步分离的独立接收记录或匹配实验。不得通过中断正在使用的飞行控制链路来制造静默窗口。",
    )
    + '<p class="fine">入口　数据校准 → 功率分离　　进一步的边界与状态码见 <code>docs/field-data.md</code>。</p>',
)

# 17. Import and field engineering.
section(
    "真实记录接入",
    "数据准备",
    "把自己的航迹、频谱和视频接进来",
    "记录机型、固件、地区、中心频率和实际带宽。分开测量上下行，保持地面站、飞行器、频谱仪和视频日志对时。",
    tab(
        ["输入文件", "最小必要信息", "作用"],
        [
            ["航迹 CSV", "相对秒、东、北、上，单位 m", "可附偏航、俯仰与横滚角"],
            ["GeoJSON", "地面站、航线、地物轮廓与高度", "指定米制或转换经纬度"],
            ["损耗拟合", "斜距、频率、传播损耗、训练或测试标记", "普通或 Huber 回归"],
            ["功率回放", "时间、方向、频率、带宽、S 或 PL", "给出 S 时直接替换目标"],
            ["复抽头 CIR", "上述目标功率行，加时延与复系数", "重建相对频响与多径"],
            ["静默 PSD", "时间、方向、频率单元、宽度、dBm/Hz", "在带内积分，替换背景"],
            ["设备占用", "每台源的开启和结束秒数", "保留设备间的同时占用"],
            ["视频帧表", "入队秒数、字节数、可独立恢复标记", "覆盖合成视频帧大小"],
        ],
        "left sml",
    )
    + "<h2>最小可合并的已校准功率 CSV</h2>"
    + "<pre>time_s,direction,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm\n0.00,down,2437,20,-73.1,-91.3\n0.02,down,2437,20,-72.7,-86.9</pre>"
    + '<p class="fine">以上两行为合成格式示例。I+N 已包含噪声。已测得的接收 S 和路径损耗 PL 二选一。普通 RSSI、相对 dBFS、App 格数和未经换算的 RSRP 均不能填入 <code>signal_dbm</code>。</p>'
    + "<h2>推荐的实际验收顺序</h2>"
    + step(
        1,
        "先看测量数据覆盖范围",
        "先导入地图和航线，再核对测量的方向、频点、带宽与时间交集。回放只在样本范围内保持过去值，范围外恢复模型。长缺口应分段。",
    )
    + step(
        2,
        "按整次飞行留出",
        "在“数据校准 → 独立验证”导入带 duration_s 的观测窗。验证会忽略两频回放，按频段、遮挡分组统计误差和漏报。训练和验证按飞行分开。",
    )
    + step(
        3,
        "优先检查连续无更新的片段",
        "先比对真实网络到达，再比较参考链和显示结果。保留对不上的时间段，按姿态、遮挡、切频和背景变化逐项检查。",
    )
    + '<p class="fine">工作台在本地内存中处理数据。共享文件前检查坐标、设备名称和测量权限。字段名、限制与更多样例见 <code>examples/</code>。</p>',
)

# 18. Independent checks and reproducibility.
vc = load("independent-check")
vv = load("independent-video")
vwin = load("independent-holdout")
vmax = max(x["max_finish_difference_s"] for x in vv["cases"].values())
assert all(not x["mismatched_labels"] for x in vv["cases"].values())
section(
    "命令行复核与资料入口",
    "复现与验证",
    "如何独立复查这份报告",
    "解压后在 AirLink 目录运行。浏览器单文件、三个命令行程序和示例均可离线使用。命令行使用 Node.js 20 或更新版本，无需为已构建的程序安装依赖。",
    "<h2>重跑三个案例</h2>"
    + "<pre>node dist/airlink.mjs examples/scene0.json run/base 0 30\nnode dist/airlink.mjs examples/alternate.json run/alternate\nnode dist/video.mjs examples/scene0.json run/video - 175 30 30 4 32</pre>"
    + "<p>第一条输出三种策略、逐时隙功率、分源归因和 30 s 的 OFDM 检验。第二条重现交替占用。第三条用 32 倍传播采样重跑视频，时限 175 ms、30 fps、关键帧间隔 30 帧、大小比 4。输出目录内同名文件会被覆盖。</p>"
    + "<h2>逐项验算的范围</h2>"
    + tab(
        ["检查项", "实际核对的对象", "结果"],
        [
            [
                "功率与时间",
                "10 个场景、三策略，共 " + f"{vc['all_policy_rows']:,}" + " 行",
                "SINR 最大差 " + f"{vc['max_abs_error']['sinr_db']:.2e}" + " dB",
            ],
            [
                "独立观测窗",
                f"{vwin['windows']} 窗，已知脉冲与移动路径",
                f"SINR 最大差 {vwin['max_abs_error_db']['sinr_db']:.2e} dB",
            ],
            [
                "水面复双径",
                "64 子带与连续频率积分",
                "最大差 "
                + f"{vc['max_abs_error']['max_difference_to_continuous_integral_db']:.6f}"
                + " dB",
            ],
            ["视频队列", f"{vv['rows']:,} 行，累计服务曲线求逆", "帧状态差异 0 条"],
            ["完成时间", "对照逐时隙的服务消耗算法", f"最大差 {vmax:.2e} s"],
            [
                "基带波形",
                "复指数逐样点与有限前缀实现",
                "多径、分数延迟与跨符号检查通过",
            ],
            ["网页交互", "320 至 1440 px，离线工作线程", "导入、导出、打印与切换通过"],
        ],
        "left sml",
    )
    + '<p class="fine">数值复查用来发现单位、归一化、积分与边界实现的错误。它不估计现场模型误差。独立检查脚本为 <code>tools/verify.py</code> 和 <code>tools/check_video.py</code>，完整运行说明见 <code>README.md</code>。</p>'
    + "<h2>根据问题选择进一步资料</h2>"
    + '<div class="grid"><div><h3>传播与移动信道</h3>'
    + "　".join(
        [
            ref(17, "空地传播综述"),
            ref(19, "3GPP TR 38.901"),
            ref(20, "TR 36.777"),
            ref(21, "Sionna RT"),
            ref(22, "QuaDRiGa"),
        ]
    )
    + "</div><div><h3>共存与学习模型</h3>"
    + "　".join(
        [
            ref(23, "ns-3 Spectrum"),
            ref(24, "ns-3 Wi-Fi"),
            ref(38, "He 等的建模框架"),
            ref(40, "AI 无线传播 I"),
            ref(41, "第二部分"),
        ]
    )
    + "</div></div>"
    + callout(
        "这套平台可以支持的判断",
        "在明确的链路和设备假设下定位弱信号、共存冲突与服务缺口，比较替代方案并用实测校准。没有型号专属收发机与协议标定时，不能由此给出真实 DJI 链路的安全航程、抗干扰极限或合规结论。",
        "green",
    )
    + '<p class="fine">完整资料　<code>docs/research.md</code>　　实验表　<code>docs/results.md</code>　　许可与来源　<code>THIRD_PARTY_NOTICES.md</code></p>',
)

LOGO = """<div class="brand"><svg viewBox="0 0 30 30" aria-hidden="true"><rect width="30" height="30" rx="7" fill="#2865ed"/><path d="M4 22 L13.5 5 17 10 10 22 Z" fill="white"/><path d="M10 24 19 11 26 22 21 22 18.8 18 16 22 12.5 22 Z" fill="#b8dcff"/></svg><div>空链 <span>AirLink</span></div></div>"""
assert len(sections) == 18
toc = "".join(
    f'<a href="#p{i}"><b>{i:02d}</b>{escape(name)}</a>'
    for i, (name, *_) in enumerate(sections, 1)
    if i > 2
)
pages = []
for i, (name, part, title, deck, body) in enumerate(sections, 1):
    cover = i == 1
    label = "技术报告　/　工程使用手册" if cover else f"{i - 1:02d}　/　{escape(part)}"
    over = (
        ""
        if cover
        else f'<div class="overline">{escape(name)}</div><h1>{escape(title)}</h1><p class="lead">{deck}</p>'
    )
    footleft = (
        "版本 1.0　　 2026 年 12 月 24 日"
        if cover
        else '<a href="#p2">返回目录</a>　　 无人机点对点图传与信道干扰建模'
    )
    pages.append(f"""<section id="p{i}" class="paper{" cover" if cover else ""}">
<header>{LOGO}<div class="running">{label}</div></header>
<article>{over}{body.replace("TOC_LINKS", toc)}</article>
<footer><div>{footleft}</div><b>{i:02d}　/　{len(sections):02d}</b></footer></section>""")
html = (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>空链 AirLink | 无人机图传与信道干扰建模</title><style>'
    + CSS
    + "</style></head><body>"
    + "\n".join(pages)
    + "</body></html>"
)
htmlpath = DOC / "manual.html"
pdfpath = DOC / "manual.pdf"
htmlpath.write_text(html, encoding="utf-8")
with sync_playwright() as pw:
    exe = (
        os.getenv("CHROMIUM")
        or shutil.which("chromium")
        or shutil.which("google-chrome")
    )
    browser = pw.chromium.launch(
        executable_path=exe, headless=True, args=["--disable-dev-shm-usage"]
    )
    context = browser.new_context(
        offline=True, viewport={"width": 1030, "height": 1250}, locale="zh-CN"
    )
    page = context.new_page()
    page.emulate_media(media="print")
    page.set_content(html, wait_until="load")
    page.evaluate("()=>document.fonts.ready")
    assert page.evaluate(
        "Array.from(document.images).every(i=>i.complete && i.naturalWidth>0)"
    )
    checks = page.evaluate("""() => Array.from(document.querySelectorAll('section.paper'),s=>{
      let a=s.querySelector('article'), f=s.querySelector('footer')
      let x=a.getBoundingClientRect()
      return {page:s.id,free:Math.round(f.getBoundingClientRect().top-x.bottom),
      overflow:Math.max(0,a.scrollWidth-a.clientWidth),overwide:Array.from(a.querySelectorAll('table, pre, p, img, svg text')).filter(v=>v.getBoundingClientRect().right>x.right+2 || v.getBoundingClientRect().left<x.left-2).map(v=>v.textContent.slice(0,22))}
    })""")
    print(
        "Space to footer (CSS px):",
        ", ".join(c["page"] + " " + str(c["free"]) for c in checks),
    )
    bad = [c for c in checks if c["free"] < 8 or c["overflow"] > 1 or c["overwide"]]
    if bad:
        print("Layout:", bad)
    page.pdf(
        path=pdfpath,
        print_background=True,
        prefer_css_page_size=True,
        tagged=True,
        outline=True,
    )
    browser.close()


def searchable_chinese(pdf):
    """Preserve rendered glyphs while fixing Chromium's CJK search mappings.

    Some Noto CJK glyphs are shared by compatibility radicals and ordinary
    characters. This document contains only the latter. Keep all drawing
    streams intact, and fix only the Unicode targets for copy/search.
    """
    common = dict(zip("⺠⻅⻆⻋⻓⻔⻚⻜⻬", "民见角车长门页飞齐"))
    writer = PdfWriter(clone_from=pdf)
    seen = set()

    def correct(m):
        ch = chr(int(m[2], 16))
        if 0x2E80 <= ord(ch) <= 0x2FD5:
            uni = common.get(ch, unicodedata.normalize("NFKC", ch))
            return m[1] + f"{ord(uni):04X}>".encode()
        return m[0]

    for p in writer.pages:
        for ref in p["/Resources"]["/Font"].values():
            if ref.idnum in seen:
                continue
            seen.add(ref.idnum)
            font = ref.get_object()
            if font["/Subtype"] != "/Type3" or "/ToUnicode" not in font:
                continue
            cmap = font["/ToUnicode"]
            original = cmap.get_data()
            updated = re.sub(
                rb"(?m)^(<[\da-fA-F]{2}>\s+<)([\da-fA-F]{4})>$", correct, original
            )
            if original != updated:
                cmap.set_data(updated)
    import io

    result = io.BytesIO()
    writer.write(result)
    pdf.write_bytes(result.getvalue())


searchable_chinese(pdfpath)
reader = PdfReader(pdfpath)
print("PDF", len(reader.pages), "pages,", pdfpath.stat().st_size, "bytes.")
assert len(reader.pages) == len(sections)
for i, pg in enumerate(reader.pages):
    content = unicodedata.normalize("NFKC", "".join(pg.extract_text().split()))
    assert not re.search(r"[\u2e80-\u2fd5]", content), (
        i + 1,
        "Unexpected CJK radical in search text",
    )
    needle = unicodedata.normalize("NFKC", "".join(sections[i][2].split()))
    assert needle in content, (i + 1, needle, content[:95])
assert set(f"/p{j}" for j in range(2, 19)) <= set(reader.named_destinations.keys())
assert not bad, "Layout check failed, fix before distribution."
