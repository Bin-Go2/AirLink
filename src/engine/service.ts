import { db, linear, clamp } from './math'
import type { Scenario, Frame, BandId, Policy, Summary, Pair } from './types'
import { demand } from './types'
import type { rf } from './interference'

type Sample = ReturnType<typeof rf>
/** Illustrative, single stream, no claim about a vendor's MCS thresholds.
 * r counts information bits per active complex resource element. */
export const MCS = [
  { label: 'BPSK 1/2', r: 0.5 },
  { label: 'QPSK 1/2', r: 1 },
  { label: 'QPSK 3/4', r: 1.5 },
  { label: '16QAM 1/2', r: 2 },
  { label: '16QAM 3/4', r: 3 },
  { label: '64QAM 2/3', r: 4 },
  { label: '64QAM 5/6', r: 5 },
  { label: '256QAM 3/4', r: 6 },
]
export const threshold = (m: number, gap: number) => db(2 ** MCS[m].r - 1) + gap
export function bler(dbEff: number, m: number, gap: number) {
  return 1 / (1 + 9 * Math.exp((dbEff - threshold(m, gap)) / 1.15))
}
export function mcsFor(dbEff: number, gap: number, margin: number) {
  let m = 0
  for (let j = 1; j < MCS.length; j++) if (dbEff - margin >= threshold(j, gap)) m = j
  return m
}
export function controller(policy: Policy) {
  return { policy, band: (policy === 'high' ? 1 : 0) as BandId, stable: 0, switchLeft: 0, queue: 0 }
}
export type Controller = ReturnType<typeof controller>
export function advance(
  st: Controller,
  s: Scenario,
  measurements: Pair<Sample>,
  prior: Pair<number> | null,
  t: number,
  dt: number,
): Frame {
  const c = s.service
  let changed = false
  if (st.policy === 'auto' && prior && st.switchLeft <= 0) {
    const score = (i: BandId) =>
      s.bands[i].bw * Math.min(6, Math.log1p(linear(prior[i] - c.gapDb)) * Math.LOG2E)
    const old = st.band,
      other = old === 1 ? 0 : 1
    const better = db(score(other) / score(old)) > c.hysteresisDb
    // prior contains measurements through the previous slot only.
    if (better) st.stable += dt * 1000
    else st.stable = 0
    if (better && st.stable >= c.holdMs - 1e-9) {
      st.band = other
      st.switchLeft = c.switchMs
      st.stable = 0
      changed = true
    }
  }
  const i = st.band,
    meas = measurements[i],
    b = s.bands[i]
  const m = prior ? mcsFor(prior[i], c.gapDb, c.margin) : 0
  let error = 0
  for (const q of meas.states) error += q.weight * bler(q.effective, m, c.gapDb)
  error = clamp(error)
  const gap = clamp(st.switchLeft / (dt * 1000))
  st.switchLeft = Math.max(0, st.switchLeft - dt * 1000)
  const share = s.direction === 'down' ? c.downShare : 1 - c.downShare
  const rate = Math.min(meas.point.capacity, b.bw * MCS[m].r * (1 - error)) * c.overhead * share * (1 - gap)
  // Fluid FIFO, constant source rate. Tail of outstanding data spans Q/R seconds.
  // Overflow removes oldest expired bits. No separate ARQ efficiency multiplier.
  const load = demand(s)
  const remaining = Math.max(0, st.queue + dt * (load - rate))
  st.queue = Math.min(remaining, (load * c.deadlineMs) / 1000)
  const lost = remaining - st.queue
  return {
    ...meas.point,
    t,
    dt,
    band: i,
    rate,
    mcs: m,
    bler: error,
    delay: (1000 * st.queue) / load,
    lost,
    gap,
    changed,
  }
}
export function filtered(s: Scenario, prior: Pair<number> | null, p: Pair<Sample>, dt: number): Pair<number> {
  const w = 1 - Math.exp((-dt * 1000) / s.service.filterMs)
  const f = (i: BandId) => (prior ? prior[i] + w * (p[i].point.effective - prior[i]) : p[i].point.effective)
  return [f(0), f(1)]
}
export function summarize(frames: Frame[], load: number): Summary {
  const d = frames.reduce((x, f) => x + f.dt, 0)
  const avg = (fn: (f: Frame) => number) => frames.reduce((a, f) => a + fn(f) * f.dt, 0) / d
  const q = (id: 'sinr' | 'rate' | 'delay') => {
    const sorted = frames.slice().sort((a, b) => a[id] - b[id])
    return (p: number) => {
      let time = 0
      for (const f of sorted) {
        time += f.dt
        if (time >= p * d - 1e-9) return f[id]
      }
      return sorted.at(-1)![id]
    }
  }
  const sinr = q('sinr')
  let longest = 0,
    run = 0,
    lostMb = 0,
    switched = 0
  for (const f of frames) {
    if (f.rate < load) run += f.dt
    else run = 0
    longest = Math.max(run, longest)
    lostMb += f.lost
    switched += Number(f.changed)
  }
  const queued = (frames.at(-1)!.delay * load) / 1000
  return {
    duration: d,
    p05: sinr(0.05),
    median: sinr(0.5),
    p95: sinr(0.95),
    min: sinr(0),
    meanRate: avg((f) => f.rate),
    p05Rate: q('rate')(0.05),
    meanCapacity: avg((f) => f.capacity),
    outage: avg((f) => f.outage),
    belowDemand: avg((f) => Number(f.rate < load)),
    longest,
    lost: clamp(lostMb / (load * d)),
    p95Delay: q('delay')(0.95),
    switched,
    highTime: avg((f) => f.band),
    iLimited: avg((f) => Number(f.inr > 0)),
    avgI: db(avg((f) => linear(f.interference))),
    avgS: db(avg((f) => linear(f.signal))),
    meanBler: avg((f) => f.bler),
    delivered: Math.max(0, load * d - lostMb - queued),
    queued,
  }
}
