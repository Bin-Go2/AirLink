import { holdout } from '../src/engine/holdout'
import { sampleGates } from '../src/engine/gates'
import { syntheticSpectrum, syntheticCIR } from '../src/engine/exports'
import { csv } from '../src/engine/data'
import { writeFileSync, mkdirSync } from 'node:fs'
import { preset, presetNames } from '../src/engine/presets'
import { syntheticTrace, syntheticFit, trackCSV } from '../src/engine/exports'
import { geoExport } from '../src/engine/data'
const s = preset()
mkdirSync('examples', { recursive: true })
for (let i = 0; i < presetNames.length; i++)
  writeFileSync('examples/scene' + i + '.json', JSON.stringify(preset(i), null, 2))
writeFileSync('examples/synthetic-fit.csv', syntheticFit())
writeFileSync('examples/synthetic-IplusN.csv', syntheticTrace())
writeFileSync('examples/route.csv', trackCSV(s))
writeFileSync('examples/geometry.geojson', JSON.stringify(geoExport(s), null, 2))

writeFileSync('examples/synthetic-spectrum.csv', syntheticSpectrum(s))
writeFileSync('examples/synthetic-cir.csv', syntheticCIR(s))
for (const field of ['signal_dbm', 'path_loss_db']) {
  const tab = Array.from({ length: 124 }, (_, t) => [
    t,
    'down',
    2437,
    20,
    (field === 'signal_dbm' ? -72 : 92) + 7 * Math.cos(t / 6),
  ])
  writeFileSync(
    'examples/synthetic-' + field + '.csv',
    csv([['time_s', 'direction', 'freq_mhz', 'bw_mhz', field], ...tab]),
  )
}
writeFileSync('examples/synthetic-gates.csv', sampleGates(s, 0))

const report = holdout(s)
writeFileSync('examples/synthetic-windows.csv', report.sample!)
mkdirSync('results', { recursive: true })
writeFileSync('results/holdout-demo.json', JSON.stringify(report.summary, null, 2) + '\n')
