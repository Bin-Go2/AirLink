import type { Snapshot, Scenario, BandId, Series, Trial, Policy } from './types'
import { demand, duration } from './types'
import { linear, clamp, hash, Random, quantile, mean } from './math'
import { interpolate, profile } from './geometry'
import { activity, rf, context } from './interference'

export type QAM = 4 | 16 | 64 | 256
export type Equalizer = 'ZF' | 'MMSE'
const gray = (j: number) => j ^ (j >>> 1)
function bitErrors(x: number, y: number) {
  let n = gray(x) ^ gray(y),
    count = 0
  while (n) {
    count++
    n &= n - 1
  }
  return count
}
/** Frequency-domain OFDM equivalent with a sufficiently long CP, perfect
 * synchronization and CSI. Interference is represented by independent complex
 * Gaussian samples with each bin's time-averaged received energy. */
export function constellation(snap: Snapshot, m: QAM, equalizer: Equalizer, seed: number, requested = 32768) {
  const r = new Random(hash(seed, 'constellation')),
    side = Math.sqrt(m),
    scale = Math.sqrt((2 * (m - 1)) / 3)
  const ref = (j: number) => (2 * j + 1 - side) / scale
  const detect = (v: number) => clamp(Math.round((v * scale + side - 1) / 2), 0, side - 1)
  const vectors: [number, number][] = []
  const ideal = Array.from(
    { length: m },
    (_, j) => [ref(j % side), ref(Math.floor(j / side))] as [number, number],
  )
  let errors = 0,
    e = 0,
    d = 0,
    sat = 0
  const symbols = Math.ceil(requested / snap.tones.length) * snap.tones.length
  const tones = snap.tones.map((a) => {
    const amp = Math.sqrt(linear(a.s)),
      theta = Math.atan2(a.im, a.re)
    const sigma2 = linear(a.n) + linear(a.i)
    const den = Math.max(1e-70, amp * amp + (equalizer === 'MMSE' ? sigma2 : 0))
    return { x: amp * Math.cos(theta), y: amp * Math.sin(theta), sigma: Math.sqrt(sigma2 / 2), den }
  })
  for (let j = 0; j < symbols; j++) {
    const h = tones[j % tones.length],
      a = Math.floor(r.next() * side),
      b = Math.floor(r.next() * side)
    const x = ref(a),
      y = ref(b)
    const u = h.x * x - h.y * y + h.sigma * r.normal(),
      v = h.x * y + h.y * x + h.sigma * r.normal()
    const i = (h.x * u + h.y * v) / h.den,
      q = (h.x * v - h.y * u) / h.den
    errors += bitErrors(a, detect(i)) + bitErrors(b, detect(q))
    d += x * x + y * y
    e += (i - x) ** 2 + (q - y) ** 2
    if (j < 2400) {
      if (Math.max(Math.abs(i), Math.abs(q)) > 1.85) sat++
      else vectors.push([i, q])
    }
  }
  return {
    vectors,
    ideal,
    clipped: sat,
    evm: Math.sqrt(e / d),
    bits: symbols * Math.log2(m),
    errors,
    ber: errors / (symbols * Math.log2(m)),
  }
}

export function fineWindow(s: Scenario, i: BandId, t: number, windowMs = 200, stepMs = 0.25) {
  const y = duration(s),
    start = Math.max(0, Math.min(y - windowMs / 1000, t - windowMs / 2000)),
    end = Math.min(y, start + windowMs / 1000)
  const samples: { t: number; signal: number; sinr: number; interference: number; doppler: number }[] = []
  const ctx = context(s)
  if (stepMs <= 0 || windowMs / stepMs > 10000) throw Error('高分辨率窗口过长。')
  for (let j = 0; j < Math.ceil(((end - start) * 1000) / stepMs - 1e-8); j++) {
    const at = start + (j * stepMs) / 1000,
      p = interpolate(s.track, at),
      g = profile(s.ground, p, ctx.env, s.channel.mode === 'urban')
    const { point } = rf(
      s,
      ctx,
      p,
      g,
      i,
      activity(ctx.plans, at, Math.min(stepMs / 1000, end - at)),
      false,
      Math.min(stepMs / 1000, end - at),
    )
    samples.push({
      t: at,
      signal: point.signal,
      sinr: point.sinr,
      interference: point.interference,
      doppler: point.doppler,
    })
  }
  return samples
}
export function incidents(s: Scenario, series: Series) {
  type Event = {
    t: number
    end: number
    low: number
    loss: number
    duration: number
    weak: number
    external: number
    switchMs: number
    excess: number
    peakDelay: number
    index: number
  }
  const out: Event[] = []
  let a: Event | undefined
  for (let j = 0; j < series.frames.length; j++) {
    const f = series.frames[j]
    if (f.rate >= demand(s)) {
      a = undefined
      continue
    }
    if (!a) {
      a = {
        t: f.t,
        end: f.t,
        low: Infinity,
        loss: 0,
        duration: 0,
        weak: 0,
        external: 0,
        switchMs: 0,
        excess: 0,
        peakDelay: 0,
        index: j,
      }
      out.push(a)
    }
    if (f.sinr < a.low) {
      a.low = f.sinr
      a.index = j
    }
    a.duration += f.dt
    a.end = f.t + f.dt
    a.loss += f.lost
    a.peakDelay = Math.max(a.peakDelay, f.delay)
    if (f.snr < s.service.threshold) a.weak += f.dt
    else if (f.sinr < s.service.threshold) a.external += f.dt
    a.switchMs += f.gap * f.dt * 1000
    a.excess += f.dt * (demand(s) - f.rate)
  }
  return out.sort((a, b) => b.loss - a.loss || b.excess - a.excess)
}
/** Monte Carlo bands refer to variability across simulated flights. */
export function trialStats(
  data: Trial[],
  policy: Policy,
  metric: 'p05' | 'meanRate' | 'outage' | 'lost' | 'iLimited' | 'longest',
) {
  const v = data.map((t) => t[policy][metric])
  const avg = mean(v)
  const sd = Math.sqrt(v.reduce((x, y) => x + (y - avg) ** 2, 0) / Math.max(1, v.length - 1))
  return {
    p05: quantile(v, 0.05),
    p50: quantile(v, 0.5),
    p95: quantile(v, 0.95),
    avg,
    se: sd / Math.sqrt(v.length),
  }
}
