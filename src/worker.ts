import { proof } from './o4/browser'
import { holdout } from './engine/holdout'
import { waveform } from './engine/ofdm'
import { refine } from './engine/refinement'
import { attribution } from './engine/attribution'
import { hash } from './engine/math'
import { run, mapField, trial } from './engine/simulation'
import { validate } from './engine/validate'
self.onmessage = async (e) => {
  const { kind, s, base, metric, n, experiments } = e.data
  try {
    if (kind === 'o4') {
      postMessage({ value: await proof(e.data.files, e.data.maxFph, (n) => postMessage({ progress: n })) })
      return
    }
    validate(s)
    if (kind === 'run') postMessage({ value: run(s) })
    else if (kind === 'holdout') postMessage({ value: holdout(s, e.data.text) })
    else if (kind === 'ofdm') postMessage({ value: waveform(e.data.snap, e.data.opts, s.seed) })
    else if (kind === 'refine')
      postMessage({ value: refine(s, e.data.factor, (n) => postMessage({ progress: n }), true) })
    else if (kind === 'attribute') postMessage({ value: attribution(s, e.data.bands) })
    else if (kind === 'map') postMessage({ value: mapField(s, base, metric) })
    else if (kind === 'mc') {
      const rows = []
      for (let j = 0; j < n; j++) {
        rows.push(trial(s, hash(s.seed, 'trial' + j)))
        postMessage({ progress: j + 1 })
      }
      postMessage({ value: rows })
    } else if (kind === 'variants') {
      const rows = []
      for (const item of experiments) {
        const r = run(item.s)
        rows.push({ label: item.label, low: r.low.summary, high: r.high.summary, auto: r.auto.summary })
        postMessage({ progress: rows.length })
      }
      postMessage({ value: rows })
    }
  } catch (err) {
    postMessage({ error: (err as Error).message })
  }
}
