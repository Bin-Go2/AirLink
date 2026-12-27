import type { Point, XY } from './types'
export const C = 299792458
export const KB = 1.380649e-23
export const TAU = 2 * Math.PI
export const DEG = Math.PI / 180
export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v))
export const lerp = (x: number, y: number, t: number) => x + (y - x) * t
export const db = (m: number) => (m > 0 ? 10 * Math.log10(m) : -Infinity)
export const linear = (d: number) => 10 ** (d / 10)
export const hz = (fMHz: number) => fMHz * 1e6
export const wavelength = (f: number) => C / hz(f)
export const fspl = (d: number, fMHz: number) =>
  20 * Math.log10((4 * Math.PI * Math.max(1, d)) / wavelength(fMHz))
export const noiseMw = (bwMHz: number, nfDb: number, tAnt = 290) =>
  1000 * KB * hz(bwMHz) * (tAnt + 290 * (linear(nfDb) - 1))
export const dist2 = (p: XY, q: XY) => Math.hypot(p.x - q.x, p.y - q.y)
export const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)
export const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180
export const az = (a: XY, b: XY) => (Math.atan2(b.x - a.x, b.y - a.y) / DEG + 360) % 360
export const el = (a: Point, b: Point) => Math.atan2(b.z - a.z, dist2(a, b)) / DEG
export const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length
export function quantile(data: number[], p: number) {
  const a = data.slice().sort((x, y) => x - y),
    q = clamp(p) * (a.length - 1),
    i = Math.floor(q)
  return q === i ? a[i] : lerp(a[i], a[i + 1], q - i)
}
export function sampleIndex(ts: { t: number }[], t: number) {
  let lo = 0,
    hi = ts.length
  while (lo + 1 < hi) {
    const m = (lo + hi) >>> 1
    if (ts[m].t <= t) lo = m
    else hi = m
  }
  return lo
}
// 32-bit mixing and independent deterministic substreams. No ambient randomness.
export function hash(seed: number, label: string) {
  let h = (seed ^ 0x811c9dc5) >>> 0
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  h = Math.imul(h, 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}
export class Random {
  private saved?: number
  constructor(private state: number) {}
  next() {
    let z = (this.state = (this.state + 0x6d2b79f5) | 0)
    z = Math.imul(z ^ (z >>> 15), z | 1)
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61)
    return (((z ^ (z >>> 14)) >>> 0) + 0.5) / 4294967296
  }
  exp(m: number) {
    return -Math.log(this.next()) * m
  }
  normal() {
    if (this.saved !== undefined) {
      const n = this.saved
      this.saved = undefined
      return n
    }
    const r = Math.sqrt(-2 * Math.log(this.next())),
      a = TAU * this.next()
    this.saved = r * Math.sin(a)
    return r * Math.cos(a)
  }
}
export function complexDivide(ar: number, ai: number, br: number, bi: number) {
  const v = br * br + bi * bi
  return [(ar * br + ai * bi) / v, (ai * br - ar * bi) / v] as const
}
