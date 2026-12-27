import { FieldCheck } from './Holdout'
import { PowerGates } from './Gates'
import { cirFile, complementary, joinTraces } from '../engine/data'
import { syntheticCIR } from '../engine/exports'
import React, { useState, useMemo } from 'react'
import {
  ArrowRight,
  Check,
  FileChartColumn,
  FileSpreadsheet,
  FlaskConical,
  Map,
  MapPinned,
  Radio,
  Route,
  Signal,
  Waves,
} from 'lucide-react'
import {
  fmt,
  signed,
  CardTitle,
  Tag,
  Seg,
  Save,
  UploadButton,
  Switch,
  Notice,
  UI,
  colors,
  download,
  useSize,
} from './common'
import { bandNames, bands, BandId, duration, Scenario, Trace } from '../engine/types'
import { validate } from '../engine/validate'
import { dist, fspl } from '../engine/math'
import { preset } from '../engine/presets'
import {
  csv,
  Fit,
  fit,
  observations,
  importGeo,
  trajectory,
  traceFile,
  spectrumFile,
  geoExport,
} from '../engine/data'
import { syntheticFit, syntheticTrace, syntheticSpectrum, trackCSV } from '../engine/exports'
import { Metrics } from './Channel'
import { Chart, Legend } from './charts'
import { traceAt } from '../engine/channel'

function Schema({ children }: { children: React.ReactNode }) {
  return <pre className="schema">{children}</pre>
}
function PlotFit({ f }: { f: Fit }) {
  const [ref, { w }] = useSize<HTMLDivElement>()
  const height = 260,
    ix = 47,
    iy = 17,
    pw = w - ix - 19,
    ph = height - iy - 35
  const ds = f.rows.map((a) => a.d),
    min = Math.min(...ds),
    max = Math.max(...ds)
  const n = f.rows.length
  const sample = n > 2700 ? f.rows.filter((_, j) => j % Math.ceil(n / 2700) === 0) : f.rows
  let lo = Infinity,
    hi = -Infinity
  for (const q of f.rows) {
    lo = Math.min(lo, q.pl, q.pred, q.base)
    hi = Math.max(hi, q.pl, q.pred, q.base)
  }
  lo = Math.floor(lo / 10) * 10 - 1
  hi = Math.ceil(hi / 10) * 10 + 1
  const X = (d: number) => ix + (pw * Math.log(d / min)) / Math.log(max / min)
  const Y = (v: number) => iy + (ph * (hi - v)) / (hi - lo)
  const freq = f.rows[0].f
  const path = (cal: boolean) =>
    Array.from({ length: 101 }, (_, j) => {
      const d = min * (max / min) ** (j / 100)
      return (
        X(d) +
        ',' +
        Y(
          fspl(d, freq) +
            (cal ? f.calibration.bias100 + 10 * (f.calibration.exponent - 2) * Math.log10(d / 100) : 0),
        )
      )
    }).join(' ')
  return (
    <>
      <Legend
        items={[
          { name: '训练点', color: '#87adf9' },
          { name: '留出点', color: colors.orange },
          { name: '拟合曲线', color: colors.blue },
          { name: '自由空间', color: colors.slate, dash: true },
        ]}
      />
      <div className="profile" ref={ref}>
        <svg width={w} height={height} aria-label="对数距离与路径损耗拟合">
          {Array.from({ length: 5 }, (_, j) => lo + ((hi - lo) * j) / 4).map((v) => (
            <g key={v}>
              <line x1={ix} x2={ix + pw} y1={Y(v)} y2={Y(v)} stroke="#e7edf3" />
              <text x={ix - 8} y={Y(v) + 4} textAnchor="end">
                {fmt(v, 0)}
              </text>
            </g>
          ))}
          {Array.from({ length: 5 }, (_, j) => min * (max / min) ** (j / 4)).map((v, j) => (
            <text key={j} x={X(v)} y={height - 9} textAnchor="middle">
              {fmt(v, 0)} m
            </text>
          ))}
          {sample.map((p, j) => (
            <circle
              key={j}
              cx={X(p.d)}
              cy={Y(p.pl)}
              r={sample.length > 900 ? 1.7 : 3}
              opacity=".68"
              fill={p.train ? '#679afa' : colors.orange}
            />
          ))}
          <polyline
            fill="none"
            stroke={colors.slate}
            strokeWidth="2"
            strokeDasharray="6 4"
            points={path(false)}
          />
          <polyline fill="none" stroke={colors.blue} strokeWidth="2.25" points={path(true)} />
        </svg>
      </div>
      <p className="caption">
        纵轴为路径损耗 dB，横轴为对数距离。参考线按 {freq} MHz 绘制，回归使用每一行实际频率。
        {sample.length < n ? '图中抽样 ' + sample.length + ' 点，统计使用全部数据。' : ''}
      </p>
    </>
  )
}
type InputData = { name: string; text: string; synthetic: boolean }
function Calibrate({ ui }: { ui: UI }) {
  const [data, set] = useState<InputData | null>(null),
    [robust, toggle] = useState(true)
  const [sampleBand, pick] = useState<BandId>(0)
  const { s } = ui
  const { f, error } = useMemo(() => {
    if (!data) return {}
    try {
      return { f: fit(observations(data.text), data.name, robust) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [data, robust])
  const activate = () => {
    if (!f) return
    try {
      const q = structuredClone(s)
      q.bands[f.band].calibration = f.calibration
      q.channel.mode = 'fitted'
      validate(q)
      ui.apply(q)
      ui.notify('已启用 ' + bandNames[f.band] + ' 拟合曲线')
      ui.setPage('desk')
    } catch (err) {
      ui.notify((err as Error).message, true)
    }
  }
  const exportFit = () => {
    if (!f) return
    download(
      'calibration-' + f.band + '.csv',
      csv([
        [
          'split',
          'distance_m',
          'freq_mhz',
          'path_loss_db',
          'fspl_db',
          'prediction_db',
          'prediction_minus_observed_db',
        ],
        ...f.rows.map((x) => [x.train ? 'train' : 'test', x.d, x.f, x.pl, x.base, x.pred, x.pred - x.pl]),
      ]),
    )
  }
  return (
    <div className="datalayout">
      <div className="stack">
        <section className="card pad-section stack">
          <CardTitle title="标定大尺度路径损耗" icon={<FileChartColumn />} />
          <p>
            每次拟合一个频段。尽量用独立飞行做验证，并在接收机灵敏度附近记录未解码样本，避免只留下成功包造成偏差。
          </p>
          <Schema>distance_m,freq_mhz,path_loss_db,split{String.fromCharCode(10)}120,2437,86.2,train</Schema>
          <p className="caption">
            也可用 signal_dbm、eirp_dbm、rx_gain_dbi、misc_loss_db 四列替代
            path_loss_db。仅输入独立测得的信号，不能用含干扰的总 RSSI。
          </p>
          <Switch title="Huber 鲁棒回归" value={robust} onChange={toggle} />
          <UploadButton
            title="导入校准 CSV"
            id="fit-upload"
            className="btn primary"
            onFile={(text, name) => set({ text, name, synthetic: false })}
          />
          <div className="well">
            <div className="split">
              <b>先用合成样例</b>
              <Seg<BandId>
                small
                options={[
                  [0, '2.4 GHz'],
                  [1, '5.8 GHz'],
                ]}
                value={sampleBand}
                onChange={pick}
              />
            </div>
            <p className="caption">包含独立验证段与一个离群点，供检查流程。样例没有实测含义。</p>
            <div className="split">
              <Save
                title="下载模板"
                onClick={() => download('synthetic-fit.csv', syntheticFit(sampleBand))}
              />
              <button
                className="btn tiny"
                onClick={() =>
                  set({
                    name: '合成示例 ' + bandNames[sampleBand],
                    text: syntheticFit(sampleBand),
                    synthetic: true,
                  })
                }
              >
                运行示例
              </button>
            </div>
          </div>
        </section>
        <section className="card stack">
          <h3>当前保存的拟合曲线</h3>
          {bands.map((i) => (
            <div className="split" key={i}>
              <div>
                <b>{bandNames[i]}</b>
                <p className="caption">
                  n = {fmt(s.bands[i].calibration.exponent, 3)} · 偏置{' '}
                  {fmt(s.bands[i].calibration.bias100, 2)} dB
                </p>
              </div>
              <small className="filelabel">{s.bands[i].calibration.source}</small>
            </div>
          ))}
          <button className="link" onClick={() => ui.settings('channel')}>
            管理信道模型 <ArrowRight />
          </button>
        </section>
      </div>
      <section className="card stack fit-panel">
        <CardTitle
          title="留出验证"
          icon={<FlaskConical />}
          right={
            data && (
              <Tag tone={data.synthetic ? 'orange' : 'green'}>{data.synthetic ? '合成示例' : '本地数据'}</Tag>
            )
          }
        />
        {error && <Notice warn>{error}</Notice>}
        {f ? (
          <>
            <div className="split">
              <small className="filelabel">{data?.name}</small>
              <Save title="下载残差" onClick={exportFit} />
            </div>
            <Metrics
              items={[
                ['指数 n', fmt(f.calibration.exponent, 3)],
                ['100 m 偏置', signed(f.calibration.bias100, 2), 'dB'],
                ['残差尺度 σ', fmt(f.calibration.sigma, 2), 'dB'],
              ]}
            />
            <PlotFit f={f} />
            <table>
              <thead>
                <tr>
                  <th>留出集指标</th>
                  <th>误差</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['自由空间 RMSE', f.baseRMSE],
                    ['拟合后 RMSE', f.rmse],
                    ['平均绝对误差 MAE', f.mae],
                    ['平均误差 · 预测减实测', f.bias],
                    ['绝对误差 P90', f.p90],
                  ] as const
                ).map(([t, v]) => (
                  <tr key={t}>
                    <td>{t}</td>
                    <td>{fmt(v, 3)} dB</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="caption">
              训练 {f.train} 点（RMSE {fmt(f.trainRMSE, 2)} dB），验证 {f.test} 点。
              {f.tagged ? '按 split 列划分。' : '按输入顺序前 70% 训练、后 30% 留出。'}验证集中{' '}
              {f.extrapolated} 点超出训练距离 {fmt(f.range[0])}–{fmt(f.range[1])} m。
            </p>
            {f.rmse >= f.baseRMSE && (
              <Notice warn>留出误差没有低于自由空间基线。建议检查测量参考面、距离跨度和未解码样本。</Notice>
            )}
            <Notice>
              启用后双频切为拟合模式，只有 {bandNames[f.band]}{' '}
              的曲线会更新，另一频段保留上次拟合或自由空间初值。几何损耗与小尺度多径不重复叠加。若实测已含天线方向损耗，请在收发机设置中关闭相应修正。
            </Notice>
            <button className="btn primary" onClick={activate}>
              <Check />
              应用 {bandNames[f.band]} {data?.synthetic ? '合成样例' : '拟合结果'}
            </button>
          </>
        ) : (
          <div className="fit-empty">
            <div className="fit-icon">
              <FileSpreadsheet size={34} />
            </div>
            <h2>用自己的航线验证模型</h2>
            <p>加载数据后可看到训练点、未参与拟合的验证点，以及两组模型的误差对比。</p>
            <div className="formula">PL = FSPL + b₁₀₀ + 10(n − 2) log₁₀(d / 100 m)</div>
            <p>
              至少 10 行数据。可用 split 列指定 train、test，缺省按文件顺序划分。训练距离至少跨 1.5
              倍。启用鲁棒回归时以中位绝对偏差估计尺度。
            </p>
            <button
              className="btn soft"
              onClick={() => set({ name: '合成示例 2.4 GHz', text: syntheticFit(), synthetic: true })}
            >
              试用 120 行合成数据 <ArrowRight />
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
function ImportMap({ ui }: { ui: UI }) {
  const { s } = ui
  const [next, set] = useState<Scenario | null>(null),
    [warning, warn] = useState(''),
    [file, name] = useState(''),
    [type, pick] = useState<'route' | 'geo'>('route')
  function read(data: string, label: string, kind: 'route' | 'geo') {
    warn('')
    set(null)
    pick(kind)
    try {
      const t =
        kind === 'route'
          ? {
              ...s,
              track: trajectory(data),
              sources: s.sources.map(({ windows, ...src }) => src),
              traces: [null, null] as [null, null],
            }
          : importGeo(data, s)
      validate(t)
      set(t)
      name(label)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <>
      <div className="two-col">
        <section className="card stack">
          <CardTitle
            icon={<Route />}
            title="局部航迹 CSV"
            right={<Save title="导出当前模板" onClick={() => download('route.csv', trackCSV(s))} />}
          />
          <Schema>
            time_s,east_m,north_m,height_m,yaw_deg,pitch_deg,roll_deg{String.fromCharCode(10)}
            0,80,12,46,90,-5,3{String.fromCharCode(10)}15,211,-9,56,95,-4,0
          </Schema>
          <p className="caption">
            航迹从 0
            秒开始，时刻严格递增。坐标采用东、北、上，角度以度为单位。后三列可选，偏航缺省取航向，俯仰、横滚缺省
            0°。所有高度使用同一局部零面。
          </p>
          <UploadButton title="选择航迹 CSV" id="route-upload" onFile={(d, name) => read(d, name, 'route')} />
        </section>
        <section className="card stack">
          <CardTitle
            title="地物与航线 GeoJSON"
            icon={<MapPinned />}
            right={
              <Save
                title="下载模板"
                onClick={() => download('geometry.geojson', JSON.stringify(geoExport(preset()), null, 2))}
              />
            }
          />
          <p className="caption">
            支持 FeatureCollection，局部米制设置顶层 units 为 m。经纬度 WGS84 需指定 role 为 ground 的 Point
            和一条 LineString。适用于小区域等距圆柱近似，纬度不超过 85°。
          </p>
          <p className="caption">
            Polygon 或 MultiPolygon 使用 height_m 和
            kind（roof、trees、ridge）。请拆分内环。航线取第三维高度，或属性 height_m（缺省 60 m）。时间使用
            times_s 或 speed_mps（缺省 10 m/s）。航线可附 yaw_deg、pitch_deg、roll_deg
            数组，长度与航点数一致。
          </p>
          <UploadButton
            title="选择场景 GeoJSON"
            id="geo-upload"
            onFile={(d, name) => read(d, name, 'geo')}
            accept=".json,.geojson"
          />
        </section>
      </div>
      {warning && <Notice warn>{warning}</Notice>}
      <section className="card stack">
        <CardTitle
          icon={<Map />}
          title={next ? '导入预览 · ' + file : '当前场景 · ' + s.name}
          right={<Tag>{next ? '待应用' : '已加载'}</Tag>}
        />
        <Metrics
          items={[
            ['航点', (next ?? s).track.length, '个'],
            ['时长', fmt(duration(next ?? s), 2), 's'],
            [
              '累计距离',
              fmt((next ?? s).track.reduce((v, p, j, a) => (j ? v + dist(p, a[j - 1]) : v), 0)),
              'm',
            ],
            ['地物', (next ?? s).obstacles.length, '个'],
            ['共存设备', (next ?? s).sources.length, '个'],
          ]}
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {['序号', '时刻 s', '东向 m', '北向 m', '高度 m', '偏航 °', '俯仰 °', '横滚 °'].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(next ?? s).track.slice(0, 12).map((p, j) => (
                <tr key={j}>
                  <td>{j + 1}</td>
                  {[p.t, p.x, p.y, p.z, p.yaw, p.pitch, p.roll].map((v, k) => (
                    <td key={k}>{fmt(v, 2)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">显示前 12 个航点。位置可在工作台拖动，完整航点和地物可通过场景参数编辑。</p>
        {next ? (
          <>
            <Notice warn>
              {type === 'route'
                ? '替换航迹并清空旧的功率和占用回放，保留原地物、地面站和共存设备的随机参数。'
                : '替换地物并清空旧回放、共存源，使用坐标网格底图。未提供的米制地面站或航线会沿用当前数值。'}
            </Notice>
            <div className="row">
              <button
                className="btn primary"
                onClick={() => {
                  ui.apply({ ...next, name: file.slice(0, 70) }, 0)
                  ui.setPage('desk')
                }}
              >
                应用场景 <ArrowRight />
              </button>
              <button className="btn" onClick={() => set(null)}>
                放弃预览
              </button>
            </div>
          </>
        ) : (
          <button className="link" onClick={() => ui.settings('scene')}>
            编辑航点和地物 <ArrowRight />
          </button>
        )}
      </section>
    </>
  )
}
function Replay({ ui }: { ui: UI }) {
  const { s } = ui
  const [i, choose] = useState<BandId>(s.policy === 'high' ? 1 : 0)
  const [trace, set] = useState<Trace | null>(null),
    [error, warn] = useState('')
  const b = s.bands[i],
    tr = s.traces[i]
  const name = s.direction === 'down' ? 'down' : 'up'
  const read = (data: string, label: string, psd: boolean | 'cir') => {
    warn('')
    set(null)
    try {
      set(
        psd === 'cir'
          ? cirFile(data, label, s, i)
          : psd
            ? spectrumFile(data, label, s, i)
            : traceFile(data, label, s, i),
      )
    } catch (e) {
      warn((e as Error).message)
    }
  }
  const apply = (a: Trace | null) => {
    const next = structuredClone(s)
    next.traces[i] = a
    ui.apply(next)
    ui.notify(a ? '已应用回放数据' : '已移除回放数据')
    if (a) ui.setPage('desk')
  }
  const z = trace ?? tr
  const canJoin = !!(trace && tr && complementary(trace, tr))
  const merge = () => {
    if (!trace || !tr) return
    try {
      set(joinTraces(tr, trace, s, i))
      warn('')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <div className="stack">
      <section className="card row-section">
        <div className="row">
          <Seg<BandId>
            options={[
              [0, '2.4 GHz'],
              [1, '5.8 GHz'],
            ]}
            value={i}
            onChange={(v) => {
              set(null)
              warn('')
              choose(v)
            }}
          />
          <b>
            {b.center} MHz · {b.bw} MHz · {name}
          </b>
        </div>
        {tr ? (
          <div className="row">
            <span className="filelabel">{tr.name}</span>
            {tr.exclusiveEnd && <Tag tone="gray">区间至 {tr.points.at(-1)!.t} s，右端不含</Tag>}
            {tr.referenceNoise !== undefined && <Tag tone="gray">回放噪声 {tr.referenceNoise} dBm</Tag>}
            <Tag tone={traceAt(s, i, ui.f.t) ? 'green' : 'orange'}>
              {traceAt(s, i, ui.f.t) ? '此刻回放中' : '此刻未匹配'}
            </Tag>
            <button className="link danger" onClick={() => apply(null)}>
              移除回放
            </button>
          </div>
        ) : (
          <Tag tone="gray">此频段未附加回放</Tag>
        )}
      </section>
      <div className="two-col">
        <section className="card stack">
          <CardTitle
            title="功率或路径损耗时序"
            icon={<Signal />}
            right={
              <Save title="下载模板" onClick={() => download('trace-template.csv', syntheticTrace(s, i))} />
            }
          />
          <Schema>
            time_s,direction,freq_mhz,bw_mhz,i_plus_n_dbm{String.fromCharCode(10)}0,{name},{b.center},{b.bw}
            ,-85.5{String.fromCharCode(10)}1,{name},{b.center},{b.bw},-79.2
          </Schema>
          <p className="caption">
            支持 signal_dbm、path_loss_db、i_plus_n_dbm 三类列。前两列不能同时提供。signal_dbm
            覆盖整个接收功率，path_loss_db 只替代传播损耗。标量值按各子带平分。
          </p>
          <div className="split">
            <UploadButton title="导入功率 CSV" id="trace-upload" onFile={(t, n) => read(t, n, false)} />
            <button className="link" onClick={() => read(syntheticTrace(s, i), '合成 I+N 示例', false)}>
              预览合成样例
            </button>
          </div>
        </section>
        <section className="card stack">
          <CardTitle
            title="接收端频谱密度"
            icon={<Waves />}
            right={
              <Save
                title="下载模板"
                onClick={() => download('spectrum-template.csv', syntheticSpectrum(s, i))}
              />
            }
          />
          <Schema>
            time_s,direction,bin_center_mhz,bin_width_mhz,psd_dbm_hz{String.fromCharCode(10)}0,{name},
            {b.center - b.bw / 4},{b.bw / 2},-160.5{String.fromCharCode(10)}0,{name},{b.center + b.bw / 4},
            {b.bw / 2},-144.2
          </Schema>
          <p className="caption">
            每个时刻提供完整覆盖当前带宽、互不重叠的频率单元，至少两个时刻。读数须为目标静默时同一接收机输入参考面的
            I+N，单位 dBm/Hz。不能直接使用 dBFS 或未换算的分析仪读数。
          </p>
          <div className="split">
            <UploadButton title="导入频谱 CSV" id="spectrum-upload" onFile={(t, n) => read(t, n, true)} />
            <button className="link" onClick={() => read(syntheticSpectrum(s, i), '合成 PSD 示例', true)}>
              预览合成样例
            </button>
          </div>
        </section>
      </div>
      <section className="card stack">
        <CardTitle
          title="复冲激响应 CIR"
          icon={<Radio />}
          right={<Save title="下载模板" onClick={() => download('cir-template.csv', syntheticCIR(s, i))} />}
        />
        <Schema>
          time_s,direction,freq_mhz,bw_mhz,signal_dbm,delay_ns,h_re,h_im{String.fromCharCode(10)}0,{name},
          {b.center},{b.bw},-77,0,1,0{String.fromCharCode(10)}0,{name},{b.center},{b.bw},-77,50,-0.32,0.25
        </Schema>
        <p className="caption">
          每时刻每条路径一行，至少两个时刻。h_re、h_im 为中心频率的相对复振幅，delay_ns 为超额时延。signal_dbm
          是该时刻整带总功率，可整列换成 path_loss_db。按整带均值归一化频率响应。仅有功率的 PDP
          缺少相位，不能当作 CIR。
        </p>
        <div className="split">
          <UploadButton title="导入 CIR CSV" id="cir-upload" onFile={(t, n) => read(t, n, 'cir')} />
          <button className="link" onClick={() => read(syntheticCIR(s, i), '合成 CIR 示例', 'cir')}>
            预览合成 CIR
          </button>
        </div>
      </section>
      {error && <Notice warn>{error}</Notice>}
      {z && (
        <section className="card pad-section">
          <CardTitle
            title={(trace ? '回放预览 · ' : '当前回放 · ') + z.name}
            sub={
              z.points.length +
              ' 个时刻 · ' +
              z.points[0].t +
              '–' +
              z.points.at(-1)!.t +
              ' s' +
              (z.points[0].spectrum ? ' · 频谱按带宽积分' : '') +
              (z.points[0].taps ? ' · 含复数抽头' : '')
            }
          />
          <Chart
            height={192}
            lines={(['signal', 'disturbance', 'pathLoss'] as const)
              .filter((key) => z.points[0][key] !== undefined)
              .map((key) => ({
                name: { signal: '信号 dBm', disturbance: 'I+N dBm', pathLoss: '路径损耗 dB' }[key],
                color: { signal: colors.blue, disturbance: colors.orange, pathLoss: colors.green }[key],
                v: z.points.map((p) => p[key]!),
              }))}
            x={z.points.map((p) => p.t)}
            xUnit="s"
          />
          {canJoin && (
            <Notice>
              原回放和新数据分别提供目标信号及
              I+N。合并将取共同时间段，按时间戳并集做前值保持，请先确保两组数据使用同一时钟。
            </Notice>
          )}
          {trace && (
            <div className="row">
              {canJoin && (
                <button className="btn soft" onClick={merge}>
                  与原回放合并预览
                </button>
              )}
              <button className="btn primary" onClick={() => apply(trace)}>
                {tr ? '替换至' : '应用至'} {bandNames[i]} <ArrowRight />
              </button>
              <button className="btn" onClick={() => set(null)}>
                放弃预览
              </button>
            </div>
          )}
        </section>
      )}
      <Notice>
        回放采用前值保持，仅在文件覆盖时间范围内、频点/带宽/方向匹配时生效。两次导入同一频段时，若一组为目标信号或
        CIR、另一组为 I+N，可选择合并。I+N 代替原共存源，优先使用表内
        rx_noise_dbm，否则采用理论噪声。线性扣除后 I 最低为 0
        mW。频谱按校准后的接收带内值分配，不再叠加邻道选择性。未被替换的链路仍由仿真生成。
      </Notice>
    </div>
  )
}
export function DataPage({ ui }: { ui: UI }) {
  const [tab, select] = useState<'cal' | 'trace' | 'map' | 'gates' | 'holdout'>('cal')
  return (
    <div className="stack">
      <div className="section-head data-head">
        <Seg
          options={[
            ['cal', '损耗拟合'],
            ['trace', '测量回放'],
            ['gates', '功率分离'],
            ['map', '航迹与地物'],
            ['holdout', '独立验证'],
          ]}
          value={tab}
          onChange={select}
        />
        <span className="caption">本机处理 · 已应用的配置随场景 JSON 保存 · CSV 使用 UTF-8</span>
      </div>
      {tab === 'cal' ? (
        <Calibrate key={ui.revision} ui={ui} />
      ) : tab === 'gates' ? (
        <PowerGates key={ui.revision} ui={ui} />
      ) : tab === 'holdout' ? (
        <FieldCheck key={ui.revision} ui={ui} />
      ) : tab === 'map' ? (
        <ImportMap key={ui.revision} ui={ui} />
      ) : (
        <Replay key={ui.revision} ui={ui} />
      )}
    </div>
  )
}
