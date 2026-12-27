import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset } from '../src/engine/presets'
import { run, inspect } from '../src/engine/simulation'
import { attribution } from '../src/engine/attribution'
import { refine } from '../src/engine/refinement'
import { db, linear } from '../src/engine/math'
import { fineWindow } from '../src/engine/diagnostics'

function burst(withPsd = false) {
  const s = preset(5)
  s.stepMs = 20
  s.track[1].t = 1
  s.service.threshold = 5
  const { bw, center } = s.bands[0]
  const points = [
    [0, -84],
    [0.006, -54],
    [0.0068, -84],
    [0.02, -54],
    [0.023, -84],
    [1, -84],
  ].map(([t, d]) => ({
    t,
    signal: -65,
    disturbance: d,
    spectrum: withPsd
      ? [[center - bw / 2, center + bw / 2, d - db(bw * 1e6)] as [number, number, number]]
      : undefined,
  }))
  s.traces[0] = { name: '0.8 and 3 ms', bw, center, direction: 'down', points }
  return s
}
function close(x: number, y: number, tol = 1e-8) {
  assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y)
}
test('An 800 µs burst entirely inside a 20 ms reporting slot affects RF and service before averaging', () => {
  const s = burst(),
    q = inspect(s, 0, 0)
  assert.equal(q.states.length, 3)
  q.states.forEach((st, i) => close(st.weight, [0.3, 0.04, 0.66][i]))
  close(q.point.outage, 0.04)
  close(q.point.sinr, -65 - db(0.96 * linear(-84) + 0.04 * linear(-54)))
  close(q.point.capacity, 20 * (0.96 * Math.log2(1 + linear(19)) + 0.04 * Math.log2(1 + linear(-11))))
  close(inspect(s, 0, 0.02).point.outage, 0.15)
  const v = run(s).low
  close(v.summary.outage, 0.0038)
  const a = attribution(
    s,
    v.frames.map((f) => f.band),
  )
  close(a.weakS, 0)
  close(a.interferenceS, 0.0038)
  close(a.components.find((c) => c.external)!.shareS, 0.0038)
  assert.ok(q.sources.every((x) => !x.active))
  const f = refine(s, 7)
  for (const k of ['avgI', 'meanRate', 'outage', 'meanCapacity'] as const) close(f.low[k], v.summary[k], 1e-6)
  const fine = fineWindow(s, 0, 0, 20, 0.2)
  assert.equal(fine.filter((x) => x.sinr < 5).length, 4)
})
test('A time-varying flat power spectrum and a calibrated integrated trace give the same powers', () => {
  const p = inspect(burst(true), 0, 0),
    q = inspect(burst(), 0, 0)
  close(p.point.interference, q.point.interference)
  close(p.point.effective, q.point.effective)
  close(p.point.outage, 0.04)
  close(p.tones.reduce((s, t) => s + linear(t.i), 0) / linear(q.point.interference), 1)
})
test('Replay gives distinct results for identical energy but different burst statistics', () => {
  const a = burst(),
    b = burst()
  for (const row of b.traces[0]!.points) row.disturbance = db(0.96 * linear(-84) + 0.04 * linear(-54))
  const p = inspect(a, 0, 0),
    q = inspect(b, 0, 0)
  close(p.point.sinr, q.point.sinr)
  close(q.point.outage, 1)
  assert.ok(p.point.capacity > q.point.capacity)
})

import { traceFile, spectrumFile, joinTraces } from '../src/engine/data'
import { traceAt } from '../src/engine/channel'
import { validate } from '../src/engine/validate'
test('Interval metadata preserves its own noise floor and stops before the next slot, including on a joined trace', () => {
  const s = burst()
  const { center: c, bw: w } = s.bands[0]
  const input =
    'time_s,direction,freq_mhz,bw_mhz,i_plus_n_dbm,rx_noise_dbm,end_exclusive\n' +
    [0, 0.025, 0.04].map((x, i) => [x, 'down', c, w, i ? -65 : -100, -100, 1].join(',')).join('\n')
  const t = traceFile(input, 'interval', s, 0)
  s.traces[0] = t
  close(inspect(s, 0, 0).point.noise, -100)
  assert.ok(inspect(s, 0, 0).point.interference < -250)
  close(
    inspect(s, 0, 0.02).point.sinr,
    inspect(s, 0, 0.02).point.signal - db(0.25 * linear(-100) + 0.75 * linear(-65)),
  )
  assert.ok(traceAt(s, 0, 0.0399))
  assert.equal(traceAt(s, 0, 0.04), undefined)
  const a = traceFile(
    'time_s,direction,freq_mhz,bw_mhz,signal_dbm\n' + [0, 0.08].map((x) => [x, 'down', c, w, -70]).join('\n'),
    's',
    s,
    0,
  )
  const joined = joinTraces(a, t, s, 0)
  s.traces[0] = joined
  close(inspect(s, 0, 0).point.sinr, 30)
  assert.equal(inspect(s, 0, 0.04).point.externalInterference, false)
  assert.equal(joinTraces(t, a, s, 0).referenceNoise, -100)
  assert.throws(() => traceFile(input.replace('0.04,', '0.037,'), 'unaligned', s, 0), /对齐/)
  assert.throws(() => traceFile(input.replace('-100,1', '-98,1'), 'change', s, 0), /一个接收噪声/)
  assert.throws(() => traceFile(input.replace('-100,-100', '-101,-100'), 'low', s, 0), /不低于/)
  s.stepMs = 7
  assert.throws(() => validate(s), /对齐/)
})
test('PSD interval metadata uses the same noise once and a half-open endpoint', () => {
  const s = burst()
  const { center: c, bw: w } = s.bands[0]
  const input =
    'time_s,direction,bin_center_mhz,bin_width_mhz,psd_dbm_hz,rx_noise_dbm,end_exclusive\n' +
    [0, 0.02].map((t) => [t, 'down', c, w, -90 - db(w * 1e6), -94, 1].join(',')).join('\n')
  s.traces[0] = spectrumFile(input, 'measured PSD', s, 0)
  const q = inspect(s, 0, 0).point
  close(q.noise, -94)
  close(q.sinr, q.signal + 90)
  close(q.interference, db(linear(-90) - linear(-94)))
  assert.equal(traceAt(s, 0, 0.02), undefined)
})
