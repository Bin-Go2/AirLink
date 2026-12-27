import { test } from 'node:test'
import assert from 'node:assert/strict'
import { background, difference, gateFile, gateTraceCSV, sampleGates } from '../src/engine/gates'
import { preset } from '../src/engine/presets'
import { db, linear } from '../src/engine/math'
import { traceFile } from '../src/engine/data'
import { inspect } from '../src/engine/simulation'

const close = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-7, x + ' != ' + y)
test('Calibrated matched windows recover actual power components and SINR in linear units', () => {
  const x = difference(db(14e-8), db(3e-8), -80, 0)
  close(x.signal!, db(11e-8))
  close(x.interference, db(2e-8))
  close(x.gamma!, db(11 / 3))
  close(x.minGamma, x.gamma!)
  close(x.maxGamma, x.gamma!)
  assert.equal(x.status, 'ok')
})
test('A worst-case bound on each reading encloses the full admissible signal and ratio', () => {
  const x = difference(-70, -73, -80, 1)
  assert.equal(x.status, 'ok')
  for (let i = -10; i <= 10; i++)
    for (let j = -10; j <= 10; j++) {
      const p = linear(-70 + i / 10),
        b = linear(-73 + j / 10)
      const v = db(p - b),
        g = db((p - b) / b)
      assert.ok(v >= x.minSignal - 1e-8 && v <= x.maxSignal + 1e-8)
      assert.ok(g >= x.minGamma - 1e-8 && g <= x.maxGamma + 1e-8)
    }
  assert.equal(difference(-72, -73, -80, 0.5).status, 'unresolved')
  assert.equal(difference(-74, -73, -80, 0.1).status, 'unstable_background')
  assert.equal(difference(-50, -85, -80, 1).status, 'noise_mismatch')
  assert.equal(difference(-70, -79.9, -80, 0.2).iResolved, false)
})
test('Paired CSV import preserves the receiver plane on both bands and replays without double counting', () => {
  const s = preset()
  for (const i of [0, 1] as const) {
    const d = gateFile(sampleGates(s, i), 'synthetic-gates', s, i, 0.5)
    assert.equal(d.ok, 301)
    assert.ok(d.trace)
    const tr = traceFile(gateTraceCSV(d.trace), 'reimport', s, i)
    s.traces[i] = tr
    const p = inspect(s, i, 0).point
    close(p.snr, 26)
    close(p.inr, 2)
    close(p.sinr, d.points[0].gamma!)
    close(p.noise, background(s, i))
  }
})
test('Unresolved windows remain visible and cannot silently be replayed as valid measurements', () => {
  const s = preset(),
    h = 'time_s,direction,freq_mhz,bw_mhz,total_on_dbm,total_off_dbm\n'
  const t = h + '0,down,2437,20,-76,-80\n1,down,2437,20,-79.4,-80'
  const out = gateFile(t, 'sample', s, 0, 1)
  assert.equal(out.ok, 1)
  assert.equal(out.trace, undefined)
  assert.equal(out.points[1].minGamma, -Infinity)
  for (const txt of [
    t.replace('2437', '2412'),
    t.replace('down', 'up'),
    t.replace('1,down', '0,down'),
    t.replace('-76', ''),
  ]) {
    assert.throws(() => gateFile(txt, 'sample', s, 0, 1))
  }
})
