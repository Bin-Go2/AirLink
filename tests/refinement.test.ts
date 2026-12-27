import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
import { refine } from '../src/engine/refinement'
import { policies } from '../src/engine/types'
const close = (a: number, b: number, eps = 1e-8) =>
  assert.ok(Math.abs(a - b) < eps || a === b, a + ' vs ' + b)
test('single substep reproduces base model exactly on a partial end slot', () => {
  const s = preset()
  s.track = s.track.slice(0, 2)
  s.track[1].t = 1.015
  const z = run(s),
    q = refine(s, 1)
  for (const p of policies) assert.deepEqual(q[p], z[p].summary)
  assert.throws(() => refine(s, 0))
  assert.throws(() => refine(s, 4.5))
})
test('subslot refinement preserves decision clock and exact on/off occupancy at hover', () => {
  const s = preset(5)
  s.track[1].t = 1.103
  s.stepMs = 20
  const z = run(s),
    q = refine(s, 8)
  for (const p of policies)
    for (const k of ['outage', 'meanRate', 'avgI', 'lost', 'switched', 'p05', 'meanCapacity'] as const)
      close(q[p][k], z[p].summary[k])
})
test('fixed-band fine propagation agrees with direct time grid without assuming matching decisions', () => {
  const s = preset()
  s.track = s.track.slice(0, 2)
  s.track[1].t = 2
  const a = refine(s, 4)
  s.stepMs /= 4
  const b = run(s)
  for (const p of ['low', 'high'] as const)
    for (const k of ['avgS', 'outage', 'meanCapacity', 'avgI'] as const) close(a[p][k], b[p].summary[k])
})
