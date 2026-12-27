/** Deterministic end-to-end exercise. Synthetic correlations are designed
 * here. No parameter below was inferred from a DJI field event. */
import { Random, db, linear } from '../engine/math'
import { csv } from '../engine/data'
import { columns } from './records'

export function demonstration(seed = 7081) {
  const rng = new Random(seed),
    u = () => rng.next()
  const runs: (string | number)[][] = [columns.runs.split(',')],
    sync: (string | number)[][] = [columns.sync.split(',')],
    events: (string | number)[][] = [columns.events.split(',')]
  const lines = [columns.rf]
  const duration = 180000
  for (let n = 0; n < 20; n++) {
    const part = n < 8 ? 'train' : n < 12 ? 'cal' : 'test',
      id = 'SIM_' + String(n + 1).padStart(2, '0')
    const f = n % 2 ? 5787.5 : 2437.5,
      nf = f > 3000 ? -94 : -95
    const dt = ((n % 3) - 1) * 0.00012,
      offset = 2700 + n * 16
    const rf = (t: number) => +(t * (1 + dt) + offset).toFixed(6)
    runs.push([
      id,
      'B_' + id,
      part,
      'SIM_SITE_' + part,
      '2025-11-' + String(n + 1).padStart(2, '0'),
      'Air3S',
      'sim',
      'sim',
      'sim',
      'SIM',
      'test_only',
      'synthetic',
      'fixed',
      30,
      duration,
      1,
      1,
      1,
      0.5,
      8,
      'off',
    ])
    for (const v of [0, 45000, 90000, 135000, duration]) sync.push([id, v, rf(v)])
    const trials: { a: number; b: number; type: number; level: number }[] = []
    for (let a = 6100; a < 171000; a += Math.ceil(8500 + u() * 3800)) {
      const type = Math.floor(u() * 4),
        len = Math.floor(1200 + u() * 1400),
        level = -71 + u() * 8
      trials.push({ a, b: a + len, type, level })
      const onset = a + Math.floor(850 + u() * 900)
      if (u() < [0.54, 0.35, 0.66, 0.08][type])
        events.push([id, onset, onset + Math.floor(300 + u() * 560), 'freeze', 'confirmed'])
      if (u() < [0.12, 0.72, 0.16, 0.08][type])
        events.push([id, onset + 190, onset + 360, 'artifact', 'confirmed'])
    }
    if (n % 6 === 0) events.push([id, 175100, 176600, 'video_down', 'confirmed'])
    if (n % 5 === 0) events.push([id, 175350, 176800, 'rc_lost', 'confirmed'])
    if (n % 3 === 1) events.push([id, 46000, 46900, 'unknown', 'uncertain'])
    let j = 0
    for (let t = 0; t < duration; ) {
      while (j < trials.length && trials[j].b <= t) j++
      const x = trials[j]
      const type = x && t >= x.a ? x.type : -1
      const period = type === 1 ? (t % 16 === 0 ? 4 : 12) : 16 - (t % 16)
      const a = Math.min(duration - t, period),
        prefix = [id, rf(t), rf(t + a), f, 20]
      if (t >= 72000 && t < 72600 && n % 4 === 2) lines.push([...prefix, '', '', '', 'clipped'].join(','))
      else {
        const signal =
          -70 + 4 * Math.sin(t / 5700 + n) - 2 * (n % 2) + (type === 2 ? -20 : 0) + (u() - 0.5) * 3
        const base = -88 + (u() - 0.5) * 6
        const p = type === 1 && a === 4 ? x.level + 6.0206 : type === 0 ? x.level : type === 3 ? -80 : base
        const disturbed = db(linear(nf) + linear(p))
        lines.push([...prefix, signal.toFixed(2), disturbed.toFixed(2), nf, 'ok'].join(','))
      }
      t += a
    }
  }
  return { runs: csv(runs), sync: csv(sync), events: csv(events), rf: lines.join('\n') + '\n' }
}
