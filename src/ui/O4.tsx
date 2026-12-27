import { bandMetricsCSV } from '../o4/artifacts'
import { Stat } from './O4Stat'
import { Planning } from './O4Plan'
import { VideoStudy } from './O4Pilot'
import { Spatial } from './O4Spatial'
import { Temporal } from './O4Temporal'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowRight,
  ChartNoAxesCombined,
  CheckCircle,
  Clock3,
  ClipboardCheck,
  Download,
  FileText,
  FlaskConical,
  MonitorPlay,
  Radio,
  RadioTower,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { type UI, Seg, Notice, External, CardTitle, Tag, Save, fmt, pct, task, download } from './common'
import { type BandId, type Pair } from '../engine/types'
import { fspl } from '../engine/math'
import lab from '../o4.json'
import { equivalentLoss, gateBounds } from '../o4/background'
import spectra from '../o4_spectrum.json'
import { config, centers, exhibitURL, type Product, type PowerMode } from '../o4/lab'
import { intervalBounds, columns, emptyFile, captions, type Kind } from '../o4/records'
import { type Files, type BrowserReport } from '../o4/browser'
declare const __FIELD_KIT__: string

type Tab = 'lab' | 'background' | 'collect' | 'check'
const GHZ = ['2.4 GHz', '5.8 GHz']
const display = (z: number | null | undefined, p = 2) => (z == null ? '—' : fmt(z, p))
const percent = (z: number | null | undefined) => (z == null ? '—' : pct(z, 1))
function LabCard({ ui }: { ui: UI }) {
  const [product, choose] = useState<Product>('Air 3S'),
    [bw, setBw] = useState(20),
    [freq, tune] = useState<Pair<number>>([2437.5, 5787.5])
  const [source, pick] = useState<PowerMode>('FCC'),
    [q, setQ] = useState<0 | 1 | 2>(1),
    [gap, change] = useState(1)
  const [rcSheet, sheet] = useState<0 | 1>(1)
  const { data, scenario } = config(ui.s, product, bw, freq, source, q, gap, rcSheet)
  const transfer = lab.transfer.find((r) => r.bw === bw)!.matched
  const [dist, setDistance] = useState(1000)
  const stats = lab.check.find((r) => r.band == null && r.bw === bw)!
  function update(i: BandId, x: number) {
    const f: Pair<number> = [...freq]
    f[i] = x
    tune(f)
  }
  function apply() {
    ui.apply(scenario)
    ui.setPage('desk')
  }
  return (
    <>
      <section className="o-intro">
        <div>
          <Tag tone="blue">射频台架　/　上限参考</Tag>
          <h1>Air 3 系列与 RC 2 的双频链路</h1>
          <p>
            公开测试可约束发射端预算。接收机抗干扰能力、调度和解码仍需现场复核，尚无足够配对样本评估真实画面故障率。
          </p>
        </div>
        <div className="o-top-stats">
          <Stat name="端口功率记录" unit="条">
            {lab.rows}
          </Stat>
          <Stat name="发射带宽记录" unit="条">
            {lab.widths}
          </Stat>
          <Stat name="公开配对画面" unit="可用场次">
            0
          </Stat>
        </div>
      </section>
      <div className="o-layout">
        <article className="card o-panel">
          <CardTitle
            icon={<RadioTower />}
            title="频点与功率"
            sub="报告列出的 MIMO 组合，按两端口毫瓦相加。"
            right={
              <Seg<Product>
                options={['Air 3', 'Air 3S'].map((x) => [x as Product, x])}
                value={product}
                onChange={choose}
                title="机型"
                small
              />
            }
          />
          <div className="o-row">
            <b>标称带宽</b>
            <Seg<number>
              options={[10, 20, 40].map((x) => [x, x + ' MHz'])}
              value={bw}
              onChange={setBw}
              small
              title="台架带宽"
            />
            <span className="muted">两款机型对照的三个共同模式</span>
          </div>
          <div className="o-dual">
            {data.map(({ p, band }, j) => {
              const i = j as BandId
              const entries = centers(product, bw, i)
              const scale = (v: number) => (v - 20) * 9.5
              return (
                <div className={'o-band o-b' + i} key={j}>
                  <div className="o-row spread">
                    <h3>{GHZ[i]}</h3>
                    <select
                      aria-label={GHZ[i] + ' 台架频点'}
                      value={p.center}
                      onChange={(e) => update(i, +e.target.value)}
                    >
                      {entries.map((r) => (
                        <option value={r.center} key={r.center}>
                          {r.center} MHz
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="o-power">
                    {fmt(p.power[1], 2)} <span>dBm</span>
                  </div>
                  <p className="caption">
                    传导功率
                    {p.pairs === 1
                      ? ' · 单个组合'
                      : '中位数 · ' + p.pairs + ' 组 · ' + fmt(p.power[0], 2) + '–' + fmt(p.power[2], 2)}
                  </p>
                  <div className="o-power-chart">
                    {entries.map((a) => (
                      <button
                        key={a.center}
                        className={a.center === p.center ? 'chosen' : ''}
                        title={a.center + ' MHz · ' + a.power.join(' / ') + ' dBm'}
                        onClick={() => update(i, a.center)}
                      >
                        <span>{a.center}</span>
                        <i>
                          <em
                            style={{
                              left: scale(a.power[0]) + '%',
                              width: scale(a.power[2]) - scale(a.power[0]) + '%',
                            }}
                          />
                          <u style={{ left: scale(a.power[1]) + '%' }} />
                        </i>
                        <b>{fmt(a.power[1], 2)}</b>
                      </button>
                    ))}
                    <div className="o-axis">
                      <span>MHz</span>
                      <div>
                        <span>20</span>
                        <span>25</span>
                        <span>30</span>
                      </div>
                      <span>dBm</span>
                    </div>
                  </div>
                  <dl className="o-dl">
                    <dt>99% 占用带宽</dt>
                    <dd>{fmt(p.obw?.[1], 2)} MHz</dd>
                    <dt>6 dB 发射带宽</dt>
                    <dd>{fmt(p.bw6?.[1], 2)} MHz</dd>
                    <dt>拟用 EIRP</dt>
                    <dd>{fmt(band.airEirp, 2)} dBm</dd>
                  </dl>
                  <External url={exhibitURL(p.exhibit)}>
                    查功率原表 · 第 {p.pages[0]}
                    {p.pages.length > 1 ? '–' + p.pages.at(-1) : ''} 页
                  </External>
                </div>
              )
            })}
          </div>
          <p className="caption">
            圆点为组合中位数，横线为报告内范围。带宽与功率按各自表格汇总，测量天线未必相同。Air 3
            只列选定组合。发射占用带宽不能代替接收通带、噪声等效带宽或邻道选择性。
          </p>
        </article>
        <div className="stack">
          <article className="card o-panel">
            <CardTitle icon={<FlaskConical />} title="写入下行仿真" sub={'当前场景 · ' + ui.s.name} />
            <label>
              预算来源
              <select
                aria-label="预算来源"
                value={source}
                onChange={(e) => pick(e.target.value as PowerMode)}
              >
                <option value="FCC">FCC 实验室参考 · 标称峰值</option>
                <option value="sheet">FCC 实验室参考 · 天线表插值</option>
                <option value="SRRC">SRRC 上限减余量</option>
                <option value="existing">沿用场景功率与接收增益</option>
              </select>
            </label>
            {source === 'FCC' || source === 'sheet' ? (
              <>
                <div className="o-row spread">
                  <b>组合取值</b>
                  <Seg<0 | 1 | 2>
                    value={q}
                    onChange={setQ}
                    options={[
                      [0, '低'],
                      [1, '中位'],
                      [2, '高'],
                    ]}
                    small
                  />
                </div>
                {source === 'FCC' ? (
                  <p>
                    每路发射功率加单元标称峰值增益，再按能量相加。RC 2 接收增益取 1.5 / 3
                    dBi。实际姿态、功控和多天线合并会改变结果。
                  </p>
                ) : (
                  <>
                    <div className="o-row spread">
                      <b>RC 2 两份规格表</b>
                      <Seg<0 | 1>
                        options={[
                          [0, '较低'],
                          [1, '较高'],
                        ]}
                        value={rcSheet}
                        onChange={sheet}
                        small
                      />
                    </div>
                    <p>
                      机端按各天线的在表增益作 dB 线性插值，地端按两张表取值。当前接收增益{' '}
                      {data.map((x) => fmt(x.band.groundGain, 2)).join(' / ')} dBi。未推定 RC 2
                      的选天线策略。效率已含在增益中。
                    </p>
                  </>
                )}
              </>
            ) : source === 'SRRC' ? (
              <>
                <label>
                  距公开上限的余量　{fmt(gap)} dB
                  <input
                    type="range"
                    min=".1"
                    max="15"
                    step=".1"
                    value={gap}
                    onChange={(e) => change(+e.target.value)}
                  />
                </label>
                <p>
                  按 20 / 30 dBm 分别减余量。RC 2 增益沿用 1.5 / 3 dBi 的参考值。此选项为灵敏度假设，未获 SRRC
                  逐频点输出曲线。
                </p>
              </>
            ) : (
              <p>仅更新下行方向、频率和带宽。保留当前收发功率与增益，便于分离频率影响。</p>
            )}
            <div className="o-pair">
              <Stat name="2.4 GHz · EIRP" unit="dBm">
                {fmt(data[0].band.airEirp, 2)}
              </Stat>
              <Stat name="5.8 GHz · EIRP" unit="dBm">
                {fmt(data[1].band.airEirp, 2)}
              </Stat>
            </div>
            <Notice warn={ui.s.traces.some(Boolean)}>
              应用会取代两频段回放。保留轨迹、场景共存源、噪声系数与业务假设。频点来自认证测试，实际可选项以本地合规设置为准。
            </Notice>
            <button className="btn primary" disabled={ui.busy} onClick={apply}>
              应用并查看工作台 <ArrowRight />
            </button>
            <Save
              title="仅下载该场景 JSON"
              onClick={() => download('AirLink-O4-scenario.json', JSON.stringify(scenario, null, 2))}
            />
          </article>
          <article className="card o-panel">
            <CardTitle title="自由空间核算" sub="固定斜距，仅计算 EIRP + 接收峰值增益 − FSPL。" />
            <label>
              斜距　{dist} m
              <input
                aria-label="参考斜距"
                type="range"
                min="50"
                max="5000"
                step="50"
                value={dist}
                onChange={(e) => setDistance(+e.target.value)}
              />
            </label>
            <div className="o-pair">
              {data.map(({ p, band }) => (
                <Stat key={p.center} name={p.band + ' GHz · S'} unit="dBm">
                  {fmt(band.airEirp + band.groundGain - fspl(dist, p.center), 2)}
                </Stat>
              ))}
            </div>
          </article>
        </div>
      </div>
      <article className="card o-panel">
        <CardTitle
          icon={<ShieldCheck />}
          title={'Air 3S 内部留出检验 · ' + bw + ' MHz'}
          right={<Tag tone="gray">同一认证样机</Tag>}
        />
        <div className="o-row spread">
          <p>
            每次留出一整组天线，用其他八组的中位数预测留出组。共 {stats.constant.n}{' '}
            个功率点。此处只评估传导功率。
          </p>
          <div className="o-short">
            <Stat name="频段常数 · MAE" unit="dB">
              {fmt(stats.constant.mae, 3)}
            </Stat>
            <ArrowRight />
            <Stat name="按频点 · MAE" unit="dB">
              {fmt(stats.frequency.mae, 3)}
            </Stat>
          </div>
        </div>
        <p className="caption">
          跨机型核对 · 在 {transfer.n} 组相同带宽、中心频率和天线编号的报告记录中，Air 3 与 Air 3S
          的平均绝对差为 {fmt(transfer.mae, 2)} dB，最大 {fmt(transfer.max, 2)}{' '}
          dB。不同测试设备和天线布局也会带来差异。
        </p>
        <div className="o-row">
          <External url="https://www.dji.com/air-3/specs">Air 3 规格</External>
          <External url="https://www.dji.com/air-3s/specs">Air 3S 规格</External>
          <External url="https://fccid.io/SS3-RC3312303">RC 2 认证</External>
          <Save title="台架汇总 JSON" onClick={() => download('O4-RF.json', JSON.stringify(lab, null, 2))} />
        </div>
      </article>
      <article className="card o-panel">
        <CardTitle
          icon={<Radio />}
          title="官方距离能约束什么"
          sub="Air 3 与 Air 3S 的 FCC 无遮挡参考，未按频段拆分"
        />
        <div className="o-dual">
          <p>
            以厂商给出的 20 km 为参考，假定传播指数为
            2、同频同带宽、同功率、同天线方向和同一接收门限。下表仅换算等效链路损失 20 log₁₀(20 / d)，其中 d
            用 km 表示。
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>典型干扰</th>
                  <th>官方范围</th>
                  <th>等效损失</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [1.5, 4],
                  [4, 10],
                  [10, 20],
                ].map(([a, b], i) => (
                  <tr key={a}>
                    <td>{['强', '中', '弱'][i]}</td>
                    <td>
                      {a}–{b} km
                    </td>
                    <td>
                      {fmt(equivalentLoss(20, b, 2), 1)}–{fmt(equivalentLoss(20, a, 2), 1)} dB
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <Notice>
          这些区间不能分离 S 衰落、接收模式变化和 I
          增量，也未说明卡顿或花屏发生时刻。实际飞行还受法规和环境约束。
        </Notice>
      </article>
    </>
  )
}

function NoiseTool() {
  const [v, edit] = useState([-67, -91, -95, 1.5, 2, 1])
  const [s, d, n, su, du, nu] = v
  const z = d + du < n - nu ? null : intervalBounds(s, d, n, su, du, nu)
  return (
    <article className="card o-panel">
      <CardTitle
        title="干扰能从底噪分出来吗？"
        sub="填同一参考平面、时刻与带宽的读数。下列值是可调的演算示例。"
        icon={<Radio />}
      />
      {['S · 期望信号', 'D · 已排除本链路的 I+N', 'N · 参考接收底噪'].map((name, i) => (
        <div key={i} className="o-control">
          <div className="o-row spread">
            <b>{name}</b>
            <b>{fmt(v[i])} dBm</b>
          </div>
          <div className="o-row">
            <input
              aria-label={name}
              type="range"
              min="-125"
              max={i === 2 ? -65 : -30}
              step=".5"
              value={v[i]}
              onChange={(e) => edit(v.map((x, j) => (j === i ? +e.target.value : x)))}
            />
            <label>
              ±{' '}
              <input
                type="number"
                aria-label={name + ' 误差'}
                value={v[i + 3]}
                min={0}
                max={15}
                step=".5"
                onChange={(e) =>
                  edit(v.map((x, j) => (j === i + 3 ? Math.min(15, Math.max(0, +e.target.value)) : x)))
                }
              />{' '}
              dB
            </label>
          </div>
        </div>
      ))}
      {z ? (
        <>
          <div className="o-pair">
            <Stat name="带内 SINR" unit="dB">
              {fmt(z.sinr)}
            </Stat>
            <Stat name="最差 至 最好" unit="dB">
              {fmt(z.worst)} ~ {fmt(z.best)}
            </Stat>
          </div>
          <Notice warn={z.lower === null}>
            {z.lower !== null
              ? 'I 的条件范围为 ' + fmt(z.lower) + ' 至 ' + fmt(z.upper ?? undefined) + ' dBm。'
              : '无法确定 I 的正下界。' +
                (z.upper == null ? '上界为零。' : '上界为 ' + fmt(z.upper) + ' dBm。')}{' '}
            范围按读数误差最不利组合计算，不代表置信区间。
          </Notice>
        </>
      ) : (
        <Notice warn>D 的上界低于 N 的下界。这组读数不相容，请核对带宽或参考面。</Notice>
      )}
      <p className="caption">
        先转毫瓦做 I = max(D − N, 0)。若 D 低于 N
        且误差范围相交，按各自误差上界的比例将两条读数移至同一点。附近频谱仪含本机发射的总 RSSI 不能放入 D。
      </p>
    </article>
  )
}
function GateTool() {
  const [p, busy] = useState(20),
    [q, rx] = useState(60)
  const a = gateBounds(p / 100, q / 100)
  return (
    <article className="card o-panel">
      <CardTitle
        icon={<Clock3 />}
        title="接收时段与背景重合"
        sub="两种占空比不能唯一确定重合率。可用同步接收门记录缩小范围。"
      />
      <div className="o-dual">
        <label>
          背景高能量时段　{p}%
          <input
            aria-label="背景高能量时段"
            type="range"
            min="0"
            max="100"
            value={p}
            onChange={(e) => busy(+e.target.value)}
          />
        </label>
        <label>
          下行接收时段　{q}%
          <input
            aria-label="下行接收时段"
            type="range"
            min="1"
            max="100"
            value={q}
            onChange={(e) => rx(+e.target.value)}
          />
        </label>
      </div>
      <div className="o-pair">
        <Stat name="接收期间的高能量比例">
          {pct(a.min, 1)} – {pct(a.max, 1)}
        </Stat>
        <Stat name="只有假定相互独立时">{pct(p / 100, 1)}</Stat>
      </div>
      <p>
        给定背景占比 p 和接收占比 q，交集占比只能确定在 max(0, p+q−1) 至 min(p,q) 之间。除以 q
        才得到条件重合率。这里的 q 是假设，未观察到 DJI 内部调度。重合不等同于解码失败。
      </p>
    </article>
  )
}
function Background({ ui }: { ui: UI }) {
  const [band, select] = useState<BandId>(0),
    [metric, setMetric] = useState<'mae' | 'p95'>('mae')
  const r = spectra.resolution[band],
    fixed = spectra.stats[band],
    records = spectra.locations.filter((x) => x.band === r.band)
  const methods = [
    ['全频均摊', r.flat],
    ['40 MHz', r['40']],
    ['20 MHz', r['20']],
    ['10 MHz', r['10']],
    ['5 MHz', r['5']],
    ['1 MHz', r['1']],
    ['上一扫 · 5 MHz', r.stale5],
  ] as const
  const max = Math.max(...methods.map(([, m]) => m[metric]))
  return (
    <>
      <Temporal ui={ui} />
      <div className="o-layout">
        <article className="card o-panel">
          <CardTitle
            title="频谱时效与分辨率"
            sub="NIST 被动扫描 · 双频各 3 个测点 · 第三文件留出"
            icon={<Activity />}
            right={
              <Seg<BandId>
                title="扫频范围"
                value={band}
                onChange={select}
                options={[
                  [0, '2.4 GHz'],
                  [1, '5.8 GHz'],
                ]}
                small
              />
            }
          />
          <div className="o-row spread">
            <b>20 MHz 通道功率重建误差</b>
            <Seg<'mae' | 'p95'>
              title="误差统计"
              value={metric}
              onChange={setMetric}
              options={[
                ['mae', '平均绝对误差'],
                ['p95', '95 分位'],
              ]}
              small
            />
          </div>
          <div className="o-bars">
            {methods.map(([name, v], j) => (
              <div key={name}>
                <span>{name}</span>
                <i>
                  <u
                    style={{
                      width: (100 * v[metric]) / max + '%',
                      background: j === 6 ? '#de8736' : j === 0 ? '#95a6bf' : j === 4 ? '#00977c' : '#4279e8',
                    }}
                  />
                </i>
                <b>{fmt(v[metric], 3)} dB</b>
              </div>
            ))}
          </div>
          <div className="o-pair">
            <Stat name="固定偏置 · 第二段 MAE" unit="dB">
              {fmt(fixed.fitted.mae, 2)}
            </Stat>
            <Stat name="同扫 5 MHz · 第三段 MAE" unit="dB">
              {fmt(r['5'].mae, 2)}
            </Stat>
          </div>
          <p>
            同一扫描内，先将原始频点汇成粗频箱，再按接收通带的重叠比例积分。全频均摊和上一扫形状也都给定当前全频总量。每频段用{' '}
            {r.flat.n} 个通道读数核对，读数存在时间与频率相关性。
          </p>
          <Notice>
            这些值只表示与细网格扫描积分的差值。扫描并非同时覆盖各频点，两次相邻扫描间隔约{' '}
            {fmt(records[0].stepMs / 1000, 2)}–{fmt(Math.max(...records.map((x) => x.stepMs)) / 1000, 2)}{' '}
            s，不能给出 RC 2 绝对干扰功率或毫秒突发。
          </Notice>
          <div className="o-row">
            <External url={spectra.doi}>NIST 数据集</External>
            <Save
              title="重建检验 JSON"
              onClick={() => download('O4-resolution.json', JSON.stringify(spectra, null, 2))}
            />
          </div>
        </article>
        <NoiseTool />
      </div>
      <GateTool />
      <Spatial />
      <article className="card o-panel">
        <CardTitle
          icon={<ChartNoAxesCombined />}
          title="场地差异与长尾"
          sub="第一文件拟合频率偏置，第二文件独立核算。Δ 表示相对全频均摊的通道功率偏差。"
        />
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>测点</th>
                <th>中心 MHz</th>
                <th>训练 Δ 中位 dB</th>
                <th>留出 Δ 的 P05 至 P95</th>
                <th>常数修正 MAE</th>
                <th>跨场地 MAE</th>
              </tr>
            </thead>
            <tbody>
              {records.map((a) => (
                <tr key={a.id + a.center}>
                  <td>{a.site}</td>
                  <td>{a.center}</td>
                  <td>{fmt(a.train[1], 2)}</td>
                  <td>
                    {fmt(a.testQuantile[0], 2)} 至 {fmt(a.testQuantile[2], 2)} dB
                  </td>
                  <td>{fmt(a.fitted.mae, 2)} dB</td>
                  <td>{fmt(a.foreign.mae, 2)} dB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="o-row spread">
          <p>跨场地列使用另外两个测点的第一段。测量年份为 2015，两座厂房的频谱不代表实际飞行场地。</p>
          <button className="link" onClick={() => ui.setPage('data')}>
            打开实测回放 <ArrowRight />
          </button>
        </div>
      </article>
    </>
  )
}
function kit() {
  download('O4-Field.html', new Blob([__FIELD_KIT__], { type: 'text/html;charset=utf-8' }))
}
function Field() {
  return (
    <>
      <section className="o-intro">
        <div>
          <Tag tone="green">离线采集　/　不接入飞控</Tag>
          <h1>先验证真实画面，再对齐射频</h1>
          <p>
            将工具在两个窗口中打开。一个显示光学时标，另一个用于实验结束后复核录像。视频和记录只在本机处理，离开前请保存进度。
          </p>
        </div>
        <button className="btn primary" onClick={kit}>
          <Download />
          下载离线采集工具
        </button>
      </section>
      <div className="o-guide">
        {[
          [
            <MonitorPlay />,
            '01　测画面',
            '地面固定、拆桨并确保散热。让相机拍动态标尺，另一台相机同框拍标尺和 RC 2。优先 120 fps。逐段标注卡顿、花屏、视频断开及遥控失联，疑似片段保留为待复核。',
          ],
          [
            <Radio />,
            '02　分离信号',
            '可信的独立接收支路分别量期望 S 与无本机的 D。记录温度、增益、带宽和过载。旁路探头只能作为代理。无法排除本机的区间列为 mixed，不可当成 I。',
          ],
          [
            <Clock3 />,
            '03　对时与分组',
            '把记录仪触发的直视标记摄入画面。至少首、中、尾三个点，拟合残差加定时误差不超过 50 ms。站点与日期相同的所有场次在同一组。',
          ],
          [
            <ClipboardCheck />,
            '04　提交盲测',
            '按机型、区域、固件和画面设置分批。训练、选阈值、最终测试不共用分组。只在完成整段复核后填写 reviewed=1。新场次可用命令行无标签打分。',
          ],
        ].map(([icon, title, body], j) => (
          <article className="card o-panel" key={j}>
            <h3>
              {icon}
              {title}
            </h3>
            <p>{body}</p>
          </article>
        ))}
      </div>
      <VideoStudy />
      <Planning />
      <article className="card o-panel">
        <CardTitle title="导入文件" sub="使用 UTF-8 逗号分隔。单个场次一份记录，多场次合并后保留一行表头。" />
        {Object.entries(columns).map(([name, header], i) => (
          <div className="o-row o-file-spec" key={name}>
            <div>
              <b>{name}.csv</b>
              <p>
                {
                  [
                    '设备和固件、地区、分组、计时和功率误差界',
                    '视频与记录仪的成对时间标记',
                    '已证实事件与无法判定的区间，无事件时保留表头',
                    '按场次和时间排列的接收参考平面区间，0.1–20 ms',
                  ][i]
                }
              </p>
              <code>{header}</code>
            </div>
            <Save title="空白模板" onClick={() => download(name + '.csv', emptyFile(name as keyof Files))} />
          </div>
        ))}
        <Notice warn>
          只能独立测到背景时，选择 background 并将 S
          及其误差留空。普通飞行只进行合规被动观察。禁止通过飞远、遮挡或发射干扰来制造失联。可控退化实验仅在有资质的屏蔽台架进行。4G
          增强图传会改变路径，请单独登记和分析。
        </Notice>
      </article>
    </>
  )
}

function Results({ value }: { value: BrowserReport }) {
  const { report: r } = value,
    [kind, change] = useState<Kind>('freeze')
  const z = r.results.find((a) => a.kind === kind)!,
    full = z.models.at(-1)
  const st = z.sizes.test,
    mm = full?.alarms,
    ci = full?.intervals
  const demo = r.monitor === 'synthetic'
  const prefix = demo ? 'SYNTHETIC-' : 'O4-'
  const exportJSON = (name: string, v: unknown) =>
    download(prefix + name + '.json', JSON.stringify(v, null, 2))
  const all = r.runs.reduce((s, e) => s + e.audit.validMs, 0)
  return (
    <div className="stack">
      <article className="card o-panel">
        <CardTitle
          icon={demo ? <TriangleAlert /> : <ClipboardCheck />}
          title={demo ? '合成试运行 · 无实机准确率' : '本次评估 · ' + r.aircraft}
          sub={r.model.profile}
          right={
            <Tag tone={demo ? 'orange' : 'blue'}>
              {r.runs.length} 场 · {r.monitor}
            </Tag>
          }
        />
        {r.warnings.length > 0 && <Notice warn>{r.warnings.join('　')}</Notice>}
        <div className="o-grid4">
          <Stat name="有效 RF 记录时长" unit="min">
            {fmt(all / 60000, 1)}
          </Stat>
          <Stat name="I 正下界不可辨">
            {all ? pct(r.runs.reduce((s, x) => s + x.audit.unresolvedMs, 0) / all) : '—'}
          </Stat>
          <Stat name="最大时钟误差界" unit="ms">
            {fmt(Math.max(...r.runs.map((x) => x.clock.uncertainty)))}
          </Stat>
          <Stat name="遥控失联 · 独立登记" unit="次">
            {r.runs.reduce((s, x) => s + x.events.rc_lost, 0)}
          </Stat>
        </div>
        <div className="o-row">
          <Save title="评估 JSON" onClick={() => exportJSON('report', r)} />
          <Save title="指标 CSV" onClick={() => download(prefix + 'metrics.csv', value.metrics)} />
          <Save title="质量审计 CSV" onClick={() => download(prefix + 'audit.csv', value.audit)} />
          <Save title="盲测事件明细" onClick={() => download(prefix + 'events-test.csv', value.ledger)} />
          {value.scores && (
            <>
              <Save
                title="所有分区逐时刻评分"
                onClick={() => download(prefix + 'scores.csv', value.scores!)}
              />
              <Save title="冻结模型" onClick={() => exportJSON('model', r.model)} />
            </>
          )}
        </div>
      </article>
      <article className="card o-panel">
        <div className="o-row spread">
          <Seg<Kind>
            value={kind}
            onChange={change}
            title="事件类型"
            options={r.results.map((a) => [a.kind, captions[a.kind]])}
          />
          <Tag tone={mm ? 'blue' : 'orange'}>
            {!full ? '不可拟合' : !mm ? '无可用阈值' : demo ? '合成数据 · 仅流程' : '按冻结阈值评估'}
          </Tag>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>分区</th>
                <th>有效独立组</th>
                <th>已标起点</th>
                <th>可评分起点</th>
                <th>有风险观察时长</th>
                <th>可评分覆盖</th>
              </tr>
            </thead>
            <tbody>
              {(['train', 'cal', 'test'] as const).map((k, j) => {
                const a = z.sizes[k]
                return (
                  <tr key={k}>
                    <td>{['训练', '选阈值', '盲测'][j]}</td>
                    <td>{a.groups}</td>
                    <td>{a.events}</td>
                    <td>{a.visible}</td>
                    <td>{fmt(a.hours * 60, 1)} min</td>
                    <td>{percent(a.coverage)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {z.reasons.map((a, j) => (
          <Notice key={j} warn>
            {a}
          </Notice>
        ))}
        {full && (
          <>
            <div className="o-grid4">
              <Stat name="测试 · 概率排序 AP">{display(full.summary.ap, 3)}</Stat>
              <Stat name="可评分起点召回">{percent(mm?.recall)}</Stat>
              <Stat name="全部起点召回">{percent(mm?.overallRecall)}</Stat>
              <Stat name="误报 / 每小时">{display(mm?.fph, 2)}</Stat>
            </div>
            <p>
              突发模型的阈值为 {display(mm?.threshold, 3)}，测试命中 {mm?.hit ?? '—'} / {st.visible}{' '}
              个可评分起点，误报 {mm?.falseCount ?? '—'} 次，中位提前量 {display(mm?.medianLeadMs, 0)} ms。—
              表示没有可用估计。
            </p>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>模型</th>
                    <th>AP ↑</th>
                    <th>Brier ↓</th>
                    <th>2.4 G · AP</th>
                    <th>5.8 G · AP</th>
                    <th>选定阈值</th>
                    <th>召回</th>
                    <th>误报/h</th>
                  </tr>
                </thead>
                <tbody>
                  {z.models.map((m, j) => (
                    <tr key={m.variant}>
                      <td>
                        {
                          [
                            '发生基率',
                            r.monitor === 'background' ? '仅调谐' : '仅信号及调谐',
                            '加入平均 I+N',
                            '加入突发特征',
                          ][j]
                        }
                      </td>
                      <td>{display(m.summary.ap, 3)}</td>
                      <td>{display(m.summary.brier, 5)}</td>
                      <td>{display(m.split[0].ap, 3)}</td>
                      <td>{display(m.split[1].ap, 3)}</td>
                      <td>{display(m.alarms?.threshold, 3)}</td>
                      <td>{percent(m.alarms?.recall)}</td>
                      <td>{display(m.alarms?.fph)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {z.meanVsSignal && (
              <p>
                从{r.monitor === 'background' ? '仅调谐' : '信号与调谐'}加入平均背景后，Brier 差值为{' '}
                {display(z.meanVsSignal.deltaBrier, 5)}
                {z.meanVsSignal.interval
                  ? '，分组重抽样 95% 区间为 ' +
                    fmt(z.meanVsSignal.interval[0], 5) +
                    ' 至 ' +
                    fmt(z.meanVsSignal.interval[1], 5)
                  : ''}
                。负值代表概率误差下降。
              </p>
            )}
            {z.byBand.some((b) => b.sizes.runs) && (
              <>
                <div className="o-row spread">
                  <b>固定频段 · 统一预警阈值</b>
                  <Save
                    title="分频段事件指标"
                    onClick={() => download(prefix + 'metrics-fixed.csv', bandMetricsCSV(r))}
                  />
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>频段</th>
                        <th>有效组</th>
                        <th>可评分 / 全部</th>
                        <th>平均背景 ΔBrier</th>
                        <th>突发 ΔBrier</th>
                        <th>全部召回</th>
                        <th>误报/h</th>
                        <th>提前量中位</th>
                      </tr>
                    </thead>
                    <tbody>
                      {z.byBand
                        .filter((a) => a.sizes.runs)
                        .map((b) => (
                          <tr key={b.band}>
                            <td>{b.band} GHz</td>
                            <td>{b.sizes.groups}</td>
                            <td>
                              {b.sizes.visible} / {b.sizes.events}
                            </td>
                            <td>{display(b.meanVsSignal.deltaBrier, 5)}</td>
                            <td>{display(b.burstVsMean.deltaBrier, 5)}</td>
                            <td>{percent(b.alarms?.overallRecall)}</td>
                            <td>{display(b.alarms?.fph)}</td>
                            <td>{display(b.alarms?.medianLeadMs, 0)} ms</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <p className="caption">
                  每列变化均相对前一个模型。两频段使用同一选阈值集上确定的阈值。只纳入能核对实际频点的固定频段记录。
                </p>
              </>
            )}
            {mm && (
              <Notice>
                预留同步误差后，仍提前至少 250 ms 且不超出 1 s 的有 {mm.useful} 次，占全部起点的{' '}
                {percent(mm.usefulRecall)}。命中的提前量第 10 百分位为 {display(mm.p10LeadMs, 0)}{' '}
                ms。该标准只作附加检验，不参与选阈值。
              </Notice>
            )}
            {(ci?.overallRecall || ci?.usefulRecall || ci?.fph) && (
              <p className="caption">
                站点日重抽样 95% 区间　
                {ci.overallRecall && (
                  <>
                    全部召回 {percent(ci.overallRecall[0])} 至 {percent(ci.overallRecall[1])}　
                  </>
                )}
                {ci.usefulRecall && (
                  <>
                    保守提前召回 {percent(ci.usefulRecall[0])} 至 {percent(ci.usefulRecall[1])}　
                  </>
                )}
                {ci.fph && (
                  <>
                    误报/h {display(ci.fph[0], 2)} 至 {display(ci.fph[1], 2)}
                  </>
                )}
              </p>
            )}
            {ci?.deltaBrier && (
              <p>
                按 {ci.blocks} 个测试组重抽样，突发模型减平均模型的 Brier 差值 95% 区间为{' '}
                {fmt(ci.deltaBrier[0], 5)} 至 {fmt(ci.deltaBrier[1], 5)}
                。负值有利于加入突发特征。仅反映给定模型下测试组的波动。
              </p>
            )}
            {mm && mm.falseCount === 0 && st.hours > 0 && (
              <Notice>
                零次误报仍有不确定性。若误报服从平稳泊松过程，按当前 {fmt(st.hours, 3)} 小时有效观察，单侧 95%
                误报上限约为 {fmt(-Math.log(0.05) / st.hours, 1)} 次/小时。
              </Notice>
            )}
            <p className="caption">
              AP 是按阈值分组的平均精确率，Brier 是逐窗口概率均方误差。每 100 ms 预测未来 1 s
              内是否出现新事件，采用过去 2 s 的完整 RF 区间并预留 100 ms。持续事件和未知时段排除，告警间隔至少
              1 s。选阈值时每小时误报预算为 {r.maxFph} 次。所有分区和两频段结果在评估 JSON 中。
            </p>
          </>
        )}
      </article>
    </div>
  )
}
function Validation() {
  const [files, setFiles] = useState<Partial<Files>>({}),
    [maxFph, setMax] = useState(6),
    [value, setValue] = useState<BrowserReport | null>(null),
    [busy, setBusy] = useState(''),
    [error, err] = useState('')
  const cancel = useRef<() => void>(() => {})
  useEffect(() => () => cancel.current(), [])
  function execute(demo: boolean) {
    setValue(null)
    err('')
    setBusy(demo ? '生成可复现的模拟记录…' : '读入测量区间…')
    cancel.current = task<BrowserReport>(
      { kind: 'o4', files: demo ? null : files, maxFph },
      (r) => {
        setValue(r)
        setBusy('')
      },
      (m) => {
        err(m)
        setBusy('')
      },
      (n) => setBusy(n === -1 ? '按独立分组拟合与核查…' : '已读 ' + Math.round(n / 10000) + ' 万行'),
    )
  }
  return (
    <>
      <article className="card o-panel">
        <CardTitle
          icon={<ClipboardCheck />}
          title="未来一秒 · 事件预警盲测"
          sub="对同一机型与配置，按场次锁定分区。浏览器本地拟合，界面不保存输入。"
          right={<Tag tone="gray">独立于仿真示例</Tag>}
        />
        <div className="o-upload">
          {(Object.keys(columns) as (keyof Files)[]).map((k, i) => (
            <label key={k} className={files[k] ? 'ready' : ''}>
              <div className="o-row spread">
                <b>{k}.csv</b>
                {files[k] ? <CheckCircle size={17} /> : <FileText size={17} />}
              </div>
              <span>{files[k]?.name ?? ['场次与设置', '时钟标记', '画面事件', '校准后区间'][i]}</span>
              <input
                type="file"
                disabled={!!busy}
                accept=".csv,text/csv"
                aria-label={k + '.csv'}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setFiles({ ...files, [k]: f })
                    setValue(null)
                    err('')
                  }
                  e.target.value = ''
                }}
              />
            </label>
          ))}
        </div>
        <div className="o-row">
          <label className="o-inline">
            误报预算 / 小时
            <input
              aria-label="每小时误报预算"
              type="number"
              min=".1"
              max="120"
              step=".5"
              disabled={!!busy}
              value={maxFph}
              onChange={(e) => {
                setMax(+e.target.value)
                setValue(null)
              }}
            />
          </label>
          <button
            className="btn primary"
            disabled={!!busy || Object.keys(files).length !== 4}
            onClick={() => execute(false)}
          >
            评估实测记录 <ArrowRight />
          </button>
          <button className="btn" disabled={!!busy} onClick={() => execute(true)}>
            <FlaskConical />
            合成试运行
          </button>
          {busy && (
            <>
              <span role="status">{busy}</span>
              <button
                className="link"
                onClick={() => {
                  cancel.current()
                  setBusy('')
                }}
              >
                停止
              </button>
            </>
          )}
        </div>
        {error && <Notice warn>{error}</Notice>}
        {!value && (
          <Notice>
            没有实测时，可以用 20
            个合成场次检查流程。模拟中的发生率、相关性及阈值不适用于真实飞行。训练或选阈值样本不足时，相应结果留空。
          </Notice>
        )}
      </article>
      {value && <Results value={value} />}
    </>
  )
}
export function O4Page({ ui }: { ui: UI }) {
  const [tab, set] = useState<Tab>('lab')
  return (
    <div className="o4 stack">
      <div className="section-head">
        <Seg<Tab>
          title="O4 实证"
          value={tab}
          onChange={set}
          options={[
            ['lab', '设备校准'],
            ['background', '干扰检验'],
            ['collect', '采集工具'],
            ['check', '事件盲测'],
          ]}
        />
        <span className="caption">O4 整机图传　/　2.4 + 5.8 GHz</span>
      </div>
      <div className="stack" hidden={tab !== 'lab'}>
        <LabCard ui={ui} />
      </div>
      {tab === 'background' && <Background ui={ui} />}
      {tab === 'collect' && <Field />}
      <div className="stack" hidden={tab !== 'check'}>
        <Validation />
      </div>
    </div>
  )
}
