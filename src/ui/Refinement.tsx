import { useState, useEffect, useRef } from 'react'
import { Clock3, Play, Square } from 'lucide-react'
import { UI, Busy, Notice, CardTitle, Select, Save, download, fmt, nameOf, pct, Tag } from './common'
import { Result, policyNames, policies } from '../engine/types'
import { Refined } from '../engine/refinement'
import { csv } from '../engine/data'
import { wavelength } from '../engine/math'
import { task } from './common'
export const refinedCache = new WeakMap<Result, Refined[]>()
export function Refinement({ ui }: { ui: UI }) {
  const { s, r } = ui
  const [rows, set] = useState<Refined[]>(() => refinedCache.get(r) ?? [])
  const [progress, at] = useState<number | null>(null)
  const abort = useRef(() => {})
  const values = [2, 4, 8, 16, 32, 64, 128].filter((v) => v * r.path.length <= 3200000)
  const speed = r.path.reduce((v, p) => Math.max(v, p.speed), 0),
    required = speed ? (1000 * wavelength(s.bands[1].center)) / (4 * speed) : null
  const factorGoal = required ? Math.ceil(s.stepMs / required) : 1
  const [factor, pick] = useState(() => values.find((v) => v >= Math.max(4, factorGoal)) ?? values.at(-1)!)
  useEffect(() => () => abort.current(), [])
  const run = () => {
    at(0)
    abort.current = task<Refined>(
      { kind: 'refine', s, factor },
      (q) => {
        const next = rows
          .filter((x) => x.factor !== factor)
          .concat(q)
          .sort((a, b) => a.factor - b.factor)
        refinedCache.set(r, next)
        set(next)
        at(null)
      },
      (e) => {
        ui.notify(e, true)
        at(null)
      },
      at,
    )
  }
  const base: Refined = {
    factor: 1,
    sampleMs: s.stepMs,
    radioSteps: r.path.length,
    requiredMs: required,
    low: r.low.summary,
    high: r.high.summary,
    auto: r.auto.summary,
  }
  const data = [base, ...rows]
  const save = () =>
    download(
      nameOf(s) + '-refinement.csv',
      csv([
        [
          'factor',
          'decision_ms',
          'rf_step_ms',
          'slots',
          'rf_samples',
          'policy',
          'slot_p05_db',
          'mean_mbps',
          'rf_outage',
          'expired',
          'max_gap_s',
          'switches',
        ],
        ...data.flatMap((v) =>
          policies.map((p) => [
            v.factor,
            s.stepMs,
            v.sampleMs,
            r.path.length,
            v.radioSteps,
            p,
            v[p].p05,
            v[p].meanRate,
            v[p].outage,
            v[p].lost,
            v[p].longest,
            v[p].switched,
          ]),
        ),
      ]),
    )
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          title="时间分辨率与收敛"
          icon={<Clock3 />}
          right={<Tag>决策周期 {s.stepMs} ms</Tag>}
          sub="在每个决策时隙内重算信道、活动组合、子带互信息和误块概率，比较三种策略。"
        />
        <div className="trial-tools fine-tools">
          <Select
            title="每时隙射频采样"
            value={factor}
            disabled={progress !== null}
            options={values.map((x) => [x, x + ' 次 · ' + fmt(s.stepMs / x, 4) + ' ms'] as [number, string])}
            onChange={pick}
          />
          <div>
            <p className="caption">射频快照数</p>
            <b>{(factor * r.path.length).toLocaleString('en-US')} × 2 频段</b>
          </div>
          {progress === null ? (
            <button className="btn primary" onClick={run}>
              <Play />
              运行细分
            </button>
          ) : (
            <div className="row">
              <Busy label={pct(progress, 0)} />
              <button
                className="btn tiny"
                onClick={() => {
                  abort.current()
                  at(null)
                }}
              >
                <Square />
                停止
              </button>
            </div>
          )}
        </div>
        {progress !== null && <progress value={progress} max={1} />}
        <Notice>
          最高速度 {fmt(speed, 2)} m/s。
          {required
            ? '按 λ/(4v) 的相对多普勒采样参考，建议步长不大于 ' + fmt(required, 4) + ' ms。'
            : '悬停时几何多普勒为零。'}
          细分不会增加外部回放信息，也不会改变反馈决策周期。离开当前页将停止未完成的计算。
        </Notice>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="同种子分辨率对照"
          sub="可连续运行不同细分倍数，记录会保留到场景重算。逐帧图传可选用细分服务速率，主工作台保持原分辨率。"
          right={<Save onClick={save} />}
        />
        <div className="table-scroll">
          <table className="policytable">
            <thead>
              <tr>
                {[
                  '策略',
                  '步长 / ms',
                  '时隙 P05',
                  '射频中断率',
                  '可用速率',
                  '数据超时',
                  '最长供速不足',
                  '切频',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {policies.flatMap((p) =>
                data.map((q, i) => {
                  const x = q[p]
                  return (
                    <tr
                      key={p + q.factor}
                      className={p === s.policy && i === data.length - 1 ? 'selected' : ''}
                    >
                      <td>
                        {policyNames[p]} {i === 0 ? '· 基准' : ''}
                      </td>
                      <td>{fmt(q.sampleMs, 4)}</td>
                      <td>{fmt(x.p05, 2)} dB</td>
                      <td>{pct(x.outage, 3)}</td>
                      <td>{fmt(x.meanRate, 3)} Mbps</td>
                      <td>{pct(x.lost, 3)}</td>
                      <td>{fmt(x.longest, 3)} s</td>
                      <td>{x.switched}</td>
                    </tr>
                  )
                }),
              )}
            </tbody>
          </table>
        </div>
        <p className="caption">
          每个小段以左端点估计信道，保持实际共存源开关时刻。时隙 P05 由平均 S、平均 I 及 N
          的比值计算，细分后通常更平滑。中断按子时段计时。推荐关注中断、服务率和超时是否随细分趋于稳定。
        </p>
      </section>
    </div>
  )
}
