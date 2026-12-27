import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  RadioTower,
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  Database,
  Download,
  FileChartColumn,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  MapPinned,
  RotateCcw,
  ShieldX,
  SlidersHorizontal,
  Split,
  Waypoints,
  PanelTop,
  CheckCircle,
  Printer,
} from 'lucide-react'
import { context } from './engine/interference'
import {
  Scenario,
  Result,
  Policy,
  Direction,
  policies,
  duration,
  bandNames,
  demand,
  policyNames,
  modes,
} from './engine/types'
import { clamp } from './engine/math'
import { inspect } from './engine/simulation'
import { preset, presetNames, presetText } from './engine/presets'
import { validate } from './engine/validate'
import { resultCSV, compareCSV, summaryJSON, trackCSV } from './engine/exports'
import { geoExport } from './engine/data'
import {
  Page,
  Panel,
  UI,
  Seg,
  Pop,
  Modal,
  IconBtn,
  Busy,
  UploadButton,
  download,
  nameOf,
  task,
  fmt,
  pct,
  Notice,
} from './ui/common'
import { Desk, PlayControls } from './ui/Desk'
import { ChannelPage } from './ui/Channel'
import { Compare } from './ui/Compare'
import { DataPage } from './ui/Data'
import { Research } from './ui/Research'
import { Settings } from './ui/Settings'
import { O4Page } from './ui/O4'
import './styles.css'
import './o4.css'
const pages: [Page, string, React.ReactNode][] = [
  ['desk', '仿真工作台', <PanelTop />],
  ['channel', '信道剖析', <Activity />],
  ['compare', '实验对比', <ChartNoAxesCombined />],
  ['data', '数据校准', <Database />],
  ['o4', 'O4 实证', <RadioTower />],
  ['research', '方法与资料', <BookOpen />],
]
function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
        <defs>
          <linearGradient x1="0" x2="1" y1="1" y2="0" id="logo">
            <stop stopColor="#1749d8" />
            <stop offset="1" stopColor="#3688ff" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="11" fill="url(#logo)" />
        <path d="M5 28.7 17.1 8.6Q18.2 6.9 19.8 8.3L22.5 12 12.2 28.7Z" fill="white" />
        <path d="M20 21.6 24.5 14.8 35 28.7H27L24 24.1 21 28.7H15Z" fill="#c3e6ff" />
        <path d="M21 15.4 11.4 31.6 25.2 18.5Z" fill="white" />
      </svg>
      <div>
        <b>空链</b>
        <strong>AirLink</strong>
      </div>
    </div>
  )
}
function ExportMenu({ ui }: { ui: UI }) {
  const { s, r } = ui
  const name = nameOf(s)
  const save = (part: string, text: string) => {
    download(name + '-' + part, text)
    ui.notify('已生成 ' + part)
  }
  return (
    <Pop
      align="right"
      className="export"
      button={
        <>
          <Download size={16} />
          <span>导出</span>
          <ChevronDown size={13} />
        </>
      }
    >
      <button onClick={() => save('scenario.json', JSON.stringify(s, null, 2))}>
        <FileJson />
        完整场景 JSON
      </button>
      <button onClick={() => save(s.policy + '.csv', resultCSV(r, s))}>
        <FileSpreadsheet />
        逐时隙数据 CSV
      </button>
      <button onClick={() => save('policies.csv', compareCSV(r))}>
        <ChartNoAxesCombined />
        策略对比 CSV
      </button>
      <button onClick={() => save('summary.json', summaryJSON(s, r))}>
        <FileChartColumn />
        统计摘要 JSON
      </button>
      <hr />
      <button onClick={() => save('route.csv', trackCSV(s))}>
        <Waypoints />
        航迹 CSV
      </button>
      <button onClick={() => save('geometry.geojson', JSON.stringify(geoExport(s), null, 2))}>
        <MapPinned />
        地物与航线 GeoJSON
      </button>
      <hr />
      <button onClick={() => window.print()}>
        <Printer />
        打印实验报告 / PDF
      </button>
    </Pop>
  )
}
function PrintReport({ ui }: { ui: UI }) {
  const { s, r, f } = ui
  return (
    <article className="print-only">
      <Brand />
      <h1>{s.name} · 点对点链路仿真报告</h1>
      <p>
        {s.direction === 'down' ? '下行图传 · 飞行器至地面站' : '上行控制 · 地面站至飞行器'}　
        {policyNames[s.policy]}　{modes[s.channel.mode]}　步长 {s.stepMs} ms　种子 {s.seed}
      </p>
      <h2>01　全航程比较</h2>
      <p>
        时长 {duration(s).toFixed(2)} s　负载 {demand(s)} Mbps　中断门限 {s.service.threshold} dB　队列时限{' '}
        {s.service.deadlineMs} ms
      </p>
      <table>
        <thead>
          <tr>
            {['策略', 'P05 / dB', '中位 / dB', '中断率', '速率 / Mbps', '超时率', '切频次数'].map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {policies.map((policy) => {
            const a = r[policy].summary
            return (
              <tr key={policy}>
                <td>{policyNames[policy]}</td>
                <td>{fmt(a.p05, 2)}</td>
                <td>{fmt(a.median, 2)}</td>
                <td>{pct(a.outage, 2)}</td>
                <td>{fmt(a.meanRate, 2)}</td>
                <td>{pct(a.lost, 2)}</td>
                <td>{a.switched}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <h2>02　当前时刻</h2>
      <p>
        {f.t.toFixed(3)} s　{bandNames[f.band]}　斜距 {fmt(ui.p.range)} m　航高 {fmt(ui.p.z)} m　
        {ui.p.blocked ? 'NLoS' : 'LoS'}　{f.external ? '有外部输入' : '仿真'}
      </p>
      <p>
        S = {fmt(f.signal, 2)} dBm　I = {fmt(f.interference, 2)} dBm　N = {fmt(f.noise, 2)} dBm　SINR ={' '}
        {fmt(f.sinr, 2)} dB
      </p>
      <p>
        有效 SINR {fmt(f.effective)} dB　可用速率 {fmt(f.rate, 2)} Mbps　队龄 {fmt(f.delay)} ms　直达径多普勒{' '}
        {fmt(f.doppler)} Hz
      </p>
      <h2>03　配置与有效性</h2>
      {s.bands.map((b) => (
        <p key={b.center}>
          {b.center} MHz · 带宽 {b.bw} MHz · 发端 EIRP {s.direction === 'down' ? b.airEirp : b.groundEirp} dBm
          · 接收增益 {s.direction === 'down' ? b.groundGain : b.airGain} dBi · NF{' '}
          {s.direction === 'down' ? b.nfGround : b.nfAir} dB
        </p>
      ))}
      <p>
        {s.obstacles.length} 个地物 · {s.sources.filter((x) => x.active).length} 个启用的共存设备 ·{' '}
        {s.channel.bins} 个子带 · 天线噪声温度 {s.channel.noiseTemp} K
      </p>
      <p>
        中断按联合占用子时段计时。可用速率为假设的有效服务能力，超时率为队列中到期的比特比例，不等同于真实视频丢帧、返航或安全边界。功率以
        mW 求和，−∞ dBm 表示零。
      </p>
      {r.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      <p>
        可复核方法　ITU-R
        P.525-5、P.526-16、P.2040-4、P.372-18。参考公开设备范围，未取得或复现厂商私有算法。请另存完整场景 JSON
        和逐时隙 CSV。
      </p>
    </article>
  )
}
function App() {
  const [page, setPage0] = useState<Page>(
    location.hash === '#o4' ||
      (!location.hash && document.querySelector('meta[name="airlink-start"][content="o4"]'))
      ? 'o4'
      : 'desk',
  )
  const [state, set] = useState<{ s: Scenario; r: Result } | null>(null),
    [loading, setLoad] = useState(true)
  const [revision, bump] = useState(0)
  const [error, fail] = useState('')
  const [k, setK] = useState(0),
    [playing, playSet] = useState(false),
    [speed, setSpeed] = useState(2)
  const [panel, showPanel] = useState<{ id: Panel; sourceId?: string } | null>(null)
  const [importer, setImporter] = useState(false)
  const [toast, setToast] = useState({ msg: '', error: false })
  const cancel = useRef<() => void>(() => {}),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [undo, setUndo] = useState<{ s: Scenario; t: number }[]>([])
  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast({ msg: '', error: false }), error ? 6300 : 3200)
  }, [])
  const current = useRef({ state, k })
  current.current = { state, k }
  const apply = useCallback(
    (s: Scenario, at?: number, saveHistory = true) => {
      try {
        validate(s)
      } catch (e) {
        notify((e as Error).message, true)
        return
      }
      const old = current.current
      const time = at ?? old.state?.r.path[old.k]?.t ?? 30
      cancel.current()
      playSet(false)
      setLoad(true)
      fail('')
      cancel.current = task<Result>(
        { kind: 'run', s },
        (r) => {
          if (saveHistory && old.state) {
            const z = old.state
            setUndo((u) => [...u.slice(-9), { s: z.s, t: z.r.path[old.k].t }])
          }
          bump((v) => v + 1)
          set({ s, r })
          setK(clamp(Math.round((time * 1000) / s.stepMs), 0, r.path.length - 1))
          setLoad(false)
        },
        (e) => {
          setLoad(false)
          fail(e)
          notify(e, true)
        },
      )
    },
    [notify],
  )
  useEffect(() => {
    apply(preset(), 30)
    return () => cancel.current()
  }, [])
  const setPage = useCallback((x: Page) => {
    playSet(false)
    setPage0(x)
    window.scrollTo(0, 0)
  }, [])
  const setPolicy = useCallback((policy: Policy) => {
    set((old) => (old ? { s: { ...old.s, policy }, r: old.r } : null))
  }, [])
  const settings = useCallback((id: Panel, sourceId?: string) => {
    playSet(false)
    showPanel({ id, sourceId })
  }, [])
  const seek = useCallback((v: number) => {
    playSet(false)
    setK(clamp(Math.round(v), 0, (current.current.state?.r.path.length ?? 1) - 1))
  }, [])
  const play = useCallback(() => {
    if (current.current.k >= (current.current.state?.r.path.length ?? 1) - 1) setK(0)
    playSet((x) => !x)
  }, [])
  useEffect(() => {
    if (!playing || !state) return
    let id = 0,
      last = 0
    const first = performance.now(),
      j = current.current.k
    function tick(t: number) {
      if (t - last > 43) {
        last = t
        // A frame can be timestamped just before this effect began.
        const idx = j + Math.floor((Math.max(0, t - first) * speed) / state!.s.stepMs)
        setK(Math.min(idx, state!.r.path.length - 1))
        if (idx >= state!.r.path.length - 1) {
          playSet(false)
          return
        }
      }
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, speed, state])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        panel ||
        importer ||
        loading ||
        document.querySelector('dialog[open]') ||
        !['desk', 'channel'].includes(page) ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return
      if ((e.target as HTMLElement).closest('input,select,button,textarea,a,[contenteditable]')) return
      if (e.key === ' ') {
        e.preventDefault()
        play()
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        seek(
          current.current.k +
            (e.key === 'ArrowRight' ? 1 : -1) *
              (e.shiftKey ? Math.max(1, Math.round(1000 / (state?.s.stepMs ?? 20))) : 1),
        )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel, importer, loading, page, play, seek, state])
  const ctx = useMemo(() => (state ? context(state.s) : null), [state?.r])
  const ctrl: PlayControls = { playing, speed, setSpeed, play, pause: () => playSet(false) }
  const frame = state?.r[state.s.policy].frames[k]
  const snap = useMemo(
    () => (state && frame && ctx ? inspect(state.s, frame.band, frame.t, ctx) : null),
    [frame, ctx, state],
  )
  if (!state || !frame || !snap)
    return (
      <div className="opening">
        <Brand />
        {!error ? (
          <Busy label="正在生成双频信道快照" />
        ) : (
          <>
            <Notice warn>{error}</Notice>
            <button className="btn" onClick={() => apply(preset())}>
              重新加载
            </button>
          </>
        )}
      </div>
    )
  const { s, r } = state
  const ui: UI = {
    s,
    r,
    k,
    revision,
    series: r[s.policy],
    f: frame,
    p: r.path[k],
    snap,
    apply,
    settings,
    setPage,
    seek,
    setPolicy,
    notify,
    busy: loading,
  }
  const loadScenario = (text: string) => {
    try {
      const scenario = JSON.parse(text) as Scenario
      validate(scenario)
      apply(scenario, 0)
      setImporter(false)
      setPage('desk')
    } catch (e) {
      window.alert('导入失败：' + (e as Error).message)
    }
  }
  return (
    <>
      <div className="app">
        <header className="topnav">
          <div className="wrap">
            <button className="homebrand" onClick={() => setPage('desk')} aria-label="空链工作台">
              <Brand />
            </button>
            <nav>
              {pages.map(([id, label, icon]) => (
                <button
                  key={id}
                  className={page === id ? 'selected' : ''}
                  aria-current={page === id ? 'page' : undefined}
                  onClick={() => setPage(id)}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </nav>
            <div className="headright">
              <span className="local" title="本地仿真，输入只在当前浏览器内存中处理">
                <i />
                本地计算
              </span>
              <button
                className="btn import"
                onClick={() => {
                  playSet(false)
                  setImporter(true)
                }}
              >
                <FolderOpen />
                <span>导入</span>
              </button>
              <ExportMenu ui={ui} />
            </div>
          </div>
        </header>
        <main className="wrap">
          {page !== 'research' && page !== 'o4' && (
            <div className="toolbar">
              <Pop
                className="scenario"
                button={
                  <>
                    <MapPinned size={21} />
                    <b>{s.name}</b>
                    <ChevronDown size={16} />
                  </>
                }
              >
                <div className="menu-title">示例场景 · 载入将替换当前配置</div>
                {presetNames.map((label, j) => (
                  <button
                    key={j}
                    onClick={() => {
                      apply(preset(j), [30, 17, 25, 34, 30, 8][j])
                      setPage('desk')
                    }}
                  >
                    <div>
                      <b>{label}</b>
                      <small>{presetText[j]}</small>
                    </div>
                    {s.name === label && <Check />}
                  </button>
                ))}
              </Pop>
              <div className="divider" />
              <Seg<Direction>
                title="通信方向"
                options={[
                  [
                    'down',
                    <>
                      <ArrowDown />
                      下行图传
                    </>,
                  ],
                  [
                    'up',
                    <>
                      <ArrowUp />
                      上行控制
                    </>,
                  ],
                ]}
                value={s.direction}
                onChange={(direction) => {
                  if (direction !== s.direction) apply({ ...s, direction })
                }}
              />
              <Seg<Policy>
                title="选频策略"
                options={[
                  ['low', '2.4 GHz'],
                  ['high', '5.8 GHz'],
                  [
                    'auto',
                    <>
                      <Split />
                      双频自适应
                    </>,
                  ],
                ]}
                value={s.policy}
                onChange={setPolicy}
              />
              <div className="tools">
                {undo.length > 0 && (
                  <IconBtn
                    label="撤销上次场景更改"
                    className="undo"
                    onClick={() => {
                      const old = undo.at(-1)!
                      apply(old.s, old.t, false)
                      setUndo(undo.slice(0, -1))
                    }}
                  >
                    <RotateCcw />
                  </IconBtn>
                )}
                <button className="btn settings" onClick={() => settings('radio')}>
                  <SlidersHorizontal />
                  参数设置
                </button>
              </div>
            </div>
          )}
          {error && <Notice warn>{error}</Notice>}
          {page === 'desk' ? (
            <Desk ui={ui} ctrl={ctrl} />
          ) : page === 'channel' ? (
            <ChannelPage ui={ui} ctrl={ctrl} />
          ) : page === 'compare' ? (
            <Compare ui={ui} />
          ) : page === 'data' ? (
            <DataPage ui={ui} />
          ) : page === 'o4' ? (
            <O4Page ui={ui} />
          ) : (
            <Research ui={ui} />
          )}
          <div className="appfooter">
            <span>AirLink 1.2 · 无人机点对点图传仿真</span>
            <span>工程估算　/　非厂商实机性能承诺</span>
          </div>
        </main>
        {panel && (
          <Settings ui={ui} initial={panel.id} sourceId={panel.sourceId} close={() => showPanel(null)} />
        )}
        {importer && (
          <Modal title="导入本地数据" close={() => setImporter(false)}>
            <div className="modal-body stack">
              <Notice>
                所有数据仅在当前浏览器内处理。导入完整场景将替换配置，离开前可导出 JSON 保存更改。
              </Notice>
              <UploadButton
                title="选择 AirLink 场景 JSON"
                accept=".json"
                className="btn primary"
                onFile={loadScenario}
                id="scenario-file"
              />
              <button
                className="btn"
                onClick={() => {
                  setImporter(false)
                  setPage('data')
                }}
              >
                <Database />
                导入航迹、地物、信道或测量数据
              </button>
            </div>
          </Modal>
        )}
        {loading && (
          <div className="blocking">
            <div>
              <Busy label="正在重算双频链路" />
              <button
                className="link"
                onClick={() => {
                  cancel.current()
                  setLoad(false)
                }}
              >
                取消
              </button>
            </div>
          </div>
        )}
        {toast.msg && (
          <div role="status" className={'toast' + (toast.error ? ' error' : '')}>
            {toast.error ? <ShieldX /> : <CheckCircle />}
            {toast.msg}
          </div>
        )}
      </div>
      <PrintReport ui={ui} />
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
