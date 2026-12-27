/** Prospective counts of scorable onsets per fixed band. No DJI rate prior.
 * Equal 3 x 180 s arms, independent site-days. A Gamma frailty (CV > 0)
 * multiplies each day's rate. Poisson conditional on frailty, independent
 * of missingness. Equal exposures give an exact negative binomial total.
 */
export const rawHours = (3 * 180) / 3600
export function countTail(mu: number, k: number, shape = Infinity) {
  if (!Number.isInteger(k) || k < 1 || k > 500 || !Number.isFinite(mu) || mu < 0 || !(shape > 0))
    throw Error('事件计数假设超出范围。')
  if (mu === 0) return 0
  const poisson = shape === Infinity
  const ratio = (i: number) => (poisson ? mu / i : ((shape + i - 1) / i) * (mu / (mu + shape)))
  let logP = poisson ? -mu : -shape * Math.log1p(mu / shape)
  if (mu < k) {
    // Accumulate the short upper tail directly, avoiding 1-cdf cancellation.
    for (let i = 1; i <= k; i++) logP += Math.log(ratio(i))
    let term = 1,
      sum = 1
    for (let i = k + 1; i < 1e6; i++) {
      term *= ratio(i)
      sum += term
      if (term < sum * 1e-15) return Math.min(1, Math.exp(logP + Math.log(sum)))
    }
    throw Error('请检查事件率假设。')
  }
  // Sum the lower tail in the log domain, even when P(0) underflows.
  let s = logP
  for (let i = 1; i < k; i++) {
    logP += Math.log(ratio(i))
    s = Math.max(s, logP) + Math.log1p(Math.exp(-Math.abs(s - logP)))
  }
  return Math.max(0, -Math.expm1(s))
}

export function planStudy(rate: number, usable: number, k: number, certainty: number, cv: number) {
  if (
    !(
      rate >= 0 &&
      rate <= 200 &&
      usable >= 0.1 &&
      usable <= 1 &&
      Number.isInteger(k) &&
      k >= 1 &&
      k <= 500 &&
      certainty >= 0.5 &&
      certainty <= 0.999 &&
      cv >= 0 &&
      cv <= 2
    )
  )
    throw Error('计划参数不在可计算范围。')
  const perDay = rawHours * usable
  const probability = (groups: number) =>
    countTail(rate * perDay * groups, k, cv > 0 ? groups / (cv * cv) : Infinity)
  // Eight independent test groups are also required by the exploratory design.
  let high = 8,
    low = 7
  while (high < 1000000 && probability(high) < certainty) high = Math.min(1000000, 2 * high)
  const possible = rate > 0 && probability(high) >= certainty
  if (possible)
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2)
      if (probability(mid) >= certainty) high = mid
      else low = mid
    }
  const groups = possible ? high : null
  return {
    ratePerHour: rate,
    usable,
    threshold: k,
    certainty,
    siteRateCV: cv,
    plannedGroups: 12,
    plannedRawHours: 12 * rawHours,
    plannedHours: perDay * 12,
    expected: rate * perDay * 12,
    probability: probability(12),
    groups,
    singleBandHours: groups === null ? null : groups * perDay,
    dualBandRawHours: groups === null ? null : groups * rawHours * 2,
    extraGroups: groups === null ? null : Math.max(0, groups - 12),
    projectedProbability: groups === null ? null : probability(groups),
    // Solve P(total count = 0 | rate upper)=.05 under the stated count model.
    zeroUpper95:
      cv > 0
        ? Math.expm1((-Math.log(0.05) * cv * cv) / 12) / (perDay * cv * cv)
        : -Math.log(0.05) / (12 * perDay),
  }
}
