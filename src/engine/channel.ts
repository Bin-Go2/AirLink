import type { Scenario, PathState, Point, BandId, Budget, Ray, Geometry, TracePoint, Channel } from './types'
import { airLoss, groundLoss, knifeLoss } from './geometry'
import {
  C,
  TAU,
  DEG,
  db,
  linear,
  clamp,
  wavelength,
  hz,
  fspl,
  Random,
  hash,
  complexDivide,
  sampleIndex,
} from './math'
import coefficients from './urban.json'

/** Complex field reflection coefficient for incidence from air. sinG is
 * sine of grazing angle, e^(+jwt) convention, passive half-space. */
export function reflection(c: Channel, mhz: number, sinG: number) {
  const er = c.groundEps,
    ei = -c.conductivity / (TAU * hz(mhz) * 8.8541878128e-12)
  const re = er - (1 - sinG * sinG),
    m = Math.hypot(re, ei)
  const u = Math.sqrt((m + re) * 0.5),
    v = -Math.sqrt(Math.max(0, (m - re) * 0.5))
  const a = c.polarization === 'TE' ? sinG : er * sinG,
    b = c.polarization === 'TE' ? 0 : ei * sinG
  const [gr, gi] = complexDivide(a - u, b - v, a + u, b + v)
  const attenuation = Math.exp(-2 * ((TAU * c.roughness * sinG) / wavelength(mhz)) ** 2)
  return { re: gr * attenuation, im: gi * attenuation }
}

export function urbanExcess(mhz: number, d: number, sinEl: number, blocked: boolean, n: number, len: number) {
  const b = blocked ? coefficients.nlos : coefficients.los
  n = clamp(n, 0, 12)
  const x = [
    1,
    Math.log10(Math.max(d, 1) / 100),
    Math.log10(mhz / 2400),
    sinEl,
    sinEl ** 2,
    n,
    Math.max(0, n - 4),
    Math.log1p(len / 10),
  ]
  return b.reduce((a, v, j) => a + v * x[j], 0)
}
function urbanLoss(f: number, g: Geometry, z0: number, z1: number) {
  let n = 0,
    len = 0
  for (const w of g.walls) {
    if (w.kind === 'trees') continue
    const a = z0 + (z1 - z0) * w.entry,
      b = z0 + (z1 - z0) * w.exit,
      min = Math.min(a, b)
    if (w.height < min) continue
    len += (w.exit - w.entry) * g.range * (a === b ? 1 : clamp((w.height - min) / Math.abs(b - a)))
    n += (w.entry > 0 ? 1 : 0) + (w.exit < 1 ? 1 : 0)
  }
  return urbanExcess(f, g.range, Math.abs(Math.sin(g.elevation * DEG)), g.blocked, n, len)
}

// Random Fourier approximation to covariance exp(-distance/D). A multivariate
// Cauchy frequency vector has exactly that characteristic function. The same
// point gets the same value even on a return flight or after resampling time.
export function fieldGenerator(seed: number, d: number, count = 64) {
  const r = new Random(seed)
  const waves = Array.from({ length: count }, () => {
    const q = 1 / (Math.max(1e-5, Math.abs(r.normal())) * d)
    return [r.normal() * q, r.normal() * q, r.normal() * q, TAU * r.next()]
  })
  return (p: Point) => {
    let sum = 0
    for (const a of waves) sum += Math.cos(a[0] * p.x + a[1] * p.y + a[2] * p.z + a[3])
    return sum * Math.sqrt(2 / count)
  }
}

function scatter(seed: number, n: number) {
  const r = new Random(seed)
  return Array.from({ length: n }, (_, j) => {
    const az = (TAU * (j + r.next())) / n,
      el = ((r.next() - 0.5) * Math.PI) / 2
    return {
      x: Math.cos(az) * Math.cos(el),
      y: Math.sin(az) * Math.cos(el),
      z: Math.sin(el),
      initial: TAU * r.next(),
    }
  })
}
const SCATTERS = 12
export function sceneRandom(s: Scenario) {
  const a = fieldGenerator(hash(s.seed, 'shadow'), s.channel.decorrelation)
  const b = fieldGenerator(hash(s.seed, 'shadow high'), s.channel.decorrelation)
  const rho = s.channel.crossBand
  const clusters = [0, 1].map((i) =>
    Array.from({ length: 1 + s.antenna.branches }, (_, k) =>
      scatter(hash(s.seed, 'diffuse' + i + '-' + k), SCATTERS),
    ),
  )
  return {
    shadow: (p: Point, i: BandId) => (i === 0 ? a(p) : rho * a(p) + Math.sqrt(1 - rho * rho) * b(p)),
    clusters,
  }
}
type SceneRandom = ReturnType<typeof sceneRandom>

export function traceAt(s: Scenario, i: BandId, t: number): TracePoint | undefined {
  const tr = s.traces[i]
  if (!tr || tr.direction !== s.direction || tr.center !== s.bands[i].center || tr.bw !== s.bands[i].bw)
    return
  if (t < tr.points[0].t || t > tr.points.at(-1)!.t || (tr.exclusiveEnd && t >= tr.points.at(-1)!.t - 1e-10))
    return
  return tr.points[sampleIndex(tr.points, t)]
}
function rmsDelay(rays: Ray[]) {
  let energy = 0,
    first = 0,
    second = 0
  for (const r of rays) {
    const power = r.re * r.re + r.im * r.im
    energy += power
    first += power * r.delayNs
    second += power * r.delayNs * r.delayNs
  }
  if (energy === 0) return 0
  return Math.sqrt(Math.max(0, second / energy - (first / energy) ** 2))
}

/** Relative complex channel sampled on a uniform midpoint grid. A common
 * propagation phase e^(-j 2 pi f r/c) is removed, preserving every excess delay. */
export function transfer(rays: Ray[], bw: number, n: number) {
  const re = new Float64Array(n),
    im = new Float64Array(n),
    power = new Float64Array(n)
  for (const r of rays) {
    const step = (-TAU * bw * 1e-3 * r.delayNs) / n,
      a0 = (-step * (n - 1)) / 2
    const c = Math.cos(step),
      d = Math.sin(step)
    let x = r.re * Math.cos(a0) - r.im * Math.sin(a0),
      y = r.im * Math.cos(a0) + r.re * Math.sin(a0)
    for (let i = 0; i < n; i++) {
      re[i] += x
      im[i] += y
      const t = c * x - d * y
      y = c * y + d * x
      x = t
    }
  }
  let avg = 0
  for (let i = 0; i < n; i++) {
    power[i] = re[i] * re[i] + im[i] * im[i]
    avg += power[i]
  }
  return { re, im, power, avg: avg / n }
}
export function channel(
  s: Scenario,
  p: PathState,
  g: Geometry,
  i: BandId,
  rand: SceneRandom,
  trace?: TracePoint,
  planning = false,
) {
  const a = s.antenna,
    c = s.channel,
    b = s.bands[i],
    ground = s.ground
  const mhz = b.center,
    n = c.bins,
    lambda = wavelength(mhz),
    r = Math.max(1, g.range)
  const down = s.direction === 'down',
    eirp = down ? b.airEirp : b.groundEirp,
    rxGain = down ? b.groundGain : b.airGain
  const extPath = trace?.pathLoss !== undefined,
    extSignal = trace?.signal !== undefined
  const model = extPath || extSignal ? 'external' : c.mode
  const geom = model === 'geometry' || model === 'fading'
  const withDiffuse = model === 'fading' && !planning
  const doppler =
    -((p.x - ground.x) * p.vx + (p.y - ground.y) * p.vy + (p.z - ground.z) * p.vz) / (r * lambda)
  const air = airLoss(a, p, ground),
    groundPattern = groundLoss(a, ground, p, p)
  const diffraction = geom && c.diffraction ? knifeLoss(g.nuFactor / Math.sqrt(lambda)) : 0
  const foliage = geom || model === 'urban' ? Math.min(35, g.foliageM * c.foliage * (mhz / 2440) ** 0.35) : 0
  const free = fspl(r, mhz)
  const cal = b.calibration
  const correction =
    model === 'fitted'
      ? cal.bias100 + 10 * (cal.exponent - 2) * Math.log10(r / 100)
      : model === 'urban'
        ? urbanLoss(mhz, g, ground.z, p.z)
        : extPath
          ? trace!.pathLoss! - free
          : 0
  const sigma = model === 'fitted' ? cal.sigma : model === 'fading' ? c.sigma : 0
  const shadow = sigma && !planning ? rand.shadow(p, i) * sigma : 0
  const base = extSignal
    ? trace!.signal!
    : eirp +
      rxGain -
      free -
      diffraction -
      foliage -
      correction -
      shadow -
      air.pattern -
      air.polar -
      groundPattern -
      a.miscLoss
  const kDb = withDiffuse ? (g.blocked ? c.kNLoS : c.kLoS) : null
  const k = linear(kDb ?? 0)
  const spec = withDiffuse ? Math.sqrt(k / (k + 1)) : 1
  const direct: Ray = {
    label: g.blocked && geom && c.diffraction ? '主刃绕射' : '参考主径',
    delayNs: 0,
    re: spec,
    im: 0,
    doppler,
  }
  const reference: Ray[] = [direct]
  // Actual mirror path via a specular point on z=0. Difference of squares
  // avoids catastrophic cancellation on long low-elevation links.
  if (geom && c.reflect && g.groundClear && !g.blocked && g.range >= 1 && g.horizontal > 0.1) {
    const rr = Math.hypot(g.horizontal, p.z + ground.z)
    const delta = (4 * p.z * ground.z) / (rr + r)
    const phase = (-TAU * delta) / lambda
    const gamma = reflection(c, mhz, (p.z + ground.z) / rr)
    const amp = (spec * r) / rr
    reference.push({
      label: '地面反射',
      delayNs: (1e9 * delta) / C,
      re: amp * (gamma.re * Math.cos(phase) - gamma.im * Math.sin(phase)),
      im: amp * (gamma.im * Math.cos(phase) + gamma.re * Math.sin(phase)),
      doppler: -((p.x - ground.x) * p.vx + (p.y - ground.y) * p.vy + (p.z + ground.z) * p.vz) / (rr * lambda),
    })
  }
  const branches = withDiffuse ? a.branches : 1
  let best = -1,
    bestPower = -1,
    paths = reference,
    h!: ReturnType<typeof transfer>
  for (let j = 0; j < branches; j++) {
    const rays = reference.slice()
    if (withDiffuse) {
      // Equal-energy quantiles of an exponential excess-delay profile.
      // Independent and common subpaths are mixed in field amplitude.
      const w = 1 / Math.sqrt(SCATTERS * (k + 1)),
        rho = a.corr
      for (let l = 0; l < SCATTERS; l++) {
        const delayNs = -Math.log(1 - (l + 0.5) / SCATTERS) * c.delayNs * (g.blocked ? 1.7 : 1)
        for (let q = 0; q < 2; q++) {
          const alpha = q ? Math.sqrt(1 - rho) : Math.sqrt(rho)
          if (!alpha) continue
          const v = rand.clusters[i][q ? j + 1 : 0][l]
          const phase =
            v.initial -
            (TAU * ((p.x - ground.x) * v.x + (p.y - ground.y) * v.y + (p.z - ground.z) * v.z - g.range)) /
              lambda
          const fd = -(p.vx * v.x + p.vy * v.y + p.vz * v.z) / lambda
          rays.push({
            label: '散射 ' + (l + 1) + (q ? 'b' : 'a'),
            delayNs,
            re: w * alpha * Math.cos(phase),
            im: w * alpha * Math.sin(phase),
            doppler: fd,
          })
        }
      }
    }
    const h0 = transfer(rays, b.bw, n)
    if (h0.avg > bestPower) {
      bestPower = h0.avg
      h = h0
      paths = rays
      best = j
    }
  }
  // Measured complex taps define the spectral shape. The measured total
  // power/PL sets the absolute reference, not the arbitrary scale of the taps.
  if (trace?.taps) {
    const rays = trace.taps.map(([delayNs, re, im], k) => ({
      label: '输入抽头 ' + (k + 1),
      delayNs,
      re,
      im,
      doppler: NaN,
    }))
    const avg = transfer(rays, b.bw, n).avg
    const power = rays.reduce((v, x) => v + x.re * x.re + x.im * x.im, 0)
    if (!(avg > 1e-14 * power)) throw Error('外部 CIR 在当前网格上退化，请提高子带数或检查抽头延迟。')
    const scale = 1 / Math.sqrt(avg)
    paths = rays.map((a) => ({ ...a, re: a.re * scale, im: a.im * scale }))
    h = transfer(paths, b.bw, n)
    bestPower = 1
  }
  const baseMw = linear(base),
    signalMw = Math.max(1e-280, baseMw * bestPower)
  const toneMw = h.power.map((v) => (baseMw * v) / n)
  const budget: Budget = {
    freq: mhz,
    bandwidth: b.bw,
    eirp,
    rxGain,
    fspl: free,
    diffraction,
    foliage,
    correction,
    shadow,
    airPattern: air.pattern,
    polarLoss: air.polar,
    groundPattern,
    misc: a.miscLoss,
    base,
    fading: db(Math.max(bestPower, 1e-280)),
    total: db(signalMw),
    branch: best + 1,
    doppler,
    rmsNs: rmsDelay(paths),
    kDb,
    mode: model,
  }
  return { budget, toneMw, signalMw, paths, transfer: h }
}
