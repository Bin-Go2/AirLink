import { useState } from 'react'
import { RadioTower } from 'lucide-react'
import { CardTitle, Notice, Seg, Save, download, fmt, pct } from './common'
import { combine } from '../o4/spatial'
import { csv } from '../engine/data'
import { Stat } from './O4Stat'

export function Spatial() {
  const [m, set] = useState(4),
    [x, edit] = useState([20, 15, 80, 25])
  const [snr, inr, c, r] = x
  const one = m === 1
  const calc = (p: number) => combine(m, snr, inr, c / 100, p / 100)
  const y = calc(r),
    a = calc(0),
    b = calc(100)
  const values = Array.from({ length: 101 }, (_, p) => [p, calc(p)] as const)
  return (
    <article className="card o-panel">
      <CardTitle
        icon={<RadioTower />}
        title="单点功率相同，多天线结果也相同吗？"
        sub="单数据流 · 通带内相同增益 · 独立热噪声 · 空间结构假设"
        right={
          <Seg<number>
            value={m}
            onChange={set}
            options={[1, 2, 4].map((n) => [n, n + ' 支路'])}
            small
            title="接收支路"
          />
        }
      />
      <div className="o-dual">
        <div>
          {['单支路 S/N', '单支路 I/N', '相干干扰占总 I', '期望与干扰的空间重叠'].map((name, j) => (
            <label key={name} className="spatial-input">
              <span>{name}</span>
              <b>{j < 2 ? x[j] + ' dB' : pct((one && j === 3 ? 100 : x[j]) / 100, 0)}</b>
              <input
                type="range"
                aria-label={name}
                min={j < 2 ? -10 : 0}
                max={j < 2 ? 40 : 100}
                step="1"
                value={one && j === 3 ? 100 : x[j]}
                disabled={one && j >= 2}
                onChange={(e) => edit(x.map((v, k) => (k === j ? +e.target.value : v)))}
              />
            </label>
          ))}
        </div>
        <div>
          <div className="o-pair">
            <Stat name="单支路 SINR" unit="dB">
              {fmt(y.single, 2)}
            </Stat>
            <Stat name="最大比合并" unit="dB">
              {fmt(y.mrc, 2)}
            </Stat>
          </div>
          <div className="o-pair">
            <Stat name="理想干扰抑制" unit="dB">
              {fmt(y.oracle, 2)}
            </Stat>
            <Stat name="仅噪声时的上限" unit="dB">
              {fmt(y.idealNoise, 2)}
            </Stat>
          </div>
          <p>
            功率和支路数相同，仅让空间响应从平行变到正交，理想合并的 SINR 可从 {fmt(b.oracle, 2)} 变为{' '}
            {fmt(a.oracle, 2)} dB。
            {one ? '单支路无法区分空间方向。' : '空间重叠用两个归一化响应向量的内积模平方表示。'}
          </p>
        </div>
      </div>
      <Notice>
        RC 2 公开规格为
        2T4R。此处只比较单数据流的两种线性合并方法。理想干扰抑制假定完全知道信道和噪声干扰协方差。未确认实际启用支路、信道估计误差或接收算法。结果不额外加到工作台的选择分集中。
      </Notice>
      <div className="o-row spread">
        <p className="caption">
          相干部分只含一个空间方向，与期望信号统计独立。其余干扰按空间白噪声处理。没有相位一致的多通道观测时，把这些参数作为敏感性范围。
        </p>
        <Save
          title="空间重叠对照表"
          onClick={() =>
            download(
              'spatial-sensitivity.csv',
              csv([
                [
                  'branches',
                  'snr_dB',
                  'inr_dB',
                  'coherent_share',
                  'squared_overlap',
                  'single_dB',
                  'mrc_dB',
                  'known_covariance_dB',
                ],
                ...(one ? values.slice(-1) : values).map(([p, d]) => [
                  m,
                  snr,
                  inr,
                  c / 100,
                  p / 100,
                  d.single,
                  d.mrc,
                  d.oracle,
                ]),
              ]),
            )
          }
        />
      </div>
    </article>
  )
}
