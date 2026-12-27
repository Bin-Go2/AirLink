import { csv, parseCsv } from './data'
import type { RateSeries } from './refinement'
import { quantile } from './math'
import { duration, type Frame, type Scenario, type Result, policies } from './types'

export interface Unit {
  t: number
  bytes: number
  key: boolean
}
export type Service = Pick<Frame, 't' | 'dt' | 'rate'>
export type Verdict = 'on_time' | 'expired' | 'reference' | 'censored'
export interface Playback extends Unit {
  state: Verdict
  finish?: number
  delay?: number
  transmitted: number
  interval: number
}
export type Gap = { start: number; end: number; missed: number; reference: number; duration: number }
const MAX_FRAMES = 120000
const tol = 1e-10
export const defaultVideo = { fps: 30, gop: 30, ratio: 4 }
export type VideoOptions = typeof defaultVideo

/** A source trace counts encoded payload at the instant of release to the radio.
 * Integer cumulative rounding preserves the requested total to < 0.5 byte. */
export function makeUnits(s: Scenario, { fps, gop, ratio }: VideoOptions = defaultVideo): Unit[] {
  if (
    !Number.isFinite(fps) ||
    fps < 1 ||
    fps > 120 ||
    !Number.isInteger(gop) ||
    gop < 1 ||
    gop > 600 ||
    !Number.isFinite(ratio) ||
    ratio < 1 ||
    ratio > 30
  )
    throw Error('帧率应为 1–120，关键帧间隔为 1–600 的整数，大小比为 1–30。')
  const T = duration(s),
    n = Math.ceil(T * fps - 1e-9)
  if (n < 1 || n > MAX_FRAMES) throw Error('帧数应为 1 到 12 万，请缩短场景或降低帧率。')
  const bytes = T * s.service.videoMbps * 125000,
    per = bytes / (n + Math.ceil(n / gop) * (ratio - 1))
  if (per < 1) throw Error('负载对给定帧率和大小比过低。')
  let count = 0,
    prev = 0
  return Array.from({ length: n }, (_, j) => {
    const key = j % gop === 0
    count += key ? ratio : 1
    const total = Math.round(count * per),
      v = { t: j / fps, key, bytes: total - prev }
    prev = total
    return v
  })
}
export function checkUnits(units: Unit[], T: number) {
  if (!units.length || units.length > MAX_FRAMES) throw Error('需要 1 到 12 万帧。')
  if (!units[0].key) throw Error('首帧须为可独立解码的关键帧。')
  for (const [i, u] of units.entries()) {
    if (!Number.isFinite(u.t) || u.t < 0 || u.t >= T || (i > 0 && u.t <= units[i - 1].t))
      throw Error('第 ' + (i + 2) + ' 行入队时刻须严格递增，并在航程内。')
    if (!Number.isSafeInteger(u.bytes) || u.bytes < 1 || u.bytes > 1e9)
      throw Error('第 ' + (i + 2) + ' 行 size_bytes 须为 1 至 10⁹ 的整数。')
  }
}
export function readUnits(text: string, T: number): Unit[] {
  const units = parseCsv(text).map((r, i) => {
    if (!r.time_s || !r.size_bytes || !['0', '1'].includes(r.key_frame))
      throw Error('第 ' + (i + 2) + ' 行须提供 time_s、size_bytes 和 key_frame（0 或 1）。')
    return { t: Number(r.time_s), bytes: Number(r.size_bytes), key: r.key_frame === '1' }
  })
  checkUnits(units, T)
  return units
}
export function unitsCSV(units: Unit[]) {
  return csv([['time_s', 'size_bytes', 'key_frame'], ...units.map((u) => [u.t, u.bytes, +u.key])])
}
export function playbackCSV(rows: Playback[]) {
  return csv([
    [
      'time_s',
      'size_bytes',
      'key_frame',
      'status',
      'finished_s',
      'link_delay_ms',
      'sent_bytes',
      'display_interval_s',
    ],
    ...rows.map((r) => [
      r.t,
      r.bytes,
      +r.key,
      r.state,
      r.finish,
      r.delay,
      r.state === 'censored' ? null : r.transmitted,
      r.interval,
    ]),
  ])
}
/** Alternative to the fluid queue. Integrate the same goodput service curve
 * in chronological order, without reusing the fluid losses. A partial frame
 * consumes link capacity but is abandoned at its own deadline. In chain mode
 * the sender keeps transmitting delta frames until feedback or a random
 * access frame (only the latter is modeled). No clairvoyant skipping. */
export function playVideo(slots: Service[], units: Unit[], deadlineMs: number, chain = true) {
  if (!Number.isFinite(deadlineMs) || deadlineMs < 1 || deadlineMs > 5000)
    throw Error('网络时限应为 1 到 5000 ms。')
  if (!slots.length) throw Error('无可用的服务速率序列。')
  let expected = 0
  for (const slot of slots) {
    if (
      !Number.isFinite(slot.t) ||
      !Number.isFinite(slot.dt) ||
      slot.dt <= 0 ||
      Math.abs(slot.t - expected) > 1e-8 ||
      !Number.isFinite(slot.rate) ||
      slot.rate < 0
    )
      throw Error('服务曲线必须从零开始、连续，且速率有限非负。')
    expected = slot.t + slot.dt
  }
  const last = slots.at(-1)!,
    T = last.t + last.dt,
    budget = deadlineMs / 1000
  checkUnits(units, T)
  let t = 0,
    j = 0,
    missed = 0,
    ref = 0,
    lateKeys = 0,
    keys = 0,
    censored = 0,
    valid = false
  let readableSeconds = 0,
    unavailable = 0,
    offered = 0
  const delays: number[] = [],
    rows: Playback[] = [],
    gaps: Gap[] = []
  let active: Gap | null = null
  for (let i = 0; i < units.length; i++) {
    const u = units[i],
      end = u.t + budget
    offered += u.bytes
    const row: Playback = { ...u, state: 'censored', transmitted: 0, interval: 0 }
    rows.push(row)
    // Exclude the entire right-censored set, including lucky early completions.
    if (end > T + tol) {
      censored++
      continue
    }
    const interval = Math.max(0, Math.min(units[i + 1]?.t ?? T, T - budget) - u.t)
    row.interval = interval
    t = Math.max(t, u.t)
    let remaining = u.bytes
    // Available payload rate already accounts for switching, MAC and errors.
    while (remaining > 1e-6 && t < end - tol && j < slots.length) {
      const cell = slots[j],
        stop = cell.t + cell.dt
      if (stop <= t + 1e-12) {
        j++
        continue
      }
      const rate = cell.rate * 125000 // bytes / second
      const lim = Math.min(stop, end)
      if (rate > 0 && remaining <= (lim - t) * rate + 1e-6) {
        t = Math.min(lim, t + remaining / rate)
        remaining = 0
        break
      }
      remaining = Math.max(0, remaining - rate * (lim - t))
      t = lim
    }
    row.transmitted = u.bytes - remaining
    if (u.key) keys++
    if (remaining > 1e-6) {
      t = end
      valid = false
      missed++
      if (u.key) lateKeys++
      row.state = 'expired'
    } else {
      row.finish = t
      row.delay = Math.max(0, 1000 * (t - u.t))
      delays.push(row.delay)
      valid = !chain || u.key || valid
      if (valid) row.state = 'on_time'
      else {
        row.state = 'reference'
        ref++
      }
    }
    if (row.state === 'on_time') {
      readableSeconds += interval
      active = null
    } else {
      unavailable += interval
      if (!active) {
        active = { start: u.t, end: u.t, missed: 0, reference: 0, duration: 0 }
        gaps.push(active)
      }
      active.end = u.t + interval
      active.duration += interval
      if (row.state === 'reference') active.reference++
      else active.missed++
    }
  }
  const observed = units.length - censored,
    window = readableSeconds + unavailable
  if (!observed || window < tol)
    throw Error('观察时间不足，帧的截止点须在记录内才可纳入。请缩短网络时限或延长记录。')
  return {
    rows,
    gaps,
    summary: {
      total: units.length,
      observed,
      censored,
      keys,
      lateKeys,
      missed,
      ref,
      onTime: observed - missed,
      decodable: observed - missed - ref,
      linkMiss: missed / observed,
      chainLoss: ref / observed,
      readable: (observed - missed - ref) / observed,
      window,
      unavailable,
      unavailableFraction: unavailable / window,
      longest: gaps.reduce((a, g) => Math.max(a, g.duration), 0),
      p95Ms: delays.length ? quantile(delays, 0.95) : null,
      loadMbps: (offered * 8) / T / 1e6,
    },
  }
}
export function compareVideo(
  s: Scenario,
  r: Result,
  units: Unit[],
  deadlineMs: number,
  chain: boolean,
  rates?: RateSeries,
) {
  if (s.direction !== 'down') throw Error('逐帧评估需使用下行图传链路。')
  const get = (id: (typeof policies)[number]) => {
    const base = r[id].frames
    if (rates && base.length !== rates[id].length) throw Error('细分服务曲线长度与场景不一致。')
    const curve = rates ? base.map(({ t, dt }, j) => ({ t, dt, rate: rates[id][j] })) : base
    return playVideo(curve, units, deadlineMs, chain)
  }
  return { low: get('low'), high: get('high'), auto: get('auto') }
}
