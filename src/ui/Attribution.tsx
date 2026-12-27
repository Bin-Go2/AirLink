import { useState, useEffect } from 'react'
import { CircleDot, Clock3, Layers } from 'lucide-react'
import type { Attribution } from '../engine/attribution'
import { policyNames, Policy, Result } from '../engine/types'
import { db } from '../engine/math'
import { csv } from '../engine/data'
import { Chart } from './charts'
import { Metrics } from './Channel'
import { fmt, pct, colors, task, Busy, UI, Save, nameOf, Notice, download, Tag, CardTitle } from './common'
const cache = new WeakMap<Result, Partial<Record<Policy, Attribution>>>()
export function Allocation({ ui }: { ui: UI }) {
  const { s, r, series } = ui
  const [data, set] = useState<Attribution | undefined>(() => cache.get(r)?.[s.policy])
  const [error, fail] = useState('')
  useEffect(() => {
    if (data) return
    return task<Attribution>(
      { kind: 'attribute', s, bands: series.frames.map((f) => f.band) },
      (v) => {
        cache.set(r, { ...cache.get(r), [s.policy]: v })
        set(v)
      },
      (e) => fail(e),
    )
  }, [r, s.policy])
  if (error) return <Notice warn>{error}</Notice>
  if (!data)
    return (
      <div className="card">
        <Busy label="正在逐时段分析共同干扰" />
      </div>
    )
  const { duration: d, weakS, interferenceS, okS, components, approxS, intervals } = data
  const lost = weakS + interferenceS
  const save = () =>
    download(
      nameOf(s) + '-' + s.policy + '-attribution.csv',
      csv([
        [
          'policy',
          'threshold_db',
          'duration_s',
          'weak_s',
          'interference_s',
          'healthy_s',
          'source',
          'name',
          'center_mhz',
          'observed',
          'exposure_s',
          'mean_dbm',
          'allocated_s',
          'alone_s',
          'recoverable_s',
          'approx_total_s',
        ],
        ...(components.length
          ? components.map((x) => [
              s.policy,
              s.service.threshold,
              d,
              weakS,
              interferenceS,
              okS,
              x.id,
              x.name,
              x.center,
              x.external,
              x.exposureS,
              db(x.avgMw),
              x.shareS,
              x.soloS,
              x.recoverS,
              approxS,
            ])
          : [[s.policy, s.service.threshold, d, weakS, interferenceS, okS, 'none']]),
      ]),
    )
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          title="射频中断来自哪里"
          icon={<CircleDot />}
          right={<Save title="归因 CSV" onClick={save} />}
          sub={policyNames[s.policy] + ' · 固定原有选频记录 · 宽带门限 ' + fmt(s.service.threshold) + ' dB'}
        />
        <Metrics
          items={[
            ['中断合计', fmt(lost, 3), 's'],
            ['仅噪声下仍中断', fmt(weakS, 3), 's', colors.violet],
            ['干扰新增中断', fmt(interferenceS, 3), 's', colors.orange],
            ['干扰占中断比例', lost > 1e-10 ? pct(interferenceS / lost, 2) : '—'],
            ['满足门限', pct(okS / d, 2), '', colors.green],
          ]}
        />
        <div className="allocbar" role="img" aria-label="满足门限、噪声下仍中断、干扰新增中断占总时间的比例">
          {[
            [okS, colors.green],
            [weakS, colors.violet],
            [interferenceS, colors.orange],
          ].map(([n, col], j) => (
            <div key={j} style={{ background: String(col), width: pct(+n / d, 7) }} />
          ))}
        </div>
        <p className="caption">
          先检查 S/N。即使 I = 0
          仍低于门限的时间归入信号与噪声项，再考虑加入各共存源后新增的中断。每个联合占用子时段只记一次。切频停顿或视频超时另行统计。
        </p>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="共存源贡献"
          icon={<Layers />}
          right={<Tag tone={approxS > 0 ? 'orange' : 'green'}>{approxS > 0 ? '含排列抽样' : '精确分摊'}</Tag>}
        />
        {components.length ? (
          <div className="table-scroll">
            <table className="alloc-table">
              <thead>
                <tr>
                  {[
                    '设备 / MHz',
                    '有效活动时长',
                    '全程等效带内功率',
                    '共同分摊',
                    '单源即可致中断',
                    '单独移除可恢复',
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {components.map((x, i) => (
                  <tr key={i}>
                    <td>
                      <b>{x.name}</b>
                      {!x.external && <small>　{x.center}</small>}
                    </td>
                    <td>{fmt(x.exposureS, 3)} s</td>
                    <td>{fmt(db(x.avgMw), 2)} dBm</td>
                    <td>
                      <div className="alloc-part">
                        <i>
                          <b style={{ width: pct(interferenceS ? x.shareS / interferenceS : 0, 5) }} />
                        </i>
                        {fmt(x.shareS, 3)} s
                      </div>
                    </td>
                    <td>{fmt(x.soloS, 3)} s</td>
                    <td>{fmt(x.recoverS, 3)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Notice>此航程无共存设备或外部 I+N。检查信号预算和噪声系数。</Notice>
        )}
        <p className="caption">
          按 Shapley 值分摊。把每个子时段的活动设备按不同顺序加入，记录哪一个使 SINR
          首次低于门限，再对所有顺序取平均。共同分摊之和等于干扰新增中断。后两列分别考察单源和移除单源的情形，不能相加。
        </p>
        <p className="caption">
          有效活动按当前接收频段、非零耦合与开关时间统计。功率按整个航程平均，含静默时段。外部实测 I+N 扣除 N
          后作为一个整体，活动时长按回放覆盖计。
          {approxS > 0
            ? '其中 ' + fmt(approxS, 3) + ' s 同时出现 9 个及以上源，采用 32 对正反排列估计。'
            : ''}
        </p>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="按时间定位"
          icon={<Clock3 />}
          sub="纵轴为时间窗内中断占比 · 点击曲线跳到该窗口中断占比最大的时隙"
        />
        <Chart
          lines={[
            {
              name: '仅噪声下仍中断',
              v: intervals.map((a) => (a.weakS / a.seconds) * 100),
              color: colors.violet,
              area: true,
            },
            {
              name: '干扰新增中断',
              v: intervals.map((a) => (a.interferenceS / a.seconds) * 100),
              color: colors.orange,
              area: true,
            },
          ]}
          min={0}
          max={100}
          x={intervals.map((a) => a.t)}
          xUnit="s"
          yUnit="%"
          height={204}
          seek={(j) => {
            if (intervals[j]) {
              ui.seek(intervals[j].peakIndex)
              ui.setPage('channel')
            }
          }}
        />
        <Notice>
          固定选频使各来源可相加。单因素实验会重新选择频段，两种结果可能不同。按时隙加权分配到时间窗，最后一个窗口只含实际剩余时长。
        </Notice>
      </section>
    </div>
  )
}
