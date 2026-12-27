// tools/video.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// src/engine/types.ts
var policies = ["low", "high", "auto"];
var bands = [0, 1];
var duration = (s2) => s2.track.at(-1).t;
var demand = (s2) => s2.direction === "down" ? s2.service.videoMbps : s2.service.commandMbps;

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
function preset(index = 0) {
  const s2 = base();
  s2.name = presetNames[index] ?? presetNames[0];
  if (index === 1) {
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
    const r = new Random(hash(12, "town"));
    s2.obstacles = [];
    for (let i = -2; i <= 4; i++) {
      for (let j = -2; j <= 1; j++) {
        if (i === 0 && j === -1) continue;
        const h = i < 1 ? 9 + r.next() * 10 : 17 + r.next() * 33;
        const id = "U" + i + "_" + j;
        s2.obstacles.push(
          box(
            id,
            "\u697C\u5B87 " + (s2.obstacles.length + 1),
            i * 47 + 10,
            j * 49 + 8,
            22 + r.next() * 10,
            23 + r.next() * 8,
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
  } else if (index === 2) {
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
  } else if (index === 3 || index === 4) {
    s2.scene = "field";
    s2.obstacles = [];
    s2.sources = [];
    s2.track = [
      waypoint(0, 95, -62, 50, 63, 0),
      waypoint(50, 720, 152, 88, 86, 0),
      waypoint(107, 1510, 74, 100, 100, 0),
      waypoint(165, 2310, -225, 116, 111, 0)
    ];
    if (index === 3) {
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
  } else if (index === 5) {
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
  const baseMw = linear(base2), signalMw = Math.max(1e-280, baseMw * bestPower);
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
  const f = (i) => prior ? prior[i] + w * (p[i].point.effective - prior[i]) : p[i].point.effective;
  return [f(0), f(1)];
}
function summarize(frames, load) {
  const d = frames.reduce((x, f) => x + f.dt, 0);
  const avg = (fn) => frames.reduce((a, f) => a + fn(f) * f.dt, 0) / d;
  const q = (id) => {
    const sorted = frames.slice().sort((a, b) => a[id] - b[id]);
    return (p) => {
      let time = 0;
      for (const f of sorted) {
        time += f.dt;
        if (time >= p * d - 1e-9) return f[id];
      }
      return sorted.at(-1)[id];
    };
  };
  const sinr = q("sinr");
  let longest = 0, run2 = 0, lostMb = 0, switched = 0;
  for (const f of frames) {
    if (f.rate < load) run2 += f.dt;
    else run2 = 0;
    longest = Math.max(run2, longest);
    lostMb += f.lost;
    switched += Number(f.changed);
  }
  const queued = frames.at(-1).delay * load / 1e3;
  return {
    duration: d,
    p05: sinr(0.05),
    median: sinr(0.5),
    p95: sinr(0.95),
    min: sinr(0),
    meanRate: avg((f) => f.rate),
    p05Rate: q("rate")(0.05),
    meanCapacity: avg((f) => f.capacity),
    outage: avg((f) => f.outage),
    belowDemand: avg((f) => Number(f.rate < load)),
    longest,
    lost: clamp(lostMb / (load * d)),
    p95Delay: q("delay")(0.95),
    switched,
    highTime: avg((f) => f.band),
    iLimited: avg((f) => Number(f.inr > 0)),
    avgI: db(avg((f) => linear(f.interference))),
    avgS: db(avg((f) => linear(f.signal))),
    meanBler: avg((f) => f.bler),
    delivered: Math.max(0, load * d - lostMb - queued),
    queued
  };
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
  const rates2 = (p) => rows[p].map((r) => r.rate);
  return {
    ...retainRates ? { rates: { low: rates2("low"), high: rates2("high"), auto: rates2("auto") } } : {},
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
  const f = { low: [], high: [], auto: [] };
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
    for (const c of st) f[c.policy].push(advance(c, s2, m, prior, t, dt));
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
      const n = db(noiseMw(b.bw, s2.direction === "down" ? b.nfGround : b.nfAir, s2.channel.noiseTemp));
      if (tr.points.some(
        (p) => p.disturbance !== void 0 && p.disturbance < n || p.spectrum?.some((a) => a[2] < n - db(b.bw * 1e6) - 1e-8)
      ))
        warnings.push(tr.name + " \u542B\u4F4E\u4E8E\u7406\u8BBA\u566A\u58F0\u7684 I+N\u3002\u5BF9\u5E94\u65F6\u523B\u6216\u5B50\u5E26\u53D6 I=0\uFF0C\u5EFA\u8BAE\u6838\u5BF9\u6D4B\u91CF\u53C2\u8003\u9762\u3002");
      if (tr.points[0].t > 0 || tr.points.at(-1).t < end - step)
        warnings.push(tr.name + " \u4EC5\u8986\u76D6\u90E8\u5206\u822A\u7A0B\u3002\u8303\u56F4\u5916\u4F7F\u7528\u4EFF\u771F\u503C\u3002");
    }
  }
  const series = (id) => ({ frames: f[id], summary: summarize(f[id], demand(s2)) });
  return { path, low: series("low"), high: series("high"), auto: series("auto"), warnings };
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

// src/engine/video.ts
var MAX_FRAMES = 12e4;
var tol = 1e-10;
var defaultVideo = { fps: 30, gop: 30, ratio: 4 };
function makeUnits(s2, { fps, gop, ratio } = defaultVideo) {
  if (!Number.isFinite(fps) || fps < 1 || fps > 120 || !Number.isInteger(gop) || gop < 1 || gop > 600 || !Number.isFinite(ratio) || ratio < 1 || ratio > 30)
    throw Error("\u5E27\u7387\u5E94\u4E3A 1\u2013120\uFF0C\u5173\u952E\u5E27\u95F4\u9694\u4E3A 1\u2013600 \u7684\u6574\u6570\uFF0C\u5927\u5C0F\u6BD4\u4E3A 1\u201330\u3002");
  const T = duration(s2), n = Math.ceil(T * fps - 1e-9);
  if (n < 1 || n > MAX_FRAMES) throw Error("\u5E27\u6570\u5E94\u4E3A 1 \u5230 12 \u4E07\uFF0C\u8BF7\u7F29\u77ED\u573A\u666F\u6216\u964D\u4F4E\u5E27\u7387\u3002");
  const bytes = T * s2.service.videoMbps * 125e3, per = bytes / (n + Math.ceil(n / gop) * (ratio - 1));
  if (per < 1) throw Error("\u8D1F\u8F7D\u5BF9\u7ED9\u5B9A\u5E27\u7387\u548C\u5927\u5C0F\u6BD4\u8FC7\u4F4E\u3002");
  let count2 = 0, prev = 0;
  return Array.from({ length: n }, (_, j) => {
    const key = j % gop === 0;
    count2 += key ? ratio : 1;
    const total = Math.round(count2 * per), v = { t: j / fps, key, bytes: total - prev };
    prev = total;
    return v;
  });
}
function checkUnits(units2, T) {
  if (!units2.length || units2.length > MAX_FRAMES) throw Error("\u9700\u8981 1 \u5230 12 \u4E07\u5E27\u3002");
  if (!units2[0].key) throw Error("\u9996\u5E27\u987B\u4E3A\u53EF\u72EC\u7ACB\u89E3\u7801\u7684\u5173\u952E\u5E27\u3002");
  for (const [i, u] of units2.entries()) {
    if (!Number.isFinite(u.t) || u.t < 0 || u.t >= T || i > 0 && u.t <= units2[i - 1].t)
      throw Error("\u7B2C " + (i + 2) + " \u884C\u5165\u961F\u65F6\u523B\u987B\u4E25\u683C\u9012\u589E\uFF0C\u5E76\u5728\u822A\u7A0B\u5185\u3002");
    if (!Number.isSafeInteger(u.bytes) || u.bytes < 1 || u.bytes > 1e9)
      throw Error("\u7B2C " + (i + 2) + " \u884C size_bytes \u987B\u4E3A 1 \u81F3 10\u2079 \u7684\u6574\u6570\u3002");
  }
}
function readUnits(text, T) {
  const units2 = parseCsv(text).map((r, i) => {
    if (!r.time_s || !r.size_bytes || !["0", "1"].includes(r.key_frame))
      throw Error("\u7B2C " + (i + 2) + " \u884C\u987B\u63D0\u4F9B time_s\u3001size_bytes \u548C key_frame\uFF080 \u6216 1\uFF09\u3002");
    return { t: Number(r.time_s), bytes: Number(r.size_bytes), key: r.key_frame === "1" };
  });
  checkUnits(units2, T);
  return units2;
}
function unitsCSV(units2) {
  return csv([["time_s", "size_bytes", "key_frame"], ...units2.map((u) => [u.t, u.bytes, +u.key])]);
}
function playbackCSV(rows) {
  return csv([
    [
      "time_s",
      "size_bytes",
      "key_frame",
      "status",
      "finished_s",
      "link_delay_ms",
      "sent_bytes",
      "display_interval_s"
    ],
    ...rows.map((r) => [
      r.t,
      r.bytes,
      +r.key,
      r.state,
      r.finish,
      r.delay,
      r.state === "censored" ? null : r.transmitted,
      r.interval
    ])
  ]);
}
function playVideo(slots, units2, deadlineMs2, chain = true) {
  if (!Number.isFinite(deadlineMs2) || deadlineMs2 < 1 || deadlineMs2 > 5e3)
    throw Error("\u7F51\u7EDC\u65F6\u9650\u5E94\u4E3A 1 \u5230 5000 ms\u3002");
  if (!slots.length) throw Error("\u65E0\u53EF\u7528\u7684\u670D\u52A1\u901F\u7387\u5E8F\u5217\u3002");
  let expected = 0;
  for (const slot of slots) {
    if (!Number.isFinite(slot.t) || !Number.isFinite(slot.dt) || slot.dt <= 0 || Math.abs(slot.t - expected) > 1e-8 || !Number.isFinite(slot.rate) || slot.rate < 0)
      throw Error("\u670D\u52A1\u66F2\u7EBF\u5FC5\u987B\u4ECE\u96F6\u5F00\u59CB\u3001\u8FDE\u7EED\uFF0C\u4E14\u901F\u7387\u6709\u9650\u975E\u8D1F\u3002");
    expected = slot.t + slot.dt;
  }
  const last = slots.at(-1), T = last.t + last.dt, budget = deadlineMs2 / 1e3;
  checkUnits(units2, T);
  let t = 0, j = 0, missed = 0, ref = 0, lateKeys = 0, keys = 0, censored = 0, valid = false;
  let readableSeconds = 0, unavailable = 0, offered = 0;
  const delays = [], rows = [], gaps = [];
  let active = null;
  for (let i = 0; i < units2.length; i++) {
    const u = units2[i], end = u.t + budget;
    offered += u.bytes;
    const row = { ...u, state: "censored", transmitted: 0, interval: 0 };
    rows.push(row);
    if (end > T + tol) {
      censored++;
      continue;
    }
    const interval = Math.max(0, Math.min(units2[i + 1]?.t ?? T, T - budget) - u.t);
    row.interval = interval;
    t = Math.max(t, u.t);
    let remaining = u.bytes;
    while (remaining > 1e-6 && t < end - tol && j < slots.length) {
      const cell = slots[j], stop = cell.t + cell.dt;
      if (stop <= t + 1e-12) {
        j++;
        continue;
      }
      const rate = cell.rate * 125e3;
      const lim = Math.min(stop, end);
      if (rate > 0 && remaining <= (lim - t) * rate + 1e-6) {
        t = Math.min(lim, t + remaining / rate);
        remaining = 0;
        break;
      }
      remaining = Math.max(0, remaining - rate * (lim - t));
      t = lim;
    }
    row.transmitted = u.bytes - remaining;
    if (u.key) keys++;
    if (remaining > 1e-6) {
      t = end;
      valid = false;
      missed++;
      if (u.key) lateKeys++;
      row.state = "expired";
    } else {
      row.finish = t;
      row.delay = Math.max(0, 1e3 * (t - u.t));
      delays.push(row.delay);
      valid = !chain || u.key || valid;
      if (valid) row.state = "on_time";
      else {
        row.state = "reference";
        ref++;
      }
    }
    if (row.state === "on_time") {
      readableSeconds += interval;
      active = null;
    } else {
      unavailable += interval;
      if (!active) {
        active = { start: u.t, end: u.t, missed: 0, reference: 0, duration: 0 };
        gaps.push(active);
      }
      active.end = u.t + interval;
      active.duration += interval;
      if (row.state === "reference") active.reference++;
      else active.missed++;
    }
  }
  const observed = units2.length - censored, window = readableSeconds + unavailable;
  if (!observed || window < tol)
    throw Error("\u89C2\u5BDF\u65F6\u95F4\u4E0D\u8DB3\uFF0C\u5E27\u7684\u622A\u6B62\u70B9\u987B\u5728\u8BB0\u5F55\u5185\u624D\u53EF\u7EB3\u5165\u3002\u8BF7\u7F29\u77ED\u7F51\u7EDC\u65F6\u9650\u6216\u5EF6\u957F\u8BB0\u5F55\u3002");
  return {
    rows,
    gaps,
    summary: {
      total: units2.length,
      observed,
      censored,
      keys,
      lateKeys,
      missed,
      ref,
      onTime: observed - missed,
      decodable: observed - missed - ref,
      linkMiss: missed / observed,
      chainLoss: ref / observed,
      readable: (observed - missed - ref) / observed,
      window,
      unavailable,
      unavailableFraction: unavailable / window,
      longest: gaps.reduce((a, g) => Math.max(a, g.duration), 0),
      p95Ms: delays.length ? quantile(delays, 0.95) : null,
      loadMbps: offered * 8 / T / 1e6
    }
  };
}
function compareVideo(s2, r, units2, deadlineMs2, chain, rates2) {
  if (s2.direction !== "down") throw Error("\u9010\u5E27\u8BC4\u4F30\u9700\u4F7F\u7528\u4E0B\u884C\u56FE\u4F20\u94FE\u8DEF\u3002");
  const get = (id) => {
    const base2 = r[id].frames;
    if (rates2 && base2.length !== rates2[id].length) throw Error("\u7EC6\u5206\u670D\u52A1\u66F2\u7EBF\u957F\u5EA6\u4E0E\u573A\u666F\u4E0D\u4E00\u81F4\u3002");
    const curve = rates2 ? base2.map(({ t, dt }, j) => ({ t, dt, rate: rates2[id][j] })) : base2;
    return playVideo(curve, units2, deadlineMs2, chain);
  };
  return { low: get("low"), high: get("high"), auto: get("auto") };
}

// tools/video.ts
var args = process.argv.slice(2);
if (!args.length || args.includes("--help")) {
  console.log(
    "node video.mjs <0..5 | scenario.json> [out_dir] [frames.csv | -] [network_deadline_ms] [fps] [GOP_frames] [key_ratio] [substeps_per_slot]"
  );
  process.exit(0);
}
var s = /^[0-5]$/.test(args[0]) ? preset(Number(args[0])) : JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, ""));
validate(s);
var custom = args[2] && args[2] !== "-" ? args[2] : null;
var options = { fps: Number(args[4] ?? 30), gop: Number(args[5] ?? 30), ratio: Number(args[6] ?? 4) };
var units = custom ? readUnits(readFileSync(custom, "utf8"), duration(s)) : makeUnits(s, options);
var deadlineMs = Number(args[3] ?? s.service.deadlineMs);
var factor = Number(args[7] ?? 1);
var rates = factor === 1 ? void 0 : refine(s, factor, void 0, true).rates;
var video = compareVideo(s, run(s), units, deadlineMs, true, rates);
var dir = resolve(args[1] ?? "airlink-video");
mkdirSync(dir, { recursive: true });
var save = (name, t) => writeFileSync(resolve(dir, name), t);
save("scenario.json", JSON.stringify(s, null, 2));
save("video_input.csv", unitsCSV(units));
for (const p of policies) {
  save("video_" + p + ".csv", playbackCSV(video[p].rows));
  save("gaps_" + p + ".json", JSON.stringify(video[p].gaps, null, 2));
}
var stats = Object.fromEntries(policies.map((p) => [p, video[p].summary]));
save(
  "video_summary.json",
  JSON.stringify(
    {
      deadlineMs,
      factor,
      generated: custom ? null : options,
      assumption: "Previous-frame dependency; use onTime count for the independent-frame alternative",
      stats
    },
    null,
    2
  )
);
console.table(stats);
