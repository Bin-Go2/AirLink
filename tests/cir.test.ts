import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset } from '../src/engine/presets'
import { inspect } from '../src/engine/simulation'
import { cirFile, spectrumFile, traceFile, complementary, joinTraces } from '../src/engine/data'
import { syntheticCIR, syntheticSpectrum, syntheticTrace } from '../src/engine/exports'
import { db, linear } from '../src/engine/math'
const close = (a: number, b: number, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b)
const dual =
  'time_s,direction,freq_mhz,bw_mhz,signal_dbm,delay_ns,h_re,h_im\n' +
  '0,down,2437,20,-75,50,1,0\n0,down,2437,20,-75,0,1,0\n' +
  '2,down,2437,20,-80,0,0,1'
test('CIR has uniform scale invariance, known spectral shape and RMS delay', () => {
  const s = preset()
  s.traces[0] = cirFile(dual, 'a', s, 0)
  const a = inspect(s, 0, 1.5)
  close(a.point.signal, -75)
  close(a.point.rmsNs, 25)
  close(db(a.tones.reduce((v, x) => v + linear(x.s), 0)), -75)
  for (const x of a.tones)
    close(x.re * x.re + x.im * x.im, 1 + Math.cos(2 * Math.PI * (x.freq - 2437) * 0.05))
  for (const q of s.traces[0].points)
    q.taps!.forEach((v) => {
      v[1] *= 7
      v[2] *= 7
    })
  const b = inspect(s, 0, 1.5)
  b.tones.forEach((x, i) => close(a.tones[i].s, x.s))
  close(inspect(s, 0, 2).point.signal, -80)
  assert.equal(inspect(s, 0, 2.01).point.external, false)
})
test('replay rejects mixed reference power, duplicate delays, wrong tuning, missing phase and zero energy', () => {
  const s = preset()
  for (const txt of [
    dual.replace('-75', '-77'),
    dual.replace('50,1,0', '0,1,0'),
    dual.replace('2437', '2439'),
    dual.replace('h_im', 'power'),
    dual.replace('0,0,1', '0,0,0'),
  ])
    assert.throws(() => cirFile(txt, 'x', s, 0))
})
test('causal merge of a CIR and measured spectrum holds past values only on their intersection', () => {
  const s = preset()
  const a = cirFile(dual, 'cir', s, 0),
    b = spectrumFile(syntheticSpectrum(s), 'psd', s, 0)
  assert.ok(complementary(a, b))
  assert.ok(!complementary(a, a))
  assert.throws(() => joinTraces(a, a, s, 0))
  const c = joinTraces(b, a, s, 0)
  assert.deepEqual(
    c.points.map((p) => p.t),
    [0, 123 / 80, 2],
  )
  s.traces[0] = c
  const z = inspect(s, 0, 1.7)
  close(z.point.signal, -75)
  close(z.point.rmsNs, 25)
  close(db(linear(z.point.interference) + linear(z.point.noise)), b.points[1].disturbance!)
  assert.equal(z.sources.filter((x) => x.active).length, 0)
  const d = traceFile(syntheticTrace(s), 'total', s, 0)
  assert.ok(complementary(a, d))
  d.points = d.points.slice(20)
  assert.throws(() => joinTraces(d, a, s, 0))
})
test('synthetic CIR is valid for both directions and large and small bandwidth grids', () => {
  const s = preset(4)
  s.direction = 'up'
  for (const n of [8, 64] as const) {
    s.channel.bins = n
    s.traces[1] = cirFile(syntheticCIR(s, 1), 'ex', s, 1)
    const z = inspect(s, 1, 0)
    close(z.point.signal, -68)
    assert.equal(z.point.externalTaps, true)
    assert.equal(z.tones.length, n)
  }
})
