import { db, linear, noiseMw, Random, hash } from '../engine/math'
import { validate } from '../engine/validate'
import { preset } from '../engine/presets'
import type { BandId, Scenario } from '../engine/types'

// Published aggregate FCC ranges are not separate sensitivity or interference
// readings. The equality to D/N holds only for a fixed reference link and mode.
export function equivalentLoss(d0: number, d: number, n: number) {
  if (!(d > 0 && d <= d0 && n > 0 && [d0, d, n].every(Number.isFinite))) throw Error('距离或传播指数无效。')
  return 10 * n * Math.log10(d0 / d)
}
export function gateBounds(p: number, q: number) {
  if (!(p >= 0 && p <= 1 && q > 0 && q <= 1)) throw Error('占用及接收时段比率超出范围。')
  return { min: Math.max(0, (p + q - 1) / q), max: Math.min(p, q) / q }
}

export type Example = { index: number; key: string; offsetMs: number; deciDb: number[] }
export type IQView = { center: number; site: string; file: string; fit_bits: string[]; examples: Example[] }
/** Decode calibrated *relative to the digitizer only* (signed 0.01 dB values). */
export function longExample(
  sample: { index: number; key: string; relative_db100: string },
  q10: number,
): Example {
  const packed = atob(sample.relative_db100)
  if (packed.length !== 18000 || !Number.isFinite(q10)) throw Error('长片段长度或功率基准无效。')
  const bytes = Uint8Array.from(packed, (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const deciDb = Array.from({ length: 9000 }, (_, i) => (view.getInt16(2 * i, true) / 100 - q10) * 10)
  return { index: sample.index, key: sample.key, offsetMs: 0, deciDb }
}

/** Use a 1/30 ms lattice to integrate 0.1 ms cells over complete display
 * intervals without creating any extra RF observations. */
export function windowActivity(level: number[], widthTicks: number) {
  const result: { start: number; end: number; high: number }[] = []
  if (!Number.isInteger(widthTicks) || widthTicks < 1) throw Error('时间窗无效。')
  for (let begin = 0; begin + widthTicks <= level.length * 3; begin += widthTicks) {
    const end = begin + widthTicks
    let count = 0
    for (let j = Math.floor(begin / 3); j * 3 < end; j++)
      if (level[j] >= 6 - 1e-10) count += Math.min(end, 3 * j + 3) - Math.max(begin, 3 * j)
    result.push({ start: begin / 30, end: end / 30, high: count / widthTicks })
  }
  return result
}
export function meanPower(p: number[], n: number) {
  if (!Number.isInteger(n) || n < 1 || p.length % n !== 0) throw Error('积分窗与记录时长不匹配。')
  const a: number[] = []
  for (let j = 0; j < p.length; j += n) {
    let sum = 0
    for (let k = 0; k < n; k++) sum += p[j + k]
    for (let k = 0; k < n; k++) a.push(sum / n)
  }
  return a
}
/** Conditional RF stress check. Scale nonnegative excess above a low quantile
 * to a user-selected energy ratio. This is *not* a dBm calibration of NIST. */
export function stress(ex: Example, n: number, snr: number, meanInr: number, limit: number) {
  const relative = ex.deciDb.map((x) => linear(x / 10))
  const excess = relative.map((x) => Math.max(0, x - 1))
  const avg = (x: number[]) => x.reduce((s, t) => s + t, 0) / x.length
  const scale = linear(meanInr) / avg(excess)
  if (!Number.isFinite(scale)) throw Error('该段缺少可缩放的相对能量。')
  const full = excess.map((x) => scale * x),
    coarse = meanPower(full, n)
  const metric = (x: number[]) => {
    const ratio = x.map((z) => linear(snr) / (1 + z))
    return {
      low: ratio.filter((a) => db(a) < limit).length / x.length,
      wide: snr - db(1 + avg(x)),
      effective: db(Math.expm1(avg(ratio.map((a) => Math.log1p(a))))),
    }
  }
  return {
    raw: metric(full),
    smooth: metric(coarse),
    level: relative.map(db),
    binned: meanPower(relative, n).map(db),
    inr: coarse,
  }
}
export function pressureScenario(
  v: IQView,
  e: Example,
  n: number,
  snr: number,
  meanInr: number,
  limit: number,
): Scenario {
  const i: BandId = v.center > 3000 ? 1 : 0
  const o = stress(e, n, snr, meanInr, limit)
  const s = preset(4)
  const b = s.bands[i]
  b.center = v.center
  b.bw = 20
  s.name = '条件实验 · NIST ' + v.file + ' #' + e.index + ' · ' + n / 10 + ' ms'
  s.stepMs = 0.1
  s.track[1] = { ...s.track[0], t: e.deciDb.length / 10000 }
  s.policy = i ? 'high' : 'low'
  s.service.threshold = limit
  const noise = db(noiseMw(20, b.nfGround, s.channel.noiseTemp))
  s.traces[i] = {
    name: 'NIST 时序形状 · S 与平均 INR 为假设',
    center: b.center,
    bw: b.bw,
    direction: 'down',
    referenceNoise: noise,
    exclusiveEnd: true,
    points: [...o.inr, o.inr.at(-1)!].map((x, j) => ({
      t: j / 10000,
      signal: noise + snr,
      disturbance: noise + db(1 + x),
    })),
  }
  validate(s)
  return s
}
export function decodeTraining(bits: string): number[] {
  if (!/^(?:[0-9a-f]{250}|[0-9a-f]{1250})$/.test(bits)) throw Error('占用数据格式无效。')
  const profile: number[] = []
  for (const code of bits) {
    const b = parseInt(code, 16)
    for (let s = 3; s >= 0; s--) profile.push((b >> s) & 1)
  }
  return profile
}
type Training = Pick<IQView, 'file' | 'fit_bits'>
/** Split each 500 ms training clip without changing the available energy samples. */
export function matchedBlocks(v: Training, length: 100 | 500): Training {
  if (
    !v.fit_bits.length ||
    v.fit_bits.some((s) => !/^[0-9a-f]{1250}$/.test(s)) ||
    ![100, 500].includes(length)
  )
    throw Error('等样本拼接需要原始 500 ms 训练片段。')
  return {
    file: v.file,
    fit_bits: length === 500 ? v.fit_bits : v.fit_bits.flatMap((s) => s.match(/.{250}/g)!),
  }
}
/** Re-sample only training blocks. Boundaries between clips are synthetic.
 * This is an energy-occupancy proxy, not a packet sequence or RF transmitter. */
export function bootstrapRuns(v: Training, seconds: number, seed: number) {
  if (!Number.isFinite(seconds) || seconds < 0.1 || seconds > 60 || !v.fit_bits.length)
    throw Error('请选择 0.1–60 s。')
  const rng = new Random(hash(seed, 'resample:' + v.file))
  const blocks = v.fit_bits.map(decodeTraining)
  if (blocks.some((m) => m.length !== blocks[0].length)) throw Error('一次重抽的训练片段须等长。')
  const ticks = Math.floor(seconds * 10000 + 0.00001)
  const out: [number, number][] = []
  let on = -1
  for (let j = 0; j < ticks; ) {
    const mask = blocks[Math.floor(rng.next() * blocks.length)]
    for (let k = 0; k < mask.length && j < ticks; k++, j++) {
      if (mask[k]) {
        if (on < 0) on = j
      } else if (on >= 0) {
        out.push([on / 10000, j / 10000])
        on = -1
      }
    }
    if (out.length > 100000) throw Error('占用区间过多，请缩短时长。')
  }
  if (on >= 0) out.push([on / 10000, ticks / 10000])
  if (!out.length || out.length > 100000) throw Error('请调整时长或种子。')
  return out
}
