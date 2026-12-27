/** Interpretable, regularized horizon risk. Inputs from training blocks only.
 * No random oversampling or class balancing: probabilities target time at risk. */
import { dimensions, type Variant } from './features'
export interface Sample {
  x: number[]
  y: number
}
export interface Fitted {
  variant: Variant
  mean: number[]
  scale: number[]
  coef: number[]
  iterations: number
}
const LAMBDA = 0.0005
export const logistic = (x: number) => (x < 0 ? Math.exp(x) / (1 + Math.exp(x)) : 1 / (1 + Math.exp(-x)))
const bound = (z: number) => Math.min(8, Math.max(-8, z))
export function estimate(p: Fitted, x: number[]) {
  let z = p.coef[0]
  for (let j = 0; j < p.mean.length; j++) z += p.coef[j + 1] * bound((x[j] - p.mean[j]) / p.scale[j])
  return logistic(z)
}
// Pivoted elimination for a small, strictly regularized Newton system.
function solve(h: Float64Array[], g: Float64Array) {
  const n = g.length
  for (let i = 0; i < n; i++) {
    let pivot = i
    for (let j = i + 1; j < n; j++) if (Math.abs(h[j][i]) > Math.abs(h[pivot][i])) pivot = j
    if (pivot !== i) {
      const row = h[i]
      h[i] = h[pivot]
      h[pivot] = row
      const v = g[i]
      g[i] = g[pivot]
      g[pivot] = v
    }
    const d = h[i][i]
    if (!Number.isFinite(d) || Math.abs(d) < 1e-12) throw Error('训练矩阵无效，请检查特征。')
    for (let j = i; j < n; j++) h[i][j] /= d
    g[i] /= d
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const factor = h[k][i]
        for (let j = i; j < n; j++) h[k][j] -= h[i][j] * factor
        g[k] -= g[i] * factor
      }
  }
  return g
}
export function fitRisk(data: Sample[], variant: Variant): Fitted {
  const n = data.length,
    p = dimensions[variant],
    q = p + 1
  const ones = data.reduce((s, r) => s + r.y, 0)
  if (ones <= 0 || ones >= n) throw Error('风险训练至少需要一个阳性和一个阴性窗口。')
  const mean = Array<number>(p).fill(0),
    scale = mean.slice(),
    coef = [Math.log(ones / (n - ones)), ...mean]
  if (!p) return { mean, scale, coef, variant, iterations: 0 }
  for (const { x } of data) for (let j = 0; j < p; j++) mean[j] += x[j] / n
  for (const { x } of data) for (let j = 0; j < p; j++) scale[j] += (x[j] - mean[j]) ** 2 / n
  for (let j = 0; j < p; j++) scale[j] = Math.sqrt(scale[j]) < 1e-6 ? 1 : Math.sqrt(scale[j])
  const mat = new Float64Array(n * q)
  for (let i = 0, r = 0; i < n; i++) {
    mat[r++] = 1
    for (let j = 0; j < p; j++) mat[r++] = bound((data[i].x[j] - mean[j]) / scale[j])
  }
  function objective(b: number[], h?: Float64Array[], g?: Float64Array) {
    let loss = 0
    for (let i = 0, r = 0; i < n; i++, r += q) {
      let z = 0
      for (let j = 0; j < q; j++) z += mat[r + j] * b[j]
      const label = data[i].y
      loss += Math.log1p(Math.exp(-Math.abs(z))) + Math.max(z, 0) - label * z
      if (h && g) {
        const pr = logistic(z),
          score = pr - label,
          w = pr * (1 - pr)
        for (let j = 0; j < q; j++) {
          const x = mat[r + j]
          g[j] += score * x
          if (!x) continue
          const v = w * x
          for (let k = 0; k <= j; k++) h[j][k] += v * mat[r + k]
        }
      }
    }
    for (let j = 1; j < q; j++) {
      loss += 0.5 * n * LAMBDA * b[j] ** 2
      if (h && g) {
        g[j] += n * LAMBDA * b[j]
        h[j][j] += n * LAMBDA
      }
    }
    return loss / n
  }
  let iterations = 0
  for (; iterations < 45; iterations++) {
    const h = Array.from({ length: q }, () => new Float64Array(q)),
      g = new Float64Array(q)
    const prev = objective(coef, h, g)
    for (let j = 0; j < q; j++) for (let k = 0; k < j; k++) h[k][j] = h[j][k]
    const step = solve(h, g)
    let rate = 1,
      cur = Infinity,
      candidate: number[] = []
    do {
      candidate = coef.map((v, j) => v - rate * step[j])
      cur = objective(candidate)
      if (cur <= prev + 1e-13) break
      rate *= 0.5
    } while (rate > 1e-8)
    if (!Number.isFinite(cur) || cur > prev + 1e-12) throw Error('拟合未能降低损失，请检查采样质量。')
    for (let j = 0; j < q; j++) coef[j] = candidate[j]
    if (Math.abs(cur - prev) < 1e-10) break
  }
  if (iterations >= 45) throw Error('模型未收敛，请检查输入。')
  return { mean, scale, coef, variant, iterations: iterations + 1 }
}
export type PointScore = { y: number; p: number }
/** Stepwise precision-recall area (AP). Ties are one threshold. */
export function score(samples: PointScore[]) {
  const sorted = samples.slice().sort((a, b) => b.p - a.p)
  const bins = Array.from({ length: 10 }, (_, j) => ({ lo: j / 10, n: 0, p: 0, y: 0 }))
  let pos = 0,
    prev = 0,
    ap = 0,
    brier = 0,
    loss = 0
  for (const [j, { p, y }] of sorted.entries()) {
    pos += y
    if (j === sorted.length - 1 || sorted[j + 1].p !== p) {
      ap += (pos - prev) * (pos / (j + 1))
      prev = pos
    }
    brier += (y - p) ** 2
    loss -= Math.log(Math.max(1e-15, y ? p : 1 - p))
    const b = bins[Math.min(9, Math.floor(p * 10))]
    b.n++
    b.p += p
    b.y += y
  }
  const n = samples.length
  const reliability = bins.filter((b) => b.n).map((b) => ({ ...b, p: b.p / b.n, y: b.y / b.n }))
  return {
    n,
    pos,
    base: n ? pos / n : null,
    ap: pos && pos < n ? ap / pos : null,
    brier: n ? brier / n : null,
    logLoss: n ? loss / n : null,
    ece: n ? reliability.reduce((sum, b) => sum + b.n * Math.abs(b.p - b.y), 0) / n : null,
    reliability,
  }
}
