import test from 'node:test'
import assert from 'node:assert/strict'
import { combine } from '../src/o4/spatial'
import { db, linear } from '../src/engine/math'

const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y)
test('Array model reduces to a single branch and white-noise limits', () => {
  const v = combine(1, 20, 10, 1, 0)
  near(v.single, 20 - db(11))
  near(v.mrc, v.single)
  near(v.oracle, v.single)
  for (const n of [2, 4])
    for (const x of [0, 0.25, 0.72, 1]) {
      const y = combine(n, 20, 10, 0, x)
      near(y.mrc, v.single + db(n))
      near(y.mrc, y.oracle)
      const z = combine(n, 20, 10, 1, x)
      if (x === 0) near(z.oracle, z.idealNoise)
      if (x === 1) near(z.oracle, z.mrc)
      assert.ok(z.oracle >= z.mrc - 1e-9 && z.oracle >= z.single - 1e-9)
    }
  assert.throws(() => combine(3, 20, 10, 1, 0))
})
test('Two-branch closed form matches direct inversion and a real steering pair', () => {
  // h=[1,1], g=[1,exp(jt)]. Analytically invert [[a,b*],[b,a]].
  for (let j = 0; j < 50; j++) {
    const t = (j * Math.PI) / 49,
      c = (j % 9) / 8,
      s = linear(j - 15),
      i = linear(j - 25)
    const x = combine(2, j - 15, j - 25, c, (1 + Math.cos(t)) / 2)
    const a = 1 + i,
      b = c * i
    near(x.oracle, db((s * 2 * (a - b * Math.cos(t))) / (a * a - b * b)))
    near(x.mrc, db((2 * s) / (a + b * Math.cos(t))))
  }
})
