import { writeFileSync, mkdirSync } from 'node:fs'
import { preset } from '../src/engine/presets'
import { refine } from '../src/engine/refinement'
import { policies } from '../src/engine/types'
import { compareVideo, makeUnits } from '../src/engine/video'
import { run } from '../src/engine/simulation'
const s = preset(),
  out = [],
  studies = []
const frames = makeUnits(s),
  base = run(s)
mkdirSync('results', { recursive: true })
for (const factor of [1, 2, 4, 8, 16, 32, 64, 128]) {
  const { rates, ...row } = refine(s, factor, undefined, true)
  const v = compareVideo(s, base, frames, s.service.deadlineMs, true, rates)
  studies.push({ factor, low: v.low.summary, high: v.high.summary, auto: v.auto.summary })
  writeFileSync('results/refined-video.json', JSON.stringify(studies, null, 2) + '\n')
  out.push(row)
  console.log(
    factor,
    row.sampleMs,
    'ms',
    ...policies.map((p) => [row[p].meanRate, row[p].outage, row[p].lost].map((v) => v.toFixed(5)).join(' ')),
  )
  writeFileSync('results/refinement.json', JSON.stringify(out, null, 2) + '\n')
}
