import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultVideo,
  makeUnits,
  playVideo,
  compareVideo,
  readUnits,
  unitsCSV,
  playbackCSV,
  type Unit,
  type Service,
} from '../src/engine/video'
import { duration } from '../src/engine/types'
import { preset, pairedExample } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
const slot = (t: number, dt: number, bytesPerSecond: number): Service => ({
  t,
  dt,
  rate: bytesPerSecond / 125000,
})
const unit = (t: number, bytes = 10, key = true): Unit => ({ t, bytes, key })
function close(x: number, y: number, e = 1e-7) {
  assert.ok(Math.abs(x - y) < e, x + ' != ' + y)
}
test('Time-integrated service handles idle releases, sub-slot completions and the exact deadline', () => {
  const slots = [slot(0, 0.1, 100), slot(0.1, 0.1, 0), slot(0.2, 0.8, 200)]
  const r = playVideo(slots, [unit(0.05, 15), unit(0.24, 4), unit(0.8, 40)], 200)
  close(r.rows[0].finish!, 0.25)
  close(r.rows[1].finish!, 0.27)
  close(r.rows[2].finish!, 1)
  assert.equal(r.summary.decodable, 3)
  assert.equal(r.summary.p95Ms, 200)
})
test('An expired partial frame consumes capacity once, drops the remainder, and breaks only the reference chain', () => {
  const a = [unit(0, 21), unit(0.05, 5, false), unit(0.2, 9, false), unit(0.3), unit(0.4, 10, false)]
  const slots = [slot(0, 1, 100)]
  const r = playVideo(slots, a, 100)
  close(r.rows[0].transmitted, 10)
  close(r.rows[1].finish!, 0.15)
  assert.deepEqual(
    r.rows.map((p) => p.state),
    ['expired', 'reference', 'reference', 'on_time', 'on_time'],
  )
  assert.equal(r.summary.missed, 1)
  assert.equal(r.summary.ref, 2)
  close(r.summary.unavailable, 0.3)
  close(r.summary.window, 0.9)
  close(r.summary.longest, 0.3)
  assert.equal(r.summary.lateKeys, 1)
  assert.equal(r.summary.keys, 2)
  const v = playVideo(slots, a, 100, false)
  close(v.summary.longest, 0.05)
  assert.equal(v.summary.ref, 0)
  assert.deepEqual(
    r.rows.map((p) => p.finish),
    v.rows.map((p) => p.finish),
  )
})
test('Right-censored frames are excluded consistently, even if idle capacity would have allowed them', () => {
  const a = [unit(0), unit(0.4), unit(0.83), unit(0.95)]
  for (const rate of [0, 1e6]) {
    const r = playVideo([slot(0, 1, rate)], a, 200)
    assert.equal(r.summary.observed, 2)
    assert.equal(r.summary.censored, 2)
    assert.deepEqual(
      r.rows.slice(2).map((p) => p.state),
      ['censored', 'censored'],
    )
    assert.ok(playbackCSV(r.rows).includes('censored'))
    close(r.summary.window, 0.8)
    assert.equal(r.summary.linkMiss, rate ? 0 : 1)
    if (!rate) assert.equal(r.summary.p95Ms, null)
  }
})
test('Constant capacity gives exact waiting times for constant size frames', () => {
  const s = preset(5)
  const units = makeUnits(s, { fps: 25, gop: 1, ratio: 2 })
  const slots = [slot(0, duration(s), s.service.videoMbps * 125000)]
  const r = playVideo(slots, units, 100)
  for (const frame of r.rows) if (frame.state !== 'censored') close(frame.delay!, 40)
  assert.equal(r.summary.missed, 0)
  const low = playVideo([slot(0, duration(s), s.service.videoMbps * 125000 - 1)], units, 40)
  assert.equal(low.summary.missed, low.summary.observed)
})
test('CSV export and validation retain key flags and payload, with no silent repair of partial data', () => {
  const s = preset()
  const a = makeUnits(s, { ...defaultVideo, fps: 29.97, gop: 24 })
  const b = readUnits(unitsCSV(a), duration(s))
  assert.equal(a.length, b.length)
  for (const [j, v] of b.entries()) {
    close(v.t, a[j].t, 1e-9)
    assert.equal(v.bytes, a[j].bytes)
    assert.equal(v.key, j % 24 === 0)
  }
  close(
    b.reduce((v, u) => v + u.bytes, 0),
    duration(s) * s.service.videoMbps * 125000,
    0.5001,
  )
  const h = 'time_s,size_bytes,key_frame\n'
  for (const body of [
    '0,4,0',
    '0,4,2',
    '0,-1,1',
    '0,4,1\n0,4,1',
    '0,4,1\n1,4,0',
    '0,,1',
    '0,6.1,1',
    '0,2,1\nNaN,3,0',
  ])
    assert.throws(() => readUnits(h + body, 1))
  assert.throws(() => makeUnits(s, { fps: 30, gop: 1.5, ratio: 2 }))
  assert.throws(() => playVideo([slot(0, 1, 100)], b.slice(0, 1), 5000))
  assert.throws(() => playVideo([slot(0.1, 1, 100)], b.slice(0, 1), 50))
})
test('Splitting rate cells does not change transmission or dependencies', () => {
  const a = [
    unit(0.009, 22),
    unit(0.04, 40, false),
    unit(0.195, 100, true),
    unit(0.303, 10, false),
    unit(0.67, 8, false),
  ]
  const slots = [slot(0, 0.15, 240), slot(0.15, 0.05, 0), slot(0.2, 0.5, 105), slot(0.7, 0.3, 425)]
  const divided = slots.flatMap(({ t, dt, rate }) =>
    Array.from({ length: 13 }, (_, i) => ({ t: t + (i * dt) / 13, dt: dt / 13, rate })),
  )
  const r = playVideo(slots, a, 140),
    q = playVideo(divided, a, 140)
  for (const [j, v] of r.rows.entries()) {
    close(v.transmitted, q.rows[j].transmitted)
    assert.equal(v.state, q.rows[j].state)
    close(v.delay ?? -1, q.rows[j].delay ?? -1)
  }
})
test('Paired examples separate the link deadline from the reference assumption', () => {
  const counts: number[] = []
  for (const key of ['short', 'long'] as const) {
    const s = pairedExample(key),
      r = run(s),
      units = makeUnits(s)
    const chain = compareVideo(s, r, units, 175, true),
      ind = compareVideo(s, r, units, 175, false)
    assert.equal(chain.low.summary.missed, ind.low.summary.missed)
    assert.ok(chain.low.summary.readable <= ind.low.summary.readable)
    assert.equal(ind.low.summary.chainLoss, 0)
    counts.push(chain.low.summary.missed)
    assert.throws(() => compareVideo({ ...s, direction: 'up' }, r, units, 175, false))
  }
  assert.ok(counts[1] > counts[0])
})
