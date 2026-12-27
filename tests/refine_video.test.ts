import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
import { refine } from '../src/engine/refinement'
import { policies } from '../src/engine/types'
import { makeUnits, compareVideo } from '../src/engine/video'
test('Refined rates align with the original decision grid and are reused by the whole-frame queue', () => {
  const s = preset()
  s.track = s.track.slice(0, 3)
  s.track[2].t = 14.009
  const r = run(s),
    frames = makeUnits(s)
  const a = refine(s, 1, undefined, true),
    b = refine(s, 4, undefined, true)
  const play = (q?: typeof a.rates) => compareVideo(s, r, frames, 175, true, q)
  for (const p of policies) {
    assert.deepEqual(
      a.rates![p],
      r[p].frames.map((x) => x.rate),
    )
    assert.equal(b.rates![p].length, r.path.length)
    const integrate = b.rates![p].reduce((n, x, i) => n + x * r[p].frames[i].dt, 0) / s.track[2].t
    assert.ok(Math.abs(integrate - b[p].meanRate) < 1e-8)
  }
  assert.deepEqual(play(a.rates), play())
  b.rates!.low.pop()
  assert.throws(() => play(b.rates), /长度/)
})
