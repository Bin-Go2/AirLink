# AirLink RF8　Air 3S 与 DJI RC 2 的双频外部观测

版本 1.0，资料核对至 2026-12-27。面向自有设备或获授权测试，适用拆桨静态台架及正常、合规飞行中的地面接收观测。**不拆机，不连接 DJI 数据口，不解析协议，不向空中发射任何测试信号。**

项目可独立于 AirLink 主平台运行。没有随包的 DJI 同步实测真值，也未在此工作环境进行真实硬件联调。只用规则和数学假设能得到的量都有明确标记。先读 [操作手册](docs/Guide.pdf)，也可看 [HTML 版](docs/Guide.html)。购买与借用计算在 [BOM.xlsx](BOM.xlsx)。到现场可打印 [单场记录单](docs/Field-card.pdf)。

## 买第二组探头之前

先打开 [双探头选型试算](Design.html)，比较“弱干扰”和“位置改变”。两者设定的真实 I 都是 −58 dBm，只有辅助路对目标的实际响应不同。前者只给上限，后者会通过区间宽度检查却漏掉真值。拖动读数误差、方向差和比例误差，检查哪一项值得花钱改善。下载的 221 行带 design_only 标识，模拟条件不可用于实机标定。

## 先做一次演练

1. 解压完整目录，在桌面 Chrome 或 Edge 打开 [多事件演示](Example.html)。所有射频、门控、噪声及事件都是人工构造的。默认选中一条已对时的卡顿记录。调至 250 ms，移动游标查看哪些时段可做分离。定位到未确认项时，游标保留在原位。
2. 单独打开 [带测试片的回放](Practice/Replay.html)，点“联动本地原片”，选 [Sync-test.mp4](Practice/Sync-test.mp4)。上排为直视源，下面一排模拟屏幕，右侧方块模拟硬线 LED。点“显示或隐藏播放条”可避免播放器遮挡。若系统浏览器不支持 H.264，可离线查看对应 [事件映射](Practice/event-map.csv)、[判帧结果](Practice/duration-check.csv)。
3. 想试标注，可在 [O4-Field.html](O4-Field.html) 的“录像复核”页先填写 SIM_A3S，加载同一练习片并导入 Practice/candidates.csv。候选均默认待复核。不要把练习片导入上面的多事件演示，两者是不同的合成实验。

## 主程序

在含 `rfmeasure` 的根目录运行。推荐 Python 3.11 或 3.12。Windows 若 `python` 不可用，可改为 `py -3.12`。Unix 上可使用 `python3`，也可先使用独立虚拟环境。基础程序只用 NumPy 和 pySerial。光学分析需在 PATH 中另装 `ffmpeg` 和 `ffprobe` 6 或更高版本，重建测试片需要 FFmpeg 含 libx264。脚本和报告运行时不连接网络。

```sh
python -m pip install -r requirements.txt
python -m rfmeasure --help
python -m rfmeasure init work
python -m rfmeasure demo demo01
python -m rfmeasure demo drift01 --drift
python -m tools.rehearsal practice01
python -m rfmeasure noise examples/y.csv ref-test.csv
python -m analysis.stress stress01
```

每一项都使用新目录或新文件，禁止覆盖旧结果。普通 demo 使用理想时标加显式误差，8 行标注有 5 个可配对起点。drift 刻意破坏静默检查使分量全部撤回。rehearsal 走实际 FFprobe、FFmpeg、标尺解码、五次闪灯对时和事件表流程，只有一个已知停更。最后两条分别复算示例 Y 因子与几何敏感性、NIST 跨地点压力测试。它们都不需要硬件。

## 真机第一场

### 准备

- [接线与验收](docs/Hardware.md)。只使用自己的原版 Pico RP2040。先备份已有程序。依手册仅刷写该板。先拔下与本任务无关的串口设备，确认 Pico 端口。避免把命令发给飞机、遥控器或其他仪器。
- 地面台架拆桨、安全散热。O4-Field.html 启动标尺并全屏。外摄相机直接拍下绑在独立支架上的 LED、遥控器屏幕和原始标尺。飞行只拍灯与遥控器，独立操作员负责采集，设备不装上飞机。
- 每组实验有本地编号，如 B01。不使用序列号、姓名和坐标。将固件、相机、地区、射频链、通带与切换证据存入 work/record.csv。工作日记与录像本地保存。准备首批测量时，按机型和地区可用功能选 [手动试采表](examples/pilot-fixed.csv) 或 [自动试采表](examples/pilot-auto.csv)，先填计划，后填实际观察与依据。保留异常和无事件场次。

### 采集

```sh
python -m rfmeasure ports
python -m rfmeasure capture usb01 --port COM5 --run TEST1 --seconds 10 --selftest
python -m rfmeasure capture dc01 --port COM5 --run DC1 --seconds 5
python -m rfmeasure dc dc01 dc-check.json --volts 0.367 0.733 1.100 1.467 1.833 2.200 2.567 2.933
```

第二条是 USB 测试模式，最后两条只在完成电阻梯接线后运行，八个电压换成万用表加载实测值。通过后断电，拆掉电阻梯，接上检波模拟输出。端口换成实际名称。Unix 上可能是 /dev/ttyACM0 或 /dev/cu.usbmodem... 。

```sh
python -m rfmeasure capture raw01 --port COM5 --run B01 --seconds 60 --delay 5
python -m rfmeasure slice raw01 samples.csv --ms 0 1000
python -m rfmeasure analyze raw01 qc01 --scene bench --channels 4
```

延时可选，便于返回标尺全屏。时间零点由硬件边沿定义，不能依赖延时启动精度。开始 RF 前约一秒启动实时录像，RF 结束约一秒后停止。缺帧、失焦、LED 遮挡和闪灯漏检请重录。60 s 每次约 13.58 MB 原始采样文件。可用 5 至 600 s，默认为 10 kS/s/路，支持 `--rate 5000`。建议以 60 至 180 s 分段。5 至 10 s 仅适合电气和 USB 自检，前后多录过长会使时标覆盖率不足。

- 第一批建议另做 [五段电压对照](docs/Hardware.md#第一次开机的五段对照)。用 `python -m rfmeasure baseline load0 bg0 link bg1 load1 first-check --channels 4 --polarity falling` 检查端接、前后背景和灯线串扰，极性需事先核实。
- 四路指 M24、M58、R24、R58。两路仅 M24、M58。台架还可扩展 A24、A58、Y24、Y58。物理 ADC 总是同步转换八路。未接的输入按数据表接地。
- `--scene field` 限制 2/4 路，禁用分离。自动选频时两路同步记录，也无法仅靠 ADC 电压确定哪段承担图传。5.1 GHz 与 4G 不在这两路的目标频带内。
- 不带 `--profile` 可直接分析电压，未标定的 dBm、S、I、N、SINR 留空。只有满足 [标定与数据字典](docs/Calibration.md) 时才使用 `--profile checked.json --rig R8`。不要复用演示标定。

### 视频与一一配对

以下假设外摄原片为 view.mp4。所有框都是原始视频显示方向下的 x,y,w,h，以像素计。LED 只框发光面，不可框到图传里转播的光。两个码带各框完整两排。重新测量误差，下面数字只是命令占位示例。

```sh
python tools/o4_sync.py view.mp4 --led 200,120,20,20 --run B01 --edges raw01/edges.csv --other-ms 6 --out aligned
python tools/o4_optical.py view.mp4 --run B01 --rc 24,116,384,40 --source 24,24,384,40 --view-fps 30 --out optical
```

没有光学码带可以跳过第二条。用 O4-Field.html 的复核页，输入 B01，导入视频与可选候选表。两位复核人独立完成整段标注，不先看射频。保留媒体标识、人工复核进度和丢帧遮挡区间。使用 `python tools/o4_agreement.py A-review.json B-review.json agreement` 核对差异。裁决后导出 events.csv。没有事件时也保存已完整复核证明及仅含表头的 CSV。

```sh
python -m rfmeasure analyze raw01 view01 --scene bench --channels 4 --sync aligned/sync.csv --audit aligned/sync_audit.json --events events.csv --onset-ms 12
```

手工读取五个标记时，按 work/sync.csv 填所有标记的帧时间中点和实际 RF 时间。使用 `--sync work/sync.csv --video-ms 62000 --marker-ms 15` 替代 `--sync aligned/sync.csv --audit aligned/sync_audit.json`。两个数分别换成全片时长和含帧夹距、曝光及其他仪器项的合计时标误差。仍需 `--onset-ms`。禁止以视频转播的时钟对时。

## 看哪几个结果

|文件|用法|
|---|---|
|raw01/session.json、adc.csv|每路原始极值、时标、摘要与错误。保留 raw.rf8 和 edges.csv 原件。|
|view01/timeline.html|打开后点事件或对照，支持原片联动。视频通过本地文件对象播放，报告不含用户视频。|
|event-map.csv|每条标注对应唯一编号，时间映射和有效性状态。保留越界、左删失与无法判定的事件。|
|event-windows.csv|每个可配对起点分 2.4 与 5.8 两行或多组窗。区分时段覆盖、测量覆盖与条件估计覆盖。|
|matched-controls.csv|最早可能起点前 250 ms 对同场前后对照。重叠事件、无合适对照或覆盖不足会标出。|
|band-24.csv、band-58.csv|逐毫秒电压、方向参考、总功率、可行范围、条件点与静默背景。空白为未知或无有限界。|
|noise-reference.csv|仅有已登记的噪声条件时生成。每行一个端口、固定值、有效时段及假设来源。|
|quality.json|各频段状态计数、静默复核、时钟与部分来源摘要。看到高原始可用率不等于分离有效。|

时间表以第一帧 PTS 为视频零点。浏览器可能因容器编辑表、首 PTS 或关键帧显示差异而有偏移。联动时先核实第一闪，手动预览修正不会重写研究数据。自动核验覆盖文件长度、时长和可用时 4 个最多 64 KiB 片段的摘要，不等于整片鉴定。原片和证据以本地只读归档为准。

## 进一步验证

- [硬件、固件与线序](docs/Hardware.md)　[校准与判废](docs/Calibration.md)　[实验室双接收机](lab/README.md)　[测试记录](docs/Checks.md)　[公开出处](docs/Sources.csv)　[第三方说明](THIRD_PARTY_NOTICES.md)
- 与 AirLink/O4 共享光学候选、手工标注及时间标记字段。原 O4 的 rf.csv 需要经验证的实际中心频率、带宽、独立信号和同一参考面的背景。不要把宽带包络、S+I+U+N、任意 dBFS 或相关性残差直接填进去。
- 当前报告采用双边时序保护、整段复核和事后对照，用来复盘。未来预测实验必须重新构造只使用过去信息的特征，按设备、地点与日期留出独立场次。

