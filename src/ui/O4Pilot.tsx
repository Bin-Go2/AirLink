import { preparePilot } from '../o4/roster'
import { useState } from 'react'
import { ClipboardCheck, FileText } from 'lucide-react'
import { study, studyCSV, noticeCSV, type PilotReport } from '../o4/paired'
import { captions, kinds } from '../o4/records'
import { CardTitle, Seg, Notice, Save, download, fmt, pct } from './common'
declare const __PILOTS__: string[]

export function VideoStudy() {
  const [source, setSource] = useState<File | null>(null),
    [files, choose] = useState<File[]>([])
  const [result, set] = useState<PilotReport | null>(null),
    [warn, message] = useState(''),
    [busy, reading] = useState(false)
  const [product, air] = useState(1),
    [mode, auto] = useState(0)
  const [kind, pick] = useState(4)
  const [generated, saveGenerated] = useState('')
  function reset() {
    saveGenerated('')
    set(null)
    message('')
  }
  async function analyze(prepare = false) {
    if ((!source && !prepare) || !files.length) return
    reset()
    reading(true)
    try {
      if ((!prepare && source && source.size > 2e6) || files.reduce((s, x) => s + x.size, 0) > 50e6)
        throw Error('排程上限 2 MB，复核记录合计上限 50 MB。请分批或使用命令行。')
      const reviews = []
      for (const f of files) reviews.push(await f.text())
      const t = prepare ? preparePilot(__PILOTS__[product + mode * 2], reviews) : await source!.text()
      set(study(t, reviews))
      if (prepare) saveGenerated(t)
    } catch (e) {
      message((e as Error).message)
    } finally {
      reading(false)
    }
  }
  const names = [...kinds.map((k) => captions[k]), '任一画面异常']
  return (
    <article className="card o-panel">
      <CardTitle
        icon={<ClipboardCheck />}
        title="只有画面，也能做双频对照"
        sub="每机型 2 个站点日，每日 3 组布置 × 2 次 × 60 秒。两天合计 12 分钟有效录制目标。"
      />
      <div className="o-row spread">
        <div className="o-row">
          <Seg<number>
            title="排程机型"
            value={product}
            onChange={(v) => {
              air(v)
              reset()
            }}
            options={[
              [0, 'Air 3'],
              [1, 'Air 3S'],
            ]}
            small
          />
          <Seg<number>
            title="排程选频"
            value={mode}
            onChange={(v) => {
              auto(v)
              reset()
            }}
            options={[
              [0, '固定频段'],
              [1, '自动选频'],
            ]}
            small
          />
        </div>
        <Save title="下载试采排程" onClick={() => download('schedule.csv', __PILOTS__[product + mode * 2])} />
      </div>
      <p>
        先下载排程，填入站点代号、日期、实际时长、频段证据和质检结果。每场独立保存一份完整复核的进度
        JSON。固定频段仅在当地合规菜单支持并能核对时使用。自动选频只汇总画面表现。
      </p>
      <details>
        <summary>已有正常飞行录像，怎样检查外推？</summary>
        <p>
          自然观察使用另一份排程。每机型按时间顺序保留 12 个独立站点日，各看第一段满足预设起点条件的录像，最多
          180 秒。保留提前结束和失败记录。切勿因采样改变飞行或分散飞手注意。
        </p>
        <p>
          表中为自动选频，不分配频段。地面和实飞分开。设备、模式或参考面不符时只做画面对照。观测表需手填。若要盲测，先封存模型和评分，再由独立人员打开标注。
        </p>
        <Save
          title={'下载 ' + (product ? 'Air 3S' : 'Air 3') + ' 自动选频观察排程'}
          onClick={() => download('observation-' + (product ? 'S' : 'A') + '.csv', __PILOTS__[4 + product])}
        />
      </details>
      <details>
        <summary>查看填写规则和配对条件</summary>
        <p>
          G0 / G1 / G2 可为同一架设下遥控器朝向的三档小角度变化，保持静止并同时拍到完整屏幕。actual_GHz 填 2.4
          或 5.8，verified_by 记录证据来源。可另填实际中心和带宽。未知留空，工具不会代填。
        </p>
        <p>
          actual_duration_ms 与进度登记相同。qc_status 用 ok、partial、reject、skipped
          分别表示正常、部分可用、剔除或未采。前两者按可复核时间汇总。同组同布置两次均为
          ok、实测频段与排程相符、时长完成和可复核比例各达 90% 才配对。
        </p>
        <p>
          本区只做画面描述。正式盲测时，先封存预测，再由保管人提供测试标签。载入相同机型、版本、区域、方案与画面帧率的一份排程即可，分析按文件中的参数分组。
        </p>
      </details>
      <div className="o-row">
        <label className="btn">
          <FileText />
          {source ? '已选排程' : '选填好的排程'}
          <input
            hidden
            aria-label="已填试采排程"
            type="file"
            accept=".csv"
            disabled={busy}
            onChange={(e) => {
              reset()
              setSource(e.target.files?.[0] ?? null)
              e.target.value = ''
            }}
          />
        </label>
        <label className="btn">
          <FileText />
          {files.length ? files.length + ' 份复核记录' : '选复核进度 JSON'}
          <input
            hidden
            aria-label="试采进度 JSON"
            type="file"
            multiple
            accept=".json"
            disabled={busy}
            onChange={(e) => {
              reset()
              choose(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
        </label>
        <button className="btn primary" disabled={!source || !files.length || busy} onClick={() => analyze()}>
          {busy ? '核对排程中…' : '汇总画面'}
        </button>
      </div>
      <div className="o-row">
        <button className="btn" disabled={!!source || !files.length || busy} onClick={() => analyze(true)}>
          从进度生成试采排程并汇总
        </button>
        {source && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => {
              setSource(null)
              reset()
            }}
          >
            移除排程
          </button>
        )}
        {generated && (
          <Save title="保存已填排程" onClick={() => download('schedule-reviewed.csv', generated)} />
        )}
      </div>
      <p className="caption">
        不便编辑 CSV 时，在采集工具完成「现场记录」，只选进度
        JSON，按上方机型和选频生成试采排程。不会用计划值填入实际频段，未核对的场次只统计画面。正式数据须载入已填排程。
      </p>
      {warn && <Notice warn>{warn}</Notice>}
      {result && (
        <>
          <p>
            {result.profile && result.profile.split('|').at(-1) !== 'off'
              ? '增强图传启用或状态未知，不能单独评价纯 O4。'
              : ''}
            排程 {result.scheduled} 场，实际纳入 {result.usable} 场，有录像抽样指纹 {result.withFingerprint}{' '}
            场。未提交和未复核场次留在审计表中。
          </p>
          <Seg<number>
            value={kind}
            onChange={pick}
            options={names.map((x, i) => [i, x])}
            title="画面统计"
            small
          />
          {result.strata.map((s) => {
            const d = s.comparisons[kind]
            return (
              <div key={s.split}>
                <div className="o-row spread">
                  <b>
                    {s.split}　·　{names[kind]}
                  </b>
                  <span>
                    {s.reviewed} / {s.planned} 场
                  </span>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>实际频段</th>
                        <th>场次</th>
                        <th>可读分钟</th>
                        <th>可读比例</th>
                        <th>可见起点</th>
                        <th>每分钟次数</th>
                        <th>受影响时长</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.counts.map((x) => {
                        const a = x.results[kind]
                        return (
                          <tr key={x.band}>
                            <td>
                              {x.band === 'auto' ? '自动' : x.band === 'unknown' ? '未证实' : x.band + ' GHz'}
                            </td>
                            <td>{x.n}</td>
                            <td>{fmt(a.reviewableMs / 60000, 2)}</td>
                            <td>{pct(a.coverage ?? 0, 1)}</td>
                            <td>{a.starts}</td>
                            <td>{fmt(a.perMin ?? 0, 3)}</td>
                            <td>{pct(a.affectedFraction ?? 0, 2)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {s.counts.some((x) => x.warnings.length > 0) && (
                  <>
                    <h3>原生弱图传文字提示能提前多久？</h3>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>频段</th>
                            <th>复核场次</th>
                            <th>提示次数</th>
                            <th>命中 / 起点</th>
                            <th>提前 ≥250 ms</th>
                            <th>中位提前</th>
                            <th>误报/h</th>
                            <th>排除提示</th>
                          </tr>
                        </thead>
                        <tbody>
                          {s.counts.map((x) => {
                            const a = x.warnings[kind]
                            return (
                              a && (
                                <tr key={x.band}>
                                  <td>
                                    {x.band === 'auto'
                                      ? '自动'
                                      : x.band === 'unknown'
                                        ? '未证实'
                                        : x.band + ' GHz'}
                                  </td>
                                  <td>{a.runs}</td>
                                  <td>{a.observedWarnings}</td>
                                  <td>
                                    {a.hit} / {a.events}
                                  </td>
                                  <td>{a.recallAt250 === null ? '—' : pct(a.recallAt250, 1)}</td>
                                  <td>{a.medianLeadMs === null ? '—' : fmt(a.medianLeadMs, 0) + ' ms'}</td>
                                  <td>{a.fph === null ? '—' : fmt(a.fph, 2)}</td>
                                  <td>{a.ignored}</td>
                                </tr>
                              )
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="caption">
                      只纳入提示区已完整复核的录像。提示出现后 1
                      秒内有新起点算命中。同一秒内不重复预警。进行中、未知、片尾不足一秒和起始即存在的提示单列。样本很短时，零次误报不能证明可靠。此对照不参与射频模型训练。
                    </p>
                  </>
                )}
                {d.pairs ? (
                  <p>
                    按站点日等权，5.8 减 2.4 的受影响时长占比差为 {fmt(d.affectedPp.difference ?? 0, 3)}{' '}
                    个百分点。共 {d.pairs} 对、{d.blocks} 组。
                    {d.affectedPp.ci
                      ? '按组重抽样 95% 区间为 ' +
                        d.affectedPp.ci.map((v) => fmt(v, 3)).join(' 至 ') +
                        ' 个百分点。'
                      : '有效组少于 8 个或差值无变化，不报区间。'}
                  </p>
                ) : (
                  <Notice>没有可比较的完整双频对。保留单场描述。</Notice>
                )}
              </div>
            )
          })}
          <Notice>这里只衡量可见现象。未观测射频、接收门或设备内部状态，不能归因于干扰。</Notice>
          <div className="o-row">
            {result.audit.some((x) => x.warnings) && (
              <Save title="文字提示明细" onClick={() => download('native-warnings.csv', noticeCSV(result))} />
            )}
            <Save title="逐场画面审计" onClick={() => download('video-audit.csv', studyCSV(result))} />
            <Save
              title="画面对照 JSON"
              onClick={() => download('video-study.json', JSON.stringify(result, null, 2))}
            />
          </div>
        </>
      )}
    </article>
  )
}
