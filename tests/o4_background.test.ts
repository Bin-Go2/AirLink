import test from 'node:test'
import assert from 'node:assert/strict'
import iq from '../src/o4_iq.json'
import {
  bootstrapRuns,
  stress,
  meanPower,
  pressureScenario,
  gateBounds,
  decodeTraining,
  equivalentLoss,
} from '../src/o4/background'
import { videoCsv, videoSummary, type VideoEvent } from '../src/field/summary'
import { run } from '../src/engine/simulation'
import { csv, intervalsFile, parseCsv } from '../src/engine/data'
import { linear, db } from '../src/engine/math'
function near(x: number, y: number, tol = 1e-7) {
  assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y)
}
test('Published range and duty are only conditional constraints', () => {
  near(equivalentLoss(20, 10, 2), 6.02059991)
  near(equivalentLoss(20, 1.5, 2), 22.49877474)
  assert.throws(() => equivalentLoss(20, 40, 2))
  const v = gateBounds(0.2, 0.6)
  near(v.min, 0)
  near(v.max, 1 / 3)
  near(gateBounds(0.8, 0.5).min, 0.6)
  assert.throws(() => gateBounds(1, 0))
})
test('Empirical timing resampling reads fit partitions only, preserves legal intervals, and is reproducible', () => {
  for (const v of iq.files) {
    assert.equal(v.valid_fit + v.valid_test + v.excluded, iq.total)
    assert.ok(v.fit_idx.every((i) => i < iq.train))
    assert.ok(v.examples.every((x) => x.index >= iq.train))
    const blocks = v.fit_bits.flatMap(decodeTraining)
    near(blocks.reduce((s, b) => s + b, 0) / blocks.length, v.fit_fraction)
    const a = bootstrapRuns(v, 0.2, 97)
    assert.deepEqual(intervalsFile(csv([['start_s', 'end_s'], ...a]), 0.2), a)
    assert.deepEqual(a, bootstrapRuns(v, 0.2, 97))
    const hits = Array.from({ length: 1000 }, (_, j) =>
      Number(a.some(([l, r]) => l <= j / 10000 && r > j / 10000)),
    )
    assert.ok(v.fit_bits.some((b) => decodeTraining(b).join('') === hits.join('')))
  }
  assert.throws(() => decodeTraining('abc'))
  assert.throws(() => meanPower([1, 2, 3], 2))
})
test('Conditional measured-shape simulations conserve mean energy and reproduce integrated outage', () => {
  for (const v of iq.files)
    for (const e of v.examples.slice(0, 1)) {
      const y = stress(e, 50, 20, 12, 5)
      near(y.raw.wide, y.smooth.wide)
      near(y.raw.wide, 20 - db(1 + linear(12)))
      assert.ok(y.raw.effective >= y.smooth.effective - 1e-9)
      const scenario = pressureScenario(v, e, 50, 20, 12, 5)
      const r = run(scenario),
        q = v.center > 3000 ? r.high : r.low
      near(q.summary.outage, y.smooth.low, 1e-7)
      assert.equal(q.frames.length, 1000)
      near(q.summary.avgI - q.frames[0].noise, 12, 1e-6)
    }
})
test('Optical-only statistics count visible time once, exclude uncertainty, and separate control loss', () => {
  const ann: VideoEvent[] = [
    { a: 0, b: 300, k: 'freeze', review: 'confirmed' },
    { a: 400, b: 710, k: 'freeze', review: 'confirmed' },
    { a: 500, b: 800, k: 'artifact', review: 'confirmed' },
    { a: 450, b: 550, k: 'unknown', review: 'uncertain' },
    { a: 2000, b: 2300, k: 'rc_lost', review: 'confirmed' },
    { a: 2600, b: 2800, k: 'video_down', review: 'uncertain' },
  ]
  const z = videoSummary(ann, 4000)
  near(z.known, 3700)
  near(z.excludedMs, 300)
  assert.equal(z.results[0].events, 1)
  assert.equal(z.results[0].onsets, 0)
  near(z.results[0].affectedMs, 510)
  near(z.results[1].affectedMs, 250)
  near(z.results[4].affectedMs, 600)
  assert.equal(z.results[2].events, 0)
  assert.throws(() => videoCsv(ann, 4000, 'A', false), /完整复核/)
  assert.equal(parseCsv(videoCsv(ann, 4000, 'A', true)).length, 5)
})
