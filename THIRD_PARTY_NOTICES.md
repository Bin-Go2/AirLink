# 第三方代码与资料说明

本项目独立实现图传工程仿真。名称、商标、模型与论文归各自权利人所有。引用公开规格和研究结果不代表厂商、数据提供者、学校或政府机构参与或认可本项目。

## 项目授权范围

项目默认 [MIT 许可](LICENSE)适用于原创应用、脚本和配套文档。可选的 [measure/lab 接收机与工具](measure/lab/) 按 GPL-3.0-or-later 提供，许可全文见 [COPYING.txt](measure/lab/COPYING.txt)。公开数值、第三方材料、嵌入式运行库与商标仍受下列各项及 [RF8 组件说明](measure/THIRD_PARTY_NOTICES.md) 的相应条件约束。合成练习片为项目生成的计时图案。其余录像、第三方硬件固件和实地采样未附入。

## 运行时代码

浏览器版内嵌下列软件。许可原文保存在 HTML 内和下列文件中。开发依赖的完整版本、下载地址与摘要见 [package-lock.json](package-lock.json)。

| 组件 | 版本 | 许可证 |
|---|---|---|
| React | 19.3.1 | [MIT](docs/licenses/react.txt) |
| React DOM | 19.3.1 | [MIT](docs/licenses/react-dom.txt) |
| Scheduler | 0.28.0 | [MIT](docs/licenses/scheduler.txt) |
| Lucide React | 0.577.0 | [ISC 与源自 Feather 的 MIT 部分](docs/licenses/lucide-react.txt) |

网页使用本机可用字体。PDF 由本机打印，可能包含字体子集。地图为合成示意，参考链接指向各机构原站。随包提供的场景、航迹、共存时段、标注为 synthetic 的 CSV 与默认帧表均为合成示例。

## 公开资料与衍生数值

- [北京交通大学 AI-CHANNEX](https://aichannex.bjtu.edu.cn/) 的可见条目、任务类别、案例标签与四个 EVM 参考值用于建立索引和数值对照。没有包含站方训练权重、私有数据、视频文件或后台软件。
- [DJI Mini 4 Pro](https://www.dji.com/mini-4-pro/specs)、[DJI Air 3S](https://www.dji.com/air-3s/specs) 与 [DJI O4 Air Unit](https://www.dji.com/o4-air-unit/specs) 的公开频段和功率上界用于限定示例解释。平台未获取 DJI 固件或内部链路参数。下列 O4 增补仅使用对应型号的公开发射台架读数。
- [NIST 工业无线环境测量](https://doi.org/10.18434/T44S3N)，Gaithersburg Machine Shop，2015-04-07。程序中保留本项目重新积分、按中位数归一化和量化后的相对序列及统计摘要。变换方法、输入摘要和署名入口见 [处理脚本](tools/prepare_spectrum.py) 与 [记录](results/nist-observation.json)。原始文件未附入。数据和分析按现状提供，无担保，也不代表 NIST 推荐。
- [Innocent Alex 等，双城无人机射线追踪数据，Figshare v1](https://doi.org/10.6084/m9.figshare.34704303.v1)。资料说明列出 I. Alex、U. E. Uyoata、A. A. Noku 和 A. H. Jabire。仅分发本项目计算的回归系数、样本计数与误差摘要。本次元数据未标明确定的开放许可，说明文件中的示例许可不能当作授权。未复制原始表、地图、第三方代码或权重。需要原始数据时请依据原站适用条件获取。
- M. Nekrasov、R. Allen、I. Artamonova 和 E. Belding，[*Optimizing 802.15.4 Outdoor IoT Sensor Networks for Aerial Data Collection*](https://doi.org/10.3390/s19163479)，Sensors 19(16), 3479 (2019)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。使用表 1 的部分模型估计，统一高度基准，计算相对变化、距离敏感性与自由空间对照，并重绘曲线。见[原文所列数据目录](https://doi.org/10.25349/D9KS3W)。未把模型估计当作逐包样本。
- A. Smith、D. W. Matolak 与 R. J. Kerczewski的 [NASA NTRS 空地传播资料](https://ntrs.nasa.gov/citations/20180005226)。表 2 选取五类环境的 C 频段衰落量分位数，沿用原文相对自由空间损耗的符号。未把 5030 至 5091 MHz 的统计量当作 5.8 GHz 标定值。

[研究索引](docs/research.md)和[来源表](docs/sources.csv)列出更多原始链接和每项的用途。各标准、型号规格、论文及外部网站内容以发布机构的版本和许可为准。

## Air 3 与 Air 3S 增补资料

- [DJI Air 3](https://www.dji.com/air-3/specs)、[Air 3S](https://www.dji.com/air-3s/specs) 和 [RC 2](https://www.dji.com/rc-2/specs) 原厂规格、手册与 [FCC 检测资料目录](docs/o4_exhibits.csv)。本项目重新整理报告中的频率、带宽、传导功率、增益等事实数据并计算派生指标。原始报告的版面、图件与标识归相应主体。未分发原件、测试软件、飞行记录或产品固件，未获官方授权背书。
- [NIST 工业无线观测](https://doi.org/10.18434/T44S3N)。在原版基础上增加三个测点、两个频段的归一化频谱、有效带宽和分箱误差。见[测量文件清单](docs/o4_sweep_sources.csv)。
- Stefan Tschimben, Siddhartha Subray, Aric Sanders and Adam Wunderlich (2022). [Wi-Fi and Bluetooth I/Q Recordings in the 2.4 GHz and 5 GHz Bands with Low-Cost Software Defined Radios](https://doi.org/10.18434/mds2-2731), National Institute of Standards and Technology, version 1.3.2. 方法见 [NIST TN 2237](https://doi.org/10.6028/NIST.TN.2237)。选取配置 1 下 Wi-Fi 双频室内外记录的部分区间，使用 FFT 计算能量，再量化为相对功率、归一化统计和占用掩码。更改日期为 2026-12-25。保留区间出处、数字摘要和派生能量，不含射频原始内容。以上处理由项目独立完成，NIST 不对输出作担保或认可。详见 [NIST 使用条件与声明](docs/licenses/nist.txt)。
- 虞涛菘、杨倩倩、胡卓、李明锴、吴嘉俊、苏煜繁、潘俊宇、史治国、陈积明。[DroneRFc-MM 反无人机多模态实测数据集](https://doi.org/10.11999/JEIT260889)，电子与信息学报 2026，48(11)，4625–4632。[数据 DOI](https://doi.org/10.57760/sciencedb.j00173.00094)。只用论文与目录识别机型、采集和标注范围，未导入其数据。其余候选集、证据限制和校验值见[补充索引](docs/o4_sources.csv)。
- 光学与同步脚本按需调用用户单独安装的 FFmpeg 和 ffprobe。未附二进制。测试代码用自制时标生成无声图案进行回归测试。用户录像、现场日志与复核材料应依当地法规和授权处理。
