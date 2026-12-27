import { test } from 'node:test'
import assert from 'node:assert/strict'
import { db, linear, wavelength, noiseMw, fspl, mean, hash } from '../src/engine/math'
import {
  airLoss,
  interpolate,
  groundLoss,
  profile,
  prepare,
  spans,
  fresnel,
  knifeLoss,
} from '../src/engine/geometry'
import { activity, activityPlan, weights } from '../src/engine/interference'
import { fieldGenerator, transfer, reflection, urbanExcess } from '../src/engine/channel'
import { waypoint, preset, box, source } from '../src/engine/presets'
import { inspect } from '../src/engine/simulation'
import { constellation } from '../src/engine/diagnostics'
import { MCS, threshold, bler } from '../src/engine/service'
const close = (a: number, b: number, e = 1e-8) =>
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < e, a + ' vs ' + b + ' tol ' + e)
const xy = (x: number, y: number, z = 2) => ({ x, y, z })
test('P.525 free-space loss and fixed EIRP frequency penalty', () => {
  close(fspl(1000, 2400), 100.05201, 0.0001)
  close(fspl(1000, 5800), 107.716, 0.001)
  close(fspl(1000, 5800) - fspl(1000, 2400), 20 * Math.log10(58 / 24))
  close(fspl(500, 2440) - fspl(250, 2440), 6.020599913)
})
test('kTB in mW, T0 reference, noise figure, external temperature', () => {
  close(db(noiseMw(20, 6)), -94.964887, 0.0001)
  close(db(noiseMw(40, 6)) - db(noiseMw(20, 6)), 3.01029995664)
  close(noiseMw(10, 0, 500) / noiseMw(10, 0, 250), 2)
  close((noiseMw(10, 3, 350) - noiseMw(10, 3, 250)) * 1e12, 13.80649)
})
test('no interference means -Infinity dBm and exact SNR, total tone powers sum to wideband', () => {
  const s = preset(4),
    d = inspect(s, 0, 60)
  close(d.point.signal, 19 - fspl(1000, 2440))
  assert.equal(d.point.interference, -Infinity)
  close(d.point.sinr, d.point.snr)
  close(d.point.effective, d.point.sinr)
  close(d.point.capacity, 20 * Math.log2(1 + linear(d.point.sinr)))
  for (const [col, key] of [
    ['s', 'signal'],
    ['n', 'noise'],
  ] as const)
    close(db(d.tones.reduce((x, t) => x + linear(t[col]), 0)), d.point[key])
})
test('P.526 4.1 dominant knife, clear path, roof endpoint', () => {
  close(knifeLoss(0), 6.03285, 0.001)
  close(knifeLoss(1), 13.9257, 0.002)
  assert.equal(knifeLoss(-0.78), 0)
  close(fresnel(1000, 0.5, 0.125), Math.sqrt(31.25))
  const a = xy(0, 0),
    b = xy(100, 0),
    g = profile(a, b, prepare([box('r', 'r', 50, -1, 1, 2, 2)]))
  assert.equal(g.blocked, true)
  close(g.nuFactor, 0)
  assert.ok(!profile(a, b, prepare([box('r', 'r', 50, 1, 1, 2, 200)])).blocked)
  assert.ok(profile(a, b, prepare([box('r', 'r', -2, -1, 5, 2, 3)])).inside)
})
test('nonconvex footprints and partial foliage intersection', () => {
  const poly = [xy(10, -1), xy(20, -1), xy(20, 3), xy(40, 3), xy(40, -1), xy(60, -1), xy(60, 9), xy(10, 9)]
  assert.deepEqual(spans(xy(0, 0), xy(100, 0), poly), [
    [0.1, 0.2],
    [0.4, 0.6],
  ])
  const q = profile(xy(0, 0, 1), xy(100, 0, 11), prepare([box('a', 'forest', 10, -4, 50, 8, 5, 'trees')]))
  close(q.foliageM, Math.hypot(30, 3))
  assert.equal(q.blocked, false)
})
test('motion interpolates wrap-around yaw and geometric Doppler has sign', () => {
  const t = [waypoint(0, 0, 0, 2, 359), waypoint(10, 100, 0, 2, 1)]
  const p = interpolate(t, 5)
  close(p.yaw, 0)
  close(p.speed, 10)
  const s = preset(4)
  s.track = t
  s.ground.z = 2
  close(inspect(s, 0, 5).budget.doppler, -10 / wavelength(2440))
  s.track[1].x = -10
  s.track[0].x = 90
  close(inspect(s, 0, 5).budget.doppler, 10 / wavelength(2440))
})
test('ground tracking and 3dB beamwidth, polarization floor', () => {
  const s = preset(),
    a = s.antenna
  a.pointing = 'fixed'
  a.elevation = 0
  a.azimuth = 0
  a.hpbw = 90
  close(groundLoss(a, xy(0, 0), xy(1, 1), xy(1, 1)), 3)
  a.pointing = 'track'
  close(groundLoss(a, xy(0, 0), xy(1, 1), xy(1, 1)), 0)
  const p = interpolate([waypoint(0, 100, 0, 2, 90, 0, 90), waypoint(10, 100, 0, 2, 90, 0, 90)], 5)
  close(airLoss(a, p, xy(0, 0)).polar, a.polFloor)
})
test('TE/TM reflection: normal incidence, Brewster null, passive medium', () => {
  const c = preset().channel
  c.groundEps = 4
  c.conductivity = 0
  c.roughness = 0
  close(reflection(c, 2440, 1).re, 1 / 3)
  close(reflection(c, 2440, 1 / Math.sqrt(5)).re, 0)
  c.polarization = 'TE'
  close(reflection(c, 2440, 1).re, -1 / 3)
  c.conductivity = 0.9
  for (let j = 0; j <= 100; j++) {
    const a = reflection(c, 5800, j / 100)
    assert.ok(Math.hypot(a.re, a.im) <= 1 + 1e-8)
  }
})
test('coherent transfer, known cancellation and phase ramp, finite bandwidth sinc', () => {
  const paths = [
    { label: 'a', re: 1, im: 0, delayNs: 0, doppler: 0 },
    { label: 'b', re: -1, im: 0, delayNs: 0, doppler: 0 },
  ]
  close(transfer(paths, 20, 16).avg, 0)
  paths[1].delayNs = 50
  close(transfer(paths, 20, 16).avg, 2)
  paths[1].delayNs = 12.5
  close(transfer(paths, 20, 64).avg, 2 - (2 * Math.sin(Math.PI / 4)) / (Math.PI / 4), 6e-5)
})
test('two ray reflection uses slant difference; blockage suppresses reflection', () => {
  const s = preset(2),
    x = inspect(s, 0, 0),
    d = x.geometry.horizontal
  assert.equal(x.paths.length, 2)
  close(x.paths[1].delayNs, ((Math.hypot(d, 18.6) - Math.hypot(d, 15.4)) * 1e9) / 299792458)
  s.obstacles = [box('hi', 'tower', 10, -5, 6, 8, 35)]
  const y = inspect(s, 0, 0)
  assert.equal(y.paths.length, 1)
  assert.ok(y.budget.diffraction > 6)
})
test('shadow field repeatability, variance and exponential spatial correlation', () => {
  const cases = Array.from({ length: 1400 }, (_, k) => {
    const field = fieldGenerator(hash(k, 'shadow'), 20)
    return [field(xy(0, 0)), field(xy(20, 0)), field(xy(0, 0))]
  })
  close(mean(cases.map((v) => v[0] ** 2)), 1, 0.09)
  close(mean(cases.map((v) => v[0] * v[1])), Math.exp(-1), 0.075)
  assert.ok(cases.every((q) => q[0] === q[2]))
})
test('SC never selects a weaker branch; identical branches have no diversity gain', () => {
  const s = preset()
  for (const corr of [0.3, 1]) {
    s.antenna.corr = corr
    for (const t of [0, 15, 45, 90]) {
      s.antenna.branches = 1
      const a = inspect(s, 0, t)
      s.antenna.branches = 4
      const b = inspect(s, 0, t)
      assert.ok(b.point.signal >= a.point.signal - 1e-10)
      if (corr === 1) close(b.point.signal, a.point.signal)
    }
  }
})
test('empirical urban regression formula matches stored benchmark features', () => {
  const u = urbanExcess(2400, 100, 0, true, 2, 10)
  close(u, 0.83046875 + 2 * 2.173280508 + 2.567116056 * Math.log(2))
  close(urbanExcess(2400, 100, 0, false, 0, 0), -1.963136686)
})
test('frequency coupling on shoulders, co-channel, partial, distant, cross-band', () => {
  const s = preset(4),
    b = s.bands[0],
    x = source('a', 'a', 2440, 0, 0, 1)
  x.leakageDb = 30
  const coupling = () => weights(x, b, 16, 120).total
  close(coupling(), 0.999)
  x.center = 2450
  close(coupling(), 0.49975)
  x.center = 2460
  close(coupling(), 0.0005)
  x.center = 2480
  assert.ok(coupling() < 1e-10)
  x.center = 5800
  assert.equal(coupling(), 0)
})
test('two equal emitters add in mW; spectral powers integrate to actual S / I / N', () => {
  const s = preset(4),
    src = source('a', 'a', 2440, 40, 200, 1)
  s.sources = [src]
  const a = inspect(s, 0, 2)
  s.sources.push({ ...src, id: 'b' })
  const b = inspect(s, 0, 2)
  close(b.point.interference - a.point.interference, 3.01029995664)
  close(b.point.sinr, b.point.signal - db(linear(b.point.interference) + linear(b.point.noise)))
  close(b.point.interference, db(b.tones.reduce((x, t) => x + linear(t.i), 0)))
  close(b.point.interference, db(b.sources.reduce((x, t) => x + linear(t.included), 0)))
})
test('source receiver geometry depends on link direction', () => {
  const s = preset(4)
  s.sources = [source('a', 'a', 2440, 25, 3, 1)]
  close(inspect(s, 0, 0).point.interference, inspect(s, 0, 30).point.interference)
  s.direction = 'up'
  assert.ok(inspect(s, 0, 0).point.interference > inspect(s, 0, 30).point.interference + 12)
})
test('joint activity is integrated exactly across burst boundaries, strict endpoints', () => {
  const plan = [
    { initial: true, events: [0.2, 0.4, 0.6] },
    { initial: false, events: [0.3, 0.7] },
  ]
  const vals = activity(plan, 0, 1)
  const x = (j: number) => vals.find((v) => v.mask === j)!.weight
  close(x(3), 0.2)
  close(x(2), 0.2)
  close(x(0), 0.4)
  close(x(1), 0.2)
  assert.deepEqual(activity(plan, 0.2, 0.05), [{ mask: 0, weight: 1 }])
})
test('long-run Markov utilization and inactive limits', () => {
  const src = source('q', 'q', 2450, 0, 1, 0.275)
  const x = activity([activityPlan(src, 4321, 3000)], 0, 3000)
  close(x.find((a) => a.mask === 1)!.weight, 0.275, 0.012)
  src.duty = 1
  assert.deepEqual(activityPlan(src, 19, 5), { initial: true, events: [] })
  src.active = false
  assert.deepEqual(activityPlan(src, 19, 5), { initial: false, events: [] })
})
test('illustrative BLER curves have 10% BLER at the defined thresholds', () => {
  MCS.forEach((_, m) => close(bler(threshold(m, 3), m, 3), 0.1))
})
test('QPSK AWGN at Es/N0 3.0103 dB agrees with erfc and EVM', () => {
  const snap = inspect(preset(4), 0, 2)
  snap.tones.forEach((t) => {
    t.s = t.n + db(2)
    t.i = -Infinity
  })
  const c = constellation(snap, 4, 'ZF', 93, 150000)
  close(c.ber, 0.078649604, 0.0015)
  close(c.evm, 1 / Math.sqrt(2), 0.003)
})
