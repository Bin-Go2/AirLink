import test from 'node:test'
import assert from 'node:assert/strict'
import iq from '../src/o4_iq.json'
import long from '../src/o4_long.json'
import { longExample, pressureScenario, stress, windowActivity } from '../src/o4/background'
import { run } from '../src/engine/simulation'

test('Real 900 ms power blocks: no shared RF samples, correct frame integration and empirical quantiles', () => {
  for (const [j, d] of long.entries()) {
    const v = iq.files[j]
    assert.equal(d.file, v.file)
    assert.equal(d.series.length, 6)
    const examples = d.series.map((r) => longExample(r, d.train_q10_dBr))
    for (const e of examples) {
      assert.equal(e.deciDb.length, 9000)
      assert.ok(
        e.index >= iq.train && !v.fit_idx.includes(e.index) && !v.examples.some((y) => y.index === e.index),
      )
    }
    for (const r of d.stats) {
      const windows = examples.flatMap((e) =>
        windowActivity(
          e.deciDb.map((z) => z / 10),
          Math.round(r.step_ms * 30),
        ),
      )
      const obs = windows.map((x) => x.high).sort((a, b) => a - b)
      assert.equal(obs.length, r.n)
      assert.ok(Math.abs(obs.reduce((x, y) => x + y, 0) / r.n - r.observed) < 1e-6)
      assert.ok(Math.abs(obs[Math.ceil(r.n * 0.95) - 1] - r.observed_p95) < 1e-6)
      assert.ok(Math.abs(obs.filter((x) => x >= 0.9).length / r.n - r.observed_ge90) < 1e-6)
      assert.ok(r.block >= 0 && r.markov >= 0 && r.block <= 1 && r.markov <= 1)
    }
  }
  assert.throws(() => longExample({ index: 0, key: '0', relative_db100: 'AA==' }, 0))
  assert.throws(() => windowActivity([1, 3, 7], 0))
  assert.deepEqual(
    windowActivity([0, 6, 7], 4).map((x) => x.high),
    [0.25, 1],
  )
})
test('0.9 s mean energy survives export and end-to-end conditional RF replay', () => {
  const d = long[3],
    v = iq.files[3]
  const e = longExample(d.series[0], d.train_q10_dBr)
  const s = pressureScenario(v, e, 200, 20, 12, 5)
  const q = run(s).high
  assert.equal(q.frames.length, 9000)
  const expected = stress(e, 200, 20, 12, 5)
  assert.ok(Math.abs(q.summary.outage - expected.smooth.low) < 1e-6)
  assert.ok(Math.abs(q.summary.avgI - q.frames[0].noise - 12) < 1e-6)
})
