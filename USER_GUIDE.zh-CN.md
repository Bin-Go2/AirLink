# 空链 AirLink　无人机点对点图传与信道干扰实验室

[在线体验 AirLink](https://bin-go2.github.io/AirLink/)　·　[信道仿真](https://bin-go2.github.io/AirLink/dist/index.html)　·　[O4 实证](https://bin-go2.github.io/AirLink/dist/AirLink-O4.html)　·　[双探头试算](https://bin-go2.github.io/AirLink/measure/Design.html)　·　[停帧回放](https://bin-go2.github.io/AirLink/measure/Practice/Replay.html)

网页版会自动载入停帧示例的合成练习片。下文的相对路径适用于已完整解压的离线项目。实物连接、串口采集和批量计算仍在本机执行。

**1.2　Air 3 / Air 3S + DJI RC 2 专题**　直接打开 [O4 双频实验台](dist/AirLink-O4.html)。选择「设备校准」可查看逐频点传导功率与天线表，选择「干扰检验」可对比真实背景记录的时间与频率分辨率。最近一次分析没有取得可用于验证画面故障的目标机型配对样本，工作台中的业务中断比例不可当作真机卡顿率。

- [图文指南 PDF](docs/O4-Guide.pdf)　[可独立阅读的 HTML](docs/O4-Guide.html)　[详细采集、统计与复算说明](docs/o4.md)　[公开来源索引](docs/o4_sources.csv)
- [离线时标与复核工具](dist/O4-Field.html)　[两种机型的试采及正式排程](examples/o4/)　[实证附表](docs/o4-data.md)　[独立计算核对](results/o4_verification.json)　[容量复查](results/o4_scale.json)
- 「干扰检验」还可检查两个位置的探头能否相互替代，及 100、500、900 毫秒记录中高能量时间占比的复现误差。原始来源、配对规则、排除与复算见[详细方法](docs/o4.md)。
- 无 RF 仪器时先做画面对照。下载试采排程，逐段保存复核 JSON，回到「O4 实证 → 采集工具」汇总。独立 RF 数据齐备后，用 `node dist/o4.mjs --help` 查看分组训练、封存和揭盲命令。程序不连接飞机，也不修改设备设置。

## AirLink RF8　Air 3S 与 RC 2 的外部测量

新增 [双频测量套件](measure/README.md) 及 [操作手册](measure/docs/Guide.pdf)。用独立探头记录两路频带、近端发射参考与画面时标。实飞仅做外部观测。拆桨台架通过独立标定后，才可在有限条件下讨论分离。先看 [合成事件回放](measure/Example.html)。宽带混合能量和接收机残差不满足 O4 工作台对 rf.csv 的输入要求。

## 通用工作台

用一条可复现的航迹回答三个问题。目标信号 **S** 在哪里变弱？接收端遇到的 **I** 是否超过噪声 **N**？哪些时段的服务能力不足以送达一帧视频？

**直接打开 [离线工作台](dist/index.html)**。本地单文件包含界面、计算线程、示例、参考资料和频谱统计，无需账户、密钥或网络。若浏览器限制本地脚本，在解压目录执行 `node tools/serve.mjs`，再访问 [本机端口 3000](http://127.0.0.1:3000/)。本机启动仅监听回环地址。研究文章和站外案例链接需要联网。

- [图解手册 PDF](docs/manual.pdf)　[可编辑 HTML](docs/manual.html)　[实验结果](docs/results.md)
- [计算原理与限制](docs/model.md)　[数据字典与实测流程](docs/field-data.md)　[北交大公开索引与参考资料](docs/research.md)
- [可导入场景与模板](examples/)　[验证记录](results/)　[第三方说明](THIRD_PARTY_NOTICES.md)

![空链默认工作台](docs/assets/dashboard.png)

## 先试五件事

1. 打开默认的“滨江园区”，保持下行和自适应。初始时刻为 30 s。点“查看链路预算”，核对 S 为 −74.29 dBm、I 为 −94.59 dBm、N 为 −94.46 dBm，SINR 为 17.22 dB。空格播放，方向键单步，Shift 加方向键移动约一秒。地图下的播放条可直接拖动。
2. 在“实验对比 → 干扰归因”读出低于门限的时间。点击时间图可定位。页底有四个独立悬停实验。先载入“同步占用”，再载入“交替占用”，观察同样平均干扰功率下中断率的差别。用工具栏的撤销箭头回到原场景。
3. 回到默认航程，在“实验对比 → 时间细分”选 32 倍或 64 倍并运行，再到“逐帧图传”选择相应的速率序列。开关“依赖前一帧”，对比无线传输超时与参考帧损失。细分只改变传播采样，决策周期仍为 20 ms。
4. 在“数据校准”导入 [航迹](examples/route.csv)、[复抽头](examples/synthetic-cir.csv) 和 [背景频谱](examples/synthetic-spectrum.csv)。后两者为 2437 MHz、20 MHz、下行的合成输入。可预览合并后再应用。“信道剖析 → OFDM 检验”可检查循环前缀过短时的失真。每一步都可导出结果。
5. 在“数据校准 → 独立验证”用[双频合成记录](examples/synthetic-windows.csv)核查观测窗误差。该入口在场景副本里移除两个频段的回放，保留拟合、地物和共存时间表。查看实测时请使用未用于调参的另一条航线，保留无读数的失败时刻。

导入数据只在浏览器内处理。**刷新前请导出完整场景 JSON**，它保存已应用的链路、航迹、地物、设备、种子和回放值，可能包含敏感位置。未应用的输入、逐帧工作负载、各实验临时选项和运行缓存需另存。导出菜单的“打印实验报告 / PDF”记录主工作台当前基准配置。复杂实验请同时导出对应 CSV。

## 结果怎样解读

| 同一组合成对照 | 可观察的差异 |
|---|---|
| 两台设备分别占用 50%，平均 I 都为 −67.38 dBm | 同步时门限中断 50%，交替时 100%。每个设备单独活动时就足以让该例低于 5 dB |
| 单源期望占用 32%，平均连续发送 2 或 200 ms | 平均 I 相差约 0.06 dB，比特过期从 0% 变为 5.22%。长突发使队列长时间得不到补充服务 |
| 固定同一双频自适应记录，滨江园区，20 ms 快照 | 约 9.750 s 射频中断中，0.200 s 在仅有噪声时仍发生，9.550 s 由外部干扰新增。重新选频会改变结果 |

以上数字均来自本地示例。接收机增益、真实天线方向图、功率控制、自适应选频、编码、重传和视频恢复逻辑需要具体设备的测量。通用厂商模板采用公开上限下方 1 dB 的场景假设。O4 专题另提供 FCC 样机参考和可调余量的 SRRC 假设。**不据此声明 DJI 图传实际性能、许可频率、合规功率、可飞距离或安全性。** 该工具仅作离线计算与授权测量分析，没有发射、控制或接入无线设备的功能。

## 命令行运行

使用 Node.js 20 或更新版本。分发的四个程序均已打包，无需安装依赖。路径有空格时加引号。请每次选择独立的输出目录，程序会覆盖目录内的同名结果文件。

```bash
node dist/airlink.mjs --help
node dist/airlink.mjs examples/scene0.json run/base 0 30
node dist/airlink.mjs examples/scene0.json run/refined 2 30 32
node dist/airlink.mjs examples/alternate.json run/alternate
node dist/video.mjs examples/scene0.json run/video - 175 30 30 4 32
node dist/video.mjs examples/scene0.json run/video-custom examples/synthetic-frames.csv 175
node dist/holdout.mjs examples/scene0.json examples/synthetic-windows.csv run/check
```

- `airlink.mjs` 依次接受场景编号 0–5 或 JSON、输出目录、重复次数、检查时刻（秒）、每个时隙内的传播采样次数。前三个统计序列和归因取基准分辨率。指定细分时另外输出 `refined.json`。重复试验输出 `trials.csv`。OFDM 与抽头取当前策略下所选时隙。
- `video.mjs` 依次接受场景、目录、帧记录或 `-`、网络时限（ms）、帧率、关键帧间隔、关键帧大小比、细分次数。载入真实帧记录后忽略合成流的三个参数。`onTime` 是独立帧假设下的按时送达数，`decodable` 使用前帧依赖，具体见 [数据字典](docs/field-data.md)。
- `holdout.mjs` 依次接受场景 JSON、独立观测窗 CSV 或 `--sample`、输出目录。输出清除回放后的配置、每窗残差和分组统计。已知偏差的合成检验仅用于核对软件。如何设计独立验证见[测量说明第 5 节](docs/field-data.md)。
- 本地浏览器版和命令行共享 TypeScript 计算内核。跨浏览器的三角函数末位可能不同。下行接收点在地面，上行接收点随飞行器移动。上下行要分别计算。

## 重新构建与复核

```bash
npm ci
npm run check
npm test
npm run build
npm run examples
npm run awgn
npm run study
npm run mc -- 120
npm run refine
```

自带结果文件可直接用于构建。重新生成研究结果后再运行一次 `npm run build`，以更新网页里的静态对照表。120 次试验和 128 倍细分的耗时取决于 CPU。网页可在计算过程中停止重复试验和时间细分。

可选 Python 校验使用 Python 3.12，依赖版本见 [requirements.txt](requirements.txt)。浏览器检查和手册生成需要 Chromium，默认寻找系统安装，可用 `CHROMIUM` 指定可执行文件。中文手册使用 Noto Sans CJK SC。下列校验均使用已打包的本地应用。

```bash
python3 -m pip install -r requirements.txt
python3 tools/verify.py
python3 tools/check_video.py
python3 tools/check_holdout.py
python3 tests/browser_smoke.py
python3 tools/flight_reference.py
python3 tools/generate_docs.py
python3 tools/report.py
```

首次从原始资料重新拟合需要网络，约数十 MB。也可提供已有的原始文件目录。脚本在 `results/` 记下输入文件的 SHA-256 摘要。原始射线仿真表、NIST 扫频文件和外部射线追踪器代码均未放入压缩包。

```bash
python3 tools/fit_urban.py
python3 tools/prepare_spectrum.py
npm run build
```

## 源码导读

| 路径 | 内容 |
|---|---|
| `src/engine/geometry.ts`、`channel.ts` | 局部几何、菲涅耳区、绕射、复反射、空间阴影与时变复抽头 |
| `interference.ts`、`attribution.ts` | 接收滤波、联合占用时间积分、固定选频下的共同分摊 |
| `service.ts`、`refinement.ts`、`video.ts` | 因果选档与切频、双时间尺度、比特与逐帧两种排队模型 |
| `diagnostics.ts`、`ofdm.ts` | 星座、近时域快照、有限前缀与分数时延基带检验 |
| `data.ts`、`gates.ts`、`validate.ts`、`exports.ts` | 测量回放、鲁棒拟合、配对测量分离、边界与单位 |
| `holdout.ts` | 独立观测窗、分频段及遮挡分组、误差统计和门限漏报 |
| `src/ui/`、`src/worker.ts` | React 界面与独立计算线程，计算时无需请求外部服务 |
| `tools/`、`tests/` | 构建、命令行、数值实验、独立复算、端到端浏览器校验 |

更多出处、数据许可和用途边界见 [研究索引](docs/research.md) 与 [第三方说明](THIRD_PARTY_NOTICES.md)。


## 校验交付包

压缩包内的 `SHA256SUMS.txt` 列出构建产物、源码、示例、文档和测试的文件摘要。解压后可在 AirLink 目录运行 `sha256sum -c SHA256SUMS.txt`。先校验再重新构建，重新生成的运行时间和 PDF 时间戳可能不同。重新完成上面的构建与检查后，可运行 `python3 tools/release.py --output ../release` 生成包含新摘要的完整项目、离线应用和 RF8 三个发行包。GitHub 自动生成的源代码压缩包不含发行摘要。
