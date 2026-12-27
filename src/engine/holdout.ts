/** Independent window comparisons. Replay values are never input to the
 * prediction. The route, antenna model, source schedules and any already
 * fitted coefficients are intentionally retained. Use a separate flight. */
import { parseCsv, csv } from './data'
import { db, linear, quantile, mean } from './math'
import { duration, bands, type Scenario, type BandId } from './types'
import { validate } from './validate'
import { interpolate, profile } from './geometry'
import { activity, context, rf, type Context } from './interference'

export const readouts = ['signal_dbm', 'i_plus_n_dbm', 'interference_dbm', 'noise_dbm', 'sinr_db'] as const
export type Readout = (typeof readouts)[number]
type Values = Partial<Record<Readout, number>>
const hdr = ['time_s', 'duration_s', 'direction', 'freq_mhz', 'bw_mhz', ...readouts, 'decoded', 'origin']
export type Window = { t: number; dt: number; band: BandId; obs: Values; decoded?: 0 | 1; synthetic: boolean }
type Visibility = 'clear' | 'blocked' | 'mixed'
type Comparison = Window & { pred: Values; vis: Visibility; inside: boolean; near: boolean; partial: boolean }
const epsilon = 1e-9
function match(text: string, s: Scenario): Window[] {
  const raw = parseCsv(text)
  if (raw.length > 100000) throw Error('验证最多 10 万个记录窗，请分段运行。')
  if ('rssi_dbm' in raw[0]) throw Error('RSSI 不能直接拆成目标和背景。请使用同一参考面已校准的功率列。')
  const last = [0, 0],
    end = duration(s)
  return raw.map((r, j) => {
    function fail(reason: string): never {
      throw Error('验证第 ' + (j + 2) + ' 行' + reason + '。')
    }
    function value(key: string, lower: number, upper: number) {
      const v = Number(r[key])
      if (!r[key] || !Number.isFinite(v) || v < lower || v > upper) fail('缺少有效的 ' + key)
      return v
    }
    const t = value('time_s', 0, end),
      dt = value('duration_s', 1e-6, end + epsilon)
    if (t + dt > end + epsilon) fail('超出航迹范围')
    const center = value('freq_mhz', 1, 10000),
      bw = value('bw_mhz', 0.001, 200)
    const band = bands.find(
      (i) => Math.abs(s.bands[i].center - center) < 1e-6 && Math.abs(s.bands[i].bw - bw) < 1e-6,
    )
    if (band === undefined) return fail('的中心频率或带宽与两个频段都不匹配')
    if (r.direction !== s.direction) fail('与当前上下行方向不同')
    if (t < last[band] - epsilon) fail('与前窗重叠或未按该频段的时间排序')
    last[band] = t + dt
    const obs: Values = {}
    for (const k of readouts) if (r[k]) obs[k] = k === 'sinr_db' ? value(k, -400, 400) : value(k, -350, 150)
    if (r.decoded && !['0', '1'].includes(r.decoded)) fail('的 decoded 须为 0、1 或留空')
    const decoded = r.decoded ? (Number(r.decoded) as 0 | 1) : undefined
    if (!Object.keys(obs).length && decoded !== 0)
      fail('没有已校准读数。仅未解码且无读数时可留空并标 decoded=0')
    // Same-window scalar means. No nonlinear subtraction of two uncertain powers.
    if (obs.interference_dbm !== undefined && obs.noise_dbm !== undefined) {
      const sum = db(linear(obs.interference_dbm) + linear(obs.noise_dbm))
      if (obs.i_plus_n_dbm !== undefined && Math.abs(sum - obs.i_plus_n_dbm) > 0.25 + epsilon)
        fail('的 I+N 与分别提供的 I、N 不一致，冗余列允许 0.25 dB 舍入差')
      obs.i_plus_n_dbm ??= sum
    }
    if (obs.signal_dbm !== undefined && obs.i_plus_n_dbm !== undefined) {
      const ratio = obs.signal_dbm - obs.i_plus_n_dbm
      if (obs.sinr_db !== undefined && Math.abs(obs.sinr_db - ratio) > 0.25 + epsilon)
        fail('的 SINR 和 S/(I+N) 不一致，核对是否填入了等效值或 dB 平均')
      obs.sinr_db ??= ratio
    }
    return { t, dt, band, obs, decoded, synthetic: r.origin === 'synthetic' }
  })
}

/** Power uses the same left-sampled channel as the dashboard. For a
 * partial slot, split the actual equipment events at the measurement edges
 * rather than prorating the slot's average interference. */
function predict(s: Scenario, ctx: Context, row: Window): Comparison {
  const { t, dt, band } = row,
    end = Math.min(t + dt, duration(s)),
    step = s.stepMs / 1000
  let power = 0,
    background = 0,
    noise = 0,
    covered = 0,
    inside = false,
    near = false,
    clear = false,
    blocked = false,
    partial = false
  for (let j = Math.floor(t / step); ; j++) {
    const start = (j * s.stepMs) / 1000
    if (start >= end - 1e-12) break
    const a = Math.max(t, start),
      b = Math.min(end, start + step),
      span = b - a
    if (span <= 1e-12) continue
    if (a > start + epsilon || b < Math.min(start + step, duration(s)) - epsilon) partial = true
    const p = interpolate(s.track, start),
      g = profile(s.ground, p, ctx.env, s.channel.mode === 'urban')
    const { point: q } = rf(s, ctx, p, g, band, activity(ctx.plans, a, span), false, span)
    if (q.external) throw Error('独立验证时不应出现回放输入。')
    power += span * linear(q.signal)
    background += span * linear(q.interference)
    noise += span * linear(q.noise)
    covered += span
    if (g.inside) inside = true
    if (g.range < 1) near = true
    if (g.blocked) blocked = true
    else clear = true
  }
  if (!(covered > 0) || Math.abs(covered - dt) > 1e-8) throw Error('有观测窗无法完全对齐航迹。')
  const pred = {
    signal_dbm: db(power / covered),
    interference_dbm: db(background / covered),
    noise_dbm: db(noise / covered),
    i_plus_n_dbm: db((background + noise) / covered),
    sinr_db: db(power / (background + noise)),
  }
  return { ...row, pred, inside, near, partial, vis: blocked ? (clear ? 'mixed' : 'blocked') : 'clear' }
}
function score(rows: Comparison[], threshold: number) {
  const stats = readouts.map((k) => {
    const errors: number[] = []
    let missing = 0,
      zero = 0
    for (const x of rows) {
      if (x.obs[k] === undefined) missing++
      else if (!Number.isFinite(x.pred[k])) zero++
      else errors.push(x.pred[k]! - x.obs[k]!)
    }
    const abs = errors.map(Math.abs)
    return {
      key: k,
      n: errors.length,
      missing,
      zero,
      ...(errors.length
        ? {
            bias: mean(errors),
            mae: mean(abs),
            rmse: Math.sqrt(mean(errors.map((e) => e * e))),
            p90: quantile(abs, 0.9),
          }
        : {}),
    }
  })
  let hit = 0,
    miss = 0,
    alarm = 0,
    ok = 0,
    failed = 0,
    known = 0,
    blank = 0,
    partial = 0,
    inside = 0,
    near = 0,
    span = 0
  for (const x of rows) {
    span += x.dt
    if (x.decoded !== undefined) known++
    if (x.decoded === 0) failed++
    if (!Object.keys(x.obs).length) blank++
    if (x.partial) partial++
    if (x.inside) inside++
    if (x.near) near++
    if (x.obs.sinr_db === undefined || !Number.isFinite(x.pred.sinr_db)) continue
    const p = x.pred.sinr_db! < threshold
    if (x.obs.sinr_db < threshold) {
      if (p) hit++
      else miss++
    } else if (p) alarm++
    else ok++
  }
  return {
    count: rows.length,
    span,
    failed,
    known,
    blank,
    partial,
    inside,
    near,
    stats,
    hit,
    miss,
    alarm,
    ok,
  }
}
export const groups = ['all', 'low', 'high', 'clear', 'blocked', 'mixed'] as const
function split(rows: Comparison[], threshold: number) {
  const group = (k: (typeof groups)[number]) =>
    score(
      rows.filter(
        (r) => k === 'all' || (k === 'low' ? r.band === 0 : k === 'high' ? r.band === 1 : r.vis === k),
      ),
      threshold,
    )
  return {
    all: group('all'),
    low: group('low'),
    high: group('high'),
    clear: group('clear'),
    blocked: group('blocked'),
    mixed: group('mixed'),
  }
}
function generate(s: Scenario, ctx: Context) {
  // A transparent software fixture, never presented as independent RF data.
  const out: (string | number | undefined)[][] = [hdr]
  const end = duration(s),
    count = Math.min(180, Math.max(1, Math.floor((end * 1000) / s.stepMs + 1e-9)))
  if (end / count < 1e-6) throw Error('要生成演示，请使用至少 1 微秒的有效时间窗。')
  for (let j = 0; j < count; j++)
    for (const b of bands) {
      const t = (end * j) / count,
        dt = (end * (j + 1)) / count - t
      const q = predict(s, ctx, { t, dt, band: b, obs: {}, synthetic: true }).pred
      const signal = q.signal_dbm! - (b ? 2 : 1) - Math.cos(j / 4) * 1.5
      const noise = q.noise_dbm! + 0.4
      const inter = q.interference_dbm! + 1.8 + 1.2 * Math.sin(j / 9)
      const bg = db(linear(noise) + linear(inter))
      const empty = (j + b * 7) % 23 === 0 || !Number.isFinite(signal)
      const row = empty
        ? [undefined, undefined, undefined, undefined, undefined]
        : [signal, bg, Number.isFinite(inter) ? inter : undefined, noise, signal - bg]
      out.push([
        t,
        dt,
        s.direction,
        s.bands[b].center,
        s.bands[b].bw,
        ...row,
        empty || signal - bg < s.service.threshold ? 0 : 1,
        'synthetic',
      ])
    }
  return csv(out)
}
export function holdout(s: Scenario, text?: string) {
  const clean: Scenario = { ...s, traces: [null, null] }
  validate(clean)
  const ctx = context(clean)
  const sample = text === undefined ? generate(clean, ctx) : undefined
  const input = match(text ?? sample!, clean)
  const rows = input.map((x) => predict(clean, ctx, x))
  const threshold = s.service.threshold
  const summary = {
    synthetic: input.some((x) => x.synthetic),
    bypassed: s.traces.filter(Boolean).length,
    stepMs: s.stepMs,
    threshold,
    seed: s.seed,
    direction: s.direction,
    mode: s.channel.mode,
    groups: split(rows, threshold),
  }
  return { summary, rows, sample }
}
export type Holdout = ReturnType<typeof holdout>
export function residuals(s: Scenario, result: Holdout) {
  const first = [
    'time_s',
    'duration_s',
    'direction',
    'freq_mhz',
    'bw_mhz',
    'geometry',
    'inside',
    'near',
    'partial_slot',
    'decoded',
    'synthetic',
    'threshold_db',
  ]
  const keys = readouts.flatMap((k) => [
    'observed_' + k,
    'predicted_' + k,
    'error_' + k.replace('_dbm', '_db'),
  ])
  return csv([
    [...first, ...keys],
    ...result.rows.map((x) => [
      x.t,
      x.dt,
      s.direction,
      s.bands[x.band].center,
      s.bands[x.band].bw,
      x.vis,
      +x.inside,
      +x.near,
      +x.partial,
      x.decoded,
      +x.synthetic,
      result.summary.threshold,
      ...readouts.flatMap((k) => {
        const obs = x.obs[k],
          pred = x.pred[k]
        return [obs, pred, obs !== undefined && Number.isFinite(pred) ? pred! - obs : undefined]
      }),
    ]),
  ])
}
