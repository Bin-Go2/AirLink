# 安全与隐私 · Security and privacy

## 报告问题

请优先使用 GitHub 仓库的 **Security → Report a vulnerability**，如果仓库当前提供该入口。若入口不可用，请在 Issues 中仅请求维护者提供私密沟通方式。请勿在公开议题附上可利用步骤、访问令牌或未脱敏的记录。提供对应版本、受影响模块、预期行为与必要的无害样例即可。

If private vulnerability reporting is available, use the repository's **Security** tab. Otherwise request a private channel in a minimal public issue. Do not include exploit details, secrets, identities, raw logs or recordings in the public message.

## 测量资料

- 将真实视频、射频文件、场地记录和设备资料保存在仓库之外。分享最小复现时优先用项目生成的合成数据。不要上传坐标、航迹、设备序列号、家庭网络标识、原片、个人影像或音轨。
- 不向飞机、遥控器写入程序。随附 UF2 只面向专用 Raspberry Pi Pico RP2040。烧写前确认备份、板型和 GPIO 电压。请阅读 [RF8 硬件验收](measure/docs/Hardware.md)。
- 本机网页只需回环地址。只打开可信来源的 HTML 和运行脚本。解压后可用发布摘要核对下载完整性。摘要不能验证测量真实程度。
- 本项目不提供发射干扰信号、解码私有载荷或控制飞行器的功能。测量必须获授权并遵守当地的飞行、无线电与隐私规定。
