/* Smart Café restocking engine — pure functions, no DOM.
   Used by the dashboard page and by the node test harness. */
(function (root) {
"use strict";

// ---------------------------------------------------------------- dates
const DAY = 86400000;
const parseDate = s => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const fmt = t => new Date(t).toISOString().slice(0, 10);
const addDays = (s, n) => fmt(parseDate(s) + n * DAY);
const dowOf = s => (new Date(parseDate(s)).getUTCDay() + 6) % 7;      // 0 = Mon … 6 = Sun
const monthOf = s => Number(s.slice(5, 7)) - 1;
const DOW_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// ---------------------------------------------------------------- calendar (UAE)
const CALENDAR = {
  ramadan: [["2025-03-01", "2025-03-29"], ["2026-02-18", "2026-03-19"], ["2027-02-08", "2027-03-09"]],
  eid: [["2025-03-30", "2025-04-01"], ["2025-06-06", "2025-06-08"], ["2026-03-20", "2026-03-22"],
        ["2026-05-26", "2026-05-28"], ["2027-03-10", "2027-03-12"], ["2027-05-16", "2027-05-18"]],
  holidays: { "2025-01-01": "New Year", "2025-12-02": "National Day", "2025-12-03": "National Day",
              "2025-12-31": "New Year's Eve", "2026-01-01": "New Year", "2026-12-02": "National Day",
              "2026-12-03": "National Day", "2026-12-31": "New Year's Eve", "2027-01-01": "New Year" },
};
const inRanges = (s, rs) => rs.some(([a, b]) => s >= a && s <= b);
function dayInfo(s) {
  const ramadan = inRanges(s, CALENDAR.ramadan), eid = inRanges(s, CALENDAR.eid);
  const holiday = CALENDAR.holidays[s] || null;
  const dow = dowOf(s);
  return { date: s, dow, month: monthOf(s), ramadan, eid, holiday,
           weekend: dow >= 4, special: ramadan || eid || !!holiday,
           label: eid ? "Eid" : holiday ? holiday : ramadan ? "Ramadan" : "" };
}

// ---------------------------------------------------------------- random (seeded)
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- negative binomial
function nbPmf(mu, r) {
  mu = Math.max(mu, 0.05);
  const p = r / (r + mu), v = mu + mu * mu / r;
  const maxK = Math.ceil(mu + 9 * Math.sqrt(v) + 10);
  const pmf = new Float64Array(maxK + 1);
  pmf[0] = Math.exp(r * Math.log(p));
  for (let k = 1; k <= maxK; k++) pmf[k] = pmf[k - 1] * (k - 1 + r) / k * (1 - p);
  let s = 0; for (let k = 0; k <= maxK; k++) s += pmf[k];
  for (let k = 0; k <= maxK; k++) pmf[k] /= s;
  return pmf;
}
function nbQuantile(mu, r, q) {
  const pmf = nbPmf(mu, r); let c = 0;
  for (let k = 0; k < pmf.length; k++) { c += pmf[k]; if (c >= q) return k; }
  return pmf.length - 1;
}
function nbTailMean(mu, r, s) {            // E[D | D >= s]
  const pmf = nbPmf(mu, r); let num = 0, den = 0;
  for (let k = s; k < pmf.length; k++) { num += k * pmf[k]; den += pmf[k]; }
  return den > 1e-12 ? num / den : Math.max(s, mu);
}
function nbSample(mu, r, rand) {           // gamma-Poisson mixture
  const g = gammaSample(r, rand) * (mu / r);
  return poissonSample(g, rand);
}
function gammaSample(k, rand) {
  if (k < 1) return gammaSample(k + 1, rand) * Math.pow(rand(), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v; do { x = normal(rand); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = rand();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
function normal(rand) { return Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand()); }
function poissonSample(l, rand) {
  if (l > 60) return Math.max(0, Math.round(l + Math.sqrt(l) * normal(rand)));
  const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rand(); } while (p > L); return k - 1;
}

// ---------------------------------------------------------------- defaults
const DEFAULT_SETTINGS = {
  global: { fridgeCapacity: 130, lostShare: 0.12, visitsPerMonth: 10, comebackHalfLife: 21,
            supplierShortP: 0.04, supplierShortFrac: 0.5, supplierMissP: 0.01, holdoutDays: 90 },
  items: {
    croissant: { name: "Butter croissant", unit: "pcs", price: 12, cost: 4, shelf: 1, pack: 6, fridgeSlots: 0,
                 markdownPct: 0.5, markdownTake: 0.4, disposal: 0.3, hold: 0, freshPick: 0, subTo: "sandwich", subRate: 0.2 },
    sandwich:  { name: "Chicken pesto sandwich", unit: "pcs", price: 28, cost: 11, shelf: 2, pack: 4, fridgeSlots: 1,
                 markdownPct: 0.5, markdownTake: 0.3, disposal: 0.5, hold: 0.1, freshPick: 0.35, subTo: "croissant", subRate: 0.15 },
    juice:     { name: "Fresh orange juice 330ml", unit: "bottles", price: 18, cost: 6, shelf: 2, pack: 6, fridgeSlots: 0.5,
                 markdownPct: 0.5, markdownTake: 0.25, disposal: 0.3, hold: 0.05, freshPick: 0.35, subTo: "", subRate: 0 },
    milk:      { name: "Fresh milk 1L (for drinks)", unit: "litres", price: 40, cost: 6.5, shelf: 4, pack: 12, fridgeSlots: 1.5,
                 markdownPct: 0, markdownTake: 0, disposal: 0.2, hold: 0.05, freshPick: 0.1, subTo: "", subRate: 0 },
  },
};
function defaultItemSettings(key, rows) {
  const price = rows.find(r => r.unit_price > 0)?.unit_price || 10;
  const cost = rows.find(r => r.unit_cost > 0)?.unit_cost || +(price * 0.4).toFixed(2);
  return { name: key.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()), unit: "units", price, cost, shelf: 2, pack: 1,
           fridgeSlots: 1, markdownPct: 0.5, markdownTake: 0.3, disposal: 0.3, hold: 0.05, freshPick: 0.2, subTo: "", subRate: 0 };
}
const GENERIC_PROFILE = (() => { const a = []; for (let h = 7; h < 22; h++) a.push(Math.exp(-0.5 * ((h + 0.5 - 13) / 3.5) ** 2));
  const s = a.reduce((x, y) => x + y, 0); return a.map(x => x / s); })();

// ---------------------------------------------------------------- CSV
function parseCSV(text) {
  const out = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); out.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f.length || row.length) { row.push(f); out.push(row); }
  const rows = out.filter(r => r.some(x => x.trim() !== ""));
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const records = rows.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
  return { header, records };
}
function toCSV(rows, cols) {
  const esc = v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.join(","), ...rows.map(r => cols.map(c => esc(r[c])).join(","))].join("\n");
}
function normalizeDate(s) {
  s = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);       // dd/mm/yyyy
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const t = Date.parse(s); return isNaN(t) ? null : fmt(t);
}
/** Turn raw CSV records into clean daily rows. Returns {rows, warnings, errors}. */
function cleanRecords(records) {
  const errors = [], warnings = []; const num = v => (v === "" || v == null ? null : Number(v));
  if (!records.length) return { rows: [], errors: ["The file has no data rows."], warnings };
  const cols = Object.keys(records[0]);
  for (const need of ["date", "item", "sold"]) if (!cols.includes(need)) errors.push(`Missing column "${need}".`);
  if (errors.length) return { rows: [], errors, warnings };
  const hasClosing = cols.includes("closing_stock"), hasSO = cols.includes("sold_out");
  if (!hasClosing && !hasSO) warnings.push("No closing_stock or sold_out column, so sell-out days can't be found and hidden demand can't be estimated.");
  if ((hasClosing || hasSO) && !cols.includes("sold_out_time")) warnings.push("No sold_out_time column, so hidden demand on sell-out days is estimated statistically.");
  const rows = []; let bad = 0;
  for (const r of records) {
    const date = normalizeDate(r.date); const sold = num(r.sold);
    if (!date || sold == null || isNaN(sold) || !r.item) { bad++; continue; }
    const item = r.item.trim().toLowerCase().replace(/\s+/g, "_");
    const row = { date, item, sold, opening_stock: num(r.opening_stock), ordered: num(r.ordered), received: num(r.received),
      sold_markdown: num(r.sold_markdown) || 0, wasted: num(r.wasted) || 0, closing_stock: num(r.closing_stock),
      sold_out: num(r.sold_out), sold_out_time: r.sold_out_time || "", unit_price: num(r.unit_price), unit_cost: num(r.unit_cost) };
    if (row.received == null) row.received = row.ordered;
    if (row.ordered == null) row.ordered = row.received;
    if (row.sold_out == null) row.sold_out = row.closing_stock === 0 && row.wasted === 0 && row.sold_markdown === 0 && sold > 0 ? 1 : 0;
    rows.push(row);
  }
  if (bad) warnings.push(`${bad} row(s) skipped because the date, item or sold value was unreadable.`);
  rows.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.item < b.item ? -1 : 1);
  return { rows, warnings, errors };
}

// ---------------------------------------------------------------- profiles
function cumShare(profile, hour) {            // share of the day's customers who arrived by `hour` (7..22)
  let c = 0;
  for (let i = 0; i < profile.length; i++) {
    const h0 = 7 + i;
    if (hour >= h0 + 1) c += profile[i]; else { if (hour > h0) c += profile[i] * (hour - h0); break; }
  }
  return Math.min(1, c);
}
function hourAtShare(profile, share) {
  let c = 0;
  for (let i = 0; i < profile.length; i++) { if (c + profile[i] >= share) return 7 + i + (share - c) / profile[i]; c += profile[i]; }
  return 22;
}
const parseClock = s => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ""); return m ? Number(m[1]) + Number(m[2]) / 60 : null; };
const clock = h => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60) % 60).padStart(2, "0")}`;

// ---------------------------------------------------------------- demand model
/** Multiplicative model: trend × weekday × month × (Ramadan, Eid, holiday) × recent level. */
function fitModel(series) {
  const n = series.length; const t0 = parseDate(series[0].date);
  const X = series.map(s => ({ ...s, t: (parseDate(s.date) - t0) / DAY, info: dayInfo(s.date) }));
  const f = { dow: Array(7).fill(1), mon: Array(12).fill(1), ram: 1, eid: 1, hol: 1, a: 1, b: 0, L: 1, r: 30, t0 };
  const spec = (x) => (x.info.ramadan ? f.ram : 1) * (x.info.eid ? f.eid : 1) * (x.info.holiday ? f.hol : 1);
  const meanY = X.reduce((s, x) => s + x.y, 0) / n;
  const spanDays = X[n - 1].t + 1;
  for (let it = 0; it < 6; it++) {
    // trend
    let sw = 0, st = 0, sz = 0, stt = 0, stz = 0;
    for (const x of X) { const w = x.w * (x.info.special ? 0.3 : 1); const z = x.y / (f.dow[x.info.dow] * f.mon[x.info.month] * spec(x));
      sw += w; st += w * x.t; sz += w * z; stt += w * x.t * x.t; stz += w * x.t * z; }
    const den = sw * stt - st * st;
    f.b = den > 0 && spanDays > 90 ? (sw * stz - st * sz) / den : 0;
    f.a = (sz - f.b * st) / sw;
    const T = x => Math.max(f.a + f.b * x.t, 0.2 * meanY);
    // weekday
    const nd = Array(7).fill(0), dd = Array(7).fill(0);
    for (const x of X) { if (x.info.special) continue; nd[x.info.dow] += x.w * x.y; dd[x.info.dow] += x.w * T(x) * f.mon[x.info.month]; }
    let m = 0; for (let d = 0; d < 7; d++) { f.dow[d] = dd[d] > 0 ? nd[d] / dd[d] : 1; m += f.dow[d] / 7; }
    for (let d = 0; d < 7; d++) f.dow[d] /= m;
    // month (shrunk toward 1 when a month has little data; needs most of a year to matter)
    const nm = Array(12).fill(0), dm = Array(12).fill(0), cm = Array(12).fill(0);
    for (const x of X) { if (x.info.special) continue; nm[x.info.month] += x.w * x.y; dm[x.info.month] += x.w * T(x) * f.dow[x.info.dow]; cm[x.info.month]++; }
    const k = spanDays >= 300 ? 20 : 400;
    let mm = 0, cnt = 0;
    for (let q = 0; q < 12; q++) { const raw = dm[q] > 0 ? nm[q] / dm[q] : 1; f.mon[q] = (cm[q] * raw + k) / (cm[q] + k); if (cm[q]) { mm += f.mon[q] * cm[q]; cnt += cm[q]; } }
    mm = cnt ? mm / cnt : 1; for (let q = 0; q < 12; q++) f.mon[q] /= mm;
    // special days
    for (const key of ["ram", "eid", "hol"]) {
      const flag = { ram: "ramadan", eid: "eid", hol: "holiday" }[key];
      let nn = 0, dd2 = 0, c = 0;
      for (const x of X) if (x.info[flag]) { const base = T(x) * f.dow[x.info.dow] * f.mon[x.info.month] * spec(x) / f[key];
        nn += x.w * x.y; dd2 += x.w * base; c++; }
      const raw = dd2 > 0 ? nn / dd2 : 1; f[key] = (c * raw + 3) / (c + 3);
    }
  }
  f.base = s => { const t = (parseDate(s) - t0) / DAY, info = dayInfo(s);
    const T = Math.max(f.a + f.b * Math.min(t, spanDays + 120), 0.2 * meanY);
    return T * f.dow[info.dow] * f.mon[info.month] * (info.ramadan ? f.ram : 1) * (info.eid ? f.eid : 1) * (info.holiday ? f.hol : 1); };
  // recent level (exponentially weighted ratio over the last 4 weeks)
  let nl = 0, dl = 0;
  for (let i = Math.max(0, n - 28); i < n; i++) { const w = Math.pow(0.5, (n - 1 - i) / 7) * X[i].w; nl += w * X[i].y; dl += w * f.base(X[i].date); }
  f.L = dl > 0 ? Math.min(1.6, Math.max(0.6, nl / dl)) : 1;
  // dispersion: spread of demand around the model, over the last year (sell-out days included through
  // their estimates; using only fully observed days would hide the busiest days and understate spread)
  let num = 0, den2 = 0;
  for (let i = Math.max(0, n - 365); i < n; i++) { const x = X[i]; if (x.method === "statistical") continue;
    const mu = f.base(x.date); num += mu * mu; den2 += (x.y - mu) ** 2 - mu; }
  f.r = den2 > 0 ? Math.min(300, Math.max(2, num / den2)) : 300;
  f.predict = s => f.base(s) * f.L;
  f.lastDate = series[n - 1].date;
  return f;
}

/** Estimate true demand on every day, including sell-out days. */
function reconstruct(rows, profiles) {
  const byItem = {};
  for (const r of rows) (byItem[r.item] = byItem[r.item] || []).push(r);
  const out = {};
  for (const [item, rs] of Object.entries(byItem)) {
    const prof = profiles[item] || { normal: GENERIC_PROFILE, ramadan: GENERIC_PROFILE };
    const series = rs.map(r => {
      const info = dayInfo(r.date);
      if (!r.sold_out) return { date: r.date, y: r.sold, w: 1, method: "observed", row: r };
      const h = parseClock(r.sold_out_time);
      if (h != null) {
        const F = cumShare(info.ramadan ? prof.ramadan : prof.normal, h);
        return { date: r.date, y: Math.min(r.sold / Math.max(F, 0.08), r.sold * 4), w: 0.8, method: "sell-out time", soldOutHour: h, row: r };
      }
      return { date: r.date, y: r.sold * 1.15, w: 0.5, method: "statistical", row: r };
    });
    let model = null;
    for (let it = 0; it < 4; it++) {
      model = fitModel(series);
      for (const s of series) if (s.method === "statistical") s.y = nbTailMean(model.base(s.date), model.r, s.row.sold);
    }
    // hidden lost regulars (churn), replayed from estimated turned-away customers
    out[item] = { series, model };
  }
  return out;
}
function lostHistory(series, g) {
  const decay = Math.pow(0.5, 1 / g.comebackHalfLife), per = g.lostShare * g.visitsPerMonth / 30;
  let lost = 0; return series.map(s => { const before = lost; lost = lost * decay + per * Math.max(0, s.y - s.row.sold); return before; });
}

// ---------------------------------------------------------------- forecast accuracy (rolling, 1 day ahead)
function forecastBacktest(series, holdout) {
  const n = series.length; const cut = n - holdout;
  if (cut < 60) return null;
  const model = fitModel(series.slice(0, cut));
  let L = model.L; const res = [];
  for (let i = cut; i < n; i++) {
    const s = series[i], base = model.base(s.date), pred = base * L;
    const last7 = series.slice(i - 7, i).map(x => x.row.sold); const naive = last7.reduce((a, b) => a + b, 0) / last7.length;
    const lastWeekSameDay = series[i - 7].row.sold;
    res.push({ date: s.date, actual: s.y, pred, naive, sameDay: lastWeekSameDay,
               lo: nbQuantile(pred, model.r, 0.1), hi: nbQuantile(pred, model.r, 0.9) });
    L = L + 0.12 * (s.y / base - L);
  }
  const wape = k => res.reduce((a, r) => a + Math.abs(r[k] - r.actual), 0) / res.reduce((a, r) => a + r.actual, 0);
  const bias = k => res.reduce((a, r) => a + (r[k] - r.actual), 0) / res.reduce((a, r) => a + r.actual, 0);
  const cover = res.filter(r => r.actual >= r.lo && r.actual <= r.hi).length / res.length;
  return { res, wape: wape("pred"), wapeNaive: wape("naive"), wapeSameDay: wape("sameDay"),
           bias: bias("pred"), biasNaive: bias("naive"), coverage: cover, model };
}

// ---------------------------------------------------------------- the café simulator
function newState(S) { const st = {}; for (const [k, it] of Object.entries(S.items)) st[k] = { stock: Array(it.shelf).fill(0), lost: 0 }; return st; }
function cloneState(st) { const o = {}; for (const k in st) o[k] = { stock: st[k].stock.slice(), lost: st[k].lost }; return o; }
const usable = st => st.stock.reduce((a, b) => a + b, 0);
function sellFrom(st, n, freshPick) {
  const sh = st.stock.length; const nFresh = Math.round(n * freshPick); let got = 0;
  let want = n - nFresh; for (let a = 0; a < sh && want > 0; a++) { const t = Math.min(st.stock[a], want); st.stock[a] -= t; want -= t; got += t; }
  want = nFresh; for (let a = sh - 1; a >= 0 && want > 0; a--) { const t = Math.min(st.stock[a], want); st.stock[a] -= t; want -= t; got += t; }
  let short = n - got; for (let a = 0; a < sh && short > 0; a++) { const t = Math.min(st.stock[a], short); st.stock[a] -= t; short -= t; got += t; }
  return got;
}
/**
 * One day for all items. `received` = units arriving this morning; `demand` = customers wanting each item
 * at full goodwill (lost regulars are subtracted here). Mutates state, returns per-item results.
 */
function simDay(state, S, received, demand) {
  const keys = Object.keys(S.items), g = S.global, res = {};
  const decay = Math.pow(0.5, 1 / g.comebackHalfLife), per = g.lostShare * g.visitsPerMonth / 30;
  for (const k of keys) { const it = S.items[k]; state[k].stock[it.shelf - 1] += received[k] || 0;
    res[k] = { received: received[k] || 0, overflow: 0, sold: 0, subIn: 0, unmet: 0, md: 0, waste: 0, carry: 0, profit: 0, demand: 0 }; }
  // fridge overflow: newest units of the item using most space are thrown out
  let used = keys.reduce((a, k) => a + S.items[k].fridgeSlots * usable(state[k]), 0);
  while (used > g.fridgeCapacity + 1e-9) {
    let best = null, bu = 0;
    for (const k of keys) { const it = S.items[k]; if (it.fridgeSlots > 0 && state[k].stock[it.shelf - 1] > 0) { const u = it.fridgeSlots * usable(state[k]); if (u > bu) { bu = u; best = k; } } }
    if (!best) break; state[best].stock[S.items[best].shelf - 1]--; res[best].overflow++; used -= S.items[best].fridgeSlots;
  }
  for (const k of keys) {
    const d = Math.max(0, Math.round((demand[k] || 0) - state[k].lost)); res[k].demand = d;
    const got = sellFrom(state[k], d, S.items[k].freshPick); res[k].sold = got; res[k].unmet = d - got;
  }
  for (const k of keys) { const it = S.items[k];
    if (it.subTo && S.items[it.subTo] && res[k].unmet > 0) { const want = Math.round(res[k].unmet * it.subRate);
      const got = sellFrom(state[it.subTo], want, 0); res[it.subTo].sold += got; res[it.subTo].subIn += got; } }
  for (const k of keys) {
    const it = S.items[k], st = state[k], r = res[k];
    const exp = st.stock[0];
    r.md = it.markdownPct > 0 ? Math.round(exp * it.markdownTake) : 0;
    r.waste = exp - r.md + r.overflow;
    st.stock = st.stock.slice(1).concat([0]);
    r.carry = usable(st);
    st.lost = st.lost * decay + per * r.unmet;
    r.lostAfter = st.lost;
    r.revenue = r.sold * it.price + r.md * it.price * (1 - it.markdownPct);
    r.profit = r.revenue - r.received * it.cost - r.waste * it.disposal - r.carry * it.hold;
  }
  return res;
}

// ---------------------------------------------------------------- policies
const packRound = (units, pack) => Math.max(0, Math.round(units / pack)) * pack;
/** Forecast-driven top-up: fill to the q-quantile of tomorrow's demand, then respect the fridge. */
function smartOrders(ctx) {
  const { S, state, date, models, q, levels } = ctx; const out = {}, info = {};
  for (const k of Object.keys(S.items)) {
    const it = S.items[k], m = models[k];
    const mu = Math.max(0.3, m.base(date) * (levels ? levels[k] : m.L) - state[k].lost);
    const target = nbQuantile(mu, m.r, q[k]);
    const have = usable(state[k]);
    out[k] = packRound(target - have, it.pack); info[k] = { mu, target, have };
  }
  fridgeTrim(S, state, out, info, models);
  return { orders: out, info };
}
/** Fridge: drop the pack worth least per slot until everything fits. Mutates `out`, notes cuts in `info`. */
function fridgeTrim(S, state, out, info, models) {
  const fridgeKeys = Object.keys(S.items).filter(k => S.items[k].fridgeSlots > 0);
  const slots = () => fridgeKeys.reduce((a, k) => a + S.items[k].fridgeSlots * (usable(state[k]) + out[k]), 0);
  let guard = 200;
  while (slots() > S.global.fridgeCapacity && guard-- > 0) {
    let worst = null, wv = Infinity;
    for (const k of fridgeKeys) { if (out[k] <= 0) continue; const it = S.items[k];
      const level = usable(state[k]) + out[k] - it.pack / 2; const pmf = nbPmf(info[k].mu, models[k].r);
      let surv = 0; for (let j = Math.ceil(level); j < pmf.length; j++) surv += pmf[j];
      const v = surv * (it.price - it.cost) / it.fridgeSlots; if (v < wv) { wv = v; worst = k; } }
    if (!worst) break; out[worst] -= S.items[worst].pack; info[worst].fridgeCut = (info[worst].fridgeCut || 0) + S.items[worst].pack;
  }
}
/** Rule-of-thumb service level from the costs (newsvendor critical ratio). */
function criticalRatio(it, g) {
  const decay = Math.pow(0.5, 1 / g.comebackHalfLife);
  const churnCost = g.lostShare * g.visitsPerMonth / 30 * (it.price - it.cost) / (1 - decay);
  const under = it.price - it.cost + churnCost;
  const salvage = it.markdownPct > 0 ? it.markdownTake * it.price * (1 - it.markdownPct) : 0;
  const over = it.shelf <= 1 ? it.cost + it.disposal - salvage : it.hold + (it.cost + it.disposal) / (it.shelf + 1);
  return { churnCost, under, over, q: under / (under + over) };
}

// ---------------------------------------------------------------- backtest
/**
 * Replays a window of days with a policy. Demand each day = estimated true demand + the
 * regulars that history had already lost (so a policy that avoids sell-outs keeps them).
 * Supplier problems on the real days are applied to every policy in the same way.
 */
function backtest({ S, recon, rowsByDateItem, dates, policy, models, q, rl, startState }) {
  const keys = Object.keys(S.items);
  const state = startState ? cloneState(startState) : newState(S);
  const levels = {}; for (const k of keys) levels[k] = models[k].L;
  const out = { days: [], totals: {} };
  for (const k of keys) out.totals[k] = { profit: 0, revenue: 0, sold: 0, demand: 0, unmet: 0, waste: 0, md: 0, received: 0, soldOutDays: 0, lost: 0, cost: 0 };
  // 'habit' = the common rule of thumb: order last 7 days' average sales minus what's on hand
  const habit = (date) => { const o = {}; for (const k of keys) { const it = S.items[k]; let sum = 0, n = 0;
      for (let j = 1; j <= 7; j++) { const r = recon[k].byDate[addDays(date, -j)]; if (r) { sum += r.row.sold; n++; } }
      o[k] = packRound((n ? sum / n : 0) - usable(state[k]), it.pack); } return o; };
  let pending = policy === "habit" ? habit(dates[0]) : null;
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i]; const received = {}, demand = {};
    for (const k of keys) {
      const row = rowsByDateItem[date + "|" + k]; const rec = recon[k].byDate[date];
      const ordered = policy === "historic" ? (row ? row.ordered : 0) : (pending ? pending[k] : (row ? row.ordered : 0));
      let rcv = ordered;
      if (row && row.ordered > 0 && row.received < row.ordered) rcv = row.received === 0 ? 0 : Math.floor(ordered * row.received / row.ordered / S.items[k].pack) * S.items[k].pack;
      received[k] = rcv;
      demand[k] = rec ? rec.y + rec.lostHist : 0;
    }
    const res = simDay(state, S, received, demand);
    for (const k of keys) { const T = out.totals[k], r = res[k];
      T.profit += r.profit; T.revenue += r.revenue; T.sold += r.sold; T.demand += r.demand; T.unmet += r.unmet; T.waste += r.waste; T.md += r.md;
      T.received += r.received; T.soldOutDays += r.unmet > 0 ? 1 : 0; T.lost += r.lostAfter; T.cost += r.received * S.items[k].cost; }
    out.days.push({ date, res });
    // update the forecast level with what was just seen, then decide tomorrow's order
    for (const k of keys) { const rec = recon[k].byDate[date]; if (rec) levels[k] += 0.12 * (rec.y / models[k].base(date) - levels[k]); }
    if (i + 1 < dates.length) {
      const next = dates[i + 1];
      if (policy === "smart") pending = smartOrders({ S, state, date: next, models, q, levels }).orders;
      else if (policy === "rl") pending = rlOrders({ S, state, date: next, models, levels, rl });
      else if (policy === "habit") pending = habit(next);
      else pending = null;
    }
  }
  for (const k of keys) out.totals[k].lost /= dates.length;
  return out;
}
/** Stock on hand before the first delivery of `date`, taken from the log (carried units are treated as one day old). */
function startStateFrom(S, rowsByDateItem, date) {
  const st = newState(S);
  for (const k of Object.keys(S.items)) { const row = rowsByDateItem[date + "|" + k]; const it = S.items[k];
    if (!row || row.opening_stock == null) continue;
    const carry = Math.max(0, row.opening_stock - (row.received || 0));
    if (it.shelf > 1) st[k].stock[Math.max(0, it.shelf - 2)] = carry; }
  return st;
}
function prepareRecon(rows, S, profiles) {
  const R = reconstruct(rows, profiles); const out = {};
  for (const [k, v] of Object.entries(R)) {
    const lost = lostHistory(v.series, S.global);
    v.series.forEach((s, i) => s.lostHist = lost[i]);
    const g = S.global, last = v.series[v.series.length - 1];
    v.lostNow = lost[lost.length - 1] * Math.pow(0.5, 1 / g.comebackHalfLife) + g.lostShare * g.visitsPerMonth / 30 * Math.max(0, last.y - last.row.sold);
    out[k] = { ...v, byDate: Object.fromEntries(v.series.map(s => [s.date, s])) };
  }
  return out;
}
/** Pick each item's service level by replaying the tuning window (item on its own). */
function tuneQ({ S, recon, rowsByDateItem, dates, models }) {
  const q = {}, curves = {};
  const grid = []; for (let x = 0.30; x < 0.97; x += 0.025) grid.push(+x.toFixed(3)); grid.push(0.98, 0.99, 0.995);
  for (const k of Object.keys(S.items)) {
    const S1 = { global: S.global, items: { [k]: { ...S.items[k], subTo: "" } } };
    const r1 = { [k]: recon[k] }; const m1 = { [k]: models[k] };
    const prof = grid.map(qq => backtest({ S: S1, recon: r1, rowsByDateItem, dates, policy: "smart", models: m1, q: { [k]: qq } }).totals[k].profit);
    const smooth = prof.map((p, i) => (prof[Math.max(0, i - 1)] + p + prof[Math.min(prof.length - 1, i + 1)]) / 3);
    let bi = 0; smooth.forEach((p, i) => { if (p > smooth[bi]) bi = i; });
    q[k] = grid[bi]; curves[k] = grid.map((qq, i) => ({ q: qq, profit: prof[i] }));
  }
  return { q, curves };
}

// ---------------------------------------------------------------- reinforcement learning (tabular Q, per item)
const RL_MULTS = [0.5, 0.7, 0.85, 1.0, 1.1, 1.2, 1.3, 1.45, 1.6, 1.8, 2.1];
const RL_RATIO_EDGES = [0.15, 0.4, 0.65, 0.9, 1.15, 1.5];
const RL_DAYTYPES = ["Weekday", "Weekend", "Ramadan / holiday"];
function rlState(have, mu, info) {
  const ratio = have / Math.max(mu, 0.5); let b = 0; while (b < RL_RATIO_EDGES.length && ratio >= RL_RATIO_EDGES[b]) b++;
  const dt = info.special ? 2 : info.weekend ? 1 : 0;
  return b * 3 + dt;
}
const RL_NSTATES = (RL_RATIO_EDGES.length + 1) * 3;
/** 'Tidy' the learned table: one top-up multiplier per day type, chosen by the agent's own Q-values
    (summed over the stock levels it actually visited). Rarely seen states stop causing odd orders. */
function rlTidy(Q, visits) {
  const best = [];
  for (let dt = 0; dt < 3; dt++) {
    let ba = 0, bv = -Infinity;
    for (let a = 0; a < RL_MULTS.length; a++) {
      let v = 0, w = 0;
      for (let b = 0; b <= RL_RATIO_EDGES.length; b++) { const s = b * 3 + dt; const vis = visits[s];
        if (!vis) continue; let mx = -Infinity; for (const x of Q[s]) mx = Math.max(mx, x); v += vis * (Q[s][a] - mx); w += vis; }
      if (w && v / w > bv) { bv = v / w; ba = a; }
    }
    best.push(ba);
  }
  return best;
}
function rlOrders({ S, state, date, models, levels, rl }) {
  const out = {}, info = {}; const day = dayInfo(date);
  for (const k of Object.keys(S.items)) {
    const it = S.items[k], m = models[k]; const mu = Math.max(0.3, m.base(date) * levels[k]);
    const have = usable(state[k]); const s = rlState(have, mu, day);
    let a;
    if (rl[k].tidy) a = rl[k].tidy[day.special ? 2 : day.weekend ? 1 : 0];
    else { const Q = rl[k].Q; a = 0; for (let j = 1; j < RL_MULTS.length; j++) if (Q[s][j] > Q[s][a]) a = j; }
    out[k] = packRound(RL_MULTS[a] * mu - have, it.pack); info[k] = { mu };
  }
  fridgeTrim(S, state, out, info, models);
  return out;
}
/**
 * Train one item's agent on replayed history (with fresh random demand around the estimate).
 * opts: episodes, gamma, exploringStarts, visitAlpha, doubleQ, ensemble, seed, onProgress
 */
function trainRL({ S, item, recon, models, dates, opts }) {
  const o = Object.assign({ episodes: 1500, gamma: 0.97, exploringStarts: true, visitAlpha: true, doubleQ: true,
                            ensemble: 3, tidy: true, informedInit: true, initShare: 1.0, alpha: 0.1, epsMin: 0.05, horizon: 45, seed: 7 }, opts || {});
  const it = S.items[item], m = models[item], rec = recon[item];
  const S1 = { global: S.global, items: { [item]: { ...it, subTo: "" } } };
  const nA = RL_MULTS.length; const tables = []; const curve = new Float64Array(o.episodes);
  const decayEps = Math.pow(o.epsMin, 1 / (o.episodes * 0.8));
  // rough daily reward if half the margin is earned: used only to set the starting Q-values
  const meanMuRev = o.initShare * (it.price - it.cost) / Math.max(1, it.price) * dates.reduce((a, d) => a + m.base(d), 0) / dates.length;
  for (let e = 0; e < o.ensemble; e++) {
    const rand = rng(o.seed * 1000 + e * 17 + item.length);
    // Start every Q-value at a realistic long-run value instead of 0. A table of zeros makes rarely
    // visited situations look terrible, so the agent avoids actions that lead there (pessimism bias).
    const q0 = o.informedInit ? meanMuRev / (1 - o.gamma) : 0;
    const QA = Array.from({ length: RL_NSTATES }, () => new Float64Array(nA).fill(q0));
    const QB = Array.from({ length: RL_NSTATES }, () => new Float64Array(nA).fill(q0));
    const N = Array.from({ length: RL_NSTATES }, () => new Float64Array(nA));
    let eps = 1;
    for (let ep = 0; ep < o.episodes; ep++) {
      const startI = Math.floor(rand() * Math.max(1, dates.length - o.horizon - 1));
      const st = newState(S1); let level = m.L;
      if (o.exploringStarts) { const mu0 = m.base(dates[startI]); for (let a = 0; a < it.shelf; a++) st[item].stock[a] = Math.floor(rand() * mu0 * 1.6 / it.shelf);
                               st[item].lost = rand() < 0.5 ? 0 : rand() * 0.15 * mu0; }
      let total = 0;
      let date = dates[startI]; let mu = Math.max(0.3, m.base(date) * level);
      let s = rlState(usable(st[item]), mu, dayInfo(date));
      for (let h = 0; h < o.horizon; h++) {
        const Qs = o.doubleQ ? QA[s].map((v, j) => v + QB[s][j]) : QA[s];
        let a; if (o.fixedAction != null) a = o.fixedAction; else if (rand() < eps) a = Math.floor(rand() * nA); else { a = 0; for (let j = 1; j < nA; j++) if (Qs[j] > Qs[a]) a = j; }
        const order = packRound(RL_MULTS[a] * mu - usable(st[item]), it.pack);
        let rcv = order; const u = rand();
        if (u < S.global.supplierMissP) rcv = 0; else if (u < S.global.supplierMissP + S.global.supplierShortP) rcv = Math.floor(order * S.global.supplierShortFrac / it.pack) * it.pack;
        const recDay = rec.byDate[date]; const base = recDay ? recDay.y + recDay.lostHist : m.base(date);
        const dem = nbSample(Math.max(0.3, base), Math.max(m.r * 2, 8), rand);   // a little extra noise around history
        const r = simDay(st, S1, { [item]: rcv }, { [item]: dem })[item];
        const reward = r.profit / Math.max(1, it.price);          // scale-free reward
        total += r.profit;
        const ni = Math.min(startI + h + 1, dates.length - 1); const nd = dates[ni];
        level += 0.12 * ((recDay ? recDay.y : base) / Math.max(0.3, m.base(date)) - level);
        const nmu = Math.max(0.3, m.base(nd) * level);
        const s2 = rlState(usable(st[item]), nmu, dayInfo(nd));
        N[s][a]++; const alpha = o.visitAlpha ? 1 / Math.pow(N[s][a], 0.6) : o.alpha;
        if (o.doubleQ) {
          if (rand() < 0.5) { let b = 0; for (let j = 1; j < nA; j++) if (QA[s2][j] > QA[s2][b]) b = j; QA[s][a] += alpha * (reward + o.gamma * QB[s2][b] - QA[s][a]); }
          else { let b = 0; for (let j = 1; j < nA; j++) if (QB[s2][j] > QB[s2][b]) b = j; QB[s][a] += alpha * (reward + o.gamma * QA[s2][b] - QB[s][a]); }
        } else { let mx = -Infinity; for (let j = 0; j < nA; j++) mx = Math.max(mx, QA[s2][j]); QA[s][a] += alpha * (reward + o.gamma * mx - QA[s][a]); }
        s = s2; date = nd; mu = nmu;
      }
      curve[ep] += total / o.horizon / o.ensemble;
      eps = Math.max(o.epsMin, eps * decayEps);
    }
    tables.push({ QA, QB, N });
  }
  const Q = Array.from({ length: RL_NSTATES }, (_, s) => Array.from({ length: nA }, (_, a) =>
    tables.reduce((acc, t) => acc + (o.doubleQ ? (t.QA[s][a] + t.QB[s][a]) / 2 : t.QA[s][a]), 0) / tables.length));
  const visits = Array.from({ length: RL_NSTATES }, (_, s) => tables.reduce((acc, t) => acc + t.N[s].reduce((x, y) => x + y, 0), 0));
  return { Q, curve: Array.from(curve), visits, opts: o, tidy: o.tidy ? rlTidy(Q, visits) : null };
}

// ---------------------------------------------------------------- expected outcome of one order (for tonight's card)
function orderOutlook(it, mu, r, available, profile) {
  const pmf = nbPmf(mu, r); let pOut = 0, eSold = 0;
  for (let k = 0; k < pmf.length; k++) { eSold += pmf[k] * Math.min(k, available); if (k > available) pOut += pmf[k]; }
  const eLeft = available - eSold;
  const soldOutAt = available < mu ? hourAtShare(profile, available / mu) : null;
  return { pOut, eSold, eLeft, soldOutAt, lo: nbQuantile(mu, r, 0.1), hi: nbQuantile(mu, r, 0.9) };
}

root.Engine = { DAY, parseDate, fmt, addDays, dowOf, DOW_NAMES, dayInfo, CALENDAR, rng, nbPmf, nbQuantile, nbTailMean,
  DEFAULT_SETTINGS, defaultItemSettings, GENERIC_PROFILE, parseCSV, toCSV, cleanRecords, cumShare, hourAtShare, parseClock, clock,
  fitModel, reconstruct, prepareRecon, lostHistory, forecastBacktest, newState, cloneState, usable, simDay, smartOrders,
  criticalRatio, backtest, tuneQ, startStateFrom, fridgeTrim, RL_MULTS, RL_RATIO_EDGES, RL_NSTATES, RL_DAYTYPES, rlState, rlTidy, rlOrders, trainRL, orderOutlook, packRound };
})(typeof window !== "undefined" ? window : globalThis);
