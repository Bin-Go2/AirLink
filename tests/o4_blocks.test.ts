import test from 'node:test'
import assert from 'node:assert/strict'
import iq from '../src/o4_iq.json'
import blocks from '../src/o4_blocks.json'
import { matchedBlocks, bootstrapRuns, decodeTraining } from '../src/o4/background'

test('Matched short and long training blocks use identical RF samples, never held out bytes', () => {
  assert.equal(blocks.files.length, 4)
  const delta = []
  for (const [i, v] of blocks.files.entries()) {
    assert.equal(v.file, iq.files[i].file)
    const a = matchedBlocks(v, 100),
      b = matchedBlocks(v, 500)
    assert.equal(a.fit_bits.length, b.fit_bits.length * 5)
    assert.equal(b.fit_bits.length, v.fit_idx.length)
    assert.ok(v.fit_idx.every((j) => j < 120 && !iq.files[i].fit_idx.includes(j)))
    assert.ok(v.test_idx.every((j) => j >= 120 && !v.fit_idx.includes(j)))
    const x = a.fit_bits.flatMap(decodeTraining),
      y = b.fit_bits.flatMap(decodeTraining)
    assert.deepEqual(x, y)
    assert.equal(x.length, 5000 * v.fit_idx.length)
    const mean = x.reduce((u, v) => u + v, 0) / x.length
    for (const r of v.stats) {
      assert.ok(Math.abs(r.train_mean - mean) < 1e-6)
      assert.equal(r.pairs, r.windows - v.test_idx.length)
      assert.ok(Math.abs(r.long - r.short - r.delta) < 2e-6)
      if (r.window !== '250 ms') assert.equal(r.short, r.long)
      else delta.push(r.delta)
    }
    for (const data of [a, b]) {
      const out = bootstrapRuns(data, 2.55, 1783)
      assert.deepEqual(out, bootstrapRuns(data, 2.55, 1783))
      assert.ok(
        out.length &&
          out.every(([a, b], j) => a >= 0 && b > a && b <= 2.55 && (j === 0 || a > out[j - 1][1])),
      )
    }
  }
  assert.ok(delta.length === 4 && Math.abs(delta.reduce((u, v) => u + v, 0) / 4 - blocks.mean_delta) < 1e-6)
})
test('Malformed or mixed lengths cannot be used as a matched comparison', () => {
  const item = { file: 'toy', fit_bits: ['a'.repeat(250), 'a'.repeat(1250)] }
  assert.throws(() => matchedBlocks(item, 100))
  assert.throws(() => bootstrapRuns(item, 1, 0))
  assert.throws(() => decodeTraining('f'.repeat(251)))
  assert.throws(() => decodeTraining('z'.repeat(1250)))
})
