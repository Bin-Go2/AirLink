import { occupancy } from '../engine/interference'
import React, { useEffect, useMemo, useState, useRef, useLayoutEffect } from 'react'
import {
  RadioTower,
  Map as MapIcon,
  Layers,
  Maximize2,
  Minimize2,
  LocateFixed,
  Plus,
  Minus,
  Download,
  Pencil,
  Wifi,
  Grid3X3,
  Move,
} from 'lucide-react'
import type { UI } from './common'
import { fmt, Busy, IconBtn, Seg, task, useSize, download, nameOf } from './common'
import { bandNames, Field, Metric, Scenario, BandId, XY, duration } from '../engine/types'
import { bounds } from '../engine/geometry'
import { clamp, dist2 } from '../engine/math'
import { fieldCSV } from '../engine/exports'
import { basemap, screen, world, heatImage, heatLevels, View } from './basemap'
import { validate } from '../engine/validate'

const metrics = { sinr: 'SINR', signal: '信号 S', interference: '干扰 I' }
function fitView(s: Scenario, w: number, h: number) {
  const ps: XY[] = [s.ground, ...s.track, ...s.sources]
  if (s.scene === 'custom') {
    for (const b of s.obstacles) ps.push(...b.polygon)
  }
  const { xmin, xmax, ymin, ymax } = bounds(ps)
  const x = Math.max(100, xmax - xmin),
    y = Math.max(100, ymax - ymin)
  const scale = Math.max(0.0001, Math.min(Math.max(175, w - 108) / x, Math.max(145, h - 139) / y))
  return { cx: (xmin + xmax) / 2, cy: (ymin + ymax) / 2 - 7 / scale, w, h, scale }
}
export function DroneIcon({ yaw = 0, size = 36 }: { yaw?: number; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="-25 -25 50 50"
      style={{ transform: 'rotate(' + yaw + 'deg)' }}
      fill="none"
      aria-hidden="true"
    >
      <g stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-14 -14 L14 14M14 -14L-14 14" />
        {[-1, 1].flatMap((a) =>
          [-1, 1].map((b) => (
            <g key={a + '_' + b} transform={'translate(' + 14 * a + ',' + 14 * b + ')'}>
              <circle r="8" strokeWidth="2.5" />
              <circle r="2.6" fill="currentColor" stroke="none" />
              <path d="M-5 2L5 -2" strokeWidth="2" />
            </g>
          )),
        )}
      </g>
      <path d="M-6 -7 L0 -11L6 -7V7Q0 13 -6 7Z" fill="currentColor" />
      <path d="M-2.5 -3L0 -5L2.5 -3" stroke="#2470ff" strokeWidth="2" />
    </svg>
  )
}
const pt = (p: XY) => p.x + ',' + p.y
function prettyScale(k: number) {
  const raw = 78 / k,
    unit = 10 ** Math.floor(Math.log10(raw))
  return [5, 2, 1].find((v) => v * unit <= raw)! * unit
}
type Target = { kind: 'ground' | 'source' | 'waypoint'; index: number }
type Pan = { x: number; y: number; view: View; id: number; target?: Target }
type MoveState = { target: Target; point: XY }
export function FlightMap({ ui }: { ui: UI }) {
  const { s, p, f, apply, settings, notify, seek } = ui
  const [box, { w, h }] = useSize<HTMLDivElement>()
  const [custom, move] = useState<Pick<View, 'cx' | 'cy' | 'scale'> | null>(null)
  const [plain, plainSet] = useState(false),
    [expanded, expand] = useState(false),
    [edit, setEdit] = useState(false)
  const [dragPos, setDrag] = useState<MoveState | null>(null)
  const [heat, setHeat] = useState(false),
    [metric, setMetric] = useState<Metric>('sinr')
  const [band, setBand] = useState<BandId>(f.band),
    [height, setH] = useState(65)
  const canvas = useRef<HTMLCanvasElement>(null),
    pan = useRef<Pan | null>(null)
  const home = useMemo(() => fitView(s, w, h), [s, w, h])
  const { cx, cy, scale } = custom ?? home
  const view = useMemo(() => ({ cx, cy, scale, w, h }), [cx, cy, scale, w, h])
  const [layer, setLayer] = useState<{ field: Field; tile: HTMLCanvasElement; key: Metric } | null>(null)
  const [loading, setLoad] = useState(false)
  const [hover, setHover] = useState<XY | null>(null)
  useEffect(() => {
    move(null)
    setLayer(null)
  }, [s.scene, s.name])
  useEffect(() => {
    if (!expanded) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [expanded])
  const zoom = (inc: number) => {
    const next = clamp((custom?.scale ?? home.scale) * inc, home.scale * 0.35, home.scale * 18)
    move({ scale: next, cx, cy })
  }
  useEffect(() => {
    if (!heat) {
      setLayer(null)
      setLoad(false)
      return
    }
    let stop: (() => void) | undefined
    setLoad(true)
    const t = setTimeout(() => {
      const nx = Math.min(235, Math.max(95, Math.round(w / 5))),
        ny = Math.min(175, Math.max(64, Math.round((h * nx) / w)))
      const base = {
        nx,
        ny,
        w: w / scale,
        h: h / scale,
        x: cx - w / scale / 2,
        y: cy - h / scale / 2,
        z: height,
        band,
      }
      stop = task<Field>(
        { kind: 'map', s, base, metric },
        (field) => {
          setLayer({ field, tile: heatImage(field, metric), key: metric })
          setLoad(false)
        },
        (msg) => {
          notify(msg, true)
          setLoad(false)
          setHeat(false)
        },
      )
    }, 160)
    return () => {
      clearTimeout(t)
      stop?.()
    }
  }, [heat, height, band, s, view, metric])
  useLayoutEffect(() => {
    if (canvas.current)
      basemap(canvas.current, s, view, plain, heat ? layer?.tile : undefined, heat ? layer?.field : undefined)
  }, [view, s, plain, layer, heat])
  const coord = (p: XY) => screen(p, view)
  const shown = (p: XY, kind: Target['kind'], index = 0) =>
    coord(dragPos && dragPos.target.kind === kind && dragPos.target.index === index ? dragPos.point : p)
  const gs = shown(s.ground, 'ground'),
    air = coord(p)
  const route = s.track.map((q, j) => shown(q, 'waypoint', j))
  const begin = (e: React.PointerEvent, target?: Target) => {
    e.stopPropagation()
    if (e.button !== 0) return
    if (target && !edit) return
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view, target }
    box.current?.setPointerCapture(e.pointerId)
  }
  const cursor = (e: React.PointerEvent) => {
    const rect = box.current!.getBoundingClientRect()
    return { x: e.clientX - rect.x, y: e.clientY - rect.y }
  }
  const dragging = (e: React.PointerEvent) => {
    const v = pan.current
    const pos = cursor(e)
    if (!v || v.id !== e.pointerId) {
      if (heat || edit) setHover(pos)
      return
    }
    if (v.target) {
      const q = world(pos.x, pos.y, view)
      setDrag({ target: v.target, point: { x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 } })
    } else {
      if (Math.hypot(e.clientX - v.x, e.clientY - v.y) > 3)
        move({ cx: v.view.cx - (e.clientX - v.x) / scale, cy: v.view.cy + (e.clientY - v.y) / scale, scale })
    }
  }
  const end = (e: React.PointerEvent) => {
    const v = pan.current
    if (!v || v.id !== e.pointerId) return
    pan.current = null
    if (v.target && dragPos) {
      const copy = structuredClone(s)
      const t = dragPos.target
      Object.assign(
        t.kind === 'ground' ? copy.ground : t.kind === 'source' ? copy.sources[t.index] : copy.track[t.index],
        dragPos.point,
      )
      setDrag(null)
      try {
        validate(copy)
        apply(copy, f.t)
      } catch (err) {
        notify((err as Error).message, true)
      }
    }
  }
  const L = prettyScale(scale),
    a = heatLevels[metric]
  const loadValue = () => {
    if (!layer || !hover || loading || !heat) return null
    const q = world(hover.x, hover.y, view),
      b = layer.field
    const j = Math.floor(((q.x - b.x) / b.w) * b.nx),
      i = Math.floor(((q.y - b.y) / b.h) * b.ny)
    if (j < 0 || i < 0 || j >= b.nx || i >= b.ny) return null
    return b.values[i * b.nx + j]
  }
  const v = loadValue()
  const wpDistance = Math.max(1, Math.ceil(route.length / 30))
  const duties = useMemo(() => s.sources.map((src) => occupancy(src, duration(s))), [s])
  const activeSource = s.sources.map((src, j) => ({ src, j, u: shown(src, 'source', j) }))
  const trackText = route.map(pt).join(' ')
  const prev = f.t === 0 ? [] : route.filter((_, j) => s.track[j].t <= f.t)
  const linkMid = { x: (gs.x + air.x) / 2, y: (gs.y + air.y) / 2 }
  function jump(e: React.MouseEvent) {
    if (edit) return
    const rect = box.current!.getBoundingClientRect(),
      x = e.clientX - rect.x,
      y = e.clientY - rect.y
    const q = world(x, y, view)
    let d = Infinity,
      i = 0
    ui.r.path.forEach((p, j) => {
      const z = dist2(q, p)
      if (z < d) {
        i = j
        d = z
      }
    })
    seek(i)
  }
  return (
    <div
      className={'map' + (expanded ? ' expanded' : '') + (edit ? ' editing' : '')}
      ref={box}
      onPointerMove={dragging}
      onPointerUp={end}
      onPointerCancel={() => {
        pan.current = null
        setDrag(null)
      }}
      onPointerLeave={() => setHover(null)}
    >
      <canvas ref={canvas} className="base" aria-label="仿真场景平面地图" />
      <svg className="marks" width={w} height={h} onPointerDown={(e) => begin(e)}>
        <defs>
          <radialGradient id="airRad">
            <stop offset="0" stopColor="#155cfc" stopOpacity=".29" />
            <stop offset="1" stopColor="#1b63ff" stopOpacity=".045" />
          </radialGradient>
        </defs>
        {activeSource
          .filter(({ src }) => src.active)
          .map(({ src, u, j }) => (
            <g key={src.id}>
              <circle cx={u.x} cy={u.y} r={20 + duties[j] * 27} fill="#fa962b" opacity=".08" />
              <circle
                cx={u.x}
                cy={u.y}
                r={20 + duties[j] * 27}
                stroke="#ef8b27"
                opacity=".45"
                strokeDasharray="4 5"
                fill="none"
              />
            </g>
          ))}
        <polyline
          points={trackText}
          stroke="#fff"
          strokeOpacity=".95"
          strokeWidth="6"
          strokeLinejoin="round"
          strokeLinecap="round"
          fill="none"
        />
        <polyline
          points={trackText}
          stroke="#326cf0"
          strokeWidth="2.8"
          strokeDasharray="7 5"
          strokeLinejoin="round"
          fill="none"
        />
        <polyline
          points={[...prev, air].map(pt).join(' ')}
          stroke="#2461ed"
          strokeWidth="3.2"
          strokeLinejoin="round"
          fill="none"
        />
        {!edit && (
          <polyline
            points={trackText}
            stroke="#fff"
            strokeOpacity="0"
            fill="none"
            strokeWidth="17"
            pointerEvents="stroke"
            style={{ cursor: 'pointer' }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={jump}
          />
        )}
        {!edit &&
          route.map((q, i) => {
            if (i === 0 || dist2(q, route[i - 1]) < 96 || route.length > 90) return null
            const x = route[i - 1]
            return (
              <path
                key={i}
                d="M-4 -4L4 0L-4 4"
                stroke="#2365f4"
                fill="#2465ed"
                strokeWidth="1"
                transform={
                  'translate(' +
                  (x.x * 0.43 + q.x * 0.57) +
                  ',' +
                  (x.y * 0.43 + q.y * 0.57) +
                  ')rotate(' +
                  (Math.atan2(q.y - x.y, q.x - x.x) * 180) / Math.PI +
                  ')'
                }
              />
            )
          })}
        <line x1={gs.x} y1={gs.y} x2={air.x} y2={air.y} stroke="white" strokeOpacity=".9" strokeWidth="4.5" />
        <line
          x1={gs.x}
          y1={gs.y}
          x2={air.x}
          y2={air.y}
          stroke={p.blocked ? '#e75846' : '#009e88'}
          strokeDasharray="7 4"
          strokeWidth="2.5"
        />
        {route.map(
          (q, j) =>
            j % wpDistance === 0 && (
              <g
                key={j}
                className="wp"
                transform={'translate(' + pt(q) + ')'}
                onPointerDown={(e) => begin(e, { kind: 'waypoint', index: j })}
                onClick={() => {
                  if (!edit) seek(Math.round((s.track[j].t * 1000) / s.stepMs))
                }}
              >
                <title>
                  航点 {j + 1} · {s.track[j].t} s · {s.track[j].z} m
                </title>
                <circle
                  r={edit ? 11 : j === 0 || j === route.length - 1 ? 6 : 4.5}
                  stroke="white"
                  fill="#205ce7"
                  strokeWidth="2"
                />
                {edit && (
                  <text textAnchor="middle" fontSize="10" fontWeight="600" y="3.5" fill="white">
                    {j + 1}
                  </text>
                )}
              </g>
            ),
        )}
      </svg>
      {dist2(gs, air) > 174 && !edit && (
        <div
          className={'distance ' + (p.blocked ? 'blocked' : '')}
          style={{ left: linkMid.x, top: linkMid.y - 2 }}
        >
          {fmt(p.range, 0)} m
        </div>
      )}
      {activeSource.map(({ src, j, u }) => {
        const row = ui.snap.sources[j]
        return (
          <button
            key={src.id}
            className={
              'emitter pin ' + (!src.active ? 'off' : '') + (row?.fraction > 0 ? ' transmitting' : '')
            }
            style={{ left: u.x, top: u.y }}
            onPointerDown={(e) => begin(e, { kind: 'source', index: j })}
            title={src.name + ' · ' + src.center + ' MHz · ' + fmt(row?.included) + ' dBm'}
            aria-label={'编辑 ' + src.name}
            onClick={() => {
              if (!edit) {
                expand(false)
                settings('devices', src.id)
              }
            }}
          >
            <Wifi size={17} strokeWidth={2.8} />
          </button>
        )
      })}
      <button
        className="station pin"
        style={{ left: gs.x, top: gs.y }}
        title="地面站参数"
        onPointerDown={(e) => begin(e, { kind: 'ground', index: 0 })}
        onClick={() => {
          if (!edit) {
            expand(false)
            settings('scene')
          }
        }}
      >
        <RadioTower size={22} strokeWidth={2.2} />
        <span>{s.direction === 'down' ? '地面接收站' : '地面发射站'}</span>
      </button>
      <div className="dronepin pin" style={{ left: air.x, top: air.y }}>
        <span className="heading" style={{ transform: 'rotate(' + p.yaw + 'deg)' }} />
        <DroneIcon size={34} yaw={p.yaw} />
        <span className={'air-label' + (air.y < 94 ? ' down' : '') + (air.x > w - 130 ? ' left' : '')}>
          UAV <b>{fmt(p.z, 0)} m</b>
        </span>
      </div>
      <div className="maphead">
        <Seg
          small
          title="地图模式"
          options={[
            [
              0,
              <>
                <MapIcon />
                场景地图
              </>,
            ],
            [
              1,
              <>
                <Layers />
                覆盖热图
              </>,
            ],
          ]}
          value={heat ? 1 : 0}
          onChange={(v) => {
            setHeat(v === 1)
            if (v === 1) {
              setBand(f.band)
              setH(Math.round(p.z))
              setEdit(false)
            }
          }}
        />
        <div className="map-actions">
          <button
            className={'map-edit' + (edit ? ' on' : '')}
            onClick={() => {
              setEdit(!edit)
              setHeat(false)
            }}
          >
            <Pencil size={15} />
            {edit ? '完成编辑' : '编辑位置'}
          </button>
          <IconBtn
            label={plain ? '显示场景底图' : '切换坐标网格'}
            className={plain ? 'on' : ''}
            onClick={() => plainSet(!plain)}
          >
            <Grid3X3 />
          </IconBtn>
          <IconBtn label={expanded ? '退出大图' : '全屏地图'} onClick={() => expand(!expanded)}>
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </IconBtn>
        </div>
      </div>
      {heat && (
        <div className="heat-settings">
          <select value={metric} aria-label="热图指标" onChange={(e) => setMetric(e.target.value as Metric)}>
            {Object.entries(metrics).map(([id, t]) => (
              <option key={id} value={id}>
                {t}
              </option>
            ))}
          </select>
          <select aria-label="热图频段" value={band} onChange={(e) => setBand(+e.target.value as BandId)}>
            {bandNames.map((t, i) => (
              <option key={i} value={i}>
                {t}
              </option>
            ))}
          </select>
          <label title="固定飞行高度">
            <input
              type="number"
              min="1"
              max="2500"
              value={height}
              aria-label="热图高度"
              onChange={(e) => setH(clamp(+e.target.value, 1, 2500))}
            />
            m
          </label>
          <IconBtn
            label="下载热图网格 CSV"
            disabled={!layer || loading}
            onClick={() => layer && download(nameOf(s) + '-field.csv', fieldCSV(layer.field, metric))}
          >
            <Download />
          </IconBtn>
        </div>
      )}
      {edit && (
        <div className="hint-map">
          <Move size={14} />
          拖动航点、地面站或热点，松开重算
        </div>
      )}
      {loading && (
        <div className="mapload">
          <Busy label="计算覆盖网格" />
        </div>
      )}
      <div className="mapzoom">
        <div className="north">
          <b>N</b>
          <svg viewBox="0 0 20 23" width={18} height={20}>
            <path fill="#283e56" d="M10 1L19 22L10 17L1 22Z" />
            <path fill="#90a6bb" d="M10 1L10 17L1 22Z" />
          </svg>
        </div>
        <div>
          <IconBtn label="放大" onClick={() => zoom(1.35)}>
            <Plus />
          </IconBtn>
          <IconBtn label="缩小" onClick={() => zoom(1 / 1.35)}>
            <Minus />
          </IconBtn>
        </div>
        <IconBtn label="回到全图" onClick={() => move(null)}>
          <LocateFixed />
        </IconBtn>
      </div>
      {heat && (
        <div className="heatkey">
          <span>
            平均占用 · {metrics[metric]} ({metric === 'sinr' ? 'dB' : 'dBm'})
          </span>
          <div>
            <b>{a[0]}</b>
            <i style={{ transform: metric === 'interference' ? 'scaleX(-1)' : '' }} />
            <b>{a[1]}</b>
          </div>
        </div>
      )}
      {!heat && (
        <div className="mapkey">
          <span>
            <i className="blue-line" />
            飞行航迹
          </span>
          <span>
            <i className={'green-line' + (p.blocked ? ' red-line' : '')} />
            {p.blocked ? '遮挡链路' : '视距链路'}
          </span>
          <span>
            <Wifi size={14} color="#ed8627" />
            共存设备
          </span>
        </div>
      )}
      <div className="mapscale">
        <b>{L >= 1000 ? L / 1000 + ' km' : +L.toFixed(2) + ' m'}</b>
        <i style={{ width: L * scale }} />
      </div>
      {heat && hover && v !== null && (
        <div
          className="mapvalue"
          style={{ left: clamp(hover.x + 13, 0, w - 112), top: clamp(hover.y + 13, 50, h - 35) }}
        >
          {Number.isNaN(v) ? '实体内' : fmt(v) + (metric === 'sinr' ? ' dB' : ' dBm')}
        </div>
      )}
    </div>
  )
}
