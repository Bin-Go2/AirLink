import type { Field, Scenario, Result, Policy, Pair, Frame, PathState, Metric, Trial, BandId } from './types'
import { demand, policies, duration, bands } from './types'
import { profile, interpolate } from './geometry'
import { activity, context, rf } from './interference'
import { controller, advance, filtered, summarize } from './service'
import { wavelength, noiseMw, db } from './math'
import { validate } from './validate'

export function run(s: Scenario): Result {
  validate(s)
  const ctx = context(s),
    step = s.stepMs / 1000,
    end = duration(s),
    len = Math.ceil(end / step - 1e-9)
  const f: Record<Policy, Frame[]> = { low: [], high: [], auto: [] }
  const st = policies.map(controller)
  const path: Result['path'] = []
  let prior: Pair<number> | null = null
  let maxV = 0,
    near = 0,
    indoor = 0,
    steep = 0,
    urban = 0
  const warnings: string[] = []
  for (let j = 0; j < len; j++) {
    const t = (j * s.stepMs) / 1000,
      dt = Math.min(step, end - t),
      p = interpolate(s.track, t)
    const g = profile(s.ground, p, ctx.env, s.channel.mode === 'urban')
    if (g.range < 1) near++
    if (g.inside) indoor++
    if (g.steep && g.nuFactor > 0) steep++
    if (p.z < 3 || p.z > 120 || g.horizontal < 5 || g.horizontal > 200) urban++
    maxV = Math.max(p.speed, maxV)
    path.push({ ...p, range: g.range, elevation: g.elevation, blocked: g.blocked, inside: g.inside })
    const act = activity(ctx.plans, t, dt)
    const m: Pair<ReturnType<typeof rf>> = [rf(s, ctx, p, g, 0, act), rf(s, ctx, p, g, 1, act)]
    for (const c of st) f[c.policy].push(advance(c, s, m, prior, t, dt))
    prior = filtered(s, prior, m, dt)
  }
  if (near) warnings.push('收发端距离不足 1 m，计算按 1 m 截断。近场结果不适用。')
  if (indoor)
    warnings.push(
      '有 ' + indoor + ' 个采样点的端点位于实体内。请检查航高、起点和建筑高度，室内外穿透未建模。',
    )
  if (steep && s.channel.diffraction && ['geometry', 'fading'].includes(s.channel.mode))
    warnings.push('部分遮挡超出单刃小角度近似，陡峭屋顶的损耗仅作趋势参考。')
  if (s.channel.mode === 'urban') {
    warnings.push('城市回归只预测射线可达时的条件均值，未包含无路径概率。5.8 GHz 为插值。')
    if (urban || Math.abs(s.ground.z - 1.5) > 0.5)
      warnings.push('部分链路超出训练几何范围（水平 5–200 m、飞高 3–120 m、地端 1.5 m）。')
  }
  if (s.channel.mode === 'fitted') {
    for (const [i, b] of s.bands.entries())
      warnings.push(
        (i ? '5.8' : '2.4') + ' GHz 拟合来源为「' + b.calibration.source + '」。曲线未包含小尺度多径。',
      )
  }
  if (maxV > 30) warnings.push('航段最大速度为 ' + maxV.toFixed(1) + ' m/s，请确认坐标和时间单位。')
  if (s.channel.mode === 'fading') {
    const span = -Math.log(1 / 24) * s.channel.delayNs * (path.some((p) => p.blocked) ? 1.7 : 1)
    const target = Math.ceil(span * 0.002 * Math.max(...s.bands.map((b) => b.bw)))
    if (target > s.channel.bins)
      warnings.push(
        '多径时延范围较大，当前子带可能过疏。按散射抽头跨度建议至少 ' +
          target +
          ' 个子带，或收窄带宽后检查收敛。',
      )
    const req = (Math.min(...s.bands.map((b) => wavelength(b.center))) / (4 * maxV)) * 1000
    if (s.stepMs > req)
      warnings.push(
        '当前步长用于统计快照。按最大速度和相对多普勒上界，连续追踪快衰落建议步长 ≤ ' +
          req.toFixed(2) +
          ' ms。',
      )
  }
  for (const i of bands) {
    const tr = s.traces[i],
      b = s.bands[i]
    if (!tr) continue
    if (tr.direction !== s.direction || tr.bw !== b.bw || tr.center !== b.center) {
      warnings.push(tr.name + ' 与当前方向、中心频率或带宽不符，未启用。')
    } else {
      if (tr.points[0].taps) {
        warnings.push(tr.name + ' 按整带功率归一化外部 CIR。多普勒为航迹几何参考值，抽头在采样间前值保持。')
        if (
          tr.points.some(
            (p) => p.taps && (p.taps.at(-1)![0] - p.taps[0][0]) * 1e-3 * b.bw * 2 > s.channel.bins,
          )
        )
          warnings.push(tr.name + ' 的时延跨度超过当前子带网格的分辨能力，请增加子带数或缩小带宽。')
      }
      const n = db(noiseMw(b.bw, s.direction === 'down' ? b.nfGround : b.nfAir, s.channel.noiseTemp))
      if (
        tr.points.some(
          (p) =>
            (p.disturbance !== undefined && p.disturbance < n) ||
            p.spectrum?.some((a) => a[2] < n - db(b.bw * 1e6) - 1e-8),
        )
      )
        warnings.push(tr.name + ' 含低于理论噪声的 I+N。对应时刻或子带取 I=0，建议核对测量参考面。')
      if (tr.points[0].t > 0 || tr.points.at(-1)!.t < end - step)
        warnings.push(tr.name + ' 仅覆盖部分航程。范围外使用仿真值。')
    }
  }
  const series = (id: Policy) => ({ frames: f[id], summary: summarize(f[id], demand(s)) })
  return { path, low: series('low'), high: series('high'), auto: series('auto'), warnings }
}

export function inspect(s: Scenario, i: BandId, t: number, ctx = context(s)) {
  const p = interpolate(s.track, t)
  const g = profile(s.ground, p, ctx.env, true)
  const dt = Math.min(s.stepMs / 1000, duration(s) - t)
  const a = activity(ctx.plans, t, dt > 0 ? dt : s.stepMs / 1000)
  const m = rf(s, ctx, p, g, i, a, true)
  return { ...m.snapshot!, point: m.point }
}

export function mapField(s: Scenario, base: Omit<Field, 'values'>, metric: Metric): Field {
  validate(s)
  const ctx = context(s, true)
  const { nx, ny, band } = base,
    values: number[] = []
  if (nx * ny > 80000 || nx < 1 || ny < 1) throw Error('地图网格过大。')
  const p: PathState = { ...s.track[0], z: base.z, speed: 0, vx: 0, vy: 0, vz: 0 }
  for (let j = 0; j < ny; j++) {
    p.y = base.y + (base.h * (j + 0.5)) / ny
    for (let i = 0; i < nx; i++) {
      p.x = base.x + (base.w * (i + 0.5)) / nx
      const g = profile(s.ground, p, ctx.env, s.channel.mode === 'urban')
      const isSurface = g.inside || g.range < 1
      values.push(isSurface ? NaN : rf(s, ctx, p, g, band, [], false).point[metric])
    }
  }
  return { ...base, values }
}
export function trial(s: Scenario, seed: number): Trial {
  const r = run({ ...s, seed })
  return { seed, low: r.low.summary, high: r.high.summary, auto: r.auto.summary }
}
