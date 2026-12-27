import { collect } from './features'
import { evaluate, predictions, ledger, type Report } from './evaluate'
import { demonstration } from './demo'
import { metricsCSV, audits } from './artifacts'
import type { columns } from './records'
export type Files = Record<keyof typeof columns, File>
export type BrowserReport = {
  report: Report
  metrics: string
  audit: string
  ledger: string
  scores: Blob | null
}
async function* read(file: File) {
  const reader = file.stream().getReader(),
    codec = new TextDecoder('utf-8', { fatal: true })
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      yield codec.decode(chunk.value, { stream: true })
    }
    yield codec.decode()
  } finally {
    reader.releaseLock()
  }
}
export async function proof(
  files: Files | null,
  maxFph: number,
  notify: (n: number) => void,
): Promise<BrowserReport> {
  let ds
  if (files) {
    if (files.events.size + files.sync.size + files.runs.size > 20e6)
      throw Error('元数据或事件文件超过 20 MB，建议使用命令行。')
    const [runs, sync, events] = await Promise.all([
      files.runs.text(),
      files.sync.text(),
      files.events.text(),
    ])
    ds = await collect({ runs, sync, events }, read(files.rf), notify)
  } else {
    const x = demonstration()
    ds = await collect(x, [x.rf], notify)
  }
  notify(-1)
  const report = evaluate(ds, { maxFph })
  const scores = Object.keys(report.model.targets).length
    ? new Blob([predictions(ds, report.model)], { type: 'text/csv;charset=utf-8' })
    : null
  return { report, metrics: metricsCSV(report), audit: audits(ds), ledger: ledger(ds, report.model), scores }
}
