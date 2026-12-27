import { useEffect, useState } from 'react'
import { AudioLines, ChartNoAxesCombined, FlaskConical, Play } from 'lucide-react'
import {
  type UI,
  Tag,
  Notice,
  Select,
  Num,
  Save,
  Busy,
  fmt,
  pct,
  CardTitle,
  External,
  colors,
  download,
  task,
  nameOf,
} from './common'
import { conditions, waveDefault, type WaveOptions, type WaveResult, SIZE } from '../engine/ofdm'
import type { QAM } from '../engine/diagnostics'
import type { PlayControls } from './Desk'
import { csv } from '../engine/data'
import { Chart } from './charts'
import measured from '../../results/awgn.json'

const labels = { clean: '仅信道与频偏', noise: '再加噪声 N', all: '再加干扰 I' }
const lineColors = { clean: colors.green, noise: colors.violet, all: colors.orange }
export function AWGN() {
  const rows = measured.rows,
    max = Math.max(...rows.map((x) => Math.abs(x.difference_pp)))
  return (
    <section className="card pad-section">
      <CardTitle
        icon={<FlaskConical />}
        title="对照北交大公开的 AWGN 示例"
        sub="各点 240,000 个有效比特 · 128 个数据载波 · 完美信道估计 · 迫零均衡"
        right={<Tag tone="gray">独立复算</Tag>}
      />
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {['调制', 'Eₛ / N₀', '站方 EVM', '理论 EVM', '本平台 EVM', '差值 / 百分点', '无噪声错误数'].map(
                (t) => (
                  <th key={t}>{t}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.qam}>
                <td>{x.qam === 4 ? 'QPSK' : x.qam + 'QAM'}</td>
                <td>{x.es_n0_db} dB</td>
                <td>{fmt(x.published_pct, 2)}%</td>
                <td>{fmt(x.theory_pct, 3)}%</td>
                <td>{fmt(x.airlink_pct, 3)}%</td>
                <td>{fmt(x.difference_pp, 3)}</td>
                <td>{x.noise_free_errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="caption">
        <External url={measured.source}>BJTU AI-CHANNEX 物理层评估 · 第 4 节</External>列出了 Es/N₀ 与
        EVM。平坦白噪声下理论 EVM = 1/√(Es/N₀)，括号内用线性值。使用本平台独立种子 {measured.seed}，最大绝对差{' '}
        {fmt(max, 3)} 个百分点。此项只检验平坦信道下的符号误差尺度，未使用站方代码或授权计算服务。
      </p>
    </section>
  )
}
export function WaveLab({ ui, ctrl }: { ui: UI; ctrl: PlayControls }) {
  const { s, snap, f } = ui
  const [opts, update] = useState<WaveOptions>(waveDefault)
  const [job, set] = useState(0)
  const [result, finish] = useState<WaveResult>()
  const [error, fail] = useState('')
  const [running, working] = useState(false)
  useEffect(() => {
    finish(undefined)
    fail('')
    working(false)
    set(0)
  }, [snap, opts])
  useEffect(() => {
    if (!job) return
    working(true)
    fail('')
    return task<WaveResult>(
      { kind: 'ofdm', s, snap, opts },
      (d) => {
        finish(d)
        working(false)
      },
      (e) => {
        fail(e)
        working(false)
      },
    )
  }, [job])
  const bw = snap.budget.bandwidth,
    step = (bw * 1e6) / SIZE
  const save = () => {
    if (!result) return
    download(
      nameOf(s) + '-ofdm.csv',
      csv([
        [
          'time_s',
          'center_mhz',
          'bw_mhz',
          'qam',
          'cp_samples',
          'fractional_cfo',
          'tone',
          'offset_mhz',
          'gain_db',
          'evm_clean',
          'evm_noise',
          'evm_all',
        ],
        ...result.tones.map((t) => [
          f.t,
          snap.budget.freq,
          bw,
          opts.qam,
          opts.cp,
          opts.cfo,
          t.k,
          t.offsetMHz,
          t.gainDb,
          t.clean,
          t.noise,
          t.all,
        ]),
      ]),
    )
  }
  const value = (q: number) => Math.max(-100, 20 * Math.log10(Math.max(q, 1e-20)))
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          icon={<AudioLines />}
          title="有限循环前缀与载波间干扰"
          sub={
            '固定时刻 ' +
            fmt(f.t, 3) +
            ' s · 128 个数据载波 · ' +
            fmt(step / 1000, 3) +
            ' kHz 间隔 · 加性高斯背景'
          }
        />
        <div className="trial-tools">
          <Select<QAM>
            title="数据调制"
            options={[
              [4, 'QPSK'],
              [16, '16QAM'],
              [64, '64QAM'],
              [256, '256QAM'],
            ]}
            value={opts.qam}
            onChange={(qam) => update({ ...opts, qam })}
          />
          <Select<number>
            title="循环前缀 CP"
            value={opts.cp}
            onChange={(cp) => update({ ...opts, cp })}
            options={[0, 1, 2, 4, 8, 16, 32, 64, 128].map(
              (k) => [k, k + ' 点 · ' + fmt((1000 * k) / bw, 1) + ' ns'] as const,
            )}
          />
          <Num
            title="残余频偏 / 载波间隔"
            value={opts.cfo}
            min={-0.5}
            max={0.5}
            step={0.01}
            onChange={(cfo) => update({ ...opts, cfo })}
          />
          <Select<number>
            title="OFDM 符号数"
            value={opts.blocks}
            onChange={(blocks) => update({ ...opts, blocks })}
            options={[32, 64, 128, 256, 512, 1024].map((k) => [k, k.toString()] as const)}
          />
          {running ? (
            <Busy label="正在计算符号" />
          ) : (
            <button
              className="btn primary"
              onClick={() => {
                ctrl.pause()
                set((x) => x + 1)
              }}
            >
              <Play />
              运行波形检验
            </button>
          )}
        </div>
        <p className="caption">
          残余频偏 {fmt(opts.cfo * step, 1)}{' '}
          Hz，逐符号理想跟踪中心相位。复抽头按首径对齐，保留小数样点时延和前序符号。采用矩形脉冲、完美定时、已知信道和逐载波
          ZF。每次运行固定信道，时隙内 I、N 以各子带平均功率建模。
        </p>
        {error && <Notice warn>{error}</Notice>}
        {!result && !error && !running && (
          <Notice>
            调整循环前缀或频偏，再运行检验。先看“仅信道与频偏”的
            EVM，判断保护间隔是否足够，再看加噪和加干扰后的变化。
          </Notice>
        )}
      </section>
      {result && (
        <section className="card pad-section">
          <CardTitle
            icon={<ChartNoAxesCombined />}
            title="同一串数据的三次接收"
            right={<Save title="逐载波 CSV" onClick={save} />}
            sub={
              result.bits.toLocaleString('en-US') +
              ' 比特 · 固定信道 ' +
              fmt(result.timeMs, 3) +
              ' ms · 未编码毛速率 ' +
              fmt(result.rawMbps, 2) +
              ' Mbps'
            }
          />
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['接收条件', '均方根 EVM', '错误比特数', '未编码 BER'].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {conditions.map((key) => (
                  <tr key={key}>
                    <td>
                      <span className="policy-name">
                        <i className="dot" style={{ background: lineColors[key] }} />
                        {labels[key]}
                      </span>
                    </td>
                    <td>{result[key].evm < 1e-8 ? '＜0.000001%' : pct(result[key].evm, 3)}</td>
                    <td>{result[key].errors.toLocaleString('en-US')}</td>
                    <td>{result[key].ber === 0 ? '本次未观察到错误' : result[key].ber.toExponential(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="split markerstrip">
            <b>逐载波 EVM · dB</b>
            <small>横轴为相对中心频率，显示下限 −100 dB</small>
          </div>
          <Chart
            x={result.tones.map((t) => t.offsetMHz)}
            xUnit="MHz"
            yUnit="dB"
            height={216}
            lines={conditions.map((key) => ({
              name: labels[key],
              color: lineColors[key],
              v: result.tones.map((t) => value(t[key])),
            }))}
          />
          <Notice warn={result.history > 0}>
            时延跨度 {fmt(result.spanNs, 2)} ns，CP {fmt(result.cpNs, 2)} ns。
            {result.history
              ? '当前 FFT 窗口包含前面 ' + result.history + ' 个符号范围内的分量。'
              : '循环前缀覆盖了当前抽头时延跨度。'}{' '}
            每个载波的增益按整带接收功率归一化。若输入只有整带功率且无抽头，将使用平坦频率响应。
          </Notice>
          <p className="caption">
            本试验独立于航程的块错误率曲线。短时冻结假设不包含符号内信道变化、编码、飞行器专有波形或突发业务的逐样点时序。理想同步下的结果不能直接作为商用图传吞吐。
          </p>
        </section>
      )}
      <AWGN />
    </div>
  )
}
