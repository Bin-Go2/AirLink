import type { Point, XY, Waypoint, PathState, Geometry, Obstacle, Antenna } from './types'
import { dist2, dist, lerp, wrap, az, el, DEG, clamp, db, linear, sampleIndex } from './math'

export function interpolate(track: Waypoint[], time: number): PathState {
  const t = clamp(time, 0, track[track.length - 1].t)
  const j = Math.min(sampleIndex(track, t), track.length - 2)
  const a = track[j],
    b = track[j + 1],
    dt = b.t - a.t,
    k = (t - a.t) / dt
  const vx = (b.x - a.x) / dt,
    vy = (b.y - a.y) / dt,
    vz = (b.z - a.z) / dt
  return {
    t,
    x: lerp(a.x, b.x, k),
    y: lerp(a.y, b.y, k),
    z: lerp(a.z, b.z, k),
    yaw: (a.yaw + wrap(b.yaw - a.yaw) * k + 360) % 360,
    pitch: lerp(a.pitch, b.pitch, k),
    roll: lerp(a.roll, b.roll, k),
    vx,
    vy,
    vz,
    speed: Math.hypot(vx, vy, vz),
  }
}

export function inPolygon(p: XY, poly: XY[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function bounds(poly: XY[]) {
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity
  for (const p of poly) {
    xmin = Math.min(xmin, p.x)
    xmax = Math.max(xmax, p.x)
    ymin = Math.min(ymin, p.y)
    ymax = Math.max(ymax, p.y)
  }
  return { xmin, xmax, ymin, ymax }
}
export function prepare(obstacles: Obstacle[]) {
  return obstacles.map((o) => ({ ...o, ...bounds(o.polygon) }))
}
export type Environment = ReturnType<typeof prepare>
/** Intervals of a horizontal segment inside a simple (possibly concave) polygon. */
export function spans(a: XY, b: XY, poly: XY[]) {
  const t = [0, 1],
    x = b.x - a.x,
    y = b.y - a.y
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[i],
      q = poly[j],
      dx = q.x - p.x,
      dy = q.y - p.y,
      det = x * dy - y * dx
    if (Math.abs(det) < 1e-10) continue
    const at = ((p.x - a.x) * dy - (p.y - a.y) * dx) / det,
      edge = ((p.x - a.x) * y - (p.y - a.y) * x) / det
    if (edge >= -1e-9 && edge <= 1 + 1e-9 && at > 0 && at < 1) t.push(at)
  }
  t.sort((x, y) => x - y)
  const output: [number, number][] = []
  for (let i = 1; i < t.length; i++) {
    if (t[i] - t[i - 1] < 1e-10) continue
    const mid = (t[i - 1] + t[i]) / 2
    if (inPolygon({ x: a.x + x * mid, y: a.y + y * mid }, poly)) output.push([t[i - 1], t[i]])
  }
  return output
}
export function knifeLoss(v: number) {
  if (v <= -0.78) return 0
  return Math.max(0, 6.9 + 20 * Math.log10(Math.hypot(v - 0.1, 1) + v - 0.1))
}
export const fresnel = (range: number, at: number, lambda: number) =>
  Math.sqrt(range * at * (1 - at) * lambda)

/** Flat local datum. P.526 single dominant edge, no independent addition
 * of multiple rooftop losses. h is projected normal to the oblique ray.
 * Endpoint intersections are flagged instead of claiming indoor accuracy. */
export function profile(a: Point, b: Point, env: Environment, detail = false): Geometry {
  const range = dist(a, b),
    horizontal = dist2(a, b),
    elevation = el(a, b),
    azimuth = az(a, b)
  const walls: Geometry['walls'] = []
  let nuFactor = -Infinity,
    clearance = Infinity,
    obstacle = '',
    edgeAt = 0,
    foliageM = 0
  let groundClear = true,
    blocked = false,
    inside = false,
    steep = false
  const reflectionAt = a.z / (a.z + b.z)
  const loX = Math.min(a.x, b.x),
    hiX = Math.max(a.x, b.x),
    loY = Math.min(a.y, b.y),
    hiY = Math.max(a.y, b.y)
  for (const o of env) {
    if (o.xmin > hiX || o.xmax < loX || o.ymin > hiY || o.ymax < loY) continue
    for (const [entry, exit] of spans(a, b, o.polygon)) {
      if (detail) walls.push({ entry, exit, height: o.height, id: o.id, name: o.name, kind: o.kind })
      const z1 = lerp(a.z, b.z, entry),
        z2 = lerp(a.z, b.z, exit)
      const lowest = Math.min(z1, z2)
      // Height of a reflected segment is |z_ground - u(z_ground+z_air)|.
      if (Math.abs(a.z - (a.z + b.z) * clamp(reflectionAt, entry, exit)) <= o.height) groundClear = false
      if (o.kind === 'trees') {
        if (o.height > lowest)
          foliageM +=
            range *
            (exit - entry) *
            (Math.abs(z1 - z2) < 1e-8 ? 1 : clamp((o.height - lowest) / Math.abs(z1 - z2)))
        continue
      }
      if (lowest <= o.height) blocked = true
      if ((entry === 0 && a.z <= o.height) || (exit === 1 && b.z <= o.height)) inside = true
      // For a clear, long roof the least fractional clearance can be inside the span.
      const stationary = (a.z - o.height) / (a.z + b.z - 2 * o.height)
      for (const k of [entry, exit, stationary]) {
        if (!(k > 0 && k < 1 && k >= entry && k <= exit)) continue
        const c = lerp(a.z, b.z, k) - o.height
        const h = (-c * horizontal) / Math.max(range, 1e-9)
        const v = h * Math.sqrt(2 / (Math.max(1, range) * k * (1 - k)))
        if (v > nuFactor) {
          nuFactor = v
          clearance = c
          edgeAt = k
          obstacle = o.name
          steep = Math.abs(h) / (Math.max(range, 1e-9) * k * (1 - k)) > 0.2
        }
      }
    }
  }
  if (inside) {
    nuFactor = Math.max(nuFactor, 8)
    steep = true
  }
  return {
    range,
    horizontal,
    elevation,
    azimuth,
    walls,
    foliageM,
    nuFactor,
    clearance,
    edgeAt,
    obstacle,
    blocked,
    groundClear,
    steep,
    inside,
  }
}

/** Gain relative to ground antenna boresight. The same pointing is used
 * when evaluating the wanted path and all other incident directions. */
export function groundLoss(a: Antenna, g: Point, target: Point, incoming: Point) {
  if (a.pointing === 'omni') return 0
  const azi = a.pointing === 'track' ? az(g, target) : a.azimuth
  const elev = a.pointing === 'track' ? el(g, target) : a.elevation
  const e = el(g, incoming) * DEG
  const dot =
    Math.cos(e) * Math.cos(elev * DEG) * Math.cos((az(g, incoming) - azi) * DEG) +
    Math.sin(e) * Math.sin(elev * DEG)
  const theta = Math.acos(clamp(dot, -1, 1)) / DEG
  return Math.min(28, 12 * (theta / a.hpbw) ** 2)
}
/** Effective airframe: yaw clockwise from +north, pitch nose up, roll right down.
 * Short dipole pattern and projected linear polarisation with diversity floor. */
export function airLoss(a: Antenna, p: PathState, other: Point) {
  if (!a.airPattern) return { pattern: 0, polar: 0 }
  const y = p.yaw * DEG,
    t = p.pitch * DEG,
    r = p.roll * DEG
  const ux = Math.cos(y) * Math.sin(r) - Math.sin(y) * Math.sin(t) * Math.cos(r)
  const uy = -Math.sin(y) * Math.sin(r) - Math.cos(y) * Math.sin(t) * Math.cos(r)
  const uz = Math.cos(t) * Math.cos(r)
  const d = Math.max(dist(p, other), 1e-9),
    nx = (other.x - p.x) / d,
    ny = (other.y - p.y) / d,
    nz = (other.z - p.z) / d
  const dot = nx * ux + ny * uy + nz * uz
  const nd = Math.max(0, 1 - dot * dot),
    ng = Math.max(0, 1 - nz * nz)
  const pol = nd * ng > 1e-8 ? clamp((uz - dot * nz) ** 2 / (nd * ng)) : 1
  // Broad null clipped for multiple tilted antenna elements, rear fuselage penalty.
  const front = nx * Math.sin(y) * Math.cos(t) + ny * Math.cos(y) * Math.cos(t) + nz * Math.sin(t)
  const pattern = -db(0.16 + 0.84 * nd) + a.bodyLoss * Math.max(0, -front) ** 2
  return { pattern, polar: -db(Math.max(linear(-a.polFloor), pol)) }
}
