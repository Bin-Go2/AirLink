import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockChannel, fft, complex, SIZE as N, waveform, waveDefault } from '../src/engine/ofdm'
import { preset } from '../src/engine/presets'
import { inspect } from '../src/engine/simulation'
import { db, TAU, Random } from '../src/engine/math'
import points from '../results/awgn.json'

const close = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, a + ' != ' + b)
const tap = (delayNs: number, re: number, im: number) => ({ label: 'test', re, im, delayNs, doppler: 0 })
function top() {
  const s = inspect(preset(4), 0, 0)
  for (const b of s.tones) b.i = b.n = -Infinity
  return s
}
test('Unitary FFT preserves Parseval energy, forward sign and inversion', () => {
  const c = complex(16)
  c.x[1] = 1
  fft(c)
  close(c.y[4], -0.25)
  close(
    c.x.reduce((a, x, j) => a + x * x + c.y[j] ** 2, 0),
    1,
  )
  fft(c, true)
  close(c.x[1], 1)
  close(c.y[1], 0)
  assert.throws(() => fft(complex(15)))
})
test('Finite CP response agrees with direct per-sample exponential summation including very late fractional taps', () => {
  const r = new Random(713),
    bw = 20
  for (const cp of [0, 1, 8, 32]) {
    const delay = [0, 0.13, 6.3, 8, 34.75, 130, 141.5, 301.2]
    const rays = delay.map((t, i) =>
      tap((t * 1000) / bw, i ? r.normal() * 0.25 : 1, i ? r.normal() * 0.2 : 0),
    )
    const z = blockChannel(rays, bw, cp)
    const x = Array.from({ length: z.history + 1 }, () => {
      const a = complex(N)
      for (let k = 0; k < N; k++) {
        a.x[k] = r.normal()
        a.y[k] = r.normal()
      }
      return a
    })
    const y = fft(
      z.receive((q) => x[-q]),
      true,
    )
    // Recover the one common gain from DC. The independent oracle explicitly
    // sums every subcarrier at each fractional time, with no FFT shifts.
    const gain = z.h.x[0] / rays.reduce((a, b) => a + b.re, 0)
    for (let j = 0; j < N; j++) {
      let u = 0,
        v = 0
      for (const [k, path] of rays.entries()) {
        const t = j - delay[k]
        let m = 0
        while (t + m * (N + cp) < -cp) m++
        const phase = t + m * (N + cp)
        for (let l = -N / 2; l < N / 2; l++) {
          const a = x[m].x[(l + N) % N],
            b = x[m].y[(l + N) % N]
          const angle = (TAU * phase * l) / N
          const h = path.re * Math.cos(angle) - path.im * Math.sin(angle),
            g = path.re * Math.sin(angle) + path.im * Math.cos(angle)
          u += a * h - b * g
          v += a * g + b * h
        }
      }
      close(y.x[j], (gain * u) / Math.sqrt(N))
      close(y.y[j], (gain * v) / Math.sqrt(N))
    }
  }
})
test('Excess delay equal to the prefix gives zero noiseless errors while a shorter prefix creates ICI/ISI', () => {
  const s = top()
  s.paths = [tap(0, 1, 0), tap(800, 0.65, 0.1)]
  const a = waveform(s, { ...waveDefault, qam: 256, cp: 16 }, 10)
  const b = waveform(s, { ...waveDefault, qam: 256, cp: 0 }, 10)
  assert.equal(a.history, 0)
  assert.equal(a.clean.errors, 0)
  assert.ok(a.clean.evm < 1e-10)
  assert.equal(b.history, 1)
  assert.ok(b.clean.errors > 100)
  assert.ok(b.clean.evm > 0.1)
  close(a.rawMbps, (20 * 8 * 128) / 144)
})
test('Carrier offset impairs single-tap equalization with ideal common phase tracking', () => {
  const s = top()
  const sim = waveform(s, { ...waveDefault, cfo: 0.25, blocks: 256 }, 109)
  const dirichlet = Math.sin(0.25 * Math.PI) / (N * Math.sin((0.25 * Math.PI) / N))
  close(sim.clean.evm, Math.sqrt(2 - 2 * dirichlet), 0.008)
  assert.ok(sim.clean.errors > 100)
})
test('AWGN benchmark is reproducible and tracks all four analytical EVM values', () => {
  for (const r of points.rows) {
    const s = top(),
      m = r.qam as 4 | 16 | 64 | 256
    for (const v of s.tones) v.n = s.budget.total - db(s.tones.length) - r.es_n0_db
    const a = waveform(
      s,
      { qam: m, cp: 8, cfo: 0, bits: r.bits, blocks: Math.ceil(r.bits / N / Math.log2(m)) },
      points.seed,
    )
    assert.equal(a.bits, 240000)
    assert.equal(a.clean.errors, 0)
    assert.equal(a.all.errors, a.noise.errors)
    close(100 * a.all.evm, r.airlink_pct, 1e-7)
    close(100 * a.all.evm, r.theory_pct, 0.15)
    assert.equal(a.all.errors, r.measured_bit_errors)
  }
})
test('Interference in one modeled subband raises EVM only at its own tones', () => {
  const s = top(),
    v = s.tones
  v[3].i = s.budget.total - db(v.length)
  const a = waveform(s, { ...waveDefault, blocks: 512 }, 411)
  const part = a.tones.filter((t) => t.all > 0.1)
  assert.equal(part.length, N / v.length)
  for (const k of part) assert.equal(Math.floor(((k.k + N / 2) * v.length) / N), 3)
  close(a.all.evm, 1 / Math.sqrt(v.length), 0.01)
  assert.equal(a.noise.errors, 0)
})
