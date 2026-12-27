import { mkdirSync, writeFileSync } from 'node:fs'
import { preset, pairedExample, pairKeys } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
import { attribution } from '../src/engine/attribution'
import { intervalsCSV } from '../src/engine/exports'
import type { Scenario } from '../src/engine/types'
mkdirSync('results', { recursive: true })
mkdirSync('examples', { recursive: true })
const out: Record<string, unknown> = {}
function each(key: string, s: Scenario) {
  const r = run(s)
  const z = r[s.policy],
    a = attribution(
      s,
      z.frames.map((f) => f.band),
    )
  const { intervals, ...core } = a
  out[key] = { policy: s.policy, summary: z.summary, attribution: core }
  if (key !== 'base') writeFileSync('examples/' + key + '.json', JSON.stringify(s, null, 2))
  console.log(
    key,
    'avg I',
    z.summary.avgI,
    'out',
    z.summary.outage,
    'loss',
    z.summary.lost,
    't',
    z.summary.longest,
  )
}
each('base', preset())
for (const key of pairKeys) {
  const s = pairedExample(key)
  if (key === 'alternate') {
    for (const [i, x] of s.sources.entries()) {
      writeFileSync('examples/on-air-' + (i ? 'B' : 'A') + '.csv', intervalsCSV(35, x.windows!))
    }
  }
  each(key, s)
}
writeFileSync('results/pairs.json', JSON.stringify(out, null, 2) + '\n')
