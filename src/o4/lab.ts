import fcc from '../o4.json'
import { type Scenario, type BandId, type Pair } from '../engine/types'
import { validate } from '../engine/validate'
export type Product = 'Air 3' | 'Air 3S'
export type PowerMode = 'FCC' | 'sheet' | 'SRRC' | 'existing'
export const centers = (product: Product, bw: number, i: BandId) =>
  fcc.points.filter((a) => a.model === product && a.band === (i ? 5.8 : 2.4) && a.bw === bw)
export function config(
  s: Scenario,
  product: Product,
  bw: number,
  chosen: Pair<number>,
  mode: PowerMode,
  quantile: 0 | 1 | 2,
  backoff: number,
  rcSheet: 0 | 1 = 1,
) {
  if (!Number.isFinite(backoff) || backoff < 0.1 || backoff > 20) throw Error('发射余量应在 0.1–20 dB 之间。')
  const data = ([0, 1] as const).map((i) => {
    const entries = centers(product, bw, i)
    if (!entries.length) throw Error('这个带宽没有两频段的测试点。')
    const p =
      entries.find((r) => r.center === chosen[i]) ??
      entries.reduce((a, b) => (Math.abs(b.center - chosen[i]) < Math.abs(a.center - chosen[i]) ? b : a))
    const eirp =
      mode === 'existing'
        ? s.bands[i].airEirp
        : mode === 'SRRC'
          ? (i ? 30 : 20) - backoff
          : mode === 'sheet'
            ? p.table![quantile]
            : p.proxy[quantile]
    const gain =
      mode === 'existing' ? s.bands[i].groundGain : mode === 'sheet' ? p.rcRange[rcSheet] : i ? 3 : 1.5
    return { p, band: { ...s.bands[i], bw, center: p.center, airEirp: eirp, groundGain: gain } }
  })
  const name =
    product +
    ' · ' +
    (mode === 'FCC'
      ? 'FCC 参考'
      : mode === 'sheet'
        ? 'FCC 天线表 ' + (rcSheet ? '高' : '低')
        : mode === 'SRRC'
          ? 'SRRC 假设'
          : '自定功率') +
    ' ' +
    bw +
    'M'
  const scenario: Scenario = {
    ...s,
    name,
    direction: 'down',
    traces: [null, null],
    bands: [data[0].band, data[1].band],
  }
  validate(scenario)
  return { data, scenario }
}
export function exhibitURL(id: string) {
  const slug: Record<string, string> = {
    '7666820': 'SS3-CZ3SCL24/Test-Report/Test-Report-SRD-1-',
    '7667422': 'SS3-CZ3SCL24/Test-Report/Test-Report-SRD-3-',
  }
  return 'https://fccid.io/' + (slug[id] ?? 'SS3-EB3WBC2303/Test-Report/Test-Report-') + id + '.pdf'
}
