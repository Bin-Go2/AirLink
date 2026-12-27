import { writeFileSync, mkdirSync } from 'node:fs'
import { preset } from '../src/engine/presets'
import { inspect } from '../src/engine/simulation'
import { db } from '../src/engine/math'
import { SIZE, waveform } from '../src/engine/ofdm'
import site from '../src/bjtu.json'

const source = site.models[8].url
const bits = 240000
const rows = ([4, 16, 64, 256] as const).map((qam, j) => {
  const snr = [16, 19, 23, 30][j],
    published = [15.88, 11.2, 7.08, 3.16][j]
  const state = inspect(preset(4), 0, 1)
  for (const v of state.tones) {
    v.n = state.budget.total - db(state.tones.length) - snr
    v.i = -Infinity
  }
  const stats = waveform(
    state,
    { qam, cp: 8, blocks: Math.ceil(bits / Math.log2(qam) / SIZE), bits, cfo: 0 },
    4173,
  )
  const evm = stats.noise.evm * 100,
    theory = 100 * 10 ** (-snr / 20)
  if (stats.bits !== bits || stats.clean.errors !== 0 || Math.abs(evm - theory) > 0.15)
    throw Error('AWGN check failed')
  return {
    qam,
    es_n0_db: snr,
    bits,
    noise_free_errors: stats.clean.errors,
    measured_bit_errors: stats.noise.errors,
    ber: stats.noise.ber,
    published_pct: published,
    airlink_pct: evm,
    theory_pct: theory,
    difference_pp: evm - published,
  }
})
console.table(rows)
mkdirSync('results', { recursive: true })
writeFileSync('results/awgn.json', JSON.stringify({ source, bits, seed: 4173, rows }, null, 2) + '\n')
