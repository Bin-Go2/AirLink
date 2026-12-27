import { useMemo, useState } from 'react'
import { ArrowUpRight, Clapperboard, Film, SlidersHorizontal, VideoOff } from 'lucide-react'
import {
  compareVideo,
  makeUnits,
  defaultVideo,
  readUnits,
  unitsCSV,
  playbackCSV,
  type Unit,
  type Playback,
  type VideoOptions,
} from '../engine/video'
import { policies, policyNames, duration, type Result } from '../engine/types'
import {
  CardTitle,
  fmt,
  pct,
  colors,
  Num,
  Switch,
  Select,
  Save,
  Tag,
  UploadButton,
  Notice,
  download,
  nameOf,
  type UI,
} from './common'
import { refinedCache } from './Refinement'
import { Metrics } from './Channel'
import { Legend } from './charts'

interface Options extends VideoOptions {
  chain: boolean
  deadline: number
  factor: number
  custom?: Unit[]
  file?: string
}
const saved = new WeakMap<Result, Options>()
function bins(rows: Playback[], n: number) {
  // Group by time so that variable cadence traces keep gaps on a linear time axis.
  const start = rows[0].t,
    last = rows[n - 1],
    length = last.t + last.interval - start
  const size = Math.min(220, n)
  const a = Array.from({ length: size }, (_, i) => ({
    start: start + (length * i) / size,
    end: start + (length * (i + 1)) / size,
    count: 0,
    late: 0,
    ref: 0,
  }))
  for (let i = 0; i < n; i++) {
    const f = rows[i],
      bucket = a[Math.min(size - 1, Math.floor(((f.t - start) / length) * size))]
    bucket.count++
    if (f.state === 'expired') bucket.late++
    if (f.state === 'reference') bucket.ref++
  }
  return a
}
function FrameChart({ rows, n, seek }: { rows: Playback[]; n: number; seek: (s: number) => void }) {
  const data = useMemo(() => bins(rows, n), [rows, n])
  const [hover, set] = useState<number>()
  const d = hover === undefined ? null : data[hover]
  const start = data[0].start,
    end = data.at(-1)!.end
  return (
    <div className="frame-chart">
      <div className="split">
        <Legend
          items={[
            { name: '传输超时', color: colors.orange },
            { name: '缺失参考', color: colors.violet },
          ]}
        />
        <small>
          {d
            ? fmt(d.start, 3) +
              '–' +
              fmt(d.end, 3) +
              ' s · ' +
              d.count +
              ' 帧 · 超时 ' +
              d.late +
              ' · 缺参考 ' +
              d.ref
            : '悬停查看数量 · 点击定位至信道'}
        </small>
      </div>
      <div className="frame-plot">
        <div className="frame-scale">
          <small>100%</small>
          <small>50%</small>
          <small>0%</small>
        </div>
        <div className="frame-cells" onMouseLeave={() => set(undefined)}>
          {data.map((v, i) => (
            <div className="frame-cell" key={i} onClick={() => seek(v.start)} onMouseEnter={() => set(i)}>
              <i style={{ height: pct(v.late / (v.count || 1), 3), background: colors.orange }} />
              <i style={{ height: pct(v.ref / (v.count || 1), 3), background: colors.violet }} />
            </div>
          ))}
        </div>
        <div className="frame-ticks">
          {[0, 0.25, 0.5, 0.75, 1].map((q) => (
            <small key={q}>{fmt(start + q * (end - start), end - start < 10 ? 2 : 1)} s</small>
          ))}
        </div>
      </div>
    </div>
  )
}
export function VideoLab({ ui, goRefine }: { ui: UI; goRefine: () => void }) {
  const { s, r } = ui
  const [o, set] = useState<Options>(
    () => saved.get(r) ?? { ...defaultVideo, factor: 1, chain: true, deadline: s.service.deadlineMs },
  )
  const update = (data: Partial<Options>) => {
    const next = { ...o, ...data }
    set(next)
    saved.set(r, next)
  }
  const refined = refinedCache.get(r) ?? [],
    rates = refined.find((q) => q.factor === o.factor)?.rates
  const [error, fail] = useState('')
  const calc = useMemo(() => {
    if (s.direction !== 'down') return {}
    try {
      const units = o.custom ?? makeUnits(s, o)
      return { units, result: compareVideo(s, r, units, o.deadline, o.chain, rates) }
    } catch (e) {
      return { message: (e as Error).message }
    }
  }, [r, s.direction, o, rates])
  if (s.direction !== 'down')
    return (
      <section className="card pad-section">
        <CardTitle icon={<Clapperboard />} title="逐帧图传" />
        <p>上行控制链路没有视频帧。切换至下行后可按同一条航迹评估图传。</p>
        <button className="btn" onClick={() => ui.apply({ ...s, direction: 'down' })}>
          切换至下行图传
        </button>
      </section>
    )
  const { result, units } = calc,
    sel = result?.[s.policy],
    m = sel?.summary
  const show = (t: number) => {
    ui.seek(Math.floor((t * 1000) / s.stepMs + 1e-9))
    ui.setPage('channel')
  }
  const field = (
    title: string,
    key: 'fps' | 'gop' | 'ratio' | 'deadline',
    min: number,
    max: number,
    unit?: string,
  ) => (
    <Num
      title={title}
      value={o[key]}
      min={min}
      max={max}
      step={key === 'fps' ? 0.01 : 1}
      unit={unit}
      disabled={!!o.custom && key !== 'deadline'}
      onChange={(v) => update({ [key]: v })}
    />
  )
  const samples = (text: string, file: string) => {
    try {
      const a = readUnits(text, duration(s))
      update({ custom: a, file })
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          title="逐帧图传"
          icon={<Clapperboard />}
          sub="复用无线链路可用速率，单独计算视频帧的发送和播放条件"
          right={
            units && (
              <Save title="导出帧输入" onClick={() => download(nameOf(s) + '-frames.csv', unitsCSV(units))} />
            )
          }
        />
        <div className="trial-tools frame-fields">
          {field('视频帧率', 'fps', 1, 120, 'fps')}
          {field('关键帧间隔', 'gop', 1, 600, '帧')}
          {field('关键帧大小比', 'ratio', 1, 30, '倍')}
          {field('网络时限', 'deadline', 1, 5000, 'ms')}
          <Switch title="依赖前一帧" value={o.chain} onChange={(chain) => update({ chain })} />
        </div>
        <div className="trial-tools frame-fields">
          <Select<number>
            title="速率序列的射频步长"
            options={[
              [1, fmt(s.stepMs, 3) + ' ms · 基准'],
              ...refined.map(
                (q) => [q.factor, fmt(q.sampleMs, 5) + ' ms · ' + q.factor + ' 倍细分'] as const,
              ),
            ]}
            value={o.factor}
            onChange={(factor) => update({ factor })}
          />
          <button className="btn" onClick={goRefine}>
            前往时间细分 <ArrowUpRight />
          </button>
          <span className="caption">选用细分结果后，视频队列使用重算速率。决策周期仍为 {s.stepMs} ms。</span>
        </div>
        <div className="split frame-file">
          <div className="row">
            <UploadButton title="载入帧记录 CSV" id="video-upload" onFile={samples} />
            {o.custom && (
              <button
                className="link"
                onClick={() => {
                  update({ custom: undefined, file: undefined })
                  fail('')
                }}
              >
                恢复合成帧
              </button>
            )}
            {!o.custom && (
              <button className="link" onClick={() => ui.settings('service')}>
                <SlidersHorizontal />
                调整图传码率
              </button>
            )}
          </div>
          <span className="caption">
            {o.custom ? o.file : '合成流 · 航程平均 ' + s.service.videoMbps + ' Mbps'}
          </span>
        </div>
        <p className="caption">
          每行按入队顺序给出 time_s、size_bytes、key_frame（1 或
          0）。首帧必须可独立解码。起始时间与航迹共用零点。帧记录及本页参数只在本次仿真保留，需单独导出。网络时限从入队开始，不含编解码和显示时间。
        </p>
        {(error || calc.message) && <Notice warn>{error ? '本次导入未生效。' + error : calc.message}</Notice>}
      </section>
      {result && sel && m && (
        <>
          <section className="card pad-section">
            <CardTitle
              title="能按时显示多少帧？"
              sub={
                policyNames[s.policy] +
                ' · 全程等效输入 ' +
                fmt(m.loadMbps, 3) +
                ' Mbps · ' +
                m.observed +
                ' 帧可完整观察'
              }
              icon={<Film />}
              right={
                <Save
                  title="逐帧结果 CSV"
                  onClick={() =>
                    download(
                      nameOf(s) + '-' + s.policy + '-q' + o.factor + '-playback.csv',
                      playbackCSV(sel.rows),
                    )
                  }
                />
              }
            />
            <Metrics
              items={[
                ['可显示帧占比', pct(m.readable, 2), '', colors.green],
                ['传输超时', m.missed, '帧', colors.orange],
                ['缺失参考', m.ref, '帧', colors.violet],
                ['关键帧超时', m.lateKeys + ' / ' + m.keys, '帧'],
                ['最长无更新', fmt(m.longest, 3), 's'],
              ]}
            />
            <FrameChart rows={sel.rows} n={m.observed} seek={show} />
            <p className="caption">
              每个时间窗按对应入队帧数统计，空窗无柱。最后 {m.censored}{' '}
              帧的截止点超出记录，统一剔除。若开启参考依赖，预测帧需要上一帧可显示，直到完整的关键帧才恢复。关闭后可单独评估传输超时。
            </p>
            <div className="table-scroll">
              <table className="frame-table">
                <thead>
                  <tr>
                    {[
                      '选频策略',
                      '按时送达',
                      '可显示帧',
                      '无更新时长',
                      '最长无更新',
                      'P95 送达时延',
                      '受参考影响',
                    ].map((v) => (
                      <th key={v}>{v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {policies.map((id) => {
                    const a = result[id].summary
                    return (
                      <tr key={id} className={id === s.policy ? 'selected' : ''}>
                        <td>
                          <button onClick={() => ui.setPolicy(id)}>{policyNames[id]}</button>
                        </td>
                        <td>{pct(a.onTime / a.observed, 2)}</td>
                        <td>{pct(a.readable, 2)}</td>
                        <td>{fmt(a.unavailable, 3)} s</td>
                        <td>{fmt(a.longest, 3)} s</td>
                        <td>{a.p95Ms === null ? '—' : fmt(a.p95Ms, 2) + ' ms'}</td>
                        <td>{pct(a.chainLoss, 2)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="caption">
              P95
              仅统计按时送达的帧，包含缺少参考的帧。无更新时长按每个不可显示帧的预定显示间隔累积，截止于最后可评估时刻。它近似播放冻结风险，未包含解码器纠错、插帧或自适应关键帧。
            </p>
          </section>
          <section className="card pad-section">
            <CardTitle
              icon={<VideoOff />}
              title="最长的无更新区间"
              sub="按原始入队时刻定位 · 最长 5 段"
              right={<Tag tone="gray">{sel.gaps.length} 段</Tag>}
            />
            {sel.gaps.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {['开始', '结束', '时长', '传输超时', '缺失参考', '定位'].map((v) => (
                        <th key={v}>{v}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sel.gaps
                      .slice()
                      .sort((a, b) => b.duration - a.duration)
                      .slice(0, 5)
                      .map((g) => (
                        <tr key={g.start}>
                          <td>{fmt(g.start, 3)} s</td>
                          <td>{fmt(g.end, 3)} s</td>
                          <td>{fmt(g.duration, 3)} s</td>
                          <td>{g.missed} 帧</td>
                          <td>{g.reference} 帧</td>
                          <td>
                            <button className="link" onClick={() => show(g.start)}>
                              看起点 <ArrowUpRight />
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="caption">可观察的视频帧全部达到当前解码要求。</p>
            )}
            <Notice>
              本实验使用按序发送的整帧队列。时限到达会放弃本帧未发送的部分，已消耗的容量不退回。工作台的“数据超时”使用连续比特队列，两个比例的分母不同。示例没有假设特定厂商的编码和重传机制。
            </Notice>
          </section>
        </>
      )}
    </div>
  )
}
