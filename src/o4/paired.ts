/** Low-cost video-only pilot analysis. Never reads received powers or
 * attributes an observed visual fault to the RF environment. */
import { csv, parseCsv } from '../engine/data'
import { Random, quantile } from '../engine/math'
import { cleanKey, kinds } from './records'
import { type VideoEvent, videoSummary } from '../field/summary'
import { type NativeReview, type NoticeAudit, compareNotice, combineNotice } from './notice'
type Review = {
  weak_video?: NativeReview
  format: string
  info: Record<string, string>
  events: VideoEvent[]
  media_identity?: string
  reviewed: boolean
}
type RecordRow = Record<string, string>
const keys = [...kinds, 'any_video'] as const
type Result = ReturnType<typeof videoSummary>
type Arm = {
  prompt?: NoticeAudit | null
  plan: RecordRow
  issue: string
  actual: string
  result: Result | null
  duration: number
  pairOK: boolean
  weakIdentity: boolean
}
type Pair = { block: string; layout: string; a: Arm; b: Arm }
const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
const safeRate = (x: number, n: number) => (n ? x / n : null)

function metadata(r: Review, p: RecordRow) {
  const f = r.info
  for (const k of [
    'run_id',
    'block_id',
    'split',
    'site_id',
    'date',
    'aircraft',
    'air_fw',
    'rc_fw',
    'fly_version',
    'region',
    'profile_id',
    'mode',
    'fps',
    'enhanced_4g',
  ]) {
    if (typeof f[k] !== 'string') throw Error('场次信息不完整。')
    cleanKey(f[k], k)
    if (k in p && f[k] !== p[k]) throw Error(f.run_id + ' 的 ' + k + ' 与排程不一致。')
  }
  const ms = Number(f.duration_ms)
  if (!(ms >= 4000 && ms <= 14400000) || Math.abs(ms - Number(p.actual_duration_ms)) > 1)
    throw Error(f.run_id + ' 录像时长与排程不一致，单位应为 ms。')
  if (
    (f.aircraft !== 'Air3' && f.aircraft !== 'Air3S') ||
    !['30', '60'].includes(f.fps) ||
    !['on', 'off', 'unknown'].includes(f.enhanced_4g) ||
    !['fixed', 'auto'].includes(f.mode)
  )
    throw Error('机型或图传配置错误。')
  if (
    !/^\d{4}-\d\d-\d\d$/.test(f.date) ||
    !Number.isFinite(Date.parse(f.date)) ||
    new Date(f.date).toISOString().slice(0, 10) !== f.date
  )
    throw Error('采集日期应为 YYYY-MM-DD。')
  for (const a of r.events) {
    if (
      ![a.a, a.b].every(Number.isFinite) ||
      a.a < 0 ||
      a.b <= a.a ||
      a.b > ms + 0.01 ||
      !['unknown', ...kinds].includes(a.k) ||
      !['confirmed', 'uncertain'].includes(a.review) ||
      (a.k === 'freeze' && a.review === 'confirmed' && a.b - a.a < 250 - 1e-6)
    )
      throw Error(f.run_id + ' 有无效的视频标注。')
  }
  return ['aircraft', 'air_fw', 'rc_fw', 'fly_version', 'region', 'profile_id', 'mode', 'fps', 'enhanced_4g']
    .map((k) => f[k])
    .join('|')
}

function observed(p: RecordRow) {
  if (p.mode === 'auto') return 'auto'
  if (!p.verified_by?.trim()) return 'unknown'
  const c = +p.actual_center_mhz,
    w = +p.actual_width_mhz
  if (p.actual_width_mhz && !(w > 0 && w <= 80)) throw Error('带宽无效 ' + p.run_id)
  let v = p.actual_ghz || ''
  if (v && !['2.4', '5.8', 'unknown'].includes(v)) throw Error('实际频段应为 2.4 或 5.8，未知时留空。')
  if (p.actual_center_mhz) {
    const lo = c - (w || 0) / 2,
      hi = c + (w || 0) / 2
    const u = lo >= 2400 && hi <= 2483.5 ? '2.4' : lo >= 5725 && hi <= 5850 ? '5.8' : ''
    if (!u || (v && v !== u)) throw Error('实测频率有冲突 ' + p.run_id)
    v = u
  }
  return v || 'unknown'
}

function studyPairs(items: Arm[]) {
  const groups = new Map<string, Arm[]>()
  for (const arm of items) {
    const k = arm.plan.block_id + '|' + arm.plan.paired_layout
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(arm)
  }
  const complete: Pair[] = []
  for (const values of groups.values()) {
    if (values.length !== 2 || !values.every((r) => r.pairOK)) continue
    const a = values.find((u) => u.actual === '2.4'),
      b = values.find((u) => u.actual === '5.8')
    if (a && b) complete.push({ block: a.plan.block_id, layout: a.plan.paired_layout, a, b })
  }
  return complete
}
function compare(pairs: Pair[], id: number) {
  const groups = new Map<string, number[][]>()
  for (const p of pairs) {
    const a = p.a.result!,
      b = p.b.result!,
      l = a.results[id],
      h = b.results[id]
    const z = [(h.fraction - l.fraction) * 100, (h.onsets / b.known - l.onsets / a.known) * 60000]
    if (!groups.has(p.block)) groups.set(p.block, [])
    groups.get(p.block)!.push(z)
  }
  // Each site-day gets equal weight, with matched layouts averaged inside.
  const means = Array.from(groups.values(), (a) => [0, 1].map((i) => avg(a.map((x) => x[i]))))
  const differences = [0, 1].map((i) => {
    const value = means.map((x) => x[i])
    let ci: number[] | null = null
    if (value.length >= 8) {
      const source = new Random(7718)
      const samples = Array.from({ length: 2000 }, () =>
        avg(value.map(() => value[Math.floor(source.next() * value.length)])),
      )
      if (samples.some((x) => Math.abs(x - samples[0]) > 1e-10))
        ci = [quantile(samples, 0.025), quantile(samples, 0.975)]
    }
    return { difference: value.length ? avg(value) : null, ci }
  })
  return {
    kind: keys[id],
    pairs: pairs.length,
    blocks: groups.size,
    affectedPp: differences[0],
    perMinute: differences[1],
  }
}
function aggregate(items: Arm[], id: number) {
  let obs = 0,
    duration = 0,
    starts = 0,
    affected = 0
  for (const x of items) {
    if (!x.result) continue
    obs += x.result.known
    duration += x.duration
    const r = x.result.results[id]
    starts += r.onsets
    affected += r.affectedMs
  }
  return {
    kind: keys[id],
    ms: duration,
    reviewableMs: obs,
    coverage: safeRate(obs, duration),
    starts,
    affectedMs: affected,
    affectedFraction: safeRate(affected, obs),
    perMin: safeRate(starts * 60000, obs),
    zeroUpperPerHour: obs && !starts ? (-Math.log(0.05) * 3600000) / obs : null,
  }
}
export function study(text: string, files: string[]) {
  const plan = parseCsv(text)
  if (
    ![
      'run_id',
      'block_id',
      'aircraft',
      'rc',
      'split',
      'mode',
      'paired_layout',
      'planned_ghz',
      'planned_seconds',
      'actual_ghz',
      'verified_by',
      'actual_duration_ms',
      'qc_status',
    ].every((k) => k in plan[0])
  )
    throw Error('请选用采集工具包的 schedule.csv。')
  const roster = new Set<string>(),
    lookup = new Map<string, Review>(),
    identity = new Set<string>()
  const blocks = new Map<string, string>(),
    days = new Map<string, string>()
  let profile = ''
  const splits = new Set(plan.map((p) => p.split))
  if (splits.has('pilot') && splits.size > 1) throw Error('试采与正式数据须分别报告。')
  for (const t of files) {
    const r = JSON.parse(t) as Review
    if (!r || r.format !== 'AirLink-Review-1' || !r.info || !Array.isArray(r.events))
      throw Error('请选择采集工具保存的复核进度 JSON。')
    const id = cleanKey(r.info.run_id, 'run_id')
    if (lookup.has(id)) throw Error(id + ' 重复提交，请仅保留仲裁后的版本。')
    if (r.media_identity && /^\d+-[a-f0-9]{64}$/.test(r.media_identity)) {
      if (identity.has(r.media_identity)) throw Error('同一录像指纹重复出现。每场请使用独立原片。')
      identity.add(r.media_identity)
    }
    lookup.set(id, r)
  }
  const arms = plan.map((p): Arm => {
    const id = cleanKey(p.run_id, 'run_id')
    if (roster.has(id)) throw Error(id + ' 排程场次重复。')
    roster.add(id)
    if (p.rc !== 'RC2' || !['pilot', 'train', 'cal', 'test'].includes(p.split) || !(+p.planned_seconds > 0))
      throw Error('无效的排程。')
    const r = lookup.get(id)
    const skip = (reason: string): Arm => ({
      plan: p,
      issue: reason,
      actual: 'unknown',
      result: null,
      duration: 0,
      pairOK: false,
      weakIdentity: false,
    })
    if (!r) return skip('no_review_file')
    if (r.reviewed !== true) return skip('incomplete_review')
    if (!['ok', 'partial', 'reject', 'skipped'].includes(p.qc_status))
      throw Error(id + ' 请填写 qc_status 为 ok / partial / reject / skipped。')
    if (['reject', 'skipped'].includes(p.qc_status)) return skip(p.qc_status)
    const cfg = metadata(r, p)
    if (profile && profile !== cfg) throw Error('请分开汇总不同机型、固件、区域或方案。')
    profile = cfg
    const day = p.site_id + '|' + p.date
    if (
      (days.has(day) && days.get(day) !== p.block_id) ||
      (blocks.has(p.block_id) && blocks.get(p.block_id) !== day + '|' + p.split)
    )
      throw Error('同站同日只用一个场次组，每个组只在一日一站和一个分区。')
    days.set(day, p.block_id)
    blocks.set(p.block_id, day + '|' + p.split)
    const duration = +r.info.duration_ms
    const result = videoSummary(r.events, duration)
    const actual = observed(p)
    const issue =
      actual === 'auto'
        ? 'auto'
        : actual === 'unknown'
          ? 'no_verified_band'
          : actual !== p.planned_ghz
            ? 'unexpected_band'
            : p.qc_status !== 'ok' ||
                duration < 0.9 * +p.planned_seconds * 1000 ||
                result.known < 0.9 * duration
              ? 'short_or_partial'
              : ''
    return {
      plan: p,
      issue,
      actual,
      result,
      duration,
      pairOK: !issue,
      prompt: compareNotice(r.weak_video, r.events, duration),
      weakIdentity: !r.media_identity || !/^\d+-[a-f0-9]{64}$/.test(r.media_identity),
    }
  })
  for (const id of lookup.keys()) if (!roster.has(id)) throw Error('排程中没有 ' + id)
  const strata = Array.from(splits).map((split) => {
    const part = arms.filter((a) => a.plan.split === split)
    const pairs = studyPairs(part)
    const counts = ['2.4', '5.8', 'auto', 'unknown']
      .map((band) => {
        const items = part.filter((a) => a.actual === band && a.result)
        return {
          band,
          n: items.length,
          warnings: combineNotice(items.flatMap((x) => (x.prompt ? [x.prompt] : []))),
          results: keys.map((_, id) => aggregate(items, id)),
        }
      })
      .filter((z) => z.n)
    return {
      split,
      planned: part.length,
      reviewed: part.filter((a) => a.result).length,
      counts,
      matched: pairs.map((p) => [p.a.plan.run_id, p.b.plan.run_id]),
      comparisons: keys.map((_, id) => compare(pairs, id)),
    }
  })
  const inPairs = new Set(strata.flatMap((s) => s.matched.flat()))
  const audit = arms.map((x) => ({
    id: x.plan.run_id,
    block: x.plan.block_id,
    split: x.plan.split,
    layout: x.plan.paired_layout,
    planned: x.plan.planned_ghz,
    actual: x.actual,
    issue: x.issue || (inPairs.has(x.plan.run_id) ? 'paired' : 'no_pair'),
    fingerprintMissing: x.weakIdentity,
    quality: x.plan.qc_status || 'pending',
    result: x.result,
    warnings: x.prompt ?? null,
  }))
  return {
    profile,
    scheduled: plan.length,
    usable: arms.filter((a) => a.result).length,
    withFingerprint: arms.filter((a) => a.result && !a.weakIdentity).length,
    purpose:
      'Descriptive video observation only. No RF attribution. Pair differences are 5.8 minus 2.4, with equal site-day weight.',
    strata,
    audit,
  }
}
export type PilotReport = ReturnType<typeof study>
export function studyCSV(r: PilotReport) {
  return csv([
    [
      'run_id',
      'block_id',
      'split',
      'paired_layout',
      'planned_GHz',
      'actual_GHz',
      'status',
      'qc',
      'reviewable_ms',
      'masked_ms',
      'kind',
      'starts',
      'affected_ms',
      'affected_fraction',
    ],
    ...r.audit.flatMap((x) => {
      const p = [
        x.id,
        x.block,
        x.split,
        x.layout,
        x.planned,
        x.actual,
        x.issue,
        x.quality,
        x.result?.known,
        x.result?.excludedMs,
      ]
      if (!x.result) return [[...p, '', '', '', '']]
      return x.result.results.map((y) => [...p, y.kind, y.onsets, y.affectedMs, y.fraction])
    }),
  ])
}

export function noticeCSV(r: PilotReport) {
  return csv([
    [
      'run_id',
      'split',
      'band',
      'target',
      'visible_onsets',
      'eligible_ms',
      'native_warning_ms',
      'outcome',
      'lead_ms',
    ],
    ...r.audit.flatMap((a) =>
      (a.warnings ?? []).flatMap((x) => {
        const base = [a.id, a.split, a.actual, x.kind, x.events, x.exposureMs]
        return x.rows.length
          ? x.rows.map((w) => [...base, w.videoMs, w.outcome, w.leadMs])
          : [[...base, '', 'no_warning', '']]
      }),
    ),
  ])
}
