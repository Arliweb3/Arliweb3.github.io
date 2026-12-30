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
  var VERSION = "v29";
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
  /* v29: no shrink. The offline walk-forward test (MODEL.md) found the raw v29 probabilities better calibrated than any shrink or Platt fit. */
  BT.shrink = function (l) {
    if (!BT.applyShrink || l.statP == null || l.calib) return;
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
  function parseRow(r) {
    if (!Array.isArray(r) || r.length < 5) return null;
    var hf = Number(r[3]), af = Number(r[4]);
    if (isNaN(hf) || isNaN(af) || !r[1] || !r[2]) return null;
    var hh = r[5] == null || r[5] === "" ? null : Number(r[5]), ah = r[6] == null || r[6] === "" ? null : Number(r[6]);
    if (isNaN(hh) || isNaN(ah)) hh = ah = null;
    if (hh != null) { hh = hf - hh; ah = af - ah; if (hh < 0 || ah < 0) hh = ah = null; } /* v35: stored as second-half goals */
    return { date: new Date(Number(r[0]) * 1000), home: String(r[1]), away: String(r[2]), hf: hf, af: af, hh: hh, ah: ah };
  }
  /* Predictions for one match, from both teams' earlier games. */
  function predict(g, hHist, aHist, fits) {
    var hs = teamStats(hHist, true), as = teamStats(aHist, false);
    if (!hs.fh || !as.fh) { hs.fh = null; as.fh = null; }
    /* Same model as the tabs (v29 ratings fitted on this league's games before the match day). */
    var P = K.model({ stats: { home: hs, away: as }, _fits: fits, _names: [g.home, g.away] });
    var n = Math.min(hs.all.n, as.all.n), w = n / (n + 4);
    var pb = (1 - Math.exp(-P.lh)) * (1 - Math.exp(-P.la));
    var bt = 0.5 * pb + 0.5 * (w * (hs.all.btts + as.all.btts) / 2 + (1 - w) * pb);
    var tot = g.hf + g.af, out = [];
    function add(id, p, y) { if (p != null && !isNaN(p)) out.push({ m: id, p: p, y: y ? 1 : 0 }); }
    add("o15", P.o15, tot >= 2);
    if (g.hh != null && g.ah != null && P.fhSource === "data") add("fh05", P.fh05, g.hh + g.ah >= 1);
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
        if (J.li >= J.codes.length) { J.phase = 0; idle(finishStep); return; }
        /* Each league's rows are parsed 400 at a time, so a big league never blocks a chunk. */
        if (!J.rows) {
          J.code = J.codes[J.li];
          var raw = FS.data.leagues[J.code];
          J.rows = raw && Array.isArray(raw.matches) ? raw.matches : []; J.ri = 0; J.parsed = [];
          continue;
        }
        var stop = Math.min(J.rows.length, J.ri + 400);
        for (; J.ri < stop; J.ri++) { var pg = parseRow(J.rows[J.ri]); if (pg) J.parsed.push(pg); }
        if (J.ri >= J.rows.length) {
          J.parsed.sort(function (a, b) { return a.date - b.date; });
          J.games = J.parsed; J.rows = null; J.parsed = null; J.gi = 0; J.hist = new Map(); J.fitCache = {};
        }
        continue;
      }
      if (J.gi >= J.games.length) { J.games = null; J.li++; continue; }
      var g = J.games[J.gi++], t = g.date.getTime();
      var hH = J.hist.get(g.home) || [], aH = J.hist.get(g.away) || [];
      if (t >= J.start && t < J.end && g.home !== g.away && hH.length >= MIN_PRIOR && aH.length >= MIN_PRIOR) {
        var id = J.code + "|" + (J.gi - 1), day = dayFmt.format(g.date), name = g.home + " – " + g.away;
        var ng = Math.min(hH.length, aH.length);
        /* Ratings fitted once per league per Tehran day, on games before that day only. */
        var T0 = Date.parse(day + "T00:00:00+03:30");
        if (!J.fitCache) J.fitCache = {};
        if (!J.fitCache[T0]) { var before = []; for (var bi = 0; bi < J.games.length && J.games[bi].date.getTime() < T0; bi++) { var bg = J.games[bi]; if (bg.home !== bg.away) before.push({ t: bg.date.getTime(), home: bg.home, away: bg.away, hf: bg.hf, af: bg.af, hh: bg.hh, ah: bg.ah }); } J.fitCache[T0] = CL.fitAll ? CL.fitAll(before, T0) : null; }
        predict(g, hH, aH, J.fitCache[T0]).forEach(function (x) { x.id = id; x.day = day; x.name = name; x.ng = ng; J.preds.push(x); });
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
  function marketSummary(list) {
    var bands = BANDS.map(function (B) { var s = summary(list.filter(function (x) { return x.p >= B.lo && x.p < B.hi; })); s.label = B.label; return s; });
    var hot = bands.filter(function (b) { return b.n >= 50 && (b.pred - b.act) * 100 > 5; });
    var f = null;
    if (hot.length && BT.applyShrink) {
      var num = 0, den = 0;
      hot.forEach(function (b) { num += b.n * (b.act - 0.5); den += b.n * (b.pred - 0.5); });
      f = den > 0 ? Math.max(0.5, Math.min(1, num / den)) : null;
      if (f != null && f > 0.995) f = null;
      if (f != null) f = Math.round(f * 100) / 100;
    }
    return { all: summary(list), bands: bands, factor: f, hot: hot.map(function (b) { return b.label; }) };
  }
  /* Scoring in idle chunks: group predictions by market and day (2,000 at a time), one market's bands per pass, then the top pick per day. */
  function finishStep() {
    var t0 = now(), J = job;
    while (now() - t0 < BUDGET) {
      if (J.phase === 0) {
        if (J.pi == null) { J.pi = 0; J.byMk = {}; J.byDay = new Map(); }
        var stop = Math.min(J.preds.length, J.pi + 2000);
        for (; J.pi < stop; J.pi++) {
          var x = J.preds[J.pi], d = J.byDay.get(x.day);
          (J.byMk[x.m] || (J.byMk[x.m] = [])).push(x);
          if (!d) J.byDay.set(x.day, d = []);
          d.push(x);
        }
        if (J.pi >= J.preds.length) { J.phase = 1; J.mi = 0; J.markets = {}; }
        continue;
      }
      if (J.phase === 1) {
        if (J.mi >= MARKETS.length) { J.phase = 2; J.days = Array.from(J.byDay.keys()).sort(); J.ti = 0; J.top = { n: 0, hit: 0 }; continue; }
        var M = MARKETS[J.mi++];
        J.markets[M.id] = marketSummary(J.byMk[M.id] || []);
        continue;
      }
      /* Top pick per day (raw stats probability). */
      if (J.ti >= J.days.length) { setupCombos(J); idle(comboStep); return; }
      var list = J.byDay.get(J.days[J.ti++]), top = list[0];
      for (var i = 1; i < list.length; i++) if (list[i].p > top.p) top = list[i];
      J.top.n++; J.top.hit += top.y;
    }
    BT.progress = "scoring";
    var s = document.getElementById("bt-status");
    if (s) s.textContent = "Running… " + BT.progress;
    idle(finishStep);
  }
  function setupCombos(J) {
    var markets = J.markets;
    BT.factors = {};
    MARKETS.forEach(function (M) { if (markets[M.id].factor) BT.factors[M.id] = markets[M.id].factor; });
    J.partial = { markets: markets, preds: J.preds.length, matches: J.matches, top: J.top, from: J.start, to: J.end };
    J.byMk = null; J.di = 0; J.q = null;
    J.combos = [];
    POOLS.forEach(function (filt) {
      SETTINGS.forEach(function (n) {
        [true, false].forEach(function (mixed) { J.combos.push({ n: n, mixed: mixed, filt: filt, days: 0, won: 0, legs: 0, odds: 0, streak: 0, best: 0, none: 0, cal: [] }); });
      });
    });
  }

  /* ---------- Daily ~2.0 combo, per max-legs setting: odds 1.90 to 2.15 from calibrated probabilities, one leg per match,
     the highest product of calibrated probabilities. One search per day serves all four settings. ---------- */
  var SETTINGS = [2, 3, 4, 0];
  /* Leg pools: true = model ≥60% and both teams 6+ prior games, like the live suggestion; false = every leg. */
  var POOLS = [true, false], POOL_MIN = 0.6, ML_MIN = 0.6, POOL_GAMES = 6;
  var GROUP_OF = { o15: 0, fh05: 1, dc1x: 2, dcx2: 2, mlh: 3, mla: 3, sp15d: 4, sp15f: 4 };
  function calP(x) {
    var f = BT.factors[x.m];
    return f ? Math.max(0.02, Math.min(0.98, 0.5 + f * (x.p - 0.5))) : x.p;
  }
  function inPool(x, p) { return x.ng >= POOL_GAMES && p >= (x.m === "mlh" || x.m === "mla" ? ML_MIN : POOL_MIN) - 1e-9; }
  /* Per day: the leg pools are built 1,000 predictions at a time, then four searches (pool ≥60% / unfiltered × mixed / any)
     run a few matches per chunk and serve all 16 settings. A search step is skipped when its last match's cost would overrun the chunk. */
  function comboStep() {
    var t0 = now(), J = job, worked = false;
    while (now() - t0 < BUDGET) {
      if (J.di >= J.days.length) { comboDone(); return; }
      if (!J.q) {
        if (!J.pool) J.pool = { all: new Map(), filt: new Map(), list: J.byDay.get(J.days[J.di]), i: 0 };
        var P = J.pool, stop = Math.min(P.list.length, P.i + 1000);
        for (; P.i < stop; P.i++) {
          var x = P.list[P.i];
          if (!LEG_MK[x.m]) continue;
          var p = calP(x);
          if (!(p > 0 && p < 1)) continue;
          var leg = { cost: -Math.log(p), val: Math.log(p), x: x, p: p, t: GROUP_OF[x.m] };
          if (!P.all.has(x.id)) P.all.set(x.id, []);
          P.all.get(x.id).push(leg);
          if (inPool(x, p)) { if (!P.filt.has(x.id)) P.filt.set(x.id, []); P.filt.get(x.id).push(leg); }
        }
        worked = true;
        if (P.i < P.list.length) continue;
        var lo = Math.log(1.9), hi = Math.log(2.15);
        J.q = [];
        [[true, P.filt], [false, P.all]].forEach(function (pp) {
          var gs = Array.from(pp[1].values());
          J.q.push({ filt: pp[0], mixed: false, job: CL.comboJob(gs, { lo: lo, hi: hi, maxK: CL.ANY_LEGS }) });
          J.q.push({ filt: pp[0], mixed: true, job: CL.comboJob(gs, { lo: lo, hi: hi, maxK: CL.MIXED_MAX, mixed: true }) });
        });
        J.qi = 0; J.pool = null;
        continue;
      }
      if (J.qi < J.q.length) {
        var jb = J.q[J.qi].job, left = BUDGET - (now() - t0);
        if (worked && left < (jb.est ? jb.est() : 0)) break;
        worked = true;
        if (jb.step(Math.max(1, left))) J.qi++;
        else break;
        continue;
      }
      var Q = J.q;
      J.combos.forEach(function (C) {
        var e = Q.find(function (q) { return q.filt === C.filt && q.mixed === C.mixed; });
        var n = C.n, b = e.job.best(n || (C.mixed ? CL.MIXED_MAX : CL.ANY_LEGS));
        if (!b) { C.none++; C.streak = 0; return; }
        var won = b.legs.every(function (l) { return l.x.y === 1; });
        C.days++; C.legs += b.legs.length; C.odds += Math.exp(b.cost);
        /* The model's combo chance that day (product of calibrated leg probabilities), next to the outcome. */
        C.cal.push({ day: J.days[J.di], p: b.legs.reduce(function (s, l) { return s * l.p; }, 1), y: won ? 1 : 0 });
        if (won) { C.won++; C.streak++; C.best = Math.max(C.best, C.streak); } else C.streak = 0;
      });
      J.q = null; J.di++;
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
    /* Live default: always Mixed types; the best Mixed ≥60% setting, unless the best Mixed unfiltered one won 2+ more days at no lower win rate. */
    var bf = pickBest(J.combos.filter(function (c) { return c.mixed && c.filt; })), bu = pickBest(J.combos.filter(function (c) { return c.mixed && !c.filt; }));
    /* v29: backtest combos are priced at model odds, not market prices, and the offline test at market prices found no gain from more legs,
       so the fewest legs within one won day of the best Mixed setting become the default. */
    if (bf && bf.enough) {
      var near = J.combos.filter(function (c) { return c.mixed && c.filt && c.days >= 15 && c.won >= bf.c.won - 1; });
      near.sort(function (x, y) { return (x.n || 99) - (y.n || 99); });
      if (near.length) bf = { c: near[0], enough: true };
    }
    R.bestF = bf; R.bestU = bu;
    R.poolAll = !!(bu && bu.enough && (!bf || bu.c.won >= bf.c.won + 2 && bu.c.won / bu.c.days >= bf.c.won / bf.c.days - 1e-9));
    R.live = R.poolAll ? bu : bf;
    /* Combo calibration on the live default setting (3 legs, mixed, pool ≥60% when the backtest has too few days). */
    var LC = R.live && R.live.enough ? R.live.c : J.combos.filter(function (c) { return c.n === 3 && c.mixed && c.filt; })[0];
    var cs = null;
    if (LC && LC.cal.length) {
      var sp = 0, sy = 0;
      LC.cal.forEach(function (d) { sp += d.p; sy += d.y; });
      /* Informational only: the live suggestion's chance is never scaled by this. */
      cs = { n: LC.cal.length, pred: sp / LC.cal.length, act: sy / LC.cal.length, setting: LC, odds: LC.days ? LC.odds / LC.days : null };
    }
    R.comboStats = cs;
    BT.comboStats = cs;
    BT.result = R;
    BT.forKey = J.key;
    BT.state = "done";
    job = null;
    render();
    K.soon();
    if (R.live && R.live.enough && CL.setMaxLegsDefault) CL.setMaxLegsDefault(R.live.c.n, true, R.poolAll);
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
    if (!R) { if (BT.state === "idle") s.textContent = BT.gated ? "Starts once Polymarket prices and stats have loaded (at most 20 s)." : "Not run yet."; return; }
    var bc = R.bestCombo;
    v.textContent = verdict(R) + (bc ? " · Best combo setting: " + comboName(bc.c) + ", " + rate(bc.c.won, bc.c.days) + " won (" + bc.c.won + " of " + bc.c.days + " days)" + (bc.enough ? "" : ", small sample") + ". " + poolLine(R) : "");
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
      : "v29: no shrink applied to live cards; the offline walk-forward test found the raw v29 probabilities better calibrated (MODEL.md)."));
    out.append(el("div", { class: "x-bt-grid" }, MARKETS.map(function (M) { return marketTable(M, R.markets[M.id]); })));
  }
  function legName(n) { return n ? String(n) : "Any"; }
  function typeName(c) { return c.mixed ? "Mixed types" : "Any types"; }
  function poolName(c) { return c.filt ? "pool ≥60%" : "unfiltered pool"; }
  function comboName(c) { return "max legs " + legName(c.n) + " · " + typeName(c).toLowerCase() + " · " + poolName(c); }
  /* What the live suggestion uses, and why. */
  function poolLine(R) {
    var L = R.live, F = R.bestF, U = R.bestU;
    if (!L) return "";
    if (R.poolAll) return "Among Mixed settings the unfiltered pool is clearly better: its best won " + U.c.won + " of " + U.c.days + " days vs " + (F ? F.c.won + " of " + F.c.days : "none") + " for the ≥60% pool, so the live default is the best Mixed setting: max legs " + legName(L.c.n) + ", mixed types, all shortlist legs (no probability floor).";
    if (!L.enough) return "Under 15 Mixed combo days for the ≥60% pool, so the live default keeps 3 legs, mixed types, pool ≥75%.";
    return "Live default (fewest legs within 1 won day of the best Mixed setting): max legs " + legName(L.c.n) + ", mixed types, pool ≥60% (won " + L.c.won + " of " + L.c.days + " days" + (U ? "; best Mixed unfiltered " + U.c.won + " of " + U.c.days : "") + ").";
  }
  function comboTable(R) {
    var list = R.combos || [], BC = R.bestCombo, LV = R.live;
    var cols = ["Max legs", "Types", "Pool", "Days with a combo", "Days won", "Win %", "Avg legs", "Avg odds"];
    var rows = list.map(function (c) {
      var isBest = BC && BC.c === c, isLive = LV && LV.enough && LV.c === c;
      return el("tr", { class: isBest || isLive ? "is-highlight" : null },
        el("th", { scope: "row" }, legName(c.n), isBest ? el("span", { class: "dot", text: "Best" }) : isLive ? el("span", { class: "dot", text: "Live default" }) : null),
        cell(cols[1], c.mixed === false ? "Any" : "Mixed", c.mixed === false ? "muted" : null),
        cell(cols[2], c.filt ? "≥60%, 6+ games" : "Unfiltered", c.filt ? null : "muted"),
        cell(cols[3], String(c.days), "num"),
        cell(cols[4], String(c.won), "num"),
        cell(cols[5], rate(c.won, c.days), "num"),
        cell(cols[6], c.days ? (c.legs / c.days).toFixed(1) : "—"),
        cell(cols[7], c.days ? (c.odds / c.days).toFixed(2) : "—"));
    });
    var line = !BC ? "No setting found a combo at odds 1.90 to 2.15 on any day."
      : "Best: " + comboName(BC.c) + ", won " + BC.c.won + " of " + BC.c.days + " days (" + rate(BC.c.won, BC.c.days) + "). " + poolLine(R) + (LV && LV.enough ? " It applies unless you picked otherwise." : "");
    return el("div", null,
      el("div", { class: "table-wrap" }, el("table", null,
        el("caption", null, "Daily ~2.0 combo by max legs, types and leg pool (≥60% model, both teams 6+ prior games vs unfiltered), last " + DAYS + " days"),
        el("thead", null, el("tr", null, cols.map(function (c) { return el("th", { scope: "col", text: c }); }))),
        el("tbody", null, rows))),
      el("p", { class: "x-msg" + (BC && BC.enough ? " x-msg--ok" : ""), text: line }),
      calLine(R.comboStats));
  }
  function calLine(cs) {
    if (!cs) return el("p", { class: "fineprint", text: "Combo calibration: no combo days for the live default setting yet." });
    return el("p", { class: "fineprint", text: "Backtest combos (model odds ~" + (cs.odds ? cs.odds.toFixed(2) : "1.9") + ", " + comboName(cs.setting) + "): model said " + pct(cs.pred) + ", actually won " + pct(cs.act) + " over " + cs.n + (cs.n === 1 ? " day" : " days") + ". Informational only: backtest legs are picked at model odds, live legs at Polymarket prices, so the suggested combo shows its calibrated chance unscaled." });
  }

  function init() {
    var b = document.getElementById("bt-run");
    if (b) b.addEventListener("click", function () { BT.run(); });
    /* Auto-run once, only after Polymarket prices and stats have loaded (or 20 s have passed), so it never competes with them. */
    var t0 = Date.now();
    BT.gated = true;
    render();
    (function gate() {
      if (BT.state !== "idle" || BT.result) { BT.gated = false; return; }
      var ready = K.ready && K.ready();
      if (ready || Date.now() - t0 >= 20000) { BT.gated = false; idle(function () { BT.run(); }); return; }
      setTimeout(gate, 500);
    })();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
