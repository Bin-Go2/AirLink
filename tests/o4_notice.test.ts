import assert from 'node:assert/strict'
import test from 'node:test'
import { combineNotice, compareNotice, validateNotice } from '../src/o4/notice'
import { type VideoEvent } from '../src/field/summary'

const example: VideoEvent[] = [
  { a: 2400, b: 2850, k: 'freeze', review: 'confirmed' },
  { a: 3000, b: 3400, k: 'freeze', review: 'confirmed' },
  { a: 5120, b: 5200, k: 'artifact', review: 'confirmed' },
  { a: 6000, b: 6200, k: 'unknown', review: 'uncertain' },
  { a: 9000, b: 9400, k: 'freeze', review: 'confirmed' },
  { a: 11500, b: 11950, k: 'rc_lost', review: 'confirmed' },
]
test('Consumer warning benchmark never counts unchecked runs or a clipped leading prompt', () => {
  assert.equal(compareNotice(undefined, example, 12000), null)
  assert.equal(compareNotice({ reviewed: false, times_ms: [] }, example, 12000), null)
  for (const values of [[-1], [12000], [200, 200], [NaN], [30, 29]])
    assert.throws(() => validateNotice({ reviewed: true, times_ms: values }, 12000))
  const audit = compareNotice(
    { reviewed: true, times_ms: [0, 1400, 1430, 2600, 4200, 5300, 6500, 8890, 11100] },
    example,
    12000,
  )!
  const x = audit[0]
  assert.equal(x.events, 2)
  assert.equal(x.exposureMs, 7400 + 1000)
  assert.deepEqual(
    x.rows.map((r) => r.outcome),
    ['left_censored', 'hit', 'cooldown', 'ongoing', 'false', 'masked', 'false', 'hit', 'end'],
  )
  const combined = combineNotice([audit])
  assert.equal(combined[0].recallAll, 1)
  assert.equal(combined[0].recallAt250, 0.5)
  assert.equal(combined[0].medianLeadMs, 555)
  assert.equal(combined[0].precision, 0.5)
  assert.equal(combined[4].events, 3)
  assert.equal(combined[4].hit, 3)
  assert.equal(combined[3].hit, 0)
})
test('Zero visible warnings, same-time fault, masked outcomes and incompletely observed futures', () => {
  const a = compareNotice({ reviewed: true, times_ms: [] }, example, 12000)!
  const x = combineNotice([a])[0]
  assert.equal(x.recallAll, 0)
  assert.equal(x.precision, null)
  assert.equal(x.fph, 0)
  assert.ok(x.zeroUpperFph! > 0)
  const b = compareNotice({ reviewed: true, times_ms: [2400, 5000, 11600] }, example, 12000)!
  assert.deepEqual(
    b[0].rows.map((r) => r.outcome),
    ['ongoing', 'masked', 'end'],
  )
  const no = combineNotice([compareNotice({ reviewed: true, times_ms: [] }, [], 12000)!])[0]
  assert.equal(no.recallAll, null)
})
