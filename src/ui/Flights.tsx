import { Plane, Radio } from 'lucide-react'
import reference from '../../results/flight-reference.json'
import { Chart } from './charts'
import { csv } from '../engine/data'
import { CardTitle, Tag, colors, fmt, signed, pct, External, Save, download } from './common'
const { ucsb: u, nasa: z } = reference
const sites = { seawater: '海面', freshwater: '淡水', suburban: '郊区', near_urban: '近城区', hilly: '丘陵' }
export function FlightReference() {
  const save = () =>
    download(
      'UCSB-GLM-reference.csv',
      csv([
        [
          'height_m',
          'rssi_glm_dbm',
          'relative_to_46m_db',
          'friis_relative_113m_db',
          'prr_zinb_fraction',
          'source',
        ],
        ...u.points.map((p) => [
          p.height_m,
          p.rssi_glm_dbm,
          p.relative_db,
          p.friis_relative_db,
          p.prr_zinb,
          u.source,
        ]),
      ]),
    )
  return (
    <>
      <section className="card pad-section">
        <CardTitle
          title="2.4 GHz 实飞论文与斜距模型"
          icon={<Plane />}
          right={<Save title="相对曲线 CSV" onClick={save} />}
          sub="UCSB · 802.15.4 地面发射至机载接收 · 以高度 46 m 归零，横轴为高度"
        />
        <Chart
          lines={[
            { name: '论文 GLM 预测的 RSSI 变化', v: u.points.map((p) => p.relative_db), color: colors.blue },
            {
              name: '自由空间几何变化',
              v: u.points.map((p) => p.friis_relative_db),
              color: colors.orange,
              dash: true,
            },
          ]}
          x={u.points.map((p) => p.height_m)}
          xUnit="m"
          yUnit="dB"
          height={218}
          digits={2}
        />
        <p className="caption">
          <External url={u.source}>Nekrasov 等，Sensors 2019，表 1</External>（CC BY 4.0）。DJI Matrice 100
          搭载独立 XBee3 接收机。论文水平接收、地面架高 0.5 m、道路场地的基线距离组为 101–125
          m。上图采用论文取整高度及距离组中点，按 −20 log₁₀(d/d₄₆) 计算第二条相对曲线。折线只连接离散高度。
        </p>
        <p className="caption">
          除基线外 12 个高度等权，两条曲线均方根差为 {fmt(u.range_checks[1].rms_curve_difference_db, 3)}{' '}
          dB。改用距离组两端得到 {fmt(u.range_checks[0].rms_curve_difference_db, 3)} 和{' '}
          {fmt(u.range_checks[2].rms_curve_difference_db, 3)}{' '}
          dB。比较对象是论文模型估计，没有取得原始日志，不能作为本平台的实飞误差。
        </p>
        <p className="caption">
          同一基线由水平改为垂直接收后，表中 RSSI 估计改变 {signed(u.vertical_minus_horizontal_db, 2)}{' '}
          dB，另一模型估计的成功接收比例从 {pct(u.horizontal_prr, 1)} 变为 {pct(u.vertical_prr, 1)}
          。未收到的包没有 RSSI，必须单独记录接收机会总数。
        </p>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="不同地貌下，相对自由空间损耗的变化"
          icon={<Radio />}
          right={<Tag tone="orange">相邻频段参考</Tag>}
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>环境</th>
                <th>1% 分位</th>
                <th>50% 分位</th>
                <th>99% 分位</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(z.F_db).map(([key, a]) => (
                <tr key={key}>
                  <td>{sites[key as keyof typeof sites]}</td>
                  {a.map((v, j) => (
                    <td key={j}>{signed(v, 2)} dB</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">
          <External url={z.source}>Smith、Matolak 与 Kerczewski，NASA NTRS，表 2</External>。C 频段 5030–5091
          MHz，L = L自由空间 + F。负值表示损耗低于自由空间值。这里对照地面反射与衰落的影响，未把数值用于 5.8
          GHz 默认场景。
        </p>
      </section>
    </>
  )
}
