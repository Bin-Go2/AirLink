# 实验室双窗口接收

本目录为可选 Linux 工具。两台 USB 3 USRP B210，每台开启两个 RX2 接收通道，只算功率及相关残差。不保存原始 IQ、不解析协议、不打开 TX。**仅用于经授权的地面固定台架**。若只需要同步检波与画面，用主程序即可。

## 连接及边界

1. 先保持 B210 输入端接。核对接收机版本、校准、最大峰值和直流电平。B210 官方给出的最大射频输入为 -15 dBm，保守规划实测峰值低于 -25 dBm。近端天线可能远超直觉，先用足够额定的独立仪表核对最坏峰值及预选器带外抑制，必要时使用固定衰减、限幅保护和隔直。保护器本身也必须测量压缩和失真。绝不直接连接发射机、飞行器或遥控器。
2. 低频板观察 2.4 GHz，另一台观察 5.8 GHz。每板 CH0 为 M 侧主探头，CH1 为 A 侧飞机参考，均接 RX2。UHD 通道与面板映射须用隔离、低电平有线信号逐个核查。B210 同板共接收本振，无法设置两个相隔数 GHz 的接收频点。每板 2 路 25.6 MS/s，复样 16+16 位，约 204.8 MB/s，两个独立 USB 3 控制器。锁定增益，避免自动增益破坏功率比较。
3. 使用同一 10 MHz 与 1 PPS 的独立分配输出，分别接两台 B210 的 REF IN 与 PPS IN。参考 B210 型号和硬件版本，用无板内 GPSDO 的配置。先用示波器在真实终端阻抗下核对电平、沿、偏斜、宽度和锁定状态。B210 的 PPS 最高 5 V，10 MHz 最高 15 dBm。第三路 PPS 由经验证的电平转换、缓冲及必要的脉宽整形送给 Pico GP14，限定 0 至 3.3 V、上升沿、宽度 2 至 500 ms。禁止不明时钟直入 GPIO。不可把 10 MHz 接入 GP14。
4. 复用 RF8 的 LED 和 ADC。射频前端各自独立。若用经验证的隔离功分器共享天线，整套线缆和分支需重新校准。时钟分配只建立时间与频率参考，不能保证两台设备的载波相位相同。
5. 当前代码每板只积分**固定中心 ±10 MHz**。带宽或中心不确定、漂移、自动换频和 40 MHz 业务需另作标记。报告显示的是观察窗能量。完整覆盖两段另需一对带保护带的宽带接收系统，连续有效带宽至少分别超过 83.5 和 125 MHz。X410 等宽带设备需要不同流量、FPGA、网络和采集代码。本工具不适配 X410。

## 构建

建议本地 Linux x86-64、g++ 12 或更高、UHD 4.8 与匹配的 FPGA 镜像、FFTW3 单精度及开发头、GNU Make。按发行版及设备厂商指南安装。Debian 类系统中需要的包通常为 g++、make、libuhd-dev、uhd-host、libfftw3-dev。根目录安装 Python 基础依赖。以下驱动检查只针对手边两台 USB 设备，用真实序列号替换 SN1 和 SN2，并保管好日志，不共享标识。

```sh
make -C lab
make -C lab check
uhd_usrp_probe --args "type=b200,serial=SN1"
uhd_usrp_probe --args "type=b200,serial=SN2"
python -m lab.paired capture --help
```

check_dsp 用合成复数和已知功率测试 FFT、能量归一、残差和近满幅拒绝，不接硬件。计时不包含 USB、UHD 及 I/O。先确认 dual 编译成功、设备识别为 B210、两路有锁定传感器、接收机端口和时钟正确，再做约 10 至 30 秒台架接收链自检。确认主机无丢包。

## 采集

```sh
python -m lab.paired capture LAB01 --port /dev/ttyACM0 --run L01 --seconds 60 --sn SN1 SN2 --centers 2437.5 5787.5 --gains 0 0 0 0
```

端口为专用 Pico。中心 MHz 仅为命令示例，须按独立测得的频谱或可信证据填写。增益按 M24、A24、M58、A58 顺序填已表征的固定值。示例从最小增益开始，不能以此替代峰值保护。只允许 0 至 60 dB 内的整数设置。

只通过 paired.py 启动。C++ 程序在外部秒沿后安排两台板在下一个秒沿归零，通知 Python 让 Pico 进入 ARM。Python 验证命令和首包延迟，以发现可能的 1 秒错位。第 2 秒按硬件时间开始接收，结束前留 1 秒。60 秒采集两个 20 MHz 窗口各 57,000 行。GPIO PPS 计时用采样间隔作保守量化界，逐秒线性映射。外部延迟、线缆、电平转换、时钟内插误差仍须实测。

丢包、元数据缺失、时间跳变、锁相异常或过流时不插值。遇到 .partial 请留作故障分析，另开目录重采。采集前后与电源温度变化时核对基准。先看 session.json、joint.json 及无效率，再看 dBFS。原始 ADC 电压与 LED 时标在 LAB01/raw 下。

```sh
python tools/o4_sync.py view.mp4 --run L01 --led 200,120,20,20 --edges LAB01/raw/edges.csv --other-ms 6 --out aligned
python -m rfmeasure analyze LAB01/raw Lview --scene bench --channels 8 --events events.csv --sync aligned/sync.csv --audit aligned/sync_audit.json --onset-ms 12
python -m lab.paired join LAB01 Lview L-context.csv --other-ms 1
```

这里的 LED 区域和误差数值是示例，用实测值替换。第一条 --other-ms 覆盖外摄与 LED。最后一条 --other-ms 另覆盖 RF 时钟分配、模拟链和 PPS 插值残差。join 按同一批次和原始数据摘要核对两张功率表，只统计最早可能显示起点前的完整 250 ms，未覆盖或不可判断会留痕。

## 残差能说明什么

每毫秒 25,600 个复样点，100 个不重叠矩形窗 FFT，每个 256 点，频格间隔 100 kHz。保留 -100 至 +100 的频格，两端半权。功率按复数模等于 32768 的理想整格正弦为 0 dBFS。监测直流尖峰、镜像、带沿滚降以及带外泄漏，饱和和全零失效。对每个频格分别用奇数组估计至主路的复比例，在偶数组计算预测残差，再交换两组。解释比例为 1 减残差与主路功率之比，交叉预测可以为负，不截成零。

- 目标的另一条空间流、参考端低信噪比、时变信道和参考链误差都会留在残差中。
- 两支天线都能收到的外部发射也可能被抵消。相关部分不等价于 S，残差不等价于 I，也不应直接当作 D。
- 不要把 dBFS、解释比例或相关残差写入绝对功率标定表。独立测量幅频、噪底与混合真值后，才考虑建立下一版定量模型。

[硬件限制](https://kb.ettus.com/B200/B210/B200mini/B205mini)　[UHD B2x0 手册](https://files.ettus.com/manual/page_usrp_b200.html)　[多设备同步](https://files.ettus.com/manual/page_sync.html)　[接收元数据](https://files.ettus.com/manual/structuhd_1_1rx__metadata__t.html)

本目录标注 GPL-3.0-or-later 的源码按 [GNU GPL v3](COPYING.txt) 或其后版本提供。自行安装 UHD 与 FFTW。本包不分发这些库或其 FPGA 镜像。

