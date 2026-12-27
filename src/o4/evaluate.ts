/** Onset prediction. Score RF first. Label exclusions only affect evaluation,
 * never the RF features, alarm cadence or the blind scoring interface. */
import { Random, quantile } from '../engine/math'
import { csv } from '../engine/data'
import {
  type SignalRow,
  type Series,
  variants,
  names,
  backgroundNames,
  dimensions,
  startDecision,
  endDecision,
} from './features'
import {
  kinds,
  parts,
  tick,
  horizon,
  lag,
  lookback,
  type Part,
  type Kind,
  type Period,
  mergeEvents,
} from './records'
import { fitRisk, score, estimate, type Fitted } from './learn'

export type BenchOpts = { maxFph: number }
export const defaults: BenchOpts = { maxFph: 6 }
const checkOpts = (o: BenchOpts) => {
  if (!(o.maxFph >= 0.1 && o.maxFph <= 120 && Number.isFinite(o.maxFph)))
    throw Error('误报预算为每小时 0.1–120 次。')
}
type Truth = { y: number; idx: number }
type Decision = SignalRow & Truth
type BlockRun = {
  id: string
  fixedBand: 2.4 | 5.8 | null
  syncBound: number
  group: string
  items: Decision[]
  events: Period[]
  excluded: (Period & { reason: 'left_censored' | 'masked_onset' })[]
  opportunities: Set<number>
  eligible: number
  all: number
}
function target(events: Period[], missing: Period[], t: number): Truth {
  // A right-open review mask and an open-left prediction interval (t,t+H].
  function next(records: Period[]) {
    let a = 0,
      b = records.length
    while (a < b) {
      const m = (a + b) >>> 1
      if (records[m].b <= t) a = m + 1
      else b = m
    }
    return a
  }
  const x = missing[next(missing)]
  if (x && x.a <= t + horizon) return { y: -1, idx: -1 }
  const i = next(events),
    z = events[i]
  if (z && z.a <= t) return { y: -1, idx: -1 }
  return z && z.a <= t + horizon ? { y: 1, idx: i } : { y: 0, idx: -1 }
}
export function classify(s: Series, k: Kind): BlockRun {
  const f = s.flight
  // Keep a confirmed episode that started before an observable onset out
  // of event denominators, without creating any valid negatives inside it.
  const e: Period[] = [],
    excluded: BlockRun['excluded'] = []
  let maskIndex = 0
  for (const v of f.events[k]) {
    while (maskIndex < f.events.unknown.length && f.events.unknown[maskIndex].b <= v.a) maskIndex++
    if (v.a <= f.clock.offset) excluded.push({ ...v, reason: 'left_censored' })
    else if (f.events.unknown[maskIndex]?.a <= v.a) excluded.push({ ...v, reason: 'masked_onset' })
    else e.push(v)
  }
  const missing = excluded.length ? mergeEvents([...excluded, ...f.events.unknown], 0) : f.events.unknown
  let eligible = 0,
    all = 0
  const opportunities = new Set<number>()
  const items = s.features
    .filter((x) => x.decision <= endDecision(f))
    .map((r) => {
      const z = target(e, missing, r.decision)
      if (z.y === 1) opportunities.add(z.idx)
      return { ...r, ...z }
    })
  for (let t = startDecision(f); t <= endDecision(f); t += tick) {
    all++
    if (target(e, missing, t).y !== -1) eligible++
  }
  // Complete fixed-channel records identify the band even if a particular
  // event has no scorable features. Never assign an auto hop from a future tune.
  const only = s.audit.tunes.length === 1 ? Number(s.audit.tunes[0].split('/')[0]) : NaN
  const fixedBand = f.mode === 'fixed' && Number.isFinite(only) ? (only > 3000 ? 5.8 : 2.4) : null
  return {
    id: f.id,
    fixedBand,
    syncBound: f.clock.uncertainty,
    group: f.block,
    items,
    events: e,
    excluded,
    opportunities,
    eligible,
    all,
  }
}
function coverage(rs: BlockRun[]) {
  let n = 0,
    pos = 0,
    all = 0,
    eligible = 0,
    events = 0,
    visible = 0
  const groups = new Set<string>(),
    positive = new Set<string>()
  for (const r of rs) {
    all += r.all
    eligible += r.eligible
    events += r.events.length
    visible += r.opportunities.size
    for (const i of r.items)
      if (i.y !== -1) {
        n++
        pos += i.y
        groups.add(r.group)
        if (i.y) positive.add(r.group)
      }
  }
  return {
    runs: rs.length,
    groups: groups.size,
    eventGroups: positive.size,
    all,
    eligible,
    events,
    visible,
    n,
    pos,
    hours: (n * tick) / 3600000,
    coverage: eligible ? n / eligible : null,
  }
}
type Predicted = BlockRun & { p: number[] }
function probability(rs: BlockRun[], model: Fitted): Predicted[] {
  return rs.map((r) => ({ ...r, p: r.items.map((d) => estimate(model, d.x)) }))
}
const cuts = [
  0, 0.001, 0.002, 0.005, 0.01, 0.02, 0.03, 0.04, 0.05, 0.075, 0.1, 0.125, 0.15, 0.175, 0.2, 0.225, 0.25,
  0.275, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.925, 0.95, 0.975, 0.99,
  0.995, 0.999,
]
export const cooldown = 1000
/** Reference lead goal, used for descriptive evaluation only. A useful
 * alarm must remain in the prediction window for the full clock envelope. */
export const earlyLead = 250
function alarmIndices(x: SignalRow[], p: number[], threshold: number | null) {
  const selected = new Set<number>()
  if (threshold === null) return selected
  let last = -Infinity
  for (let j = 0; j < x.length; j++)
    if (x[j].decision >= last + cooldown && p[j] >= threshold) {
      selected.add(j)
      last = x[j].decision
    }
  return selected
}
type AlarmBlock = {
  group: string
  hit: number
  useful: number
  falseCount: number
  time: number
  visible: number
  all: number
}
function alarms(rs: Predicted[], thr: number, known: ReturnType<typeof coverage>) {
  let falseCount = 0,
    useful = 0,
    ignored = 0,
    n = 0,
    edgeHits = 0
  const leads: number[] = [],
    blocks: AlarmBlock[] = []
  for (const r of rs) {
    const matched = new Set<number>()
    const block: AlarmBlock = {
      group: r.group,
      visible: r.opportunities.size,
      all: r.events.length,
      hit: 0,
      useful: 0,
      falseCount: 0,
      time: 0,
    }
    const selected = alarmIndices(r.items, r.p, thr)
    for (let j = 0; j < r.items.length; j++) {
      const i = r.items[j]
      if (i.y !== -1) block.time += tick / 3600000
      if (!selected.has(j)) continue
      if (i.y === -1) {
        ignored++
        continue
      }
      n++
      if (i.y === 1 && !matched.has(i.idx)) {
        matched.add(i.idx)
        const dt = r.events[i.idx].a - i.decision
        if (Math.min(dt, horizon - dt) <= r.syncBound) edgeHits++
        if (dt - r.syncBound >= earlyLead && dt + r.syncBound <= horizon) {
          useful++
          block.useful++
        }
        leads.push(dt)
        block.hit++
      } else {
        falseCount++
        block.falseCount++
      }
    }
    blocks.push(block)
  }
  const hit = leads.length
  return {
    blocks,
    summary: {
      threshold: thr,
      hit,
      edgeHits,
      useful,
      usefulRecall: known.events ? useful / known.events : null,
      falseCount,
      ignored,
      alerts: n,
      zeroFalseUpper95: !falseCount && known.hours ? -Math.log(0.05) / known.hours : null,
      recall: known.visible ? hit / known.visible : null,
      overallRecall: known.events ? hit / known.events : null,
      precision: n ? hit / n : null,
      fph: known.hours ? falseCount / known.hours : null,
      medianLeadMs: hit ? quantile(leads, 0.5) : null,
      p10LeadMs: hit ? quantile(leads, 0.1) : null,
    },
  }
}
type Totals = ReturnType<typeof coverage>
function canFit(z: Totals) {
  return z.groups >= 2 && z.eventGroups >= 2 && z.visible >= 5 && z.pos < z.n
}
function choose(rs: Predicted[], z: Totals, o: BenchOpts) {
  if (!canFit(z) || z.hours * o.maxFph < 1) return null
  let best: ReturnType<typeof alarms>['summary'] | null = null
  for (const t of cuts) {
    const w = alarms(rs, t, z).summary
    if (!w.hit || w.fph === null || w.fph > o.maxFph + 1e-10) continue
    if (
      !best ||
      w.hit > best.hit ||
      (w.hit === best.hit &&
        (w.falseCount < best.falseCount || (w.falseCount === best.falseCount && t > best.threshold)))
    )
      best = w
  }
  return best
}
type Contribution = AlarmBlock & { n: number; brier: number }
function pairedIntervals(rs: Predicted[], baseline: Predicted[], alarm?: AlarmBlock[]) {
  const groups = new Map<string, Contribution>()
  for (const [n, r] of rs.entries()) {
    let b = groups.get(r.group)
    if (!b) {
      b = { group: r.group, hit: 0, useful: 0, falseCount: 0, time: 0, visible: 0, all: 0, n: 0, brier: 0 }
      groups.set(r.group, b)
    }
    const out = alarm?.[n]
    if (out) {
      b.hit += out.hit
      b.useful += out.useful
      b.falseCount += out.falseCount
      b.time += out.time
      b.visible += out.visible
      b.all += out.all
    }
    for (const [j, x] of r.items.entries())
      if (x.y !== -1) {
        b.n++
        b.brier += (r.p[j] - x.y) ** 2 - (baseline[n].p[j] - x.y) ** 2
      }
  }
  const arr = [...groups.values()].filter((b) => b.n)
  if (arr.length < 8) return null
  const rng = new Random(711233),
    delta: number[] = [],
    recall: number[] = [],
    rates: number[] = []
  for (let i = 0; i < 1000; i++) {
    let n = 0,
      d = 0,
      h = 0,
      vis = 0,
      fp = 0,
      time = 0
    for (let j = 0; j < arr.length; j++) {
      const x = arr[Math.floor(rng.next() * arr.length)]
      n += x.n
      d += x.brier
      h += x.hit
      vis += x.visible
      fp += x.falseCount
      time += x.time
    }
    delta.push(d / n)
    if (vis) recall.push(h / vis)
    if (time) rates.push(fp / time)
  }
  const interval = (z: number[]) =>
    z.length >= 950 && z.some((x) => Math.abs(x - z[0]) > 1e-12)
      ? [quantile(z, 0.025), quantile(z, 0.975)]
      : null
  // An RF dropout removes all decision windows in a block, but an
  // adjudicated video onset there is still an operational miss.
  const all = [...groups.values()].filter((b) => b.n || b.all)
  const overall: number[] = [],
    early: number[] = []
  if (alarm) {
    const select = new Random(413071)
    for (let draw = 0; draw < 1000; draw++) {
      let starts = 0,
        hit = 0,
        useful = 0
      for (let j = 0; j < all.length; j++) {
        const x = all[Math.floor(select.next() * all.length)]
        starts += x.all
        hit += x.hit
        useful += x.useful
      }
      if (starts > 0) {
        overall.push(hit / starts)
        early.push(useful / starts)
      }
    }
  }
  return {
    blocks: arr.length,
    allBlocks: alarm ? all.length : null,
    deltaBrier: interval(delta),
    recall: interval(recall),
    overallRecall: interval(overall),
    usefulRecall: interval(early),
    fph: interval(rates),
  }
}
export type Package = {
  format: 'AirLink-Risk-1'
  profile: string
  features: string[]
  trainedBands: number[]
  trainTunes: string[]
  maxFph: number
  targets: Partial<Record<Kind, { model: Fitted; threshold: number | null }>>
}
type FrozenTarget = {
  kind: Kind
  sizes: Record<Part, Totals>
  models: {
    variant: (typeof variants)[number]
    model: Fitted
    calibrationAlarms: ReturnType<typeof choose>
  }[]
}
export type FrozenRun = { id: string; block: string; site: string; date: string; split: Part }
export type Locked = { model: Package; results: FrozenTarget[]; runs: FrozenRun[] }
function comparison(
  active: Predicted[],
  reference: Predicted[],
  summary: ReturnType<typeof score>,
  baseline: ReturnType<typeof score>,
) {
  const paired = pairedIntervals(active, reference)
  return {
    deltaBrier: summary.brier === null || baseline.brier === null ? null : summary.brier - baseline.brier,
    deltaAP: summary.ap === null || baseline.ap === null ? null : summary.ap - baseline.ap,
    interval: paired?.deltaBrier ?? null,
  }
}
function bandDetails(
  active: Predicted[],
  signal: Predicted[],
  average: Predicted[],
  threshold: number | null,
) {
  return ([2.4, 5.8] as const).map((band) => {
    const subset = (r: Predicted[]) => r.filter((q) => q.fixedBand === band)
    const sub = subset(active),
      sizes = coverage(sub)
    const performance = (rs: Predicted[]) =>
      score(rs.flatMap((r) => r.items.flatMap((x, j) => (x.y === -1 ? [] : [{ p: r.p[j], y: x.y }]))))
    const summary = performance(sub)
    const mean = subset(average),
      signalOnly = subset(signal)
    const base = performance(mean)
    const trial = threshold !== null && sub.length ? alarms(sub, threshold, sizes) : null
    const intervals = pairedIntervals(sub, mean, trial?.blocks)
    return {
      band,
      sizes,
      summary,
      alarms: trial?.summary ?? null,
      intervals,
      meanVsSignal: comparison(mean, signalOnly, base, performance(signalOnly)),
      burstVsMean: {
        deltaBrier: summary.brier === null || base.brier === null ? null : summary.brier - base.brier,
        deltaAP: summary.ap === null || base.ap === null ? null : summary.ap - base.ap,
        interval: intervals?.deltaBrier ?? null,
      },
    }
  })
}
function evaluation(partition: Record<Part, BlockRun[]>, o: BenchOpts, locked?: FrozenTarget) {
  const sizes = {
    train: locked?.sizes.train ?? coverage(partition.train),
    cal: locked?.sizes.cal ?? coverage(partition.cal),
    test: coverage(partition.test),
  }
  const reasons: string[] = []
  if (!canFit(sizes.train)) reasons.push('训练集需要阴性窗口、至少两个有事件的独立组和五次可评分起点。')
  if (!canFit(sizes.cal) || sizes.cal.hours * o.maxFph < 1)
    reasons.push('选阈值集需要阴性、至少两个有事件的组、五次可评分起点和至少一个误报预算单位的观察时长。')
  if (!sizes.test.n || !sizes.test.visible || sizes.test.pos === sizes.test.n)
    reasons.push('测试集缺少可评估的阳性或阴性，无法同时验证检出和误报。')
  if (sizes.test.groups < 8 || sizes.test.visible < 30)
    reasons.push('测试集不足 8 个有效独立组或 30 次可评分起点，结果仅作探索。')
  if (sizes.test.coverage !== null && sizes.test.coverage < 0.9)
    reasons.push('可评分 RF 覆盖不足 90%，可能存在幸存者偏差。')
  if (!canFit(sizes.train)) return { sizes, reasons, models: [], saved: null, byBand: [], meanVsSignal: null }
  const training = partition.train.flatMap((r) => r.items.filter((i) => i.y !== -1))
  const models = locked
    ? locked.models.map((m) => m.model)
    : variants.map((variant) => fitRisk(training, variant))
  const avg = probability(partition.test, models[variants.indexOf('average')])
  const signal = probability(partition.test, models[variants.indexOf('signal')])
  const burst = probability(partition.test, models[variants.indexOf('burst')])
  const results = models.map((model) => {
    const variant = model.variant
    const cal = probability(partition.cal, model)
    const threshold = locked
      ? locked.models[variants.indexOf(variant)].calibrationAlarms
      : choose(cal, sizes.cal, o)
    const test =
      variant === 'average'
        ? avg
        : variant === 'signal'
          ? signal
          : variant === 'burst'
            ? burst
            : probability(partition.test, model)
    const predictions = test.flatMap((r) =>
      r.items.flatMap((i, j) => (i.y === -1 ? [] : [{ y: i.y, p: r.p[j], high: i.f > 3000 }])),
    )
    const trial = threshold ? alarms(test, threshold.threshold, sizes.test) : null
    const summary = score(predictions)
    const split = [false, true].map((high) => score(predictions.filter((v) => v.high === high)))
    const intervals = variant === 'burst' ? pairedIntervals(test, avg, trial?.blocks) : null
    return {
      variant,
      model,
      calibrationAlarms: threshold,
      alarms: trial?.summary ?? null,
      summary,
      split,
      intervals,
    }
  })
  const full = results.at(-1)!
  if (!full.calibrationAlarms && canFit(sizes.cal) && sizes.cal.hours * o.maxFph >= 1)
    reasons.push('没有能在选阈值集满足误报预算且命中事件的预警阈值。')
  if (full.alarms?.fph != null && full.alarms.fph > o.maxFph)
    reasons.push('测试集实际误报率超过预设预算。未根据测试集重新调参。')
  if (full.alarms?.edgeHits)
    reasons.push('有 ' + full.alarms.edgeHits + ' 次命中距离预测边界不超过对时误差，需复核时间戳。')
  if (full.alarms && full.alarms.hit === 0) reasons.push('冻结阈值在测试集没有命中，不支持有效预警。')
  const byBand = bandDetails(burst, signal, avg, full.calibrationAlarms?.threshold ?? null)
  const meanVsSignal = comparison(
    avg,
    signal,
    results[variants.indexOf('average')].summary,
    results[variants.indexOf('signal')].summary,
  )
  for (const item of byBand) {
    if (item.sizes.runs && (item.sizes.visible < 30 || item.sizes.groups < 8))
      reasons.push(item.band + ' GHz 固定频段单独分析不足 8 个有效组或 30 个可评分起点。')
    if (item.alarms?.fph != null && item.alarms.fph > o.maxFph)
      reasons.push(item.band + ' GHz 固定频段测试的每小时误报数高于预算。')
  }
  return {
    sizes,
    reasons,
    models: results,
    byBand,
    meanVsSignal,
    saved: { model: full.model, threshold: full.calibrationAlarms?.threshold ?? null },
  }
}

export function evaluate(ds: Series[], opts: BenchOpts = defaults, locked?: Locked) {
  if (locked) {
    confirmHoldout(ds, locked)
    if (opts.maxFph !== locked.model.maxFph) throw Error('冻结后不可改动误报预算。')
  }
  checkOpts(opts)
  if (!ds.length) throw Error('缺少场次。')
  const { profile, monitor, aircraft } = ds[0].flight
  const targets: Package['targets'] = {}
  const train = ds.filter((s) => s.flight.split === 'train')
  const trainedBands =
    locked?.model.trainedBands ??
    Array.from(new Set(train.flatMap((s) => s.features.map((r) => (r.f > 3000 ? 5.8 : 2.4))))).sort()
  const trainTunes =
    locked?.model.trainTunes ??
    Array.from(new Set(train.flatMap((s) => s.features.map((r) => r.f + '/' + r.w)))).sort()
  const test = ds.filter((s) => s.flight.split === 'test')
  const warnings: string[] = []
  if (ds[0].flight.mode === 'auto')
    warnings.push('自动调谐只按最后可见频点划分窗口指标。发生前后可能切频，不计算逐频段事件归因。')
  if (test.some((s) => !s.audit.tunes.length))
    warnings.push('有测试记录无有效调谐读数，事件只进入合计，无法分配至单一频段。')
  if (profile.split('|')[9] !== 'off')
    warnings.push('增强图传开启或状态未知。此批结果不能作为纯 O4 的性能估计。')
  if (monitor === 'synthetic')
    warnings.push('合成流程演示。所有事件及接收功率由程序生成，禁止引用为 DJI 性能。')
  if (monitor === 'background')
    warnings.push(
      '仅使用独立的 I+N、N 和调谐记录，未使用 S，不输出 SINR。信号基线只保留调谐特征。结果无法区分信号衰减与背景变化的因果作用。',
    )
  if (monitor === 'observer') warnings.push('旁路观测模型。探头与 RC 2 的空间、方向图和噪声均可能不同。')
  if (!test.length) warnings.push('未提供独立测试集，未检验泛化。')
  if (locked) warnings.push('已锁定训练和选阈值结果。本次只读独立测试集并核对盲评分。')
  if (test.some((s) => s.features.some((r) => !trainedBands.includes(r.f > 3000 ? 5.8 : 2.4))))
    warnings.push('测试出现未经训练的频段，属于外推。')
  if (test.some((s) => s.features.some((r) => !trainTunes.includes(r.f + '/' + r.w))))
    warnings.push('有测试调谐组合未在训练出现，请单独检查。')
  if (
    test.some((s) =>
      locked
        ? locked.runs.some((t) => t.site === s.flight.site)
        : ds.some((t) => t.flight.split !== 'test' && t.flight.site === s.flight.site),
    )
  )
    warnings.push('开发集与测试集共享站点，结果不能视为跨地点验证。')
  if (ds.some((d) => d.audit.largestStep > 5.001)) warnings.push('部分积分窗长于 5 ms，短突发可能被抹平。')
  const results = kinds.map((kind) => {
    const split = Object.fromEntries(
      parts.map((k) => [k, ds.filter((s) => s.flight.split === k).map((s) => classify(s, kind))]),
    ) as Record<Part, BlockRun[]>
    const r = evaluation(
      split,
      opts,
      locked?.results.find((t) => t.kind === kind),
    )
    if (kind === 'rc_lost')
      r.reasons.push('遥控失联单独标注。地面下行观测只能检验统计关联，不包含机载接收端的控制上行 SINR。')
    if (r.saved) targets[kind] = r.saved
    return {
      kind,
      sizes: r.sizes,
      reasons: r.reasons,
      models: r.models,
      byBand: r.byBand,
      meanVsSignal: r.meanVsSignal,
    }
  })
  const model: Package = locked?.model ?? {
    format: 'AirLink-Risk-1',
    profile,
    trainedBands,
    trainTunes,
    features: (monitor === 'background' ? backgroundNames : names).slice(),
    maxFph: opts.maxFph,
    targets,
  }
  return {
    version: 1,
    locked: !!locked,
    monitor,
    aircraft,
    substrate: { tick, lag, lookback, horizon, cooldown, earlyLead },
    maxFph: opts.maxFph,
    warnings,
    results,
    runs: ds.map((s) => ({
      id: s.flight.id,
      site: s.flight.site,
      date: s.flight.date,
      block: s.flight.block,
      split: s.flight.split,
      clock: s.flight.clock,
      reviewed: s.flight.reviewed,
      exposureMs: s.flight.duration,
      features: s.features.length,
      audit: s.audit,
      events: {
        freeze: s.flight.events.freeze.length,
        artifact: s.flight.events.artifact.length,
        video_down: s.flight.events.video_down.length,
        rc_lost: s.flight.events.rc_lost.length,
        masked: s.flight.events.unknown.length,
      },
    })),
    model,
  }
}
export type Report = ReturnType<typeof evaluate>
function validModel(y: Fitted, v: (typeof variants)[number]) {
  const n = dimensions[v]
  if (
    !y ||
    y.variant !== v ||
    ![y.mean, y.scale, y.coef].every(Array.isArray) ||
    y.mean.length !== n ||
    y.scale.length !== n ||
    y.coef.length !== n + 1 ||
    y.scale.some((x) => x <= 0) ||
    ![...y.mean, ...y.scale, ...y.coef].every(Number.isFinite)
  )
    throw Error('风险模型系数或尺度无效。')
}
export function confirmHoldout(ds: Series[], locked: Locked) {
  if (
    !locked ||
    !Array.isArray(locked.runs) ||
    !Array.isArray(locked.results) ||
    locked.results.length !== kinds.length ||
    !locked.runs.length ||
    locked.runs.some((r) => !r.date || !['train', 'cal'].includes(r.split))
  )
    throw Error('须使用仅含训练及选阈值场次的原始开发报告。')
  checkPackage(locked.model)
  checkOpts(locked.model)
  for (const kind of kinds) {
    const t = locked.results.find((t) => t.kind === kind)
    const full = locked.model.targets[kind]
    if (
      !t ||
      t.sizes?.test?.runs !== 0 ||
      t.models.length !== (full ? variants.length : 0) ||
      !!full !== canFit(t.sizes.train)
    )
      throw Error('未找到完整的开发集模型 ' + kind)
    for (const [i, m] of t.models.entries()) {
      if (m.variant !== variants[i]) throw Error('开发模型顺序不一致。')
      validModel(m.model, m.variant)
      const threshold = m.calibrationAlarms?.threshold
      if (m.calibrationAlarms !== null && (!Number.isFinite(threshold) || !cuts.includes(threshold!)))
        throw Error('选阈值记录不完整。')
    }
    const final = t.models.at(-1)
    if (
      full &&
      (JSON.stringify(full.model) !== JSON.stringify(final?.model) ||
        full.threshold !== (final?.calibrationAlarms?.threshold ?? null))
    )
      throw Error('部署模型和开发报告不一致。')
  }
  for (const s of ds) {
    const f = s.flight
    if (f.split !== 'test' || f.profile !== locked.model.profile)
      throw Error('盲测只接受采集口径相同的 test 场次。')
    if (
      locked.runs.some(
        (r) => r.id === f.id || r.block === f.block || (r.site === f.site && r.date === f.date),
      )
    )
      throw Error('测试场次与开发集有重复编号、重复组或相同站点日期。')
  }
}
function checkPackage(p: Package) {
  if (
    !p ||
    p.format !== 'AirLink-Risk-1' ||
    !Array.isArray(p.features) ||
    typeof p.profile !== 'string' ||
    p.features.join('|') !== (p.profile.split('|')[6] === 'background' ? backgroundNames : names).join('|') ||
    !p.targets ||
    !Array.isArray(p.trainTunes)
  )
    throw Error('不兼容的风险模型。')
  if (!kinds.some((k) => p.targets[k])) throw Error('没有通过最低训练条件的事件模型。')
  for (const k of kinds) {
    const m = p.targets[k]
    if (!m) continue
    const { model: y, threshold: t } = m
    validModel(y, 'burst')
    if (!(t === null || (Number.isFinite(t) && t >= 0 && t <= 1))) throw Error('风险模型阈值无效。')
  }
}
export function predictions(ds: Series[], p: Package) {
  checkPackage(p)
  const bg = p.profile.split('|')[6] === 'background'
  const rows: (string | number | null | undefined)[][] = [
    [
      'monitor',
      'run_id',
      'split',
      'decision_rf_ms',
      'last_rf_ms',
      'freq_mhz',
      'bw_mhz',
      'in_train_tune',
      ...(bg
        ? ['n_mean_dbm', 'd_mean_dbm', 'd_over_n_db', 'busy_fraction', 'best_busy', 'worst_busy']
        : ['s_mean_dbm', 'd_mean_dbm', 'sinr_db', 'poor_fraction', 'best_poor', 'worst_poor']),
      ...kinds.flatMap((k) => [k + '_p', k + '_alert']),
    ],
  ]
  for (const s of ds) {
    if (s.flight.profile !== p.profile) throw Error(s.flight.id + ' 与拟合机型或采集口径不一致。')
    const f = s.features
    const forecasts = kinds.map((k) => {
      const item = p.targets[k]
      if (!item) return null
      const ps = f.map((r) => estimate(item.model, r.x))
      const flags = alarmIndices(f, ps, item.threshold)
      return { ps, flags, enabled: item.threshold !== null }
    })
    for (let j = 0; j < f.length; j++) {
      const z = f[j],
        x = z.x
      rows.push([
        s.flight.monitor,
        s.flight.id,
        s.flight.split,
        z.decision,
        z.end,
        z.f,
        z.w,
        Number(p.trainTunes.includes(z.f + '/' + z.w)),
        bg ? x[7] : x[4],
        x[8],
        x[9],
        bg ? x[12] : x[14],
        x[18],
        x[19],
        ...forecasts.flatMap((a) =>
          a ? [a.ps[j], a.enabled ? Number(a.flags.has(j)) : null] : [null, null],
        ),
      ])
    }
  }
  return csv(rows)
}

/** Test-only ledger. Never affects features, the alarm cadence or the fitted model.
 * Each known onset is present, including those with no RF support. */
export function ledger(ds: Series[], p: Package) {
  const rows: (string | number | null | undefined)[][] = [
    [
      'monitor',
      'run_id',
      'block_id',
      'target',
      'record',
      'onset_rf_ms',
      'end_rf_ms',
      'decision_rf_ms',
      'lead_ms',
      'sync_bound_ms',
      'near_boundary',
      'last_freq_mhz',
      'model_score',
      'outcome',
    ],
  ]
  for (const s of ds) {
    if (s.flight.split !== 'test') continue
    for (const k of kinds) {
      const r = classify(s, k),
        a = p.targets[k]
      const prefix = [s.flight.monitor, r.id, r.group, k]
      const ps = a ? r.items.map((i) => estimate(a.model, i.x)) : []
      const hits = new Map<number, number>()
      for (const j of alarmIndices(r.items, ps, a?.threshold ?? null)) {
        const d = r.items[j]
        if (d.y === 1 && !hits.has(d.idx)) {
          hits.set(d.idx, j)
          continue
        }
        rows.push([
          ...prefix,
          'alert',
          null,
          null,
          d.decision,
          null,
          r.syncBound,
          null,
          d.f,
          ps[j],
          d.y === -1 ? 'ignored' : 'false_alarm',
        ])
      }
      for (const z of r.excluded)
        rows.push([...prefix, 'excluded', z.a, z.b, null, null, r.syncBound, null, null, null, z.reason])
      for (const [i, z] of r.events.entries()) {
        const j = hits.get(i),
          d = j === undefined ? null : r.items[j]
        const lead = d ? z.a - d.decision : null
        const status = !r.opportunities.has(i)
          ? 'unscorable'
          : !a
            ? 'no_model'
            : a.threshold === null
              ? 'no_threshold'
              : d
                ? 'hit'
                : 'miss'
        rows.push([
          ...prefix,
          'event',
          z.a,
          z.b,
          d?.decision,
          lead,
          r.syncBound,
          lead !== null ? Number(Math.min(lead, horizon - lead) <= r.syncBound) : null,
          d?.f,
          j === undefined ? null : ps[j],
          status,
        ])
      }
    }
  }
  return csv(rows)
}

/** Sufficient statistics for combining multiple independently reviewed batches.
 * Generate only after reveal. Never fit, tune thresholds or aggregate APs here.
 */
export function pooledTestRows(ds: Series[], locked: Locked) {
  confirmHoldout(ds, locked)
  return ds.flatMap((s) =>
    kinds.map((kind) => {
      const f = s.flight,
        r = classify(s, kind),
        stats = coverage([r])
      const q = locked.results.find((x) => x.kind === kind)!
      const sums: Partial<Record<(typeof variants)[number], number>> = {}
      for (const m of q.models) {
        let sum = 0
        for (const d of r.items) if (d.y !== -1) sum += (estimate(m.model, d.x) - d.y) ** 2
        sums[m.variant] = sum
      }
      const frozen = locked.model.targets[kind]
      const a =
        frozen && frozen.threshold !== null
          ? alarms(probability([r], frozen.model), frozen.threshold, stats).summary
          : null
      return {
        id: f.id,
        block: f.block,
        site: f.site,
        date: f.date,
        band: r.fixedBand,
        kind,
        decisions: stats.n,
        positives: stats.pos,
        eligible: stats.eligible,
        events: stats.events,
        visible: stats.visible,
        excluded: r.excluded.length,
        loss: sums,
        threshold: a?.threshold ?? null,
        hit: a?.hit ?? null,
        falseCount: a?.falseCount ?? null,
        useful: a?.useful ?? null,
        ignored: a?.ignored ?? null,
      }
    }),
  )
}
