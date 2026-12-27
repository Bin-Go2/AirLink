import { useEffect, useMemo, useRef, useState } from 'react'
import { ChartScatter, ClipboardCheck, FlaskConical, Radio, TableProperties } from 'lucide-react'
import { type Holdout, type Readout, groups, residuals, readouts } from '../engine/holdout'
import { type Scenario, bandNames, duration } from '../engine/types'
import { csv } from '../engine/data'
import {
  type UI,
  Select,
  Tag,
  CardTitle,
  Save,
  Notice,
  UploadButton,
  colors,
  task,
  fmt,
  pct,
  signed,
  download,
  useSize,
} from './common'
import { Legend } from './charts'
import { Metrics } from './Channel'

type Group = (typeof groups)[number]
const groupName = {
  all: '全部记录',
  low: '2.4 GHz',
  high: '5.8 GHz',
  clear: '全窗视距',
  blocked: '全窗遮挡',
  mixed: '遮挡过渡',
}
const label = {
  signal_dbm: '目标 S',
  i_plus_n_dbm: '背景 I+N',
  interference_dbm: '分离 I',
  noise_dbm: '噪声 N',
  sinr_db: '宽带 SINR',
}
function WindowPlot({
  report,
  group,
  metric,
  s,
}: {
  report: Holdout
  group: Group
  metric: Readout
  s: Scenario
}) {
  const [ref, { w }] = useSize<HTMLDivElement>()
  const data = useMemo(
    () =>
      report.rows.flatMap((r) => {
        if (
          group !== 'all' &&
          (group === 'low' ? r.band !== 0 : group === 'high' ? r.band !== 1 : r.vis !== group)
        )
          return []
        const obs = r.obs[metric],
          pred = r.pred[metric]!
        if (obs === undefined || !Number.isFinite(pred)) return []
        return [{ x: r.t + r.dt / 2, t: r.t, dt: r.dt, v: pred - obs, obs, pred, band: r.band }]
      }),
    [group, metric, report],
  )
  const [index, setIndex] = useState(-1)
  const limit = Math.max(0.2, Math.ceil(data.reduce((max, q) => Math.max(max, Math.abs(q.v)), 0) * 5) / 5)
  const height = 225,
    left = 47,
    right = Math.max(92, w - 25),
    top = 15,
    end = height - 34
  const tx = (t: number) => left + ((right - left) * t) / duration(s)
  const ty = (v: number) => top + (end - top) * (0.5 - v / (2 * limit))
  const marks = w < 420 ? 3 : 6
  const at = data[index] ?? data.reduce((a, b) => (Math.abs(b.v) > Math.abs(a.v) ? b : a), data[0])
  const stride = Math.max(1, Math.ceil(data.length / 3000))
  const show = (x: number, y: number) => {
    let chosen = -1,
      d = Infinity
    for (let j = 0; j < data.length; j += stride) {
      const p = data[j],
        n = Math.hypot(x - tx(p.x), y - ty(p.v))
      if (n < d) {
        d = n
        chosen = j
      }
    }
    setIndex(chosen)
  }
  return (
    <div ref={ref} className="windowplot">
      {!at ? (
        <Notice>此组没有可比较的 {label[metric]}。可换一列或检查原始记录。</Notice>
      ) : (
        <>
          <Legend
            items={[
              { name: '2.4 GHz', color: colors.blue },
              { name: '5.8 GHz', color: colors.violet },
            ]}
          />
          <svg
            width={w}
            height={height}
            viewBox={`0 0 ${w} ${height}`}
            role="img"
            aria-label="误差散点，横轴为观测窗中点秒数，纵轴为预测减观测 dB"
            onPointerMove={(e) => {
              const a = e.currentTarget.getBoundingClientRect()
              show(e.clientX - a.left, e.clientY - a.top)
            }}
            onPointerLeave={() => setIndex(-1)}
            onClick={(e) => {
              const a = e.currentTarget.getBoundingClientRect()
              show(e.clientX - a.left, e.clientY - a.top)
            }}
          >
            {[-1, -0.5, 0, 0.5, 1].map((q) => (
              <g key={q}>
                <line
                  x1={left}
                  x2={right}
                  y1={ty(q * limit)}
                  y2={ty(q * limit)}
                  stroke={q ? '#dfe7f3' : '#94a9c2'}
                  strokeDasharray={q ? '3 4' : undefined}
                />
                <text x={left - 8} y={ty(q * limit) + 4} textAnchor="end">
                  {fmt(q * limit, 1)}
                </text>
              </g>
            ))}
            {Array.from({ length: marks + 1 }, (_, j) => (
              <text key={j} x={tx((duration(s) * j) / marks)} y={end + 22} textAnchor="middle">
                {fmt((duration(s) * j) / marks, duration(s) < 5 ? 2 : duration(s) < 20 ? 1 : 0)}s
              </text>
            ))}
            {data.map((p, j) =>
              j % stride ? null : (
                <circle
                  key={j}
                  cx={tx(p.x)}
                  cy={ty(p.v)}
                  r={data.length > 1000 ? 1.8 : 2.5}
                  fill={p.band ? colors.violet : colors.blue}
                  opacity=".73"
                />
              ),
            )}
            <circle cx={tx(at.x)} cy={ty(at.v)} r="5" stroke={colors.dark} strokeWidth="1.5" fill="white" />
            <circle cx={tx(at.x)} cy={ty(at.v)} r="2.4" fill={at.band ? colors.violet : colors.blue} />
          </svg>
          <div className="hold-detail">
            <strong>
              {index < 0 ? '最大绝对偏差' : '当前记录'}　{signed(at.v, 2)} dB
            </strong>
            <span>
              {bandNames[at.band]}　{fmt(at.t, 4)} 至 {fmt(at.t + at.dt, 4)} s
            </span>
            <span>
              预测 {fmt(at.pred, 2)}　观测 {fmt(at.obs, 2)} {metric === 'sinr_db' ? 'dB' : 'dBm'}
            </span>
          </div>
          <p className="caption">
            横轴为观测窗中点，纵轴为预测减观测（dB）。
            {stride > 1
              ? '绘图每 ' + stride + ' 个有效点抽取一个，统计使用全部记录。'
              : '移动或轻点查看最近的误差点。'}
          </p>
        </>
      )}
    </div>
  )
}
function Table({
  v,
  group,
  metric,
  pick,
}: {
  v: Holdout
  group: Group
  metric: Readout
  pick: (k: Readout) => void
}) {
  const g = v.summary.groups[group]
  return (
    <>
      <Metrics
        items={[
          ['记录窗', g.count],
          ['无功率记录', g.blank],
          ['未解码 / 已标记', g.known ? g.failed + ' / ' + g.known : '—'],
        ]}
      />
      <div className="table-scroll">
        <table className="audit-table">
          <thead>
            <tr>
              <th>指标</th>
              <th>有效窗</th>
              <th>偏差</th>
              <th>MAE</th>
              <th>RMSE</th>
              <th>绝对 P90</th>
            </tr>
          </thead>
          <tbody>
            {g.stats.map((q) => (
              <tr className={q.key === metric ? 'audit-on' : ''} key={q.key}>
                <td>
                  <button className="link" aria-pressed={metric === q.key} onClick={() => pick(q.key)}>
                    {label[q.key]}
                  </button>
                </td>
                <td>{q.n}</td>
                <td>{q.bias === undefined ? '—' : signed(q.bias, 2)}</td>
                <td>{fmt(q.mae, 2)}</td>
                <td>{fmt(q.rmse, 2)}</td>
                <td>{fmt(q.p90, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="caption">
        点指标查看散点图。误差单位 dB，各窗等权。无读数或预测为零功率的窗不填入有限 dB 的误差。分离的 I
        只用单独给出的观测，不从接近底噪的背景强行相减。
      </p>
      {g.stats.some((x) => x.zero > 0) && (
        <Notice warn>
          {g.stats
            .filter((x) => x.zero > 0)
            .map((x) => label[x.key] + ' 有 ' + x.zero + ' 个观测窗的模型功率为零')
            .join('，')}
          。这些记录已在 CSV 中保留，须检查是否漏建了共存源或存在信号零陷。
        </Notice>
      )}
      {(g.inside > 0 || g.near > 0) && (
        <Notice warn>
          有 {g.inside} 个窗的端点进入地物，{g.near} 个窗触及 1 m 距离下限。可在残差 CSV 里按标记复核。
        </Notice>
      )}
    </>
  )
}
function Results({ v, s }: { v: Holdout; s: Scenario }) {
  const [group, change] = useState<Group>('all')
  const [metric, pick] = useState<Readout>(
    v.summary.groups.all.stats.find((x) => x.key === 'sinr_db' && x.n)?.key ??
      v.summary.groups.all.stats.find((x) => x.n)?.key ??
      'sinr_db',
  )
  const g = v.summary.groups[group],
    total = g.hit + g.miss + g.alarm + g.ok
  return (
    <>
      {v.summary.synthetic && (
        <Notice>合成检验使用模型预测叠加已知偏差和缺测，便于核对计算。它不代表真实飞行精度。</Notice>
      )}
      <div className="row frame-file hold-actions">
        <Select
          title="验证分组"
          value={group}
          options={groups.map((k) => [k, groupName[k] + ' · ' + v.summary.groups[k].count] as const)}
          onChange={change}
        />
        <Save title="全部残差 CSV" onClick={() => download('holdout-residuals.csv', residuals(s, v))} />
        <Save
          title="分组摘要 JSON"
          onClick={() => download('holdout-summary.json', JSON.stringify(v.summary, null, 2))}
        />
        {v.sample && (
          <Save title="合成验证数据" onClick={() => download('synthetic-windows.csv', v.sample!)} />
        )}
      </div>
      <div className="two-col">
        <section className="card stack">
          <CardTitle
            title="各量的验证误差"
            icon={<TableProperties />}
            right={<Tag>{groupName[group]}</Tag>}
          />
          <Table v={v} group={group} metric={metric} pick={pick} />
        </section>
        <section className="card stack">
          <CardTitle
            title={label[metric] + ' 的时间残差'}
            icon={<ChartScatter />}
            right={<Tag tone="gray">dB</Tag>}
          />
          <WindowPlot key={group + metric} report={v} s={s} group={group} metric={metric} />
        </section>
      </div>
      <div className="two-col">
        <section className="card stack">
          <CardTitle
            title="低于门限的识别结果"
            icon={<Radio />}
            right={<Tag tone="purple">{fmt(v.summary.threshold)} dB</Tag>}
          />
          {total ? (
            <>
              <div className="table-scroll">
                <table className="audit-table">
                  <thead>
                    <tr>
                      <th>{total} 个可比窗</th>
                      <th>观测低于门限</th>
                      <th>观测达到门限</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>预测低于门限</td>
                      <td>命中 {g.hit}</td>
                      <td>误报 {g.alarm}</td>
                    </tr>
                    <tr>
                      <td>预测达到门限</td>
                      <td>漏报 {g.miss}</td>
                      <td>正确 {g.ok}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="caption">
                漏报率 {g.hit + g.miss ? pct(g.miss / (g.hit + g.miss)) : '—'}，分母为实际低于门限的窗。误报率{' '}
                {g.alarm + g.ok ? pct(g.alarm / (g.alarm + g.ok)) : '—'}
                ，分母为实际达到门限的窗。无样本时不报告比例。
              </p>
            </>
          ) : (
            <Notice>需要整带 SINR，或同时给出 S 与 I+N，才能判断门限。</Notice>
          )}
        </section>
        <section className="card readbox">
          <CardTitle title="怎样避免把误差看小" icon={<ClipboardCheck />} />
          <p>
            此处按整窗线性平均后的 S/(I+N) 判别，每行一次。主屏中断率按子时段累计，decoded
            是独立日志标记。三者口径不同。
          </p>
          <p>
            当前传播步长 {fmt(s.stepMs, 3)} ms，{g.partial}{' '}
            个窗切入时隙内部。设备占用按窗边界重新积分，传播仍取时隙起点。对快变链路可用更短的场景步长复查。
          </p>
          <p>
            请确认训练航线、所用环境参数与验证航线相互独立。若只记录成功的包，即使 RMSE
            很小也可能严重低估中断。
          </p>
        </section>
      </div>
    </>
  )
}

export function FieldCheck({ ui }: { ui: UI }) {
  const { s } = ui
  const [busy, setBusy] = useState(false)
  const [err, error] = useState('')
  const [v, set] = useState<Holdout>()
  const [name, labelFile] = useState('')
  const cancel = useRef<() => void>(() => {})
  useEffect(() => () => cancel.current(), [])
  const run = (text?: string, file = '合成偏差示例') => {
    cancel.current()
    setBusy(true)
    set(undefined)
    error('')
    labelFile(file)
    cancel.current = task<Holdout>(
      { kind: 'holdout', s, text },
      (r) => {
        set(r)
        setBusy(false)
      },
      (msg) => {
        error(msg)
        setBusy(false)
      },
    )
  }
  const stop = () => {
    cancel.current()
    setBusy(false)
    labelFile('')
  }
  const origin = s.traces.filter(Boolean).length
  return (
    <div className="stack">
      <section className="card pad-section stack">
        <CardTitle
          title="独立航程验证"
          icon={<ClipboardCheck />}
          right={
            <Tag tone={origin ? 'orange' : 'green'}>
              {origin ? '忽略 ' + origin + ' 份回放' : '不写入模型'}
            </Tag>
          }
        />
        <p>
          用未参加拟合的飞行记录验证宽带信号、干扰和噪声。每行一个接收时间窗，模型按记录中的实际频点计算，临时移除两个频段的测量回放。保留当前拟合系数、航线、共存源和占用表。
        </p>
        <div className="row frame-file">
          <UploadButton title="载入验证 CSV" id="holdout-upload" onFile={run} className="btn primary" />
          {busy ? (
            <button className="btn" onClick={stop}>
              停止验证
            </button>
          ) : (
            <button className="btn soft" onClick={() => run()}>
              <FlaskConical />
              试用合成验证
            </button>
          )}
          <Save
            title="验证空表"
            onClick={() =>
              download(
                'windows-template.csv',
                csv([['time_s', 'duration_s', 'direction', 'freq_mhz', 'bw_mhz', ...readouts, 'decoded']]),
              )
            }
          />
          <span className="filelabel">{busy ? '正在对齐观测窗…' : name}</span>
        </div>
        <details className="hold-schema" open={!v}>
          <summary>字段约定与当前频段</summary>
          <code className="gate-schema">
            time_s,duration_s,direction,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm,interference_dbm,noise_dbm,sinr_db,decoded
          </code>
          <p className="caption">
            前五列必填。相对起点时间和窗长均用秒。方向为 {s.direction}，当前两频为{' '}
            {s.bands.map((b) => b.center + ' / ' + b.bw + ' MHz').join(' 和 ')}
            。同一频段按时间排序，不可重叠。其余功率或宽带 SINR 至少给一项。S 与 I+N 齐全时可自动算
            SINR。所有功率均先在线性域求均值。
          </p>
          <p className="caption">
            decoded 取 1、0 或空，分别表示成功、失败或未知。未解码且没有读数时请保留该行并标
            0。这里不将设备信号格或总 RSSI 解释为目标 S。
          </p>
        </details>
        {err && <Notice warn>{err}</Notice>}
      </section>
      {v && <Results v={v} s={s} />}
    </div>
  )
}
