import { db, linear } from '../engine/math'
import {
  flightList,
  nominalD,
  columns,
  checkNumber,
  tick,
  lag,
  lookback,
  horizon,
  MAX_DURATION,
  type TextFiles,
  type Flight,
} from './records'

export const names = [
  'band_5_8',
  'offset_50MHz',
  'log2_bw_20',
  'tune_changes',
  's_mean_dBm',
  's_min_dBm',
  's_recent_delta_dB',
  'n_mean_dBm',
  'd_mean_dBm',
  'mean_ratio_dB',
  'd_peak_minus_mean_dB',
  'd_recent_delta_dB',
  'busy_fraction',
  'long_busy_s',
  'bad_fraction',
  'long_bad_s',
  'bad_recent_fraction',
  'information_gap_dB',
  'bad_at_best_fraction',
  'bad_at_worst_fraction',
]
// Background-only profiles carry structural zeros at the three S columns
// to keep variant dimensions stable. They are never exported as power.
export const backgroundNames = [
  ...names.slice(0, 4),
  'unused_1',
  'unused_2',
  'unused_3',
  'n_mean_dBm',
  'd_mean_dBm',
  'd_over_n_dB',
  ...names.slice(10, 14),
  'above3_fraction',
  'above10_fraction',
  'busy_recent_fraction',
  'd_std_dB',
  'busy_at_best_fraction',
  'busy_at_worst_fraction',
]
export const dimensions = { prior: 0, signal: 7, average: 10, burst: 20 } as const
export type Variant = keyof typeof dimensions
export const variants = Object.keys(dimensions) as Variant[]
export type Reading = {
  a: number
  b: number
  f: number
  w: number
  s: number
  raw: number
  d: number
  n: number
  sm: number
  dm: number
  nm: number
}
export type SignalRow = { decision: number; end: number; f: number; w: number; x: number[] }
export type Audit = {
  totalRows: number
  validRows: number
  clippedMs: number
  missingMs: number
  unresolvedMs: number
  validMs: number
  noiseLimitedMs: number
  largestStep: number
  maxGap: number
  cadences: number[]
  tunes: string[]
  active24Ms: number
  active58Ms: number
  unusable: Record<string, number>
}
export type Series = { flight: Flight; features: SignalRow[]; audit: Audit }
const eps = 1e-6
const recent = 200
export const featureThresholds = { bad: 5, busy: 6 }
const bad = featureThresholds.bad,
  busy = featureThresholds.busy
/** Disjoint calibrated intervals. Window statistics are time-weighted,
 * so a short burst cannot be upweighted by a finer sample rate. */
export function features(q: Reading[], start: number, decision: number, flight: Flight): SignalRow {
  const background = flight.monitor === 'background'
  const last = q.at(-1)!,
    lo = last.b - lookback,
    at = last.b - recent
  let s = 0,
    d = 0,
    n = 0,
    rs = 0,
    rd = 0,
    mi = 0,
    minS = Infinity,
    maxD = -Infinity
  let medium = 0,
    strong = 0,
    highRecent = 0,
    dbsum = 0,
    dbsq = 0
  let high = 0,
    low = 0,
    worst = 0,
    best = 0,
    lowRecent = 0,
    highStreak = 0,
    lowStreak = 0,
    maxHigh = 0,
    maxLow = 0,
    switches = 0
  for (let i = start; i < q.length; i++) {
    const a = q[i],
      u = Math.max(a.a, lo),
      len = a.b - u
    if (len <= 0) continue
    const r = Math.max(0, a.b - Math.max(u, at))
    d += a.dm * len
    n += a.nm * len
    rd += a.dm * r
    maxD = Math.max(maxD, a.d)
    if (i > start && (a.f !== q[i - 1].f || a.w !== q[i - 1].w)) switches++
    if (a.d - a.n >= busy) {
      high += len
      highRecent += r
      highStreak += len
      maxHigh = Math.max(maxHigh, highStreak)
    } else highStreak = 0
    if (background) {
      dbsum += a.d * len
      dbsq += a.d * a.d * len
      if (a.d - a.n >= 3) medium += len
      if (a.d - a.n >= 10) strong += len
      if (a.raw - flight.du - (a.n + flight.nu) >= busy) best += len
      if (a.raw + flight.du - (a.n - flight.nu) >= busy) worst += len
      continue
    }
    s += a.sm * len
    rs += a.sm * r
    minS = Math.min(minS, a.s)
    mi += Math.log1p(a.sm / a.dm) * len
    if (a.s - a.d < bad) {
      low += len
      lowStreak += len
      lowRecent += r
      maxLow = Math.max(maxLow, lowStreak)
    } else lowStreak = 0
    if (a.s - flight.su - (a.raw + flight.du) < bad) worst += len
    if (a.s + flight.su - Math.max(a.raw - flight.du, a.n - flight.nu) < bad) best += len
  }
  const wide = background ? db(d / n) : db(s / d),
    ms = background ? 0 : db(s / lookback),
    md = db(d / lookback)
  const x = [
    last.f > 3000 ? 1 : 0,
    (last.f - (last.f > 3000 ? 5787.5 : 2437.5)) / 50,
    Math.log2(last.w / 20),
    switches,
    ms,
    background ? 0 : minS,
    background ? 0 : db(rs / recent) - ms,
    db(n / lookback),
    md,
    wide,
    maxD - md,
    db(rd / recent) - md,
    high / lookback,
    maxHigh / 1000,
    ...(background
      ? [
          medium / lookback,
          strong / lookback,
          highRecent / recent,
          Math.sqrt(Math.max(0, dbsq / lookback - (dbsum / lookback) ** 2)),
        ]
      : [
          low / lookback,
          maxLow / 1000,
          lowRecent / recent,
          db(Math.max(1e-280, Math.expm1(mi / lookback))) - wide,
        ]),
    best / lookback,
    worst / lookback,
  ]
  if (!x.every(Number.isFinite)) throw Error('特征溢出，请核对功率单位。')
  return { decision, end: last.b, f: last.f, w: last.w, x }
}

export const startDecision = (f: Flight) => Math.ceil((f.clock.first + lookback + lag - eps) / tick) * tick
export const endDecision = (f: Flight) => Math.floor((f.clock.last - horizon + eps) / tick) * tick
const number = (s: string, v: string, lo = -240, hi = 20) => checkNumber(s, v, lo, hi)
function sampler(flight: Flight, prediction: boolean) {
  const out: SignalRow[] = [],
    a: Audit = {
      totalRows: 0,
      validRows: 0,
      clippedMs: 0,
      missingMs: 0,
      unresolvedMs: 0,
      validMs: 0,
      noiseLimitedMs: 0,
      largestStep: 0,
      maxGap: 0,
      cadences: [0, 0, 0],
      tunes: [],
      active24Ms: 0,
      active58Ms: 0,
      unusable: {},
    }
  const end = prediction ? Math.floor((flight.clock.last + eps) / tick) * tick : endDecision(flight)
  let readings: Reading[] = [],
    i0 = 0,
    prior: number | undefined,
    t = startDecision(flight)
  const tunes = new Set<string>()
  function emit(through: number) {
    for (; t <= end && t - lag < through - eps; t += tick) {
      const last = readings.at(-1)
      if (!last || last.b > t - lag + eps || t - lag - last.b > 20 + eps) continue
      const first = last.b - lookback
      while (i0 < readings.length && readings[i0].b <= first + eps) i0++
      if (i0 >= readings.length || readings[i0].a > first + eps || first < flight.clock.first - eps) continue
      out.push(features(readings, i0, t, flight))
      if (i0 > 1024) {
        readings = readings.slice(i0)
        i0 = 0
      }
    }
  }
  function gap(x: number, reason: string) {
    a.missingMs += x
    a.maxGap = Math.max(a.maxGap, x)
    a.unusable[reason] = (a.unusable[reason] ?? 0) + x
    readings = []
    i0 = 0
  }
  function append(c: string[]) {
    const u = number(c[1], 'start_ms', -MAX_DURATION, MAX_DURATION),
      v = number(c[2], 'end_ms', -MAX_DURATION, MAX_DURATION)
    if (v <= u || (prior !== undefined && u < prior - eps)) throw Error('同一场次的 RF 区间须递增且不重叠。')
    if (u < flight.clock.first - 120000 || v > flight.clock.last + 120000)
      throw Error('RF 记录与同步标记相距超过两分钟，请裁剪或检查时基。')
    a.totalRows++
    emit(u + 2 * eps)
    if (prior !== undefined && u - prior > eps) gap(u - prior, 'missing')
    const len = v - u
    prior = v
    const code = c[8]
    if (code !== 'ok') {
      if (!['gap', 'clipped', 'own', 'mixed', 'missing_s', 'unknown', 'cal_error'].includes(code))
        throw Error('未知的射频质量标记 ' + code)
      if (code === 'clipped') a.clippedMs += len
      gap(len, code)
      emit(v)
      return
    }
    if (len > 20 + eps || len < 0.1 - eps)
      throw Error('有效 RF 输入的积分时间应为 0.1–20 ms。请勿把慢速扫频重复填充。')
    const f = number(c[3], 'freq_mhz', 2400, 5850),
      w = number(c[4], 'bw_mhz', 1, 80)
    if (!((f - w / 2 >= 2400 && f + w / 2 <= 2483.5) || (f - w / 2 >= 5725 && f + w / 2 <= 5850)))
      throw Error('完整接收通带必须位于 2.4 或 5.8 GHz 研究范围内。')
    const tune = f + '/' + w
    tunes.add(tune)
    if (tunes.size > 1 && flight.mode === 'fixed') throw Error('标记为 fixed 的记录不能切换频率或带宽。')
    if (tunes.size > 1024) throw Error('调谐组合过多，请使用实际中心频率和带宽。')
    if (flight.monitor === 'background' && c[5] !== '')
      throw Error('仅背景模式须将 signal_dbm 留空，不得与完整 SINR 混用。')
    const s = flight.monitor === 'background' ? Number.NaN : number(c[5], 'signal_dbm'),
      raw = number(c[6], 'i_plus_n_dbm'),
      n = number(c[7], 'noise_dbm', -240, -25)
    if (raw + flight.du < n - flight.nu - 1e-8)
      throw Error('背景功率上界低于噪声下界，请检查校准或标记 cal_error。')
    if (raw - flight.du <= n + flight.nu) a.unresolvedMs += len
    if (raw < n) a.noiseLimitedMs += len
    a.largestStep = Math.max(a.largestStep, len)
    a.cadences[len <= 1 + eps ? 0 : len <= 5 + eps ? 1 : 2] += len
    if (f < 3000) a.active24Ms += len
    else a.active58Ms += len
    a.validRows++
    a.validMs += len
    // Strictly completed intervals only. Never inspect a future RF value.
    emit(v)
    const d = nominalD(raw, n, flight.du, flight.nu)
    readings.push({
      a: u,
      b: v,
      f,
      w,
      s,
      raw,
      d,
      n,
      sm: linear(s),
      dm: linear(d),
      nm: linear(Math.min(d, n)),
    })
  }
  return {
    append,
    finish() {
      emit(Infinity)
      a.tunes = [...tunes]
      return { flight, features: out, audit: a }
    },
  }
}
export type RadioSource = Iterable<string> | AsyncIterable<string>
export async function collect(
  files: TextFiles,
  chunks: RadioSource,
  progress?: (n: number) => void,
  prediction = false,
  scoreThroughEnd = prediction,
): Promise<Series[]> {
  const list = flightList(files, prediction),
    out: Series[] = [],
    seen = new Set<string>()
  let current = '',
    tracker: ReturnType<typeof sampler> | undefined,
    idx = 0,
    pending = ''
  function row(line: string) {
    if (!line.trim()) return
    idx++
    const arr = line
      .replace(/^\uFEFF/, '')
      .trim()
      .split(',')
      .map((s) => s.trim().replace(/^"([^"]*)"$/, '$1'))
    if (idx === 1) {
      if (arr.join(',').toLowerCase() !== columns.rf) throw Error('rf.csv 请按模板顺序提供列 ' + columns.rf)
      return
    }
    if (arr.length !== 9) throw Error('rf.csv 第 ' + idx + ' 行应为 9 列，不接受未分离的 RSSI。')
    if (current !== arr[0] || !tracker) {
      if (tracker) out.push(tracker.finish())
      current = arr[0]
      if (seen.has(current)) throw Error('rf.csv 同一 run_id 的记录须连续。')
      const f = list.get(current)
      if (!f) throw Error('rf.csv 第 ' + idx + ' 行有未登记的 run_id。')
      seen.add(current)
      tracker = sampler(f, scoreThroughEnd)
    }
    try {
      tracker.append(arr)
    } catch (e) {
      throw Error('rf.csv 第 ' + idx + ' 行 · ' + (e as Error).message)
    }
    if (idx % 50000 === 0) progress?.(idx - 1)
  }
  for await (const chunk of chunks) {
    let l = 0,
      h = chunk.indexOf('\n')
    while (h >= 0) {
      row(pending + chunk.slice(l, h))
      pending = ''
      l = h + 1
      h = chunk.indexOf('\n', l)
    }
    pending += chunk.slice(l)
    if (pending.length > 4096) throw Error('RF 单行超过 4096 字符，请确认 CSV 换行和编码。')
  }
  row(pending)
  if (tracker) out.push((tracker as ReturnType<typeof sampler>).finish())
  for (const id of list.keys())
    if (!seen.has(id)) throw Error(id + ' 无 RF 记录。请显式登记 gap，不能静默删掉故障场次。')
  if (!out.length) throw Error('没有射频数据。')
  return out
}
