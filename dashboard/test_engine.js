// node harness: checks the engine against the hidden truth in truth.csv
const fs = require("fs"); require("./engine.js"); const E = globalThis.Engine;
const D = "/home/claude/SmartCafe/data/";
const { records } = E.parseCSV(fs.readFileSync(D + "daily_sales.csv", "utf8"));
const { rows, warnings, errors } = E.cleanRecords(records); console.log("rows", rows.length, warnings, errors);
const prof = {}; for (const r of E.parseCSV(fs.readFileSync(D + "hourly_profile.csv", "utf8")).records) {
  (prof[r.item] = prof[r.item] || { normal: [], ramadan: [] }); prof[r.item].normal.push(+r.share_normal); prof[r.item].ramadan.push(+r.share_ramadan); }
const truth = {}; for (const r of E.parseCSV(fs.readFileSync(D + "truth.csv", "utf8")).records) truth[r.date + "|" + r.item] = r;
const S = JSON.parse(JSON.stringify(E.DEFAULT_SETTINGS));
let t = Date.now(); const recon = E.prepareRecon(rows, S, prof); console.log("recon ms", Date.now() - t);
// 1. hidden demand accuracy
for (const k of Object.keys(recon)) {
  const by = {}; for (const s of recon[k].series) { const tr = +truth[s.date + "|" + k].true_demand; const m = s.method;
    by[m] = by[m] || { n: 0, err: 0, bias: 0, salesErr: 0, tot: 0 }; by[m].n++; by[m].err += Math.abs(s.y - tr); by[m].bias += s.y - tr; by[m].salesErr += Math.abs(s.row.sold - tr); by[m].tot += tr; }
  console.log(k, Object.entries(by).map(([m, v]) => `${m}: n=${v.n} est.err ${(100*v.err/v.tot).toFixed(1)}% bias ${(100*v.bias/v.tot).toFixed(1)}% | sales-as-demand err ${(100*v.salesErr/v.tot).toFixed(1)}%`).join(" ; "));
  const m = recon[k].model; console.log("   model r", m.r.toFixed(1), "dow", m.dow.map(x => x.toFixed(2)).join(" "), "ram", m.ram.toFixed(2), "eid", m.eid.toFixed(2), "hol", m.hol.toFixed(2), "L", m.L.toFixed(2), "b/yr", (m.b*365/m.a).toFixed(2));
}
// 2. forecast accuracy vs truth
for (const k of Object.keys(recon)) {
  const fb = E.forecastBacktest(recon[k].series, 56);
  const tw = (key) => fb.res.reduce((a, r) => a + Math.abs(r[key] - +truth[r.date + "|" + k].true_demand), 0) / fb.res.reduce((a, r) => a + +truth[r.date + "|" + k].true_demand, 0);
  console.log(k, `WAPE vs estimate: model ${(100*fb.wape).toFixed(1)}% naive ${(100*fb.wapeNaive).toFixed(1)}% | vs TRUTH: model ${(100*tw("pred")).toFixed(1)}% naive ${(100*tw("naive")).toFixed(1)}% sameDay ${(100*tw("sameDay")).toFixed(1)}% | 80% band coverage ${(100*fb.coverage).toFixed(0)}%`);
}
// 3. tune + backtest
const rowsBy = Object.fromEntries(rows.map(r => [r.date + "|" + r.item, r]));
const allDates = [...new Set(rows.map(r => r.date))].sort();
const H = 90; const hold = allDates.slice(-H); const tuneDates = allDates.slice(-H - 180, -H);
const trainRows = rows.filter(r => r.date < hold[0]);
const reconTrain = E.prepareRecon(trainRows, S, prof);
const models = Object.fromEntries(Object.entries(reconTrain).map(([k, v]) => [k, v.model]));
t = Date.now(); const tq = E.tuneQ({ S, recon: reconTrain, rowsByDateItem: rowsBy, dates: tuneDates, models }); console.log("tune ms", Date.now() - t, tq.q);
for (const k of Object.keys(S.items)) console.log("  critical ratio", k, E.criticalRatio(S.items[k], S.global).q.toFixed(2));
t = Date.now(); const rl = {}; for (const k of Object.keys(S.items)) rl[k] = E.trainRL({ S, item: k, recon: reconTrain, models, dates: allDates.filter(d => d < hold[0]) });
console.log("rl ms", Date.now() - t);
const truthRecon = {}; for (const k of Object.keys(S.items)) truthRecon[k] = { byDate: Object.fromEntries(allDates.map(d => [d, { y: +truth[d + "|" + k].true_demand, lostHist: +truth[d + "|" + k].lost_regulars_per_day }])) };
const start = E.startStateFrom(S, rowsBy, hold[0]);
for (const [label, rc] of [["estimated demand", recon], ["TRUE demand", truthRecon]]) {
  console.log("--- backtest on", label);
  for (const pol of ["historic", "smart", "rl"]) {
    const bt = E.backtest({ S, recon: rc, rowsByDateItem: rowsBy, dates: hold, policy: pol, models, q: tq.q, rl, startState: start });
    const T = bt.totals; const sum = f => Object.values(T).reduce((a, x) => a + x[f], 0);
    console.log(pol.padEnd(9), "profit", sum("profit").toFixed(0), "waste", sum("waste"), "unmet", sum("unmet"), "soldOutDays", sum("soldOutDays"),
      "lost/day", sum("lost").toFixed(1), Object.entries(T).map(([k, x]) => `${k}:${x.profit.toFixed(0)}`).join(" "));
  }
}
// actual logged profit in holdout, for replay sanity
let act = 0; for (const r of rows) if (r.date >= hold[0]) { const it = S.items[r.item]; act += r.sold * it.price + r.sold_markdown * it.price * (1 - it.markdownPct) - r.received * it.cost - r.wasted * it.disposal - (r.closing_stock || 0) * it.hold; }
console.log("actual logged profit in holdout", act.toFixed(0));
