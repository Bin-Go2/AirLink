import { intervalsFile } from '../engine/data'
import { intervalsCSV } from '../engine/exports'
import { occupancy } from '../engine/interference'
import { UploadButton, Save, download } from './common'
import React, { useRef, useState } from 'react'
import {
  Antenna,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Map,
  Plus,
  RotateCcw,
  Trash2,
  Video,
  Wifi,
} from 'lucide-react'
import { UI, Panel, fmt, Modal, Num, Select, Switch, Tag, Seg, Notice, IconBtn } from './common'
import {
  bandNames,
  bands,
  BandId,
  Band,
  Scenario,
  demand,
  duration,
  modes,
  Source,
  Channel,
  Waypoint,
} from '../engine/types'
import { validate, bandEdges } from '../engine/validate'
import { references, source, box } from '../engine/presets'
import { MCS, threshold } from '../engine/service'
import { db, noiseMw, dist, clamp } from '../engine/math'
import { bounds } from '../engine/geometry'
const tabs: [Panel, string, React.ReactNode][] = [
  ['radio', '收发机', <Antenna />],
  ['channel', '传播信道', <Layers />],
  ['devices', '共存设备', <Wifi />],
  ['scene', '场景', <Map />],
  ['service', '业务', <Video />],
]
const Fieldset = ({
  title,
  children,
  sub,
  action,
}: {
  title: string
  children: React.ReactNode
  sub?: string
  action?: React.ReactNode
}) => (
  <section className="fieldset">
    <div className="split">
      <h3>{title}</h3>
      {action}
    </div>
    {sub && <p className="caption">{sub}</p>}
    {children}
  </section>
)
type Edit = (fn: (s: Scenario) => void) => void
type Block = { s: Scenario; edit: Edit }
const frequency = (i: BandId, bw: number, v: number) => {
  const [a, z] = bandEdges(i)
  return clamp(v, a + bw / 2, z - bw / 2)
}
const unique = (ids: string[], base: string) => {
  let j = 1
  while (ids.includes(base + j)) j++
  return base + j
}

function RadioSettings({ s, edit }: { s: Scenario; edit: Edit }) {
  const [i, choose] = useState<BandId>(s.policy === 'high' ? 1 : 0)
  const [ref, setRef] = useState(0)
  const b = s.bands[i],
    a = s.antenna,
    c = s.channel
  const patch = (p: Partial<Band>) => edit((t) => Object.assign(t.bands[i], p))
  const ant = (p: Partial<Scenario['antenna']>) => edit((t) => Object.assign(t.antenna, p))
  return (
    <>
      <Fieldset title="设备功率参考" sub="仅修改双频的机载峰值 EIRP。手柄功率、噪声系数、带宽独立设置。">
        <div className="applyrow">
          <Select
            title="参考配置"
            value={ref}
            options={references.map((r, j) => [j, r.name] as const)}
            onChange={setRef}
          />
          <button
            className="btn soft"
            onClick={() =>
              edit((t) => {
                bands.forEach((k) => (t.bands[k].airEirp = references[ref].p[k]))
              })
            }
          >
            填入功率
          </button>
        </div>
        <p className="caption">{references[ref].note} 设备公开上限与实际工作功率不同，非发射授权。</p>
      </Fieldset>
      <Fieldset
        title="双频前端"
        action={
          <Seg<BandId>
            options={[
              [0, '2.4 GHz'],
              [1, '5.8 GHz'],
            ]}
            value={i}
            onChange={choose}
            small
          />
        }
      >
        <div className="fields">
          <Num
            title="中心频率"
            value={b.center}
            unit="MHz"
            onChange={(center) => patch({ center })}
            step={0.5}
          />
          <Num
            title="等效带宽"
            value={b.bw}
            unit="MHz"
            onChange={(bw) => patch({ bw, center: frequency(i, bw, b.center) })}
          />
        </div>
        <div className="chips">
          {[5, 10, 20, 40, 60].map((v) => (
            <button
              key={v}
              className={b.bw === v ? 'active' : ''}
              onClick={() => patch({ bw: v, center: frequency(i, v, b.center) })}
            >
              {v} MHz
            </button>
          ))}
        </div>
        <div className="fields">
          <Num
            title="机载 EIRP · 下行"
            value={b.airEirp}
            onChange={(airEirp) => patch({ airEirp })}
            unit="dBm"
          />
          <Num
            title="地面 EIRP · 上行"
            value={b.groundEirp}
            onChange={(groundEirp) => patch({ groundEirp })}
            unit="dBm"
          />
          <Num
            title="地面接收峰值增益"
            value={b.groundGain}
            onChange={(groundGain) => patch({ groundGain })}
            unit="dBi"
          />
          <Num
            title="机载接收峰值增益"
            value={b.airGain}
            onChange={(airGain) => patch({ airGain })}
            unit="dBi"
          />
          <Num
            title="地面噪声系数"
            value={b.nfGround}
            onChange={(nfGround) => patch({ nfGround })}
            unit="dB"
            step={0.5}
          />
          <Num
            title="机载噪声系数"
            value={b.nfAir}
            onChange={(nfAir) => patch({ nfAir })}
            unit="dB"
            step={0.5}
          />
        </div>
        <div className="readline">
          <span>当前接收端理论噪声</span>
          <b>{fmt(db(noiseMw(b.bw, s.direction === 'down' ? b.nfGround : b.nfAir, c.noiseTemp)), 2)} dBm</b>
        </div>
      </Fieldset>
      <Fieldset title="天线与接收机" sub="以下设置对两个频段生效。EIRP 已含发射天线峰值增益。">
        <div className="fields">
          <Select
            title="地面方向图"
            value={a.pointing}
            options={[
              ['omni', '全向'],
              ['track', '跟踪飞行器'],
              ['fixed', '固定指向'],
            ]}
            onChange={(pointing) => ant({ pointing })}
          />
          <Num
            title="半功率波束宽度"
            unit="°"
            value={a.hpbw}
            disabled={a.pointing === 'omni'}
            onChange={(hpbw) => ant({ hpbw })}
          />
          {a.pointing === 'fixed' && (
            <>
              <Num
                title="方位角 · 北起顺时针"
                value={a.azimuth}
                unit="°"
                onChange={(azimuth) => ant({ azimuth })}
              />
              <Num title="俯仰角" value={a.elevation} unit="°" onChange={(elevation) => ant({ elevation })} />
            </>
          )}
          <Num
            title="其他链路损耗"
            value={a.miscLoss}
            unit="dB"
            step={0.5}
            onChange={(miscLoss) => ant({ miscLoss })}
          />
          <Num
            title="天线噪声温度"
            value={c.noiseTemp}
            unit="K"
            onChange={(x) => edit((t) => (t.channel.noiseTemp = x))}
          />
          <Num
            title="邻道选择性 ACS"
            value={c.acsDb}
            unit="dB"
            onChange={(x) => edit((t) => (t.channel.acsDb = x))}
          />
          <Select
            title="接收选择分集"
            disabled={c.mode !== 'fading'}
            value={a.branches}
            options={[
              [1, '1 路'],
              [2, '2 路'],
              [4, '4 路'],
            ]}
            onChange={(branches) => ant({ branches })}
          />
          <Num
            title="散射分支相关系数"
            step={0.05}
            disabled={a.branches === 1 || c.mode !== 'fading'}
            value={a.corr}
            onChange={(corr) => ant({ corr })}
          />
        </div>
        <Switch
          title="机身遮挡与极化失配"
          value={a.airPattern}
          onChange={(airPattern) => ant({ airPattern })}
        />
        {a.airPattern && (
          <div className="fields">
            <Num
              title="机尾遮挡峰值"
              value={a.bodyLoss}
              unit="dB"
              onChange={(bodyLoss) => ant({ bodyLoss })}
            />
            <Num
              title="极化失配上限"
              value={a.polFloor}
              unit="dB"
              onChange={(polFloor) => ant({ polFloor })}
            />
          </div>
        )}
        <p className="caption">
          接收分支按所需信号功率选择，仅在随机多径模式生效。地面方向图对所需信号和共存源分别计算。
        </p>
      </Fieldset>
    </>
  )
}
function Propagation({ s, edit }: Block) {
  const c = s.channel,
    geom = ['geometry', 'fading'].includes(c.mode)
  const patch = (p: Partial<Channel>) => edit((t) => Object.assign(t.channel, p))
  const describe = {
    free: '只有自由空间传播。可独立保留天线、干扰及接收机损耗。无源等功率基准请从主界面选择。',
    geometry: '自由空间 + 菲涅耳复反射 + 主刃绕射 + 林带损耗，适合观察相干零陷。',
    fading: '加入空间相关阴影与莱斯多径。散射相位随位置连续演进，各子带保留相位差。',
    fitted: '用双频各自的对数距离拟合替代几何损耗和多径。可在数据校准页导入独立测量。',
    urban:
      '用慕尼黑射线追踪数据拟合的条件均值。适用水平距离 5–200 m，地面端 1.5 m，航高 3–120 m。5.8 GHz 为插值。',
  }
  return (
    <>
      <Fieldset title="传播模型">
        <div className="model-list">
          {Object.entries(modes).map(([id, name]) => (
            <button
              key={id}
              className={id === c.mode ? 'chosen' : ''}
              onClick={() => patch({ mode: id as Channel['mode'] })}
            >
              <i />
              {name}
            </button>
          ))}
        </div>
        <Notice>{describe[c.mode]}</Notice>
      </Fieldset>
      {c.mode === 'fitted' && (
        <Fieldset title="大尺度曲线" sub="在 100 m 处锚定相对自由空间的损耗偏置。">
          {bands.map((i) => {
            const cal = s.bands[i].calibration
            const update = (key: 'bias100' | 'exponent' | 'sigma', v: number) =>
              edit((t) => {
                const a = t.bands[i].calibration
                a[key] = v
                a.source = '手动输入'
              })
            return (
              <div key={i} className="well">
                <div className="split">
                  <b>{bandNames[i]}</b>
                  <small>{cal.source}</small>
                </div>
                <div className="fields three">
                  <Num
                    title="100 m 偏置"
                    value={cal.bias100}
                    onChange={(v) => update('bias100', v)}
                    unit="dB"
                  />
                  <Num
                    title="路径指数 n"
                    value={cal.exponent}
                    step={0.05}
                    onChange={(v) => update('exponent', v)}
                  />
                  <Num title="残差 σ" value={cal.sigma} onChange={(v) => update('sigma', v)} unit="dB" />
                </div>
              </div>
            )
          })}
        </Fieldset>
      )}
      {c.mode !== 'free' && (
        <Fieldset title="几何与介质">
          {geom && (
            <Switch title="镜面地面反射" value={c.reflect} onChange={(reflect) => patch({ reflect })} />
          )}
          <Switch
            title={geom ? '遮挡绕射' : '共存源遮挡修正'}
            value={c.diffraction}
            onChange={(diffraction) => patch({ diffraction })}
          />
          {geom && c.reflect && (
            <>
              <div className="chips">
                {(
                  [
                    ['一般地面', 9, 0.025, 0.022],
                    ['光滑水面', 72, 0.5, 0.004],
                    ['干燥地面', 4, 0.004, 0.04],
                  ] as const
                ).map(([key, groundEps, conductivity, roughness]) => (
                  <button key={key} onClick={() => patch({ groundEps, conductivity, roughness })}>
                    {key}
                  </button>
                ))}
              </div>
              <div className="fields">
                <Select
                  title="反射极化"
                  value={c.polarization}
                  onChange={(polarization) => patch({ polarization })}
                  options={[
                    ['TE', 'TE · 水平'],
                    ['TM', 'TM · 垂直'],
                  ]}
                />
                <Num
                  title="相对介电常数"
                  value={c.groundEps}
                  step={0.1}
                  onChange={(groundEps) => patch({ groundEps })}
                />
                <Num
                  title="电导率"
                  value={c.conductivity}
                  step={0.001}
                  unit="S/m"
                  onChange={(conductivity) => patch({ conductivity })}
                />
                <Num
                  title="表面 RMS 粗糙度"
                  value={c.roughness * 1000}
                  unit="mm"
                  onChange={(v) => patch({ roughness: v / 1000 })}
                />
              </div>
            </>
          )}
          <Num
            title="林带单位长度衰减 · 2440 MHz"
            value={c.foliage}
            unit="dB/m"
            step={0.01}
            onChange={(foliage) => patch({ foliage })}
          />
        </Fieldset>
      )}
      {['fading', 'fitted'].includes(c.mode) && (
        <Fieldset title="阴影与散射">
          <div className="fields">
            <Num
              title="阴影相关距离"
              value={c.decorrelation}
              unit="m"
              onChange={(decorrelation) => patch({ decorrelation })}
            />
            <Num
              title="跨频阴影相关系数"
              value={c.crossBand}
              step={0.05}
              onChange={(crossBand) => patch({ crossBand })}
            />
            {c.mode === 'fading' && (
              <>
                <Num
                  title="阴影标准差 σ"
                  value={c.sigma}
                  unit="dB"
                  step={0.5}
                  onChange={(sigma) => patch({ sigma })}
                />
                <Num
                  title="指数时延尺度"
                  value={c.delayNs}
                  unit="ns"
                  onChange={(delayNs) => patch({ delayNs })}
                />
                <Num title="LoS 莱斯 K" value={c.kLoS} unit="dB" onChange={(kLoS) => patch({ kLoS })} />
                <Num title="NLoS 莱斯 K" value={c.kNLoS} unit="dB" onChange={(kNLoS) => patch({ kNLoS })} />
              </>
            )}
          </div>
        </Fieldset>
      )}
      <Fieldset
        title="采样与复现"
        sub="宏观统计与瞬时波形分开计算。信道剖析提供局部 0.25 ms 重采样。要固定控制更新周期并细分射频时间，请用“实验对比”中的“时间细分”。"
      >
        <div className="fields">
          <Num
            title="全程时间步长"
            unit="ms"
            value={s.stepMs}
            step={1}
            onChange={(v) => edit((t) => (t.stepMs = v))}
          />
          <Select
            title="频域积分子带数"
            value={c.bins}
            options={[
              [8, '8'],
              [16, '16'],
              [32, '32'],
              [64, '64'],
            ]}
            onChange={(bins) => patch({ bins })}
          />
          <Num title="随机种子" value={s.seed} onChange={(v) => edit((t) => (t.seed = v))} />
          <div className="input">
            <span>快照数量</span>
            <b>{Math.ceil((duration(s) * 1000) / s.stepMs).toLocaleString()}</b>
          </div>
        </div>
      </Fieldset>
    </>
  )
}
function OnAir({ source, end, patch }: { source: Source; end: number; patch: (o: Partial<Source>) => void }) {
  const [error, fail] = useState('')
  const read = (text: string) => {
    try {
      patch({ windows: intervalsFile(text, end) })
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="ontime">
      <div className="split">
        <b>{source.windows ? '区间回放 · ' + source.windows.length + ' 段' : '独立随机开关'}</b>
        {source.windows && (
          <button
            className="link"
            onClick={() => {
              patch({ windows: undefined })
              fail('')
            }}
          >
            恢复随机
          </button>
        )}
      </div>
      <p className="caption">
        导入两列 start_s、end_s，按全局时间给出设备活动区间。区间外静默，可表达多设备同时活动或相互避让。
      </p>
      <div className="split">
        <UploadButton title="导入区间 CSV" className="btn tiny" onFile={read} id="interval-upload" />
        <Save
          title={source.windows ? '导出区间' : '模板'}
          onClick={() => download('on-air.csv', intervalsCSV(end, source.windows))}
        />
      </div>
      {error && <Notice warn>{error}</Notice>}
    </div>
  )
}
function SourceEditor({ s, edit, sourceId }: { sourceId?: string } & Block) {
  const [open, sel] = useState<string | undefined>(sourceId ?? s.sources.find((x) => x.active)?.id)
  function add(freq: number) {
    const id = unique(
      s.sources.map((a) => a.id),
      'ap',
    )
    const u = source(id, '新接入点 ' + (s.sources.length + 1), freq, s.ground.x + 60, s.ground.y + 40, 0.3)
    edit((t) => t.sources.push(u))
    sel(id)
  }
  const num = s.sources.filter((a) => a.active).length
  return (
    <Fieldset
      title={'共存设备 · ' + num + ' / ' + s.sources.length + ' 启用'}
      action={
        <button
          className="link"
          disabled={!s.sources.length}
          onClick={() => edit((t) => t.sources.forEach((a) => (a.active = !num)))}
        >
          {num ? '全部关闭' : '全部启用'}
        </button>
      }
    >
      <p className="caption">
        按本地东、北、上坐标设置。默认独立突发，可导入实际活动区间。带内功率按频谱重叠、带外泄漏和接收选择性累计。
      </p>
      {!s.sources.length && <Notice>场景无共存设备，此时带内干扰为零。导入 I+N 的频段除外。</Notice>}
      {s.sources.map((x, i) => {
        const patch = (p: Partial<Source>) => edit((t) => Object.assign(t.sources[i], p))
        return (
          <div className={'well device' + (open === x.id ? ' active' : '')} key={x.id}>
            <div className="split">
              <button className="devicebtn" onClick={() => sel(open === x.id ? undefined : x.id)}>
                <Wifi color={x.active ? '#ed8a2a' : '#95a4b8'} />
                <b>{x.name}</b>
                <small>{x.center} MHz</small>
                {open === x.id ? <ChevronDown /> : <ChevronRight />}
              </button>
              <Switch
                value={x.active}
                title={x.active ? '开启' : '关闭'}
                onChange={(active) => patch({ active })}
              />
            </div>
            {open === x.id && (
              <>
                <label className="input">
                  <span>名称</span>
                  <input type="text" value={x.name} onChange={(e) => patch({ name: e.target.value })} />
                </label>
                <div className="fields three">
                  <Num title="东向 E" unit="m" value={x.x} onChange={(x) => patch({ x })} />
                  <Num title="北向 N" unit="m" value={x.y} onChange={(y) => patch({ y })} />
                  <Num title="高度" unit="m" value={x.z} onChange={(z) => patch({ z })} step={0.1} />
                </div>
                <div className="fields">
                  <Num
                    title="中心频率"
                    unit="MHz"
                    value={x.center}
                    onChange={(center) => patch({ center })}
                  />
                  <Num title="占用带宽" unit="MHz" value={x.bw} onChange={(bw) => patch({ bw })} />
                  <Num title="峰值 EIRP" unit="dBm" value={x.eirp} onChange={(eirp) => patch({ eirp })} />
                  <Num
                    title="占空比"
                    unit="%"
                    disabled={!!x.windows}
                    value={occupancy(x, duration(s)) * 100}
                    onChange={(v) => patch({ duty: v / 100 })}
                  />
                  <Num
                    title="平均 ON 时长"
                    unit="ms"
                    disabled={!!x.windows}
                    value={
                      x.windows ? (1000 * occupancy(x, duration(s)) * duration(s)) / x.windows.length : x.onMs
                    }
                    onChange={(onMs) => patch({ onMs })}
                  />
                  <Num
                    title="路径损耗指数"
                    value={x.exponent}
                    step={0.05}
                    onChange={(exponent) => patch({ exponent })}
                  />
                  <Num
                    title="墙体等附加损耗"
                    value={x.extraLoss}
                    unit="dB"
                    onChange={(extraLoss) => patch({ extraLoss })}
                  />
                  <Num
                    title="两侧总泄漏衰减"
                    value={x.leakageDb}
                    unit="dB"
                    onChange={(leakageDb) => patch({ leakageDb })}
                  />
                </div>
                <div className="split">
                  <div className="chips">
                    {[2412, 2437, 2462, 5785, 5825].map((center) => (
                      <button
                        key={center}
                        className={x.center === center ? 'active' : ''}
                        onClick={() => patch({ center })}
                      >
                        {center}
                      </button>
                    ))}
                  </div>
                  <IconBtn label={'删除 ' + x.name} onClick={() => edit((t) => t.sources.splice(i, 1))}>
                    <Trash2 />
                  </IconBtn>
                </div>
                <OnAir source={x} end={duration(s)} patch={patch} />
              </>
            )}
          </div>
        )
      })}
      <div className="row">
        <button className="btn soft" disabled={s.sources.length >= 16} onClick={() => add(2437)}>
          <Plus />
          2.4 GHz 设备
        </button>
        <button className="btn soft" disabled={s.sources.length >= 16} onClick={() => add(5785)}>
          <Plus />
          5.8 GHz 设备
        </button>
      </div>
      <Notice>
        相同频段的设备会改变带内干扰。跨 2.4 / 5.8 GHz
        的阻塞、互调与前端饱和未包含，强信号现场需补充接收机测试。
      </Notice>
    </Fieldset>
  )
}
function SceneSettings({ s, edit }: Block) {
  const [idx, setIdx] = useState(0)
  const [showObj, setShow] = useState(-1)
  const n = s.track.length,
    i = clamp(idx, 0, n - 1),
    p = s.track[i],
    last = s.track.at(-1)!
  const modify = (z: Partial<Waypoint>) => edit((t) => Object.assign(t.track[i], z))
  const [alt, setAlt] = useState(Math.round(p.z))
  const addObs = () => {
    const id = unique(
      s.obstacles.map((o) => o.id),
      'B',
    )
    edit((t) => t.obstacles.push(box(id, '建筑 ' + id, t.ground.x + 145, t.ground.y + 12, 32, 20, 26)))
    setShow(s.obstacles.length)
  }
  const obj = s.obstacles[showObj],
    b = obj ? bounds(obj.polygon) : null
  const mutate = (key: 'x' | 'y' | 'width' | 'length', v: number) =>
    edit((t) => {
      if (!b) return
      const o = t.obstacles[showObj]
      for (const p of o.polygon) {
        if (key === 'x') p.x += v - b.xmin
        if (key === 'y') p.y += v - b.ymin
        if (key === 'width') p.x = b.xmin + ((p.x - b.xmin) * Math.max(0.01, v)) / (b.xmax - b.xmin)
        if (key === 'length') p.y = b.ymin + ((p.y - b.ymin) * Math.max(0.01, v)) / (b.ymax - b.ymin)
      }
    })
  return (
    <>
      <Fieldset title="场景与地面站" sub="东为 x、北为 y，所有高度相对同一局部零面。底图仅为示意。">
        <label className="input">
          <span>场景名称</span>
          <input
            type="text"
            value={s.name}
            onChange={(e) => {
              const v = e.target.value
              edit((t) => (t.name = v))
            }}
          />
        </label>
        <div className="fields three">
          <Num title="地面站 E" unit="m" value={s.ground.x} onChange={(v) => edit((t) => (t.ground.x = v))} />
          <Num title="地面站 N" unit="m" value={s.ground.y} onChange={(v) => edit((t) => (t.ground.y = v))} />
          <Num
            title="天线高度"
            unit="m"
            step={0.1}
            value={s.ground.z}
            onChange={(v) => edit((t) => (t.ground.z = v))}
          />
        </div>
      </Fieldset>
      <Fieldset
        title={'飞行航线 · ' + n + ' 点'}
        action={<Tag tone="gray">{fmt(duration(s))} s</Tag>}
        sub="选取航点修改坐标及姿态。时刻之间做分段线性插值，航向按最短角度插值。"
      >
        <div className="row">
          <IconBtn label="上一航点" disabled={!i} onClick={() => setIdx(i - 1)}>
            <ChevronRight style={{ transform: 'rotate(180deg)' }} />
          </IconBtn>
          <select aria-label="航点" className="listpick" value={i} onChange={(e) => setIdx(+e.target.value)}>
            {s.track.map((w, j) => (
              <option key={j} value={j}>
                航点 {j + 1}　{w.t.toFixed(2)} s　高度 {fmt(w.z, 1)} m
              </option>
            ))}
          </select>
          <IconBtn label="下一航点" disabled={i === n - 1} onClick={() => setIdx(i + 1)}>
            <ChevronRight />
          </IconBtn>
        </div>
        <div className="well" key={i}>
          <div className="fields">
            <Num title="时刻" unit="s" value={p.t} disabled={i === 0} onChange={(t) => modify({ t })} />
            <Num title="高度" unit="m" value={p.z} onChange={(z) => modify({ z })} />
            <Num title="东向 E" unit="m" value={p.x} onChange={(x) => modify({ x })} />
            <Num title="北向 N" unit="m" value={p.y} onChange={(y) => modify({ y })} />
          </div>
          <div className="fields three">
            <Num title="偏航角" unit="°" value={p.yaw} onChange={(yaw) => modify({ yaw })} />
            <Num title="俯仰角" unit="°" value={p.pitch} onChange={(pitch) => modify({ pitch })} />
            <Num title="横滚角" unit="°" value={p.roll} onChange={(roll) => modify({ roll })} />
          </div>
          <div className="split">
            <span className="caption">
              {i > 0
                ? '上一段均速 ' + fmt(dist(p, s.track[i - 1]) / (p.t - s.track[i - 1].t)) + ' m/s'
                : '轨迹起点'}
            </span>
            <button
              className="link danger"
              disabled={i === 0 || n <= 2}
              onClick={() => {
                edit((t) => t.track.splice(i, 1))
                setIdx(i - 1)
              }}
            >
              <Trash2 />
              删除航点
            </button>
          </div>
        </div>
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              edit((t) => t.track.push({ ...last, t: last.t + 10, x: last.x + 60 }))
              setIdx(n)
            }}
          >
            <Plus />
            末尾追加
          </button>
          <button
            className="btn"
            disabled={i === n - 1}
            onClick={() => {
              const q = s.track[i + 1]
              edit((t) =>
                t.track.splice(i + 1, 0, {
                  ...p,
                  x: (p.x + q.x) / 2,
                  y: (p.y + q.y) / 2,
                  z: (p.z + q.z) / 2,
                  t: (p.t + q.t) / 2,
                }),
              )
              setIdx(i + 1)
            }}
          >
            <Plus />
            后插中点
          </button>
        </div>
        <div className="applyrow">
          <Num title="统一飞行高度" value={alt} onChange={setAlt} unit="m" />
          <button className="btn soft" onClick={() => edit((t) => t.track.forEach((p) => (p.z = alt)))}>
            应用到全部航点
          </button>
        </div>
      </Fieldset>
      <Fieldset
        title={'地物轮廓 · ' + s.obstacles.length}
        action={
          <button className="link" onClick={addObs}>
            <Plus />
            添加地物
          </button>
        }
        sub="高度为屋顶或冠层顶部高程。尺寸修改对不规则多边形做等轴向缩放。"
      >
        <select
          className="listpick"
          value={showObj}
          aria-label="选择地物"
          onChange={(e) => setShow(+e.target.value)}
        >
          <option value={-1}>选择要编辑的地物</option>
          {s.obstacles.map((x, j) => (
            <option key={x.id} value={j}>
              {x.name}　{fmt(x.height)} m
            </option>
          ))}
        </select>
        {obj && b && (
          <div className="well" key={obj.id}>
            <label className="input">
              <span>名称</span>
              <input
                type="text"
                value={obj.name}
                onChange={(e) => {
                  const v = e.target.value
                  edit((t) => (t.obstacles[showObj].name = v))
                }}
              />
            </label>
            <div className="fields">
              <Select
                title="类型"
                value={obj.kind}
                options={[
                  ['roof', '建筑'],
                  ['ridge', '山脊 / 台地'],
                  ['trees', '林带'],
                ]}
                onChange={(z) => edit((t) => (t.obstacles[showObj].kind = z))}
              />
              <Num
                title="顶部高度"
                value={obj.height}
                unit="m"
                onChange={(v) => edit((t) => (t.obstacles[showObj].height = v))}
              />
              <Num title="西南角 E" value={b.xmin} unit="m" onChange={(v) => mutate('x', v)} />
              <Num title="西南角 N" value={b.ymin} unit="m" onChange={(v) => mutate('y', v)} />
              <Num title="东西跨度" value={b.xmax - b.xmin} unit="m" onChange={(v) => mutate('width', v)} />
              <Num title="南北跨度" value={b.ymax - b.ymin} unit="m" onChange={(v) => mutate('length', v)} />
            </div>
            <button
              className="link danger"
              onClick={() => {
                edit((t) => t.obstacles.splice(showObj, 1))
                setShow(-1)
              }}
            >
              <Trash2 />
              删除当前地物
            </button>
          </div>
        )}
      </Fieldset>
    </>
  )
}
function ServiceSettings({ s, edit }: Block) {
  const q = s.service
  const patch = (p: Partial<Scenario['service']>) => edit((t) => Object.assign(t.service, p))
  return (
    <>
      <Fieldset title="业务模型" sub="定码率流入，按可用速率服务队列。显示过期数据比例和最老数据的排队时间。">
        <div className="fields">
          <Num
            title="下行视频码率"
            value={q.videoMbps}
            unit="Mbps"
            onChange={(videoMbps) => patch({ videoMbps })}
          />
          <Num
            title="上行控制负载"
            value={q.commandMbps}
            unit="Mbps"
            step={0.05}
            onChange={(commandMbps) => patch({ commandMbps })}
          />
          <Num
            title="队列时限"
            value={q.deadlineMs}
            unit="ms"
            onChange={(deadlineMs) => patch({ deadlineMs })}
          />
          <Num
            title="SINR 中断门限"
            value={q.threshold}
            unit="dB"
            onChange={(threshold) => patch({ threshold })}
          />
          <Num
            title="下行 TDD 时间占比"
            value={q.downShare * 100}
            unit="%"
            onChange={(v) => patch({ downShare: v / 100 })}
          />
          <Num
            title="时频资源利用率"
            value={q.overhead * 100}
            unit="%"
            onChange={(v) => patch({ overhead: v / 100 })}
          />
        </div>
        <div className="readline">
          <span>当前方向最大积压量</span>
          <b>{fmt((demand(s) * q.deadlineMs) / 1000, 3)} Mbit</b>
        </div>
      </Fieldset>
      <Fieldset
        title="因果选频与速率自适应"
        sub="用先前快照的有效 SINR 做指数平滑，按带宽和预测频谱效率比较，达到滞回差值并保持足够时长才切换。"
      >
        <div className="fields">
          <Num
            title="平滑时间常数"
            unit="ms"
            value={q.filterMs}
            onChange={(filterMs) => patch({ filterMs })}
          />
          <Num title="连续领先时间" unit="ms" value={q.holdMs} onChange={(holdMs) => patch({ holdMs })} />
          <Num
            title="速率比滞回"
            unit="dB"
            value={q.hysteresisDb}
            step={0.1}
            onChange={(hysteresisDb) => patch({ hysteresisDb })}
          />
          <Num title="切频中断" unit="ms" value={q.switchMs} onChange={(switchMs) => patch({ switchMs })} />
          <Num
            title="选档保守裕量"
            unit="dB"
            value={q.margin}
            step={0.5}
            onChange={(margin) => patch({ margin })}
          />
          <Num title="实现间隙" unit="dB" value={q.gapDb} step={0.5} onChange={(gapDb) => patch({ gapDb })} />
        </div>
      </Fieldset>
      <Fieldset title="单流调制编码假设" sub="以下为模型在 10% 块错误率下的参考门限，选档时额外保留裕量。">
        <table>
          <thead>
            <tr>
              <th>调制与码率</th>
              <th>bit/s/Hz</th>
              <th>门限 dB</th>
            </tr>
          </thead>
          <tbody>
            {MCS.map((m, i) => (
              <tr key={i}>
                <td>{m.label}</td>
                <td>{m.r}</td>
                <td>{fmt(threshold(i, q.gapDb))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Notice>
          自适应策略假设可并行获得两个频段的滞后质量估计，未仿真扫描开销、编解码器和私有协议。队列时限不等于玻璃到玻璃时延。
        </Notice>
      </Fieldset>
    </>
  )
}
export function Settings({
  ui,
  initial,
  sourceId,
  close,
}: {
  ui: UI
  initial: Panel
  sourceId?: string
  close: () => void
}) {
  const [s, set] = useState(() => structuredClone(ui.s)),
    [panel, change] = useState(initial)
  const body = useRef<HTMLDivElement>(null)
  const edit: Edit = (fn) =>
    set((old) => {
      const t = structuredClone(old)
      fn(t)
      return t
    })
  let issue = ''
  try {
    validate(s)
  } catch (err) {
    issue = (err as Error).message
  }
  const apply = () => {
    if (!issue) {
      ui.apply(s)
      close()
    }
  }
  return (
    <Modal
      title="仿真参数"
      close={close}
      drawer
      footer={
        <>
          {issue && (
            <div className="invalid" role="alert">
              {issue}
            </div>
          )}
          <div className="split">
            <button className="link" onClick={() => set(structuredClone(ui.s))}>
              <RotateCcw />
              还原当前配置
            </button>
            <div className="row">
              <button className="btn" onClick={close}>
                取消
              </button>
              <button className="btn primary" disabled={!!issue} onClick={apply}>
                <Check />
                应用并重算
              </button>
            </div>
          </div>
        </>
      }
    >
      <div className="configtabs">
        {tabs.map(([id, name, icon]) => (
          <button
            key={id}
            className={panel === id ? 'sel' : ''}
            onClick={() => {
              change(id)
              body.current?.scrollTo(0, 0)
            }}
          >
            {icon}
            {name}
          </button>
        ))}
      </div>
      <div className="modal-body" ref={body}>
        {panel === 'radio' ? (
          <RadioSettings s={s} edit={edit} />
        ) : panel === 'channel' ? (
          <Propagation s={s} edit={edit} />
        ) : panel === 'devices' ? (
          <SourceEditor s={s} edit={edit} sourceId={sourceId} />
        ) : panel === 'scene' ? (
          <SceneSettings s={s} edit={edit} />
        ) : (
          <ServiceSettings s={s} edit={edit} />
        )}
      </div>
    </Modal>
  )
}
