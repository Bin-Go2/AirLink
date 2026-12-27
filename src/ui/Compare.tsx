import { VideoLab } from './Video'
import { PairedExamples } from './Pairs'
import { Refinement } from './Refinement'
import { Allocation } from './Attribution'
import { useState, useEffect, useRef, useMemo } from 'react'
import {
  ChartNoAxesCombined,
  ChartSpline,
  ArrowRight,
  TriangleAlert,
  SlidersHorizontal,
  Play,
  Repeat2,
  Square,
  ArrowUpRight,
} from 'lucide-react'
import {
  UI,
  fmt,
  pct,
  signed,
  colors,
  Seg,
  Tag,
  Select,
  Num,
  Notice,
  Busy,
  Save,
  CardTitle,
  download,
  nameOf,
  timeText,
  task,
} from './common'
import {
  policies,
  Policy,
  policyNames,
  duration,
  demand,
  Scenario,
  Summary,
  Trial,
  Result,
} from '../engine/types'
import { csv } from '../engine/data'
import { trialsCSV, compareCSV } from '../engine/exports'
import { incidents, trialStats } from '../engine/diagnostics'
import { Chart, Line } from './charts'

const policyColors = { low: colors.blue, high: colors.violet, auto: colors.green }
const pName = (id: Policy) => (
  <span className="policy-name">
    <i className="dot" style={{ color: policyColors[id] }} />
    {policyNames[id]}
  </span>
)
function ResultsTable({ ui }: { ui: UI }) {
  const { r, s } = ui
  return (
    <section className="card pad-section">
      <CardTitle
        title="同一航程的三种策略"
        icon={<ChartNoAxesCombined />}
        right={<Save onClick={() => download(nameOf(s) + '-policies.csv', compareCSV(r))} />}
      />
      <div className="table-scroll">
        <table className="policytable">
          <thead>
            <tr>
              {[
                '选频策略',
                'P05 SINR',
                '中位 SINR',
                '中断时间占比',
                'I > N 时间',
                '平均可用速率',
                '最长供速不足',
                '数据超时',
                '切频',
              ].map((title) => (
                <th key={title}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {policies.map((id) => {
              const a = r[id].summary
              return (
                <tr className={id === s.policy ? 'selected' : ''} key={id}>
                  <td>
                    <button onClick={() => ui.setPolicy(id)} title="设为当前策略">
                      {pName(id)}
                    </button>
                  </td>
                  <td>{fmt(a.p05)} dB</td>
                  <td>{fmt(a.median)} dB</td>
                  <td>{pct(a.outage, 2)}</td>
                  <td>{pct(a.iLimited)}</td>
                  <td>{fmt(a.meanRate, 2)} Mbps</td>
                  <td>{fmt(a.longest, 3)} s</td>
                  <td>{pct(a.lost, 2)}</td>
                  <td>{a.switched} 次</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="caption">
        每条策略看到同一组双频信道和设备活动。自适应从 2.4 GHz 起步，按上一时隙的平滑质量估计切频。中断率使用{' '}
        {s.service.threshold} dB 门限，数据超时使用 {s.service.deadlineMs} ms 队列时限。点击策略名联动工作台。
      </p>
    </section>
  )
}
type Display = 'sinr' | 'rate' | 'delay' | 'cdf'
function Trends({ ui }: { ui: UI }) {
  const [value, set] = useState<Display>('rate')
  const { s, r, k } = ui
  const { lines, x, unit, limit, mark } = useMemo(() => {
    const unit = value === 'rate' ? 'Mbps' : value === 'delay' ? 'ms' : 'dB'
    const n = r.path.length
    const x = value === 'cdf' ? Array.from({ length: 201 }, (_, j) => j * 0.5) : r.path.map((p) => p.t)
    const lines: Line[] = policies.map((id) => {
      let v = r[id].frames.map((f) => f[value === 'cdf' ? 'sinr' : value])
      if (value === 'cdf') {
        const sorted = r[id].frames.slice().sort((a, b) => a.sinr - b.sinr)
        let i = 0,
          a = sorted[0].dt
        v = x.map((t) => {
          while (i < n - 1 && a + 1e-9 < (t * duration(s)) / 100) a += sorted[++i].dt
          return sorted[i].sinr
        })
      }
      return { name: policyNames[id], color: policyColors[id], v, width: id === s.policy ? 2.1 : 1.45 }
    })
    const mark =
      value === 'rate'
        ? { name: '目标 ' + demand(s) + ' Mbps', v: demand(s) }
        : value === 'delay'
          ? { name: '时限 ' + s.service.deadlineMs + ' ms', v: s.service.deadlineMs }
          : { name: '门限 ' + s.service.threshold + ' dB', v: s.service.threshold }
    return { lines, x, unit, limit: value === 'rate' || value === 'delay' ? 0 : undefined, mark }
  }, [s, r, value])
  return (
    <section className="card pad-section">
      <CardTitle
        title={value === 'cdf' ? 'SINR 分位曲线' : '策略时序 · ' + unit}
        icon={<ChartSpline />}
        right={
          <Seg<Display>
            small
            options={[
              ['rate', '速率'],
              ['sinr', 'SINR'],
              ['delay', '队龄'],
              ['cdf', '分位数'],
            ]}
            value={value}
            onChange={set}
          />
        }
      />
      <Chart
        lines={lines}
        x={x}
        xUnit={value === 'cdf' ? '%' : 's'}
        yUnit={unit}
        cursor={value === 'cdf' ? undefined : k}
        seek={value === 'cdf' ? undefined : ui.seek}
        smooth={value === 'cdf' ? 1 : Math.max(1, Math.ceil(x.length / 285))}
        min={limit}
        mark={mark}
        height={245}
      />
      {value === 'cdf' ? (
        <p className="caption">横轴为按快照时长加权的累计概率，纵轴为对应 SINR，左端代表最差链路时刻。</p>
      ) : (
        <div className="split markerstrip">
          <small>{timeText(ui.f.t, 2)} · 拖动曲线选点，淡色带为极值范围</small>
          <div className="row">
            {lines.map((l) => (
              <b key={l.name} style={{ color: l.color }}>
                {fmt(l.v[k])} {unit}
              </b>
            ))}
            <button className="link" onClick={() => ui.setPage('desk')}>
              定位到地图 <ArrowRight />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
function Events({ ui }: { ui: UI }) {
  const { s, r, series } = ui
  const events = useMemo(() => incidents(s, series), [s, r])
  const [n, setN] = useState(5)
  const cause = (e: (typeof events)[number]) =>
    e.switchMs >= e.duration * 500
      ? '切频中断'
      : e.weak >= e.duration / 2
        ? '信号不足'
        : e.external >= e.duration / 2
          ? '外部干扰'
          : '频率选择性或选档'
  return (
    <section className="card pad-section">
      <CardTitle
        title="连续供速不足区间"
        sub={policyNames[s.policy] + ' · 共 ' + events.length + ' 段 · 按超时数据量优先排序'}
        icon={<TriangleAlert />}
        right={
          events.length > 0 && (
            <Save
              onClick={() =>
                download(
                  nameOf(s) + '-events.csv',
                  csv([
                    [
                      'start_s',
                      'end_s',
                      'duration_s',
                      'min_sinr_db',
                      'peak_age_ms',
                      'expired_mbit',
                      'switch_ms',
                      'weak_s',
                      'interference_s',
                      'signature',
                    ],
                    ...events.map((e) => [
                      e.t,
                      e.end,
                      e.duration,
                      e.low,
                      e.peakDelay,
                      e.loss,
                      e.switchMs,
                      e.weak,
                      e.external,
                      cause(e),
                    ]),
                  ]),
                )
              }
            />
          )
        }
      />
      {events.length ? (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['时间段', '持续时间', '最低 SINR', '峰值队龄', '过期数据', '主要特征', '回看'].map(
                    (x) => (
                      <th key={x}>{x}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {events.slice(0, n).map((e) => (
                  <tr key={e.index}>
                    <td>
                      {fmt(e.t, 3)} – {fmt(e.end, 3)} s
                    </td>
                    <td>{fmt(e.duration, 3)} s</td>
                    <td>{fmt(e.low)} dB</td>
                    <td>{fmt(e.peakDelay)} ms</td>
                    <td>{fmt(e.loss, 3)} Mbit</td>
                    <td>
                      <Tag
                        tone={cause(e) === '外部干扰' ? 'orange' : cause(e) === '信号不足' ? 'red' : 'gray'}
                      >
                        {cause(e)}
                      </Tag>
                    </td>
                    <td>
                      <button
                        className="link"
                        onClick={() => {
                          ui.seek(e.index)
                          ui.setPage('channel')
                        }}
                      >
                        最低点 <ArrowUpRight />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="split markerstrip">
            <p className="caption">
              速率低于 {demand(s)} Mbps 时计入。若 SNR 已低于门限，记为信号不足。若仅 SINR
              低于门限，记为外部干扰。按多数时长给出线索，切频优先。
            </p>
            {events.length > 5 && (
              <button className="link" onClick={() => setN(n > 5 ? 5 : Math.min(events.length, 50))}>
                {n > 5 ? '收起' : '查看更多'}
              </button>
            )}
          </div>
        </>
      ) : (
        <Notice>本次航程在设定时间分辨率下，没有速率低于业务负载的区间。</Notice>
      )}
    </section>
  )
}
type Variant = { label: string } & Record<Policy, Summary>
export function variants(s: Scenario) {
  const list: { label: string; s: Scenario }[] = []
  function add(label: string, fn: (q: Scenario) => void) {
    const q = structuredClone(s)
    fn(q)
    list.push({ label, s: q })
  }
  add('关闭共存源', (q) => q.sources.forEach((x) => (x.active = false)))
  add('占空比减半', (q) =>
    q.sources.forEach((x) => {
      if (x.windows) x.windows = x.windows.map(([a, b]) => [a, (a + b) / 2])
      else x.duty /= 2
    }),
  )
  add('移除地物', (q) => (q.obstacles = []))
  add('两频同发射功率', (q) => {
    if (q.direction === 'down') q.bands[1].airEirp = q.bands[0].airEirp
    else q.bands[1].groundEirp = q.bands[0].groundEirp
  })
  add('接收 NF 降 3 dB', (q) =>
    q.bands.forEach((b) => {
      if (q.direction === 'down') b.nfGround = Math.max(0, b.nfGround - 3)
      else b.nfAir = Math.max(0, b.nfAir - 3)
    }),
  )
  add('地面跟踪天线', (q) => (q.antenna.pointing = 'track'))
  add('收窄为 10 MHz', (q) =>
    q.bands.forEach((b) => {
      b.bw = Math.min(b.bw, 10)
    }),
  )
  add('切频耗时置零', (q) => (q.service.switchMs = 0))
  add('降低业务负载 25%', (q) => {
    if (q.direction === 'down') q.service.videoMbps = Math.max(0.01, q.service.videoMbps * 0.75)
    else q.service.commandMbps = Math.max(0.001, q.service.commandMbps * 0.75)
  })
  return list
}
const mcStore = new WeakMap<Result, Trial[]>(),
  variantStore = new WeakMap<Result, Variant[]>()
function Action({
  action,
  cancel,
  progress,
  total,
  run,
  label,
  disabled,
}: {
  action: string
  cancel: () => void
  progress: number
  total: number
  run: () => void
  label: string
  disabled?: boolean
}) {
  return action ? (
    <div className="row">
      <Busy label={progress + ' / ' + total} />
      <button className="btn tiny" onClick={cancel}>
        <Square />
        停止
      </button>
    </div>
  ) : (
    <button className="btn primary" disabled={disabled} onClick={run}>
      <Play />
      {label}
    </button>
  )
}
function Variations({ ui }: { ui: UI }) {
  const { s, r, series } = ui
  const [rows, set] = useState<Variant[] | undefined>(() => variantStore.get(r))
  const [progress, setProgress] = useState(0),
    [running, setRun] = useState(false)
  const abort = useRef(() => {})
  const list = useMemo(() => variants(s), [s])
  const stop = () => {
    abort.current()
    setRun(false)
  }
  useEffect(() => () => abort.current(), [])
  const run = () => {
    setProgress(0)
    setRun(true)
    abort.current = task<Variant[]>(
      { kind: 'variants', s, experiments: list },
      (v) => {
        variantStore.set(r, v)
        set(v)
        setRun(false)
      },
      (e) => {
        ui.notify(e, true)
        setRun(false)
      },
      setProgress,
    )
  }
  const base = series.summary
  const data = rows
    ? [{ label: '当前场景', a: base }, ...rows.map((x) => ({ label: x.label, a: x[s.policy] }))]
    : []
  return (
    <section className="card pad-section">
      <CardTitle
        title="单因素对照"
        sub={policyNames[s.policy] + ' · 每次只变更一项设定，重新计算整条航迹'}
        icon={<SlidersHorizontal />}
        right={
          <Action
            action={running ? 'yes' : ''}
            run={run}
            cancel={stop}
            label={rows ? '重新运行' : '运行 9 组对照'}
            progress={progress}
            total={list.length}
            disabled={s.traces.some(Boolean)}
          />
        }
      />
      {s.traces.some(Boolean) && (
        <Notice warn>回放数据会覆盖部分变量。移除回放后可运行对照，避免把测量覆盖误判为参数无效。</Notice>
      )}
      {!rows && !running && (
        <div className="variant-list">
          {list.map((v, i) => (
            <div key={v.label}>
              <b>0{i + 1}</b>
              {v.label}
            </div>
          ))}
        </div>
      )}
      {running && <progress max={list.length} value={progress} />}
      {rows && (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['条件', 'P05 SINR', '中断率', '平均速率', '速率变化', '超时率', '超时变化', '切频'].map(
                    (v) => (
                      <th key={v}>{v}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.map(({ label, a }, i) => (
                  <tr key={i} className={i === 0 ? 'selected' : ''}>
                    <td>{label}</td>
                    <td>{fmt(a.p05, 2)} dB</td>
                    <td>{pct(a.outage, 2)}</td>
                    <td>{fmt(a.meanRate, 2)} Mbps</td>
                    <td className={a.meanRate > base.meanRate ? 'positive' : ''}>
                      {i ? signed(a.meanRate - base.meanRate, 2) + ' Mbps' : '—'}
                    </td>
                    <td>{pct(a.lost, 2)}</td>
                    <td className={a.lost < base.lost ? 'positive' : ''}>
                      {i ? signed((a.lost - base.lost) * 100, 2) + ' pp' : '—'}
                    </td>
                    <td>{a.switched}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="markerstrip split">
            <small>pp 表示相差的百分点。相同参数会产生零变化。</small>
            <Save
              onClick={() =>
                download(
                  nameOf(s) + '-variants.csv',
                  csv([
                    ['case', 'policy', 'p05_db', 'outage', 'rate_mbps', 'expired_fraction', 'switch_count'],
                    ...data.map(({ label, a }) => [
                      label,
                      s.policy,
                      a.p05,
                      a.outage,
                      a.meanRate,
                      a.lost,
                      a.switched,
                    ]),
                  ]),
                )
              }
            />
          </div>
        </>
      )}
      <Notice>
        所有条件使用相同种子。地面跟踪沿用当前峰值增益与波束宽度，带宽已低于 10 MHz
        时保持不变。导入占用区间时，减半操作保留各段起点，长度减半。对照只说明这个场景的敏感性。
      </Notice>
    </section>
  )
}
const metrics = {
  p05: 'P05 SINR',
  meanRate: '平均可用速率',
  outage: '中断率',
  lost: '数据超时占比',
  iLimited: 'I > N 时间',
  longest: '最长供速不足',
}
type Metric = keyof typeof metrics
function MonteCarlo({ ui }: { ui: UI }) {
  const { s, r } = ui
  const [rows, set] = useState<Trial[] | undefined>(() => mcStore.get(r))
  const [n, setN] = useState(12),
    [metric, sel] = useState<Metric>('outage')
  const [progress, at] = useState(0),
    [running, setRun] = useState(false)
  const abort = useRef(() => {})
  const stop = () => {
    abort.current()
    setRun(false)
  }
  useEffect(() => () => abort.current(), [])
  const run = () => {
    at(0)
    setRun(true)
    abort.current = task<Trial[]>(
      { kind: 'mc', s, n },
      (v) => {
        mcStore.set(r, v)
        set(v)
        setRun(false)
      },
      (e) => {
        ui.notify(e, true)
        setRun(false)
      },
      at,
    )
  }
  const ratio = ['outage', 'iLimited', 'lost'].includes(metric),
    factor = ratio ? 100 : 1
  const unit = ratio ? '%' : metric === 'longest' ? 's' : metric === 'p05' ? 'dB' : 'Mbps'
  const data = rows?.map((_, j) => j + 1)
  return (
    <section className="card pad-section">
      <CardTitle
        title="蒙特卡洛重复试验"
        sub="改变空间阴影、多径与突发进程的随机种子，其他参数固定"
        icon={<Repeat2 />}
        right={
          rows && (
            <Save title="下载逐次结果" onClick={() => download(nameOf(s) + '-trials.csv', trialsCSV(rows))} />
          )
        }
      />
      <div className="trial-tools">
        <Num title="试验次数（2–500）" value={n} min={2} max={500} disabled={running} onChange={setN} />
        <Select
          title="观察指标"
          value={metric}
          onChange={sel}
          options={Object.entries(metrics).map(([key, v]) => [key as Metric, v] as const)}
        />
        <Action
          action={running ? 'yes' : ''}
          run={run}
          cancel={stop}
          label={rows ? '重新抽样' : '开始试验'}
          progress={progress}
          total={n}
          disabled={!Number.isInteger(n) || n < 2 || n > 500}
        />
      </div>
      {running && <progress value={progress} max={n} />}
      {rows && (
        <>
          <div className="split markerstrip">
            <b>
              {metrics[metric]} · {unit}
            </b>
            <small>最近完成 {rows.length} 轮</small>
          </div>
          <Chart
            height={206}
            lines={policies.map((id) => ({
              name: policyNames[id],
              color: policyColors[id],
              v: rows.map((r) => factor * r[id][metric]),
            }))}
            x={data}
            xUnit=""
            yUnit={unit}
            digits={2}
          />
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['策略', '平均值', '标准误', 'P05', '中位数', 'P95'].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {policies.map((id) => {
                  const a = trialStats(rows, id, metric)
                  return (
                    <tr key={id}>
                      <td>{pName(id)}</td>
                      {[a.avg, a.se, a.p05, a.p50, a.p95].map((x, k) => (
                        <td key={k}>
                          {fmt(factor * x, 3)} {unit}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Notice>
        分位数描述多次模拟之间的离散程度，并非实测置信区间。重复次数越多，计算越久。重复使用相同初始种子会复现相同的试验序列。切换页面会停止尚未完成的计算。
      </Notice>
    </section>
  )
}
export function Compare({ ui }: { ui: UI }) {
  const [mode, select] = useState<'policy' | 'variants' | 'mc' | 'attr' | 'refine' | 'video'>('policy')
  const id = ui.revision
  return (
    <div className="stack">
      <div className="section-head compare-head">
        <Seg
          options={[
            ['policy', '策略对照'],
            ['attr', '干扰归因'],
            ['video', '逐帧图传'],
            ['variants', '单因素实验'],
            ['mc', '蒙特卡洛'],
            ['refine', '时间细分'],
          ]}
          value={mode}
          onChange={select}
        />
        <span className="caption">
          固定场景 · 种子 {ui.s.seed} · {fmt(duration(ui.s), 1)} s
        </span>
      </div>
      {mode === 'policy' ? (
        <>
          <ResultsTable ui={ui} />
          <Trends ui={ui} />
          <Events ui={ui} />
        </>
      ) : mode === 'video' ? (
        <VideoLab ui={ui} key={id} goRefine={() => select('refine')} />
      ) : mode === 'refine' ? (
        <Refinement ui={ui} key={id} />
      ) : mode === 'attr' ? (
        <Allocation ui={ui} key={id + '-' + ui.s.policy} />
      ) : mode === 'variants' ? (
        <Variations ui={ui} key={id} />
      ) : (
        <MonteCarlo ui={ui} key={id} />
      )}
      {(mode === 'variants' || mode === 'attr') && <PairedExamples ui={ui} />}
    </div>
  )
}
