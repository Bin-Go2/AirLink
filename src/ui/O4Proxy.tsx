import { useState } from 'react'
import { RadioTower } from 'lucide-react'
import pairs from '../o4_proxy.json'
import { CardTitle, Notice, Save, Seg, download, fmt, pct, useSize } from './common'
import { csv } from '../engine/data'

/** Source and target devices have different reference levels. No implied dBm. */
export function ProbeProxy({ slot }: { slot: number }) {
  const [key, change] = useState<'power' | 'fraction'>('power')
  const [owner, box] = useSize<HTMLDivElement>()
  const item = pairs.files[slot]
  const dest = slot % 2 === 0 ? '室内' : '室外',
    source = slot % 2 === 0 ? '室外' : '室内'
  const s = item[key]
  const level = key === 'power'
  const units = level ? 'dB' : '百分点'
  const scale = level ? 1 : 100
  const value = (v: number) => fmt(v * scale, 2)
  const data = item.held.map((r) => ({
    x: r[key][0],
    y: r[key][1],
    index: r.index,
    key: r.key,
    offset_ms: r.offset_ms,
  }))
  const pred = (x: number) =>
    level ? x * s.slope + s.intercept : Math.max(0, Math.min(1, x * s.slope + s.intercept))
  const xmin = level ? Math.floor(Math.min(...data.map((p) => p.x)) - 0.12) : 0
  const xmax = level ? Math.ceil(Math.max(...data.map((p) => p.x)) + 0.12) : 1
  const yvals = [...data.flatMap((p) => [p.y, p.x + s.offset, pred(p.x)]), s.baseline]
  const ymin = level ? Math.floor(Math.min(...yvals) - 0.12) : 0
  const ymax = level ? Math.ceil(Math.max(...yvals) + 0.12) : 1
  const width = Math.max(236, Math.min(1040, box.w - 26)),
    edge = width - 23
  const x = (v: number) => 43 + ((edge - 43) * (v - xmin)) / (xmax - xmin)
  const y = (v: number) => 212 - (174 * (v - ymin)) / (ymax - ymin)
  const line = Array.from({ length: 101 }, (_, i) => {
    const a = xmin + ((xmax - xmin) * i) / 100
    return x(a) + ',' + y(pred(a))
  }).join(' ')
  const tick = (v: number) => (level ? fmt(v, 1) : pct(v, 0))
  const display = level ? '相对功率 dB' : '高能量比例'
  return (
    <article className="card o-panel">
      <CardTitle
        title="能用另一位置的探头代替接收点吗？"
        icon={<RadioTower />}
        sub={
          item.center_mhz +
          ' MHz · 以' +
          source +
          '估计' +
          dest +
          ' · ' +
          s.train +
          ' 对训练 / ' +
          s.test +
          ' 对时间留出 · 每对 100 ms'
        }
      />
      <div className="o-row spread">
        <b>
          {source}观测 → {dest}目标
        </b>
        <Seg<'power' | 'fraction'>
          value={key}
          onChange={change}
          title="跨位置比较量"
          small
          options={[
            ['power', '平均功率'],
            ['fraction', '高能量比例'],
          ]}
        />
      </div>
      <div className="iq-chart" ref={owner}>
        <svg
          viewBox={'0 0 ' + width + ' 270'}
          role="img"
          aria-label={source + '观测和' + dest + '实测留出散点与训练模型的比较'}
        >
          <text x="43" y="17">
            {dest} · {display}
          </text>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const b = ymin + (ymax - ymin) * f
            return (
              <g key={f}>
                <path d={'M43 ' + y(b) + 'H' + edge} stroke="#e4ebf3" />
                <text x="37" y={y(b) + 4} textAnchor="end">
                  {tick(b)}
                </text>
              </g>
            )
          })}
          {(width < 350 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((f) => {
            const a = xmin + (xmax - xmin) * f
            return (
              <g key={f}>
                <path d={'M' + x(a) + ' 38 V212'} stroke="#e4ebf3" />
                <text x={x(a)} y="231" textAnchor="middle">
                  {tick(a)}
                </text>
              </g>
            )
          })}
          <path
            d={'M43 ' + y(s.baseline) + 'H' + edge}
            stroke="#65798b"
            strokeDasharray="3 5"
            strokeWidth="1.6"
          />
          <path
            d={'M43 ' + y(xmin + s.offset) + 'L' + edge + ' ' + y(xmax + s.offset)}
            stroke="#bd651d"
            strokeDasharray="8 4"
            strokeWidth={2}
          />
          <polyline points={line} stroke="#2860d7" strokeWidth={2} fill="none" />
          {data.map((p) => (
            <circle
              key={p.index}
              cx={x(p.x)}
              cy={y(p.y)}
              r={width < 400 ? 3.2 : 4}
              fill="#00776c"
              opacity=".76"
            >
              <title>
                {p.key} +{p.offset_ms} ms · {value(p.x)} / {value(p.y)} {level ? 'dB' : '%'}
              </title>
            </circle>
          ))}
          <text x={(edge + 43) / 2} y={257} textAnchor="middle">
            {source} · {display}
          </text>
        </svg>
      </div>
      <p className="caption">
        每点是一对同键、同偏移的留出观测。灰点线为本地训练中位数，橙虚线为
        {level ? '固定偏置 ' + fmt(s.offset, 2) + ' dB' : '直接沿用另一点占比'}
        ，蓝实线为只在训练期拟合的线性回归。
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>方法 · {units}</th>
              <th>平均绝对误差</th>
              <th>绝对误差 P95</th>
              <th>均方根误差</th>
            </tr>
          </thead>
          <tbody>
            {(['local', 'transfer', 'linear'] as const).map((k, i) => (
              <tr key={k}>
                <td>{['本地常数', level ? '固定偏置' : '照搬占比', '线性回归'][i]}</td>
                <td>{value(s[(k + '_mae') as 'local_mae'])}</td>
                <td>{value(s[(k + '_p95') as 'local_p95'])}</td>
                <td>{value(s[(k + '_rmse') as 'local_rmse'])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Notice>
        相对本地常数，{level ? '固定偏置' : '直接沿用比例'}的平均绝对误差变化为 {value(s.delta_mae)} {units}
        ，按五个原始记录序号成组重抽的 95% 区间为 {fmt(s.delta_lo * scale, 3)} 至 {fmt(s.delta_hi * scale, 3)}
        。负值表示改善。
      </Notice>
      <details>
        <summary>另一点的时钟如果有偏差，会影响高低能量判断吗？</summary>
        <p>
          每条只比中间 60 ms，另一点在标称时刻前后取值。各点采用自身训练低分位加 6
          dB。二状态条件概率只在早期拟合。正偏移用到了较晚的观测，这属于同期重建。
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{source}读数偏移</th>
                <th>直接照搬的分歧率</th>
                <th>本地常数 Brier</th>
                <th>条件 Brier</th>
              </tr>
            </thead>
            <tbody>
              {item.clocks.map((a) => (
                <tr key={a.offset_ms} className={a.offset_ms === 0 ? 'current' : ''}>
                  <td>{a.offset_ms} ms</td>
                  <td>{pct(a.disagreement, 2)}</td>
                  <td>{fmt(a.prior_brier, 5)}</td>
                  <td>{fmt(a.conditional_brier, 5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="caption">
        配置 1
        以网络时钟对时，未确认采样级同步。分歧同时含路径、背景、仪器和时基差。两点相隔室内外，此结果无法给出紧邻
        RC 2 的探头误差或 DJI 事件率。
      </p>
      <div className="o-row">
        <Save
          title="留出测点对 CSV"
          onClick={() =>
            download(
              'NIST-proxy-' + item.target + '-' + key + '.csv',
              csv([
                [
                  'metric',
                  'source',
                  'target',
                  'index',
                  'key',
                  'offset_ms',
                  'observed_source',
                  'observed_target',
                  'local',
                  'transfer',
                  'linear',
                ],
                ...data.map((r) => [
                  key,
                  item.observed_at,
                  item.target,
                  r.index,
                  r.key,
                  r.offset_ms,
                  r.x,
                  r.y,
                  s.baseline,
                  r.x + s.offset,
                  pred(r.x),
                ]),
              ]),
            )
          }
        />
      </div>
    </article>
  )
}
