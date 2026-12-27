import { useEffect, useRef, useMemo, useState } from 'react'
import { AudioLines, ChartNoAxesCombined, Radio, Grid2X2 } from 'lucide-react'
import data from '../nist.json'
import { fmt, pct, signed, colors, Save, Tag, Seg, CardTitle, download, Notice, External } from './common'
import { Metrics } from './Channel'
import { Chart } from './charts'
import { quantile, clamp } from '../engine/math'
import { csv } from '../engine/data'
const t = data.timeMs.map((x) => x / 1000)
const records = data.records.map((r) => ({ ...r, v: r.deltaMilliDb.map((x) => x / 1000) }))
function save() {
  const rows: any[][] = [
    [
      'scan_index',
      'elapsed_s',
      'center_mhz',
      'bw_mhz',
      'relative_band_db',
      ...Array.from({ length: 16 }, (_, i) => 'relative_cell_' + (i + 1) + '_db'),
    ],
  ]
  for (const r of records)
    for (let j = 0; j < t.length; j++)
      rows.push([j + 1, t[j], r.center, 20, r.v[j], ...r.subDeciDb[j].map((x) => x / 10)])
  download('NIST-20150407-Loc1-first-run-relative.csv', csv(rows))
}
const knots = [
  [228, 237, 249],
  [130, 183, 243],
  [34, 85, 198],
  [255, 180, 70],
  [205, 62, 69],
]
const paint = (v: number) => {
  const z = clamp((v + 4) / 24) * 4,
    j = Math.min(3, Math.floor(z))
  return 'rgb(' + knots[j].map((x, k) => Math.round(x + (knots[j + 1][k] - x) * (z - j))).join(',') + ')'
}
function Raster({
  values,
  selected,
  set,
  center,
}: {
  values: number[][]
  selected: number
  set: (j: number) => void
  center: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const g = canvas.current!.getContext('2d')!
    values.forEach((v, j) =>
      v.forEach((q, i) => {
        g.fillStyle = paint(q / 10)
        g.fillRect(j, 15 - i, 1, 1)
      }),
    )
  }, [values])
  return (
    <div className="observation">
      <div className="scale">
        <small>{center + 10}</small>
        <small>{center}</small>
        <small>{center - 10}</small>
      </div>
      <div>
        <div className="raster">
          <canvas
            width={values.length}
            height={16}
            ref={canvas}
            aria-label="从左到右为扫描序号，从下到上为由低到高的频率，每个单元 1.25 MHz"
            onPointerDown={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              set(Math.floor(clamp((e.clientX - box.left) / box.width, 0, 0.99999) * values.length))
            }}
          />
          <i style={{ left: ((selected + 0.5) / values.length) * 100 + '%' }} />
        </div>
        <input
          type="range"
          min="0"
          max={values.length - 1}
          value={selected}
          onChange={(e) => set(+e.target.value)}
          aria-label="查看第几次扫描"
        />
      </div>
    </div>
  )
}
export function Observations() {
  const [idx, choose] = useState(1)
  const [threshold, level] = useState(6)
  const r = records[idx],
    v = r.v
  const peak = v.indexOf(Math.max(...v))
  const [j, set] = useState(peak)
  const lines = useMemo(
    () => [{ name: '相对该 20 MHz 窗口的中位功率', color: colors.blue, v, width: 1.2 }],
    [idx],
  )
  const bins = Array.from({ length: 16 }, (_, i) => r.center - 10 + (i + 0.5) * 1.25)
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          icon={<Radio />}
          title="NIST 工业现场频谱"
          sub="美国盖瑟斯堡机械车间 · 2015-04-07 · Loc1 MidSouth · 首批 601 次扫描"
          right={<Save title="相对谱 CSV" onClick={save} />}
        />
        <div className="obsnav">
          <div className="chips">
            {records.map((a, i) => (
              <button
                className={i === idx ? 'active' : ''}
                key={i}
                onClick={() => {
                  choose(i)
                  set(a.v.indexOf(Math.max(...a.v)))
                }}
              >
                {a.center} MHz
              </button>
            ))}
          </div>
          <div className="row">
            <span className="caption">抬升门限</span>
            <Seg
              small
              options={[
                [3, '3 dB'],
                [6, '6 dB'],
                [10, '10 dB'],
              ]}
              value={threshold}
              onChange={level}
            />
          </div>
        </div>
        <Metrics
          items={[
            ['窗口带宽', '20', 'MHz'],
            ['抬升 P95', fmt(quantile(v, 0.95), 2), 'dB'],
            ['峰值抬升', fmt(v[peak], 2), 'dB'],
            ['超门限次数', v.filter((a) => a > threshold).length, '/ 601', colors.blue],
            ['超门限比例', pct(v.filter((a) => a > threshold).length / v.length, 2)],
          ]}
        />
        <Chart
          lines={lines}
          x={t}
          xUnit="s"
          yUnit="dB"
          mark={{ v: threshold, name: '抬升 ' + threshold + ' dB' }}
          height={190}
          cursor={j}
          seek={set}
          stick={true}
        />
        <p className="caption">
          横轴为距首次扫描的时间。点击任一位置同步查看下方频谱。抬升按带内功率相对该窗口时间中位数的比值计算，0
          dB 表示中位水平。
        </p>
      </section>
      <div className="two-col">
        <section className="card pad-section">
          <CardTitle title="频率 × 扫描序号" icon={<Grid2X2 />} right={<Tag tone="green">实测相对谱</Tag>} />
          <Raster values={r.subDeciDb} selected={j} set={set} center={r.center} />
          <div className="obsnav compact">
            <span className="caption">MHz · 从左到右共 601 次</span>
            <div className="row">
              <small>−4</small>
              <div className="cband" />
              <small>+20 dB</small>
            </div>
          </div>
        </section>
        <section className="card pad-section">
          <CardTitle
            title={'第 ' + (j + 1) + ' 次扫描 · ' + fmt(t[j], 3) + ' s'}
            icon={<AudioLines />}
            right={
              <button className="link" onClick={() => set(peak)}>
                跳到峰值
              </button>
            }
          />
          <Chart
            height={172}
            x={bins}
            lines={[{ name: '相对抬升', v: r.subDeciDb[j].map((x) => x / 10), color: colors.violet }]}
            yUnit="dB"
            mark={{ v: 0, name: '中位值' }}
            legend={false}
            digits={1}
          />
          <p className="caption">
            子带中心 / MHz · 16 × 1.25 MHz，各自按时间中位数归一。整带相对抬升 {signed(v[j], 2)}{' '}
            dB，不能通过平均这 16 个 dB 值得到。
          </p>
        </section>
      </div>
      <section className="card pad-section">
        <CardTitle
          icon={<ChartNoAxesCombined />}
          title="六个频率窗口"
          right={<External url="https://doi.org/10.18434/T44S3N">NIST 原始数据</External>}
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {['中心 / MHz', 'P05 / dB', 'P95 / dB', '峰值 / dB', '> 3 dB', '> 6 dB', '> 10 dB'].map(
                  (x) => (
                    <th key={x}>{x}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {records.map((x, i) => (
                <tr key={i} className={i === idx ? 'selected' : ''}>
                  <td>
                    <button
                      className="link"
                      onClick={() => {
                        choose(i)
                        set(x.v.indexOf(Math.max(...x.v)))
                      }}
                    >
                      {x.center}
                    </button>
                  </td>
                  {[0.05, 0.95, 1].map((k) => (
                    <td key={k}>{fmt(quantile(x.v, k), 2)}</td>
                  ))}
                  {[3, 6, 10].map((k) => (
                    <td key={k}>{pct(x.v.filter((z) => z > k).length / x.v.length, 2)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">
          仪器 RBW 为 100 kHz，取样检波。两段扫宽分别为 2.1–2.8 GHz 和 5.14–5.875
          GHz。将每条扫描转为线性功率，按频率单元与窗口交集宽度加权，再除以同窗口中位数。CSV 提供整带及 16
          个子带的相对值，按频率升序排列。
        </p>
      </section>
      <Notice warn>
        独立的现场观测。单次扫频耗时约 0.27 / 0.28 s，两段按仪器状态依次扫频，扫描间隔中位数 2.352
        s。超门限比例不能当作发包占空比。绝对仪器底噪、天线和接收机参考面未对齐，因此未把它当作图传 I+N
        注入。当前场景参数不会改变这组记录。
      </Notice>
    </div>
  )
}
