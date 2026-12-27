import { Random, clamp } from '../engine/math'
import type { Scenario, Field, XY, Metric } from '../engine/types'
import { bounds } from '../engine/geometry'
type Ctx = CanvasRenderingContext2D
export interface View {
  cx: number
  cy: number
  scale: number
  w: number
  h: number
}
export const screen = (a: XY, v: View) => ({
  x: (a.x - v.cx) * v.scale + v.w / 2,
  y: v.h / 2 - (a.y - v.cy) * v.scale,
})
export const world = (x: number, y: number, v: View) => ({
  x: (x - v.w / 2) / v.scale + v.cx,
  y: (v.h / 2 - y) / v.scale + v.cy,
})
const hex = (s: string) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16))
export const heatColors = ['#c93659', '#ed7047', '#f9c35b', '#78d69b', '#12a797', '#1076b8']
const palette = heatColors.map(hex)
export const heatLevels = { signal: [-110, -55], interference: [-110, -60], sinr: [-10, 30] } as const
export function heatRGBA(value: number, metric: Metric) {
  if (Number.isNaN(value)) return [0, 0, 0, 0]
  const [a, b] = heatLevels[metric]
  let t = clamp((value - a) / (b - a))
  if (metric === 'interference') t = 1 - t
  const n = t * (palette.length - 1),
    p = Math.min(palette.length - 2, Math.floor(n)),
    f = n - p
  const rgb = palette[p].map((c, i) => Math.round(c * (1 - f) + palette[p + 1][i] * f))
  return [...rgb, Number.isNaN(value) ? 0 : 187]
}
export function heatImage(field: Field, key: Metric) {
  const tile = document.createElement('canvas')
  tile.width = field.nx
  tile.height = field.ny
  const ctx = tile.getContext('2d')!,
    im = ctx.createImageData(tile.width, tile.height)
  for (let j = 0; j < tile.height; j++)
    for (let i = 0; i < tile.width; i++) {
      const val = field.values[(tile.height - 1 - j) * tile.width + i]
      if (!Number.isNaN(val)) im.data.set(heatRGBA(val, key), 4 * (tile.width * j + i))
    }
  ctx.putImageData(im, 0, 0)
  return tile
}
function helpers(c: Ctx, v: View) {
  const k = v.scale
  const label = (x: number, y: number, name: string, angle = 0, color = '#788b93', size = 11) => {
    c.save()
    c.translate(x, y)
    c.scale(1 / k, -1 / k)
    c.rotate(angle)
    c.font = '500 ' + size + 'px "Noto Sans CJK SC",sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.strokeStyle = 'rgba(255,255,255,.86)'
    c.lineWidth = 3.5
    c.strokeText(name, 0, 0)
    c.fillStyle = color
    c.fillText(name, 0, 0)
    c.restore()
  }
  const path = (d: string, fill: string, stroke = '', width = 1) => {
    const p = new Path2D(d)
    if (fill) {
      c.fillStyle = fill
      c.fill(p)
    }
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = width
      c.stroke(p)
    }
  }
  const road = (d: string, width: number, big = false) => {
    path(d, '', '#d0dbe2', width + 2.3)
    path(d, '', big ? '#fffdf8' : '#fff', width)
    if (big) path(d, '', '#f0dfbb', width * 0.16)
  }
  const rect = (x: number, y: number, w: number, h: number, r: number, col: string) => {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = col
    c.fill()
  }
  const trees = (x: number, y: number, w: number, h: number, n: number, r: Random) => {
    for (let j = 0; j < n; j++) {
      const xx = x + w * r.next(),
        yy = y + h * r.next(),
        sz = 2 + r.next() * 4.8
      c.beginPath()
      c.arc(xx + 1, yy - 1, sz, 0, Math.PI * 2)
      c.fillStyle = 'rgba(75,132,106,.13)'
      c.fill()
      c.beginPath()
      c.arc(xx, yy, sz, 0, Math.PI * 2)
      c.fillStyle = ['#add6bf', '#b8ddc6', '#b2d9c3', '#c2e0c7'][j % 4]
      c.fill()
    }
  }
  return { path, label, road, rect, trees }
}
function river(c: Ctx, v: View) {
  const { path, label, road, rect, trees } = helpers(c, v)
  c.fillStyle = '#e9eef1'
  c.fillRect(-1800, -1250, 4300, 2800)
  // Illustrative land parcels, roads and water. Only extruded solids enter propagation.
  const r = new Random(7816626)
  for (let i = -3; i < 9; i++)
    for (let j = -3; j < 4; j++) {
      const x = i * 145 - 81,
        y = j * 114 - 79
      const color = ['#dfe8eb', '#e4eaed', '#dfe7eb', '#e1eaee', '#e6ebef'][(i * 3 + j + 31) % 5]
      rect(x + 6, y + 6, 133, 102, 7, color)
      for (let q = 0; q < 3; q++) {
        const w = 14 + 27 * r.next(),
          h = 14 + 20 * r.next()
        rect(x + 11 + r.next() * (122 - w), y + 12 + r.next() * (92 - h), w, h, 2, '#d5e0e69c')
      }
    }
  // parks and landscaped commons
  rect(-73, -67, 125, 92, 13, '#d3eada')
  rect(363, -64, 119, 86, 18, '#cfe8d7')
  rect(516, 42, 118, 96, 11, '#d3eadb')
  rect(78, -176, 111, 84, 8, '#d2e9d9')
  rect(657, 44, 123, 92, 7, '#d3e9dd')
  rect(226, 49, 116, 85, 8, '#dcebe3')
  rect(795, -292, 122, 90, 9, '#cae6d4')
  path(
    'M-1810 -190 Q-980 -150 -550 -165 Q-163 -77 -30 -104 T174 -233 Q218 -257 422 -257L460 -1250H-1810Z',
    '#c9e6d3',
  )
  path(
    'M-1810 -220 Q-870 -208 -580 -270 Q-140 -135 -6 -215 Q169 -328 414 -296L409 -1250H-1810Z',
    '#b3ddec',
    '#a0cedf',
    2,
  )
  path(
    'M-1810 122 Q-1060 42 -420 72 Q-109 72 105 93 T477 212 Q795 292 1000 117 L1890 158 L1900 740H-1810Z',
    '#c7e6d2',
  )
  trees(-90, 111, 389, 91, 80, r)
  trees(498, 178, 318, 60, 55, r)
  trees(-61, -56, 101, 75, 29, r)
  trees(378, -58, 89, 68, 30, r)
  trees(85, -167, 101, 74, 33, r)
  trees(662, 49, 107, 81, 23, r)
  trees(199, -277, 267, 49, 46, r)
  trees(546, 45, 78, 80, 33, r)
  trees(808, -283, 94, 59, 38, r)
  // walking trails and water edge
  path('M-187 100Q141 83 305 177T665 225 Q909 204 1086 45', '', '#fcfff7', 3)
  path(
    'M-1810 160 Q-970 70 -371 114 Q-136 137 51 139T308 211 Q479 310 684 275 Q931 223 1136 56 L2230 86 L2250 590 Q932 501 651 411 T259 388 Q-98 224 -371 256 Q-1010 312 -1810 291Z',
    '#b2deef',
    '#98cddf',
    3,
  )
  path(
    'M-1650 165 Q-960 89 -311 135 Q-100 155 51 155T307 227 Q476 322 684 291 Q964 224 1165 60',
    '',
    '#d5eef6',
    1.6,
  )
  path('M-640 250 Q-390 201 -170 225 Q31 235 180 293T463 362', '', '#d5edf4', 1.3)
  for (const [x, y, w] of [
    [-56, 191, 24],
    [89, 214, 22],
    [431, 287, 17],
    [887, 246, 25],
  ]) {
    path('M' + x + ' ' + y + 'l' + w + ' 1l-4 -5l-' + (w - 7) + ' 0Z', '#ffffffc9')
  }
  // parallel streets, courtyards and smaller roads
  for (let i = -2; i < 9; i++) {
    const x = i * 145 - 81,
      y = [-30, 120, 125, 112, 145, 178, 190, 170, 100, 80, 64][i + 2]
    const south = i < 2 ? -193 : -600
    road('M' + x + ' ' + south + ' V' + y, 8)
  }
  road('M-1810 -193H2240', 10)
  road('M-1810 -79H2240', 13)
  road('M-1810 35H2240', 10)
  road('M190 149H920', 9)
  road('M-1810 81 H-350 C67 82 177 96 310 151 S626 258 800 177 S992 69 1274 43', 14, true)
  road('M-1810 -193H-548 Q-458 -193 -400 -174 Q-110 -21 63 -18 Q345 1 570 -12T969 -6L1412 89', 18, true)
  road('M157 -1320 V-412 L209 -193V35 Q205 93 164 122L-91 339 Q-181 448 -291 550', 11)
  road('M735 -480 Q769 -302 785 -140 T989 198L1201 485', 13, true)
  for (const d of [
    'M-162 -143L85 -108Q255 -6 405 -79T713 -153',
    'M340 35Q324 119 433 193',
    'M442 -193L442 -79',
    'M15 39L90 130',
    'M572 34V-194',
    'M866 36V-192',
    'M20 -78L27 -14L61 16',
    'M645 -78L690 0',
    'M497 -128H641',
  ]) {
    path(d, '', '#fafdff', 4)
  }
  // Waterfront quay anchored to the embankment and footpath.
  path('M36 115L50 199L119 199L122 132L142 115Z', '#dce6e6', '#fff', 3)
  path('M56 106V145H106V101 M44 191H120', '', '#fbfcfb', 5)
  path('M38 140L33 211H127V194', '', '#9fbace', 2.5)
  // Sports ground and small courts
  rect(535, 68, 77, 43, 20, '#dbb5a4')
  rect(540, 73, 67, 33, 15, '#f9ebdc')
  rect(542, 75, 63, 29, 13, '#add5bc')
  rect(548, 78, 51, 23, 3, '#a1d1b1')
  path('M574 78V101 M548 78H599V101H548Z', '', '#f4fff9', 1)
  path('M400 -67 Q367 -18 407 6T471 -33L456 -64Q424 -49 400 -67Z', '#b3dfe6', '#fff', 3)
  path('M-44 -53Q50 -35 0 15T-44 -53', '', '#f5fbef', 3)
  if (v.scale > 0.49) {
    label(678, 253, '栖 江', 0.14, '#6499ae', 14)
    label(545, 198, '滨 江 路', -0.1)
    label(418, -34, '中央公园', 0, '#568c79')
    label(274, -76, '梧 桐 路', 0)
    label(668, -194, '南 环 路')
    label(211, 7, '科 创 大 道', -0.065)
    label(862, 102, '会展东区', 0, '#8997a6')
    label(65, 70, '望江公园', 0, '#639781')
    label(320, 118, '研发园区', 0, '#798d9f')
  }
}
function other(c: Ctx, v: View, s: Scenario) {
  const { path, label, road, rect, trees } = helpers(c, v)
  const r = new Random(7683)
  if (s.scene === 'lake') {
    c.fillStyle = '#bde3f1'
    c.fillRect(-10000, -12000, 24000, 24000)
    path(
      'M-4000 -3000L-82 -1200Q150 -237 34 -48T88 425 Q313 691 77 1672L-3333 1672Z',
      '#cee5d0',
      '#f0f6e7',
      15,
    )
    road('M-400 -1300Q76 -315 -43 -32T68 616', 18)
    path('M-47 1L68 -2L70 -21H-37Z', '#eae5df', '#fff', 4)
    trees(-410, -600, 276, 1300, 270, r)
    for (let j = 0; j < 37; j++) {
      const x = 160 + r.next() * 1330,
        y = 520 - r.next() * 1050
      path('M' + x + ' ' + y + 'q42 -11 78 0t86 0', '', '#d6eef7', 2)
    }
    label(583, -110, '开 阔 水 域', 0, '#719cad', 15)
  } else if (s.scene === 'town') {
    c.fillStyle = '#e2e8ec'
    c.fillRect(-320, -440, 1200, 1000)
    for (let i = -6; i < 12; i++)
      for (let j = -6; j < 7; j++) {
        const x = i * 47,
          y = j * 49
        rect(x + 3, y + 3, 41, 43, 3, (i + j) % 4 === 2 ? '#d2e8da' : '#d9e2e9')
        trees(x + 4, y + 4, 2, 36, 6, r)
      }
    for (let i = -6; i < 12; i++) road('M' + i * 47 + ' -340V510', i % 3 === 0 ? 5 : 3, i % 3 === 0)
    for (let j = -6; j < 8; j++) road('M-400 ' + j * 49 + 'H650', j % 3 === 0 ? 5 : 3, j % 3 === 0)
    label(93, -88, '南 区')
    label(115, 99, '北 环 路')
  } else if (s.scene === 'field') {
    c.fillStyle = '#e5eddf'
    c.fillRect(-1600, -2800, 6400, 6000)
    for (let i = -5; i < 19; i++)
      for (let j = -6; j < 8; j++) {
        const x = i * 168 - 119,
          y = j * 138 - 58
        rect(
          x + 2,
          y + 1,
          163,
          132,
          5,
          ['#d8e8d9', '#e8edde', '#dfebd6', '#d2e4cc', '#e8ebd9'][Math.floor(r.next() * 5)],
        )
        if (r.next() < 0.15) trees(x, y, 160, 130, 100, r)
      }
    path('M-420 6Q308 88 753 5T1486 -102Q2426 147 3500 -62', '', '#b9dfec', 27)
    road('M-500 -117Q115 -38 490 -133T1675 84L3060 462', 16, true)
    road('M224 -1843L58 -14Q34 128 406 392T758 1207', 11)
  }
}
function grid(c: Ctx, v: View) {
  const step = 10 ** Math.floor(Math.log10(150 / v.scale))
  const distance = step * v.scale < 45 ? step * 5 : step
  const lo = world(0, v.h, v),
    hi = world(v.w, 0, v)
  c.lineWidth = 0.65 / v.scale
  c.strokeStyle = '#7798b136'
  c.fillStyle = '#8096a9'
  for (let x = Math.ceil(lo.x / distance) * distance; x < hi.x; x += distance) {
    c.beginPath()
    c.moveTo(x, lo.y)
    c.lineTo(x, hi.y)
    c.stroke()
    c.save()
    c.translate(x + 4 / v.scale, lo.y + 12 / v.scale)
    c.scale(1 / v.scale, -1 / v.scale)
    c.font = '10px sans-serif'
    c.fillText(Math.round(x) + ' E', 0, 0)
    c.restore()
  }
  for (let y = Math.ceil(lo.y / distance) * distance; y < hi.y; y += distance) {
    c.beginPath()
    c.moveTo(lo.x, y)
    c.lineTo(hi.x, y)
    c.stroke()
    c.save()
    c.translate(lo.x + 6 / v.scale, y + 4 / v.scale)
    c.scale(1 / v.scale, -1 / v.scale)
    c.font = '10px sans-serif'
    c.fillText(Math.round(y) + ' N', 0, 0)
    c.restore()
  }
}
export function basemap(
  canvas: HTMLCanvasElement,
  s: Scenario,
  v: View,
  plain: boolean,
  tile?: HTMLCanvasElement,
  field?: Field,
) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2),
    k = v.scale
  canvas.width = v.w * ratio
  canvas.height = v.h * ratio
  const c = canvas.getContext('2d')!
  c.scale(ratio, ratio)
  c.fillStyle = '#edf2f6'
  c.fillRect(0, 0, v.w, v.h)
  c.translate(v.w / 2, v.h / 2)
  c.scale(k, -k)
  c.translate(-v.cx, -v.cy)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (plain || s.scene === 'custom') grid(c, v)
  else if (s.scene === 'river') river(c, v)
  else other(c, v, s)
  if (tile && field) c.drawImage(tile, field.x, field.y, field.w, field.h)
  const sorted = s.obstacles.map((o) => ({ o, b: bounds(o.polygon) })).sort((a, b) => b.b.ymin - a.b.ymin)
  for (const { o, b } of sorted) {
    const path = new Path2D()
    o.polygon.forEach((p, j) => (j ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
    path.closePath()
    if (o.kind === 'roof') {
      const tall = Math.min(14 / k, o.height * 0.29)
      c.save()
      c.translate(tall * 0.9, -tall * 0.85)
      c.fillStyle = '#7286a13d'
      c.fill(path)
      c.restore()
      c.fillStyle = '#acbdcb'
      c.fill(path)
      for (let j = 0; j < o.polygon.length; j++) {
        const p = o.polygon[j],
          q = o.polygon[(j + 1) % o.polygon.length]
        c.beginPath()
        c.moveTo(p.x, p.y)
        c.lineTo(q.x, q.y)
        c.lineTo(q.x - tall * 0.33, q.y + tall)
        c.lineTo(p.x - tall * 0.33, p.y + tall)
        c.closePath()
        c.fillStyle = Math.abs(p.y - q.y) < Math.abs(p.x - q.x) ? '#9eafc1' : '#b7c6d1'
        c.fill()
      }
      c.save()
      c.translate(-tall * 0.33, tall)
      c.fillStyle = '#f7f9fb'
      c.fill(path)
      c.strokeStyle = '#b5c4cf'
      c.lineWidth = 0.85 / k
      c.stroke(path)
      c.clip(path)
      c.fillStyle = '#dfe7ed'
      const w = b.xmax - b.xmin,
        h = b.ymax - b.ymin
      c.fillRect(b.xmin + w * 0.1, b.ymin + h * 0.12, w * 0.8, h * 0.76)
      c.fillStyle = '#c0cdd8'
      c.fillRect(b.xmin + w * 0.2, b.ymin + h * 0.5, w * 0.24, h * 0.23)
      c.fillStyle = '#f6f9fb'
      c.fillRect(b.xmin + w * 0.18, b.ymin + h * 0.55, w * 0.24, h * 0.23)
      c.restore()
    } else {
      c.save()
      c.fillStyle = o.kind === 'ridge' ? '#d1d9b8' : '#9bcbb0'
      c.fill(path)
      c.clip(path)
      const rng = new Random(3780)
      if (o.kind === 'trees')
        helpers(c, v).trees(
          b.xmin,
          b.ymin,
          b.xmax - b.xmin,
          b.ymax - b.ymin,
          Math.min(120, Math.ceil(((b.xmax - b.xmin) * (b.ymax - b.ymin)) / 26)),
          rng,
        )
      else
        for (let j = 0; j < 10; j++) {
          c.strokeStyle = '#84966396'
          c.lineWidth = 1 / k
          c.beginPath()
          c.ellipse(
            (b.xmin + b.xmax) / 2,
            (b.ymin + b.ymax) / 2,
            ((b.xmax - b.xmin) * j) / 15,
            ((b.ymax - b.ymin) * j) / 15,
            0.1,
            0,
            Math.PI * 2,
          )
          c.stroke()
        }
      c.restore()
    }
  }
}
