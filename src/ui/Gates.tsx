import { useMemo, useState } from 'react'
import { ArrowRight, Calculator, FileSpreadsheet, Radio, RefreshCw } from 'lucide-react'
import { type BandId, bandNames } from '../engine/types'
import { difference, background, gateFile, gateReport, sampleGates, gateTraceCSV } from '../engine/gates'
import { linear, db } from '../engine/math'
import {
  Num,
  Save,
  Seg,
  CardTitle,
  Notice,
  Tag,
  UploadButton,
  download,
  fmt,
  colors,
  type UI,
} from './common'
import { Metrics } from './Channel'
const statuses = {
  ok: 'S 可分辨',
  noise_mismatch: '背景低于噪声模型',
  unresolved: '无法区分目标与背景',
  unstable_background: '两窗背景不一致',
  below_range: '低于回放功率范围',
}
export function PowerGates({ ui }: { ui: UI }) {
  const { s, f } = ui
  const [i, pick] = useState<BandId>(f.band)
  const snapOn = db(linear(f.signal) + linear(f.interference) + linear(f.noise)),
    snapOff = db(linear(f.interference) + linear(f.noise))
  const [on, setOn] = useState(Math.max(-240, Math.min(40, snapOn))),
    [off, setOff] = useState(Math.max(-240, Math.min(40, snapOff)))
  const [u, setU] = useState(0.5)
  const [data, set] = useState<{ text: string; name: string; sample: boolean }>()
  const b = s.bands[i],
    n = background(s, i)
  const single = useMemo(() => {
    try {
      return { point: difference(on, off, n, u) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [on, off, n, u])
  const parsed = useMemo(() => {
    if (!data) return {}
    try {
      return { report: gateFile(data.text, data.name, s, i, u) }
    } catch (e) {
      return { err: (e as Error).message }
    }
  }, [s, data, i, u])
  const p = single.point,
    v = parsed.report,
    tr = v?.trace
  const select = (id: BandId) => {
    pick(id)
    set(undefined)
  }
  const apply = () => {
    if (!tr) return
    const fresh = structuredClone(s)
    fresh.traces[i] = tr
    ui.apply(fresh, tr.points[0].t)
    ui.setPage('desk')
  }
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          title="从两次功率读数恢复链路"
          icon={<Calculator />}
          right={
            <Seg<BandId>
              title="分离频段"
              small
              options={[
                [0, '2.4 GHz'],
                [1, '5.8 GHz'],
              ]}
              value={i}
              onChange={select}
            />
          }
          sub="同一接收机、同一带宽与增益，目标有信号和静默的两个匹配时间窗"
        />
        <div className="trial-tools">
          <Num title="含目标的总功率" value={on} onChange={setOn} min={-240} max={40} step={0.1} unit="dBm" />
          <Num title="静默窗 I + N" value={off} onChange={setOff} min={-240} max={40} step={0.1} unit="dBm" />
          <Num title="单次读数误差上界 ±" value={u} onChange={setU} min={0} max={10} step={0.1} unit="dB" />
          <button
            className="btn"
            disabled={f.band !== i || snapOn > 40 || snapOff > 40}
            onClick={() => {
              setOn(snapOn)
              setOff(snapOff)
            }}
          >
            <RefreshCw />
            从当前快照填入
          </button>
        </div>
        {p ? (
          <>
            <Metrics
              items={[
                ['信号 S 估计', fmt(p.signal, 2), 'dBm', colors.blue],
                ['干扰 I 估计', fmt(p.interference, 2), 'dBm', colors.orange],
                ['固定噪声 N', fmt(n, 2), 'dBm', colors.violet],
                ['SINR 估计', fmt(p.gamma, 2), 'dB'],
                ['最差 SINR', fmt(p.minGamma, 2), 'dB'],
              ]}
            />
            <div className="split markerstrip">
              <Tag tone={p.status === 'ok' ? 'green' : 'orange'}>{statuses[p.status]}</Tag>
              <span className="caption">
                SINR 边界　{fmt(p.minGamma, 2)} 至 {fmt(p.maxGamma, 2)} dB
              </span>
              <span className="caption">
                S 边界　{fmt(p.minSignal, 2)} 至 {fmt(p.maxSignal, 2)} dBm
              </span>
              <span className="caption">
                I 边界　{fmt(p.iMin, 2)} 至 {fmt(p.iMax, 2)} dBm
              </span>
            </div>
            {p.status !== 'ok' && (
              <Notice warn>
                样本不足以支持一致的分离结果。读数差须大于两倍误差上界，且背景中心值不能低于设定的
                N。请核对参考面、底噪与背景稳定性。
              </Notice>
            )}
            {!p.iResolved && (
              <p className="caption">I 的下界为零。现有误差下不能确认存在外部干扰。−∞ dBm 表示 0 mW。</p>
            )}
          </>
        ) : (
          <Notice warn>{single.error}</Notice>
        )}
        <p className="caption">
          初始值由当前快照反算，供检查公式。选择频段后保留手填读数并更新
          N。两次读数均应先在线性功率上平均，再换算为 dBm。边界按每个读数独立取最不利误差，同一个固定
          N，未计背景漂移。
        </p>
      </section>
      <div className="two-col">
        <section className="card stack">
          <CardTitle
            icon={<FileSpreadsheet />}
            title="批量分离"
            right={
              <Save title="下载配对模板" onClick={() => download('synthetic-gates.csv', sampleGates(s, i))} />
            }
          />
          <p className="caption">
            {s.direction === 'down' ? '下行 · 地面接收' : '上行 · 机端接收'}　{b.center} MHz　{b.bw}{' '}
            MHz　读数上界 ±{fmt(u, 2)} dB
          </p>
          <code className="gate-schema">time_s,direction,freq_mhz,bw_mhz,total_on_dbm,total_off_dbm</code>
          <div className="row frame-file">
            <UploadButton
              title="载入配对 CSV"
              id="gates-upload"
              onFile={(text, name) => set({ text, name, sample: false })}
            />
            <button
              className="btn soft"
              onClick={() => set({ text: sampleGates(s, i), name: '合成配对示例', sample: true })}
            >
              试用配对样例
            </button>
          </div>
          {parsed.err && <Notice warn>{parsed.err}</Notice>}
          {v && (
            <>
              <div className="split">
                <span className="filelabel">{data?.name}</span>
                <Save
                  title="分离诊断 CSV"
                  onClick={() => download('gate-diagnostic.csv', gateReport(v, s, i, u))}
                />
              </div>
              <Metrics
                items={[
                  ['样本对', v.points.length],
                  ['S 可用', v.ok],
                  ['I 下界为正', v.interference],
                ]}
              />
              {tr ? (
                <>
                  <p className="caption">
                    可回放区间 {fmt(tr.points[0].t, 3)}–{fmt(tr.points.at(-1)!.t, 3)} s。使用 S
                    的中心估计及静默窗 I+N，区间外保持仿真。建议分开保存原始测量与误差设置。
                  </p>
                  <Save title="导出 S 与 I+N" onClick={() => download('gate-trace.csv', gateTraceCSV(tr))} />
                  <button className="btn primary" onClick={apply}>
                    {s.traces[i] ? '替换' : '应用'} {bandNames[i]} {data?.sample ? '合成' : ''}配对回放{' '}
                    <ArrowRight />
                  </button>
                </>
              ) : (
                <Notice warn>
                  有 {v.points.length - v.ok} 对读数无法可靠分离。首处位于{' '}
                  {fmt(v.points.find((x) => x.status !== 'ok')?.t, 4)} s，原因是
                  {statuses[v.points.find((x) => x.status !== 'ok')!.status]}
                  。请导出诊断核查。为避免把无效区段当作有效测量，暂不生成整段回放。
                </Notice>
              )}
            </>
          )}
        </section>
        <section className="card readbox">
          <CardTitle icon={<Radio />} title="两窗差分何时成立" />
          <p>
            在线性域，若背景不变、接收机未压缩且信号与背景足够不相关，含目标窗的平均功率为 S+I+N，静默窗为
            I+N。两者相减得到 S。再用静默功率减去已知的 N 可估计 I。
          </p>
          <p>
            给定单次上界 u，保守 SINR 下界为 max(0, 10^((P开 − P静 − 2u)/10) − 1)，式中 P 以 dBm
            计，结果为线性比。上界把 −2u 换成 +2u。
          </p>
          <p>
            优先使用屏蔽环境或授权实验台已有的配对读数。若共存业务在两个时间窗内发生改变，或者设备自动切换增益，本方法可能把变化误判为
            S。单个 RSSI、遥控器信号格数或未经校准的 dBFS 均无法识别这三项。
          </p>
          <Notice>
            上界是条件范围，没有概率含义。接收噪声取自收发机设定，噪声温度或 NF 的误差还会影响 I 的分离。
          </Notice>
        </section>
      </div>
    </div>
  )
}
