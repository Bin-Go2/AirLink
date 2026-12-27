import React, { useMemo, useState } from 'react'
import {
  Activity,
  ArrowRight,
  ArrowUpFromLine,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  Focus,
  Info,
  Navigation,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  ChartSpline,
  Route,
} from 'lucide-react'
import { UI, fmt, pct, signed, colors, Tag, IconBtn, CardTitle, timeText, Notice, Modal } from './common'
import { bandNames, demand, duration, Frame, modes } from '../engine/types'
import { clamp } from '../engine/math'
import { FlightMap } from './Map'
import { Chart, Line, Mark, Legend, Gauge } from './charts'

type Measure = 'sinr' | 'powers' | 'rate' | 'delay' | 'propagation'
const tabs = [
  ['sinr', 'SINR'],
  ['powers', 'S / I / N'],
  ['rate', '可用速率'],
  ['delay', '排队时延'],
  ['propagation', '信道损耗'],
] as const
export function Timeline({ ui, small = false, init = 'sinr' }: { ui: UI; small?: boolean; init?: Measure }) {
  const [tab, select] = useState<Measure>(init)
  const { s, k, series, seek } = ui
  const { lines, x, yUnit, mark, vl, limit } = useMemo(() => {
    const frames = series.frames
    const line = (name: string, color: string, id: keyof Frame, area = false): Line => ({
      name,
      color,
      v: frames.map((f) => +f[id]),
      area,
    })
    const x = frames.map((f) => f.t),
      vl = frames.flatMap((f, i) => (f.changed ? [i] : []))
    let lines: Line[] = [],
      yUnit = 'dB',
      mark: Mark | undefined,
      limit: number | undefined
    if (tab === 'sinr') {
      lines = [line('SINR', colors.blue, 'sinr', true)]
      mark = { v: s.service.threshold, name: '门限 ' + s.service.threshold + ' dB' }
    } else if (tab === 'powers') {
      lines = [
        line('S 信号', colors.blue, 'signal'),
        line('I 干扰', colors.orange, 'interference'),
        line('N 噪声', colors.violet, 'noise'),
      ]
      yUnit = 'dBm'
    } else if (tab === 'rate') {
      yUnit = 'Mbps'
      lines = [line('可用速率', colors.green, 'rate', true)]
      limit = 0
      mark = { v: demand(s), name: '负载 ' + demand(s) + ' Mbps' }
    } else if (tab === 'delay') {
      yUnit = 'ms'
      lines = [line('队龄', colors.violet, 'delay', true)]
      limit = 0
      mark = { v: s.service.deadlineMs, name: '时限 ' + s.service.deadlineMs + ' ms' }
    } else
      lines = [
        line(
          frames.some((f) => f.directSignal) ? '损耗 · 输入功率段仅示自由空间值' : '大尺度损耗',
          colors.blue,
          'loss',
          true,
        ),
      ]
    return { lines, x, mark, yUnit, vl, limit }
  }, [series, tab, s])
  const smooth = series.frames.length > 750 ? Math.max(1, Math.ceil(series.frames.length / 315)) : 1
  const legend = mark ? [...lines, { name: mark.name, color: colors.red, dash: true }] : lines
  return (
    <div className={'timeline' + (small ? ' compact' : '')}>
      <div className="timetitle">
        <div className="ct-name">
          <ChartSpline />
          <h2>{small ? '航程走势' : '链路时序'}</h2>
          <span className="muted">{yUnit}</span>
        </div>
        <div className="tabs">
          {tabs.map(([v, l]) => (
            <button
              key={v}
              onClick={() => select(v)}
              className={v === tab ? 'sel' : ''}
              aria-pressed={v === tab}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="timelinelegend">
        <Legend items={legend} />
        <span title="拖动图表查看原始快照；淡色区域保留区间内的最小和最大值。">
          {smooth > 1 ? '中位线与极值范围' : '原始快照'}
          {vl.length > 0 ? ' · 竖虚线为切频' : ''}
        </span>
      </div>
      <Chart
        lines={lines}
        x={x}
        xUnit="s"
        yUnit={yUnit}
        cursor={k}
        seek={seek}
        smooth={smooth}
        min={limit}
        height={small ? 157 : 186}
        mark={mark}
        vLines={vl}
        legend={false}
      />
      {tab === 'powers' && (
        <div className="caption">无干扰时 I = −∞ dBm，曲线画在底边。中位线仅用于显示，原始数值可导出。</div>
      )}
    </div>
  )
}
export type PlayControls = {
  playing: boolean
  play: () => void
  pause: () => void
  speed: number
  setSpeed: (s: number) => void
}
export function Player({ ui, ctrl, simple = false }: { ui: UI; ctrl: PlayControls; simple?: boolean }) {
  const { s, series, f, k, seek } = ui
  const { playing, play, speed, setSpeed } = ctrl
  const n = series.frames.length
  const segments = useMemo(() => {
    const runs: { start: number; length: number; band: number }[] = []
    for (let i = 0; i < n; i++) {
      const prev = runs.at(-1),
        b = series.frames[i].band
      if (prev && prev.band === b) prev.length++
      else runs.push({ start: i, length: 1, band: b })
    }
    return runs
  }, [series, n])
  const next = () => {
    const j = series.frames.findIndex((z, i) => i > k && z.changed)
    seek(j < 0 ? n - 1 : j)
  }
  return (
    <div className={'player' + (simple ? ' mini' : '')}>
      <div className="playbtns">
        <IconBtn label="回到起点" onClick={() => seek(0)}>
          <SkipBack size={17} fill="currentColor" />
        </IconBtn>
        <button
          className="play"
          onClick={play}
          aria-label={playing ? '暂停回放' : '播放航迹'}
          title={playing ? '暂停回放' : '播放航迹'}
        >
          {playing ? (
            <Pause size={17} fill="currentColor" />
          ) : (
            <Play size={17} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </button>
        <IconBtn label="下次切频或终点" onClick={next}>
          <SkipForward size={17} fill="currentColor" />
        </IconBtn>
      </div>
      <div className="time">
        <b>{timeText(f.t, s.stepMs < 10 ? 3 : 2)}</b>
        <span>/ {timeText(duration(s), 0)}</span>
      </div>
      <div className="rail" title="播放进度，蓝色为 2.4 GHz，紫色为 5.8 GHz">
        <div className="bands">
          {segments.map((z) => (
            <i
              key={z.start}
              style={{ width: (100 * z.length) / n + '%', background: z.band ? colors.violet : colors.blue }}
            />
          ))}
        </div>
        <i className="rail-mask" style={{ left: (100 * k) / Math.max(1, n - 1) + '%' }} />
        <input
          aria-label="航迹进度"
          type="range"
          min={0}
          max={n - 1}
          step="1"
          value={k}
          onChange={(e) => seek(+e.target.value)}
        />
      </div>
      <div className="speed">
        <select aria-label="播放倍速" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
          {[0.25, 0.5, 1, 2, 4, 8, 16].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
        <ChevronDown size={13} />
      </div>
    </div>
  )
}
function PowerBar({ id, name, v, color }: { id: string; name: string; v: number; color: string }) {
  return (
    <div className="powerbar">
      <div className="bar-title">
        <span>
          <strong style={{ color, backgroundColor: color + '15' }}>{id}</strong>
          {name}
        </span>
        <b>
          {fmt(v)} <small>dBm</small>
        </b>
      </div>
      <div className="track">
        <i style={{ width: clamp((v + 120) / 90) * 100 + '%', background: color }} />
      </div>
    </div>
  )
}

export function Budget({ ui }: { ui: UI }) {
  const { s, f, setPage, snap } = ui
  const margin = f.sinr - s.service.threshold
  const enough = f.rate >= demand(s)
  const dom = f.inr > 0
  return (
    <section className="card budget">
      <CardTitle
        title="接收端快照"
        icon={<Radio />}
        right={<Tag tone={f.band ? 'purple' : 'blue'}>{bandNames[f.band]}</Tag>}
      />
      <div className="reading">
        <div>
          <div className="muted">信干噪比 SINR</div>
          <div className={'big' + (margin < 0 ? ' low' : '')}>
            {fmt(f.sinr)} <small>dB</small>
          </div>
          <Tag tone={margin < 0 ? 'red' : margin < 3 ? 'orange' : 'green'}>
            <i className="dot" />
            裕量 {signed(margin)} dB
          </Tag>
        </div>
        <Gauge margin={margin} />
      </div>
      <div className="row-power">
        <PowerBar id="S" name="接收信号" v={f.signal} color={colors.blue} />
        <PowerBar id="I" name="带内干扰" v={f.interference} color={colors.orange} />
        <PowerBar id="N" name="系统噪声" v={f.noise} color={colors.violet} />
      </div>
      <div className="budget-bottom">
        <div className="split-values">
          <div>
            <span>可用速率</span>
            <b style={{ color: enough ? '#142843' : colors.red }}>
              {fmt(f.rate)} <small>Mbps</small>
            </b>
          </div>
          <div>
            <span>排队时延</span>
            <b>
              {fmt(f.delay)} <small>ms</small>
            </b>
          </div>
        </div>
        <div className="endbar">
          <span>
            {f.external
              ? snap.trace?.taps
                ? '复信道回放'
                : snap.trace?.disturbance !== undefined
                  ? snap.trace?.signal !== undefined || snap.trace?.pathLoss !== undefined
                    ? 'S 与 I+N 回放'
                    : 'I+N 回放'
                  : '信号回放'
              : f.gap > 0
                ? '切换中'
                : Math.abs(f.inr) < 3
                  ? '干扰与噪声相近'
                  : dom
                    ? '干扰占主导'
                    : '噪声占主导'}
          </span>
          <button className="link" onClick={() => setPage('channel')}>
            查看链路预算 <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </section>
  )
}
function Stat({
  value,
  unit,
  label,
  color,
  children,
}: {
  value: string
  unit?: string
  label: string
  color?: string
  children?: React.ReactNode
}) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b style={{ color }}>
        {value} {unit && <small>{unit}</small>}
      </b>
      {children}
    </div>
  )
}
function RouteStats({ ui }: { ui: UI }) {
  const { series, setPage } = ui
  const a = series.summary
  return (
    <section className="card overview">
      <CardTitle
        title="全航程统计"
        icon={<ChartNoAxesCombined />}
        right={
          <button className="link" onClick={() => setPage('compare')}>
            策略对比 <ArrowRight size={15} />
          </button>
        }
      />
      <div className="statgrid">
        <Stat
          label={'SINR 中断率'}
          value={pct(a.outage, 2)}
          color={a.outage > 0.1 ? colors.orange : undefined}
        />
        <Stat label="P05 SINR" value={fmt(a.p05)} unit="dB" />
        <Stat label="平均可用速率" value={fmt(a.meanRate)} unit="Mbps" />
        <Stat label="数据超时占比" value={pct(a.lost, 2)} />
      </div>
      <div className="bandshare">
        <div>
          <span>频段使用时长</span>
          <span>切频 {a.switched} 次</span>
        </div>
        <div className="track">
          <i style={{ width: pct(1 - a.highTime, 3) }} />
        </div>
        <div>
          <span>
            <i className="dot" />
            2.4 GHz <b>{pct(1 - a.highTime, 0)}</b>
          </span>
          <span>
            <i className="dot" />
            5.8 GHz <b>{pct(a.highTime, 0)}</b>
          </span>
        </div>
      </div>
    </section>
  )
}
export function Desk({ ui, ctrl }: { ui: UI; ctrl: PlayControls }) {
  const { s, p, r, settings } = ui
  const [modal, show] = useState(false)
  return (
    <>
      <div className="desk">
        <section className="map-card card">
          <FlightMap ui={ui} />
          <div className="flightbar">
            <span title="相对局部统一零面的高度">
              <ArrowUpFromLine />
              高度 <b>{fmt(p.z)} m</b>
            </span>
            <span>
              <Navigation />
              速度 <b>{fmt(p.speed)} m/s</b>
            </span>
            <span>
              <Route />
              斜距 <b>{fmt(p.range, 0)} m</b>
            </span>
            <span>
              <Focus />
              仰角 <b>{fmt(p.elevation)}°</b>
            </span>
            <Tag tone={p.blocked ? 'orange' : 'green'}>
              <i className="dot" />
              {p.blocked ? 'NLoS 遮挡' : 'LoS 视距'}
            </Tag>
          </div>
        </section>
        <Budget ui={ui} />
        <section className="timecard card">
          <Timeline ui={ui} />
          <Player ctrl={ctrl} ui={ui} />
        </section>
        <RouteStats ui={ui} />
      </div>
      <div className="simfoot">
        <div>
          <button onClick={() => settings('channel')}>
            <Activity size={15} />
            {modes[s.channel.mode]}
            <ChevronRight size={13} />
          </button>
          <span>{s.stepMs} ms 步长</span>
          <span>种子 {s.seed}</span>
          <span>{r.path.length.toLocaleString()} 个快照</span>
        </div>
        <button onClick={() => show(true)}>
          <Info size={15} />
          {s.scene === 'custom' ? '导入场景' : '示意场景'} ·{' '}
          {r.warnings.length ? '模型提示 (' + r.warnings.length + ')' : '计算说明'}
        </button>
      </div>
      {modal && (
        <Modal title="本次仿真的适用范围" close={() => show(false)}>
          <div className="modal-body stack">
            <Notice>
              本地数值仿真，三种策略共用相同航迹与随机过程。只有编辑器中列出的地物、共存源会参与计算。底图道路、水域和点缀植被用于辨位。
            </Notice>
            {r.warnings.map((w, i) => (
              <Notice key={i} warn>
                {w}
              </Notice>
            ))}
            <p>
              要验证采样间隔的影响，在“实验对比”中运行“时间细分”。它能提高时隙内的信道采样率并保留原决策周期。
            </p>
            <p>
              S、I、N 是单个时隙的带内功率。中断率按子时段的 SINR 是否低于 {s.service.threshold} dB 计时，P05
              表示时隙 SINR 的第 5 百分位。
            </p>
            <p>
              可用速率使用假设的单流调制编码曲线。数据超时占比是定码率源进入有限时限队列后过期的比特比例，不能直接换算为实机丢帧率。部分机型可能采用多流或不同的速率控制逻辑。
            </p>
            <button
              className="btn"
              onClick={() => {
                show(false)
                ui.setPage('research')
              }}
            >
              查看方法、参数与数据来源 <ArrowRight />
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
