import { plannedFields, notesKeys, checkEvidence } from '../o4/roster'
import { validateNotice } from '../o4/notice'
import { videoSummary, videoCsv } from './summary'
import { csv } from '../engine/data'
import { columns, clockFit, cleanKey, rows, checkNumber, type EventName, type Stamp } from '../o4/records'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const val = (id: string) => el<HTMLInputElement>(id).value
const set = (id: string, v: string | number) => {
  el<HTMLInputElement>(id).value = String(v)
}
const hide = (id: string, b: boolean) => {
  el(id).hidden = b
}
const txt = (id: string, v: string) => {
  el(id).textContent = v
}
const msg = (v: string) => {
  txt('msg', v)
  hide('msg', !v)
}
const fmt = (v: number) => +v.toFixed(3)
function act(fn: () => unknown) {
  return () => {
    msg('')
    try {
      fn()
    } catch (e) {
      msg((e as Error).message)
    }
  }
}
const click = (id: string, fn: () => unknown) => el(id).addEventListener('click', act(fn))
function save(key: string, body: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(
    new Blob([body], { type: key.endsWith('csv') ? 'text/csv;charset=utf-8' : 'application/json' }),
  )
  a.download = key
  a.href = url
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 6000)
}
function file(id: string, read: (t: string) => void) {
  const input = el<HTMLInputElement>(id)
  input.onchange = async () => {
    const f = input.files?.[0]
    input.value = ''
    if (!f) return
    try {
      msg('')
      if (f.size > 10e6) throw Error('进度或标注文件超过 10 MB。')
      read(await f.text())
    } catch (e) {
      msg((e as Error).message)
    }
  }
}
let view = 'target'
const clock = el<HTMLCanvasElement>('clock')
const g = clock.getContext('2d')!
let start = -1,
  running = false,
  frame = 0,
  miss = 0
// 24 cells: 1, twenty Gray-code bits MSB first, even parity of data,
// fixed 0 and fixed 1. Bottom row is the full complement.
function draw(ms: number) {
  const t = Math.floor(ms * 0.06) % 1048576
  const gray = t ^ (t >>> 1)
  const bits = [1]
  let parity = 0
  for (let j = 19; j >= 0; j--) {
    const b = (gray >>> j) & 1
    bits.push(b)
    parity ^= b
  }
  bits.push(parity, 0, 1)
  g.fillStyle = '#09162a'
  g.fillRect(0, 0, 1440, 810)
  const text = (s: string, x: number, y: number, style: string, c = '#fcfdff') => {
    g.font = style
    g.fillStyle = c
    g.fillText(s, x, y)
  }
  text('AIRLINK     /     OPTICAL REFERENCE', 72, 76, 'bold 27px sans-serif', '#8da9cf')
  text(
    running ? 'RUN   •   ' + String(t).padStart(7, '0') : 'STANDBY',
    1040,
    76,
    'bold 29px monospace',
    '#5fe5cf',
  )
  const sec = Math.floor(ms / 1000),
    two = (x: number) => String(x).padStart(2, '0')
  text(
    two(Math.floor(sec / 3600)) +
      ':' +
      two(Math.floor(sec / 60) % 60) +
      ':' +
      two(sec % 60) +
      '.' +
      String(Math.floor(ms) % 1000).padStart(3, '0'),
    75,
    272,
    'bold 164px monospace',
  )
  // Symbol strip occupies [72,1368) × [343,505) in the reference.
  for (let j = 0; j < 24; j++)
    for (let z = 0; z < 2; z++) {
      g.fillStyle = bits[j] !== z ? '#fff' : '#000'
      g.fillRect(72 + j * 54, 343 + z * 81, 54, 81)
    }
  g.fillStyle = '#253c60'
  g.fillRect(72, 590, 1296, 90)
  for (let j = 0; j < 24; j++) {
    const x = 72 + j * 54
    if ((j + Math.floor(t / 3)) % 4 === 0) {
      g.fillStyle = '#4d7bf2'
      g.fillRect(x, 590, 53, 90)
    }
  }
  const x = 72 + ((ms % 3900) / 3900) * 1236
  g.fillStyle = '#52e6c3'
  g.fillRect(x, 567, 60, 136)
  text('60 TICKS / S      •      GRAY 20 + PARITY', 72, 764, '26px monospace', '#a3bbd5')
  text('DIRECT VIEW  +  RC 2', 1013, 764, '26px monospace', '#a3bbd5')
}
function animate(ts: number) {
  if (!running) return
  if (start < 0) start = ts
  const old = frame
  frame = ts - start
  if (frame - old > 50) miss++
  draw(frame)
  txt('state', '计时 ' + (frame / 1000).toFixed(1) + ' s　·　刷新间隔超过 50 ms 共 ' + miss + ' 次')
  requestAnimationFrame(animate)
}
function pause() {
  running = false
  txt('start', '重新开始')
  txt('state', '已暂停 · 请勿将这一段标为卡顿')
}
click('start', () => {
  if (running) {
    pause()
    return
  }
  start = -1
  frame = miss = 0
  running = true
  txt('start', '暂停标尺')
  requestAnimationFrame(animate)
})
click('full', () => {
  if (clock.requestFullscreen)
    clock.requestFullscreen().catch(() => msg('浏览器未允许全屏，可用窗口最大化。'))
  else msg('此浏览器不支持画布全屏，可用窗口最大化。')
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running) pause()
})
draw(0)

type Ann = { a: number; b: number; k: EventName; review: 'confirmed' | 'uncertain' }
const captions: Record<EventName, string> = {
  freeze: '卡顿',
  artifact: '花屏',
  video_down: '图传中断',
  rc_lost: '遥控失联',
  unknown: '无法判定',
}
const notes: Record<EventName, string> = {
  freeze:
    '连续至少 250 ms 未出现新画面。须确认直视源仍有运动、录像无掉帧。起点记第一次应更新却未更新的时刻。',
  artifact: '出现局部马赛克、条带或画块破损。对照原始场景或机内录像，排除运动模糊、遮挡和二次录屏压缩。',
  video_down:
    '有明确图传断开提示或独立视频传输中断证据。黑屏或长静帧本身不足以确认，恢复点以新画面重新连续出现为准。',
  rc_lost: '遥控链路明确失联，单独登记。避免从返航、信号格数或视频停顿推断。',
  unknown: '录屏中断、时间跳变、画面被遮挡、源画面不更新或证据冲突时，屏蔽整个不可判定区间。',
}
const warningDone = el<HTMLInputElement>('warningDone')
let nativeTimes: number[] = []
let anns: Ann[] = [],
  sync: Stamp[] = [],
  editing = -1,
  dirty = false
const video = el<HTMLVideoElement>('video')
const stamp = () => fmt(video.currentTime * 1000)
const duration = () => (Number.isFinite(video.duration) ? fmt(video.duration * 1000) : 0)
const run = () => cleanKey(val('run').trim(), 'run_id')
function seek(t: number) {
  if (!duration()) throw Error('请先载入对应录像。')
  video.pause()
  video.currentTime = Math.max(0, Math.min(duration(), t)) / 1000
}
function toggle() {
  if (!duration()) throw Error('请先载入录像。')
  if (!video.paused) video.pause()
  else video.play().catch(() => msg('录像无法播放，请检查浏览器视频编码支持。'))
}
function cursor() {
  const t = stamp()
  set('seek', t)
  txt('now', t.toFixed(1) + ' ms')
  el('cursor').style.left = (duration() ? (t / duration()) * 100 : 0) + '%'
  if (!video.paused) requestAnimationFrame(cursor)
}
function change(key: string) {
  if (key !== 'target' && running) pause()
  if (key !== 'review') video.pause()
  view = key
  for (const button of document.querySelectorAll<HTMLButtonElement>('#tabs button')) {
    const id = button.dataset.v!
    button.classList.toggle('sel', key === id)
    hide(id, key !== id)
  }
  if (key === 'info') set('f_run_id', val('run'))
  msg('')
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#tabs button'))
  b.onclick = () => change(b.dataset.v!)
click('toInfo', () => change('info'))
click('play', toggle)
function advance(delta: number) {
  seek(stamp() + (delta * 1000) / +val('cameraFps'))
}
click('prev', () => advance(-1))
click('next', () => advance(1))
video.onplay = () => {
  txt('play', '暂停')
  cursor()
}
video.onpause = () => {
  txt('play', '播放')
  cursor()
}
video.onseeked = cursor
el('seek').oninput = act(() => seek(+val('seek')))
let videoURL = '',
  identity = '',
  loadSequence = 0
// Local mix-up guard. No filename persisted. The partial fingerprint
// detects common mistakes but cannot authenticate the complete recording.
async function identify(f: File) {
  const n = Math.min(65536, f.size),
    size = String(f.size),
    m = Math.floor((f.size - n) / 2)
  if (!globalThis.crypto?.subtle) return size
  const bytes = await new Blob([f.slice(0, n), f.slice(m, m + n), f.slice(f.size - n)]).arrayBuffer()
  return (
    size +
    '-' +
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('')
  )
}
function compatible(a: string, b: string) {
  return !a || !b || (a.includes('-') && b.includes('-') ? a === b : a.split('-')[0] === b.split('-')[0])
}
el<HTMLInputElement>('videoInput').onchange = async () => {
  const input = el<HTMLInputElement>('videoInput'),
    f = input.files?.[0]
  input.value = ''
  if (!f) return
  const ticket = ++loadSequence
  try {
    const key = await identify(f)
    if (ticket !== loadSequence) return
    if (
      identity &&
      !compatible(identity, key) &&
      (anns.length ||
        sync.length ||
        nativeTimes.length ||
        warningDone.checked ||
        el<HTMLInputElement>('reviewed').checked ||
        Object.keys(rois).length ||
        Object.values(fieldNotes()).some(Boolean))
    )
      throw Error('此录像和已有记录不匹配。请保存当前进度，再在新窗口复核另一份文件。')
    const certain = key.includes('-') && identity === key
    if (
      !certain &&
      (anns.length || sync.length || nativeTimes.length || warningDone.checked) &&
      !confirm('无法自动核实同一份录像。请确认属于同一场次且时间基准不变。')
    )
      return
    if (!certain) {
      madeChange()
      warningDone.checked = false
    }
    identity = key
    if (videoURL) URL.revokeObjectURL(videoURL)
    videoURL = URL.createObjectURL(f)
    video.src = videoURL
    txt('mediaLabel', f.name)
    msg(key.includes('-') ? '' : '本环境只核对文件大小。请人工确认原片与场次。')
  } catch (e) {
    msg((e as Error).message)
  }
}
video.onloadedmetadata = () => {
  el<HTMLInputElement>('seek').max = String(duration())
  hide('empty', true)
  el('viewport').classList.add('loaded')
  txt('len', '/ ' + (duration() / 1000).toFixed(2) + ' s')
  cursor()
  set('f_duration_ms', duration())
  render()
}
video.onerror = () => {
  identity = ''
  madeChange()
  msg('浏览器无法解码此文件。请用保留原始时间戳和帧率的兼容副本进行复核。')
}
function mark(id: string) {
  if (!duration()) throw Error('请先载入录像。')
  video.pause()
  set(id, stamp())
}
click('markA', () => mark('a'))
click('markB', () => mark('b'))
click('syncMark', () => mark('videoMs'))
click('captureWarning', () => mark('warningMs'))
click('addWarning', () => {
  if (!duration()) throw Error('请先载入原片。')
  const t = checkNumber(val('warningMs'), '提示时间 ms', 0, duration())
  const times = [...nativeTimes, t].sort((a, b) => a - b)
  validateNotice({ reviewed: false, times_ms: times }, duration())
  nativeTimes = times
  warningDone.checked = false
  set('warningMs', '')
  dirty = true
  render()
})
warningDone.onchange = () => {
  dirty = true
}
document.addEventListener('keydown', (e) => {
  if (
    view !== 'review' ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    /INPUT|SELECT|BUTTON|TEXTAREA/.test((e.target as HTMLElement)?.tagName)
  )
    return
  const fn: Record<string, () => unknown> = {
    ' ': toggle,
    '[': () => mark('a'),
    ']': () => mark('b'),
    ArrowLeft: () => advance(-1),
    ArrowRight: () => advance(1),
  }
  if (Object.hasOwn(fn, e.key)) {
    e.preventDefault()
    act(fn[e.key])()
  }
})
const chooseKind = () => txt('criterion', notes[val('kind') as EventName])
el('kind').onchange = chooseKind
chooseKind()
function madeChange() {
  dirty = true
  el<HTMLInputElement>('reviewed').checked = false
}
function cancelEdit() {
  editing = -1
  set('a', '')
  set('b', '')
  set('status', 'uncertain')
  txt('add', '添加事件')
  hide('cancel', true)
}
click('cancel', cancelEdit)
function checkAnn(a: Ann) {
  if (
    !Object.hasOwn(captions, a.k) ||
    !['confirmed', 'uncertain'].includes(a.review) ||
    !Number.isFinite(a.a) ||
    a.a < 0 ||
    !Number.isFinite(a.b) ||
    a.b <= a.a ||
    a.b > (duration() || 14400000) + 0.01
  )
    throw Error('请检查事件类型、复核状态和非空时间区间。')
  if (a.k === 'freeze' && a.review === 'confirmed' && a.b - a.a < 249.9999)
    throw Error('已确认的卡顿须至少 250 ms。')
  return a
}
click('add', () => {
  const a = checkAnn({
    a: checkNumber(val('a'), '起点', 0, 14400000),
    b: checkNumber(val('b'), '终点', 0, 14400000),
    k: val('kind') as EventName,
    review: val('status') as Ann['review'],
  })
  if (editing >= 0) anns[editing] = a
  else anns.push(a)
  cancelEdit()
  madeChange()
  render()
})
click('addSync', () => {
  const v = checkNumber(val('videoMs'), '直视标记', 0, duration() || 14400000),
    r = checkNumber(val('rfMs'), '记录仪时刻', -86400000, 86400000)
  if (sync.some((a) => a.v === v)) throw Error('该时刻已有标记。')
  sync.push({ v, r })
  madeChange()
  set('videoMs', '')
  set('rfMs', '')
  render()
})

function entry(target: string, text: string, buttons: [string, () => void][]) {
  const div = document.createElement('div')
  div.className = 'entry'
  const span = document.createElement('span')
  span.textContent = text
  div.append(span)
  for (const [name, fn] of buttons) {
    const b = document.createElement('button')
    b.textContent = name
    b.onclick = act(fn)
    div.append(b)
  }
  el(target).append(div)
}
function render() {
  updateVideo()
  for (const k of ['annList', 'syncList', 'marks', 'warningList']) el(k).replaceChildren()
  nativeTimes.forEach((t, j) =>
    entry('warningList', '弱图传提示　' + fmt(t) + ' ms', [
      ['定位', () => seek(t)],
      [
        '删除',
        () => {
          nativeTimes.splice(j, 1)
          warningDone.checked = false
          dirty = true
          render()
        },
      ],
    ]),
  )
  txt('count', anns.length + ' 段 · 待复核 ' + anns.filter((x) => x.review === 'uncertain').length)
  anns.forEach((a, j) => {
    entry(
      'annList',
      captions[a.k] + (a.review === 'confirmed' ? '' : ' · 待核') + '　' + fmt(a.a) + '–' + fmt(a.b) + ' ms',
      [
        ['定位', () => seek(a.a - 100)],
        [
          '修改',
          () => {
            set('a', a.a)
            set('b', a.b)
            set('kind', a.k)
            set('status', a.review)
            chooseKind()
            editing = j
            txt('add', '保存修改')
            hide('cancel', false)
          },
        ],
        [
          '删除',
          () => {
            anns.splice(j, 1)
            cancelEdit()
            madeChange()
            render()
          },
        ],
      ],
    )
    if (duration()) {
      const s = document.createElement('span')
      s.style.left = (a.a / duration()) * 100 + '%'
      s.style.width = ((a.b - a.a) / duration()) * 100 + '%'
      s.style.background = a.review === 'uncertain' ? '#ec923a' : '#3376f4'
      el('marks').append(s)
    }
  })
  sync.sort((a, b) => a.v - b.v)
  sync.forEach((s, j) =>
    entry('syncList', s.v + ' ms → ' + s.r + ' ms', [
      ['定位', () => seek(s.v)],
      [
        '删除',
        () => {
          sync.splice(j, 1)
          madeChange()
          render()
        },
      ],
    ]),
  )
  try {
    const c = clockFit(sync, Number(val('f_sync_error_ms')) || 0)
    txt(
      'syncText',
      'RF = ' +
        c.slope.toFixed(8) +
        ' × 视频 + ' +
        fmt(c.offset) +
        ' ms　·　最大残差 ' +
        fmt(c.residual) +
        ' ms。' +
        (duration() && sync.at(-1)!.v - sync[0].v < 0.8 * duration()
          ? '标记未覆盖 80% 时长。'
          : '请另计标记读取误差。'),
    )
  } catch (e) {
    txt('syncText', (e as Error).message)
  }
}
click('annExport', () => {
  const id = run()
  anns.forEach(checkAnn)
  save(
    'events.csv',
    csv([
      columns.events.split(','),
      ...[...anns].sort((a, b) => a.a - b.a).map((a) => [id, a.a, a.b, a.k, a.review]),
    ]),
  )
})
click('syncExport', () => {
  const id = run()
  save('sync.csv', csv([columns.sync.split(','), ...sync.map((s) => [id, s.v, s.r])]))
})
function imported(text: string, table: 'events' | 'sync') {
  const id = run(),
    data = rows(text, table, true)
  if (data.some((a) => a.run_id !== id)) throw Error('请使用只含当前场次 ' + id + ' 的表。')
  const read = (x: string) => checkNumber(x, '标注时间', -86400000, 86400000)
  if (table === 'events') {
    const items = data.map((a) =>
      checkAnn({
        a: read(a.start_video_ms),
        b: read(a.end_video_ms),
        k: a.event as EventName,
        review: a.review as Ann['review'],
      }),
    )
    if (anns.length && !confirm('确认以导入表替换此窗口的事件？')) return
    anns = items
  } else {
    const list = data.map((a) => ({
      v: checkNumber(a.video_ms, '视频时间', 0, duration() || 14400000),
      r: read(a.rf_ms),
    }))
    if (sync.length && !confirm('确认替换当前同步标记？')) return
    sync = list
  }
  cancelEdit()
  madeChange()
  render()
}
file('annImport', (t) => imported(t, 'events'))
file('syncImport', (t) => imported(t, 'sync'))

type Field = [string, string, string[]?]
const fields: Record<string, Field> = {
  run_id: ['场次 ID', 'A001'],
  block_id: ['同站同日分组', ''],
  split: ['预设分区', 'pilot', ['pilot', 'train', 'cal', 'test']],
  site_id: ['站点别名', ''],
  date: ['采集日期', ''],
  aircraft: ['飞机', 'Air3S', ['Air3', 'Air3S']],
  air_fw: ['飞机固件', ''],
  rc_fw: ['RC 2 固件', ''],
  fly_version: ['DJI Fly 版本', ''],
  region: ['区域配置', 'SRRC', ['SRRC', 'FCC', 'CE', 'MIC', 'other']],
  profile_id: ['试验方案或设置代号', ''],
  monitor: ['射频口径', 'video_only', ['video_only', 'background', 'observer', 'bench']],
  enhanced_4g: ['增强图传 4G', 'unknown', ['unknown', 'off', 'on']],
  mode: ['选频模式', 'fixed', ['fixed', 'auto']],
  fps: ['实时画面 fps', '30', ['30', '60']],
  duration_ms: ['视频时长 ms', ''],
  s_error_db: ['S 误差上界 dB', ''],
  d_error_db: ['I+N 误差上界 dB', ''],
  n_error_db: ['N 误差上界 dB', ''],
  sync_error_ms: ['标记读取上界 ms', ''],
}
const labels: Record<string, string> = {
  pilot: '试采（不训练）',
  train: '训练',
  cal: '选阈值',
  test: '最后盲测',
  video_only: '仅画面复核',
  background: '仅独立背景，未测 S',
  observer: '独立旁路观测',
  bench: '校准参考台架',
  fixed: '固定频点',
  auto: '自动选频',
  unknown: '未核对',
  off: '已确认关闭或未安装',
  on: '启用增强图传',
}
for (const [k, [label, v, opts]] of Object.entries(fields)) {
  const l = document.createElement('label')
  l.textContent = label
  const x = document.createElement(opts ? 'select' : 'input')
  if (x instanceof HTMLSelectElement)
    for (const s of opts!) {
      x.add(new Option(labels[s] || s, s))
    }
  else if (x instanceof HTMLInputElement) {
    if (k === 'date') x.type = 'date'
    if (/_db$|_ms$/.test(k)) {
      x.type = 'number'
      x.step = 'any'
      x.min = '0'
    }
  }
  x.id = 'f_' + k
  x.value = v
  l.append(x)
  el('fields').append(l)
  x.oninput = () => {
    dirty = true
    if (k === 'run_id') set('run', x.value)
    if (k === 'monitor') formNote()
    if (k === 'sync_error_ms') render()
    if (k === 'duration_ms') updateVideo()
  }
}
el('run').oninput = () => {
  set('f_run_id', val('run'))
  dirty = true
}
el('reviewed').onchange = () => {
  dirty = true
  updateVideo()
}
function updateVideo() {
  try {
    if (!el<HTMLInputElement>('reviewed').checked) {
      txt('videoTotals', '完整复核后可导出画面故障次数及时长，不要求 RF 记录。')
      return
    }
    const x = videoSummary(anns, +val('f_duration_ms')),
      a = x.results[4]
    txt(
      'videoTotals',
      '可判定 ' +
        (x.known / 1000).toFixed(2) +
        ' 秒，任一图传画面异常占 ' +
        (a.fraction * 100).toFixed(2) +
        '%。同类事件相隔 500 ms 以内合并计次，时长去重且扣除未知段。遥控失联单列。',
    )
  } catch (e) {
    txt('videoTotals', (e as Error).message)
  }
}
click('videoSummary', () => {
  const ms = +val('f_duration_ms')
  if (duration() && Math.abs(duration() - ms) > 0.02) throw Error('请先取当前录像时长。')
  save('video-summary.csv', videoCsv(anns, ms, run(), el<HTMLInputElement>('reviewed').checked))
})
function formNote() {
  const bg = val('f_monitor') === 'background'
  el<HTMLInputElement>('f_s_error_db').disabled = bg
  if (bg) set('f_s_error_db', '')
  txt(
    'formNote',
    bg
      ? '仅背景模式不提供 S 或 SINR，要求分离本机能量的独立 I+N。signal_dbm 与 s_error_db 均留空。'
      : val('f_monitor') === 'video_only'
        ? '仅画面复核可保存进度、导出 events.csv 和同步表。不生成 RF 风险训练记录。'
        : '四项误差上界应来自仪器、时钟和重复测量记录。请保存试验方案，并在登记表中填写对应代号。',
  )
}
formNote()
function meta() {
  return Object.fromEntries(Object.keys(fields).map((k) => [k, val('f_' + k).trim()]))
}
click('syncForm', () => {
  if (!duration()) throw Error('请先载入录像。')
  set('f_duration_ms', duration())
  dirty = true
  updateVideo()
})
click('runExport', () => {
  const data = meta()
  if (duration() && Math.abs(duration() - Number(data.duration_ms)) > 0.02)
    throw Error('录像时长与登记值不一致。请先取当前录像时长。')
  if (!/^\d{4}-\d\d-\d\d$/.test(data.date) && data.monitor !== 'video_only') throw Error('请填写采集日期。')
  if (data.monitor === 'video_only') throw Error('仅画面复核请在录像复核页保存进度和事件表。')
  for (const k of Object.keys(data))
    if (k !== 's_error_db' || data.monitor !== 'background') cleanKey(data[k], fields[k][0])
  const d = checkNumber(data.duration_ms, '录像时长', 4000, 14400000)
  for (const k of data.monitor === 'background' ? ['d', 'n'] : ['s', 'd', 'n'])
    checkNumber(data[k + '_error_db'], k + ' 误差', 0.001, 20)
  clockFit(sync, checkNumber(data.sync_error_ms, '同步误差', 0.001, 50))
  if (sync.at(-1)!.v - sync[0].v < 0.8 * d || sync.at(-1)!.v > d)
    throw Error('请使同步标记覆盖至少 80% 片长，并位于录像内。')
  data.reviewed = el<HTMLInputElement>('reviewed').checked ? '1' : '0'
  const keys = columns.runs.split(',')
  save('runs.csv', csv([keys, keys.map((k) => data[k])]))
})
let rois: Record<string, string> = {}
function showROI() {
  txt(
    'roi',
    Object.entries(rois)
      .map(([k, v]) => (k === 'rc' ? 'RC 2　--rc ' : k === 'led' ? '同步灯　--led ' : '直视　--source ') + v)
      .join('　　 ') || '只框住画面内两行黑白码带，含两端定位格。框选坐标用于光学检测脚本。',
  )
}
let select = '',
  origin: { x: number; y: number } | null = null
const viewport = el('viewport')
function beginROI(kind: string) {
  if (kind && !duration()) throw Error('请先载入录像。')
  video.pause()
  select = kind
  origin = null
  hide('cancelROI', !kind)
  viewport.style.cursor = kind ? 'crosshair' : ''
  viewport.style.touchAction = kind ? 'none' : 'auto'
  el('rect').style.display = 'none'
  if (kind === 'led') txt('roi', '只框外部相机直接拍到的同步灯发光面。它须和 RF 采集器共用触发源。')
  else if (kind)
    txt('roi', '请从左上到右下拖框选定' + (kind === 'rc' ? ' RC 2 画面' : '直视画面') + '中的两行黑白码带。')
  else showROI()
}
click('roi1', () => beginROI('rc'))
click('roi2', () => beginROI('source'))
click('roi3', () => beginROI('led'))
click('cancelROI', () => beginROI(''))
function xy(e: PointerEvent) {
  const r = video.getBoundingClientRect()
  return {
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
  }
}
viewport.onpointerdown = (e) => {
  if (select) {
    e.preventDefault()
    viewport.setPointerCapture(e.pointerId)
    origin = xy(e)
  }
}
viewport.onpointermove = (e) => {
  if (!origin) return
  const v = xy(e),
    r = el('rect')
  Object.assign(r.style, {
    display: 'block',
    left: Math.min(origin.x, v.x) * 100 + '%',
    top: Math.min(origin.y, v.y) * 100 + '%',
    width: Math.abs(origin.x - v.x) * 100 + '%',
    height: Math.abs(origin.y - v.y) * 100 + '%',
  })
}
viewport.onpointerup = (e) => {
  if (!origin) return
  const v = xy(e),
    W = video.videoWidth,
    H = video.videoHeight
  const x = Math.floor(Math.min(origin.x, v.x) * W),
    y = Math.floor(Math.min(origin.y, v.y) * H),
    w = Math.floor(Math.abs(v.x - origin.x) * W),
    h = Math.floor(Math.abs(v.y - origin.y) * H)
  if (select === 'led' && (w < 4 || h < 4)) msg('同步灯框至少 4 × 4 像素。')
  else if (select !== 'led' && (w < 120 || h < 12)) msg('框太小。码带至少需要 120 × 12 像素。')
  else {
    rois[select] = [x, y, w, h].join(',')
    dirty = true
  }
  beginROI('')
}
viewport.onpointercancel = () => beginROI('')
file('scheduleImport', (text) => {
  const id = run()
  const chosen = plannedFields(text, id)
  for (const [k, v] of Object.entries(chosen)) set('f_' + k, v)
  dirty = true
  msg('已按 ' + id + ' 读入分组、分区、机型和选频方式。未代填实际频段。')
})
for (const k of notesKeys)
  el('log_' + k).oninput = () => {
    dirty = true
  }
function fieldNotes() {
  return checkEvidence(Object.fromEntries(notesKeys.map((k) => [k, val('log_' + k)])))
}
click('saveHere', () => el('saveProject').click())
click('saveProject', () => {
  save(
    run() + '-review.json',
    JSON.stringify(
      {
        format: 'AirLink-Review-1',
        media_identity: identity,
        info: meta(),
        field_log: fieldNotes(),
        reviewed: el<HTMLInputElement>('reviewed').checked,
        weak_video: { reviewed: warningDone.checked, times_ms: nativeTimes },
        events: anns,
        markers: sync,
        rois,
      },
      null,
      2,
    ),
  )
  dirty = false
})
file('loadProject', (t) => {
  const o = JSON.parse(t)
  if (
    o.format !== 'AirLink-Review-1' ||
    !o.info ||
    !Array.isArray(o.events) ||
    !Array.isArray(o.markers) ||
    !o.rois ||
    o.markers.some((s: Stamp) => !Number.isFinite(s.v) || !Number.isFinite(s.r))
  )
    throw Error('进度文件格式不正确。')
  cleanKey(o.info.run_id, 'run_id')
  const key = o.media_identity ?? ''
  if (typeof key !== 'string' || (key && !/^\d+(-[a-f0-9]{64})?$/.test(key)))
    throw Error('录像核对字段无效。')
  if (videoURL && !compatible(key, identity)) throw Error('进度与已载入的录像不匹配。请先选用同一原片。')
  if (
    videoURL &&
    duration() &&
    o.info.duration_ms &&
    Math.abs(duration() - Number(o.info.duration_ms)) > 0.02
  )
    throw Error('录像时长与进度文件不一致。')
  const notes = checkEvidence(o.field_log)
  const list = o.events.map(checkAnn)
  validateNotice(o.weak_video, Number(o.info.duration_ms) || duration() || 14400000)
  if (dirty && !confirm('确认使用进度文件替换当前记录？')) return
  for (const k of Object.keys(fields)) set('f_' + k, typeof o.info[k] === 'string' ? o.info[k] : fields[k][1])
  for (const k of notesKeys) set('log_' + k, notes[k])
  set('run', val('f_run_id'))
  el<HTMLInputElement>('reviewed').checked = o.reviewed === true
  if (!videoURL) identity = key
  anns = list
  nativeTimes = o.weak_video?.times_ms ?? []
  warningDone.checked = o.weak_video?.reviewed === true
  sync = o.markers
  rois = o.rois
  dirty = false
  cancelEdit()
  formNote()
  showROI()
  render()
})
window.addEventListener('beforeunload', (e) => {
  if (dirty) {
    e.preventDefault()
    e.returnValue = true
  }
})
render()
