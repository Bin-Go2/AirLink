import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { holdout, residuals } from '../src/engine/holdout'
import { validate } from '../src/engine/validate'
const args = process.argv.slice(2)
if (args.length < 2 || args.includes('--help')) {
  console.log('node dist/holdout.mjs scenario.json <windows.csv | --sample> [output_directory]')
  console.log('Validation excludes both RF replays. Prior calibration and source schedules remain in place.')
  process.exit(args.includes('--help') ? 0 : 1)
}
const s = JSON.parse(readFileSync(args[0], 'utf8').replace(/^\uFEFF/, ''))
validate(s)
const run = holdout(s, args[1] === '--sample' ? undefined : readFileSync(args[1], 'utf8'))
const out = resolve(args[2] ?? 'airlink-holdout')
mkdirSync(out, { recursive: true })
const save = (name: string, data: string) => writeFileSync(resolve(out, name), data)
if (run.sample) save('synthetic-windows.csv', run.sample)
save('holdout-residuals.csv', residuals(s, run))
save('holdout-summary.json', JSON.stringify(run.summary, null, 2) + '\n')
save('prediction-scene.json', JSON.stringify({ ...s, traces: [null, null] }, null, 2) + '\n')
console.log(
  run.summary.synthetic ? 'SYNTHETIC diagnostic only' : 'RF windows',
  run.rows.length,
  '· excluded replays',
  run.summary.bypassed,
)
console.table(run.summary.groups.all.stats)
console.log('Files:', out)
