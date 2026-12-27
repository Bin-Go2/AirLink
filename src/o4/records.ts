/** All timestamps here are elapsed milliseconds. Radio clock = a*video+b.
 * Only rows with explicit evidence of review supply negative labels. */
import { csv, parseCsv } from '../engine/data'
import { db, linear } from '../engine/math'

export const kinds = ['freeze', 'artifact', 'video_down', 'rc_lost'] as const
export type Kind = (typeof kinds)[number]
export const captions: Record<Kind, string> = {
  freeze: '卡顿',
  artifact: '花屏',
  video_down: '图传中断',
  rc_lost: '遥控失联',
}
export const parts = ['train', 'cal', 'test'] as const
export type Part = (typeof parts)[number]
export type Evidence = 'bench' | 'observer' | 'background' | 'synthetic'
export const columns = {
  runs: 'run_id,block_id,split,site_id,date,aircraft,air_fw,rc_fw,fly_version,region,profile_id,monitor,mode,fps,duration_ms,reviewed,s_error_db,d_error_db,n_error_db,sync_error_ms,enhanced_4g',
  sync: 'run_id,video_ms,rf_ms',
  events: 'run_id,start_video_ms,end_video_ms,event,review',
  rf: 'run_id,start_ms,end_ms,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm,noise_dbm,status',
}
export const tick = 100,
  lookback = 2000,
  lag = 100,
  horizon = 1000
export const MAX_DURATION = 86_400_000
export type TextFiles = { runs: string; sync: string; events: string }
export type Timing = {
  slope: number
  offset: number
  residual: number
  uncertainty: number
  first: number
  last: number
  n: number
}
export type Stamp = { v: number; r: number }
export type Period = { a: number; b: number }
export type EventName = Kind | 'unknown'
export interface Flight {
  id: string
  block: string
  split: Part
  site: string
  date: string
  aircraft: 'Air3' | 'Air3S'
  profile: string
  monitor: Evidence
  mode: 'fixed' | 'auto'
  fps: number
  duration: number
  reviewed: boolean
  su: number
  du: number
  nu: number
  tu: number
  sync: Stamp[]
  clock: Timing
  events: Record<EventName, Period[]>
}
export function rows(text: string, table: keyof typeof columns, allowEmpty = false) {
  const header = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/, 1)[0]
    .replaceAll('"', '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
  if (new Set(header).size !== header.length || columns[table].split(',').some((k) => !header.includes(k)))
    throw Error(table + '.csv 表头不匹配，需要 ' + columns[table])
  if (allowEmpty && !text.trim().includes('\n')) return []
  return parseCsv(text)
}
export function cleanKey(v: string, what: string): string {
  if (!v || v.length > 96 || !/^[a-zA-Z0-9_\u3400-\u9fff][\w. /:+\-\u3400-\u9fff]*$/u.test(v))
    throw Error(what + ' 缺失或含特殊字符。请使用匿名短标识。')
  return v
}
export function checkNumber(v: string, label: string, lo: number, hi: number) {
  const x = Number(v)
  if (!v?.trim() || !Number.isFinite(x) || x < lo || x > hi)
    throw Error(label + ' 须为 ' + lo + '–' + hi + ' 的数值。')
  return x
}
function choice<T extends string>(v: string, vs: readonly T[], label: string): T {
  if (!vs.includes(v as T)) throw Error(label + ' 仅接受 ' + vs.join(' / '))
  return v as T
}
export function clockFit(stamps: Stamp[], uncertainty: number): Timing {
  if (stamps.length < 3) throw Error('至少记录三个直视同步标记，覆盖开头、中间与末尾。')
  const n = stamps.length
  const x = stamps.reduce((s, t) => s + t.v, 0) / n,
    y = stamps.reduce((s, t) => s + t.r, 0) / n
  for (let j = 1; j < n; j++)
    if (stamps[j].v <= stamps[j - 1].v || stamps[j].r <= stamps[j - 1].r)
      throw Error('同步标记须在两个时钟中均严格递增。')
  const slope =
    stamps.reduce((s, p) => s + (p.v - x) * (p.r - y), 0) / stamps.reduce((s, p) => s + (p.v - x) ** 2, 0)
  const offset = y - slope * x
  const residual = stamps.reduce((m, t) => Math.max(m, Math.abs(t.v * slope + offset - t.r)), 0)
  if (!(Math.abs(slope - 1) <= 0.002)) throw Error('同步漂移超过 ±2000 ppm，请检查单位、掉帧和标记顺序。')
  if (!(residual + uncertainty <= 50 + 1e-9))
    throw Error('时钟拟合最大残差加计时误差超过 50 ms，请重新对齐。')
  return {
    n,
    slope,
    offset,
    residual,
    uncertainty: uncertainty + residual,
    first: stamps[0].v * slope + offset,
    last: stamps[n - 1].v * slope + offset,
  }
}
export const toRf = (c: Timing, videoMs: number) => videoMs * c.slope + c.offset
export function mergeEvents(input: Period[], joinMs: number) {
  const out: Period[] = []
  for (const z of [...input].sort((a, b) => a.a - b.a)) {
    const last = out.at(-1)
    if (last && z.a <= last.b + joinMs) last.b = Math.max(last.b, z.b)
    else out.push({ ...z })
  }
  return out
}
export function flightList(files: TextFiles, prediction = false) {
  const flights = new Map<string, Flight>(),
    blocks = new Map<string, string>(),
    dates = new Map<string, string>()
  let profile = '',
    sum = 0
  for (const row of rows(files.runs, 'runs')) {
    const id = cleanKey(row.run_id, 'run_id'),
      block = cleanKey(row.block_id, 'block_id'),
      site = cleanKey(row.site_id, 'site_id')
    if (flights.has(id)) throw Error(id + ' 重复的 run_id。')
    const split = choice(row.split, parts, id + ' split')
    const date = row.date
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw Error(id + ' 日期须为有效的 YYYY-MM-DD。')
    if (
      (blocks.has(block) && blocks.get(block) !== split) ||
      (dates.has(date + '|' + site) && dates.get(date + '|' + site) !== block)
    )
      throw Error('场次分组泄漏。相同站点同一天用同一个 block_id，各组只能出现在一个集合。')
    blocks.set(block, split)
    dates.set(date + '|' + site, block)
    choice(row.enhanced_4g, ['on', 'off', 'unknown'], '增强图传状态')
    const campaign = [
      'aircraft',
      'air_fw',
      'rc_fw',
      'fly_version',
      'region',
      'profile_id',
      'monitor',
      'mode',
      'fps',
      'enhanced_4g',
    ]
      .map((k) => cleanKey(row[k], k))
      .join('|')
    if (profile && campaign !== profile)
      throw Error('请把不同机型、固件、地区、图传设置或测量口径分开评估。冲突场次 ' + id)
    profile = campaign
    const f: Flight = {
      id,
      block,
      site,
      split,
      date,
      aircraft: choice(row.aircraft, ['Air3', 'Air3S'] as const, 'aircraft'),
      profile,
      monitor: choice(row.monitor, ['bench', 'observer', 'background', 'synthetic'] as const, 'monitor'),
      mode: choice(row.mode, ['fixed', 'auto'] as const, 'mode'),
      fps: +choice(row.fps, ['30', '60'], 'fps'),
      duration: checkNumber(row.duration_ms, id + ' 视频时长', 4000, 14400000),
      reviewed: choice(row.reviewed, ['0', '1'], 'reviewed') === '1',
      su: row.monitor === 'background' ? 0 : checkNumber(row.s_error_db, 'S 误差上界', 0, 20),
      du: checkNumber(row.d_error_db, 'I+N 误差上界', 0, 20),
      nu: checkNumber(row.n_error_db, 'N 误差上界', 0, 20),
      tu: checkNumber(row.sync_error_ms, '标记计时误差', 0, 50),
      sync: [],
      clock: undefined as unknown as Timing,
      events: { freeze: [], artifact: [], video_down: [], unknown: [], rc_lost: [] },
    }
    if (!prediction && !f.reviewed) throw Error(id + ' 尚未复核完整录像，无法将无标注时段当作阴性。')
    if (f.monitor === 'background' && row.s_error_db) throw Error(id + ' 仅背景模式请将 s_error_db 留空。')
    if (
      f.monitor !== 'synthetic' &&
      (f.tu === 0 || (f.monitor !== 'background' && f.su === 0) || f.du === 0 || f.nu === 0)
    )
      throw Error(id + ' 实测请给出有依据的非零误差上界。')
    sum += f.duration
    if (sum > MAX_DURATION || flights.size >= 2000)
      throw Error('单次批次限 24 小时或 2000 个场次，请分批评分。')
    flights.set(id, f)
  }
  const find = (id: string) => {
    const f = flights.get(id)
    if (!f) throw Error('未登记场次 ' + id)
    return f
  }
  for (const row of rows(files.sync, 'sync')) {
    const f = find(row.run_id)
    f.sync.push({
      v: checkNumber(row.video_ms, 'video_ms', 0, f.duration),
      r: checkNumber(row.rf_ms, 'rf_ms', -MAX_DURATION, MAX_DURATION),
    })
  }
  for (const f of flights.values()) {
    try {
      f.clock = clockFit(f.sync, f.tu)
    } catch (e) {
      throw Error(f.id + ' · ' + (e as Error).message)
    }
    if (f.sync.at(-1)!.v - f.sync[0].v < 0.8 * f.duration)
      throw Error(f.id + ' 同步标记须覆盖至少 80% 片长。')
  }
  if (!prediction)
    for (const row of rows(files.events, 'events', true)) {
      const f = find(row.run_id)
      const s = checkNumber(row.start_video_ms, f.id + ' 事件起点', 0, f.duration),
        e = checkNumber(row.end_video_ms, f.id + ' 事件终点', 0, f.duration)
      if (!(e > s)) throw Error(f.id + ' 事件时长应大于零。')
      const kind = choice(row.event, [...kinds, 'unknown'] as const, 'event')
      const review = choice(row.review, ['confirmed', 'uncertain'], 'review')
      if (review === 'confirmed' && kind === 'freeze' && e - s < 250 - 1e-6)
        throw Error(f.id + ' 已确认卡顿须持续至少 250 ms。')
      f.events[review === 'confirmed' ? kind : 'unknown'].push({ a: toRf(f.clock, s), b: toRf(f.clock, e) })
    }
  for (const f of flights.values())
    for (const k of [...kinds, 'unknown'] as const) {
      f.events[k] = mergeEvents(f.events[k], k === 'unknown' ? 0 : 500)
    }
  return flights
}

/** The probe is not a DJI input. Convert only with a characterized
 * path transfer, a measured instrument noise floor and a receiver NF prior. */
export function referBackground(
  observed: number,
  instrumentFloor: number,
  transfer: number,
  receiverFloor: number,
) {
  const i = Math.max(0, linear(observed) - linear(instrumentFloor)) * linear(transfer)
  return db(i + linear(receiverFloor))
}
/** A measured D below N can still be compatible within stated bounds.
 * On that face choose D=N with the smallest maximum normalized adjustment
 * in dB. Keep the original intervals for all pessimistic/optimistic limits. */
export function nominalD(d: number, n: number, du: number, nu: number) {
  if (d >= n) return d
  if (d + du < n - nu - 1e-8) throw Error('I+N 上界低于 N 下界，请检查仪器或参考面。')
  return du + nu > 0 ? d + ((n - d) * du) / (du + nu) : n
}
export function intervalBounds(s: number, d: number, n: number, su: number, du: number, nu: number) {
  if (![s, d, n, su, du, nu].every(Number.isFinite) || [su, du, nu].some((x) => x < 0))
    throw Error('接收平面功率和误差范围无效。')
  const floor = n - nu,
    ceil = n + nu
  if (d + du < floor - 1e-8) throw Error('I+N 上界低于 N 下界，请检查仪器或参考平面。')
  const dip = linear(d - du),
    tip = linear(d + du)
  const iLo = Math.max(0, dip - linear(ceil)),
    iHi = Math.max(0, tip - linear(floor))
  return {
    i: d > n ? db(linear(d) - linear(n)) : null,
    lower: iLo > 0 ? db(iLo) : null,
    upper: iHi > 0 ? db(iHi) : null,
    sinr: s - nominalD(d, n, du, nu),
    worst: s - su - (d + du),
    best: s + su - Math.max(d - du, floor),
  }
}
export const emptyFile = (name: keyof typeof columns) => csv([columns[name].split(',')])
