import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { validate } from '../src/engine/validate'
import { preset } from '../src/engine/presets'
import { refine } from '../src/engine/refinement'
import { run } from '../src/engine/simulation'
import { policies, duration, type Scenario } from '../src/engine/types'
import { compareVideo, unitsCSV, readUnits, makeUnits, playbackCSV } from '../src/engine/video'
const args = process.argv.slice(2)
if (!args.length || args.includes('--help')) {
  console.log(
    'node video.mjs <0..5 | scenario.json> [out_dir] [frames.csv | -] [network_deadline_ms] [fps] [GOP_frames] [key_ratio] [substeps_per_slot]',
  )
  process.exit(0)
}
const s: Scenario = /^[0-5]$/.test(args[0])
  ? preset(Number(args[0]))
  : JSON.parse(readFileSync(args[0], 'utf8').replace(/^\uFEFF/, ''))
validate(s)
const custom = args[2] && args[2] !== '-' ? args[2] : null
const options = { fps: Number(args[4] ?? 30), gop: Number(args[5] ?? 30), ratio: Number(args[6] ?? 4) }
const units = custom ? readUnits(readFileSync(custom, 'utf8'), duration(s)) : makeUnits(s, options)
const deadlineMs = Number(args[3] ?? s.service.deadlineMs)
const factor = Number(args[7] ?? 1)
const rates = factor === 1 ? undefined : refine(s, factor, undefined, true).rates
const video = compareVideo(s, run(s), units, deadlineMs, true, rates)
const dir = resolve(args[1] ?? 'airlink-video')
mkdirSync(dir, { recursive: true })
const save = (name: string, t: string) => writeFileSync(resolve(dir, name), t)
save('scenario.json', JSON.stringify(s, null, 2))
save('video_input.csv', unitsCSV(units))
for (const p of policies) {
  save('video_' + p + '.csv', playbackCSV(video[p].rows))
  save('gaps_' + p + '.json', JSON.stringify(video[p].gaps, null, 2))
}
const stats = Object.fromEntries(policies.map((p) => [p, video[p].summary]))
save(
  'video_summary.json',
  JSON.stringify(
    {
      deadlineMs,
      factor,
      generated: custom ? null : options,
      assumption: 'Previous-frame dependency; use onTime count for the independent-frame alternative',
      stats,
    },
    null,
    2,
  ),
)
console.table(stats)
