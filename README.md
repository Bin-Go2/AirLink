# 空链 AirLink

[![GitHub 自动检查](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml)

**[▶ 在线体验 AirLink](https://bin-go2.github.io/AirLink/)**　无需下载、安装或登录。打开浏览器即可仿真、试算与回放。

[English](README.en.md) · [首页更新记录](https://bin-go2.github.io/AirLink/#updates) · [离线发行版](https://github.com/Bin-Go2/AirLink/releases/latest) · [操作指南](USER_GUIDE.zh-CN.md) · [参与贡献](CONTRIBUTING.md)

一条无人机图传链路卡住了，究竟是信号变弱、干扰变强，还是接收端恢复画面耗时过长？在同一航迹上反复仿真，用公开测试数据核查假设，再把双频记录与画面逐次对齐。

[![进入空链在线实验室，拖动干扰功率并查看 SINR](docs/assets/overview.png)](https://bin-go2.github.io/AirLink/)

## 三分钟上手

1. 打开[在线实验室](https://bin-go2.github.io/AirLink/)，拖动干扰功率滑块。信号和噪声保持不变，观察 SINR 的变化。
2. 在[点对点信道仿真](https://bin-go2.github.io/AirLink/dist/index.html)中，用相同航迹对比短突发与长突发。相同的平均干扰功率可能带来不同的帧超时结果。
3. 打开[双探头选型试算](https://bin-go2.github.io/AirLink/measure/Design.html)，依次选择“弱干扰”和“位置改变”。观察接收比例失准时区间怎样偏离真值。
4. 打开[单次停帧回放](https://bin-go2.github.io/AirLink/measure/Practice/Replay.html)。合成练习片自动载入，点击播放即可核对约 467 毫秒的停帧与双频记录。

网页在浏览器中计算和处理所选文件。连接真实探头采集数据仍需在本机运行 [RF8 采集程序](measure/)。现场敏感记录建议使用离线版处理。

<details>
<summary>离线使用和本机运行</summary>

下载[离线应用](https://github.com/Bin-Go2/AirLink/releases/latest/download/AirLink-Offline.zip)或[完整项目](https://github.com/Bin-Go2/AirLink/releases/latest/download/AirLink.zip)，解压整个目录后双击 `Start.html`。离线回放时手动选择 `measure/Practice/Sync-test.mp4`。

若浏览器限制本地文件，在完整项目中安装 Node.js 20 以上版本，运行 `node tools/serve.mjs --lab` 后访问[本机入口](http://127.0.0.1:3000/)。该命令只提供固定的网页和资料，默认只监听本机。

</details>

## 如何选择工具

| 要研究的问题 | 可运行的入口 | 参考资料 |
| --- | --- | --- |
| 遮挡、反射、频谱重叠怎样影响 SINR、容量与视频帧？ | [仿真工作台](https://bin-go2.github.io/AirLink/dist/index.html) | [图解手册](docs/manual.pdf) · [模型与假设](docs/model.md) · [数值检查](docs/results.md) |
| Air 3、Air 3S 和 RC 2 的公开发射参数能说明什么？ | [O4 实证工作台](https://bin-go2.github.io/AirLink/dist/AirLink-O4.html) | [实证手册](docs/O4-Guide.pdf) · [公开数据分析](docs/o4-data.md) · [分组盲测](docs/o4.md) |
| 如何同步记录 2.4 / 5.8 GHz 和屏幕上的异常？ | [RF8 采集程序](measure/) · [标尺与复核](https://bin-go2.github.io/AirLink/dist/O4-Field.html) | [操作手册](measure/docs/Guide.pdf) · [接线](measure/docs/Hardware.md) · [预算](measure/BOM.xlsx) |
| 信号与干扰还能否分开？ | [双探头试算](https://bin-go2.github.io/AirLink/measure/Design.html) · [回放](https://bin-go2.github.io/AirLink/measure/Example.html) | [校准与判废](measure/docs/Calibration.md) · [软件检查](measure/docs/Checks.md) |

### 证据边界

- **仿真**使用可编辑的传播、频谱与视频服务模型。工程假设、预设门限和合成样本均不代表 DJI 的私有算法。
- **公开实测**包括 [414 条发射测试记录](results/o4_power.csv)和 [NIST 环境观测的派生结果](docs/o4_iq_sources.csv)。发射台架功率、环境能量与遥控器内部接收功率是不同的量。
- **外部测量**首先得到混合功率。只有在排除遥控器自身发射、测得噪声与两路传递范围、完成独立验证后，才在限定台架条件下报告 S、I 和 SINR 区间。正常飞行模式不反演分量。
- **真机验证仍待完成**。尚无满足要求的 Air 3 / Air 3S + RC 2 同步射频和画面故障真值。现有材料无法给出卡顿、花屏、图传中断或遥控失联的预测准确率，不能用于飞行安全决策。

<details>
<summary>查看仿真界面</summary>

![点对点仿真工作台](docs/assets/dashboard.png)

</details>

## 运行与开发

预构建网页和命令行都已随仓库提供。前两个命令在新目录写入结果，请勿复用已有测量目录。

```sh
node dist/airlink.mjs 0 run/sim
node dist/o4.mjs demo run/o4
node dist/o4.mjs --help
```

只需进行仿真或浏览器回放时可以跳过下面的安装。前端开发推荐 Node.js 24，Python 推荐 3.12。

```sh
npm ci
npm run check
npm test
npm run build
npm run lab
```

可单独下载 [RF8 采集套件](https://github.com/Bin-Go2/AirLink/releases/latest/download/AirLink-RF8.zip)。从仓库根目录进入 `measure`，在独立的 Python 环境执行下列命令。第一条演示无需串口和射频设备，光学演练另需带 libx264 的 FFmpeg 和 ffprobe。

```sh
cd measure
python -m pip install -r requirements.txt
python -m rfmeasure demo demo01
python -m tools.rehearsal practice01
```

## 版本与自动发布

**更新 `main` 即可发版。** 直接推送和合并 PR 都会触发 [AirLink checks](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml)。工作流读取上次正式版以来的提交，按最高影响级别升一次版本。测试通过后自动提交版本信息、创建标签、发布三个 ZIP 和[更新日志](https://github.com/Bin-Go2/AirLink/releases/latest/download/CHANGELOG.md)，再同步在线实验室。

| 提交标题或说明 | 影响 | 从 v1.3.0 出发的示例 |
| --- | --- | --- |
| `fix: 修复频谱单位` 或 `修复功率标尺` | 修复 | v1.3.1 |
| `feat: 增加双频对比` 或 `新增对照实验` | 新功能 | v1.4.0 |
| `feat(api)!: 替换旧接口` 或单独一行 `BREAKING CHANGE: 修改数据格式` | 不兼容变更 | v2.0.0 |

普通描述、性能优化和文档变更默认升修复版。与上个正式版文件完全相同则跳过发版。无需手改版本或打标签。版本提交由机器人写回 `main`，下次本地开发前先同步分支。详见[版本规则与重试方法](CONTRIBUTING.md#自动版本与发行)。

[首页更新记录](https://bin-go2.github.io/AirLink/#updates)展示正式版和历史下载入口。[线上版本清单](https://bin-go2.github.io/AirLink/version.json)提供实际构建提交、版本历史和文件摘要。复现实验时请记录“线上构建”的提交号或使用指定版本的离线包。

完整的检查、浏览器测试、复算和构建发行包见 [开发与验证](CONTRIBUTING.md)。内置检验数据见 [results](results/) 和 [RF8 灵敏度分析](measure/analysis/method.md)。

## 材料与使用条件

[AI-CHANNEX 与信道建模索引](docs/research.md) · [O4 资料目录](docs/o4_sources.csv) · [射频器件与采购来源](measure/docs/Sources.csv) · [仓库内版本摘要](CHANGELOG.md) · [引用方式](CITATION.cff)

仅在获授权环境开展被动观测。拆桨台架不得启动电机。正常飞行由独立人员负责记录，不主动施加干扰或制造失联。请将原片、精确坐标、序列号和私有实验记录保存在仓库外，提交前参阅[安全与隐私](SECURITY.md)。

本项目与 DJI、北京交通大学、NIST 及仪器供应商无隶属关系。原创代码与文档默认采用 [MIT](LICENSE)，[实验室接收机目录](measure/lab/)采用 [GPL-3.0-or-later](measure/lab/COPYING.txt)。第三方代码、数据和商标保留原有条件，详见[全项目声明](THIRD_PARTY_NOTICES.md)与 [RF8 声明](measure/THIRD_PARTY_NOTICES.md)。
