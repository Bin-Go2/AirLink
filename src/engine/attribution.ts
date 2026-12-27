import type { Scenario, BandId } from './types'
import { duration } from './types'
import { linear, hash, Random } from './math'
import { context } from './interference'
import { inspect } from './simulation'

/** Threshold game v(A) = 1{sum(Pj : j in A) > budget}. Only call
 * when the full set loses service and the empty set meets the RF criterion.
 * The sum is one in both modes. At most eight simultaneous active sources
 * use exact subset weights. Beyond that, use paired forward/reverse orders. */
export function pivots(p: number[], budget: number, seed = 1) {
  const n = p.length
  if (
    !n ||
    n > 16 ||
    !Number.isFinite(budget) ||
    budget < 0 ||
    p.some((v) => !(v >= 0) || !Number.isFinite(v))
  )
    throw Error('无效的归因功率。')
  const total = p.reduce((a, b) => a + b, 0)
  const share = Array(n).fill(0) as number[]
  if (total <= budget) return share
  if (n === 1) {
    share[0] = 1
    return share
  }
  if (n <= 8) {
    const choose = [1]
    for (let k = 1; k < n; k++) choose.push((choose[k - 1] * (n - k)) / k)
    const sums = new Float64Array(1 << n),
      size = new Uint8Array(1 << n)
    for (let mask = 1; mask < sums.length; mask++) {
      const rest = mask & (mask - 1)
      sums[mask] = sums[rest] + p[31 - Math.clz32(mask ^ rest)]
      size[mask] = size[rest] + 1
    }
    // Sum the marginal contribution over all predecessor sets, using the
    // same stored subset values for both ends of each edge of the lattice.
    sums[sums.length - 1] = total
    for (let a = 0; a < sums.length - 1; a++) {
      if (sums[a] > budget) continue
      const w = 1 / (n * choose[size[a]])
      for (let j = 0; j < n; j++) if (!(a & (1 << j)) && sums[a | (1 << j)] > budget) share[j] += w
    }
  } else {
    const r = new Random(seed)
    const order = Array.from({ length: n }, (_, i) => i)
    for (let b = 0; b < 32; b++) {
      for (let j = n - 1; j > 0; j--) {
        const k = Math.floor(r.next() * (j + 1))
        const tmp = order[j]
        order[j] = order[k]
        order[k] = tmp
      }
      for (let q = 0; q < 2; q++) {
        let v = 0
        for (let j = 0; j < n; j++) {
          const id = order[q ? n - 1 - j : j]
          v += p[id]
          if (v > budget || j === n - 1) {
            share[id] += 1 / 64
            break
          }
        }
      }
    }
  }
  return share
}
export type Responsible = {
  id: string
  name: string
  center: number
  external: boolean
  exposureS: number
  avgMw: number
  shareS: number
  recoverS: number
  soloS: number
}
export type Attribution = {
  duration: number
  weakS: number
  interferenceS: number
  okS: number
  approxS: number
  components: Responsible[]
  intervals: { t: number; seconds: number; weakS: number; interferenceS: number; peakIndex: number }[]
}
/** Keep the realized band and flight trajectory fixed. Recompute subslot
 * joint occupancies from the original seed. Never attribute interference
 * that was replaced by an external measurement to simulated devices. */
export function attribution(s: Scenario, bands: BandId[]): Attribution {
  const ctx = context(s),
    end = duration(s),
    step = s.stepMs * 0.001,
    limit = linear(s.service.threshold)
  if (bands.length !== Math.ceil(end / step - 1e-9)) throw Error('选频记录长度与场景不一致。')
  function item(id: string, name: string, center: number, external = false): Responsible {
    return { id, name, center, external, exposureS: 0, avgMw: 0, shareS: 0, recoverS: 0, soloS: 0 }
  }
  const components = s.sources.map((x) => item(x.id, x.name, x.center))
  const ext = s.bands.map((b, i) => item('measured-' + i, '外部 I+N · ' + b.center + ' MHz', b.center, true))
  const slice = Math.max(1, Math.ceil(end / 240))
  const intervals = Array.from({ length: Math.ceil(end / slice) }, (_, k) => ({
    t: k * slice,
    seconds: Math.min(slice, end - k * slice),
    weakS: 0,
    interferenceS: 0,
    peakIndex: 0,
  }))
  const peak = intervals.map(() => -1)
  let weakS = 0,
    interferenceS = 0,
    approxS = 0
  for (const [j, band] of bands.entries()) {
    const t = (j * s.stepMs) / 1000,
      dt = Math.min(step, end - t),
      q = inspect(s, band, t, ctx)
    const failed = q.point.snr < s.service.threshold,
      external = q.trace?.disturbance !== undefined
    const budget = Math.max(0, linear(q.point.signal) / limit - linear(q.point.noise))
    const power = q.sources.map((x, i) => {
      if (!x.active || x.fraction <= 0) return 0
      const v = linear(x.received + x.coupling)
      components[i].exposureS += x.fraction * dt
      components[i].avgMw += (v * x.fraction * dt) / end
      return v
    })
    if (external) {
      ext[band].exposureS += dt
      ext[band].avgMw += (linear(q.point.interference) * dt) / end
    }
    const low = failed ? 1 : 0,
      affected = failed ? 0 : q.point.outage
    weakS += low * dt
    interferenceS += affected * dt
    // These bins visualize slot-weighted loss. For slots straddling a bin
    // boundary, split their total fraction by the exact overlap in time.
    const first = Math.floor(t / slice),
      last = Math.min(intervals.length - 1, Math.floor((t + dt) / slice))
    for (let k = first; k <= last; k++) {
      const x = intervals[k],
        w = Math.max(0, Math.min(x.t + x.seconds, t + dt) - Math.max(t, x.t))
      x.weakS += w * low
      x.interferenceS += w * affected
      if (w > 0 && peak[k] < q.point.outage) {
        peak[k] = q.point.outage
        x.peakIndex = j
      }
    }
    if (affected <= 0) continue
    if (external) {
      const x = ext[band]
      x.recoverS += affected * dt
      x.shareS += affected * dt
      x.soloS += affected * dt
      continue
    }
    for (const a of q.states) {
      if (a.sinr >= s.service.threshold) continue
      const ids = power.map((_, i) => i).filter((i) => power[i] > 0 && a.mask & (1 << i))
      ids.sort((u, v) => (s.sources[u].id < s.sources[v].id ? -1 : 1))
      const p = ids.map((i) => power[i]),
        weight = dt * a.weight
      if (!p.length) throw Error('中断归因缺少有效源。')
      const total = p.reduce((x, y) => x + y, 0)
      // rf() is authoritative near threshold. Guard against sub-ulp drift
      // from converting each source level back from dBm.
      const bound = Math.min(budget, total * (1 - 2 * Number.EPSILON))
      const share = pivots(p, bound, hash(s.seed, 'share-' + j + '-' + a.mask))
      if (ids.length > 8) approxS += weight
      for (const [k, i] of ids.entries()) {
        const x = components[i]
        x.shareS += weight * share[k]
        const without = p.reduce((sum, v, m) => (k === m ? sum : sum + v), 0)
        if (without <= bound) x.recoverS += weight
        if (p[k] > bound) x.soloS += weight
      }
    }
  }
  components.push(...ext.filter((x) => x.exposureS > 0))
  const allocated = components.reduce((a, v) => a + v.shareS, 0)
  if (Math.abs(allocated - interferenceS) > 1e-7 * Math.max(1, end))
    throw Error('干扰贡献未守恒，请检查数值分辨率。')
  return {
    duration: end,
    weakS,
    interferenceS,
    okS: Math.max(0, end - weakS - interferenceS),
    approxS,
    components: components.sort((a, b) => b.shareS - a.shareS || b.avgMw - a.avgMw),
    intervals,
  }
}
