// tools/holdout.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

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
var wavelength = (f) => C / hz(f);
var fspl = (d, fMHz) => 20 * Math.log10(4 * Math.PI * Math.max(1, d) / wavelength(fMHz));
var noiseMw = (bwMHz, nfDb, tAnt = 290) => 1e3 * KB * hz(bwMHz) * (tAnt + 290 * (linear(nfDb) - 1));
var dist2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
var dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
var wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
var az = (a, b) => (Math.atan2(b.x - a.x, b.y - a.y) / DEG + 360) % 360;
var el = (a, b) => Math.atan2(b.z - a.z, dist2(a, b)) / DEG;
var mean = (v) => v.reduce((s2, x) => s2 + x, 0) / v.length;
function quantile(data, p) {
  const a = data.slice().sort((x, y) => x - y), q = clamp(p) * (a.length - 1), i = Math.floor(q);
  return q === i ? a[i] : lerp(a[i], a[i + 1], q - i);
}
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
      const n = this.saved;
      this.saved = void 0;
      return n;
    }
    const r = Math.sqrt(-2 * Math.log(this.next())), a = TAU * this.next();
    this.saved = r * Math.sin(a);
    return r * Math.cos(a);
  }
};
function complexDivide(ar, ai, br, bi) {
  const v = br * br + bi * bi;
  return [(ar * br + ai * bi) / v, (ai * br - ar * bi) / v];
}

// src/engine/types.ts
var bands = [0, 1];
var duration = (s2) => s2.track.at(-1).t;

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
function str(x, key, n = 100) {
  if (typeof x !== "string" || x.trim().length < 1 || x.length > n)
    fail(key + " \u4E0D\u80FD\u4E3A\u7A7A\u4E14\u4E0D\u8D85\u8FC7 " + n + " \u5B57\u7B26\u3002");
}
function point(p, z = true) {
  num(p?.x, "\u4E1C\u5411\u5750\u6807", -3e4, 3e4);
  num(p?.y, "\u5317\u5411\u5750\u6807", -3e4, 3e4);
  if (z) num(p?.z, "\u9AD8\u5EA6 (m)", 0.1, 2500);
}
function count(a, key, min, max) {
  if (!Array.isArray(a) || a.length < min || a.length > max) fail(key + " \u9700\u8981 " + min + "\u2013" + max + " \u9879\u3002");
}
function bandEdges(index) {
  return index === 0 ? [2400, 2483.5] : [5725, 5850];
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

// src/engine/data.ts
function parseCsv(text) {
  if (text.length > 2e7) throw Error("\u6587\u4EF6\u8D85\u8FC7 20 MB\uFF0C\u8BF7\u622A\u53D6\u4EFB\u52A1\u7247\u6BB5\u3002");
  text = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const values = [];
  let quote = false, field = "", row = [];
  for (let i = 0; i <= text.length; i++) {
    const ch = i === text.length ? "\n" : text[i];
    if (ch === '"') {
      if (quote && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quote = !quote;
    } else if (!quote && (ch === "," || ch === "\n")) {
      row.push(field.trim());
      field = "";
      if (ch === "\n") {
        if (row.some(Boolean)) values.push(row);
        row = [];
      }
    } else field += ch;
  }
  if (quote) throw Error("CSV \u542B\u672A\u95ED\u5408\u5F15\u53F7\u3002");
  if (values.length < 2) throw Error("\u9700\u8981\u5E26\u8868\u5934\u4E14\u81F3\u5C11\u542B\u4E00\u884C\u6570\u636E\u7684 CSV\u3002");
  const names = values.shift().map((k) => k.toLowerCase());
  if (names.some((x) => !x) || new Set(names).size !== names.length) throw Error("CSV \u8868\u5934\u4E3A\u7A7A\u6216\u91CD\u590D\u3002");
  return values.map((r, i) => {
    if (r.length !== names.length) throw Error("CSV \u7B2C " + (i + 2) + " \u884C\u5217\u6570\u4E0D\u6B63\u786E\u3002");
    return Object.fromEntries(names.map((k, j) => [k, r[j]]));
  });
}
function csv(rows) {
  const encode = (x) => {
    if (x == null || typeof x === "number" && Number.isNaN(x)) return "";
    if (typeof x === "number") return Number.isFinite(x) ? String(+x.toFixed(9)) : x < 0 ? "-Inf" : "Inf";
    const raw = String(x), safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return "\uFEFF" + rows.map((row) => row.map(encode).join(",")).join("\r\n") + "\r\n";
}

// src/engine/geometry.ts
function interpolate(track, time) {
  const t = clamp(time, 0, track[track.length - 1].t);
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
  const y = p.yaw * DEG, t = p.pitch * DEG, r = p.roll * DEG;
  const ux = Math.cos(y) * Math.sin(r) - Math.sin(y) * Math.sin(t) * Math.cos(r);
  const uy = -Math.sin(y) * Math.sin(r) - Math.cos(y) * Math.sin(t) * Math.cos(r);
  const uz = Math.cos(t) * Math.cos(r);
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
function urbanExcess(mhz, d, sinEl, blocked, n, len) {
  const b = blocked ? urban_default.nlos : urban_default.los;
  n = clamp(n, 0, 12);
  const x = [
    1,
    Math.log10(Math.max(d, 1) / 100),
    Math.log10(mhz / 2400),
    sinEl,
    sinEl ** 2,
    n,
    Math.max(0, n - 4),
    Math.log1p(len / 10)
  ];
  return b.reduce((a, v, j) => a + v * x[j], 0);
}
function urbanLoss(f, g, z0, z1) {
  let n = 0, len = 0;
  for (const w of g.walls) {
    if (w.kind === "trees") continue;
    const a = z0 + (z1 - z0) * w.entry, b = z0 + (z1 - z0) * w.exit, min = Math.min(a, b);
    if (w.height < min) continue;
    len += (w.exit - w.entry) * g.range * (a === b ? 1 : clamp((w.height - min) / Math.abs(b - a)));
    n += (w.entry > 0 ? 1 : 0) + (w.exit < 1 ? 1 : 0);
  }
  return urbanExcess(f, g.range, Math.abs(Math.sin(g.elevation * DEG)), g.blocked, n, len);
}
function fieldGenerator(seed, d, count2 = 64) {
  const r = new Random(seed);
  const waves = Array.from({ length: count2 }, () => {
    const q = 1 / (Math.max(1e-5, Math.abs(r.normal())) * d);
    return [r.normal() * q, r.normal() * q, r.normal() * q, TAU * r.next()];
  });
  return (p) => {
    let sum = 0;
    for (const a of waves) sum += Math.cos(a[0] * p.x + a[1] * p.y + a[2] * p.z + a[3]);
    return sum * Math.sqrt(2 / count2);
  };
}
function scatter(seed, n) {
  const r = new Random(seed);
  return Array.from({ length: n }, (_, j) => {
    const az2 = TAU * (j + r.next()) / n, el2 = (r.next() - 0.5) * Math.PI / 2;
    return {
      x: Math.cos(az2) * Math.cos(el2),
      y: Math.sin(az2) * Math.cos(el2),
      z: Math.sin(el2),
      initial: TAU * r.next()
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
  for (const r of rays) {
    const power = r.re * r.re + r.im * r.im;
    energy += power;
    first += power * r.delayNs;
    second += power * r.delayNs * r.delayNs;
  }
  if (energy === 0) return 0;
  return Math.sqrt(Math.max(0, second / energy - (first / energy) ** 2));
}
function transfer(rays, bw, n) {
  const re = new Float64Array(n), im = new Float64Array(n), power = new Float64Array(n);
  for (const r of rays) {
    const step = -TAU * bw * 1e-3 * r.delayNs / n, a0 = -step * (n - 1) / 2;
    const c = Math.cos(step), d = Math.sin(step);
    let x = r.re * Math.cos(a0) - r.im * Math.sin(a0), y = r.im * Math.cos(a0) + r.re * Math.sin(a0);
    for (let i = 0; i < n; i++) {
      re[i] += x;
      im[i] += y;
      const t = c * x - d * y;
      y = c * y + d * x;
      x = t;
    }
  }
  let avg = 0;
  for (let i = 0; i < n; i++) {
    power[i] = re[i] * re[i] + im[i] * im[i];
    avg += power[i];
  }
  return { re, im, power, avg: avg / n };
}
function channel(s2, p, g, i, rand, trace, planning = false) {
  const a = s2.antenna, c = s2.channel, b = s2.bands[i], ground = s2.ground;
  const mhz = b.center, n = c.bins, lambda = wavelength(mhz), r = Math.max(1, g.range);
  const down = s2.direction === "down", eirp = down ? b.airEirp : b.groundEirp, rxGain = down ? b.groundGain : b.airGain;
  const extPath = trace?.pathLoss !== void 0, extSignal = trace?.signal !== void 0;
  const model = extPath || extSignal ? "external" : c.mode;
  const geom = model === "geometry" || model === "fading";
  const withDiffuse = model === "fading" && !planning;
  const doppler = -((p.x - ground.x) * p.vx + (p.y - ground.y) * p.vy + (p.z - ground.z) * p.vz) / (r * lambda);
  const air = airLoss(a, p, ground), groundPattern = groundLoss(a, ground, p, p);
  const diffraction = geom && c.diffraction ? knifeLoss(g.nuFactor / Math.sqrt(lambda)) : 0;
  const foliage = geom || model === "urban" ? Math.min(35, g.foliageM * c.foliage * (mhz / 2440) ** 0.35) : 0;
  const free = fspl(r, mhz);
  const cal = b.calibration;
  const correction = model === "fitted" ? cal.bias100 + 10 * (cal.exponent - 2) * Math.log10(r / 100) : model === "urban" ? urbanLoss(mhz, g, ground.z, p.z) : extPath ? trace.pathLoss - free : 0;
  const sigma = model === "fitted" ? cal.sigma : model === "fading" ? c.sigma : 0;
  const shadow = sigma && !planning ? rand.shadow(p, i) * sigma : 0;
  const base = extSignal ? trace.signal : eirp + rxGain - free - diffraction - foliage - correction - shadow - air.pattern - air.polar - groundPattern - a.miscLoss;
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
    const delta = 4 * p.z * ground.z / (rr + r);
    const phase = -TAU * delta / lambda;
    const gamma = reflection(c, mhz, (p.z + ground.z) / rr);
    const amp = spec * r / rr;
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
    const h0 = transfer(rays, b.bw, n);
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
    const avg = transfer(rays, b.bw, n).avg;
    const power = rays.reduce((v, x) => v + x.re * x.re + x.im * x.im, 0);
    if (!(avg > 1e-14 * power)) throw Error("\u5916\u90E8 CIR \u5728\u5F53\u524D\u7F51\u683C\u4E0A\u9000\u5316\uFF0C\u8BF7\u63D0\u9AD8\u5B50\u5E26\u6570\u6216\u68C0\u67E5\u62BD\u5934\u5EF6\u8FDF\u3002");
    const scale = 1 / Math.sqrt(avg);
    paths = rays.map((a2) => ({ ...a2, re: a2.re * scale, im: a2.im * scale }));
    h = transfer(paths, b.bw, n);
    bestPower = 1;
  }
  const baseMw = linear(base), signalMw = Math.max(1e-280, baseMw * bestPower);
  const toneMw = h.power.map((v) => baseMw * v / n);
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
    base,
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
  const b = s2.bands[i], n = s2.channel.bins, planning = ctx.planning;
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
      target.fill(Math.max(0, linear(p2.disturbance) - noise) / n);
      return;
    }
    const lo = b.center - b.bw / 2, binWidth = b.bw / n;
    for (let k = 0; k < n; k++) {
      const x = lo + k * binWidth;
      let full = 0;
      for (const [l, h, psd] of p2.spectrum) full += linear(psd) * 1e6 * overlap(x, x + binWidth, l, h);
      target[k] = Math.max(0, full - noise / n);
    }
  };
  const states = [];
  const avgI = new Float64Array(n), instant = new Float64Array(n);
  let sumI = 0, avgBits = 0, outage = 0;
  for (const [index, weight] of grouped) {
    const mask = fixedD ? 0 : index;
    if (fixedD) setMeasured(s2.traces[i].points[index], instant);
    else instant.fill(0);
    for (const u of contrib) {
      if (!(mask & u.bit)) continue;
      for (let k = 0; k < n; k++) instant[k] += u.w[k] * u.power;
    }
    let ii = 0, mi = 0;
    for (let k = 0; k < n; k++) {
      ii += instant[k];
      if (detail) avgI[k] += weight * instant[k];
      mi += Math.log1p(toneMw[k] / (noise / n + instant[k])) * Math.LOG2E / n;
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
      freq: b.center + b.bw * ((k + 0.5) / n - 0.5),
      s: db(v),
      i: db(avgI[k]),
      n: db(noise / n),
      sinr: db(v / (noise / n + avgI[k])),
      re: transfer2.re[k],
      im: transfer2.im[k]
    }))
  } : void 0;
  return { point: point2, states, snapshot };
}

// src/engine/holdout.ts
var readouts = ["signal_dbm", "i_plus_n_dbm", "interference_dbm", "noise_dbm", "sinr_db"];
var hdr = ["time_s", "duration_s", "direction", "freq_mhz", "bw_mhz", ...readouts, "decoded", "origin"];
var epsilon = 1e-9;
function match(text, s2) {
  const raw = parseCsv(text);
  if (raw.length > 1e5) throw Error("\u9A8C\u8BC1\u6700\u591A 10 \u4E07\u4E2A\u8BB0\u5F55\u7A97\uFF0C\u8BF7\u5206\u6BB5\u8FD0\u884C\u3002");
  if ("rssi_dbm" in raw[0]) throw Error("RSSI \u4E0D\u80FD\u76F4\u63A5\u62C6\u6210\u76EE\u6807\u548C\u80CC\u666F\u3002\u8BF7\u4F7F\u7528\u540C\u4E00\u53C2\u8003\u9762\u5DF2\u6821\u51C6\u7684\u529F\u7387\u5217\u3002");
  const last = [0, 0], end = duration(s2);
  return raw.map((r, j) => {
    function fail2(reason) {
      throw Error("\u9A8C\u8BC1\u7B2C " + (j + 2) + " \u884C" + reason + "\u3002");
    }
    function value(key, lower, upper) {
      const v = Number(r[key]);
      if (!r[key] || !Number.isFinite(v) || v < lower || v > upper) fail2("\u7F3A\u5C11\u6709\u6548\u7684 " + key);
      return v;
    }
    const t = value("time_s", 0, end), dt = value("duration_s", 1e-6, end + epsilon);
    if (t + dt > end + epsilon) fail2("\u8D85\u51FA\u822A\u8FF9\u8303\u56F4");
    const center = value("freq_mhz", 1, 1e4), bw = value("bw_mhz", 1e-3, 200);
    const band = bands.find(
      (i) => Math.abs(s2.bands[i].center - center) < 1e-6 && Math.abs(s2.bands[i].bw - bw) < 1e-6
    );
    if (band === void 0) return fail2("\u7684\u4E2D\u5FC3\u9891\u7387\u6216\u5E26\u5BBD\u4E0E\u4E24\u4E2A\u9891\u6BB5\u90FD\u4E0D\u5339\u914D");
    if (r.direction !== s2.direction) fail2("\u4E0E\u5F53\u524D\u4E0A\u4E0B\u884C\u65B9\u5411\u4E0D\u540C");
    if (t < last[band] - epsilon) fail2("\u4E0E\u524D\u7A97\u91CD\u53E0\u6216\u672A\u6309\u8BE5\u9891\u6BB5\u7684\u65F6\u95F4\u6392\u5E8F");
    last[band] = t + dt;
    const obs = {};
    for (const k of readouts) if (r[k]) obs[k] = k === "sinr_db" ? value(k, -400, 400) : value(k, -350, 150);
    if (r.decoded && !["0", "1"].includes(r.decoded)) fail2("\u7684 decoded \u987B\u4E3A 0\u30011 \u6216\u7559\u7A7A");
    const decoded = r.decoded ? Number(r.decoded) : void 0;
    if (!Object.keys(obs).length && decoded !== 0)
      fail2("\u6CA1\u6709\u5DF2\u6821\u51C6\u8BFB\u6570\u3002\u4EC5\u672A\u89E3\u7801\u4E14\u65E0\u8BFB\u6570\u65F6\u53EF\u7559\u7A7A\u5E76\u6807 decoded=0");
    if (obs.interference_dbm !== void 0 && obs.noise_dbm !== void 0) {
      const sum = db(linear(obs.interference_dbm) + linear(obs.noise_dbm));
      if (obs.i_plus_n_dbm !== void 0 && Math.abs(sum - obs.i_plus_n_dbm) > 0.25 + epsilon)
        fail2("\u7684 I+N \u4E0E\u5206\u522B\u63D0\u4F9B\u7684 I\u3001N \u4E0D\u4E00\u81F4\uFF0C\u5197\u4F59\u5217\u5141\u8BB8 0.25 dB \u820D\u5165\u5DEE");
      obs.i_plus_n_dbm ??= sum;
    }
    if (obs.signal_dbm !== void 0 && obs.i_plus_n_dbm !== void 0) {
      const ratio = obs.signal_dbm - obs.i_plus_n_dbm;
      if (obs.sinr_db !== void 0 && Math.abs(obs.sinr_db - ratio) > 0.25 + epsilon)
        fail2("\u7684 SINR \u548C S/(I+N) \u4E0D\u4E00\u81F4\uFF0C\u6838\u5BF9\u662F\u5426\u586B\u5165\u4E86\u7B49\u6548\u503C\u6216 dB \u5E73\u5747");
      obs.sinr_db ??= ratio;
    }
    return { t, dt, band, obs, decoded, synthetic: r.origin === "synthetic" };
  });
}
function predict(s2, ctx, row) {
  const { t, dt, band } = row, end = Math.min(t + dt, duration(s2)), step = s2.stepMs / 1e3;
  let power = 0, background = 0, noise = 0, covered = 0, inside = false, near = false, clear = false, blocked = false, partial = false;
  for (let j = Math.floor(t / step); ; j++) {
    const start = j * s2.stepMs / 1e3;
    if (start >= end - 1e-12) break;
    const a = Math.max(t, start), b = Math.min(end, start + step), span = b - a;
    if (span <= 1e-12) continue;
    if (a > start + epsilon || b < Math.min(start + step, duration(s2)) - epsilon) partial = true;
    const p = interpolate(s2.track, start), g = profile(s2.ground, p, ctx.env, s2.channel.mode === "urban");
    const { point: q } = rf(s2, ctx, p, g, band, activity(ctx.plans, a, span), false, span);
    if (q.external) throw Error("\u72EC\u7ACB\u9A8C\u8BC1\u65F6\u4E0D\u5E94\u51FA\u73B0\u56DE\u653E\u8F93\u5165\u3002");
    power += span * linear(q.signal);
    background += span * linear(q.interference);
    noise += span * linear(q.noise);
    covered += span;
    if (g.inside) inside = true;
    if (g.range < 1) near = true;
    if (g.blocked) blocked = true;
    else clear = true;
  }
  if (!(covered > 0) || Math.abs(covered - dt) > 1e-8) throw Error("\u6709\u89C2\u6D4B\u7A97\u65E0\u6CD5\u5B8C\u5168\u5BF9\u9F50\u822A\u8FF9\u3002");
  const pred = {
    signal_dbm: db(power / covered),
    interference_dbm: db(background / covered),
    noise_dbm: db(noise / covered),
    i_plus_n_dbm: db((background + noise) / covered),
    sinr_db: db(power / (background + noise))
  };
  return { ...row, pred, inside, near, partial, vis: blocked ? clear ? "mixed" : "blocked" : "clear" };
}
function score(rows, threshold) {
  const stats = readouts.map((k) => {
    const errors = [];
    let missing = 0, zero = 0;
    for (const x of rows) {
      if (x.obs[k] === void 0) missing++;
      else if (!Number.isFinite(x.pred[k])) zero++;
      else errors.push(x.pred[k] - x.obs[k]);
    }
    const abs = errors.map(Math.abs);
    return {
      key: k,
      n: errors.length,
      missing,
      zero,
      ...errors.length ? {
        bias: mean(errors),
        mae: mean(abs),
        rmse: Math.sqrt(mean(errors.map((e) => e * e))),
        p90: quantile(abs, 0.9)
      } : {}
    };
  });
  let hit = 0, miss = 0, alarm = 0, ok = 0, failed = 0, known = 0, blank = 0, partial = 0, inside = 0, near = 0, span = 0;
  for (const x of rows) {
    span += x.dt;
    if (x.decoded !== void 0) known++;
    if (x.decoded === 0) failed++;
    if (!Object.keys(x.obs).length) blank++;
    if (x.partial) partial++;
    if (x.inside) inside++;
    if (x.near) near++;
    if (x.obs.sinr_db === void 0 || !Number.isFinite(x.pred.sinr_db)) continue;
    const p = x.pred.sinr_db < threshold;
    if (x.obs.sinr_db < threshold) {
      if (p) hit++;
      else miss++;
    } else if (p) alarm++;
    else ok++;
  }
  return {
    count: rows.length,
    span,
    failed,
    known,
    blank,
    partial,
    inside,
    near,
    stats,
    hit,
    miss,
    alarm,
    ok
  };
}
function split(rows, threshold) {
  const group = (k) => score(
    rows.filter(
      (r) => k === "all" || (k === "low" ? r.band === 0 : k === "high" ? r.band === 1 : r.vis === k)
    ),
    threshold
  );
  return {
    all: group("all"),
    low: group("low"),
    high: group("high"),
    clear: group("clear"),
    blocked: group("blocked"),
    mixed: group("mixed")
  };
}
function generate(s2, ctx) {
  const out2 = [hdr];
  const end = duration(s2), count2 = Math.min(180, Math.max(1, Math.floor(end * 1e3 / s2.stepMs + 1e-9)));
  if (end / count2 < 1e-6) throw Error("\u8981\u751F\u6210\u6F14\u793A\uFF0C\u8BF7\u4F7F\u7528\u81F3\u5C11 1 \u5FAE\u79D2\u7684\u6709\u6548\u65F6\u95F4\u7A97\u3002");
  for (let j = 0; j < count2; j++)
    for (const b of bands) {
      const t = end * j / count2, dt = end * (j + 1) / count2 - t;
      const q = predict(s2, ctx, { t, dt, band: b, obs: {}, synthetic: true }).pred;
      const signal = q.signal_dbm - (b ? 2 : 1) - Math.cos(j / 4) * 1.5;
      const noise = q.noise_dbm + 0.4;
      const inter = q.interference_dbm + 1.8 + 1.2 * Math.sin(j / 9);
      const bg = db(linear(noise) + linear(inter));
      const empty = (j + b * 7) % 23 === 0 || !Number.isFinite(signal);
      const row = empty ? [void 0, void 0, void 0, void 0, void 0] : [signal, bg, Number.isFinite(inter) ? inter : void 0, noise, signal - bg];
      out2.push([
        t,
        dt,
        s2.direction,
        s2.bands[b].center,
        s2.bands[b].bw,
        ...row,
        empty || signal - bg < s2.service.threshold ? 0 : 1,
        "synthetic"
      ]);
    }
  return csv(out2);
}
function holdout(s2, text) {
  const clean = { ...s2, traces: [null, null] };
  validate(clean);
  const ctx = context(clean);
  const sample = text === void 0 ? generate(clean, ctx) : void 0;
  const input = match(text ?? sample, clean);
  const rows = input.map((x) => predict(clean, ctx, x));
  const threshold = s2.service.threshold;
  const summary = {
    synthetic: input.some((x) => x.synthetic),
    bypassed: s2.traces.filter(Boolean).length,
    stepMs: s2.stepMs,
    threshold,
    seed: s2.seed,
    direction: s2.direction,
    mode: s2.channel.mode,
    groups: split(rows, threshold)
  };
  return { summary, rows, sample };
}
function residuals(s2, result) {
  const first = [
    "time_s",
    "duration_s",
    "direction",
    "freq_mhz",
    "bw_mhz",
    "geometry",
    "inside",
    "near",
    "partial_slot",
    "decoded",
    "synthetic",
    "threshold_db"
  ];
  const keys = readouts.flatMap((k) => [
    "observed_" + k,
    "predicted_" + k,
    "error_" + k.replace("_dbm", "_db")
  ]);
  return csv([
    [...first, ...keys],
    ...result.rows.map((x) => [
      x.t,
      x.dt,
      s2.direction,
      s2.bands[x.band].center,
      s2.bands[x.band].bw,
      x.vis,
      +x.inside,
      +x.near,
      +x.partial,
      x.decoded,
      +x.synthetic,
      result.summary.threshold,
      ...readouts.flatMap((k) => {
        const obs = x.obs[k], pred = x.pred[k];
        return [obs, pred, obs !== void 0 && Number.isFinite(pred) ? pred - obs : void 0];
      })
    ])
  ]);
}

// tools/holdout.ts
var args = process.argv.slice(2);
if (args.length < 2 || args.includes("--help")) {
  console.log("node dist/holdout.mjs scenario.json <windows.csv | --sample> [output_directory]");
  console.log("Validation excludes both RF replays. Prior calibration and source schedules remain in place.");
  process.exit(args.includes("--help") ? 0 : 1);
}
var s = JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, ""));
validate(s);
var run = holdout(s, args[1] === "--sample" ? void 0 : readFileSync(args[1], "utf8"));
var out = resolve(args[2] ?? "airlink-holdout");
mkdirSync(out, { recursive: true });
var save = (name, data) => writeFileSync(resolve(out, name), data);
if (run.sample) save("synthetic-windows.csv", run.sample);
save("holdout-residuals.csv", residuals(s, run));
save("holdout-summary.json", JSON.stringify(run.summary, null, 2) + "\n");
save("prediction-scene.json", JSON.stringify({ ...s, traces: [null, null] }, null, 2) + "\n");
console.log(
  run.summary.synthetic ? "SYNTHETIC diagnostic only" : "RF windows",
  run.rows.length,
  "\xB7 excluded replays",
  run.summary.bypassed
);
console.table(run.summary.groups.all.stats);
console.log("Files:", out);
