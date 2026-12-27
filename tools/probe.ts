import { run, inspect } from '../src/engine/simulation'
import { preset, presetNames } from '../src/engine/presets'
import { policies } from '../src/engine/types'
presetNames.forEach((k, i) => {
  const s = preset(i)
  console.time(k)
  const r = run(s)
  console.timeEnd(k)
  console.log(r.warnings.join('/'), 'blocked:', r.path.filter((x) => x.blocked).length)
  for (const id of policies) {
    const a = r[id]
    const { p05, median, meanRate, belowDemand, lost, outage, switched, iLimited, highTime, avgI, avgS } =
      a.summary
    console.log(
      id,
      [p05, median, meanRate, belowDemand, lost, outage, switched, iLimited, highTime, avgI, avgS]
        .map((x) => x.toFixed(2))
        .join(' '),
    )
  }
  if (i !== 0) return
  for (let i = 0; i < r.path.length; i += 250) {
    const f = r.auto.frames[i],
      p = r.path[i],
      d = inspect(s, f.band, f.t)
    console.log(
      f.t,
      f.band,
      p.blocked ? 'NLOS' : 'LOS',
      Math.round(p.range),
      d.geometry.obstacle,
      [f.signal, f.interference, f.noise, f.sinr, f.effective, f.rate].map((x) => x.toFixed(1)).join(' '),
    )
  }
})
