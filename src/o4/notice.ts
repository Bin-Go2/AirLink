/** Non-RF comparator. Native weak-video message onsets read from the display.
 * There is no conversion of icons to power, no use of future labels to emit
 * a warning, and no optimisation of thresholds on test sessions. */
import { mergeEvents, kinds, type Kind } from './records'
import type { VideoEvent } from '../field/summary'
import { quantile } from '../engine/math'
export type NativeReview = { reviewed: boolean; times_ms: number[] }
export type Endpoint = Kind | 'any_video'
export type Outcome = 'hit' | 'false' | 'left_censored' | 'cooldown' | 'masked' | 'ongoing' | 'end'
export function validateNotice(v: NativeReview | undefined, ms: number) {
  if (v === undefined) return
  if (
    !v ||
    typeof v.reviewed !== 'boolean' ||
    !Array.isArray(v.times_ms) ||
    v.times_ms.length > 10000 ||
    v.times_ms.some((t, i) => !Number.isFinite(t) || t < 0 || t >= ms || (i > 0 && t <= v.times_ms[i - 1]))
  )
    throw Error('弱图传提示的起点须为片长内严格递增的真实视频毫秒。')
}
const endpoints: Endpoint[] = [...kinds, 'any_video']
export function compareNotice(n: NativeReview | undefined, events: VideoEvent[], ms: number) {
  validateNotice(n, ms)
  if (!n?.reviewed) return null
  const unknown = mergeEvents(
    events.filter((r) => r.review === 'uncertain' || r.k === 'unknown'),
    0,
  )
  return endpoints.map((kind) => {
    const spans = mergeEvents(
      events.filter(
        (r) =>
          r.review === 'confirmed' &&
          (kind === 'any_video' ? kinds.slice(0, 3).some((k) => k === r.k) : kind === r.k),
      ),
      500,
    )
    const known = spans.filter((z) => z.a > 0 && !unknown.some((x) => x.a <= z.a && x.b > z.a))
    const blocked = mergeEvents([...spans, ...unknown.map((r) => ({ a: r.a - 1000, b: r.b }))], 0)
    const exposureMs = Math.max(
      0,
      ms - 1000 - blocked.reduce((s, r) => s + Math.max(0, Math.min(r.b, ms - 1000) - Math.max(r.a, 0)), 0),
    )
    let previous = -Infinity
    const hits = new Set<number>()
    const rows = n.times_ms.map((t) => {
      let outcome: Outcome
      let dt: number | null = null
      if (!t) outcome = 'left_censored'
      else if (t < previous + 1000) outcome = 'cooldown'
      else {
        previous = t
        if (t + 1000 > ms) outcome = 'end'
        else if (unknown.some((r) => r.b > t && r.a <= t + 1000)) outcome = 'masked'
        else if (spans.some((r) => r.a <= t && t < r.b)) outcome = 'ongoing'
        else {
          const next = known.find((r) => r.a > t && r.a <= t + 1000)
          if (next && !hits.has(next.a)) {
            dt = next.a - t
            hits.add(next.a)
            outcome = 'hit'
          } else outcome = 'false'
        }
      }
      return { videoMs: t, outcome, leadMs: dt }
    })
    return { kind, events: known.length, exposureMs, rows }
  })
}
export type NoticeAudit = NonNullable<ReturnType<typeof compareNotice>>
export function combineNotice(items: NoticeAudit[]) {
  if (!items.length) return []
  return endpoints.map((kind, i) => {
    const runs = items.map((r) => r[i])
    const exposureMs = runs.reduce((s, r) => s + r.exposureMs, 0)
    const events = runs.reduce((s, r) => s + r.events, 0)
    const points = runs.flatMap((r) => r.rows)
    const leads = points.flatMap((x) => (x.leadMs === null ? [] : [x.leadMs]))
    const hit = leads.length,
      fp = points.filter((r) => r.outcome === 'false').length
    return {
      kind,
      runs: runs.length,
      exposureMs,
      events,
      hit,
      falseCount: fp,
      ignored: points.length - hit - fp,
      observedWarnings: points.length,
      recallAll: events ? hit / events : null,
      recallAt250: events ? leads.filter((x) => x >= 250).length / events : null,
      precision: hit + fp ? hit / (hit + fp) : null,
      medianLeadMs: hit ? quantile(leads, 0.5) : null,
      fph: exposureMs ? (fp * 3600000) / exposureMs : null,
      zeroUpperFph: exposureMs && !fp ? (-Math.log(0.05) * 3600000) / exposureMs : null,
    }
  })
}
