# 标定与记录字典

读本文件前先看 [手册第 13 至 18 页](Guide.pdf)。以下为**外部接收参考面**的字段，不是 DJI 内部测量。每个频段独立表征，目标是判断哪些时刻可以估计 S、I，哪些时刻只允许保留疑点。同步测量不表示两个频段同时承担图传。

## 1　按现有证据选择模式

运行 `python -m rfmeasure init work` 会产生可填模板。所有 CSV 均为 UTF-8，逗号分隔，首行英文列名，点为小数点。运行编号、装置编号和试次编号使用 1 至 60 个英文字母、数字、下划线或连字符，建议以字母开头。单位为 MHz、ms、dB、dBm，另有显式标为 Hz、K、μs 和 mV 的字段。保持表头不变。仅启用有数据支撑的功能。

|可用设备及证据|操作|可报告结果|
|---|---|---|
|两路 M 或以上|省略 `--profile`|未标定电压时间序列。可靠性受带外响应、压缩、混叠和温漂影响。|
|能做幅度标定|absolute = true，提供 levels.csv|M 的通带总功率。八路还需 Y。|
|能辨别 R 或 R 与 A|gating = true，提供 gates.csv|方向指示与避让窗口。仅有两路时不能开。|
|能量、方向与噪声有参考|台架至少六路，absolute、gating、quiet_noise 为 true|R 和 A 同时静默时估算 D 与 I 区间。|
|固定几何、四条功率参考、独立混合真值齐全|八路台架，absolute、gating、separation 为 true|按验证域和全部质量门槛给外部 S、I 及 SINR 范围。|

`protocol.json` 中 kind 取 bench 或 field，channels 填 2、4、6、8。field 限 2 或 4。rig 是该套天线、线缆、滤波、检波、ADC 与几何布局的联合编号，profile 是标定批次。两个都要替换 SET_ 开头的占位文本。simulation 类型仅用于代码验证。

示例为有仪器完成幅度校准的两路台架设置。示例的证据编号与 0.8 dB 仅说明格式。实际使用时改为对应材料与实测不确定度。

```json
{
  "kind": "bench",
  "channels": 2,
  "rig": "R2",
  "profile": "CAL01",
  "absolute": true,
  "gating": false,
  "quiet_noise": false,
  "separation": false,
  "level_evidence": "POWER_METER_RECORD_A",
  "u_instrument_and_drift_db": 0.8
}
```

填好 work/cal/levels.csv，再运行以下命令。标定文件写在输入目录外，便于保留来源。

```sh
python -m rfmeasure fit work/cal checked.json
python -m rfmeasure analyze raw01 calibrated01 --scene bench --channels 2 --profile checked.json --rig R2
```

命令中的连接数、场景和 rig 必须与当前接线和标定记录一致。换天线、改变相对位置、更换增益、温度跑出校准区间、供电或线材改变，都要复核。fit 校验字段和值，并保存输入摘要。它无法判断所填证据是否来自合适的实验，须由研究者核验并归档原始凭证。请只用本机生成、未经编辑的 profile。

## 2　幅度与方向

### levels.csv

```text
port,stage,trial,freq_mhz,stimulus,known_dbm,code
M24,fit,L01,2442,cw,-35,10125
M24,check,L07,2442,wideband,-35,10170
```

上面只是格式示例，点数不足，不能拟合。M24 / M58 必需，八路还用 Y24 / Y58。code 指测到的原始 ADC 码。known_dbm 必须是同一接入面独立给出的功率。对宽带或混合波形，用选定滤波权重的等效功率统一定义，说明参考点和不确定度。禁止把总链发射 EIRP 直接填入。每个频段的通带、响应与频率变化须单独核实，未知活动信道不能假设固定窄带功率。

- 每个端口的拟合 fit 和检查 check 必须来自不同试次。两组均至少覆盖三个频点，分别近两个目标边缘（±3 MHz 之内）和中部（中心 ±目标跨度的 20% 以内）。每个拟合频点至少五个功率档，每个检查频点至少三档。各组每频点的共同覆盖至少 18 dB，总拟合跨度至少 20 dB。每个检查频点都要求有 wideband 和 mixture，允许 cw 作为附加参考。它们描述输入类型的记录，实际波形与峰均比需有证据。
- 推荐在隔离接收测试夹具内从低功率开始，留足峰值余量，先测端接、接着分档，再用不同日期的独立参考与多种占空比复查。每个功率记录覆盖稳定区。瞬时吸合、削顶、低端非线性或响应拖尾不能塞进线性区间。
- 线性回归关系为 code = slope × P_dBm + intercept。斜率由实际数据决定。拟合和检查中最坏的残差加上 u_instrument_and_drift_db，作为 u_m 或 u_y。后者要覆盖校准源、转换、失配、线损、波形、未扫频率与漂移的未计入部分。两个误差相加是条件界，不能用合成残差反推板卡精度。
- 分析只在每个样点均落入共同已检查量程时给 1 ms 总功率。每个样点独立逆变换到 dBm，再转 mW 求平均。AD8318 在电压形成前已经对包络作了非线性处理，软件无法消掉模拟滤波造成的未知偏差。用独立调制与混合波形验证不过时仅保留电压。

### gates.csv

```text
port,stage,trial,truth,code
R24,fit,G01,off,11750
R24,check,G09,on,7600
```

四路必须有 R24、R58。六路与八路还需 A24、A58。direction_evidence 指向独立方向真值材料。例为额外一组经表征的本机近场参考与时间同步示波器记录，且能确认自身与其他来源的隔离。供电状态或断开时的广播行为无法代表已连接时隙。禁止用待校验电压本身制造标签。

每个端口、每种状态 on/off、每种阶段 fit/check 各至少 10 点、2 个试次。算法由训练中位数判断正负斜率，在两簇间隔的 25% 与 75% 处设双阈值，中间区为未知。训练簇间隔需至少 50 码，检查点在正确一侧。超出全部观测到的码值范围时标为未知。任一 R 采样为确定发射，就将该毫秒标为 own。A 与 R 要求连续稳定，并对前后各 0.2 ms 留保护。验证时纳入对端活动、背景突发、温漂、邻带超强信号及模拟前端恢复。若保护不足、短时隙不可分，不能给方向结论。

### 从原始校准记录提取码值

把原始采集目录按场次 ID 放在 shots 下，如 shots/F001/raw.rf8。用同步独立仪器给每个稳定片段贴标签，按以下格式填写 work/segments.csv。区间为设备时间、整数 ms、左闭右开。每场一个 trial、一个阶段，同一端口片段不能重叠。

```text
capture,port,stage,trial,type,start_ms,end_ms,freq_mhz,stimulus,known_dbm,truth
F001,M24,fit,L01,levels,1000,1100,2442,cw,-35,
G001,R24,check,G09,gates,1700,1710,,,,on
```

```sh
python -m rfmeasure segments shots work/segments.csv extracted
```

稳定电平段至少 10 ms，用中位码作一次输入。方向每毫秒取最小及最大码，不把这些点计为独立重复。人工核对 windows.csv、provenance.json 与外部参考，确认无漂移与饱和后再汇入 work/cal。不得把同一试次换名用于拟合与检查。

## 3　参考噪声与真实通带

### S 参数

```sh
python -m rfmeasure sweep chain24.s2p filter24.json --band 24 --blocker-db 30 --bias-db 0.5
python -m rfmeasure sweep chain58.s2p filter58.json --band 58
```

读取完整两端口 Touchstone 1.x，每行一频点，顺序 f、S11、S21、S12、S22，支持 Hz、kHz、MHz、GHz 以及 RI、MA、DB。需显式声明 S、R 50。方向从端口 1 到 2。测量前在实际参考面做开、短、负载和直通校正。串联无源件按实装顺序测。直连方式须符合仪器和器件的允许电平。

输出的 swept_normalized_area_mhz 只描述测到的频率区间，归一到目标中的最大增益。flat_psd_fraction_outside_target 是平坦谱密度假设下，来自目标以外的积分功率比例。窄强源不满足平坦谱假设。other_bands 检查另一 ISM 研究频带及 5.1 GHz。空值说明未扫全或没有有效依据。实际还要检查 6 GHz 以上及其他可能的带外强源、仪表动态范围和裙边。检测器本体、接收机滤波和天线响应不一定包含在 S 参数中。严禁将部分扫频积分直接当成 DJI ENBW。

### noise.csv 与 noise-y.csv

```text
port,kind,n_dbm,u_db,evidence
M24,assumption,-95,3,EXAMPLE_ONLY
```

只有上述一行时数据不完整。六路、仅静默模式需要 M24 和 M58，分离需要两段的 M、Y 共四行。assumption 为明确假设，characterized 为已表征的接收链。u_db 是正的上下误差界，evidence 和 protocol.json 的 noise_evidence 指向记录。按合格的温度与时间范围划分独立批次。结果中的 noise-reference.csv 会列出每个端口所用的整段参考，不把固定假设伪装成逐毫秒测量。

```sh
python -m rfmeasure noise examples/y.csv y-check.csv
```

使用独立线性接收链在相同增益下分别积分已知热端与冷端功率。模板字段和不确定度逐项配对。enr_db 是参考温度 290 K 定义的热端 ENR，cold_k 是实际冷端等效温度。hot_dbm 和 cold_dbm 是仪表同一输出平面的读数，enbw_hz 是完整接收系统的等效噪声带宽，antenna_k 为等效天线温度。u_ 前缀值为同单位的非负半宽界。若采用其他 ENR 定义、冷端失配和线损修正，先在仪器端换算到同一参考面。无可靠表征时不给 characterized。

Y 的最坏组合若不大于 1，或推出负温度，程序拒绝。输出是接收机输入等效噪声范围。切勿把另一台接收机的 NF 默认给 M、Y 或 RC 2。裸 AD8318 的端接读数通常由自身噪声决定。按 kTB 计算的背景也不自动等于其检波器输入等效噪声。若只能证明 N 足够小，以可辩护的区间作为假设做敏感性检查。若连上下界都无依据，不分离。


## 4　八路固定台架的条件分离

### 需要的物理证据

- geometry 保存位置、朝向、增益、温度和天线图，before_after_reference 保存前后锚点与漂移。isolation_evidence 解释如何分别获得纯目标和纯背景。incoherent_addition 说明混合功率线性可加的检查。holdout_reference 说明如何不依赖 M/Y 反演获得独立混合真值。noise_evidence、direction_evidence、level_evidence 同样需要材料编号。
- 纯电路验证可用两路独立、由功率计校准的非相关测试输入，全部经屏蔽有线夹具，分配到 M、Y 两套独立前端并在同轴内合路。逐条表征单路与混合响应。任何输入都不连接发射天线，不用测试源对无人机链路施加干扰。
- 辐射场中应用比例还要另做空间验证。至少要有独立的目标相对传递证据与完整方向证据。背景中的每类源都要验证，源混合权重变化可能令等效 b 改变。不能仅用 EIRP、距离公式、临近时隙、先前关机背景或第二支未校准天线制造真值。仅有线夹具合格时，结果只能限定在该夹具，不能给 Air 3S 测量自动套用。
- 若无法验证，选择两路或四路的电压/总量分析，或六路的独立静默背景。Y 与 M 的比例可以作探索性检查，不填绝对分量。

### ratios.csv 与 holdout.csv

```text
band,stage,trial,component,m_excess_dbm,y_excess_dbm
24,fit,PATH01,S,-31.2,-46.2
24,fit,PATH02,I,-35.0,-35.4
```

分别在 24、58 下，对 S 和 I 的隔离测量，先在线性 mW 域扣除同参考面的背景及噪声，再把剩余功率换成 dBm。剩余不显著高于误差时不报比例。每组至少 6 对、至少 2 个试次，fit 和 check 都要满足。差值 y_excess_dbm − m_excess_dbm 的训练最小、最大值各外扩 ratio_guard_db，所有检查值须落入界内。取保守界应覆盖仪器、传递、时变和残余泄漏的不确定度，不能看到结果再缩小。a 对应 S，b 对应 I。b 的低端对 a 的高端至少要有 6 dB 差距。

```text
band,trial,m_code,y_code,s_truth_dbm,i_truth_dbm
24,H01,9650,10530,-32.1,-39.0
```

m_code、y_code 是同步的独立混合检查记录，s_truth_dbm、i_truth_dbm 是同一主探头参考平面的独立真值，truth_error_db 为保守半宽。需按波形、强弱与时间跨越拟用范围。独立混合试次不得出现在其余校准表中。至少每个频段 12 条、3 个独立试次，两种强弱顺序各至少 3 条。软件至少要求 8 个且不低于 50% 的可用解，任一强弱顺序可用点不少于 3，并形成非零面积的功率联合区域。每个可用点必须覆盖独立真值及其误差界，最坏点误差加参考误差不得超过 3 dB。这是仪表放行目标，不是从 DJI 数据得出的经验常数。

### 从输入误差得到范围

以 M 面为基准，U 已通过独立参考排除。用 mW 单位写为 M = S + I + Nm，Y = aS + bI + Ny。a、b 为线性功率比。对每个可能的 S、I，允许各参数在其本身的误差区间内变化。X = M − Nm、Z = Y − Ny。满足下列六个半平面的区域给出所有可行值。

```text
S >= 0, I >= 0
X_low <= S + I <= X_high
a_low  * S + b_low  * I <= Z_high
a_high * S + b_high * I >= Z_low
```

枚举两两边界的交点并逐项检查。最大值、最小值是对给定误差盒和可加假设的投影范围，非置信度。区间总宽度不超过 max_width_db（最高 6 dB）且两个下限都大于 0，中心反演稳定并处于已通过独立验证的 S、I 联合对数功率凸包内，才保留点值。SINR 下界使用 S_low /(I_high + Nm_high)，上界相反，允许较保守。静默窗口出现比值冲突、噪声不相容或可比较窗口不足 10 个时，整段相应频带撤回分离点值。静默检查无法保证只在飞机活动时发生的方向或背景变化不存在。

## 5　输出状态与时间解释

|状态|含义|
|---|---|
|relative、total_only|仅电压、仅总功率。总功率仍可能含上行。|
|own、guard|本端活动标志、边缘或不确定方向。切勿把对应窗口当作外部 I。|
|no_air_witness、unqualified|无可用机端参考、未通过分离资格。|
|no_air|机端及遥控器参考均静默。只有物理证据支持时才能解释为 D。|
|bad_adc、out_of_range|采样失败、非正或接近正满量程、超出经验范围等。|
|one_sided、wide|至少一个下界包含零，或区间太宽。只查看界。|
|incompatible、nominal_outside|没有可行组合，或名义解不在可行区域。|
|drift、extrapolation|本场静默检查失败、或中心值超出验证域。即使给出代数界也不宜外推。|
|conditional|通过已设置的模型和校准检查。结论仅在这些假设下成立。|

r_gate、a_gate 为 1 活动、0 静默、-1 未知。m_mv、r_mv、a_mv、y_mv 是毫秒内的电压均值。quiet_d_dbm 只在双方静默且主测量有校准时可见。若有 N 的界，则 quiet_i_lo_dbm 与 quiet_i_hi_dbm 由 D 的下界减 N 的上界及 D 的上界减 N 的下界给出。**不能把静默 D 减到相邻下行时隙。** 没有有限 dB 下界时相应列空白。状态及原始记录必须一起保存。

程序要求同一场五次直视 LED 上升沿，按视频帧 PTS 配对拟合。覆盖时长至少 80%，时钟比例相差不超过 2000 ppm，时钟误差加最大残差不超过 50 ms。误差还包括人工判帧项。若在手工模式中填的数字缺少依据，时间区间同样缺少依据。不能依靠一条链路中的画面对时来分析该链路自身的延迟。

每个事件 ID 使用原始输入行序号。aligned 才会配对，unknown 或待复核记为 uncertain，起点重叠不可判区记为 masked，视频开始时已经存在记为 left_censored，首尾标记之外记为 outside_sync。结束时间无覆盖时不作持续期匹配。与不可判定片段在后续重叠时 later_unknown 为真，此类时长和对应可见区间指标需另审。视频中断与遥控失联可能同时发生，分列记录。

matched-controls.csv 使用最早可能起点向下取整后之前的 250 个完整毫秒，排除同窗其他事件。两侧各按 250 ms 步进，在 30 秒搜索范围内找最近的不与任何已标片段及其 ±2 秒保护区相交的窗口。每个对照均使用同一时间位置的双频数据，不按射频强弱挑选。没有则留空，序列可用比例不足 90% 时不输出该路电压分位数。对照可被复用，同一次飞行内的行不可当作独立试次。

--lag-ms 仅给显示延迟的假设区间，用于明确指定的敏感性分析。代码不会把未知延迟固定为 120 ms，也不会对 rc_lost 套用视频延迟。仅对已验证的真实记录谈预测，所有复盘特征应与实时特征分离。

