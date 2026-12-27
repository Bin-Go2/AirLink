/** Radiometer with a matched reference window. All arithmetic is at the
 * receiver input in mW. Requires fixed gain and equal background statistics
 * during each pair. The bounds are deterministic, not confidence intervals. */
import { csv, parseCsv } from './data'
import { db, linear, noiseMw } from './math'
import { duration, type BandId, type Scenario, type Trace } from './types'
import { validate } from './validate'

export function background(s: Scenario, i: BandId) {
  const b = s.bands[i]
  return db(noiseMw(b.bw, s.direction === 'down' ? b.nfGround : b.nfAir, s.channel.noiseTemp))
}
type Status = 'ok' | 'noise_mismatch' | 'unstable_background' | 'unresolved' | 'below_range'
export function difference(on: number, off: number, n: number, u: number) {
  if (![on, off, n].every((v) => Number.isFinite(v) && v >= -240 && v <= 40))
    throw Error('接收功率应在 −240 至 40 dBm 范围内。')
  if (!Number.isFinite(u) || u < 0 || u > 10) throw Error('单次读数误差上界应为 0–10 dB。')
  const top = linear(on),
    base = linear(off),
    k = linear(u),
    noise = linear(n)
  const s = top - base,
    l = top / k - base * k,
    h = top * k - base / k
  const lo = base / k,
    hi = base * k
  // The tiny relative tolerance prevents roundoff at an exact identifiability boundary.
  const sn = () => (s > 0 ? db(s) : undefined)
  const status: Status =
    off < n - 1e-8
      ? 'noise_mismatch'
      : h < -1e-12 * base
        ? 'unstable_background'
        : l <= base * 1e-12
          ? 'unresolved'
          : db(s) < -240
            ? 'below_range'
            : 'ok'
  return {
    on,
    off,
    noise: n,
    status,
    signal: sn(),
    interference: db(Math.max(0, base - noise)),
    iMin: db(Math.max(0, lo - noise)),
    iMax: db(Math.max(0, hi - noise)),
    gamma: s > 0 ? db(s / base) : undefined,
    minGamma: db(Math.max(0, l) / hi),
    maxGamma: db(Math.max(0, h) / lo),
    minSignal: db(Math.max(0, l)),
    maxSignal: db(Math.max(0, h)),
    iResolved: lo > noise * (1 + 1e-12),
  }
}
const fields = ['time_s', 'direction', 'freq_mhz', 'bw_mhz', 'total_on_dbm', 'total_off_dbm']
export function gateFile(text: string, name: string, s: Scenario, i: BandId, u: number) {
  const rows = parseCsv(text),
    b = s.bands[i],
    n = background(s, i)
  if (rows.length < 2 || rows.length > 100000) throw Error('需要 2 到 10 万对已校准的读数。')
  let prev = -1
  const points = rows.map((r, j) => {
    if (!fields.every((k) => r[k])) throw Error('第 ' + (j + 2) + ' 行缺少配对测量字段。')
    if (r.direction !== s.direction || +r.freq_mhz !== b.center || +r.bw_mhz !== b.bw)
      throw Error('第 ' + (j + 2) + ' 行方向、频率或带宽不匹配。')
    const t = Number(r.time_s)
    if (!Number.isFinite(t) || t < 0 || t > 3600 || t <= prev)
      throw Error('第 ' + (j + 2) + ' 行时间须在 0–3600 秒内且严格递增。')
    prev = t
    return { t, ...difference(+r.total_on_dbm, +r.total_off_dbm, n, u) }
  })
  const ok = points.filter((x) => x.status === 'ok').length
  let trace: Trace | undefined
  if (ok === points.length) {
    trace = {
      name: name.slice(0, 195),
      direction: s.direction,
      bw: b.bw,
      center: b.center,
      points: points.map((x) => ({ t: x.t, signal: x.signal!, disturbance: x.off })),
    }
    const next = structuredClone(s)
    next.traces[i] = trace
    validate(next)
  }
  return { points, ok, interference: points.filter((x) => x.iResolved).length, trace }
}
export function gateReport(file: ReturnType<typeof gateFile>, s: Scenario, i: BandId, u: number) {
  return csv([
    [
      ...fields,
      'reading_bound_db',
      'fixed_noise_dbm',
      'status',
      's_est_dbm',
      's_min_dbm',
      's_max_dbm',
      'i_est_dbm',
      'i_min_dbm',
      'i_max_dbm',
      'i_resolved',
      'sinr_est_db',
      'sinr_min_db',
      'sinr_max_db',
    ],
    ...file.points.map((x) => [
      x.t,
      s.direction,
      s.bands[i].center,
      s.bands[i].bw,
      x.on,
      x.off,
      u,
      x.noise,
      x.status,
      x.signal,
      x.minSignal,
      x.maxSignal,
      x.interference,
      x.iMin,
      x.iMax,
      x.iResolved,
      x.gamma,
      x.minGamma,
      x.maxGamma,
    ]),
  ])
}
export const gateTraceCSV = (q: Trace) =>
  csv([
    ['time_s', 'direction', 'freq_mhz', 'bw_mhz', 'signal_dbm', 'i_plus_n_dbm'],
    ...q.points.map((x) => [x.t, q.direction, q.center, q.bw, x.signal, x.disturbance]),
  ])
export function sampleGates(s: Scenario, i: BandId) {
  const b = s.bands[i],
    n = background(s, i)
  return csv([
    fields,
    ...Array.from({ length: 301 }, (_, j) => {
      const t = (duration(s) * j) / 300
      const snr = 20 + 6 * Math.cos(j / 40),
        inr = 2 + 9 * Math.sin(j / 4)
      const off = 1 + linear(inr)
      return [t, s.direction, b.center, b.bw, n + db(linear(snr) + off), n + db(off)]
    }),
  ])
}
