import { DEG, az, db, dist, fspl, linear, mean, quantile } from './math'
import type { Calibration, TracePoint, Scenario, Trace, Waypoint, Obstacle, Point, XY, BandId } from './types'
import { validate } from './validate'
import { waypoint } from './presets'
type Row = Record<string, string>
export function parseCsv(text: string): Row[] {
  if (text.length > 20e6) throw Error('文件超过 20 MB，请截取任务片段。')
  text = text
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
  const values: string[][] = []
  let quote = false,
    field = '',
    row: string[] = []
  for (let i = 0; i <= text.length; i++) {
    const ch = i === text.length ? '\n' : text[i]
    if (ch === '"') {
      if (quote && text[i + 1] === '"') {
        field += '"'
        i++
      } else quote = !quote
    } else if (!quote && (ch === ',' || ch === '\n')) {
      row.push(field.trim())
      field = ''
      if (ch === '\n') {
        if (row.some(Boolean)) values.push(row)
        row = []
      }
    } else field += ch
  }
  if (quote) throw Error('CSV 含未闭合引号。')
  if (values.length < 2) throw Error('需要带表头且至少含一行数据的 CSV。')
  const names = values.shift()!.map((k) => k.toLowerCase())
  if (names.some((x) => !x) || new Set(names).size !== names.length) throw Error('CSV 表头为空或重复。')
  return values.map((r, i) => {
    if (r.length !== names.length) throw Error('CSV 第 ' + (i + 2) + ' 行列数不正确。')
    return Object.fromEntries(names.map((k, j) => [k, r[j]]))
  })
}
function get(r: Row, key: string, i: number, fallback?: number) {
  const v = r[key]
  if ((!v && fallback === undefined) || (!!v && !Number.isFinite(Number(v))))
    throw Error('第 ' + (i + 2) + ' 行缺少有效的 ' + key + '。')
  return v ? Number(v) : fallback!
}
export function csv(rows: (string | number | null | undefined | boolean)[][]) {
  const encode = (x: string | number | null | undefined | boolean) => {
    if (x == null || (typeof x === 'number' && Number.isNaN(x))) return ''
    if (typeof x === 'number') return Number.isFinite(x) ? String(+x.toFixed(9)) : x < 0 ? '-Inf' : 'Inf'
    const raw = String(x),
      safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
  }
  return '\uFEFF' + rows.map((row) => row.map(encode).join(',')).join('\r\n') + '\r\n'
}
export function trajectory(text: string): Waypoint[] {
  const rows = parseCsv(text)
  return rows.map((r, i) => {
    const p = { x: get(r, 'east_m', i), y: get(r, 'north_m', i) }
    const q = rows[i + 1],
      yaw = q
        ? az(p, { x: get(q, 'east_m', i + 1), y: get(q, 'north_m', i + 1) })
        : i
          ? az({ x: get(rows[i - 1], 'east_m', i - 1), y: get(rows[i - 1], 'north_m', i - 1) }, p)
          : 0
    return waypoint(
      get(r, 'time_s', i),
      p.x,
      p.y,
      get(r, 'height_m', i),
      get(r, 'yaw_deg', i, yaw),
      get(r, 'pitch_deg', i, 0),
      get(r, 'roll_deg', i, 0),
    )
  })
}
// Calibrated interval files add constant metadata. Keep old point-sample
// files compatible, including the exact terminal snapshot when requested.
function traceMeta(rows: Row[]) {
  const out: Pick<Trace, 'exclusiveEnd' | 'referenceNoise'> = {}
  if ('end_exclusive' in rows[0]) {
    if (rows.some((r) => r.end_exclusive !== '1'))
      throw Error('区间回放的 end_exclusive 列须全部为 1，最后一行只标记截止时刻。')
    out.exclusiveEnd = true
  }
  if ('rx_noise_dbm' in rows[0]) {
    const n = get(rows[0], 'rx_noise_dbm', 0)
    if (rows.some((r, i) => get(r, 'rx_noise_dbm', i) !== n))
      throw Error('一次回放只能使用一个接收噪声基准。')
    out.referenceNoise = n
  }
  return out
}
export function traceFile(text: string, name: string, s: Scenario, i: BandId): Trace {
  const b = s.bands[i],
    data = parseCsv(text)
  const points: TracePoint[] = data.map((r, j) => {
    if ('rssi_dbm' in r) throw Error('RSSI 可能包含干扰与噪声，请用独立测得的 signal_dbm。')
    if (get(r, 'freq_mhz', j) !== b.center || get(r, 'bw_mhz', j) !== b.bw)
      throw Error('第 ' + (j + 2) + ' 行频率或带宽与当前链路不符。')
    if (r.direction !== s.direction)
      throw Error('第 ' + (j + 2) + ' 行方向与当前链路不一致，请使用 down / up。')
    return {
      t: get(r, 'time_s', j),
      ...(r.signal_dbm ? { signal: get(r, 'signal_dbm', j) } : {}),
      ...(r.path_loss_db ? { pathLoss: get(r, 'path_loss_db', j) } : {}),
      ...(r.i_plus_n_dbm ? { disturbance: get(r, 'i_plus_n_dbm', j) } : {}),
    }
  })
  const tr = { name, center: b.center, bw: b.bw, direction: s.direction, points, ...traceMeta(data) }
  const next = structuredClone(s)
  next.traces[i] = tr
  validate(next)
  return tr
}

export interface Observation {
  d: number
  f: number
  pl: number
  split?: string
}
export type Fit = ReturnType<typeof fit>
export function observations(text: string): Observation[] {
  const rows = parseCsv(text)
  if (rows.length > 100000) throw Error('请将样本数降到 10 万以内。')
  return rows.map((r, i) => {
    if ('rssi_dbm' in r) throw Error('未分离的 RSSI 不能用于信号衰减拟合。请确认测量口径。')
    const d = get(r, 'distance_m', i),
      f = get(r, 'freq_mhz', i)
    if (d < 1 || d > 50000) throw Error('距离须在 1–50000 m 范围内。')
    if (!((f >= 2400 && f <= 2483.5) || (f >= 5725 && f <= 5850)))
      throw Error('需要 2.4 或 5.8 GHz 单频段数据。')
    if (!!r.path_loss_db === !!r.signal_dbm)
      throw Error('每行提供 path_loss_db 或独立信号 signal_dbm，二选一。')
    const pl = r.path_loss_db
      ? get(r, 'path_loss_db', i)
      : get(r, 'eirp_dbm', i) + get(r, 'rx_gain_dbi', i) - get(r, 'misc_loss_db', i) - get(r, 'signal_dbm', i)
    if (pl < 0 || pl > 300) throw Error('第 ' + (i + 2) + ' 行路径损耗超出 0–300 dB。')
    if (r.split && r.split !== 'train' && r.split !== 'test') throw Error('split 列只接受 train 或 test。')
    return { d, f, pl, split: r.split }
  })
}
export function mad(res: number[]) {
  const m = quantile(res, 0.5)
  return (
    1.4826 *
    quantile(
      res.map((x) => Math.abs(x - m)),
      0.5,
    )
  )
}
function solve(data: Observation[], robust: boolean) {
  const x = data.map((a) => Math.log10(a.d / 100)),
    y = data.map((a) => a.pl - fspl(a.d, a.f))
  let intercept = 0,
    slope = 0,
    weights = x.map(() => 1)
  if (Math.max(...x) - Math.min(...x) < Math.log10(1.5))
    throw Error('训练集最大与最小距离之比应至少为 1.5，以区分偏置和斜率。')
  for (let k = 0; k < (robust ? 16 : 1); k++) {
    let s = 0,
      sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0
    for (let i = 0; i < x.length; i++) {
      const w = weights[i]
      s += w
      sx += w * x[i]
      sy += w * y[i]
      sxx += w * x[i] * x[i]
      sxy += w * x[i] * y[i]
    }
    const den = s * sxx - sx * sx
    if (Math.abs(den) < 1e-12) throw Error('训练距离分布过窄。')
    slope = (s * sxy - sx * sy) / den
    intercept = (sy - slope * sx) / s
    if (robust) {
      const r = y.map((v, i) => v - slope * x[i] - intercept)
      const cut = 1.345 * Math.max(0.001, mad(r))
      weights = r.map((v) => Math.min(1, cut / Math.max(1e-9, Math.abs(v))))
    }
  }
  const errors = y.map((v, i) => v - slope * x[i] - intercept)
  return {
    bias100: intercept,
    exponent: 2 + slope / 10,
    sigma: robust ? mad(errors) : Math.sqrt(errors.reduce((a, v) => a + v * v, 0) / (errors.length - 2)),
  }
}
const rmse = (x: number[]) => Math.sqrt(mean(x.map((v) => v * v)))
/** Fit on training rows only. Never randomly mix adjacent points into holdout. */
export function fit(data: Observation[], name: string, robust = true) {
  if (data.length < 10) throw Error('至少需要 10 行数据，建议按独立飞行划分训练和验证。')
  const band: BandId = data[0].f > 3000 ? 1 : 0
  if (data.some((p) => (p.f > 3000 ? 1 : 0) !== band)) throw Error('请按 2.4 和 5.8 GHz 分开拟合。')
  const tagged = data.some((p) => !!p.split)
  if (tagged && data.some((p) => !p.split)) throw Error('使用 split 时每行都要指定 train 或 test。')
  const n = Math.floor(0.7 * data.length)
  const train = data.filter((p, i) => (tagged ? p.split === 'train' : i < n))
  const test = data.filter((p, i) => (tagged ? p.split === 'test' : i >= n))
  if (train.length < 6 || test.length < 3) throw Error('至少需要 6 个训练点和 3 个验证点。')
  const calibration: Calibration = { ...solve(train, robust), source: name }
  const predict = (a: Observation) =>
    fspl(a.d, a.f) + calibration.bias100 + 10 * (calibration.exponent - 2) * Math.log10(a.d / 100)
  const errors = test.map((p) => predict(p) - p.pl)
  const distances = train.map((p) => p.d)
  const range = [Math.min(...distances), Math.max(...distances)]
  const extrapolated = test.filter((p) => p.d < range[0] || p.d > range[1]).length
  const rows = data.map((p, i) => ({
    ...p,
    train: tagged ? p.split === 'train' : i < n,
    base: fspl(p.d, p.f),
    pred: predict(p),
  }))
  return {
    calibration,
    band,
    robust,
    tagged,
    range,
    extrapolated,
    train: train.length,
    test: test.length,
    rows,
    trainRMSE: rmse(train.map((p) => predict(p) - p.pl)),
    baseRMSE: rmse(test.map((p) => fspl(p.d, p.f) - p.pl)),
    rmse: rmse(errors),
    mae: mean(errors.map(Math.abs)),
    bias: mean(errors),
    p90: quantile(errors.map(Math.abs), 0.9),
  }
}

/** GeoJSON FeatureCollection: local metric format or small-area WGS84
 * with an explicitly supplied ground anchor. Do not infer the CRS. */
export function importGeo(text: string, s: Scenario): Scenario {
  if (text.length > 12e6) throw Error('GeoJSON 超过 12 MB，请先裁剪。')
  const data = JSON.parse(text)
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features))
    throw Error('需要 GeoJSON FeatureCollection。')
  const features = data.features as any[]
  const stations = features.filter((f) => f.geometry?.type === 'Point' && f.properties?.role === 'ground')
  const local = data.units === 'm'
  if (stations.length > 1 || (!local && !stations.length))
    throw Error('经纬度坐标需要一个 role=ground 的地面站点。局部坐标请设顶层 units 为 m。')
  const anchor = stations[0]?.geometry.coordinates ?? [0, 0]
  const radius = 6378137
  const convert = (c: number[]): XY => {
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) throw Error('坐标须为数值。')
    if (!local && (Math.abs(c[1]) > 85 || Math.abs(c[0]) > 180))
      throw Error('WGS84 经纬度超出局部投影适用范围。')
    return local
      ? { x: c[0], y: c[1] }
      : {
          x: radius * DEG * (c[0] - anchor[0]) * Math.cos(anchor[1] * DEG),
          y: radius * DEG * (c[1] - anchor[1]),
        }
  }
  const next = structuredClone(s)
  if (stations.length)
    next.ground = {
      ...convert(anchor),
      z: anchor[2] ?? stations[0].properties.height_m ?? stations[0].properties.height ?? s.ground.z,
    }
  const obs: Obstacle[] = []
  let route = false
  for (const f of features) {
    const props = f.properties ?? {},
      coords = f.geometry?.coordinates
    switch (f.geometry?.type) {
      case 'MultiPolygon':
      case 'Polygon': {
        const polygons = f.geometry.type === 'Polygon' ? [coords] : coords
        for (const rings of polygons) {
          if (rings.length !== 1) throw Error('请先拆分含内环的多边形。')
          const polygon: XY[] = rings[0].map(convert)
          if (polygon.length > 1 && dist({ ...polygon[0], z: 0 }, { ...polygon.at(-1)!, z: 0 }) < 1e-6)
            polygon.pop()
          const height = Number(props.height_m ?? props.height)
          if (!Number.isFinite(height)) throw Error('每个轮廓须提供数值 height 或 height_m。')
          obs.push({
            id: 'geo' + obs.length,
            name: String(props.name ?? '地物 ' + (obs.length + 1)),
            kind: props.kind ?? 'roof',
            height,
            polygon,
          })
        }
        break
      }
      case 'LineString': {
        if (route) throw Error('仅支持一条航线。')
        route = true
        const points: Point[] = coords.map((c: number[]) => ({
          ...convert(c),
          z: c[2] ?? props.height_m ?? 60,
        }))
        const velocity = props.speed_mps ?? 10
        if (!Number.isFinite(velocity) || velocity <= 0) throw Error('航速 speed_mps 必须是正数。')
        for (const name of ['times_s', 'yaw_deg', 'pitch_deg', 'roll_deg']) {
          const values = props[name]
          if (
            values !== undefined &&
            (!Array.isArray(values) || values.length !== points.length || !values.every(Number.isFinite))
          )
            throw Error(name + ' 必须为与航点一一对应的数值数组。')
        }
        let t = 0
        next.track = points.map((p, i) => {
          if (i) t += dist(p, points[i - 1]) / velocity
          return waypoint(
            props.times_s?.[i] ?? t,
            p.x,
            p.y,
            p.z,
            props.yaw_deg?.[i] ??
              (i < points.length - 1 ? az(p, points[i + 1]) : az(points[Math.max(0, i - 1)], p)),
            props.pitch_deg?.[i] ?? 0,
            props.roll_deg?.[i] ?? 0,
          )
        })
        break
      }
      case 'Point':
        if (props.role !== 'ground') throw Error('Point 仅支持地面站 role=ground。')
        break
      default:
        throw Error('仅支持地物多边形、地面站与航线。')
    }
  }
  if (!obs.length && !route && !stations.length) throw Error('场景为空。')
  next.obstacles = obs
  next.scene = 'custom'
  next.traces = [null, null]
  next.sources = []
  if (!route && !local) throw Error('经纬度场景需要 LineString 航线，以免沿用无关的示例航迹。')
  validate(next)
  return next
}
export function geoExport(s: Scenario) {
  const xy = (p: XY) => [p.x, p.y]
  return {
    type: 'FeatureCollection',
    units: 'm',
    features: [
      {
        type: 'Feature',
        properties: { role: 'ground' },
        geometry: { type: 'Point', coordinates: [s.ground.x, s.ground.y, s.ground.z] },
      },
      {
        type: 'Feature',
        properties: {
          times_s: s.track.map((w) => w.t),
          yaw_deg: s.track.map((w) => w.yaw),
          pitch_deg: s.track.map((w) => w.pitch),
          roll_deg: s.track.map((w) => w.roll),
        },
        geometry: { type: 'LineString', coordinates: s.track.map((p) => [p.x, p.y, p.z]) },
      },
      ...s.obstacles.map((o) => ({
        type: 'Feature',
        properties: { name: o.name, height: o.height, kind: o.kind },
        geometry: { type: 'Polygon', coordinates: [[...o.polygon.map(xy), xy(o.polygon[0])]] },
      })),
    ],
  }
}

/** Receive-plane I+N spectrum. Values are power per Hz, never dBFS. Every
 * snapshot must continuously cover the selected filter. Keep actual bins
 * so simulations with different subband counts can still be replayed. */
export function spectrumFile(text: string, name: string, s: Scenario, i: BandId): Trace {
  const rows = parseCsv(text),
    b = s.bands[i],
    lo = b.center - b.bw / 2,
    hi = lo + b.bw
  const times = new Map<number, [number, number, number][]>()
  if (rows.length > 250000) throw Error('超过 25 万个频谱单元，请按时段或频率裁剪。')
  rows.forEach((r, j) => {
    if (r.direction !== s.direction) throw Error('第 ' + (j + 2) + ' 行方向与当前不符。')
    const t = get(r, 'time_s', j),
      c = get(r, 'bin_center_mhz', j),
      w = get(r, 'bin_width_mhz', j),
      psd = get(r, 'psd_dbm_hz', j)
    if (w <= 0 || psd < -300 || psd > -10) throw Error('第 ' + (j + 2) + ' 行测量带宽或 dBm/Hz 值不合理。')
    if (!times.has(t)) times.set(t, [])
    const l = Math.max(lo, c - w / 2),
      h = Math.min(hi, c + w / 2)
    if (h - l > 1e-9) times.get(t)!.push([l, h, psd])
  })
  const points: TracePoint[] = Array.from(times, ([t, spectrum]) => {
    spectrum.sort((a, b) => a[0] - b[0])
    let edge = lo,
      mw = 0
    for (const [l, h, p] of spectrum) {
      if (Math.abs(edge - l) > 1e-6) throw Error(t + ' s 的频谱包含缺口或重复覆盖，请核对每个 bin 的边界。')
      mw += (h - l) * 1e6 * linear(p)
      edge = h
    }
    if (Math.abs(edge - hi) > 1e-6) throw Error(t + ' s 未完整覆盖 ' + lo + '–' + hi + ' MHz。')
    return { t, disturbance: db(mw), spectrum }
  }).sort((a, b) => a.t - b.t)
  const tr = { name, center: b.center, bw: b.bw, direction: s.direction, points, ...traceMeta(rows) }
  const target = structuredClone(s)
  target.traces[i] = tr
  validate(target)
  return tr
}

/** Explicit on-air windows. All devices share the scenario clock, so
 * simultaneous transmissions and carrier-sense deferrals can be replayed. */
export function intervalsFile(text: string, end: number): [number, number][] {
  const rows = parseCsv(text)
  if (rows.length > 100000) throw Error('每个设备最多 10 万个区间。')
  let last = 0
  return rows.map((r, j) => {
    const x = get(r, 'start_s', j),
      y = get(r, 'end_s', j)
    if (x < last || x < 0 || y <= x || y > end)
      throw Error('第 ' + (j + 2) + ' 行区间应按时序排列，长度为正，互不重叠且位于航程内。')
    last = y
    return [x, y]
  })
}

/** Each snapshot supplies one band-integrated reference power and a
 * complex impulse response at the RF centre. Never infer phase from PDP. */
export function cirFile(text: string, name: string, s: Scenario, i: BandId): Trace {
  const b = s.bands[i],
    data = parseCsv(text)
  if (data.length > 250000) throw Error('超过 25 万个抽头，请先截取航段。')
  const groups = new Map<number, TracePoint>()
  data.forEach((r, j) => {
    if ('rssi_dbm' in r) throw Error('RSSI 不能作为 CIR 的目标功率。')
    if (get(r, 'freq_mhz', j) !== b.center || get(r, 'bw_mhz', j) !== b.bw || r.direction !== s.direction)
      throw Error('第 ' + (j + 2) + ' 行中心频率、带宽或收发方向不匹配。')
    const t = get(r, 'time_s', j)
    const p: TracePoint = {
      t,
      taps: [],
      ...(r.signal_dbm ? { signal: get(r, 'signal_dbm', j) } : {}),
      ...(r.path_loss_db ? { pathLoss: get(r, 'path_loss_db', j) } : {}),
      ...(r.i_plus_n_dbm ? { disturbance: get(r, 'i_plus_n_dbm', j) } : {}),
    }
    if (!groups.has(t)) groups.set(t, p)
    const z = groups.get(t)!
    if (z.signal !== p.signal || z.pathLoss !== p.pathLoss || z.disturbance !== p.disturbance)
      throw Error('第 ' + (j + 2) + ' 行与同时刻其他抽头的整带功率基准不一致。')
    z.taps!.push([get(r, 'delay_ns', j), get(r, 'h_re', j), get(r, 'h_im', j)])
  })
  const points = Array.from(groups.values()).sort((a, b) => a.t - b.t)
  for (const p of points) p.taps!.sort((a, b) => a[0] - b[0])
  const tr = { name, center: b.center, bw: b.bw, direction: s.direction, points }
  const test = structuredClone(s)
  test.traces[i] = tr
  validate(test)
  return tr
}

/** Align signal-only and disturbance-only observations. Restrict to the
 * intersection of acquisition windows, using only causal previous samples. */
export function complementary(a: Trace, b: Trace) {
  const kind = (z: Trace) =>
    z.points[0].disturbance === undefined
      ? 1
      : z.points[0].signal === undefined && z.points[0].pathLoss === undefined
        ? 2
        : 0
  return a.center === b.center && a.bw === b.bw && a.direction === b.direction && kind(a) * kind(b) === 2
}
export function joinTraces(a: Trace, b: Trace, s: Scenario, i: BandId): Trace {
  if (!complementary(a, b)) throw Error('合并需要同频同向的一组目标信号和一组独立的 I+N。')
  const begin = Math.max(a.points[0].t, b.points[0].t),
    end = Math.min(a.points.at(-1)!.t, b.points.at(-1)!.t)
  if (end <= begin) throw Error('两组回放没有足够的共同时间段。')
  const times = Array.from(
    new Set([...a.points, ...b.points].map((x) => x.t).filter((t) => t >= begin && t <= end)),
  ).sort((x, y) => x - y)
  let j = 0,
    k = 0
  const points = times.map((t) => {
    while (a.points[j + 1] && a.points[j + 1].t <= t) j++
    while (b.points[k + 1] && b.points[k + 1].t <= t) k++
    const [signal, noise] =
      a.points[j].disturbance === undefined ? [a.points[j], b.points[k]] : [b.points[k], a.points[j]]
    return {
      ...signal,
      t,
      disturbance: noise.disturbance,
      ...(noise.spectrum ? { spectrum: noise.spectrum } : {}),
    }
  })
  const tr = {
    ...a,
    name: (a.name + ' + ' + b.name).slice(0, 200),
    points,
    exclusiveEnd: Boolean(
      (a.exclusiveEnd && a.points.at(-1)!.t === end) || (b.exclusiveEnd && b.points.at(-1)!.t === end),
    ),
    referenceNoise: a.referenceNoise ?? b.referenceNoise,
  }
  const test = { ...s, traces: s.traces.slice() as Scenario['traces'] }
  test.traces[i] = tr
  validate(test)
  return tr
}
