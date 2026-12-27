import test from 'node:test'
import assert from 'node:assert/strict'
import proxy from '../src/o4_proxy.json'
import iq from '../src/o4_iq.json'

test('Stored probe comparisons predict the correct direction using only the early fit', () => {
  assert.equal(proxy.files.length, 4)
  for (const [i, d] of proxy.files.entries()) {
    assert.equal(d.target, iq.files[i].file)
    assert.equal(d.observed_at, iq.files[i ^ 1].file)
    assert.equal(d.held.length, 54)
    assert.ok(d.held.every((x) => x.index >= 120 && x.index < 180 && x.offset_ms < 900))
    const reverse = proxy.files[i ^ 1]
    for (const [j, u] of d.held.entries()) {
      const v = reverse.held[j]
      assert.equal(u.key, v.key)
      assert.equal(u.offset_ms, v.offset_ms)
      assert.equal(u.power[0], v.power[1])
      assert.equal(u.fraction[0], v.fraction[1])
    }
    for (const k of ['power', 'fraction'] as const) {
      const s = d[k]
      const losses = d.held.map((r) => {
        const [x, y] = r[k],
          yhat = x * s.slope + s.intercept
        return [
          Math.abs(s.baseline - y),
          Math.abs(x + s.offset - y),
          Math.abs((k === 'power' ? yhat : Math.max(0, Math.min(1, yhat))) - y),
        ]
      })
      for (const [j, m] of [s.local_mae, s.transfer_mae, s.linear_mae].entries())
        assert.ok(Math.abs(losses.reduce((a, v) => a + v[j], 0) / s.test - m) < 1e-6)
    }
    assert.equal(d.clocks[2].offset_ms, 0)
    assert.equal(d.clocks[2].disagreement, reverse.clocks[2].disagreement)
  }
})
