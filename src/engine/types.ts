/** Units throughout: metres in a local east/north/up frame, seconds,
 * MHz for carrier and noise bandwidth, dBm for absolute powers.
 * The simulation kernel has no network, browser or UI dependencies. */
export type XY = { x: number; y: number }
export type Point = XY & { z: number }
export type Attitude = { yaw: number; pitch: number; roll: number }
export type Waypoint = Point & Attitude & { t: number }
export type PathState = Waypoint & { vx: number; vy: number; vz: number; speed: number }
export interface Obstacle {
  id: string
  name: string
  kind: 'roof' | 'trees' | 'ridge'
  polygon: XY[]
  height: number // top elevation in same reference as z
}
export type Source = Point & {
  id: string
  name: string
  active: boolean
  center: number
  bw: number
  eirp: number
  duty: number // 0 .. 1 when no explicit on-air windows are given
  windows?: [number, number][] // time intervals [start_s,end_s)
  onMs: number // mean burst length
  exponent: number // CI exponent, 1 m anchor
  extraLoss: number // wall/feeder loss
  leakageDb: number // fraction of total energy in adjoining shoulders, expressed as positive attenuation
}
export type BandId = 0 | 1
export type Pair<T> = [T, T]
export type Policy = 'low' | 'high' | 'auto'
export type Direction = 'down' | 'up'
export interface Calibration {
  bias100: number // extra dB at 100 m
  exponent: number
  sigma: number
  source: string
}
export interface Band {
  center: number
  bw: number
  airEirp: number
  groundEirp: number
  airGain: number
  groundGain: number
  nfAir: number
  nfGround: number
  calibration: Calibration
}
export type Antenna = {
  pointing: 'omni' | 'track' | 'fixed'
  azimuth: number // degrees clockwise from north
  elevation: number
  hpbw: number
  airPattern: boolean
  bodyLoss: number
  polFloor: number
  branches: 1 | 2 | 4
  corr: number
  miscLoss: number
}
export interface Channel {
  mode: 'free' | 'geometry' | 'fading' | 'fitted' | 'urban'
  reflect: boolean
  diffraction: boolean
  polarization: 'TE' | 'TM'
  groundEps: number
  conductivity: number
  roughness: number // RMS metres
  sigma: number
  decorrelation: number
  crossBand: number
  kLoS: number
  kNLoS: number
  delayNs: number
  foliage: number // dB/m at 2440
  noiseTemp: number // external antenna noise temperature in K
  acsDb: number
  bins: 8 | 16 | 32 | 64
}
export interface Service {
  videoMbps: number
  commandMbps: number
  deadlineMs: number
  overhead: number // effective time/frequency resource factor
  downShare: number
  threshold: number // wideband SINR outage threshold, dB
  margin: number
  filterMs: number
  holdMs: number
  hysteresisDb: number
  switchMs: number
  gapDb: number
}
export type TracePoint = {
  t: number
  signal?: number
  disturbance?: number
  pathLoss?: number
  taps?: [number, number, number][]
  spectrum?: [number, number, number][]
}
export type Trace = {
  name: string
  center: number
  bw: number
  direction: Direction
  points: TracePoint[]
  exclusiveEnd?: boolean
  referenceNoise?: number
}
export interface Scenario {
  version: 1
  name: string
  scene: 'river' | 'town' | 'lake' | 'field' | 'custom'
  seed: number
  stepMs: number
  direction: Direction
  policy: Policy
  ground: Point
  track: Waypoint[]
  obstacles: Obstacle[]
  sources: Source[]
  bands: Pair<Band>
  antenna: Antenna
  channel: Channel
  service: Service
  traces: Pair<Trace | null>
}
export interface Geometry {
  range: number
  horizontal: number
  elevation: number
  azimuth: number
  walls: { entry: number; exit: number; height: number; id: string; name: string; kind: Obstacle['kind'] }[]
  foliageM: number
  obstacle: string
  clearance: number // m, vertical, at dominant edge
  nuFactor: number // v * sqrt(lambda)
  edgeAt: number
  blocked: boolean
  groundClear: boolean
  steep: boolean
  inside: boolean
}
export interface Ray {
  label: string
  delayNs: number // relative
  re: number
  im: number
  doppler: number
}
export interface Budget {
  freq: number
  bandwidth: number
  eirp: number
  rxGain: number
  fspl: number
  diffraction: number
  foliage: number
  correction: number
  shadow: number
  airPattern: number
  polarLoss: number
  groundPattern: number
  misc: number
  base: number
  fading: number
  total: number
  branch: number
  doppler: number
  rmsNs: number
  kDb: number | null
  mode: string
}
export interface SourceLevel {
  name: string
  id: string
  freq: number
  bw: number
  distance: number
  received: number
  coupling: number
  fraction: number
  included: number
  active: boolean
}
export interface Snapshot {
  state: PathState
  geometry: Geometry
  budget: Budget
  sources: SourceLevel[]
  tones: { freq: number; s: number; i: number; n: number; sinr: number; re: number; im: number }[]
  paths: Ray[]
  states: { weight: number; sinr: number; effective: number; mask: number }[]
  trace?: TracePoint
  band: BandId
}
export type RFPoint = {
  signal: number
  interference: number
  noise: number
  sinr: number
  snr: number
  effective: number
  capacity: number
  outage: number // fraction of this slot in threshold outage
  inr: number
  loss: number
  shadow: number
  fading: number
  doppler: number
  rmsNs: number
  external: boolean
  directSignal: boolean
  externalTaps: boolean
  externalInterference: boolean
}
export type Frame = RFPoint & {
  t: number
  dt: number
  band: BandId
  rate: number
  delay: number
  lost: number
  mcs: number
  bler: number
  gap: number
  changed: boolean
}
export interface Summary {
  duration: number
  p05: number
  median: number
  p95: number
  min: number
  meanRate: number
  p05Rate: number
  meanCapacity: number
  outage: number
  belowDemand: number
  longest: number
  lost: number
  p95Delay: number
  switched: number
  highTime: number
  iLimited: number
  avgI: number
  avgS: number
  delivered: number
  queued: number
  meanBler: number
}
export interface Series {
  frames: Frame[]
  summary: Summary
}
export interface RouteSample extends PathState {
  range: number
  elevation: number
  blocked: boolean
  inside: boolean
}
export type Result = { path: RouteSample[]; low: Series; high: Series; auto: Series; warnings: string[] }
export type Field = {
  x: number
  y: number
  w: number
  h: number
  nx: number
  ny: number
  z: number
  band: BandId
  values: number[]
}
export type Metric = 'sinr' | 'signal' | 'interference'
export type Trial = { seed: number } & Record<Policy, Summary>
export const policies = ['low', 'high', 'auto'] as const
export const bands = [0, 1] as const
export const fixed = ['low', 'high'] as const
export const bandNames = ['2.4 GHz', '5.8 GHz'] as const
export const policyNames = { low: '2.4 GHz', high: '5.8 GHz', auto: '双频自适应' }
export const modes = {
  free: '自由空间',
  geometry: '几何双径',
  fading: '几何 + 随机多径',
  fitted: '数据拟合',
  urban: '城市射线统计',
}
export const duration = (s: Scenario) => s.track.at(-1)!.t
export const demand = (s: Scenario) => (s.direction === 'down' ? s.service.videoMbps : s.service.commandMbps)
