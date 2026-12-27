import test from 'node:test'
import assert from 'node:assert/strict'
import { csv, parseCsv } from '../src/engine/data'
import { db, linear } from '../src/engine/math'
import { preset } from '../src/engine/presets'
import { validate } from '../src/engine/validate'
import {
  columns,
  clockFit,
  flightList,
  intervalBounds,
  referBackground,
  emptyFile,
  mergeEvents,
  type TextFiles,
  type Part,
} from '../src/o4/records'
import { collect, names, dimensions, variants, type Series } from '../src/o4/features'
import { fitRisk, score, estimate } from '../src/o4/learn'
import { classify, evaluate, predictions, ledger, confirmHoldout } from '../src/o4/evaluate'
import { metricsCSV, bandMetricsCSV } from '../src/o4/artifacts'
import { centers, config, type Product } from '../src/o4/lab'
import reference from '../src/o4.json'

const noEvents = emptyFile('events')
const meta = (
  id = 'A',
  block = 'B1',
  part: Part = 'test',
  date = '2025-03-01',
  product = 'Air3S',
  mode = 'fixed',
) => [
  id,
  block,
  part,
  'site',
  date,
  product,
  'v1',
  'v2',
  'v3',
  'SRRC',
  'panel_A',
  'observer',
  mode,
  30,
  7000,
  1,
  1.2,
  1,
  0.5,
  4,
  'off',
]
const file = (entries: (number | string)[][] = [meta()], events = noEvents): TextFiles => ({
  runs: csv([columns.runs.split(','), ...entries]),
  sync: csv([columns.sync.split(','), ...entries.flatMap((r) => [0, 3500, 7000].map((t) => [r[0], t, t]))]),
  events,
})
const readings = (fn?: (t: number) => string | undefined) =>
  [
    columns.rf,
    ...Array.from(
      { length: 350 },
      (_, i) => fn?.(i * 20) ?? 'A,' + i * 20 + ',' + (i * 20 + 20) + ',2437.5,20,-71,-90,-95,ok',
    ),
  ].join('\n')
const near = (x: number, y: number, tol = 1e-8) => assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y)
test('O4 lab presets are tied to the actual tested channels and downlink power sources', () => {
  assert.equal(reference.rows, 414)
  assert.equal(reference.antennaRows, 130)
  near(reference.check.find((x) => x.band === null && x.bw === 20)!.frequency.mae, 0.2959)
  near(reference.transfer.find((x) => x.bw === 20)!.matched.max, 3.41)
  const s = preset(0)
  s.direction = 'up'
  const p = structuredClone(s)
  for (const product of ['Air 3', 'Air 3S'] as Product[])
    for (const bw of [10, 20, 40]) {
      for (const mode of ['FCC', 'sheet', 'SRRC', 'existing'] as const)
        for (const q of [0, 1, 2] as const) {
          const r = config(s, product, bw, [2437.5, 5787.5], mode, q, 1).scenario
          validate(r)
          assert.equal(r.direction, 'down')
          for (const i of [0, 1] as const) {
            const b = r.bands[i]
            const c = centers(product, bw, i).find((row) => row.center === b.center)!
            assert.ok(c)
            near(
              b.airEirp,
              mode === 'FCC'
                ? c.proxy[q]
                : mode === 'sheet'
                  ? c.table![q]
                  : mode === 'SRRC'
                    ? [19, 29][i]
                    : s.bands[i].airEirp,
            )
            near(
              b.groundGain,
              mode === 'existing' ? s.bands[i].groundGain : mode === 'sheet' ? c.rcRange[1] : [1.5, 3][i],
            )
          }
        }
    }
  assert.deepEqual(s, p)
  const r = config(s, 'Air 3S', 20, [2462.5, 5839.5], 'FCC', 1, 1).data
  near(r[0].p.power[1], 24.23)
  near(r[1].p.power[1], 26.36)
  assert.throws(() => config(s, 'Air 3', 60, [2437.5, 5787.5], 'FCC', 1, 1))
})
test('Separate reference planes, conservative bounds and a non-identifiable interference floor', () => {
  near(referBackground(-90, -90, 35, -97), -97)
  near(referBackground(db(linear(-110) + linear(-90)), -110, 3, -96), db(linear(-87) + linear(-96)))
  const b = intervalBounds(-70, -90, -92, 1, 1, 2)
  assert.equal(b.lower, null)
  near(b.worst, 18)
  near(b.best, 22)
  near(b.i!, db(linear(-90) - linear(-92)))
  assert.equal(intervalBounds(-75, -96, -95, 1, 1, 2).i, null)
  const u = intervalBounds(-70, -99, -95, 0.1, 1, 4)
  near(u.sinr, 28.2)
  assert.ok(u.sinr >= u.worst && u.sinr <= u.best)
  assert.throws(() => intervalBounds(-70, -100, -90, 1, 1, 1), /上界/)
  assert.throws(() => intervalBounds(-70, -83, -90, -1, 1, 2), /范围/)
})
test('Clock drift, jitter, coverage, duplicate identities and block mixing are checked', () => {
  const a = clockFit(
    [0, 50000, 100000, 150000].map((v) => ({ v, r: 1.001 * v + 80 })),
    8,
  )
  near(a.slope, 1.001)
  near(a.offset, 80)
  near(a.uncertainty, 8)
  assert.throws(
    () =>
      clockFit(
        [0, 1, 1].map((v) => ({ v, r: v })),
        2,
      ),
    /递增/,
  )
  assert.throws(
    () =>
      clockFit(
        [0, 10000, 20000].map((v) => ({ v, r: 1.02 * v })),
        1,
      ),
    /漂移/,
  )
  assert.throws(
    () =>
      clockFit(
        [0, 100000, 200000].map((v) => ({ v, r: v + (v === 100000 ? 110 : 0) })),
        4,
      ),
    /残差/,
  )
  assert.throws(() => flightList(file([meta(), meta()])), /重复/)
  assert.throws(() => flightList(file([meta(), meta('B', 'B2', 'train')])), /泄漏/)
  assert.throws(() => flightList(file([meta(), meta('B', 'B1', 'cal', '2025-03-02')])), /泄漏/)
  assert.throws(() => flightList(file([meta(), meta('B', 'B2', 'test', '2025-03-02', 'Air3')])), /机型/)
  const x = file()
  x.sync = x.sync.replace('7000,7000', '4500,4500')
  assert.throws(() => flightList(x), /80%/)
  const y = file()
  y.runs = y.runs.replace('7000,1', '7000,0')
  assert.throws(() => flightList(y), /完整录像/)
  assert.equal(flightList(y, true).size, 1)
  const u = file()
  u.runs = u.runs.replace(',1.2,1,', ',0,1,')
  assert.throws(() => flightList(u), /非零/)
})
test('Time-weighted burst features use only completed intervals and are invariant to partitioning', async () => {
  const raw = readings((t) =>
    t === 1000 ? 'A,1000,1005,2437.5,20,-71,-55,-95,ok\nA,1005,1020,2437.5,20,-71,-90,-95,ok' : undefined,
  )
  const [r] = await collect(file(), [raw.slice(0, 22), raw.slice(22, -84), raw.slice(-84)])
  assert.equal(r.features.length, 40)
  const f = r.features[0]
  assert.equal(f.decision, 2100)
  assert.equal(f.end, 2000)
  near(f.x[8], db(linear(-55) * 0.0025 + linear(-90) * 0.9975))
  near(f.x[12], 0.0025)
  near(f.x[13], 0.005)
  near(f.x[14], 0.0025)
  near(f.x[15], 0.005)
  assert.equal(f.x.length, dimensions.burst)
  assert.equal(f.x.length, names.length)
  const sep = raw.replace('A,1000,1005', 'A,1000,1002,2437.5,20,-71,-55,-95,ok\nA,1002,1005')
  const [z] = await collect(file(), [sep])
  z.features[0].x.forEach((x, j) => near(x, f.x[j]))
  const next = raw.replace('A,2000,2020,2437.5,20,-71,-90', 'A,2000,2020,2437.5,20,-98,-40')
  const [b] = await collect(file(), [next])
  assert.deepEqual(b.features[0], r.features[0])
  assert.notDeepEqual(b.features[1], r.features[1])
})
test('Gaps, self-transmissions, clipping and invalid reference planes cannot become clean negatives', async () => {
  for (const reason of ['gap', 'clipped', 'own', 'mixed', 'unknown', 'cal_error', 'missing_s', '']) {
    const [r] = await collect(file(), [
      readings((t) => (t === 3000 ? (reason ? 'A,3000,3020,,,,,,' + reason : '') : undefined)),
    ])
    assert.equal(r.audit.missingMs, 20)
    assert.equal(r.audit.unusable[reason || 'missing'], 20)
    assert.ok(!r.features.some((x) => x.decision > 3100 && x.decision < 5120))
  }
  for (const [arg, why] of [
    ['A,0,20,2437.5,20,-70,-100,-95,ok', /上界/],
    ['A,0,20,2405,20,-70,-90,-95,ok', /通带/],
    ['A,0,21,2437.5,20,-70,-90,-95,ok', /积分/],
    ['A,0,20,5787.5,20,-70,-90,-95,ok', /fixed/],
    ['A,0,20,2437.5,20,,-90,-95,ok', /signal_dbm/],
  ] as const)
    await assert.rejects(collect(file(), [readings((t) => (t ? undefined : arg))]), why)
  await assert.rejects(collect(file(), [columns.rf]), /无 RF/)
  await assert.rejects(collect(file(), ['run_id,rssi_dbm\nA,-70']), /模板/)
})
test('Only reviewed future onsets count, never in-progress events, uncertain frames or RC loss', async () => {
  assert.deepEqual(
    mergeEvents(
      [
        { a: 600, b: 700 },
        { a: 0, b: 100 },
      ],
      500,
    ),
    [{ a: 0, b: 700 }],
  )
  const logs = csv([
    columns.events.split(','),
    ['A', 3100, 3350, 'freeze', 'confirmed'],
    ['A', 4300, 4400, 'artifact', 'uncertain'],
    ['A', 5300, 5600, 'rc_lost', 'confirmed'],
  ])
  const [s] = await collect(file(undefined, logs), [readings()])
  const r = classify(s, 'freeze')
  const y = (t: number) => r.items.find((i) => i.decision === t)!.y
  assert.equal(y(2100), 1)
  assert.equal(y(3000), 1)
  assert.equal(y(3100), -1)
  assert.equal(y(3500), -1)
  assert.equal(y(4300), -1)
  assert.equal(y(4400), 0)
  assert.equal(y(5300), 0)
  assert.equal(r.events.length, 1)
  assert.equal(classify(s, 'artifact').events.length, 0)
  assert.throws(() => flightList(file(undefined, logs.replace('3350', '3349'))), /250/)
  const b = evaluate([s])
  assert.equal(b.results[0].models.length, 0)
  assert.equal(parseCsv(metricsCSV(b)).length, 4)
  assert.equal(classify(s, 'rc_lost').events.length, 1)
  assert.equal(parseCsv(ledger([s], b.model))[0].outcome, 'no_model')
  assert.throws(() => predictions([s], b.model), /最低/)
})
test('AP groups ties; proper scoring rules and nested models have independent checks', () => {
  const q = score([
    { y: 0, p: 0.7 },
    { y: 1, p: 0.7 },
    { y: 1, p: 0.1 },
    { y: 0, p: 0.1 },
  ])
  near(q.ap!, 0.5)
  near(q.brier!, (0.49 + 0.09 + 0.81 + 0.01) / 4)
  near(q.ece!, 0.3)
  assert.equal(score([]).ap, null)
  assert.equal(score([{ p: 0.99, y: 1 }]).ap, null)
  const rows = Array.from({ length: 100 }, (_, j) => ({
    x: names.map((_, k) => (k === 19 ? Number(j < 20) : 0)),
    y: Number(j < 20),
  }))
  for (const v of variants) {
    const m = fitRisk(rows, v)
    if (v === 'burst') {
      assert.ok(estimate(m, rows[0].x) > 0.98)
      assert.ok(estimate(m, rows[99].x) < 0.01)
    } else near(estimate(m, rows[4].x), 0.2)
  }
  assert.throws(() => fitRisk(rows.slice(0, 3), 'burst'), /阳性/)
})

test('Frozen weights and alarms cannot change with test labels; a held-out event ledger accounts for every start', async () => {
  const [base] = await collect(file(), [readings()])
  function group(i: number): Series {
    const r = structuredClone(base)
    const f = r.flight
    f.id = 'r' + i
    f.block = 'b' + i
    f.site = 's' + i
    f.split = i < 3 ? 'train' : i < 12 ? 'cal' : 'test'
    f.duration = 90000
    f.clock.last = f.duration
    f.events.freeze = [12000, 24000, 44000, 54000, 74000].map((a) => ({ a, b: a + 500 }))
    r.features = Array.from({ length: 870 }, (_, j) => {
      const t = 2100 + j * 100
      // Artificial separation for this unit test only.
      const value = f.events.freeze.some((e) => t >= e.a - 600 && t <= e.a - 100) ? 1 : 0
      return { decision: t, end: t - 100, f: 2437.5, w: 20, x: names.map((_, k) => (k === 15 ? value : 0)) }
    })
    return r
  }
  const ds = Array.from({ length: 20 }, (_, j) => group(j))
  const d = evaluate(ds.slice(0, 12))
  const valid = ds.slice(12)
  const actual = evaluate(valid, { maxFph: 6 }, d)
  const full = actual.results[0].models.at(-1)!
  assert.equal(actual.results[0].byBand[0].alarms?.hit, 40)
  assert.equal(actual.results[0].byBand[1].sizes.runs, 0)
  assert.ok(actual.results[0].byBand[0].burstVsMean.deltaBrier! < 0)
  assert.equal(parseCsv(bandMetricsCSV(actual))[0].hit, '40')
  const switched = structuredClone(valid)
  switched[0].audit.tunes = ['5787.5/20']
  switched[0].features.forEach((z) => {
    z.f = 5787.5
  })
  const split = evaluate(switched, { maxFph: 6 }, d).results[0].byBand
  assert.equal(split[0].alarms?.hit, 35)
  assert.equal(split[1].alarms?.hit, 5)
  assert.equal(split[0].alarms?.threshold, split[1].alarms?.threshold)
  assert.equal(full.alarms?.hit, 40)
  assert.equal(full.alarms?.falseCount, 0)
  assert.equal(full.alarms?.medianLeadMs, 600)
  assert.ok(full.alarms?.zeroFalseUpper95)
  assert.equal(full.intervals?.recall, null)
  assert.equal(full.intervals?.fph, null)
  assert.equal(full.alarms?.useful, 40)
  assert.equal(full.alarms?.usefulRecall, 1)
  assert.equal(full.intervals?.usefulRecall, null)
  const noRF = group(20)
  noRF.features = []
  noRF.audit.tunes = []
  const without = evaluate([...valid, noRF], { maxFph: 6 }, d)
  const wf = without.results[0].models.at(-1)!
  assert.equal(wf.alarms?.recall, 1)
  near(wf.alarms!.overallRecall!, 40 / 45)
  near(wf.alarms!.usefulRecall!, 40 / 45)
  assert.equal(wf.intervals?.allBlocks, 9)
  assert.equal(wf.intervals?.blocks, 8)
  assert.ok(wf.intervals?.overallRecall && wf.intervals.overallRecall[0] < 40 / 45)
  assert.deepEqual(wf.intervals?.overallRecall, wf.intervals?.usefulRecall)
  assert.equal(without.results[0].byBand[0].alarms?.overallRecall, 1)
  const mr = parseCsv(metricsCSV(without))
  assert.equal(mr.find((r) => r.target === 'freeze' && r.variant === 'burst')?.hits_guarded_ge250ms, '40')
  assert.ok(mr.find((r) => r.variant === 'unavailable')!.note)
  const nearEdge = structuredClone(valid)
  for (const r of nearEdge)
    for (const e of r.flight.events.freeze) {
      // 600 ms lead shrinks to 252 ms with the same precommitted RF scores.
      e.a -= 348
      e.b -= 348
    }
  const edgeModel = evaluate(nearEdge, { maxFph: 6 }, d).results[0].models.at(-1)!
  assert.equal(edgeModel.alarms?.hit, 40)
  assert.equal(edgeModel.alarms?.medianLeadMs, 252)
  assert.equal(edgeModel.alarms?.useful, 0)
  assert.equal(parseCsv(ledger(valid, actual.model)).filter((z) => z.outcome === 'hit').length, 40)
  const scores = predictions(valid, actual.model)
  const newer = structuredClone(valid)
  newer[0].flight.events.freeze = []
  const b = evaluate(newer, { maxFph: 6 }, d)
  assert.deepEqual(actual.model, b.model)
  assert.equal(predictions(newer, b.model), scores)
  assert.equal(b.results[0].models.at(-1)!.alarms?.falseCount, 5)
  assert.ok(b.results[0].reasons.some((s) => s.includes('超过')))
  assert.deepEqual(evaluate(ds).model, d.model)
  assert.throws(() => evaluate(valid, { maxFph: 12 }, d), /冻结/)
  assert.throws(() => confirmHoldout([valid[0]], evaluate(ds)), /开发报告/)
  const dup = structuredClone(valid[0])
  dup.flight.site = ds[0].flight.site
  assert.throws(() => confirmHoldout([dup], d), /站点日期/)
  const corrupt = structuredClone(d)
  corrupt.model.targets.freeze!.model.scale[0] = 0
  assert.throws(() => predictions(valid, corrupt.model), /系数/)
  assert.throws(() => evaluate(ds, { maxFph: 0 }), /预算/)
})

test('A separated-background-only study has no fabricated S, SINR or S-driven alarms', async () => {
  const a = file()
  a.runs = a.runs.replace('observer', 'background').replace(',1.2,1,', ',,1,')
  const bg = readings().replaceAll(',-71,-90', ',,-90')
  const [s] = await collect(a, [bg])
  const first = s.features[0]
  assert.deepEqual(first.x.slice(4, 7), [0, 0, 0])
  near(first.x[9], 5)
  near(first.x[12], 0)
  near(first.x[14], 1)
  near(first.x[15], 0)
  assert.ok(first.x.every(Number.isFinite))
  await assert.rejects(collect(a, [readings()]), /留空/)
  const ds = Array.from({ length: 4 }, (_, n) => {
    const d = structuredClone(s)
    d.flight.block = 'bg' + n
    d.flight.id = d.flight.block
    d.flight.split = n === 3 ? 'test' : 'train'
    d.flight.events.artifact = [
      { a: 3200, b: 3320 },
      { a: 5000, b: 5100 },
    ]
    return d
  })
  const z = evaluate(ds)
  assert.ok(z.model.targets.artifact)
  const lines = predictions(ds, z.model)
  assert.ok(!lines.includes('sinr_db') && !lines.includes('s_mean_dbm'))
  const r = parseCsv(lines)[0]
  near(+r.d_over_n_db, 5)
  near(+r.busy_fraction, 0)
  assert.ok(z.warnings.some((t) => t.includes('未使用 S')))
})

test('Start-of-video and unobservable onsets are retained in the ledger, not counted as new RF targets', async () => {
  const logs = csv([
    columns.events.split(','),
    ['A', 0, 2350, 'freeze', 'confirmed'],
    ['A', 3290, 3300, 'unknown', 'uncertain'],
    ['A', 3290, 3800, 'freeze', 'confirmed'],
    ['A', 5500, 5900, 'freeze', 'confirmed'],
  ])
  const [s] = await collect(file(undefined, logs), [readings()])
  const q = classify(s, 'freeze')
  assert.deepEqual(q.events, [{ a: 5500, b: 5900 }])
  assert.deepEqual(
    q.excluded.map((x) => x.reason),
    ['left_censored', 'masked_onset'],
  )
  const label = (t: number) => q.items.find((x) => x.decision === t)!.y
  assert.deepEqual([2100, 2600, 3300, 3700, 3900, 4500, 5500, 6000].map(label), [-1, -1, -1, -1, 0, 1, -1, 0])
  const report = evaluate([s])
  assert.equal(report.results[0].sizes.test.events, 1)
  assert.equal(report.results[0].sizes.test.visible, 1)
  assert.deepEqual(
    parseCsv(ledger([s], report.model)).map((e) => e.outcome),
    ['left_censored', 'masked_onset', 'no_model'],
  )
})
