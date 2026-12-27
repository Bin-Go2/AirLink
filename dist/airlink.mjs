// src/engine/math.ts
var C = 299792458;
var KB = 1380649e-29;
var TAU = 2 * Math.PI;
var DEG = Math.PI / 180;
var clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
var lerp = (x, y, t) => x + (y - x) * t;
var db = (m) => m > 0 ? 10 * Math.log10(m) : -Infinity;
var linear = (d) => 10 ** (d / 10);
var hz = (fMHz) => fMHz * 1e6;
var wavelength = (f2) => C / hz(f2);
var fspl = (d, fMHz) => 20 * Math.log10(4 * Math.PI * Math.max(1, d) / wavelength(fMHz));
var noiseMw = (bwMHz, nfDb, tAnt = 290) => 1e3 * KB * hz(bwMHz) * (tAnt + 290 * (linear(nfDb) - 1));
var dist2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
var dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
var wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
var az = (a, b) => (Math.atan2(b.x - a.x, b.y - a.y) / DEG + 360) % 360;
var el = (a, b) => Math.atan2(b.z - a.z, dist2(a, b)) / DEG;
function sampleIndex(ts, t) {
  let lo = 0, hi = ts.length;
  while (lo + 1 < hi) {
    const m = lo + hi >>> 1;
    if (ts[m].t <= t) lo = m;
    else hi = m;
  }
  return lo;
}
function hash(seed, label) {
  let h = (seed ^ 2166136261) >>> 0;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 16777619) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 2146121005);
  h ^= h >>> 15;
  h = Math.imul(h, 2221713035);
  return (h ^ h >>> 16) >>> 0;
}
var Random = class {
  constructor(state) {
    this.state = state;
  }
  state;
  saved;
  next() {
    let z = this.state = this.state + 1831565813 | 0;
    z = Math.imul(z ^ z >>> 15, z | 1);
    z ^= z + Math.imul(z ^ z >>> 7, z | 61);
    return (((z ^ z >>> 14) >>> 0) + 0.5) / 4294967296;
  }
  exp(m) {
    return -Math.log(this.next()) * m;
  }
  normal() {
    if (this.saved !== void 0) {
      const n3 = this.saved;
      this.saved = void 0;
      return n3;
    }
    const r2 = Math.sqrt(-2 * Math.log(this.next())), a = TAU * this.next();
    this.saved = r2 * Math.sin(a);
    return r2 * Math.cos(a);
  }
};
function complexDivide(ar, ai, br, bi) {
  const v = br * br + bi * bi;
  return [(ar * br + ai * bi) / v, (ai * br - ar * bi) / v];
}

// src/engine/ofdm.ts
var SIZE = 128;
var n = SIZE;
function complex(n3) {
  return { x: new Float64Array(n3), y: new Float64Array(n3) };
}
function fft(z, inverse = false) {
  const { x, y } = z, N = x.length;
  if (!N || N & N - 1 || y.length !== N) throw Error("FFT \u957F\u5EA6\u5E94\u4E3A 2 \u7684\u5E42\u3002");
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j |= bit;
    if (i < j) {
      const a = x[j], b = y[j];
      x[j] = x[i];
      y[j] = y[i];
      x[i] = a;
      y[i] = b;
    }
  }
  for (let len = 2; len <= N; len *= 2) {
    const w = (inverse ? 1 : -1) * TAU / len, c = Math.cos(w), s2 = Math.sin(w);
    for (let start = 0; start < N; start += len) {
      let a = 1, b = 0;
      for (let i = start; i < start + len / 2; i++) {
        const j = i + len / 2, t = x[j] * a - y[j] * b, u = x[j] * b + y[j] * a;
        x[j] = x[i] - t;
        y[j] = y[i] - u;
        x[i] += t;
        y[i] += u;
        const next = a * c - b * s2;
        b = a * s2 + b * c;
        a = next;
      }
    }
  }
  const norm = 1 / Math.sqrt(N);
  for (let j = 0; j < N; j++) {
    x[j] *= norm;
    y[j] *= norm;
  }
  return z;
}
var signedTone = (k) => k < n / 2 ? k : k - n;
var addPath = (h, r2, shift) => {
  for (let k = 0; k < n; k++) {
    const arg = -TAU * signedTone(k) * shift / n, c = Math.cos(arg), s2 = Math.sin(arg);
    h.x[k] += r2.re * c - r2.im * s2;
    h.y[k] += r2.im * c + r2.re * s2;
  }
};
function blockChannel(paths, bw, cp) {
  if (!Number.isInteger(cp) || cp < 0 || cp > n) throw Error("\u4FDD\u62A4\u95F4\u9694\u987B\u4E3A 0\u2013128 \u7684\u6574\u6570\u6837\u70B9\u3002");
  if (!Number.isFinite(bw) || bw <= 0 || bw > 80 || !paths.length) throw Error("\u7F3A\u5C11\u6709\u6548\u7684\u5E26\u5BBD\u6216\u590D\u4FE1\u9053\u3002");
  const T = n + cp, h = complex(n), origin = Math.min(...paths.map((r2) => r2.delayNs));
  const groups = /* @__PURE__ */ new Map();
  let span = 0, history = 0, raw = 0;
  for (const ray of paths) {
    if (!Number.isFinite(ray.re + ray.im + ray.delayNs) || ray.delayNs < 0 || ray.delayNs > 1e5)
      throw Error("\u65E0\u6548\u7684 OFDM \u62BD\u5934\u3002");
    const delay = (ray.delayNs - origin) * bw * 1e-3;
    span = Math.max(span, delay);
    raw += ray.re ** 2 + ray.im ** 2;
    addPath(h, ray, delay);
    for (let from = 0; from < n; ) {
      const q = Math.floor((from - delay + cp + 1e-10) / T);
      const to = Math.min(n, Math.ceil(n + delay + q * T - 1e-10));
      if (to <= from || q > 0) throw Error("OFDM \u7B26\u53F7\u8FB9\u754C\u5F02\u5E38\u3002");
      history = Math.max(history, -q);
      const key = q + "_" + from + "_" + to;
      if (!groups.has(key)) groups.set(key, { q, from, to, h: complex(n) });
      addPath(groups.get(key).h, ray, delay + q * T);
      from = to;
    }
  }
  let total = 0;
  for (let k = 0; k < n; k++) total += h.x[k] ** 2 + h.y[k] ** 2;
  if (!(total > 1e-14 * raw * n)) throw Error("128 \u8F7D\u6CE2\u7F51\u683C\u4E0A\u4FE1\u9053\u9000\u5316\uFF0C\u8BF7\u6838\u5BF9\u62BD\u5934\u3002");
  const gain = Math.sqrt(n / total);
  const parts = Array.from(groups.values());
  for (const c of [h, ...parts.map((v) => v.h)])
    for (let k = 0; k < n; k++) {
      c.x[k] *= gain;
      c.y[k] *= gain;
    }
  const scratch = complex(n);
  function receive(symbol, cfoFraction = 0) {
    const y = complex(n);
    for (const g of parts) {
      const input = symbol(g.q);
      for (let k = 0; k < n; k++) {
        const a = input.x[k], b = input.y[k];
        scratch.x[k] = a * g.h.x[k] - b * g.h.y[k];
        scratch.y[k] = a * g.h.y[k] + b * g.h.x[k];
      }
      fft(scratch, true);
      for (let j = g.from; j < g.to; j++) {
        y.x[j] += scratch.x[j];
        y.y[j] += scratch.y[j];
      }
    }
    if (cfoFraction)
      for (let j = 0; j < n; j++) {
        const phase = TAU * cfoFraction * (j - (n - 1) / 2) / n, c = Math.cos(phase), s2 = Math.sin(phase);
        const a = y.x[j], b = y.y[j];
        y.x[j] = a * c - b * s2;
        y.y[j] = a * s2 + b * c;
      }
    return fft(y);
  }
  return { receive, h, history, span, parts: parts.length };
}
var waveDefault = { qam: 16, cp: 8, cfo: 0, blocks: 128 };
var conditions = ["clean", "noise", "all"];
function counter() {
  return { errors: 0, errorEnergy: 0, per: new Float64Array(n) };
}
function waveform(snap2, opts, seed) {
  const { qam: m, cp, blocks, cfo } = opts, bw = snap2.budget.bandwidth;
  if (!Number.isInteger(blocks) || blocks < 1 || blocks > 4096 || ![4, 16, 64, 256].includes(m) || !Number.isFinite(cfo) || Math.abs(cfo) > 0.5)
    throw Error("OFDM \u8BD5\u9A8C\u53C2\u6570\u8D85\u51FA\u8303\u56F4\u3002");
  const bps = Math.log2(m), bits = opts.bits ?? n * blocks * bps;
  if (!Number.isInteger(bits) || bits < 1 || bits > n * blocks * bps || bits % bps)
    throw Error("\u6BD4\u7279\u6570\u9700\u5BF9\u5E94\u5B8C\u6574\u6570\u636E\u7B26\u53F7\u3002");
  const chan = blockChannel(snap2.paths, bw, cp);
  if (chan.parts * blocks > 1e5) throw Error("CIR \u548C\u7B26\u53F7\u6570\u7684\u7EC4\u5408\u8BA1\u7B97\u91CF\u8FC7\u5927\uFF0C\u8BF7\u964D\u4F4E\u7B26\u53F7\u6570\u3002");
  const symRandom = new Random(hash(seed, "ofdm-symbols")), nr = new Random(hash(seed, "ofdm-noise")), ir = new Random(hash(seed, "ofdm-background"));
  const side = Math.sqrt(m), scale = Math.sqrt(2 * (m - 1) / 3), ref = (i) => (2 * i + 1 - side) / scale;
  const table = Array.from({ length: side }, (_, k) => ref(k));
  const gray = (x) => x ^ x >>> 1;
  const err = (x, y) => {
    const a = Math.round((x * scale + side - 1) / 2), b = Math.min(side - 1, Math.max(0, Math.round((y * scale + side - 1) / 2)));
    let v = gray(a) ^ gray(b), s2 = 0;
    while (v) {
      v &= v - 1;
      s2++;
    }
    return s2;
  };
  const history = [], avg = linear(snap2.budget.total);
  const cnt = { clean: counter(), noise: counter(), all: counter() }, h = chan.h;
  const refTone = new Float64Array(n);
  const sub = Array.from({ length: n }, (_, k) => {
    const order = signedTone(k) + n / 2, element = snap2.tones[Math.floor(order * snap2.tones.length / n)];
    const noise = snap2.tones.length * linear(element.n) / avg;
    const interference = snap2.tones.length * linear(element.i) / avg;
    const gain = h.x[k] ** 2 + h.y[k] ** 2;
    return { n: Math.sqrt(noise / 2), i: Math.sqrt(interference / 2), gain, den: Math.max(gain, 1e-18) };
  });
  let energy = 0;
  for (let block = -chan.history; block < blocks; block++) {
    const r2 = block < 0 ? new Random(hash(seed, "ofdm-preroll" + block)) : symRandom;
    const input = complex(n);
    for (let k = 0; k < n; k++) {
      input.x[k] = table[Math.floor(r2.next() * side)];
      input.y[k] = table[Math.floor(r2.next() * side)];
    }
    history.push(input);
    if (history.length > chan.history + 1) history.shift();
    if (block < 0) continue;
    const y = chan.receive((q) => history[history.length - 1 + q], cfo);
    for (let k = 0; k < n && (block * n + k) * bps < bits; k++) {
      const { n: a, i: b, den } = sub[k];
      const x = input.x[k], z = input.y[k], e = x * x + z * z;
      refTone[k] += e;
      energy += e;
      let u = y.x[k], v = y.y[k];
      for (const id of conditions) {
        if (id === "noise") {
          u += a * nr.normal();
          v += a * nr.normal();
        }
        if (id === "all") {
          u += b * ir.normal();
          v += b * ir.normal();
        }
        const re = (u * h.x[k] + v * h.y[k]) / den, im = (v * h.x[k] - u * h.y[k]) / den;
        const distance = (re - x) ** 2 + (im - z) ** 2;
        const c = cnt[id];
        c.per[k] += distance;
        c.errorEnergy += distance;
        c.errors += err(x, re) + err(z, im);
      }
    }
  }
  const reduce = (x) => ({
    errors: x.errors,
    evm: Math.sqrt(x.errorEnergy / energy),
    ber: x.errors / bits
  });
  const ordered = Array.from({ length: n }, (_, l) => {
    const k = (l + n / 2) % n;
    const ev = (c) => refTone[k] ? Math.sqrt(c.per[k] / refTone[k]) : 0;
    return {
      k: signedTone(k),
      offsetMHz: signedTone(k) * bw / n,
      gainDb: db(sub[k].gain),
      clean: ev(cnt.clean),
      noise: ev(cnt.noise),
      all: ev(cnt.all)
    };
  });
  return {
    bits,
    toneSpacingHz: bw * 1e6 / n,
    rawMbps: bw * bps * n / (n + cp),
    blockUs: (n + cp) / bw,
    cpNs: 1e3 * cp / bw,
    spanNs: 1e3 * chan.span / bw,
    history: chan.history,
    timeMs: blocks * (n + cp) / bw * 1e-3,
    clean: reduce(cnt.clean),
    noise: reduce(cnt.noise),
    all: reduce(cnt.all),
    tones: ordered
  };
}

// src/engine/types.ts
var policies = ["low", "high", "auto"];
var bands = [0, 1];
var duration = (s2) => s2.track.at(-1).t;
var demand = (s2) => s2.direction === "down" ? s2.service.videoMbps : s2.service.commandMbps;

// src/engine/geometry.ts
function interpolate(track, time2) {
  const t = clamp(time2, 0, track[track.length - 1].t);
  const j = Math.min(sampleIndex(track, t), track.length - 2);
  const a = track[j], b = track[j + 1], dt = b.t - a.t, k = (t - a.t) / dt;
  const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt, vz = (b.z - a.z) / dt;
  return {
    t,
    x: lerp(a.x, b.x, k),
    y: lerp(a.y, b.y, k),
    z: lerp(a.z, b.z, k),
    yaw: (a.yaw + wrap(b.yaw - a.yaw) * k + 360) % 360,
    pitch: lerp(a.pitch, b.pitch, k),
    roll: lerp(a.roll, b.roll, k),
    vx,
    vy,
    vz,
    speed: Math.hypot(vx, vy, vz)
  };
}
function inPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function bounds(poly) {
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (const p of poly) {
    xmin = Math.min(xmin, p.x);
    xmax = Math.max(xmax, p.x);
    ymin = Math.min(ymin, p.y);
    ymax = Math.max(ymax, p.y);
  }
  return { xmin, xmax, ymin, ymax };
}
function prepare(obstacles) {
  return obstacles.map((o) => ({ ...o, ...bounds(o.polygon) }));
}
function spans(a, b, poly) {
  const t = [0, 1], x = b.x - a.x, y = b.y - a.y;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[i], q = poly[j], dx = q.x - p.x, dy = q.y - p.y, det = x * dy - y * dx;
    if (Math.abs(det) < 1e-10) continue;
    const at = ((p.x - a.x) * dy - (p.y - a.y) * dx) / det, edge = ((p.x - a.x) * y - (p.y - a.y) * x) / det;
    if (edge >= -1e-9 && edge <= 1 + 1e-9 && at > 0 && at < 1) t.push(at);
  }
  t.sort((x2, y2) => x2 - y2);
  const output = [];
  for (let i = 1; i < t.length; i++) {
    if (t[i] - t[i - 1] < 1e-10) continue;
    const mid = (t[i - 1] + t[i]) / 2;
    if (inPolygon({ x: a.x + x * mid, y: a.y + y * mid }, poly)) output.push([t[i - 1], t[i]]);
  }
  return output;
}
function knifeLoss(v) {
  if (v <= -0.78) return 0;
  return Math.max(0, 6.9 + 20 * Math.log10(Math.hypot(v - 0.1, 1) + v - 0.1));
}
function profile(a, b, env, detail = false) {
  const range = dist(a, b), horizontal = dist2(a, b), elevation = el(a, b), azimuth = az(a, b);
  const walls = [];
  let nuFactor = -Infinity, clearance = Infinity, obstacle = "", edgeAt = 0, foliageM = 0;
  let groundClear = true, blocked = false, inside = false, steep = false;
  const reflectionAt = a.z / (a.z + b.z);
  const loX = Math.min(a.x, b.x), hiX = Math.max(a.x, b.x), loY = Math.min(a.y, b.y), hiY = Math.max(a.y, b.y);
  for (const o of env) {
    if (o.xmin > hiX || o.xmax < loX || o.ymin > hiY || o.ymax < loY) continue;
    for (const [entry, exit] of spans(a, b, o.polygon)) {
      if (detail) walls.push({ entry, exit, height: o.height, id: o.id, name: o.name, kind: o.kind });
      const z1 = lerp(a.z, b.z, entry), z2 = lerp(a.z, b.z, exit);
      const lowest = Math.min(z1, z2);
      if (Math.abs(a.z - (a.z + b.z) * clamp(reflectionAt, entry, exit)) <= o.height) groundClear = false;
      if (o.kind === "trees") {
        if (o.height > lowest)
          foliageM += range * (exit - entry) * (Math.abs(z1 - z2) < 1e-8 ? 1 : clamp((o.height - lowest) / Math.abs(z1 - z2)));
        continue;
      }
      if (lowest <= o.height) blocked = true;
      if (entry === 0 && a.z <= o.height || exit === 1 && b.z <= o.height) inside = true;
      const stationary = (a.z - o.height) / (a.z + b.z - 2 * o.height);
      for (const k of [entry, exit, stationary]) {
        if (!(k > 0 && k < 1 && k >= entry && k <= exit)) continue;
        const c = lerp(a.z, b.z, k) - o.height;
        const h = -c * horizontal / Math.max(range, 1e-9);
        const v = h * Math.sqrt(2 / (Math.max(1, range) * k * (1 - k)));
        if (v > nuFactor) {
          nuFactor = v;
          clearance = c;
          edgeAt = k;
          obstacle = o.name;
          steep = Math.abs(h) / (Math.max(range, 1e-9) * k * (1 - k)) > 0.2;
        }
      }
    }
  }
  if (inside) {
    nuFactor = Math.max(nuFactor, 8);
    steep = true;
  }
  return {
    range,
    horizontal,
    elevation,
    azimuth,
    walls,
    foliageM,
    nuFactor,
    clearance,
    edgeAt,
    obstacle,
    blocked,
    groundClear,
    steep,
    inside
  };
}
function groundLoss(a, g, target, incoming) {
  if (a.pointing === "omni") return 0;
  const azi = a.pointing === "track" ? az(g, target) : a.azimuth;
  const elev = a.pointing === "track" ? el(g, target) : a.elevation;
  const e = el(g, incoming) * DEG;
  const dot = Math.cos(e) * Math.cos(elev * DEG) * Math.cos((az(g, incoming) - azi) * DEG) + Math.sin(e) * Math.sin(elev * DEG);
  const theta = Math.acos(clamp(dot, -1, 1)) / DEG;
  return Math.min(28, 12 * (theta / a.hpbw) ** 2);
}
function airLoss(a, p, other) {
  if (!a.airPattern) return { pattern: 0, polar: 0 };
  const y = p.yaw * DEG, t = p.pitch * DEG, r2 = p.roll * DEG;
  const ux = Math.cos(y) * Math.sin(r2) - Math.sin(y) * Math.sin(t) * Math.cos(r2);
  const uy = -Math.sin(y) * Math.sin(r2) - Math.cos(y) * Math.sin(t) * Math.cos(r2);
  const uz = Math.cos(t) * Math.cos(r2);
  const d = Math.max(dist(p, other), 1e-9), nx = (other.x - p.x) / d, ny = (other.y - p.y) / d, nz = (other.z - p.z) / d;
  const dot = nx * ux + ny * uy + nz * uz;
  const nd = Math.max(0, 1 - dot * dot), ng = Math.max(0, 1 - nz * nz);
  const pol = nd * ng > 1e-8 ? clamp((uz - dot * nz) ** 2 / (nd * ng)) : 1;
  const front = nx * Math.sin(y) * Math.cos(t) + ny * Math.cos(y) * Math.cos(t) + nz * Math.sin(t);
  const pattern = -db(0.16 + 0.84 * nd) + a.bodyLoss * Math.max(0, -front) ** 2;
  return { pattern, polar: -db(Math.max(linear(-a.polFloor), pol)) };
}

// src/engine/urban.json
var urban_default = {
  los: [
    -1.963136686,
    -0.283572682,
    -0.091521659,
    5.732204771,
    -4.639401695
  ],
  nlos: [
    0.83046875,
    5.86240644,
    7.01038716,
    -22.868803685,
    52.661528996,
    2.173280508,
    2.461393563,
    2.567116056
  ]
};

// src/engine/channel.ts
function reflection(c, mhz, sinG) {
  const er = c.groundEps, ei = -c.conductivity / (TAU * hz(mhz) * 88541878128e-22);
  const re = er - (1 - sinG * sinG), m = Math.hypot(re, ei);
  const u = Math.sqrt((m + re) * 0.5), v = -Math.sqrt(Math.max(0, (m - re) * 0.5));
  const a = c.polarization === "TE" ? sinG : er * sinG, b = c.polarization === "TE" ? 0 : ei * sinG;
  const [gr, gi] = complexDivide(a - u, b - v, a + u, b + v);
  const attenuation = Math.exp(-2 * (TAU * c.roughness * sinG / wavelength(mhz)) ** 2);
  return { re: gr * attenuation, im: gi * attenuation };
}
function urbanExcess(mhz, d, sinEl, blocked, n3, len) {
  const b = blocked ? urban_default.nlos : urban_default.los;
  n3 = clamp(n3, 0, 12);
  const x = [
    1,
    Math.log10(Math.max(d, 1) / 100),
    Math.log10(mhz / 2400),
    sinEl,
    sinEl ** 2,
    n3,
    Math.max(0, n3 - 4),
    Math.log1p(len / 10)
  ];
  return b.reduce((a, v, j) => a + v * x[j], 0);
}
function urbanLoss(f2, g, z0, z1) {
  let n3 = 0, len = 0;
  for (const w of g.walls) {
    if (w.kind === "trees") continue;
    const a = z0 + (z1 - z0) * w.entry, b = z0 + (z1 - z0) * w.exit, min = Math.min(a, b);
    if (w.height < min) continue;
    len += (w.exit - w.entry) * g.range * (a === b ? 1 : clamp((w.height - min) / Math.abs(b - a)));
    n3 += (w.entry > 0 ? 1 : 0) + (w.exit < 1 ? 1 : 0);
  }
  return urbanExcess(f2, g.range, Math.abs(Math.sin(g.elevation * DEG)), g.blocked, n3, len);
}
function fieldGenerator(seed, d, count2 = 64) {
  const r2 = new Random(seed);
  const waves = Array.from({ length: count2 }, () => {
    const q = 1 / (Math.max(1e-5, Math.abs(r2.normal())) * d);
    return [r2.normal() * q, r2.normal() * q, r2.normal() * q, TAU * r2.next()];
  });
  return (p) => {
    let sum = 0;
    for (const a of waves) sum += Math.cos(a[0] * p.x + a[1] * p.y + a[2] * p.z + a[3]);
    return sum * Math.sqrt(2 / count2);
  };
}
function scatter(seed, n3) {
  const r2 = new Random(seed);
  return Array.from({ length: n3 }, (_, j) => {
    const az2 = TAU * (j + r2.next()) / n3, el2 = (r2.next() - 0.5) * Math.PI / 2;
    return {
      x: Math.cos(az2) * Math.cos(el2),
      y: Math.sin(az2) * Math.cos(el2),
      z: Math.sin(el2),
      initial: TAU * r2.next()
    };
  });
}
var SCATTERS = 12;
function sceneRandom(s2) {
  const a = fieldGenerator(hash(s2.seed, "shadow"), s2.channel.decorrelation);
  const b = fieldGenerator(hash(s2.seed, "shadow high"), s2.channel.decorrelation);
  const rho = s2.channel.crossBand;
  const clusters = [0, 1].map(
    (i) => Array.from(
      { length: 1 + s2.antenna.branches },
      (_, k) => scatter(hash(s2.seed, "diffuse" + i + "-" + k), SCATTERS)
    )
  );
  return {
    shadow: (p, i) => i === 0 ? a(p) : rho * a(p) + Math.sqrt(1 - rho * rho) * b(p),
    clusters
  };
}
function traceAt(s2, i, t) {
  const tr = s2.traces[i];
  if (!tr || tr.direction !== s2.direction || tr.center !== s2.bands[i].center || tr.bw !== s2.bands[i].bw)
    return;
  if (t < tr.points[0].t || t > tr.points.at(-1).t || tr.exclusiveEnd && t >= tr.points.at(-1).t - 1e-10)
    return;
  return tr.points[sampleIndex(tr.points, t)];
}
function rmsDelay(rays) {
  let energy = 0, first = 0, second = 0;
  for (const r2 of rays) {
    const power = r2.re * r2.re + r2.im * r2.im;
    energy += power;
    first += power * r2.delayNs;
    second += power * r2.delayNs * r2.delayNs;
  }
  if (energy === 0) return 0;
  return Math.sqrt(Math.max(0, second / energy - (first / energy) ** 2));
}
function transfer(rays, bw, n3) {
  const re = new Float64Array(n3), im = new Float64Array(n3), power = new Float64Array(n3);
  for (const r2 of rays) {
    const step = -TAU * bw * 1e-3 * r2.delayNs / n3, a0 = -step * (n3 - 1) / 2;
    const c = Math.cos(step), d = Math.sin(step);
    let x = r2.re * Math.cos(a0) - r2.im * Math.sin(a0), y = r2.im * Math.cos(a0) + r2.re * Math.sin(a0);
    for (let i = 0; i < n3; i++) {
      re[i] += x;
      im[i] += y;
      const t = c * x - d * y;
      y = c * y + d * x;
      x = t;
    }
  }
  let avg = 0;
  for (let i = 0; i < n3; i++) {
    power[i] = re[i] * re[i] + im[i] * im[i];
    avg += power[i];
  }
  return { re, im, power, avg: avg / n3 };
}
function channel(s2, p, g, i, rand, trace, planning = false) {
  const a = s2.antenna, c = s2.channel, b = s2.bands[i], ground = s2.ground;
  const mhz = b.center, n3 = c.bins, lambda = wavelength(mhz), r2 = Math.max(1, g.range);
  const down = s2.direction === "down", eirp = down ? b.airEirp : b.groundEirp, rxGain = down ? b.groundGain : b.airGain;
  const extPath = trace?.pathLoss !== void 0, extSignal = trace?.signal !== void 0;
  const model = extPath || extSignal ? "external" : c.mode;
  const geom = model === "geometry" || model === "fading";
  const withDiffuse = model === "fading" && !planning;
  const doppler = -((p.x - ground.x) * p.vx + (p.y - ground.y) * p.vy + (p.z - ground.z) * p.vz) / (r2 * lambda);
  const air = airLoss(a, p, ground), groundPattern = groundLoss(a, ground, p, p);
  const diffraction = geom && c.diffraction ? knifeLoss(g.nuFactor / Math.sqrt(lambda)) : 0;
  const foliage = geom || model === "urban" ? Math.min(35, g.foliageM * c.foliage * (mhz / 2440) ** 0.35) : 0;
  const free = fspl(r2, mhz);
  const cal = b.calibration;
  const correction = model === "fitted" ? cal.bias100 + 10 * (cal.exponent - 2) * Math.log10(r2 / 100) : model === "urban" ? urbanLoss(mhz, g, ground.z, p.z) : extPath ? trace.pathLoss - free : 0;
  const sigma = model === "fitted" ? cal.sigma : model === "fading" ? c.sigma : 0;
  const shadow = sigma && !planning ? rand.shadow(p, i) * sigma : 0;
  const base2 = extSignal ? trace.signal : eirp + rxGain - free - diffraction - foliage - correction - shadow - air.pattern - air.polar - groundPattern - a.miscLoss;
  const kDb = withDiffuse ? g.blocked ? c.kNLoS : c.kLoS : null;
  const k = linear(kDb ?? 0);
  const spec = withDiffuse ? Math.sqrt(k / (k + 1)) : 1;
  const direct = {
    label: g.blocked && geom && c.diffraction ? "\u4E3B\u5203\u7ED5\u5C04" : "\u53C2\u8003\u4E3B\u5F84",
    delayNs: 0,
    re: spec,
    im: 0,
    doppler
  };
  const reference = [direct];
  if (geom && c.reflect && g.groundClear && !g.blocked && g.range >= 1 && g.horizontal > 0.1) {
    const rr = Math.hypot(g.horizontal, p.z + ground.z);
    const delta = 4 * p.z * ground.z / (rr + r2);
    const phase = -TAU * delta / lambda;
    const gamma = reflection(c, mhz, (p.z + ground.z) / rr);
    const amp = spec * r2 / rr;
    reference.push({
      label: "\u5730\u9762\u53CD\u5C04",
      delayNs: 1e9 * delta / C,
      re: amp * (gamma.re * Math.cos(phase) - gamma.im * Math.sin(phase)),
      im: amp * (gamma.im * Math.cos(phase) + gamma.re * Math.sin(phase)),
      doppler: -((p.x - ground.x) * p.vx + (p.y - ground.y) * p.vy + (p.z + ground.z) * p.vz) / (rr * lambda)
    });
  }
  const branches = withDiffuse ? a.branches : 1;
  let best = -1, bestPower = -1, paths = reference, h;
  for (let j = 0; j < branches; j++) {
    const rays = reference.slice();
    if (withDiffuse) {
      const w = 1 / Math.sqrt(SCATTERS * (k + 1)), rho = a.corr;
      for (let l = 0; l < SCATTERS; l++) {
        const delayNs = -Math.log(1 - (l + 0.5) / SCATTERS) * c.delayNs * (g.blocked ? 1.7 : 1);
        for (let q = 0; q < 2; q++) {
          const alpha = q ? Math.sqrt(1 - rho) : Math.sqrt(rho);
          if (!alpha) continue;
          const v = rand.clusters[i][q ? j + 1 : 0][l];
          const phase = v.initial - TAU * ((p.x - ground.x) * v.x + (p.y - ground.y) * v.y + (p.z - ground.z) * v.z - g.range) / lambda;
          const fd = -(p.vx * v.x + p.vy * v.y + p.vz * v.z) / lambda;
          rays.push({
            label: "\u6563\u5C04 " + (l + 1) + (q ? "b" : "a"),
            delayNs,
            re: w * alpha * Math.cos(phase),
            im: w * alpha * Math.sin(phase),
            doppler: fd
          });
        }
      }
    }
    const h0 = transfer(rays, b.bw, n3);
    if (h0.avg > bestPower) {
      bestPower = h0.avg;
      h = h0;
      paths = rays;
      best = j;
    }
  }
  if (trace?.taps) {
    const rays = trace.taps.map(([delayNs, re, im], k2) => ({
      label: "\u8F93\u5165\u62BD\u5934 " + (k2 + 1),
      delayNs,
      re,
      im,
      doppler: NaN
    }));
    const avg = transfer(rays, b.bw, n3).avg;
    const power = rays.reduce((v, x) => v + x.re * x.re + x.im * x.im, 0);
    if (!(avg > 1e-14 * power)) throw Error("\u5916\u90E8 CIR \u5728\u5F53\u524D\u7F51\u683C\u4E0A\u9000\u5316\uFF0C\u8BF7\u63D0\u9AD8\u5B50\u5E26\u6570\u6216\u68C0\u67E5\u62BD\u5934\u5EF6\u8FDF\u3002");
    const scale = 1 / Math.sqrt(avg);
    paths = rays.map((a2) => ({ ...a2, re: a2.re * scale, im: a2.im * scale }));
    h = transfer(paths, b.bw, n3);
    bestPower = 1;
  }
  const baseMw = linear(base2), signalMw = Math.max(1e-280, baseMw * bestPower);
  const toneMw = h.power.map((v) => baseMw * v / n3);
  const budget = {
    freq: mhz,
    bandwidth: b.bw,
    eirp,
    rxGain,
    fspl: free,
    diffraction,
    foliage,
    correction,
    shadow,
    airPattern: air.pattern,
    polarLoss: air.polar,
    groundPattern,
    misc: a.miscLoss,
    base: base2,
    fading: db(Math.max(bestPower, 1e-280)),
    total: db(signalMw),
    branch: best + 1,
    doppler,
    rmsNs: rmsDelay(paths),
    kDb,
    mode: model
  };
  return { budget, toneMw, signalMw, paths, transfer: h };
}

// src/engine/interference.ts
function overlap(l, h, x, y) {
  return Math.max(0, Math.min(h, y) - Math.max(l, x));
}
function weights(src, b, bins, acsDb) {
  const w = new Float64Array(bins);
  if (Math.abs(src.center - b.center) > 1e3) return { w, total: 0 };
  const L = src.center - src.bw / 2, R = L + src.bw;
  const q = linear(-src.leakageDb), df = b.bw / bins;
  let direct = 0;
  for (let i = 0; i < bins; i++) {
    const a = b.center - b.bw / 2 + i * df, z = a + df;
    w[i] = ((1 - q) * overlap(a, z, L, R) + q / 2 * (overlap(a, z, L - src.bw, L) + overlap(a, z, R, R + src.bw))) / src.bw;
    direct += w[i];
  }
  const separation = Math.max(0, Math.abs(src.center - b.center) - (src.bw + b.bw) / 2);
  const alpha = linear(-acsDb) / (1 + (separation / b.bw) ** 4);
  const leak = clamp(1 - direct) * alpha;
  for (let i = 0; i < bins; i++) w[i] += leak / bins;
  return { w, total: clamp(direct + leak) };
}
function occupancy(src, end) {
  return src.windows ? clamp(src.windows.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(end, b) - a), 0) / end) : src.duty;
}
function activityPlan(src, seed, end) {
  if (!src.active) return { initial: false, events: [] };
  if (src.windows) {
    const events2 = [];
    for (const [a, b] of src.windows) {
      if (a >= end) break;
      events2.push(a);
      if (b < end) events2.push(b);
    }
    return { initial: false, events: events2 };
  }
  if (src.duty === 0) return { initial: false, events: [] };
  if (src.duty === 1) return { initial: true, events: [] };
  const rand = new Random(hash(seed, "source-" + src.id));
  const initial = rand.next() < src.duty;
  const on = src.onMs * 1e-3, off = on * (1 - src.duty) / src.duty;
  let busy = initial, t = 0;
  const events = [];
  while ((t += rand.exp(busy ? on : off)) < end) {
    events.push(t);
    busy = !busy;
    if (events.length > 2e6) throw Error("\u7A81\u53D1\u4E8B\u4EF6\u8FC7\u591A\uFF0C\u8BF7\u589E\u5927\u53D1\u9001\u65F6\u957F\u6216\u7F29\u77ED\u822A\u8FF9\u3002");
  }
  return { initial, events };
}
function activity(plans, t, dt) {
  let mask = 0;
  const e = [];
  for (let j = 0; j < plans.length; j++) {
    const { events, initial } = plans[j];
    let a = 0, b = events.length;
    while (a < b) {
      const m2 = a + b >>> 1;
      if (events[m2] <= t) a = m2 + 1;
      else b = m2;
    }
    if (initial !== !!(a & 1)) mask |= 1 << j;
    while (a < events.length && events[a] < t + dt) {
      e.push({ t: events[a], bit: 1 << j });
      a++;
    }
  }
  if (!e.length) return [{ mask, weight: 1 }];
  e.sort((a, b) => a.t - b.t);
  const m = /* @__PURE__ */ new Map();
  let at = t;
  for (const evt of e) {
    m.set(mask, (m.get(mask) ?? 0) + (evt.t - at) / dt);
    at = evt.t;
    mask ^= evt.bit;
  }
  m.set(mask, (m.get(mask) ?? 0) + (t + dt - at) / dt);
  return Array.from(m, ([mask2, weight]) => ({ mask: mask2, weight: clamp(weight) })).filter((s2) => s2.weight > 0);
}
function context(s2, planning = false) {
  const env = prepare(s2.obstacles);
  return {
    env,
    random: sceneRandom(s2),
    planning,
    duties: s2.sources.map((src) => occupancy(src, duration(s2))),
    plans: planning ? [] : s2.sources.map((a) => activityPlan(a, s2.seed, duration(s2))),
    filters: bands.map((i) => s2.sources.map((a) => weights(a, s2.bands[i], s2.channel.bins, s2.channel.acsDb))),
    // Downlink interferer propagation to the stationary ground receiver is fixed.
    sourceProfiles: s2.direction === "down" ? s2.sources.map((a) => profile(s2.ground, a, env)) : []
  };
}
function otherPower(s2, p, i, ctx, src, j) {
  const a = s2.antenna, c = s2.channel, b = s2.bands[i], down = s2.direction === "down", rx = down ? s2.ground : p;
  const d = Math.max(1, dist(rx, src));
  const pat = down ? groundLoss(a, s2.ground, p, src) : airLoss(a, p, src).pattern;
  const gain = down ? b.groundGain : b.airGain;
  const geom = c.mode !== "free" && c.diffraction;
  const g = geom ? down ? ctx.sourceProfiles[j] : profile(p, src, ctx.env) : null;
  const loss = g ? knifeLoss(g.nuFactor / Math.sqrt(wavelength(src.center))) + Math.min(35, c.foliage * g.foliageM * (src.center / 2440) ** 0.35) : 0;
  const mw = linear(
    src.eirp + gain - pat - src.extraLoss - fspl(d, src.center) - 10 * (src.exponent - 2) * Math.log10(d) - loss
  );
  return { distance: d, mw };
}
function rf(s2, ctx, p, g, i, act, detail = false, span = Math.min(s2.stepMs / 1e3, duration(s2) - p.t)) {
  const b = s2.bands[i], n3 = s2.channel.bins, planning = ctx.planning;
  const trace = planning ? void 0 : traceAt(s2, i, p.t);
  const fixedD = trace?.disturbance !== void 0;
  const { budget, signalMw, toneMw, paths, transfer: transfer2 } = channel(s2, p, g, i, ctx.random, trace, planning);
  const ref = fixedD ? s2.traces[i]?.referenceNoise : void 0;
  const noise = ref !== void 0 ? linear(ref) : noiseMw(b.bw, s2.direction === "down" ? b.nfGround : b.nfAir, s2.channel.noiseTemp);
  const levels = [];
  const contrib = [];
  let kept = 0;
  for (let j = 0; j < s2.sources.length; j++) {
    const src = s2.sources[j], ft = ctx.filters[i][j], duty = ctx.duties[j];
    if (!detail && (!src.active || ft.total <= 0 || fixedD || duty === 0)) continue;
    const { mw, distance } = otherPower(s2, p, i, ctx, src, j);
    const bit = 1 << j, active = src.active && !fixedD && ft.total > 0 && duty > 0;
    if (active) {
      kept |= bit;
      contrib.push({ bit, power: mw * (planning ? duty : 1), w: ft.w });
    }
    if (detail) {
      const fraction = active ? planning ? duty : act.reduce((v, e) => v + (e.mask & bit ? e.weight : 0), 0) : 0;
      levels.push({
        name: src.name,
        id: src.id,
        freq: src.center,
        bw: src.bw,
        distance,
        received: db(mw),
        coupling: db(ft.total),
        fraction,
        included: db(mw * fraction * ft.total),
        active
      });
    }
  }
  const grouped = /* @__PURE__ */ new Map();
  if (fixedD) {
    const points = s2.traces[i].points;
    let j = sampleIndex(points, p.t);
    if (span <= 0) grouped.set(j, 1);
    else {
      const end = p.t + span;
      let at = p.t;
      for (; at < end; j++) {
        const next = Math.min(points[j + 1]?.t ?? end, end);
        if (next > at) grouped.set(j, (next - at) / span);
        at = next;
      }
    }
  } else if (planning || !kept) grouped.set(kept, 1);
  else
    for (const a of act) {
      const mask = a.mask & kept;
      grouped.set(mask, (grouped.get(mask) ?? 0) + a.weight);
    }
  const setMeasured = (p2, target) => {
    if (!p2.spectrum) {
      target.fill(Math.max(0, linear(p2.disturbance) - noise) / n3);
      return;
    }
    const lo = b.center - b.bw / 2, binWidth = b.bw / n3;
    for (let k = 0; k < n3; k++) {
      const x = lo + k * binWidth;
      let full = 0;
      for (const [l, h, psd] of p2.spectrum) full += linear(psd) * 1e6 * overlap(x, x + binWidth, l, h);
      target[k] = Math.max(0, full - noise / n3);
    }
  };
  const states = [];
  const avgI = new Float64Array(n3), instant = new Float64Array(n3);
  let sumI = 0, avgBits = 0, outage = 0;
  for (const [index2, weight] of grouped) {
    const mask = fixedD ? 0 : index2;
    if (fixedD) setMeasured(s2.traces[i].points[index2], instant);
    else instant.fill(0);
    for (const u of contrib) {
      if (!(mask & u.bit)) continue;
      for (let k = 0; k < n3; k++) instant[k] += u.w[k] * u.power;
    }
    let ii = 0, mi = 0;
    for (let k = 0; k < n3; k++) {
      ii += instant[k];
      if (detail) avgI[k] += weight * instant[k];
      mi += Math.log1p(toneMw[k] / (noise / n3 + instant[k])) * Math.LOG2E / n3;
    }
    const sinr = db(signalMw / (ii + noise));
    if (sinr < s2.service.threshold) outage += weight;
    sumI += weight * ii;
    avgBits += weight * mi;
    states.push({ mask, weight, sinr, effective: db(Math.max(1e-280, Math.expm1(mi * Math.LN2))) });
  }
  const point2 = {
    signal: db(signalMw),
    interference: db(sumI),
    noise: db(noise),
    sinr: db(signalMw / (sumI + noise)),
    effective: db(Math.max(1e-280, Math.expm1(avgBits * Math.LN2))),
    snr: db(signalMw / noise),
    inr: db(sumI / noise),
    capacity: b.bw * avgBits,
    outage: clamp(outage),
    loss: budget.fspl + budget.correction + budget.diffraction + budget.foliage + budget.shadow,
    shadow: budget.shadow,
    fading: budget.fading,
    doppler: budget.doppler,
    rmsNs: budget.rmsNs,
    external: !!trace,
    directSignal: trace?.signal !== void 0,
    externalTaps: !!trace?.taps,
    externalInterference: fixedD
  };
  const snapshot = detail ? {
    state: p,
    geometry: g,
    budget,
    sources: levels,
    paths,
    states,
    trace,
    band: i,
    tones: Array.from(toneMw, (v, k) => ({
      freq: b.center + b.bw * ((k + 0.5) / n3 - 0.5),
      s: db(v),
      i: db(avgI[k]),
      n: db(noise / n3),
      sinr: db(v / (noise / n3 + avgI[k])),
      re: transfer2.re[k],
      im: transfer2.im[k]
    }))
  } : void 0;
  return { point: point2, states, snapshot };
}

// src/engine/service.ts
var MCS = [
  { label: "BPSK 1/2", r: 0.5 },
  { label: "QPSK 1/2", r: 1 },
  { label: "QPSK 3/4", r: 1.5 },
  { label: "16QAM 1/2", r: 2 },
  { label: "16QAM 3/4", r: 3 },
  { label: "64QAM 2/3", r: 4 },
  { label: "64QAM 5/6", r: 5 },
  { label: "256QAM 3/4", r: 6 }
];
var threshold = (m, gap) => db(2 ** MCS[m].r - 1) + gap;
function bler(dbEff, m, gap) {
  return 1 / (1 + 9 * Math.exp((dbEff - threshold(m, gap)) / 1.15));
}
function mcsFor(dbEff, gap, margin) {
  let m = 0;
  for (let j = 1; j < MCS.length; j++) if (dbEff - margin >= threshold(j, gap)) m = j;
  return m;
}
function controller(policy) {
  return { policy, band: policy === "high" ? 1 : 0, stable: 0, switchLeft: 0, queue: 0 };
}
function advance(st, s2, measurements, prior, t, dt) {
  const c = s2.service;
  let changed = false;
  if (st.policy === "auto" && prior && st.switchLeft <= 0) {
    const score = (i2) => s2.bands[i2].bw * Math.min(6, Math.log1p(linear(prior[i2] - c.gapDb)) * Math.LOG2E);
    const old = st.band, other = old === 1 ? 0 : 1;
    const better = db(score(other) / score(old)) > c.hysteresisDb;
    if (better) st.stable += dt * 1e3;
    else st.stable = 0;
    if (better && st.stable >= c.holdMs - 1e-9) {
      st.band = other;
      st.switchLeft = c.switchMs;
      st.stable = 0;
      changed = true;
    }
  }
  const i = st.band, meas = measurements[i], b = s2.bands[i];
  const m = prior ? mcsFor(prior[i], c.gapDb, c.margin) : 0;
  let error = 0;
  for (const q of meas.states) error += q.weight * bler(q.effective, m, c.gapDb);
  error = clamp(error);
  const gap = clamp(st.switchLeft / (dt * 1e3));
  st.switchLeft = Math.max(0, st.switchLeft - dt * 1e3);
  const share = s2.direction === "down" ? c.downShare : 1 - c.downShare;
  const rate = Math.min(meas.point.capacity, b.bw * MCS[m].r * (1 - error)) * c.overhead * share * (1 - gap);
  const load = demand(s2);
  const remaining = Math.max(0, st.queue + dt * (load - rate));
  st.queue = Math.min(remaining, load * c.deadlineMs / 1e3);
  const lost = remaining - st.queue;
  return {
    ...meas.point,
    t,
    dt,
    band: i,
    rate,
    mcs: m,
    bler: error,
    delay: 1e3 * st.queue / load,
    lost,
    gap,
    changed
  };
}
function filtered(s2, prior, p, dt) {
  const w = 1 - Math.exp(-dt * 1e3 / s2.service.filterMs);
  const f2 = (i) => prior ? prior[i] + w * (p[i].point.effective - prior[i]) : p[i].point.effective;
  return [f2(0), f2(1)];
}
function summarize(frames, load) {
  const d = frames.reduce((x, f2) => x + f2.dt, 0);
  const avg = (fn) => frames.reduce((a, f2) => a + fn(f2) * f2.dt, 0) / d;
  const q = (id) => {
    const sorted = frames.slice().sort((a, b) => a[id] - b[id]);
    return (p) => {
      let time2 = 0;
      for (const f2 of sorted) {
        time2 += f2.dt;
        if (time2 >= p * d - 1e-9) return f2[id];
      }
      return sorted.at(-1)[id];
    };
  };
  const sinr = q("sinr");
  let longest = 0, run2 = 0, lostMb = 0, switched = 0;
  for (const f2 of frames) {
    if (f2.rate < load) run2 += f2.dt;
    else run2 = 0;
    longest = Math.max(run2, longest);
    lostMb += f2.lost;
    switched += Number(f2.changed);
  }
  const queued = frames.at(-1).delay * load / 1e3;
  return {
    duration: d,
    p05: sinr(0.05),
    median: sinr(0.5),
    p95: sinr(0.95),
    min: sinr(0),
    meanRate: avg((f2) => f2.rate),
    p05Rate: q("rate")(0.05),
    meanCapacity: avg((f2) => f2.capacity),
    outage: avg((f2) => f2.outage),
    belowDemand: avg((f2) => Number(f2.rate < load)),
    longest,
    lost: clamp(lostMb / (load * d)),
    p95Delay: q("delay")(0.95),
    switched,
    highTime: avg((f2) => f2.band),
    iLimited: avg((f2) => Number(f2.inr > 0)),
    avgI: db(avg((f2) => linear(f2.interference))),
    avgS: db(avg((f2) => linear(f2.signal))),
    meanBler: avg((f2) => f2.bler),
    delivered: Math.max(0, load * d - lostMb - queued),
    queued
  };
}

// src/engine/validate.ts
function fail(m) {
  throw new Error(m);
}
function num(x, name, a, b) {
  if (!Number.isFinite(x) || x < a || x > b) fail(name + " \u5E94\u5728 " + a + "\u2013" + b + " \u8303\u56F4\u5185\u3002");
}
function choice(x, key, a) {
  if (!a.includes(x)) fail(key + " \u53D6\u503C\u65E0\u6548\u3002");
}
function str(x, key, n3 = 100) {
  if (typeof x !== "string" || x.trim().length < 1 || x.length > n3)
    fail(key + " \u4E0D\u80FD\u4E3A\u7A7A\u4E14\u4E0D\u8D85\u8FC7 " + n3 + " \u5B57\u7B26\u3002");
}
function point(p, z = true) {
  num(p?.x, "\u4E1C\u5411\u5750\u6807", -3e4, 3e4);
  num(p?.y, "\u5317\u5411\u5750\u6807", -3e4, 3e4);
  if (z) num(p?.z, "\u9AD8\u5EA6 (m)", 0.1, 2500);
}
function count(a, key, min, max) {
  if (!Array.isArray(a) || a.length < min || a.length > max) fail(key + " \u9700\u8981 " + min + "\u2013" + max + " \u9879\u3002");
}
function bandEdges(index2) {
  return index2 === 0 ? [2400, 2483.5] : [5725, 5850];
}
function validate(s2) {
  if (!s2 || s2.version !== 1 || !s2.channel || !s2.antenna || !s2.service)
    fail("\u65E0\u6CD5\u8BC6\u522B\u573A\u666F\uFF0C\u8BF7\u5BFC\u5165\u7248\u672C 1 \u7684 AirLink \u573A\u666F JSON\u3002");
  str(s2.name, "\u573A\u666F\u540D\u79F0");
  num(s2.seed, "\u968F\u673A\u79CD\u5B50", 0, 4294967295);
  if (!Number.isInteger(s2.seed)) fail("\u968F\u673A\u79CD\u5B50\u5E94\u4E3A\u975E\u8D1F\u6574\u6570\u3002");
  choice(s2.direction, "\u65B9\u5411", ["up", "down"]);
  choice(s2.policy, "\u7B56\u7565", ["low", "high", "auto"]);
  choice(s2.scene, "\u5E95\u56FE", ["river", "town", "lake", "field", "custom"]);
  point(s2.ground);
  num(s2.stepMs, "\u65F6\u95F4\u6B65\u957F (ms)", 0.1, 1e3);
  count(s2.track, "\u822A\u70B9", 2, 3e4);
  for (let j = 0; j < s2.track.length; j++) {
    const p = s2.track[j];
    point(p);
    num(p.t, "\u822A\u70B9\u65F6\u95F4 (s)", 0, 3600);
    if (j === 0 && p.t !== 0 || j && p.t <= s2.track[j - 1].t) fail("\u822A\u70B9\u65F6\u95F4\u5FC5\u987B\u4ECE 0 \u5F00\u59CB\uFF0C\u4E14\u4E25\u683C\u9012\u589E\u3002");
    num(p.yaw, "\u504F\u822A\u89D2", -360, 360);
    num(p.pitch, "\u4FEF\u4EF0\u89D2", -90, 90);
    num(p.roll, "\u6A2A\u6EDA\u89D2", -180, 180);
  }
  if (duration(s2) * 1e3 / s2.stepMs > 100000.0001) fail("\u8D85\u8FC7 10 \u4E07\u4E2A\u5FEB\u7167\uFF0C\u8BF7\u589E\u5927\u6B65\u957F\u6216\u622A\u53D6\u822A\u6BB5\u3002");
  count(s2.bands, "\u9891\u6BB5", 2, 2);
  count(s2.traces, "\u56DE\u653E\u69FD", 2, 2);
  s2.bands.forEach((b, i) => {
    const [a2, z] = bandEdges(i);
    num(b.bw, "\u5E26\u5BBD (MHz)", 1, 80);
    num(b.center, "\u4E2D\u5FC3\u9891\u7387 (MHz)\uFF0C\u542B\u534A\u5E26\u5BBD", a2 + b.bw / 2, z - b.bw / 2);
    for (const x of [b.airEirp, b.groundEirp]) num(x, "EIRP (dBm)", -30, 45);
    for (const x of [b.airGain, b.groundGain]) num(x, "\u63A5\u6536\u589E\u76CA (dBi)", -20, 35);
    for (const x of [b.nfAir, b.nfGround]) num(x, "\u566A\u58F0\u7CFB\u6570 (dB)", 0, 30);
    const cal = b.calibration;
    if (!cal) fail("\u7F3A\u5C11\u6807\u5B9A\u53C2\u6570\u3002");
    num(cal.bias100, "100 m \u504F\u7F6E (dB)", -80, 140);
    num(cal.exponent, "\u62DF\u5408\u6307\u6570", 0, 8);
    num(cal.sigma, "\u6B8B\u5DEE\u6807\u51C6\u5DEE", 0, 40);
    str(cal.source, "\u6821\u51C6\u6807\u8BC6", 200);
    const tr = s2.traces[i];
    if (tr !== null) {
      str(tr.name, "\u56DE\u653E\u540D\u79F0", 200);
      num(tr.center, "\u56DE\u653E\u9891\u7387", a2, z);
      num(tr.bw, "\u56DE\u653E\u5E26\u5BBD", 1, 80);
      if (tr.center - tr.bw / 2 < a2 || tr.center + tr.bw / 2 > z) fail("\u56DE\u653E\u9891\u5E26\u8D8A\u754C\u3002");
      choice(tr.direction, "\u56DE\u653E\u65B9\u5411", ["up", "down"]);
      count(tr.points, "\u56DE\u653E\u6570\u636E", 2, 1e5);
      const first = tr.points[0];
      if (tr.exclusiveEnd !== void 0 && typeof tr.exclusiveEnd !== "boolean")
        fail("\u56DE\u653E\u7684\u622A\u6B62\u65F6\u95F4\u6807\u8BB0\u65E0\u6548\u3002");
      if (tr.exclusiveEnd) {
        const last = tr.points.at(-1).t;
        for (const t of [first.t, last]) {
          const j = t * 1e3 / s2.stepMs;
          if (t < duration(s2) - 1e-10 && Math.abs(j - Math.round(j)) > 1e-7)
            fail("\u533A\u95F4\u56DE\u653E\u7684\u8D77\u6B62\u8FB9\u754C\u5E94\u4E0E\u4EFF\u771F\u6B65\u957F\u5BF9\u9F50\u3002\u8BF7\u4FEE\u6539\u6B65\u957F\u6216\u622A\u53D6\u65F6\u957F\u3002");
        }
      }
      if (tr.referenceNoise !== void 0) num(tr.referenceNoise, "\u56DE\u653E\u566A\u58F0 (dBm)", -240, -25);
      let binsRead = 0, tapsRead = 0;
      tr.points.forEach((p, k) => {
        num(p.t, "\u65F6\u95F4", 0, 3600);
        if (k && tr.points[k - 1].t >= p.t) fail("\u56DE\u653E\u65F6\u95F4\u5FC5\u987B\u4E25\u683C\u9012\u589E\u3002");
        if (tr.referenceNoise !== void 0 && (p.disturbance === void 0 || p.disturbance < tr.referenceNoise - 1e-5))
          fail("\u8BF7\u63D0\u4F9B\u540C\u4E00\u53C2\u8003\u5E73\u9762\u7684 I+N\uFF0C\u4E14\u4E0D\u4F4E\u4E8E\u56DE\u653E\u566A\u58F0\u3002");
        if (p.signal !== void 0 && p.pathLoss !== void 0) fail("\u8F93\u5165\u4FE1\u53F7\u548C\u8DEF\u5F84\u635F\u8017\u8BF7\u4E8C\u9009\u4E00\u3002");
        if (p.signal === void 0 && p.pathLoss === void 0 && p.disturbance === void 0)
          fail("\u56DE\u653E\u7F3A\u5C11\u6709\u6548\u53C2\u6570\u3002");
        if (!!first.taps !== !!p.taps) fail("\u56DE\u653E\u5404\u65F6\u523B\u7684 CIR \u683C\u5F0F\u5FC5\u987B\u4E00\u81F4\u3002");
        if (p.taps !== void 0) {
          if (p.signal === void 0 && p.pathLoss === void 0)
            fail("CIR \u5FC5\u987B\u6709\u6574\u5E26 signal_dbm \u6216 path_loss_db \u4F5C\u4E3A\u529F\u7387\u57FA\u51C6\u3002");
          count(p.taps, "\u6BCF\u5FEB\u7167 CIR \u62BD\u5934", 1, 512);
          tapsRead += p.taps.length;
          if (tapsRead > 25e4) fail("\u6BCF\u4E2A\u9891\u6BB5\u6700\u591A 25 \u4E07\u4E2A CIR \u62BD\u5934\u3002");
          let previous = -1, energy = 0;
          for (const tap of p.taps) {
            count(tap, "CIR \u62BD\u5934\u5B57\u6BB5", 3, 3);
            const [delay, re, im] = tap;
            num(delay, "CIR \u8D85\u989D\u65F6\u5EF6 (ns)", 0, 1e5);
            num(re, "CIR \u5B9E\u90E8", -1e9, 1e9);
            num(im, "CIR \u865A\u90E8", -1e9, 1e9);
            if (delay <= previous) fail("\u540C\u4E00\u5FEB\u7167\u5185\u7684\u62BD\u5934\u65F6\u5EF6\u9700\u9012\u589E\u3002\u76F8\u540C\u5EF6\u65F6\u8BF7\u5148\u6309\u590D\u6570\u76F8\u52A0\u3002");
            previous = delay;
            energy += re * re + im * im;
          }
          if (!(energy > 1e-100)) fail("CIR \u62BD\u5934\u603B\u80FD\u91CF\u4E3A\u96F6\u6216\u63A5\u8FD1\u96F6\u3002");
        }
        if (!!first.spectrum !== !!p.spectrum) fail("\u9891\u8C31\u6761\u76EE\u7684\u53E3\u5F84\u5FC5\u987B\u4E00\u81F4\u3002");
        if (p.spectrum) {
          count(p.spectrum, "\u9891\u8C31\u5355\u5143", 1, 8192);
          binsRead += p.spectrum.length;
          if (binsRead > 25e4) fail("\u5355\u4E2A\u9891\u6BB5\u6700\u591A\u5BFC\u5165 25 \u4E07\u4E2A\u9891\u8C31\u5355\u5143\u3002");
          let left = tr.center - tr.bw / 2, full = 0;
          for (const item of p.spectrum) {
            count(item, "\u9891\u8C31\u5355\u5143\u5B57\u6BB5", 3, 3);
            const [l, h, pow] = item;
            num(l, "\u9891\u8C31\u8D77\u70B9", a2, z);
            num(h, "\u9891\u8C31\u7EC8\u70B9", a2, z);
            num(pow, "\u529F\u7387\u8C31\u5BC6\u5EA6", -300, -10);
            if (Math.abs(l - left) > 1e-6 || h <= l) fail("\u9891\u8C31\u5FC5\u987B\u8FDE\u7EED\u4E14\u4E0D\u91CD\u53E0\u3002");
            full += linear(pow) * 1e6 * (h - l);
            left = h;
          }
          if (Math.abs(left - (tr.center + tr.bw / 2)) > 1e-6 || p.disturbance === void 0 || Math.abs(db(full) - p.disturbance) > 1e-5)
            fail("\u9891\u8C31\u672A\u5B8C\u6574\u8986\u76D6\u5E26\u5BBD\u6216\u603B\u529F\u7387\u4E0D\u7B26\u3002");
        }
        for (const key of ["signal", "disturbance", "pathLoss"]) {
          if (first[key] === void 0 !== (p[key] === void 0)) fail("\u56DE\u653E\u5404\u884C\u7684\u5217\u5FC5\u987B\u4E00\u81F4\u3002");
          if (p[key] !== void 0)
            num(p[key], key, key === "pathLoss" ? 0 : -240, key === "pathLoss" ? 300 : 40);
        }
      });
    }
  });
  const c = s2.channel;
  choice(c.mode, "\u4FE1\u9053\u6A21\u5F0F", ["free", "geometry", "fading", "fitted", "urban"]);
  choice(c.bins, "\u5B50\u5E26\u6570", [8, 16, 32, 64]);
  choice(c.polarization, "\u6781\u5316", ["TE", "TM"]);
  choice(c.reflect, "\u53CD\u5C04", [true, false]);
  choice(c.diffraction, "\u7ED5\u5C04", [true, false]);
  num(c.groundEps, "\u76F8\u5BF9\u4ECB\u7535\u5E38\u6570", 1, 100);
  num(c.conductivity, "\u7535\u5BFC\u7387", 0, 10);
  num(c.roughness, "\u8868\u9762\u7C97\u7CD9\u5EA6", 0, 1);
  num(c.sigma, "\u9634\u5F71\u6807\u51C6\u5DEE", 0, 25);
  num(c.decorrelation, "\u76F8\u5173\u8DDD\u79BB", 0.2, 5e3);
  num(c.crossBand, "\u8DE8\u9891\u76F8\u5173\u7CFB\u6570", 0, 1);
  num(c.kLoS, "\u89C6\u8DDD K", -40, 45);
  num(c.kNLoS, "\u975E\u89C6\u8DDD K", -40, 45);
  num(c.delayNs, "\u65F6\u5EF6\u5C3A\u5EA6", 1, 1e3);
  num(c.foliage, "\u6797\u5E26\u8870\u51CF", 0, 5);
  num(c.noiseTemp, "\u5916\u90E8\u566A\u58F0\u6E29\u5EA6", 1, 1e4);
  num(c.acsDb, "\u90BB\u9053\u9009\u62E9\u6027", 0, 120);
  const a = s2.antenna;
  choice(a.pointing, "\u6307\u5411\u65B9\u5F0F", ["omni", "track", "fixed"]);
  choice(a.airPattern, "\u673A\u8EAB\u5929\u7EBF", [true, false]);
  choice(a.branches, "\u9009\u62E9\u5206\u96C6", [1, 2, 4]);
  num(a.azimuth, "\u65B9\u4F4D\u89D2", -360, 360);
  num(a.elevation, "\u4EF0\u89D2", -90, 90);
  num(a.hpbw, "\u534A\u529F\u7387\u6CE2\u675F\u5BBD\u5EA6", 5, 360);
  num(a.bodyLoss, "\u673A\u8EAB\u906E\u6321", 0, 40);
  num(a.polFloor, "\u6781\u5316\u635F\u8017\u4E0A\u9650", 0, 40);
  num(a.corr, "\u5206\u652F\u76F8\u5173\u7CFB\u6570", 0, 1);
  num(a.miscLoss, "\u5176\u4ED6\u635F\u8017", 0, 55);
  const q = s2.service;
  num(q.videoMbps, "\u89C6\u9891\u7801\u7387", 0.01, 200);
  num(q.commandMbps, "\u63A7\u5236\u8D1F\u8F7D", 1e-3, 10);
  num(q.deadlineMs, "\u961F\u5217\u65F6\u9650", 1, 5e3);
  num(q.overhead, "\u8D44\u6E90\u5229\u7528\u7387", 0.01, 1);
  num(q.downShare, "\u4E0B\u884C\u65F6\u95F4\u5360\u6BD4", 0.01, 0.99);
  num(q.threshold, "\u4E2D\u65AD\u5224\u636E", -40, 80);
  num(q.margin, "\u81EA\u9002\u5E94\u88D5\u91CF", 0, 30);
  num(q.filterMs, "\u6EE4\u6CE2\u65F6\u95F4\u5E38\u6570", 1, 5e3);
  num(q.holdMs, "\u4FDD\u6301\u65F6\u95F4", 0, 6e4);
  num(q.hysteresisDb, "\u6EDE\u56DE", 0, 30);
  num(q.switchMs, "\u5207\u6362\u8017\u65F6", 0, 1e4);
  num(q.gapDb, "\u5B9E\u73B0\u95F4\u9699", 0, 20);
  count(s2.sources, "\u5171\u5B58\u8BBE\u5907", 0, 16);
  let events = 0;
  for (const x of s2.sources) {
    point(x);
    str(x.name, "\u8BBE\u5907\u540D\u79F0");
    str(x.id, "\u8BBE\u5907\u7F16\u53F7");
    choice(x.active, "\u542F\u7528\u72B6\u6001", [true, false]);
    num(x.center, "\u8BBE\u5907\u4E2D\u5FC3\u9891\u7387", 2400, 5850);
    if (!(x.center >= 2400 && x.center <= 2483.5 || x.center >= 5725 && x.center <= 5850))
      fail("\u5171\u5B58\u8BBE\u5907\u4E2D\u5FC3\u5E94\u5728 2400\u20132483.5 \u6216 5725\u20135850 MHz\u3002");
    num(x.bw, "\u8BBE\u5907\u5E26\u5BBD", 0.1, 160);
    num(x.eirp, "\u8BBE\u5907 EIRP", -60, 40);
    num(x.duty, "\u5360\u7A7A\u6BD4", 0, 1);
    num(x.onMs, "\u5E73\u5747\u7A81\u53D1\u65F6\u957F", 0.1, 6e4);
    num(x.exponent, "\u8BBE\u5907\u8DEF\u5F84\u6307\u6570", 1, 6);
    num(x.extraLoss, "\u9644\u52A0\u635F\u8017", 0, 100);
    num(x.leakageDb, "\u6CC4\u6F0F\u8870\u51CF", 3, 150);
    if (x.windows !== void 0) {
      count(x.windows, "\u5360\u7528\u533A\u95F4", 1, 1e5);
      let last = 0;
      for (const w of x.windows) {
        count(w, "\u8D77\u6B62\u65F6\u523B", 2, 2);
        num(w[0], "\u5360\u7528\u5F00\u59CB\u65F6\u523B", last, duration(s2));
        num(w[1], "\u5360\u7528\u7ED3\u675F\u65F6\u523B", w[0], duration(s2));
        if (w[1] <= w[0]) fail("\u5360\u7528\u533A\u95F4\u5FC5\u987B\u662F\u8D77\u70B9\u5C0F\u4E8E\u7EC8\u70B9\u7684\u65F6\u95F4\u6BB5\u3002");
        last = w[1];
      }
      if (x.active) events += 2 * x.windows.length;
    } else if (x.active && x.duty < 1) events += 2e3 * x.duty * duration(s2) / x.onMs;
  }
  if (events > 15e5) fail("\u7A81\u53D1\u4E8B\u4EF6\u8FC7\u591A\uFF0C\u8BF7\u52A0\u5927\u53D1\u9001\u65F6\u957F\u6216\u7F29\u77ED\u822A\u8FF9\u3002");
  count(s2.obstacles, "\u5730\u7269", 0, 2e3);
  let edges = 0;
  for (const o of s2.obstacles) {
    str(o.name, "\u5730\u7269\u540D\u79F0");
    str(o.id, "\u5730\u7269\u7F16\u53F7");
    choice(o.kind, "\u5730\u7269\u7C7B\u578B", ["trees", "roof", "ridge"]);
    num(o.height, "\u5730\u7269\u9AD8\u5EA6", 0.1, 2500);
    count(o.polygon, "\u8F6E\u5ED3\u9876\u70B9", 3, 1024);
    let area = 0;
    for (let i = 0; i < o.polygon.length; i++) {
      const p = o.polygon[i], q2 = o.polygon[(i + 1) % o.polygon.length];
      point(p, false);
      if (dist2(p, q2) < 1e-6) fail("\u5730\u7269\u8F6E\u5ED3\u6709\u91CD\u590D\u76F8\u90BB\u70B9\u3002");
      area += p.x * q2.y - q2.x * p.y;
    }
    if (Math.abs(area) < 1e-6) fail("\u5730\u7269\u8F6E\u5ED3\u9762\u79EF\u4E3A\u96F6\u3002");
    edges += o.polygon.length;
  }
  if (edges > 3e4) fail("\u5730\u7269\u9876\u70B9\u6570\u8D85\u8FC7 3 \u4E07\uFF0C\u8BF7\u88C1\u526A\u573A\u5730\u3002");
  for (const list of [s2.sources, s2.obstacles])
    if (new Set(list.map((x) => x.id)).size !== list.length) fail("\u8BBE\u5907\u6216\u5730\u7269\u7684\u7F16\u53F7\u91CD\u590D\u3002");
}

// src/engine/refinement.ts
function init() {
  return { s: 0, i: 0, capacity: 0, outage: 0, states: [] };
}
function add(a, m, weight) {
  a.first ??= m;
  const p = m.point;
  a.s += linear(p.signal) * weight;
  a.i += linear(p.interference) * weight;
  a.capacity += p.capacity * weight;
  a.outage += p.outage * weight;
  for (const st of m.states) a.states.push({ ...st, weight: st.weight * weight });
}
function finish(a, width, factor2) {
  if (factor2 === 1) return a.first;
  const p = a.first.point, noise = linear(p.noise);
  return {
    point: {
      ...p,
      signal: db(a.s),
      interference: db(a.i),
      sinr: db(a.s / (noise + a.i)),
      snr: db(a.s / noise),
      inr: db(a.i / noise),
      capacity: a.capacity,
      outage: clamp(a.outage),
      effective: db(Math.max(1e-280, Math.expm1(Math.LN2 * a.capacity / width)))
    },
    states: a.states,
    snapshot: void 0
  };
}
function refine(s2, factor2, progress, retainRates = false) {
  validate(s2);
  if (!Number.isInteger(factor2) || factor2 < 1 || factor2 > 128) throw Error("\u65F6\u9699\u7EC6\u5206\u6570\u987B\u4E3A 1 \u5230 128 \u7684\u6574\u6570\u3002");
  const end = duration(s2), step = s2.stepMs / 1e3, count2 = Math.ceil(end / step - 1e-9);
  if (count2 * factor2 > 32e5) throw Error("\u5355\u6B21\u8BA1\u7B97\u4E0A\u9650 320 \u4E07\u4E2A\u5C04\u9891\u5FEB\u7167\uFF0C\u8BF7\u51CF\u5C11\u7EC6\u5206\u6216\u622A\u53D6\u822A\u6BB5\u3002");
  const ctx = context(s2), controllers = policies.map(controller);
  let prior = null, maxV = 0;
  const rows = { low: [], high: [], auto: [] };
  const sendEvery = Math.max(1, Math.floor(count2 / 100));
  for (let j = 0; j < count2; j++) {
    const start = j * s2.stepMs / 1e3, dt = Math.min(step, end - start), slice = dt / factor2;
    const a = [init(), init()];
    for (let l = 0; l < factor2; l++) {
      const t = start + slice * l, p = interpolate(s2.track, t);
      maxV = Math.max(maxV, p.speed);
      const g = profile(s2.ground, p, ctx.env, s2.channel.mode === "urban");
      const active = activity(ctx.plans, t, slice);
      for (const i of [0, 1]) add(a[i], rf(s2, ctx, p, g, i, active, false, slice), 1 / factor2);
    }
    const m = [finish(a[0], s2.bands[0].bw, factor2), finish(a[1], s2.bands[1].bw, factor2)];
    for (const c of controllers) rows[c.policy].push(advance(c, s2, m, prior, start, dt));
    prior = filtered(s2, prior, m, dt);
    if (progress && ((j + 1) % sendEvery === 0 || j + 1 === count2)) progress((j + 1) / count2);
  }
  const q = (k) => summarize(rows[k], demand(s2));
  const rates = (p) => rows[p].map((r2) => r2.rate);
  return {
    ...retainRates ? { rates: { low: rates("low"), high: rates("high"), auto: rates("auto") } } : {},
    factor: factor2,
    radioSteps: count2 * factor2,
    sampleMs: s2.stepMs / factor2,
    requiredMs: maxV ? 1e3 * wavelength(Math.max(...s2.bands.map((b) => b.center))) / (4 * maxV) : null,
    low: q("low"),
    high: q("high"),
    auto: q("auto")
  };
}

// src/engine/simulation.ts
function run(s2) {
  validate(s2);
  const ctx = context(s2), step = s2.stepMs / 1e3, end = duration(s2), len = Math.ceil(end / step - 1e-9);
  const f2 = { low: [], high: [], auto: [] };
  const st = policies.map(controller);
  const path = [];
  let prior = null;
  let maxV = 0, near = 0, indoor = 0, steep = 0, urban = 0;
  const warnings = [];
  for (let j = 0; j < len; j++) {
    const t = j * s2.stepMs / 1e3, dt = Math.min(step, end - t), p = interpolate(s2.track, t);
    const g = profile(s2.ground, p, ctx.env, s2.channel.mode === "urban");
    if (g.range < 1) near++;
    if (g.inside) indoor++;
    if (g.steep && g.nuFactor > 0) steep++;
    if (p.z < 3 || p.z > 120 || g.horizontal < 5 || g.horizontal > 200) urban++;
    maxV = Math.max(p.speed, maxV);
    path.push({ ...p, range: g.range, elevation: g.elevation, blocked: g.blocked, inside: g.inside });
    const act = activity(ctx.plans, t, dt);
    const m = [rf(s2, ctx, p, g, 0, act), rf(s2, ctx, p, g, 1, act)];
    for (const c of st) f2[c.policy].push(advance(c, s2, m, prior, t, dt));
    prior = filtered(s2, prior, m, dt);
  }
  if (near) warnings.push("\u6536\u53D1\u7AEF\u8DDD\u79BB\u4E0D\u8DB3 1 m\uFF0C\u8BA1\u7B97\u6309 1 m \u622A\u65AD\u3002\u8FD1\u573A\u7ED3\u679C\u4E0D\u9002\u7528\u3002");
  if (indoor)
    warnings.push(
      "\u6709 " + indoor + " \u4E2A\u91C7\u6837\u70B9\u7684\u7AEF\u70B9\u4F4D\u4E8E\u5B9E\u4F53\u5185\u3002\u8BF7\u68C0\u67E5\u822A\u9AD8\u3001\u8D77\u70B9\u548C\u5EFA\u7B51\u9AD8\u5EA6\uFF0C\u5BA4\u5185\u5916\u7A7F\u900F\u672A\u5EFA\u6A21\u3002"
    );
  if (steep && s2.channel.diffraction && ["geometry", "fading"].includes(s2.channel.mode))
    warnings.push("\u90E8\u5206\u906E\u6321\u8D85\u51FA\u5355\u5203\u5C0F\u89D2\u5EA6\u8FD1\u4F3C\uFF0C\u9661\u5CED\u5C4B\u9876\u7684\u635F\u8017\u4EC5\u4F5C\u8D8B\u52BF\u53C2\u8003\u3002");
  if (s2.channel.mode === "urban") {
    warnings.push("\u57CE\u5E02\u56DE\u5F52\u53EA\u9884\u6D4B\u5C04\u7EBF\u53EF\u8FBE\u65F6\u7684\u6761\u4EF6\u5747\u503C\uFF0C\u672A\u5305\u542B\u65E0\u8DEF\u5F84\u6982\u7387\u30025.8 GHz \u4E3A\u63D2\u503C\u3002");
    if (urban || Math.abs(s2.ground.z - 1.5) > 0.5)
      warnings.push("\u90E8\u5206\u94FE\u8DEF\u8D85\u51FA\u8BAD\u7EC3\u51E0\u4F55\u8303\u56F4\uFF08\u6C34\u5E73 5\u2013200 m\u3001\u98DE\u9AD8 3\u2013120 m\u3001\u5730\u7AEF 1.5 m\uFF09\u3002");
  }
  if (s2.channel.mode === "fitted") {
    for (const [i, b] of s2.bands.entries())
      warnings.push(
        (i ? "5.8" : "2.4") + " GHz \u62DF\u5408\u6765\u6E90\u4E3A\u300C" + b.calibration.source + "\u300D\u3002\u66F2\u7EBF\u672A\u5305\u542B\u5C0F\u5C3A\u5EA6\u591A\u5F84\u3002"
      );
  }
  if (maxV > 30) warnings.push("\u822A\u6BB5\u6700\u5927\u901F\u5EA6\u4E3A " + maxV.toFixed(1) + " m/s\uFF0C\u8BF7\u786E\u8BA4\u5750\u6807\u548C\u65F6\u95F4\u5355\u4F4D\u3002");
  if (s2.channel.mode === "fading") {
    const span = -Math.log(1 / 24) * s2.channel.delayNs * (path.some((p) => p.blocked) ? 1.7 : 1);
    const target = Math.ceil(span * 2e-3 * Math.max(...s2.bands.map((b) => b.bw)));
    if (target > s2.channel.bins)
      warnings.push(
        "\u591A\u5F84\u65F6\u5EF6\u8303\u56F4\u8F83\u5927\uFF0C\u5F53\u524D\u5B50\u5E26\u53EF\u80FD\u8FC7\u758F\u3002\u6309\u6563\u5C04\u62BD\u5934\u8DE8\u5EA6\u5EFA\u8BAE\u81F3\u5C11 " + target + " \u4E2A\u5B50\u5E26\uFF0C\u6216\u6536\u7A84\u5E26\u5BBD\u540E\u68C0\u67E5\u6536\u655B\u3002"
      );
    const req = Math.min(...s2.bands.map((b) => wavelength(b.center))) / (4 * maxV) * 1e3;
    if (s2.stepMs > req)
      warnings.push(
        "\u5F53\u524D\u6B65\u957F\u7528\u4E8E\u7EDF\u8BA1\u5FEB\u7167\u3002\u6309\u6700\u5927\u901F\u5EA6\u548C\u76F8\u5BF9\u591A\u666E\u52D2\u4E0A\u754C\uFF0C\u8FDE\u7EED\u8FFD\u8E2A\u5FEB\u8870\u843D\u5EFA\u8BAE\u6B65\u957F \u2264 " + req.toFixed(2) + " ms\u3002"
      );
  }
  for (const i of bands) {
    const tr = s2.traces[i], b = s2.bands[i];
    if (!tr) continue;
    if (tr.direction !== s2.direction || tr.bw !== b.bw || tr.center !== b.center) {
      warnings.push(tr.name + " \u4E0E\u5F53\u524D\u65B9\u5411\u3001\u4E2D\u5FC3\u9891\u7387\u6216\u5E26\u5BBD\u4E0D\u7B26\uFF0C\u672A\u542F\u7528\u3002");
    } else {
      if (tr.points[0].taps) {
        warnings.push(tr.name + " \u6309\u6574\u5E26\u529F\u7387\u5F52\u4E00\u5316\u5916\u90E8 CIR\u3002\u591A\u666E\u52D2\u4E3A\u822A\u8FF9\u51E0\u4F55\u53C2\u8003\u503C\uFF0C\u62BD\u5934\u5728\u91C7\u6837\u95F4\u524D\u503C\u4FDD\u6301\u3002");
        if (tr.points.some(
          (p) => p.taps && (p.taps.at(-1)[0] - p.taps[0][0]) * 1e-3 * b.bw * 2 > s2.channel.bins
        ))
          warnings.push(tr.name + " \u7684\u65F6\u5EF6\u8DE8\u5EA6\u8D85\u8FC7\u5F53\u524D\u5B50\u5E26\u7F51\u683C\u7684\u5206\u8FA8\u80FD\u529B\uFF0C\u8BF7\u589E\u52A0\u5B50\u5E26\u6570\u6216\u7F29\u5C0F\u5E26\u5BBD\u3002");
      }
      const n3 = db(noiseMw(b.bw, s2.direction === "down" ? b.nfGround : b.nfAir, s2.channel.noiseTemp));
      if (tr.points.some(
        (p) => p.disturbance !== void 0 && p.disturbance < n3 || p.spectrum?.some((a) => a[2] < n3 - db(b.bw * 1e6) - 1e-8)
      ))
        warnings.push(tr.name + " \u542B\u4F4E\u4E8E\u7406\u8BBA\u566A\u58F0\u7684 I+N\u3002\u5BF9\u5E94\u65F6\u523B\u6216\u5B50\u5E26\u53D6 I=0\uFF0C\u5EFA\u8BAE\u6838\u5BF9\u6D4B\u91CF\u53C2\u8003\u9762\u3002");
      if (tr.points[0].t > 0 || tr.points.at(-1).t < end - step)
        warnings.push(tr.name + " \u4EC5\u8986\u76D6\u90E8\u5206\u822A\u7A0B\u3002\u8303\u56F4\u5916\u4F7F\u7528\u4EFF\u771F\u503C\u3002");
    }
  }
  const series = (id) => ({ frames: f2[id], summary: summarize(f2[id], demand(s2)) });
  return { path, low: series("low"), high: series("high"), auto: series("auto"), warnings };
}
function inspect(s2, i, t, ctx = context(s2)) {
  const p = interpolate(s2.track, t);
  const g = profile(s2.ground, p, ctx.env, true);
  const dt = Math.min(s2.stepMs / 1e3, duration(s2) - t);
  const a = activity(ctx.plans, t, dt > 0 ? dt : s2.stepMs / 1e3);
  const m = rf(s2, ctx, p, g, i, a, true);
  return { ...m.snapshot, point: m.point };
}
function trial(s2, seed) {
  const r2 = run({ ...s2, seed });
  return { seed, low: r2.low.summary, high: r2.high.summary, auto: r2.auto.summary };
}

// src/engine/attribution.ts
function pivots(p, budget, seed = 1) {
  const n3 = p.length;
  if (!n3 || n3 > 16 || !Number.isFinite(budget) || budget < 0 || p.some((v) => !(v >= 0) || !Number.isFinite(v)))
    throw Error("\u65E0\u6548\u7684\u5F52\u56E0\u529F\u7387\u3002");
  const total = p.reduce((a, b) => a + b, 0);
  const share = Array(n3).fill(0);
  if (total <= budget) return share;
  if (n3 === 1) {
    share[0] = 1;
    return share;
  }
  if (n3 <= 8) {
    const choose = [1];
    for (let k = 1; k < n3; k++) choose.push(choose[k - 1] * (n3 - k) / k);
    const sums = new Float64Array(1 << n3), size = new Uint8Array(1 << n3);
    for (let mask = 1; mask < sums.length; mask++) {
      const rest = mask & mask - 1;
      sums[mask] = sums[rest] + p[31 - Math.clz32(mask ^ rest)];
      size[mask] = size[rest] + 1;
    }
    sums[sums.length - 1] = total;
    for (let a = 0; a < sums.length - 1; a++) {
      if (sums[a] > budget) continue;
      const w = 1 / (n3 * choose[size[a]]);
      for (let j = 0; j < n3; j++) if (!(a & 1 << j) && sums[a | 1 << j] > budget) share[j] += w;
    }
  } else {
    const r2 = new Random(seed);
    const order = Array.from({ length: n3 }, (_, i) => i);
    for (let b = 0; b < 32; b++) {
      for (let j = n3 - 1; j > 0; j--) {
        const k = Math.floor(r2.next() * (j + 1));
        const tmp = order[j];
        order[j] = order[k];
        order[k] = tmp;
      }
      for (let q = 0; q < 2; q++) {
        let v = 0;
        for (let j = 0; j < n3; j++) {
          const id = order[q ? n3 - 1 - j : j];
          v += p[id];
          if (v > budget || j === n3 - 1) {
            share[id] += 1 / 64;
            break;
          }
        }
      }
    }
  }
  return share;
}
function attribution(s2, bands2) {
  const ctx = context(s2), end = duration(s2), step = s2.stepMs * 1e-3, limit = linear(s2.service.threshold);
  if (bands2.length !== Math.ceil(end / step - 1e-9)) throw Error("\u9009\u9891\u8BB0\u5F55\u957F\u5EA6\u4E0E\u573A\u666F\u4E0D\u4E00\u81F4\u3002");
  function item(id, name, center, external = false) {
    return { id, name, center, external, exposureS: 0, avgMw: 0, shareS: 0, recoverS: 0, soloS: 0 };
  }
  const components = s2.sources.map((x) => item(x.id, x.name, x.center));
  const ext = s2.bands.map((b, i) => item("measured-" + i, "\u5916\u90E8 I+N \xB7 " + b.center + " MHz", b.center, true));
  const slice = Math.max(1, Math.ceil(end / 240));
  const intervals = Array.from({ length: Math.ceil(end / slice) }, (_, k) => ({
    t: k * slice,
    seconds: Math.min(slice, end - k * slice),
    weakS: 0,
    interferenceS: 0,
    peakIndex: 0
  }));
  const peak = intervals.map(() => -1);
  let weakS = 0, interferenceS = 0, approxS = 0;
  for (const [j, band2] of bands2.entries()) {
    const t = j * s2.stepMs / 1e3, dt = Math.min(step, end - t), q = inspect(s2, band2, t, ctx);
    const failed = q.point.snr < s2.service.threshold, external = q.trace?.disturbance !== void 0;
    const budget = Math.max(0, linear(q.point.signal) / limit - linear(q.point.noise));
    const power = q.sources.map((x, i) => {
      if (!x.active || x.fraction <= 0) return 0;
      const v = linear(x.received + x.coupling);
      components[i].exposureS += x.fraction * dt;
      components[i].avgMw += v * x.fraction * dt / end;
      return v;
    });
    if (external) {
      ext[band2].exposureS += dt;
      ext[band2].avgMw += linear(q.point.interference) * dt / end;
    }
    const low = failed ? 1 : 0, affected = failed ? 0 : q.point.outage;
    weakS += low * dt;
    interferenceS += affected * dt;
    const first = Math.floor(t / slice), last = Math.min(intervals.length - 1, Math.floor((t + dt) / slice));
    for (let k = first; k <= last; k++) {
      const x = intervals[k], w = Math.max(0, Math.min(x.t + x.seconds, t + dt) - Math.max(t, x.t));
      x.weakS += w * low;
      x.interferenceS += w * affected;
      if (w > 0 && peak[k] < q.point.outage) {
        peak[k] = q.point.outage;
        x.peakIndex = j;
      }
    }
    if (affected <= 0) continue;
    if (external) {
      const x = ext[band2];
      x.recoverS += affected * dt;
      x.shareS += affected * dt;
      x.soloS += affected * dt;
      continue;
    }
    for (const a of q.states) {
      if (a.sinr >= s2.service.threshold) continue;
      const ids = power.map((_, i) => i).filter((i) => power[i] > 0 && a.mask & 1 << i);
      ids.sort((u, v) => s2.sources[u].id < s2.sources[v].id ? -1 : 1);
      const p = ids.map((i) => power[i]), weight = dt * a.weight;
      if (!p.length) throw Error("\u4E2D\u65AD\u5F52\u56E0\u7F3A\u5C11\u6709\u6548\u6E90\u3002");
      const total = p.reduce((x, y) => x + y, 0);
      const bound = Math.min(budget, total * (1 - 2 * Number.EPSILON));
      const share = pivots(p, bound, hash(s2.seed, "share-" + j + "-" + a.mask));
      if (ids.length > 8) approxS += weight;
      for (const [k, i] of ids.entries()) {
        const x = components[i];
        x.shareS += weight * share[k];
        const without = p.reduce((sum, v, m) => k === m ? sum : sum + v, 0);
        if (without <= bound) x.recoverS += weight;
        if (p[k] > bound) x.soloS += weight;
      }
    }
  }
  components.push(...ext.filter((x) => x.exposureS > 0));
  const allocated = components.reduce((a, v) => a + v.shareS, 0);
  if (Math.abs(allocated - interferenceS) > 1e-7 * Math.max(1, end))
    throw Error("\u5E72\u6270\u8D21\u732E\u672A\u5B88\u6052\uFF0C\u8BF7\u68C0\u67E5\u6570\u503C\u5206\u8FA8\u7387\u3002");
  return {
    duration: end,
    weakS,
    interferenceS,
    okS: Math.max(0, end - weakS - interferenceS),
    approxS,
    components: components.sort((a, b) => b.shareS - a.shareS || b.avgMw - a.avgMw),
    intervals
  };
}

// tools/sim.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

// src/engine/presets.ts
var presetNames = ["\u6EE8\u6C5F\u56ED\u533A", "\u9AD8\u697C\u8857\u533A", "\u5F00\u9614\u6C34\u9762", "\u90CA\u91CE\u5DE1\u822A", "\u81EA\u7531\u7A7A\u95F4\u57FA\u51C6", "\u7A81\u53D1\u5171\u5B58"];
function box(id, name, x, y, w, h, height, kind = "roof") {
  return {
    id,
    name,
    kind,
    height,
    polygon: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h }
    ]
  };
}
function waypoint(t, x, y, z, yaw = 90, pitch = -4, roll = 0) {
  return { t, x, y, z, yaw, pitch, roll };
}
function source(id, name, center, x, y, duty, eirp = 16, onMs = 32, bw = 20, extraLoss = 6, z = 2) {
  return {
    id,
    name,
    x,
    y,
    z,
    active: true,
    center,
    bw,
    eirp,
    duty,
    onMs,
    extraLoss,
    exponent: 2.35,
    leakageDb: 29
  };
}
function band(high) {
  return {
    center: high ? 5789.5 : 2437,
    bw: 20,
    airEirp: high ? 25 : 19,
    groundEirp: high ? 23 : 18,
    airGain: 2,
    groundGain: 4,
    nfAir: high ? 8 : 7,
    nfGround: high ? 6.5 : 5.5,
    calibration: { bias100: 0, exponent: 2, sigma: 0, source: "\u521D\u59CB\u81EA\u7531\u7A7A\u95F4" }
  };
}
function base() {
  const track = [
    waypoint(0, 74, -19, 35, 29),
    waypoint(13, 181, 144, 58, 58, -7, 12),
    waypoint(30, 417, 181, 74, 94, -4, 0),
    waypoint(47, 650, 120, 78, 112, -6, 5),
    waypoint(62, 838, 25, 91, 139, -4, 15),
    waypoint(76, 767, -159, 68, 236, -6, 24),
    waypoint(96, 472, -193, 54, 281, -4, 5),
    waypoint(112, 236, -126, 44, 288, -5, -9),
    waypoint(123, 90, -64, 37, 294, 0, 0)
  ];
  const obstacles = [
    box("r1", "\u529E\u516C\u697C A", 163, 37, 53, 35, 24),
    box("r2", "\u8FDE\u5ECA", 223, 55, 39, 18, 10),
    box("r3", "\u5382\u623F B", 315, 29, 61, 52, 33),
    box("r4", "\u4ED3\u5E93", 405, 56, 36, 27, 15),
    box("r5", "\u56ED\u533A\u5317\u697C", 536, 154, 65, 33, 49),
    box("r6", "\u7814\u7A76\u697C", 450, -132, 54, 48, 35),
    box("r7", "\u4F1A\u5C55\u4E2D\u5FC3", 552, -83, 93, 46, 29),
    box("r8", "\u5546\u4E1A\u697C", 326, -144, 50, 53, 27),
    box("r9", "\u505C\u8F66\u697C", 700, 56, 45, 39, 24),
    box("r10", "\u5357\u533A\u5382\u623F", 674, -134, 36, 52, 18),
    box("r11", "\u5C55\u89C8\u9986", 788, -73, 61, 42, 28),
    box("r12", "\u7801\u5934\u4ED3\u5E93", 60, 163, 50, 19, 9),
    box("t1", "\u6CBF\u8DEF\u6811\u5E26", 99, -37, 65, 13, 10, "trees"),
    box("t2", "\u884C\u9053\u6811", 383, 96, 72, 15, 14, "trees"),
    box("t3", "\u6797\u5730", 581, -175, 72, 49, 19, "trees"),
    box("t4", "\u6CB3\u5CB8\u6797", 260, 185, 74, 24, 12, "trees")
  ];
  return {
    version: 1,
    scene: "river",
    name: presetNames[0],
    seed: 4173,
    stepMs: 20,
    direction: "down",
    policy: "auto",
    ground: { x: 0, y: 0, z: 1.6 },
    track,
    obstacles,
    bands: [band(false), band(true)],
    antenna: {
      pointing: "omni",
      azimuth: 90,
      elevation: 12,
      hpbw: 82,
      airPattern: true,
      bodyLoss: 2,
      polFloor: 12,
      branches: 2,
      corr: 0.45,
      miscLoss: 1.5
    },
    channel: {
      mode: "fading",
      reflect: true,
      diffraction: true,
      polarization: "TM",
      groundEps: 9,
      conductivity: 0.025,
      roughness: 0.022,
      sigma: 2.6,
      decorrelation: 32,
      crossBand: 0.68,
      kLoS: 10,
      kNLoS: -3,
      delayNs: 45,
      foliage: 0.28,
      noiseTemp: 290,
      acsDb: 32,
      bins: 16
    },
    service: {
      videoMbps: 9,
      commandMbps: 0.25,
      deadlineMs: 175,
      overhead: 0.68,
      downShare: 0.8,
      threshold: 5,
      margin: 1.5,
      filterMs: 200,
      holdMs: 500,
      hysteresisDb: 1.3,
      switchMs: 110,
      gapDb: 3.5
    },
    sources: [
      source("a", "\u529E\u516C\u533A Wi-Fi", 2437, 132, 82, 0.43, 16, 21, 20, 10),
      source("b", "\u8BBF\u5BA2\u70ED\u70B9", 2422, -35, -105, 0.22, 12, 48, 20, 8),
      source("c", "\u5C55\u5385 Wi-Fi", 5785, 130, -92, 0.42, 19, 85, 20, 8),
      source("d", "\u8DEF\u4FA7\u63A5\u5165\u70B9", 5825, 686, 27, 0.26, 17, 42, 40, 2, 4.5)
    ],
    traces: [null, null]
  };
}
function preset(index2 = 0) {
  const s2 = base();
  s2.name = presetNames[index2] ?? presetNames[0];
  if (index2 === 1) {
    s2.scene = "town";
    s2.track = [
      waypoint(0, 12, -32, 32, 10),
      waypoint(6, 38, 32, 44, 60),
      waypoint(14, 110, 68, 52, 96),
      waypoint(23, 174, 10, 60, 160),
      waypoint(31, 152, -61, 72, 242),
      waypoint(40, 70, -65, 63, 289),
      waypoint(48, 11, -20, 46, 305)
    ];
    const r2 = new Random(hash(12, "town"));
    s2.obstacles = [];
    for (let i = -2; i <= 4; i++) {
      for (let j = -2; j <= 1; j++) {
        if (i === 0 && j === -1) continue;
        const h = i < 1 ? 9 + r2.next() * 10 : 17 + r2.next() * 33;
        const id = "U" + i + "_" + j;
        s2.obstacles.push(
          box(
            id,
            "\u697C\u5B87 " + (s2.obstacles.length + 1),
            i * 47 + 10,
            j * 49 + 8,
            22 + r2.next() * 10,
            23 + r2.next() * 8,
            Math.round(h)
          )
        );
      }
    }
    s2.sources = [
      source("a", "\u516C\u5BD3 Wi-Fi", 2437, 26, -24, 0.55, 17, 46, 20, 14),
      source("c", "\u5546\u573A\u70ED\u70B9", 5785, -20, -12, 0.48, 16, 28, 20, 10),
      source("e", "\u516C\u5171 Wi-Fi", 2427, -53, 4, 0.25, 18, 38, 20, 5)
    ];
    Object.assign(s2.channel, { sigma: 3.4, kLoS: 7, kNLoS: -5, delayNs: 80, bins: 32 });
  } else if (index2 === 2) {
    s2.scene = "lake";
    s2.obstacles = [];
    s2.sources = [];
    s2.track = [
      waypoint(0, 67, -8, 17, 62, 0),
      waypoint(25, 339, 122, 17, 87, 0),
      waypoint(60, 785, 74, 17, 100, 0),
      waypoint(95, 1202, -55, 17, 110, 0)
    ];
    Object.assign(s2.channel, {
      mode: "geometry",
      bins: 64,
      polarization: "TE",
      groundEps: 72,
      conductivity: 0.5,
      roughness: 4e-3
    });
    s2.antenna.airPattern = false;
    s2.policy = "high";
  } else if (index2 === 3 || index2 === 4) {
    s2.scene = "field";
    s2.obstacles = [];
    s2.sources = [];
    s2.track = [
      waypoint(0, 95, -62, 50, 63, 0),
      waypoint(50, 720, 152, 88, 86, 0),
      waypoint(107, 1510, 74, 100, 100, 0),
      waypoint(165, 2310, -225, 116, 111, 0)
    ];
    if (index2 === 3) {
      s2.obstacles = [
        box("t", "\u6797\u5E26", 166, -9, 76, 39, 17, "trees"),
        box("r", "\u4F4E\u4E18", 812, 5, 260, 120, 45, "ridge")
      ];
      s2.sources = [source("a", "\u6C11\u5C45\u70ED\u70B9", 2437, -150, -30, 0.12, 14, 30, 20, 9)];
      Object.assign(s2.channel, { sigma: 1.6, kLoS: 13, delayNs: 26 });
    } else {
      s2.track = [waypoint(0, 100, 0, 1.6, 90, 0), waypoint(60, 1e3, 0, 1.6, 90, 0)];
      s2.policy = "low";
      s2.channel.mode = "free";
      s2.antenna.airPattern = false;
      s2.antenna.miscLoss = 0;
      s2.bands.forEach(
        (b, i) => Object.assign(b, {
          center: i ? 5800 : 2440,
          airEirp: 19,
          groundEirp: 19,
          airGain: 0,
          groundGain: 0,
          nfGround: 6,
          nfAir: 6
        })
      );
    }
  } else if (index2 === 5) {
    s2.scene = "field";
    s2.obstacles = [];
    s2.channel.mode = "free";
    s2.antenna.airPattern = false;
    s2.track = [waypoint(0, 435, 30, 58, 90, 0), waypoint(35, 435, 30, 58, 90, 0)];
    s2.sources = [
      source("a", "\u540C\u9891\u70ED\u70B9", 2437, 56, 85, 0.32, 16, 145, 20, 5),
      source("b", "\u90BB\u9891\u70ED\u70B9", 2457, 24, -36, 0.54, 17, 50, 20, 3)
    ];
    s2.policy = "low";
    s2.stepMs = 5;
  }
  return s2;
}

// src/engine/data.ts
function csv(rows) {
  const encode = (x) => {
    if (x == null || typeof x === "number" && Number.isNaN(x)) return "";
    if (typeof x === "number") return Number.isFinite(x) ? String(+x.toFixed(9)) : x < 0 ? "-Inf" : "Inf";
    const raw = String(x), safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return "\uFEFF" + rows.map((row) => row.map(encode).join(",")).join("\r\n") + "\r\n";
}

// src/engine/exports.ts
var trackCSV = (s2) => csv([
  ["time_s", "east_m", "north_m", "height_m", "yaw_deg", "pitch_deg", "roll_deg"],
  ...s2.track.map((p) => [p.t, p.x, p.y, p.z, p.yaw, p.pitch, p.roll])
]);
var resultCSV = (r2, s2, policy = s2.policy) => csv([
  [
    "time_s",
    "dt_s",
    "direction",
    "policy",
    "center_mhz",
    "bw_mhz",
    "east_m",
    "north_m",
    "height_m",
    "yaw_deg",
    "pitch_deg",
    "roll_deg",
    "distance_m",
    "speed_mps",
    "elev_deg",
    "blocked",
    "endpoint_inside",
    "signal_dbm",
    "interference_dbm",
    "noise_dbm",
    "snr_db",
    "inr_db",
    "sinr_db",
    "effective_db",
    "outage_fraction",
    "large_scale_loss_db",
    "shadow_db",
    "fading_gain_db",
    "doppler_hz",
    "rms_delay_ns",
    "capacity_mbps",
    "mcs_index",
    "bler",
    "service_mbps",
    "queue_age_ms",
    "expired_mbit",
    "switch_fraction",
    "switch_start",
    "external_data",
    "external_signal",
    "external_cir",
    "external_i_plus_n"
  ],
  ...r2[policy].frames.map((f2, j) => {
    const p = r2.path[j], b = s2.bands[f2.band];
    return [
      f2.t,
      f2.dt,
      s2.direction,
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
      f2.signal,
      f2.interference,
      f2.noise,
      f2.snr,
      f2.inr,
      f2.sinr,
      f2.effective,
      f2.outage,
      f2.directSignal ? null : f2.loss,
      f2.shadow,
      f2.fading,
      f2.doppler,
      f2.rmsNs,
      f2.capacity,
      f2.mcs,
      f2.bler,
      f2.rate,
      f2.delay,
      f2.lost,
      f2.gap,
      f2.changed,
      f2.external,
      f2.directSignal,
      f2.externalTaps,
      f2.externalInterference
    ];
  })
]);
function compareCSV(r2) {
  return trialsCSV([{ seed: 0, low: r2.low.summary, high: r2.high.summary, auto: r2.auto.summary }], false);
}
function trialsCSV(rows, seed = true) {
  const k = Object.keys(rows[0].low);
  return csv([
    [...seed ? ["seed"] : [], "policy", ...k],
    ...rows.flatMap((r2) => policies.map((p) => [...seed ? [r2.seed] : [], p, ...k.map((x) => r2[p][x])]))
  ]);
}
var tonesCSV = (x) => csv([
  ["freq_mhz", "signal_dbm", "interference_dbm", "noise_dbm", "sinr_db", "h_re", "h_im"],
  ...x.tones.map((t) => [t.freq, t.s, t.i, t.n, t.sinr, t.re, t.im])
]);
var raysCSV = (x) => csv([
  ["path", "excess_ns", "re", "im", "doppler_hz"],
  ...x.paths.map((a) => [a.label, a.delayNs, a.re, a.im, a.doppler])
]);
function summaryJSON(s2, r2) {
  return JSON.stringify(
    {
      version: "1.0.0",
      name: s2.name,
      seed: s2.seed,
      stepMs: s2.stepMs,
      direction: s2.direction,
      policy: s2.policy,
      summary: { low: r2.low.summary, high: r2.high.summary, auto: r2.auto.summary },
      warnings: r2.warnings,
      units: {
        duration: "s",
        p05: "dB",
        median: "dB",
        p95: "dB",
        min: "dB",
        meanRate: "Mbps",
        p05Rate: "Mbps",
        meanCapacity: "Mbps",
        longest: "s",
        outage: "fraction",
        belowDemand: "fraction",
        lost: "fraction",
        p95Delay: "ms",
        switched: "count",
        highTime: "fraction",
        iLimited: "fraction",
        avgI: "dBm or -Inf",
        avgS: "dBm",
        delivered: "Mbit",
        queued: "Mbit",
        meanBler: "fraction"
      }
    },
    (_, v) => v === -Infinity ? "-Inf" : v,
    2
  );
}

// tools/sim.ts
var args = process.argv.slice(2);
if (!args[0] || args.includes("--help")) {
  console.log(
    "node airlink.mjs <0..5 | scenario.json> [out_dir] [number_of_trials] [inspect_time_s] [substeps_per_slot]"
  );
  console.table(presetNames);
  process.exit(0);
}
var s = /^[0-5]$/.test(args[0]) ? preset(+args[0]) : JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, ""));
validate(s);
var n2 = Number(args[2] ?? 0);
if (!Number.isInteger(n2) || n2 < 0 || n2 > 1e4) throw Error("\u91CD\u590D\u6B21\u6570\u987B\u4E3A 0 \u5230 10000 \u7684\u6574\u6570\u3002");
var time = Number(args[3] ?? 0);
var factor = Number(args[4] ?? 1);
if (!Number.isFinite(time) || time < 0 || time > duration(s)) throw Error("\u68C0\u67E5\u65F6\u523B\u5E94\u5728\u822A\u8FF9\u65F6\u95F4\u8303\u56F4\u5185\u3002");
if (!Number.isInteger(factor) || factor < 1 || factor > 128 || factor * Math.ceil(duration(s) * 1e3 / s.stepMs - 1e-9) > 32e5)
  throw Error("\u7EC6\u5206\u5E94\u4E3A 1\u2013128 \u7684\u6574\u6570\uFF0C\u4E14\u603B\u5C04\u9891\u5FEB\u7167\u6570\u4E0D\u8D85\u8FC7 320 \u4E07\u3002");
var folder = resolve(args[1] ?? "airlink-output");
var save = (file, contents) => writeFileSync(resolve(folder, file), contents);
mkdirSync(folder, { recursive: true });
var r = run(s);
save("scenario.json", JSON.stringify(s, null, 2));
save("trajectory.csv", trackCSV(s));
save("summary.json", summaryJSON(s, r));
save("comparison.csv", compareCSV(r));
save(
  "attribution.json",
  JSON.stringify(
    {
      policy: s.policy,
      thresholdDb: s.service.threshold,
      ...attribution(
        s,
        r[s.policy].frames.map((f2) => f2.band)
      )
    },
    null,
    2
  )
);
for (const p of policies) save(p + ".csv", resultCSV(r, s, p));
var index = Math.max(0, Math.min(r.path.length - 1, Math.floor(time * 1e3 / s.stepMs + 1e-9)));
var f = r[s.policy].frames[index];
var snap = inspect(s, f.band, f.t);
save("tones.csv", tonesCSV(snap));
save("rays.csv", raysCSV(snap));
try {
  const report = waveform(snap, waveDefault, s.seed);
  save(
    "ofdm.json",
    JSON.stringify(
      { time_s: f.t, policy: s.policy, config: waveDefault, report },
      (_, v) => v === -Infinity ? "-Inf" : v,
      2
    )
  );
} catch (e) {
  const warning = e.message;
  save("ofdm.json", JSON.stringify({ time_s: f.t, config: waveDefault, warning }, null, 2));
  console.warn("OFDM:", warning);
}
console.log(s.name, s.direction, folder);
console.table(policies.map((p) => ({ policy: p, ...r[p].summary })));
r.warnings.forEach((w) => console.warn(w));
if (args[4]) {
  const q = refine(s, factor);
  save(
    "refined.json",
    JSON.stringify(q, (_, v) => v === -Infinity ? "-Inf" : v, 2)
  );
}
if (n2) {
  const rows = [];
  for (let j = 0; j < n2; j++) {
    rows.push(trial(s, hash(s.seed, "trial" + j)));
    if (j % 10 === 9) console.log("trials", j + 1, n2);
  }
  save("trials.csv", trialsCSV(rows));
}
