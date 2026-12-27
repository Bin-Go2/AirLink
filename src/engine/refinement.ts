/** Optional two-timescale experiment. Propagation is sampled subslot by
 * subslot while the reporting/decision clock, filter, offered load and
 * switching controller remain fixed. Produces summaries, not a fictitious
 * single complex impulse response for a nonstationary interval. */
import {
  type Scenario,
  type Pair,
  type Frame,
  type Summary,
  type Policy,
  policies,
  demand,
  duration,
} from './types'
import { context, activity, rf } from './interference'
import { profile, interpolate } from './geometry'
import { advance, controller, filtered, summarize } from './service'
import { db, linear, clamp, wavelength } from './math'
import { validate } from './validate'
type Measurement = ReturnType<typeof rf>
type Accumulator = {
  first?: Measurement
  s: number
  i: number
  capacity: number
  outage: number
  states: Measurement['states']
}
export type RateSeries = Record<Policy, number[]>
export type Refined = {
  rates?: RateSeries
  factor: number
  sampleMs: number
  radioSteps: number
  requiredMs: number | null
  low: Summary
  high: Summary
  auto: Summary
}
function init(): Accumulator {
  return { s: 0, i: 0, capacity: 0, outage: 0, states: [] }
}
function add(a: Accumulator, m: Measurement, weight: number) {
  a.first ??= m
  const p = m.point
  a.s += linear(p.signal) * weight
  a.i += linear(p.interference) * weight
  a.capacity += p.capacity * weight
  a.outage += p.outage * weight
  for (const st of m.states) a.states.push({ ...st, weight: st.weight * weight })
}
function finish(a: Accumulator, width: number, factor: number): Measurement {
  if (factor === 1) return a.first!
  const p = a.first!.point,
    noise = linear(p.noise)
  return {
    point: {
      ...p,
      signal: db(a.s),
      interference: db(a.i),
      sinr: db(a.s / (noise + a.i)),
      snr: db(a.s / noise),
      inr: db(a.i / noise),
      capacity: a.capacity,
      outage: clamp(a.outage),
      effective: db(Math.max(1e-280, Math.expm1((Math.LN2 * a.capacity) / width))),
    },
    states: a.states,
    snapshot: undefined,
  }
}
export function refine(
  s: Scenario,
  factor: number,
  progress?: (n: number) => void,
  retainRates = false,
): Refined {
  validate(s)
  if (!Number.isInteger(factor) || factor < 1 || factor > 128) throw Error('时隙细分数须为 1 到 128 的整数。')
  const end = duration(s),
    step = s.stepMs / 1000,
    count = Math.ceil(end / step - 1e-9)
  if (count * factor > 3200000) throw Error('单次计算上限 320 万个射频快照，请减少细分或截取航段。')
  const ctx = context(s),
    controllers = policies.map(controller)
  let prior: Pair<number> | null = null,
    maxV = 0
  const rows: Record<string, Frame[]> = { low: [], high: [], auto: [] }
  const sendEvery = Math.max(1, Math.floor(count / 100))
  for (let j = 0; j < count; j++) {
    const start = (j * s.stepMs) / 1000,
      dt = Math.min(step, end - start),
      slice = dt / factor
    const a = [init(), init()]
    for (let l = 0; l < factor; l++) {
      const t = start + slice * l,
        p = interpolate(s.track, t)
      maxV = Math.max(maxV, p.speed)
      const g = profile(s.ground, p, ctx.env, s.channel.mode === 'urban')
      const active = activity(ctx.plans, t, slice)
      for (const i of [0, 1] as const) add(a[i], rf(s, ctx, p, g, i, active, false, slice), 1 / factor)
    }
    const m: Pair<Measurement> = [finish(a[0], s.bands[0].bw, factor), finish(a[1], s.bands[1].bw, factor)]
    for (const c of controllers) rows[c.policy].push(advance(c, s, m, prior, start, dt))
    prior = filtered(s, prior, m, dt)
    if (progress && ((j + 1) % sendEvery === 0 || j + 1 === count)) progress((j + 1) / count)
  }
  const q = (k: string) => summarize(rows[k], demand(s))
  const rates = (p: Policy) => rows[p].map((r) => r.rate)
  return {
    ...(retainRates ? { rates: { low: rates('low'), high: rates('high'), auto: rates('auto') } } : {}),
    factor,
    radioSteps: count * factor,
    sampleMs: s.stepMs / factor,
    requiredMs: maxV ? (1000 * wavelength(Math.max(...s.bands.map((b) => b.center)))) / (4 * maxV) : null,
    low: q('low'),
    high: q('high'),
    auto: q('auto'),
  }
}
