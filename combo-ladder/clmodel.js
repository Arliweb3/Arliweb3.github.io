/* Combo Ladder model v32 (v29 + several seasons, promoted-team prior, draw inflation, optional xG blend): per-league, time-decayed team ratings fitted on Flashscore results (results.json) before kickoff.
   Full time: λhome = μH·att(home)·def(away), λaway = μA·att(away)·def(home); ratings shrink toward the league average (prior k).
   First half: the same ratings fitted on half-time scores. Score grids with a Dixon-Coles low-score correction give every market.
   Calibration: per-market Platt scaling fitted walk-forward on recent out-of-sample predictions (backtest.js, or eval/ in Python-free node).
   Shared by the page (window.CLModel) and the offline evaluation (require). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CLModel = factory();
})(typeof self !== "undefined" ? self : this, function () {
  var DAY = 86400e3;
  var DEF = { xi: 0.01, k: 4, kFh: 4, iters: 25, rho: -0.06, rhoFh: 0, muPrior: 20, minGames: 5 };

  /* games: [{t, home, away, hf, af, hh, ah}] all before T (ms). Returns a fitted league or null. */
  function fit(games, T, o, ht) {
    o = o || DEF;
    var k = ht ? o.kFh : o.k, xi = o.xi;
    /* v32: several seasons. g.sn = seasons back from the newest (0 = current); the season the fit is for is the newest one
       played before T. Older seasons get weight ps^(seasons back) on top of the time decay; at most maxBack seasons back. */
    var cur = null;
    for (var c0 = 0; c0 < games.length; c0++) { var g0 = games[c0]; if (g0.t < T && g0.sn != null && (cur == null || g0.sn < cur)) cur = g0.sn; }
    var ps = o.ps == null ? 1 : o.ps, maxBack = o.maxBack == null ? 9 : o.maxBack, wx = ht ? 0 : o.wx || 0;
    var rows = [], teams = {}, list = [], hasOld = false;
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      if (g.t >= T) continue;
      var back = cur == null || g.sn == null ? 0 : g.sn - cur;
      if (back > maxBack) continue;
      var x = ht ? g.hh : g.hf, y = ht ? g.ah : g.af;
      if (x == null || y == null) continue;
      /* xG blend: fit on (1 - wx)·goals + wx·xG when the game has xG. */
      if (wx && g.hx != null && g.ax != null) { x = (1 - wx) * x + wx * g.hx; y = (1 - wx) * y + wx * g.ax; }
      var w = Math.exp(-xi * (T - g.t) / DAY) * (back ? Math.pow(ps, back) : 1);
      if (!(w > 0)) continue;
      rows.push({ h: g.home, a: g.away, x: x, y: y, w: w });
      if (!teams[g.home]) { teams[g.home] = { att: 1, def: 1, n: 0, nc: 0 }; list.push(g.home); }
      if (!teams[g.away]) { teams[g.away] = { att: 1, def: 1, n: 0, nc: 0 }; list.push(g.away); }
      if (back) hasOld = true;
      else { teams[g.home].nc++; teams[g.away].nc++; }
      teams[g.home].n++; teams[g.away].n++;
    }
    /* n counts current-season games only (the 6+ games rule); a team new to the league this season (promoted) shrinks
       toward promo = [att, def] instead of the league average when older seasons are in the fit. */
    list.forEach(function (t) { var T0 = teams[t]; T0.all = T0.n; T0.isNew = hasOld && T0.all === T0.nc; T0.n = T0.nc; T0.ta = 1; T0.td = 1; if (T0.isNew && o.promo) { T0.ta = o.promo[0]; T0.td = o.promo[1]; } });
    if (rows.length < 10) return null;
    var sw = 0, sx = 0, sy = 0;
    rows.forEach(function (r) { sw += r.w; sx += r.w * r.x; sy += r.w * r.y; });
    /* League base rates, pulled toward a cross-league prior on thin samples. */
    var pH = ht ? 0.62 : 1.45, pA = ht ? 0.5 : 1.15;
    var muH = (sx + o.muPrior * pH) / (sw + o.muPrior), muA = (sy + o.muPrior * pA) / (sw + o.muPrior);
    for (var it = 0; it < o.iters; it++) {
      var num = {}, den = {};
      list.forEach(function (t) { num[t] = k * teams[t].ta; den[t] = k; });
      rows.forEach(function (r) {
        var H = teams[r.h], A = teams[r.a];
        num[r.h] += r.w * r.x; den[r.h] += r.w * muH * A.def;
        num[r.a] += r.w * r.y; den[r.a] += r.w * muA * H.def;
      });
      var la = 0;
      list.forEach(function (t) { teams[t].att = num[t] / den[t]; la += Math.log(teams[t].att); });
      la = Math.exp(la / list.length);
      list.forEach(function (t) { teams[t].att /= la; num[t] = k * teams[t].td; den[t] = k; });
      rows.forEach(function (r) {
        var H = teams[r.h], A = teams[r.a];
        num[r.h] += r.w * r.y; den[r.h] += r.w * muA * A.att;
        num[r.a] += r.w * r.x; den[r.a] += r.w * muH * H.att;
      });
      var ld = 0;
      list.forEach(function (t) { teams[t].def = num[t] / den[t]; ld += Math.log(teams[t].def); });
      ld = Math.exp(ld / list.length);
      list.forEach(function (t) { teams[t].def /= ld; });
      var eh = 0, ea = 0;
      rows.forEach(function (r) { var H = teams[r.h], A = teams[r.a]; eh += r.w * H.att * A.def; ea += r.w * A.att * H.def; });
      muH = (sx + o.muPrior * pH) / (eh + o.muPrior); muA = (sy + o.muPrior * pA) / (ea + o.muPrior);
    }
    return { muH: muH, muA: muA, teams: teams, n: rows.length };
  }
  function fitLeague(games, T, o) {
    o = o || DEF;
    var ft = fit(games, T, o, false);
    if (!ft) return null;
    return { ft: ft, fh: fit(games, T, o, true), o: o };
  }
  function pois(l, k) { var p = Math.exp(-l); for (var i = 1; i <= k; i++) p *= l / i; return p; }
  function grid(lh, la, rho, N, dinf) {
    N = N || 10;
    var g = [], s = 0;
    for (var i = 0; i <= N; i++) {
      g.push([]);
      for (var j = 0; j <= N; j++) {
        var p = pois(lh, i) * pois(la, j);
        if (rho) {
          if (i === 0 && j === 0) p *= 1 - lh * la * rho;
          else if (i === 0 && j === 1) p *= 1 + lh * rho;
          else if (i === 1 && j === 0) p *= 1 + la * rho;
          else if (i === 1 && j === 1) p *= 1 - rho;
        }
        p = Math.max(0, p); if (dinf && i === j) p *= 1 + dinf; g[i].push(p); s += p;
      }
    }
    for (var a = 0; a <= N; a++) for (var b = 0; b <= N; b++) g[a][b] /= s;
    return g;
  }
  function lambdas(F, home, away) {
    var H = F.teams[home], A = F.teams[away];
    if (!H || !A) return null;
    return { lh: F.muH * H.att * A.def, la: F.muA * A.att * H.def, nh: H.n, na: A.n };
  }
  /* Raw (uncalibrated) probabilities for one match, or null when either team has too few games. */
  function predict(L, home, away) {
    if (!L) return null;
    var o = L.o, l = lambdas(L.ft, home, away);
    if (!l || l.nh < o.minGames || l.na < o.minGames) return null;
    var G = grid(l.lh, l.la, o.rho, 10, o.dinf), ph = 0, pd = 0, pa = 0, o15 = 0, o25 = 0, bt = 0, mg = {};
    for (var i = 0; i < G.length; i++) for (var j = 0; j < G.length; j++) {
      var p = G[i][j];
      if (i > j) ph += p; else if (i === j) pd += p; else pa += p;
      if (i + j >= 2) o15 += p;
      if (i + j >= 3) o25 += p;
      if (i && j) bt += p;
      mg[i - j] = (mg[i - j] || 0) + p;
    }
    var P = { lh: l.lh, la: l.la, n: Math.min(l.nh, l.na), home: ph, draw: pd, away: pa, o15: o15, o25: o25, btts: bt, fh05: null, fhSource: "est" };
    var f = L.fh && lambdas(L.fh, home, away);
    if (f && L.fh.teams[home].n >= o.minGames && L.fh.teams[away].n >= o.minGames) {
      var Gf = grid(f.lh, f.la, o.rhoFh, 6);
      P.fh05 = 1 - Gf[0][0]; P.fhSource = "data"; P.flh = f.lh; P.fla = f.la;
    }
    P.spread = function (side, line) {
      var s = 0;
      for (var d in mg) { var m = side === "home" ? +d : -d; if (m + line > 0) s += mg[d]; }
      return s;
    };
    return P;
  }
  /* Platt scaling on the logit: p' = σ(a + b·logit(p)), fitted by Newton on (p, y) pairs with a weak prior toward identity. */
  function logit(p) { p = Math.min(0.999, Math.max(0.001, p)); return Math.log(p / (1 - p)); }
  function sig(z) { return 1 / (1 + Math.exp(-z)); }
  function fitPlatt(pairs, lam) {
    lam = lam == null ? 5 : lam;
    var a = 0, b = 1;
    for (var it = 0; it < 30; it++) {
      var ga = -lam * a, gb = -lam * (b - 1), haa = lam, hab = 0, hbb = lam;
      for (var i = 0; i < pairs.length; i++) {
        var x = logit(pairs[i][0]), y = pairs[i][1], q = sig(a + b * x), r = y - q, v = q * (1 - q);
        ga += r; gb += r * x; haa += v; hab += v * x; hbb += v * x * x;
      }
      var det = haa * hbb - hab * hab;
      if (!(det > 1e-12)) break;
      var da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
      a += da; b += db;
      if (Math.abs(da) + Math.abs(db) < 1e-7) break;
    }
    return { a: a, b: b, n: pairs.length };
  }
  function applyPlatt(c, p) { return c ? sig(c.a + c.b * logit(p)) : p; }
  return { DEF: DEF, fitLeague: fitLeague, predict: predict, grid: grid, fitPlatt: fitPlatt, applyPlatt: applyPlatt, logit: logit, sig: sig };
});
