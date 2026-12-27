练习 01　单次停更，模拟 RC 2 预览
所有像素、RF、电压、噪声、通带和状态都由代码生成。合成标定不适用于真机。
这段片和上层 Example.html 是两个不同的模拟实验，请勿混用事件表。

直接回放
1. 先解压。打开 Replay.html，点“联动本地原片”，选择同目录 Sync-test.mp4。
2. 上面码带每帧更新，下面每 4 帧更新一次，右下方小方块是五个直视 LED 脉冲。
3. 点击唯一的卡顿记录。尝试切换显示起点、事件前窗、同场对照与两个频段。
4. 用上层 O4-Field.html 的录像复核页，输入 SIM_A3S，加载这段录像并导入 candidates.csv。
   候选默认未确认。检查标尺停止及恢复时刻后确认事件，导出并对照 events.csv。

已知输入与预期输出
录像 480 × 180，1486 帧，实时 120 fps。模拟图传 30 fps，正常更新迟 14 个外摄帧。
合成 RF 时刻 = 1.0001 × 视频时刻 − 140 ms。第一个 RF 闪灯时刻为 800 ms。
最后一次正常更新 3200.000 ms，本应更新 3233.333 ms，首个恢复 3700.000 ms。
额外停更 466.667 ms。按相邻帧夹距报约 458.334 至 475.000 ms。
理论 RF 起点 3093.657 ms。按可见的闪灯拟合得到约 3094.638 ms。
合成时间误差预算约 ±21.641 ms。它由对时残差、取帧夹距及人工指定的仪器和起点项构成。
真实误差不能从这里继承。116.667 ms 是成功更新的合成光学延迟中位数。

重做解码
从上层目录执行，需预先安装项目依赖、FFmpeg 和 ffprobe。
python tools/o4_sync.py Practice/Sync-test.mp4 --led 432,122,24,24 --run SIM_A3S --edges Practice/edges.csv --other-ms 6 --out practice-clock
python tools/o4_optical.py Practice/Sync-test.mp4 --run SIM_A3S --rc 24,116,384,40 --source 24,24,384,40 --view-fps 30 --out practice-video

重建整条模拟链
从上层目录运行 python -m tools.rehearsal practice01
需要带 libx264 的 FFmpeg。命令另建原始二进制、合成参考和报告，不会覆盖练习文件。
不同 FFmpeg 版本的压缩结果和视频指纹可不同。使用同次生成的影片和报告。
实机命令有单独的场景与配置验证，不接受模拟数据和模拟标定。
