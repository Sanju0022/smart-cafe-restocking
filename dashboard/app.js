"use strict";
const E = window.Engine;
const SAMPLE = JSON.parse(document.getElementById("sample-data").textContent);
const $ = id => document.getElementById(id);
const fmtN = (x, d = 0) => (x == null || !isFinite(x) ? "–" : Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtAED = x => (x < 0 ? "−" : "") + "AED " + fmtN(Math.abs(x));
const pct = (x, d = 0) => (x == null || !isFinite(x) ? "–" : fmtN(100 * x, d) + "%");
const signed = (x, f = fmtN) => (x > 0 ? "+" : x < 0 ? "−" : "") + f(Math.abs(x));
const sAED = x => signed(x, v => "AED " + fmtN(v));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const prettyDate = s => new Date(E.parseDate(s)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = s => new Date(E.parseDate(s)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = s => prettyDate(s) + " " + s.slice(0, 4);
const andList = a => a.length <= 1 ? (a[0] || "") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const FULL_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SERIES = ["--s1", "--s2", "--s3", "--s4", "--rl", "--hist"];
const EMOJI = { croissant: "🥐", sandwich: "🥪", juice: "🧃", milk: "🥛" };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const reduceMotion = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
const tell = (id, punch, text) => { const el = $(id); if (el) el.innerHTML = `<span class="k">What this is telling you</span><b>${punch}</b><span>${text}</span>`; };

const App = {
  source: "sample", fileName: null, baseRows: [], warnings: [], rawInfo: null, logDocs: {}, plans: {},
  profiles: SAMPLE.profiles, S: null, view: "overview", fcItem: null, charts: {},
  rl: null, rlSig: null, rlOpts: { exploringStarts: true, visitAlpha: true, doubleQ: true, informedInit: true, ensemble: 3, tidy: true, episodes: 1500 },
  db: null, user: null, canWrite: null, downloads: null, stockInputs: {}, planDate: null, planDateAuto: true, computed: null,
  plan: "smart", items: null, period: "all", learn: false,
  whatif: { shift: 0, lost: null, q: null }, live: { i: 0, playing: false, timer: null, speed: 2 },
};

// ------------------------------------------------------------ per-viewer conveniences
const SKEY = () => "scr-settings-v1:" + (App.source === "sample" ? "sample" : App.fileName);
function loadSettings() {
  let saved = null; try { saved = JSON.parse(localStorage.getItem(SKEY()) || "null"); } catch (e) { saved = null; }
  const base = JSON.parse(JSON.stringify(E.DEFAULT_SETTINGS));
  if (App.source !== "sample") base.items = {};
  App.S = saved && saved.global ? { global: { ...base.global, ...saved.global }, items: { ...base.items, ...saved.items } } : base;
}
function saveSettings() { try { localStorage.setItem(SKEY(), JSON.stringify(App.S)); } catch (e) { /* storage unavailable */ } }
function saveView() { try { localStorage.setItem("scr-view-v1", JSON.stringify({ plan: App.plan, period: App.period, learn: App.learn })); } catch (e) { /* ignore */ } }
function loadView() { try { const v = JSON.parse(localStorage.getItem("scr-view-v1") || "null"); if (v) { App.plan = v.plan || "smart"; App.period = v.period || "all"; App.learn = !!v.learn; } } catch (e) { /* ignore */ } }

// ------------------------------------------------------------ data
const RAW_COLS = ["opening_stock", "ordered", "received", "sold_markdown", "wasted", "closing_stock", "sold_out_time", "unit_price", "unit_cost"];
function loadCSVText(text) {
  const { header, records } = E.parseCSV(text);
  const res = E.cleanRecords(records);
  const missing = {};
  for (const c of RAW_COLS) {
    if (!header.includes(c)) { missing[c] = { present: false, n: records.length }; continue; }
    let n = 0, base = 0;
    for (const r of records) {
      if (c === "sold_out_time") { const so = header.includes("sold_out") ? r.sold_out === "1" : (r.closing_stock === "0" && (r.wasted || "0") === "0" && (r.sold_markdown || "0") === "0" && +r.sold > 0); if (!so) continue; base++; if (!r[c]) n++; }
      else { base++; if (r[c] === "" || r[c] == null) n++; }
    }
    missing[c] = { present: true, n, base };
  }
  const dup = records.length - new Set(records.map(r => r.date + "|" + r.item)).size;
  const skipped = Number((res.warnings.find(w => /skipped/.test(w)) || "").match(/^\d+/)?.[0] || 0);
  return { ...res, info: { header, nRecords: records.length, missing, dup, skipped } };
}
function mergedRows() {
  const logRows = [];
  for (const [date, doc] of Object.entries(App.logDocs)) for (const [item, v] of Object.entries(doc.items || {})) {
    if (v == null || v.sold == null || v.sold === "") continue; logRows.push({ date, item, ...v });
  }
  const logged = new Set(logRows.map(r => r.date + "|" + r.item));
  const clean = E.cleanRecords(logRows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? "" : String(v)])))).rows;
  return App.baseRows.filter(r => !logged.has(r.date + "|" + r.item)).concat(clean)
    .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.item < b.item ? -1 : 1);
}
function activeSettings(rows) {
  const keys = [...new Set(rows.map(r => r.item))];
  for (const k of keys) if (!App.S.items[k]) App.S.items[k] = E.defaultItemSettings(k, rows.filter(r => r.item === k));
  const items = {}; for (const k of keys) items[k] = App.S.items[k];
  for (const k of keys) if (items[k].subTo && !items[items[k].subTo]) items[k] = { ...items[k], subTo: "" };
  return { global: App.S.global, items };
}
function profilesFor(keys) { const p = {}; for (const k of keys) p[k] = App.profiles[k] || { normal: E.GENERIC_PROFILE, ramadan: E.GENERIC_PROFILE }; return p; }

// ------------------------------------------------------------ the main computation
function computeAll() {
  const rows = mergedRows();
  const S = activeSettings(rows); const keys = Object.keys(S.items);
  const profiles = profilesFor(keys);
  const rowsBy = Object.fromEntries(rows.map(r => [r.date + "|" + r.item, r]));
  const dates = [...new Set(rows.map(r => r.date))].sort();
  const recon = E.prepareRecon(rows, S, profiles);
  const H = Math.max(14, Math.min(S.global.holdoutDays, Math.floor(dates.length / 3)));
  const hold = dates.slice(-H); const pre = dates.filter(d => d < hold[0]); const tuneDates = pre.slice(-180);
  const reconTrain = E.prepareRecon(rows.filter(r => r.date < hold[0]), S, profiles);
  const modelsTrain = Object.fromEntries(keys.map(k => [k, reconTrain[k].model]));
  const modelsLive = Object.fromEntries(keys.map(k => [k, recon[k].model]));
  const tune = E.tuneQ({ S, recon: reconTrain, rowsByDateItem: rowsBy, dates: tuneDates, models: modelsTrain });
  const tuneLive = E.tuneQ({ S, recon, rowsByDateItem: rowsBy, dates: dates.slice(-180), models: modelsLive });
  const ruleQ = Object.fromEntries(keys.map(k => [k, Math.min(0.995, E.criticalRatio(S.items[k], S.global).q)]));
  const start = E.startStateFrom(S, rowsBy, hold[0]);
  const run = (policy, q, rl) => E.backtest({ S, recon, rowsByDateItem: rowsBy, dates: hold, policy, models: modelsTrain, q, rl, startState: start });
  const hasOrders = rows.some(r => r.ordered != null && r.ordered > 0);
  PLANS.historic[0] = hasOrders ? "Your actual orders" : "Habit: last week's average";
  const bt = { historic: run(hasOrders ? "historic" : "habit"), smart: run("smart", tune.q), rule: run("smart", ruleQ) };
  const sig = signature(rows, S);
  if (App.rl && App.rlSig === sig) bt.rl = run("rl", null, App.rl);
  const fc = {}; for (const k of keys) fc[k] = E.forecastBacktest(recon[k].series, Math.min(56, Math.floor(recon[k].series.length / 4)));
  App.computed = { hasOrders, rows, S, keys, profiles, rowsBy, dates, recon, hold, pre, tuneDates, reconTrain, modelsTrain, modelsLive, tune, tuneLive, ruleQ, start, bt, fc, sig };
  if (!App.items) App.items = new Set(keys);
  for (const k of [...App.items]) if (!keys.includes(k)) App.items.delete(k);
  if (!App.items.size) keys.forEach(k => App.items.add(k));
  if (!App.fcItem || !keys.includes(App.fcItem)) App.fcItem = keys[0];
  const last = dates[dates.length - 1];
  if (!App.planDate || App.planDateAuto) { App.planDate = E.addDays(last, 1); resetStockDefaults(); }
  for (const k of keys) if (!App.stockInputs[k]) App.stockInputs[k] = { total: 0, lastDay: 0 };
  publishMetrics();
}
function signature(rows, S) { return rows.length + "|" + rows[rows.length - 1]?.date + "|" + JSON.stringify(S); }

let busyTimer = null;
function recompute(opts = {}) {
  $("busy").hidden = false; clearTimeout(busyTimer);
  busyTimer = setTimeout(() => {
    try { stopLive(); computeAll(); renderAll(); if (opts.trainRL) trainRL(); }
    catch (e) { console.error(e); showAlert("crit", "Something in the data stopped the calculation: " + e.message); }
    $("busy").hidden = true;
  }, opts.delay ?? 30);
}

// ------------------------------------------------------------ shared helpers
const sel = () => App.computed.keys.filter(k => App.items.has(k));
const itemColor = k => cssVar(SERIES[App.computed.keys.indexOf(k) % SERIES.length]);
const shortName = k => App.computed.S.items[k].name.split(" ").slice(0, 2).join(" ");
const swatch = k => `<span class="swatch" style="background:${itemColor(k)}"></span>`;
const PLANS = { historic: ["Your actual orders", "--hist"], smart: ["Forecast plan", "--smart"], rl: ["AI agent (RL)", "--rl"], rule: ["Rule of thumb", "--hist"] };
function totalsOf(bt, keys) { const T = { profit: 0, waste: 0, received: 0, unmet: 0, demand: 0, soldOutDays: 0, lost: 0, sold: 0, revenue: 0 };
  for (const k of keys) { const t = bt.totals[k]; if (!t) continue; for (const f in T) T[f] += t[f]; } return T; }
function dailyDiff(a, b, keys) { return a.days.map((d, i) => keys.reduce((s, k) => s + d.res[k].profit - b.days[i].res[k].profit, 0)); }
/** 95% range of the monthly gain, by resampling 7-day blocks of days (keeps weekly patterns together). */
function bootstrap(diffs, n = 1500) {
  const rand = E.rng(20261020); const L = diffs.length, B = Math.min(7, L); const nb = Math.ceil(L / B); const out = [];
  for (let s = 0; s < n; s++) { let sum = 0, cnt = 0;
    for (let b = 0; b < nb; b++) { const st = Math.floor(rand() * (L - B + 1)); for (let j = 0; j < B && cnt < L; j++) { sum += diffs[st + j]; cnt++; } }
    out.push(sum / cnt * 30); }
  out.sort((x, y) => x - y);
  return { mean: diffs.reduce((a, b) => a + b, 0) / L * 30, lo: out[Math.floor(0.025 * n)], hi: out[Math.floor(0.975 * n)] };
}
const planAvail = p => !!App.computed.bt[p];
const baseName = () => App.computed.hasOrders ? "your actual orders" : "the last-week habit";
const activePlan = () => (App.plan === "rl" && !planAvail("rl")) ? "smart" : App.plan;
function periodSeries(k) {
  const s = App.computed.recon[k].series; if (App.period === "all") return s;
  const n = +App.period; const cut = E.addDays(App.computed.dates[App.computed.dates.length - 1], -n + 1); return s.filter(x => x.date >= cut);
}
const periodLabel = () => ({ all: "whole history", 365: "last 12 months", 180: "last 6 months", 90: "last 90 days" })[App.period];
function countUp(root) {
  root.querySelectorAll("[data-to]").forEach(el => {
    const to = +el.dataset.to, f = el.dataset.fmt || "n", d = +(el.dataset.dec || 0);
    const show = v => el.textContent = (f === "aed" ? sAED(v) : f === "pct" ? (v <= 0 ? "−" : "+") + fmtN(Math.abs(v), d) + "%" : fmtN(v, d));
    if (reduceMotion()) return show(to);
    const t0 = performance.now(), dur = 900;
    const step = t => { const p = Math.min(1, (t - t0) / dur); show(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
let toastT = null;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
function showAlert(kind, msg) { $("data-alerts").insertAdjacentHTML("afterbegin", `<div class="note ${kind}" style="margin-bottom:10px">${esc(msg)}</div>`); }

// charts
function chartTheme() { return { muted: cssVar("--ink-3"), grid: cssVar("--grid"), font: cssVar("--body") }; }
function deepMerge(a, b) { const o = Array.isArray(a) ? a.slice() : { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a[k] && typeof a[k] === "object" ? deepMerge(a[k], b[k]) : b[k]; return o; }
function makeChart(id, config) {
  if (!window.Chart || !$(id)) return null;
  if (App.charts[id]) App.charts[id].destroy();
  const T = chartTheme(); Chart.defaults.font.family = T.font; Chart.defaults.color = T.muted;
  const base = { responsive: true, maintainAspectRatio: false, animation: reduceMotion() ? false : { duration: 500 }, interaction: { mode: "index", intersect: false },
    plugins: { legend: { display: false }, tooltip: { backgroundColor: cssVar("--ink"), titleColor: cssVar("--bg"), bodyColor: cssVar("--bg"), padding: 10, boxPadding: 4 } },
    scales: { x: { grid: { display: false }, ticks: { color: T.muted, maxRotation: 0, autoSkipPadding: 14 }, border: { color: T.grid } },
              y: { grid: { color: T.grid }, ticks: { color: T.muted }, border: { display: false } } } };
  App.charts[id] = new Chart($(id), { ...config, options: deepMerge(base, config.options || {}) });
  return App.charts[id];
}
const withAlpha = (hex, a) => { const h = hex.replace("#", ""); const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
function gotoForecast(k) { App.fcItem = k; renderForecast(); showView("forecast"); }

// ------------------------------------------------------------ rendering
function renderAll() {
  renderHeader(); renderRail(); renderOverview(); renderEDA(); renderForecast(); renderAI(); renderScore(); renderTuning();
  renderSummary(); renderWhatIf(); renderOrderForm(); renderOrder(); renderLive(); renderInsights(); renderLog(); renderSettings(); renderData(); renderGlossary();
}
function renderSelected() { // filter changes: everything except forms
  renderOverview(); renderEDA(); renderForecast(); renderAI(); renderScore(); renderTuning(); renderSummary(); renderOrder(); renderLive(); renderInsights();
}
function renderHeader() {
  const C = App.computed; const d0 = C.dates[0], d1 = C.dates[C.dates.length - 1]; const nLog = Object.keys(App.logDocs).length;
  $("data-chip-text").textContent = (App.source === "sample" ? "Sample data · Dubai café" : App.fileName) + ` · ${longDate(d0)} – ${longDate(d1)}` + (nLog ? ` · ${nLog} logged day${nLog > 1 ? "s" : ""}` : "");
  $("btn-sample").hidden = App.source === "sample";
  const box = $("data-alerts"); box.innerHTML = "";
  if (App.source === "sample") box.innerHTML = `<div class="note" style="margin-bottom:16px">You're looking at <b>sample data</b>: a generated sales history for a Dubai café with four perishables (Jan 2025 – Oct 2026). Upload your own sales CSV to replace it; the <a href="#data" data-go="data">Your data</a> tab shows the format.</div>`;
  for (const w of App.warnings) box.insertAdjacentHTML("beforeend", `<div class="note warn" style="margin-bottom:10px">${esc(w)}</div>`);
  if (!C.hasOrders) box.insertAdjacentHTML("beforeend", `<div class="note warn" style="margin-bottom:10px">Your file has no "ordered" column, so your real orders can't be replayed. Plans are compared with a common habit instead: ordering last week's average sales.</div>`);
  box.querySelectorAll("[data-go]").forEach(a => a.addEventListener("click", ev => { ev.preventDefault(); showView(a.dataset.go); }));
}
function renderRail() {
  const C = App.computed;
  $("f-items").innerHTML = C.keys.map(k => `<button class="ichip" aria-pressed="${App.items.has(k)}" data-k="${k}">${swatch(k)}${esc(shortName(k))}</button>`).join("");
  $("f-items").querySelectorAll("button").forEach(b => b.onclick = () => { const k = b.dataset.k;
    if (App.items.has(k) && App.items.size === 1) { toast("Keep at least one item selected"); return; }
    App.items.has(k) ? App.items.delete(k) : App.items.add(k); b.setAttribute("aria-pressed", String(App.items.has(k)));
    if (!App.items.has(App.fcItem)) App.fcItem = sel()[0]; stopLive(); renderSelected(); });
  $("f-plan").value = App.plan; $("f-plan").querySelector('option[value="rl"]').textContent = planAvail("rl") ? "AI agent (RL)" : "AI agent (RL) · training…";
  $("f-period").value = App.period; $("f-learn").checked = App.learn; document.body.classList.toggle("learning", App.learn);
}

// ------------------------------------------------------------ overview
function renderOverview() {
  const C = App.computed, K = sel(), H = C.hold.length, P = activePlan();
  const h = totalsOf(C.bt.historic, K);
  if (P === "historic") {
    $("ov-kpis").innerHTML = `
      <div><div class="label"><span class="ico">💰</span>Profit, your orders</div><div class="big" data-to="${h.profit / H * 30}" data-fmt="n">0</div><div class="sub">AED per month, replay of ${H} days</div></div>
      <div><div class="label"><span class="ico">🚪</span>Customers turned away</div><div class="big" data-to="${h.unmet}">0</div><div class="sub">${pct(h.unmet / Math.max(1, h.demand), 1)} of demand</div></div>
      <div><div class="label"><span class="ico">🗑️</span>Units thrown away</div><div class="big" data-to="${h.waste}">0</div><div class="sub">${pct(h.waste / Math.max(1, h.received), 1)} of deliveries</div></div>
      <div><div class="label"><span class="ico">🧍</span>Regulars staying away</div><div class="big" data-to="${h.lost}" data-dec="1">0</div><div class="sub">per day, after sell-outs</div></div>`;
  } else {
    const s = totalsOf(C.bt[P], K); const ci = bootstrap(dailyDiff(C.bt[P], C.bt.historic, K));
    const ch = (a, b) => b > 0 ? 100 * (a - b) / b : 0;
    const chTile = (lab, ico, a, b, unit, H2) => b >= 20 ? `<div><div class="label"><span class="ico">${ico}</span>${lab}</div><div class="big" data-to="${ch(a, b)}" data-fmt="pct">0</div><div class="sub">${fmtN(b)} → ${fmtN(a)} ${unit}</div></div>`
      : `<div><div class="label"><span class="ico">${ico}</span>${lab}</div><div class="big">${signed(a - b)}</div><div class="sub">${fmtN(b)} → ${fmtN(a)} ${unit}</div></div>`;
    $("ov-kpis").innerHTML = `
      <div><div class="label"><span class="ico">💰</span>Extra profit: ${esc(PLANS[P][0])}</div><div class="big ${ci.mean >= 0 ? "up" : "down"}" data-to="${ci.mean}" data-fmt="aed">0</div><div class="sub">a month · 95% range ${sAED(ci.lo)} to ${sAED(ci.hi)}</div></div>
      ${chTile("Customers turned away", "🚪", s.unmet, h.unmet, `in ${H} days`)}
      ${chTile("Units thrown away", "🗑️", s.waste, h.waste, "units")}
      <div><div class="label"><span class="ico">🧍</span>Regulars staying away</div><div class="big">${fmtN(h.lost, 1)} → ${fmtN(s.lost, 1)}</div><div class="sub">per day, after sell-outs</div></div>`;
  }
  countUp($("ov-kpis"));
  // best plan, chosen from the numbers
  const cands = ["historic", "smart", "rl"].filter(planAvail).map(p => ({ p, profit: totalsOf(C.bt[p], K).profit })).sort((a, b) => b.profit - a.profit);
  const best = cands[0]; const gain = best.profit - h.profit; const ciB = best.p === "historic" ? null : bootstrap(dailyDiff(C.bt[best.p], C.bt.historic, K));
  $("ov-best").innerHTML = `<span class="medal">🏆</span><div><span class="label">Best plan in the ${H}-day replay</span><br><b>${PLANS[best.p][0]}</b></div>
    <div class="ink2" style="font-size:.9rem">${best.p === "historic" ? "Your own orders did best on these items." : `${sAED(gain / H * 30)} a month more than ${baseName()} (95% range ${sAED(ciB.lo)} to ${sAED(ciB.hi)}). ${cands.length > 2 ? `Runner-up: ${PLANS[cands[1].p][0]} (${sAED((cands[1].profit - h.profit) / H * 30)}).` : planAvail("rl") ? "" : "The AI agent joins once it finishes training."}`}</div>`;
  const hero = document.querySelector("#view-overview .hero p");
  if (hero) hero.textContent = App.source === "sample" ? "Every evening the café orders croissants, sandwiches, juice and milk for the next day. Order too much and it goes in the bin. Order too little and customers walk out, and some regulars stop coming. This dashboard learns the café's demand from its sales history and recommends tonight's order."
    : `Every evening the café orders its fresh items (${andList(C.keys.map(k => shortName(k).toLowerCase()))}) for the next day. Order too much and it goes in the bin. Order too little and customers walk out, and some regulars stop coming. This dashboard learns the café's demand from its sales history and recommends tonight's order.`;
  // findings
  const f = [];
  let soDays = 0, days = 0, turned = 0, missed = 0;
  for (const k of K) { const s = C.recon[k].series.slice(-90); for (const x of s) { days++; if (x.row.sold_out) soDays++; const u = Math.max(0, x.y - x.row.sold); turned += u; missed += u * C.S.items[k].price; } }
  const anySO = K.some(k => C.recon[k].series.some(x => x.row.sold_out));
  if (!anySO) f.push(["🚪", "Your file doesn't show sell-outs", "Add closing_stock (and ideally the time you sold out) to see how many customers left empty-handed. Until then, demand is assumed to equal sales, which understates busy days."]);
  else f.push(["🚪", `You ran out on ${pct(soDays / Math.max(1, days))} of item-days`, `In the last 90 days about ${fmtN(turned)} customers wanted something that was gone, roughly ${fmtAED(missed)} of sales. Sales records hide this, because a sold-out day looks like a quiet day.`]);
  let big = null;
  for (const k of K) { const m = C.recon[k].model; const cands2 = m.dow.map((v, i) => [FULL_DAYS[i] + "s", v]).concat([["Ramadan", m.ram], ["Eid", m.eid]]);
    for (const [lab, v] of cands2) if (!big || Math.abs(v - 1) > Math.abs(big.v - 1)) big = { k, lab, v }; }
  if (big) f.push(["📅", `${big.lab}: ${shortName(big.k).toLowerCase()} demand ${big.v >= 1 ? "+" : "−"}${pct(Math.abs(big.v - 1))}`, `The calendar is the strongest pattern in the data. Ordering the same amount every day ignores it, so the forecast adjusts for weekdays, Ramadan, Eid and public holidays.`]);
  const cr = K.map(k => E.criticalRatio(C.S.items[k], C.S.global)); const under = cr.reduce((a, c) => a + c.under, 0) / cr.length, over = cr.reduce((a, c) => a + c.over, 0) / cr.length;
  f.push(["⚖️", `A turned-away customer costs about ${fmtAED(under)}; a leftover about ${fmtAED(over)}`, `That gap is why the best plans keep a safety buffer. Running out costs the sale and some of the customer's future visits, so it is worth carrying a little extra.`]);
  $("ov-findings").innerHTML = f.map(([e, b, t]) => `<div class="finding"><span class="emo">${e}</span><b>${b}</b><span class="ink2 small">${t}</span></div>`).join("");
  const steps = [["📝", "Log the day", "Sales, leftovers, waste and the time you sold out."], ["🔍", "Find hidden demand", "Estimate how many customers came after you ran out."],
    ["📈", "Forecast tomorrow", "Weekday, season, Ramadan, Eid, recent weeks, lost regulars."], ["🎯", "Pick the stock level", "Tuned on your history: how often stock should be enough."],
    ["🧪", "Prove it in a replay", "Re-run the last 90 days with each plan and compare."]];
  $("ov-steps").innerHTML = steps.map(([e, b, t], i) => `<div class="step"><span class="n">${e} STEP ${i + 1}</span><b>${b}</b><span>${t}</span></div>`).join("");
}

// ------------------------------------------------------------ EDA
function pearson(a, b) { const n = a.length; if (n < 3) return 0; const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
  let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; } return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0; }
function renderEDA() {
  const C = App.computed, K = sel(); const info = App.rawInfo || { missing: {}, dup: 0, skipped: 0, nRecords: C.rows.length };
  const rows = C.rows.filter(r => App.items.has(r.item));
  const cut = App.period === "all" ? C.dates[0] : E.addDays(C.dates[C.dates.length - 1], -(+App.period) + 1);
  const pr = rows.filter(r => r.date >= cut); const days = new Set(pr.map(r => r.date)).size;
  const so = pr.filter(r => r.sold_out).length, soT = pr.filter(r => r.sold_out && E.parseClock(r.sold_out_time) != null).length;
  const sup = pr.filter(r => r.ordered > 0 && r.received < r.ordered).length;
  $("eda-range").textContent = `${periodLabel()} · ${longDate(cut < C.dates[0] ? C.dates[0] : cut)} – ${longDate(C.dates[C.dates.length - 1])}`;
  $("eda-tiles").innerHTML = `
    <div><div class="label">📄 Rows</div><div class="big">${fmtN(pr.length)}</div><div class="sub">${fmtN(days)} days × ${K.length} item${K.length > 1 ? "s" : ""}</div></div>
    <div><div class="label">🚪 Sold-out item-days</div><div class="big">${pct(so / Math.max(1, pr.length))}</div><div class="sub">${fmtN(so)} rows; time noted on ${pct(soT / Math.max(1, so))}</div></div>
    <div><div class="label">🚚 Supplier problems</div><div class="big">${fmtN(sup)}</div><div class="sub">deliveries short or missing</div></div>
    <div><div class="label">🧹 Cleaning</div><div class="big">${fmtN(info.skipped + info.dup)}</div><div class="sub">${fmtN(info.skipped)} unreadable rows skipped, ${fmtN(info.dup)} duplicates</div></div>`;
  const how = { opening_stock: "Not needed; the replay starts from the logged stock", ordered: "Filled from 'received' when missing", received: "Assumed equal to 'ordered'", sold_markdown: "Treated as 0", wasted: "Treated as 0",
    closing_stock: "Used to spot sell-out days", sold_out_time: "Hidden demand estimated statistically instead", unit_price: "Price taken from Settings", unit_cost: "Cost taken from Settings" };
  $("eda-missing").innerHTML = `<table><thead><tr><th>Column</th><th class="r">Missing</th><th>How it's handled</th></tr></thead><tbody>${RAW_COLS.map(c => { const m = info.missing[c] || { present: true, n: 0, base: 1 };
    return `<tr><td><code>${c}</code></td><td class="r num">${!m.present ? "column absent" : c === "sold_out_time" ? `${fmtN(m.n)} of ${fmtN(m.base)} sell-out days` : `${fmtN(m.n)} (${pct(m.n / Math.max(1, m.base), 1)})`}</td><td class="wrap">${m.present && m.n === 0 ? "Complete" : how[c]}</td></tr>`; }).join("")}</tbody></table>`;
  const mt = info.missing.sold_out_time;
  tell("tell-quality", `The data is usable as it is; ${mt && mt.present ? pct(mt.n / Math.max(1, mt.base)) : "all"} of sell-out days have no time noted.`, `${info.skipped ? `Only ${fmtN(info.skipped)} unreadable rows had to be skipped.` : "No rows had to be thrown out."} The main gap is the missing sell-out times; those days get a statistical estimate, which is less exact. Writing down the time you run out fixes this for free.`);
  // histograms
  $("eda-hists").innerHTML = K.map(k => `<div><div class="legend" style="margin-bottom:4px"><span>${swatch(k)}${esc(C.S.items[k].name)}</span></div><div class="chart-box tiny"><canvas id="hist-${k}" aria-label="Demand distribution ${esc(C.S.items[k].name)}"></canvas></div></div>`).join("");
  let cvBest = null;
  for (const k of K) {
    const ys = periodSeries(k).map(s => s.y); if (!ys.length) continue;
    const mx = Math.max(...ys), w = Math.max(1, Math.ceil(mx / 14)); const bins = Array(Math.ceil((mx + 1) / w)).fill(0); ys.forEach(y => bins[Math.floor(y / w)]++);
    const mean = ys.reduce((a, b) => a + b, 0) / ys.length, sd = Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / ys.length);
    if (!cvBest || sd / mean > cvBest.cv) cvBest = { k, cv: sd / mean, mean, sd };
    makeChart("hist-" + k, { type: "bar", data: { labels: bins.map((_, i) => `${i * w}–${i * w + w - 1}`), datasets: [{ label: "Days", data: bins, backgroundColor: itemColor(k), borderRadius: 3, borderSkipped: "start", barPercentage: 0.92, categoryPercentage: 0.92 }] },
      options: { scales: { x: { ticks: { maxTicksLimit: 5 } }, y: { ticks: { maxTicksLimit: 4 } } }, onClick: () => gotoForecast(k),
        plugins: { tooltip: { callbacks: { title: it => `${it[0].label} customers`, label: c => `${c.raw} days` } } } } });
  }
  if (cvBest) tell("tell-hist", `${esc(shortName(cvBest.k))} is the hardest to predict: a typical day is ${fmtN(cvBest.mean)} customers, give or take ${fmtN(cvBest.sd)}.`, `The wider a histogram, the more the item swings from day to day, and the bigger the safety buffer it needs. Click a chart to open that item's forecast.`);
  // balance
  const cols = { so: cssVar("--crit"), waste: cssVar("--waste"), ok: cssVar("--good") };
  let worst = null;
  $("eda-balance").innerHTML = K.map(k => { const r = pr.filter(x => x.item === k); const n = Math.max(1, r.length);
    const a = r.filter(x => x.sold_out).length, w = r.filter(x => !x.sold_out && x.wasted > 0).length, o = r.length - a - w;
    if (!worst || a / n > worst.v) worst = { k, v: a / n };
    return `<div class="row"><span class="policy-key">${swatch(k)}${esc(shortName(k))}</span><div class="stackbar" title="Sold out ${a}, leftovers thrown ${w}, other ${o}"><span style="width:${100 * a / n}%;background:${cols.so}"></span><span style="width:${100 * w / n}%;background:${cols.waste}"></span><span style="width:${100 * o / n}%;background:${cols.ok}"></span></div></div>`; }).join("");
  $("eda-balance-legend").innerHTML = `<span><i class="box" style="background:${cols.so}"></i>Sold out</span><span><i class="box" style="background:${cols.waste}"></i>Leftovers thrown away</span><span><i class="box" style="background:${cols.ok}"></i>Neither</span>`;
  if (worst) tell("tell-balance", `${esc(shortName(worst.k))} sells out on ${pct(worst.v)} of days.`, `Red is days customers left empty-handed; amber is days stock went in the bin. A good plan keeps both small, accepting a little amber to avoid red, because red costs more.`);
  // weekday
  $("eda-week-legend").innerHTML = K.map(k => `<span><i style="background:${itemColor(k)}"></i>${esc(shortName(k))}</span>`).join("");
  const wk = {};
  for (const k of K) { const s = periodSeries(k); const sum = Array(7).fill(0), cnt = Array(7).fill(0); s.forEach(x => { const d = E.dowOf(x.date); sum[d] += x.y; cnt[d]++; });
    wk[k] = sum.map((v, i) => cnt[i] ? +(v / cnt[i]).toFixed(1) : null); }
  const tot = Array(7).fill(0); K.forEach(k => wk[k].forEach((v, i) => tot[i] += v || 0)); const di = tot.indexOf(Math.max(...tot)), lo = tot.indexOf(Math.min(...tot));
  makeChart("eda-week", { type: "line", data: { labels: E.DOW_NAMES, datasets: K.map(k => ({ label: shortName(k), data: wk[k], borderColor: itemColor(k), backgroundColor: itemColor(k), borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, tension: 0.25 })) },
    options: { onClick: (e, els) => { if (els.length) gotoForecast(K[els[0].datasetIndex]); }, interaction: { mode: "nearest", intersect: true },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtN(c.raw, 1)} customers` } } }, scales: { y: { beginAtZero: true } } } });
  tell("tell-week", `${FULL_DAYS[di]} is the busiest day overall; ${FULL_DAYS[lo]} the quietest.`, `Items don't all follow the same week: office lunch items peak on weekdays, treats and juice peak at the weekend. One fixed daily order can't fit both, which is why the forecast works per item and per weekday. Click a point to open that item.`);
  // correlation heatmap
  const dd = [...new Set(pr.map(r => r.date))].sort();
  const vars = K.map(k => [shortName(k), dd.map(d => C.recon[k].byDate[d]?.y ?? 0)]);
  const info2 = dd.map(d => E.dayInfo(d));
  vars.push(["Weekend (Fri–Sun)", info2.map(i => i.weekend ? 1 : 0)], ["Ramadan", info2.map(i => i.ramadan ? 1 : 0)], ["Eid / holiday", info2.map(i => (i.eid || i.holiday) ? 1 : 0)], ["Summer (Jun–Aug)", info2.map(i => [5, 6, 7].includes(i.month) ? 1 : 0)]);
  const n = vars.length; const neg = cssVar("--div-neg"), pos = cssVar("--div-pos"), mid = cssVar("--div-mid");
  const mix = (c1, c2, t) => { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); const a = p(c1), b = p(c2); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`; };
  const fr = r => Math.abs(r) < 0.005 ? "0.00" : r.toFixed(2);
  let strongest = null; let html = `<div></div>` + vars.map(v => `<div class="hd">${esc(v[0])}</div>`).join("");
  for (let i = 0; i < n; i++) { html += `<div class="rh">${esc(vars[i][0])}</div>`;
    for (let j = 0; j < n; j++) { const r = i === j ? 1 : pearson(vars[i][1], vars[j][1]);
      if (i < j && i < K.length && (!strongest || Math.abs(r) > Math.abs(strongest.r))) strongest = { a: vars[i][0], b: vars[j][0], r };
      const bg = r >= 0 ? mix(mid, pos, Math.min(1, r)) : mix(mid, neg, Math.min(1, -r)); const ink = Math.abs(r) > 0.55 ? "#fff" : cssVar("--ink");
      html += `<div class="cell" style="background:${bg};color:${ink}" title="${esc(vars[i][0])} vs ${esc(vars[j][0])}: ${fr(r)}">${fr(r)}</div>`; } }
  $("eda-heat").style.gridTemplateColumns = `minmax(110px, auto) repeat(${n}, minmax(44px, 1fr))`; $("eda-heat").innerHTML = html;
  if (strongest) tell("tell-heat", `Strongest link: ${esc(strongest.a)} and ${esc(strongest.b)} (${strongest.r >= 0 ? "+" : "−"}${Math.abs(strongest.r).toFixed(2)}).`, `Red squares move together, blue squares move in opposite directions. Weekends and Ramadan pull items in different directions, so each item gets its own forecast. These are links in past data, not proof of cause.`);
}

// ------------------------------------------------------------ forecast view
function renderForecast() {
  const C = App.computed, K = sel(); if (!K.includes(App.fcItem)) App.fcItem = K[0]; const k = App.fcItem;
  $("fc-items").innerHTML = K.map(x => `<button aria-pressed="${x === k}" data-k="${x}">${swatch(x)}${esc(shortName(x))}</button>`).join("");
  $("fc-items").querySelectorAll("button").forEach(b => b.onclick = () => { App.fcItem = b.dataset.k; renderForecast(); });
  const R = C.recon[k], m = R.model, col = itemColor(k), it = C.S.items[k];
  const hist = App.period === "all" ? R.series.slice(-180) : periodSeries(k); const last = hist[hist.length - 1].date;
  const future = []; for (let i = 1; i <= 14; i++) { const d = E.addDays(last, i); const mu = m.predict(d);
    future.push({ date: d, mu, lo: E.nbQuantile(mu, m.r, 0.1), hi: E.nbQuantile(mu, m.r, 0.9), info: E.dayInfo(d) }); }
  const labels = hist.map(s => s.date).concat(future.map(f => f.date)); const nH = hist.length, pad = n => Array(n).fill(null);
  $("fc-legend").innerHTML = `<span><i style="background:${cssVar("--hist")}"></i>Sales</span><span><i style="background:${col}"></i>Estimated demand</span><span><i class="box" style="background:${col};width:9px;height:9px;border-radius:50%"></i>Sold out</span><span><i style="border-top:2px dashed ${col};height:0;background:none"></i>Forecast</span><span><i class="box" style="background:${withAlpha(col, 0.18)}"></i>Likely range (80%)</span>`;
  makeChart("fc-chart", { type: "line", data: { labels, datasets: [
    { label: "Likely high", data: pad(nH - 1).concat([hist[nH - 1].y], future.map(f => f.hi)), borderWidth: 0, pointRadius: 0, fill: "+1", backgroundColor: withAlpha(col, 0.16) },
    { label: "Likely low", data: pad(nH - 1).concat([hist[nH - 1].y], future.map(f => f.lo)), borderWidth: 0, pointRadius: 0, fill: false },
    { label: "Sales", data: hist.map(s => s.row.sold).concat(pad(14)), borderColor: cssVar("--hist"), borderWidth: 1.5, pointRadius: 0, tension: 0.2 },
    { label: "Estimated demand", data: hist.map(s => +s.y.toFixed(1)).concat(pad(14)), borderColor: col, borderWidth: 2, tension: 0.2,
      pointRadius: hist.map(s => s.row.sold_out ? 3.5 : 0).concat(pad(14).map(() => 0)), pointBackgroundColor: col, pointBorderColor: cssVar("--surface"), pointBorderWidth: 1.5 },
    { label: "Forecast", data: pad(nH - 1).concat([hist[nH - 1].y], future.map(f => +f.mu.toFixed(1))), borderColor: col, borderDash: [5, 4], borderWidth: 2, pointRadius: 0, tension: 0.2 },
  ] }, options: { scales: { x: { ticks: { callback: (v, i) => labels[i] && labels[i].slice(8) === "01" ? shortDate(labels[i]) : "", autoSkip: false } }, y: { beginAtZero: true, title: { display: true, text: it.unit, color: cssVar("--ink-3") } } },
    plugins: { tooltip: { filter: c => c.raw != null, callbacks: { title: items => { const d = labels[items[0].dataIndex]; const lab = E.dayInfo(d).label; return longDate(d) + (lab ? " · " + lab : ""); },
      label: c => `${c.dataset.label}: ${fmtN(c.raw, c.dataset.label === "Sales" ? 0 : 1)}` } } } } });
  const last7 = R.series.slice(-7).reduce((a, s) => a + s.y, 0) / 7, next7 = future.slice(0, 7).reduce((a, f) => a + f.mu, 0) / 7;
  const flagged = future.filter(f => f.info.label);
  tell("tell-fc", `Next week looks ${Math.abs(next7 / last7 - 1) < 0.04 ? "about the same as" : next7 > last7 ? `${pct(next7 / last7 - 1)} busier than` : `${pct(1 - next7 / last7)} quieter than`} last week for ${esc(shortName(k).toLowerCase())}.`,
    `The dots mark sell-out days, where the coloured line (estimated demand) rises above grey sales: those are customers you never saw. The shaded band is where tomorrow's real number will land about 8 times in 10.${flagged.length ? ` Coming up: ${[...new Set(flagged.map(f => f.info.label))].join(", ")}.` : ""}`);
  // hidden demand (period)
  const ser = periodSeries(k), so = ser.filter(s => s.row.sold_out); const lost = ser.reduce((a, s) => a + Math.max(0, s.y - s.row.sold), 0);
  const byM = m2 => so.filter(s => s.method === m2).length;
  $("fc-hidden-period").textContent = periodLabel();
  $("fc-hidden").innerHTML = `<div class="kv" style="font-size:.9rem">
      <dt>Days you sold out</dt><dd>${fmtN(so.length)} of ${fmtN(ser.length)} (${pct(so.length / Math.max(1, ser.length))})</dd>
      <dt>…with a sell-out time noted</dt><dd>${fmtN(byM("sell-out time"))}</dd>
      <dt>…estimated statistically</dt><dd>${fmtN(byM("statistical"))}</dd>
      <dt>Customers turned away (estimate)</dt><dd>${fmtN(lost)}</dd>
      <dt>Sales missed</dt><dd>${fmtAED(lost * it.price)}</dd></div>`;
  tell("tell-hidden", `About ${fmtN(lost / Math.max(1, so.length), 1)} customers missed out on each sell-out day.`, `Ordering from last week's sales copies these sell-outs forward, because every sold-out day looks like a quiet day. Measuring the hidden customers breaks that loop.`);
  const F = C.fc[k];
  if (F) {
    const rows = [["This dashboard's forecast", F.wape, F.bias, cssVar("--smart")], ["Average of last 7 days' sales", F.wapeNaive, F.biasNaive, cssVar("--hist")], ["Same day last week", F.wapeSameDay, null, cssVar("--hist")]];
    const mx = Math.max(...rows.map(r => r[1]));
    $("fc-accuracy").innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Method</th><th>Typical error</th><th class="r">Bias</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td>${r[0]}</td><td><div class="bar-cell"><span class="b" style="--i:${i};width:${100 * r[1] / mx}px;background:${r[3]}"></span><span class="num">${pct(r[1], 1)}</span></div></td><td class="r num">${r[2] == null ? "–" : signed(100 * r[2], x => fmtN(x, 1) + "%")}</td></tr>`).join("")}</tbody></table></div>`;
    tell("tell-acc", `The forecast is off by ${pct(F.wape, 0)} on a typical day, against ${pct(F.wapeNaive, 0)} for "last week's average".`, `Errors are measured one day ahead on the last ${F.res.length} days, which the model hadn't seen. Last week's sales also run ${pct(Math.abs(F.biasNaive), 0)} ${F.biasNaive < 0 ? "too low" : "too high"} because they miss sold-out customers. Real demand landed inside the forecast's 80% range on ${pct(F.coverage)} of days.`);
  } else { $("fc-accuracy").innerHTML = `<p class="muted">Needs at least a few months of history.</p>`; tell("tell-acc", "Not enough history yet.", "Accuracy is checked once there are a few months of data."); }
  const bars = (lab, f) => { const w = Math.min(50, Math.abs(f - 1) * 100); return `<div class="row"><span>${lab}</span><div class="track"><span style="${f >= 1 ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`};background:${col}"></span><i class="mid"></i></div><span class="num" style="text-align:right">×${fmtN(f, 2)}</span></div>`; };
  const yr = m.a > 0 ? m.b * 365 / m.a : 0; const monthName = i => new Date(Date.UTC(2026, i, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  $("fc-drivers").innerHTML = `<div class="factor-bars">${m.dow.map((f, i) => bars(E.DOW_NAMES[i], f)).join("")}${bars("Ramadan", m.ram)}${bars("Eid", m.eid)}${bars("Public holidays", m.hol)}${bars("Recent weeks", m.L)}</div>
      <div class="kv" style="margin-top:12px;font-size:.88rem"><dt>Growth trend</dt><dd>${signed(100 * yr, x => fmtN(x, 0) + "%")} a year</dd>
      <dt>Busiest month</dt><dd>${monthName(m.mon.indexOf(Math.max(...m.mon)))} (×${fmtN(Math.max(...m.mon), 2)})</dd>
      <dt>Quietest month</dt><dd>${monthName(m.mon.indexOf(Math.min(...m.mon)))} (×${fmtN(Math.min(...m.mon), 2)})</dd>
      <dt>Regulars staying away now</dt><dd>${fmtN(R.lostNow, 1)} a day</dd></div>`;
  tell("tell-drivers", `${monthName(m.mon.indexOf(Math.min(...m.mon)))} is ${pct(1 - Math.min(...m.mon))} below a normal month; Ramadan multiplies demand by ${fmtN(m.ram, 2)}.`, `Each bar shows how much a day type lifts (right) or lowers (left) demand compared with an average day. The forecast multiplies these together, then adjusts for how the last few weeks actually went.`);
  $("fc-table").innerHTML = `<table><thead><tr><th>Day</th><th></th><th class="r">Forecast</th><th class="r">Likely range</th></tr></thead><tbody>${future.map(f => `<tr><td>${prettyDate(f.date)}</td><td>${f.info.label ? `<span class="pill neutral">${esc(f.info.label)}</span>` : ""}</td><td class="r num">${fmtN(f.mu)}</td><td class="r num">${f.lo}–${f.hi}</td></tr>`).join("")}</tbody></table>`;
}

// ------------------------------------------------------------ AI training
const TOGGLES = [
  ["exploringStarts", "Random starting stock", "Each practice run starts from a random stock level, so unusual mornings get practised too."],
  ["visitAlpha", "Learning rate per situation", "Learns fast from the first few tries of a situation, then settles. In the lab this was the biggest single gain."],
  ["informedInit", "Optimistic start", "Starts every option with a high value, so untried orders get tried. Without it the agent avoids anything it hasn't seen."],
  ["doubleQ", "Double Q-learning", "Two tables check each other, which stops the agent overrating lucky days."],
  ["ensemble", "Average of 3 agents", "Trains three agents and averages them, so one unlucky training run can't decide the order."],
  ["tidy", "Tidy into one level per day type", "Turns the table into a clean 'stock up to × forecast' rule for weekdays, weekends and special days."],
];
function renderAI() {
  const C = App.computed; const stale = App.rl && App.rlSig !== C.sig; const K = sel();
  $("ai-toggles").innerHTML = TOGGLES.map(([key, t, d]) => `<label class="toggle"><input type="checkbox" id="tg-${key}" ${key === "ensemble" ? (App.rlOpts.ensemble > 1 ? "checked" : "") : App.rlOpts[key] ? "checked" : ""}><span><b>${t}</b><span>${d}</span></span></label>`).join("");
  TOGGLES.forEach(([key]) => $("tg-" + key).onchange = e => { if (key === "ensemble") App.rlOpts.ensemble = e.target.checked ? 3 : 1; else App.rlOpts[key] = e.target.checked; });
  $("ai-episodes").value = String(App.rlOpts.episodes);
  $("ai-status").textContent = App.training ? "Training…" : !App.rl ? "Not trained yet" : stale ? "Settings or data changed: retrain to update" : "Trained on data before the replay window";
  renderLab();
  if (!App.rl) { $("ai-policy").innerHTML = `<p class="muted">Training starts automatically a few seconds after the page opens.</p>`; $("ai-result").innerHTML = "";
    if (App.charts["lc-chart"]) { App.charts["lc-chart"].destroy(); delete App.charts["lc-chart"]; } $("lc-legend").innerHTML = "";
    tell("tell-lc", "Waiting for training.", "The curve appears when the agent has practised."); tell("tell-policy", "Waiting for training.", "The learned stock levels appear here."); return; }
  const keys = K.filter(k => App.rl[k]); if (!keys.length) return;
  const n = App.rl[keys[0]].curve.length; const w = Math.max(5, Math.round(n / 40));
  const smooth = c => c.map((_, i) => { const a = Math.max(0, i - w + 1); let s = 0; for (let j = a; j <= i; j++) s += c[j]; return s / (i - a + 1); });
  const step = Math.max(1, Math.floor(n / 150)); const idx = []; for (let i = 0; i < n; i += step) idx.push(i);
  $("lc-legend").innerHTML = keys.map(k => `<span><i style="background:${itemColor(k)}"></i>${esc(shortName(k))}</span>`).join("");
  const sm = Object.fromEntries(keys.map(k => [k, smooth(App.rl[k].curve)]));
  makeChart("lc-chart", { type: "line", data: { labels: idx.map(i => i + 1), datasets: keys.map(k => ({ label: shortName(k), data: idx.map(i => Math.round(sm[k][i])), borderColor: itemColor(k), borderWidth: 2, pointRadius: 0, tension: 0.2 })) },
    options: { scales: { x: { title: { display: true, text: "Practice run", color: cssVar("--ink-3") }, ticks: { maxTicksLimit: 6 } }, y: { ticks: { callback: v => "AED " + fmtN(v) } } },
      plugins: { tooltip: { callbacks: { title: it => "Run " + it[0].label, label: c => `${c.dataset.label}: AED ${fmtN(c.raw)} a day` } } } } });
  const gains = keys.map(k => { const s = sm[k]; const a = s[Math.min(s.length - 1, w)], b = s[s.length - 1]; return { k, g: b / Math.max(1, a) - 1 }; }).sort((x, y) => y.g - x.g);
  tell("tell-lc", `Daily profit while practising rose by ${pct(gains[gains.length - 1].g)} to ${pct(gains[0].g)} per item.`, `Early runs are mostly random guesses, so profit starts low. As the agent explores less and uses what it learned, the curve climbs and then flattens. It never goes perfectly flat, because it keeps trying something new on a few days.`);
  const pickFor = (k, dt) => { const r = App.rl[k]; if (r.tidy) return E.RL_MULTS[r.tidy[dt]];
    let bs = dt, bv = -1; for (let b = 0; b <= E.RL_RATIO_EDGES.length; b++) { const s = b * 3 + dt; if (r.visits[s] > bv) { bv = r.visits[s]; bs = s; } }
    const Q = r.Q[bs]; let a = 0; for (let j = 1; j < Q.length; j++) if (Q[j] > Q[a]) a = j; return E.RL_MULTS[a]; };
  $("ai-policy").innerHTML = `<table><thead><tr><th>Item</th>${E.RL_DAYTYPES.map(d => `<th class="r">${d}</th>`).join("")}</tr></thead><tbody>${keys.map(k => `<tr><td><span class="policy-key">${swatch(k)}${esc(shortName(k))}</span></td>${[0, 1, 2].map(dt => `<td class="r num">× ${fmtN(pickFor(k, dt), 2)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const avgM = keys.reduce((a, k) => a + pickFor(k, 0), 0) / keys.length;
  tell("tell-policy", `On a normal weekday the agent fills to about ${fmtN(avgM, 1)}× the forecast.`, `Above 1 is a safety buffer. Nobody told it to keep one: it found that a turned-away customer costs more than a leftover, so carrying extra pays.`);
  if (C.bt.rl && !stale) { const t = totalsOf(C.bt.rl, K), s = totalsOf(C.bt.smart, K), h = totalsOf(C.bt.historic, K);
    $("ai-result").innerHTML = `<div class="note">In the ${C.hold.length}-day replay the agent made <b>${fmtAED(t.profit)}</b>: ${sAED(t.profit - h.profit)} against your actual orders and ${sAED(t.profit - s.profit)} against the forecast plan.</div>`; }
  else $("ai-result").innerHTML = stale ? `<div class="note warn">The data or settings changed after training. Press Train to update the agent.</div>` : "";
}
function renderLab() {
  const L = SAMPLE.lab; if (!L) { $("lab-ablation").innerHTML = ""; return; }
  const best = Math.max(...L.rows.map(r => r.pct));
  $("lab-ablation").innerHTML = `<table><thead><tr><th>Agent</th><th class="r">Share of best possible profit</th><th class="r">Worst of 8 runs</th><th>Verdict</th></tr></thead><tbody>${L.rows.map(r => `<tr class="${r.pct === best && /default/.test(r.verdict) ? "best" : ""}"><td>${esc(r.config)}</td><td class="r num">${fmtN(r.pct, 1)}%</td><td class="r num">AED ${fmtN(r.worst)}</td><td class="wrap">${esc(r.verdict || "")}</td></tr>`).join("")}</tbody></table>
    <p class="muted small" style="margin-top:8px">${esc(L.note || "")}</p>`;
  tell("tell-lab", "Two fixes did most of the work: a learning rate per situation, and averaging several agents.", "Not every textbook fix helped. Two of them made the agent worse: stopping the 'tomorrow' value on the last day, and Double Q without an optimistic start. Testing each fix on its own is how we found out.");
}
function trainRL() {
  const C = App.computed; if (App.training) return;
  App.training = true; $("btn-train").disabled = true; $("ai-progress").style.width = "3%"; renderAI();
  const holdStart = C.hold[0], rows = C.rows, S = C.S, profiles = C.profiles, sig = C.sig, opts = { ...App.rlOpts };
  const done = rl => { App.rl = rl; App.rlSig = sig; App.training = false; $("btn-train").disabled = false; $("ai-progress").style.width = "100%"; recompute({ delay: 10 }); toast("AI agent trained"); };
  const trainMainThread = () => { const keys = Object.keys(S.items), out = {}; let i = 0;
    const next = () => { if (i >= keys.length) return done(out); const k = keys[i++];
      out[k] = E.trainRL({ S, item: k, recon: C.reconTrain, models: C.modelsTrain, dates: C.pre, opts }); $("ai-progress").style.width = (100 * i / keys.length) + "%"; setTimeout(next, 20); };
    setTimeout(next, 20); };
  try {
    const src = document.getElementById("engine-src").textContent;
    const wsrc = src + `
;self.onmessage = function (e) { var d = e.data, E = self.Engine;
  var train = d.rows.filter(function (r) { return r.date < d.holdStart; });
  var rec = E.prepareRecon(train, d.S, d.profiles), models = {}, keys = Object.keys(d.S.items), out = {};
  keys.forEach(function (k) { models[k] = rec[k].model; });
  var dates = Array.from(new Set(train.map(function (r) { return r.date; }))).sort();
  keys.forEach(function (k, i) { out[k] = E.trainRL({ S: d.S, item: k, recon: rec, models: models, dates: dates, opts: d.opts });
    self.postMessage({ type: "progress", done: i + 1, total: keys.length }); });
  self.postMessage({ type: "done", rl: out }); };`;
    const url = URL.createObjectURL(new Blob([wsrc], { type: "text/javascript" }));
    const w = new Worker(url);
    w.onmessage = e => { if (e.data.type === "progress") $("ai-progress").style.width = (100 * e.data.done / e.data.total) + "%"; else { w.terminate(); URL.revokeObjectURL(url); done(e.data.rl); } };
    w.onerror = () => { w.terminate(); trainMainThread(); };
    w.postMessage({ rows, S, profiles, holdStart, opts });
  } catch (e) { trainMainThread(); }
}

// ------------------------------------------------------------ scoreboard
function renderScore() {
  const C = App.computed, H = C.hold.length, K = sel(), h = totalsOf(C.bt.historic, K), P = activePlan();
  $("score-title").textContent = `Replay of the last ${H} days`;
  $("score-sub").textContent = `${longDate(C.hold[0])} – ${longDate(C.hold[H - 1])} · ${K.length} item${K.length > 1 ? "s" : ""}`;
  const avail = ["historic", "smart", "rl"].filter(planAvail);
  const T = Object.fromEntries(avail.map(p => [p, totalsOf(C.bt[p], K)]));
  const best = avail.reduce((b, p) => T[p].profit > T[b].profit ? p : b, "historic");
  const mx = Math.max(...avail.map(p => T[p].profit), 1);
  const CI = Object.fromEntries(avail.filter(p => p !== "historic").map(p => [p, bootstrap(dailyDiff(C.bt[p], C.bt.historic, K))]));
  $("score-table").innerHTML = `<table><thead><tr><th>Plan</th><th>Profit</th><th class="r">vs your orders</th><th class="r">95% range / month</th><th class="r">Thrown away</th><th class="r">Turned away</th><th class="r">Sell-out days</th><th class="r">Regulars away / day</th></tr></thead><tbody>
    ${avail.map((p, i) => { const t = T[p]; return `<tr class="${p === P ? "best" : ""}"><td><span class="policy-key"><i style="background:${cssVar(PLANS[p][1])}"></i>${PLANS[p][0]}${p === best ? " 🏆" : ""}</span></td>
      <td><div class="bar-cell"><span class="b" style="--i:${i};width:${Math.max(2, 140 * Math.max(0, t.profit) / mx)}px;background:${cssVar(PLANS[p][1])}"></span><span class="num">${fmtAED(t.profit)}</span></div></td>
      <td class="r num ${t.profit - h.profit >= 0 ? "up" : "down"}">${p === "historic" ? "–" : signed(t.profit - h.profit)}</td>
      <td class="r num">${p === "historic" ? "–" : `${sAED(CI[p].lo)} to ${sAED(CI[p].hi)}`}</td>
      <td class="r num">${fmtN(t.waste)} <span class="muted">(${pct(t.waste / Math.max(1, t.received), 1)})</span></td>
      <td class="r num">${fmtN(t.unmet)} <span class="muted">(${pct(t.unmet / Math.max(1, t.demand), 1)})</span></td>
      <td class="r num">${fmtN(t.soldOutDays)}</td><td class="r num">${fmtN(t.lost, 1)}</td></tr>`; }).join("")}
    </tbody></table>${planAvail("rl") ? "" : `<p class="muted small" style="margin-top:8px">The AI agent appears here once it has finished training.</p>`}`;
  const bci = best === "historic" ? null : CI[best];
  tell("tell-score", best === "historic" ? "Your own orders did best on the selected items." : `${PLANS[best][0]} wins: ${sAED(T[best].profit - h.profit)} over ${H} days, with ${fmtN(h.unmet - T[best].unmet)} fewer customers turned away.`,
    best === "historic" ? "Try selecting more items, or check the settings." : `The 95% range (${sAED(bci.lo)} to ${sAED(bci.hi)} a month) comes from re-sampling weeks of the replay. ${bci.lo > 0 ? "It stays above zero, so the gain isn't luck." : "It crosses zero, so the gain could be luck on these items."} The highlighted row is the plan picked in the rail.`);
  // cumulative
  const labels = C.hold; const cum = p => { let c = 0; return dailyDiff(C.bt[p], C.bt.historic, K).map(v => Math.round(c += v)); };
  const ds = avail.filter(p => p !== "historic").map(p => ({ label: PLANS[p][0], data: cum(p), borderColor: cssVar(PLANS[p][1]), borderWidth: p === P ? 3 : 1.5, pointRadius: 0, tension: 0.15 }));
  ds.push({ label: "Your actual orders", data: labels.map(() => 0), borderColor: cssVar("--hist"), borderWidth: 1, borderDash: [4, 4], pointRadius: 0 });
  $("cum-legend").innerHTML = avail.map(p => `<span><i style="background:${cssVar(PLANS[p][1])}"></i>${PLANS[p][0]}</span>`).join("");
  makeChart("cum-chart", { type: "line", data: { labels, datasets: ds }, options: {
    scales: { x: { ticks: { callback: (v, i) => labels[i].slice(8) === "01" ? shortDate(labels[i]) : "", autoSkip: false } }, y: { ticks: { callback: v => "AED " + fmtN(v) } } },
    plugins: { tooltip: { callbacks: { title: it => longDate(labels[it[0].dataIndex]), label: c => `${c.dataset.label}: ${sAED(c.raw)}` } } } } });
  const cp = P === "historic" ? (avail.includes("smart") ? "smart" : null) : P; const cc = cp ? cum(cp) : [0];
  const negDays = cp ? dailyDiff(C.bt[cp], C.bt.historic, K).filter(v => v < 0).length : 0;
  tell("tell-cum", cp ? `The gap keeps growing: ${sAED(cc[cc.length - 1])} by the end.` : "Pick a plan to compare.", cp ? `A steady upward line means the gain comes from many ordinary days, not one lucky week. The plan still lost to your orders on ${negDays} of ${H} days, mostly quiet days when its safety buffer went unused.` : "");
  // by item
  $("score-items").innerHTML = `<table><thead><tr><th>Item</th><th class="r">Profit, yours</th><th class="r">Plan</th>${planAvail("rl") ? `<th class="r">AI</th>` : ""}<th class="r">Thrown away</th><th class="r">Turned away</th></tr></thead><tbody>${K.map(k => {
    const a = C.bt.historic.totals[k], b = C.bt.smart.totals[k], c = C.bt.rl?.totals[k];
    return `<tr class="click" data-k="${k}" tabindex="0"><td><span class="policy-key">${swatch(k)}${esc(C.S.items[k].name)}</span></td><td class="r num">${fmtN(a.profit)}</td><td class="r num">${fmtN(b.profit)}</td>${c ? `<td class="r num">${fmtN(c.profit)}</td>` : ""}
      <td class="r num">${fmtN(a.waste)} → ${fmtN(b.waste)}</td><td class="r num">${fmtN(a.unmet)} → ${fmtN(b.unmet)}</td></tr>`; }).join("")}</tbody></table>`;
  $("score-items").querySelectorAll("tr.click").forEach(tr => { tr.onclick = () => gotoForecast(tr.dataset.k); tr.onkeydown = e => { if (e.key === "Enter") gotoForecast(tr.dataset.k); }; });
  const g = K.map(k => ({ k, g: C.bt.smart.totals[k].profit - C.bt.historic.totals[k].profit, dw: C.bt.smart.totals[k].waste - C.bt.historic.totals[k].waste })).sort((x, y) => y.g - x.g);
  const wUp = g.filter(x => x.dw > 0);
  tell("tell-items", `${esc(shortName(g[0].k))} gains most from the plan (${sAED(g[0].g)}).`, `Arrows read "your orders → plan".${wUp.length ? ` The plan throws away more ${andList(wUp.map(x => shortName(x.k).toLowerCase()))}, on purpose: the extra stock is cheaper than the customers it saves.` : " The plan wastes less on every item."}`);
}

// ------------------------------------------------------------ tuning
function renderTuning() {
  const C = App.computed, K = sel();
  const b = totalsOf(C.bt.rule, K), a = totalsOf(C.bt.smart, K);
  const mets = [["Profit (AED)", "profit", true], ["Units thrown away", "waste", false], ["Customers turned away", "unmet", false], ["Sell-out days", "soldOutDays", false]];
  $("tune-bars").innerHTML = mets.map((m, i) => `<div><div class="label" style="margin-bottom:4px">${m[0]}</div><div class="chart-box tiny"><canvas id="tb-${i}" aria-label="${m[0]} before and after tuning"></canvas></div></div>`).join("");
  mets.forEach((m, i) => makeChart("tb-" + i, { type: "bar", data: { labels: ["Before", "After"], datasets: [{ data: [Math.round(b[m[1]]), Math.round(a[m[1]])], backgroundColor: [cssVar("--hist"), cssVar("--smart")], borderRadius: 4, borderSkipped: "start", barPercentage: 0.6 }] },
    options: { interaction: { mode: "nearest", intersect: true }, scales: { y: { beginAtZero: true, ticks: { maxTicksLimit: 4, callback: v => fmtN(v) } } }, plugins: { tooltip: { callbacks: { label: c => `${m[0]}: ${fmtN(c.raw)}` } } } } }));
  tell("tell-tune", `Tuning adds ${sAED(a.profit - b.profit)} over the replay and turns away ${fmtN(Math.abs(b.unmet - a.unmet))} ${a.unmet <= b.unmet ? "fewer" : "more"} customers.`, `The rule of thumb only looks at costs. Tuning also accounts for things the rule can't see, like stock carrying over to the next day and late deliveries. It was chosen on earlier days and checked here, on days it had not seen.`);
  $("q-legend").innerHTML = K.map(k => `<span><i style="background:${itemColor(k)}"></i>${esc(shortName(k))}</span>`).join("");
  const grid = C.tune.curves[K[0]].map(c => c.q).filter(q => q >= 0.6);
  makeChart("q-chart", { type: "line", data: { labels: grid.map(q => Math.round(q * 1000) / 10 + "%"), datasets: K.map(k => { const cv = C.tune.curves[k].filter(c => c.q >= 0.6); const mxp = Math.max(...cv.map(c => c.profit));
      return { label: shortName(k), data: cv.map(c => Math.round(c.profit - mxp)), borderColor: itemColor(k), borderWidth: 2, tension: 0.2,
        pointRadius: cv.map(c => c.q === C.tune.q[k] ? 6 : 0), pointBackgroundColor: itemColor(k), pointBorderColor: cssVar("--surface"), pointBorderWidth: 2 }; }) },
    options: { scales: { y: { title: { display: true, text: "AED below the best level", color: cssVar("--ink-3") } }, x: { title: { display: true, text: "Service level (days with enough stock)", color: cssVar("--ink-3") } } },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${sAED(c.raw)}` } } } } });
  $("q-table").innerHTML = `<table><thead><tr><th>Item</th><th class="r">Before (rule)</th><th class="r">After (tuned)</th><th class="r">Turned away costs</th><th class="r">Leftover costs</th></tr></thead><tbody>${K.map(k => { const cr = E.criticalRatio(C.S.items[k], C.S.global);
    return `<tr><td><span class="policy-key">${swatch(k)}${esc(shortName(k))}</span></td><td class="r num">${pct(C.ruleQ[k], 1)}</td><td class="r num">${pct(C.tune.q[k], 1)}</td><td class="r num">AED ${fmtN(cr.under, 1)}</td><td class="r num">AED ${fmtN(cr.over, 1)}</td></tr>`; }).join("")}</tbody></table>
    <p class="muted small" style="margin-top:8px">Rule of thumb = cost of turning a customer away ÷ (that + cost of a leftover). Best settings found: ${K.map(k => `${esc(shortName(k))} ${pct(C.tune.q[k], 1)}`).join(", ")}.</p>`;
  tell("tell-q", "Every curve rises to a peak in the 90s, then dips.", `Too little stock (left side) costs far more than too much (right side). The dot marks the level chosen for each item; near the top the curve is flat, so being a few points off costs little.`);
}

// ------------------------------------------------------------ tonight: summary, what-if, order
function renderSummary() {
  const C = App.computed, H = C.hold.length, K = sel(), P = activePlan() === "historic" ? "smart" : activePlan();
  const h = totalsOf(C.bt.historic, K), s = totalsOf(C.bt[P], K); const ci = bootstrap(dailyDiff(C.bt[P], C.bt.historic, K));
  const turned = h.unmet > 0 ? (s.unmet - h.unmet) / h.unmet : 0, waste = h.waste > 0 ? (s.waste - h.waste) / h.waste : 0;
  const big = (r, a, b) => b >= 20 ? `${r <= 0 ? "−" : "+"}${pct(Math.abs(r))}` : signed(a - b);
  $("summary-strip").innerHTML = `
    <div><div class="label">💰 Extra profit: ${esc(PLANS[P][0])}</div><div class="big ${ci.mean >= 0 ? "up" : "down"}">${sAED(ci.mean)}<span style="font-size:1rem"> /month</span></div><div class="sub">95% range ${sAED(ci.lo)} to ${sAED(ci.hi)}</div></div>
    <div><div class="label">🚪 Customers turned away</div><div class="big">${big(turned, s.unmet, h.unmet)}</div><div class="sub">${fmtN(h.unmet)} → ${fmtN(s.unmet)} over ${H} days, vs ${baseName()}</div></div>
    <div><div class="label">🗑️ Units thrown away</div><div class="big">${big(waste, s.waste, h.waste)}</div><div class="sub">${fmtN(h.waste)} → ${fmtN(s.waste)} units</div></div>
    <div><div class="label">🧍 Regulars staying away</div><div class="big">${fmtN(h.lost, 1)} → ${fmtN(s.lost, 1)}</div><div class="sub">per day, after sell-outs</div></div>`;
}
function personaList() {
  const C = App.computed, last = C.dates[C.dates.length - 1];
  const nextDow = d => { for (let i = 1; i <= 7; i++) { const x = E.addDays(last, i); if (E.dowOf(x) === d) return x; } return E.addDays(last, 1); };
  const nextLabel = re => { for (let i = 1; i <= 420; i++) { const x = E.addDays(last, i); if (re(E.dayInfo(x))) return x; } return null; };
  return [["🗓️ Next day", { date: E.addDays(last, 1) }], ["☕ Normal Tuesday", { date: nextDow(1) }], ["🎉 Busy Saturday", { date: nextDow(5) }],
    ["🌙 Ramadan day", { date: nextLabel(i => i.ramadan && !i.eid) }], ["🕌 Eid", { date: nextLabel(i => i.eid) }], ["🇦🇪 National Day", { date: nextLabel(i => i.holiday === "National Day") }],
    ["📦 Empty fridge", { empty: true }], ["🌧️ Slow week (−20%)", { shift: -20 }]].filter(p => p[1].date !== null);
}
function renderWhatIf() {
  const C = App.computed, g = C.S.global; const W = App.whatif;
  $("personas").innerHTML = personaList().map(([lab], i) => `<button class="btn small" data-p="${i}">${lab}</button>`).join("");
  $("personas").querySelectorAll("button").forEach(b => b.onclick = () => { const p = personaList()[+b.dataset.p][1];
    if (p.date) { App.planDate = p.date; App.planDateAuto = false; resetStockDefaults(); }
    if (p.empty) for (const k of C.keys) App.stockInputs[k] = { total: 0, lastDay: 0 };
    W.shift = p.shift || 0; renderWhatIf(); renderOrderForm(); renderOrder(); toast(b.textContent.trim() + " loaded"); });
  const lost = W.lost == null ? g.lostShare : W.lost;
  $("whatif").innerHTML = `
    <label class="slider"><span class="top"><span>Expected demand vs forecast</span><b class="num" id="wf-shift-v">${signed(W.shift)}%</b></span><input type="range" id="wf-shift" min="-40" max="60" step="5" value="${W.shift}"></label>
    <label class="slider"><span class="top"><span>Turned-away customers who stop coming</span><b class="num" id="wf-lost-v">${fmtN(lost * 100)}%</b></span><input type="range" id="wf-lost" min="0" max="40" step="1" value="${Math.round(lost * 100)}"></label>
    <label class="slider"><span class="top"><span>Service level</span><b class="num" id="wf-q-v">${W.q == null ? "tuned" : pct(W.q, 1)}</b></span><input type="range" id="wf-q" min="50" max="100" step="0.5" value="${W.q == null ? 100 : W.q * 100}"><span class="muted small">Far right = use the tuned level</span></label>
    <div style="display:grid;gap:6px;align-content:end"><button class="btn small" id="wf-reset" style="justify-self:start">Reset what-if</button>${activePlan() === "rl" ? `<span class="muted small">The AI agent picks its own stock level, so the service-level slider changes only the forecast plan's second opinion.</span>` : ""}</div>`;
  $("wf-shift").oninput = e => { W.shift = +e.target.value; $("wf-shift-v").textContent = signed(W.shift) + "%"; renderOrder(); };
  $("wf-lost").oninput = e => { W.lost = +e.target.value / 100; $("wf-lost-v").textContent = e.target.value + "%"; renderOrder(); };
  $("wf-q").oninput = e => { const v = +e.target.value; W.q = v >= 100 ? null : v / 100; $("wf-q-v").textContent = W.q == null ? "tuned" : pct(W.q, 1); renderOrder(); };
  $("wf-reset").onclick = () => { App.whatif = { shift: 0, lost: null, q: null }; renderWhatIf(); renderOrder(); };
}
function resetStockDefaults() {
  const C = App.computed; App.stockInputs = {}; const last = C.dates[C.dates.length - 1];
  for (const k of C.keys) { const row = C.rowsBy[last + "|" + k]; const it = C.S.items[k];
    const total = App.planDate === E.addDays(last, 1) && row && row.closing_stock != null && it.shelf > 1 ? row.closing_stock : 0;
    App.stockInputs[k] = { total, lastDay: it.shelf > 2 ? Math.round(total * 0.4) : total }; }
}
function renderOrderForm() {
  const C = App.computed; $("plan-date").value = App.planDate; const last = C.dates[C.dates.length - 1];
  $("plan-hint").textContent = App.planDate === E.addDays(last, 1) ? `Stock below is pre-filled from the closing count on ${prettyDate(last)}. Change it to tonight's count.` : `Enter what you'll have in stock at closing the night before ${prettyDate(App.planDate)}.`;
  $("stock-rows").innerHTML = C.keys.map(k => { const it = C.S.items[k], v = App.stockInputs[k] || { total: 0, lastDay: 0 }; let inputs;
    if (it.shelf <= 1) inputs = `<p class="muted small">Sold the day it's made, so nothing carries over.</p>`;
    else if (it.shelf === 2) inputs = `<label class="field">On hand at closing<input type="number" min="0" max="999" step="1" id="st-${k}-total" value="${v.total}" inputmode="numeric"></label>`;
    else inputs = `<label class="field">On hand at closing<input type="number" min="0" max="999" step="1" id="st-${k}-total" value="${v.total}" inputmode="numeric"></label><label class="field">…of which last day tomorrow<input type="number" min="0" max="999" step="1" id="st-${k}-last" value="${v.lastDay}" inputmode="numeric"></label>`;
    return `<div class="stock-row"><div class="nm">${swatch(k)}<span>${esc(it.name)}</span></div><span class="muted" style="font-size:.8rem">${it.shelf}-day life · packs of ${it.pack}</span><div class="inputs">${inputs}</div></div>`; }).join("");
  for (const k of C.keys) { const t = $(`st-${k}-total`), l = $(`st-${k}-last`);
    if (t) t.addEventListener("input", () => { App.stockInputs[k].total = Math.min(999, Math.max(0, Math.round(+t.value || 0))); if (C.S.items[k].shelf === 2) App.stockInputs[k].lastDay = App.stockInputs[k].total; renderOrder(); });
    if (l) l.addEventListener("input", () => { App.stockInputs[k].lastDay = Math.min(999, Math.max(0, Math.round(+l.value || 0))); renderOrder(); }); }
}
function planOrder(whatif) {
  const C = App.computed, W = whatif || { shift: 0, lost: null, q: null };
  const S = W.lost == null ? C.S : { ...C.S, global: { ...C.S.global, lostShare: W.lost } };
  const state = E.newState(S), levels = {}, models = {}, q = {};
  for (const k of C.keys) { const it = S.items[k], v = App.stockInputs[k] || { total: 0, lastDay: 0 };
    if (it.shelf >= 2) { const lastDay = Math.min(v.lastDay, v.total); state[k].stock[0] = it.shelf === 2 ? v.total : lastDay; if (it.shelf > 2) state[k].stock[it.shelf - 2] += v.total - lastDay; }
    state[k].lost = C.recon[k].lostNow; const m = C.modelsLive[k]; levels[k] = m.L;
    models[k] = W.shift ? { ...m, base: d => m.base(d) * (1 + W.shift / 100) } : m;
    const crShift = W.lost == null ? 0 : E.criticalRatio(it, S.global).q - E.criticalRatio(it, C.S.global).q;
    q[k] = W.q != null ? W.q : Math.min(0.995, Math.max(0.3, C.tuneLive.q[k] + crShift)); }
  const smart = E.smartOrders({ S, state, date: App.planDate, models, q, levels });
  let rl = null; if (App.rl && App.rlSig === C.sig) rl = E.rlOrders({ S, state, date: App.planDate, models, levels, rl: App.rl });
  const useRL = activePlan() === "rl" && !!rl; const info = E.dayInfo(App.planDate);
  const items = C.keys.map(k => { const it = S.items[k], m = models[k], si = smart.info[k];
    const order = useRL ? rl[k] : smart.orders[k]; const available = si.have + order;
    const prof = (C.profiles[k] || {})[info.ramadan ? "ramadan" : "normal"] || E.GENERIC_PROFILE;
    const out = E.orderOutlook(it, si.mu, m.r, available, prof);
    return { k, it, m, si, order, available, out, other: useRL ? smart.orders[k] : (rl ? rl[k] : null), q: q[k] }; });
  return { items, info, useRL };
}
function gauge(p) { const a = Math.PI * Math.min(1, Math.max(0, p)); const x = 46 - 38 * Math.cos(a), y = 48 - 38 * Math.sin(a);
  const col = p < 0.1 ? cssVar("--good") : p < 0.25 ? cssVar("--warn") : cssVar("--crit");
  return `<div class="gauge"><svg viewBox="0 0 92 52" role="img" aria-label="Chance of selling out ${Math.round(p * 100)}%"><path d="M8 48 A38 38 0 0 1 84 48" fill="none" stroke="${cssVar("--surface-2")}" stroke-width="8" stroke-linecap="round"/>${p > 0.005 ? `<path d="M8 48 A38 38 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${col}" stroke-width="8" stroke-linecap="round"/>` : ""}<text x="46" y="46" text-anchor="middle" font-family="${cssVar("--mono")}" font-size="14" fill="${cssVar("--ink")}">${Math.round(p * 100)}%</text></svg>sell-out chance</div>`; }
function renderOrder() {
  const C = App.computed; const W = App.whatif; const isWhat = !!(W.shift || W.lost != null || W.q != null);
  const P = planOrder(W), B = isWhat ? planOrder(null) : P; App.lastPlan = P;
  $("order-title").textContent = `Order for ${prettyDate(App.planDate)}${P.info.label ? " · " + P.info.label : ""}`;
  $("order-plan-note").textContent = (App.plan === "historic" ? "Your past orders can't plan tomorrow, so this shows the forecast plan. " : App.plan === "rl" && !P.useRL ? "The AI agent is still training, so this shows the forecast plan. " : P.useRL ? "Showing the AI agent's order; the forecast plan is the second opinion. " : "")
    + (isWhat ? "What-if is on: numbers in brackets show the change from the normal plan." : "");
  const cap = C.S.global.fridgeCapacity; let used = 0; const segs = [];
  for (const x of P.items) if (x.it.fridgeSlots > 0) { const u = x.it.fridgeSlots * x.available; used += u; segs.push(`<span style="width:${cap > 0 ? Math.min(100, 100 * u / cap) : 0}%;background:${itemColor(x.k)}" title="${esc(x.it.name)}: ${fmtN(u, 1)} slots"></span>`); }
  const anyFridge = P.items.some(x => x.it.fridgeSlots > 0);
  $("fridge").innerHTML = anyFridge ? `<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:.85rem"><span>Fridge after delivery</span><span class="num">${fmtN(used, 0)} / ${fmtN(cap)} slots</span></div><div class="meter">${segs.join("")}</div>
     ${P.items.some(x => x.si.fridgeCut) ? `<p class="note warn" style="margin-top:6px">The fridge is the limit tonight: ${P.items.filter(x => x.si.fridgeCut).map(x => `${fmtN(x.si.fridgeCut)} fewer ${esc(x.it.unit)} of ${esc(x.it.name)}`).join(", ")} than ideal. The units cut are the ones least likely to sell.</p>` : ""}${P.items.reduce((a, x) => a + x.it.fridgeSlots * x.si.have, 0) > cap + 0.01 ? `<p class="note crit" style="margin-top:6px">The stock already on hand doesn't fit in the fridge. Check tonight's count or the fridge size in Settings.</p>` : ""}` : "";
  const shown = P.items.filter(x => App.items.has(x.k));
  $("order-cards").innerHTML = shown.map(x => { const { k, it, si, out } = x; const b = B.items.find(y => y.k === k); const packs = x.order / it.pack;
    const risk = out.pOut < 0.1 ? ["good", "✓ Low sell-out risk"] : out.pOut < 0.25 ? ["warn", "! Some sell-out risk"] : ["crit", "!! Likely to sell out"];
    const mm = C.modelsLive[k]; const dowF = mm.dow[P.info.dow]; const why = []; const dayName = FULL_DAYS[P.info.dow];
    why.push(Math.abs(dowF - 1) < 0.03 ? `${dayName}s are an average day.` : `${dayName}s run ${dowF >= 1 ? fmtN((dowF - 1) * 100) + "% above" : fmtN((1 - dowF) * 100) + "% below"} an average day.`);
    if (P.info.ramadan) why.push(`Ramadan: demand ×${fmtN(mm.ram, 2)} on past Ramadan days.`);
    if (P.info.eid) why.push(`Eid: demand ×${fmtN(mm.eid, 2)} on past Eid days.`);
    if (P.info.holiday) why.push(`${esc(P.info.holiday)}: demand ×${fmtN(mm.hol, 2)} on past holidays.`);
    if (Math.abs(mm.L - 1) >= 0.04) why.push(`The last few weeks ran ${fmtN(Math.abs(mm.L - 1) * 100)}% ${mm.L > 1 ? "above" : "below"} the usual pattern.`);
    if (C.recon[k].lostNow >= 0.5) why.push(`About ${fmtN(C.recon[k].lostNow, 1)} regulars a day are still staying away after recent sell-outs.`);
    if (W.shift) why.push(`What-if: demand set ${signed(W.shift)}% from the forecast.`);
    why.push(P.useRL ? `The AI agent's learned stock level for this kind of day.` : `Stocked to run short on only about 1 day in ${fmtN(1 / Math.max(0.005, 1 - x.q))}.`);
    const avg = C.recon[k].series.slice(-28).reduce((a, s) => a + s.y, 0) / Math.min(28, C.recon[k].series.length);
    const d = (v, suf = "") => isWhat && v !== 0 ? ` <span class="delta ${v > 0 ? "up" : "down"}">(${signed(v)}${suf})</span>` : "";
    return `<article class="ocard">
      <div class="head"><div class="nm">${EMOJI[k] || ""} ${swatch(k)}<span>${esc(it.name)}</span></div><span class="pill ${risk[0]}">${risk[1]}</span></div>
      <div class="order-row"><div class="order-num"><span class="n num">${fmtN(x.order)}</span><span class="u">${esc(it.unit)} · ${fmtN(packs)} pack${packs === 1 ? "" : "s"} of ${it.pack}${d(x.order - b.order)}</span></div>${gauge(out.pOut)}</div>
      <dl class="kv">
        <dt>Expected customers</dt><dd>${fmtN(si.mu)} <span class="muted">(${out.lo}–${out.hi})</span></dd>
        <dt>vs an average day</dt><dd>${signed(si.mu - avg)}</dd>
        <dt>Stock after delivery</dt><dd>${fmtN(x.available)}</dd>
        <dt>Chance of selling out</dt><dd>${pct(out.pOut)}${d(Math.round(100 * (out.pOut - b.out.pOut)), " pts")}</dd>
        ${out.soldOutAt && out.pOut >= 0.25 ? `<dt>Would run out around</dt><dd>${E.clock(out.soldOutAt)}</dd>` : ""}
        <dt>${it.shelf <= 1 ? "Expected leftovers" : "Expected to carry over"}</dt><dd>${fmtN(out.eLeft, 1)}</dd>
      </dl>
      ${x.other != null ? `<p class="second">${P.useRL ? "Forecast plan" : "AI agent"}'s second opinion: ${fmtN(x.other)} ${esc(it.unit)}${x.other === x.order ? " (agrees)" : ""}</p>` : ""}
      <div class="why"><span class="label">Top reasons for this number</span><ul>${why.map(w => `<li>${w}</li>`).join("")}</ul></div>
    </article>`; }).join("");
}
function orderText() { const P = App.lastPlan; if (!P) return "";
  return `Order for ${prettyDate(App.planDate)}:\n` + P.items.filter(x => App.items.has(x.k)).map(x => `• ${x.it.name}: ${x.order} ${x.it.unit} (${x.order / x.it.pack} × ${x.it.pack})`).join("\n"); }

// ------------------------------------------------------------ live feed (simulated replay)
function stopLive() { const L = App.live; L.playing = false; clearInterval(L.timer); L.timer = null; if ($("live-play")) $("live-play").textContent = "Play"; }
function renderLive() {
  const C = App.computed, L = App.live, K = sel(), P = activePlan() === "historic" ? "smart" : activePlan(); const H = C.hold.length; L.i = Math.min(L.i, H);
  const a = C.bt[P], h = C.bt.historic; let gap = 0, ua = 0, uh = 0, wa = 0, wh = 0; const series = [];
  for (let i = 0; i < L.i; i++) { for (const k of K) { gap += a.days[i].res[k].profit - h.days[i].res[k].profit; ua += a.days[i].res[k].unmet; uh += h.days[i].res[k].unmet; wa += a.days[i].res[k].waste; wh += h.days[i].res[k].waste; } series.push(Math.round(gap)); }
  $("live-pos").textContent = L.i ? `Day ${L.i} of ${H} · ${longDate(C.hold[L.i - 1])}` : `${H} days ready · ${PLANS[P][0]} vs your orders`;
  $("live-counters").innerHTML = `<div class="counter"><span class="label">💰 Profit gap so far</span><div class="v ${gap >= 0 ? "up" : "down"}">${sAED(gap)}</div></div>
    <div class="counter"><span class="label">🚪 Turned away</span><div class="v num">${fmtN(ua)} <span class="muted small">vs ${fmtN(uh)}</span></div></div>
    <div class="counter"><span class="label">🗑️ Thrown away</span><div class="v num">${fmtN(wa)} <span class="muted small">vs ${fmtN(wh)}</span></div></div>
    <div class="counter"><span class="label">📆 Days played</span><div class="v num">${L.i} / ${H}</div></div>`;
  const labels = C.hold.slice(0, Math.max(1, L.i)); const col = cssVar(PLANS[P][1]); const key = P + K.join() + col;
  if (App.charts["live-chart"] && App.charts["live-chart"].$key === key) { const ch = App.charts["live-chart"]; ch.data.labels = labels; ch.data.datasets[0].data = series; ch.update("none"); }
  else { makeChart("live-chart", { type: "line", data: { labels, datasets: [{ label: "Profit gap", data: series, borderColor: col, backgroundColor: col.startsWith("#") ? withAlpha(col, 0.12) : "transparent", fill: true, borderWidth: 2, pointRadius: 0, tension: 0.15 }] },
      options: { animation: false, scales: { x: { ticks: { callback: (v, i) => labels[i] && labels[i].slice(8) === "01" ? shortDate(labels[i]) : "", autoSkip: false } }, y: { ticks: { callback: v => "AED " + fmtN(v) } } },
        plugins: { tooltip: { callbacks: { title: it => longDate(labels[it[0].dataIndex]), label: c => `${PLANS[P][0]} vs your orders: ${sAED(c.raw)}` } } } } });
    if (App.charts["live-chart"]) App.charts["live-chart"].$key = key; }
  const rows = []; for (let i = L.i - 1; i >= Math.max(0, L.i - 8); i--) { const sum = (bt, f) => K.reduce((s, k) => s + bt.days[i].res[k][f], 0);
    rows.push(`<tr class="${i === L.i - 1 && L.playing ? "flash" : ""}"><td>${prettyDate(C.hold[i])}</td><td class="r num">${fmtN(sum(a, "demand"))}</td><td class="r num">${fmtN(sum(a, "sold"))} / ${fmtN(sum(h, "sold"))}</td><td class="r num">${fmtN(sum(a, "unmet"))} / ${fmtN(sum(h, "unmet"))}</td><td class="r num">${fmtN(sum(a, "waste"))} / ${fmtN(sum(h, "waste"))}</td><td class="r num ${sum(a, "profit") - sum(h, "profit") >= 0 ? "up" : "down"}">${sAED(sum(a, "profit") - sum(h, "profit"))}</td></tr>`); }
  $("live-table").innerHTML = L.i ? `<table><thead><tr><th>Day</th><th class="r">Customers</th><th class="r">Sold (plan / yours)</th><th class="r">Turned away</th><th class="r">Thrown away</th><th class="r">Profit gap</th></tr></thead><tbody>${rows.join("")}</tbody></table>` : `<p class="muted">Press Play to start the replay.</p>`;
  tell("tell-live", L.i ? `After ${L.i} days, ${P === "rl" ? "the AI agent" : "the forecast plan"} is ${sAED(gap)} ${gap >= 0 ? "ahead" : "behind"}.` : "Press Play to watch the plan run the café.", L.i ? `It has turned away ${fmtN(uh - ua)} fewer customers so far. Some days it loses a little, when its buffer isn't needed; over weeks the buffer pays for itself.` : "Each tick is one past day. The plan only knows what it would have known that evening.");
}
function tickLive() { const L = App.live, H = App.computed.hold.length; if (L.i >= H) { stopLive(); toast("Replay finished"); return; } L.i++; renderLive(); }

// ------------------------------------------------------------ insights
function renderInsights() {
  const C = App.computed, K = sel(), H = C.hold.length, h = totalsOf(C.bt.historic, K), s = totalsOf(C.bt.smart, K);
  const month = v => v / H * 30; const ci = bootstrap(dailyDiff(C.bt.smart, C.bt.historic, K));
  const per = K.map(k => ({ k, g: C.bt.smart.totals[k].profit - C.bt.historic.totals[k].profit, dw: C.bt.smart.totals[k].waste - C.bt.historic.totals[k].waste, hw: C.bt.historic.totals[k].waste, sw: C.bt.smart.totals[k].waste })).sort((a, b) => b.g - a.g);
  const noTime = K.reduce((a, k) => a + C.recon[k].series.filter(x => x.method === "statistical").length, 0), soAll = K.reduce((a, k) => a + C.recon[k].series.filter(x => x.row.sold_out).length, 0);
  const recs = [];
  recs.push({ t: "Order with the forecast plan every night", d: `Copy tonight's order from the dashboard instead of using last week's sales. In the replay this earned ${sAED(month(s.profit - h.profit))} a month (95% range ${sAED(ci.lo)} to ${sAED(ci.hi)}) and turned away ${fmtN(h.unmet - s.unmet)} fewer customers.`, impact: month(s.profit - h.profit), effort: 1, tags: ["5 minutes a night"] });
  if (per[0] && per[0].g > 0 && K.length > 1) recs.push({ t: `Start with ${shortName(per[0].k).toLowerCase()}`, d: `It gains most: ${sAED(month(per[0].g))} a month on its own. If staff can change only one habit this week, make it this one.`, impact: month(per[0].g), effort: 1, tags: ["quick win"] });
  recs.push({ t: "Write down the time you sell out", d: `${pct(noTime / Math.max(1, soAll))} of sell-out days have no time noted, so their real demand is guessed statistically. In testing, the sell-out time cut the demand error from about 23% to about 2%.`, impact: Math.max(150, month(s.profit - h.profit) * 0.15), effort: 0.5, tags: ["free", "better data"] });
  const wUp = per.filter(x => x.dw > 0 && C.S.items[x.k].markdownPct > 0);
  if (wUp.length) { const cost = wUp.reduce((a, x) => a + x.dw * (C.S.items[x.k].cost + C.S.items[x.k].disposal), 0);
    recs.push({ t: `Discount ${andList(wUp.map(x => shortName(x.k).toLowerCase()))} earlier in the evening`, d: `The plan carries more of these, so waste rises (${wUp.map(x => `${fmtN(x.hw)} → ${fmtN(x.sw)}`).join(", ")} units in ${H} days). Moving the discount earlier would win back part of the ${fmtAED(month(cost))} a month this costs.`, impact: month(cost) * 0.4, effort: 2, tags: ["test it"] }); }
  const wDown = per.filter(x => x.hw > 0 && x.sw < x.hw * 0.5);
  if (wDown.length) recs.push({ t: `Replace fixed orders for ${andList(wDown.map(x => shortName(x.k).toLowerCase()))} with nightly top-ups`, d: `Waste falls from ${wDown.map(x => `${fmtN(x.hw)} to ${fmtN(x.sw)}`).join(", ")} units when the order follows the stock on hand. Ask the supplier to allow changing the quantity each night.`, impact: Math.max(50, month(wDown.reduce((a, x) => a + x.g, 0))), effort: 2.5, tags: ["supplier talk"] });
  recs.push({ t: "Plan Ramadan, Eid and National Day a week ahead", d: `These days change demand by up to ${pct(Math.max(...K.map(k => Math.max(Math.abs(C.modelsLive[k].ram - 1), Math.abs(C.modelsLive[k].eid - 1)))))}. The 14-day forecast flags them, so warn the supplier early about bigger or smaller orders.`, impact: Math.max(100, month(s.profit - h.profit) * 0.1), effort: 1.5, tags: ["calendar"] });
  recs.forEach(r => r.score = r.impact / r.effort); recs.sort((a, b) => b.score - a.score);
  const effortLab = e => e <= 0.5 ? "Very low effort" : e <= 1 ? "Low effort" : e <= 2 ? "Medium effort" : "Higher effort";
  $("ins-ladder").innerHTML = recs.map((r, i) => `<div class="rung"><span class="rank">${i + 1}</span><div><b>${esc(r.t)}</b><p class="ink2 small" style="margin-top:3px">${r.d}</p></div><div class="tags"><span class="pill good">≈ ${fmtAED(r.impact)} / month</span><span class="pill neutral">${effortLab(r.effort)}</span>${r.tags.map(t => `<span class="pill neutral">${esc(t)}</span>`).join("")}</div></div>`).join("");
  const maxI = Math.max(...recs.map(r => r.impact), 1);
  $("ins-matrix").innerHTML = `<span class="q" style="left:0;top:0">Quick wins</span><span class="q" style="right:0;top:0">Big projects</span><span class="q" style="left:0;bottom:0">Small tweaks</span><span class="q" style="right:0;bottom:0">Skip for now</span>` +
    recs.map((r, i) => `<span class="dotm" style="left:${10 + 80 * Math.min(1, r.effort / 3)}%;top:${88 - 72 * Math.min(1, Math.max(0, r.impact) / maxI)}%" title="${esc(r.t)}">${i + 1}</span>`).join("");
  tell("tell-matrix", `${recs.filter(r => r.effort <= 1).length} of ${recs.length} recommendations are low effort.`, `Numbers match the list. Up is more money, right is more work, so start top-left. Impact figures come from the replay; the data and discount ideas are rough estimates to test, not promises.`);
  const F = K.map(k => C.fc[k]).filter(Boolean); const wape = F.reduce((a, f) => a + f.wape, 0) / Math.max(1, F.length), wapeN = F.reduce((a, f) => a + f.wapeNaive, 0) / Math.max(1, F.length);
  const concl = [
    ["🎯", "Ordering by forecast beats ordering by habit", `${sAED(month(s.profit - h.profit))} a month, with ${pct((h.unmet - s.unmet) / Math.max(1, h.unmet))} fewer customers turned away and ${pct(Math.abs(s.waste - h.waste) / Math.max(1, h.waste))} ${s.waste <= h.waste ? "less" : "more"} waste.`],
    ["🔍", "Sales records understate demand", `Sell-outs hide customers. The forecast, which accounts for them, is off by ${pct(wape)} on a typical day against ${pct(wapeN)} for last week's sales.`],
    ["🛡️", "A safety buffer pays", `Turning a customer away costs several times more than a leftover, so the best stock levels sit in the 90s, not at the average.`],
    ["🤖", "The learning agent reaches the same answer", planAvail("rl") ? `Trained only on past days, it found nearly the same stock levels and made ${sAED(month(totalsOf(C.bt.rl, K).profit - h.profit))} a month over your orders.` : "Once trained, it is compared with the forecast plan on the same replay."]];
  $("ins-conclusions").innerHTML = concl.map(([e, b, t]) => `<div class="finding"><span class="emo">${e}</span><b>${b}</b><span class="ink2 small">${t}</span></div>`).join("");
  const next = [["🌦️", "Weather and events", "Add temperature, rain and nearby events to the forecast; hot days and concerts change demand."], ["🧾", "Connect the till", "Pull sales and the sell-out time from the POS each night, so nobody has to type them."],
    ["📲", "Send the order automatically", "Message the supplier tonight's order at closing, after a one-tap check by the manager."], ["🏷️", "Smarter discounts", "Learn the best time and size of the evening discount for each item."],
    ["🏪", "More branches", "Share stock between branches and learn from all of them at once."]];
  $("ins-next").innerHTML = next.map(([e, b, t]) => `<div class="finding" style="padding:12px"><span class="emo" style="font-size:1.2rem">${e}</span><b>${b}</b><span class="ink2 small">${t}</span></div>`).join("");
  $("ins-limits").innerHTML = [App.source === "sample" ? "The numbers come from generated sample data, not a real café. Upload real sales before acting on them." : "Results depend on how complete your file is; check the Data & EDA tab.",
    "Demand on sell-out days is estimated, not observed. Days without a sell-out time are less certain.",
    "How many turned-away customers stop coming is a setting you choose, not something measured. Change it in Settings to see how much it matters.",
    "The replay assumes customers would have behaved the same way under a different plan.",
    "The AI agent learns inside the same simulator, so it can't discover anything the simulator leaves out (prices, promotions, competitors).",
    "Correlations on the Data & EDA tab show links, not causes. The what-if desk is model-based, not causal."].map(t => `<li>${esc(t)}</li>`).join("");
}

// ------------------------------------------------------------ daily log
const LOG_FIELDS = [["ordered", "Ordered"], ["received", "Delivered"], ["sold", "Sold full price"], ["sold_markdown", "Sold at discount"], ["wasted", "Thrown away"], ["closing_stock", "Left at close"], ["sold_out_time", "Sold out at"]];
function renderLog() {
  const C = App.computed; if (!$("log-date").value) $("log-date").value = E.addDays(C.dates[C.dates.length - 1], 1);
  const date = $("log-date").value; const doc = App.logDocs[date]; const plan = App.plans[date];
  $("log-status").textContent = !App.db ? "Saving isn't available in this view" : App.canWrite === false ? "You can view the log but not change it" : doc ? "This day is saved. Edit and save again to update it." : "";
  $("log-form").innerHTML = `<table><thead><tr><th>Item</th>${LOG_FIELDS.map(f => `<th>${f[1]}</th>`).join("")}</tr></thead><tbody>${C.keys.map(k => { const v = (doc && doc.items && doc.items[k]) || {};
    return `<tr><td><span class="policy-key">${swatch(k)}${esc(shortName(k))}</span></td>${LOG_FIELDS.map(([f]) => f === "sold_out_time"
      ? `<td><input class="log-in" style="width:110px;font-family:var(--body)" type="time" id="lg-${k}-${f}" value="${esc(v[f] || "")}" aria-label="${esc(shortName(k))} sold out at"></td>`
      : `<td><input class="log-in" type="number" min="0" step="1" inputmode="numeric" id="lg-${k}-${f}" value="${v[f] ?? (f === "ordered" && plan ? plan.orders?.[k] ?? "" : "")}" aria-label="${esc(shortName(k))} ${f}"></td>`).join("")}</tr>`; }).join("")}</tbody></table>
    <p class="muted small" style="margin-top:8px">${plan ? `The plan saved for this day is filled into "Ordered". ` : ""}Leave "Sold out at" empty if you didn't run out. Only "Sold full price" is needed for a row to count.</p>`;
  $("btn-log-save").disabled = !App.db || App.canWrite === false;
  const days = Object.keys(App.logDocs).sort().reverse().slice(0, 30);
  $("log-list").innerHTML = days.length ? `<table><thead><tr><th>Date</th>${C.keys.map(k => `<th class="r">${esc(shortName(k))} sold / thrown</th>`).join("")}<th></th></tr></thead><tbody>${days.map(d => `<tr><td>${longDate(d)}</td>${C.keys.map(k => { const v = App.logDocs[d].items?.[k]; return `<td class="r num">${v && v.sold != null && v.sold !== "" ? `${v.sold} / ${v.wasted ?? 0}` : "–"}</td>`; }).join("")}<td><button class="btn small" data-edit="${d}">Edit</button></td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No days saved yet. Fill in the form above at closing time; each saved day joins the history and sharpens tomorrow's order.</p>`;
  $("log-list").querySelectorAll("[data-edit]").forEach(b => b.onclick = () => { $("log-date").value = b.dataset.edit; renderLog(); window.scrollTo({ top: 0, behavior: reduceMotion() ? "auto" : "smooth" }); });
}
async function saveLog() {
  const C = App.computed, date = $("log-date").value; if (!App.db || !date) return; const items = {};
  for (const k of C.keys) { const v = {}; let any = false;
    for (const [f] of LOG_FIELDS) { const raw = $(`lg-${k}-${f}`).value.trim(); if (raw === "") continue; v[f] = f === "sold_out_time" ? raw : Math.max(0, Math.round(+raw || 0)); any = true; }
    if (any) { v.sold_out = v.sold_out_time ? 1 : (v.closing_stock === 0 && !v.wasted && !v.sold_markdown ? 1 : 0); items[k] = v; } }
  if (!Object.keys(items).length) { toast("Fill in at least one item first"); return; }
  if (Object.values(items).some(v => v.sold == null)) { toast("Add 'Sold full price' for each item you fill in"); return; }
  try { $("btn-log-save").disabled = true; await App.db.collection("log").doc(date).set({ date, items, savedAt: new Date().toISOString() }); toast("Day saved"); }
  catch (e) { toast(e && e.code === "invalid_argument" ? "You don't have permission to save here" : "Couldn't save. Try again in a moment."); if (e && e.code === "invalid_argument") App.canWrite = false; }
  finally { renderLog(); }
}
async function savePlan() {
  if (!App.db || !App.lastPlan) return; const orders = Object.fromEntries(App.lastPlan.items.map(x => [x.k, x.order]));
  try { await App.db.collection("plans").doc(App.planDate).set({ date: App.planDate, orders, savedAt: new Date().toISOString() }); toast(`Plan for ${prettyDate(App.planDate)} saved to the daily log`); }
  catch (e) { toast(e && e.code === "invalid_argument" ? "You don't have permission to save here" : "Couldn't save. Try again in a moment."); }
}

// ------------------------------------------------------------ settings
const ITEM_FIELDS = [["name", "Name", "text"], ["unit", "Unit", "text"], ["price", "Price (AED)", 0.5], ["cost", "Cost (AED)", 0.1], ["shelf", "Shelf life (days)", 1], ["pack", "Pack size", 1],
  ["fridgeSlots", "Fridge space per unit", 0.1], ["markdownPct", "End-of-day discount", "pct"], ["markdownTake", "Discounted that sell", "pct"], ["disposal", "Disposal cost (AED)", 0.1],
  ["hold", "Fridge cost per night (AED)", 0.05], ["freshPick", "Customers who pick freshest", "pct"], ["subTo", "If sold out, some buy", "sub"], ["subRate", "…share who switch", "pct"]];
function renderSettings() {
  const C = App.computed, S = App.S;
  $("set-items").innerHTML = `<thead><tr><th>Setting</th>${C.keys.map(k => `<th>${swatch(k)} ${esc(shortName(k))}</th>`).join("")}</tr></thead><tbody>${ITEM_FIELDS.map(([f, lab, type]) => `<tr><td>${lab}</td>${C.keys.map(k => { const v = S.items[k][f]; const id = `si-${k}-${f}`;
    if (type === "text") return `<td><input class="wide" id="${id}" value="${esc(v)}" aria-label="${esc(lab)}"></td>`;
    if (type === "sub") return `<td><select id="${id}" aria-label="${esc(lab)}"><option value="">Nothing</option>${C.keys.filter(x => x !== k).map(x => `<option value="${x}" ${v === x ? "selected" : ""}>${esc(shortName(x))}</option>`).join("")}</select></td>`;
    if (type === "pct") return `<td><input type="number" min="0" max="100" step="5" id="${id}" value="${Math.round(v * 100)}" aria-label="${esc(lab)}"> %</td>`;
    return `<td><input type="number" min="0" step="${type}" id="${id}" value="${v}" aria-label="${esc(lab)}"></td>`; }).join("")}</tr>`).join("")}</tbody>`;
  for (const [f, , type] of ITEM_FIELDS) for (const k of C.keys) { const el = $(`si-${k}-${f}`);
    el.onchange = () => { let v = el.value; if (type === "pct") v = Math.min(1, Math.max(0, (+v || 0) / 100)); else if (type !== "text" && type !== "sub") v = Math.max(0, +v || 0);
      if (f === "shelf") v = Math.min(14, Math.max(1, Math.round(v))); if (f === "pack") v = Math.min(500, Math.max(1, Math.round(v))); if (f === "price") v = Math.max(0.1, v);
      if (type === "text" && !String(v).trim()) v = S.items[k][f]; S.items[k][f] = v; settingsChanged(); }; }
  const g = S.global;
  const field = (id, lab, val, step, suffix = "", hint = "") => `<label class="field">${lab}<span style="display:flex;gap:8px;align-items:center"><input type="number" min="0" step="${step}" id="${id}" value="${val}" style="max-width:120px">${suffix}</span>${hint ? `<span class="muted">${hint}</span>` : ""}</label>`;
  $("set-churn").innerHTML = field("sg-lostShare", "Chance a turned-away customer stops coming for a while", Math.round(g.lostShare * 100), 1, "%") + field("sg-visitsPerMonth", "Visits per month by a regular", g.visitsPerMonth, 1) +
    field("sg-comebackHalfLife", "Days until half of them come back", g.comebackHalfLife, 1, "days") +
    `<div class="note">With these numbers, each customer turned away also costs future profit from regulars who stop coming: ${C.keys.map(k => `${esc(shortName(k))} <b>AED ${fmtN(E.criticalRatio(S.items[k], g).churnCost, 1)}</b>`).join(", ")}, on top of the sale you missed.</div>`;
  $("set-other").innerHTML = field("sg-fridgeCapacity", "Fridge capacity (slots)", g.fridgeCapacity, 1, "", "A sandwich takes 1 slot; set each item's space in the table.") +
    field("sg-supplierShortP", "Deliveries that arrive short", Math.round(g.supplierShortP * 100), 1, "%") + field("sg-supplierMissP", "Deliveries that don't come", Math.round(g.supplierMissP * 100), 1, "%") +
    field("sg-holdoutDays", "Days in the replay", g.holdoutDays, 7, "days");
  const pctKeys = ["lostShare", "supplierShortP", "supplierMissP"];
  for (const key of ["lostShare", "visitsPerMonth", "comebackHalfLife", "fridgeCapacity", "supplierShortP", "supplierMissP", "holdoutDays"]) { const el = $("sg-" + key);
    el.onchange = () => { let v = Math.max(0, +el.value || 0); if (pctKeys.includes(key)) v = Math.min(1, v / 100); if (key === "comebackHalfLife") v = Math.max(1, v); if (key === "holdoutDays") v = Math.min(365, Math.max(14, Math.round(v))); if (key === "visitsPerMonth") v = Math.min(60, v);
      g[key] = v; settingsChanged(); }; }
}
function settingsChanged() { saveSettings(); recompute({ delay: 250 }); }

// ------------------------------------------------------------ data view & glossary
const COLS = [["date", "yes", "Day, as 2026-10-19 or 19/10/2026"], ["item", "yes", "Item name, e.g. croissant"], ["sold", "yes", "Units sold at full price"], ["closing_stock", "", "Units left at closing (finds sell-out days)"],
  ["sold_out_time", "", "Time you ran out, e.g. 14:30 (measures hidden demand)"], ["ordered", "", "Units ordered for that day"], ["received", "", "Units actually delivered"], ["opening_stock", "", "Units on hand after the delivery"],
  ["sold_markdown", "", "Units sold at the end-of-day discount"], ["wasted", "", "Units thrown away"], ["sold_out", "", "1 if you ran out, else 0"], ["unit_price", "", "Selling price"], ["unit_cost", "", "Cost per unit"]];
function renderData() {
  const C = App.computed;
  $("col-guide").innerHTML = `<thead><tr><th>Column</th><th>Needed</th><th>What it is</th></tr></thead><tbody>${COLS.map(c => `<tr><td><code>${c[0]}</code></td><td>${c[1] ? "Yes" : "Optional"}</td><td class="wrap">${c[2]}</td></tr>`).join("")}</tbody>`;
  $("data-summary").innerHTML = `<table><thead><tr><th>Item</th><th class="r">Days</th><th>From</th><th>To</th><th class="r">Avg sold</th><th class="r">Sell-out days</th><th class="r">With time</th><th class="r">Thrown away</th></tr></thead><tbody>${C.keys.map(k => { const s = C.recon[k].series;
    return `<tr><td><span class="policy-key">${swatch(k)}${esc(C.S.items[k].name)}</span></td><td class="r num">${s.length}</td><td>${s[0].date}</td><td>${s[s.length - 1].date}</td><td class="r num">${fmtN(s.reduce((a, x) => a + x.row.sold, 0) / s.length, 1)}</td><td class="r num">${s.filter(x => x.row.sold_out).length}</td><td class="r num">${s.filter(x => x.method === "sell-out time").length}</td><td class="r num">${fmtN(s.reduce((a, x) => a + (x.row.wasted || 0), 0))}</td></tr>`; }).join("")}</tbody></table>`;
  const dl = !!App.downloads; ["btn-dl-template", "btn-dl-data", "btn-dl-pred", "btn-dl-order"].forEach(id => $(id).hidden = !dl);
}
const GLOSSARY = [["Demand", "How many customers wanted an item that day, whether or not you had it.", "40 people asked for a croissant; you had 34."],
  ["Hidden demand", "Customers who came after you sold out. They never appear in sales.", "Sold out at 2 pm, so the 3–8 pm croissant customers are invisible."],
  ["Forecast", "The expected number of customers for a future day, from past patterns.", "Saturday: about 59 croissant customers."],
  ["Likely range (80%)", "The band where the real number lands on about 8 days in 10.", "42–78 means most Saturdays fall in there."],
  ["Typical error (WAPE)", "On average, how far the forecast is from what really happened, as a % of demand.", "22% on 40 customers ≈ 9 customers off."],
  ["Bias", "Whether a method usually guesses too high (+) or too low (−).", "Last week's sales run about 13% low."],
  ["Service level", "How often the stock should be enough for everyone who comes.", "95% = run short on about 1 day in 20."],
  ["Safety buffer", "Extra stock above the forecast, kept for busy surprises.", "Forecast 40, stock 48: buffer of 8."],
  ["Rule of thumb (critical ratio)", "Cost of turning someone away ÷ (that + cost of a leftover). Gives a starting service level.", "AED 18 ÷ (18 + 2) = 90%."],
  ["Churn / lost regulars", "Customers who stop coming for a while after being turned away.", "12% of disappointed regulars stay away for a few weeks."],
  ["Replay (backtest)", "Re-running past days with a different plan to see what would have happened.", "The last 90 days, ordered by the forecast plan."],
  ["95% range (bootstrap)", "How sure we are about a gain, from re-sampling weeks of the replay many times.", "+2,400 to +4,000 a month: very likely positive."],
  ["Grid search / tuning", "Trying many settings and keeping the one that scores best on past days.", "Service levels from 30% to 99.5%."],
  ["Reinforcement learning", "A method that learns by trial and error, guided only by rewards.", "The agent practises ordering and feels the profit."],
  ["Q-value", "The agent's score for 'in this situation, this choice pays this much over time'.", "Weekday, empty fridge, stock to 1.6×: high score."],
  ["Exploration", "Trying a random choice now and then, to discover better options.", "5% of practice days are experiments."],
  ["Correlation", "A number from −1 to +1 for how two things move together. Not proof of cause.", "Juice and weekends: +0.5."],
  ["What-if (not causal)", "Changing the model's inputs to see how the plan reacts. It doesn't predict how the world reacts.", "+20% demand → the plan orders more."]];
function renderGlossary() { $("gloss").innerHTML = GLOSSARY.map(([t, d, e]) => `<div class="term"><b>${esc(t)}</b><span class="ink2 small">${esc(d)}</span><span class="ex">e.g. ${esc(e)}</span></div>`).join(""); }
async function download(filename, text) { if (!App.downloads) return;
  try { await App.downloads.save({ filename, data: text }); } catch (e) { if (e && e.code !== "declined") toast("The download couldn't start here"); } }

// ------------------------------------------------------------ metrics for verification
function publishMetrics() {
  const C = App.computed; const keys = C.keys; const m = { sig: { rows: C.rows.length, last: C.dates[C.dates.length - 1], hold0: C.hold[0], H: C.hold.length }, plans: {}, items: {} };
  for (const p of ["historic", "smart", "rule", "rl"]) if (C.bt[p]) m.plans[p] = totalsOf(C.bt[p], keys);
  for (const k of keys) { const f = C.fc[k]; const s = C.recon[k].series;
    m.items[k] = { q: C.tune.q[k], qLive: C.tuneLive.q[k], rule: C.ruleQ[k], wape: f ? f.wape : null, wapeNaive: f ? f.wapeNaive : null, coverage: f ? f.coverage : null,
      soldOutDays: s.filter(x => x.row.sold_out).length, turnedAway: s.reduce((a, x) => a + Math.max(0, x.y - x.row.sold), 0), r: C.recon[k].model.r, L: C.recon[k].model.L,
      profitHist: C.bt.historic.totals[k].profit, profitSmart: C.bt.smart.totals[k].profit }; }
  const so = C.rows.filter(r => r.sold_out); m.eda = { rows: C.rows.length, days: C.dates.length, soldOutRows: so.length, soldOutWithTime: so.filter(r => E.parseClock(r.sold_out_time) != null).length,
    supplierProblems: C.rows.filter(r => r.ordered > 0 && r.received < r.ordered).length, wasted: C.rows.reduce((a, r) => a + (r.wasted || 0), 0) };
  try { const P = planOrder(null); m.tonight = { date: App.planDate, orders: Object.fromEntries(P.items.map(x => [x.k, x.order])) }; } catch (e) { /* ignore */ }
  window.__SCR = m;
}

// ------------------------------------------------------------ views & events
const HASH = { overview: "overview", eda: "eda", forecast: "forecast", ai: "ai", score: "scoreboard", tuning: "tuning", order: "order", live: "live", insights: "insights", log: "log", settings: "setup", data: "data", glossary: "glossary" };
function showView(v) {
  App.view = v; document.querySelectorAll("nav.tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === v)));
  document.querySelectorAll("section.view").forEach(s => s.hidden = s.id !== "view-" + v);
  try { history.replaceState(null, "", "#" + HASH[v]); } catch (e) { /* ignore */ }
  if (v !== "live") stopLive();
  if (v === "overview") countUp($("ov-kpis"));
  for (const c of Object.values(App.charts)) c.resize();
}
document.querySelectorAll("nav.tabs button").forEach(b => b.addEventListener("click", () => showView(b.dataset.view)));
document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => showView(b.dataset.go)));
$("f-plan").addEventListener("change", e => { App.plan = e.target.value; saveView(); stopLive(); renderSelected(); renderRail(); renderWhatIf(); });
$("f-period").addEventListener("change", e => { App.period = e.target.value; saveView(); renderEDA(); renderForecast(); });
$("f-learn").addEventListener("change", e => { App.learn = e.target.checked; saveView(); document.body.classList.toggle("learning", App.learn); });
$("plan-date").addEventListener("change", e => { if (!e.target.value) return; App.planDate = e.target.value; App.planDateAuto = false; resetStockDefaults(); renderOrderForm(); renderOrder(); });
$("btn-copy").addEventListener("click", () => { const t = orderText();
  navigator.clipboard.writeText(t).then(() => toast("Order list copied"), () => { const ta = document.createElement("textarea"); ta.value = t; ta.style.cssText = "width:100%;height:120px;margin-top:10px"; $("fridge").after(ta); ta.select(); toast("Select and copy the text below"); }); });
$("btn-dl-order").addEventListener("click", () => download(`order-${App.planDate}.csv`, E.toCSV(App.lastPlan.items.map(x => ({ date: App.planDate, item: x.k, name: x.it.name, order_units: x.order, packs: x.order / x.it.pack, pack_size: x.it.pack, expected_customers: Math.round(x.si.mu), stock_on_hand: x.si.have, chance_of_selling_out: (x.out.pOut * 100).toFixed(0) + "%" })), ["date", "item", "name", "order_units", "packs", "pack_size", "expected_customers", "stock_on_hand", "chance_of_selling_out"])));
$("btn-save-plan").addEventListener("click", savePlan);
$("btn-train").addEventListener("click", () => { App.rlOpts.episodes = +$("ai-episodes").value; trainRL(); });
$("btn-log-save").addEventListener("click", saveLog);
$("log-date").addEventListener("change", renderLog);
$("btn-log-fill").addEventListener("click", () => { const d = $("log-date").value; const plan = App.plans[d]; if (!plan) { toast("No plan saved for this day"); return; }
  for (const [k, n] of Object.entries(plan.orders || {})) { const el = $(`lg-${k}-ordered`); if (el) el.value = n; } });
$("btn-reset").addEventListener("click", () => { const base = JSON.parse(JSON.stringify(E.DEFAULT_SETTINGS)); App.S = App.source === "sample" ? base : { global: base.global, items: {} }; saveSettings(); recompute(); });
$("live-play").addEventListener("click", () => { const L = App.live; if (L.playing) { stopLive(); return; } if (L.i >= App.computed.hold.length) L.i = 0;
  L.playing = true; $("live-play").textContent = "Pause"; L.timer = setInterval(tickLive, 1000 / L.speed); });
$("live-reset").addEventListener("click", () => { stopLive(); App.live.i = 0; renderLive(); });
$("live-speed").addEventListener("change", e => { const L = App.live; L.speed = +e.target.value; if (L.playing) { clearInterval(L.timer); L.timer = setInterval(tickLive, 1000 / L.speed); } });
$("btn-dl-template").addEventListener("click", () => download("cafe-sales-template.csv", E.toCSV([
  { date: "2026-10-19", item: "croissant", ordered: 48, received: 48, opening_stock: 48, sold: 41, sold_markdown: 3, wasted: 4, closing_stock: 0, sold_out: 0, sold_out_time: "", unit_price: 12, unit_cost: 4 },
  { date: "2026-10-19", item: "sandwich", ordered: 24, received: 24, opening_stock: 27, sold: 27, sold_markdown: 0, wasted: 0, closing_stock: 0, sold_out: 1, sold_out_time: "14:30", unit_price: 28, unit_cost: 11 }],
  ["date", "item", "ordered", "received", "opening_stock", "sold", "sold_markdown", "wasted", "closing_stock", "sold_out", "sold_out_time", "unit_price", "unit_cost"])));
$("btn-dl-data").addEventListener("click", () => { const C = App.computed; const out = [];
  for (const k of C.keys) for (const s of C.recon[k].series) out.push({ ...s.row, estimated_demand: s.y.toFixed(1), estimate_method: s.method });
  out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  download("sales-cleaned-with-estimated-demand.csv", E.toCSV(out, ["date", "item", "ordered", "received", "opening_stock", "sold", "sold_markdown", "wasted", "closing_stock", "sold_out", "sold_out_time", "estimated_demand", "estimate_method"])); });
$("btn-dl-pred").addEventListener("click", () => { const C = App.computed; const out = []; const last = C.dates[C.dates.length - 1];
  for (const k of C.keys) { const m = C.recon[k].model; for (let i = 1; i <= 14; i++) { const d = E.addDays(last, i), mu = m.predict(d); out.push({ date: d, item: k, forecast: mu.toFixed(1), likely_low: E.nbQuantile(mu, m.r, 0.1), likely_high: E.nbQuantile(mu, m.r, 0.9), day_type: E.dayInfo(d).label }); } }
  download("forecast-14-days.csv", E.toCSV(out, ["date", "item", "forecast", "likely_low", "likely_high", "day_type"])); });
$("file-sales").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; let text = ""; try { text = await f.text(); } catch (err) { showAlert("crit", `Couldn't read ${f.name}.`); return; } e.target.value = "";
  const res = loadCSVText(text);
  if (res.errors.length) { showAlert("crit", `Couldn't use ${f.name}: ${res.errors.join(" ")}`); return; }
  const days = new Set(res.rows.map(r => r.date)).size;
  if (days < 42) { showAlert("crit", `${f.name} covers ${days} day${days === 1 ? "" : "s"}. The forecast needs at least 6 weeks of daily sales.`); return; }
  App.source = "file"; App.fileName = f.name; App.baseRows = res.rows; App.warnings = res.warnings; App.rawInfo = res.info; App.rl = null; App.items = null; App.planDateAuto = true; App.live.i = 0;
  loadSettings(); recompute({ trainRL: true }); showView("overview"); toast(`Loaded ${res.rows.length} rows from ${f.name}`); });
$("btn-sample").addEventListener("click", () => { const res = loadCSVText(SAMPLE.csv); App.source = "sample"; App.fileName = null; App.baseRows = res.rows; App.rawInfo = res.info; App.warnings = []; App.rl = null; App.items = null; App.planDateAuto = true; App.live.i = 0; loadSettings(); recompute({ trainRL: true }); });
$("file-profile").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; const { records } = E.parseCSV(await f.text()); e.target.value = "";
  const p = {}; for (const r of records) { if (!r.item || r.hour == null) continue; const k = r.item.trim().toLowerCase().replace(/\s+/g, "_"); const h = +r.hour - 7; if (!(h >= 0 && h <= 14)) continue;
    p[k] = p[k] || { normal: Array(15).fill(0), ramadan: Array(15).fill(0) }; p[k].normal[h] = +r.share_normal || 0; p[k].ramadan[h] = +(r.share_ramadan || r.share_normal) || 0; }
  for (const v of Object.values(p)) for (const key of ["normal", "ramadan"]) { const s = v[key].reduce((a, b) => a + b, 0); v[key] = s > 0 ? v[key].map(x => x / s) : E.GENERIC_PROFILE.slice(); }
  if (!Object.keys(p).length) { showAlert("crit", "The hourly file needs the columns item, hour and share_normal."); return; }
  App.profiles = { ...App.profiles, ...p }; recompute(); toast("Hourly pattern loaded"); });
const rerenderCharts = () => { if (!App.computed) return; renderSelected(); };
try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", rerenderCharts); } catch (e) { /* old browsers */ }
new MutationObserver(rerenderCharts).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ------------------------------------------------------------ capabilities (light up when available)
async function connect() {
  if (!window.claude || typeof window.claude.use !== "function") return;
  try { App.downloads = await window.claude.use("downloads"); } catch (e) { App.downloads = null; }
  if (App.computed) renderData();
  try { App.user = await window.claude.use("user"); } catch (e) { App.user = null; }
  try { if (App.user && App.user.can) { const c = await App.user.can("data.write"); App.canWrite = c === null ? null : !!c; } } catch (e) { /* unknown */ }
  try { App.db = await window.claude.use("db"); } catch (e) { App.db = null; }
  if (!App.db) { if (App.computed) renderLog(); return; }
  $("btn-save-plan").hidden = App.canWrite === false;
  App.db.collection("log").onSnapshot(snap => { const docs = {}; snap.docs.forEach(d => { const v = d.data(); if (v && v.items) docs[d.id] = v; });
    const changed = JSON.stringify(docs) !== JSON.stringify(App.logDocs); App.logDocs = docs; if (changed) recompute({ delay: 300 }); else renderLog(); }, () => { /* log unavailable */ });
  App.db.collection("plans").onSnapshot(snap => { const p = {}; snap.docs.forEach(d => p[d.id] = d.data()); App.plans = p; if (App.computed) renderLog(); }, () => {});
  if (App.computed) renderLog();
}

// ------------------------------------------------------------ boot
(function boot() {
  const res = loadCSVText(SAMPLE.csv); App.baseRows = res.rows; App.rawInfo = res.info;
  loadSettings(); loadView();
  const h = (location.hash || "").slice(1); const v = Object.keys(HASH).find(k => HASH[k] === h);
  computeAll(); renderAll(); showView(v || "overview");
  setTimeout(() => trainRL(), 1200);
  connect();
})();
