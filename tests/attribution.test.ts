import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pivots, attribution } from '../src/engine/attribution'
import { preset, source } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
import { linear } from '../src/engine/math'
import { policies } from '../src/engine/types'
import { intervalsFile } from '../src/engine/data'
import { activityPlan, activity, occupancy } from '../src/engine/interference'
import { validate } from '../src/engine/validate'
const close = (a: number, b: number, eps = 1e-8) =>
  assert.ok(Math.abs(a - b) < eps, 'got ' + a + ' expected ' + b)
test('exact Shapley shares satisfy symmetry, null, joint threshold and tie cases', () => {
  assert.deepEqual(pivots([1, 1], 1), [0.5, 0.5])
  assert.deepEqual(pivots([2, 1], 1), [1, 0])
  assert.deepEqual(pivots([2, 1], 3), [0, 0])
  const shares = pivots([2, 1, 1], 2)
  shares.forEach((v, i) => close(v, i === 0 ? 2 / 3 : 1 / 6))
  assert.throws(() => pivots([1, -2], 1))
})
test('exact subset method agrees with explicit six-source permutations', () => {
  const p = [1, 1, 2, 3, 5, 8],
    budget = 11.1
  const sums = Array(p.length).fill(0)
  function add(order: number[]) {
    if (order.length === p.length) {
      let t = 0
      for (const i of order)
        if ((t += p[i]) > budget) {
          sums[i]++
          break
        }
    } else for (let i = 0; i < p.length; i++) if (!order.includes(i)) add([...order, i])
  }
  add([])
  pivots(p, budget).forEach((x, j) => close(x, sums[j] / 720))
})
test('large coalitions conserve total with repeatable paired sampling', () => {
  const p = Array(15).fill(1)
  const q = pivots(p, 6, 42)
  close(
    q.reduce((a, b) => a + b),
    1,
  )
  assert.deepEqual(q, pivots(p, 6, 42))
  assert.notDeepEqual(q, pivots(p, 6, 43))
})
test('time decomposition equals actual RF outage and measured total power for all policies', () => {
  const s = preset()
  s.stepMs = 50
  s.track = s.track.slice(0, 3)
  s.track[2].t = 30.0123
  const r = run(s)
  for (const policy of policies) {
    const z = r[policy]
    const q = attribution(
      s,
      z.frames.map((f) => f.band),
    )
    close(q.weakS + q.interferenceS, z.summary.duration * z.summary.outage)
    close(q.weakS + q.interferenceS + q.okS, q.duration)
    close(
      q.components.reduce((sum, x) => sum + x.shareS, 0),
      q.interferenceS,
    )
    close(
      q.intervals.reduce((sum, x) => sum + x.weakS + x.interferenceS, 0),
      q.duration * z.summary.outage,
    )
    close(
      q.components.reduce((sum, x) => sum + x.avgMw, 0),
      linear(z.summary.avgI),
      1e-18,
    )
  }
})
test('weak signal and replay I are kept distinct from simulated activities', () => {
  const s = preset(5)
  s.track[1].t = 2
  s.service.threshold = 5
  s.traces[0] = {
    name: 'test',
    center: 2437,
    bw: 20,
    direction: 'down',
    points: [
      { t: 0, signal: -120, disturbance: -65 },
      { t: 0.5, signal: -60, disturbance: -52 },
      { t: 2, signal: -60, disturbance: -52 },
    ],
  }
  const z = run(s).low
  const a = attribution(
    s,
    z.frames.map((f) => f.band),
  )
  close(a.weakS, 0.5)
  close(a.interferenceS, 1.5)
  assert.equal(a.components[0].external, true)
  close(a.components[0].shareS, 1.5)
  close(a.components[1].shareS, 0)
  close(a.components[2].avgMw, 0)
})
test('when two identical sources suffice alone, neither singly removed restores service', () => {
  const s = preset(5)
  s.track[1].t = 1
  s.sources = [source('a', 'a', 2437, 10, 0, 1, 20), source('b', 'b', 2437, 10, 0, 1, 20)]
  const z = run(s).low
  const a = attribution(
    s,
    z.frames.map((f) => f.band),
  )
  close(a.interferenceS, 1)
  for (const x of a.components) {
    close(x.shareS, 0.5)
    close(x.recoverS, 0)
    close(x.soloS, 1)
  }
})
test('correlated occupied windows retain exact start, end and simultaneous transitions', () => {
  const s = preset(5)
  s.track[1].t = 1
  const [a, b] = s.sources
  a.windows = intervalsFile('start_s,end_s\n0,0.25\n0.5,0.75', 1)
  b.windows = [
    [0.25, 0.5],
    [0.75, 1],
  ]
  const plans = s.sources.map((x) => activityPlan(x, 9, 1))
  assert.deepEqual(activity(plans, 0, 1), [
    { mask: 1, weight: 0.5 },
    { mask: 2, weight: 0.5 },
  ])
  assert.deepEqual(activity(plans, 0.25, 0.25), [{ mask: 2, weight: 1 }])
  close(occupancy(a, 1), 0.5)
  a.duty = 0
  b.active = false
  const z = run(s)
  close(z.low.summary.outage, 0.5)
  s.seed += 2
  close(run(s).low.summary.avgI, z.low.summary.avgI)
  assert.throws(() => intervalsFile('start_s,end_s\n0,1\n.5,1', 1))
  a.windows = [[0.6, 1.1]]
  assert.throws(() => validate(s))
})
