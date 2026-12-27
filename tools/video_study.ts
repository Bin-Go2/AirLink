import { mkdirSync, writeFileSync } from 'node:fs'
import { preset, pairedExample } from '../src/engine/presets'
import { run } from '../src/engine/simulation'
import { policies } from '../src/engine/types'
import { makeUnits, unitsCSV, compareVideo, defaultVideo } from '../src/engine/video'
mkdirSync('examples', { recursive: true })
mkdirSync('results', { recursive: true })
const results: Record<string, unknown> = {}
for (const key of ['base', 'sync', 'alternate', 'short', 'long'] as const) {
  const s = key === 'base' ? preset() : pairedExample(key)
  const r = run(s)
  const scenarios: Record<string, unknown> = {}
  for (const [d, g] of key === 'base'
    ? [
        [175, 30],
        [175, 15],
        [175, 60],
        [80, 30],
        [300, 30],
      ]
    : [[175, 30]]) {
    const units = makeUnits(s, { ...defaultVideo, gop: g })
    if (key === 'base' && d === 175 && g === 30)
      writeFileSync('examples/synthetic-frames.csv', unitsCSV(units))
    const v = compareVideo(s, r, units, d, true),
      data = Object.fromEntries(policies.map((id) => [id, v[id].summary]))
    scenarios['D' + d + 'G' + g] = data
    const a = v[s.policy].summary
    console.log(
      key,
      d,
      g,
      s.policy,
      'on time',
      (1 - a.linkMiss).toFixed(5),
      'decoded',
      a.readable.toFixed(5),
      'longest',
      a.longest.toFixed(4),
    )
  }
  results[key] = scenarios
}
writeFileSync('results/video.json', JSON.stringify(results, null, 2) + '\n')
