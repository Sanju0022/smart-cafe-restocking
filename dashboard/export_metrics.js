// Runs the dashboard's engine exactly as the page does (same data, settings and seeds) and prints the numbers as JSON.
// Usage: node export_metrics.js <daily_sales.csv> <hourly_profile.csv> [--rl] > metrics.json
const fs = require("fs"); const path = require("path"); require(path.join(__dirname, "engine.js")); const E = globalThis.Engine;
const [salesPath, profPath] = process.argv.slice(2); const withRL = process.argv.includes("--rl");
const rows = E.cleanRecords(E.parseCSV(fs.readFileSync(salesPath, "utf8")).records).rows;
const profiles = {}; for (const r of E.parseCSV(fs.readFileSync(profPath, "utf8")).records) { (profiles[r.item] = profiles[r.item] || { normal: [], ramadan: [] }); profiles[r.item].normal.push(+r.share_normal); profiles[r.item].ramadan.push(+r.share_ramadan); }
const S = JSON.parse(JSON.stringify(E.DEFAULT_SETTINGS)); const keys = [...new Set(rows.map(r => r.item))];
const Sa = { global: S.global, items: Object.fromEntries(keys.map(k => [k, S.items[k]])) };
const rowsBy = Object.fromEntries(rows.map(r => [r.date + "|" + r.item, r]));
const dates = [...new Set(rows.map(r => r.date))].sort();
const recon = E.prepareRecon(rows, Sa, profiles);
const H = Math.max(14, Math.min(Sa.global.holdoutDays, Math.floor(dates.length / 3)));
const hold = dates.slice(-H), pre = dates.filter(d => d < hold[0]), tuneDates = pre.slice(-180);
const reconTrain = E.prepareRecon(rows.filter(r => r.date < hold[0]), Sa, profiles);
const modelsTrain = Object.fromEntries(keys.map(k => [k, reconTrain[k].model])), modelsLive = Object.fromEntries(keys.map(k => [k, recon[k].model]));
const tune = E.tuneQ({ S: Sa, recon: reconTrain, rowsByDateItem: rowsBy, dates: tuneDates, models: modelsTrain });
const tuneLive = E.tuneQ({ S: Sa, recon, rowsByDateItem: rowsBy, dates: dates.slice(-180), models: modelsLive });
const ruleQ = Object.fromEntries(keys.map(k => [k, Math.min(0.995, E.criticalRatio(Sa.items[k], Sa.global).q)]));
const start = E.startStateFrom(Sa, rowsBy, hold[0]);
const run = (policy, q, rl) => E.backtest({ S: Sa, recon, rowsByDateItem: rowsBy, dates: hold, policy, models: modelsTrain, q, rl, startState: start });
const bt = { historic: run("historic"), smart: run("smart", tune.q), rule: run("smart", ruleQ) };
let rl = null;
if (withRL) { rl = {}; const opts = { exploringStarts: true, visitAlpha: true, doubleQ: true, informedInit: true, ensemble: 3, tidy: true, episodes: 1500 };
  for (const k of keys) rl[k] = E.trainRL({ S: Sa, item: k, recon: reconTrain, models: modelsTrain, dates: pre, opts }); bt.rl = run("rl", null, rl); }
const totals = b => { const T = { profit: 0, waste: 0, received: 0, unmet: 0, demand: 0, soldOutDays: 0, lost: 0, sold: 0, revenue: 0 }; for (const k of keys) for (const f in T) T[f] += b.totals[k][f]; return T; };
const fc = Object.fromEntries(keys.map(k => [k, E.forecastBacktest(recon[k].series, Math.min(56, Math.floor(recon[k].series.length / 4)))]));
// tonight (day after the last row, stock from the last closing count)
const last = dates[dates.length - 1], planDate = E.addDays(last, 1); const state = E.newState(Sa), levels = {};
for (const k of keys) { const it = Sa.items[k], row = rowsBy[last + "|" + k]; const total = row && row.closing_stock != null && it.shelf > 1 ? row.closing_stock : 0; const lastDay = it.shelf > 2 ? Math.round(total * 0.4) : total;
  if (it.shelf >= 2) { state[k].stock[0] = it.shelf === 2 ? total : Math.min(lastDay, total); if (it.shelf > 2) state[k].stock[it.shelf - 2] += total - Math.min(lastDay, total); }
  state[k].lost = recon[k].lostNow; levels[k] = modelsLive[k].L; }
const tonight = E.smartOrders({ S: Sa, state, date: planDate, models: modelsLive, q: tuneLive.q, levels });
const so = rows.filter(r => r.sold_out);
const out = { sig: { rows: rows.length, last, hold0: hold[0], H }, plans: Object.fromEntries(Object.entries(bt).map(([p, b]) => [p, totals(b)])), items: {},
  eda: { rows: rows.length, days: dates.length, soldOutRows: so.length, soldOutWithTime: so.filter(r => E.parseClock(r.sold_out_time) != null).length, supplierProblems: rows.filter(r => r.ordered > 0 && r.received < r.ordered).length, wasted: rows.reduce((a, r) => a + (r.wasted || 0), 0) },
  tonight: { date: planDate, orders: tonight.orders },
  extra: { hold, tuneCurves: tune.curves, daily: Object.fromEntries(Object.entries(bt).map(([p, b]) => [p, b.days.map(d => Object.fromEntries(keys.map(k => [k, { profit: d.res[k].profit, unmet: d.res[k].unmet, waste: d.res[k].waste }])))])),
    recon: Object.fromEntries(keys.map(k => [k, recon[k].series.map(s => ({ date: s.date, y: s.y, sold: s.row.sold, method: s.method }))])),
    forecast: Object.fromEntries(keys.map(k => [k, fc[k].res.map(r => ({ date: r.date, actual: r.actual, pred: r.pred, naive: r.naive, lo: r.lo, hi: r.hi }))])),
    model: Object.fromEntries(keys.map(k => { const m = recon[k].model; return [k, { dow: m.dow, mon: m.mon, ram: m.ram, eid: m.eid, hol: m.hol, L: m.L, r: m.r, trendPerYear: m.a > 0 ? m.b * 365 / m.a : 0 }]; })),
    rl: rl ? Object.fromEntries(keys.map(k => [k, { tidy: rl[k].tidy.map(a => E.RL_MULTS[a]), curve: rl[k].curve }])) : null } };
for (const k of keys) { const f = fc[k], s = recon[k].series;
  out.items[k] = { q: tune.q[k], qLive: tuneLive.q[k], rule: ruleQ[k], wape: f ? f.wape : null, wapeNaive: f ? f.wapeNaive : null, coverage: f ? f.coverage : null,
    soldOutDays: s.filter(x => x.row.sold_out).length, turnedAway: s.reduce((a, x) => a + Math.max(0, x.y - x.row.sold), 0), r: recon[k].model.r, L: recon[k].model.L,
    profitHist: bt.historic.totals[k].profit, profitSmart: bt.smart.totals[k].profit }; }
process.stdout.write(JSON.stringify(out));
