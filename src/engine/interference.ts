import type {
  Source,
  Scenario,
  Band,
  PathState,
  BandId,
  SourceLevel,
  Geometry,
  Snapshot,
  RFPoint,
  TracePoint,
} from './types'
import { hash, Random, clamp, dist, db, linear, fspl, wavelength, noiseMw, sampleIndex } from './math'
import { profile, groundLoss, airLoss, knifeLoss, prepare } from './geometry'
import { traceAt, channel, sceneRandom } from './channel'
import { bands, duration } from './types'

export function overlap(l: number, h: number, x: number, y: number) {
  return Math.max(0, Math.min(h, y) - Math.max(l, x))
}
/** Integral of a unit-power mask. The two shoulders together have power
 * 10^(-leakageDb/10). Residual rejected energy couples once through ACS.
 * These are engineering masks, not an IEEE or product spectral certificate. */
export function weights(src: Source, b: Band, bins: number, acsDb: number) {
  const w = new Float64Array(bins)
  if (Math.abs(src.center - b.center) > 1000) return { w, total: 0 }
  const L = src.center - src.bw / 2,
    R = L + src.bw
  const q = linear(-src.leakageDb),
    df = b.bw / bins
  let direct = 0
  for (let i = 0; i < bins; i++) {
    const a = b.center - b.bw / 2 + i * df,
      z = a + df
    w[i] =
      ((1 - q) * overlap(a, z, L, R) +
        (q / 2) * (overlap(a, z, L - src.bw, L) + overlap(a, z, R, R + src.bw))) /
      src.bw
    direct += w[i]
  }
  const separation = Math.max(0, Math.abs(src.center - b.center) - (src.bw + b.bw) / 2)
  const alpha = linear(-acsDb) / (1 + (separation / b.bw) ** 4)
  const leak = clamp(1 - direct) * alpha
  for (let i = 0; i < bins; i++) w[i] += leak / bins
  return { w, total: clamp(direct + leak) }
}

type Schedule = { initial: boolean; events: number[] }
export type Activity = { mask: number; weight: number }[]
export function occupancy(src: Source, end: number) {
  return src.windows
    ? clamp(src.windows.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(end, b) - a), 0) / end)
    : src.duty
}
export function activityPlan(src: Source, seed: number, end: number): Schedule {
  if (!src.active) return { initial: false, events: [] }
  if (src.windows) {
    const events: number[] = []
    for (const [a, b] of src.windows) {
      if (a >= end) break
      events.push(a)
      if (b < end) events.push(b)
    }
    return { initial: false, events }
  }
  if (src.duty === 0) return { initial: false, events: [] }
  if (src.duty === 1) return { initial: true, events: [] }
  const rand = new Random(hash(seed, 'source-' + src.id))
  const initial = rand.next() < src.duty
  const on = src.onMs * 0.001,
    off = (on * (1 - src.duty)) / src.duty
  let busy = initial,
    t = 0
  const events: number[] = []
  while ((t += rand.exp(busy ? on : off)) < end) {
    events.push(t)
    busy = !busy
    if (events.length > 2000000) throw Error('突发事件过多，请增大发送时长或缩短航迹。')
  }
  return { initial, events }
}
/** Integrate the true joint occupancy of all sources. Averaging all
 * powers first would overstate packet loss for highly bursty devices. */
export function activity(plans: Schedule[], t: number, dt: number): Activity {
  let mask = 0
  const e: { t: number; bit: number }[] = []
  for (let j = 0; j < plans.length; j++) {
    const { events, initial } = plans[j]
    let a = 0,
      b = events.length
    while (a < b) {
      const m = (a + b) >>> 1
      if (events[m] <= t) a = m + 1
      else b = m
    }
    if (initial !== !!(a & 1)) mask |= 1 << j
    while (a < events.length && events[a] < t + dt) {
      e.push({ t: events[a], bit: 1 << j })
      a++
    }
  }
  if (!e.length) return [{ mask, weight: 1 }]
  e.sort((a, b) => a.t - b.t)
  const m = new Map<number, number>()
  let at = t
  for (const evt of e) {
    m.set(mask, (m.get(mask) ?? 0) + (evt.t - at) / dt)
    at = evt.t
    mask ^= evt.bit
  }
  m.set(mask, (m.get(mask) ?? 0) + (t + dt - at) / dt)
  return Array.from(m, ([mask, weight]) => ({ mask, weight: clamp(weight) })).filter((s) => s.weight > 0)
}
export function context(s: Scenario, planning = false) {
  const env = prepare(s.obstacles)
  return {
    env,
    random: sceneRandom(s),
    planning,
    duties: s.sources.map((src) => occupancy(src, duration(s))),
    plans: planning ? [] : s.sources.map((a) => activityPlan(a, s.seed, duration(s))),
    filters: bands.map((i) => s.sources.map((a) => weights(a, s.bands[i], s.channel.bins, s.channel.acsDb))),
    // Downlink interferer propagation to the stationary ground receiver is fixed.
    sourceProfiles: s.direction === 'down' ? s.sources.map((a) => profile(s.ground, a, env)) : [],
  }
}
export type Context = ReturnType<typeof context>
function otherPower(s: Scenario, p: PathState, i: BandId, ctx: Context, src: Source, j: number) {
  const a = s.antenna,
    c = s.channel,
    b = s.bands[i],
    down = s.direction === 'down',
    rx = down ? s.ground : p
  const d = Math.max(1, dist(rx, src))
  const pat = down ? groundLoss(a, s.ground, p, src) : airLoss(a, p, src).pattern
  const gain = down ? b.groundGain : b.airGain
  const geom = c.mode !== 'free' && c.diffraction
  const g = geom ? (down ? ctx.sourceProfiles[j] : profile(p, src, ctx.env)) : null
  const loss = g
    ? knifeLoss(g.nuFactor / Math.sqrt(wavelength(src.center))) +
      Math.min(35, c.foliage * g.foliageM * (src.center / 2440) ** 0.35)
    : 0
  const mw = linear(
    src.eirp +
      gain -
      pat -
      src.extraLoss -
      fspl(d, src.center) -
      10 * (src.exponent - 2) * Math.log10(d) -
      loss,
  )
  return { distance: d, mw }
}
export function rf(
  s: Scenario,
  ctx: Context,
  p: PathState,
  g: Geometry,
  i: BandId,
  act: Activity,
  detail = false,
  span = Math.min(s.stepMs / 1000, duration(s) - p.t),
) {
  const b = s.bands[i],
    n = s.channel.bins,
    planning = ctx.planning
  const trace = planning ? undefined : traceAt(s, i, p.t)
  const fixedD = trace?.disturbance !== undefined
  const { budget, signalMw, toneMw, paths, transfer } = channel(s, p, g, i, ctx.random, trace, planning)
  const ref = fixedD ? s.traces[i]?.referenceNoise : undefined
  const noise =
    ref !== undefined
      ? linear(ref)
      : noiseMw(b.bw, s.direction === 'down' ? b.nfGround : b.nfAir, s.channel.noiseTemp)
  const levels: SourceLevel[] = []
  const contrib: { bit: number; power: number; w: Float64Array }[] = []
  let kept = 0
  for (let j = 0; j < s.sources.length; j++) {
    const src = s.sources[j],
      ft = ctx.filters[i][j],
      duty = ctx.duties[j]
    if (!detail && (!src.active || ft.total <= 0 || fixedD || duty === 0)) continue
    const { mw, distance } = otherPower(s, p, i, ctx, src, j)
    const bit = 1 << j,
      active = src.active && !fixedD && ft.total > 0 && duty > 0
    if (active) {
      kept |= bit
      contrib.push({ bit, power: mw * (planning ? duty : 1), w: ft.w })
    }
    if (detail) {
      const fraction = active
        ? planning
          ? duty
          : act.reduce((v, e) => v + (e.mask & bit ? e.weight : 0), 0)
        : 0
      levels.push({
        name: src.name,
        id: src.id,
        freq: src.center,
        bw: src.bw,
        distance,
        received: db(mw),
        coupling: db(ft.total),
        fraction,
        included: db(mw * fraction * ft.total),
        active,
      })
    }
  }
  // Hold S/CIR and the geometry on the propagation clock. The disturbance
  // may use a much faster acquisition clock. Integrate every measured
  // transition in [t,t+span) before the nonlinear outage/MI/BLER mappings.
  // A trace is active iff its support includes the RF sample time. A final
  // sample is an endpoint only in interval files. Legacy point samples
  // keep their value until the end of the last included simulation slot.
  const grouped = new Map<number, number>()
  if (fixedD) {
    const points = s.traces[i]!.points
    let j = sampleIndex(points, p.t)
    if (span <= 0) grouped.set(j, 1)
    else {
      const end = p.t + span
      let at = p.t
      for (; at < end; j++) {
        const next = Math.min(points[j + 1]?.t ?? end, end)
        if (next > at) grouped.set(j, (next - at) / span)
        at = next
      }
    }
  } else if (planning || !kept) grouped.set(kept, 1)
  else
    for (const a of act) {
      const mask = a.mask & kept
      grouped.set(mask, (grouped.get(mask) ?? 0) + a.weight)
    }
  const setMeasured = (p: TracePoint, target: Float64Array) => {
    if (!p.spectrum) {
      target.fill(Math.max(0, linear(p.disturbance!) - noise) / n)
      return
    }
    const lo = b.center - b.bw / 2,
      binWidth = b.bw / n
    for (let k = 0; k < n; k++) {
      const x = lo + k * binWidth
      let full = 0
      for (const [l, h, psd] of p.spectrum) full += linear(psd) * 1e6 * overlap(x, x + binWidth, l, h)
      target[k] = Math.max(0, full - noise / n)
    }
  }
  const states: Snapshot['states'] = []
  const avgI = new Float64Array(n),
    instant = new Float64Array(n)
  let sumI = 0,
    avgBits = 0,
    outage = 0
  for (const [index, weight] of grouped) {
    const mask = fixedD ? 0 : index
    if (fixedD) setMeasured(s.traces[i]!.points[index], instant)
    else instant.fill(0)
    for (const u of contrib) {
      if (!(mask & u.bit)) continue
      for (let k = 0; k < n; k++) instant[k] += u.w[k] * u.power
    }
    let ii = 0,
      mi = 0
    for (let k = 0; k < n; k++) {
      ii += instant[k]
      if (detail) avgI[k] += weight * instant[k]
      mi += (Math.log1p(toneMw[k] / (noise / n + instant[k])) * Math.LOG2E) / n
    }
    const sinr = db(signalMw / (ii + noise))
    if (sinr < s.service.threshold) outage += weight
    sumI += weight * ii
    avgBits += weight * mi
    states.push({ mask, weight, sinr, effective: db(Math.max(1e-280, Math.expm1(mi * Math.LN2))) })
  }
  const point: RFPoint = {
    signal: db(signalMw),
    interference: db(sumI),
    noise: db(noise),
    sinr: db(signalMw / (sumI + noise)),
    effective: db(Math.max(1e-280, Math.expm1(avgBits * Math.LN2))),
    snr: db(signalMw / noise),
    inr: db(sumI / noise),
    capacity: b.bw * avgBits,
    outage: clamp(outage),
    loss: budget.fspl + budget.correction + budget.diffraction + budget.foliage + budget.shadow,
    shadow: budget.shadow,
    fading: budget.fading,
    doppler: budget.doppler,
    rmsNs: budget.rmsNs,
    external: !!trace,
    directSignal: trace?.signal !== undefined,
    externalTaps: !!trace?.taps,
    externalInterference: fixedD,
  }
  const snapshot: Snapshot | undefined = detail
    ? {
        state: p,
        geometry: g,
        budget,
        sources: levels,
        paths,
        states,
        trace,
        band: i,
        tones: Array.from(toneMw, (v, k) => ({
          freq: b.center + b.bw * ((k + 0.5) / n - 0.5),
          s: db(v),
          i: db(avgI[k]),
          n: db(noise / n),
          sinr: db(v / (noise / n + avgI[k])),
          re: transfer.re[k],
          im: transfer.im[k],
        })),
      }
    : undefined
  return { point, states, snapshot }
}
