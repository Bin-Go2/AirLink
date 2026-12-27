import { csv, parseCsv } from '../engine/data'
import { cleanKey } from './records'

/** Camera-only trial fields are deliberately separate from RF metadata,
 * to avoid silently turning the planned frequency into an observation. */
export const notesKeys = [
  'actual_ghz',
  'actual_center_mhz',
  'actual_width_mhz',
  'verified_by',
  'qc_status',
  'notes',
] as const
export type Notes = Record<(typeof notesKeys)[number], string>
export function checkEvidence(raw: unknown) {
  const p: Notes = {
    actual_ghz: '',
    actual_center_mhz: '',
    actual_width_mhz: '',
    verified_by: '',
    qc_status: '',
    notes: '',
  }
  if (raw == null) return p
  if (typeof raw !== 'object' || Array.isArray(raw)) throw Error('现场记录格式错误。')
  for (const k of notesKeys) {
    const v = (raw as Partial<Notes>)[k]
    if (v !== undefined) {
      if (typeof v !== 'string' || v.length > 280) throw Error('现场记录字段应为短文本。')
      p[k] = v.trim()
    }
  }
  if (
    !['', '2.4', '5.8'].includes(p.actual_ghz) ||
    !['', 'ok', 'partial', 'reject', 'skipped'].includes(p.qc_status)
  )
    throw Error('检查现场频段及质检状态。')
  return p
}
export function plannedFields(text: string, run: string) {
  const matches = parseCsv(text).filter((p) => p.run_id === run)
  if (matches.length !== 1 || matches[0].rc !== 'RC2')
    throw Error('请先填入排程中的场次 ID，再选择对应的 schedule.csv。')
  const r = matches[0]
  cleanKey(r.block_id, '分组')
  if (
    !['pilot', 'train', 'cal', 'test'].includes(r.split) ||
    !['Air3', 'Air3S'].includes(r.aircraft) ||
    !['fixed', 'auto'].includes(r.mode)
  )
    throw Error('排程分区、机型或选频方式不符。')
  // Neither planned frequency nor layout is passed back to the reviewer.
  return { block_id: r.block_id, split: r.split, aircraft: r.aircraft, mode: r.mode }
}
export function preparePilot(template: string, reviews: string[]) {
  const plan = parseCsv(template)
  if (plan.length !== 12 || plan.some((r) => r.split !== 'pilot' || r.rc !== 'RC2'))
    throw Error('自动整理只用于内置 12 场试采。')
  const used = new Set()
  for (const s of reviews) {
    const o = JSON.parse(s)
    if (o?.format !== 'AirLink-Review-1' || typeof o?.info?.run_id !== 'string' || o.info.split !== 'pilot')
      throw Error('请选择仅含试采场次的复核进度。')
    const id = cleanKey(o.info.run_id, '场次')
    if (used.has(id)) throw Error(id + ' 重复提交。')
    used.add(id)
    const p = plan.find((r) => r.run_id === id)
    if (!p) throw Error(id + ' 与所选试采机型或选频方式不符。')
    if (o.reviewed !== true) continue
    for (const field of ['block_id', 'aircraft', 'mode'])
      if (p[field] !== o.info[field]) throw Error(id + ' 的 ' + field + ' 与所选试采方案不一致。')
    const notes = checkEvidence(o.field_log)
    if (!notes.qc_status) throw Error(id + ' 缺现场质检状态。请在场次登记中填写，或改用手填排程。')
    if (p.mode === 'auto' && (notes.actual_ghz || notes.actual_center_mhz || notes.actual_width_mhz))
      throw Error(id + ' 自动选频的切换记录请放在 links.csv，不作固定频段登记。')
    if (
      p.mode === 'fixed' &&
      (notes.actual_ghz || notes.actual_center_mhz || notes.actual_width_mhz) &&
      !notes.verified_by
    )
      throw Error(id + ' 填写实际频段时，须填写核对依据。无法核对时留空。')
    p.site_id = o.info.site_id || ''
    p.date = o.info.date || ''
    p.actual_duration_ms = o.info.duration_ms || ''
    Object.assign(p, notes)
  }
  const header = template
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/, 1)[0]
    .split(',')
  return csv([header, ...plan.map((r) => header.map((k) => r[k.toLowerCase()]))])
}
