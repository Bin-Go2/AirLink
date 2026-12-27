import { db, linear } from '../engine/math'

/** Single-stream structural sensitivity. Let h,g have unit-magnitude entries.
 * y = sqrt(S) h x + sqrt(c I) g u + e, Cov(e) = [N + (1-c) I] Id.
 * overlap = |h^H g|² / m². No array manifold or device combiner is assumed.
 * The optimum below uses an oracle disturbance covariance. */
export function combine(m: number, snr: number, inr: number, c: number, overlap: number) {
  if (
    ![1, 2, 4].includes(m) ||
    ![snr, inr, c, overlap].every(Number.isFinite) ||
    snr < -80 ||
    snr > 100 ||
    inr < -80 ||
    inr > 100 ||
    c < 0 ||
    c > 1 ||
    overlap < 0 ||
    overlap > 1
  )
    throw Error('阵列参数超出范围。')
  if (m === 1) overlap = 1
  const s = linear(snr),
    i = linear(inr)
  const diffuse = 1 + (1 - c) * i,
    correlated = m * c * i
  const one = s / (1 + i)
  const maximal = (m * s) / (diffuse + correlated * overlap)
  const optimum = m * s * ((1 - overlap) / diffuse + overlap / (diffuse + correlated))
  return { single: db(one), mrc: db(maximal), oracle: db(optimum), idealNoise: db(m * s) }
}
