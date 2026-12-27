import test from 'node:test'
import assert from 'node:assert/strict'
import { countTail, planStudy } from '../src/o4/planning'

test('Prospective count scenarios agree with independent survival functions', () => {
  const a = planStudy(1, 0.9, 30, 0.9, 0),
    b = planStudy(1, 0.9, 30, 0.9, 1)
  assert.equal(a.groups, 276)
  assert.equal(b.groups, 280)
  assert.equal(a.extraGroups, 264)
  assert.ok(Math.abs(a.probability / 1.5188057130497043e-27 - 1) < 1e-12)
  assert.ok(Math.abs(b.probability / 1.4996349998544026e-19 - 1) < 1e-12)
  assert.ok(Math.abs(countTail(32.4, 30) - 0.6870556169559444) < 1e-12)
  assert.ok(Math.abs(countTail(32.4, 30, 12) - 0.5689185703446082) < 1e-12)
  assert.ok(Math.abs(a.zeroUpper95 + Math.log(0.05) / 1.62) < 1e-12)
  assert.ok(Math.abs(countTail(b.zeroUpper95 * 1.62, 1, 12) - 0.95) < 1e-12)
  for (const cv of [0, 0.5, 1, 2]) {
    for (const k of [30, 62, 100]) {
      const q = planStudy(5, 0.85, k, 0.95, cv)
      assert.ok(q.groups && q.projectedProbability && q.projectedProbability >= 0.95)
      const prev = q.groups - 1
      assert.ok(countTail(prev * 0.15 * 0.85 * 5, k, cv ? prev / cv ** 2 : Infinity) < 0.95)
    }
  }
})
test('Invalid plans rejected; zero rate cannot reach positive count target', () => {
  assert.equal(planStudy(0, 1, 30, 0.8, 0).groups, null)
  assert.equal(planStudy(200, 0.99, 30, 0.8, 0).groups, 8)
  assert.equal(countTail(1000, 30), 1)
  assert.throws(() => planStudy(-1, 0.9, 30, 0.9, 1))
  assert.throws(() => planStudy(1, 0, 30, 0.9, 1))
  assert.throws(() => countTail(2, 0))
})
