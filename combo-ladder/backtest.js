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
    { id: "fh05", label: "1H Over 0.5" },
    { id: "dc1x", label: "Double chance home (1X)" },
    { id: "dcx2", label: "Double chance away (X2)" },
    { id: "mlh", label: "Home win" },
    { id: "mla", label: "Away win" },
    { id: "sp15d", label: "Spread +1.5 (both sides)" },
    { id: "sp15f", label: "Spread −1.5 (both sides)" },
    { id: "btts", label: "BTTS" },
  ];
  /* Markets that can be combo legs (BTTS has no live tab). */
  var LEG_MK = { o15: 1, fh05: 1, dc1x: 1, dcx2: 1, mlh: 1, mla: 1, sp15d: 1, sp15f: 1 };
  var VERSION = "v14";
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
    if (l.type === "o15" || l.type === "fh05") return l.type;
    if (l.type === "dc") { var k = String(l.key || ""); if (/:dc-1x$/.test(k)) return "dc1x"; if (/:dc-x2$/.test(k)) return "dcx2"; }
    if (l.type === "ml") return l.side === "home" ? "mlh" : l.side === "away" ? "mla" : null;
    if (l.type === "spread") {
      var line = l.line != null ? Number(l.line) : Number((String(l.key || "").match(/:sp-(?:home|away)-(-?[\d.]+)$/) || [])[1]);
      if (isNaN(line) || line === 0) return null;
      return line > 0 ? "sp15d" : "sp15f";
    }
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
    if (g.hh != null && g.ah != null) add("fh05", P.fh05, g.hh + g.ah >= 1);
    add("dc1x", 1 - P.away, g.hf >= g.af);
    add("dcx2", 1 - P.home, g.af >= g.hf);
    add("mlh", P.home, g.hf > g.af);
    add("mla", P.away, g.af > g.hf);
    if (P.spread) {
      add("sp15d", P.spread("home", 1.5), g.hf - g.af + 1.5 > 0);
      add("sp15d", P.spread("away", 1.5), g.af - g.hf + 1.5 > 0);
      add("sp15f", P.spread("home", -1.5), g.hf - g.af - 1.5 > 0);
      add("sp15f", P.spread("away", -1.5), g.af - g.hf - 1.5 > 0);
    }
    add("btts", bt, g.hf > 0 && g.af > 0);
    return out;
  }

  /* ---------- Running in idle chunks ---------- */
  var job = null, waiters = [];
  function dataKey() { return VERSION + "|" + (FS.at ? FS.at.getTime() : 0) + "|" + (FS.total || 0) + "|" + dayFmt.format(new Date()); }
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
    /* Top pick per day (raw stats probability). */
    var byDay = new Map();
    preds.forEach(function (x) { if (!byDay.has(x.day)) byDay.set(x.day, []); byDay.get(x.day).push(x); });
    var days = Array.from(byDay.keys()).sort();
    var top = { n: 0, hit: 0 };
    days.forEach(function (d) {
      var list = byDay.get(d).slice().sort(function (a, b) { return b.p - a.p; });
      top.n++; top.hit += list[0].y;
    });
    BT.factors = {};
    MARKETS.forEach(function (M) { if (markets[M.id].factor) BT.factors[M.id] = markets[M.id].factor; });
    J.partial = { markets: markets, preds: preds.length, matches: J.matches, top: top, from: J.start, to: J.end };
    J.byDay = byDay; J.days = days; J.di = 0; J.cj = null;
    J.combos = [];
    SETTINGS.forEach(function (n) {
      [true, false].forEach(function (mixed) { J.combos.push({ n: n, mixed: mixed, days: 0, won: 0, legs: 0, odds: 0, streak: 0, best: 0, none: 0 }); });
    });
    idle(comboStep);
  }

  /* ---------- Daily ~2.0 combo, per max-legs setting: odds 1.90 to 2.15 from calibrated probabilities, one leg per match,
     the highest product of calibrated probabilities. One search per day serves all four settings. ---------- */
  var SETTINGS = [2, 3, 4, 0];
  var GROUP_OF = { o15: 0, fh05: 1, dc1x: 2, dcx2: 2, mlh: 3, mla: 3, sp15d: 4, sp15f: 4 };
  function calP(x) {
    var f = BT.factors[x.m];
    return f ? Math.max(0.02, Math.min(0.98, 0.5 + f * (x.p - 0.5))) : x.p;
  }
  function comboStep() {
    var t0 = now(), J = job;
    while (now() - t0 < BUDGET) {
      if (J.di >= J.days.length) { comboDone(); return; }
      if (!J.cj) {
        var byId = new Map();
        J.byDay.get(J.days[J.di]).forEach(function (x) {
          if (!LEG_MK[x.m]) return;
          var p = calP(x);
          if (!(p > 0 && p < 1)) return;
          if (!byId.has(x.id)) byId.set(x.id, []);
          byId.get(x.id).push({ cost: -Math.log(p), val: Math.log(p), x: x, p: p, t: GROUP_OF[x.m] });
        });
        var gs = Array.from(byId.values()), o = { lo: Math.log(1.9), hi: Math.log(2.15) };
        J.cj = CL.comboJob(gs, { lo: o.lo, hi: o.hi, maxK: CL.ANY_LEGS });
        J.cm = CL.comboJob(gs, { lo: o.lo, hi: o.hi, maxK: CL.MIXED_MAX, mixed: true });
        J.cjDone = false;
      }
      if (!J.cjDone) { J.cjDone = J.cj.step(Math.max(1, BUDGET - (now() - t0))); if (!J.cjDone) break; continue; }
      if (!J.cm.step(Math.max(1, BUDGET - (now() - t0)))) break;
      var cj = J.cj, cm = J.cm;
      J.combos.forEach(function (C) {
        var n = C.n, b = C.mixed ? cm.best(n || CL.MIXED_MAX) : cj.best(n || CL.ANY_LEGS);
        if (!b) { C.none++; C.streak = 0; return; }
        var won = b.legs.every(function (l) { return l.x.y === 1; });
        C.days++; C.legs += b.legs.length; C.odds += Math.exp(b.cost);
        if (won) { C.won++; C.streak++; C.best = Math.max(C.best, C.streak); } else C.streak = 0;
      });
      J.cj = null; J.cm = null; J.di++;
    }
    BT.progress = "combo simulation, day " + Math.min(J.di + 1, J.days.length) + " of " + J.days.length;
    var s = document.getElementById("bt-status");
    if (s) s.textContent = "Running… " + BT.progress;
    idle(comboStep);
  }
  /* Best setting: highest win % among settings with 15+ combo days (ties: more days won); otherwise the best of the rest, flagged. */
  function pickBest(list) {
    function better(a, b) { var ra = a.won / a.days, rb = b.won / b.days; return ra > rb + 1e-9 || (Math.abs(ra - rb) <= 1e-9 && a.won > b.won); }
    var pool = list.filter(function (c) { return c.days >= 15; }), enough = pool.length > 0;
    if (!enough) pool = list.filter(function (c) { return c.days > 0; });
    var b = null;
    pool.forEach(function (c) { if (!b || better(c, b)) b = c; });
    return b ? { c: b, enough: enough } : null;
  }
  function comboDone() {
    var J = job, R = J.partial;
    R.combos = J.combos; R.bestCombo = pickBest(J.combos); R.at = new Date();
    BT.result = R;
    BT.forKey = J.key;
    BT.state = "done";
    job = null;
    render();
    K.soon();
    if (R.bestCombo && R.bestCombo.enough && CL.setMaxLegsDefault) CL.setMaxLegsDefault(R.bestCombo.c.n, R.bestCombo.c.mixed);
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
    var bc = R.bestCombo;
    v.textContent = verdict(R) + (bc ? " · Best combo setting: " + comboName(bc.c) + ", " + rate(bc.c.won, bc.c.days) + " won (" + bc.c.won + " of " + bc.c.days + " days)" + (bc.enough ? "" : ", small sample") + "." : "");
    if (BT.state === "done") s.textContent = (BT.cached ? "Cached result · " : "") + R.matches.toLocaleString("en-US") + " matches, " + R.preds.toLocaleString("en-US") + " predictions · " + timeFmt.format(new Date(R.from)) + " to " + timeFmt.format(new Date(R.to)) + " Tehran · run " + timeFmt.format(R.at);
    out.textContent = "";
    var T = R.top, BC = R.bestCombo, C = BC ? BC.c : null;
    out.append(el("section", { class: "stats" },
      stat(rate(T.hit, T.n), "Top pick per day hit (" + T.hit + " of " + T.n + ")"),
      stat(C ? String(C.best) : "—", "Longest winning streak (days)" + (C ? ", " + comboName(C) : ""))));
    out.append(comboTable(R));
    var applied = MARKETS.filter(function (M) { return R.markets[M.id].factor; });
    out.append(el("p", { class: "x-msg" + (applied.length ? " x-msg--ok" : "") }, applied.length
      ? "Shrink applied on live cards: " + applied.map(function (M) { var x = R.markets[M.id]; return M.label + " ×" + x.factor.toFixed(2) + " (" + x.hot.join(", ") + " overconfident)"; }).join(" · ") + ". The stats probability moves toward 50% by the factor; spread factors apply to every positive (+1.5) or negative (−1.5) line; BTTS has no live tab."
      : "No band is overconfident by more than 5 pts on 50+ predictions, so live confidence is unchanged."));
    out.append(el("div", { class: "x-bt-grid" }, MARKETS.map(function (M) { return marketTable(M, R.markets[M.id]); })));
  }
  function legName(n) { return n ? String(n) : "Any"; }
  function typeName(c) { return c.mixed ? "Mixed types" : "Any types"; }
  function comboName(c) { return "max legs " + legName(c.n) + " · " + typeName(c).toLowerCase(); }
  function comboTable(R) {
    var list = R.combos || [], BC = R.bestCombo;
    var cols = ["Max legs", "Types", "Days with a combo", "Days won", "Win %", "Avg legs", "Avg odds"];
    var rows = list.map(function (c) {
      return el("tr", { class: BC && BC.c === c ? "is-highlight" : null },
        el("th", { scope: "row" }, legName(c.n), BC && BC.c === c ? el("span", { class: "dot", text: "Best" }) : null),
        cell(cols[1], c.mixed === false ? "Any" : "Mixed", c.mixed === false ? "muted" : null),
        cell(cols[2], String(c.days), "num"),
        cell(cols[3], String(c.won), "num"),
        cell(cols[4], rate(c.won, c.days), "num"),
        cell(cols[5], c.days ? (c.legs / c.days).toFixed(1) : "—"),
        cell(cols[6], c.days ? (c.odds / c.days).toFixed(2) : "—"));
    });
    var line = !BC ? "No setting found a combo at odds 1.90 to 2.15 on any day."
      : "Best: " + comboName(BC.c) + ", won " + BC.c.won + " of " + BC.c.days + " days (" + rate(BC.c.won, BC.c.days) + ")" + (BC.enough ? "; the suggestion now defaults to it unless you picked otherwise." : "; under 15 combo days, so the default stays at 3 legs, mixed types.");
    return el("div", null,
      el("div", { class: "table-wrap" }, el("table", null,
        el("caption", null, "Daily ~2.0 combo by max legs, mixed vs any types, last " + DAYS + " days"),
        el("thead", null, el("tr", null, cols.map(function (c) { return el("th", { scope: "col", text: c }); }))),
        el("tbody", null, rows))),
      el("p", { class: "x-msg" + (BC && BC.enough ? " x-msg--ok" : ""), text: line }));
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
