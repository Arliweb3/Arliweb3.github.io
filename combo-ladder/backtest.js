/* Combo Ladder: backtest of the stats probability on Flashscore results (results.json, loaded by fsstats.js).
   For each finished match in the last 28 days, each team's stats are rebuilt from matches played before its kickoff only,
   with the same last-10 / venue-10 logic and the same model (K.model) the tabs use. Work runs in idle chunks of at most 8 ms.
   A band overconfident by more than 5 pts on 50+ predictions sets a shrink factor for that market's live stats probability. */
(function () {
  var CL = window.CL || {};
  var K = CL._mk, FS = CL.fs;
  if (!K || !FS) return;
  var el = CL.el, pct = CL.pct;
  var DAYS = 28, MIN_PRIOR = 5, BUDGET = 8;
  var MARKETS = [
    { id: "o15", label: "Over 1.5" },
    { id: "o25", label: "Over 2.5" },
    { id: "fh05", label: "1H Over 0.5" },
    { id: "dc1x", label: "Double chance home (1X)" },
    { id: "dcx2", label: "Double chance away (X2)" },
    { id: "btts", label: "BTTS" },
  ];
  var BANDS = [
    { lo: 0.6, hi: 0.7, label: "60–70%" }, { lo: 0.7, hi: 0.8, label: "70–80%" },
    { lo: 0.8, hi: 0.9, label: "80–90%" }, { lo: 0.9, hi: 1.01, label: "90%+" },
  ];
  var BT = { state: "idle", result: null, forKey: null, factors: {} };
  CL.bt = BT;
  var now = window.performance && performance.now ? function () { return performance.now(); } : Date.now;
  var idle = window.requestIdleCallback ? function (f) { window.requestIdleCallback(f, { timeout: 300 }); } : function (f) { setTimeout(f, 16); };
  var dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" });
  var timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

  /* ---------- Live cards: shrink a market's stats probability toward 50% by its factor. ---------- */
  function marketOf(l) {
    if (l.type === "o15" || l.type === "o25" || l.type === "fh05") return l.type;
    if (l.type === "dc") { var k = String(l.key || ""); if (/:dc-1x$/.test(k)) return "dc1x"; if (/:dc-x2$/.test(k)) return "dcx2"; }
    return null;
  }
  BT.shrink = function (l) {
    if (l.statP == null || l.calib) return;
    var mk = marketOf(l), f = mk && BT.factors[mk];
    if (!f) return;
    var raw = l.statP;
    l.statP = Math.max(0.02, Math.min(0.98, 0.5 + f * (raw - 0.5)));
    l.calib = { f: f, raw: raw };
  };

  /* ---------- Same stats as fsstats.js, from a team's earlier games only. ---------- */
  function agg(gs) {
    var n = gs.length;
    if (!n) return null;
    var c = function (f) { return gs.filter(f).length / n; };
    return {
      n: n,
      gf: gs.reduce(function (s, g) { return s + g.gf; }, 0) / n,
      ga: gs.reduce(function (s, g) { return s + g.ga; }, 0) / n,
      w: c(function (g) { return g.gf > g.ga; }), d: c(function (g) { return g.gf === g.ga; }), l: c(function (g) { return g.gf < g.ga; }),
      o15: c(function (g) { return g.gf + g.ga >= 2; }), o25: c(function (g) { return g.gf + g.ga >= 3; }),
      btts: c(function (g) { return g.gf > 0 && g.ga > 0; }),
      margins: gs.map(function (g) { return g.gf - g.ga; }),
    };
  }
  function teamStats(rs, home) {
    var last = rs.slice(-10);
    var venue = rs.filter(function (r) { return r.home === home; }).slice(-10);
    var fk = last.filter(function (r) { return r.ht; });
    return { all: agg(last), venue: agg(venue), last: last, fh: fk.length ? { n: fk.length, k: fk.filter(function (r) { return r.hf + r.ha >= 1; }).length } : null };
  }
  function view(g, home) {
    var ht = g.hh != null && g.ah != null;
    return { date: g.date, home: home, gf: home ? g.hf : g.af, ga: home ? g.af : g.hf, hf: ht ? (home ? g.hh : g.ah) : null, ha: ht ? (home ? g.ah : g.hh) : null, ht: ht };
  }
  function parse(raw) {
    var games = [];
    (raw && Array.isArray(raw.matches) ? raw.matches : []).forEach(function (r) {
      if (!Array.isArray(r) || r.length < 5) return;
      var hf = Number(r[3]), af = Number(r[4]);
      if (isNaN(hf) || isNaN(af) || !r[1] || !r[2]) return;
      var hh = r[5] == null || r[5] === "" ? null : Number(r[5]), ah = r[6] == null || r[6] === "" ? null : Number(r[6]);
      if (isNaN(hh) || isNaN(ah)) hh = ah = null;
      games.push({ date: new Date(Number(r[0]) * 1000), home: String(r[1]), away: String(r[2]), hf: hf, af: af, hh: hh, ah: ah });
    });
    games.sort(function (a, b) { return a.date - b.date; });
    return games;
  }
  /* Predictions for one match, from both teams' earlier games. */
  function predict(g, hHist, aHist) {
    var hs = teamStats(hHist, true), as = teamStats(aHist, false);
    if (!hs.fh || !as.fh) { hs.fh = null; as.fh = null; }
    var P = K.model({ stats: { home: hs, away: as } });
    var n = Math.min(hs.all.n, as.all.n), w = n / (n + 4);
    var pb = (1 - Math.exp(-P.lh)) * (1 - Math.exp(-P.la));
    var bt = 0.5 * pb + 0.5 * (w * (hs.all.btts + as.all.btts) / 2 + (1 - w) * pb);
    var tot = g.hf + g.af, out = [];
    function add(id, p, y) { if (p != null && !isNaN(p)) out.push({ m: id, p: p, y: y ? 1 : 0 }); }
    add("o15", P.o15, tot >= 2);
    add("o25", P.o25, tot >= 3);
    if (g.hh != null && g.ah != null) add("fh05", P.fh05, g.hh + g.ah >= 1);
    add("dc1x", 1 - P.away, g.hf >= g.af);
    add("dcx2", 1 - P.home, g.af >= g.hf);
    add("btts", bt, g.hf > 0 && g.af > 0);
    return out;
  }

  /* ---------- Running in idle chunks ---------- */
  var job = null, waiters = [];
  function dataKey() { return (FS.at ? FS.at.getTime() : 0) + "|" + (FS.total || 0) + "|" + dayFmt.format(new Date()); }
  BT.run = function () {
    if (BT.state === "running") return job.p;
    if (FS.state === "idle" || FS.state === "loading") {
      BT.state = "waiting"; render();
      return Promise.resolve(FS._p).then(function () { BT.state = "idle"; return BT.run(); });
    }
    if (FS.state !== "ok") { BT.state = "nodata"; render(); return Promise.resolve(null); }
    if (BT.result && BT.forKey === dataKey()) { BT.state = "done"; BT.cached = true; render(); return Promise.resolve(BT.result); }
    BT.cached = false;
    BT.state = "running";
    var end = Date.now(), start = end - DAYS * 86400e3;
    job = { codes: Object.keys(FS.data.leagues), li: 0, games: null, gi: 0, hist: null, preds: [], matches: 0, start: start, end: end, key: dataKey() };
    job.p = new Promise(function (res) { waiters.push(res); });
    render();
    idle(step);
    return job.p;
  };
  function step() {
    var t0 = now(), J = job;
    while (now() - t0 < BUDGET) {
      if (!J.games) {
        if (J.li >= J.codes.length) { finish(); return; }
        J.code = J.codes[J.li];
        J.games = parse(FS.data.leagues[J.code]); J.gi = 0; J.hist = new Map();
        continue;
      }
      if (J.gi >= J.games.length) { J.games = null; J.li++; continue; }
      var g = J.games[J.gi++], t = g.date.getTime();
      var hH = J.hist.get(g.home) || [], aH = J.hist.get(g.away) || [];
      if (t >= J.start && t < J.end && g.home !== g.away && hH.length >= MIN_PRIOR && aH.length >= MIN_PRIOR) {
        var id = J.code + "|" + (J.gi - 1), day = dayFmt.format(g.date), name = g.home + " – " + g.away;
        predict(g, hH, aH).forEach(function (x) { x.id = id; x.day = day; x.name = name; J.preds.push(x); });
        J.matches++;
      }
      /* History grows only after the match is used, so a match never sees itself or anything later. */
      if (!J.hist.has(g.home)) J.hist.set(g.home, hH);
      if (!J.hist.has(g.away)) J.hist.set(g.away, aH);
      hH.push(view(g, true)); aH.push(view(g, false));
    }
    BT.progress = J.li + " of " + J.codes.length + " leagues";
    var s = document.getElementById("bt-status");
    if (s) s.textContent = "Running… " + BT.progress;
    idle(step);
  }

  /* ---------- Scoring ---------- */
  function summary(list) {
    var n = list.length;
    if (!n) return { n: 0 };
    var sp = 0, sy = 0, sb = 0;
    list.forEach(function (x) { sp += x.p; sy += x.y; sb += (x.p - x.y) * (x.p - x.y); });
    return { n: n, pred: sp / n, act: sy / n, brier: sb / n };
  }
  function finish() {
    var J = job, preds = J.preds, markets = {};
    MARKETS.forEach(function (M) {
      var list = preds.filter(function (x) { return x.m === M.id; });
      var bands = BANDS.map(function (B) { var s = summary(list.filter(function (x) { return x.p >= B.lo && x.p < B.hi; })); s.label = B.label; return s; });
      var hot = bands.filter(function (b) { return b.n >= 50 && (b.pred - b.act) * 100 > 5; });
      var f = null;
      if (hot.length) {
        var num = 0, den = 0;
        hot.forEach(function (b) { num += b.n * (b.act - 0.5); den += b.n * (b.pred - 0.5); });
        f = den > 0 ? Math.max(0.5, Math.min(1, num / den)) : null;
        if (f != null && f > 0.995) f = null;
        if (f != null) f = Math.round(f * 100) / 100;
      }
      markets[M.id] = { all: summary(list), bands: bands, factor: f, hot: hot.map(function (b) { return b.label; }) };
    });
    /* Top pick per day, and a ~2.0 combo per day: highest probabilities first, one leg per match, until odds reach 1.90. */
    var byDay = new Map();
    preds.forEach(function (x) { if (!byDay.has(x.day)) byDay.set(x.day, []); byDay.get(x.day).push(x); });
    var days = Array.from(byDay.keys()).sort();
    var top = { n: 0, hit: 0 }, combo = { days: 0, won: 0, legs: 0, odds: 0, streak: 0, best: 0, short: 0 };
    days.forEach(function (d) {
      var list = byDay.get(d).slice().sort(function (a, b) { return b.p - a.p; });
      top.n++; top.hit += list[0].y;
      var used = {}, odds = 1, legs = [];
      for (var i = 0; i < list.length && odds < 1.9; i++) {
        if (used[list[i].id]) continue;
        used[list[i].id] = 1; legs.push(list[i]); odds /= list[i].p;
      }
      if (odds < 1.9) { combo.short++; return; }
      var won = legs.every(function (x) { return x.y === 1; });
      combo.days++; combo.legs += legs.length; combo.odds += odds;
      if (won) { combo.won++; combo.streak++; combo.best = Math.max(combo.best, combo.streak); } else combo.streak = 0;
    });
    BT.result = { markets: markets, preds: preds.length, matches: J.matches, top: top, combo: combo, from: J.start, to: J.end, at: new Date() };
    BT.forKey = J.key;
    BT.factors = {};
    MARKETS.forEach(function (M) { if (markets[M.id].factor) BT.factors[M.id] = markets[M.id].factor; });
    BT.state = "done";
    job = null;
    render();
    K.soon();
    var w = waiters; waiters = [];
    w.forEach(function (res) { res(BT.result); });
  }

  /* ---------- Verdict: the band furthest from its actual hit rate among bands with 50+ predictions. ---------- */
  function verdict(R) {
    var best = null, small = null;
    MARKETS.forEach(function (M) {
      R.markets[M.id].bands.forEach(function (b) {
        if (!b.n) return;
        var c = { M: M, b: b, gap: (b.pred - b.act) * 100 };
        if (b.n >= 50) { if (!best || Math.abs(c.gap) > Math.abs(best.gap)) best = c; }
        else if (!small || b.n > small.b.n) small = c;
      });
    });
    var c = best || small;
    if (!c) return "No predictions in the last " + DAYS + " days.";
    var g = Math.round(Math.abs(c.gap));
    var tail = Math.abs(c.gap) <= 5 ? "well calibrated" : c.gap > 0 ? "overconfident by " + g + " pts" : "underconfident by " + g + " pts";
    return c.M.label + " at " + c.b.label + ": predicted " + pct(c.b.pred) + ", actual " + pct(c.b.act) + " (n=" + c.b.n + ") — " + tail + (best ? "" : " · small sample");
  }

  /* ---------- Drawing ---------- */
  function rate(k, n) { return n ? pct(k / n) : "—"; }
  function cell(label, text, cls) { return el("td", { class: cls || null, "data-label": label, text: text }); }
  function marketTable(M, x) {
    var cols = ["Band", "n", "Predicted", "Actual", "Gap", "Brier"];
    function row(name, s, hl) {
      var gap = s.n ? Math.round((s.act - s.pred) * 100) : null;
      return el("tr", { class: hl ? "is-highlight" : null },
        el("th", { scope: "row", text: name }),
        cell("n", String(s.n || 0), "num"),
        cell("Predicted", s.n ? pct(s.pred) : "—"),
        cell("Actual", s.n ? pct(s.act) : "—"),
        cell("Gap", gap == null ? "—" : (gap > 0 ? "+" : gap < 0 ? "−" : "") + Math.abs(gap) + " pts", "muted"),
        cell("Brier", s.n ? s.brier.toFixed(3) : "—", "muted"));
    }
    var cap = el("caption", null, M.label, x.factor ? el("span", null, " ", el("span", { class: "chip chip--solid", text: "calibrated ×" + x.factor.toFixed(2) })) : null);
    return el("div", { class: "table-wrap" }, el("table", null, cap,
      el("thead", null, el("tr", null, cols.map(function (c) { return el("th", { scope: "col", text: c }); }))),
      el("tbody", null, row("All", x.all, false), x.bands.map(function (b) { return row(b.label, b, x.hot.indexOf(b.label) >= 0); }))));
  }
  function stat(fig, label) { return el("div", { class: "stat" }, el("span", { class: "stat__fig", text: fig }), el("span", { class: "stat__label", text: label })); }
  function render() {
    var v = document.getElementById("bt-verdict"), s = document.getElementById("bt-status"), b = document.getElementById("bt-run"), out = document.getElementById("bt-out");
    if (!v || !out) return;
    if (b) b.disabled = BT.state === "running" || BT.state === "waiting";
    if (BT.state === "waiting") s.textContent = "Waiting for results.json…";
    else if (BT.state === "running") s.textContent = "Running… " + (BT.progress || "");
    else if (BT.state === "nodata") s.textContent = "No Flashscore results to test: " + (FS.err || "results.json unavailable") + ".";
    var R = BT.result;
    if (!R) { if (BT.state === "idle") s.textContent = "Not run yet."; return; }
    v.textContent = verdict(R);
    if (BT.state === "done") s.textContent = (BT.cached ? "Cached result · " : "") + R.matches.toLocaleString("en-US") + " matches, " + R.preds.toLocaleString("en-US") + " predictions · " + timeFmt.format(new Date(R.from)) + " to " + timeFmt.format(new Date(R.to)) + " Tehran · run " + timeFmt.format(R.at);
    out.textContent = "";
    var C = R.combo, T = R.top;
    out.append(el("section", { class: "stats" },
      stat(rate(T.hit, T.n), "Top pick per day hit (" + T.hit + " of " + T.n + ")"),
      stat(C.won + " of " + C.days, "Days the ~2.0 combo won"),
      stat(C.days ? (C.legs / C.days).toFixed(1) : "—", "Legs per combo, avg odds " + (C.days ? (C.odds / C.days).toFixed(2) : "—")),
      stat(String(C.best), "Longest winning streak (days)")));
    var applied = MARKETS.filter(function (M) { return R.markets[M.id].factor; });
    out.append(el("p", { class: "x-msg" + (applied.length ? " x-msg--ok" : "") }, applied.length
      ? "Shrink applied on live cards: " + applied.map(function (M) { var x = R.markets[M.id]; return M.label + " ×" + x.factor.toFixed(2) + " (" + x.hot.join(", ") + " overconfident)"; }).join(" · ") + ". The stats probability moves toward 50% by the factor; BTTS has no live tab."
      : "No band is overconfident by more than 5 pts on 50+ predictions, so live confidence is unchanged."));
    out.append(el("div", { class: "x-bt-grid" }, MARKETS.map(function (M) { return marketTable(M, R.markets[M.id]); })));
    if (C.short) out.append(el("p", { class: "fineprint", text: C.short + (C.short === 1 ? " day" : " days") + " had too few legs to reach odds 1.90 and are left out of the combo count." }));
  }

  function init() {
    var b = document.getElementById("bt-run");
    if (b) b.addEventListener("click", function () { BT.run(); });
    render();
    /* Auto-run once, after load, when the browser is idle. */
    var go = function () { idle(function () { BT.run(); }); };
    if (document.readyState === "complete") go(); else window.addEventListener("load", go, { once: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
