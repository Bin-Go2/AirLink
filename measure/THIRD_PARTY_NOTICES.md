# 资料与第三方组件

- RF8 原创代码、配套文档与合成练习图案默认按 MIT 许可发布。许可原文在完整项目或独立 RF8 发行包根目录的 LICENSE。lab 目录另按 GPL-3.0-or-later 授权。第三方组件、数据和商标保留各自条件。
- AirLink RF8 是外部测量研究工具，与 DJI、北京交通大学、Analog Devices、Raspberry Pi、Ettus、Keysight 或仪表供应商没有隶属、授权或背书关系。产品名和商标归各自权利人。公开型号、单价、接口和参考数字见 [资料清单](docs/Sources.csv)。报告不分发 DJI 固件、设备协议、用户录像、原始厂商文档或完整原始射频样本。
- [Raspberry Pi Pico SDK 2.2.0](https://github.com/raspberrypi/pico-sdk/releases/tag/2.2.0)、TinyUSB、Newlib 等固件依赖的许可说明见 [Pico SDK](firmware/licenses/pico-sdk.txt)、[TinyUSB](firmware/licenses/tinyusb.txt)、[Newlib](firmware/licenses/newlib.txt)。仅随包附上为原版 Pico 编译的应用程序及相关源码，编译器、SDK 与构建工具需用户自行安装。构建使用 GCC Arm Embedded 14.2.1 及其运行库，见 [GCC Runtime Library Exception](https://www.gnu.org/licenses/gcc-exception-3.1.html)。
- 主程序所需 Python、NumPy、pySerial，测试可选的 SciPy、Playwright、浏览器，以及光学处理所需 FFmpeg、ffprobe 均由用户另行安装。随包测试片是程序生成的几何计时图案与像素序列，无真实人物、飞行影像、无线载荷、音乐或现场声。
- 实验室目录的 GPL-3.0-or-later 源码见 [许可全文](lab/COPYING.txt)。UHD、FFTW3、设备固件和 FPGA 镜像均未分发。
- Stefan Tschimben, Siddhartha Subray, Aric Sanders and Adam Wunderlich (2022). [Wi-Fi and Bluetooth I/Q Recordings in the 2.4 GHz and 5 GHz Bands with Low-Cost Software Defined Radios](https://doi.org/10.18434/mds2-2731), National Institute of Standards and Technology, version 1.3.2. 方法见 [NIST TN 2237](https://doi.org/10.6028/NIST.TN.2237)。选取配置 1 下 Wi-Fi 双频室内外记录的部分区间，使用 FFT 计算能量，再量化为相对功率、归一化统计和占用掩码。原派生数据制作日期为 2026-12-25。本次额外分析日期为 2026-12-27，按记录键复用派生功率并重新分窗比较固定跨测点偏移。详见 [逐记录来源](analysis/input/o4_iq_sources.csv)、[方法](analysis/method.md)、[使用条件与声明](analysis/input/nist.txt)。本次修改由项目独立完成，不代表 NIST 的研究结论或认可。该数据未记录 DJI 设备或画面故障。

