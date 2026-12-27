import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset } from '../src/engine/presets'
import { holdout, residuals } from '../src/engine/holdout'
import { run } from '../src/engine/simulation'
import { parseCsv } from '../src/engine/data'

const header = 'time_s,duration_s,direction,freq_mhz,bw_mhz,'
const vin = header + 'signal_dbm,i_plus_n_dbm,decoded\n'
function short() {
  const s = preset()
  s.track = s.track.slice(0, 2)
  s.track[1].t = 0.11
  s.stepMs = 20
  return s
}
function close(a: number | undefined, b: number, tol = 1e-7) {
  assert.ok(a !== undefined && Math.abs(a - b) < tol, String(a) + ' != ' + b)
}
test('Observed dual-band windows use the recorded channel and integrate powers before taking logs', () => {
  const s = short(),
    r = run(s)
  const check = holdout(s, vin + '0,0.11,down,2437,20,-72,-88,1\n0,0.11,down,5789.5,20,-82,-91,1')
  for (const k of [0, 1] as const) {
    const frames = r[k ? 'high' : 'low'].frames
    const avg = (key: 'signal' | 'interference' | 'noise') =>
      frames.reduce((n, f) => n + 10 ** (f[key] / 10) * f.dt, 0) / 0.11
    const q = check.rows[k].pred
    close(q.signal_dbm, 10 * Math.log10(avg('signal')))
    close(q.sinr_db, 10 * Math.log10(avg('signal') / (avg('noise') + avg('interference'))))
    assert.equal(check.rows[k].partial, false)
  }
  assert.equal(check.rows[0].obs.sinr_db, 16)
  assert.equal(check.rows[1].obs.sinr_db, 9)
  assert.equal(check.summary.groups.low.count, 1)
  assert.equal(check.summary.groups.high.count, 1)
})
test('A held-out observation never becomes a replay and does not alter the input scene', () => {
  const s = short(),
    text = vin + '0,0.11,down,2437,20,-15,-80,1'
  const reference = holdout(s, text)
  s.traces[0] = {
    center: 2437,
    bw: 20,
    direction: 'down',
    name: 'trap',
    points: [0, 0.11].map((t) => ({ t, signal: -15, disturbance: -80 })),
  }
  const old = structuredClone(s)
  const check = holdout(s, text)
  assert.equal(check.summary.bypassed, 1)
  assert.deepEqual(check.rows, reference.rows)
  assert.ok(Math.abs(check.rows[0].pred.signal_dbm! + 15) > 25)
  assert.deepEqual(s, old)
})
test('Partial slots preserve the true ON window and a zero-I comparison is flagged', () => {
  const s = short()
  s.sources = s.sources.slice(0, 1)
  s.sources[0].windows = [[0.01, 0.02]]
  const h = header + 'interference_dbm\n'
  const r = holdout(s, h + '0,0.01,down,2437,20,-83\n0.01,0.01,down,2437,20,-83')
  const both = holdout(s, h + '0,0.02,down,2437,20,-83')
  assert.equal(r.rows[0].pred.interference_dbm, -Infinity)
  close(r.rows[1].pred.interference_dbm, both.rows[0].pred.interference_dbm! + 10 * Math.log10(2))
  const stat = r.summary.groups.all.stats.find((x) => x.key === 'interference_dbm')!
  assert.equal(stat.zero, 1)
  assert.equal(stat.n, 1)
  assert.equal(r.summary.groups.all.partial, 2)
  const csv = parseCsv(residuals(s, r))
  assert.equal(csv[0].predicted_interference_dbm, '-Inf')
  assert.equal(csv[0].error_interference_db, '')
})
test('Independent I and N add in linear units; conflicting background or SINR cannot silently override them', () => {
  const s = short()
  const h = header + 'signal_dbm,interference_dbm,noise_dbm,i_plus_n_dbm,sinr_db\n'
  const row = '0,0.01,down,2437,20,-70,-91,-91,'
  const q = holdout(s, h + row + ',').rows[0]
  close(q.obs.i_plus_n_dbm, -91 + 10 * Math.log10(2))
  close(q.obs.sinr_db, 21 - 10 * Math.log10(2))
  assert.throws(() => holdout(s, h + row + '-93,'), /冗余/)
  assert.throws(() => holdout(s, h + row + ',8'), /SINR/)
})
test('No power data on a failed decode stays in the denominator but never contributes a synthetic error', () => {
  const s = short()
  const result = holdout(
    s,
    vin + '0,0.02,down,2437,20,,,0\n0.02,0.02,down,2437,20,-100,-90,0\n0.04,0.02,down,2437,20,-70,-90,',
  )
  const a = result.summary.groups.all
  assert.equal(a.known, 2)
  assert.equal(a.failed, 2)
  assert.equal(a.blank, 1)
  assert.equal(a.stats[0].n, 2)
  assert.equal(a.hit + a.miss, 1)
  assert.equal(a.alarm + a.ok, 1)
  assert.equal(
    result.summary.groups.clear.count +
      result.summary.groups.blocked.count +
      result.summary.groups.mixed.count,
    3,
  )
  assert.throws(() => holdout(s, vin + '0,0.01,down,2437,20,,,1'), /标 decoded/)
})
test('Independent windows reject out-of-bounds times, uncalibrated RSSI, band errors, overlap and wrong direction', () => {
  const s = short()
  for (const row of [
    '0,0,down,2437,20',
    '0.10,0.02,down,2437,20',
    '0,0.02,up,2437,20',
    '0,0.02,down,2437,40',
    '0,0.02,down,2422,20',
    '-1,0.02,down,2437,20',
  ]) {
    assert.throws(() => holdout(s, vin + row + ',-70,-90,1'))
  }
  assert.throws(() => holdout(s, header + 'rssi_dbm\n0,0.02,down,2437,20,-70'), /RSSI/)
  assert.throws(
    () => holdout(s, vin + '0,0.02,down,2437,20,-70,-90,1\n0.01,0.02,down,2437,20,-70,-90,1'),
    /重叠/,
  )
  assert.throws(() => holdout(s, vin + '0,0.02,down,2437,20,-70,-90,NaN'), /decoded/)
})
test('Injected measurement errors are recovered with the prediction-minus-measurement sign and a synthetic label', () => {
  const s = short(),
    a = holdout(s)
  const r = holdout(s, a.sample)
  assert.deepEqual(a.summary, r.summary)
  assert.equal(a.summary.synthetic, true)
  const noise = r.summary.groups.all.stats.find((k) => k.key === 'noise_dbm')!
  close(noise.bias, -0.4)
  close(noise.rmse, 0.4)
  assert.equal(parseCsv(residuals(s, r)).length, a.rows.length)
})
