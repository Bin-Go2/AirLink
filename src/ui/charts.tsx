import React, { useState, useMemo, useId, useRef } from 'react'
import { clamp, quantile } from '../engine/math'
import { colors, fmt, useSize } from './common'
export type Line = {
  name: string
  color: string
  v: number[]
  width?: number
  dash?: boolean
  area?: boolean
}
export type Mark = { v: number; name: string; color?: string }
export type ChartProps = {
  lines: Line[]
  x?: number[]
  xUnit?: string
  yUnit?: string
  cursor?: number
  seek?: (i: number) => void
  height?: number
  min?: number
  max?: number
  mark?: Mark
  legend?: boolean
  smooth?: number
  vLines?: number[]
  digits?: number
  description?: string
  stick?: boolean
}
export function Legend({ items }: { items: { color: string; name: string; dash?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((a, j) => (
        <span key={j}>
          <i style={{ borderColor: a.color, borderTopStyle: a.dash ? 'dashed' : 'solid' }} />
          {a.name}
        </span>
      ))}
    </div>
  )
}
function nice(span: number) {
  const base = 10 ** Math.floor(Math.log10(span))
  return ([1, 2, 2.5, 5, 10].find((x) => span <= base * x) ?? 10) * base
}
export function Chart(props: ChartProps) {
  const {
    lines,
    x,
    xUnit = '',
    yUnit = '',
    height: targetHeight = 220,
    cursor,
    seek,
    min,
    max,
    mark,
    legend = true,
    smooth = 0,
    vLines,
    digits = 1,
    stick = false,
  } = props
  const [ref, { w, h: renderedHeight }] = useSize<HTMLDivElement>()
  const height = ref.current ? renderedHeight : targetHeight
  const [hover, setHover] = useState<number | null>(null)
  const gid = useId().replace(/[^a-z0-9]/gi, '')
  const drag = useRef(false)
  const n = lines[0]?.v.length ?? 0
  const left = w < 450 ? 40 : 46,
    top = 13,
    pw = Math.max(30, w - left - (w < 450 ? 20 : 27)),
    ph = height - top - 29
  const x0 = x?.[0] ?? 0,
    x1 = x?.at(-1) ?? Math.max(1, n - 1),
    span = x1 - x0 || 1
  const px = (v: number) => left + ((v - x0) / span) * pw
  const loc = (j: number) => px(x?.[j] ?? j)
  const meta = useMemo(() => {
    let lo = Infinity,
      hi = -Infinity
    for (const l of lines)
      for (const v of l.v)
        if (Number.isFinite(v)) {
          lo = Math.min(v, lo)
          hi = Math.max(v, hi)
        }
    if (!Number.isFinite(lo)) {
      lo = -100
      hi = 0
    }
    if (mark) {
      lo = Math.min(mark.v, lo)
      hi = Math.max(mark.v, hi)
    }
    if (hi === lo) {
      lo -= 2
      hi += 2
    }
    lo = min ?? lo
    hi = max ?? hi
    if (hi <= lo) hi = lo + 1
    const dy = nice((hi - lo) / (height > 160 ? 5 : 4.5))
    const bottom = min ?? Math.floor(lo / dy) * dy,
      upper = max ?? Math.ceil(hi / dy) * dy
    const ticksY: number[] = []
    for (let v = Math.ceil(bottom / dy - 1e-8) * dy; v <= upper + 1e-6 && ticksY.length < 10; v += dy)
      ticksY.push(v)
    const dx = nice(span / Math.min(10, Math.max(2, pw / 72)))
    const ticksX: number[] = []
    for (let v = Math.ceil(x0 / dx - 1e-8) * dx; v <= x1 + 1e-8 && ticksX.length < 14; v += dx) ticksX.push(v)
    return { bottom, upper, ticksX, ticksY, dx, dy }
  }, [lines, n, w, height, mark?.v, min, max, x1, x0])
  const { bottom, upper, ticksX, ticksY, dx, dy } = meta
  const py = (v: number) => top + (ph * (upper - clamp(v, bottom, upper))) / (upper - bottom)
  const graph = useMemo(
    () =>
      lines.map((l, j) => {
        const segs: string[] = [],
          maxs: string[] = [],
          mins: string[] = [],
          bars: string[] = []
        const resolution = Math.max(1, Math.ceil(n / pw / 1.5), smooth)
        const xj = (i: number) => loc(clamp(i, 0, n - 1)).toFixed(2)
        const yj = (v: number) => py(v).toFixed(2)
        for (let i = 0; i < n; i += resolution) {
          const end = Math.min(i + resolution, n)
          const vals: number[] = []
          for (let k = i; k < end; k++) vals.push(l.v[k] === -Infinity ? bottom : l.v[k])
          const x2 = xj(i + Math.floor((end - i - 1) / 2))
          const v = resolution === 1 ? l.v[i] : quantile(vals, 0.5)
          segs.push(x2 + ',' + yj(v))
          if (resolution > 1) {
            maxs.push(x2 + ',' + yj(Math.max(...vals)))
            mins.push(x2 + ',' + yj(Math.min(...vals)))
          }
          if (stick) bars.push('M' + x2 + ' ' + (top + ph) + 'V' + yj(v))
        }
        return (
          <g key={j}>
            <defs>
              <linearGradient id={gid + 'l' + j} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor={l.color} stopOpacity=".19" />
                <stop offset="1" stopColor={l.color} stopOpacity=".015" />
              </linearGradient>
            </defs>
            {l.area && (
              <polygon
                points={left + ',' + (top + ph) + ' ' + segs.join(' ') + ' ' + (left + pw) + ',' + (top + ph)}
                fill={'url(#' + gid + 'l' + j + ')'}
              />
            )}
            {maxs.length > 0 && (
              <polygon
                points={maxs.concat(mins.reverse()).join(' ')}
                fill={l.color}
                opacity={lines.length > 1 ? 0.085 : 0.14}
              />
            )}
            {stick ? (
              <path
                d={bars.join(' ')}
                stroke={l.color}
                strokeWidth={Math.min(14, (0.58 * pw) / n)}
                fill="none"
              />
            ) : (
              <polyline
                fill="none"
                strokeWidth={l.width ?? 1.9}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={segs.join(' ')}
                strokeDasharray={l.dash ? '5 4' : undefined}
                stroke={l.color}
              />
            )}
          </g>
        )
      }),
    [n, lines, pw, ph, x, upper, bottom, stick, smooth],
  )
  const hit = (e: React.PointerEvent<SVGSVGElement>) => {
    if (n < 1) return 0
    const px0 = clamp((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / pw)
    if (!x) return Math.round(px0 * (n - 1))
    const q = x0 + px0 * span
    let a = 0,
      b = n - 1
    while (a < b) {
      const m = (a + b) >>> 1
      if (x[m] < q) a = m + 1
      else b = m
    }
    return a > 0 && Math.abs(q - x[a - 1]) < Math.abs(q - x[a]) ? a - 1 : a
  }
  const h = hover !== null ? clamp(hover, 0, n - 1) : null
  const ui = (j: number, hovered = false) => (
    <g opacity={hovered ? 0.7 : 1}>
      <line
        x1={loc(j)}
        x2={loc(j)}
        y1={top - 3}
        y2={top + ph}
        stroke={hovered ? '#8697aa' : '#243d62'}
        strokeDasharray={hovered ? '3 3' : undefined}
        strokeWidth={hovered ? 1 : 1.1}
      />
      {lines.map(
        (l, k) =>
          Number.isFinite(l.v[j]) && (
            <circle
              key={k}
              cx={loc(j)}
              cy={py(l.v[j])}
              r={hovered ? 3 : 4.3}
              fill={l.color}
              stroke="#fff"
              strokeWidth="2"
            />
          ),
      )}
    </g>
  )
  return (
    <div className="chart">
      {legend && (
        <Legend
          items={mark ? [...lines, { name: mark.name, color: mark.color ?? colors.red, dash: true }] : lines}
        />
      )}
      <div className="plot" ref={ref} style={{ height: targetHeight }}>
        <svg
          width={w}
          height={height}
          viewBox={`0 0 ${w} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={props.description ?? lines.map((x) => x.name).join('、')}
          style={{ cursor: seek ? 'crosshair' : 'default', touchAction: seek ? 'pan-y' : 'auto' }}
          onPointerDown={(e) => {
            if (seek) {
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = true
              seek(hit(e))
            }
            setHover(hit(e))
          }}
          onPointerMove={(e) => {
            const idx = hit(e)
            if (drag.current && seek) seek(idx)
            setHover(idx)
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={() => {
            drag.current = false
            setHover(null)
          }}
          onPointerCancel={() => {
            drag.current = false
            setHover(null)
          }}
        >
          {ticksX.map((v) => (
            <g key={v}>
              <line x1={px(v)} x2={px(v)} y1={top} y2={top + ph} stroke="#edf1f6" strokeDasharray="3 3" />
              <text x={px(v)} y={top + ph + 19} textAnchor={px(v) > w - 33 ? 'end' : 'middle'}>
                {+v.toFixed(dx < 0.1 ? 3 : dx < 1 ? 2 : 1)}
                {xUnit}
              </text>
            </g>
          ))}
          {ticksY.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={left + pw}
                y1={py(v)}
                y2={py(v)}
                stroke="#e6ecf3"
                strokeDasharray={v === bottom ? '0' : '3 3'}
              />
              <text x={left - 9} y={py(v) + 4} textAnchor="end">
                {+v.toFixed(dy < 0.1 ? 3 : dy < 1 ? 2 : 1)}
              </text>
            </g>
          ))}
          {vLines?.map((i, j) => (
            <line
              key={j}
              x1={loc(i)}
              x2={loc(i)}
              y1={top}
              y2={top + ph}
              stroke={colors.violet}
              strokeOpacity=".32"
              strokeDasharray="3 3"
            />
          ))}
          {graph}
          {mark && (
            <line
              x1={left}
              y1={py(mark.v)}
              x2={left + pw}
              y2={py(mark.v)}
              stroke={mark.color ?? colors.red}
              strokeWidth="1.2"
              strokeDasharray="5 4"
            />
          )}
          {cursor !== undefined && ui(clamp(cursor, 0, n - 1))}
          {h !== null && h !== cursor && ui(h, true)}
        </svg>
        {h !== null && n > 0 && (
          <div
            className="tooltip"
            style={{
              left: clamp(loc(h) + (loc(h) > w * 0.58 ? -167 : 12), 0, Math.max(0, w - 160)),
              top: 12,
            }}
          >
            <strong>
              {+(x?.[h] ?? h).toFixed(5)} {xUnit}
            </strong>
            {lines.map((l, j) => (
              <div key={j}>
                <i style={{ backgroundColor: l.color }} />
                {l.name}
                <b>
                  {fmt(l.v[h], digits)} {yUnit}
                </b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
export function Spark({ values, color = colors.blue }: { values: number[]; color?: string }) {
  const id = useId().replace(/[^a-z0-9]/gi, '')
  const lo = Math.min(...values),
    hi = Math.max(...values)
  const line = values
    .map(
      (v, j) =>
        ((j * 100) / (values.length - 1)).toFixed(2) +
        ',' +
        (30 - (27 * (v - lo)) / (hi - lo || 1)).toFixed(2),
    )
    .join(' ')
  return (
    <svg viewBox="0 0 100 34" preserveAspectRatio="none" className="spark">
      <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor={color} stopOpacity=".22" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </linearGradient>
      <polygon points={'0,34 ' + line + ' 100,34'} fill={'url(#' + id + ')'} />
      <polyline
        points={line}
        vectorEffect="non-scaling-stroke"
        stroke={color}
        strokeLinejoin="round"
        strokeWidth="1.7"
        fill="none"
      />
    </svg>
  )
}
export function Gauge({ margin }: { margin: number }) {
  const xy = (v: number, r: number) => {
    const a = Math.PI * (1 + v)
    return [63 + r * Math.cos(a), 62 + r * Math.sin(a)]
  }
  const p = clamp((margin + 15) / 40)
  return (
    <svg width="115" height="69" viewBox="0 0 126 75" className="gauge" aria-label="相对 SINR 门限的裕量">
      {Array.from({ length: 39 }, (_, i) => {
        const v = i / 38,
          [x, y] = xy(v, 48),
          [x1, y1] = xy(v, 58)
        return (
          <line
            key={i}
            x1={x}
            y1={y}
            x2={x1}
            y2={y1}
            stroke={v < 0.375 ? '#ef6171' : v < 0.51 ? '#f3ab36' : '#13b297'}
            strokeWidth="3.1"
            strokeLinecap="round"
            opacity={v > p + 0.01 ? 0.21 : 1}
          />
        )
      })}
      <path d={'M58,62 L' + xy(p, 43).join(',') + ' 68,62Z'} fill="#243958" />
      <circle cx="63" cy="62" r="6.1" fill="#243958" />
      <circle cx="63" cy="62" r="2.4" fill="white" />
    </svg>
  )
}
