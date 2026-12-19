/* Combo Ladder: exact team stats, H2H and tables from Flashscore results (results.json). Primary stats source; ESPN and Polymarket results are fallbacks. */
(function () {
  var CL = window.CL || {};
  var K = CL._mk;
  if (!K) return;
  var sim = K.sim, el = CL.el, pct = CL.pct;
  var FS = { state: "idle", err: "", data: null, at: null };
  CL.fs = FS;
  var leagueCache = {}, statsCache = new Map(), tableCache = new Map();
  var tz = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  function fmtAt() { return FS.at ? tz.format(FS.at) + " Tehran" : "—"; }

  function url() {
    var v = "?v=" + Date.now();
    return /(^|\.)arliweb3\.github\.io$/i.test(location.hostname) ? "./results.json" + v : "https://arliweb3.github.io/combo-ladder/results.json" + v;
  }

  /* ---------- Name matching: sim() first, then with extra club words and " W" stripped, then abbreviations ("Din." = "Dinamo"). ---------- */
  var EXTRA = { w: 1, women: 1, womens: 1, ladies: 1, fem: 1, femenino: 1, feminin: 1, fc: 1, sc: 1, cd: 1, cf: 1, ac: 1, afc: 1, sad: 1, sl: 1, ad: 1, cp: 1, fk: 1, nk: 1, hnk: 1, sk: 1, club: 1, calcio: 1, ss: 1, us: 1, sv: 1, vfl: 1, vfb: 1, tsg: 1, the: 1, de: 1 };
  function fold(s) {
    return String(s || "").replace(/ı/g, "i").replace(/İ/g, "I").replace(/ß/g, "ss").replace(/[øØ]/g, "o").replace(/[đĐ]/g, "d").replace(/[łŁ]/g, "l")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function strip(s) { return fold(s).split(" ").filter(function (t) { return t && !EXTRA[t]; }).join(" "); }
  function abbrSim(a, b) {
    var A = a.split(" ").filter(Boolean), B = b.split(" ").filter(Boolean);
    if (!A.length || !B.length) return 0;
    var hit = 0;
    A.forEach(function (t) { if (B.some(function (u) { return u === t || (Math.min(t.length, u.length) >= 3 && (u.indexOf(t) === 0 || t.indexOf(u) === 0)); })) hit++; });
    return hit / Math.max(A.length, B.length);
  }
  function score(a, b) {
    var sa = strip(a), sb = strip(b);
    return Math.max(sim(a, b), sa && sb ? sim(sa, sb) : 0, sa && sb ? abbrSim(sa, sb) : 0, sa && sa === sb ? 1 : 0);
  }
  function bestName(L, names) {
    var key = names.join("|");
    if (L.nameMap.has(key)) return L.nameMap.get(key);
    var best = null, bs = 0, tie = false;
    L.teams.forEach(function (t) {
      var s = 0;
      names.forEach(function (n) { if (n) s = Math.max(s, score(n, t)); });
      if (s > bs + 1e-9) { bs = s; best = t; tie = false; } else if (Math.abs(s - bs) < 1e-9 && s > 0) tie = true;
    });
    var out = bs >= 0.6 && !(tie && bs < 1) ? best : null;
    L.nameMap.set(key, out);
    return out;
  }

  /* ---------- Per league: every finished match, indexed by team; built once. ---------- */
  function league(code) {
    if (leagueCache[code] !== undefined) return leagueCache[code];
    var raw = FS.data && FS.data.leagues && FS.data.leagues[code];
    if (!raw || !Array.isArray(raw.matches)) return (leagueCache[code] = null);
    var byTeam = {}, set = {};
    var games = raw.matches.map(function (r) {
      if (!Array.isArray(r) || r.length < 5) return null;
      var hf = Number(r[3]), af = Number(r[4]);
      if (isNaN(hf) || isNaN(af) || !r[1] || !r[2]) return null;
      var hh = r[5] == null || r[5] === "" ? null : Number(r[5]), ah = r[6] == null || r[6] === "" ? null : Number(r[6]);
      if (isNaN(hh) || isNaN(ah)) hh = ah = null;
      return { date: new Date(Number(r[0]) * 1000), home: String(r[1]), away: String(r[2]), hf: hf, af: af, hh: hh, ah: ah };
    }).filter(Boolean).sort(function (a, b) { return a.date - b.date; });
    games.forEach(function (g) {
      set[g.home] = set[g.away] = 1;
      (byTeam[g.home] = byTeam[g.home] || []).push(g);
      (byTeam[g.away] = byTeam[g.away] || []).push(g);
    });
    var table = Array.isArray(raw.table) && raw.table.length ? raw.table.filter(Array.isArray).map(function (r) {
      return { rank: Number(r[0]), team: String(r[1]), p: Number(r[2]), w: Number(r[3]), d: Number(r[4]), l: Number(r[5]), gf: Number(r[6]), ga: Number(r[7]), pts: Number(r[8]) };
    }).filter(function (r) { return r.team && !isNaN(r.pts); }).sort(function (a, b) { return a.rank - b.rank || b.pts - a.pts; }) : null;
    if (table) table.forEach(function (r) { set[r.team] = 1; });
    return (leagueCache[code] = { games: games, byTeam: byTeam, teams: Object.keys(set), table: table && table.length ? table : null, url: raw.url || "", nameMap: new Map() });
  }

  /* One team's view of a game. */
  function view(g, team) {
    var home = g.home === team;
    var ht = g.hh != null && g.ah != null;
    return { date: g.date, home: home, opp: home ? g.away : g.home, gf: home ? g.hf : g.af, ga: home ? g.af : g.hf,
      hf: ht ? (home ? g.hh : g.ah) : null, ha: ht ? (home ? g.ah : g.hh) : null, ht: ht };
  }
  function agg(gs) {
    var n = gs.length;
    if (!n) return null;
    var c = function (f) { return gs.filter(f).length / n; };
    var hk = gs.filter(function (g) { return g.ht; });
    var hc = function (f) { return hk.length ? hk.filter(f).length / hk.length : null; };
    return {
      n: n,
      gf: gs.reduce(function (s, g) { return s + g.gf; }, 0) / n,
      ga: gs.reduce(function (s, g) { return s + g.ga; }, 0) / n,
      w: c(function (g) { return g.gf > g.ga; }), d: c(function (g) { return g.gf === g.ga; }), l: c(function (g) { return g.gf < g.ga; }),
      wn: gs.filter(function (g) { return g.gf > g.ga; }).length, dn: gs.filter(function (g) { return g.gf === g.ga; }).length, ln: gs.filter(function (g) { return g.gf < g.ga; }).length,
      o05: c(function (g) { return g.gf + g.ga >= 1; }), o15: c(function (g) { return g.gf + g.ga >= 2; }),
      o25: c(function (g) { return g.gf + g.ga >= 3; }), o35: c(function (g) { return g.gf + g.ga >= 4; }),
      btts: c(function (g) { return g.gf > 0 && g.ga > 0; }),
      fh05: hc(function (g) { return g.hf + g.ha >= 1; }), fh15: hc(function (g) { return g.hf + g.ha >= 2; }), fhn: hk.length,
      w2: c(function (g) { return g.gf - g.ga >= 2; }), l2: c(function (g) { return g.ga - g.gf >= 2; }),
      cs: c(function (g) { return g.ga === 0; }), fts: c(function (g) { return g.gf === 0; }),
      margins: gs.map(function (g) { return g.gf - g.ga; }),
    };
  }
  function teamStats(L, team, home) {
    var rs = (L.byTeam[team] || []).map(function (g) { return view(g, team); });
    var last = rs.slice(-10);
    var venue = rs.filter(function (r) { return r.home === home; }).slice(-10);
    var fk = last.filter(function (r) { return r.ht; });
    return {
      fsName: team, all: agg(last), venue: agg(venue), last: last,
      form: last.slice(-5).map(function (r) { return r.gf > r.ga ? "W" : r.gf === r.ga ? "D" : "L"; }).join(""),
      fh: fk.length ? { n: fk.length, k: fk.filter(function (r) { return r.hf + r.ha >= 1; }).length } : null,
    };
  }
  function h2h(L, a, b) {
    return L.games.filter(function (g) { return (g.home === a && g.away === b) || (g.home === b && g.away === a); }).slice().reverse().map(function (g) {
      return { date: g.date, text: g.home + " " + g.hf + " – " + g.af + " " + g.away, res: g.hh != null && g.ah != null ? "HT " + g.hh + "–" + g.ah : "HT —" };
    });
  }
  function names(m, side) { var t = m.teams && m.teams[side]; return [m[side], t && t.name, t && t.alias].filter(Boolean); }
  function pair(m) {
    var L = league(m.league.code);
    if (!L) return null;
    var h = bestName(L, names(m, "home")), a = bestName(L, names(m, "away"));
    if (!h || !a || h === a) return null;
    return { L: L, home: h, away: a };
  }

  /* Exact stats for a match, computed once per match (null when the file has too little on either team). */
  function statsFor(m) {
    if (FS.state !== "ok") return null;
    if (statsCache.has(m.slug)) return statsCache.get(m.slug);
    var pr = pair(m), out = null;
    if (pr) {
      var hs = teamStats(pr.L, pr.home, true), as = teamStats(pr.L, pr.away, false);
      if (hs.all && as.all && hs.all.n >= 3 && as.all.n >= 3) {
        if (!hs.fh || !as.fh) { hs.fh = null; as.fh = null; }
        out = { home: hs, away: as, lg: "fs", src: "fs", h2h: h2h(pr.L, pr.home, pr.away), url: pr.L.url };
      }
    }
    statsCache.set(m.slug, out);
    return out;
  }
  /* Put Flashscore stats on a match; true when it now has them. */
  FS.apply = function (m) {
    if (m.stats && m.stats.src === "fs") return true;
    var s = statsFor(m);
    if (!s) return false;
    m.stats = s;
    if (!s.p) { s.p = K.model(m); }
    m.statsState = "ok";
    return true;
  };
  FS.is = function (m) { return !!(m && m.stats && m.stats.src === "fs"); };

  /* ---------- Standings: Flashscore table, zones from Wikipedia when intel has that league, otherwise approximate by rank. ---------- */
  function wikiRows(code) { var I = CL.data && CL.data.intel, T = I && I.tables; var t = T && T[code]; return t && Array.isArray(t.rows) && t.rows.length ? t.rows : null; }
  function leagueTable(code, L) {
    var wk = wikiRows(code);
    if (L.tableFor === wk && L.tRows) return L.tRows;
    var n = L.table.length;
    var rows = L.table.map(function (r) {
      var zone = "";
      if (wk) {
        var best = null, bs = 0;
        wk.forEach(function (w) { var s = score(w.team, r.team); if (s > bs) { bs = s; best = w; } });
        zone = bs >= 0.6 && best ? best.zone || "" : "";
      } else if (r.rank <= 2) zone = "title/promotion (approx.)";
      else if (r.rank > n - 3) zone = "relegation (approx.)";
      return { rank: r.rank, team: r.team, p: r.p, pts: r.pts, gf: r.gf, ga: r.ga, zone: zone };
    });
    L.tableFor = wk; L.tRows = rows; L.tApprox = !wk;
    return rows;
  }
  FS.tableFor = function (m) {
    if (FS.state !== "ok") return null;
    var L = league(m.league.code);
    if (!L || !L.table) return null;
    var rows = leagueTable(m.league.code, L);
    var hit = tableCache.get(m.slug);
    if (hit && hit.rows === rows) return hit;
    var pr = pair(m);
    function find(team) {
      if (!team) return null;
      var r = rows.find(function (x) { return x.team === team; });
      if (r) return r;
      var best = null, bs = 0;
      rows.forEach(function (x) { var s = score(x.team, team); if (s > bs) { bs = s; best = x; } });
      return bs >= 0.6 ? best : null;
    }
    var out = { rows: rows, home: find(pr && pr.home), away: find(pr && pr.away), fs: true, approx: L.tApprox,
      stamp: "Table: Flashscore · updated " + fmtAt() + (L.tApprox ? " · zones approx." : " · zones from Wikipedia") };
    tableCache.set(m.slug, out);
    return out;
  };

  /* ---------- Detail: the full exact breakdown, last 10 and same venue. ---------- */
  FS.detail = function (m) {
    var st = m.stats;
    if (!FS.is(m)) return null;
    function cells(a) {
      if (!a) return ["—", "—", "—", "—", "—", "—", "—", "—", "—", "—", "—", "—", "—", "—"].map(function (t) { return el("td", { text: t }); });
      var fh = a.fhn ? pct(a.fh05) + " (" + a.fhn + ")" : "—", fh15 = a.fhn ? pct(a.fh15) + " (" + a.fhn + ")" : "—";
      return [a.wn + "-" + a.dn + "-" + a.ln, a.gf.toFixed(2) + " / " + a.ga.toFixed(2), pct(a.o05), pct(a.o15), pct(a.o25), pct(a.o35), pct(a.btts), fh, fh15, pct(a.w2), pct(a.l2), pct(a.cs), pct(a.fts),
        a.margins.map(function (x) { return (x > 0 ? "+" : "") + x; }).join(" ")].map(function (t) { return el("td", { class: "x-ltr", text: t }); });
    }
    function rows(side) {
      var t = st[side], lbl = t.fsName;
      return [
        el("tr", null, el("th", { scope: "row" }, el("bdi", null, lbl), el("small", { style: "display:block", text: "Last " + (t.all ? t.all.n : 0) })), cells(t.all)),
        el("tr", null, el("th", { scope: "row" }, el("bdi", null, lbl), el("small", { style: "display:block", text: (side === "home" ? "Home " : "Away ") + (t.venue ? t.venue.n : 0) })), cells(t.venue)),
      ];
    }
    var head = ["Team", "W-D-L", "For/against", "O0.5", "O1.5", "O2.5", "O3.5", "BTTS", "1H goal (n)", "1H O1.5 (n)", "Won by 2+", "Lost by 2+", "Clean sheet", "Failed to score", "Margins (old→new)"];
    return el("div", { class: "x-stack x-gap-s" },
      el("p", { class: "x-label", text: "Exact stats · Flashscore results" }),
      el("div", { class: "x-scroll" }, el("table", { class: "x-mini" },
        el("thead", null, el("tr", null, head.map(function (h) { return el("th", { scope: "col", text: h }); }))),
        el("tbody", null, rows("home").concat(rows("away"))))),
      el("p", { class: "x-msg", text: "Source: Flashscore results (exact scores) · updated " + fmtAt() }));
  };

  /* ---------- Loading: one fetch, cached; Retry only after a failure. ---------- */
  function applyAll() {
    var S = CL.state;
    if (S && S.matches) S.matches.forEach(function (m) { FS.apply(m); });
    K.soon();
  }
  FS.load = function () {
    if (FS.state === "loading" || FS.state === "ok") return FS._p;
    FS.state = "loading"; FS.err = "";
    FS._p = K.getJSON(url(), false).then(function (j) {
      if (!j || typeof j !== "object" || !j.leagues || typeof j.leagues !== "object") throw new Error("results.json: unexpected shape");
      FS.data = j; FS.at = K.parseDate(j.updatedAt);
      leagueCache = {}; statsCache.clear(); tableCache.clear();
      FS.state = "ok";
      applyAll();
    }).catch(function (e) {
      /* A 404 means the file isn't published yet: not a failure, stats fall back to ESPN and Polymarket. */
      FS.state = e && e.status === 404 ? "missing" : "err";
      FS.err = "results.json: " + (e && e.status === 404 ? "not published yet (HTTP 404) · using ESPN and Polymarket results" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
      K.soon();
    });
    return FS._p;
  };
  FS.sourceRow = function (vis, srcRow) {
    var retry = FS.state === "err" || FS.state === "missing" ? function () { FS.load(); K.soon(); } : null;
    if (FS.state === "loading" || FS.state === "idle") return srcRow("Flashscore results", "loading", "Fetching results.json…", null);
    if (FS.state === "missing") return srcRow("Flashscore results", "none", FS.err, retry);
    if (FS.state === "err") return srcRow("Flashscore results", "err", FS.err, retry);
    var L = FS.data.leagues, codes = Object.keys(L), nm = 0;
    codes.forEach(function (c) { nm += Array.isArray(L[c] && L[c].matches) ? L[c].matches.length : 0; });
    var hit = vis.filter(FS.is).length;
    return srcRow("Flashscore results", hit ? "ok" : "none", codes.length + (codes.length === 1 ? " league" : " leagues") + " · " + nm.toLocaleString("en-US") + " matches · " + hit + (hit === 1 ? " game" : " games") + " matched · updated " + fmtAt(), null);
  };

  FS.load();
})();
