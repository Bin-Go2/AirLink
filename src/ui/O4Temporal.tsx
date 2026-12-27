import { useMemo, useState } from 'react'
import { Activity, ArrowRight, ChartNoAxesCombined, Clock3, FileText } from 'lucide-react'
import { CardTitle, Notice, Seg, External, Tag, Save, type UI, download, fmt, pct, useSize } from './common'
import { csv } from '../engine/data'
import { duration } from '../engine/types'
import {
  matchedBlocks,
  bootstrapRuns,
  stress,
  pressureScenario,
  longExample,
  windowActivity,
} from '../o4/background'
import iq from '../o4_iq.json'
import shape from '../o4_shape.json'
import longData from '../o4_long.json'
import blockData from '../o4_blocks.json'
import { ProbeProxy } from './O4Proxy'
import { Stat } from './O4Stat'

function Wave({ power, smoothed, step }: { power: number[]; smoothed: number[]; step: number }) {
  const [owner, box] = useSize<HTMLDivElement>()
  const [at, setAt] = useState(0)
  const sample = Math.min(at, power.length - 1)
  const span = power.length / 10
  const width = Math.max(236, Math.min(1050, box.w - 30))
  const left = 34,
    right = width - 22
  const x = (j: number) => left + ((right - left) * j) / power.length
  const peak = Math.max(12, Math.ceil(Math.max(...power) / 10) * 10)
  const low = Math.min(0, Math.floor(Math.min(...power) / 10) * 10)
  const y = (z: number) => 174 - (150 * (z - low)) / (peak - low)
  const curves = useMemo(() => {
    function path(values: number[], jump: number) {
      let out = 'M' + left + ' ' + y(values[0]).toFixed(2)
      for (let i = 0; i < values.length; i += jump)
        out += 'V' + y(values[i]).toFixed(2) + 'H' + x(i + jump).toFixed(2)
      return out
    }
    return [path(power, 1), path(smoothed, step)]
  }, [width, power, smoothed, step])
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const svg = e.currentTarget
    const m = svg.getScreenCTM()
    if (!m) return
    const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    const u = Math.floor(((local.x - left) * power.length) / (right - left))
    setAt(Math.max(0, Math.min(power.length - 1, u)))
  }
  const bad = power[sample] >= 6 !== smoothed[sample] >= 6
  const middle = Array.from({ length: width < 415 ? 3 : 6 }, (_, j) => (width < 415 ? j / 2 : j / 5))
  return (
    <div ref={owner} className="iq-chart">
      <svg
        viewBox={'0 0 ' + width + ' 210'}
        role="img"
        aria-label={span + ' 毫秒高时间分辨率能量和降采样均值的比较'}
        onPointerMove={move}
        onPointerDown={move}
        className="iq-scrub"
      >
        <text x={left} y="13">
          相对功率 dB
        </text>
        {[low, (peak + low) / 2, peak].map((t) => (
          <g key={t}>
            <path d={'M' + left + ' ' + y(t) + 'H' + right} stroke="#d7e1ed" />
            <text x={left - 7} y={y(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {middle.map((t) => (
          <g key={t}>
            <path d={'M' + x(power.length * t) + ' 24V174'} stroke="#e6ecf5" />
            <text x={x(power.length * t)} y="197" textAnchor="middle">
              {t === 1 ? span + ' ms' : Math.round(span * t)}
            </text>
          </g>
        ))}
        <path d={curves[0]} stroke="#2764cc" strokeOpacity=".68" fill="none" strokeWidth="1.1" />
        <path d={curves[1]} stroke="#c86009" fill="none" strokeWidth="1.9" />
        <path
          d={'M' + left + ' ' + y(6) + 'H' + right}
          stroke="#008b79"
          strokeWidth="1.45"
          strokeDasharray="5,4"
        />
        <path d={'M' + x(sample + 0.5) + ' 21V174'} stroke="#293e67" strokeWidth="1.1" />
        {[power, smoothed].map((v, i) => (
          <circle
            key={i}
            cx={x(sample + 0.5)}
            cy={y(v[sample])}
            r={i ? 3 : 4.2}
            fill={i ? '#c86009' : '#2764cc'}
            stroke="#fff"
            strokeWidth="1"
          />
        ))}
      </svg>
      <div className="iq-cursor">
        <span>
          <b>{fmt(sample / 10, 1)} ms</b>　原格 {fmt(power[sample], 1)} dB　均值 {fmt(smoothed[sample], 1)} dB
        </span>
        <Tag tone={bad ? 'orange' : 'blue'}>
          {bad ? '平均后判定改变' : power[sample] >= 6 ? '均为高能量' : '均为低能量'}
        </Tag>
      </div>
      <input
        type="range"
        min={0}
        max={power.length - 1}
        step={1}
        value={sample}
        onChange={(e) => setAt(+e.target.value)}
        aria-label="波形光标（0.1 ms 格）"
        aria-valuetext={fmt(sample / 10, 1) + ' ms'}
      />
    </div>
  )
}

function Bounds({ v }: { v: (typeof iq.files)[number] }) {
  const [lag, change] = useState(1)
  const r = v.forecast.find((a) => a.horizon_ms === lag)!
  const best = r.age_minus_direct_lo
  return (
    <article className="card o-panel">
      <CardTitle
        icon={<ChartNoAxesCombined />}
        title="仅用过去，预测未来一个能量格"
        sub="同一测点时间留出 · Brier 误差越小越好"
      />
      <div className="o-row spread">
        <b>预测提前量</b>
        <Seg<number>
          value={lag}
          onChange={change}
          small
          options={[0.1, 1, 5, 20].map((x) => [x, x + ' ms'])}
          title="预测提前量"
        />
      </div>
      <div className="o-pair">
        <Stat name="训练占用率常数">{fmt(r.prior, 4)}</Stat>
        <Stat name="沿用当前状态">{fmt(r.persist, 4)}</Stat>
      </div>
      <div className="o-pair">
        <Stat name="两状态马尔可夫">{fmt(r.markov, 4)}</Stat>
        <Stat name="再考虑持续时长">{fmt(r.age, 4)}</Stat>
      </div>
      <p>
        两状态模型用相邻采样格的转移率。若直接从训练集统计当前高低状态与 {lag} ms 后的关系，Brier 为{' '}
        <b>{fmt(r.direct, 4)}</b>
        。加入持续时间后，根据连续高或低能量已经持续多久，估计未来单格越过门限的概率。
        {r.n.toLocaleString('zh-CN')} 个目标格来自 {v.valid_test} 个留出片段。
      </p>
      {best != null && r.age_minus_direct_hi != null && (
        <Notice>
          时长模型减同提前量直接统计模型的 Brier 差值为 {fmt(r.age_minus_direct, 5)}
          ，按连续五个记录序号成组重抽样，95% 区间 {fmt(best, 5)} 至 {fmt(r.age_minus_direct_hi, 5)}。
          {best > 0
            ? '这项比较中，加入持续时长反而变差。'
            : r.age_minus_direct_hi < 0
              ? '该测点内加入持续时长有改善。'
              : '区间覆盖零，改善不确定。'}
        </Notice>
      )}
      <details>
        <summary>换一个位置或频段的历史统计会怎样？</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>训练来源</th>
                <th>1 ms Brier</th>
                <th>相对本地变化</th>
              </tr>
            </thead>
            <tbody>
              {v.transfer.map((z) => (
                <tr key={z.source}>
                  <td>
                    {z.source
                      .replace('2_4ghz', '2.4 GHz')
                      .replace('5ghz', '5.8 GHz')
                      .replace('_indoor', ' 室内')
                      .replace('_outdoor', ' 室外')}
                  </td>
                  <td>{fmt(z.brier, 4)}</td>
                  <td>{fmt(z.minus_local, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          用不同来源的持续时长规律预测同一组目标，能量基线仍用各测点自己的早期记录。负值表示比本地拟合的误差更小。
        </p>
      </details>
      <p className="caption">
        各时刻相互关联。留出观测来自同一场地和采集任务，不代表对新现场、图传故障或提前 1 s 预警的验证。
      </p>
    </article>
  )
}
function SpectralShape({ v }: { v: (typeof iq.files)[number] }) {
  const [metric, change] = useState<'mae' | 'p95'>('mae')
  const rows = shape.filter((z) => z.file === v.file)
  const focus = rows.find((r) => r.bw_mhz === 20 && r.offset_mhz === 0)!
  return (
    <article className="card o-panel">
      <CardTitle
        icon={<ChartNoAxesCombined />}
        title="只有 30 MHz 总功率时，能还原多少带内能量？"
        sub={
          v.center +
          ' MHz · ' +
          (v.site === 'outdoor' ? '室外' : '室内') +
          ' · 每个通带 ' +
          focus.n.toLocaleString('zh-CN') +
          ' 格 · 误差单位 dB'
        }
        right={
          <Seg<'mae' | 'p95'>
            title="通带误差"
            value={metric}
            onChange={change}
            small
            options={[
              ['mae', '平均绝对误差'],
              ['p95', '95 分位'],
            ]}
          />
        }
      />
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>中心 MHz</th>
              <th>带宽 MHz</th>
              <th>均匀分配</th>
              <th>固定比例</th>
              <th>按高低能量</th>
              <th>借另一测点的比例</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.bw_mhz + '/' + r.offset_mhz}>
                <td>{r.center_mhz}</td>
                <td>{r.bw_mhz}</td>
                <td>{fmt(r[('flat_' + metric) as 'flat_mae' | 'flat_p95'], 3)}</td>
                <td>{fmt(r[('constant_' + metric) as 'constant_mae' | 'constant_p95'], 3)}</td>
                <td>{fmt(r[('conditional_' + metric) as 'conditional_mae' | 'conditional_p95'], 3)}</td>
                <td>{fmt(r[('transfer_' + metric) as 'transfer_mae' | 'transfer_p95'], 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="o-dual">
        <p>
          先从每个 0.1 ms 格的实测 30 MHz
          频谱直接积分，得到通带参考。再只给定同格的宽带总功率，比较按带宽均分、固定中位比例与分状态中位比例。比例参数都从较早片段拟合。
        </p>
        <p>
          30 MHz 总功率超过本地训练第 10 百分位 6 dB 划为高能量。中央 20 MHz 的低、高状态修正分别为{' '}
          {fmt(focus.low_dB, 2)} / {fmt(focus.high_dB, 2)} dB。换用另一探头的修正量时保留本地门限。
        </p>
      </div>
      {focus.ci_low != null && focus.ci_high != null && (
        <Notice>
          中央 20 MHz 按状态分配相对均分的平均绝对误差差值 {fmt(focus.conditional_mae - focus.flat_mae, 3)}{' '}
          dB，分组重抽样的 95% 区间为 {fmt(focus.ci_low, 3)} 至 {fmt(focus.ci_high, 3)}{' '}
          dB。此项只考察同一时刻的频率分配。
        </Notice>
      )}
      <div className="o-row spread">
        <p className="caption">
          这些理想通带用于检查积分假设，未测得 RC 2 的滤波器响应。范围仅限于所测 30 MHz。
        </p>
        <Save
          title="通带检验 JSON"
          onClick={() => download('NIST-shape.json', JSON.stringify(shape, null, 2))}
        />
      </div>
    </article>
  )
}

export function Temporal({ ui }: { ui: UI }) {
  const [mode, set] = useState(1),
    [trial, choose] = useState(0),
    [step, windowSize] = useState(10)
  const [snr, setS] = useState(20),
    [inr, setI] = useState(12),
    [lim, setL] = useState(5)
  const [error, warn] = useState('')
  const v = iq.files[mode]
  const [clipMs, setLength] = useState(100)
  const examples = useMemo(
    () => (clipMs === 100 ? v.examples : longData[mode].series.map((x) => longExample(x, v.train_q10_dBr))),
    [v, mode, clipMs],
  )
  const e = examples[trial] ?? examples[0]
  const r = v.resolution.find((row) => row.step_ms === step / 10)!
  const y = useMemo(() => stress(e, step, snr, inr, lim), [e, step, snr, inr, lim])
  const view = mode > 1 ? 1 : 0
  const trainingDuration = Math.min(duration(ui.s), 15)
  const run = () => pressureScenario(v, e, step, snr, inr, lim)
  function change(m: number) {
    set(m)
    choose(0)
    warn('')
  }
  function save() {
    try {
      const intervals = bootstrapRuns(v, trainingDuration, ui.s.seed)
      download('NIST-' + v.file + '-resampled.csv', csv([['start_s', 'end_s'], ...intervals]))
      warn('')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  function apply() {
    try {
      ui.apply(run())
      ui.setPage('desk')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <>
      <article className="card o-panel">
        <CardTitle
          title="突发能量的时间分辨率"
          icon={<Activity />}
          sub="NIST · 2022 年发布 · 20 MHz 带内相对功率 · 0.1 ms 参考"
          right={<Tag tone="orange">Wi-Fi 环境 / 无 DJI 标签</Tag>}
        />
        <div className="o-row spread">
          <div className="o-row">
            <Seg<number>
              value={view}
              onChange={(i) => change(i * 2 + (mode % 2))}
              options={[
                [0, '2437 MHz'],
                [1, '5825 MHz'],
              ]}
              title="采集频率"
            />
            <Seg<number>
              value={mode % 2}
              onChange={(i) => change(view * 2 + i)}
              options={[
                [0, '室内'],
                [1, '室外'],
              ]}
              title="探头位置"
            />
          </div>
          <Seg<number>
            value={step}
            onChange={windowSize}
            options={[2, 5, 10, 50, 200].map((x) => [x, x / 10 + ' ms'])}
            title="对照积分窗"
            small
          />
        </div>
        {!iq.complete && (
          <Notice warn>
            原计划每个位置使用 180 段，后 60 段检验。本批仅获取前 {iq.total} 段，按最早 {iq.train} 段与随后{' '}
            {iq.total - iq.train} 段作探索性比较。下面按实际有效段数计算。
          </Notice>
        )}
        <div className="o-grid4">
          <Stat name="留出高能量时间">{pct(v.test_fraction, 1)}</Stat>
          <Stat name={fmt(step / 10, 1) + ' ms 汇总后'}>{pct(r.busy, 1)}</Stat>
          <Stat name="两种分辨率判定不同">{pct(r.disagreement, 1)}</Stat>
          <Stat name="功率重建 MAE" unit="dB">
            {fmt(r.mae_dB, 2)}
          </Stat>
        </div>
        <p>
          对每段取 100 ms，前 {iq.train} 段中 {v.valid_fit} 段有效，用于拟合，后续 {v.valid_test}{' '}
          段有效，用于检验。共剔除 {v.excluded} 段。以训练功率第 10 百分位加 6 dB
          划分能量状态。下采样在线性功率上平均，再铺回 0.1 ms 参考网格。基线包含环境和仪器底噪。
        </p>
        <div className="o-row spread">
          <div className="o-row iq-key">
            <Seg<number>
              title="片段时长"
              value={clipMs}
              onChange={(t) => {
                setLength(t)
                choose(0)
                warn('')
              }}
              options={[
                [100, '100 ms 样例'],
                [900, '900 ms 连续观测'],
              ]}
              small
            />
            <span>0.1 ms</span>
            <span>{step / 10} ms</span>
            <span>判据 +6 dB</span>
          </div>
          <select aria-label="留出片段" value={examples.indexOf(e)} onChange={(z) => choose(+z.target.value)}>
            {examples.map((x, j) => (
              <option key={x.index} value={j}>
                #{x.index}　{x.key} +{x.offsetMs} ms
              </option>
            ))}
          </select>
        </div>
        <Wave power={y.level} smoothed={y.binned} step={step} />
        <p className="caption">
          图中只显示所选 {clipMs} ms。顶部指标固定使用该位置的 100 ms 主留出集。源记录每分钟采集 1
          s，跨频段在不同时间进行，不能据此还原同时切频。0.1 ms 仍会掩盖更短的变化。
        </p>
        <div className="o-row">
          <External url={iq.doi}>NIST 原始 I/Q</External>
          <External url={iq.note}>TN 2237</External>
          <Save
            title="片段相对功率"
            onClick={() =>
              download(
                'NIST-' + v.file + '-' + e.index + '.csv',
                csv([
                  ['elapsed_ms', 'level_rel_training_q10_db', 'smoothed_db', 'window_ms'],
                  ...y.level.map((z, j) => [j / 10, z, y.binned[j], step / 10]),
                ]),
              )
            }
          />
          <Save title="时间检验 JSON" onClick={() => download('NIST-RF.json', JSON.stringify(iq, null, 2))} />
          {clipMs === 900 && (
            <Save
              title="连续检验 JSON"
              onClick={() =>
                download(
                  'NIST-long.json',
                  JSON.stringify(
                    longData.map((x) => ({ file: x.file, stats: x.stats })),
                    null,
                    2,
                  ),
                )
              }
            />
          )}
        </div>
        {clipMs === 900 && <LongCheck slot={mode} levels={y.level} keyName={e.key} />}
        {clipMs === 100 && (
          <p className="caption">
            切换到“900 ms 连续观测”，可以按 30 或 60 fps 的帧长检查高能量持续比例，并核对 100 ms
            块拼接的局限。
          </p>
        )}
      </article>
      <div className="o-layout">
        <article className="card o-panel">
          <CardTitle
            icon={<Clock3 />}
            title="条件实验 · 同样能量，不同时间结构"
            sub="只取所选功率片段的相对变化。以下三项均为实验假设。"
          />
          <div className="iq-sliders">
            {[
              [snr, setS, '无干扰 SNR', 0, 40],
              [inr, setI, '平均 I/N', -10, 40],
              [lim, setL, '低 SINR 判据', -10, 25],
            ].map(([now, fn, title, min, max], j) => (
              <label key={j}>
                {String(title)}　{Number(now)} dB
                <input
                  aria-label={String(title)}
                  type="range"
                  min={Number(min)}
                  max={Number(max)}
                  value={Number(now)}
                  onChange={(e) => (fn as (x: number) => void)(+e.target.value)}
                />
              </label>
            ))}
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>积分窗</th>
                  <th>总能量 SINR</th>
                  <th>等效 SINR</th>
                  <th>低于判据</th>
                </tr>
              </thead>
              <tbody>
                {[y.raw, y.smooth].map((s, j) => (
                  <tr key={j}>
                    <td>{j ? step / 10 : 0.1} ms</td>
                    <td>{fmt(s.wide, 2)} dB</td>
                    <td>{fmt(s.effective, 2)} dB</td>
                    <td>{pct(s.low, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            从线性功率扣除训练基线，负差截到零，再按本段假定的平均 I/N 归一化。等效 SINR 来自平均
            log₂(1+SINR)。这是时间分辨率实验，不能反推 RC 2 的绝对功率或断链门限。
          </p>
          <div className="o-row">
            <button className="btn primary" disabled={ui.busy} onClick={apply}>
              打开 {clipMs} ms 条件场景 <ArrowRight />
            </button>
            <Save
              title="下载条件场景"
              onClick={() => download('NIST-' + v.file + '-conditional.json', JSON.stringify(run(), null, 2))}
            />
          </div>
          <p className="caption">
            将替换当前场景并锁定所选频段。只解读本段 RF 指标，另一频段为自由空间占位。没有设备解码与播放真值。
          </p>
        </article>
        <Bounds v={v} />
      </div>
      <SpectralShape v={v} />
      <ProbeProxy slot={mode} />
      <article className="card o-panel">
        <CardTitle
          title="高能量的定义会改变结论吗？"
          sub="各行都在相同的留出片段上重新计算，使用同一训练基线。"
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>门限增量</th>
                <th>训练高能量</th>
                <th>留出高能量</th>
                <th>1 ms 判定分歧</th>
                <th>20 ms 判定分歧</th>
                <th>1 ms 时长模型 Brier</th>
              </tr>
            </thead>
            <tbody>
              {v.sensitivity.map((x) => (
                <tr key={x.margin_dB}>
                  <td>+{x.margin_dB} dB</td>
                  <td>{pct(x.train_fraction, 1)}</td>
                  <td>{pct(x.test_fraction, 1)}</td>
                  <td>{pct(x.err_1ms, 1)}</td>
                  <td>{pct(x.err_20ms, 1)}</td>
                  <td>{fmt(x.age_1ms, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">
          更换门限会改变标签的发生率。不同发生率下的 Brier 分数不适合直接用来选择所谓最佳门限。6 dB
          只是这次比较的固定定义。
        </p>
      </article>
      <article className="card o-panel">
        <CardTitle
          icon={<FileText />}
          title="把突发统计带到更长的仿真里"
          sub="以每个时间窗内的高能量占比为变量，比较预测分布和留出分布的距离。"
        />
        <div className="o-dual">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>时间窗</th>
                  <th>常数</th>
                  <th>马尔可夫</th>
                  <th>经验分布</th>
                </tr>
              </thead>
              <tbody>
                {v.fraction.map((x) => (
                  <tr key={x.step_ms}>
                    <td>{x.step_ms} ms</td>
                    <td>{pct(x.constant, 1)}</td>
                    <td>{pct(x.markov, 1)}</td>
                    <td>{pct(x.block, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            表中为一阶 Wasserstein 距离，用占比的百分点表示，越小越接近。经验分布只用训练片段。可按场景种子{' '}
            {ui.s.seed} 重抽 100 ms 时间块，导入共存设备的占用区间，保留设备本身的假设功率。
          </p>
        </div>
        <div className="o-row">
          <Save title={'导出 ' + fmt(trainingDuration, 2) + ' s 合成时段'} onClick={save} />
          <span className="caption">
            时长取航程与 15 s 的较短者，此后不再有该源的活动。段间拼接、发射源身份和功率均无实测依据。
          </span>
        </div>
        {error && <Notice warn>{error}</Notice>}
      </article>
      <BlockCheck key={mode} slot={mode} seconds={trainingDuration} seed={ui.s.seed} />
    </>
  )
}

function LongCheck({ slot, levels, keyName }: { slot: number; levels: number[]; keyName: string }) {
  const [chart, box] = useSize<HTMLDivElement>()
  const [window, setWindow] = useState(0)
  const item = longData[slot]
  const r = item.stats[window]
  const frames = windowActivity(levels, Math.round(r.step_ms * 30))
  const end = frames.at(-1)!.end
  const y = (u: number) => 145 - u * 115
  const W = Math.max(236, Math.min(1050, box.w - 30))
  const edge = W - 22
  const x = (t: number) => 46 + ((edge - 46) * t) / 900
  return (
    <div className="o-long">
      <div className="o-row spread">
        <b>一帧或 250 ms 里，有多少时间处于高能量？</b>
        <Seg<number>
          title="完整窗口长度"
          value={window}
          onChange={setWindow}
          options={item.stats.map((t, i) => [i, t.window])}
          small
        />
      </div>
      <div ref={chart} className="iq-chart">
        <svg viewBox={'0 0 ' + W + ' 178'} role="img" aria-label="连续 900 毫秒各完整时窗的高能量比例">
          <text x={46} y={15}>
            高能量占比
          </text>
          {end < 900 && <rect x={x(end)} y={30} width={edge - x(end)} height={115} fill="#edf0f3" />}
          {[0, 0.5, 1].map((v) => (
            <g key={v}>
              <path d={'M46 ' + y(v) + 'H' + edge} stroke="#d6e2ee" />
              <text x={40} y={y(v) + 4} textAnchor="end">
                {pct(v, 0)}
              </text>
            </g>
          ))}
          {frames.map((f, i) => (
            <rect
              key={i}
              x={x(f.start) + 0.6}
              y={y(f.high)}
              width={Math.max(1, x(f.end) - x(f.start) - 1.2)}
              height={f.high * 115}
              fill="#0d8278"
              rx="1"
            >
              <title>
                {fmt(f.start, 2)} – {fmt(f.end, 2)} ms　{pct(f.high, 2)}
              </title>
            </rect>
          ))}
          {(W < 415 ? [0, 300, 600, 900] : [0, 150, 300, 450, 600, 750, 900]).map((v) => (
            <text key={v} x={x(v)} y="166" textAnchor="middle">
              {v === 900 ? '900 ms' : v}
            </text>
          ))}
        </svg>
      </div>
      <div className="o-row spread">
        <span className="caption">
          当前段 {frames.length} 个完整时间窗。{end < 900 ? '灰色余段不足一窗，已排除。' : ''}
          没有同步图传，比例不表示丢帧。
        </span>
        <Save
          title="分窗占比 CSV"
          onClick={() =>
            download(
              'NIST-' + item.file + '-' + keyName + '-windows.csv',
              csv([['start_ms', 'end_ms', 'high_fraction'], ...frames.map((f) => [f.start, f.end, f.high])]),
            )
          }
        />
      </div>
      <h3>用连续观测检验短片段拼接</h3>
      <p>
        下面汇总此位置另外保留的 {item.series.length} 个 900 ms 片段。比较实际的高能量占比分布和三种模型。一阶
        Wasserstein 距离以占比的百分点表示，越小越接近。
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>时间窗</th>
              <th>窗数</th>
              <th>观测 P95</th>
              <th>常数距离</th>
              <th>两状态距离</th>
              <th>100 ms 拼接距离</th>
            </tr>
          </thead>
          <tbody>
            {item.stats.map((s, j) => (
              <tr key={s.window} className={j === window ? 'current' : ''}>
                <td>{s.window}</td>
                <td>{s.n}</td>
                <td>{pct(s.observed_p95, 1)}</td>
                <td>{fmt(s.constant * 100, 2)}</td>
                <td>{fmt(s.markov * 100, 2)}</td>
                <td>{fmt(s.block * 100, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Notice>
        {r.window} 下，独立拼接减去两状态模型的距离为 {fmt(100 * r.delta, 2)}{' '}
        个百分点。每次去掉一条完整观测后，差值范围为 {fmt(100 * r.omit_min, 2)} 至 {fmt(100 * r.omit_max, 2)}
        。这是小样本敏感性检查。相邻时间窗相关，不能按窗数计算置信度。
      </Notice>
      <p className="caption">
        两状态模型按一步转移递推，拼接使用训练期 100 ms 块的经验分布，按实际窗边界卷积。按 1/30 ms 网格分摊
        0.1 ms 格的时长，未增添采样。统计对应所选频段与位置，和上方的积分窗无关。
      </p>
    </div>
  )
}

function BlockCheck({ slot, seconds, seed }: { slot: number; seconds: number; seed: number }) {
  const v = blockData.files[slot]
  const source = iq.files[slot]
  const [idx, setIdx] = useState(3)
  const [error, warn] = useState('')
  const r = v.stats[idx]
  function save(length: 100 | 500) {
    try {
      const draws = bootstrapRuns(matchedBlocks(v, length), seconds, seed)
      download(
        'NIST-' + v.file + '-matched-' + length + 'ms-seed' + seed + '.csv',
        csv([['start_s', 'end_s'], ...draws]),
      )
      warn('')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  const pp = (x: number) => fmt(x * 100, 2)
  return (
    <article className="card o-panel">
      <CardTitle
        title="同样的记录，拼接多长才合适？"
        icon={<Clock3 />}
        sub={
          source.center +
          ' MHz · ' +
          (source.site === 'outdoor' ? '室外' : '室内') +
          ' · 追加的 500 ms 记录，训练 ' +
          r.train +
          ' 条，留出 ' +
          r.test +
          ' 条'
        }
      />
      <p>
        将每条训练记录拆成五段独立抽取，或整条抽取。两者用到的功率样本完全相同。只比较各窗内高能量占比的分布。各列为一阶
        Wasserstein 距离，单位为百分点，越小越接近观测。
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>观测窗</th>
              <th>窗数</th>
              <th>常数</th>
              <th>两状态</th>
              <th>拆成 100 ms</th>
              <th>保留 500 ms</th>
              <th>长减短</th>
            </tr>
          </thead>
          <tbody>
            {v.stats.map((s, i) => (
              <tr key={s.window} className={idx === i ? 'current' : ''}>
                <td>{s.window}</td>
                <td>{s.windows}</td>
                <td>{pp(s.constant)}</td>
                <td>{pp(s.markov)}</td>
                <td>{pp(s.short)}</td>
                <td>{pp(s.long)}</td>
                <td>{pp(s.delta)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="o-row spread">
        <b>选择时间尺度</b>
        <Seg<number>
          options={v.stats.map((s, i) => [i, s.window])}
          title="等样本检验时间窗"
          value={idx}
          onChange={setIdx}
          small
        />
      </div>
      <Notice>
        {r.window} 下，保留整段使距离
        {Math.abs(r.delta) < 0.00005
          ? '不变'
          : (r.delta < 0 ? '减少 ' : '增加 ') + pp(Math.abs(r.delta)) + ' 个百分点'}
        。留出记录每次去掉一条，长减短为 {pp(r.omit_min)} 至 {pp(r.omit_max)} 个百分点。
        {idx === 3
          ? '事先选定的 250 ms 窗，四个测点等权差值为 ' + pp(blockData.mean_delta) + ' 个百分点。'
          : '100 ms 和两种帧长均能整分 100 ms，拆段与整段的边际分布相同。'}
      </Notice>
      <h3>能否用本窗的占比预测下一窗？</h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>前后配对数</th>
              <th>训练期均值</th>
              <th>直接沿用本窗</th>
              <th>线性回归</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{r.pairs}</td>
              <td>{pp(r.rmse_prior)}</td>
              <td>{pp(r.rmse_persist)}</td>
              <td>{pp(r.rmse_linear)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="caption">
        表中误差为预测与实测占比的均方根误差，单位为百分点。线性回归只用训练期拟合，输入仅为本窗占比。相邻配对相关，250
        ms 时每条记录只有一次预测。这里没有 DJI 屏幕或解码数据。
      </p>
      <div className="o-row">
        <Save title="导出 100 ms 拆段时段" onClick={() => save(100)} />
        <Save title="导出 500 ms 整段时段" onClick={() => save(500)} />
      </div>
      <p className="caption">
        仅从本次的 {r.train} 条训练记录生成 {fmt(seconds, 2)} s 合成时段。种子 {seed}
        。功率与收发时序仍由场景假设。这里的样本与上方 900 ms 检验取自同一次测量的不同区间。
      </p>
      {error && <Notice warn>{error}</Notice>}
    </article>
  )
}
