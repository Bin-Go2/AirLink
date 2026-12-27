import { useState } from 'react'
import { Clock3 } from 'lucide-react'
import { planStudy } from '../o4/planning'
import { CardTitle, Num, Notice, Save, Seg, download, fmt, pct } from './common'
import { Stat } from './O4Stat'

const prob = (p: number) => (p === 0 ? '0%' : p < 0.0001 ? '<0.01%' : p > 0.9999 ? '>99.99%' : pct(p, 2))
export function Planning() {
  const [rate, setRate] = useState(1)
  const [covered, setCover] = useState(90)
  const [target, setTarget] = useState(30)
  const [power, setPower] = useState(90)
  const rows =
    rate >= 0 && rate <= 200 && covered >= 10 && covered <= 100
      ? [0, 1].map((cv) => planStudy(rate, covered / 100, target, power / 100, cv))
      : []
  const a = rows[0]
  return (
    <article className="card o-panel">
      <CardTitle
        title="盲测多久，才可能看到足够的故障？"
        sub="只规划一种设备、一个固定频段和一种事件。默认数值用于演算，未测得 DJI 故障率。"
        icon={<Clock3 />}
      />
      <div className="o-pair">
        <Num
          title="假设每有效小时事件数"
          unit="次/h"
          min={0}
          max={200}
          step={0.1}
          value={rate}
          onChange={setRate}
        />
        <Num title="假设可评分时间占比" unit="%" min={10} max={100} value={covered} onChange={setCover} />
      </div>
      <div className="o-row spread">
        <b>事件数目标</b>
        <Seg<number>
          title="起点数目标"
          small
          options={[
            [30, '30 次'],
            [62, '62 次'],
            [100, '100 次'],
          ]}
          value={target}
          onChange={setTarget}
        />
        <b>达到目标的概率</b>
        <Seg<number>
          title="规划概率"
          small
          options={[
            [80, '80%'],
            [90, '90%'],
            [95, '95%'],
          ]}
          value={power}
          onChange={setPower}
        />
      </div>
      {!a ? (
        <Notice warn>请填入每小时 0 至 200 次、覆盖率 10% 至 100%。</Notice>
      ) : (
        <>
          <p>
            每机型首批 9 小时。盲测 12 个站点日，每个站点日每频段 3 段 × 180 秒。单频盲测毛时长 1.8
            小时。这里按可评分时间折减，训练和定阈值另计。
          </p>
          <div className="o-pair">
            <Stat name="单频有效盲测时间" unit="h">
              {fmt(a.plannedHours, 2)}
            </Stat>
            <Stat name="预计能评分的新起点" unit="次">
              {fmt(a.expected, 2)}
            </Stat>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>站点日事件率</th>
                  <th>12 组达标概率</th>
                  <th>零事件率上限 /h</th>
                  <th>所需组数</th>
                  <th>需再加</th>
                  <th>双频毛时长 h</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.siteRateCV}>
                    <td>{r.siteRateCV === 0 ? '恒定' : '有波动 · CV 1'}</td>
                    <td>{prob(r.probability)}</td>
                    <td>{fmt(r.zeroUpper95, 2)}</td>
                    <td>{r.groups ?? '—'}</td>
                    <td>{r.extraGroups ?? '—'}</td>
                    <td>{r.dualBandRawHours == null ? '—' : fmt(r.dualBandRawHours, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            按整数站点日反推，至少 8
            组。双频毛时长假定两个频段各录同样长，只针对所选单频要求。零次观测给出单侧 95%
            发生率上限。横线表示无有限解或所需组数超过一百万。
          </p>
          <details>
            <summary>这能保证预测准确吗？</summary>
            <p>
              这里仅估算看到足够多事件的机会。每个站点日内按泊松过程计数。第一行发生率恒定，第二行给各组独立的
              Gamma
              发生率，标准差等于均值。覆盖和事件发生须独立。若故障易造成失录或不同组共用背景，这两种假设都可能偏乐观。
            </p>
            <p>
              30 次是初步报告下限，62 次来自独立样本、召回 80%、95% 区间半宽约 10
              个百分点的正态近似。组内相关会降低信息量。不要从零次试采推出发生率为零。扩样和停止规则应在打开盲测分数前冻结。
            </p>
          </details>
          <div className="o-row">
            <Save
              title="保存规划假设"
              onClick={() =>
                download(
                  'O4-count-plan.json',
                  JSON.stringify(
                    {
                      description:
                        'Prospective per-band count scenarios only, no observed DJI rates. Requires independent site-days.',
                      rows,
                    },
                    null,
                    2,
                  ),
                )
              }
            />
          </div>
        </>
      )}
    </article>
  )
}
