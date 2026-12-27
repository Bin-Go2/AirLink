import { WaveLab } from './Wave'
import { useMemo, useState, useEffect, useRef } from 'react'
import {
  Activity,
  Antenna,
  ArrowRight,
  ChartNoAxesCombined,
  Focus,
  Radio,
  Route,
  Waves,
  ZoomIn,
} from 'lucide-react'
import {
  fmt,
  pct,
  signed,
  timeText,
  CardTitle,
  Tag,
  Seg,
  Select,
  Save,
  Notice,
  UI,
  useSize,
  colors,
  nameOf,
  download,
} from './common'
import { Chart, Legend, Line } from './charts'
import { bandNames, modes } from '../engine/types'
import { MCS } from '../engine/service'
import { fresnel } from '../engine/geometry'
import { db, linear, wavelength, clamp, TAU } from '../engine/math'
import { raysCSV, tonesCSV } from '../engine/exports'
import { csv } from '../engine/data'
import { constellation, Equalizer, fineWindow, QAM } from '../engine/diagnostics'
import { Player, PlayControls } from './Desk'

export function Metrics({ items }: { items: [string, string | number, string?, string?][] }) {
  return (
    <div className="metrics">
      {items.map(([label, value, unit, color]) => (
        <div key={label}>
          <span>{label}</span>
          <b style={{ color }}>
            {value} {unit && <small>{unit}</small>}
          </b>
        </div>
      ))}
    </div>
  )
}
function Elevation({ ui }: { ui: UI }) {
  const { s, p, snap } = ui
  const { geometry: g, budget: b } = snap
  const [ref, { w }] = useSize<HTMLDivElement>()
  const lambda = wavelength(b.freq),
    z = s.ground.z,
    rx = p.z,
    base = 196,
    upper = Math.ceil((Math.max(rx, z, ...g.walls.map((w) => w.height), 10) * 1.22) / 10) * 10
  const X = (x: number) => 36 + (w - 68) * x,
    Y = (v: number) => base - (v / upper) * 166
  const f = (t: number, k: number) => Y(z + (rx - z) * t + k * fresnel(g.range, t, lambda))
  const points = (k: number) => Array.from({ length: 121 }, (_, j) => X(j / 120) + ',' + f(j / 120, k))
  const reflection = snap.paths.some((a) => a.label === '地面反射')
  const m = z / (rx + z)
  return (
    <div className="profile" ref={ref}>
      <svg width={w} height={226}>
        {Array.from({ length: 5 }, (_, j) => (j * upper) / 4).map((v) => (
          <g key={v}>
            <line x1={30} x2={w - 15} y1={Y(v)} y2={Y(v)} stroke="#e4eaf3" strokeDasharray="3 3" />
            <text textAnchor="end" x={27} y={Y(v) + 4}>
              {+v.toFixed(1)}
            </text>
          </g>
        ))}
        {Array.from({ length: w < 480 ? 3 : 5 }, (_, i) => i / (w < 480 ? 2 : 4)).map((t) => (
          <text key={t} x={X(t)} y={218} textAnchor="middle">
            {Math.round(g.horizontal * t)} m
          </text>
        ))}
        <line x1="24" x2={w - 12} y1={base} y2={base} stroke="#adbfcf" strokeWidth="2" />
        {g.walls.map((o, j) => (
          <g key={j}>
            <rect
              x={X(o.entry)}
              y={Y(o.height)}
              width={Math.max(X(o.exit) - X(o.entry), 1)}
              height={base - Y(o.height)}
              rx="2"
              fill={
                o.kind === 'trees' ? '#a7dac3' : o.name === g.obstacle && g.blocked ? '#f1bb9e' : '#c4d1e0'
              }
            />
            {X(o.exit) - X(o.entry) > 46 && (
              <text x={(X(o.entry) + X(o.exit)) / 2} y={Y(o.height) - 6} textAnchor="middle">
                {o.height.toFixed(0)} m
              </text>
            )}
          </g>
        ))}
        {reflection && (
          <polyline
            points={[
              [X(0), Y(z)],
              [X(m), Y(0)],
              [X(1), Y(rx)],
            ]
              .map((q) => q.join(','))
              .join(' ')}
            fill="none"
            stroke={colors.orange}
            strokeWidth={2}
            strokeDasharray="5 3"
          />
        )}
        <polygon
          fill="#216af025"
          stroke="#487cef80"
          strokeWidth=".9"
          points={points(1).concat(points(-1).reverse()).join(' ')}
        />
        <line
          x1={X(0)}
          x2={X(1)}
          y1={Y(z)}
          y2={Y(rx)}
          stroke={g.blocked ? colors.red : colors.green}
          strokeWidth="2"
        />
        <circle cx={X(0)} cy={Y(z)} r="4.6" fill="#0c9f86" stroke="white" />
        <circle cx={X(1)} cy={Y(rx)} r="5" fill={colors.blue} stroke="white" />
        <text x={X(0)} y={Y(z) - 14} style={{ fill: colors.green }}>
          地面站
        </text>
        <text x={X(1)} y={Y(rx) - 13} textAnchor="end" style={{ fill: colors.blue }}>
          UAV · {fmt(rx)} m
        </text>
      </svg>
    </div>
  )
}
function Profile({ ui }: { ui: UI }) {
  const { p, snap } = ui
  const { geometry: g, budget: b } = snap
  return (
    <section className="card pad-section">
      <CardTitle
        title="传播路径剖面"
        icon={<Route />}
        right={<Tag tone={p.blocked ? 'orange' : 'green'}>{p.blocked ? '非视距 NLoS' : '视距 LoS'}</Tag>}
      />
      <Legend
        items={[
          { name: '几何直线', color: g.blocked ? colors.red : colors.green },
          { name: '第一菲涅耳区', color: colors.blue },
          ...(snap.paths.some((a) => a.label === '地面反射')
            ? [{ name: '镜面反射', color: colors.orange, dash: true }]
            : []),
        ]}
      />
      <Elevation ui={ui} />
      <Metrics
        items={[
          ['水平距离', fmt(g.horizontal), 'm'],
          ['三维斜距', fmt(g.range), 'm'],
          ['仰角', fmt(g.elevation), '°'],
          ['中点菲涅耳半径', fmt(fresnel(g.range, 0.5, wavelength(b.freq)), 2), 'm'],
        ]}
      />
      <p className="caption">
        {g.obstacle
          ? '关键地物为 ' + g.obstacle + '，几何净空 ' + signed(g.clearance, 2) + ' m。'
          : '直线路径未穿过硬质障碍物的平面轮廓。'}
        林带穿越 {fmt(g.foliageM)} m。图为纵向放大示意，距离以水平投影标注。
      </p>
      {(g.inside || (g.steep && g.blocked)) && (
        <Notice warn>
          {g.inside ? '端点位于地物内部。' : '此处障碍陡峭，单刃近似超出小角度条件。'}损耗仅作趋势参考。
        </Notice>
      )}
    </section>
  )
}
function BudgetTable({ ui }: { ui: UI }) {
  const { snap, f } = ui,
    b = snap.budget
  const direct = snap.trace?.signal !== undefined
  const rows: [string, number][] = [
    ['发射 EIRP', b.eirp],
    ['接收峰值增益', b.rxGain],
    ['自由空间损耗', -b.fspl],
    ['地物绕射', -b.diffraction],
    ['林带吸收', -b.foliage],
    ['模型或回放修正', -b.correction],
    ['方向图与机身', -b.airPattern - b.groundPattern],
    ['极化失配', -b.polarLoss],
    ['其他链路损耗', -b.misc],
    ['空间阴影', -b.shadow],
    ['相干叠加与分集', b.fading],
  ]
  return (
    <section className="card pad-section">
      <CardTitle
        title="信号预算 S"
        icon={<Antenna />}
        right={
          <Tag tone="gray">
            {direct
              ? '输入接收功率'
              : snap.trace?.pathLoss !== undefined
                ? '输入路径损耗'
                : modes[ui.s.channel.mode]}
          </Tag>
        }
      />
      {direct ? (
        <Notice>
          采用外部信号读数替换整个信号链，
          {snap.trace?.taps ? '按外部 CIR 分配子带功率。' : '子带功率按平坦分布处理。'}
          天线增益、路径损耗和衰落均不再重复计入。
        </Notice>
      ) : (
        <div className="ledger">
          {rows.map(([name, v], i) => (
            <div className={'ledger-row' + (Math.abs(v) < 1e-8 ? ' zero' : '')} key={name}>
              <span>{name}</span>
              <i>
                <b
                  style={{
                    width: clamp(Math.abs(v) / (i === 2 ? 130 : 40)) * 100 + '%',
                    background: v > 0 ? colors.green : '#839cba',
                  }}
                />
              </i>
              <strong>
                {signed(v, 2)} <small>{!i ? 'dBm' : 'dB'}</small>
              </strong>
            </div>
          ))}
        </div>
      )}
      <div className="readline">
        <span>带内接收信号 S</span>
        <b>{fmt(f.signal, 2)} dBm</b>
      </div>
      <p className="caption">
        {direct ? '回放使用指定参考面。' : '各项带符号相加。自由空间一行按 130 dB、其余行按 40 dB 标尺。'}
        当前分支 {b.branch}，总大尺度损耗 {direct ? '不适用' : fmt(f.loss, 2) + ' dB'}。
      </p>
    </section>
  )
}
function Disturbance({ ui }: { ui: UI }) {
  const { snap, f, s } = ui
  const den = db(linear(f.interference) + linear(f.noise))
  const total = linear(f.interference)
  const rows = snap.sources.slice().sort((a, b) => b.included - a.included)
  const rowNames = [
    '共存设备',
    '中心 MHz',
    '距离 m',
    '接收 dBm',
    '耦合 dB',
    '时隙占用',
    '带内 dBm',
    '贡献比例',
  ]
  const active = snap.trace?.disturbance !== undefined
  return (
    <section className="card widecard pad-section">
      <CardTitle
        title="干扰与噪声分解"
        icon={<Radio />}
        right={
          <button className="link" onClick={() => ui.settings('devices')}>
            编辑共存源 <ArrowRight />
          </button>
        }
      />
      <div className="equation">
        <div>
          <b style={{ color: colors.blue }}>{fmt(f.signal, 2)}</b>
          <span>S · dBm</span>
        </div>
        <strong>−</strong>
        <div>
          <b style={{ color: colors.orange }}>{fmt(den, 2)}</b>
          <span>I + N · dBm</span>
        </div>
        <strong>=</strong>
        <div>
          <b>{fmt(f.sinr, 2)}</b>
          <span>SINR · dB</span>
        </div>
        <div className="eqright">
          <span>干扰导致的损失</span>
          <b>{fmt(f.snr - f.sinr, 2)} dB</b>
        </div>
      </div>
      {active ? (
        <Notice>
          当前时隙采用测量 I+N，按 {snap.states.length} 段的实际时长积分。每段在线性功率上扣除接收底噪（
          {fmt(f.noise, 2)} dBm），最低按零干扰处理，不叠加场景源。S 和 CIR 取时隙起点值。
        </Notice>
      ) : rows.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {rowNames.map((key) => (
                  <th key={key}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <button className="link" onClick={() => ui.settings('devices', row.id)}>
                      {row.name}
                    </button>
                  </td>
                  <td>{row.freq}</td>
                  <td>{fmt(row.distance)}</td>
                  <td>{fmt(row.received)}</td>
                  <td>{fmt(row.coupling)}</td>
                  <td>{row.active ? pct(row.fraction) : '未计入'}</td>
                  <td>
                    <b>{fmt(row.included, 2)}</b>
                  </td>
                  <td>{total > 0 ? pct(linear(row.included) / total) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Notice>当前没有共存源，I = 0 mW，SINR 与 SNR 相同。</Notice>
      )}
      <Metrics
        items={[
          ['带内干扰 I', fmt(f.interference, 2), 'dBm'],
          ['系统噪声 N', fmt(f.noise, 2), 'dBm'],
          ['INR', fmt(f.inr, 2), 'dB'],
          ['无干扰 SNR', fmt(f.snr, 2), 'dB'],
          ['时隙内中断占比', pct(f.outage, 2)],
        ]}
      />
      <p className="caption">
        接收列是假定设备持续发射时的宽带功率，带内列另计频谱耦合与时隙占用。−∞ 表示零功率。系统噪声按等效带宽{' '}
        {snap.budget.bandwidth} MHz、天线温度 {s.channel.noiseTemp} K 和噪声系数{' '}
        {s.direction === 'down' ? s.bands[f.band].nfGround : s.bands[f.band].nfAir} dB
        计算。干扰损失为同一信道的 SNR − SINR。
      </p>
    </section>
  )
}
function Spectra({ ui }: { ui: UI }) {
  const { s, f, snap } = ui
  const [mode, set] = useState<'power' | 'transfer' | 'sinr'>('power')
  const x = snap.tones.map((a) => a.freq)
  const power = mode === 'power'
  const lines: Line[] = power
    ? [
        { name: 'S', color: colors.blue, v: snap.tones.map((t) => t.s) },
        { name: 'I', color: colors.orange, v: snap.tones.map((t) => t.i) },
        { name: 'N', color: colors.violet, v: snap.tones.map((t) => t.n) },
      ]
    : mode === 'transfer'
      ? [
          {
            name: '相对增益',
            color: colors.green,
            v: snap.tones.map((t) => db(t.re * t.re + t.im * t.im)),
            area: true,
          },
        ]
      : [{ name: '子带 SINR', color: colors.blue, v: snap.tones.map((t) => t.sinr), area: true }]
  return (
    <section className="card pad-section">
      <CardTitle
        title="频率选择性"
        icon={<Waves />}
        right={<Save onClick={() => download(nameOf(s) + '-tones.csv', tonesCSV(snap))} />}
      />
      <div className="split chart-controls">
        <Seg
          small
          options={[
            ['power', '带内功率'],
            ['transfer', '|H(f)|²'],
            ['sinr', '子带 SINR'],
          ]}
          value={mode}
          onChange={set}
        />
        <small>{power ? 'dBm / 子带' : 'dB'}</small>
      </div>
      <Chart lines={lines} x={x} xUnit="" yUnit={power ? 'dBm' : 'dB'} height={222} />
      <p className="caption">
        横轴为 MHz，每个积分子带宽 {fmt(snap.budget.bandwidth / snap.tones.length, 3)}{' '}
        MHz。子带功率先按时间平均。等效 SINR 则按子时段与子带的 log₂(1+γ) 求均值后反算。
      </p>
      <Metrics
        items={[
          ['宽带 SINR', fmt(f.sinr, 2), 'dB'],
          ['互信息等效 SINR', fmt(f.effective, 2), 'dB'],
          ['理想容量上界', fmt(f.capacity), 'Mbps'],
        ]}
      />
    </section>
  )
}
function Impulse({ ui }: { ui: UI }) {
  const { snap, s, f } = ui,
    z = snap.paths
  const taps = new Map<number, number>()
  for (const a of z) taps.set(a.delayNs, (taps.get(a.delayNs) ?? 0) + a.re * a.re + a.im * a.im)
  const a = Array.from(taps).sort((p, q) => p[0] - q[0])
  const values = a.map((x) => db(Math.max(1e-12, x[1])))
  const peak = Math.max(...values)
  const direct = snap.trace?.signal !== undefined || snap.trace?.pathLoss !== undefined
  const mp = z.length > 1 || !!snap.trace?.taps
  return (
    <section className="card pad-section">
      <CardTitle
        title="功率时延谱 PDP"
        icon={<ChartNoAxesCombined />}
        right={<Save onClick={() => download(nameOf(s) + '-paths.csv', raysCSV(snap))} />}
      />
      {mp ? (
        <>
          <div className="split chart-controls">
            <Tag>相对主峰功率 · dB</Tag>
            <small>超额时延 · ns</small>
          </div>
          <Chart
            lines={[{ name: '平均径功率', color: colors.violet, v: values.map((v) => v - peak) }]}
            x={a.map((v) => v[0])}
            xUnit="ns"
            yUnit="dB"
            min={Math.min(-30, Math.floor((Math.min(...values) - peak) / 10) * 10)}
            max={1}
            stick
            height={222}
          />
        </>
      ) : (
        <div className="empty-chart">
          <Waves size={32} />
          <b>{direct ? '外部功率未提供复信道' : '该快照只有参考主径'}</b>
          <span>采用平坦频率响应，相对增益 0 dB</span>
        </div>
      )}
      <p className="caption">
        {snap.trace?.taps
          ? '输入 CIR 经过整带功率归一化。频率响应由复振幅相干合成。多普勒只取航迹计算的几何参考值，不代表实测各径的频移。'
          : '同延时独立散射项按功率分组。频响按复振幅相干合成，移除公共传播时延与相位。散射抽头为统计等效，未逐建筑追踪。'}
      </p>
      <Metrics
        items={[
          ['RMS 时延扩展', fmt(f.rmsNs, 2), 'ns'],
          ['几何多普勒', fmt(f.doppler), 'Hz'],
          ['设定 K 因子', snap.budget.kDb === null ? '—' : fmt(snap.budget.kDb), 'dB'],
        ]}
      />
    </section>
  )
}
function LocalWindow({ ui, ctrl }: { ui: UI; ctrl: PlayControls }) {
  const { s, k, f } = ui
  const [anchor, set] = useState({ t: f.t, band: f.band })
  useEffect(() => {
    if (!ctrl.playing) set({ t: f.t, band: f.band })
  }, [s, k, ctrl.playing])
  const samples = useMemo(() => fineWindow(s, anchor.band, anchor.t), [s, anchor.band, anchor.t])
  const x = samples.map((q) => (q.t - anchor.t) * 1000)
  const lines = [
    { name: '瞬时信号', color: colors.blue, v: samples.map((q) => q.signal) },
    { name: '干扰', color: colors.orange, v: samples.map((q) => q.interference) },
  ]
  return (
    <section className="card widecard pad-section">
      <CardTitle
        title="快衰落时间放大"
        icon={<ZoomIn />}
        sub={'固定 ' + bandNames[anchor.band] + ' · 基准时刻 ' + timeText(anchor.t, 3) + ' · 横轴为相对时间'}
        right={
          <Save
            onClick={() =>
              download(
                nameOf(s) + '-fine.csv',
                csv([
                  ['time_s', 'signal_dbm', 'interference_dbm', 'sinr_db', 'doppler_hz'],
                  ...samples.map((x) => [x.t, x.signal, x.interference, x.sinr, x.doppler]),
                ]),
              )
            }
          />
        }
      />
      <Chart
        lines={lines}
        x={x}
        xUnit="ms"
        yUnit="dBm"
        height={207}
        cursor={clamp(Math.round(-x[0] / 0.25), 0, x.length - 1)}
      />
      <p className="caption">
        局部窗口独立重算 200 ms，步长 0.25 ms，同一随机场与同一串突发事件。主回放播放时锁定，暂停后更新。−∞
        dBm 在底边显示。此窗口不会改变全程业务统计。
      </p>
    </section>
  )
}
function Scatter({ ui }: { ui: UI }) {
  const { s, snap, f } = ui
  const [m, choose] = useState<QAM>(16),
    [eq, select] = useState<Equalizer>('ZF')
  const stat = useMemo(() => constellation(snap, m, eq, s.seed), [snap, m, eq, s.seed])
  const img = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = img.current!,
      c = canvas.getContext('2d')!,
      side = 540
    c.clearRect(0, 0, side, side)
    const at = (v: number) => side / 2 + (v * side) / 3.7
    for (let j = -3; j <= 3; j++) {
      c.beginPath()
      c.moveTo(at(j / 2), 0)
      c.lineTo(at(j / 2), side)
      c.moveTo(0, at(j / 2))
      c.lineTo(side, at(j / 2))
      c.strokeStyle = j === 0 ? '#869ab5' : '#e0e8f3'
      c.lineWidth = j === 0 ? 1.8 : 1.2
      c.stroke()
    }
    c.fillStyle = '#255deb6b'
    for (const [x, y] of stat.vectors) {
      c.beginPath()
      c.arc(at(x), at(-y), 2.15, 0, TAU)
      c.fill()
    }
    c.strokeStyle = '#df7b29'
    c.lineWidth = 2
    for (const [x, y] of stat.ideal) {
      c.beginPath()
      c.arc(at(x), at(-y), m === 256 ? 3.2 : 5.4, 0, TAU)
      c.stroke()
    }
  }, [stat])
  return (
    <section className="card widecard pad-section">
      <CardTitle title="等效基带 · 星座与误码" icon={<Focus />} right={<Tag tone="gray">独立诊断试验</Tag>} />
      <div className="scatterbox">
        <div className="constellation">
          <canvas width={540} height={540} ref={img} aria-label="同相与正交归一化星座图" />
          <i>I</i>
          <b>Q</b>
        </div>
        <div className="stack">
          <div className="fields">
            <Select<QAM>
              title="调制阶数"
              value={m}
              onChange={choose}
              options={[
                [4, 'QPSK'],
                [16, '16QAM'],
                [64, '64QAM'],
                [256, '256QAM'],
              ]}
            />
            <Select<Equalizer>
              title="均衡器"
              value={eq}
              onChange={select}
              options={[
                ['ZF', 'ZF · 迫零'],
                ['MMSE', '线性 MMSE'],
              ]}
            />
          </div>
          <Metrics
            items={[
              ['未编码 BER', stat.ber === 0 ? '0 次错误' : stat.ber.toExponential(2)],
              ['均方根 EVM', pct(stat.evm, 2)],
              ['错误 / 总比特', stat.errors + ' / ' + stat.bits],
            ]}
          />
          <p className="caption">
            蓝点为均衡输出，橙圈为理想位置，显示 ±1.85 范围内的前 2400 个符号（超界 {stat.clipped}{' '}
            个）。假设充分循环前缀、完美信道估计和 Gray 映射。用每个子带平均 I+N
            的等功率复高斯样本近似干扰，MMSE 保留幅度收缩。BER 全量计数，零次错误不代表真实误码率为零。
          </p>
          <Notice>
            此处更改调制只影响星座试验。主回放当前档位为 {MCS[f.mcs].label}，估算块错误率 {pct(f.bler, 2)}
            。业务采用独立的抽象曲线。
          </Notice>
        </div>
      </div>
    </section>
  )
}
export function ChannelPage({ ui, ctrl }: { ui: UI; ctrl: PlayControls }) {
  const [tab, setTab] = useState<'budget' | 'fading' | 'qam' | 'wave'>('budget')
  const { s, f } = ui
  return (
    <div className="stack">
      <section className="card inspection">
        <div className="split">
          <div className="ct-name">
            <ScanHeader />
            <h2>信道剖析</h2>
            <Tag tone={f.band ? 'purple' : 'blue'}>{s.bands[f.band].center} MHz</Tag>
          </div>
          <div className="row">
            <span className="muted">当前 SINR</span>
            <b>{fmt(f.sinr, 2)} dB</b>
          </div>
        </div>
        <Player ui={ui} ctrl={ctrl} simple />
      </section>
      <div className="section-head data-head">
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            ['budget', '链路预算'],
            ['fading', '多径与频谱'],
            ['qam', '星座与误码'],
            ['wave', 'OFDM 检验'],
          ]}
        />
        <span className="caption">
          时刻 {fmt(f.t, 3)} s · {f.external ? '含外部输入' : modes[s.channel.mode]} · {s.channel.bins} 子带
        </span>
      </div>
      {tab === 'budget' ? (
        <div className="two-col">
          <Profile ui={ui} />
          <BudgetTable ui={ui} />
          <Disturbance ui={ui} />
        </div>
      ) : tab === 'fading' ? (
        <div className="two-col">
          <Spectra ui={ui} />
          <Impulse ui={ui} />
          <LocalWindow ui={ui} ctrl={ctrl} />
        </div>
      ) : tab === 'wave' ? (
        <WaveLab ui={ui} ctrl={ctrl} />
      ) : (
        <Scatter ui={ui} />
      )}
    </div>
  )
}
function ScanHeader() {
  return <Activity />
}
