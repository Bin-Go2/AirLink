// src/engine/math.ts
var TAU = 2 * Math.PI;
var DEG = Math.PI / 180;
var clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
var lerp = (x, y, t) => x + (y - x) * t;
var db = (m) => m > 0 ? 10 * Math.log10(m) : -Infinity;
var linear = (d) => 10 ** (d / 10);
function quantile(data, p) {
  const a = data.slice().sort((x, y) => x - y), q = clamp(p) * (a.length - 1), i = Math.floor(q);
  return q === i ? a[i] : lerp(a[i], a[i + 1], q - i);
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
  const names2 = values.shift().map((k) => k.toLowerCase());
  if (names2.some((x) => !x) || new Set(names2).size !== names2.length) throw Error("CSV \u8868\u5934\u4E3A\u7A7A\u6216\u91CD\u590D\u3002");
  return values.map((r, i) => {
    if (r.length !== names2.length) throw Error("CSV \u7B2C " + (i + 2) + " \u884C\u5217\u6570\u4E0D\u6B63\u786E\u3002");
    return Object.fromEntries(names2.map((k, j) => [k, r[j]]));
  });
}
function csv(rows2) {
  const encode = (x) => {
    if (x == null || typeof x === "number" && Number.isNaN(x)) return "";
    if (typeof x === "number") return Number.isFinite(x) ? String(+x.toFixed(9)) : x < 0 ? "-Inf" : "Inf";
    const raw = String(x), safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return "\uFEFF" + rows2.map((row) => row.map(encode).join(",")).join("\r\n") + "\r\n";
}

// src/o4/records.ts
var kinds = ["freeze", "artifact", "video_down", "rc_lost"];
var parts = ["train", "cal", "test"];
var columns = {
  runs: "run_id,block_id,split,site_id,date,aircraft,air_fw,rc_fw,fly_version,region,profile_id,monitor,mode,fps,duration_ms,reviewed,s_error_db,d_error_db,n_error_db,sync_error_ms,enhanced_4g",
  sync: "run_id,video_ms,rf_ms",
  events: "run_id,start_video_ms,end_video_ms,event,review",
  rf: "run_id,start_ms,end_ms,freq_mhz,bw_mhz,signal_dbm,i_plus_n_dbm,noise_dbm,status"
};
var tick = 100;
var lookback = 2e3;
var lag = 100;
var horizon = 1e3;
var MAX_DURATION = 864e5;
function rows(text, table, allowEmpty = false) {
  const header = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/, 1)[0].replaceAll('"', "").split(",").map((x) => x.trim().toLowerCase());
  if (new Set(header).size !== header.length || columns[table].split(",").some((k) => !header.includes(k)))
    throw Error(table + ".csv \u8868\u5934\u4E0D\u5339\u914D\uFF0C\u9700\u8981 " + columns[table]);
  if (allowEmpty && !text.trim().includes("\n")) return [];
  return parseCsv(text);
}
function cleanKey(v, what) {
  if (!v || v.length > 96 || !/^[a-zA-Z0-9_\u3400-\u9fff][\w. /:+\-\u3400-\u9fff]*$/u.test(v))
    throw Error(what + " \u7F3A\u5931\u6216\u542B\u7279\u6B8A\u5B57\u7B26\u3002\u8BF7\u4F7F\u7528\u533F\u540D\u77ED\u6807\u8BC6\u3002");
  return v;
}
function checkNumber(v, label, lo, hi) {
  const x = Number(v);
  if (!v?.trim() || !Number.isFinite(x) || x < lo || x > hi)
    throw Error(label + " \u987B\u4E3A " + lo + "\u2013" + hi + " \u7684\u6570\u503C\u3002");
  return x;
}
function choice(v, vs, label) {
  if (!vs.includes(v)) throw Error(label + " \u4EC5\u63A5\u53D7 " + vs.join(" / "));
  return v;
}
function clockFit(stamps, uncertainty) {
  if (stamps.length < 3) throw Error("\u81F3\u5C11\u8BB0\u5F55\u4E09\u4E2A\u76F4\u89C6\u540C\u6B65\u6807\u8BB0\uFF0C\u8986\u76D6\u5F00\u5934\u3001\u4E2D\u95F4\u4E0E\u672B\u5C3E\u3002");
  const n = stamps.length;
  const x = stamps.reduce((s, t) => s + t.v, 0) / n, y = stamps.reduce((s, t) => s + t.r, 0) / n;
  for (let j = 1; j < n; j++)
    if (stamps[j].v <= stamps[j - 1].v || stamps[j].r <= stamps[j - 1].r)
      throw Error("\u540C\u6B65\u6807\u8BB0\u987B\u5728\u4E24\u4E2A\u65F6\u949F\u4E2D\u5747\u4E25\u683C\u9012\u589E\u3002");
  const slope = stamps.reduce((s, p) => s + (p.v - x) * (p.r - y), 0) / stamps.reduce((s, p) => s + (p.v - x) ** 2, 0);
  const offset = y - slope * x;
  const residual = stamps.reduce((m, t) => Math.max(m, Math.abs(t.v * slope + offset - t.r)), 0);
  if (!(Math.abs(slope - 1) <= 2e-3)) throw Error("\u540C\u6B65\u6F02\u79FB\u8D85\u8FC7 \xB12000 ppm\uFF0C\u8BF7\u68C0\u67E5\u5355\u4F4D\u3001\u6389\u5E27\u548C\u6807\u8BB0\u987A\u5E8F\u3002");
  if (!(residual + uncertainty <= 50 + 1e-9))
    throw Error("\u65F6\u949F\u62DF\u5408\u6700\u5927\u6B8B\u5DEE\u52A0\u8BA1\u65F6\u8BEF\u5DEE\u8D85\u8FC7 50 ms\uFF0C\u8BF7\u91CD\u65B0\u5BF9\u9F50\u3002");
  return {
    n,
    slope,
    offset,
    residual,
    uncertainty: uncertainty + residual,
    first: stamps[0].v * slope + offset,
    last: stamps[n - 1].v * slope + offset
  };
}
var toRf = (c, videoMs) => videoMs * c.slope + c.offset;
function mergeEvents(input2, joinMs) {
  const out = [];
  for (const z of [...input2].sort((a, b) => a.a - b.a)) {
    const last = out.at(-1);
    if (last && z.a <= last.b + joinMs) last.b = Math.max(last.b, z.b);
    else out.push({ ...z });
  }
  return out;
}
function flightList(files, prediction = false) {
  const flights = /* @__PURE__ */ new Map(), blocks = /* @__PURE__ */ new Map(), dates = /* @__PURE__ */ new Map();
  let profile = "", sum = 0;
  for (const row of rows(files.runs, "runs")) {
    const id = cleanKey(row.run_id, "run_id"), block = cleanKey(row.block_id, "block_id"), site = cleanKey(row.site_id, "site_id");
    if (flights.has(id)) throw Error(id + " \u91CD\u590D\u7684 run_id\u3002");
    const split = choice(row.split, parts, id + " split");
    const date = row.date;
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
      throw Error(id + " \u65E5\u671F\u987B\u4E3A\u6709\u6548\u7684 YYYY-MM-DD\u3002");
    if (blocks.has(block) && blocks.get(block) !== split || dates.has(date + "|" + site) && dates.get(date + "|" + site) !== block)
      throw Error("\u573A\u6B21\u5206\u7EC4\u6CC4\u6F0F\u3002\u76F8\u540C\u7AD9\u70B9\u540C\u4E00\u5929\u7528\u540C\u4E00\u4E2A block_id\uFF0C\u5404\u7EC4\u53EA\u80FD\u51FA\u73B0\u5728\u4E00\u4E2A\u96C6\u5408\u3002");
    blocks.set(block, split);
    dates.set(date + "|" + site, block);
    choice(row.enhanced_4g, ["on", "off", "unknown"], "\u589E\u5F3A\u56FE\u4F20\u72B6\u6001");
    const campaign = [
      "aircraft",
      "air_fw",
      "rc_fw",
      "fly_version",
      "region",
      "profile_id",
      "monitor",
      "mode",
      "fps",
      "enhanced_4g"
    ].map((k) => cleanKey(row[k], k)).join("|");
    if (profile && campaign !== profile)
      throw Error("\u8BF7\u628A\u4E0D\u540C\u673A\u578B\u3001\u56FA\u4EF6\u3001\u5730\u533A\u3001\u56FE\u4F20\u8BBE\u7F6E\u6216\u6D4B\u91CF\u53E3\u5F84\u5206\u5F00\u8BC4\u4F30\u3002\u51B2\u7A81\u573A\u6B21 " + id);
    profile = campaign;
    const f = {
      id,
      block,
      site,
      split,
      date,
      aircraft: choice(row.aircraft, ["Air3", "Air3S"], "aircraft"),
      profile,
      monitor: choice(row.monitor, ["bench", "observer", "background", "synthetic"], "monitor"),
      mode: choice(row.mode, ["fixed", "auto"], "mode"),
      fps: +choice(row.fps, ["30", "60"], "fps"),
      duration: checkNumber(row.duration_ms, id + " \u89C6\u9891\u65F6\u957F", 4e3, 144e5),
      reviewed: choice(row.reviewed, ["0", "1"], "reviewed") === "1",
      su: row.monitor === "background" ? 0 : checkNumber(row.s_error_db, "S \u8BEF\u5DEE\u4E0A\u754C", 0, 20),
      du: checkNumber(row.d_error_db, "I+N \u8BEF\u5DEE\u4E0A\u754C", 0, 20),
      nu: checkNumber(row.n_error_db, "N \u8BEF\u5DEE\u4E0A\u754C", 0, 20),
      tu: checkNumber(row.sync_error_ms, "\u6807\u8BB0\u8BA1\u65F6\u8BEF\u5DEE", 0, 50),
      sync: [],
      clock: void 0,
      events: { freeze: [], artifact: [], video_down: [], unknown: [], rc_lost: [] }
    };
    if (!prediction && !f.reviewed) throw Error(id + " \u5C1A\u672A\u590D\u6838\u5B8C\u6574\u5F55\u50CF\uFF0C\u65E0\u6CD5\u5C06\u65E0\u6807\u6CE8\u65F6\u6BB5\u5F53\u4F5C\u9634\u6027\u3002");
    if (f.monitor === "background" && row.s_error_db) throw Error(id + " \u4EC5\u80CC\u666F\u6A21\u5F0F\u8BF7\u5C06 s_error_db \u7559\u7A7A\u3002");
    if (f.monitor !== "synthetic" && (f.tu === 0 || f.monitor !== "background" && f.su === 0 || f.du === 0 || f.nu === 0))
      throw Error(id + " \u5B9E\u6D4B\u8BF7\u7ED9\u51FA\u6709\u4F9D\u636E\u7684\u975E\u96F6\u8BEF\u5DEE\u4E0A\u754C\u3002");
    sum += f.duration;
    if (sum > MAX_DURATION || flights.size >= 2e3)
      throw Error("\u5355\u6B21\u6279\u6B21\u9650 24 \u5C0F\u65F6\u6216 2000 \u4E2A\u573A\u6B21\uFF0C\u8BF7\u5206\u6279\u8BC4\u5206\u3002");
    flights.set(id, f);
  }
  const find = (id) => {
    const f = flights.get(id);
    if (!f) throw Error("\u672A\u767B\u8BB0\u573A\u6B21 " + id);
    return f;
  };
  for (const row of rows(files.sync, "sync")) {
    const f = find(row.run_id);
    f.sync.push({
      v: checkNumber(row.video_ms, "video_ms", 0, f.duration),
      r: checkNumber(row.rf_ms, "rf_ms", -MAX_DURATION, MAX_DURATION)
    });
  }
  for (const f of flights.values()) {
    try {
      f.clock = clockFit(f.sync, f.tu);
    } catch (e) {
      throw Error(f.id + " \xB7 " + e.message);
    }
    if (f.sync.at(-1).v - f.sync[0].v < 0.8 * f.duration)
      throw Error(f.id + " \u540C\u6B65\u6807\u8BB0\u987B\u8986\u76D6\u81F3\u5C11 80% \u7247\u957F\u3002");
  }
  if (!prediction)
    for (const row of rows(files.events, "events", true)) {
      const f = find(row.run_id);
      const s = checkNumber(row.start_video_ms, f.id + " \u4E8B\u4EF6\u8D77\u70B9", 0, f.duration), e = checkNumber(row.end_video_ms, f.id + " \u4E8B\u4EF6\u7EC8\u70B9", 0, f.duration);
      if (!(e > s)) throw Error(f.id + " \u4E8B\u4EF6\u65F6\u957F\u5E94\u5927\u4E8E\u96F6\u3002");
      const kind = choice(row.event, [...kinds, "unknown"], "event");
      const review = choice(row.review, ["confirmed", "uncertain"], "review");
      if (review === "confirmed" && kind === "freeze" && e - s < 250 - 1e-6)
        throw Error(f.id + " \u5DF2\u786E\u8BA4\u5361\u987F\u987B\u6301\u7EED\u81F3\u5C11 250 ms\u3002");
      f.events[review === "confirmed" ? kind : "unknown"].push({ a: toRf(f.clock, s), b: toRf(f.clock, e) });
    }
  for (const f of flights.values())
    for (const k of [...kinds, "unknown"]) {
      f.events[k] = mergeEvents(f.events[k], k === "unknown" ? 0 : 500);
    }
  return flights;
}
function nominalD(d, n, du, nu) {
  if (d >= n) return d;
  if (d + du < n - nu - 1e-8) throw Error("I+N \u4E0A\u754C\u4F4E\u4E8E N \u4E0B\u754C\uFF0C\u8BF7\u68C0\u67E5\u4EEA\u5668\u6216\u53C2\u8003\u9762\u3002");
  return du + nu > 0 ? d + (n - d) * du / (du + nu) : n;
}
var emptyFile = (name) => csv([columns[name].split(",")]);

// src/field/summary.ts
var width = (q) => q.reduce((s, x) => s + x.b - x.a, 0);
function videoSummary(annotations, ms) {
  if (!(ms > 0 && ms <= 144e5 && Number.isFinite(ms)) || annotations.some((x) => x.a < 0 || !(x.b > x.a && x.b <= ms + 0.01)))
    throw Error("\u8BF7\u5148\u8BBE\u5B9A\u5F55\u50CF\u65F6\u957F\u5E76\u590D\u6838\u8D77\u6B62\u65F6\u95F4\u3002");
  const excluded = mergeEvents(
    annotations.filter((x) => x.k === "unknown" || x.review === "uncertain"),
    0
  );
  const known = ms - width(excluded);
  if (known <= 1e-3) throw Error("\u672C\u573A\u6CA1\u6709\u53EF\u5224\u5B9A\u7684\u753B\u9762\u65F6\u957F\u3002");
  const visible = (x) => !excluded.some((v) => x.a >= v.a && x.a < v.b);
  const results = ["freeze", "artifact", "video_down", "rc_lost", "any_video"].map((k) => {
    const spans = annotations.filter(
      (x) => x.review === "confirmed" && (k === "any_video" ? x.k !== "unknown" && x.k !== "rc_lost" : x.k === k)
    );
    const events = mergeEvents(spans, 500);
    const inside = events.filter((x) => x.a > 0 && visible(x)).length;
    const affected = Math.max(0, width(mergeEvents([...excluded, ...spans], 0)) - width(excluded));
    return {
      kind: k,
      events: events.length,
      onsets: inside,
      affectedMs: affected,
      fraction: affected / known
    };
  });
  return { known, excludedMs: ms - known, results };
}

// src/o4/notice.ts
function validateNotice(v, ms) {
  if (v === void 0) return;
  if (!v || typeof v.reviewed !== "boolean" || !Array.isArray(v.times_ms) || v.times_ms.length > 1e4 || v.times_ms.some((t, i) => !Number.isFinite(t) || t < 0 || t >= ms || i > 0 && t <= v.times_ms[i - 1]))
    throw Error("\u5F31\u56FE\u4F20\u63D0\u793A\u7684\u8D77\u70B9\u987B\u4E3A\u7247\u957F\u5185\u4E25\u683C\u9012\u589E\u7684\u771F\u5B9E\u89C6\u9891\u6BEB\u79D2\u3002");
}
var endpoints = [...kinds, "any_video"];
function compareNotice(n, events, ms) {
  validateNotice(n, ms);
  if (!n?.reviewed) return null;
  const unknown = mergeEvents(
    events.filter((r) => r.review === "uncertain" || r.k === "unknown"),
    0
  );
  return endpoints.map((kind) => {
    const spans = mergeEvents(
      events.filter(
        (r) => r.review === "confirmed" && (kind === "any_video" ? kinds.slice(0, 3).some((k) => k === r.k) : kind === r.k)
      ),
      500
    );
    const known = spans.filter((z) => z.a > 0 && !unknown.some((x) => x.a <= z.a && x.b > z.a));
    const blocked = mergeEvents([...spans, ...unknown.map((r) => ({ a: r.a - 1e3, b: r.b }))], 0);
    const exposureMs = Math.max(
      0,
      ms - 1e3 - blocked.reduce((s, r) => s + Math.max(0, Math.min(r.b, ms - 1e3) - Math.max(r.a, 0)), 0)
    );
    let previous = -Infinity;
    const hits = /* @__PURE__ */ new Set();
    const rows2 = n.times_ms.map((t) => {
      let outcome;
      let dt = null;
      if (!t) outcome = "left_censored";
      else if (t < previous + 1e3) outcome = "cooldown";
      else {
        previous = t;
        if (t + 1e3 > ms) outcome = "end";
        else if (unknown.some((r) => r.b > t && r.a <= t + 1e3)) outcome = "masked";
        else if (spans.some((r) => r.a <= t && t < r.b)) outcome = "ongoing";
        else {
          const next = known.find((r) => r.a > t && r.a <= t + 1e3);
          if (next && !hits.has(next.a)) {
            dt = next.a - t;
            hits.add(next.a);
            outcome = "hit";
          } else outcome = "false";
        }
      }
      return { videoMs: t, outcome, leadMs: dt };
    });
    return { kind, events: known.length, exposureMs, rows: rows2 };
  });
}
function combineNotice(items) {
  if (!items.length) return [];
  return endpoints.map((kind, i) => {
    const runs = items.map((r) => r[i]);
    const exposureMs = runs.reduce((s, r) => s + r.exposureMs, 0);
    const events = runs.reduce((s, r) => s + r.events, 0);
    const points = runs.flatMap((r) => r.rows);
    const leads = points.flatMap((x) => x.leadMs === null ? [] : [x.leadMs]);
    const hit = leads.length, fp = points.filter((r) => r.outcome === "false").length;
    return {
      kind,
      runs: runs.length,
      exposureMs,
      events,
      hit,
      falseCount: fp,
      ignored: points.length - hit - fp,
      observedWarnings: points.length,
      recallAll: events ? hit / events : null,
      recallAt250: events ? leads.filter((x) => x >= 250).length / events : null,
      precision: hit + fp ? hit / (hit + fp) : null,
      medianLeadMs: hit ? quantile(leads, 0.5) : null,
      fph: exposureMs ? fp * 36e5 / exposureMs : null,
      zeroUpperFph: exposureMs && !fp ? -Math.log(0.05) * 36e5 / exposureMs : null
    };
  });
}

// src/o4/paired.ts
var keys = [...kinds, "any_video"];
var avg = (x) => x.reduce((a, b) => a + b, 0) / x.length;
var safeRate = (x, n) => n ? x / n : null;
function metadata(r, p) {
  const f = r.info;
  for (const k of [
    "run_id",
    "block_id",
    "split",
    "site_id",
    "date",
    "aircraft",
    "air_fw",
    "rc_fw",
    "fly_version",
    "region",
    "profile_id",
    "mode",
    "fps",
    "enhanced_4g"
  ]) {
    if (typeof f[k] !== "string") throw Error("\u573A\u6B21\u4FE1\u606F\u4E0D\u5B8C\u6574\u3002");
    cleanKey(f[k], k);
    if (k in p && f[k] !== p[k]) throw Error(f.run_id + " \u7684 " + k + " \u4E0E\u6392\u7A0B\u4E0D\u4E00\u81F4\u3002");
  }
  const ms = Number(f.duration_ms);
  if (!(ms >= 4e3 && ms <= 144e5) || Math.abs(ms - Number(p.actual_duration_ms)) > 1)
    throw Error(f.run_id + " \u5F55\u50CF\u65F6\u957F\u4E0E\u6392\u7A0B\u4E0D\u4E00\u81F4\uFF0C\u5355\u4F4D\u5E94\u4E3A ms\u3002");
  if (f.aircraft !== "Air3" && f.aircraft !== "Air3S" || !["30", "60"].includes(f.fps) || !["on", "off", "unknown"].includes(f.enhanced_4g) || !["fixed", "auto"].includes(f.mode))
    throw Error("\u673A\u578B\u6216\u56FE\u4F20\u914D\u7F6E\u9519\u8BEF\u3002");
  if (!/^\d{4}-\d\d-\d\d$/.test(f.date) || !Number.isFinite(Date.parse(f.date)) || new Date(f.date).toISOString().slice(0, 10) !== f.date)
    throw Error("\u91C7\u96C6\u65E5\u671F\u5E94\u4E3A YYYY-MM-DD\u3002");
  for (const a of r.events) {
    if (![a.a, a.b].every(Number.isFinite) || a.a < 0 || a.b <= a.a || a.b > ms + 0.01 || !["unknown", ...kinds].includes(a.k) || !["confirmed", "uncertain"].includes(a.review) || a.k === "freeze" && a.review === "confirmed" && a.b - a.a < 250 - 1e-6)
      throw Error(f.run_id + " \u6709\u65E0\u6548\u7684\u89C6\u9891\u6807\u6CE8\u3002");
  }
  return ["aircraft", "air_fw", "rc_fw", "fly_version", "region", "profile_id", "mode", "fps", "enhanced_4g"].map((k) => f[k]).join("|");
}
function observed(p) {
  if (p.mode === "auto") return "auto";
  if (!p.verified_by?.trim()) return "unknown";
  const c = +p.actual_center_mhz, w = +p.actual_width_mhz;
  if (p.actual_width_mhz && !(w > 0 && w <= 80)) throw Error("\u5E26\u5BBD\u65E0\u6548 " + p.run_id);
  let v = p.actual_ghz || "";
  if (v && !["2.4", "5.8", "unknown"].includes(v)) throw Error("\u5B9E\u9645\u9891\u6BB5\u5E94\u4E3A 2.4 \u6216 5.8\uFF0C\u672A\u77E5\u65F6\u7559\u7A7A\u3002");
  if (p.actual_center_mhz) {
    const lo = c - (w || 0) / 2, hi = c + (w || 0) / 2;
    const u = lo >= 2400 && hi <= 2483.5 ? "2.4" : lo >= 5725 && hi <= 5850 ? "5.8" : "";
    if (!u || v && v !== u) throw Error("\u5B9E\u6D4B\u9891\u7387\u6709\u51B2\u7A81 " + p.run_id);
    v = u;
  }
  return v || "unknown";
}
function studyPairs(items) {
  const groups = /* @__PURE__ */ new Map();
  for (const arm of items) {
    const k = arm.plan.block_id + "|" + arm.plan.paired_layout;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(arm);
  }
  const complete = [];
  for (const values of groups.values()) {
    if (values.length !== 2 || !values.every((r) => r.pairOK)) continue;
    const a = values.find((u) => u.actual === "2.4"), b = values.find((u) => u.actual === "5.8");
    if (a && b) complete.push({ block: a.plan.block_id, layout: a.plan.paired_layout, a, b });
  }
  return complete;
}
function compare(pairs, id) {
  const groups = /* @__PURE__ */ new Map();
  for (const p of pairs) {
    const a = p.a.result, b = p.b.result, l = a.results[id], h = b.results[id];
    const z = [(h.fraction - l.fraction) * 100, (h.onsets / b.known - l.onsets / a.known) * 6e4];
    if (!groups.has(p.block)) groups.set(p.block, []);
    groups.get(p.block).push(z);
  }
  const means = Array.from(groups.values(), (a) => [0, 1].map((i) => avg(a.map((x) => x[i]))));
  const differences = [0, 1].map((i) => {
    const value = means.map((x) => x[i]);
    let ci = null;
    if (value.length >= 8) {
      const source = new Random(7718);
      const samples = Array.from(
        { length: 2e3 },
        () => avg(value.map(() => value[Math.floor(source.next() * value.length)]))
      );
      if (samples.some((x) => Math.abs(x - samples[0]) > 1e-10))
        ci = [quantile(samples, 0.025), quantile(samples, 0.975)];
    }
    return { difference: value.length ? avg(value) : null, ci };
  });
  return {
    kind: keys[id],
    pairs: pairs.length,
    blocks: groups.size,
    affectedPp: differences[0],
    perMinute: differences[1]
  };
}
function aggregate(items, id) {
  let obs = 0, duration2 = 0, starts = 0, affected = 0;
  for (const x of items) {
    if (!x.result) continue;
    obs += x.result.known;
    duration2 += x.duration;
    const r = x.result.results[id];
    starts += r.onsets;
    affected += r.affectedMs;
  }
  return {
    kind: keys[id],
    ms: duration2,
    reviewableMs: obs,
    coverage: safeRate(obs, duration2),
    starts,
    affectedMs: affected,
    affectedFraction: safeRate(affected, obs),
    perMin: safeRate(starts * 6e4, obs),
    zeroUpperPerHour: obs && !starts ? -Math.log(0.05) * 36e5 / obs : null
  };
}
function study(text, files) {
  const plan = parseCsv(text);
  if (![
    "run_id",
    "block_id",
    "aircraft",
    "rc",
    "split",
    "mode",
    "paired_layout",
    "planned_ghz",
    "planned_seconds",
    "actual_ghz",
    "verified_by",
    "actual_duration_ms",
    "qc_status"
  ].every((k) => k in plan[0]))
    throw Error("\u8BF7\u9009\u7528\u91C7\u96C6\u5DE5\u5177\u5305\u7684 schedule.csv\u3002");
  const roster = /* @__PURE__ */ new Set(), lookup = /* @__PURE__ */ new Map(), identity = /* @__PURE__ */ new Set();
  const blocks = /* @__PURE__ */ new Map(), days = /* @__PURE__ */ new Map();
  let profile = "";
  const splits = new Set(plan.map((p) => p.split));
  if (splits.has("pilot") && splits.size > 1) throw Error("\u8BD5\u91C7\u4E0E\u6B63\u5F0F\u6570\u636E\u987B\u5206\u522B\u62A5\u544A\u3002");
  for (const t of files) {
    const r = JSON.parse(t);
    if (!r || r.format !== "AirLink-Review-1" || !r.info || !Array.isArray(r.events))
      throw Error("\u8BF7\u9009\u62E9\u91C7\u96C6\u5DE5\u5177\u4FDD\u5B58\u7684\u590D\u6838\u8FDB\u5EA6 JSON\u3002");
    const id = cleanKey(r.info.run_id, "run_id");
    if (lookup.has(id)) throw Error(id + " \u91CD\u590D\u63D0\u4EA4\uFF0C\u8BF7\u4EC5\u4FDD\u7559\u4EF2\u88C1\u540E\u7684\u7248\u672C\u3002");
    if (r.media_identity && /^\d+-[a-f0-9]{64}$/.test(r.media_identity)) {
      if (identity.has(r.media_identity)) throw Error("\u540C\u4E00\u5F55\u50CF\u6307\u7EB9\u91CD\u590D\u51FA\u73B0\u3002\u6BCF\u573A\u8BF7\u4F7F\u7528\u72EC\u7ACB\u539F\u7247\u3002");
      identity.add(r.media_identity);
    }
    lookup.set(id, r);
  }
  const arms = plan.map((p) => {
    const id = cleanKey(p.run_id, "run_id");
    if (roster.has(id)) throw Error(id + " \u6392\u7A0B\u573A\u6B21\u91CD\u590D\u3002");
    roster.add(id);
    if (p.rc !== "RC2" || !["pilot", "train", "cal", "test"].includes(p.split) || !(+p.planned_seconds > 0))
      throw Error("\u65E0\u6548\u7684\u6392\u7A0B\u3002");
    const r = lookup.get(id);
    const skip = (reason) => ({
      plan: p,
      issue: reason,
      actual: "unknown",
      result: null,
      duration: 0,
      pairOK: false,
      weakIdentity: false
    });
    if (!r) return skip("no_review_file");
    if (r.reviewed !== true) return skip("incomplete_review");
    if (!["ok", "partial", "reject", "skipped"].includes(p.qc_status))
      throw Error(id + " \u8BF7\u586B\u5199 qc_status \u4E3A ok / partial / reject / skipped\u3002");
    if (["reject", "skipped"].includes(p.qc_status)) return skip(p.qc_status);
    const cfg = metadata(r, p);
    if (profile && profile !== cfg) throw Error("\u8BF7\u5206\u5F00\u6C47\u603B\u4E0D\u540C\u673A\u578B\u3001\u56FA\u4EF6\u3001\u533A\u57DF\u6216\u65B9\u6848\u3002");
    profile = cfg;
    const day = p.site_id + "|" + p.date;
    if (days.has(day) && days.get(day) !== p.block_id || blocks.has(p.block_id) && blocks.get(p.block_id) !== day + "|" + p.split)
      throw Error("\u540C\u7AD9\u540C\u65E5\u53EA\u7528\u4E00\u4E2A\u573A\u6B21\u7EC4\uFF0C\u6BCF\u4E2A\u7EC4\u53EA\u5728\u4E00\u65E5\u4E00\u7AD9\u548C\u4E00\u4E2A\u5206\u533A\u3002");
    days.set(day, p.block_id);
    blocks.set(p.block_id, day + "|" + p.split);
    const duration2 = +r.info.duration_ms;
    const result = videoSummary(r.events, duration2);
    const actual = observed(p);
    const issue = actual === "auto" ? "auto" : actual === "unknown" ? "no_verified_band" : actual !== p.planned_ghz ? "unexpected_band" : p.qc_status !== "ok" || duration2 < 0.9 * +p.planned_seconds * 1e3 || result.known < 0.9 * duration2 ? "short_or_partial" : "";
    return {
      plan: p,
      issue,
      actual,
      result,
      duration: duration2,
      pairOK: !issue,
      prompt: compareNotice(r.weak_video, r.events, duration2),
      weakIdentity: !r.media_identity || !/^\d+-[a-f0-9]{64}$/.test(r.media_identity)
    };
  });
  for (const id of lookup.keys()) if (!roster.has(id)) throw Error("\u6392\u7A0B\u4E2D\u6CA1\u6709 " + id);
  const strata = Array.from(splits).map((split) => {
    const part = arms.filter((a) => a.plan.split === split);
    const pairs = studyPairs(part);
    const counts = ["2.4", "5.8", "auto", "unknown"].map((band) => {
      const items = part.filter((a) => a.actual === band && a.result);
      return {
        band,
        n: items.length,
        warnings: combineNotice(items.flatMap((x) => x.prompt ? [x.prompt] : [])),
        results: keys.map((_, id) => aggregate(items, id))
      };
    }).filter((z) => z.n);
    return {
      split,
      planned: part.length,
      reviewed: part.filter((a) => a.result).length,
      counts,
      matched: pairs.map((p) => [p.a.plan.run_id, p.b.plan.run_id]),
      comparisons: keys.map((_, id) => compare(pairs, id))
    };
  });
  const inPairs = new Set(strata.flatMap((s) => s.matched.flat()));
  const audit = arms.map((x) => ({
    id: x.plan.run_id,
    block: x.plan.block_id,
    split: x.plan.split,
    layout: x.plan.paired_layout,
    planned: x.plan.planned_ghz,
    actual: x.actual,
    issue: x.issue || (inPairs.has(x.plan.run_id) ? "paired" : "no_pair"),
    fingerprintMissing: x.weakIdentity,
    quality: x.plan.qc_status || "pending",
    result: x.result,
    warnings: x.prompt ?? null
  }));
  return {
    profile,
    scheduled: plan.length,
    usable: arms.filter((a) => a.result).length,
    withFingerprint: arms.filter((a) => a.result && !a.weakIdentity).length,
    purpose: "Descriptive video observation only. No RF attribution. Pair differences are 5.8 minus 2.4, with equal site-day weight.",
    strata,
    audit
  };
}
function studyCSV(r) {
  return csv([
    [
      "run_id",
      "block_id",
      "split",
      "paired_layout",
      "planned_GHz",
      "actual_GHz",
      "status",
      "qc",
      "reviewable_ms",
      "masked_ms",
      "kind",
      "starts",
      "affected_ms",
      "affected_fraction"
    ],
    ...r.audit.flatMap((x) => {
      const p = [
        x.id,
        x.block,
        x.split,
        x.layout,
        x.planned,
        x.actual,
        x.issue,
        x.quality,
        x.result?.known,
        x.result?.excludedMs
      ];
      if (!x.result) return [[...p, "", "", "", ""]];
      return x.result.results.map((y) => [...p, y.kind, y.onsets, y.affectedMs, y.fraction]);
    })
  ]);
}
function noticeCSV(r) {
  return csv([
    [
      "run_id",
      "split",
      "band",
      "target",
      "visible_onsets",
      "eligible_ms",
      "native_warning_ms",
      "outcome",
      "lead_ms"
    ],
    ...r.audit.flatMap(
      (a) => (a.warnings ?? []).flatMap((x) => {
        const base = [a.id, a.split, a.actual, x.kind, x.events, x.exposureMs];
        return x.rows.length ? x.rows.map((w) => [...base, w.videoMs, w.outcome, w.leadMs]) : [[...base, "", "no_warning", ""]];
      })
    )
  ]);
}

// tools/o4.ts
import { readdirSync, createReadStream, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";

// src/o4/features.ts
var names = [
  "band_5_8",
  "offset_50MHz",
  "log2_bw_20",
  "tune_changes",
  "s_mean_dBm",
  "s_min_dBm",
  "s_recent_delta_dB",
  "n_mean_dBm",
  "d_mean_dBm",
  "mean_ratio_dB",
  "d_peak_minus_mean_dB",
  "d_recent_delta_dB",
  "busy_fraction",
  "long_busy_s",
  "bad_fraction",
  "long_bad_s",
  "bad_recent_fraction",
  "information_gap_dB",
  "bad_at_best_fraction",
  "bad_at_worst_fraction"
];
var backgroundNames = [
  ...names.slice(0, 4),
  "unused_1",
  "unused_2",
  "unused_3",
  "n_mean_dBm",
  "d_mean_dBm",
  "d_over_n_dB",
  ...names.slice(10, 14),
  "above3_fraction",
  "above10_fraction",
  "busy_recent_fraction",
  "d_std_dB",
  "busy_at_best_fraction",
  "busy_at_worst_fraction"
];
var dimensions = { prior: 0, signal: 7, average: 10, burst: 20 };
var variants = Object.keys(dimensions);
var eps = 1e-6;
var recent = 200;
var featureThresholds = { bad: 5, busy: 6 };
var bad = featureThresholds.bad;
var busy = featureThresholds.busy;
function features(q, start, decision, flight) {
  const background = flight.monitor === "background";
  const last = q.at(-1), lo = last.b - lookback, at = last.b - recent;
  let s = 0, d = 0, n = 0, rs = 0, rd = 0, mi = 0, minS = Infinity, maxD = -Infinity;
  let medium = 0, strong = 0, highRecent = 0, dbsum = 0, dbsq = 0;
  let high = 0, low = 0, worst = 0, best = 0, lowRecent = 0, highStreak = 0, lowStreak = 0, maxHigh = 0, maxLow = 0, switches = 0;
  for (let i = start; i < q.length; i++) {
    const a = q[i], u = Math.max(a.a, lo), len = a.b - u;
    if (len <= 0) continue;
    const r = Math.max(0, a.b - Math.max(u, at));
    d += a.dm * len;
    n += a.nm * len;
    rd += a.dm * r;
    maxD = Math.max(maxD, a.d);
    if (i > start && (a.f !== q[i - 1].f || a.w !== q[i - 1].w)) switches++;
    if (a.d - a.n >= busy) {
      high += len;
      highRecent += r;
      highStreak += len;
      maxHigh = Math.max(maxHigh, highStreak);
    } else highStreak = 0;
    if (background) {
      dbsum += a.d * len;
      dbsq += a.d * a.d * len;
      if (a.d - a.n >= 3) medium += len;
      if (a.d - a.n >= 10) strong += len;
      if (a.raw - flight.du - (a.n + flight.nu) >= busy) best += len;
      if (a.raw + flight.du - (a.n - flight.nu) >= busy) worst += len;
      continue;
    }
    s += a.sm * len;
    rs += a.sm * r;
    minS = Math.min(minS, a.s);
    mi += Math.log1p(a.sm / a.dm) * len;
    if (a.s - a.d < bad) {
      low += len;
      lowStreak += len;
      lowRecent += r;
      maxLow = Math.max(maxLow, lowStreak);
    } else lowStreak = 0;
    if (a.s - flight.su - (a.raw + flight.du) < bad) worst += len;
    if (a.s + flight.su - Math.max(a.raw - flight.du, a.n - flight.nu) < bad) best += len;
  }
  const wide = background ? db(d / n) : db(s / d), ms = background ? 0 : db(s / lookback), md = db(d / lookback);
  const x = [
    last.f > 3e3 ? 1 : 0,
    (last.f - (last.f > 3e3 ? 5787.5 : 2437.5)) / 50,
    Math.log2(last.w / 20),
    switches,
    ms,
    background ? 0 : minS,
    background ? 0 : db(rs / recent) - ms,
    db(n / lookback),
    md,
    wide,
    maxD - md,
    db(rd / recent) - md,
    high / lookback,
    maxHigh / 1e3,
    ...background ? [
      medium / lookback,
      strong / lookback,
      highRecent / recent,
      Math.sqrt(Math.max(0, dbsq / lookback - (dbsum / lookback) ** 2))
    ] : [
      low / lookback,
      maxLow / 1e3,
      lowRecent / recent,
      db(Math.max(1e-280, Math.expm1(mi / lookback))) - wide
    ],
    best / lookback,
    worst / lookback
  ];
  if (!x.every(Number.isFinite)) throw Error("\u7279\u5F81\u6EA2\u51FA\uFF0C\u8BF7\u6838\u5BF9\u529F\u7387\u5355\u4F4D\u3002");
  return { decision, end: last.b, f: last.f, w: last.w, x };
}
var startDecision = (f) => Math.ceil((f.clock.first + lookback + lag - eps) / tick) * tick;
var endDecision = (f) => Math.floor((f.clock.last - horizon + eps) / tick) * tick;
var number = (s, v, lo = -240, hi = 20) => checkNumber(s, v, lo, hi);
function sampler(flight, prediction) {
  const out = [], a = {
    totalRows: 0,
    validRows: 0,
    clippedMs: 0,
    missingMs: 0,
    unresolvedMs: 0,
    validMs: 0,
    noiseLimitedMs: 0,
    largestStep: 0,
    maxGap: 0,
    cadences: [0, 0, 0],
    tunes: [],
    active24Ms: 0,
    active58Ms: 0,
    unusable: {}
  };
  const end = prediction ? Math.floor((flight.clock.last + eps) / tick) * tick : endDecision(flight);
  let readings = [], i0 = 0, prior, t = startDecision(flight);
  const tunes = /* @__PURE__ */ new Set();
  function emit(through) {
    for (; t <= end && t - lag < through - eps; t += tick) {
      const last = readings.at(-1);
      if (!last || last.b > t - lag + eps || t - lag - last.b > 20 + eps) continue;
      const first = last.b - lookback;
      while (i0 < readings.length && readings[i0].b <= first + eps) i0++;
      if (i0 >= readings.length || readings[i0].a > first + eps || first < flight.clock.first - eps) continue;
      out.push(features(readings, i0, t, flight));
      if (i0 > 1024) {
        readings = readings.slice(i0);
        i0 = 0;
      }
    }
  }
  function gap(x, reason) {
    a.missingMs += x;
    a.maxGap = Math.max(a.maxGap, x);
    a.unusable[reason] = (a.unusable[reason] ?? 0) + x;
    readings = [];
    i0 = 0;
  }
  function append(c) {
    const u = number(c[1], "start_ms", -MAX_DURATION, MAX_DURATION), v = number(c[2], "end_ms", -MAX_DURATION, MAX_DURATION);
    if (v <= u || prior !== void 0 && u < prior - eps) throw Error("\u540C\u4E00\u573A\u6B21\u7684 RF \u533A\u95F4\u987B\u9012\u589E\u4E14\u4E0D\u91CD\u53E0\u3002");
    if (u < flight.clock.first - 12e4 || v > flight.clock.last + 12e4)
      throw Error("RF \u8BB0\u5F55\u4E0E\u540C\u6B65\u6807\u8BB0\u76F8\u8DDD\u8D85\u8FC7\u4E24\u5206\u949F\uFF0C\u8BF7\u88C1\u526A\u6216\u68C0\u67E5\u65F6\u57FA\u3002");
    a.totalRows++;
    emit(u + 2 * eps);
    if (prior !== void 0 && u - prior > eps) gap(u - prior, "missing");
    const len = v - u;
    prior = v;
    const code = c[8];
    if (code !== "ok") {
      if (!["gap", "clipped", "own", "mixed", "missing_s", "unknown", "cal_error"].includes(code))
        throw Error("\u672A\u77E5\u7684\u5C04\u9891\u8D28\u91CF\u6807\u8BB0 " + code);
      if (code === "clipped") a.clippedMs += len;
      gap(len, code);
      emit(v);
      return;
    }
    if (len > 20 + eps || len < 0.1 - eps)
      throw Error("\u6709\u6548 RF \u8F93\u5165\u7684\u79EF\u5206\u65F6\u95F4\u5E94\u4E3A 0.1\u201320 ms\u3002\u8BF7\u52FF\u628A\u6162\u901F\u626B\u9891\u91CD\u590D\u586B\u5145\u3002");
    const f = number(c[3], "freq_mhz", 2400, 5850), w = number(c[4], "bw_mhz", 1, 80);
    if (!(f - w / 2 >= 2400 && f + w / 2 <= 2483.5 || f - w / 2 >= 5725 && f + w / 2 <= 5850))
      throw Error("\u5B8C\u6574\u63A5\u6536\u901A\u5E26\u5FC5\u987B\u4F4D\u4E8E 2.4 \u6216 5.8 GHz \u7814\u7A76\u8303\u56F4\u5185\u3002");
    const tune = f + "/" + w;
    tunes.add(tune);
    if (tunes.size > 1 && flight.mode === "fixed") throw Error("\u6807\u8BB0\u4E3A fixed \u7684\u8BB0\u5F55\u4E0D\u80FD\u5207\u6362\u9891\u7387\u6216\u5E26\u5BBD\u3002");
    if (tunes.size > 1024) throw Error("\u8C03\u8C10\u7EC4\u5408\u8FC7\u591A\uFF0C\u8BF7\u4F7F\u7528\u5B9E\u9645\u4E2D\u5FC3\u9891\u7387\u548C\u5E26\u5BBD\u3002");
    if (flight.monitor === "background" && c[5] !== "")
      throw Error("\u4EC5\u80CC\u666F\u6A21\u5F0F\u987B\u5C06 signal_dbm \u7559\u7A7A\uFF0C\u4E0D\u5F97\u4E0E\u5B8C\u6574 SINR \u6DF7\u7528\u3002");
    const s = flight.monitor === "background" ? Number.NaN : number(c[5], "signal_dbm"), raw = number(c[6], "i_plus_n_dbm"), n = number(c[7], "noise_dbm", -240, -25);
    if (raw + flight.du < n - flight.nu - 1e-8)
      throw Error("\u80CC\u666F\u529F\u7387\u4E0A\u754C\u4F4E\u4E8E\u566A\u58F0\u4E0B\u754C\uFF0C\u8BF7\u68C0\u67E5\u6821\u51C6\u6216\u6807\u8BB0 cal_error\u3002");
    if (raw - flight.du <= n + flight.nu) a.unresolvedMs += len;
    if (raw < n) a.noiseLimitedMs += len;
    a.largestStep = Math.max(a.largestStep, len);
    a.cadences[len <= 1 + eps ? 0 : len <= 5 + eps ? 1 : 2] += len;
    if (f < 3e3) a.active24Ms += len;
    else a.active58Ms += len;
    a.validRows++;
    a.validMs += len;
    emit(v);
    const d = nominalD(raw, n, flight.du, flight.nu);
    readings.push({
      a: u,
      b: v,
      f,
      w,
      s,
      raw,
      d,
      n,
      sm: linear(s),
      dm: linear(d),
      nm: linear(Math.min(d, n))
    });
  }
  return {
    append,
    finish() {
      emit(Infinity);
      a.tunes = [...tunes];
      return { flight, features: out, audit: a };
    }
  };
}
async function collect(files, chunks, progress, prediction = false, scoreThroughEnd = prediction) {
  const list = flightList(files, prediction), out = [], seen = /* @__PURE__ */ new Set();
  let current = "", tracker, idx = 0, pending = "";
  function row(line) {
    if (!line.trim()) return;
    idx++;
    const arr = line.replace(/^\uFEFF/, "").trim().split(",").map((s) => s.trim().replace(/^"([^"]*)"$/, "$1"));
    if (idx === 1) {
      if (arr.join(",").toLowerCase() !== columns.rf) throw Error("rf.csv \u8BF7\u6309\u6A21\u677F\u987A\u5E8F\u63D0\u4F9B\u5217 " + columns.rf);
      return;
    }
    if (arr.length !== 9) throw Error("rf.csv \u7B2C " + idx + " \u884C\u5E94\u4E3A 9 \u5217\uFF0C\u4E0D\u63A5\u53D7\u672A\u5206\u79BB\u7684 RSSI\u3002");
    if (current !== arr[0] || !tracker) {
      if (tracker) out.push(tracker.finish());
      current = arr[0];
      if (seen.has(current)) throw Error("rf.csv \u540C\u4E00 run_id \u7684\u8BB0\u5F55\u987B\u8FDE\u7EED\u3002");
      const f = list.get(current);
      if (!f) throw Error("rf.csv \u7B2C " + idx + " \u884C\u6709\u672A\u767B\u8BB0\u7684 run_id\u3002");
      seen.add(current);
      tracker = sampler(f, scoreThroughEnd);
    }
    try {
      tracker.append(arr);
    } catch (e) {
      throw Error("rf.csv \u7B2C " + idx + " \u884C \xB7 " + e.message);
    }
    if (idx % 5e4 === 0) progress?.(idx - 1);
  }
  for await (const chunk of chunks) {
    let l = 0, h = chunk.indexOf("\n");
    while (h >= 0) {
      row(pending + chunk.slice(l, h));
      pending = "";
      l = h + 1;
      h = chunk.indexOf("\n", l);
    }
    pending += chunk.slice(l);
    if (pending.length > 4096) throw Error("RF \u5355\u884C\u8D85\u8FC7 4096 \u5B57\u7B26\uFF0C\u8BF7\u786E\u8BA4 CSV \u6362\u884C\u548C\u7F16\u7801\u3002");
  }
  row(pending);
  if (tracker) out.push(tracker.finish());
  for (const id of list.keys())
    if (!seen.has(id)) throw Error(id + " \u65E0 RF \u8BB0\u5F55\u3002\u8BF7\u663E\u5F0F\u767B\u8BB0 gap\uFF0C\u4E0D\u80FD\u9759\u9ED8\u5220\u6389\u6545\u969C\u573A\u6B21\u3002");
  if (!out.length) throw Error("\u6CA1\u6709\u5C04\u9891\u6570\u636E\u3002");
  return out;
}

// src/o4/learn.ts
var LAMBDA = 5e-4;
var logistic = (x) => x < 0 ? Math.exp(x) / (1 + Math.exp(x)) : 1 / (1 + Math.exp(-x));
var bound = (z) => Math.min(8, Math.max(-8, z));
function estimate(p, x) {
  let z = p.coef[0];
  for (let j = 0; j < p.mean.length; j++) z += p.coef[j + 1] * bound((x[j] - p.mean[j]) / p.scale[j]);
  return logistic(z);
}
function solve(h, g) {
  const n = g.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(h[j][i]) > Math.abs(h[pivot][i])) pivot = j;
    if (pivot !== i) {
      const row = h[i];
      h[i] = h[pivot];
      h[pivot] = row;
      const v = g[i];
      g[i] = g[pivot];
      g[pivot] = v;
    }
    const d = h[i][i];
    if (!Number.isFinite(d) || Math.abs(d) < 1e-12) throw Error("\u8BAD\u7EC3\u77E9\u9635\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u7279\u5F81\u3002");
    for (let j = i; j < n; j++) h[i][j] /= d;
    g[i] /= d;
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const factor = h[k][i];
        for (let j = i; j < n; j++) h[k][j] -= h[i][j] * factor;
        g[k] -= g[i] * factor;
      }
  }
  return g;
}
function fitRisk(data, variant) {
  const n = data.length, p = dimensions[variant], q = p + 1;
  const ones = data.reduce((s, r) => s + r.y, 0);
  if (ones <= 0 || ones >= n) throw Error("\u98CE\u9669\u8BAD\u7EC3\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u9633\u6027\u548C\u4E00\u4E2A\u9634\u6027\u7A97\u53E3\u3002");
  const mean2 = Array(p).fill(0), scale = mean2.slice(), coef = [Math.log(ones / (n - ones)), ...mean2];
  if (!p) return { mean: mean2, scale, coef, variant, iterations: 0 };
  for (const { x } of data) for (let j = 0; j < p; j++) mean2[j] += x[j] / n;
  for (const { x } of data) for (let j = 0; j < p; j++) scale[j] += (x[j] - mean2[j]) ** 2 / n;
  for (let j = 0; j < p; j++) scale[j] = Math.sqrt(scale[j]) < 1e-6 ? 1 : Math.sqrt(scale[j]);
  const mat = new Float64Array(n * q);
  for (let i = 0, r = 0; i < n; i++) {
    mat[r++] = 1;
    for (let j = 0; j < p; j++) mat[r++] = bound((data[i].x[j] - mean2[j]) / scale[j]);
  }
  function objective(b, h, g) {
    let loss = 0;
    for (let i = 0, r = 0; i < n; i++, r += q) {
      let z = 0;
      for (let j = 0; j < q; j++) z += mat[r + j] * b[j];
      const label = data[i].y;
      loss += Math.log1p(Math.exp(-Math.abs(z))) + Math.max(z, 0) - label * z;
      if (h && g) {
        const pr = logistic(z), score2 = pr - label, w = pr * (1 - pr);
        for (let j = 0; j < q; j++) {
          const x = mat[r + j];
          g[j] += score2 * x;
          if (!x) continue;
          const v = w * x;
          for (let k = 0; k <= j; k++) h[j][k] += v * mat[r + k];
        }
      }
    }
    for (let j = 1; j < q; j++) {
      loss += 0.5 * n * LAMBDA * b[j] ** 2;
      if (h && g) {
        g[j] += n * LAMBDA * b[j];
        h[j][j] += n * LAMBDA;
      }
    }
    return loss / n;
  }
  let iterations = 0;
  for (; iterations < 45; iterations++) {
    const h = Array.from({ length: q }, () => new Float64Array(q)), g = new Float64Array(q);
    const prev = objective(coef, h, g);
    for (let j = 0; j < q; j++) for (let k = 0; k < j; k++) h[k][j] = h[j][k];
    const step = solve(h, g);
    let rate = 1, cur = Infinity, candidate = [];
    do {
      candidate = coef.map((v, j) => v - rate * step[j]);
      cur = objective(candidate);
      if (cur <= prev + 1e-13) break;
      rate *= 0.5;
    } while (rate > 1e-8);
    if (!Number.isFinite(cur) || cur > prev + 1e-12) throw Error("\u62DF\u5408\u672A\u80FD\u964D\u4F4E\u635F\u5931\uFF0C\u8BF7\u68C0\u67E5\u91C7\u6837\u8D28\u91CF\u3002");
    for (let j = 0; j < q; j++) coef[j] = candidate[j];
    if (Math.abs(cur - prev) < 1e-10) break;
  }
  if (iterations >= 45) throw Error("\u6A21\u578B\u672A\u6536\u655B\uFF0C\u8BF7\u68C0\u67E5\u8F93\u5165\u3002");
  return { mean: mean2, scale, coef, variant, iterations: iterations + 1 };
}
function score(samples) {
  const sorted = samples.slice().sort((a, b) => b.p - a.p);
  const bins = Array.from({ length: 10 }, (_, j) => ({ lo: j / 10, n: 0, p: 0, y: 0 }));
  let pos = 0, prev = 0, ap = 0, brier = 0, loss = 0;
  for (const [j, { p, y }] of sorted.entries()) {
    pos += y;
    if (j === sorted.length - 1 || sorted[j + 1].p !== p) {
      ap += (pos - prev) * (pos / (j + 1));
      prev = pos;
    }
    brier += (y - p) ** 2;
    loss -= Math.log(Math.max(1e-15, y ? p : 1 - p));
    const b = bins[Math.min(9, Math.floor(p * 10))];
    b.n++;
    b.p += p;
    b.y += y;
  }
  const n = samples.length;
  const reliability = bins.filter((b) => b.n).map((b) => ({ ...b, p: b.p / b.n, y: b.y / b.n }));
  return {
    n,
    pos,
    base: n ? pos / n : null,
    ap: pos && pos < n ? ap / pos : null,
    brier: n ? brier / n : null,
    logLoss: n ? loss / n : null,
    ece: n ? reliability.reduce((sum, b) => sum + b.n * Math.abs(b.p - b.y), 0) / n : null,
    reliability
  };
}

// src/o4/evaluate.ts
var defaults = { maxFph: 6 };
var checkOpts = (o) => {
  if (!(o.maxFph >= 0.1 && o.maxFph <= 120 && Number.isFinite(o.maxFph)))
    throw Error("\u8BEF\u62A5\u9884\u7B97\u4E3A\u6BCF\u5C0F\u65F6 0.1\u2013120 \u6B21\u3002");
};
function target(events, missing, t) {
  function next(records) {
    let a = 0, b = records.length;
    while (a < b) {
      const m = a + b >>> 1;
      if (records[m].b <= t) a = m + 1;
      else b = m;
    }
    return a;
  }
  const x = missing[next(missing)];
  if (x && x.a <= t + horizon) return { y: -1, idx: -1 };
  const i = next(events), z = events[i];
  if (z && z.a <= t) return { y: -1, idx: -1 };
  return z && z.a <= t + horizon ? { y: 1, idx: i } : { y: 0, idx: -1 };
}
function classify(s, k) {
  const f = s.flight;
  const e = [], excluded = [];
  let maskIndex = 0;
  for (const v of f.events[k]) {
    while (maskIndex < f.events.unknown.length && f.events.unknown[maskIndex].b <= v.a) maskIndex++;
    if (v.a <= f.clock.offset) excluded.push({ ...v, reason: "left_censored" });
    else if (f.events.unknown[maskIndex]?.a <= v.a) excluded.push({ ...v, reason: "masked_onset" });
    else e.push(v);
  }
  const missing = excluded.length ? mergeEvents([...excluded, ...f.events.unknown], 0) : f.events.unknown;
  let eligible = 0, all = 0;
  const opportunities = /* @__PURE__ */ new Set();
  const items = s.features.filter((x) => x.decision <= endDecision(f)).map((r) => {
    const z = target(e, missing, r.decision);
    if (z.y === 1) opportunities.add(z.idx);
    return { ...r, ...z };
  });
  for (let t = startDecision(f); t <= endDecision(f); t += tick) {
    all++;
    if (target(e, missing, t).y !== -1) eligible++;
  }
  const only = s.audit.tunes.length === 1 ? Number(s.audit.tunes[0].split("/")[0]) : NaN;
  const fixedBand = f.mode === "fixed" && Number.isFinite(only) ? only > 3e3 ? 5.8 : 2.4 : null;
  return {
    id: f.id,
    fixedBand,
    syncBound: f.clock.uncertainty,
    group: f.block,
    items,
    events: e,
    excluded,
    opportunities,
    eligible,
    all
  };
}
function coverage(rs) {
  let n = 0, pos = 0, all = 0, eligible = 0, events = 0, visible = 0;
  const groups = /* @__PURE__ */ new Set(), positive = /* @__PURE__ */ new Set();
  for (const r of rs) {
    all += r.all;
    eligible += r.eligible;
    events += r.events.length;
    visible += r.opportunities.size;
    for (const i of r.items)
      if (i.y !== -1) {
        n++;
        pos += i.y;
        groups.add(r.group);
        if (i.y) positive.add(r.group);
      }
  }
  return {
    runs: rs.length,
    groups: groups.size,
    eventGroups: positive.size,
    all,
    eligible,
    events,
    visible,
    n,
    pos,
    hours: n * tick / 36e5,
    coverage: eligible ? n / eligible : null
  };
}
function probability(rs, model) {
  return rs.map((r) => ({ ...r, p: r.items.map((d) => estimate(model, d.x)) }));
}
var cuts = [
  0,
  1e-3,
  2e-3,
  5e-3,
  0.01,
  0.02,
  0.03,
  0.04,
  0.05,
  0.075,
  0.1,
  0.125,
  0.15,
  0.175,
  0.2,
  0.225,
  0.25,
  0.275,
  0.3,
  0.35,
  0.4,
  0.45,
  0.5,
  0.55,
  0.6,
  0.65,
  0.7,
  0.75,
  0.8,
  0.85,
  0.9,
  0.925,
  0.95,
  0.975,
  0.99,
  0.995,
  0.999
];
var cooldown = 1e3;
var earlyLead = 250;
function alarmIndices(x, p, threshold) {
  const selected = /* @__PURE__ */ new Set();
  if (threshold === null) return selected;
  let last = -Infinity;
  for (let j = 0; j < x.length; j++)
    if (x[j].decision >= last + cooldown && p[j] >= threshold) {
      selected.add(j);
      last = x[j].decision;
    }
  return selected;
}
function alarms(rs, thr, known) {
  let falseCount = 0, useful = 0, ignored = 0, n = 0, edgeHits = 0;
  const leads = [], blocks = [];
  for (const r of rs) {
    const matched = /* @__PURE__ */ new Set();
    const block = {
      group: r.group,
      visible: r.opportunities.size,
      all: r.events.length,
      hit: 0,
      useful: 0,
      falseCount: 0,
      time: 0
    };
    const selected = alarmIndices(r.items, r.p, thr);
    for (let j = 0; j < r.items.length; j++) {
      const i = r.items[j];
      if (i.y !== -1) block.time += tick / 36e5;
      if (!selected.has(j)) continue;
      if (i.y === -1) {
        ignored++;
        continue;
      }
      n++;
      if (i.y === 1 && !matched.has(i.idx)) {
        matched.add(i.idx);
        const dt = r.events[i.idx].a - i.decision;
        if (Math.min(dt, horizon - dt) <= r.syncBound) edgeHits++;
        if (dt - r.syncBound >= earlyLead && dt + r.syncBound <= horizon) {
          useful++;
          block.useful++;
        }
        leads.push(dt);
        block.hit++;
      } else {
        falseCount++;
        block.falseCount++;
      }
    }
    blocks.push(block);
  }
  const hit = leads.length;
  return {
    blocks,
    summary: {
      threshold: thr,
      hit,
      edgeHits,
      useful,
      usefulRecall: known.events ? useful / known.events : null,
      falseCount,
      ignored,
      alerts: n,
      zeroFalseUpper95: !falseCount && known.hours ? -Math.log(0.05) / known.hours : null,
      recall: known.visible ? hit / known.visible : null,
      overallRecall: known.events ? hit / known.events : null,
      precision: n ? hit / n : null,
      fph: known.hours ? falseCount / known.hours : null,
      medianLeadMs: hit ? quantile(leads, 0.5) : null,
      p10LeadMs: hit ? quantile(leads, 0.1) : null
    }
  };
}
function canFit(z) {
  return z.groups >= 2 && z.eventGroups >= 2 && z.visible >= 5 && z.pos < z.n;
}
function choose(rs, z, o) {
  if (!canFit(z) || z.hours * o.maxFph < 1) return null;
  let best = null;
  for (const t of cuts) {
    const w = alarms(rs, t, z).summary;
    if (!w.hit || w.fph === null || w.fph > o.maxFph + 1e-10) continue;
    if (!best || w.hit > best.hit || w.hit === best.hit && (w.falseCount < best.falseCount || w.falseCount === best.falseCount && t > best.threshold))
      best = w;
  }
  return best;
}
function pairedIntervals(rs, baseline, alarm) {
  const groups = /* @__PURE__ */ new Map();
  for (const [n, r] of rs.entries()) {
    let b = groups.get(r.group);
    if (!b) {
      b = { group: r.group, hit: 0, useful: 0, falseCount: 0, time: 0, visible: 0, all: 0, n: 0, brier: 0 };
      groups.set(r.group, b);
    }
    const out = alarm?.[n];
    if (out) {
      b.hit += out.hit;
      b.useful += out.useful;
      b.falseCount += out.falseCount;
      b.time += out.time;
      b.visible += out.visible;
      b.all += out.all;
    }
    for (const [j, x] of r.items.entries())
      if (x.y !== -1) {
        b.n++;
        b.brier += (r.p[j] - x.y) ** 2 - (baseline[n].p[j] - x.y) ** 2;
      }
  }
  const arr = [...groups.values()].filter((b) => b.n);
  if (arr.length < 8) return null;
  const rng = new Random(711233), delta = [], recall = [], rates = [];
  for (let i = 0; i < 1e3; i++) {
    let n = 0, d = 0, h = 0, vis = 0, fp = 0, time = 0;
    for (let j = 0; j < arr.length; j++) {
      const x = arr[Math.floor(rng.next() * arr.length)];
      n += x.n;
      d += x.brier;
      h += x.hit;
      vis += x.visible;
      fp += x.falseCount;
      time += x.time;
    }
    delta.push(d / n);
    if (vis) recall.push(h / vis);
    if (time) rates.push(fp / time);
  }
  const interval = (z) => z.length >= 950 && z.some((x) => Math.abs(x - z[0]) > 1e-12) ? [quantile(z, 0.025), quantile(z, 0.975)] : null;
  const all = [...groups.values()].filter((b) => b.n || b.all);
  const overall = [], early = [];
  if (alarm) {
    const select = new Random(413071);
    for (let draw = 0; draw < 1e3; draw++) {
      let starts = 0, hit = 0, useful = 0;
      for (let j = 0; j < all.length; j++) {
        const x = all[Math.floor(select.next() * all.length)];
        starts += x.all;
        hit += x.hit;
        useful += x.useful;
      }
      if (starts > 0) {
        overall.push(hit / starts);
        early.push(useful / starts);
      }
    }
  }
  return {
    blocks: arr.length,
    allBlocks: alarm ? all.length : null,
    deltaBrier: interval(delta),
    recall: interval(recall),
    overallRecall: interval(overall),
    usefulRecall: interval(early),
    fph: interval(rates)
  };
}
function comparison(active, reference, summary, baseline) {
  const paired = pairedIntervals(active, reference);
  return {
    deltaBrier: summary.brier === null || baseline.brier === null ? null : summary.brier - baseline.brier,
    deltaAP: summary.ap === null || baseline.ap === null ? null : summary.ap - baseline.ap,
    interval: paired?.deltaBrier ?? null
  };
}
function bandDetails(active, signal, average, threshold) {
  return [2.4, 5.8].map((band) => {
    const subset = (r) => r.filter((q) => q.fixedBand === band);
    const sub = subset(active), sizes = coverage(sub);
    const performance = (rs) => score(rs.flatMap((r) => r.items.flatMap((x, j) => x.y === -1 ? [] : [{ p: r.p[j], y: x.y }])));
    const summary = performance(sub);
    const mean2 = subset(average), signalOnly = subset(signal);
    const base = performance(mean2);
    const trial = threshold !== null && sub.length ? alarms(sub, threshold, sizes) : null;
    const intervals = pairedIntervals(sub, mean2, trial?.blocks);
    return {
      band,
      sizes,
      summary,
      alarms: trial?.summary ?? null,
      intervals,
      meanVsSignal: comparison(mean2, signalOnly, base, performance(signalOnly)),
      burstVsMean: {
        deltaBrier: summary.brier === null || base.brier === null ? null : summary.brier - base.brier,
        deltaAP: summary.ap === null || base.ap === null ? null : summary.ap - base.ap,
        interval: intervals?.deltaBrier ?? null
      }
    };
  });
}
function evaluation(partition, o, locked) {
  const sizes = {
    train: locked?.sizes.train ?? coverage(partition.train),
    cal: locked?.sizes.cal ?? coverage(partition.cal),
    test: coverage(partition.test)
  };
  const reasons = [];
  if (!canFit(sizes.train)) reasons.push("\u8BAD\u7EC3\u96C6\u9700\u8981\u9634\u6027\u7A97\u53E3\u3001\u81F3\u5C11\u4E24\u4E2A\u6709\u4E8B\u4EF6\u7684\u72EC\u7ACB\u7EC4\u548C\u4E94\u6B21\u53EF\u8BC4\u5206\u8D77\u70B9\u3002");
  if (!canFit(sizes.cal) || sizes.cal.hours * o.maxFph < 1)
    reasons.push("\u9009\u9608\u503C\u96C6\u9700\u8981\u9634\u6027\u3001\u81F3\u5C11\u4E24\u4E2A\u6709\u4E8B\u4EF6\u7684\u7EC4\u3001\u4E94\u6B21\u53EF\u8BC4\u5206\u8D77\u70B9\u548C\u81F3\u5C11\u4E00\u4E2A\u8BEF\u62A5\u9884\u7B97\u5355\u4F4D\u7684\u89C2\u5BDF\u65F6\u957F\u3002");
  if (!sizes.test.n || !sizes.test.visible || sizes.test.pos === sizes.test.n)
    reasons.push("\u6D4B\u8BD5\u96C6\u7F3A\u5C11\u53EF\u8BC4\u4F30\u7684\u9633\u6027\u6216\u9634\u6027\uFF0C\u65E0\u6CD5\u540C\u65F6\u9A8C\u8BC1\u68C0\u51FA\u548C\u8BEF\u62A5\u3002");
  if (sizes.test.groups < 8 || sizes.test.visible < 30)
    reasons.push("\u6D4B\u8BD5\u96C6\u4E0D\u8DB3 8 \u4E2A\u6709\u6548\u72EC\u7ACB\u7EC4\u6216 30 \u6B21\u53EF\u8BC4\u5206\u8D77\u70B9\uFF0C\u7ED3\u679C\u4EC5\u4F5C\u63A2\u7D22\u3002");
  if (sizes.test.coverage !== null && sizes.test.coverage < 0.9)
    reasons.push("\u53EF\u8BC4\u5206 RF \u8986\u76D6\u4E0D\u8DB3 90%\uFF0C\u53EF\u80FD\u5B58\u5728\u5E78\u5B58\u8005\u504F\u5DEE\u3002");
  if (!canFit(sizes.train)) return { sizes, reasons, models: [], saved: null, byBand: [], meanVsSignal: null };
  const training = partition.train.flatMap((r) => r.items.filter((i) => i.y !== -1));
  const models = locked ? locked.models.map((m) => m.model) : variants.map((variant) => fitRisk(training, variant));
  const avg2 = probability(partition.test, models[variants.indexOf("average")]);
  const signal = probability(partition.test, models[variants.indexOf("signal")]);
  const burst = probability(partition.test, models[variants.indexOf("burst")]);
  const results = models.map((model) => {
    const variant = model.variant;
    const cal = probability(partition.cal, model);
    const threshold = locked ? locked.models[variants.indexOf(variant)].calibrationAlarms : choose(cal, sizes.cal, o);
    const test = variant === "average" ? avg2 : variant === "signal" ? signal : variant === "burst" ? burst : probability(partition.test, model);
    const predictions2 = test.flatMap(
      (r) => r.items.flatMap((i, j) => i.y === -1 ? [] : [{ y: i.y, p: r.p[j], high: i.f > 3e3 }])
    );
    const trial = threshold ? alarms(test, threshold.threshold, sizes.test) : null;
    const summary = score(predictions2);
    const split = [false, true].map((high) => score(predictions2.filter((v) => v.high === high)));
    const intervals = variant === "burst" ? pairedIntervals(test, avg2, trial?.blocks) : null;
    return {
      variant,
      model,
      calibrationAlarms: threshold,
      alarms: trial?.summary ?? null,
      summary,
      split,
      intervals
    };
  });
  const full = results.at(-1);
  if (!full.calibrationAlarms && canFit(sizes.cal) && sizes.cal.hours * o.maxFph >= 1)
    reasons.push("\u6CA1\u6709\u80FD\u5728\u9009\u9608\u503C\u96C6\u6EE1\u8DB3\u8BEF\u62A5\u9884\u7B97\u4E14\u547D\u4E2D\u4E8B\u4EF6\u7684\u9884\u8B66\u9608\u503C\u3002");
  if (full.alarms?.fph != null && full.alarms.fph > o.maxFph)
    reasons.push("\u6D4B\u8BD5\u96C6\u5B9E\u9645\u8BEF\u62A5\u7387\u8D85\u8FC7\u9884\u8BBE\u9884\u7B97\u3002\u672A\u6839\u636E\u6D4B\u8BD5\u96C6\u91CD\u65B0\u8C03\u53C2\u3002");
  if (full.alarms?.edgeHits)
    reasons.push("\u6709 " + full.alarms.edgeHits + " \u6B21\u547D\u4E2D\u8DDD\u79BB\u9884\u6D4B\u8FB9\u754C\u4E0D\u8D85\u8FC7\u5BF9\u65F6\u8BEF\u5DEE\uFF0C\u9700\u590D\u6838\u65F6\u95F4\u6233\u3002");
  if (full.alarms && full.alarms.hit === 0) reasons.push("\u51BB\u7ED3\u9608\u503C\u5728\u6D4B\u8BD5\u96C6\u6CA1\u6709\u547D\u4E2D\uFF0C\u4E0D\u652F\u6301\u6709\u6548\u9884\u8B66\u3002");
  const byBand = bandDetails(burst, signal, avg2, full.calibrationAlarms?.threshold ?? null);
  const meanVsSignal = comparison(
    avg2,
    signal,
    results[variants.indexOf("average")].summary,
    results[variants.indexOf("signal")].summary
  );
  for (const item of byBand) {
    if (item.sizes.runs && (item.sizes.visible < 30 || item.sizes.groups < 8))
      reasons.push(item.band + " GHz \u56FA\u5B9A\u9891\u6BB5\u5355\u72EC\u5206\u6790\u4E0D\u8DB3 8 \u4E2A\u6709\u6548\u7EC4\u6216 30 \u4E2A\u53EF\u8BC4\u5206\u8D77\u70B9\u3002");
    if (item.alarms?.fph != null && item.alarms.fph > o.maxFph)
      reasons.push(item.band + " GHz \u56FA\u5B9A\u9891\u6BB5\u6D4B\u8BD5\u7684\u6BCF\u5C0F\u65F6\u8BEF\u62A5\u6570\u9AD8\u4E8E\u9884\u7B97\u3002");
  }
  return {
    sizes,
    reasons,
    models: results,
    byBand,
    meanVsSignal,
    saved: { model: full.model, threshold: full.calibrationAlarms?.threshold ?? null }
  };
}
function evaluate(ds, opts = defaults, locked) {
  if (locked) {
    confirmHoldout(ds, locked);
    if (opts.maxFph !== locked.model.maxFph) throw Error("\u51BB\u7ED3\u540E\u4E0D\u53EF\u6539\u52A8\u8BEF\u62A5\u9884\u7B97\u3002");
  }
  checkOpts(opts);
  if (!ds.length) throw Error("\u7F3A\u5C11\u573A\u6B21\u3002");
  const { profile, monitor, aircraft } = ds[0].flight;
  const targets = {};
  const train = ds.filter((s) => s.flight.split === "train");
  const trainedBands = locked?.model.trainedBands ?? Array.from(new Set(train.flatMap((s) => s.features.map((r) => r.f > 3e3 ? 5.8 : 2.4)))).sort();
  const trainTunes = locked?.model.trainTunes ?? Array.from(new Set(train.flatMap((s) => s.features.map((r) => r.f + "/" + r.w)))).sort();
  const test = ds.filter((s) => s.flight.split === "test");
  const warnings = [];
  if (ds[0].flight.mode === "auto")
    warnings.push("\u81EA\u52A8\u8C03\u8C10\u53EA\u6309\u6700\u540E\u53EF\u89C1\u9891\u70B9\u5212\u5206\u7A97\u53E3\u6307\u6807\u3002\u53D1\u751F\u524D\u540E\u53EF\u80FD\u5207\u9891\uFF0C\u4E0D\u8BA1\u7B97\u9010\u9891\u6BB5\u4E8B\u4EF6\u5F52\u56E0\u3002");
  if (test.some((s) => !s.audit.tunes.length))
    warnings.push("\u6709\u6D4B\u8BD5\u8BB0\u5F55\u65E0\u6709\u6548\u8C03\u8C10\u8BFB\u6570\uFF0C\u4E8B\u4EF6\u53EA\u8FDB\u5165\u5408\u8BA1\uFF0C\u65E0\u6CD5\u5206\u914D\u81F3\u5355\u4E00\u9891\u6BB5\u3002");
  if (profile.split("|")[9] !== "off")
    warnings.push("\u589E\u5F3A\u56FE\u4F20\u5F00\u542F\u6216\u72B6\u6001\u672A\u77E5\u3002\u6B64\u6279\u7ED3\u679C\u4E0D\u80FD\u4F5C\u4E3A\u7EAF O4 \u7684\u6027\u80FD\u4F30\u8BA1\u3002");
  if (monitor === "synthetic")
    warnings.push("\u5408\u6210\u6D41\u7A0B\u6F14\u793A\u3002\u6240\u6709\u4E8B\u4EF6\u53CA\u63A5\u6536\u529F\u7387\u7531\u7A0B\u5E8F\u751F\u6210\uFF0C\u7981\u6B62\u5F15\u7528\u4E3A DJI \u6027\u80FD\u3002");
  if (monitor === "background")
    warnings.push(
      "\u4EC5\u4F7F\u7528\u72EC\u7ACB\u7684 I+N\u3001N \u548C\u8C03\u8C10\u8BB0\u5F55\uFF0C\u672A\u4F7F\u7528 S\uFF0C\u4E0D\u8F93\u51FA SINR\u3002\u4FE1\u53F7\u57FA\u7EBF\u53EA\u4FDD\u7559\u8C03\u8C10\u7279\u5F81\u3002\u7ED3\u679C\u65E0\u6CD5\u533A\u5206\u4FE1\u53F7\u8870\u51CF\u4E0E\u80CC\u666F\u53D8\u5316\u7684\u56E0\u679C\u4F5C\u7528\u3002"
    );
  if (monitor === "observer") warnings.push("\u65C1\u8DEF\u89C2\u6D4B\u6A21\u578B\u3002\u63A2\u5934\u4E0E RC 2 \u7684\u7A7A\u95F4\u3001\u65B9\u5411\u56FE\u548C\u566A\u58F0\u5747\u53EF\u80FD\u4E0D\u540C\u3002");
  if (!test.length) warnings.push("\u672A\u63D0\u4F9B\u72EC\u7ACB\u6D4B\u8BD5\u96C6\uFF0C\u672A\u68C0\u9A8C\u6CDB\u5316\u3002");
  if (locked) warnings.push("\u5DF2\u9501\u5B9A\u8BAD\u7EC3\u548C\u9009\u9608\u503C\u7ED3\u679C\u3002\u672C\u6B21\u53EA\u8BFB\u72EC\u7ACB\u6D4B\u8BD5\u96C6\u5E76\u6838\u5BF9\u76F2\u8BC4\u5206\u3002");
  if (test.some((s) => s.features.some((r) => !trainedBands.includes(r.f > 3e3 ? 5.8 : 2.4))))
    warnings.push("\u6D4B\u8BD5\u51FA\u73B0\u672A\u7ECF\u8BAD\u7EC3\u7684\u9891\u6BB5\uFF0C\u5C5E\u4E8E\u5916\u63A8\u3002");
  if (test.some((s) => s.features.some((r) => !trainTunes.includes(r.f + "/" + r.w))))
    warnings.push("\u6709\u6D4B\u8BD5\u8C03\u8C10\u7EC4\u5408\u672A\u5728\u8BAD\u7EC3\u51FA\u73B0\uFF0C\u8BF7\u5355\u72EC\u68C0\u67E5\u3002");
  if (test.some(
    (s) => locked ? locked.runs.some((t) => t.site === s.flight.site) : ds.some((t) => t.flight.split !== "test" && t.flight.site === s.flight.site)
  ))
    warnings.push("\u5F00\u53D1\u96C6\u4E0E\u6D4B\u8BD5\u96C6\u5171\u4EAB\u7AD9\u70B9\uFF0C\u7ED3\u679C\u4E0D\u80FD\u89C6\u4E3A\u8DE8\u5730\u70B9\u9A8C\u8BC1\u3002");
  if (ds.some((d) => d.audit.largestStep > 5.001)) warnings.push("\u90E8\u5206\u79EF\u5206\u7A97\u957F\u4E8E 5 ms\uFF0C\u77ED\u7A81\u53D1\u53EF\u80FD\u88AB\u62B9\u5E73\u3002");
  const results = kinds.map((kind) => {
    const split = Object.fromEntries(
      parts.map((k) => [k, ds.filter((s) => s.flight.split === k).map((s) => classify(s, kind))])
    );
    const r = evaluation(
      split,
      opts,
      locked?.results.find((t) => t.kind === kind)
    );
    if (kind === "rc_lost")
      r.reasons.push("\u9065\u63A7\u5931\u8054\u5355\u72EC\u6807\u6CE8\u3002\u5730\u9762\u4E0B\u884C\u89C2\u6D4B\u53EA\u80FD\u68C0\u9A8C\u7EDF\u8BA1\u5173\u8054\uFF0C\u4E0D\u5305\u542B\u673A\u8F7D\u63A5\u6536\u7AEF\u7684\u63A7\u5236\u4E0A\u884C SINR\u3002");
    if (r.saved) targets[kind] = r.saved;
    return {
      kind,
      sizes: r.sizes,
      reasons: r.reasons,
      models: r.models,
      byBand: r.byBand,
      meanVsSignal: r.meanVsSignal
    };
  });
  const model = locked?.model ?? {
    format: "AirLink-Risk-1",
    profile,
    trainedBands,
    trainTunes,
    features: (monitor === "background" ? backgroundNames : names).slice(),
    maxFph: opts.maxFph,
    targets
  };
  return {
    version: 1,
    locked: !!locked,
    monitor,
    aircraft,
    substrate: { tick, lag, lookback, horizon, cooldown, earlyLead },
    maxFph: opts.maxFph,
    warnings,
    results,
    runs: ds.map((s) => ({
      id: s.flight.id,
      site: s.flight.site,
      date: s.flight.date,
      block: s.flight.block,
      split: s.flight.split,
      clock: s.flight.clock,
      reviewed: s.flight.reviewed,
      exposureMs: s.flight.duration,
      features: s.features.length,
      audit: s.audit,
      events: {
        freeze: s.flight.events.freeze.length,
        artifact: s.flight.events.artifact.length,
        video_down: s.flight.events.video_down.length,
        rc_lost: s.flight.events.rc_lost.length,
        masked: s.flight.events.unknown.length
      }
    })),
    model
  };
}
function validModel(y, v) {
  const n = dimensions[v];
  if (!y || y.variant !== v || ![y.mean, y.scale, y.coef].every(Array.isArray) || y.mean.length !== n || y.scale.length !== n || y.coef.length !== n + 1 || y.scale.some((x) => x <= 0) || ![...y.mean, ...y.scale, ...y.coef].every(Number.isFinite))
    throw Error("\u98CE\u9669\u6A21\u578B\u7CFB\u6570\u6216\u5C3A\u5EA6\u65E0\u6548\u3002");
}
function confirmHoldout(ds, locked) {
  if (!locked || !Array.isArray(locked.runs) || !Array.isArray(locked.results) || locked.results.length !== kinds.length || !locked.runs.length || locked.runs.some((r) => !r.date || !["train", "cal"].includes(r.split)))
    throw Error("\u987B\u4F7F\u7528\u4EC5\u542B\u8BAD\u7EC3\u53CA\u9009\u9608\u503C\u573A\u6B21\u7684\u539F\u59CB\u5F00\u53D1\u62A5\u544A\u3002");
  checkPackage(locked.model);
  checkOpts(locked.model);
  for (const kind of kinds) {
    const t = locked.results.find((t2) => t2.kind === kind);
    const full = locked.model.targets[kind];
    if (!t || t.sizes?.test?.runs !== 0 || t.models.length !== (full ? variants.length : 0) || !!full !== canFit(t.sizes.train))
      throw Error("\u672A\u627E\u5230\u5B8C\u6574\u7684\u5F00\u53D1\u96C6\u6A21\u578B " + kind);
    for (const [i, m] of t.models.entries()) {
      if (m.variant !== variants[i]) throw Error("\u5F00\u53D1\u6A21\u578B\u987A\u5E8F\u4E0D\u4E00\u81F4\u3002");
      validModel(m.model, m.variant);
      const threshold = m.calibrationAlarms?.threshold;
      if (m.calibrationAlarms !== null && (!Number.isFinite(threshold) || !cuts.includes(threshold)))
        throw Error("\u9009\u9608\u503C\u8BB0\u5F55\u4E0D\u5B8C\u6574\u3002");
    }
    const final = t.models.at(-1);
    if (full && (JSON.stringify(full.model) !== JSON.stringify(final?.model) || full.threshold !== (final?.calibrationAlarms?.threshold ?? null)))
      throw Error("\u90E8\u7F72\u6A21\u578B\u548C\u5F00\u53D1\u62A5\u544A\u4E0D\u4E00\u81F4\u3002");
  }
  for (const s of ds) {
    const f = s.flight;
    if (f.split !== "test" || f.profile !== locked.model.profile)
      throw Error("\u76F2\u6D4B\u53EA\u63A5\u53D7\u91C7\u96C6\u53E3\u5F84\u76F8\u540C\u7684 test \u573A\u6B21\u3002");
    if (locked.runs.some(
      (r) => r.id === f.id || r.block === f.block || r.site === f.site && r.date === f.date
    ))
      throw Error("\u6D4B\u8BD5\u573A\u6B21\u4E0E\u5F00\u53D1\u96C6\u6709\u91CD\u590D\u7F16\u53F7\u3001\u91CD\u590D\u7EC4\u6216\u76F8\u540C\u7AD9\u70B9\u65E5\u671F\u3002");
  }
}
function checkPackage(p) {
  if (!p || p.format !== "AirLink-Risk-1" || !Array.isArray(p.features) || typeof p.profile !== "string" || p.features.join("|") !== (p.profile.split("|")[6] === "background" ? backgroundNames : names).join("|") || !p.targets || !Array.isArray(p.trainTunes))
    throw Error("\u4E0D\u517C\u5BB9\u7684\u98CE\u9669\u6A21\u578B\u3002");
  if (!kinds.some((k) => p.targets[k])) throw Error("\u6CA1\u6709\u901A\u8FC7\u6700\u4F4E\u8BAD\u7EC3\u6761\u4EF6\u7684\u4E8B\u4EF6\u6A21\u578B\u3002");
  for (const k of kinds) {
    const m = p.targets[k];
    if (!m) continue;
    const { model: y, threshold: t } = m;
    validModel(y, "burst");
    if (!(t === null || Number.isFinite(t) && t >= 0 && t <= 1)) throw Error("\u98CE\u9669\u6A21\u578B\u9608\u503C\u65E0\u6548\u3002");
  }
}
function predictions(ds, p) {
  checkPackage(p);
  const bg = p.profile.split("|")[6] === "background";
  const rows2 = [
    [
      "monitor",
      "run_id",
      "split",
      "decision_rf_ms",
      "last_rf_ms",
      "freq_mhz",
      "bw_mhz",
      "in_train_tune",
      ...bg ? ["n_mean_dbm", "d_mean_dbm", "d_over_n_db", "busy_fraction", "best_busy", "worst_busy"] : ["s_mean_dbm", "d_mean_dbm", "sinr_db", "poor_fraction", "best_poor", "worst_poor"],
      ...kinds.flatMap((k) => [k + "_p", k + "_alert"])
    ]
  ];
  for (const s of ds) {
    if (s.flight.profile !== p.profile) throw Error(s.flight.id + " \u4E0E\u62DF\u5408\u673A\u578B\u6216\u91C7\u96C6\u53E3\u5F84\u4E0D\u4E00\u81F4\u3002");
    const f = s.features;
    const forecasts = kinds.map((k) => {
      const item = p.targets[k];
      if (!item) return null;
      const ps = f.map((r) => estimate(item.model, r.x));
      const flags = alarmIndices(f, ps, item.threshold);
      return { ps, flags, enabled: item.threshold !== null };
    });
    for (let j = 0; j < f.length; j++) {
      const z = f[j], x = z.x;
      rows2.push([
        s.flight.monitor,
        s.flight.id,
        s.flight.split,
        z.decision,
        z.end,
        z.f,
        z.w,
        Number(p.trainTunes.includes(z.f + "/" + z.w)),
        bg ? x[7] : x[4],
        x[8],
        x[9],
        bg ? x[12] : x[14],
        x[18],
        x[19],
        ...forecasts.flatMap(
          (a) => a ? [a.ps[j], a.enabled ? Number(a.flags.has(j)) : null] : [null, null]
        )
      ]);
    }
  }
  return csv(rows2);
}
function ledger(ds, p) {
  const rows2 = [
    [
      "monitor",
      "run_id",
      "block_id",
      "target",
      "record",
      "onset_rf_ms",
      "end_rf_ms",
      "decision_rf_ms",
      "lead_ms",
      "sync_bound_ms",
      "near_boundary",
      "last_freq_mhz",
      "model_score",
      "outcome"
    ]
  ];
  for (const s of ds) {
    if (s.flight.split !== "test") continue;
    for (const k of kinds) {
      const r = classify(s, k), a = p.targets[k];
      const prefix = [s.flight.monitor, r.id, r.group, k];
      const ps = a ? r.items.map((i) => estimate(a.model, i.x)) : [];
      const hits = /* @__PURE__ */ new Map();
      for (const j of alarmIndices(r.items, ps, a?.threshold ?? null)) {
        const d = r.items[j];
        if (d.y === 1 && !hits.has(d.idx)) {
          hits.set(d.idx, j);
          continue;
        }
        rows2.push([
          ...prefix,
          "alert",
          null,
          null,
          d.decision,
          null,
          r.syncBound,
          null,
          d.f,
          ps[j],
          d.y === -1 ? "ignored" : "false_alarm"
        ]);
      }
      for (const z of r.excluded)
        rows2.push([...prefix, "excluded", z.a, z.b, null, null, r.syncBound, null, null, null, z.reason]);
      for (const [i, z] of r.events.entries()) {
        const j = hits.get(i), d = j === void 0 ? null : r.items[j];
        const lead = d ? z.a - d.decision : null;
        const status = !r.opportunities.has(i) ? "unscorable" : !a ? "no_model" : a.threshold === null ? "no_threshold" : d ? "hit" : "miss";
        rows2.push([
          ...prefix,
          "event",
          z.a,
          z.b,
          d?.decision,
          lead,
          r.syncBound,
          lead !== null ? Number(Math.min(lead, horizon - lead) <= r.syncBound) : null,
          d?.f,
          j === void 0 ? null : ps[j],
          status
        ]);
      }
    }
  }
  return csv(rows2);
}
function pooledTestRows(ds, locked) {
  confirmHoldout(ds, locked);
  return ds.flatMap(
    (s) => kinds.map((kind) => {
      const f = s.flight, r = classify(s, kind), stats = coverage([r]);
      const q = locked.results.find((x) => x.kind === kind);
      const sums = {};
      for (const m of q.models) {
        let sum = 0;
        for (const d of r.items) if (d.y !== -1) sum += (estimate(m.model, d.x) - d.y) ** 2;
        sums[m.variant] = sum;
      }
      const frozen = locked.model.targets[kind];
      const a = frozen && frozen.threshold !== null ? alarms(probability([r], frozen.model), frozen.threshold, stats).summary : null;
      return {
        id: f.id,
        block: f.block,
        site: f.site,
        date: f.date,
        band: r.fixedBand,
        kind,
        decisions: stats.n,
        positives: stats.pos,
        eligible: stats.eligible,
        events: stats.events,
        visible: stats.visible,
        excluded: r.excluded.length,
        loss: sums,
        threshold: a?.threshold ?? null,
        hit: a?.hit ?? null,
        falseCount: a?.falseCount ?? null,
        useful: a?.useful ?? null,
        ignored: a?.ignored ?? null
      };
    })
  );
}

// src/o4/demo.ts
function demonstration(seed = 7081) {
  const rng = new Random(seed), u = () => rng.next();
  const runs = [columns.runs.split(",")], sync = [columns.sync.split(",")], events = [columns.events.split(",")];
  const lines = [columns.rf];
  const duration2 = 18e4;
  for (let n = 0; n < 20; n++) {
    const part = n < 8 ? "train" : n < 12 ? "cal" : "test", id = "SIM_" + String(n + 1).padStart(2, "0");
    const f = n % 2 ? 5787.5 : 2437.5, nf = f > 3e3 ? -94 : -95;
    const dt = (n % 3 - 1) * 12e-5, offset = 2700 + n * 16;
    const rf = (t) => +(t * (1 + dt) + offset).toFixed(6);
    runs.push([
      id,
      "B_" + id,
      part,
      "SIM_SITE_" + part,
      "2025-11-" + String(n + 1).padStart(2, "0"),
      "Air3S",
      "sim",
      "sim",
      "sim",
      "SIM",
      "test_only",
      "synthetic",
      "fixed",
      30,
      duration2,
      1,
      1,
      1,
      0.5,
      8,
      "off"
    ]);
    for (const v of [0, 45e3, 9e4, 135e3, duration2]) sync.push([id, v, rf(v)]);
    const trials = [];
    for (let a = 6100; a < 171e3; a += Math.ceil(8500 + u() * 3800)) {
      const type = Math.floor(u() * 4), len = Math.floor(1200 + u() * 1400), level = -71 + u() * 8;
      trials.push({ a, b: a + len, type, level });
      const onset = a + Math.floor(850 + u() * 900);
      if (u() < [0.54, 0.35, 0.66, 0.08][type])
        events.push([id, onset, onset + Math.floor(300 + u() * 560), "freeze", "confirmed"]);
      if (u() < [0.12, 0.72, 0.16, 0.08][type])
        events.push([id, onset + 190, onset + 360, "artifact", "confirmed"]);
    }
    if (n % 6 === 0) events.push([id, 175100, 176600, "video_down", "confirmed"]);
    if (n % 5 === 0) events.push([id, 175350, 176800, "rc_lost", "confirmed"]);
    if (n % 3 === 1) events.push([id, 46e3, 46900, "unknown", "uncertain"]);
    let j = 0;
    for (let t = 0; t < duration2; ) {
      while (j < trials.length && trials[j].b <= t) j++;
      const x = trials[j];
      const type = x && t >= x.a ? x.type : -1;
      const period = type === 1 ? t % 16 === 0 ? 4 : 12 : 16 - t % 16;
      const a = Math.min(duration2 - t, period), prefix = [id, rf(t), rf(t + a), f, 20];
      if (t >= 72e3 && t < 72600 && n % 4 === 2) lines.push([...prefix, "", "", "", "clipped"].join(","));
      else {
        const signal = -70 + 4 * Math.sin(t / 5700 + n) - 2 * (n % 2) + (type === 2 ? -20 : 0) + (u() - 0.5) * 3;
        const base = -88 + (u() - 0.5) * 6;
        const p = type === 1 && a === 4 ? x.level + 6.0206 : type === 0 ? x.level : type === 3 ? -80 : base;
        const disturbed = db(linear(nf) + linear(p));
        lines.push([...prefix, signal.toFixed(2), disturbed.toFixed(2), nf, "ok"].join(","));
      }
      t += a;
    }
  }
  return { runs: csv(runs), sync: csv(sync), events: csv(events), rf: lines.join("\n") + "\n" };
}

// src/o4/artifacts.ts
function metricsCSV(b) {
  const rows2 = [
    [
      "monitor",
      "profile",
      "target",
      "variant",
      "test_groups",
      "events_all",
      "events_scorable",
      "valid_windows",
      "coverage",
      "positive_fraction",
      "average_precision",
      "brier",
      "log_loss",
      "ece_10",
      "threshold_from_cal",
      "budget_false_h",
      "tp",
      "false",
      "ignored",
      "recall_scorable",
      "recall_all",
      "precision",
      "false_h",
      "lead_p50_ms",
      "lead_p10_ms",
      "hits_guarded_ge250ms",
      "recall_all_guarded_ge250ms",
      "recall_all_ci_low",
      "recall_all_ci_high",
      "guarded_ci_low",
      "guarded_ci_high",
      "fph_ci_low",
      "fph_ci_high",
      "zero_false_upper_h",
      "note"
    ]
  ];
  for (const e of b.results) {
    const z = e.sizes.test;
    const common = [b.monitor, b.model.profile, e.kind];
    for (const m of e.models) {
      const a = m.alarms, s = m.summary;
      rows2.push([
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
        e.reasons.join(" ")
      ]);
    }
    if (!e.models.length)
      rows2.push([
        ...common,
        "unavailable",
        z.groups,
        z.events,
        z.visible,
        z.n,
        z.coverage,
        ...Array(rows2[0].length - 10).fill(null),
        e.reasons.join(" ")
      ]);
  }
  return csv(rows2);
}
function audits(ds) {
  const rows2 = [
    [
      "monitor",
      "run_id",
      "split",
      "block_id",
      "sync_slope",
      "sync_offset_ms",
      "sync_max_residual_ms",
      "sync_bound_ms",
      "usable_rf_ms",
      "missing_reported_ms",
      "overload_ms",
      "i_unresolved_ms",
      "clamped_ms",
      "max_step_ms",
      "features",
      "reviewed",
      "rc_lost",
      "unknown_masks"
    ]
  ];
  for (const s of ds) {
    const { flight: f, audit: a } = s;
    rows2.push([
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
      f.events.unknown.length
    ]);
  }
  return csv(rows2);
}
function describe(b) {
  return [
    b.monitor + " \xB7 " + b.aircraft + " / " + b.model.profile,
    ...b.warnings,
    ...b.results.map(
      (r) => r.kind + " \xB7 " + parts.map((k) => k + " " + r.sizes[k].visible + "/" + r.sizes[k].events).join(" \xB7 ") + " \xB7 " + (r.models.length ? "AP " + (r.models.at(-1)?.summary.ap?.toFixed(3) ?? "\u2014") : "\u4E0D\u53EF\u62DF\u5408") + " \xB7 " + r.reasons.join(" ")
    )
  ].join("\n");
}
function bandMetricsCSV(b) {
  const rows2 = [
    [
      "monitor",
      "profile",
      "target",
      "fixed_band_GHz",
      "runs",
      "groups",
      "hours",
      "events_all",
      "events_scorable",
      "coverage",
      "average_precision",
      "brier",
      "mean_minus_signal_brier",
      "ci_low",
      "ci_high",
      "burst_minus_mean_brier",
      "ci_low_burst",
      "ci_high_burst",
      "shared_threshold",
      "hit",
      "false",
      "recall_scorable",
      "recall_all",
      "precision",
      "false_h",
      "zero_false_upper_h",
      "lead_ms",
      "near_boundary",
      "lead_p10_ms",
      "hits_guarded_ge250ms",
      "recall_all_guarded_ge250ms",
      "recall_all_ci_low",
      "recall_all_ci_high",
      "guarded_ci_low",
      "guarded_ci_high",
      "fph_ci_low",
      "fph_ci_high"
    ]
  ];
  for (const e of b.results)
    for (const m of e.byBand) {
      const z = m.sizes, a = m.alarms, i = m.meanVsSignal, j = m.burstVsMean;
      if (!z.runs) continue;
      rows2.push([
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
        m.intervals?.fph?.[1]
      ]);
    }
  return csv(rows2);
}

// tools/o4.ts
var [cmd, input, arg, outPath] = process.argv.slice(2);
var usage = [
  "AirLink \xB7 Air 3 / Air 3S + RC 2\uFF0C\u4EC5\u79BB\u7EBF\u8BA1\u7B97",
  "  node dist/o4.mjs init  \u91C7\u96C6\u76EE\u5F55",
  "  node dist/o4.mjs demo  \u5408\u6210\u6570\u636E\u76EE\u5F55",
  "  node dist/o4.mjs video  \u6392\u7A0B.csv  \u8FDB\u5EA6JSON\u76EE\u5F55  \u6C47\u603B\u76EE\u5F55",
  "  node dist/o4.mjs fit   \u91C7\u96C6\u76EE\u5F55  \u7ED3\u679C\u76EE\u5F55  [\u6BCF\u5C0F\u65F6\u8BEF\u62A5\u9884\u7B97\uFF0C\u9ED8\u8BA4 6]",
  "  node dist/o4.mjs predict  \u672A\u6807\u6CE8\u91C7\u96C6\u76EE\u5F55  \u7ED3\u679C\u76EE\u5F55/model.json  \u65B0\u7ED3\u679C\u76EE\u5F55",
  "  node dist/o4.mjs blind  \u6D4B\u8BD5\u76EE\u5F55  \u5F00\u53D1\u7ED3\u679C\u76EE\u5F55/report.json  \u5C01\u5B58\u76EE\u5F55",
  "  node dist/o4.mjs reveal  \u5DF2\u590D\u6838\u6D4B\u8BD5\u76EE\u5F55  \u5C01\u5B58\u76EE\u5F55  \u63ED\u6653\u7ED3\u679C\u76EE\u5F55",
  "\u8F93\u5165\u6587\u4EF6 runs.csv\u3001sync.csv\u3001events.csv\u3001rf.csv\u3002predict \u4E0E blind \u4E0D\u8BFB\u53D6\u4E8B\u4EF6\u3002",
  "\u6A21\u578B\u8BAD\u7EC3\u548C\u6D4B\u8BD5\u53E3\u5F84\u8BF7\u89C1 docs/o4.md\u3002"
].join("\n");
async function main() {
  if (!cmd || cmd === "--help" || cmd === "help") {
    console.log(usage);
    return;
  }
  if (!input) throw Error(usage);
  const root = resolve(input);
  if (cmd === "video") {
    if (!arg || !outPath) throw Error(usage);
    const paths = readdirSync(arg).filter((t) => t.endsWith("-review.json")).sort();
    if (!paths.length) throw Error("\u76EE\u5F55\u4E2D\u672A\u627E\u5230 *-review.json\u3002");
    const r2 = study(
      readFileSync(root, "utf8"),
      paths.map((t) => readFileSync(join(arg, t), "utf8"))
    );
    const dst2 = resolve(outPath);
    if (existsSync(dst2) && readdirSync(dst2).length) throw Error("\u8BF7\u4F7F\u7528\u7A7A\u8F93\u51FA\u76EE\u5F55\u3002");
    mkdirSync(dst2, { recursive: true });
    writeFileSync(join(dst2, "video-study.json"), JSON.stringify(r2, null, 2) + "\n");
    writeFileSync(join(dst2, "video-audit.csv"), studyCSV(r2));
    writeFileSync(join(dst2, "native-warnings.csv"), noticeCSV(r2));
    console.log("\u5DF2\u6838\u5BF9 " + r2.usable + " / " + r2.scheduled + " \u573A\u3002\u753B\u9762\u63CF\u8FF0\u4E0D\u80FD\u7528\u4E8E\u5E72\u6270\u5F52\u56E0\u3002");
    return;
  }
  if (cmd === "init" || cmd === "demo") {
    const keys2 = Object.keys(columns);
    mkdirSync(root, { recursive: true });
    if (keys2.some((k) => existsSync(join(root, k + ".csv")))) throw Error("\u76EE\u5F55\u5DF2\u542B\u91C7\u96C6\u6570\u636E\uFF0C\u8BF7\u4F7F\u7528\u7A7A\u76EE\u5F55\u3002");
    const x = cmd === "demo" ? demonstration() : null;
    for (const key of keys2) writeFileSync(join(root, key + ".csv"), x ? x[key] : emptyFile(key), "utf8");
    console.log(x ? "\u5DF2\u751F\u6210\u5408\u6210\u6570\u636E\uFF0C\u4EC5\u4F9B\u8BD5\u8FD0\u884C\u3002" : "\u5DF2\u751F\u6210\u7A7A\u767D\u6A21\u677F\u3002", root);
    return;
  }
  if (!arg || !["fit", "predict", "blind", "reveal"].includes(cmd) || cmd !== "fit" && !outPath)
    throw Error(usage);
  const blind = cmd === "predict" || cmd === "blind", strict = cmd === "blind" || cmd === "reveal";
  const dst = resolve(cmd !== "fit" ? outPath : arg);
  const r = (name) => readFileSync(join(root, name + ".csv"), "utf8");
  const hash2 = (s) => createHash("sha256").update(s).digest("hex");
  const radioHash = createHash("sha256");
  const runs = r("runs"), sync = r("sync");
  async function* inputRf() {
    const reader = new TextDecoder("utf-8", { fatal: true });
    for await (const b of createReadStream(join(root, "rf.csv"))) {
      radioHash.update(b);
      yield reader.decode(b, { stream: true });
    }
    yield reader.decode();
  }
  const labels = blind ? "" : r("events");
  const data = await collect({ runs, sync, events: labels }, inputRf(), void 0, blind, blind || strict);
  const jobs = { "audit.csv": audits(data) };
  const json = (x) => JSON.stringify(x, null, 2) + "\n";
  let lock;
  if (strict) {
    const dev = readFileSync(blind ? arg : join(arg, "development.json"), "utf8");
    lock = JSON.parse(dev);
    confirmHoldout(data, lock);
    const canonical = rows(runs, "runs").map(
      (z) => columns.runs.split(",").filter((k) => k !== "reviewed").map((k) => z[k])
    );
    const scores = predictions(data, lock.model);
    const commitment = {
      version: 1,
      development_sha256: hash2(dev),
      test_runs_except_reviewed_sha256: hash2(json(canonical)),
      sync_sha256: hash2(sync),
      rf_sha256: radioHash.digest("hex"),
      predictions_sha256: hash2(scores)
    };
    if (blind) {
      jobs["development.json"] = dev;
      jobs["commit.json"] = json(commitment);
      console.log("\u8BF7\u5728\u6253\u5F00\u6807\u6CE8\u524D\u7531\u72EC\u7ACB\u4EBA\u5458\u4FDD\u5B58\u4EE5\u4E0B commit.json \u6587\u4EF6\u7684 SHA-256\u3002");
      console.log(hash2(jobs["commit.json"]));
    } else {
      const before = readFileSync(join(arg, "commit.json"), "utf8");
      if (before !== json(commitment) || hash2(readFileSync(join(arg, "predictions.csv"), "utf8")) !== commitment.predictions_sha256)
        throw Error("\u5C01\u5B58\u6821\u9A8C\u5931\u8D25\uFF0C\u5F00\u53D1\u62A5\u544A\u3001\u8BC4\u5206\u3001\u6D4B\u8BD5\u5143\u6570\u636E\u3001\u65F6\u57FA\u6216 RF \u8BB0\u5F55\u6709\u53D8\u5316\u3002");
      jobs["verified-commit.json"] = before;
      console.log("\u8F93\u5165\u548C\u76F2\u8BC4\u5206\u4E00\u81F4\uFF0C\u539F commit.json \u7684 SHA-256 \u4E3A " + hash2(before));
    }
  }
  if (blind) {
    const model = lock?.model ?? JSON.parse(readFileSync(arg, "utf8"));
    jobs["predictions.csv"] = predictions(data, model);
    console.log("\u4EC5\u4F7F\u7528\u8FC7\u53BB\u7684 RF \u8BB0\u5F55\u4E0E\u540C\u6B65\u65F6\u95F4\u6233\u3002\u672A\u8BFB\u53D6\u4E8B\u4EF6\u8868\u3002");
  } else {
    const b = evaluate(
      data,
      { maxFph: lock?.model.maxFph ?? (outPath ? Number(outPath) : defaults.maxFph) },
      lock
    );
    jobs["events-test.csv"] = ledger(data, b.model);
    jobs["report.json"] = json(b);
    jobs["metrics.csv"] = metricsCSV(b);
    jobs["metrics-fixed.csv"] = bandMetricsCSV(b);
    jobs["model.json"] = json(b.model);
    if (Object.keys(b.model.targets).length) jobs["scores.csv"] = predictions(data, b.model);
    if (cmd === "reveal" && lock) {
      jobs["pool-rows.json"] = json({
        version: 1,
        commit_sha256: hash2(jobs["verified-commit.json"]),
        events_sha256: hash2(labels),
        report_sha256: hash2(jobs["report.json"]),
        ledger_sha256: hash2(jobs["events-test.csv"]),
        rows: pooledTestRows(data, lock)
      });
      jobs["pool-rows.sha256"] = hash2(jobs["pool-rows.json"]) + "  pool-rows.json\n";
    }
    console.log(describe(b));
  }
  if (Object.keys(jobs).some((k) => existsSync(join(dst, k))))
    throw Error("\u8F93\u51FA\u76EE\u5F55\u5DF2\u6709\u540C\u540D\u7ED3\u679C\uFF0C\u8BF7\u7ED9\u672C\u6B21\u5B9E\u9A8C\u4F7F\u7528\u65B0\u76EE\u5F55\uFF0C\u907F\u514D\u6DF7\u6DC6\u3002");
  mkdirSync(dst, { recursive: true });
  for (const [key, value] of Object.entries(jobs)) writeFileSync(join(dst, key), value, "utf8");
  console.log(dst);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
