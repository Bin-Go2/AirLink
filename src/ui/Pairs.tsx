import { ArrowUpRight, RadioTower } from 'lucide-react'
import { pairedExample, pairKeys, type PairKey } from '../engine/presets'
import { activityPlan } from '../engine/interference'
import { CardTitle, fmt, pct, type UI } from './common'
import results from '../../results/pairs.json'

/** Display actual ON intervals, including those shorter than the simulation clock.
 * Binning is only used to draw durations under one pixel. */
function lanes(key: PairKey) {
  const s = pairedExample(key)
  const end = key === 'short' || key === 'long' ? 2 : 0.4
  return s.sources.map((src) => {
    const a = activityPlan(src, s.seed, end)
    const bins = new Array<number>(160).fill(0)
    let begin = 0,
      active = a.initial
    for (const stop of [...a.events, end]) {
      const lo = (begin / end) * bins.length,
        hi = Math.min(stop / end, 1) * bins.length
      if (active)
        for (let j = Math.floor(lo); j < Math.ceil(hi); j++) {
          bins[j] += Math.max(0, Math.min(j + 1, hi) - Math.max(lo, j))
        }
      if (stop >= end) break
      active = !active
      begin = stop
    }
    return bins
  })
}
const strips = pairKeys.map(lanes)
const labels = { sync: '同步占用', alternate: '交替占用', short: '短突发 · 2 ms', long: '长突发 · 200 ms' }
export function PairedExamples({ ui }: { ui: UI }) {
  return (
    <section className="card pad-section">
      <CardTitle
        title="平均干扰相同，结果也相同吗？"
        icon={<RadioTower />}
        sub="两组独立示例 · 35 s 定点悬停 · 2.4 GHz · 接收门限 5 dB · 队列时限 175 ms"
      />
      <div className="pair-grid">
        {['两个设备各占用 50% 时间', '单个设备的期望占用均为 32%'].map((label, i) => (
          <div className="pair-experiment" key={i}>
            <b>{label}</b>
            <p className="caption">
              {i
                ? '色块显示起始 2 s 内的占用比例。比较连续供速不足的长度与超时率。'
                : '两行分别显示 A、B 在起始 400 ms 内的活动。任一设备开启时链路都低于门限。'}
            </p>
            <div className="pair-options">
              {pairKeys.slice(2 * i, 2 * i + 2).map((key, j) => {
                const a = results[key].summary,
                  strip = strips[2 * i + j]
                return (
                  <div className="pair-box" key={key}>
                    <strong>{labels[key]}</strong>
                    <svg
                      role="img"
                      aria-label={labels[key] + '占用记录'}
                      viewBox="0 0 160 20"
                      preserveAspectRatio="none"
                    >
                      {strip.map((row, k) => (
                        <g key={k}>
                          {row.map((x, h) => (
                            <rect
                              key={h}
                              x={h}
                              y={k * 11}
                              width="1.01"
                              height={strip.length === 1 ? 20 : 9}
                              fill={k ? '#7558d9' : '#205ee5'}
                              opacity={x}
                            />
                          ))}
                        </g>
                      ))}
                    </svg>
                    <dl>
                      <div>
                        <dt>平均 I</dt>
                        <dd>{fmt(a.avgI, 2)} dBm</dd>
                      </div>
                      <div>
                        <dt>中断</dt>
                        <dd>{pct(a.outage, 2)}</dd>
                      </div>
                      <div>
                        <dt>超时</dt>
                        <dd>{pct(a.lost, 2)}</dd>
                      </div>
                      <div>
                        <dt>最长不足</dt>
                        <dd>{fmt(a.longest, 3)} s</dd>
                      </div>
                    </dl>
                    <button
                      className="btn tiny"
                      onClick={() => {
                        ui.apply(pairedExample(key), i ? 1 : 0.075)
                        ui.setPage('desk')
                      }}
                    >
                      载入{labels[key].split(' ·')[0]}
                      <ArrowUpRight />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="caption">
        均值按全程线性功率计算。第一组只改两个设备的相对时序。第二组改变平均连续发送时长，因此有限航程内的实际占用会略有不同。载入后可在工具栏撤销。
      </p>
    </section>
  )
}
