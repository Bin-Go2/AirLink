"""Generate the offline O4 evidence dossier, print-ready PDF and numeric appendix.
Run from any directory after processing the evidence with the o4_* scripts.
"""

from __future__ import annotations
import csv
import html
import json
import math
import os
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs"


def load(name):
    return json.loads((ROOT / name).read_text("utf-8"))


def read(name):
    with (ROOT / name).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


lab = load("results/o4_lab.json")
sweep = load("results/o4_spectrum.json")
iq = load("src/o4_iq.json")
shape = load("src/o4_shape.json")
records = iq["files"]
manifest = read("docs/o4_iq_sources.csv")
exhibits = read("docs/o4_exhibits.csv")
refs = read("docs/o4_queries.csv")
sources = read("docs/o4_sources.csv")
nfit = sum(x["valid_fit"] for x in records)
ntest = sum(x["valid_test"] for x in records)
countvalid = nfit + ntest
bands = ["2.4 GHz", "5.8 GHz"]
arm_names = ["2.4 室内", "2.4 室外", "5.8 室内", "5.8 室外"]
pages = []


def fmt(x, n=2):
    return "—" if x is None else f"{x:.{n}f}"


def times(x):
    return f"{x:,}"


def pct(x, n=1):
    return "—" if x is None else f"{x:.{n}%}"


def esc(v):
    return html.escape(str(v))


def page(tag, title, deck, content, foot):
    pages.append((tag, title, deck, content, foot))


def p(raw, cl=""):
    return f'<p class="{cl}">{raw}</p>'


def h(raw):
    return f"<h2>{raw}</h2>"


def small(raw):
    return p(raw, "note")


def stats(data):
    return (
        '<div class="stats">'
        + "".join(f"<div><b>{v}</b><span>{s}</span></div>" for v, s in data)
        + "</div>"
    )


def box(title, body, kind=""):
    return f'<aside class="{kind}"><b>{title}</b><div>{body}</div></aside>'


def paragraph_steps(data):
    return (
        "<ol>"
        + "".join(f"<li><b>{k}</b><div>{v}</div></li>" for k, v in data)
        + "</ol>"
    )


def table(heads, rows, cl=""):
    header = "".join(f"<th>{t}</th>" for t in heads)
    assert all(len(r) == len(heads) for r in rows)
    body = "".join(
        "<tr>" + "".join(f"<td>{v}</td>" for v in row) + "</tr>" for row in rows
    )
    return f'<table class="{cl}"><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table>'


def eq(raw):
    return f'<div class="eq">{raw}</div>'


def code(raw):
    return f"<pre>{esc(raw.strip())}</pre>"


def two(a, b):
    return f'<div class="two"><div>{a}</div><div>{b}</div></div>'


def member(rows, **q):
    hits = [r for r in rows if all(r[k] == v for k, v in q.items())]
    assert len(hits) == 1, (q, len(hits))
    return hits[0]


def point(model, center):
    return member(lab["points"], model=model, bw=20, center=center)


def labcheck(bw, band=None):
    return member(lab["check"], bw=bw, band=band)


def bandRows():
    rows = []
    for f in [2412.5, 2437.5, 2462.5, 5735.5, 5787.5, 5839.5]:
        a, m, z = point("Air 3S", f)["power"]
        rows.append(
            [
                str(f),
                fmt(point("Air 3", f)["power"][1]),
                f"{m:.2f}　[{a:.2f}, {z:.2f}]",
                fmt(point("RC 2", f)["power"][1]),
            ]
        )
    return rows


NAVY = "#102842"
BODY = "#253e54"
TEAL = "#08796f"
BLUE = "#2357b0"
ORANGE = "#a74b19"
GRAY = "#546979"
LINE = "#d6e3e7"
PALE = "#f2f8f9"
WHITE = "#ffffff"
MINT = "#83e0c4"


def svg(height, body, title):
    return (
        f'<svg role="img" aria-label="{esc(title)}" viewBox="0 0 680 {height}" width="680" height="{height}" xmlns="http://www.w3.org/2000/svg"><title>{esc(title)}</title>'
        + "".join(body)
        + "</svg>"
    )


def text(x, y, txt, s=14, c=BODY, anchor="start", bold=False):
    return f'<text x="{x:.2f}" y="{y:.2f}" fill="{c}" font-size="{s}" font-weight="{700 if bold else 400}" text-anchor="{anchor}">{esc(txt)}</text>'


def rect(x, y, w, h, c=PALE, r=0):
    return f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" rx="{r}" fill="{c}"/>'


def line(x, y, X, Y, c=LINE, w=1, dash=""):
    return f'<line x1="{x:.2f}" y1="{y:.2f}" x2="{X:.2f}" y2="{Y:.2f}" stroke="{c}" stroke-width="{w}" stroke-dasharray="{dash or "none"}"/>'


def dot(x, y, r, c):
    return f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r}" fill="{c}"/>'


def journey():
    b = [
        rect(0, 0, 680, 201, NAVY, 10),
        text(23, 31, "从飞机发射到人眼所见", 16, WHITE, "start", True),
        text(650, 31, "哪些环节有实测？", 13, MINT, "end"),
    ]
    nodes = [
        ("发射功率", "样机端口实测", "01", MINT),
        ("传播与姿态", "现场仍需测量", "02", "#ffbf84"),
        ("接收背景", "外部能量实测", "03", MINT),
        ("屏幕事件", "缺少配对样本", "04", "#ffbf84"),
    ]
    for i, (v, m, n, c) in enumerate(nodes):
        x = 86 + i * 169
        if i < 3:
            b += [
                line(x + 25, 85, x + 142, 85, "#5e829c", 2),
                line(x + 133, 80, x + 142, 85, "#5e829c", 2),
                line(x + 133, 90, x + 142, 85, "#5e829c", 2),
            ]
        b += [
            dot(x, 85, 21, c),
            text(x, 91, n, 16, NAVY, "middle", True),
            text(x, 139, v, 18, WHITE, "middle", True),
            text(x, 170, m, 14, c, "middle"),
        ]
    return svg(201, b, "四层观测证据。只有发射端口和外部背景具备对应测量。")


def powergraph():
    b = [
        dot(158, 14, 4, TEAL),
        text(169, 19, "Air 3S 中位与全范围", 13),
        rect(354, 10, 8, 8, ORANGE),
        text(370, 19, "Air 3 指定组合", 13),
    ]
    for i, xx in enumerate([(2400, 2483.5), (5725, 5850)]):
        x0 = 41 + 335 * i

        def X(v):
            return x0 + 285 * (v - xx[0]) / (xx[1] - xx[0])

        def Y(v):
            return 43 + (30 - v) * 16

        for v in [24, 26, 28, 30]:
            b.extend(
                [
                    text(x0 - 7, Y(v) + 4, v, 12, GRAY, "end"),
                    line(x0, Y(v), x0 + 285, Y(v)),
                ]
            )
        for v in [[2412.5, 2437.5, 2462.5], [5735.5, 5787.5, 5839.5]][i]:
            b.extend(
                [
                    text(X(v), 178, v, 12, GRAY, "middle"),
                    line(X(v), Y(30), X(v), Y(23), LINE, 1, "2 5"),
                ]
            )
        for item in lab["points"]:
            if (
                item["bw"] != 20
                or item["model"] == "RC 2"
                or not xx[0] <= item["center"] <= xx[1]
            ):
                continue
            bot, mid, top = [Y(v) for v in item["power"]]
            x = X(item["center"])
            if item["model"] == "Air 3S":
                b.extend(
                    [
                        line(x + 2, top, x + 2, bot, TEAL, 1.7),
                        dot(x + 2, mid, 3.1, TEAL),
                    ]
                )
            else:
                b.append(rect(x - 6.4, mid - 3.2, 6.4, 6.4, ORANGE))
    b += [text(10, 20, "dBm", 12, GRAY), text(661, 20, "频率 MHz", 12, GRAY, "end")]
    return svg(
        185,
        b,
        "对照 20 MHz 各个实测中心频率的传导功率。两机发射端实测点水平方向略微错开。",
    )


def sweepgraph():
    b = [text(2, 17, "重建规则", 13, GRAY)]
    for j, s in enumerate(sweep["resolution"]):
        x0 = 123 + 282 * j
        col = [TEAL, BLUE][j]
        b += [text(x0, 17, bands[j], 14, col, "start", True)]
        for i in range(5):
            b += [
                line(x0 + 51 * i, 28, x0 + 51 * i, 172),
                text(x0 + 51 * i, 191, i, 12, GRAY, "middle"),
            ]
        for i, k in enumerate(["flat", "20", "5", "1", "stale5"]):
            y = 39 + 30 * i
            v = s[k]["mae"]
            if not j:
                b.append(
                    text(
                        2,
                        y + 5,
                        ["均分", "20 MHz", "5 MHz", "1 MHz", "上一扫 5 MHz"][i],
                        13,
                    )
                )
            b.extend(
                [
                    rect(x0, y - 6, max(0.6, 51 * v), 12, col if i < 4 else ORANGE, 2),
                    text(x0 + 51 * v + 7, y + 5, fmt(v, 3), 13, BODY),
                ]
            )
    return svg(197, b, "同一时刻的分箱重建，与采用上一扫描的频率分布对比。")


def evidence():
    check = labcheck(20)
    page(
        "01   /   结论",
        "Air 3 和 Air 3S 图传<br>离真实故障预测还有多远？",
        "发射端有样机实测。外部干扰可检验时间和频率结构。卡顿、花屏与断链还缺接收画面和射频量的同步证据。",
        journey()
        + stats(
            [
                (times(lab["rows"]), "端口组合功率记录"),
                (times(countvalid), "有效背景片段 · 每段 100 ms"),
                ("0 场", "本次可用的目标机配对真值"),
            ]
        )
        + h("目前可以拿来做什么")
        + table(
            ["任务", "证据支持的范围"],
            [
                [
                    "比较档位",
                    f"在同一 Air 3S 样机上，给定 20 MHz 的中心频率后，留出天线组合的传导功率平均绝对误差为 {check['frequency']['mae']:.3f} dB。",
                ],
                [
                    "评估干扰",
                    "用实测背景检查通带、积分时间和突发模型的假设。可复算误差，不能直接代入 RC 2 解码器。",
                ],
                [
                    "预测故障",
                    "实机告警召回、误报与提前量均待验证。先按第 10–14 页采集，具备独立射频记录后再做第 15–19 页的盲测。",
                ],
            ],
            "wrap",
        )
        + box(
            "最小起步",
            "先选一款机型和一套 RC 2。两天各录 6 段，每段 60 秒。仅靠同框录像就能量到显示端现象，不要求先购买射频设备。",
        )
        + small(
            "范围为地面接收的点对点实时画面，研究 2.4 和 5.8 GHz。独立研究工具，未获 DJI 或数据机构背书。"
        ),
        "证据核对日期 2026-12-25　·　首选阅读第 1、7、10、18、20 页。",
    )
    page(
        "02   /   证据",
        "把接收画面与外部观测分开",
        "判断一条记录能否用来验证图传，先看摄像头拍到了什么、测量仪接在哪里、两个时钟如何对齐。",
        table(
            ["公开材料", "能读到的量", "与故障真值的距离"],
            [
                [
                    "DJI 规格与手册",
                    "O4、1080p/30 或 60、区域上界、典型距离",
                    "没有分频段的连续 S、I、N，不能拟合卡顿概率。",
                ],
                [
                    "FCC 认证报告",
                    "传导功率、发射带宽和天线规格",
                    "受试配置及端口组合清楚，飞行姿态、功控和接收器未知。",
                ],
                [
                    "DroneRFc-MM",
                    "含 Air 3，2.45 GHz，100 MS/s，每次 50 ms",
                    "外部相机用于探测飞行器，不能标注 RC 2 用户看到的花屏。",
                ],
                [
                    "Andonov 等",
                    "Air 3 的 2.4 GHz 城市及非城市频谱图",
                    "相对 dB 标度，未分离背景。5.8 GHz 列为后续方向。",
                ],
                [
                    "DroneRF2025",
                    "目录含 Air 3 和射频背景",
                    "付费访问限制，本次仅核对公开描述。",
                ],
                [
                    "NIST 实测",
                    "两个频段的工业扫描、室内外 Wi-Fi 能量",
                    "可核对谱形和持续时间，未同步记录 DJI 画面。",
                ],
            ],
            "dense wrap",
        )
        + box(
            "固件和接收端同样重要",
            "Air 3 固件 v01.00.1400 提及部分地区支持增强图传。Air 3S v01.00.0300 支持 10-bit 图传。Android MSDK 5.21.0 支持清单未见这两款机型，采集方案不依赖其接口。",
        )
        + h("哪些数字最容易被误读")
        + paragraph_steps(
            [
                (
                    "约 120 ms 不等于卡顿门限",
                    "Air 3 手册给出最低时延条件。将来要用同框录像看成功更新的时延分布，同时报告画面停止更新的时长。",
                ),
                (
                    "10 MB/s 是文件下载速度",
                    "实时码流受画面、编码、链路与设备状态共同影响。机内录像码率也不能直接代表 O4 承载。",
                ),
                (
                    "失联返航不能代替图传断开",
                    "Air 3 特定设置下的遥控丢失时间条件用于返航逻辑。单独保留图传中断和遥控失联两类证据。",
                ),
            ]
        )
        + box(
            "本次检索的边界",
            f"记录了 {len(refs)} 次目录与网页请求，其中 {sum(r['status'] == '200' for r in refs)} 个返回 HTTP 200。含重复与无关命中，部分服务限流或未返回结果。不能据此断言其他研究者没有数据。",
            "blue",
        ),
        "来源可回查 docs/o4_sources.csv 与 docs/o4_queries.csv。检索条数不等于相关论文数。",
    )
    page(
        "03   /   射频台架",
        "同一带宽，不同频点的输出不同",
        "以下是两个发射端口按毫瓦相加后的传导功率。Air 3S 显示九个组合的中位数与最小至最大范围。RC 2 一列只表示遥控器发射。",
        table(
            ["中心 MHz", "Air 3", "Air 3S 中位与范围", "RC 2 发射"],
            bandRows(),
            "num dense",
        )
        + powergraph()
        + small(
            "点代表报告的离散测试条件。不同机型天线编号与辐射方向不一，连成曲线会暗示不存在的连续量测。"
        )
        + h("同一 Air 3S 样机，按整组天线留出")
        + table(
            ["20 MHz 记录", "点数", "仅按频段 MAE", "再给定频点 MAE", "最大绝对误差"],
            [
                [
                    key,
                    d["frequency"]["n"],
                    fmt(d["constant"]["mae"], 3),
                    fmt(d["frequency"]["mae"], 3),
                    fmt(d["frequency"]["max"], 3),
                ]
                for key, d in zip(
                    ["2.4 GHz", "5.8 GHz", "合计"],
                    [labcheck(20, 2.4), labcheck(20, 5.8), check],
                )
            ],
            "num dense",
        )
        + box(
            "外推到另一款设备时要谨慎",
            "6 个同编号组合的平均绝对差为 1.37 dB。Air 3S 在 2437.5 和 5787.5 MHz 的匹配组合分别为 28.09 和 28.24 dBm，与 Air 3 只差 0.02 和 0.06 dB。2462.5 MHz 则相差 3.41 dB。",
            "warn",
        ),
        "报告以 dBm 记录传导功率，误差单位 dB。逐行出处在 results/o4_power.csv。",
    )
    page(
        "04   /   链路预算",
        "发射端校准以后，S 还有多少未知？",
        "按每个端口的功率和对应天线增益计算等效辐射功率。再加接收方向增益并扣除传播、极化、遮挡及其他损耗，才得到期望接收量。",
        eq("自由空间损耗 = 20 log₁₀(4πdf / c)　　S = EIRP + 接收增益 − 损耗")
        + h("20 MHz、斜距 1 km 的自由空间核算")
        + table(
            ["机型", "中心 MHz", "推算 EIRP", "地端增益", "损耗", "条件 S"],
            [
                [
                    m,
                    f,
                    fmt(z["proxy"][1]),
                    fmt(g, 1),
                    fmt(loss),
                    fmt(z["proxy"][1] + g - loss),
                ]
                for m in ["Air 3", "Air 3S"]
                for f, g in [(2437.5, 1.5), (5787.5, 3)]
                for z in [point(m, f)]
                for loss in [20 * math.log10(4 * math.pi * 1000 * f * 1e6 / 299792458)]
            ],
            "num",
        )
        + small(
            "EIRP、S 用 dBm，增益 dBi，损耗 dB。发射用 FCC 样机功率与额定单元峰值增益的代理量，接收用乐观峰值。1 km 只用于数值核对。"
        )
        + h("为什么不能从 20 km 反推出断链 SINR")
        + p(
            "DJI 给出的无遮挡无干扰参考为 FCC 20 km、SRRC 和 CE 10 km。下面以 FCC 20 km 为基准，额外假设传播指数为 2，功率、带宽、姿态、频率与解码工作点完全相同。"
        )
        + table(
            ["典型环境", "厂商参考", "等效链路损失", "换算式"],
            [
                ["强干扰", "1.5–4 km", "14.0–22.5 dB", "20 log₁₀(20/d)"],
                ["中干扰", "4–10 km", "6.0–14.0 dB", "d 用 km"],
                ["弱干扰", "10–20 km", "0–6.0 dB", "未按频段拆分"],
            ],
            "dense",
        )
        + p(
            "功控变化、天线朝向、传播衰落和接收模式改变都能产生同等链路差异。没有实际接收机工作点，不能把这些损失全部归给 I。"
        )
        + box(
            "区域适用性",
            "2.4 / 5.8 GHz 的公开 EIRP 上界分别为 FCC &lt;33 / &lt;33、SRRC &lt;20 / &lt;30、CE &lt;20 / &lt;14 dBm。SRRC 场景默认各减 1 dB，只是可调假设。请使用当地合规菜单。",
            "warn",
        ),
        "参考距离只用于说明公开数据的约束能力，不能判断飞行安全或许可范围。",
    )


def interference():
    page(
        "05   /   第一性原理",
        "先确认测到的量，再计算 I",
        "频谱仪放在遥控器旁，经常同时看见飞机的下行、遥控器自己的上行、其他设备和仪器噪声。一个总读数不能唯一拆成四部分。",
        eq("同一参考面　D = I + N　　　SINR = S / D　　　L(x) = 10<sup>x/10</sup>")
        + paragraph_steps(
            [
                (
                    "从背景中排除本链路的两个方向",
                    "使用经过独立校准和隔离核验的背景支路。无法隔离时，只做环境描述。不能把含本机发射的 RSSI 当 D。",
                ),
                (
                    "扣除仪器底噪并换算到接收参考面",
                    "在每个频箱内把背景和本底转到线性密度，相减后乘通带重合宽度、转移系数和滤波器功率权重。带内求和后才截零。",
                ),
                (
                    "只加一次参考接收噪声 N",
                    "20 MHz 在 290 K 的热噪声约 −100.96 dBm。若假设噪声系数为 6 dB，参考底噪约 −94.96 dBm。实际 RC 2 噪声系数仍待测。",
                ),
            ]
        )
        + h("两组读数何时能把干扰分出来")
        + table(
            ["量", "演算输入", "含义"],
            [
                ["S", "−67 ±1.5 dBm", "期望信号功率与误差界"],
                ["D", "−91 ±2 dBm", "已排除本链路的背景加接收噪声"],
                ["N", "−95 ±1 dBm", "参考底噪，没有重复加到 D 上"],
            ],
            "wrap",
        )
        + stats(
            [
                ("24.0 dB", "名义 SINR"),
                ("20.5–27.5", "最差至最好 SINR · dB"),
                ("−99.9 至 −90.0", "I 的条件范围 · dBm"),
            ]
        )
        + box(
            "接近噪底时，允许只报告上界",
            "若 D 的下界小于或等于 N 的上界，I 的下界可能为零。若 D 的上界已低于 N 的下界，应查仪器、通带和参考位置。误差包络没有统计置信度含义。",
        ),
        "示例为条件演算。L 把 dBm 转成 mW。精确表达式和原始测量模板见 docs/o4.md 第 3、5 节。",
    )
    page(
        "06   /   干扰频谱",
        "频谱要足够细，也要足够新",
        "NIST 在两座工业场地的三个测点记录了被动扫频。给定当前全段总能量，尝试还原三个不同中心的 20 MHz 通带功率，核对与细网格积分的差值。",
        h("相对同扫细频率积分的平均绝对误差 · dB")
        + sweepgraph()
        + small(
            "图中 20、5、1 MHz 表示先汇总的频箱宽度，目标通带始终为 20 MHz。上一扫的 5 MHz 谱形也用当前总功率重新缩放。每个条形上限为 4 dB。"
        )
        + table(
            [
                "第三文件留出",
                "通道读数",
                "均分 P95",
                "同扫 5 MHz P95",
                "上一扫 5 MHz P95",
            ],
            [
                [
                    bands[j],
                    times(s["flat"]["n"]),
                    fmt(s["flat"]["p95"]),
                    fmt(s["5"]["p95"]),
                    fmt(s["stale5"]["p95"]),
                ]
                for j, s in enumerate(sweep["resolution"])
            ],
            "num",
        )
        + h("只加一个静态修正值，改善很有限")
        + table(
            ["第二文件核对", "原均分 MAE", "本地修正 MAE", "异地修正 MAE"],
            [
                [
                    bands[j],
                    fmt(s["flat"]["mae"], 3),
                    fmt(s["fitted"]["mae"], 3),
                    fmt(s["foreign"]["mae"], 3),
                ]
                for j, s in enumerate(sweep["stats"])
            ],
            "num",
        )
        + p(
            "第一文件拟合该测点与中心频率的中位偏差，第二文件核对，第三文件另检验分箱。单次扫描的频率格不是同一时刻的观测。相邻扫描间隔约 2.35–2.43 s。"
        )
        + box(
            "对采集方案的影响",
            "同步记录带内能量和通带状态。上一轮扫描的精细谱形可能比同一时刻使用均匀分配还差。慢速扫频图留作环境描述，不能填成毫秒序列。",
            "warn",
        ),
        "NIST 10.18434/T44S3N　·　2015 年观测，共 10,818 扫。可核查 docs/o4_sweep_sources.csv。",
    )


def traces():
    sample = records[3]["examples"][0]
    db = [v / 10 for v in sample["deciDb"]]
    low = min(-5, math.floor(min(db) / 5) * 5)
    high = max(15, math.ceil(max(db) / 5) * 5)

    def Y(v):
        return 40 + 120 * (high - v) / (high - low)

    x0 = 51
    scale = 0.603
    b = [
        line(50, 14, 78, 14, TEAL, 2),
        text(87, 19, "0.1 ms 观测", 13),
        line(230, 14, 258, 14, ORANGE, 2),
        text(267, 19, "1 ms 功率均值", 13),
        text(655, 19, "相对训练 Q10 · dB", 12, GRAY, "end"),
    ]
    for v in [high, 6, 0, low]:
        b.extend(
            [
                line(
                    x0,
                    Y(v),
                    x0 + 603,
                    Y(v),
                    GRAY if v == 6 else LINE,
                    1,
                    "4 3" if v == 6 else "",
                ),
                text(40, Y(v) + 5, f"{v:+}", 12, GRAY, "end"),
            ]
        )
    for u in range(0, 101, 20):
        x = x0 + 6.03 * u
        b.append(text(x, 181, u, 12, GRAY, "middle"))
    b.append(text(676, 181, "ms", 11, GRAY, "end"))
    for step, c, w in [(1, TEAL, 1.05), (10, ORANGE, 1.8)]:
        path = []
        for i in range(0, len(db), step):
            val = 10 * math.log10(sum(10 ** (v / 10) for v in db[i : i + step]) / step)
            path.append(
                ("M" if i == 0 else "L")
                + f"{x0 + i * scale:.2f},{Y(val):.2f}H{x0 + (i + step) * scale:.2f}"
            )
        b.append(
            f'<path d="{"".join(path)}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="butt"/>'
        )
    return svg(190, b, "5.8 GHz 室外片段。细时间格在长时间平均下会发生能量高低的错判。")


def steps_for(r, step):
    return member(r["resolution"], step_ms=step)


def forecast_for(r, t=1):
    return member(r["forecast"], horizon_ms=t)


def shape_for(r, offset=0, bw=20):
    return member(shape, file=r["file"], offset_mhz=offset, bw_mhz=bw)


def ci(r, k):
    if r[k + "_lo"] is None:
        return "—"
    return f"[{r[k + '_lo']:+.4f}, {r[k + '_hi']:+.4f}]"


def temporal():
    sample = records[3]["examples"][0]
    missing = len(manifest) - countvalid
    page(
        "07   /   干扰时间结构",
        "把干扰平均到 1 ms，会改写多少观测？",
        "NIST 在同一栋建筑内外记录 Wi-Fi 活动。每个文件单独以训练期的功率第 10 百分位加 6 dB 分出高、低能量。先在线性功率域平均，再看原来每一格是否改变分类。",
        stats(
            [
                (times(len(manifest)), "选定片段 · 每段 100 ms"),
                (times(missing), "整段剔除 · 质量检查"),
                (f"{ntest / 10:.1f} 秒", "通过检查的留出观测总时长"),
            ]
        )
        + traces()
        + small(
            f"5825 MHz 室外，留出期首个有效片段。文件键 {sample['key']}，偏移 {sample['offsetMs']} ms。虚线是相对门限。波形显示精度 0.1 dB，统计使用 0.01 dB。"
        )
        + h("留出片段里，与 0.1 ms 基准格分类不一致的比例")
        + table(
            ["位置", "高能量占比", "0.5 ms", "1 ms", "5 ms", "20 ms"],
            [
                [a, pct(r["test_fraction"])]
                + [pct(steps_for(r, k)["disagreement"]) for k in (0.5, 1, 5, 20)]
                for a, r in zip(arm_names, records)
            ],
            "num",
        )
        + p(
            f"每个文件共读 {iq['total']} 个时间点，前 {iq['train']} 个用于训练，后段只核验。四个文件一共留下 {nfit} 段训练和 {ntest} 段核验数据。原始记录每分钟只有 1 秒。连续零值或满量程属于采样问题，不能当作无线空闲。"
        )
        + box(
            "这些比例不能充当掉帧率",
            "目标流量是 50 Mbit/s 的 UDP 测试。两个频段在不同时段记录。图中的高能量含业务和环境背景，未区分发射源、接收时隙或解码成败。不宜据此给频段排名。长窗检查见第 21–22 页。",
            "warn",
        ),
        "来源 NIST mds2-2731，配置 1，2437 与 5825 MHz，30 MS/s。修改及署名在文末。",
    )
    page(
        "08   /   干扰检验",
        "近期波形能预见下一次高能量吗？",
        "将问题缩小到可用实测核验的范围。用当前及过去状态预测 1 ms 后的单个 0.1 ms 格是否越线。Brier 分数为预测概率与实测 0 或 1 的均方差，越小越好。",
        table(
            ["留出位置", "占比常数", "沿用当前", "两状态", "直接预测", "加持续时长"],
            [
                [a]
                + [
                    fmt(d[k], 4)
                    for k in ("prior", "persist", "markov", "direct", "age")
                ]
                for a, r in zip(arm_names, records)
                for d in [forecast_for(r)]
            ],
            "num",
        )
        + small(
            "两状态模型将一步转移迭代十次。直接预测用训练中的 1 ms 条件频率。最后一列还区分当前状态已经延续了多久，遇到新片段重新计时。"
        )
        + h("增加持续时长后，误差变化有多大？")
        + table(
            ["位置", "减去两状态", "95% 分组区间", "减去直接预测", "95% 分组区间"],
            [
                [
                    a,
                    f"{d['age_minus_markov']:+.4f}",
                    ci(d, "age_minus_markov"),
                    f"{d['age_minus_direct']:+.4f}",
                    ci(d, "age_minus_direct"),
                ]
                for a, r in zip(arm_names, records)
                for d in [forecast_for(r)]
            ],
            "num dense",
        )
        + p(
            "差值为负有利于持续时长模型。按连续 5 个原始记录编号分组，成对重抽 2,000 次。区间跨零时保留不确定性。这些区间没有计入跨建筑或跨设备的差异。"
        )
        + h("另一个问题是从 30 MHz 的总量还原中心 20 MHz 功率")
        + table(
            [
                "平均绝对误差 · dB",
                "均匀分配",
                "固定比例",
                "分高低两档",
                "借另一位置的两档",
            ],
            [
                [a]
                + [
                    fmt(d[k + "_mae"], 3)
                    for k in ("flat", "constant", "conditional", "transfer")
                ]
                for a, r in zip(arm_names, records)
                for d in [shape_for(r)]
            ],
            "num dense",
        )
        + p(
            "总功率在同一时间格已知。固定比例用早期的功率比中位数。分档按本地 30 MHz 高低状态选两个比例。接收机带边滚降、测量位置和业务环境都在结果中。"
        )
        + box(
            "为什么仍须采集故障画面",
            "这里预测的是 1 ms 后的能量状态。对未来 1 秒的屏幕事件做预警，目标与时间尺度都变了，不能移用上表的分数。",
            "blue",
        ),
        "其余时距、门限敏感性、按位置迁移与通带结果可查 docs/o4-data.md 和 results/o4_iq_*.csv。",
    )

    def spatial_row(overlap):
        sig = 100
        inter = 10
        z = 1 + (1 - 0.9) * inter
        t = 4 * 0.9 * inter
        return [
            pct(overlap, 0),
            fmt(10 * math.log10(sig / (1 + inter))),
            fmt(10 * math.log10(4 * sig / (z + t * overlap))),
            fmt(10 * math.log10(4 * sig * ((1 - overlap) / z + overlap / (z + t)))),
        ]

    page(
        "09   /   接收机",
        "为什么相同的 I 也可能影响不同？",
        "干扰出现在接收时刻才会重叠。在多天线系统里，干扰和期望信号是否来自相似的空间方向同样重要。以下数字是受控假设，可在工作台修改。",
        h("时间上，知道占用率仍然不够")
        + eq("接收时段的重叠率　∈　[max(0, p + q − 1) / q, min(p, q) / q]")
        + p(
            "若观测时间有 p = 20% 为高能量，接收门占 q = 60%，那么实际接收期间遇到的高能量可在 0 到 33.3% 之间。只有测到门的位置，才能用时间交集确定比例。"
        )
        + h("空间上，四天线不保证固定增益")
        + p(
            "设四根天线各自 S/N = 20 dB，I/N = 10 dB。干扰能量的 90% 来自一个相干分量。重叠为 0 时信号方向正交，为 100% 时空间响应平行。"
        )
        + table(
            ["空间重叠", "单支路 SINR", "最大比合并", "理想线性合并"],
            [spatial_row(v) for v in [0, 0.25, 0.5, 1]],
            "num",
        )
        + small(
            "单位为 dB。只考虑单数据流、等幅接收、白噪声。理想列假定已知精确信道与干扰协方差。真实 O4 接收处理未公开验证。"
        )
        + h("在工作台中复核三个容易混淆的结果")
        + paragraph_steps(
            [
                (
                    "背景实测",
                    "在“干扰检验”选择位置、片段与平均间隔，检查高低分类和功率误差。",
                ),
                (
                    "条件推演",
                    "把片段的相对能量形状归一到手设平均 I/N，观察能量比、等效比与低质量连段。绝对电平由你假定。",
                ),
                (
                    "接收假设",
                    "调整重叠率、空间相干份额与测量误差。取值范围很宽时，先补足观测，暂缓使用单一 SINR。",
                ),
            ]
        ),
        "数学表达式和归一化方法见 docs/o4.md 第 3 节。请勿把理想合并增益重复叠加到选择分集上。",
    )


def setup():
    b = [rect(0, 0, 680, 230, PALE, 9)]

    def screen(x, y, w, h, idx):
        u = w / 24
        bits = (
            [1] + [int(d) for d in f"{idx ^ (idx >> 1):020b}"] + [idx.bit_count() % 2]
        )
        b.extend(
            [
                rect(x, y, w, h, NAVY, 5),
                rect(x + u, y + 7, w - 2 * u, h - 14, "#d9ecee", 3),
            ]
        )
        for i, t in enumerate(bits):
            for j in [0, 1]:
                b.append(
                    rect(
                        x + u * (i + 1),
                        y + 11 + j * (h - 22) / 2,
                        u + 0.15,
                        (h - 22) / 2,
                        WHITE if t ^ j else NAVY,
                    )
                )

    screen(31, 50, 178, 75, 261)
    screen(463, 55, 166, 67, 253)
    b.extend(
        [
            text(120, 34, "原始动态靶屏", 15, NAVY, "middle", True),
            text(546, 35, "RC 2 实际画面", 15, NAVY, "middle", True),
            text(119, 145, "直接看原码", 12, GRAY, "middle"),
            text(546, 145, "看回传码及状态提示", 12, GRAY, "middle"),
            text(338, 34, "拆桨固定的飞机", 15, NAVY, "middle", True),
            line(217, 84, 294, 84, TEAL, 2),
            line(226, 79, 217, 84, TEAL, 2),
            line(226, 89, 217, 84, TEAL, 2),
            rect(315, 60, 50, 48, NAVY, 9),
            rect(303, 76, 18, 16, TEAL, 3),
            line(298, 53, 384, 119, NAVY, 6),
            line(298, 119, 384, 53, NAVY, 6),
            dot(298, 53, 6, TEAL),
            dot(298, 119, 6, TEAL),
            dot(384, 53, 6, TEAL),
            dot(384, 119, 6, TEAL),
            text(338, 142, "只拍原始靶屏", 12, GRAY, "middle"),
            line(385, 84, 454, 84, BLUE, 2, "5 3"),
            text(420, 75, "O4", 13, BLUE, "middle", True),
            line(155, 144, 268, 189, TEAL, 2),
            line(523, 155, 412, 189, TEAL, 2),
            dot(646, 89, 8, ORANGE),
            line(646, 102, 646, 175, ORANGE, 1.5, "3 4"),
            text(653, 192, "同步灯直视", 12, ORANGE, "end", True),
            text(653, 210, "仅 RF 对时需要", 12, GRAY, "end"),
            rect(272, 170, 136, 48, NAVY, 8),
            text(340, 190, "外部相机同框", 14, WHITE, "middle", True),
            text(340, 209, "建议实时 120 fps", 12, MINT, "middle"),
        ]
    )
    return svg(
        230, b, "示意图。飞机只拍原始动态靶，外部相机同时拍到靶屏、遥控屏和直视同步灯。"
    )


def acquisition():
    page(
        "10   /   录像试采",
        "只靠录像，今天能先量到什么？",
        "先用一款飞机配一台 RC 2。用外部相机把原始画面和实际回传画面同时录下。直接比较两处内容能测到成功更新的端到端时延，也能找到画面停止更新的起点。",
        setup()
        + small(
            "光路示意，非尺寸图。两条码带必须同时清晰，不允许飞机拍回自己的监视画面。"
        )
        + paragraph_steps(
            [
                (
                    "准备设备",
                    "一台电脑和稳定的 60 或 120 Hz 靶屏、一台能录实时 120 fps 的相机、三脚架、支架、卷尺、角度标记、散热与存储。60 fps 可先试。不要使用慢动作回放时基。",
                ),
                (
                    "地面布置",
                    "获准场地内断电拆桨，按手册取下云台罩、固定机体，确保不能启动电机。保持通风和电池安全。台架可从 3–5 m、天线离地约 1.2 m 开始，记录实际距离。",
                ),
                (
                    "打开 O4-Field.html",
                    "启动标尺并全屏，保持前台运行。关闭省电和通知。机载镜头对焦靶屏。把 RC 2 放在外摄前景，靶屏放在背景。避免反射、摩尔纹和遮挡。",
                ),
                (
                    "录 10 秒自检",
                    "两处码带均含定位格、黑白双行，建议各自至少 240 × 24 像素，RC 2 的状态区也要清楚。试读失败先调对焦、快门或角度。",
                ),
            ]
        )
        + box(
            "停止条件",
            "出现温度、电池、连接异常或现场风险时立即按安全流程停止并保留记录。不要通过飞远、强制失联或发射干扰来增加事件数。",
            "warn",
        ),
        "仅测画面时不需要仪器或 SDK。台架结果与日后依法取得的实际飞行记录应分开报告。",
    )
    plan = read("examples/o4/pilot-S/schedule.csv")
    page(
        "11   /   录像试采",
        "两天、十二段，按哪一个顺序录？",
        "先锁定站点和日期。每个站点日完成 3 种布置，每种布置对照两个频段，顺序交替。两天共 12 分钟净录像，按 100 Mbit/s 约 9 GB，另备检查和备份空间。",
        table(
            [
                "各日顺序",
                "第一天编号",
                "布置",
                "计划频段",
                "第二天编号",
                "布置",
                "计划频段",
            ],
            [
                [
                    i + 1,
                    a["run_id"],
                    a["paired_layout"],
                    a["planned_GHz"] + " GHz",
                    b["run_id"],
                    b["paired_layout"],
                    b["planned_GHz"] + " GHz",
                ]
                for i, (a, b) in enumerate(zip(plan[:6], plan[6:]))
            ],
            "num dense",
        )
        + small(
            "表为 Air 3S 固定试采，见 examples/o4/pilot-S。Air 3 使用 pilot-A。只能自动选频时用对应的 -auto 目录，改做重复观测，不将计划频段当实测。"
        )
        + h("每一段按同一流程处理")
        + paragraph_steps(
            [
                (
                    "按布置定位",
                    "G0 按手册正常正对。G1 与 G2 为地面遥控器朝向左、右各偏 30°。保持位置高度不变、屏幕可读。若不能兼顾，事前改为同布置的三次重复。",
                ),
                (
                    "记录每次设置",
                    "在 settings.csv 记机型、固件、Fly 版本、地区、增强图传、真实预览帧率、图传色深及录屏开关。纯 O4 须确认增强关闭或未装。无法确认的配置单列。",
                ),
                (
                    "拍下起止状态",
                    "前后核对传输菜单和实际频率、带宽。每段记录 60 秒。需要 RF 对时才开启直视同步灯，拟在第 2、15、30、45、58 秒亮起。记实测边沿。",
                ),
                (
                    "归档所有尝试",
                    "以 run_id 命名目录。保留原片与设置证据，填写 schedule.csv、links.csv、exceptions.csv。记录漏拍、温度和切换，失败行不删除。",
                ),
            ]
        )
        + box(
            "频段不可确认时",
            "只用当地合法菜单。不能确认全程固定就填未知或自动。无法核实的场次仍能计画面时长，不参加固定双频配对。",
        ),
        "每段取足有效片长。准备、散热与换电时间另算。录像文件用别名，移除位置、账号和设备序列号。",
    )
    page(
        "12   /   光学计时",
        "把画面时延和仪器对时分开",
        "直接拍到的原码和回传码之间的差，包含摄像、传输、解码和显示的时间。比较 RF 与故障先后时还要一条不经过图传的时钟证据。",
        h("用码带找候选卡顿和光学时延")
        + p(
            "在“录像复核”中载入原片并分别框选两条完整码带。下面的坐标按 x,y,宽,高 排列，必须换成实际像素值。预览帧率与外部录像帧率分开填写。"
        )
        + code(
            "python3 tools/o4_optical.py view.mp4 --run PSF01R1 --view-fps 30 \\\n  --rc 310,660,480,56 --source 550,225,720,90 --out optical-01"
        )
        + p(
            "在 frames.csv 看逐帧时间戳和码值。两条码带各至少 90% 可读，至少 30 次匹配且匹配过半才报时延。匹配采用同一码第一次可见时刻。读 optical.json 时也看未匹配率、冻结时长和外摄帧间隔。"
        )
        + box(
            "候选需要复核",
            "将 candidates.csv 导入复核页。候选初始均为 uncertain。看 duration-check.csv 的帧时刻上下界，跨 250 ms 的留待仲裁。排除源靶停止、曝光和掉帧。",
            "blue",
        )
        + h("同步 RF 时，外部相机必须直接看见灯")
        + p(
            "有线同步灯靠近 RC 2 屏幕同一行。记录仪独立保存每次亮起的 run_id,rf_ms 到 edges.csv。可用 100–200 ms 脉冲。以下阈值和额外误差 8 ms 是演示参数。"
        )
        + code(
            "python3 tools/o4_sync.py view.mp4 --run PSF01R1 --led 153,412,16,16 \\\n  --edges edges.csv --other-ms 8 --low 60 --high 170 --out aligned-01"
        )
        + p(
            "在 brightness.csv 看高低阈值、边沿数量和灰度。按 sync_audit.json 核对最小误差预算，计入曝光、滚动快门、灯延迟与 RF 时钟。至少 3 点覆盖 80% 片长，建议 5 个。"
        )
        + eq(
            "t<sub>RF</sub> = a × t<sub>录像</sub> + b　　|a − 1| ≤ 0.002　　最大残差 + 标记误差 ≤ 50 ms"
        )
        + small(
            "建议总误差 ≤20 ms。只在首末标记间评价。时钟校正用到末端标记，属于事后校正。"
        ),
        "以下命令均从解压后的项目目录执行。需 Node.js ≥20、Python ≥3.10、NumPy、FFmpeg 与 ffprobe ≥6。",
    )
    page(
        "13   /   画面复核",
        "卡顿、花屏和断链分别标注",
        "在复核工具中设定场次、片长和设备。按外摄第一帧为 0 ms，记下从异常开始到首次恢复前的区间。独立复核人员先不看频段与模型分数。",
        table(
            ["标签", "阳性定义", "不能作为确证的现象"],
            [
                [
                    "freeze<br>卡顿",
                    "本应更新却停止至少 250 ms。从第一次漏更新算起。",
                    "静止景物、靶屏卡住、外摄掉帧、单纯图标不动。",
                ],
                [
                    "artifact<br>花屏",
                    "可辨错块、条带或撕裂，可短至一帧。要求第二人或独立参考确认。",
                    "运动模糊、整体降清、曝光、拍屏闪烁与二次压缩。",
                ],
                [
                    "video_down<br>图传中断",
                    "明确的视频断开提示或独立视频中断证据，至连续恢复。",
                    "单帧黑屏、静帧、自动返航或降码率。",
                ],
                [
                    "rc_lost<br>遥控失联",
                    "明确遥控失联提示或独立连接状态变更，至恢复。",
                    "仅视频消失或信号格变化。上行和下行要分开。",
                ],
                [
                    "unknown<br>无法判定",
                    "遮挡、缺失、源异常或无法仲裁。屏蔽相应时段。",
                    "不能归到正常或当作训练阴性。",
                ],
            ],
            "wrap",
        )
        + p(
            "独立证据允许不同类别重叠。同类间隔 ≤500 ms 合为一次起点，实际受影响时长用可见异常的并集。开头已发生的不计新起点。没有任何异常也要完成整段复核并保存。"
        )
        + h("把两份独立进度做对照")
        + code(
            "python3 tools/o4_agreement.py A-review.json B-review.json diff-01\nnode dist/o4.mjs video schedule.csv reviews video-summary"
        )
        + p(
            "第一步按同类起点 ±100 ms 核对，检查冲突和时长交并比。仲裁后每场只留一份 *-review.json。浏览器也可在“场次登记”补录现场证据，回工作台只选进度，再点“从进度生成试采排程并汇总”。"
        )
        + h("可选对照 · 原生弱图传提示能否预警")
        + p(
            "单独复核整段可读的文字提示区，标每次明确弱图传提示的起点。看未来 1 秒是否有新的异常，另列能提前至少 250 ms 的比例。没有提示也要登记。不要用信号格替代文字。结果见 native-warnings.csv。"
        )
        + box(
            "双频差异的口径",
            "配对要求同站点日、同布置、已核对双频、状态 ok，实录与可读比例各 ≥90%。先算每个站点日的 5.8 减 2.4，再按站点日等权汇总。两天试采只描述现象。",
        ),
        "试采使用 pilot 分区。正式盲测的画面先交独立人员保管，在预测封存前不做测试集画面对照。",
    )


def axis():
    b = [rect(0, 0, 680, 135, PALE, 9)]
    for x, w, c, caption in [
        (34, 380, TEAL, "连续 2 秒射频历史"),
        (414, 20, GRAY, ""),
        (434, 210, BLUE, "预测未来 1 秒的新起点"),
    ]:
        b.append(rect(x, 48, w, 24, c, 2))
        if caption:
            b.append(text(x + w / 2, 65, caption, 13, WHITE, "middle", True))
    for x, title, anchor in [
        (34, "t − 2.1 s", "start"),
        (412, "t − 0.1 s", "end"),
        (437, "t", "start"),
        (644, "t + 1 s", "end"),
    ]:
        b.extend([line(x, 75, x, 82, GRAY, 1.2), text(x, 102, title, 13, GRAY, anchor)])
    b += [
        text(424, 31, "100 ms 隔离", 13, NAVY, "middle", True),
        line(424, 35, 424, 47, GRAY, 1.5),
        text(
            340,
            124,
            "决策每 100 ms 更新一次。开始时已有同类异常，暂停该类评分。",
            12,
            GRAY,
            "middle",
        ),
    ]
    return svg(135, b, "决策时刻之前，最近 100 毫秒不参与预测。")


def validation():
    page(
        "14   /   射频采集",
        "测到的背景能不能用来验证 I？",
        "先确定功率参考面、有效通带与时钟，再看传感器精度。仪器靠近 RC 2 只能得到旁路观测。不能独立排除飞机和遥控器两个方向的泄漏时，保留环境基线与录像即可。",
        table(
            ["手上的观测", "可选口径", "输出边界"],
            [
                ["只看到混合总功率", "mixed", "归档污染，不能计算独立的 D 或 SINR。"],
                [
                    "独立背景 D 和参考 N",
                    "background",
                    "不填 S。验证背景对未来画面的预测增量。",
                ],
                [
                    "独立的 S、D 和 N",
                    "observer / bench",
                    "区分旁路与实验室参考。可做条件 SINR 和误差包络。",
                ],
            ],
            "wrap",
        )
        + h("测前与测后都做这五项核查")
        + paragraph_steps(
            [
                (
                    "带宽与时间",
                    "固定增益、RMS 功率，核对等效噪声带宽。20 MHz 通道建议可用瞬时带宽至少 25–30 MHz，40 MHz 至少 50 MHz。建议 0.1–1 ms 时间格、≤1 MHz 频箱。",
                ),
                (
                    "幅度与线性",
                    "用匹配负载及有溯源记录的封闭端口参考，在至少 3 个频点、3 个电平核对。建议最大残差与漂移各 ≤1 dB。另记线损、温度、溢出、AGC 与恢复区间。",
                ),
                (
                    "独立分离",
                    "由合格实验室在授权屏蔽设施核实两方向串漏和转移误差，留独立复测。污染比 D 低 10 dB 时，若能量相加，仍可偏高 0.41 dB。无界则标 mixed。",
                ),
                (
                    "探头位置",
                    "记离接收端的距离、方向、极化、人员与姿态。半波长约为 6.2 与 2.6 厘米，位置稍变就可能改变多径。保留复布误差。",
                ),
                (
                    "连续性",
                    "自动双频需要同步覆盖或准确调谐记录。丢样、切换、削顶、自发射或未恢复区间均记缺失，不能把慢扫反复填充成连续观测。",
                ),
            ]
        )
        + box(
            "做不到完整分离时",
            "不要拆改消费设备。只做被动监测，按上表降低结论范围。关机时段只说明另一个时刻的环境，不能回填图传运行时的背景。",
            "warn",
        ),
        "仪器按场次填写 calibration.csv。空口无主动干扰试验。实际飞行安全和设备操作以厂商说明及当地法规为准。",
    )
    page(
        "15   /   数据接入",
        "四张表把屏幕、时钟和功率连起来",
        "运行初始化命令获得空表。每场一个目录、同一 run_id。毫秒使用真实时间轴，CSV 为 UTF-8 逗号分隔。视频与 RF 两个零点允许不同。",
        code("node dist/o4.mjs init new-session")
        + table(
            ["文件", "填什么", "质检与约束"],
            [
                [
                    "runs.csv",
                    "机型、固件、场地日、分区、模式、时长、监测类型、误差界。",
                    "核对增强图传。只在完整复核后将 reviewed 改成 1。background 的 S 误差留空。",
                ],
                [
                    "sync.csv",
                    "video_ms 与 rf_ms 成对直视标记。",
                    "两轴均递增，检查拟合残差和标记误差。",
                ],
                [
                    "events.csv",
                    "start_video_ms、end_video_ms、事件与 review。",
                    "视频时间半开区间。确认用 confirmed，存疑用 uncertain。无事件保留表头。",
                ],
                [
                    "rf.csv",
                    "每个 RF 时间格的实际中心和带宽、S、D、N 及质量。",
                    "功率为同一参考面的 dBm。ok 行为 0.1–20 ms。按时间升序，无重叠。",
                ],
            ],
            "wrap",
        )
        + h("只有各频箱的 PSD 时，用监测仪适配器")
        + code(
            "python3 tools/o4_monitor.py examples/o4/synthetic-monitor.csv demo-rf \\\n  --run SIM --bounds 1 0.5 1 1 --trace 0 100 --rx-duty 0.6"
        )
        + p(
            "上面是合成演算。真实记录换用 monitor-template.csv 的列，频率与带宽为 MHz，背景与仪器本底为 dBm/Hz。四项误差界依次为背景、本底、传递与滤波、参考 N。没有独立 S 时加 --background-only。"
        )
        + p(
            "核对 bounds.csv 和 monitor_audit.json，把最低 D 误差建议与其他不确定性一起计入 runs。不得为通过检查而下调误差。对同一通带，频谱和 D 回放二选一。"
        )
        + box(
            "留住失败样本",
            "质量可标 gap、clipped、own、mixed、missing_s、unknown 或 cal_error。一整场都不可用也要保留计划行和空洞。脚本不能从未分离的 RSSI 还原出 S 与 I。",
        ),
        "完整列名和单位见 docs/o4.md 第 5 节。实测画面和射频文件只在本地处理。",
    )
    page(
        "16   /   正式验证",
        "按事件数量安排验证，别只看总时长",
        "每款机型、每种固件与模式各做一批。先写明主终点、可接受误报、停止规则和预期样本量。试采只用于检查测量与预估工作量，不能放入正式测试。",
        stats(
            [
                ("30 组", "站点日 · 每组 3 对布置"),
                ("180 场", "每场 180 秒"),
                ("9 小时", "约 405 GB · 100 Mbit/s"),
            ]
        )
        + table(
            ["分区", "站点日", "场次", "净时长", "允许用途"],
            [
                ["train", "12", "72", "3.6 h", "拟合参数、标准化"],
                ["cal", "6", "36", "1.8 h", "按事前预算选预警阈值"],
                ["test", "12", "72", "3.6 h", "封存后揭盲，每频段约 1.8 h"],
            ],
            "dense",
        )
        + small(
            "同站同日不能拆组。尽可能让盲测使用未见地点、更晚日期和另一个设备个体。安静、普通、自然繁忙环境在各分区提前分配。每场直视标记建议第 2、45、90、135、178 秒。"
        )
        + h("先问三个样本量问题")
        + paragraph_steps(
            [
                (
                    "观测零次能排除多少风险？",
                    "按平稳泊松假设，在 T 小时内观察零次的单侧 95% 发生率上限为 2.996 / T。12 分钟约 15 次/h。单频测试 1.8 小时零误报，仍允许约 1.66 次/h。",
                ),
                (
                    "出现 30 次要多久？",
                    "每有效小时一次，期望 30 次约需 30 h。按恒定泊松率、90% 覆盖，要有九成把握达到 30 次，单频约需 37.3 有效小时。工作台可改假设。",
                ),
                (
                    "30 次足以报告精确召回吗？",
                    "以预期召回 0.8、95% 正态近似、半宽 0.10 估算，约需 62 个独立起点。同一站点日内的相关性还会增加需求。",
                ),
            ]
        )
        + box(
            "扩样规则要在看分数之前写下",
            "9 小时只是一批起始方案。由独立人员核对标签数量，按预设规则补充站点日或报告不足。切勿以看到显著改善为停止条件。",
            "warn",
        ),
        "每批上限为 2,000 场、总时长 24 h。按 docs/o4.md 第 6.4 节封存并合并多个独立测试批次。",
    )
    page(
        "17   /   故障预警",
        "留下预测，再揭开真实标签",
        "每类事件单独预测下一秒中是否出现新起点。预警只用过去已经结束的射频记录，不使用正在发生的画面、未来频率或故障之后的量。",
        axis()
        + table(
            ["模型", "逐步添加的观测", "用它回答的问题"],
            [
                [
                    "prior",
                    "训练数据中未来一秒的发生率。",
                    "只按总体风险能做到什么程度？",
                ],
                [
                    "signal",
                    "频段、通带、切换、S 的历史。",
                    "仅靠期望信号和调谐有多大作用？",
                ],
                ["average", "再给 N、平均 D 和功率比。", "平均背景是否有额外价值？"],
                [
                    "burst",
                    "再给峰均差、近期变化、越线比例、最长持续时间和误差敏感性。",
                    "突发结构能进一步降低误差吗？",
                ],
            ],
            "dense wrap",
        )
        + small(
            "背景模式没有 S。信号组只看调谐信息，平均组使用 D/N。5 dB 和 6 dB 是构造特征的刻度。模型未获得 DJI 的真实工作阈值。"
        )
        + h("先用开发分区训练，测试集不提供标签")
        + code(
            "python3 tools/o4_join.py batch-dev sessions/dev/*\nnode dist/o4.mjs fit batch-dev result-dev 6\npython3 tools/o4_join.py batch-blind sessions/test/* --blind\nnode dist/o4.mjs blind batch-blind result-dev/report.json locked"
        )
        + p(
            "把 locked/commit.json 的 SHA-256 摘要、程序版本、方案与时间交由独立人员保管。外部保管防止事后更换。复核后只加事件和 reviewed 标志，其余数据保持原序和原值。"
        )
        + code(
            "python3 tools/o4_join.py batch-reviewed sessions/test/*\nnode dist/o4.mjs reveal batch-reviewed locked final-report"
        )
        + small(
            "缺测后重建完整 2 秒历史。未来标签窗接触未知区间或越界则排除。时钟为事后校正，实时性能需另测。"
        ),
        "浏览器四表导入可先检查流程。正式评估使用分离的封存、复核与揭盲命令。",
    )


def link(url, title):
    return f'<a href="{esc(url)}" target="_blank" rel="noopener noreferrer">{esc(title)}</a>'


def endpages():
    page(
        "18   /   判读",
        "什么时候才算预测得准？",
        "现在四类实机端点都没有可报告的准确率。建议先把“未来一秒开始卡顿”列为主问题，其他类别各自报告。开始正式采集前，结合使用成本确定门槛。",
        table(
            ["检查项目", "建议的预先判据", "为何重要"],
            [
                [
                    "数据覆盖",
                    "每机型、每频段有效覆盖 ≥90%。至少 8 个独立测试组、30 个可评分起点并有阴性。",
                    "减少只在好测场景下报告成绩的偏差。起点数只是一道最低门槛。",
                ],
                [
                    "概率增量",
                    "ΔBrier = burst − average。按站点日配对重抽，95% 区间上端低于零。",
                    "比较相同起点和窗口，回答突发结构有无额外价值。",
                ],
                [
                    "告警成本",
                    "预设预算例为每小时最多 6 次误报。报告实际误报/h 和上限。",
                    "由定阈值集选操作点。同一阈值用于测试频段。",
                ],
                [
                    "可用预警",
                    "示例目标为全部起点召回 ≥80%，提前量中位 ≥250 ms。另报可评分召回和提前量 P10。",
                    "无法评分的起点也影响用户。临界命中按对时误差另列。",
                ],
                [
                    "校准与稳健性",
                    "检查 AP、发生率、可靠性分箱、ECE、对数损失和各组差异。",
                    "小样本和稀有事件下，整体正确率容易掩盖漏报。",
                ],
            ],
            "dense wrap",
        )
        + h("三个结果不能用零替代")
        + paragraph_steps(
            [
                (
                    "没有可训练的阳性",
                    "训练和定阈值集各需 5 个可评分起点、来自至少 2 个有事件的组，另需阴性。某类不足就保留空值。",
                ),
                (
                    "没有合格阈值",
                    "定阈值的有效时长乘每小时预算须 ≥1，预算为 6 时至少 600 s。若无合格阈值，不宣称零误报。",
                ),
                (
                    "没有稳定证据",
                    "组数不足、重抽样退化或测试范围过窄时，只展示探索数字。要作性能保证，还需区间界限达标和新设备独立验证。",
                ),
            ]
        )
        + h("把来不及反应的命中单独看")
        + p(
            "以全部已标起点为分母，计算 usefulRecall。只有名义提前量扣除对时误差后仍达 250 ms，且加上误差后仍在 1 秒内，才计入分子。缺 RF 的场次也保留在总召回分母。"
        )
        + box(
            "检查输出",
            "先读 audit.csv 的缺测与时钟，再核对 metrics-fixed.csv 的分频指标及 report.json 的区间。固定与自动模式分开。预测改善不代表干扰的因果效应。",
            "blue",
        ),
        "所有门槛均为研究方案示例，没有 DJI 官方安全含义。不要依据预警安排飞行距离或降低安全余量。",
    )

    def fcc(id):
        return link(member(exhibits, exhibit_id=str(id))["url"], id)

    def uri(index):
        return sources[index]["入口"]

    page(
        "19   /   证据索引",
        "从原始材料复算到表格",
        "蓝色文字可点击。完整包保存以下来源的入口、文件校验值、计算脚本、逐行摘要与试验方案。受访问限制的目录只作线索。",
        h("设备规格与实机研究")
        + table(
            ["材料", "阅读位置"],
            [
                [
                    "厂商规格",
                    "　".join(
                        link(uri(i), name)
                        for i, name in enumerate(
                            ["DJI Air 3", "DJI Air 3S", "DJI RC 2"]
                        )
                    )
                    + "　"
                    + link(
                        "https://developer.dji.com/doc/mobile-sdk-tutorial/en/",
                        "MSDK 受支持机型",
                    ),
                ],
                [
                    "用户手册",
                    link(uri(5), "Air 3 v1.6")
                    + " 第 51、84、93、101、106、115 页。"
                    + link(uri(6), "Air 3S v1.0")
                    + " 第 44、84 页。"
                    + link(uri(7), "RC 2")
                    + " 第 19 页。",
                ],
                [
                    "Air 3 实测",
                    link(
                        "https://doi.org/10.17770/etr2025vol5.8486",
                        "Andonov 与 Shterev，2025",
                    )
                    + " 图 7–9、12。2.4 GHz 频谱观察，缺绝对参考与画面故障真值。",
                ],
                [
                    "公开数据集",
                    link("https://doi.org/10.11999/JEIT260889", "虞涛菘等，2026")
                    + "，"
                    + link(
                        "https://doi.org/10.57760/sciencedb.j00173.00094",
                        "DroneRFc-MM 登记",
                    )
                    + "。Air 3 外部观测。",
                ],
            ],
            "dense wrap",
        )
        + h("FCC 检测原件镜像与报告印刷页")
        + table(
            ["设备", "2.4 GHz 附件", "5.8 GHz 附件", "查表示例"],
            [
                [
                    "Air 3",
                    fcc(6642608) + " / " + fcc(6642609),
                    fcc(6642854) + " / " + fcc(6642855),
                    "379、389、399 及 300、310、320",
                ],
                [
                    "Air 3S",
                    fcc(7666819) + " / " + fcc(7666820),
                    fcc(7667421) + " / " + fcc(7667422),
                    "138–146 及 260–276",
                ],
                ["RC 2", fcc(6643246), fcc(6643456), "344 及 418"],
            ],
            "dense",
        )
        + h("两项 NIST 公开观测")
        + p(
            link(sweep["doi"], "工业扫频 T44S3N")
            + "（2015 年观测）与 "
            + link(iq["doi"], "Wi-Fi I/Q mds2-2731")
            + "（配置 1）。技术细节见 "
            + link(iq["note"], "NIST TN 2237")
            + "。两套资料都没有 DJI 屏幕端点。"
        )
        + code(
            "python3 tools/o4_verify.py\npython3 tools/o4_iq.py --replay --out run/check\npython3 tools/o4_shape.py --replay --out run/check"
        )
        + small(
            f"以上可离线核算已有功率表。共索引 {len(sources)} 条来源记录，含 {len(exhibits)} 个检测附件。主分析和两项补充分别记录 {len(manifest)}、{len(read('docs/o4_long_sources.csv'))} 和 {len(read('docs/o4_blocks_sources.csv'))} 个区间。原文件重新提取见 docs/o4.md 第 7 节。"
        ),
        "版本 1.1　·　资料核对 2026-12-25　·　来源为公开资料和本项目独立计算。",
    )
    checklist = [
        (
            "开机前",
            [
                "场地授权与人员安全已确认。设备断电拆桨、固定、通风，可随时停止。",
                "机型、设备别名、固件、Fly 版本、地区、预览帧率和试验分区已登记。",
                "附件、电池、存储和时钟已检查。无飞行、无主动干扰、无强制失联。",
            ],
        ),
        (
            "开录前",
            [
                "已核对增强图传、频段、中心、带宽和色深。未知项不根据计划猜填。",
                "原靶、回传和状态栏均看清，10 秒自检正常。外摄帧率和真实倍速已核对。",
                "射频如启用，参考面、校准、分离、固定增益和直接可见的有线灯均已确认。",
            ],
        ),
        (
            "录制中",
            [
                "试采每段 60 秒，有 RF 时尝试在 2、15、30、45、58 秒作出直接标记。",
                "正式每段 180 秒，改用 2、45、90、135、178 秒。登记实际边沿。",
                "记录切换、遮挡、反光、过载、告警与暂停。出现异常按安全流程停止。",
            ],
        ),
        (
            "收工后",
            [
                "保存设置、原片、质量日志和校准复查，所有失败场次保留。备份并计算摘要。",
                "每场单独复核，核对 run_id 和完整片长。疑点交第二人，未知留空或标记。",
                "盲测标签已隔离。普通试采已导出进度 JSON、排程和所需 CSV。",
            ],
        ),
    ]
    page(
        "20   /   可单页打印",
        "现场检查单　｜　Air 3 系列与 RC 2",
        "站点代号 __________________　日期 _______________　场次 ____________________",
        "".join(
            h(k)
            + "".join(
                '<div class="tick"><i></i><span>' + item + "</span></div>"
                for item in items
            )
            for k, items in checklist
        )
        + '<div class="lines">布置 / 实际通带 _________________________________________________________________<br>异常与处置 ____________________________________________________________________<br>操作者 __________________　复核者 __________________　原片别名 _________________</div>'
        + box(
            "先检查可判读性",
            "无法核实频段仍可保留录像。不能分离背景就不填写独立 I。没有对时证据不作预警盲测。",
        ),
        "可打印本页，每个站点日按排程留存。现场设置与时间仍需同步填入原始记录。",
    )
    notice = (DOC / "licenses/nist.txt").read_text("utf-8")
    assert "NIST MAKES NO WARRANTY" in notice and len(notice) > 2000
    page(
        "附录   /   来源声明",
        "公开数据署名与使用条件",
        "AirLink 对美国国家标准与技术研究院（NIST）数据做了选段、能量积分、归一化和统计分析。计算与解释由本项目负责。以下为使用声明及修改记录。",
        p(
            "Stefan Tschimben, Siddhartha Subray, Aric Sanders and Adam Wunderlich (2022). "
            + link(
                iq["doi"],
                "Wi-Fi and Bluetooth I/Q Recordings in the 2.4 GHz and 5 GHz Bands with Low-Cost Software Defined Radios",
            )
            + " (v1.3.2). National Institute of Standards and Technology. "
            + link(sweep["doi"], "Industrial wireless measurements, T44S3N")
            + ".",
            "en",
        )
        + '<div class="en">'
        + "".join(p(esc(t)) for t in notice.splitlines() if t.strip())
        + "</div>"
        + small(
            "原始射频记录与第三方报告未收入软件包。数据授权与其他引用见 THIRD_PARTY_NOTICES.md 及 "
            + link("https://www.nist.gov/open/license", "NIST 使用条款")
            + "。"
        ),
        "请保留本页与软件包中的署名声明。AirLink 是独立研究工具。",
    )


CSS = """
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#dae6e8;color:#253e54;font:15px/1.55 "Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif;
 font-variant-numeric:tabular-nums;font-feature-settings:"palt" 0;letter-spacing:0}
.sheet{width:210mm;height:296.8mm;background:white;position:relative;margin:16px auto;padding:37px 55px 38px;break-after:page}
.sheet:last-child{break-after:auto}
a{color:#2055a1;text-decoration:underline;text-underline-offset:2px}
header,footer{display:flex;align-items:center;justify-content:space-between;color:#53687a;gap:12px}
header{border-top:4px solid #0d4c56;padding-top:11px;font-size:13px;letter-spacing:.6px;margin-bottom:19px}
header strong{font-size:13px;font-weight:700;letter-spacing:.65px;color:#08796f}
header em{display:inline-block;vertical-align:middle;width:16px;height:14px;border-left:4px solid #08796f;border-bottom:4px solid #08796f;transform:skew(-18deg);margin:-3px 10px 0 3px}
footer{position:absolute;bottom:32px;left:55px;right:55px;border-top:1px solid #c1d3d7;padding-top:9px;font-size:12px}
footer b{white-space:nowrap;color:#08796f;font-size:13px}
h1,h2,p,ul,ol{margin:0}
h1{font-size:30px;font-weight:800;line-height:1.31;letter-spacing:-.65px;color:#102842;margin:0 0 11px}
#p1 h1{font-size:40px;line-height:1.26;margin-bottom:12px}
h2{font-size:18px;line-height:1.34;color:#102842;margin:18px 0 8px}
.deck{font-size:16px;line-height:1.64;color:#425e70;margin:0 0 18px}
p{margin:9px 0}
.note{font-size:13px;line-height:1.58;color:#546979;margin:8px 0}
article>:last-child{margin-bottom:0}
ol{list-style:none;counter-reset:steps;padding:0;margin:8px 0 0}
li{position:relative;padding-left:35px;margin:12px 0}
li b{display:block;color:#103651;line-height:1.42;margin-bottom:2px}
li::before{position:absolute;top:0;left:0;counter-increment:steps;content:counter(steps);height:23px;width:23px;border-radius:12px;text-align:center;background:#dfeeea;color:#075e55;font-size:13px;font-weight:700;line-height:23px}
aside{margin:15px 0;padding:12px 15px;border-left:4px solid #08796f;background:#eff8f5;border-radius:0 6px 6px 0;font-size:14.5px;line-height:1.57}
aside b{color:#08665f;display:block;margin-bottom:3px}
.warn{background:#fff5eb;border-color:#b45523}
.warn b{color:#8e3b0d}
.blue{background:#edf4fc;border-color:#2357b0}
.blue b{color:#1a4e99}
table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.51;margin:12px 0}
td,th{border-bottom:1px solid #dce6ea;text-align:left;padding:8px 10px;vertical-align:top}
th{font-weight:700;color:#17495b;background:#e5eff2;border-bottom-color:#c4d6dc}
tbody tr:nth-child(even){background:#f6fafb}
td:first-child{font-weight:600;color:#19364e}
.wrap th:first-child,.wrap td:first-child{min-width:112px}
.num td:not(:first-child),.num th:not(:first-child){text-align:right}
.dense{font-size:13.3px}
.dense th,.dense td{padding:6.5px 9px}
svg{width:100%;height:auto;display:block;margin:13px 0 7px}
svg text{font-family:"Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif}
.stats{display:grid;grid-template-columns:repeat(3,1fr);margin:16px 0 19px;border-bottom:1px solid #d3e2e6;border-top:1px solid #d3e2e6;padding:12px 0}
.stats div{padding:0 10px 0 17px;border-left:1px solid #d3e2e6;display:flex;flex-direction:column;justify-content:center}
.stats div:first-child{padding-left:0;border:0}
.stats b{font-size:25px;color:#08796f;line-height:1.35}
.stats span{font-size:13px;color:#415e6e;margin-top:2px}
.eq{margin:14px 0;background:#102842;color:#fff;padding:14px 10px;text-align:center;font-size:15px;line-height:1.5;border-radius:6px;letter-spacing:.12px}
pre{font:13px/1.58 "Liberation Mono","DejaVu Sans Mono",monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#153e51;background:#eff4f6;border:1px solid #d5e0e5;padding:10px 14px;border-radius:6px;margin:11px 0}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.tick{display:flex;gap:10px;margin:9px 0;align-items:flex-start}
.tick i{width:15px;height:15px;border:1.3px solid #7793a3;border-radius:2px;flex:none;margin-top:5px}
.lines{margin:20px 0 12px;line-height:2.4}
#p8 td,#p8 th{padding:4px 8px}
#p8 h2{margin-top:12px}
#p8 table{margin:8px 0}
#p8 aside{margin-top:10px}
.en{font-family:"Liberation Sans",Arial,sans-serif;font-size:13.4px;line-height:1.41;overflow-wrap:anywhere}
.en p{margin:10px 0}
@media print{body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}.sheet{margin:0}}
"""


def compile_pages():
    assert not pages
    evidence()
    interference()
    temporal()
    acquisition()
    validation()
    endpages()
    continuous()
    matched()
    proxy_study()
    flight_check()
    doc = (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=820"><title>AirLink | Air 3 与 Air 3S 图传的实测边界、采集与盲测</title><style>'
        + CSS
        + "</style></head><body>"
    )
    for n, (tag, title, deck, content, foot) in enumerate(pages, 1):
        doc += f"""<section class="sheet" id="p{n}"><header><strong><em></em>AIRLINK　 /　 O4 实测与验证</strong><span>{tag}</span></header>
        <article><h1>{title}</h1><p class="deck">{deck}</p>{content}</article>
        <footer><span>{foot}</span><b>{n:02d}　/　{len(pages)}</b></footer></section>"""
    doc += "</body></html>\n"
    return doc


def publish():
    doc = compile_pages()
    target = DOC / "O4-Guide.pdf"
    with sync_playwright() as pw:
        exe = (
            os.environ.get("CHROMIUM")
            or shutil.which("chromium")
            or shutil.which("google-chrome")
        )
        browser = pw.chromium.launch(
            executable_path=exe, headless=True, args=["--no-sandbox"]
        )
        tab = browser.new_page(offline=True, viewport={"width": 900, "height": 1250})
        tab.emulate_media(media="print")
        tab.set_content(doc)
        tab.evaluate("() => document.fonts.ready")
        check = tab.evaluate("""() => [...document.querySelectorAll('.sheet')].map((s,i)=>{
        const rect=sel=>s.querySelector(sel).getBoundingClientRect();
        const side=[...s.querySelectorAll("article *")].filter(e=>e.getBoundingClientRect().right>rect("article").right+1).map(e=>[e.tagName,e.innerText?.slice(0,25)]);
        return {p:i+1,free:Math.floor(rect('footer').top-rect('article').bottom),side:side.slice(0,3),h:rect('article').height}
        })""")
        print(
            "Bottom padding (px):",
            " ".join(str(e["p"]) + "=" + str(e["free"]) for e in check),
        )
        bad = [e for e in check if e["free"] < 8 or e["side"]]
        if bad:
            print("Layout errors:", bad)
        assert not bad
        tab.pdf(
            path=target,
            print_background=True,
            prefer_css_page_size=True,
            tagged=True,
            outline=True,
        )
        browser.close()
    (DOC / "O4-Guide.html").write_text(doc, encoding="utf-8")
    reader = PdfReader(target)
    assert len(reader.pages) == len(pages)
    annotations = 0
    for i, s in enumerate(reader.pages):
        content = s.extract_text()
        assert (
            len(content) > 175 and "AIRLINK" in content and "\ufffd" not in content
        ), (i + 1, len(content), content[:30])
        annotations += len(s.get("/Annots", []))
    assert annotations >= 18
    print(
        "Page count", len(pages), "links", annotations, "bytes", target.stat().st_size
    )


def numeric():
    """Publish numeric references with more precision and data exclusions."""
    lines = []

    def add(s):
        lines.append(s.strip() + "\n")

    def grid(header, data):
        body = [
            "|" + "|".join(header) + "|",
            "|" + "|".join(["---"] * len(header)) + "|",
        ]
        for values in data:
            assert len(values) == len(header)
            body.append("|" + "|".join(map(str, values)) + "|")
        add("\n".join(body))

    add("# O4 实证附表　｜　哪些误差已经测到")
    add(
        "核对日期 2026-12-25。[实测与采集手册](O4-Guide.pdf)　[方法与复算](o4.md)　[来源和边界](o4_sources.csv)　[检索记录](o4_queries.csv)"
    )
    add(
        f"本次可用的 Air 3 / Air 3S 加 RC 2、明确双频工作点、同步射频与故障真值为 **0 场**。下文不报告 DJI 视频故障准确率。{len(refs)} 次目录与网页请求中 {sum(r['status'] == '200' for r in refs)} 个返回 HTTP 200，包含重复、非相关及无可解析命中。来源索引共 {len(sources)} 条，另附 NIST 的每个读区间与内容摘要。"
    )
    add("## 1　发射端的两种不同检查")
    add(
        f"三个设备共 {lab['rows']} 条双端口传导功率、{lab['widths']} 条发射带宽及 {lab['antennaRows']} 条天线资料。以下是 20 MHz 共同测试点的端口总功率（dBm）。Air 3S 列取九组合中位数和最小至最大范围，RC 2 只列发射。"
    )
    grid(["中心 MHz", "Air 3", "Air 3S", "RC 2"], bandRows())
    add("### 同一认证样机内，移出整组发射端口")
    grid(
        [
            "频段 GHz",
            "模式 MHz",
            "读数",
            "频段和带宽 MAE",
            "再给中心 MAE",
            "再给中心 RMSE",
            "最大绝对误差 dB",
        ],
        [
            [
                v["band"] or "合计",
                v["bw"] or "全部",
                v["constant"]["n"],
                fmt(v["constant"]["mae"], 4),
            ]
            + [fmt(v["frequency"][k], 4) for k in ("mae", "rmse", "max")]
            for v in lab["check"]
        ],
    )
    add(
        "MAE、RMSE 均为 dB。每个留出对象是天线端口组合，频率已在其他组合中测过。没有留出新整机、姿态或场地。同一频点的中位数汇总可作为发射预算先验。"
    )
    add("### 跨机型的匹配点")
    grid(
        [
            "模式 MHz",
            "同编号匹配数",
            "匹配组合 MAE",
            "匹配组合最大差",
            "改用 Air 3S 组合中位 MAE",
        ],
        [
            [
                v["bw"] or "全部",
                v["matched"]["n"],
                fmt(v["matched"]["mae"], 4),
                fmt(v["matched"]["max"], 4),
                fmt(v["median"]["mae"], 4),
            ]
            for v in lab["transfer"]
        ],
    )
    add(
        "每款整机的天线分布和功控可能不同。不能假定同编号就是同一辐射方向。另将天线表每个内部频点轮流留出，在 dBi 域按相邻点线性插值。"
    )
    grid(
        ["设备", "插值点", "标称常数 MAE", "插值 MAE", "插值最大误差 dB"],
        [
            [
                r["model"] or "总计",
                r["rated"]["n"],
                fmt(r["rated"]["mae"], 4),
                fmt(r["linear"]["mae"], 4),
                fmt(r["linear"]["max"], 4),
            ]
            for r in lab["antennaCheck"]
        ],
    )
    add(
        "Air 3 的插值未优于额定常数。天线表不含现场姿态对应增益。[认证附件](o4_exhibits.csv)　[功率原表摘录](../results/o4_power.csv)　[相同配置比对](../results/o4_transfer.csv)　[天线误差](../results/o4_antenna_holdout.csv)"
    )
    add("## 2　工业场地扫频")
    add(
        f"[NIST 工业测量](https://doi.org/10.18434/T44S3N)，{times(sweep['nRows'])} 扫。每测点、每频段依次取 001–003 文件。20 MHz 的低中高位置在同一扫内相关。表中样本数为通道功率读数。每类误差单位 dB。"
    )
    grid(
        ["第二文件", "读数", "全段均分 MAE", "本地修正 MAE", "异地修正 MAE"],
        [
            [k, z["flat"]["n"]]
            + [fmt(z[i]["mae"], 4) for i in ("flat", "fitted", "foreign")]
            for k, z in zip(bands, sweep["stats"])
        ],
    )
    grid(
        [
            "第三文件",
            "读数",
            "均分",
            "20 MHz 箱",
            "5 MHz 箱",
            "1 MHz 箱",
            "前一轮 5 MHz 箱",
            "前一轮 5 MHz P95",
        ],
        [
            [k, z["flat"]["n"]]
            + [fmt(z[i]["mae"], 4) for i in ("flat", "20", "5", "1", "stale5")]
            + [fmt(z["stale5"]["p95"], 4)]
            for k, z in zip(bands, sweep["resolution"])
        ],
    )
    add(
        "除最后列外为平均绝对误差。所有方案都给定当前全带总功率。前一轮是使用上次扫频的相对谱形。组内重建精度不等于实时预测能力。详见[文件清单](o4_sweep_sources.csv)、[按测点误差](../results/o4_resolution_site.csv)与[逐扫相对量](../results/o4_sweep.csv)。"
    )
    valid = [r for r in manifest if r["valid"] == "1"]
    bad = [r for r in manifest if r["valid"] == "0"]
    add("## 3　短片段的时频检验")
    add(
        f"[NIST mds2-2731](https://doi.org/10.18434/mds2-2731) 的配置 1，4 个文件各 {iq['total']} 个位置，时间顺序前 {iq['train']} 项训练，其余核验。已获取 {len(manifest)} 个 100 ms 片段，原始读区间共 {sum(int(r['nbytes']) for r in manifest) / 1e9:.3f} GB。主分析保留 {len(valid)} 段，训练和时间留出分别为 {nfit / 10:.1f} 与 {ntest / 10:.1f} 秒的分散观测。不是一条连续轨迹。各文件训练分位单独确定。初步程序调试只用过每文件前 69 条的探索性切分。当前完整时间切分的末 60 条与其分开。"
    )
    if bad:
        add(
            f"质量检查整段排除 {len(bad)} 段。其中偏移 900 ms 的有 {sum(r['offset_ms'] == '900' for r in bad)} 段，最长连续全零复样本为 {min(int(r['longest_zero_pairs']) for r in bad)}–{max(int(r['longest_zero_pairs']) for r in bad)} 对。未将缺样补为噪声或空闲。保留与剔除的记录都在[原始范围清单](o4_iq_sources.csv)，功率在[相对能量](../results/o4_iq_trace.csv)，每值为 dB 的 100 倍。"
        )
    grid(
        [
            "位置",
            "训练/留出",
            "Q10 dBr",
            "训练高能量",
            "留出高能量",
            "留出段内占比 P05–P95",
            "Hann 平均绝对变化 dB",
        ],
        [
            [
                a,
                f"{r['valid_fit']}/{r['valid_test']}",
                fmt(r["train_q10_dBr"]),
                pct(r["fit_fraction"], 2),
                pct(r["test_fraction"], 2),
                pct(r["clip_fraction"][0]) + "–" + pct(r["clip_fraction"][2]),
                fmt(sum(float(z["hann_change_mae_dB"]) for z in vals) / len(vals), 3),
            ]
            for a, r in zip(arm_names, records)
            for vals in [[z for z in valid if z["file"] == r["file"]]]
        ],
    )
    add(
        "dBr 基于归一化的复信号单位幅度。Hann 列以同一组合全部有效段比较窗函数，含处理差异，不能当作绝对功率不确定度。0.1 ms 单格越过训练 Q10+6 dB 判为高能量。"
    )
    add("### 时间聚合与高低分类")
    grid(
        [
            "位置",
            "积分 ms",
            "MAE dB",
            "P95 dB",
            "低改高",
            "高改低",
            "总分歧",
            "合成高能量",
        ],
        [
            [a, str(x["step_ms"]), fmt(x["mae_dB"], 3), fmt(x["p95_dB"], 3)]
            + [
                pct(x[k], 2)
                for k in ("low_to_high", "high_to_low", "disagreement", "busy")
            ]
            for a, r in zip(arm_names, records)
            for x in r["resolution"]
        ],
    )
    add(
        "低改高 / 高改低均以全部留出 0.1 ms 格为分母。输入相对线性功率均值只改变表示分辨率。"
    )
    add("### 1 ms 后高能量单格的 Brier，越低越好")
    grid(
        [
            "位置",
            "常数",
            "沿用当前",
            "一步迭代",
            "直接 1 ms",
            "加持续时长",
            "时长减直接",
            "配对 95% 区间",
        ],
        [
            [a]
            + [
                fmt(q[k], 5)
                for k in (
                    "prior",
                    "persist",
                    "markov",
                    "direct",
                    "age",
                    "age_minus_direct",
                )
            ]
            + [ci(q, "age_minus_direct")]
            for a, r in zip(arm_names, records)
            for q in [forecast_for(r)]
        ],
    )
    add(
        "保持每条 100 ms 记录的边界，前后记录不相接。每文件 54 个留出片段，每段 990 个关联的预测目标。按原始记录序号整除 5 分组，成对重抽 2000 次。区间未校正多重比较，不能跨场地外推。"
    )
    add("### 只搬运持续时长规律，不搬运门限")
    grid(
        ["目标位置", "本地", "同频另一位置", "同位置另一频段", "另一位置另一频段"],
        [
            [a]
            + [
                fmt(member(r["transfer"], horizon_ms=1, transfer=mode)["brier"], 5)
                for mode in (
                    "local",
                    "other_position",
                    "other_band",
                    "other_position_and_band",
                )
            ]
            for a, r in zip(arm_names, records)
        ],
    )
    add(
        "只用来源文件训练期的状态规律。在目标位置保留当地基线，目标标签不参与参数选择。各频段分时，位置间仪器可能也不同。表现下降不能单独归因于距离或频率。"
    )
    add("### 给定同一 0.1 ms 内的 30 MHz 总功率，重建中心 20 MHz")
    grid(
        [
            "位置",
            "均分 MAE",
            "固定比例",
            "两档",
            "借另一位置两档",
            "两档减均分的 95% 区间",
        ],
        [
            [a]
            + [
                fmt(x[k + "_mae"], 4)
                for k in ("flat", "constant", "conditional", "transfer")
            ]
            + [f"[{x['ci_low']:.4f}, {x['ci_high']:.4f}]"]
            for a, r in zip(arm_names, records)
            for x in [shape_for(r)]
        ],
    )
    add(
        "单位 dB。比例根据训练期相对能量估计。比均分好并不说明可以准确还原遥控器滤波。其他理想通道与偏移见[频域分配结果](../results/o4_iq_shape.csv)。"
    )
    add("### 换高能量定义时，改进不一定保持")
    grid(
        [
            "位置",
            "相对 Q10(dB)",
            "留出高能量",
            "1 ms 分歧",
            "直接 Brier",
            "加持续时长 Brier",
        ],
        [
            [
                a,
                x["margin_dB"],
                pct(x["test_fraction"], 3),
                pct(x["err_1ms"], 2),
                fmt(x["direct_1ms"], 6),
                fmt(x["age_1ms"], 6),
            ]
            for a, r in zip(arm_names, records)
            for x in r["sensitivity"]
        ],
    )
    add(
        "例如 +15 dB 时，2.4 室外的时长模型比直接预测稍差，5.8 室外没有阳性。没有事件时 0 分不能支持告警能力。不同门限下阳性率不同，不按最低 Brier 选门限。"
    )

    add("## 4　额外留出的 900 ms 连续验证")
    long = load("src/o4_long.json")
    ranges = read("docs/o4_long_sources.csv")
    nseries = sum(len(x["series"]) for x in long)
    add(
        f"补充分析在主分析完成后确定，未改动主分析的训练、阈值、留出结果或排除规则。在主方案后 60 条位置中，每个文件有 6 次选定 [900,1000) ms 的记录被剔除。对这 24 个时间点的前 [0,900) ms 另作样本外检查。额外取 {len(ranges)} 个区间、{sum(int(x['nbytes']) for x in ranges) / 1e9:.3f} GB，整段合格 {nseries} 条，共 {nseries * 0.9:.1f} 秒。来源为同一采集任务，不能算作独立新地点。"
    )
    add(
        "把训练 Q10+6 dB 应用到连续记录。每条从起点无重叠分窗，分别用 60 fps、30 fps、100 ms 和 250 ms。前两者精确按每秒 60、30 等分。将 0.1 ms 格按三等分权重放入窗口，不新增观测。250 ms 留下 3 个完整窗，末 150 ms 不计。"
    )
    add(
        "比较每窗高能量持续比例的一阶 Wasserstein 距离 W₁，单位为占比的百分点。常数为训练占比。两状态按平稳初态和一步转移率做精确计数递推。独立拼接从原有 100 ms 训练块等概率取样，按每窗的起点相位对相关块的计数分布做精确卷积。两种随机模型均无需蒙特卡洛近似。W₁ 越小表示在这个目标统计量上越接近。Δ 为拼接减两状态。"
    )
    grid(
        [
            "测点",
            "时间窗",
            "完整窗",
            "实测 P95",
            "常数 W₁",
            "两状态 W₁",
            "拼接 W₁",
            "Δ",
            "每次少一条记录的 Δ 范围",
        ],
        [
            [a, s["window"], s["n"], pct(s["observed_p95"], 1)]
            + [fmt(s[k] * 100, 2) for k in ("constant", "markov", "block", "delta")]
            + [f"{s['omit_min'] * 100:+.2f} 至 {s['omit_max'] * 100:+.2f}"]
            for a, d in zip(arm_names, long)
            for s in d["stats"]
        ],
    )
    add(
        "同一时间点内的各窗有关联，不能当作独立样本。每次去掉一个完整 900 ms 片段得到敏感性范围，不能称为置信区间。与一帧、250 ms 对齐只是时间尺度一致，没有同步视频或接收门，不能计为丢帧或卡顿。[补充范围](o4_long_sources.csv)　[相对功率](../results/o4_long_trace.csv)　[全部输出](../results/o4_long.csv)"
    )
    matched_text(add, grid)
    proxy_text(add, grid)
    add("## 7　如何核对和引用")
    add(
        "运行 `python3 tools/o4_verify.py`，程序按独立表达式核对选定指标，从随包能量复算时间、频谱和长窗表格，再核对 SHA-256。[核查结果](../results/o4_verification.json) 属于算术与文件一致性验证，平台尚无实机事件成绩。计划在 [examples/o4](../examples/o4/) 内，试采不进正式训练。"
    )
    add(
        "频谱资料来自 NIST。处理包括选段、能量积分、归一化、量化和统计比较。修改日期为 2026-12-25。NIST 没有为本模型背书。[NIST 数据声明](licenses/nist.txt) 与[完整引用](../THIRD_PARTY_NOTICES.md)随附。"
    )
    (DOC / "o4-data.md").write_text("\n".join(lines), encoding="utf-8")


def continuous():
    long = load("src/o4_long.json")
    nseries = sum(len(x["series"]) for x in long)
    rows = [r["stats"][-1] for r in long]
    better = sum(r["delta"] < 0 for r in rows)
    page(
        "21   /   补充检验",
        "把短片段拼起来，还能代表长干扰吗？",
        "在主分析后另取连续 900 ms 的记录，检查 100 ms 训练块重抽后，每个完整时间窗内的高能量占比分布是否仍接近实际观测。模型和高能量门限保持不变。",
        stats(
            [
                (f"{nseries} 条", "额外留出 · 每条连续 900 ms"),
                (f"{nseries * 0.9:.1f} 秒", "分散记录的总时长"),
                ("18 窗", "每个测点的完整 250 ms 窗"),
            ]
        )
        + small(
            "主分析中选到最后 100 ms 且因此剔除的留出时间点，各取这一秒的前 900 ms。旧片段仍排除。每测点 6 条，不涉及主分析的训练或有效核验区间。"
        )
        + h("实测与模型之间的距离 · 占比的百分点，越小越好")
        + table(
            ["测点", "60 fps", "30 fps", "100 ms", "250 ms"],
            [
                [name]
                + [
                    f"{100 * d['markov']:.2f} / {100 * d['block']:.2f}"
                    for d in r["stats"]
                ]
                for name, r in zip(arm_names, long)
            ],
            "dense num",
        )
        + small(
            "每格左侧为平稳两状态模型，右侧为独立拼接。用一阶 Wasserstein 距离比较分布。每个 0.1 ms 功率格按真实重叠时长分给各帧。250 ms 只取三窗，末尾 150 ms 排除。"
        )
        + h("看 250 ms 时，去掉一条长记录会怎样？")
        + table(
            ["测点", "占比 P95", "拼接减两状态", "每次删一条后的差值范围"],
            [
                [
                    name,
                    pct(x["observed_p95"]),
                    f"{100 * x['delta']:+.2f}",
                    f"[{100 * x['omit_min']:+.2f}, {100 * x['omit_max']:+.2f}]",
                ]
                for name, x in zip(arm_names, rows)
            ],
            "num dense",
        )
        + p(
            f"负差值有利于独立拼接。四组中有 {better} 组在 250 ms 窗下更接近观测。每次删一条完整记录的范围只描述小样本敏感性，不能给出跨场地的置信度。"
        )
        + box(
            "时间尺度对齐仍然缺少真实画面",
            "工作台“干扰检验”中选择“900 ms 连续观测”，能逐段浏览 60 或 30 fps 的时间窗。高能量占比不会直接转换成卡顿率，仍要同步核对播放和解码状态。",
            "warn",
        ),
        "NIST mds2-2731 同一采集任务的额外区间　·　详见 docs/o4-data.md 第 4 节。",
    )
    pages[-1], pages[-2] = pages[-2], pages[-1]


def matched_text(add, grid):
    study = load("src/o4_blocks.json")
    arms = study["files"]
    add("## 5　只改变训练片段的拼接长度")
    add(
        "补充检验之后，先写下[对照方案](o4_block_protocol.md)和[摘要](../results/o4_protocol.sha256)，再取另外的 500 ms 片段。未作外部注册或独立场地验证。训练与留出分别来自较早和较晚的时段。二者与前两项分析没有字节重合，但部分留出时刻同一秒的后半段已用于主检验。沿用原来的每文件门限和剔除规则，500 ms 内任一子段失败则整条排除。"
    )
    add(
        "早期每条记录保留 500 ms 整段，或拆成五个 100 ms 的块再独立抽取。两种方法依赖相同的训练功率。高能量占比的边际分布按时间窗的相位精确计算。距离为占比的百分点。Δ 等于整段减拆段，负值支持保留整段。60、30 fps 和 100 ms 均能整分 100 ms，差值应为零。"
    )
    grid(
        [
            "测点",
            "时间窗",
            "训练 / 留出条数",
            "留出窗",
            "训练占比",
            "留出占比",
            "常数 W₁",
            "两状态 W₁",
            "拆段 W₁",
            "整段 W₁",
            "Δ",
            "每次少一条留出记录的 Δ 范围",
        ],
        [
            [
                name,
                r["window"],
                f"{r['train']} / {r['test']}",
                r["windows"],
                pct(r["train_mean"]),
                pct(r["test_mean"]),
            ]
            + [
                fmt(r[k] * 100, 3)
                for k in ("constant", "markov", "short", "long", "delta")
            ]
            + [f"{r['omit_min'] * 100:+.3f} 至 {r['omit_max'] * 100:+.3f}"]
            for name, u in zip(arm_names, arms)
            for r in u["stats"]
        ],
    )
    rows = [u["stats"][-1] for u in arms]
    assert all(r["window"] == study["primary"] for r in rows)
    add(
        f"事先选定的 250 ms 窗，四组等权平均差值 **{100 * study['mean_delta']:+.3f} 个百分点**。去掉任一条留出记录仍支持长块的有 {sum(r['omit_max'] < 0 for r in rows)} 组，仍支持短块的有 {sum(r['omit_min'] > 0 for r in rows)} 组。不同场地、频段与同步位置不构成四次独立复现实验。该差值不产生 DJI 故障概率。"
    )
    add("### 下一窗的高能量占比能预报吗")
    add(
        "每条 500 ms 记录内按顺序取相邻两窗作为一对。比较三个预测值，分别用训练期所有后窗的均值、直接沿用当前窗、训练期拟合的线性回归。线性预测为截距加前窗占比乘斜率，截到 0 至 1。目标列是留出期被预测窗口的平均占比，均方根误差（RMSE）单位为百分点。配对有关联，250 ms 每条只有一对。"
    )
    grid(
        [
            "测点",
            "时间窗",
            "留出配对",
            "目标",
            "训练常数",
            "斜率",
            "截距",
            "常数 RMSE",
            "沿用 RMSE",
            "线性 RMSE",
        ],
        [
            [
                name,
                r["window"],
                r["pairs"],
                pct(r["target"]),
                pct(r["base"]),
                fmt(r["beta"], 4),
                fmt(r["intercept"], 4),
            ]
            + [
                fmt(100 * r[k], 3)
                for k in ("rmse_prior", "rmse_persist", "rmse_linear")
            ]
            for name, u in zip(arm_names, arms)
            for r in u["stats"]
        ],
    )
    add(
        "整段与拆段的目标是复现分布，时序预测则要求使用当时可用的信息。两者需要分别检验。独立核对程序用原生 0.1 ms 格直接枚举两个 100 ms 块与半块的所有组合，再用排序配对复算整段距离。另以最小二乘分解核对 250 ms 下一窗 RMSE。[读区间](o4_blocks_sources.csv)　[能量表](../results/o4_blocks_trace.csv)　[指标](../results/o4_blocks.csv)"
    )


def matched():
    study = load("src/o4_blocks.json")
    r = [d["stats"][-1] for d in study["files"]]
    n = sum(x["train"] + x["test"] for x in r)
    better = sum(x["delta"] < 0 for x in r)
    prior = sum(x["rmse_linear"] < x["rmse_prior"] for x in r)
    page(
        "22   /   补充检验",
        "只改变拼接长度，结果会改善吗？",
        "同样的早期 500 ms 观测，整段抽取，或拆成五段独立抽取。用另选的后期记录比较。事先选定 250 ms 窗，四个测点等权。保持原高能量门限。",
        stats(
            [
                (str(n) + " 条", "另选记录 · 每条 500 ms"),
                (f"{n * 0.5:.1f} 秒", "早期与后期合计"),
                (f"{100 * study['mean_delta']:+.3f}", "距离差均值 · 百分点"),
            ]
        )
        + h("分布接近程度 · 高能量占比 W₁，单位为百分点")
        + table(
            [
                "测点",
                "训练 / 留出",
                "拆成 100 ms",
                "保留 500 ms",
                "长减短",
                "删一条的差值范围",
            ],
            [
                [
                    name,
                    f"{x['train']} / {x['test']}",
                    fmt(x["short"] * 100),
                    fmt(x["long"] * 100),
                    f"{x['delta'] * 100:+.2f}",
                    f"[{x['omit_min'] * 100:+.2f}, {x['omit_max'] * 100:+.2f}]",
                ]
                for name, x in zip(arm_names, r)
            ],
            "dense num",
        )
        + p(
            f"距离越小越接近观测。保留整段在 {better} 个测点改善。每次删一条留出记录后，始终支持整段的有 {sum(x['omit_max'] < 0 for x in r)} 组。100 ms 与两个帧长下，两种拼接的边际分布按设计相同。"
        )
        + h("下一窗的预测误差 · 250 ms 占比 RMSE，单位为百分点")
        + table(
            ["测点", "留出配对", "训练目标均值预测", "沿用本窗", "线性回归"],
            [
                [
                    name,
                    x["pairs"],
                    fmt(x["rmse_prior"] * 100),
                    fmt(x["rmse_persist"] * 100),
                    fmt(x["rmse_linear"] * 100),
                ]
                for name, x in zip(arm_names, r)
            ],
            "dense num",
        )
        + p(
            f"在每条记录内，以前半段的高能量比例预测后半段。线性回归只用早期数据拟合，在 {prior} 组中优于直接用训练均值。每条记录只有一对，不能据此推断跨场地的预测能力。"
        )
        + box(
            "如何使用",
            "保留两种拼接进行敏感性分析。四组都是同一测量任务，部分时刻的同一秒内另有主检验样本。没有字节重合，也没有同步 DJI 视频。这个实验无法证明卡顿预警有效。",
            "warn",
        )
        + small(
            "规则在读取本批区间前写下，属于看到上一项检验后的补充分析。核对方案及摘要见 docs/o4_block_protocol.md、results/o4_protocol.sha256。"
        ),
        "NIST mds2-2731　·　完整分布、预测误差与检验方法见 docs/o4-data.md 第 5 节。",
    )
    pages[-1], pages[-2] = pages[-2], pages[-1]


def proxy_study():
    data = load("src/o4_proxy.json")["files"]
    labels = ["2.4 外 → 内", "2.4 内 → 外", "5.8 外 → 内", "5.8 内 → 外"]
    page(
        "23   /   跨测点检验",
        "旁路探头可以替代接收点吗？",
        "NIST 配置 1 在同一建筑室内、室外做同时段记录。同一频段按分钟键和所选偏移配对。每方向用早期 108 对拟合、后期 54 对核验，每条 100 ms。反方向用的是同一批记录。",
        h("另一点加固定偏置，能否估计目标平均功率？")
        + table(
            [
                "频段 / 方向",
                "本地常数",
                "固定偏置",
                "线性校准",
                "偏置减常数 · 95% 区间",
            ],
            [
                [label]
                + [
                    fmt(r["power"][j], 3)
                    for j in ("local_mae", "transfer_mae", "linear_mae")
                ]
                + [
                    f"{r['power']['delta_mae']:+.3f} [{r['power']['delta_lo']:+.4f}, {r['power']['delta_hi']:+.3f}]"
                ]
                for label, r in zip(labels, data)
            ],
            "num dense",
        )
        + small(
            "表中为 20 MHz 相对功率的平均绝对误差，单位 dB。先做线性平均。本地常数是目标训练中位数。偏置取训练配对差中位数。按连续五个记录序号配对重抽。负差表示使用另一个点有帮助。"
        )
        + h("均功率接近时，短时能量仍可能不同")
        + table(
            ["频段 / 方向", "本地常数", "沿用比例", "线性校准", "标称同时刻分歧"],
            [
                [label]
                + [
                    fmt(100 * r["fraction"][j], 2)
                    for j in ("local_mae", "transfer_mae", "linear_mae")
                ]
                + [pct(r["clocks"][2]["disagreement"], 2)]
                for label, r in zip(labels, data)
            ],
            "num dense",
        )
        + p(
            "前三个数比较整段高能量占比的平均绝对误差，单位为百分点。最后一列逐格比较两点状态，每格 0.1 ms，每条只取中间 60 ms。两点各用自身的训练门限。"
        )
        + p(
            "网络对时没有给出采样级的同步保证。以室外为目标时，另一点读数分别前后移动 5 和 20 ms，比较结果见工作台。路径、位置、增益、可见负载和时差均可能产生分歧。"
        )
        + box(
            "现场要留一批专门检查探头转移误差的记录",
            "即使平均值可校准，也应复查占用、峰值与短突发。不要把室内外两点之间的偏差当作 RC 2 旁边几厘米的误差界。若没有参考口或独立隔离证据，只报告探头侧条件。",
            "warn",
        ),
        "NIST TN 2237 第 3 节与 mds2-2731　·　同一数据的探索性二次分析，见 docs/o4-data.md 第 6 节。",
    )
    pages[-1], pages[-2] = pages[-2], pages[-1]


def proxy_text(add, grid):
    data = load("src/o4_proxy.json")["files"]
    labels = ["2.4 室外到室内", "2.4 室内到室外", "5.8 室外到室内", "5.8 室内到室外"]
    add("## 6　两个不同位置的探头能否相互替代")
    add(
        "同一主分析数据上的探索性二次计算。按照[跨测点方案](o4_proxy_protocol.md)逐一核对时间键和采样偏移。在每个频段上有 108 对训练，54 对留出。时间分区、质量排除和高能量定义不变。外推时不能根据留出集选择方向或时间偏移。"
    )
    for key, title, scale in [
        ("power", "整段线性平均后转为相对 dB", 1),
        ("fraction", "高能量时间比例 · 百分点", 100),
    ]:
        add("### " + title)
        add(
            "本地预测用目标训练中位数。功率转移为另一点加训练偏置，时间比例则直接沿用。线性拟合只用训练对，比例预测截到 [0,1]。Δ 为转移 MAE 减本地 MAE。区间按原记录序号每五个为一组，配对重抽 2000 次。每个方向使用 12 个测试组，区间只反映这次测量内的不稳定性。"
        )
        grid(
            [
                "方向",
                "相关 r",
                "本地 MAE",
                "转移 MAE",
                "转移误差 P95",
                "线性 MAE",
                "Δ",
                "配对区间",
            ],
            [
                [name, fmt(v[key]["test_corr"], 3)]
                + [
                    fmt(scale * v[key][f], 4)
                    for f in (
                        "local_mae",
                        "transfer_mae",
                        "transfer_p95",
                        "linear_mae",
                        "delta_mae",
                    )
                ]
                + [
                    f"{scale * v[key]['delta_lo']:+.5f} 至 {scale * v[key]['delta_hi']:+.5f}"
                ]
                for name, v in zip(labels, data)
            ],
        )
    add("### 对时误差的敏感性")
    add(
        "目标每条使用中间 60 ms，另一点按表移位。每点使用自己的 Q10+6 dB 定义高低能量。直接照搬时分歧率是高低状态不同的比例。二状态条件模型只用训练期估计另一个点高、低时这里为高的两种概率。NTP 同步不能保证逐格对齐，偏移仅作敏感性分析，不反推绝对时差，正值用到了稍晚的信息。"
    )
    grid(
        [
            "方向",
            "相对偏移 ms",
            "单元数",
            "直接照搬分歧",
            "本地训练常数 Brier",
            "二状态条件 Brier",
        ],
        [
            [
                name,
                c["offset_ms"],
                c["valid_cells"],
                pct(c["disagreement"], 2),
                fmt(c["prior_brier"], 6),
                fmt(c["conditional_brier"], 6),
            ]
            for name, v in zip(labels, data)
            for c in v["clocks"]
        ],
    )
    add(
        "即使室外点和室内点的 5.8 GHz 固定偏置平均误差较小，标称同时刻的能量高低仍有明显分歧。两点相隔室内外，此结论不估计 RC 2 邻近探头的实际误差。不能把分歧解释为真实丢包。[全表](../results/o4_proxy.csv)　[同键配对读数与预测](../results/o4_proxy_pairs.csv)　[偏移统计](../results/o4_proxy_clocks.csv)　[方案摘要](../results/o4_proxy.sha256)"
    )


def flight_check():
    guide = next(s["入口"] for s in sources if "RC 2 中文" in s["来源与定位"])
    page(
        "24   /   自然观察",
        "台架上学到的规律，飞行中还成立吗？",
        "地面待机时的发射控制、速率、热状态和天线条件可能不同。以下只用已有授权资料或独立安排的正常任务。不要为验证改变原任务或诱发故障。",
        stats(
            [
                ("12 组", "每机型预留独立站点日"),
                ("1 段 / 组", "按事前时间顺序选取"),
                ("≤36 分钟", "每段最多 180 s · 初查"),
            ]
        )
        + h("从录像开始，避免只保留异常的片段")
        + paragraph_steps(
            [
                (
                    "在看故障前定起点",
                    "例如首个可辨认的原任务起飞时间戳。取连续 180 秒或任务结束，以先到者为准。缺起点、录制失败和提前终止都要登记。",
                ),
                (
                    "核对播放端和源画面",
                    "以 RC 2 直接拍屏为主。用机内素材核对运动和原片异常。首、中、尾至少三处画面变化可作粗对照，不用于绝对时延或 RF 对时。仅内部录屏者另列。",
                ),
                (
                    "自动调谐独立统计",
                    "没有全程证据时不回填 2.4 或 5.8 GHz。没有独立 RF 时只统计可见新起点、异常时长、缺失及提示提前量。飞手不得承担采样操作。",
                ),
            ]
        )
        + h("先核对实验条件，再做盲测")
        + table(
            ["现场条件", "允许的检验"],
            [
                [
                    "同配置、测量口径和同步质量",
                    "使用新地点和新的测试编号，先封存再揭盲。每款机型的空中结果另列，比较输入覆盖、发生率、突发特征增量和有效提前率。",
                ],
                [
                    "模式不同、地面参考口变成空中旁路",
                    "不能用改名跳过核对。另建相同观测口径的开发和测试批。不要用信号格换算功率。",
                ],
                [
                    "只有弱信号文字提示",
                    "按第 13 页做对照。提示可见性受飞行状态、显示和固件影响。",
                ],
            ],
            "dense wrap",
        )
        + box(
            "哪些提示有厂商依据",
            link(guide, "DJI RC 2 中文手册")
            + " 第 6、11、14、19、21 页可核对图传固件、Wi-Fi、蓝牙、提示和天线。Air 3 第 82 页及 Air 3S 第 72 页说的是飞行中信号弱时提示，未公布触发阈值。",
            "blue",
        )
        + small(
            "模板在 examples/o4/observation-A 和 observation-S。正式外推检查见 docs/o4.md 第 6.5 节。"
        ),
        "全部实验用于离线研究。遵守法律、现场授权和设备手册，不依据当前模型作飞行决策。",
    )
    pages[-1], pages[-2] = pages[-2], pages[-1]


if __name__ == "__main__":
    numeric()
    publish()
