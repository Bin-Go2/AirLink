import { mergeEvents, type Period, type EventName } from '../o4/records'
import { csv } from '../engine/data'
export type VideoEvent = { a: number; b: number; k: EventName; review: 'confirmed' | 'uncertain' }
const width = (q: Period[]) => q.reduce((s, x) => s + x.b - x.a, 0)
export function videoSummary(annotations: VideoEvent[], ms: number) {
  if (
    !(ms > 0 && ms <= 14400000 && Number.isFinite(ms)) ||
    annotations.some((x) => x.a < 0 || !(x.b > x.a && x.b <= ms + 0.01))
  )
    throw Error('请先设定录像时长并复核起止时间。')
  const excluded = mergeEvents(
    annotations.filter((x) => x.k === 'unknown' || x.review === 'uncertain'),
    0,
  )
  const known = ms - width(excluded)
  if (known <= 0.001) throw Error('本场没有可判定的画面时长。')
  const visible = (x: Period) => !excluded.some((v) => x.a >= v.a && x.a < v.b)
  const results = (['freeze', 'artifact', 'video_down', 'rc_lost', 'any_video'] as const).map((k) => {
    const spans = annotations.filter(
      (x) =>
        x.review === 'confirmed' && (k === 'any_video' ? x.k !== 'unknown' && x.k !== 'rc_lost' : x.k === k),
    )
    // Counts merge interruptions of <=500 ms, duration counts actual visible
    // affected time without filling those gaps or counting overlaps twice.
    const events = mergeEvents(spans, 500)
    const inside = events.filter((x) => x.a > 0 && visible(x)).length
    const affected = Math.max(0, width(mergeEvents([...excluded, ...spans], 0)) - width(excluded))
    return {
      kind: k,
      events: events.length,
      onsets: inside,
      affectedMs: affected,
      fraction: affected / known,
    }
  })
  return { known, excludedMs: ms - known, results }
}
export function videoCsv(annotations: VideoEvent[], ms: number, id: string, reviewed: boolean) {
  if (!reviewed) throw Error('请先在场次登记勾选已完整复核。未复核时仍可保存进度。')
  const r = videoSummary(annotations, ms)
  return csv([
    [
      'run_id',
      'duration_ms',
      'reviewable_ms',
      'masked_ms',
      'event',
      'merged_episodes',
      'observable_starts',
      'affected_ms',
      'affected_fraction',
      'starts_per_min_reviewable',
    ],
    ...r.results.map((s) => [
      id,
      ms,
      r.known,
      r.excludedMs,
      s.kind,
      s.events,
      s.onsets,
      s.affectedMs,
      s.fraction,
      (s.onsets * 60000) / r.known,
    ]),
  ])
}
