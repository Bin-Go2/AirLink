/**
 * Local receiver check on a frozen CIR. N complex analytic subcarriers, all
 * active. Each data symbol is a finite sum of exponentials valid on its own
 * rectangular interval including the CP. Evaluating this sum at t-delay
 * avoids rounding fractional excess delays or assuming a cyclic channel.
 */
import { Random, hash, TAU, linear, db } from './math'
import type { Ray, Snapshot } from './types'
import type { QAM } from './diagnostics'
export const SIZE = 128
const n = SIZE
export function complex(n: number) {
  return { x: new Float64Array(n), y: new Float64Array(n) }
}
type C = ReturnType<typeof complex>
/** Natural order. Unitary scaling in both directions. */
export function fft(z: C, inverse = false) {
  const { x, y } = z,
    N = x.length
  if (!N || N & (N - 1) || y.length !== N) throw Error('FFT 长度应为 2 的幂。')
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    while (j & bit) {
      j ^= bit
      bit >>= 1
    }
    j |= bit
    if (i < j) {
      const a = x[j],
        b = y[j]
      x[j] = x[i]
      y[j] = y[i]
      x[i] = a
      y[i] = b
    }
  }
  for (let len = 2; len <= N; len *= 2) {
    const w = ((inverse ? 1 : -1) * TAU) / len,
      c = Math.cos(w),
      s = Math.sin(w)
    for (let start = 0; start < N; start += len) {
      let a = 1,
        b = 0
      for (let i = start; i < start + len / 2; i++) {
        const j = i + len / 2,
          t = x[j] * a - y[j] * b,
          u = x[j] * b + y[j] * a
        x[j] = x[i] - t
        y[j] = y[i] - u
        x[i] += t
        y[i] += u
        const next = a * c - b * s
        b = a * s + b * c
        a = next
      }
    }
  }
  const norm = 1 / Math.sqrt(N)
  for (let j = 0; j < N; j++) {
    x[j] *= norm
    y[j] *= norm
  }
  return z
}
const signedTone = (k: number) => (k < n / 2 ? k : k - n)
const addPath = (h: C, r: Ray, shift: number) => {
  for (let k = 0; k < n; k++) {
    const arg = (-TAU * signedTone(k) * shift) / n,
      c = Math.cos(arg),
      s = Math.sin(arg)
    h.x[k] += r.re * c - r.im * s
    h.y[k] += r.im * c + r.re * s
  }
}
export function blockChannel(paths: Ray[], bw: number, cp: number) {
  if (!Number.isInteger(cp) || cp < 0 || cp > n) throw Error('保护间隔须为 0–128 的整数样点。')
  if (!Number.isFinite(bw) || bw <= 0 || bw > 80 || !paths.length) throw Error('缺少有效的带宽或复信道。')
  const T = n + cp,
    h = complex(n),
    origin = Math.min(...paths.map((r) => r.delayNs))
  const groups = new Map<string, { q: number; from: number; to: number; h: C }>()
  let span = 0,
    history = 0,
    raw = 0
  for (const ray of paths) {
    if (!Number.isFinite(ray.re + ray.im + ray.delayNs) || ray.delayNs < 0 || ray.delayNs > 1e5)
      throw Error('无效的 OFDM 抽头。')
    const delay = (ray.delayNs - origin) * bw * 1e-3 // samples
    span = Math.max(span, delay)
    raw += ray.re ** 2 + ray.im ** 2
    addPath(h, ray, delay)
    // For sample j in the FFT window, j-delay belongs to the transmitted
    // symbol q such that -cp <= j-delay-q*T < n. At most two q per path.
    for (let from = 0; from < n; ) {
      const q = Math.floor((from - delay + cp + 1e-10) / T)
      const to = Math.min(n, Math.ceil(n + delay + q * T - 1e-10))
      if (to <= from || q > 0) throw Error('OFDM 符号边界异常。')
      history = Math.max(history, -q)
      const key = q + '_' + from + '_' + to
      if (!groups.has(key)) groups.set(key, { q, from, to, h: complex(n) })
      addPath(groups.get(key)!.h, ray, delay + q * T)
      from = to
    }
  }
  let total = 0
  for (let k = 0; k < n; k++) total += h.x[k] ** 2 + h.y[k] ** 2
  if (!(total > 1e-14 * raw * n)) throw Error('128 载波网格上信道退化，请核对抽头。')
  const gain = Math.sqrt(n / total)
  const parts = Array.from(groups.values())
  for (const c of [h, ...parts.map((v) => v.h)])
    for (let k = 0; k < n; k++) {
      c.x[k] *= gain
      c.y[k] *= gain
    }
  const scratch = complex(n)
  function receive(symbol: (q: number) => C, cfoFraction = 0) {
    const y = complex(n)
    for (const g of parts) {
      const input = symbol(g.q)
      for (let k = 0; k < n; k++) {
        const a = input.x[k],
          b = input.y[k]
        scratch.x[k] = a * g.h.x[k] - b * g.h.y[k]
        scratch.y[k] = a * g.h.y[k] + b * g.h.x[k]
      }
      fft(scratch, true)
      for (let j = g.from; j < g.to; j++) {
        y.x[j] += scratch.x[j]
        y.y[j] += scratch.y[j]
      }
    }
    // Ideal common phase tracking at the centre of every symbol; leave ICI.
    if (cfoFraction)
      for (let j = 0; j < n; j++) {
        const phase = (TAU * cfoFraction * (j - (n - 1) / 2)) / n,
          c = Math.cos(phase),
          s = Math.sin(phase)
        const a = y.x[j],
          b = y.y[j]
        y.x[j] = a * c - b * s
        y.y[j] = a * s + b * c
      }
    return fft(y)
  }
  return { receive, h, history, span, parts: parts.length }
}
export type WaveOptions = { qam: QAM; cp: number; cfo: number; blocks: number; bits?: number }
export const waveDefault: WaveOptions = { qam: 16, cp: 8, cfo: 0, blocks: 128 }
export const conditions = ['clean', 'noise', 'all'] as const
type Counter = { errors: number; errorEnergy: number; per: Float64Array }
function counter(): Counter {
  return { errors: 0, errorEnergy: 0, per: new Float64Array(n) }
}
export function waveform(snap: Snapshot, opts: WaveOptions, seed: number) {
  const { qam: m, cp, blocks, cfo } = opts,
    bw = snap.budget.bandwidth
  if (
    !Number.isInteger(blocks) ||
    blocks < 1 ||
    blocks > 4096 ||
    ![4, 16, 64, 256].includes(m) ||
    !Number.isFinite(cfo) ||
    Math.abs(cfo) > 0.5
  )
    throw Error('OFDM 试验参数超出范围。')
  const bps = Math.log2(m),
    bits = opts.bits ?? n * blocks * bps
  if (!Number.isInteger(bits) || bits < 1 || bits > n * blocks * bps || bits % bps)
    throw Error('比特数需对应完整数据符号。')
  const chan = blockChannel(snap.paths, bw, cp)
  if (chan.parts * blocks > 100000) throw Error('CIR 和符号数的组合计算量过大，请降低符号数。')
  const symRandom = new Random(hash(seed, 'ofdm-symbols')),
    nr = new Random(hash(seed, 'ofdm-noise')),
    ir = new Random(hash(seed, 'ofdm-background'))
  const side = Math.sqrt(m),
    scale = Math.sqrt((2 * (m - 1)) / 3),
    ref = (i: number) => (2 * i + 1 - side) / scale
  const table = Array.from({ length: side }, (_, k) => ref(k))
  const gray = (x: number) => x ^ (x >>> 1)
  const err = (x: number, y: number) => {
    const a = Math.round((x * scale + side - 1) / 2),
      b = Math.min(side - 1, Math.max(0, Math.round((y * scale + side - 1) / 2)))
    let v = gray(a) ^ gray(b),
      s = 0
    while (v) {
      v &= v - 1
      s++
    }
    return s
  }
  const history: C[] = [],
    avg = linear(snap.budget.total)
  const cnt = { clean: counter(), noise: counter(), all: counter() },
    h = chan.h
  const refTone = new Float64Array(n)
  const sub = Array.from({ length: n }, (_, k) => {
    const order = signedTone(k) + n / 2,
      element = snap.tones[Math.floor((order * snap.tones.length) / n)]
    const noise = (snap.tones.length * linear(element.n)) / avg
    const interference = (snap.tones.length * linear(element.i)) / avg
    const gain = h.x[k] ** 2 + h.y[k] ** 2
    return { n: Math.sqrt(noise / 2), i: Math.sqrt(interference / 2), gain, den: Math.max(gain, 1e-18) }
  })
  let energy = 0
  for (let block = -chan.history; block < blocks; block++) {
    // Separate history stream makes the payload identical across CP lengths.
    const r = block < 0 ? new Random(hash(seed, 'ofdm-preroll' + block)) : symRandom
    const input = complex(n)
    for (let k = 0; k < n; k++) {
      input.x[k] = table[Math.floor(r.next() * side)]
      input.y[k] = table[Math.floor(r.next() * side)]
    }
    history.push(input)
    if (history.length > chan.history + 1) history.shift()
    if (block < 0) continue
    const y = chan.receive((q) => history[history.length - 1 + q], cfo)
    for (let k = 0; k < n && (block * n + k) * bps < bits; k++) {
      const { n: a, i: b, den } = sub[k]
      const x = input.x[k],
        z = input.y[k],
        e = x * x + z * z
      refTone[k] += e
      energy += e
      let u = y.x[k],
        v = y.y[k]
      for (const id of conditions) {
        if (id === 'noise') {
          u += a * nr.normal()
          v += a * nr.normal()
        }
        if (id === 'all') {
          u += b * ir.normal()
          v += b * ir.normal()
        }
        const re = (u * h.x[k] + v * h.y[k]) / den,
          im = (v * h.x[k] - u * h.y[k]) / den
        const distance = (re - x) ** 2 + (im - z) ** 2
        const c = cnt[id]
        c.per[k] += distance
        c.errorEnergy += distance
        c.errors += err(x, re) + err(z, im)
      }
    }
  }
  const reduce = (x: Counter) => ({
    errors: x.errors,
    evm: Math.sqrt(x.errorEnergy / energy),
    ber: x.errors / bits,
  })
  const ordered = Array.from({ length: n }, (_, l) => {
    const k = (l + n / 2) % n
    const ev = (c: Counter) => (refTone[k] ? Math.sqrt(c.per[k] / refTone[k]) : 0)
    return {
      k: signedTone(k),
      offsetMHz: (signedTone(k) * bw) / n,
      gainDb: db(sub[k].gain),
      clean: ev(cnt.clean),
      noise: ev(cnt.noise),
      all: ev(cnt.all),
    }
  })
  return {
    bits,
    toneSpacingHz: (bw * 1e6) / n,
    rawMbps: (bw * bps * n) / (n + cp),
    blockUs: (n + cp) / bw,
    cpNs: (1e3 * cp) / bw,
    spanNs: (1e3 * chan.span) / bw,
    history: chan.history,
    timeMs: ((blocks * (n + cp)) / bw) * 1e-3,
    clean: reduce(cnt.clean),
    noise: reduce(cnt.noise),
    all: reduce(cnt.all),
    tones: ordered,
  }
}
export type WaveResult = ReturnType<typeof waveform>
