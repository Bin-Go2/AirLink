import { AWGN } from './Wave'
import { FlightReference } from './Flights'
import { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Calculator,
  Database,
  FileText,
  FlaskConical,
  LibraryBig,
  Radio,
  Route,
  Search,
  Video,
  Waypoints,
  ChartNoAxesCombined,
} from 'lucide-react'
import { UI, fmt, pct, Tag, Seg, Notice, CardTitle, External, Save, download, colors } from './common'
import { Metrics } from './Channel'
import { Observations } from './Observations'
import { preset } from '../engine/presets'
import { db, linear } from '../engine/math'
import { bandNames } from '../engine/types'
import { csv } from '../engine/data'
import site from '../bjtu.json'
import refs from '../references.json'
import validation from '../../results/urban-validation.json'

const video = 'https://aichannex.bjtu.edu.cn/static/PlatformIntroduce.bbc09106.mp4'
const tutorials = [
  [
    'S · 目标信号',
    'Pᵣ = EIRP + Gᵣ − L + 10 log₁₀ ⟨|H|²⟩',
    '斜距、航高和频率决定自由空间项。几何模型再计主刃绕射、树带、姿态和极化。直达与反射逐子带按复数相加，再选整带信号最强的分支。EIRP 已含发射增益。',
  ],
  [
    'I · 接收机看到的干扰',
    'Iₖ(t) = Σⱼ aⱼ(t) Pᵣⱼ ∫ₖ Mⱼ(f) R(f) df',
    '下行看地面站，上行看飞行器。各共存源分别估算路径、接收方向图、掩模重叠和带外泄漏。独立源在毫瓦域相加，按开关事件切成联合子时段。',
  ],
  [
    'N · 等效热噪声',
    'N = k B [Tₐ + (F − 1) × 290 K]',
    'B 用 Hz，F 是线性噪声因子，k 为玻尔兹曼常量。降低带宽或前端噪声系数能降低 N，也会改变可用带宽。若 I 远大于 N，应先查频谱与占用。',
  ],
  [
    'SINR · 三种读法',
    'γ = S / (I + N)　　γₑ = 2^⟨log₂(1+γₖ)⟩ − 1',
    '界面主值用时隙平均 I 计算。中断率按子时段低于门限的时长统计。有效 SINR 再对子带与子时段平均互信息，用于自适应反馈。三者适用问题不同。',
  ],
  [
    '从射频到业务',
    'Q′ = min(RD, max(0, Q + Δt · (R − C)))',
    'R 为恒定负载，D 为时限，C 为单流服务率。MCS 取上一时隙滤波值。双频切换考虑滞回、保持和停顿。过期比特、服务缺口和 RF 中断分开统计，不等于解码器实际卡顿率。',
  ],
  [
    '时频分辨率',
    'fᴅ = −ṙ / λ　　Δt ≲ λ / (4vₘₐₓ)',
    '航程页默认取统计快照，突发源在时隙内细分。要研究相消零陷与快速运动，应打开多径与频谱的局部放大，或缩短航段和步长，并提高子带数检查收敛。',
  ],
]
function Start({ ui }: { ui: UI }) {
  const { s, f } = ui
  const b = s.bands[f.band],
    nf = s.direction === 'down' ? b.nfGround : b.nfAir
  const den = db(linear(f.interference) + linear(f.noise))
  return (
    <div className="stack">
      <section className="card guidehead">
        <div>
          <Tag>
            当前快照 · {fmt(f.t, 3)} s · {bandNames[f.band]}
          </Tag>
          <h1>这条链路受什么限制？</h1>
          <p>
            带内 I 与 N 的合计为 {fmt(den, 2)}{' '}
            dBm。保持信道、功率和带宽不变，若能消除全部外部干扰，这一快照最多提高{' '}
            <strong>{fmt(f.snr - f.sinr, 2)} dB</strong>。
          </p>
          <button className="link" onClick={() => ui.setPage('channel')}>
            拆解当前链路 <ArrowRight size={15} />
          </button>
        </div>
        <div className="proof">
          <div>
            <span>期望信号 S</span>
            <b>{fmt(f.signal, 2)} dBm</b>
          </div>
          <div>
            <span>共存干扰 I</span>
            <b>{fmt(f.interference, 2)} dBm</b>
          </div>
          <div>
            <span>
              热噪声 N · {b.bw} MHz / NF {nf} dB
            </span>
            <b>{fmt(f.noise, 2)} dBm</b>
          </div>
          <div>
            <span>时隙 SINR</span>
            <strong>{fmt(f.sinr, 2)} dB</strong>
          </div>
        </div>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="三个可复现实验"
          icon={<FlaskConical />}
          right={<span className="caption">载入示例会替换当前配置，可撤销</span>}
        />
        <div className="lessons">
          {[
            [4, '检查自由空间基准', '两频等 EIRP、全向且关闭共存源。切换频率检查损耗差和热噪声。'],
            [2, '寻找水面反射零陷', '查看复反射与直达路径。只关闭地面反射，比较衰落和频率响应。'],
            [5, '分开看干扰强度与时长', '关闭邻频设备，同频占空比保持 32%，比较平均突发 2 ms 与 200 ms。'],
          ].map(([j, name, desc], ix) => (
            <button
              key={j}
              onClick={() => {
                ui.apply(preset(+j), [30, 25, 8][ix])
                ui.setPage('desk')
              }}
            >
              <b>
                <em>0{ix + 1}</em> {name}
                <ArrowRight size={15} />
              </b>
              <span>{desc}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="two-col">
        {tutorials.map(([name, x, note]) => (
          <article className="card readbox" key={name}>
            <h3>{name}</h3>
            <div className="proofline">{x}</div>
            <p>{note}</p>
          </article>
        ))}
      </div>
      <section className="card readbox">
        <CardTitle icon={<Waypoints />} title="工作台操作与适用边界" />
        <p>
          用时间轴定位任意快照，空格播放，左右键逐步移动，按住 Shift 每次移动约 1
          s。编辑位置时可以拖动航点、地面站和共存设备。叠加覆盖图采用指定航高、首点姿态和占空比均值，去掉随机衰落与外部回放。底图为合成示意，只有显式地物参与遮挡。
        </p>
        <p>
          本平台将产品工作频率限制在 2400–2483.5 MHz 和 5725–5850 MHz，频率范围需包含完整等效带宽。ISM
          划分更宽，实际运行还须核对当地频率规定与设备型号核准。
        </p>
        <p>
          默认是可编辑的图传工程假设。设备模板取 Mini 4 Pro 公开功率上界下方 1
          dB，应用前请核对地区、型号与收发方向。5.1 GHz 不在本研究范围。平台没有接入飞行器或厂商私有
          PHY，不包含飞控策略、加密协议、发射功能或飞行许可判断。
        </p>
        <p>
          请先导出场景 JSON
          保存本地配置。航迹、测量与地物在浏览器中处理，刷新后恢复示例。外部参考链接由用户点击后联网打开。
        </p>
      </section>
    </div>
  )
}
function Directory() {
  const [filter, set] = useState('全部')
  const rows = site.cases.filter(
    (x) => filter === '全部' || filter === x.task || (filter === '有实测' && x.measured),
  )
  const save = () =>
    download(
      'BJTU-public-index.csv',
      csv([
        ['kind', 'name', 'task', 'frequency', 'measured', 'updated', 'url'],
        ...site.pages.map((x) => ['page', x.name, x.desc, '', '', '', x.url]),
        ...site.models.map((x) => ['model', x.name, x.task, x.band, '', x.date, x.url]),
        ...site.cases.map((x) => [
          'case',
          x.name,
          x.model,
          x.freq + ' MHz',
          x.measured ? 'yes' : 'no',
          x.date,
          x.url,
        ]),
        ...site.replay.map((x) => ['replay', x.name, '', x.freq + ' MHz', '', x.date, x.url]),
      ]),
    )
  return (
    <div className="stack">
      <section className="card readbox">
        <CardTitle
          title="BJTU AI-CHANNEX"
          icon={<LibraryBig />}
          sub="北京交通大学现代通信研究所 · 无线信道智能建模与仿真推演平台"
          right={<Save onClick={save} title="公开索引 CSV" />}
        />
        <div className="dirlinks">
          {site.pages.map((x) => (
            <External key={x.name} url={x.url}>
              {x.name}
            </External>
          ))}
        </div>
        <p>
          访客可查看地图、模型、案例与回放。站方说明，账户获批后可自主运行大尺度、无线电地图和小尺度预测，实时推演与基站选址计算另有权限。以下依据{' '}
          {site.date} 的公开页面，含站方自报指标，未调用受限计算或取得模型权重。
        </p>
        <div className="refvideo">
          <Video size={18} />
          {[
            [22, '测试设备'],
            [44, '机理与数据'],
            [66, '多模态融合'],
            [91, '大尺度推演'],
            [100, '小尺度推演'],
            [111, '动态与物理层'],
          ].map(([t, label]) => (
            <External key={t} url={video + '#t=' + t}>
              {t}s {label}
            </External>
          ))}
        </div>
      </section>
      <section className="card pad-section">
        <CardTitle
          title="公开应用案例"
          icon={<Database />}
          sub="实测标签沿用站方列表。点击案例可进入对应验证页，标签不代表原始数据可下载。"
          right={<Tag tone="green">{rows.length} / 13</Tag>}
        />
        <div className="chips" style={{ margin: '16px 0 10px' }}>
          {['全部', '大尺度预测', '无线电地图', '小尺度预测', '有实测'].map((t) => (
            <button key={t} className={filter === t ? 'active' : ''} onClick={() => set(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {['案例', '频率 / MHz', '关联模型', '实测标签', '更新日'].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.url}>
                  <td>
                    <External url={x.url}>{x.name}</External>
                  </td>
                  <td>{x.freq}</td>
                  <td>{x.model}</td>
                  <td>
                    <Tag tone={x.measured ? 'green' : 'gray'}>{x.measured ? '是' : '否'}</Tag>
                  </td>
                  <td>{x.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card readbox">
        <CardTitle title="多链路公开回放" icon={<Route />} />
        <div className="replays">
          {site.replay.map((x) => (
            <div key={x.url}>
              <External url={x.url}>{x.name}</External>
              <span>
                {x.freq} MHz　·　{x.nodes.length} 个节点
              </span>
            </div>
          ))}
        </div>
        <p>
          公开回放包含移动与固定节点，显示参考信号接收功率。RSRP 对应指定参考信号资源，直接与整带 I+N
          相减会混淆测量带宽和资源分配。
        </p>
      </section>
      <section className="card readbox">
        <CardTitle
          title="九个模型条目"
          icon={<Radio />}
          sub="点击名称查看原页。每行先概述站方方法，再给出本文的使用判断。"
        />
        {site.models.map((x) => (
          <div className="modelrow" key={x.url}>
            <div>
              <External url={x.url}>{x.name}</External>
              <small>
                {x.band === '--' ? '辅助任务' : x.band}　{x.where}
              </small>
            </div>
            <p>{x.desc}</p>
            <p>{x.note}</p>
          </div>
        ))}
      </section>
    </div>
  )
}
function Validation() {
  const overall = validation.holdout[0]
  const stats = validation.holdout.filter((x) => x.los === null || !x.GHz)
  return (
    <div className="stack">
      <section className="card pad-section">
        <CardTitle
          icon={<ChartNoAxesCombined />}
          title="跨城验证 · 佛罗伦萨留出"
          right={<Tag tone="purple">射线仿真数据</Tag>}
        />
        <Metrics
          items={[
            ['慕尼黑训练', validation.fit[0].finite.toLocaleString('en-US'), '条'],
            ['留出可达', overall.finite.toLocaleString('en-US'), '条'],
            ['留出无路径', overall.no_path.toLocaleString('en-US'), '条'],
            ['可达集 RMSE', fmt(overall.rmse, 2), 'dB', colors.blue],
            ['自由空间 RMSE', fmt(overall.fspl_rmse, 2), 'dB'],
          ]}
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  '样本',
                  '可达 / 总数',
                  '无路径',
                  '自由空间 RMSE',
                  '回归 RMSE',
                  '回归 MAE',
                  'P90 绝对误差',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stats.map((x, i) => (
                <tr key={i}>
                  <td>{x.GHz ? x.GHz + ' GHz' : x.los === null ? '全频段' : x.los ? 'LoS' : 'NLoS'}</td>
                  <td>
                    {x.finite} / {x.rows}
                  </td>
                  <td>{x.no_path}</td>
                  {[x.fspl_rmse, x.rmse, x.mae, x.p90abs].map((v, k) => (
                    <td key={k}>{fmt(v, 3)} dB</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">
          数据来自 <External url={validation.source}>Alex 等的 Sionna RT 城市场景</External>
          。按城市分割，未将同一条链路的不同频率拆入训练和留出。各城 24 个站位 × 250 个接收点 × 5 种高度 × 3
          个频率。表中不同分组有重叠。
        </p>
      </section>
      <div className="two-col">
        <article className="card readbox">
          <h3>怎样得到城市统计模型</h3>
          <p>
            分别对 LoS 和 NLoS 拟合相对自由空间的损耗残差。输入为斜距、频率、仰角正弦及平方。NLoS
            再使用遮挡面数、超过 4 面的部分以及穿过实体的总长度。模型系数冻结后再用佛罗伦萨整城验证。
          </p>
          <p>
            训练水平距 5–200 m，飞高 3 / 10 / 30 / 60 / 120 m，地端 1.5 m。5.8 GHz 由 5 和 6 GHz
            之间插值，其他高度、材料和更远距离需要另做验证。
          </p>
        </article>
        <article className="card readbox">
          <h3>误差的适用范围</h3>
          <p>
            表中使用射线数据自带的遮挡标签与穿越长度。工作台根据简化多边形估计这些输入，实际还会增加地图误差。未找到射线的{' '}
            {pct(overall.no_path / overall.rows, 2)} 单列，不当作 0 dB，也没有自动认定为永久失联。
          </p>
          <p>
            另做跨频率核查，仅用慕尼黑 2.4 和 6 GHz 训练。在佛罗伦萨 5 GHz 的 27,800 条可达样本上，RMSE 为{' '}
            {fmt(validation.frequency_holdout.holdout[0].rmse, 3)} dB。这不能确定 5.8 GHz 的误差。
          </p>
          <p>
            无遮挡条件下的误差显著小于 NLoS。该结果仅检验特定数据上的大尺度条件路径损耗，不能证明真实设备
            SINR、码率或飞行距离精度。
          </p>
        </article>
      </div>
      <AWGN />
      <FlightReference />
      <section className="card readbox">
        <CardTitle title="实测校准的顺序" icon={<Calculator />} />
        <ol className="steps">
          <li>
            固定设备、带宽与参考面，记录收发方向、实际 EIRP、增益、馈线损耗、坐标和姿态。先在无遮挡航段校准
            S。
          </li>
          <li>
            在目标静默时，用同一接收机或校准过的测量链路获取
            I+N。记录等效噪声带宽、RBW、增益、检波模式和时间戳，保留未成功解码的区间。
          </li>
          <li>
            整条航线、地块或日期留出，分别比较偏差、MAE、RMSE、尾部分位数、连续缺口与超时。若只有
            RSSI，先确认是否混入干扰和噪声。
          </li>
          <li>
            最后用调制编码、重传、实际视频净负载与端到端时间戳校准业务模型。未能观察的变量用参数扫描表示其不确定性。
          </li>
        </ol>
      </section>
    </div>
  )
}
function Sources() {
  const [q, set] = useState('')
  const groups = Array.from(new Set(refs.map((r) => r.group)))
  const found = refs.filter((x) =>
    (x.group + x.name + x.scope + x.note + x.url).toLowerCase().includes(q.toLowerCase().trim()),
  )
  return (
    <div className="stack">
      <div className="card listtop">
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="检索资料"
            placeholder="按名称、标准、频率或关键词检索"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <span>
          共 {found.length} / {refs.length} 项
        </span>
        <Save
          title="资料清单"
          onClick={() =>
            download(
              'AirLink-sources.csv',
              csv([
                ['category', 'title', 'scope', 'url', 'notes'],
                ...refs.map((x) => [x.group, x.name, x.scope, x.url, x.note]),
              ]),
            )
          }
        />
      </div>
      {groups
        .filter((x) => found.some((r) => r.group === x))
        .map((group) => (
          <section className="card readbox" key={group}>
            <CardTitle title={group} icon={<BookOpen />} />
            {found
              .filter((x) => x.group === group)
              .map((x) => (
                <div className="refrow" key={x.name}>
                  <div>
                    <External url={x.url}>{x.name}</External>
                  </div>
                  <Tag tone="gray">{x.scope}</Tag>
                  <p>{x.note}</p>
                </div>
              ))}
          </section>
        ))}
      {!found.length && <Notice>没有匹配项，请改用其他关键词。</Notice>}
      <Notice>
        收录标准、设备规格、研究、数据和工具。标为元数据或书目信息的条目仅用于追踪研究线索。点击链接会在新标签打开原始来源。
      </Notice>
    </div>
  )
}
export function Research({ ui }: { ui: UI }) {
  const [tab, set] = useState<'intro' | 'bjtu' | 'rt' | 'nist' | 'sources'>('intro')
  return (
    <div className="research stack">
      <div className="section-head">
        <Seg
          title="研究资料"
          options={[
            ['intro', '快速上手'],
            ['bjtu', '北交大平台'],
            ['nist', '实测频谱'],
            ['rt', '模型验证'],
            ['sources', '参考资料'],
          ]}
          value={tab}
          onChange={set}
        />
        {document.querySelector('meta[name="airlink-guide"]') ? (
          <External url="./manual.pdf">
            <FileText size={16} />
            工程手册 PDF
          </External>
        ) : (
          <span className="caption">资料核查至 {site.date}</span>
        )}
      </div>
      {tab === 'intro' ? (
        <Start ui={ui} />
      ) : tab === 'bjtu' ? (
        <Directory />
      ) : tab === 'nist' ? (
        <Observations />
      ) : tab === 'rt' ? (
        <Validation />
      ) : (
        <Sources />
      )}
    </div>
  )
}
