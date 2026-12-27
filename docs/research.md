# 北交大 AI-CHANNEX 与无人机信道建模资料索引

[工作台](../dist/index.html) · [计算原理](model.md) · [测量接口](field-data.md) · [实验与验证](results.md)

## 1　核查范围

截至 2026 年 12 月 24 日，按游客可见入口逐项核查 [北京交通大学无线信道智能建模与仿真推演平台](https://aichannex.bjtu.edu.cn/)。英文名称为 BJTU AI-CHANNEX，站方将其展开为 AI-Driven Channel Nexus for Modeling, Simulation & Inference。覆盖 8 个栏目或操作入口、9 个模型详情、13 个案例配置和 4 个公开回放，共 34 个不同的页面链接。另单列介绍视频及资料来源。清单只覆盖本次可访问的公开内容。账号空间、内部接口、未公开的训练数据、模型权重与管理员计算不在核查范围。

站方介绍显示，平台由北京交通大学现代通信研究所团队开发，负责人为何睿斯。研究涉及无线传播、移动通信和轨道交通等场景。首页列出密集城区、郊区、轨道交通、乡村和车载等场景，展示 Transformer、ResNet、CNN、3GPP、UNet、GNN、Diffusion、ITU-R 和 LLM 等技术类别。技术类别不能直接当作九个部署模型的逐一清单。A800 训练集群、500 TB 存储、4090 推理集群为网站自述，未核验硬件或在线算力。

本项目独立实现接收机、传播与业务计算，不需要登录北交大平台。网站可见性与公开复用权限是两件事。未申请账号、未下载受限结果、未将用户数据发送到该站。

## 2　游客可见的入口


| 栏目 | 主要内容 |
| --- | --- |
| [平台首页](https://aichannex.bjtu.edu.cn/) | 研究定位、任务入口、场景、硬件和案例 |
| [关于我们](https://aichannex.bjtu.edu.cn/about/) | 北京交通大学现代通信研究所及团队信息 |
| [智能预测](https://aichannex.bjtu.edu.cn/online-simulation/) | 大尺度、地图、小尺度与选址配置 |
| [模型广场](https://aichannex.bjtu.edu.cn/model-square/) | 九个模型条目及详情 |
| [应用案例](https://aichannex.bjtu.edu.cn/application-case/) | 来源标签、案例及频段 |
| [模型验证](https://aichannex.bjtu.edu.cn/model-validate) | 公开验证场景与任务选择 |
| [实时推演](https://aichannex.bjtu.edu.cn/real-time-simulation/) | 多节点案例、回放与权限说明 |
| [推演配置](https://aichannex.bjtu.edu.cn/real-time-simulation/create) | 节点、路径与结果配置 |



- **智能预测** 提供大尺度单点或路径模式、区域无线电地图、小尺度收发链路与基站选址。页面可见地图选点、框选或文件上传、模型及频率配置。不同任务的输入和输出不同。
- **访客与计算权限** 页面提示账户申请需审核。通过后可运行大尺度、地图、小尺度任务并下载自己的预测结果。实时推演与选址计算提示管理员权限。公开回放界面可查看，浏览不等同于获得新任务计算权。
- **实时推演** 配置分为基本信息、通信节点和预测范围，可选链路预测、无线电地图或物理层通信。公开回放可见固定与移动节点、起点和目标点、倍速及参考信号接收功率。未发现游客可直接导出的、可作为本项目校准真值的 DJI 视频链路原始记录。
- **模型验证** 公开案例链接直接进入对应的任务和场景配置。下表的“实测”沿用站方字段，表示该案例标签。公开配置页并不交付原始测量、训练切分或无条件复现精度的能力。

### 视频观察

站方[介绍视频](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4)长度约 132.8 秒。按代表性画面归纳，不把画面中的宣传精度数字当作独立验收依据，也没有使用音频转写。



| 跳转 | 画面要点 | 对本项目的启发 |
| --- | --- | --- |
| [22 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=22) | 测试设备与采集 | 先明确接收参考面、标定和时间同步 |
| [44 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=44) | 传播物理与环境数据结合 | 区分材料、几何和学习残差 |
| [66 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=66) | 卫星影像、深度、点云与链路条件 | 路径损耗与 PDP 是不同输出，需分别验证 |
| [91 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=91) | 大尺度任务 | 用同一频点、同一收发对的 PL 驱动接收预算 |
| [100 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=100) | 小尺度任务 | 复相位、时延与能量共同决定频率选择性 |
| [111 s](https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4#t=111) | 移动节点与物理层 | 保持一条航迹上的 S、I、N 和队列时间对齐 |



## 3　九个模型条目

七个传播与地图条目，另有两个辅助条目。公开列表中的九条更新日期均为 2026-11-20。以下把页面内容概括和本项目的使用判断分开。



### 01　[基于Transformer的大尺度预测模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-341058723f06455ba169493141a81457)

大尺度预测 · 200 MHz – 5.9 GHz · 城市 / 郊区 / 乡村

遥感、地形和收发端几何特征分支，结合 Swin Transformer 与迁移。列表下限为 200 MHz，详情实验描述从 30 MHz 起。详情报告迁移学习可缩短训练时间 60%–75%，并报告远距离 RMSE 改善 3.62 dB。两项都缺少与本地无人机数据等价的基准，不能据此设置误差条。

应用判断　郊区 RMSE 4.71 dB 为站方数据。用本地航线留出检验距离与遮挡残差。


### 02　[基于多模态MoE的大尺度基座模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-05350c29d1e04004b569d8d94837cc44)

大尺度预测 · 800 MHz – 5.9 GHz · 城市 / 郊区

以多模态特征和专家路由刻画传播条件，联合估计路径损耗和功率时延谱。详情用未见频点的时延谱及损耗序列说明多任务输出，整体趋势一致仍需逐快照核查。

应用判断　用损耗替换信号的传播项。路径损耗不能单独确定同频占用或误码率。


### 03　[基于地物识别的大尺度预测模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-d24b108ccdbc4c27b048f79a5604a781)

大尺度预测 · 5.9 GHz · 城市

从地物语义中区分道路、建筑和植被，利用卷积模型预测大尺度损耗。页面通过比较加入建筑、道路和植被等特征的实验描述场景泛化。其影像语义并不提供本地屋顶的真实高程。

应用判断　本平台用有高度的地物多边形。5.9 GHz 案例不能视作 5.8 GHz 实测。


### 04　[基于神经传播场的无线电地图模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-c2e1f0d4a40f42d09bf2e7371c3166cb)

无线电地图 · 1 GHz – 10 GHz · 城市 / 郊区

以距离项和环境残差重建覆盖，候选直达、反射与透射信息进入条件查询。页面叙述六城训练、两城验证、两城测试。部分室内结果依 P.2109 作统计扩展。公开验证为室外样本，不能将 4.097 dB 当成 5.8 GHz 未见频点的独立精度。

应用判断　站方在杭州、郑州 112 张室外验证图报告 RMSE 4.097、MAE 2.654 dB。2.6 / 5.8 GHz 属于另留的未见频段。


### 05　[基于UNet的无线电地图模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-578fd9aac5f1490ebd9eea07fcb8b894)

无线电地图 · 200 MHz – 5.9 GHz · 乡村

物理先验结合乡村覆盖分割与多站融合。页面强调地形高程、射线仿真与大范围空间分割。多个发射站的覆盖合成需要明确目标信号和干扰的身份。

应用判断　同制式协作信号要区分相位条件。独立共存设备在此按非相干功率叠加。


### 06　[基于多模态MoE的小尺度基座模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-4fdb1bbc44e5469ebec0f51c4386aaa9)

小尺度预测 · 800 MHz – 5.9 GHz · 城市 / 郊区

模型广场单列小尺度任务，详情同样介绍多模态 MoE 与联合学习。与大尺度 MoE 同时介绍多模态专家和多任务建模。将其视为两个任务入口，不推断两套独立可下载权重。

应用判断　PDP 约束抽头的功率与时延。只有功率时，不能唯一确定各径相位。


### 07　[基于Resnet的小尺度预测模型](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-f298c826f63c439bbc0d2d0e772ebfe4)

小尺度预测 · 5.8 GHz · 城市 / 郊区

全局与局部两路影像特征、语义分割与几何信息，输出抽头时延线特征。站方在绝对 PDP 热图展示中使用 −160 dB 显示底限。色标底限不是接收噪声或可用灵敏度。

应用判断　最贴近 5.8 GHz 的公开对照。先比 RMS 时延扩展，再比相同带宽下的频率选择性。


### 08　[【辅助模型】基站选址](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-0b854fb606794864a62986acf80cf022)

基站选址 · 未限定单一频段 · 城市 / 郊区 / 乡村

遗传算法与无线电地图预测配合，按站数或覆盖率优化。站方示例在 256 × 256 网格上按 RSRP 高于 −83 dBm 的覆盖率优化，给出 8 个站点或 85% 目标覆盖率示例。该门限没有用于无人机视频业务。

应用判断　多站覆盖和单站图传目标不同。工作台可移动地面站，单独观察链路变化。


### 09　[【辅助模型】通信物理层评估](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-602134d90c3040d79c85b0223c6076c1)

物理层通信 · 未限定单一频段 · 城市 / 郊区 / 乡村

调制、信道、均衡到 BER、EVM 与吞吐，涵盖 PSK、QAM、OOK、OFDM 和 ZF / MMSE。详情包括扩频、OFDM、信道估计、均衡、译码与 BER/EVM。我们能对照其中四个 AWGN 数值，详见下文。

应用判断　平台内置单流星座试验与队列层，适合拆开信道估计、编码和业务假设。


## 4　案例与回放

13 个公开案例包括 7 个路径损耗、3 个地图、3 个 PDP。7 条被标为实测。此处最直接相关的是两条 5800 MHz 城区 PDP。没有将其他频点的城区、郊区或乡村案例当作 2.4 GHz 真值。



| 案例配置 | MHz | 关联模型 | 站方标实测 | 更新 |
| --- | --- | --- | --- | --- |
| [城区场景1路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=7f80baad-c8ae-4f95-9b51-6be8ee63ad7f) | 5900 | 基于地物识别的大尺度预测模型 | 是 | 2026-01-30 |
| [城区场景2路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=da6603ee-f452-4b4f-9788-8e62f350d970) | 5900 | 基于地物识别的大尺度预测模型 | 是 | 2026-01-29 |
| [城区场景3路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=f0aec6de-c404-47af-9f57-970d76a0447d) | 5900 | 基于多模态MoE的大尺度基座模型 | 否 | 2026-11-23 |
| [城区场景4路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=cee689b9-164a-4584-af46-9dbc05c8db9a) | 1400 | 基于多模态MoE的大尺度基座模型 | 否 | 2026-11-22 |
| [郊区场景1路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=9e7612e9-5166-4601-b223-10f6c4e413a2) | 425 | 基于Transformer的大尺度预测模型 | 是 | 2026-01-31 |
| [郊区场景2路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=a985a63a-0c3d-44ed-b3fc-f8abffb50626) | 4150 | 基于Transformer的大尺度预测模型 | 是 | 2026-01-21 |
| [郊区场景3路径损耗预测](https://aichannex.bjtu.edu.cn/model-validate?caseId=9f6f4567-97fd-4562-aebb-ca18525209d0) | 247.5 | 基于Transformer的大尺度预测模型 | 是 | 2026-01-30 |
| [城区场景1无线电地图](https://aichannex.bjtu.edu.cn/model-validate?caseId=21238cf4-2ec6-4bd7-ad10-02271f2db9fe) | 3500 | 基于神经传播场的无线电地图模型 | 否 | 2026-11-12 |
| [郊区场景1无线电地图](https://aichannex.bjtu.edu.cn/model-validate?caseId=97bf71ad-4d80-4992-b032-cf166e7e8837) | 2100 | 基于神经传播场的无线电地图模型 | 否 | 2026-11-13 |
| [乡村场景1无线电地图](https://aichannex.bjtu.edu.cn/model-validate?caseId=83c938be-eb72-4871-8a2c-5fedd05b1718) | 5900 | 基于UNet的无线电地图模型 | 否 | 2026-01-29 |
| [城区场景1功率时延谱估计](https://aichannex.bjtu.edu.cn/model-validate?caseId=80c47cb0-08eb-47f1-b788-5b712e4d3f4b) | 5800 | 基于Resnet的小尺度预测模型 | 是 | 2026-03-06 |
| [城区场景2功率时延谱估计](https://aichannex.bjtu.edu.cn/model-validate?caseId=eac31871-18e7-44e7-97bc-245a76ef92f8) | 5800 | 基于Resnet的小尺度预测模型 | 是 | 2026-03-06 |
| [城区场景3功率时延谱估计](https://aichannex.bjtu.edu.cn/model-validate?caseId=9db4d292-78a7-42b3-b4a3-27cf90c19483) | 1400 | 基于多模态MoE的小尺度基座模型 | 否 | 2026-11-21 |



回放只给出页面显示的月日，不推断年份。节点类型重复表示多个独立节点。



| 公开回放 | MHz | 页面日期 | 节点类型 |
| --- | --- | --- | --- |
| [北京城区多链路信道参数推演4](https://aichannex.bjtu.edu.cn/real-time-simulation/create?mode=replay&caseId=OFFLINE-CASE-752d41a6-e4c3-47e1-8e3b-d71c7197234a) | 1400 | 11/24 | 车辆节点、基站车辆节点、基站固定节点、行人手持节点、基站无人机节点 |
| [北京城区多链路信道参数推演3](https://aichannex.bjtu.edu.cn/real-time-simulation/create?mode=replay&caseId=OFFLINE-CASE-349eaffe-2f6d-413f-836f-5cdb430c933a) | 2600 | 11/23 | 基站车辆节点、基站无人机节点、行人手持节点、无人机节点、基站固定节点、基站固定节点 |
| [北京城区多链路信道参数推演2](https://aichannex.bjtu.edu.cn/real-time-simulation/create?mode=replay&caseId=OFFLINE-CASE-574d2c5f-18ea-4830-af5d-758f9c719e6c) | 5900 | 11/23 | 基站车辆节点、行人手持节点、无人机节点、基站无人机节点、基站固定节点、基站固定节点 |
| [北京城区多链路信道参数推演1](https://aichannex.bjtu.edu.cn/real-time-simulation/create?mode=replay&caseId=OFFLINE-CASE-c737462a-0fd3-4510-96d3-97978bfb86fb) | 5800 | 11/22 | 车辆节点、基站无人机节点、行人手持节点、基站车辆节点、基站固定节点、基站固定节点 |



## 5　独立复算公开基带基准

对照[站方物理层评估第四节](https://aichannex.bjtu.edu.cn/model-square/components/model-detail?modelId=MODEL-602134d90c3040d79c85b0223c6076c1)的四个白噪声测试点。每个点恰好统计 240,000 个有效比特。使用独立实现、种子 4173、平坦复信道、128 个载波与 ZF。理想 EVM 为 10^(−Es/N₀[dB]/20)。末个未填满的 OFDM 符号仅将有效部分计入统计。



| 调制 | Es/N₀ | 站方 EVM | 理论 EVM | 独立复算 | 相差百分点 | 无噪声错误数 |
| --- | --- | --- | --- | --- | --- | --- |
| QPSK | 16 dB | 15.88% | 15.849% | 15.858% | -0.0218 | 0 |
| 16QAM | 19 dB | 11.20% | 11.220% | 11.214% | 0.0139 | 0 |
| 64QAM | 23 dB | 7.08% | 7.079% | 7.068% | -0.0122 | 0 |
| 256QAM | 30 dB | 3.16% | 3.162% | 3.151% | -0.0094 | 0 |



[复算代码](../tools/awgn.ts)和[结果](../results/awgn.json)均随包提供。四点近似一致只说明理想白噪声下的误差尺度合理。无法由这四点验证官网完整信道、编解码器、干扰模型或 DJI O4。

### 站内阅读线索

模型详情还列出 Swin Transformer（Liu 等）、U-Net（Ronneberger 等）、NeRF（Mildenhall 等）、Holland 的遗传算法著作、Proakis 与 Salehi 的 Digital Communications、Weinstein 与 Ebert 的基于离散傅里叶变换的频分复用论文，以及 3GPP TS 38.211、TS 38.104、ITU-R P.525、P.2109。这些是页面文献线索。与平台关联更直接的 He、Huang、Qiu、Wang 等论文和版本链接见下表。标准中基站发射 EVM 限值不能充当消费无人机接收门限。

## 6　如何选其他无线信道方法



| 方法 | 合适的问题 | 首先检查的边界 |
| --- | --- | --- |
| Friis 与 P.525 | 在给定孔径、功率和斜距下核对量纲 | 遮挡、反射与相消均未包含 |
| 双径、P.526、P.2040 | 低空视距、平面反射、主刃影响 | 水面波动、多个绕射屏及三维建筑侧壁 |
| 相关随机场与几何随机信道 | 同一轨迹的相关衰落和跨频统计 | K、PDP、角扩展和相关距离需要本地拟合 |
| 低空视距概率与 3GPP | 大区域统计规划、蜂窝基站或空中终端 | 标准高度与拓扑，38.901 的 UMa/UMi 常见终端上限 22.5 m |
| Sionna RT 与三维射线 | 有精确材质、坐标和建筑网格时求复抽头 | 材料、漏径、反射次数、场景精度、仿真成本 |
| QuaDRiGa | 多天线和空间一致性研究 | 阵列几何、校准参数及许可证范围 |
| ns-3 Spectrum 与 Wi-Fi | 协议、包时序、退避与竞争造成的联合占用 | 真实图传接入规则未公开，不能直接用 Wi-Fi 冒充 |
| 物理先验加数据回归 | 有本地标定或多城射线表时学习偏差 | 空间留出、信号可辨性、无路径和分布外预测 |



## 7　外部来源目录

共 54 个不同 URL。厂商页面可能按地区变化，标准会修订。范围列区分标准、理论、论文、原始数据、目录和仅核查书目信息的条目。关键数值请回到相应原始来源与数据处理脚本。


### 设备公开规格

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [DJI Mini 4 Pro · 图传规格](https://www.dji.com/mini-4-pro/specs) | 厂商规格 | O4 支持 2.4000–2.4835、5.170–5.250 和 5.725–5.850 GHz。2.4 / 5.8 的 SRRC 标称 EIRP 分别 <20 / <30 dBm，CE <20 / <14，FCC 均 <33。四天线 2T4R 的实现细节未公开。 |
| [DJI Air 3S · 图传规格](https://www.dji.com/air-3s/specs) | 厂商规格 | 同样列出双频功率范围。无阻挡、无干扰的图传最远距离附带测试条件，不能据此反解唯一的噪声系数和接收灵敏度。 |
| [DJI O4 Air Unit 系列](https://www.dji.com/o4-air-unit/specs) | 厂商规格 | 独立图传模块列出 5.1 和 5.8 GHz，与双频航拍机产品线区分。5789.5 MHz 是系列页面中的示例中心频率。 |


### 传播与噪声

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [ITU-R P.525-5 · 自由空间损耗](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.525-5-202411-I!!PDF-E.pdf) | 公式 | 各向同性点对点收发，L = 20 log₁₀(4πd/λ)。给定距离与 EIRP 时，高频段损耗更大。 |
| [ITU-R P.526-16 · 绕射](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.526-16-202511-I!!PDF-E.pdf) | 公式 | §2.1、§4.1 第一菲涅耳区及孤立单刀刃近似。应用只取主导边缘，复杂屋群须用多刃或射线追踪复核。 |
| [ITU-R P.2040-4 · 材料与结构](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.2040-4-202509-I!!PDF-E.pdf) | 公式 | 平面界面的 TE / TM 复反射系数，见式 (31a)、(31b)。镜面路径单独合成，粗糙度为附加近似。 |
| [ITU-R P.527-6 · 地表电特性](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.527-6-202109-I!!PDF-E.pdf) | 方法背景 | 地面介电性质与类型、含水率、频率和温度相关。预设使用可调常数，未逐点解材料色散。 |
| [ITU-R P.833 · 植被](https://www.itu.int/rec/R-REC-P.833/en) | 范围对照 | 林带经验衰减、深度饱和及频率依赖。应用的每米系数与 35 dB 上限为可解释简化。 |
| [ITU-R P.2108 · 杂波损耗](https://www.itu.int/rec/R-REC-P.2108/en) | 范围对照 | 缺少实体地物时可考虑统计模型，已按建筑计算损耗时要避免重复计入。 |
| [ITU-R P.2109 · 建筑进入损耗](https://www.itu.int/rec/R-REC-P.2109/en) | 范围对照 | 室内外链路的额外损耗。应用对端点位于实体内给出警告，不自动添加固定穿透常数。 |
| [ITU-R P.1411-13 · 短距离室外传播](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.1411-13-202509-I!!PDF-E.pdf) | 范围对照 | 街道、屋顶与短距无线系统的模型选择参考。地面热点和空地目标链路采用不同传播假设。 |
| [ITU-R P.528-5 · 航空移动和导航](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.528-5-202109-I!!PDF-E.pdf) | 范围对照 | 长距空地链路可用的传播方法，适用于研究绕地、视距和时间变动。未在局部平地内核中实现。 |
| [ITU-R P.372-18 · 无线电噪声](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.372-18-202609-I!!PDF-E.pdf) | 方法背景 | 区分天线外部噪声与可辨识共存源。已包含环境干扰的实测底噪不应再次作为独立源相加。 |
| [NIST · Boltzmann 常量](https://physics.nist.gov/cgi-bin/cuu/Value?k) | 常数 | k = 1.380649 × 10⁻²³ J/K。带宽按等效噪声带宽处理，噪声因子参考温度为 290 K。 |
| [Tse & Viswanath · 第 2 章](https://web.stanford.edu/~dntse/Chapters_PDF/Fundamentals_Wireless_Communication_chapter2.pdf) | 理论 | 无线信道的带通信号、复基带、时间和频率选择性、多普勒与相干尺度。 |
| [Tse & Viswanath · 第 5 章](https://web.stanford.edu/~dntse/Chapters_PDF/Fundamentals_Wireless_Communication_chapter5.pdf) | 理论 | 高斯信道容量、并行信道和快慢衰落。把干扰视为附加高斯噪声是一种条件近似。 |
| [Rahimi & Recht · Random Features](https://papers.nips.cc/paper_files/paper/2007/file/013a006f03dbc5392effeb8f18fda755-Paper.pdf) | 理论 | 使用随机傅里叶特征构造连续空间相关场，避免同一点重访或改变步长时独立抽取阴影。 |


### 空地与仿真

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [Khawaja 等 · 空地传播模型综述](https://arxiv.org/abs/1801.01656) | 综述 | 环境、飞行高度、机体、天线、路径损耗、时延和多普勒的测量依据与建模分类。 |
| [Al-Hourani 等 · 最优低空平台高度](https://doi.org/10.1109/LWC.2014.2342736) | 书目信息 | 仰角与视距概率用于无地图覆盖研究。已知建筑轮廓时宜保留确定遮挡。 |
| [3GPP TR 38.901 v18.0.0](https://www.etsi.org/deliver/etsi_tr/138900_138999/138901/18.00.00_60/tr_138901v180000p.pdf) | 范围对照 | §7.4 的 UMa / UMi 常用终端高度上限 22.5 m，§7.6.3 讨论空间一致性。不能把常规地面适用域任意外推到飞行高度。 |
| [3GPP TR 36.777 v15.0.0](https://www.3gpp.org/ftp/Specs/archive/36_series/36.777/36777-f00.zip) | 技术报告包 | 空中 UE、蜂窝上下行干扰与天线方向性研究。蜂窝接入与点对点图传的基站、功控和调度不同。 |
| [NVIDIA Sionna RT](https://nvlabs.github.io/sionna/rt/) | 工具文档 | 有三角网格、材料和天线参数时可求多路径与覆盖。应用从公开 RT 链路表独立回归，运行时无需 GPU。 |
| [QuaDRiGa](https://quadriga-channel-model.de/) | 工具文档 | 适于多天线、轨迹时变、簇演化和空间一致性研究。可作为简化散射簇之外的进一步对照。 |
| [ns-3 · Spectrum 模块](https://www.nsnam.org/docs/models/html/spectrum.html) | 工具文档 | 多制式频率网格、信道与功率谱共存。可用于验证频谱积分。 |
| [ns-3 · Wi-Fi 架构](https://www.nsnam.org/docs/models/html/wifi-design.html) | 工具文档 | 需要竞争退避、包长、重传与相互载波感知时，应进一步用协议级网络仿真。独立突发过程仅表示占用。 |


### 公开数据与实测

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [Alex 等 · 双城 UAV Wi-Fi 射线数据](https://doi.org/10.6084/m9.figshare.34704303.v1) | 用于回归 | 慕尼黑训练，佛罗伦萨整城留出，各 9 万行，2.4 / 5 / 6 GHz。模拟数据。无路径记录单列，不当作零损耗。 |
| [NIST · 工业场所无线电测量](https://doi.org/10.18434/T44S3N) | 用于相对谱 | 盖瑟斯堡机械车间的两段被动扫频记录。使用 Loc1 MidSouth 第一批，按 20 MHz 窗口做相对统计。 |
| [NIST · 工业无线测量下载页](https://www.nist.gov/elisdindex/networked-control-systems-group/project-downloads-wireless-systems-industrial) | 原始数据 | 被动测量列表提供频率设置、RBW、检波器与带时间戳的样本。数据处理脚本检查频率单元和时间。 |
| [Smith 等 · NASA 空地窄带传播统计](https://ntrs.nasa.gov/citations/20180005226) | 实测论文 | 表 2 的 C 频段为 5030–5091 MHz。地形与反射可造成相对自由空间的正负偏差，不能直接套作 5.8 GHz 参数。 |
| [NASA · 水面空地宽带信道](https://ntrs.nasa.gov/citations/20140010366) | 实测论文 | 水面镜面和偶发多径会改变时延扩展。平台的平面镜像未包括波谱与移动散射体。 |
| [低空无人机 2.5 GHz 莱斯 K 因子](https://doi.org/10.3390/drones9020086) | 实测论文 | 天线布置、简单与复杂环境对 K 有影响。2.5 GHz 研究支持按环境拟合，不给出通用 K。 |
| [UCSB · 2.4 GHz 802.15.4 航空采集](https://doi.org/10.3390/s19163479) | 实测论文 | 表 1 为 GLM / ZINB 模型估计。实验使用独立无线电，RSSI 与成功接收相关，飞行平台品牌不能代表图传协议。 |
| [5.8 GHz 低空无人机杂波研究](https://doi.org/10.1109/LAWP.2021.3128747) | 书目信息 | 有针对性的 5.8 GHz 外部参考。仅核查书目信息，没有从摘要反推实测参数。 |
| [物理辅助的低空链路损耗与不确定性](https://doi.org/10.3390/drones10100727) | 实测论文 | 433、740、1500、3300 MHz。借鉴按时间和场景划分验证集的思路，未移植其系数。 |
| [Zhu 等 · 城郊、农田与水面 CIR](https://doi.org/10.17632/pztzfz4vy4.2) | 数据说明 | 1.4 / 3.2 / 4.9 GHz，含实测与射线结果。频率和数据来源要分别标注。未用于本平台训练。 |
| [Zhu 等 · 多场景空地 CIR](https://doi.org/10.17632/8p6r8ft4fz.2) | 数据说明 | 3.6 GHz 空地实测数据目录，供抽头和时间对齐格式参考。未直接载入。 |
| [无人机控制与图传信号采样](https://doi.org/10.5281/zenodo.4264467) | 元数据 | 实验室信号录制可研究波形与占用，不能单独验证户外距离损耗或图传服务率。 |
| [2.4 GHz 室内 ISM 频谱占用](https://doi.org/10.21227/2zh7-zk86) | 元数据 | 室内四种环境的占用数据目录，不作为默认突发参数依据。 |
| [UCSB · 2.4 GHz 飞行测量数据目录](https://doi.org/10.25349/D9KS3W) | 元数据 | 数据目录可核查项目背景。本次高度对照使用已发表论文表 1 的估计值，未取得逐包原始日志。 |


### 智能信道研究

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [He 等 · AI 赋能信道预测范式](https://arxiv.org/abs/2601.09205) | 预印本 | 物理与数据协同、环境表征和链路预测。与站点模型说明互证研究方向，不据此推断线上权重。 |
| [COST INTERACT · 智能信道建模框架](https://arxiv.org/abs/2411.11798) | 论文稿 | 连接测量、环境描述、学习任务、评估与迁移的结构。本平台对应保留独立传播、数据和评估层。 |
| [Huang 等 · AI 无线传播 I](https://doi.org/10.1109/TAP.2022.3149663) | 书目信息 | 信道表征和天线与信道的联合优化。模型广场所引论文。 |
| [Huang 等 · AI 无线传播 II](https://doi.org/10.1109/TAP.2022.3149665) | 书目信息 | 场景识别与建模。模型广场所引论文。 |
| [Qiu 等 · 增强卫星影像的 CNN 损耗预测](https://doi.org/10.1109/LAWP.2023.3321037) | 书目信息 | 为地物识别和特征提取提供研究线索。 |
| [Wang 等 · 卫星影像与深度损耗预测](https://doi.org/10.1109/TMLCN.2024.3454019) | 书目信息 | 遥感几何与距离先验的进一步研究线索。 |


### 频段与使用边界

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [47 CFR § 2.106 · 国际脚注 5.150](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-A/part-2/subpart-B/section-2.106) | 频率划分 | 脚注所列 ISM 应用范围为 2400–2500 与 5725–5875 MHz 等。具体图传产品的使用子段和工作条件需另查。 |
| [47 CFR § 15.247 · 部分扩频和数字调制设备](https://www.law.cornell.edu/cfr/text/47/15.247) | 美国条文 | 含 2400–2483.5、5725–5850 MHz。此处用于区分频段概念，不自动判定产品归属、合规功率或使用地区。 |
| [ETSI EN 300 328 V2.2.2](https://www.etsi.org/deliver/etsi_en/300300_300399/300328/02.02.02_60/en_300328v020202p.pdf) | 欧洲标准 | 2.4 GHz 宽带数据传输设备的射频与接入要求。工程掩模和矩形积分不能代替标准一致性测试。 |
| [无人驾驶航空器飞行管理暂行条例](https://www.gov.cn/zhengce/content/202306/content_6888799.htm) | 中国政府网 | 第十五条涉及无线电管理、特定频率和型号核准等条件。参数输入范围不代表操作许可。 |
| [民用无人驾驶航空器运行安全管理规则](https://www.gov.cn/gongbao/2024/issue_11246/202403/content_6941841.html) | 国务院公报 | 涉及运行环境、通信链路检查与指挥控制链路。示例上行服务率不用于判定真实运行安全性。 |


### 视频与时序

| 来源 | 核查范围 | 用途与限制 |
| --- | --- | --- |
| [ITU-T H.264 · 视频编码](https://www.itu.int/rec/T-REC-H.264/en) | 编码标准 | 解释视频编解码背景。平台以已编码帧大小作为输入，未执行视频压缩或解码。 |
| [RFC 6184 · H.264 的 RTP 负载格式](https://www.rfc-editor.org/rfc/rfc6184.txt) | 协议文档 | 第 4 节中 IDR 图像可断开更早的解码依赖。平台将 key_frame=1 定义为可独立恢复点，普通 I 帧不一定满足该条件。 |
| [RFC 3550 · RTP](https://www.rfc-editor.org/rfc/rfc3550.txt) | 协议文档 | 第 5.1 节区分时间戳与网络送达时间。请先对齐采集、编码入队与接收时钟，不能直接把 RTP 时钟值用作秒。 |
| [ITU-T G.1010 · 多媒体业务质量分类](https://www.itu.int/rec/T-REC-G.1010-200111-I/en) | 业务参考 | 媒体时延、丢失与业务体验是不同指标。时限与参考依赖由用户设置，不使用通用体验等级推定特定设备。 |


数据使用与归属详见 [第三方说明](../THIRD_PARTY_NOTICES.md)。
