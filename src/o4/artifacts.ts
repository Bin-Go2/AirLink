import { csv } from '../engine/data'
import { type Report } from './evaluate'
import { type Series } from './features'
import { parts } from './records'
export function metricsCSV(b: Report) {
  const rows: (string | number | null | undefined)[][] = [
    [
      'monitor',
      'profile',
      'target',
      'variant',
      'test_groups',
      'events_all',
      'events_scorable',
      'valid_windows',
      'coverage',
      'positive_fraction',
      'average_precision',
      'brier',
      'log_loss',
      'ece_10',
      'threshold_from_cal',
      'budget_false_h',
      'tp',
      'false',
      'ignored',
      'recall_scorable',
      'recall_all',
      'precision',
      'false_h',
      'lead_p50_ms',
      'lead_p10_ms',
      'hits_guarded_ge250ms',
      'recall_all_guarded_ge250ms',
      'recall_all_ci_low',
      'recall_all_ci_high',
      'guarded_ci_low',
      'guarded_ci_high',
      'fph_ci_low',
      'fph_ci_high',
      'zero_false_upper_h',
      'note',
    ],
  ]
  for (const e of b.results) {
    const z = e.sizes.test
    const common = [b.monitor, b.model.profile, e.kind]
    for (const m of e.models) {
      const a = m.alarms,
        s = m.summary
      rows.push([
        ...common,
        m.variant,
        z.groups,
        z.events,
        z.visible,
        z.n,
        z.coverage,
        s.base,
        s.ap,
        s.brier,
        s.logLoss,
        s.ece,
        a?.threshold,
        b.maxFph,
        a?.hit,
        a?.falseCount,
        a?.ignored,
        a?.recall,
        a?.overallRecall,
        a?.precision,
        a?.fph,
        a?.medianLeadMs,
        a?.p10LeadMs,
        a?.useful,
        a?.usefulRecall,
        m.intervals?.overallRecall?.[0],
        m.intervals?.overallRecall?.[1],
        m.intervals?.usefulRecall?.[0],
        m.intervals?.usefulRecall?.[1],
        m.intervals?.fph?.[0],
        m.intervals?.fph?.[1],
        a?.zeroFalseUpper95,
        e.reasons.join(' '),
      ])
    }
    if (!e.models.length)
      rows.push([
        ...common,
        'unavailable',
        z.groups,
        z.events,
        z.visible,
        z.n,
        z.coverage,
        ...Array(rows[0].length - 10).fill(null),
        e.reasons.join(' '),
      ])
  }
  return csv(rows)
}
export function audits(ds: Series[]) {
  const rows: (string | number | null)[][] = [
    [
      'monitor',
      'run_id',
      'split',
      'block_id',
      'sync_slope',
      'sync_offset_ms',
      'sync_max_residual_ms',
      'sync_bound_ms',
      'usable_rf_ms',
      'missing_reported_ms',
      'overload_ms',
      'i_unresolved_ms',
      'clamped_ms',
      'max_step_ms',
      'features',
      'reviewed',
      'rc_lost',
      'unknown_masks',
    ],
  ]
  for (const s of ds) {
    const { flight: f, audit: a } = s
    rows.push([
      f.monitor,
      f.id,
      f.split,
      f.block,
      f.clock.slope,
      f.clock.offset,
      f.clock.residual,
      f.clock.uncertainty,
      a.validMs,
      a.missingMs,
      a.clippedMs,
      a.unresolvedMs,
      a.noiseLimitedMs,
      a.largestStep,
      s.features.length,
      Number(f.reviewed),
      f.events.rc_lost.length,
      f.events.unknown.length,
    ])
  }
  return csv(rows)
}
export function describe(b: Report) {
  return [
    b.monitor + ' · ' + b.aircraft + ' / ' + b.model.profile,
    ...b.warnings,
    ...b.results.map(
      (r) =>
        r.kind +
        ' · ' +
        parts.map((k) => k + ' ' + r.sizes[k].visible + '/' + r.sizes[k].events).join(' · ') +
        ' · ' +
        (r.models.length ? 'AP ' + (r.models.at(-1)?.summary.ap?.toFixed(3) ?? '—') : '不可拟合') +
        ' · ' +
        r.reasons.join(' '),
    ),
  ].join('\n')
}

/** Denominator includes all known starts in verified fixed-band runs,
 * even those occurring at the start of a record or lacking RF coverage. */
export function bandMetricsCSV(b: Report) {
  const rows: (string | number | null | undefined)[][] = [
    [
      'monitor',
      'profile',
      'target',
      'fixed_band_GHz',
      'runs',
      'groups',
      'hours',
      'events_all',
      'events_scorable',
      'coverage',
      'average_precision',
      'brier',
      'mean_minus_signal_brier',
      'ci_low',
      'ci_high',
      'burst_minus_mean_brier',
      'ci_low_burst',
      'ci_high_burst',
      'shared_threshold',
      'hit',
      'false',
      'recall_scorable',
      'recall_all',
      'precision',
      'false_h',
      'zero_false_upper_h',
      'lead_ms',
      'near_boundary',
      'lead_p10_ms',
      'hits_guarded_ge250ms',
      'recall_all_guarded_ge250ms',
      'recall_all_ci_low',
      'recall_all_ci_high',
      'guarded_ci_low',
      'guarded_ci_high',
      'fph_ci_low',
      'fph_ci_high',
    ],
  ]
  for (const e of b.results)
    for (const m of e.byBand) {
      const z = m.sizes,
        a = m.alarms,
        i = m.meanVsSignal,
        j = m.burstVsMean
      if (!z.runs) continue
      rows.push([
        b.monitor,
        b.model.profile,
        e.kind,
        m.band,
        z.runs,
        z.groups,
        z.hours,
        z.events,
        z.visible,
        z.coverage,
        m.summary.ap,
        m.summary.brier,
        i.deltaBrier,
        i.interval?.[0],
        i.interval?.[1],
        j.deltaBrier,
        j.interval?.[0],
        j.interval?.[1],
        a?.threshold,
        a?.hit,
        a?.falseCount,
        a?.recall,
        a?.overallRecall,
        a?.precision,
        a?.fph,
        a?.zeroFalseUpper95,
        a?.medianLeadMs,
        a?.edgeHits,
        a?.p10LeadMs,
        a?.useful,
        a?.usefulRecall,
        m.intervals?.overallRecall?.[0],
        m.intervals?.overallRecall?.[1],
        m.intervals?.usefulRecall?.[0],
        m.intervals?.usefulRecall?.[1],
        m.intervals?.fph?.[0],
        m.intervals?.fph?.[1],
      ])
    }
  return csv(rows)
}
