"""Build the Chinese source guide and result tables from the actual JSON outputs.
No network is used. Run from a source or release tree.
"""

from pathlib import Path
import json, csv, re
from collections import Counter

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs"
DOC.mkdir(exist_ok=True)


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def result(name):
    return load("results/" + name + ".json")


def fmt(x, k=3):
    return f"{x:.{k}f}" if isinstance(x, (int, float)) else str(x)


def pct(x, k=2):
    return fmt(100 * x, k) + "%"


def link(name, url):
    return "[" + name + "](" + url + ")"


def table(cols, rows):
    def row(items):
        return (
            "| "
            + " | ".join(str(v).replace("|", "\\|").replace("\n", " ") for v in items)
            + " |"
        )

    return (
        "\n".join([row(cols), row(["---"] * len(cols)), *(row(r) for r in rows)]) + "\n"
    )


def put(name, text):
    (DOC / name).write_text(text.strip() + "\n", encoding="utf-8")


site = load("src/bjtu.json")
refs = load("src/references.json")
assert len(refs) == len(set(r["url"] for r in refs))
pages, models, cases, replays = [
    site[k] for k in ("pages", "models", "cases", "replay")
]
assert len({r["url"] for r in pages + models + cases + replays}) == 34
video = "https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4"
assert Counter(round(x["freq"]) for x in cases)[5800] == 2
awgn = result("awgn")
assert awgn["source"] == models[8]["url"]
lines = [
    """# 北交大 AI-CHANNEX 与无人机信道建模资料索引

[工作台](../dist/index.html) · [计算原理](model.md) · [测量接口](field-data.md) · [实验与验证](results.md)

## 1　核查范围

截至 2026 年 12 月 24 日，按游客可见入口逐项核查 [北京交通大学无线信道智能建模与仿真推演平台](https://aichannex.bjtu.edu.cn/)。英文名称为 BJTU AI-CHANNEX，站方将其展开为 AI-Driven Channel Nexus for Modeling, Simulation & Inference。覆盖 8 个栏目或操作入口、9 个模型详情、13 个案例配置和 4 个公开回放，共 34 个不同的页面链接。另单列介绍视频及资料来源。清单只覆盖本次可访问的公开内容。账号空间、内部接口、未公开的训练数据、模型权重与管理员计算不在核查范围。

站方介绍显示，平台由北京交通大学现代通信研究所团队开发，负责人为何睿斯。研究涉及无线传播、移动通信和轨道交通等场景。首页列出密集城区、郊区、轨道交通、乡村和车载等场景，展示 Transformer、ResNet、CNN、3GPP、UNet、GNN、Diffusion、ITU-R 和 LLM 等技术类别。技术类别不能直接当作九个部署模型的逐一清单。A800 训练集群、500 TB 存储、4090 推理集群为网站自述，未核验硬件或在线算力。

本项目独立实现接收机、传播与业务计算，不需要登录北交大平台。网站可见性与公开复用权限是两件事。未申请账号、未下载受限结果、未将用户数据发送到该站。

## 2　游客可见的入口
""",
    table(
        ["栏目", "主要内容"], [[link(x["name"], x["url"]), x["desc"]] for x in pages]
    ),
    """
- **智能预测** 提供大尺度单点或路径模式、区域无线电地图、小尺度收发链路与基站选址。页面可见地图选点、框选或文件上传、模型及频率配置。不同任务的输入和输出不同。
- **访客与计算权限** 页面提示账户申请需审核。通过后可运行大尺度、地图、小尺度任务并下载自己的预测结果。实时推演与选址计算提示管理员权限。公开回放界面可查看，浏览不等同于获得新任务计算权。
- **实时推演** 配置分为基本信息、通信节点和预测范围，可选链路预测、无线电地图或物理层通信。公开回放可见固定与移动节点、起点和目标点、倍速及参考信号接收功率。未发现游客可直接导出的、可作为本项目校准真值的 DJI 视频链路原始记录。
- **模型验证** 公开案例链接直接进入对应的任务和场景配置。下表的“实测”沿用站方字段，表示该案例标签。公开配置页并不交付原始测量、训练切分或无条件复现精度的能力。

### 视频观察

站方[介绍视频]("""
    + video
    + """)长度约 132.8 秒。按代表性画面归纳，不把画面中的宣传精度数字当作独立验收依据，也没有使用音频转写。

""",
    table(
        ["跳转", "画面要点", "对本项目的启发"],
        [
            [link(str(t) + " s", video + "#t=" + str(t)), a, b]
            for t, a, b in [
                (22, "测试设备与采集", "先明确接收参考面、标定和时间同步"),
                (44, "传播物理与环境数据结合", "区分材料、几何和学习残差"),
                (
                    66,
                    "卫星影像、深度、点云与链路条件",
                    "路径损耗与 PDP 是不同输出，需分别验证",
                ),
                (91, "大尺度任务", "用同一频点、同一收发对的 PL 驱动接收预算"),
                (100, "小尺度任务", "复相位、时延与能量共同决定频率选择性"),
                (111, "移动节点与物理层", "保持一条航迹上的 S、I、N 和队列时间对齐"),
            ]
        ],
    ),
    """
## 3　九个模型条目

七个传播与地图条目，另有两个辅助条目。公开列表中的九条更新日期均为 2026-11-20。以下把页面内容概括和本项目的使用判断分开。

""",
]
extras = [
    "详情报告迁移学习可缩短训练时间 60%–75%，并报告远距离 RMSE 改善 3.62 dB。两项都缺少与本地无人机数据等价的基准，不能据此设置误差条。",
    "详情用未见频点的时延谱及损耗序列说明多任务输出，整体趋势一致仍需逐快照核查。",
    "页面通过比较加入建筑、道路和植被等特征的实验描述场景泛化。其影像语义并不提供本地屋顶的真实高程。",
    "页面叙述六城训练、两城验证、两城测试。部分室内结果依 P.2109 作统计扩展。公开验证为室外样本，不能将 4.097 dB 当成 5.8 GHz 未见频点的独立精度。",
    "页面强调地形高程、射线仿真与大范围空间分割。多个发射站的覆盖合成需要明确目标信号和干扰的身份。",
    "与大尺度 MoE 同时介绍多模态专家和多任务建模。将其视为两个任务入口，不推断两套独立可下载权重。",
    "站方在绝对 PDP 热图展示中使用 −160 dB 显示底限。色标底限不是接收噪声或可用灵敏度。",
    "站方示例在 256 × 256 网格上按 RSRP 高于 −83 dBm 的覆盖率优化，给出 8 个站点或 85% 目标覆盖率示例。该门限没有用于无人机视频业务。",
    "详情包括扩频、OFDM、信道估计、均衡、译码与 BER/EVM。我们能对照其中四个 AWGN 数值，详见下文。",
]
for i, (m, extra) in enumerate(zip(models, extras), 1):
    lines.append(f"""### {i:02d}　{link(m["name"], m["url"])}

{m["task"]} · {m["band"] if m["band"] != "--" else "未限定单一频段"} · {m["where"]}

{m["desc"]}{extra}

应用判断　{m["note"]}
""")
lines += [
    """## 4　案例与回放

13 个公开案例包括 7 个路径损耗、3 个地图、3 个 PDP。7 条被标为实测。此处最直接相关的是两条 5800 MHz 城区 PDP。没有将其他频点的城区、郊区或乡村案例当作 2.4 GHz 真值。

""",
    table(
        ["案例配置", "MHz", "关联模型", "站方标实测", "更新"],
        [
            [
                link(x["name"], x["url"]),
                f"{x['freq']:g}",
                x["model"],
                "是" if x["measured"] else "否",
                x["date"],
            ]
            for x in cases
        ],
    ),
    """
回放只给出页面显示的月日，不推断年份。节点类型重复表示多个独立节点。

""",
    table(
        ["公开回放", "MHz", "页面日期", "节点类型"],
        [
            [
                link(x["name"], x["url"]),
                f"{x['freq']:g}",
                x["date"],
                "、".join(x["nodes"]),
            ]
            for x in replays
        ],
    ),
    """
## 5　独立复算公开基带基准

对照[站方物理层评估第四节]("""
    + awgn["source"]
    + """)的四个白噪声测试点。每个点恰好统计 240,000 个有效比特。使用独立实现、种子 4173、平坦复信道、128 个载波与 ZF。理想 EVM 为 10^(−Es/N₀[dB]/20)。末个未填满的 OFDM 符号仅将有效部分计入统计。

""",
    table(
        [
            "调制",
            "Es/N₀",
            "站方 EVM",
            "理论 EVM",
            "独立复算",
            "相差百分点",
            "无噪声错误数",
        ],
        [
            [
                ("QPSK" if a["qam"] == 4 else str(a["qam"]) + "QAM"),
                str(a["es_n0_db"]) + " dB",
                fmt(a["published_pct"], 2) + "%",
                fmt(a["theory_pct"], 3) + "%",
                fmt(a["airlink_pct"], 3) + "%",
                fmt(a["difference_pp"], 4),
                a["noise_free_errors"],
            ]
            for a in awgn["rows"]
        ],
    ),
    """
[复算代码](../tools/awgn.ts)和[结果](../results/awgn.json)均随包提供。四点近似一致只说明理想白噪声下的误差尺度合理。无法由这四点验证官网完整信道、编解码器、干扰模型或 DJI O4。

### 站内阅读线索

模型详情还列出 Swin Transformer（Liu 等）、U-Net（Ronneberger 等）、NeRF（Mildenhall 等）、Holland 的遗传算法著作、Proakis 与 Salehi 的 Digital Communications、Weinstein 与 Ebert 的基于离散傅里叶变换的频分复用论文，以及 3GPP TS 38.211、TS 38.104、ITU-R P.525、P.2109。这些是页面文献线索。与平台关联更直接的 He、Huang、Qiu、Wang 等论文和版本链接见下表。标准中基站发射 EVM 限值不能充当消费无人机接收门限。

## 6　如何选其他无线信道方法

""",
    table(
        ["方法", "合适的问题", "首先检查的边界"],
        [
            [
                "Friis 与 P.525",
                "在给定孔径、功率和斜距下核对量纲",
                "遮挡、反射与相消均未包含",
            ],
            [
                "双径、P.526、P.2040",
                "低空视距、平面反射、主刃影响",
                "水面波动、多个绕射屏及三维建筑侧壁",
            ],
            [
                "相关随机场与几何随机信道",
                "同一轨迹的相关衰落和跨频统计",
                "K、PDP、角扩展和相关距离需要本地拟合",
            ],
            [
                "低空视距概率与 3GPP",
                "大区域统计规划、蜂窝基站或空中终端",
                "标准高度与拓扑，38.901 的 UMa/UMi 常见终端上限 22.5 m",
            ],
            [
                "Sionna RT 与三维射线",
                "有精确材质、坐标和建筑网格时求复抽头",
                "材料、漏径、反射次数、场景精度、仿真成本",
            ],
            ["QuaDRiGa", "多天线和空间一致性研究", "阵列几何、校准参数及许可证范围"],
            [
                "ns-3 Spectrum 与 Wi-Fi",
                "协议、包时序、退避与竞争造成的联合占用",
                "真实图传接入规则未公开，不能直接用 Wi-Fi 冒充",
            ],
            [
                "物理先验加数据回归",
                "有本地标定或多城射线表时学习偏差",
                "空间留出、信号可辨性、无路径和分布外预测",
            ],
        ],
    ),
    """
## 7　外部来源目录

共 """
    + str(len(refs))
    + """ 个不同 URL。厂商页面可能按地区变化，标准会修订。范围列区分标准、理论、论文、原始数据、目录和仅核查书目信息的条目。关键数值请回到相应原始来源与数据处理脚本。
""",
]
for g in dict.fromkeys(r["group"] for r in refs):
    lines += [
        "### " + g,
        table(
            ["来源", "核查范围", "用途与限制"],
            [
                [link(x["name"], x["url"]), x["scope"], x["note"]]
                for x in refs
                if x["group"] == g
            ],
        ),
    ]
lines.append("数据使用与归属详见 [第三方说明](../THIRD_PARTY_NOTICES.md)。")
put("research.md", "\n\n".join(lines))

with (DOC / "sources.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f)
    w.writerow(["category", "name", "scope", "url", "summary", "reviewed_utc"])
    for label, arr in [
        ("站内入口", pages),
        ("公开模型", models),
        ("公开案例", cases),
        ("公开回放", replays),
    ]:
        for x in arr:
            note = x.get("desc") or (
                str(x["freq"])
                + " MHz / "
                + ("、".join(x["nodes"]) if "nodes" in x else x["model"])
            )
            w.writerow(
                [
                    label,
                    x["name"],
                    x.get("task", "公开页面"),
                    x["url"],
                    note,
                    site["date"],
                ]
            )
    w.writerow(
        [
            "介绍视频",
            "BJTU AI-CHANNEX",
            "代表性画面",
            video,
            "核查视频内容及任务顺序",
            site["date"],
        ]
    )
    for x in refs:
        w.writerow(
            [x["group"], x["name"], x["scope"], x["url"], x["note"], site["date"]]
        )


a = result("ablation")
pairs = result("pairs")
video_model = result("video")
vid_ref = result("refined-video")
rf = result("refinement")
obs = result("nist-observation")
mc = result("mc")
ur = result("urban-validation")
fl = result("flight-reference")
audit = result("independent-check")
audit_v = result("independent-video")
audit_w = result("independent-holdout")
example_w = result("holdout-demo")["groups"]["all"]
tests = (ROOT / "results" / "tests.log").read_text(encoding="utf-8")
passed = int(re.search(r"pass\s+(\d+)", tests)[1])
assert "fail 0" in tests and audit["status"] == "pass"
policies = {"low": "固定 2.4 GHz", "high": "固定 5.8 GHz", "auto": "双频自适应"}


def compare(z):
    return table(
        [
            "策略",
            "P05 dB",
            "中断占比",
            "平均可用 Mbps",
            "服务不足",
            "最长不足 s",
            "过期比特",
            "切频次数",
        ],
        [
            [
                policies[k],
                fmt(q["p05"]),
                pct(q["outage"], 3),
                fmt(q["meanRate"]),
                pct(q["belowDemand"]),
                fmt(q["longest"]),
                pct(q["lost"], 3),
                q["switched"],
            ]
            for k in policies
            for q in [z[k]]
        ],
    )


def player(v):
    return table(
        [
            "策略",
            "可评估帧",
            "到期未完成",
            "缺少参考",
            "按时送达",
            "可显示帧",
            "最长无更新 s",
            "送达 P95 ms",
        ],
        [
            [
                policies[k],
                x["observed"],
                x["missed"],
                x["ref"],
                pct(1 - x["linkMiss"]),
                pct(x["readable"]),
                fmt(x["longest"]),
                fmt(x["p95Ms"]),
            ]
            for k in policies
            for x in [v[k]]
        ],
    )


def curve(q):
    return [
        fmt(q["fspl_rmse"]),
        fmt(q["rmse"]),
        fmt(q["mae"]),
        fmt(q["bias"]),
        fmt(q["p90abs"]),
    ]


pair_keys = {
    "sync": "双源同步",
    "alternate": "双源交替",
    "short": "单源短突发",
    "long": "单源长突发",
}
z = pairs["base"]["attribution"]
total = z["weakS"] + z["interferenceS"]
labels = {
    "scene0": "滨江园区",
    "scene1": "高楼街区",
    "scene2": "开阔水面",
    "scene3": "郊野巡航",
    "scene4": "自由空间基准",
    "scene5": "突发共存",
    "noI": "移除外部源",
    "noBuildings": "移除地物",
    "noFading": "改为几何模式",
    "noGroundBounce": "关闭镜面反射",
    "equalEirp": "两频同 EIRP",
    "noDelay": "切频停顿为零",
    "equalNf": "接收 NF 相同",
    "tracking": "地面跟踪主瓣",
    "bw10": "带宽 10 MHz",
    "bw40": "带宽 40 MHz",
    "uplink": "上行控制",
    "sc1": "一个接收分支",
    "bins64": "64 个子带",
    "dt10ms": "决策周期 10 ms",
    "dt5ms": "决策周期 5 ms",
    "short": "悬停单源 2 ms",
    "long": "悬停单源 200 ms",
}
assert set(a) == set(labels)
lines = [
    """# 空链实验室　可复现实验与验证记录

[工作台](../dist/index.html) · [模型](model.md) · [测量说明](field-data.md) · [公开资料](research.md) · [运行方法](../README.md)

## 1　基准航程

合成滨江园区。下行，地面站高 1.6 m，飞行 123 s，视频负载 9 Mbps，宽带中断门限 5 dB，时限 175 ms，决策及基准快照周期 20 ms，种子 4173。两个频段同时生成，用同一条信道、占用和地物记录比较三种选频策略。表中的平均可用速率为服务能力。更高的服务能力不代表源发送了更多视频。

""",
    compare(a["scene0"]),
    """
[基准 JSON](../examples/scene0.json) · [试验结果](../results/ablation.json) · [30 s 快照](../results/snapshot30.json)

结论只对给定假设成立。默认机端高频 EIRP 比低频多 6 dB，背景源和接收 NF 也不同。在这一设置下，固定 5.8 GHz 比示例切频器平均可用速率更高、过期比特更少。切换器需要等待历史质量、滞回和停顿时间。等 EIRP 对照后结论会改变。

## 2　中断归因

固定原双频选频记录，按各设备联合占用子时段分配门限越界。"""
    + f"合计 {total:.4f} s 中，单独 S/N 已低于门限 {z['weakS']:.4f} s，干扰新增 {z['interferenceS']:.4f} s，占全部门限中断的 {pct(z['interferenceS'] / total)}。",
    table(
        ["共存源", "活动 s", "共同分摊 s", "单源致中断 s", "单独移除可恢复 s"],
        [
            [
                x["name"],
                fmt(x["exposureS"]),
                fmt(x["shareS"], 5),
                fmt(x["soloS"], 5),
                fmt(x["recoverS"], 5),
            ]
            for x in z["components"]
        ],
    ),
    f"""共同分摊严格相加，另外两列的反事实可能交叠。允许切频器重新决策、完全关闭仿真共存设备时，中断时间占比变为 {pct(a["noI"]["auto"]["outage"], 4)}，不等于上面固定时序的 {pct(z["weakS"] / z["duration"], 4)}。二者回答不同问题。没有把低于门限的时间直接当成丢帧时间。

## 3　两组可区分因果的时间对照

[四个实验及分配结果](../results/pairs.json)。35 s 悬停、固定低频，5 ms 决策周期，保持几何、EIRP、噪声和接收带宽不变。

""",
    table(
        [
            "场景",
            "平均 I dBm",
            "中断占比",
            "服务 Mbps",
            "最长不足 s",
            "过期比特",
            "按时送达帧",
            "依赖下可显示",
        ],
        [
            [
                link(label, "../examples/" + key + ".json"),
                fmt(b["avgI"], 4),
                pct(b["outage"], 3),
                fmt(b["meanRate"]),
                fmt(b["longest"]),
                pct(b["lost"]),
                pct(1 - v["linkMiss"]),
                pct(v["readable"]),
            ]
            for key, label in pair_keys.items()
            for b in [pairs[key]["summary"]]
            for v in [video_model[key]["D175G30"]["low"]]
        ],
    ),
    """- 双源每台开启 50 ms、周期 100 ms，均占用 50%。同步时两者同时静默，交替时无联合空闲。帧大小和关键帧相位恰好与周期有关，前帧依赖下若所有关键帧超时，例中可显示比例会降至零。不能把这一极端相位关系外推到真实设备。
- 单源期望占用 32%，更改 ON 均值的同时按相同比例更改 OFF 均值。长短两例在有限航程内的实际平均功率略有不同。长突发造成的连续服务不足超过队列时限。建议检查多个种子与实测占用表。

## 4　时间分辨率与速度

[射频细分](../results/refinement.json)和[逐帧细分](../results/refined-video.json)使用相同场景。仅改变时隙内信道采样数，设备事件的开关时刻和 20 ms 决策周期保留。表内为双频自适应。
""",
    table(
        [
            "细分",
            "射频步长 ms",
            "中断占比",
            "服务 Mbps",
            "过期比特",
            "切换",
            "传输超时帧",
            "参考缺失帧",
            "可显示帧",
        ],
        [
            [
                x["factor"],
                fmt(x["sampleMs"], 5),
                pct(x["auto"]["outage"], 4),
                fmt(x["auto"]["meanRate"], 4),
                pct(x["auto"]["lost"], 4),
                x["auto"]["switched"],
                y["auto"]["missed"],
                y["auto"]["ref"],
                pct(y["auto"]["readable"], 3),
            ]
            for x, y in zip(rf, vid_ref, strict=True)
        ],
    ),
    f"""按最高速度与最高载频估算的相对相位采样步长为 {rf[-1]["requiredMs"]:.4f} ms。32 倍细分达到 0.625 ms。64 倍到 128 倍时服务能力变化 {abs(rf[-1]["auto"]["meanRate"] - rf[-2]["auto"]["meanRate"]):.4f} Mbps，中断占比变化 {abs(rf[-1]["auto"]["outage"] - rf[-2]["auto"]["outage"]) * 100:.4f} 个百分点。其他场景须单独检查收敛。主工作台及其打印结果保持基准口径。

### 128 倍下的三种策略
""",
    compare(rf[-1]),
    """
## 5　图传逐帧实验

默认 30 fps，每 30 帧一个独立恢复帧，大小为普通帧 4 倍。3,690 帧中最后 5 帧截止点超过观察区间。送达 P95 仅对按时到达的帧统计。每个预测帧都依赖直接前一帧，这是透明、较强的参考依赖假设。该试验不含解码器和显示时间。

### 20 ms 基准
""",
    player(video_model["base"]["D175G30"]),
    """### 保持 20 ms 调度，射频采样 0.15625 ms""",
    player(vid_ref[-1]),
    """### 网络时限与关键帧间隔

以下使用基准步长和自适应策略。改变帧组长度时保持全程总字节量，普通帧大小也会相应改变。时限不等于端到端视频延迟。
""",
    table(
        ["网络时限 ms", "GOP 帧数", "传输超时", "缺失参考", "可显示帧", "最长无更新 s"],
        [
            [
                *re.findall(r"\d+", k),
                x["missed"],
                x["ref"],
                pct(x["readable"]),
                fmt(x["longest"]),
            ]
            for k, y in video_model["base"].items()
            for x in [y["auto"]]
        ],
    ),
    """[逐帧设置与结果](../results/video.json) · [完整合成帧表](../examples/synthetic-frames.csv)

## 6　种子稳定性与单因素对照
""",
    f"改变阴影场、散射与随机开关。{mc['n']} 个成对种子，每一对内保持两个频段和策略所见的信道一致。以下分位数是重复试验的离散程度，只反映模型内随机性。",
    table(
        [
            "策略",
            "均值 Mbps",
            "服务率 P05–P95",
            "中断均值",
            "过期均值",
            "过期 P05–P95",
            "过期均值标准误 / 百分点",
        ],
        [
            [
                title,
                fmt(b["meanRate"]["avg"]),
                fmt(b["meanRate"]["p05"]) + "–" + fmt(b["meanRate"]["p95"]),
                pct(b["outage"]["avg"]),
                pct(b["lost"]["avg"]),
                pct(b["lost"]["p05"]) + "–" + pct(b["lost"]["p95"]),
                fmt(b["lost"]["se"] * 100),
            ]
            for p, title in policies.items()
            for b in [mc[p]]
        ],
    ),
    f"""固定 5.8 GHz 对比自适应，速率较高、中断较少、过期较少的成对试验分别占 {pct(mc["highMinusAuto_meanRate"]["fractionHighBetter"])}、{pct(mc["highMinusAuto_outage"]["fractionHighBetter"])}、{pct(mc["highMinusAuto_lost"]["fractionHighBetter"])}。较高的平均速率不能保证每次都有更少过期数据。[原始逐次数据](../results/mc.csv)和[汇总](../results/mc.json)。

下表均取自适应这一列，即使某个预置场景默认展示固定策略。场景 0 是各单因素试验的基准，最后两行采用悬停场景；与上文固定低频试验的策略不同。
""".replace("场景；", "场景，"),
    table(
        ["对象", "服务 Mbps", "中断占比", "最长不足 s", "过期比特", "切换"],
        [
            [
                labels[k],
                fmt(x["meanRate"]),
                pct(x["outage"]),
                fmt(x["longest"]),
                pct(x["lost"]),
                x["switched"],
            ]
            for k, y in a.items()
            for x in [y["auto"]]
        ],
    ),
    """带宽收窄能改善噪声和部分耦合，也可能使服务能力不足。将 20 ms 的决策周期本身改成 10 ms 或 5 ms 会同时改变选档反馈、切频与队列更新，不能当作纯射频时间细分。

## 7　公开实测频谱

[NIST 工业环境公开测量]("""
    + obs["doi"]
    + """)，美国盖瑟斯堡机械车间，2015-04-07，Loc1_MidSouth / 001。两个频段各 601 次扫描，名义时间索引相同，记录跨度 1420.139 s，相邻扫描时间戳中位差 2.352 s。低频扫过 2100–2800 MHz，高频扫过 5140–5875 MHz。仪器 RBW 100 kHz，取样检波，单次扫时分别约 0.267 s 和 0.280 s。

每个 20 MHz 窗对记录的 dB 读数取线性值，再按频率单元重叠长度积分，结果相对该窗口的时间中位数转 dB。16 子带的热图分别减去各自时间中位数。绝对校准、接收方向图、当地背景与实际链路均不一致，未把这些记录作为飞行器 I。超出 +6 dB 的比例为扫描次数比例，无法代表微秒或毫秒占空比。

""",
    table(
        [
            "中心 MHz",
            "P05 dB",
            "P95 dB",
            "最大 dB",
            "超 +3 dB",
            "超 +6 dB",
            "超 +10 dB",
        ],
        [
            [
                x["center"],
                fmt(x["p05"]),
                fmt(x["p95"]),
                fmt(x["maximum"]),
                *(
                    str(x["above" + str(t)])
                    + " / "
                    + str(obs["n"])
                    + " ("
                    + pct(x["above" + str(t)] / obs["n"])
                    + ")"
                    for t in [3, 6, 10]
                ),
            ]
            for x in obs["channels"]
        ],
    ),
    """[处理脚本](../tools/prepare_spectrum.py) · [原始文件清单和摘要](../results/nist-observation.json) · [网页使用的相对量](../src/nist.json)

## 8　城市射线数据与跨频率留出

[Alex 等]("""
    + ur["source"]
    + """)的两个城市各有 24 个站位 × 250 个接收机 × 5 个高度 × 3 个频点。使用射线追踪表，非实飞数据。慕尼黑的 86,935 条可达链路训练，佛罗伦萨整城留出。以下均对留出中的可达结果计算，偏差符号为预测减标签。无路径行单独计数。
""",
    table(
        [
            "频率 / 类型",
            "可达",
            "无路径",
            "自由空间 RMSE",
            "回归 RMSE",
            "MAE",
            "偏差",
            "绝对误差 P90",
        ],
        [
            [
                ("全部" if x["GHz"] is None else f"{x['GHz']:g} GHz")
                + " / "
                + ("合计" if x["los"] is None else ("LoS" if x["los"] else "NLoS")),
                x["finite"],
                x["no_path"],
                *curve(x),
            ]
            for x in ur["holdout"]
        ],
    ),
    """所有误差以 dB 表示。训练和测试使用射线几何给出的遮挡类别、穿越面数与长度，实际地图需要估算这些量。非视距误差远大于视距误差。无路径的 6,575 行未进入回归误差，也没有按零损耗填补。
""",
]
z = ur["frequency_holdout"]["holdout"][0]
lines += [
    f"""再只用慕尼黑 2.4 和 6 GHz 训练，以佛罗伦萨 5 GHz 作城市和频率双重留出。{z["finite"]:,} 条可达数据的 RMSE 为 {z["rmse"]:.3f} dB，基线为 {z["fspl_rmse"]:.3f} dB。5.8 GHz 没有直接标签，此实验只能说明有相邻频点插值参考。[脚本](../tools/fit_urban.py)与[结果](../results/urban-validation.json)。

## 9　空地实飞论文的独立参考

[Nekrasov 等]({fl["ucsb"]["source"]})表 1 中，地面 0.5 m 发射机、水平机载接收、道路场地、水平距离组 101–125 m。以表中 46 m 高度归零，比较其他 12 个高度的 GLM 相对 RSSI 变化和固定水平距离 113 m 的自由空间相对变化。两条曲线的均方根差为 {fl["ucsb"]["range_checks"][1]["rms_curve_difference_db"]:.3f} dB。改用距离组区间端点，差值分别为 {fl["ucsb"]["range_checks"][0]["rms_curve_difference_db"]:.3f} 与 {fl["ucsb"]["range_checks"][2]["rms_curve_difference_db"]:.3f} dB。这里只对照论文拟合值，没有重新获得逐包测量。Matrice 100 搭载 XBee3，使用 802.15.4，与 O4 视频不同。

同一论文基线条件下，接收方向改为垂直，GLM 预测 RSSI 减少 2.4112 dB，独立 ZINB 预测接收率由 20.4% 降为 12.5%。接收率包含发送机会，只有成功包的 RSSI 会有选择偏差。

[NASA NTRS]({fl["nasa"]["source"]})表 2 的 C 频段环境衰落量 F，定义 L=FSPL+F。下表选取五种环境。实测频率 5030–5091 MHz，未用于 5.8 GHz 参数拟合。
""",
    table(
        ["地貌", "1% 分位 dB", "50% 分位 dB", "99% 分位 dB"],
        [
            [name, *(fmt(x, 2) for x in fl["nasa"]["F_db"][k])]
            for k, name in [
                ("seawater", "海面"),
                ("freshwater", "淡水"),
                ("suburban", "郊区"),
                ("near_urban", "近城区"),
                ("hilly", "丘陵"),
            ]
        ],
    ),
    """[复算脚本](../tools/flight_reference.py) · [相对曲线与来源](../results/flight-reference.json)

## 10　算术与交互验证

""",
    f"""- TypeScript 严格检查与 [自动化测试](../results/tests.log)通过 {passed} 项。另见 [浏览器端到端测试记录](../results/browser.log)。覆盖 320–1440 px 宽度、离线工作线程、文件往返、导出、测量拒绝条件、打印与界面交互。
- [独立 Python 核对](../results/independent-check.json)使用 NumPy 复算 10 个场景三种策略的 {audit["all_policy_rows"]:,} 行输出。最大 SINR 算术差 {audit["max_abs_error"]["sinr_db"]:.3g} dB。水面复双径对照差 {audit["max_abs_error"]["two_ray_signal_db"]:.3g} dB，64 子带中点积分与连续积分的最大差 {audit["max_abs_error"]["max_difference_to_continuous_integral_db"]:.6f} dB。
- [独立逐帧核对](../results/independent-video.json)采用累计服务曲线求逆，与逐时隙消耗算法比较。共 {audit_v["rows"]:,} 条，状态不符 {sum(x["mismatched_labels"] for x in audit_v["cases"].values())} 条，最大完成时刻差 {max(x["max_finish_difference_s"] for x in audit_v["cases"].values()):.3g} s。
- [独立观测窗核对](../results/independent-holdout.json)使用已知的共存脉冲交集和移动自由空间路径，移除 {audit_w["excluded_replays"]} 份模拟回放，检查 {audit_w["windows"]} 个非等长观测窗。其中 {audit_w["zero_interference_windows"]} 个窗的 I 为零，单独核查。最大 SINR 算术差 {audit_w["max_abs_error_db"]["sinr_db"]:.3g} dB。
- [合成偏差示例](../results/holdout-demo.json)的 {example_w["count"]} 个双频记录窗中有 {example_w["blank"]} 行未解码且无读数。人为把噪声观测提高 0.4 dB，预测减观测的平均偏差为 {example_w["stats"][3]["bias"]:.3f} dB。这是注入偏差的功能测试，不能用来评价实际航程的预测准确性。
- 有限循环前缀算法和直接复指数求和在含 8 条路径、非整数时延、跨多个符号及四种前缀下逐样点比较。四个 AWGN 调制点与站方公开值的最大 EVM 差为 {max(abs(x["difference_pp"]) for x in awgn["rows"]):.4f} 个百分点，详见[研究索引](research.md)。

算术差只用于发现单位、相位、归一化、边界、积分和实现问题。现场误差还包含测量、材料、传播结构、设备控制及业务模型的不确定性。""",
]
put("results.md", "\n\n".join(lines))
print("Source guide, source CSV and results regenerated.")
