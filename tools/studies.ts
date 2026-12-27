import { mkdirSync, writeFileSync } from 'node:fs'
import { run, trial, inspect } from '../src/engine/simulation'
import { preset } from '../src/engine/presets'
import { trialsCSV } from '../src/engine/exports'
import { trialStats } from '../src/engine/diagnostics'
import { mean, hash, quantile } from '../src/engine/math'
import type { Scenario, Trial } from '../src/engine/types'
import { policies } from '../src/engine/types'
const base = preset()
mkdirSync('results', { recursive: true })
const save = (n: string, x: any) =>
  writeFileSync(
    'results/' + n + '.json',
    JSON.stringify(x, (_, v) => (v === -Infinity ? '-Inf' : v), 2) + '\n',
  )
if (process.argv[2] === 'mc') {
  const n = Number(process.argv[3] ?? 120)
  const rows: Trial[] = []
  for (let i = 0; i < n; i++) {
    const seed = hash(base.seed, 'trial' + i)
    rows.push(trial(base, seed))
    if (i % 10 === 9) console.log('Completed', i + 1, '/', n)
  }
  const data: any = { n, scenario: 'scene0.json', seed: base.seed }
  for (const p of policies) {
    data[p] = {}
    for (const m of ['p05', 'meanRate', 'outage', 'lost', 'iLimited', 'longest'] as const)
      data[p][m] = trialStats(rows, p, m)
  }
  for (const m of ['meanRate', 'outage', 'lost'] as const) {
    const delta = rows.map((r) => r.high[m] - r.auto[m])
    data['highMinusAuto_' + m] = {
      mean: mean(delta),
      p05: quantile(delta, 0.05),
      p95: quantile(delta, 0.95),
      fractionHighBetter: delta.filter((v) => (m === 'meanRate' ? v > 0 : v < 0)).length / rows.length,
    }
  }
  writeFileSync('results/mc.csv', trialsCSV(rows))
  save('mc', data)
} else {
  const all: any = {}
  save('snapshot30', inspect(base, 1, 30))
  for (let i = 0; i < 6; i++) all['scene' + i] = preset(i)
  const add = (name: string, change: (s: Scenario) => void) => {
    const s = preset()
    change(s)
    all[name] = s
  }
  add('noI', (s) => (s.sources = []))
  add('noBuildings', (s) => (s.obstacles = []))
  add('noFading', (s) => (s.channel.mode = 'geometry'))
  add('noGroundBounce', (s) => (s.channel.reflect = false))
  add('equalEirp', (s) => (s.bands[1].airEirp = s.bands[0].airEirp))
  add('noDelay', (s) => (s.service.switchMs = 0))
  add('equalNf', (s) => (s.bands[1].nfGround = s.bands[0].nfGround))
  add('tracking', (s) => (s.antenna.pointing = 'track'))
  add('bw10', (s) => s.bands.forEach((b) => (b.bw = 10)))
  add('bw40', (s) => s.bands.forEach((b) => (b.bw = 40)))
  add('uplink', (s) => (s.direction = 'up'))
  add('sc1', (s) => (s.antenna.branches = 1))
  add('bins64', (s) => (s.channel.bins = 64))
  add('dt10ms', (s) => (s.stepMs = 10))
  add('dt5ms', (s) => (s.stepMs = 5))
  for (const key of ['short', 'long']) {
    const s = preset(5)
    s.sources = s.sources.slice(0, 1)
    s.sources[0].onMs = key === 'short' ? 2 : 200
    all[key] = s
  }
  const out: any = {}
  for (const key in all) {
    const s = all[key]
    const r = run(s)
    const row = (out[key] = { low: r.low.summary, high: r.high.summary, auto: r.auto.summary })
    console.log(key, row.auto.meanRate.toFixed(2), row.auto.lost.toFixed(4), row.auto.outage.toFixed(4))
  }
  save('ablation', out)
}
