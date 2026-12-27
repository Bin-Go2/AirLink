import type { Scenario, Obstacle, Waypoint, Band, Source } from './types'
import { hash, Random } from './math'
export const presetNames = ['滨江园区', '高楼街区', '开阔水面', '郊野巡航', '自由空间基准', '突发共存']
export const presetText = [
  '沿岸折返，经过树带、厂房和多个无线热点',
  '近距离绕楼，更强的多径与屋顶绕射',
  '低空掠过平静水面，观察镜面反射零陷',
  '视距为主，稀疏的接入点与林带',
  '等功率、全向、无外部干扰，与 Friis 对照',
  '在定点悬停中隔离同频与邻频突发',
]
export const references = [
  { name: 'Mini 4 Pro · SRRC 参考', p: [19, 29], note: '标称 <20 / <30 dBm，各留 1 dB。' },
  { name: 'Mini 4 Pro · CE 参考', p: [19, 13], note: '标称 <20 / <14 dBm，各留 1 dB。' },
  { name: 'Mini 4 Pro · FCC 参考', p: [32, 32], note: '标称均 <33 dBm，各留 1 dB。' },
  { name: '等功率对照', p: [19, 19], note: '隔离频率影响，不代表特定机型。' },
]
export function box(
  id: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  height: number,
  kind: Obstacle['kind'] = 'roof',
): Obstacle {
  return {
    id,
    name,
    kind,
    height,
    polygon: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  }
}
export function waypoint(
  t: number,
  x: number,
  y: number,
  z: number,
  yaw = 90,
  pitch = -4,
  roll = 0,
): Waypoint {
  return { t, x, y, z, yaw, pitch, roll }
}
export function source(
  id: string,
  name: string,
  center: number,
  x: number,
  y: number,
  duty: number,
  eirp = 16,
  onMs = 32,
  bw = 20,
  extraLoss = 6,
  z = 2,
): Source {
  return {
    id,
    name,
    x,
    y,
    z,
    active: true,
    center,
    bw,
    eirp,
    duty,
    onMs,
    extraLoss,
    exponent: 2.35,
    leakageDb: 29,
  }
}
function band(high: boolean): Band {
  return {
    center: high ? 5789.5 : 2437,
    bw: 20,
    airEirp: high ? 25 : 19,
    groundEirp: high ? 23 : 18,
    airGain: 2,
    groundGain: 4,
    nfAir: high ? 8 : 7,
    nfGround: high ? 6.5 : 5.5,
    calibration: { bias100: 0, exponent: 2, sigma: 0, source: '初始自由空间' },
  }
}
function base(): Scenario {
  const track: Waypoint[] = [
    waypoint(0, 74, -19, 35, 29),
    waypoint(13, 181, 144, 58, 58, -7, 12),
    waypoint(30, 417, 181, 74, 94, -4, 0),
    waypoint(47, 650, 120, 78, 112, -6, 5),
    waypoint(62, 838, 25, 91, 139, -4, 15),
    waypoint(76, 767, -159, 68, 236, -6, 24),
    waypoint(96, 472, -193, 54, 281, -4, 5),
    waypoint(112, 236, -126, 44, 288, -5, -9),
    waypoint(123, 90, -64, 37, 294, 0, 0),
  ]
  const obstacles = [
    box('r1', '办公楼 A', 163, 37, 53, 35, 24),
    box('r2', '连廊', 223, 55, 39, 18, 10),
    box('r3', '厂房 B', 315, 29, 61, 52, 33),
    box('r4', '仓库', 405, 56, 36, 27, 15),
    box('r5', '园区北楼', 536, 154, 65, 33, 49),
    box('r6', '研究楼', 450, -132, 54, 48, 35),
    box('r7', '会展中心', 552, -83, 93, 46, 29),
    box('r8', '商业楼', 326, -144, 50, 53, 27),
    box('r9', '停车楼', 700, 56, 45, 39, 24),
    box('r10', '南区厂房', 674, -134, 36, 52, 18),
    box('r11', '展览馆', 788, -73, 61, 42, 28),
    box('r12', '码头仓库', 60, 163, 50, 19, 9),
    box('t1', '沿路树带', 99, -37, 65, 13, 10, 'trees'),
    box('t2', '行道树', 383, 96, 72, 15, 14, 'trees'),
    box('t3', '林地', 581, -175, 72, 49, 19, 'trees'),
    box('t4', '河岸林', 260, 185, 74, 24, 12, 'trees'),
  ]
  return {
    version: 1,
    scene: 'river',
    name: presetNames[0],
    seed: 4173,
    stepMs: 20,
    direction: 'down',
    policy: 'auto',
    ground: { x: 0, y: 0, z: 1.6 },
    track,
    obstacles,
    bands: [band(false), band(true)],
    antenna: {
      pointing: 'omni',
      azimuth: 90,
      elevation: 12,
      hpbw: 82,
      airPattern: true,
      bodyLoss: 2,
      polFloor: 12,
      branches: 2,
      corr: 0.45,
      miscLoss: 1.5,
    },
    channel: {
      mode: 'fading',
      reflect: true,
      diffraction: true,
      polarization: 'TM',
      groundEps: 9,
      conductivity: 0.025,
      roughness: 0.022,
      sigma: 2.6,
      decorrelation: 32,
      crossBand: 0.68,
      kLoS: 10,
      kNLoS: -3,
      delayNs: 45,
      foliage: 0.28,
      noiseTemp: 290,
      acsDb: 32,
      bins: 16,
    },
    service: {
      videoMbps: 9,
      commandMbps: 0.25,
      deadlineMs: 175,
      overhead: 0.68,
      downShare: 0.8,
      threshold: 5,
      margin: 1.5,
      filterMs: 200,
      holdMs: 500,
      hysteresisDb: 1.3,
      switchMs: 110,
      gapDb: 3.5,
    },
    sources: [
      source('a', '办公区 Wi-Fi', 2437, 132, 82, 0.43, 16, 21, 20, 10),
      source('b', '访客热点', 2422, -35, -105, 0.22, 12, 48, 20, 8),
      source('c', '展厅 Wi-Fi', 5785, 130, -92, 0.42, 19, 85, 20, 8),
      source('d', '路侧接入点', 5825, 686, 27, 0.26, 17, 42, 40, 2, 4.5),
    ],
    traces: [null, null],
  }
}
export function preset(index = 0): Scenario {
  const s = base()
  s.name = presetNames[index] ?? presetNames[0]
  if (index === 1) {
    s.scene = 'town'
    s.track = [
      waypoint(0, 12, -32, 32, 10),
      waypoint(6, 38, 32, 44, 60),
      waypoint(14, 110, 68, 52, 96),
      waypoint(23, 174, 10, 60, 160),
      waypoint(31, 152, -61, 72, 242),
      waypoint(40, 70, -65, 63, 289),
      waypoint(48, 11, -20, 46, 305),
    ]
    const r = new Random(hash(12, 'town'))
    s.obstacles = []
    for (let i = -2; i <= 4; i++) {
      for (let j = -2; j <= 1; j++) {
        if (i === 0 && j === -1) continue
        const h = i < 1 ? 9 + r.next() * 10 : 17 + r.next() * 33
        const id = 'U' + i + '_' + j
        s.obstacles.push(
          box(
            id,
            '楼宇 ' + (s.obstacles.length + 1),
            i * 47 + 10,
            j * 49 + 8,
            22 + r.next() * 10,
            23 + r.next() * 8,
            Math.round(h),
          ),
        )
      }
    }
    s.sources = [
      source('a', '公寓 Wi-Fi', 2437, 26, -24, 0.55, 17, 46, 20, 14),
      source('c', '商场热点', 5785, -20, -12, 0.48, 16, 28, 20, 10),
      source('e', '公共 Wi-Fi', 2427, -53, 4, 0.25, 18, 38, 20, 5),
    ]
    Object.assign(s.channel, { sigma: 3.4, kLoS: 7, kNLoS: -5, delayNs: 80, bins: 32 })
  } else if (index === 2) {
    s.scene = 'lake'
    s.obstacles = []
    s.sources = []
    s.track = [
      waypoint(0, 67, -8, 17, 62, 0),
      waypoint(25, 339, 122, 17, 87, 0),
      waypoint(60, 785, 74, 17, 100, 0),
      waypoint(95, 1202, -55, 17, 110, 0),
    ]
    Object.assign(s.channel, {
      mode: 'geometry',
      bins: 64,
      polarization: 'TE',
      groundEps: 72,
      conductivity: 0.5,
      roughness: 0.004,
    })
    s.antenna.airPattern = false
    s.policy = 'high'
  } else if (index === 3 || index === 4) {
    s.scene = 'field'
    s.obstacles = []
    s.sources = []
    s.track = [
      waypoint(0, 95, -62, 50, 63, 0),
      waypoint(50, 720, 152, 88, 86, 0),
      waypoint(107, 1510, 74, 100, 100, 0),
      waypoint(165, 2310, -225, 116, 111, 0),
    ]
    if (index === 3) {
      s.obstacles = [
        box('t', '林带', 166, -9, 76, 39, 17, 'trees'),
        box('r', '低丘', 812, 5, 260, 120, 45, 'ridge'),
      ]
      s.sources = [source('a', '民居热点', 2437, -150, -30, 0.12, 14, 30, 20, 9)]
      Object.assign(s.channel, { sigma: 1.6, kLoS: 13, delayNs: 26 })
    } else {
      s.track = [waypoint(0, 100, 0, 1.6, 90, 0), waypoint(60, 1000, 0, 1.6, 90, 0)]
      s.policy = 'low'
      s.channel.mode = 'free'
      s.antenna.airPattern = false
      s.antenna.miscLoss = 0
      s.bands.forEach((b, i) =>
        Object.assign(b, {
          center: i ? 5800 : 2440,
          airEirp: 19,
          groundEirp: 19,
          airGain: 0,
          groundGain: 0,
          nfGround: 6,
          nfAir: 6,
        }),
      )
    }
  } else if (index === 5) {
    s.scene = 'field'
    s.obstacles = []
    s.channel.mode = 'free'
    s.antenna.airPattern = false
    s.track = [waypoint(0, 435, 30, 58, 90, 0), waypoint(35, 435, 30, 58, 90, 0)]
    s.sources = [
      source('a', '同频热点', 2437, 56, 85, 0.32, 16, 145, 20, 5),
      source('b', '邻频热点', 2457, 24, -36, 0.54, 17, 50, 20, 3),
    ]
    s.policy = 'low'
    s.stepMs = 5
  }
  return s
}

/** Controlled 35 s experiments. The powers, seeds, gates and policy must
 * match the examples used to generate the published paired statistics. */
export const pairKeys = ['sync', 'alternate', 'short', 'long'] as const
export type PairKey = (typeof pairKeys)[number]
export function pairedExample(key: PairKey): Scenario {
  const s = preset(5)
  if (key === 'sync' || key === 'alternate') {
    s.name = key === 'sync' ? '双源 · 同步占用' : '双源 · 交替占用'
    s.sources = [
      source('a', '设备 A', 2437, 40, 40, 0.5, 16, 50),
      source('b', '设备 B', 2437, -40, 40, 0.5, 16, 50),
    ]
    for (const [i, x] of s.sources.entries()) {
      const offset = i && key === 'alternate' ? 1 : 0
      x.windows = Array.from({ length: 350 }, (_, j) => [(j * 2 + offset) / 20, (j * 2 + offset + 1) / 20])
    }
  } else {
    s.name = key === 'short' ? '单源 · 短突发' : '单源 · 长突发'
    s.sources = s.sources.slice(0, 1)
    s.sources[0].onMs = key === 'short' ? 2 : 200
  }
  return s
}
