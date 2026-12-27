import { duration, type Scenario } from './types'
import { dist2, linear, db } from './math'
function fail(m: string): never {
  throw new Error(m)
}
function num(x: number, name: string, a: number, b: number) {
  if (!Number.isFinite(x) || x < a || x > b) fail(name + ' 应在 ' + a + '–' + b + ' 范围内。')
}
function choice(x: any, key: string, a: any[]) {
  if (!a.includes(x)) fail(key + ' 取值无效。')
}
function str(x: any, key: string, n = 100) {
  if (typeof x !== 'string' || x.trim().length < 1 || x.length > n)
    fail(key + ' 不能为空且不超过 ' + n + ' 字符。')
}
function point(p: any, z = true) {
  num(p?.x, '东向坐标', -30000, 30000)
  num(p?.y, '北向坐标', -30000, 30000)
  if (z) num(p?.z, '高度 (m)', 0.1, 2500)
}
function count(a: any, key: string, min: number, max: number) {
  if (!Array.isArray(a) || a.length < min || a.length > max) fail(key + ' 需要 ' + min + '–' + max + ' 项。')
}
export function bandEdges(index: number) {
  return index === 0 ? [2400, 2483.5] : [5725, 5850]
}
export function validate(s: Scenario): void {
  if (!s || s.version !== 1 || !s.channel || !s.antenna || !s.service)
    fail('无法识别场景，请导入版本 1 的 AirLink 场景 JSON。')
  str(s.name, '场景名称')
  num(s.seed, '随机种子', 0, 4294967295)
  if (!Number.isInteger(s.seed)) fail('随机种子应为非负整数。')
  choice(s.direction, '方向', ['up', 'down'])
  choice(s.policy, '策略', ['low', 'high', 'auto'])
  choice(s.scene, '底图', ['river', 'town', 'lake', 'field', 'custom'])
  point(s.ground)
  num(s.stepMs, '时间步长 (ms)', 0.1, 1000)
  count(s.track, '航点', 2, 30000)
  for (let j = 0; j < s.track.length; j++) {
    const p = s.track[j]
    point(p)
    num(p.t, '航点时间 (s)', 0, 3600)
    if ((j === 0 && p.t !== 0) || (j && p.t <= s.track[j - 1].t)) fail('航点时间必须从 0 开始，且严格递增。')
    num(p.yaw, '偏航角', -360, 360)
    num(p.pitch, '俯仰角', -90, 90)
    num(p.roll, '横滚角', -180, 180)
  }
  if ((duration(s) * 1000) / s.stepMs > 100000.0001) fail('超过 10 万个快照，请增大步长或截取航段。')
  count(s.bands, '频段', 2, 2)
  count(s.traces, '回放槽', 2, 2)
  s.bands.forEach((b, i) => {
    const [a, z] = bandEdges(i)
    num(b.bw, '带宽 (MHz)', 1, 80)
    num(b.center, '中心频率 (MHz)，含半带宽', a + b.bw / 2, z - b.bw / 2)
    for (const x of [b.airEirp, b.groundEirp]) num(x, 'EIRP (dBm)', -30, 45)
    for (const x of [b.airGain, b.groundGain]) num(x, '接收增益 (dBi)', -20, 35)
    for (const x of [b.nfAir, b.nfGround]) num(x, '噪声系数 (dB)', 0, 30)
    const cal = b.calibration
    if (!cal) fail('缺少标定参数。')
    num(cal.bias100, '100 m 偏置 (dB)', -80, 140)
    num(cal.exponent, '拟合指数', 0, 8)
    num(cal.sigma, '残差标准差', 0, 40)
    str(cal.source, '校准标识', 200)
    const tr = s.traces[i]
    if (tr !== null) {
      str(tr.name, '回放名称', 200)
      num(tr.center, '回放频率', a, z)
      num(tr.bw, '回放带宽', 1, 80)
      if (tr.center - tr.bw / 2 < a || tr.center + tr.bw / 2 > z) fail('回放频带越界。')
      choice(tr.direction, '回放方向', ['up', 'down'])
      count(tr.points, '回放数据', 2, 100000)
      const first = tr.points[0]
      if (tr.exclusiveEnd !== undefined && typeof tr.exclusiveEnd !== 'boolean')
        fail('回放的截止时间标记无效。')
      if (tr.exclusiveEnd) {
        const last = tr.points.at(-1)!.t
        for (const t of [first.t, last]) {
          const j = (t * 1000) / s.stepMs
          if (t < duration(s) - 1e-10 && Math.abs(j - Math.round(j)) > 1e-7)
            fail('区间回放的起止边界应与仿真步长对齐。请修改步长或截取时长。')
        }
      }
      if (tr.referenceNoise !== undefined) num(tr.referenceNoise, '回放噪声 (dBm)', -240, -25)
      let binsRead = 0,
        tapsRead = 0
      tr.points.forEach((p, k) => {
        num(p.t, '时间', 0, 3600)
        if (k && tr.points[k - 1].t >= p.t) fail('回放时间必须严格递增。')
        if (
          tr.referenceNoise !== undefined &&
          (p.disturbance === undefined || p.disturbance < tr.referenceNoise - 1e-5)
        )
          fail('请提供同一参考平面的 I+N，且不低于回放噪声。')
        if (p.signal !== undefined && p.pathLoss !== undefined) fail('输入信号和路径损耗请二选一。')
        if (p.signal === undefined && p.pathLoss === undefined && p.disturbance === undefined)
          fail('回放缺少有效参数。')
        if (!!first.taps !== !!p.taps) fail('回放各时刻的 CIR 格式必须一致。')
        if (p.taps !== undefined) {
          if (p.signal === undefined && p.pathLoss === undefined)
            fail('CIR 必须有整带 signal_dbm 或 path_loss_db 作为功率基准。')
          count(p.taps, '每快照 CIR 抽头', 1, 512)
          tapsRead += p.taps.length
          if (tapsRead > 250000) fail('每个频段最多 25 万个 CIR 抽头。')
          let previous = -1,
            energy = 0
          for (const tap of p.taps) {
            count(tap, 'CIR 抽头字段', 3, 3)
            const [delay, re, im] = tap
            num(delay, 'CIR 超额时延 (ns)', 0, 100000)
            num(re, 'CIR 实部', -1e9, 1e9)
            num(im, 'CIR 虚部', -1e9, 1e9)
            if (delay <= previous) fail('同一快照内的抽头时延需递增。相同延时请先按复数相加。')
            previous = delay
            energy += re * re + im * im
          }
          if (!(energy > 1e-100)) fail('CIR 抽头总能量为零或接近零。')
        }
        if (!!first.spectrum !== !!p.spectrum) fail('频谱条目的口径必须一致。')
        if (p.spectrum) {
          count(p.spectrum, '频谱单元', 1, 8192)
          binsRead += p.spectrum.length
          if (binsRead > 250000) fail('单个频段最多导入 25 万个频谱单元。')
          let left = tr.center - tr.bw / 2,
            full = 0
          for (const item of p.spectrum) {
            count(item, '频谱单元字段', 3, 3)
            const [l, h, pow] = item
            num(l, '频谱起点', a, z)
            num(h, '频谱终点', a, z)
            num(pow, '功率谱密度', -300, -10)
            if (Math.abs(l - left) > 1e-6 || h <= l) fail('频谱必须连续且不重叠。')
            full += linear(pow) * 1e6 * (h - l)
            left = h
          }
          if (
            Math.abs(left - (tr.center + tr.bw / 2)) > 1e-6 ||
            p.disturbance === undefined ||
            Math.abs(db(full) - p.disturbance) > 1e-5
          )
            fail('频谱未完整覆盖带宽或总功率不符。')
        }
        for (const key of ['signal', 'disturbance', 'pathLoss'] as const) {
          if ((first[key] === undefined) !== (p[key] === undefined)) fail('回放各行的列必须一致。')
          if (p[key] !== undefined)
            num(p[key]!, key, key === 'pathLoss' ? 0 : -240, key === 'pathLoss' ? 300 : 40)
        }
      })
    }
  })
  const c = s.channel
  choice(c.mode, '信道模式', ['free', 'geometry', 'fading', 'fitted', 'urban'])
  choice(c.bins, '子带数', [8, 16, 32, 64])
  choice(c.polarization, '极化', ['TE', 'TM'])
  choice(c.reflect, '反射', [true, false])
  choice(c.diffraction, '绕射', [true, false])
  num(c.groundEps, '相对介电常数', 1, 100)
  num(c.conductivity, '电导率', 0, 10)
  num(c.roughness, '表面粗糙度', 0, 1)
  num(c.sigma, '阴影标准差', 0, 25)
  num(c.decorrelation, '相关距离', 0.2, 5000)
  num(c.crossBand, '跨频相关系数', 0, 1)
  num(c.kLoS, '视距 K', -40, 45)
  num(c.kNLoS, '非视距 K', -40, 45)
  num(c.delayNs, '时延尺度', 1, 1000)
  num(c.foliage, '林带衰减', 0, 5)
  num(c.noiseTemp, '外部噪声温度', 1, 10000)
  num(c.acsDb, '邻道选择性', 0, 120)
  const a = s.antenna
  choice(a.pointing, '指向方式', ['omni', 'track', 'fixed'])
  choice(a.airPattern, '机身天线', [true, false])
  choice(a.branches, '选择分集', [1, 2, 4])
  num(a.azimuth, '方位角', -360, 360)
  num(a.elevation, '仰角', -90, 90)
  num(a.hpbw, '半功率波束宽度', 5, 360)
  num(a.bodyLoss, '机身遮挡', 0, 40)
  num(a.polFloor, '极化损耗上限', 0, 40)
  num(a.corr, '分支相关系数', 0, 1)
  num(a.miscLoss, '其他损耗', 0, 55)
  const q = s.service
  num(q.videoMbps, '视频码率', 0.01, 200)
  num(q.commandMbps, '控制负载', 0.001, 10)
  num(q.deadlineMs, '队列时限', 1, 5000)
  num(q.overhead, '资源利用率', 0.01, 1)
  num(q.downShare, '下行时间占比', 0.01, 0.99)
  num(q.threshold, '中断判据', -40, 80)
  num(q.margin, '自适应裕量', 0, 30)
  num(q.filterMs, '滤波时间常数', 1, 5000)
  num(q.holdMs, '保持时间', 0, 60000)
  num(q.hysteresisDb, '滞回', 0, 30)
  num(q.switchMs, '切换耗时', 0, 10000)
  num(q.gapDb, '实现间隙', 0, 20)
  count(s.sources, '共存设备', 0, 16)
  let events = 0
  for (const x of s.sources) {
    point(x)
    str(x.name, '设备名称')
    str(x.id, '设备编号')
    choice(x.active, '启用状态', [true, false])
    num(x.center, '设备中心频率', 2400, 5850)
    if (!((x.center >= 2400 && x.center <= 2483.5) || (x.center >= 5725 && x.center <= 5850)))
      fail('共存设备中心应在 2400–2483.5 或 5725–5850 MHz。')
    num(x.bw, '设备带宽', 0.1, 160)
    num(x.eirp, '设备 EIRP', -60, 40)
    num(x.duty, '占空比', 0, 1)
    num(x.onMs, '平均突发时长', 0.1, 60000)
    num(x.exponent, '设备路径指数', 1, 6)
    num(x.extraLoss, '附加损耗', 0, 100)
    num(x.leakageDb, '泄漏衰减', 3, 150)
    if (x.windows !== undefined) {
      count(x.windows, '占用区间', 1, 100000)
      let last = 0
      for (const w of x.windows) {
        count(w, '起止时刻', 2, 2)
        num(w[0], '占用开始时刻', last, duration(s))
        num(w[1], '占用结束时刻', w[0], duration(s))
        if (w[1] <= w[0]) fail('占用区间必须是起点小于终点的时间段。')
        last = w[1]
      }
      if (x.active) events += 2 * x.windows.length
    } else if (x.active && x.duty < 1) events += (2000 * x.duty * duration(s)) / x.onMs
  }
  if (events > 1500000) fail('突发事件过多，请加大发送时长或缩短航迹。')
  count(s.obstacles, '地物', 0, 2000)
  let edges = 0
  for (const o of s.obstacles) {
    str(o.name, '地物名称')
    str(o.id, '地物编号')
    choice(o.kind, '地物类型', ['trees', 'roof', 'ridge'])
    num(o.height, '地物高度', 0.1, 2500)
    count(o.polygon, '轮廓顶点', 3, 1024)
    let area = 0
    for (let i = 0; i < o.polygon.length; i++) {
      const p = o.polygon[i],
        q = o.polygon[(i + 1) % o.polygon.length]
      point(p, false)
      if (dist2(p, q) < 1e-6) fail('地物轮廓有重复相邻点。')
      area += p.x * q.y - q.x * p.y
    }
    if (Math.abs(area) < 1e-6) fail('地物轮廓面积为零。')
    edges += o.polygon.length
  }
  if (edges > 30000) fail('地物顶点数超过 3 万，请裁剪场地。')
  for (const list of [s.sources, s.obstacles])
    if (new Set(list.map((x) => x.id)).size !== list.length) fail('设备或地物的编号重复。')
}
