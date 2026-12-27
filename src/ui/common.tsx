import React, { useEffect, useState, useRef, useId, useLayoutEffect } from 'react'
import {
  X,
  Info,
  ChevronDown,
  TriangleAlert,
  Upload,
  Download,
  LoaderCircle,
  ArrowUpRight,
} from 'lucide-react'
import { Scenario, Result, Frame, RouteSample, Series, Policy } from '../engine/types'
import { inspect } from '../engine/simulation'
declare const __WORKER__: string
export type Page = 'desk' | 'channel' | 'compare' | 'data' | 'research' | 'o4'
export type Panel = 'radio' | 'channel' | 'devices' | 'scene' | 'service'
export type UI = {
  s: Scenario
  r: Result
  revision: number
  k: number
  f: Frame
  p: RouteSample
  series: Series
  snap: ReturnType<typeof inspect>
  seek: (n: number) => void
  setPage: (v: Page) => void
  apply: (s: Scenario, at?: number) => void
  settings: (v: Panel, sourceId?: string) => void
  notify: (msg: string, fail?: boolean) => void
  setPolicy: (v: Policy) => void
  busy: boolean
}
export const colors = {
  blue: '#2664ef',
  green: '#009c82',
  orange: '#e98221',
  violet: '#8759db',
  red: '#da4857',
  slate: '#778da6',
  dark: '#1a3557',
}
export const fmt = (v: number | undefined, d = 1) =>
  v === -Infinity ? '−∞' : Number.isFinite(v) ? v!.toFixed(d).replace('-', '−') : '—'
export const pct = (v: number, d = 1) => fmt(v * 100, d) + '%'
export const signed = (v: number, d = 1) => (v > 0 ? '+' : '') + fmt(v, d)
export const timeText = (t: number, dec = 1) => {
  const rounded = +t.toFixed(dec)
  return (
    Math.floor(rounded / 60)
      .toString()
      .padStart(2, '0') +
    ':' +
    (rounded % 60).toFixed(dec).padStart(dec ? dec + 3 : 2, '0')
  )
}
export const nameOf = (s: Scenario) => s.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_') + '-' + s.seed
export function download(name: string, text: string | Blob) {
  const type = name.endsWith('.csv')
    ? 'text/csv;charset=utf-8'
    : name.endsWith('json')
      ? 'application/json'
      : 'text/plain'
  const url = URL.createObjectURL(typeof text === 'string' ? new Blob([text], { type }) : text)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 8000)
}
let workerUrl = ''
export function task<T>(
  request: any,
  onDone: (val: T) => void,
  onError: (v: string) => void,
  onProgress?: (n: number) => void,
) {
  if (!workerUrl) workerUrl = URL.createObjectURL(new Blob([__WORKER__], { type: 'application/javascript' }))
  const w = new Worker(workerUrl)
  w.onmessage = (e) => {
    if (e.data.progress !== undefined) {
      onProgress?.(e.data.progress)
      return
    }
    w.terminate()
    if (e.data.error) onError(e.data.error)
    else onDone(e.data.value)
  }
  w.onerror = (e) => {
    w.terminate()
    onError(e.message || '无法运行本地计算线程，请在现代浏览器中打开。')
  }
  w.postMessage(request)
  return () => w.terminate()
}
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, set] = useState({ w: 800, h: 400 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const update = () => {
      const w = node.clientWidth,
        h = node.clientHeight
      if (w && h) set((a) => (a.w === w && a.h === h ? a : { w, h }))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(node)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}
type Child = { children: React.ReactNode }
export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  small = false,
  title,
}: {
  options: readonly (readonly [T, React.ReactNode])[]
  value: T
  onChange: (v: T) => void
  small?: boolean
  title?: string
}) {
  return (
    <div className={'seg' + (small ? ' sm' : '')} role="group" aria-label={title}>
      {options.map(([id, label]) => (
        <button
          key={id}
          aria-pressed={value === id}
          className={value === id ? 'current' : ''}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
export function IconBtn({
  label,
  children,
  onClick,
  className = '',
  disabled,
}: { label: string; onClick: () => void; className?: string; disabled?: boolean } & Child) {
  return (
    <button
      type="button"
      className={'iconbtn ' + className}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
export function Pop({
  button,
  children,
  align = 'left',
  className = '',
}: { button: React.ReactNode; align?: 'left' | 'right'; className?: string } & Child) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [])
  return (
    <div ref={ref} className={'pop ' + className}>
      <button type="button" className="pop-trigger" onClick={() => setOpen(!open)} aria-expanded={open}>
        {button}
      </button>
      {open && (
        <div className={'menu ' + align} onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}
export function CardTitle({
  icon,
  title,
  right,
  sub,
}: {
  icon?: React.ReactNode
  title: string
  right?: React.ReactNode
  sub?: string
}) {
  return (
    <div className="cardtitle">
      <div>
        <div className="ct-name">
          {icon}
          <h2>{title}</h2>
        </div>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {right}
    </div>
  )
}
export function Notice({ children, warn = false }: { warn?: boolean } & Child) {
  return (
    <div className={'notice' + (warn ? ' warn' : '')}>
      {warn ? <TriangleAlert size={16} /> : <Info size={16} />}
      <div>{children}</div>
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  footer,
  drawer = false,
  wide = false,
}: { title: string; close: () => void; footer?: React.ReactNode; drawer?: boolean; wide?: boolean } & Child) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const x = dialog.current!
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    x.showModal()
    return () => {
      x.close()
      document.body.style.overflow = prev
    }
  }, [])
  return (
    <dialog
      className={(drawer ? 'drawer' : 'modal') + (wide ? ' wide' : '')}
      ref={dialog}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect()
          if (e.clientX < rect.x || e.clientX > rect.right || e.clientY < rect.y || e.clientY > rect.bottom)
            close()
        }
      }}
    >
      <div className="modal-inner">
        <header>
          <h2 id={id}>{title}</h2>
          <IconBtn label="关闭" onClick={close}>
            <X />
          </IconBtn>
        </header>
        {children}
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  )
}
export function Num({
  title,
  value,
  onChange,
  unit,
  min,
  max,
  step = 1,
  small = false,
  hint,
  disabled,
}: {
  title: string
  value: number
  unit?: string
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  small?: boolean
  hint?: string
  disabled?: boolean
}) {
  const [tmp, set] = useState<string | null>(null)
  const bad =
    !Number.isFinite(value) || (min !== undefined && value < min) || (max !== undefined && value > max)
  return (
    <label className={'input' + (small ? ' small' : '') + (disabled ? ' disabled' : '')} title={hint}>
      {!small && <span>{title}</span>}
      <div className={'num' + (bad ? ' bad' : '')}>
        <input
          aria-label={title}
          disabled={disabled}
          inputMode="decimal"
          type="number"
          step={step}
          min={min}
          max={max}
          value={tmp ?? (Number.isFinite(value) ? +value.toFixed(6) : '')}
          onChange={(e) => {
            const x = e.target.value
            set(x)
            if (x !== '' && Number.isFinite(+x)) onChange(+x)
          }}
          onBlur={() => set(null)}
        />
        {unit && <span>{unit}</span>}
      </div>
    </label>
  )
}
export function Select<T extends number | string>({
  title,
  options,
  value,
  onChange,
  disabled,
}: {
  title: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean
}) {
  return (
    <label className={'input' + (disabled ? ' disabled' : '')}>
      <span>{title}</span>
      <div className="select">
        <select
          disabled={disabled}
          aria-label={title}
          value={value}
          onChange={(e) => onChange(options.find(([x]) => String(x) === e.target.value)![0])}
        >
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <ChevronDown size={14} />
      </div>
    </label>
  )
}
export function Switch({
  title,
  value,
  onChange,
  disabled,
}: {
  title: string
  value: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      disabled={disabled}
      aria-label={title}
      aria-checked={value}
      className="switch"
      onClick={() => onChange(!value)}
    >
      <span>{title}</span>
      <i />
    </button>
  )
}
export function UploadButton({
  title,
  onFile,
  accept = '.csv',
  className = 'btn',
  id,
}: {
  title: string
  onFile: (text: string, name: string) => void
  accept?: string
  className?: string
  id?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={className} onClick={() => ref.current?.click()}>
        <Upload />
        {title}
      </button>
      <input
        type="file"
        id={id}
        aria-label={title}
        style={{ display: 'none' }}
        ref={ref}
        accept={accept}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            if (f.size > 30e6) throw Error('单个文件最大 30 MB。')
            onFile((await f.text()).replace(/^\uFEFF/, ''), f.name)
          } catch (err) {
            window.alert((err as Error).message)
          }
        }}
      />
    </>
  )
}
export function Busy({ label = '正在计算' }: { label?: string }) {
  return (
    <div className="busy">
      <LoaderCircle className="spin" size={17} />
      {label}
    </div>
  )
}
export function Tag({
  children,
  tone = 'blue',
}: { tone?: 'blue' | 'green' | 'orange' | 'red' | 'gray' | 'purple' } & Child) {
  return <span className={'tag ' + tone}>{children}</span>
}
export function External({ url, children }: { url: string } & Child) {
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight size={14} />
    </a>
  )
}
export function Save({ onClick, title = '下载 CSV' }: { onClick: () => void; title?: string }) {
  return (
    <button className="link" onClick={onClick}>
      <Download size={15} />
      {title}
    </button>
  )
}
