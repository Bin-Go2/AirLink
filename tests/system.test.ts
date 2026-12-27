import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preset, presetNames, source } from '../src/engine/presets'
import { run, inspect, mapField, trial } from '../src/engine/simulation'
import { context } from '../src/engine/interference'
import { db, linear, fspl } from '../src/engine/math'
import { fineWindow, incidents, trialStats } from '../src/engine/diagnostics'
import { validate } from '../src/engine/validate'
import {
  fit,
  observations,
  parseCsv,
  trajectory,
  traceFile,
  importGeo,
  geoExport,
  csv,
} from '../src/engine/data'
import { syntheticFit, syntheticTrace, resultCSV, trackCSV, summaryJSON } from '../src/engine/exports'
import { demand, duration, policies } from '../src/engine/types'
import { spectrumFile } from '../src/engine/data'
import { syntheticSpectrum } from '../src/engine/exports'
const close = (a: number, b: number, e = 1e-8) =>
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < e, a + ' vs ' + b)
function short(i = 0) {
  const s = preset(i)
  s.track = s.track.slice(0, 2)
  s.track[1].t = 2.303
  s.stepMs = 20
  return s
}
test('all presets physically finite, capacity, traffic and snapshot conservation', () => {
  for (let i = 0; i < presetNames.length; i++) {
    const s = preset(i)
    s.stepMs = 100
    const r = run(s),
      ctx = context(s)
    assert.equal(r.path.length, Math.ceil(duration(s) * 10))
    assert.ok(!r.path.some((p) => p.inside))
    for (const p of policies) {
      const { summary: q, frames: f } = r[p],
        load = demand(s)
      assert.ok(q.outage >= 0 && q.outage <= 1 + 1e-9)
      assert.ok(q.p05 <= q.median && q.median <= q.p95)
      close(q.duration, duration(s))
      assert.ok(
        f.every(
          (z) =>
            Number.isFinite(z.sinr) &&
            Number.isFinite(z.effective) &&
            z.sinr <= z.snr + 1e-8 &&
            z.rate >= 0 &&
            z.rate <= z.capacity + 1e-8,
        ),
      )
      close(q.delivered + q.queued + q.lost * q.duration * load, q.duration * load)
      for (const k of [0, 34, Math.floor(f.length / 2), f.length - 1]) {
        const snap = inspect(s, f[k].band, f[k].t, ctx)
        close(snap.point.sinr, f[k].sinr)
        close(snap.point.effective, f[k].effective)
      }
    }
  }
})
test('last partial slot and fractional switching cost', () => {
  const s = short(5)
  s.service.holdMs = 0
  s.service.hysteresisDb = 0
  s.service.switchMs = 33
  s.sources[0].duty = 1
  const r = run(s),
    f = r.auto.frames
  close(f.at(-1)!.dt, 0.003)
  assert.equal(f[0].band, 0)
  assert.equal(f[1].band, 1)
  close(f[1].gap, 1)
  close(f[2].gap, 0.65)
  close(
    f.reduce((a, q) => a + q.dt * q.gap, 0),
    0.033,
  )
})
test('uplink uses its own hardware and traffic assumptions', () => {
  const s = short(4)
  s.direction = 'up'
  s.bands[0].groundEirp = 10
  s.bands[0].airGain = 5
  const t = inspect(s, 0, 0)
  close(t.point.signal, 15 - fspl(100, 2440))
  close(demand(s), s.service.commandMbps)
})
test('seed determinism and draw independence under adding a silent source', () => {
  const a = short(),
    b = structuredClone(a)
  b.sources.push({ ...source('silent', 'silent', 2456, 90, 2, 1), active: false })
  const x = run(a).auto.frames
  assert.deepEqual(x, run(b).auto.frames)
  assert.deepEqual(x, run(a).auto.frames)
  b.seed++
  assert.notEqual(x[0].signal, run(b).auto.frames[0].signal)
})
test('disabling concurrent users preserves S exactly and can only improve fixed-band SINR', () => {
  const a = short(),
    b = structuredClone(a)
  b.sources = []
  const x = run(a),
    y = run(b)
  for (const p of ['low', 'high'] as const)
    for (let j = 0; j < x.path.length; j++) {
      const f = x[p].frames[j],
        g = y[p].frames[j]
      close(f.signal, g.signal)
      assert.ok(f.sinr <= g.sinr + 1e-9)
    }
})
test('adaptive scheduler is causal, not aware of later changes to measured power', () => {
  const a = short(4),
    b = structuredClone(a)
  for (const s of [a, b])
    s.traces[0] = {
      name: 'ref',
      center: 2440,
      bw: 20,
      direction: 'down',
      points: [
        { t: 0, signal: -40 },
        { t: 1, signal: s === a ? -42 : -125 },
        { t: 3, signal: -51 },
      ],
    }
  const x = run(a).auto.frames,
    y = run(b).auto.frames
  assert.deepEqual(x.slice(0, 50), y.slice(0, 50))
  assert.equal(x[50].band, y[50].band)
  assert.equal(x[50].mcs, y[50].mcs)
  assert.notEqual(x.at(-1)!.band, y.at(-1)!.band)
})
test('calibrated trace replaces inputs once and honors bandwidth/direction and bounds', () => {
  const s = short()
  const text =
    'time_s,direction,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm\n0.25,down,2437,20,-54,-65\n1.5,down,2437,20,-60,-62'
  s.traces[0] = traceFile(text, 'test', s, 0)
  const d = inspect(s, 0, 0.5)
  close(d.point.sinr, 11)
  close(d.point.effective, 11)
  close(d.point.signal, -54)
  assert.ok(d.sources.every((a) => !a.active))
  assert.equal(inspect(s, 0, 0.15).point.external, false)
  assert.equal(inspect(s, 0, 1.53).point.external, false)
  close(inspect(s, 0, 1.5).point.sinr, 2)
  s.bands[0].bw = 10
  assert.equal(inspect(s, 0, 1).point.external, false)
  assert.ok(run(s).warnings.some((z) => z.includes('未启用')))
})
test('bad input, incompatible traces and ambiguous RSSI are rejected', () => {
  const s = short()
  assert.throws(
    () => traceFile('time_s,freq_mhz,bw_mhz,direction,rssi_dbm\n0,2437,20,down,-51', 'a', s, 0),
    /RSSI/,
  )
  assert.throws(() => traceFile(syntheticTrace(s, 1), 'x', s, 0), /频率或带宽/)
  assert.throws(() => observations('distance_m,freq_mhz,rssi_dbm\n40,2440,-73'), /RSSI/)
  assert.throws(() => parseCsv('x,y\n1,"abc'), /引号/)
  assert.throws(() => parseCsv('x,x\n1,2'), /重复/)
  assert.throws(() => parseCsv('x,y\n1,2,3'), /列数/)
  s.track[1].t = 0
  assert.throws(() => validate(s), /递增/)
  s.track[1].t = 19
  s.bands[0].center = 2400
  assert.throws(() => validate(s), /中心频率/)
  s.bands[0].center = 2440
  s.sources[1].duty = -0.01
  assert.throws(() => validate(s), /占空比/)
})
test('measured path loss replacement excludes calculated path effects', () => {
  const s = short(4)
  s.traces[0] = traceFile(
    'time_s,direction,freq_mhz,bw_mhz,path_loss_db\n0,down,2440,20,99\n50,down,2440,20,99',
    'ref',
    s,
    0,
  )
  const point = inspect(s, 0, 1).point
  close(point.signal, -80)
  close(point.loss, 99)
  close(point.fading, 0)
})
test('fit recovers planted values, test set untouched despite extreme validation rows', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    d: 10 + i,
    f: 2440,
    pl: fspl(10 + i, 2440) + 4 + 6 * Math.log10((10 + i) / 100),
  }))
  const a = fit(rows, 'sample')
  close(a.calibration.bias100, 4)
  close(a.calibration.exponent, 2.6)
  close(a.rmse, 0)
  rows[90].pl += 30
  const z = fit(rows, 'sample')
  close(z.rmse, Math.sqrt(30))
  close(z.calibration.bias100, 4)
  const b = fit(observations(syntheticFit()), 'sample')
  assert.equal(b.train, 80)
  assert.equal(b.test, 40)
  assert.ok(b.rmse < b.baseRMSE)
})
test('absolute power fitting uses provided EIRP, RX gain and loss exactly', () => {
  const data = observations(
    'distance_m,freq_mhz,signal_dbm,eirp_dbm,rx_gain_dbi,misc_loss_db\n105,2440,-69,18,2,1',
  )
  close(data[0].pl, 88)
})
test('GeoJSON topology, file names, quoted CSV and trajectory round-trip', () => {
  const s = preset()
  const a = importGeo(JSON.stringify(geoExport(s)), s)
  assert.deepEqual(a.track, s.track)
  assert.deepEqual(
    a.obstacles.map((o) => o.polygon),
    s.obstacles.map((o) => o.polygon),
  )
  assert.deepEqual(trajectory(trackCSV(s)), s.track)
  assert.deepEqual(
    parseCsv(
      csv([
        ['name', 'value'],
        ['a,"b"', 17],
      ]),
    ),
    [{ name: 'a,"b"', value: '17' }],
  )
  assert.ok(csv([['name'], ['=2+3']]).includes("'=2+3"))
  const local = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'ground' },
        geometry: { type: 'Point', coordinates: [115, 30] },
      },
      {
        type: 'Feature',
        properties: { speed_mps: 10 },
        geometry: {
          type: 'LineString',
          coordinates: [
            [115, 30, 20],
            [115.001, 30, 25],
          ],
        },
      },
    ],
  }
  const r = importGeo(JSON.stringify(local), s)
  close(r.track[1].x, 96.4055, 0.001)
  close(r.ground.x, 0)
  Object.assign(local.features[0].properties, { height_m: 3.6 })
  close(importGeo(JSON.stringify(local), s).ground.z, 3.6)
  Object.assign(local.features[1].properties, { yaw_deg: [0] })
  assert.throws(() => importGeo(JSON.stringify(local), s), /yaw_deg/)
  Object.assign(local.features[1].properties, { yaw_deg: [0, 90], speed_mps: 0 })
  assert.throws(() => importGeo(JSON.stringify(local), s), /speed_mps/)
})
test('Free-space field agrees with a time series, including 1 m invalidation mask', () => {
  const s = short(4)
  const a = mapField(s, { x: -50, y: -50, z: 1.6, w: 200, h: 100, band: 0, nx: 2, ny: 1 }, 'sinr')
  assert.ok(Number.isNaN(a.values[0]))
  close(a.values[1], inspect(s, 0, 0).point.sinr)
})
test('CSV and JSON exports preserve units, infinity semantics and full rows', () => {
  const s = short(4),
    r = run(s)
  const a = parseCsv(resultCSV(r, s))
  assert.equal(a.length, r.path.length)
  assert.equal(a[0].interference_dbm, '-Inf')
  assert.equal(JSON.parse(summaryJSON(s, r)).summary.low.avgI, '-Inf')
})
test('incidents, local high-resolution diagnostics and Monte Carlo quantiles', () => {
  const s = short()
  s.service.videoMbps = 200
  const x = run(s).auto,
    events = incidents(s, x)
  assert.equal(events.length, 1)
  close(events[0].duration, duration(s))
  const win = fineWindow(s, 0, 1)
  assert.equal(win.length, 800)
  close(win[400].signal, x.frames[50].band === 0 ? x.frames[50].signal : inspect(s, 0, 1).point.signal)
  const m = trialStats([trial(s, 1), trial(s, 2), trial(s, 3)], 'low', 'meanRate')
  assert.ok(m.p95 >= m.p50 && m.p50 >= m.p05 && m.se >= 0)
})
test('spectrum integration preserves I+N, subtracts the receiver floor and rejects overlaps', () => {
  const s = short(4)
  const header = 'time_s,direction,bin_center_mhz,bin_width_mhz,psd_dbm_hz\n'
  const data = header + '0,down,2435,10,-135\n0,down,2445,10,-150\n4,down,2435,10,-135\n4,down,2445,10,-150'
  s.traces[0] = spectrumFile(data, 'sweep', s, 0)
  const z = inspect(s, 0, 0)
  const den = db(1e7 * (linear(-135) + linear(-150)))
  close(z.point.signal - z.point.sinr, den)
  assert.ok(z.tones[0].i > z.tones.at(-1)!.i + 14)
  assert.ok(z.point.effective > z.point.sinr)
  assert.throws(() => spectrumFile(data.replace('2435,10', '2435,11'), 'bad', s, 0), /缺口或重复/)
  assert.throws(() => spectrumFile(data.replace('2435,10', '2435,9'), 'bad', s, 0), /缺口或重复/)
  const tr = spectrumFile(syntheticSpectrum(s), 'synthetic', s, 0)
  assert.equal(tr.points.length, 81)
})
