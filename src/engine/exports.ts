import { csv } from './data'
import { preset } from './presets'
import type { Scenario, Result, Trial, Field, Snapshot, Metric } from './types'
import { policies, bandNames } from './types'
import { Random, fspl } from './math'
export const trackCSV = (s: Scenario) =>
  csv([
    ['time_s', 'east_m', 'north_m', 'height_m', 'yaw_deg', 'pitch_deg', 'roll_deg'],
    ...s.track.map((p) => [p.t, p.x, p.y, p.z, p.yaw, p.pitch, p.roll]),
  ])
export const resultCSV = (r: Result, s: Scenario, policy = s.policy) =>
  csv([
    [
      'time_s',
      'dt_s',
      'direction',
      'policy',
      'center_mhz',
      'bw_mhz',
      'east_m',
      'north_m',
      'height_m',
      'yaw_deg',
      'pitch_deg',
      'roll_deg',
      'distance_m',
      'speed_mps',
      'elev_deg',
      'blocked',
      'endpoint_inside',
      'signal_dbm',
      'interference_dbm',
      'noise_dbm',
      'snr_db',
      'inr_db',
      'sinr_db',
      'effective_db',
      'outage_fraction',
      'large_scale_loss_db',
      'shadow_db',
      'fading_gain_db',
      'doppler_hz',
      'rms_delay_ns',
      'capacity_mbps',
      'mcs_index',
      'bler',
      'service_mbps',
      'queue_age_ms',
      'expired_mbit',
      'switch_fraction',
      'switch_start',
      'external_data',
      'external_signal',
      'external_cir',
      'external_i_plus_n',
    ],
    ...r[policy].frames.map((f, j) => {
      const p = r.path[j],
        b = s.bands[f.band]
      return [
        f.t,
        f.dt,
        s.direction,
        policy,
        b.center,
        b.bw,
        p.x,
        p.y,
        p.z,
        p.yaw,
        p.pitch,
        p.roll,
        p.range,
        p.speed,
        p.elevation,
        p.blocked,
        p.inside,
        f.signal,
        f.interference,
        f.noise,
        f.snr,
        f.inr,
        f.sinr,
        f.effective,
        f.outage,
        f.directSignal ? null : f.loss,
        f.shadow,
        f.fading,
        f.doppler,
        f.rmsNs,
        f.capacity,
        f.mcs,
        f.bler,
        f.rate,
        f.delay,
        f.lost,
        f.gap,
        f.changed,
        f.external,
        f.directSignal,
        f.externalTaps,
        f.externalInterference,
      ]
    }),
  ])
export function compareCSV(r: Result) {
  return trialsCSV([{ seed: 0, low: r.low.summary, high: r.high.summary, auto: r.auto.summary }], false)
}
export function trialsCSV(rows: Trial[], seed = true) {
  const k = Object.keys(rows[0].low) as Array<keyof Trial['low']>
  return csv([
    [...(seed ? ['seed'] : []), 'policy', ...k],
    ...rows.flatMap((r) => policies.map((p) => [...(seed ? [r.seed] : []), p, ...k.map((x) => r[p][x])])),
  ])
}
export const tonesCSV = (x: Snapshot) =>
  csv([
    ['freq_mhz', 'signal_dbm', 'interference_dbm', 'noise_dbm', 'sinr_db', 'h_re', 'h_im'],
    ...x.tones.map((t) => [t.freq, t.s, t.i, t.n, t.sinr, t.re, t.im]),
  ])
export const raysCSV = (x: Snapshot) =>
  csv([
    ['path', 'excess_ns', 're', 'im', 'doppler_hz'],
    ...x.paths.map((a) => [a.label, a.delayNs, a.re, a.im, a.doppler]),
  ])
export const fieldCSV = (a: Field, key: Metric) =>
  csv([
    ['band', 'east_m', 'north_m', 'height_m', key + (key === 'sinr' ? '_db' : '_dbm')],
    ...a.values.map((v, i) => [
      bandNames[a.band],
      a.x + (((i % a.nx) + 0.5) * a.w) / a.nx,
      a.y + ((Math.floor(i / a.nx) + 0.5) * a.h) / a.ny,
      a.z,
      v,
    ]),
  ])
export function syntheticFit(i = 0) {
  const r = new Random(4926),
    mhz = i ? 5789.5 : 2437
  return csv([
    ['distance_m', 'freq_mhz', 'path_loss_db', 'split'],
    ...Array.from({ length: 120 }, (_, j) => {
      const d = 10 ** (1.55 + (1.3 * (j % 40)) / 39)
      return [
        d,
        mhz,
        fspl(d, mhz) +
          (i ? 5 : 3.5) +
          10 * (i ? 0.4 : 0.25) * Math.log10(d / 100) +
          r.normal() * 2.3 +
          (j === 50 ? 22 : 0),
        j < 80 ? 'train' : 'test',
      ]
    }),
  ])
}
export function syntheticTrace(s: Scenario = preset(), i = 0) {
  const b = s.bands[i],
    end = s.track.at(-1)!.t
  return csv([
    ['time_s', 'direction', 'freq_mhz', 'bw_mhz', 'i_plus_n_dbm'],
    ...Array.from({ length: 501 }, (_, j) => {
      const t = (end * j) / 500
      return [
        t,
        s.direction,
        b.center,
        b.bw,
        Math.max(-91, -94 + 23 * Math.max(0, Math.sin(t * 1.22)) ** 4 + 6 * Math.cos(0.6 * t)),
      ]
    }),
  ])
}
export function summaryJSON(s: Scenario, r: Result) {
  return JSON.stringify(
    {
      version: '1.0.0',
      name: s.name,
      seed: s.seed,
      stepMs: s.stepMs,
      direction: s.direction,
      policy: s.policy,
      summary: { low: r.low.summary, high: r.high.summary, auto: r.auto.summary },
      warnings: r.warnings,
      units: {
        duration: 's',
        p05: 'dB',
        median: 'dB',
        p95: 'dB',
        min: 'dB',
        meanRate: 'Mbps',
        p05Rate: 'Mbps',
        meanCapacity: 'Mbps',
        longest: 's',
        outage: 'fraction',
        belowDemand: 'fraction',
        lost: 'fraction',
        p95Delay: 'ms',
        switched: 'count',
        highTime: 'fraction',
        iLimited: 'fraction',
        avgI: 'dBm or -Inf',
        avgS: 'dBm',
        delivered: 'Mbit',
        queued: 'Mbit',
        meanBler: 'fraction',
      },
    },
    (_, v) => (v === -Infinity ? '-Inf' : v),
    2,
  )
}
export function syntheticSpectrum(s: Scenario = preset(), i = 0) {
  const b = s.bands[i],
    end = s.track.at(-1)!.t,
    bin = b.bw / 32
  return csv([
    ['time_s', 'direction', 'bin_center_mhz', 'bin_width_mhz', 'psd_dbm_hz'],
    ...Array.from({ length: 81 }, (_, j) => {
      const t = (end * j) / 80
      return Array.from({ length: 32 }, (_, k) => [
        t,
        s.direction,
        b.center - b.bw / 2 + (k + 0.5) * bin,
        bin,
        -164 + 22 * Math.exp(-0.5 * ((k - 13 * Math.sin(t / 8) - 16) / 4) ** 2),
      ])
    }).flat(),
  ])
}

export function intervalsCSV(end: number, windows?: [number, number][]) {
  const sample = Array.from({ length: Math.min(2000, Math.ceil(end / 0.4)) }, (_, j) => [
    j * 0.4,
    Math.min(end, j * 0.4 + 0.128),
  ])
  return csv([['start_s', 'end_s'], ...(windows ?? sample)])
}

export function syntheticCIR(s = preset(), i = 0) {
  const b = s.bands[i],
    end = s.track.at(-1)!.t
  return csv([
    ['time_s', 'direction', 'freq_mhz', 'bw_mhz', 'signal_dbm', 'delay_ns', 'h_re', 'h_im'],
    ...Array.from({ length: 241 }, (_, j) => {
      const t = (end * j) / 240,
        phi = t * 2.65
      const row = [t, s.direction, b.center, b.bw, -77 + 9 * Math.cos(t / 5)]
      return [
        [...row, 0, 1, 0],
        [...row, 36, 0.72 * Math.cos(phi), 0.72 * Math.sin(phi)],
        [...row, 109, 0.23, -0.16],
      ]
    }).flat(),
  ])
}
