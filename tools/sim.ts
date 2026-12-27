import { waveform, waveDefault } from '../src/engine/ofdm'
import { refine } from '../src/engine/refinement'
import { attribution } from '../src/engine/attribution'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { preset, presetNames } from '../src/engine/presets'
import { inspect, run, trial } from '../src/engine/simulation'
import {
  resultCSV,
  trialsCSV,
  summaryJSON,
  tonesCSV,
  raysCSV,
  trackCSV,
  compareCSV,
} from '../src/engine/exports'
import { validate } from '../src/engine/validate'
import { policies, duration, type Scenario, type Trial } from '../src/engine/types'
import { hash } from '../src/engine/math'
const args = process.argv.slice(2)
if (!args[0] || args.includes('--help')) {
  console.log(
    'node airlink.mjs <0..5 | scenario.json> [out_dir] [number_of_trials] [inspect_time_s] [substeps_per_slot]',
  )
  console.table(presetNames)
  process.exit(0)
}
const s: Scenario = /^[0-5]$/.test(args[0])
  ? preset(+args[0])
  : JSON.parse(readFileSync(args[0], 'utf8').replace(/^\uFEFF/, ''))
validate(s)
const n = Number(args[2] ?? 0)
if (!Number.isInteger(n) || n < 0 || n > 10000) throw Error('重复次数须为 0 到 10000 的整数。')
const time = Number(args[3] ?? 0),
  factor = Number(args[4] ?? 1)
if (!Number.isFinite(time) || time < 0 || time > duration(s)) throw Error('检查时刻应在航迹时间范围内。')
if (
  !Number.isInteger(factor) ||
  factor < 1 ||
  factor > 128 ||
  factor * Math.ceil((duration(s) * 1000) / s.stepMs - 1e-9) > 3200000
)
  throw Error('细分应为 1–128 的整数，且总射频快照数不超过 320 万。')
const folder = resolve(args[1] ?? 'airlink-output')
const save = (file: string, contents: string) => writeFileSync(resolve(folder, file), contents)
mkdirSync(folder, { recursive: true })
const r = run(s)
save('scenario.json', JSON.stringify(s, null, 2))
save('trajectory.csv', trackCSV(s))
save('summary.json', summaryJSON(s, r))
save('comparison.csv', compareCSV(r))
save(
  'attribution.json',
  JSON.stringify(
    {
      policy: s.policy,
      thresholdDb: s.service.threshold,
      ...attribution(
        s,
        r[s.policy].frames.map((f) => f.band),
      ),
    },
    null,
    2,
  ),
)
for (const p of policies) save(p + '.csv', resultCSV(r, s, p))
const index = Math.max(0, Math.min(r.path.length - 1, Math.floor((time * 1000) / s.stepMs + 1e-9)))
const f = r[s.policy].frames[index],
  snap = inspect(s, f.band, f.t)
save('tones.csv', tonesCSV(snap))
save('rays.csv', raysCSV(snap))
try {
  const report = waveform(snap, waveDefault, s.seed)
  save(
    'ofdm.json',
    JSON.stringify(
      { time_s: f.t, policy: s.policy, config: waveDefault, report },
      (_, v) => (v === -Infinity ? '-Inf' : v),
      2,
    ),
  )
} catch (e) {
  const warning = (e as Error).message
  save('ofdm.json', JSON.stringify({ time_s: f.t, config: waveDefault, warning }, null, 2))
  console.warn('OFDM:', warning)
}
console.log(s.name, s.direction, folder)
console.table(policies.map((p) => ({ policy: p, ...r[p].summary })))
r.warnings.forEach((w) => console.warn(w))
if (args[4]) {
  const q = refine(s, factor)
  save(
    'refined.json',
    JSON.stringify(q, (_, v) => (v === -Infinity ? '-Inf' : v), 2),
  )
}
if (n) {
  const rows: Trial[] = []
  for (let j = 0; j < n; j++) {
    rows.push(trial(s, hash(s.seed, 'trial' + j)))
    if (j % 10 === 9) console.log('trials', j + 1, n)
  }
  save('trials.csv', trialsCSV(rows))
}
