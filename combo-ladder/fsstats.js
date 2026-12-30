/* Combo Ladder: every team stat, form, H2H, table (with Flashscore's own zones), rest day and missing player comes from Flashscore:
   results.json (fs_results.py) and missing.json (fs_missing.py); FotMob (fotmob.json, fotmob_fill.py) only fills missing players where Flashscore lists none. No other stats source; a game Flashscore doesn't cover gets no stats.
   Cheap by design: one index per league (built once), each team name resolved once per league (misses cached too),
   each game's stats computed once, and the work done in small time-boxed batches so the main thread never blocks. */
(function () {
  var CL = window.CL || {};
  var K = CL._mk;
  if (!K) return;
  var sim = K.sim, el = CL.el, pct = CL.pct;
  var FS = { state: "idle", err: "", data: null, at: null };
  CL.fs = FS;
  var leagueCache = {}, nameCache = new Map(), statsCache = new Map(), tableCache = new Map();
  var tz = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  function fmtAt() { return FS.at ? tz.format(FS.at) + " Tehran" : "—"; }
  var now = window.performance && performance.now ? function () { return performance.now(); } : Date.now;

  function url(file) {
    var v = "?v=" + Date.now();
    file = file || "results.json";
    return /(^|\.)arliweb3\.github\.io$/i.test(location.hostname) ? "./" + file + v : "https://arliweb3.github.io/combo-ladder/" + file + v;
  }

  /* ---------- Normalizing names ---------- */
  var EXTRA = { w: 1, women: 1, womens: 1, ladies: 1, fem: 1, femenino: 1, feminin: 1, fc: 1, sc: 1, cd: 1, cf: 1, ac: 1, afc: 1, sad: 1, sl: 1, ad: 1, cp: 1, fk: 1, nk: 1, hnk: 1, sk: 1, club: 1, calcio: 1, ss: 1, us: 1, sv: 1, vfl: 1, vfb: 1, tsg: 1, the: 1, de: 1, and: 1 };
  function fold(s) {
    return String(s || "").replace(/ı/g, "i").replace(/İ/g, "I").replace(/ß/g, "ss").replace(/[øØ]/g, "o").replace(/[æÆ]/g, "ae").replace(/[đĐ]/g, "d").replace(/[łŁ]/g, "l")
      .replace(/['’`]/g, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function strip(s) { return fold(s).split(" ").filter(function (t) { return t && !EXTRA[t]; }).join(" "); }
  function key(s) { return strip(s) || fold(s); }

  /* ---------- Aliases: every name in a group is the same club. ---------- */
  var ALIASES = [
    ["Manchester United", "Man Utd", "Man United"], ["Manchester City", "Man City"],
    ["Wolverhampton", "Wolverhampton Wanderers", "Wolves"], ["Nottingham Forest", "Nottm Forest", "Nott'm Forest"],
    ["Tottenham Hotspur", "Tottenham"], ["Newcastle United", "Newcastle", "Newcastle Utd"], ["West Ham United", "West Ham"],
    ["Brighton & Hove Albion", "Brighton"], ["Paris Saint-Germain", "PSG", "Paris SG"],
    ["Internazionale", "Inter Milan", "Inter"], ["AC Milan", "Milan"],
    ["Atlético Madrid", "Atl. Madrid", "Atletico Madrid"], ["Athletic Club", "Ath Bilbao", "Athletic Bilbao"],
    ["Borussia Dortmund", "Dortmund"], ["Bayern Munich", "Bayern", "Bayern München"], ["Bayer Leverkusen", "Leverkusen"],
    ["RB Leipzig"], ["Sporting CP"], ["Dinamo Zagreb", "Din. Zagreb"], ["Olympiacos", "Olympiacos Piraeus"],
    ["KSC Lokeren-Temse", "Sporting Lokeren"], ["Koninklijke Lierse Sportkring", "K. Lierse S.K.", "Lierse"], ["Jong KRC Genk", "Genk U23"],
    ["FC Universitatea Cluj", "U. Cluj", "Universitatea Cluj"], ["Go Ahead Eagles", "G.A. Eagles"], ["HUS Agadir", "Hassania Agadir"],
    ["RCA Zemamra", "Renaissance Zemamra"], ["Club Brugge", "Club Brugge KV"], ["Rot-Weiss Essen", "RW Essen"],
    ["Olympique Lyonnais", "Lyon"], ["Lille OSC", "Lille"], ["AS Monaco FC", "Monaco"], ["Racing Club de Lens", "Lens"],
    ["Raja Casablanca", "Raja Club Athletic", "Raja CA"], ["Al Ahly", "El Ahly SC", "Al Ahly SC"], ["MK Dons", "Milton Keynes Dons", "Milton Keynes Dons FC"], ["Al Ittihad", "El Ittihad SC El Iskandary", "Al Ittihad Alexandria", "Ittihad Alexandria"],
  ];
  var aliasOf = new Map();
  ALIASES.forEach(function (g) {
    var keys = g.map(key);
    keys.forEach(function (k) { aliasOf.set(k, (aliasOf.get(k) || []).concat(keys)); });
  });

  /* One token stands for another: a prefix ("man" → "manchester") or, from 3 letters, the same first letter and its letters in order ("utd" → "united", "nottm" → "nottingham"). */
  function tokFits(t, u) {
    if (t === u) return true;
    if (t.length >= 2 && u.indexOf(t) === 0) return true;
    if (t.length < 3 || t[0] !== u[0] || t.length >= u.length) return false;
    var j = 0;
    for (var i = 0; i < u.length && j < t.length; i++) if (u[i] === t[j]) j++;
    return j === t.length;
  }
  /* Every token of A fits a different token of B, in any order. */
  function allFit(A, B) {
    if (!A.length || A.length > B.length) return false;
    var used = [];
    return A.every(function (t) {
      for (var i = 0; i < B.length; i++) if (!used[i] && tokFits(t, B[i])) { used[i] = 1; return true; }
      return false;
    });
  }
  /* The earlier fuzzy score on already-stripped names: sim(), plus abbreviations of 3+ letters ("Din." = "Dinamo"). */
  function abbrSim(A, B) {
    if (!A.length || !B.length) return 0;
    var hit = 0;
    A.forEach(function (t) { if (B.some(function (u) { return u === t || (Math.min(t.length, u.length) >= 3 && (u.indexOf(t) === 0 || t.indexOf(u) === 0)); })) hit++; });
    return hit / Math.max(A.length, B.length);
  }
  function fuzzy(a, b) {
    if (!a || !b) return 0;
    return Math.max(sim(a, b), abbrSim(a.split(" "), b.split(" ")));
  }

  /* ---------- Per league: built once. games sorted by date; idx: normalized name → match indexes. ---------- */
  function league(code) {
    if (leagueCache[code] !== undefined) return leagueCache[code];
    var raw = FS.data && FS.data.leagues && FS.data.leagues[code];
    if (!raw || !Array.isArray(raw.matches)) return (leagueCache[code] = null);
    var games = [];
    raw.matches.forEach(function (r) {
      if (!Array.isArray(r) || r.length < 5) return;
      var hf = Number(r[3]), af = Number(r[4]);
      if (isNaN(hf) || isNaN(af) || !r[1] || !r[2]) return;
      var hh = r[5] == null || r[5] === "" ? null : Number(r[5]), ah = r[6] == null || r[6] === "" ? null : Number(r[6]);
      if (isNaN(hh) || isNaN(ah)) hh = ah = null;
      /* v35: the data's 6th/7th fields are SECOND-half goals (checked against real half-time scores), so half-time = full time minus them. */
      if (hh != null) { hh = hf - hh; ah = af - ah; if (hh < 0 || ah < 0) hh = ah = null; }
      games.push({ date: new Date(Number(r[0]) * 1000), home: String(r[1]), away: String(r[2]), hf: hf, af: af, hh: hh, ah: ah });
    });
    games.sort(function (a, b) { return a.date - b.date; });
    var ix = new Map(), idx = new Map(), teamOf = new Map();
    function addTeam(t) {
      if (ix.has(t)) return;
      ix.set(t, []);
      [key(t), fold(t)].forEach(function (k) {
        if (!k) return;
        var cur = teamOf.get(k);
        teamOf.set(k, cur === undefined || cur === t ? t : null); /* null = two teams share the key */
      });
    }
    games.forEach(function (g, i) { addTeam(g.home); addTeam(g.away); ix.get(g.home).push(i); ix.get(g.away).push(i); });
    var table = Array.isArray(raw.table) && raw.table.length ? raw.table.filter(Array.isArray).map(function (r) {
      return { rank: Number(r[0]), team: String(r[1]), p: Number(r[2]), w: Number(r[3]), d: Number(r[4]), l: Number(r[5]), gf: Number(r[6]), ga: Number(r[7]), pts: Number(r[8]), zone: r[9] ? String(r[9]) : "" };
    }).filter(function (r) { return r.team && !isNaN(r.pts); }).sort(function (a, b) { return a.rank - b.rank || b.pts - a.pts; }) : null;
    if (table) table.forEach(function (r) { addTeam(r.team); });
    ix.forEach(function (list, t) { var k = key(t); if (k) idx.set(k, (idx.get(k) || []).concat(list)); });
    var teams = [];
    ix.forEach(function (_, t) { var s = strip(t) || fold(t); teams.push({ name: t, s: s, toks: s.split(" ").filter(Boolean) }); });
    return (leagueCache[code] = { games: games, ix: ix, idx: idx, teamOf: teamOf, teams: teams, table: table && table.length ? table : null, url: raw.url || "" });
  }

  /* ---------- Resolving one name in one league, once (misses cached too). Returns { team, s } or null. ---------- */
  function resolveName(code, L, name) {
    var k = key(name);
    if (!k) return null;
    var ck = code + "|" + k;
    if (nameCache.has(ck)) return nameCache.get(ck);
    var out = null;
    var keys = [k].concat(aliasOf.get(k) || []);
    for (var i = 0; i < keys.length && !out; i++) { var t = L.teamOf.get(keys[i]); if (t) out = { team: t, s: 1 }; }
    if (!out) {
      var A = k.split(" ").filter(Boolean), best = null, bs = 0, tie = false;
      L.teams.forEach(function (T) {
        var s = 0;
        keys.forEach(function (kk) {
          var AA = kk === k ? A : kk.split(" ").filter(Boolean);
          if (allFit(AA, T.toks) || allFit(T.toks, AA)) s = Math.max(s, AA.length === T.toks.length ? 0.95 : 0.85);
        });
        if (s < 0.85) s = Math.max(s, Math.min(0.84, fuzzy(k, T.s)));
        if (s > bs + 1e-9) { bs = s; best = T.name; tie = false; } else if (Math.abs(s - bs) < 1e-9 && s > 0 && T.name !== best) tie = true;
      });
      out = best && bs >= 0.6 && !tie ? { team: best, s: bs } : null;
    }
    nameCache.set(ck, out);
    return out;
  }
  /* A side's candidate names: Polymarket's market name, event team name and abbreviation. */
  function candidates(m, side) {
    var t = m.teams && m.teams[side];
    var list = [m[side], t && t.name, t && t.abbr];
    var seen = {}, out = [];
    list.forEach(function (n) { n = n ? String(n) : ""; var k = key(n); if (k && !seen[k]) { seen[k] = 1; out.push(n); } });
    return out;
  }
  function resolveSide(code, L, names) {
    var best = null;
    names.forEach(function (n) { var r = resolveName(code, L, n); if (r && (!best || r.s > best.s + 1e-9)) best = r; });
    return best ? best.team : null;
  }

  /* ---------- Stats ---------- */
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
    var rs = (L.ix.get(team) || []).map(function (i) { return view(L.games[i], team); });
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
    var out = [];
    (L.ix.get(a) || []).forEach(function (i) {
      var g = L.games[i];
      if (g.home === b || g.away === b) out.push({ date: g.date, text: g.home + " " + g.hf + " – " + g.af + " " + g.away, res: g.hh != null && g.ah != null ? "HT " + g.hh + "–" + g.ah : "HT —" });
    });
    return out.reverse();
  }
  /* Stats for a pair of Flashscore teams, computed once. */
  function pairStats(code, L, h, a) {
    var ck = code + "|" + h + "|" + a;
    if (statsCache.has(ck)) return statsCache.get(ck);
    var hs = teamStats(L, h, true), as = teamStats(L, a, false), out = null;
    if (hs.all && as.all && hs.all.n >= 3 && as.all.n >= 3) {
      if (!hs.fh || !as.fh) { hs.fh = null; as.fh = null; }
      out = { home: hs, away: as, lg: "fs", src: "fs", h2h: h2h(L, h, a), url: L.url };
    }
    statsCache.set(ck, out);
    return out;
  }

  /* One game's lookup, kept on the game (m._fs) until its candidate names change. */
  function namesKey(m) { return candidates(m, "home").join("|") + "§" + candidates(m, "away").join("|"); }
  function compute(m, nk) {
    var code = m.league && m.league.code, L = code ? league(code) : null;
    var r = { key: nk, has: !!L, home: null, away: null, stats: null, miss: [] };
    if (L) {
      r.home = resolveSide(code, L, candidates(m, "home"));
      r.away = resolveSide(code, L, candidates(m, "away"));
      if (!r.home) r.miss.push(m.home);
      if (!r.away) r.miss.push(m.away);
      if (r.home && r.away && r.home === r.away) { r.home = r.away = null; }
      if (r.home && r.away) r.stats = pairStats(code, L, r.home, r.away);
    }
    m._fs = r;
    return r;
  }
  function put(m, r) {
    if (!r.stats) return false;
    if (m.stats && m.stats.src === "fs") return true;
    /* Each game gets its own copy of the shared stats object, so the model can sit on it. */
    var s = { home: r.stats.home, away: r.stats.away, lg: "fs", src: "fs", h2h: r.stats.h2h, url: r.stats.url };
    m.stats = s;
    s.p = K.model(m);
    m.statsState = "ok";
    return true;
  }

  /* ---------- Time budget: at most ~8 ms of synchronous work per task; the rest goes to the queue. ---------- */
  var spent = 0, resetPending = false, queue = [], queued = new Set(), draining = false;
  function charge(ms) {
    spent += ms;
    if (!resetPending) { resetPending = true; setTimeout(function () { resetPending = false; spent = 0; }, 0); }
  }
  var idle = window.requestIdleCallback ? function (f) { window.requestIdleCallback(f, { timeout: 200 }); } : function (f) { setTimeout(f, 0); };
  function enqueue(m) { if (!queued.has(m)) { queued.add(m); queue.push(m); } drain(); }
  function drain() {
    if (draining) return;
    draining = true;
    idle(function step() {
      var t0 = now(), changed = false;
      while (queue.length && now() - t0 < 8) {
        var m = queue.shift();
        queued.delete(m);
        if (FS.state !== "ok" || (m.stats && m.stats.src === "fs")) continue;
        var nk = namesKey(m);
        var r = m._fs && m._fs.key === nk ? m._fs : compute(m, nk);
        if (put(m, r)) changed = true;
        else if (m.statsState === "loading" || m.statsState == null) { m.statsState = "none"; changed = true; }
      }
      if (changed) K.soon();
      if (queue.length) idle(step);
      else { draining = false; K.soon(); }
    });
  }

  /* v29 model: per-league team-rating fits on every Flashscore result (CL.fitAll, clmodel.js), once per league per load. */
  FS.fitsFor = function (code) {
    var L = league(code);
    if (!L || !CL.fitAll) return null;
    if (L.fits === undefined) {
      var gs = L.games.filter(function (g) { return g.home !== g.away; }).map(function (g) { return { t: g.date.getTime(), home: g.home, away: g.away, hf: g.hf, af: g.af, hh: g.hh, ah: g.ah }; });
      L.fits = CL.fitAll(gs, Date.now());
    }
    return L.fits;
  };

  /* v32 model: fits on hist.json (two seasons, xG where FotMob has it), once per league per load; null without hist.json. */
  var histFits = {};
  FS.histFitsFor = function (code) {
    if (!FS.hist || !CL.fitAll32) return null;
    if (histFits[code] !== undefined) return histFits[code];
    var H = FS.hist.leagues[code];
    if (!H || !Array.isArray(H.m) || !Array.isArray(H.teams)) return (histFits[code] = null);
    var gs = [];
    H.m.forEach(function (r) {
      if (!r || r[1] === r[2]) return;
      var g = { t: r[0] * 1000, home: H.teams[r[1]], away: H.teams[r[2]], hf: r[3], af: r[4], hh: r[5], ah: r[6], sn: r[7] };
      if (g.hh == null || g.ah == null) g.hh = g.ah = null;
      else { g.hh = g.hf - g.hh; g.ah = g.af - g.ah; if (g.hh < 0 || g.ah < 0) g.hh = g.ah = null; } /* v35: stored as second-half goals */
      if (r.length > 9 && r[8] != null && r[9] != null) { g.hx = r[8]; g.ax = r[9]; }
      gs.push(g);
    });
    return (histFits[code] = CL.fitAll32(gs, Date.now()));
  };

  /* Put Flashscore stats on a match; true when it now has them. Cheap when cached; queued when this task has used its budget. */
  FS.apply = function (m) {
    if (m.stats && m.stats.src === "fs") return true;
    if (FS.state !== "ok") return false;
    var nk = namesKey(m);
    if (m._fs && m._fs.key === nk) { if (put(m, m._fs)) return true; m.statsState = "none"; return false; }
    if (spent > 8) { enqueue(m); return false; }
    var t0 = now();
    var r = compute(m, nk);
    charge(now() - t0);
    if (put(m, r)) return true;
    m.statsState = "none";
    return false;
  };
  /* True while queued matches are still waiting for their Flashscore stats. */
  FS.busy = function () { return draining || queue.length > 0; };
  FS.is = function (m) { return !!(m && m.stats && m.stats.src === "fs"); };
  /* v40: final score of one finished game for the daily combo record. Names as Polymarket gives them; ts in unix seconds.
     Returns { hf, af, hh, ah } from the given home side's view, or null when the game isn't in results.json yet. */
  FS.resultFor = function (code, home, away, ts) {
    if (FS.state !== "ok" || !isFinite(ts)) return null;
    var L = league(code);
    if (!L) return null;
    var h = resolveName(code, L, home), a = resolveName(code, L, away);
    if (!h || !a || h.team === a.team) return null;
    var best = null, bd = 36 * 3600;
    (L.ix.get(h.team) || []).forEach(function (i) {
      var g = L.games[i], d = Math.abs(g.date.getTime() / 1000 - ts);
      if (d > bd) return;
      if (g.home === h.team && g.away === a.team) { bd = d; best = { hf: g.hf, af: g.af, hh: g.hh, ah: g.ah }; }
      else if (g.home === a.team && g.away === h.team) { bd = d; best = { hf: g.af, af: g.hf, hh: g.ah, ah: g.hh }; }
    });
    return best;
  };

  /* ---------- Standings: Flashscore table with Flashscore's own zone legend; approximate zones by rank only when a table has none. ---------- */
  function leagueTable(code, L) {
    if (L.tRows) return L.tRows;
    var n = L.table.length, hasZones = L.table.some(function (r) { return !!r.zone; });
    var rows = L.table.map(function (r) {
      var zone = r.zone || "";
      if (!hasZones) zone = r.rank <= 2 ? "title/promotion (approx.)" : r.rank > n - 3 ? "relegation (approx.)" : "";
      return { rank: r.rank, team: r.team, p: r.p, pts: r.pts, gf: r.gf, ga: r.ga, zone: zone };
    });
    L.tRows = rows; L.tApprox = !hasZones;
    return rows;
  }
  FS.tableFor = function (m) {
    if (FS.state !== "ok") return null;
    var L = league(m.league.code);
    if (!L || !L.table) return null;
    var rows = leagueTable(m.league.code, L);
    var r = m._fs;
    var hit = tableCache.get(m.slug);
    if (hit && hit.rows === rows && hit.fsr === r) return hit;
    function find(team) { return team ? rows.find(function (x) { return x.team === team; }) || null : null; }
    var out = { rows: rows, home: find(r && r.home), away: find(r && r.away), fs: true, approx: L.tApprox, fsr: r,
      stamp: "Table: Flashscore · updated " + fmtAt() + (L.tApprox ? " · zones approx." : "") };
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

  /* ---------- Loading: one fetch, cached; Retry only after a failure. Games are matched in idle-time batches. ---------- */
  function applyAll() {
    var S = CL.state;
    if (S && S.matches) S.matches.forEach(function (m) { if (!(m.stats && m.stats.src === "fs")) enqueue(m); });
    K.soon();
  }
  FS.load = function () {
    if (FS.state === "loading" || FS.state === "ok") return FS._p;
    FS.state = "loading"; FS.err = "";
    /* v32: hist.json (fs_history.py live: whole current + previous season, with FotMob xG) feeds the rating model;
       optional, the page falls back to the v31 fits on results.json without it. */
    var histP = K.getJSON(url("hist.json"), false).then(function (h) {
      if (!h || !h.leagues) throw new Error("unexpected shape");
      FS.hist = h; FS.histAt = K.parseDate(h.updatedAt); FS.histErr = "";
    }).catch(function (e) { FS.hist = null; FS.histErr = "hist.json: " + (e && e.status === 404 ? "not published (HTTP 404)" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e)); });
    FS._p = Promise.all([K.getJSON(url(), false), histP]).then(function (both) {
      var j = both[0];
      if (!j || typeof j !== "object" || !j.leagues || typeof j.leagues !== "object") throw new Error("results.json: unexpected shape");
      FS.data = j; FS.at = K.parseDate(j.updatedAt);
      leagueCache = {}; nameCache.clear(); statsCache.clear(); tableCache.clear();
      FS.total = 0;
      Object.keys(j.leagues).forEach(function (c) { var x = j.leagues[c]; FS.total += Array.isArray(x && x.matches) ? x.matches.length : 0; });
      FS.state = "ok";
      applyAll();
    }).catch(function (e) {
      /* Without results.json there are no stats: every game shows prices only and none reaches the tabs. */
      FS.state = e && e.status === 404 ? "missing" : "err";
      FS.err = "results.json: " + (e && e.status === 404 ? "not published yet (HTTP 404) · no stats" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
      var S = CL.state;
      if (S && S.matches) S.matches.forEach(function (m) { if (!m.stats && (m.statsState === "loading" || m.statsState == null)) m.statsState = "none"; });
      K.soon();
    });
    return FS._p;
  };
  FS.sourceRow = function (vis, srcRow) {
    var retry = FS.state === "err" || FS.state === "missing" ? function () { FS.load(); K.soon(); } : null;
    if (FS.state === "loading" || FS.state === "idle") return srcRow("Flashscore results", "loading", "Fetching results.json…", null);
    if (FS.state === "missing") return srcRow("Flashscore results", "none", FS.err, retry);
    if (FS.state === "err") return srcRow("Flashscore results", "err", FS.err, retry);
    var codes = Object.keys(FS.data.leagues);
    var hit = vis.filter(FS.is).length;
    /* Unmatched team names, from games already looked up (never computed here). */
    var miss = [], seen = {};
    vis.forEach(function (m) {
      var r = m._fs;
      if (!r || !r.has || FS.is(m)) return;
      r.miss.forEach(function (n) { var k = m.league.code + "|" + n; if (!seen[k]) { seen[k] = 1; miss.push(n + " (" + m.league.name + ")"); } });
    });
    var li = srcRow("Flashscore results", hit ? "ok" : "none", codes.length + (codes.length === 1 ? " league" : " leagues") + " · " + (FS.total || 0).toLocaleString("en-US") + " matches · " + hit + (hit === 1 ? " game" : " games") + " matched"
      + (miss.length ? " · " + miss.length + " unmatched" : "") + " · updated " + fmtAt(), null);
    if (miss.length) {
      var d = el("details", { class: "fineprint" }, el("summary", { text: "Unmatched team names (" + miss.length + ")" }), el("span", { text: miss.join(" · ") }));
      if (FS._open) d.open = true;
      d.addEventListener("toggle", function () { FS._open = d.open; });
      li.append(d);
    }
    return li;
  };

  /* ---------- Missing players: missing.json (fs_missing.py), Flashscore's match-page list per upcoming game. ---------- */
  var MP = { state: "idle", err: "", data: null, at: null, byLeague: {} };
  FS.mp = MP;
  /* FotMob gap-filler: fotmob.json (fotmob_fill.py) only holds games whose Flashscore list is empty; Flashscore always wins. */
  var FM = { state: "idle", err: "", data: null, at: null, byId: {}, byLeague: {} };
  FS.fm = FM;
  var SUSP_RE = /red card|yellow card|suspen/i, INACTIVE_RE = /inactive/i, DOUBT_RE = /doubtful|day to day/i;
  function mpList(arr, fotmob) {
    return (Array.isArray(arr) ? arr : []).filter(Array.isArray).map(function (x) {
      var reason = String(x[1] || "");
      /* FotMob's "Doubtful" / "Day to day" players may still play: listed, never counted (like Flashscore's "Inactive"). */
      return { player: String(x[0] || "?"), reason: reason, importance: x[2] == null ? null : Number(x[2]), susp: SUSP_RE.test(reason), inactive: INACTIVE_RE.test(reason), doubt: !!fotmob && DOUBT_RE.test(reason) };
    });
  }
  function findIn(list, r, t) {
    var hit = null;
    (list || []).forEach(function (g) {
      if (Math.abs(g.ts - t) > 36 * 3600) return;
      if (g.home === r.home && g.away === r.away) hit = { g: g, flip: false };
      else if (!hit && g.home === r.away && g.away === r.home) hit = { g: g, flip: true };
    });
    return hit;
  }
  function sides(hit, fotmob) {
    var mi = hit.g.missing || {};
    var h = mpList(mi.home, fotmob), a = mpList(mi.away, fotmob);
    return { home: hit.flip ? a : h, away: hit.flip ? h : a };
  }
  /* The game's list, matched on the same Flashscore team names the stats use, kickoff within 36 h. Flashscore first;
     when Flashscore has no players listed for either team, FotMob's list for the same game (if fotmob.json has it).
     null when neither has an answer. out.src says which one. */
  FS.missingFor = function (m) {
    if ((MP.state !== "ok" && FM.state !== "ok") || !FS.is(m)) return null;
    var r = m._fs;
    if (!r || !r.home || !r.away) return null;
    var ck = MP.state + MP.at + "|" + FM.state + FM.at + "|" + r.key;
    if (m._mpKey === ck) return m._mp;
    var t = m.time.getTime() / 1000, out = null, fsOut = null;
    var hit = MP.state === "ok" ? findIn(MP.byLeague[m.league.code], r, t) : null;
    if (hit && hit.g.ok) {
      var x = sides(hit, false);
      fsOut = { home: x.home, away: x.away, at: MP.at, id: hit.g.id, src: "Flashscore" };
    }
    if (fsOut && (fsOut.home.length || fsOut.away.length)) out = fsOut;
    else if (FM.state === "ok") {
      var fh = hit && FM.byId[hit.g.id] ? { g: FM.byId[hit.g.id], flip: hit.flip } : findIn(FM.byLeague[m.league.code], r, t);
      if (fh) {
        var y = sides(fh, true);
        out = { home: y.home, away: y.away, at: FM.at, id: fh.g.id, src: "FotMob", url: fh.g.url || "" };
      }
    }
    if (!out) out = fsOut;
    m._mpKey = ck; m._mp = out;
    return out;
  };
  /* The Flashscore event id for this game from missing.json (same match rule as missingFor), for the live lineups worker. */
  FS.fsEventFor = function (m) {
    if (MP.state !== "ok" || !FS.is(m)) return null;
    var r = m._fs;
    if (!r || !r.home || !r.away) return null;
    var hit = findIn(MP.byLeague[m.league.code], r, m.time.getTime() / 1000);
    return hit ? { id: hit.g.id, flip: hit.flip } : null;
  };
  /* v39: Flashscore kickoff (unix s) for this game from missing.json; Polymarket's time can be stale after a reschedule. */
  FS.fsTimeFor = function (m) {
    if (MP.state !== "ok" || !FS.is(m)) return null;
    var r = m._fs;
    if (!r || !r.home || !r.away) return null;
    var hit = findIn(MP.byLeague[m.league.code], r, (m._pmTime || m.time).getTime() / 1000);
    return hit && hit.g.ts ? hit.g.ts : null;
  };
  FS.loadMissing = function () {
    if (MP.state === "loading" || MP.state === "ok") return MP._p;
    MP.state = "loading"; MP.err = "";
    MP._p = K.getJSON(url("missing.json"), false).then(function (j) {
      if (!j || !Array.isArray(j.games)) throw new Error("missing.json: unexpected shape");
      MP.data = j; MP.at = K.parseDate(j.updatedAt); MP.byLeague = {};
      j.games.forEach(function (g) {
        if (!g || !g.code || !g.home || !g.away) return;
        (MP.byLeague[g.code] = MP.byLeague[g.code] || []).push({ id: g.id, ts: Number(g.ts), home: String(g.home), away: String(g.away), ok: !!g.ok, missing: g.missing });
      });
      MP.state = "ok";
      K.soon();
    }).catch(function (e) {
      /* No file means no injury adjustments; stats still work. */
      MP.state = e && e.status === 404 ? "missing" : "err";
      MP.err = "missing.json: " + (e && e.status === 404 ? "not published yet (HTTP 404) · no injury adjustments" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
      K.soon();
    });
    return MP._p;
  };
  /* Optional: the page works the same without fotmob.json (Flashscore lists only). */
  FS.loadFotmob = function () {
    if (FM.state === "loading" || FM.state === "ok") return FM._p;
    FM.state = "loading"; FM.err = "";
    FM._p = K.getJSON(url("fotmob.json"), false).then(function (j) {
      if (!j || !Array.isArray(j.games)) throw new Error("fotmob.json: unexpected shape");
      FM.data = j; FM.at = K.parseDate(j.updatedAt); FM.byId = {}; FM.byLeague = {};
      j.games.forEach(function (g) {
        if (!g || !g.code || !g.home || !g.away || !g.missing) return;
        var rec = { id: g.id, ts: Number(g.ts), home: String(g.home), away: String(g.away), ok: true, missing: g.missing, url: g.url ? String(g.url) : "" };
        FM.byId[g.id] = rec;
        (FM.byLeague[g.code] = FM.byLeague[g.code] || []).push(rec);
      });
      FM.state = "ok";
      K.soon();
    }).catch(function (e) {
      FM.state = e && e.status === 404 ? "missing" : "err";
      FM.err = "fotmob.json: " + (e && e.status === 404 ? "not published (HTTP 404) · Flashscore lists only" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
      K.soon();
    });
    return FM._p;
  };
  FS.missingRow = function (vis, srcRow) {
    var name = "Flashscore missing players";
    var retry = MP.state === "err" || MP.state === "missing" ? function () { FS.loadMissing(); K.soon(); } : null;
    if (MP.state === "loading" || MP.state === "idle") return srcRow(name, "loading", "Fetching missing.json…", null);
    if (MP.state !== "ok") return srcRow(name, MP.state === "err" ? "err" : "none", MP.err, retry);
    var st = vis.filter(FS.is), hit = st.filter(function (m) { var x = FS.missingFor(m); return x && x.src === "Flashscore"; });
    var listed = hit.filter(function (m) { var x = FS.missingFor(m); return x.home.length || x.away.length; }).length;
    return srcRow(name, hit.length ? "ok" : "none", MP.data.games.length + " upcoming games · " + hit.length + " of " + st.length + " games with stats matched · " + listed + " with players listed · updated " + (MP.at ? tz.format(MP.at) + " Tehran" : "—"), null);
  };
  FS.fotmobRow = function (vis, srcRow) {
    var name = "FotMob missing players (gap-filler)";
    var retry = FM.state === "err" ? function () { FS.loadFotmob(); K.soon(); } : null;
    if (FM.state === "loading" || FM.state === "idle") return srcRow(name, "loading", "Fetching fotmob.json…", null);
    if (FM.state !== "ok") return srcRow(name, FM.state === "err" ? "err" : "none", FM.err, retry);
    var st = vis.filter(FS.is), used = st.filter(function (m) { var x = FS.missingFor(m); return x && x.src === "FotMob"; });
    var listed = used.filter(function (m) { var x = FS.missingFor(m); return x.home.length || x.away.length; }).length;
    return srcRow(name, used.length ? "ok" : "none", "Only where Flashscore lists nobody · " + FM.data.games.length + " games in file · " + used.length + " of " + st.length + " games with stats use it · " + listed + " with players listed · updated " + (FM.at ? tz.format(FM.at) + " Tehran" : "—"), null);
  };

  /* ---------- Sharp / consensus price: odds.json (odds_fetch.py, The Odds API: Pinnacle de-vigged, else median of books).
     Optional: without it every leg uses the Polymarket price alone. ---------- */
  var OD = { state: "idle", err: "", data: null, at: null, byLeague: {} };
  FS.odds = OD;
  FS.loadOdds = function () {
    if (OD.state === "loading" || OD.state === "ok") return OD._p;
    OD.state = "loading"; OD.err = "";
    OD._p = K.getJSON(url("odds.json"), false).then(function (j) {
      if (!j || !Array.isArray(j.games)) throw new Error("odds.json: unexpected shape");
      OD.data = j; OD.at = K.parseDate(j.updatedAt); OD.byLeague = {};
      j.games.forEach(function (g) {
        if (!g || !g.code || !g.home || !g.away || !(g.h > 0) || !(g.a > 0) || !(g.d > 0)) return;
        (OD.byLeague[g.code] = OD.byLeague[g.code] || []).push(g);
      });
      OD.state = "ok"; K.soon();
    }).catch(function (e) {
      OD.state = e && e.status === 404 ? "missing" : "err";
      OD.err = "odds.json: " + (e && e.status === 404 ? "not published (HTTP 404) · Polymarket prices only" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
      K.soon();
    });
    return OD._p;
  };
  /* The odds.json game for a Polymarket match: same league, kickoff within 3 h, both names similar. Cached per match. */
  FS.oddsFor = function (m) {
    if (OD.state !== "ok" || !m || !m.league) return null;
    if (m._od !== undefined && m._odAt === OD.at) return m._od;
    var best = null, bs = 0, t = m.time ? m.time.getTime() : 0;
    (OD.byLeague[m.league.code] || []).forEach(function (g) {
      if (Math.abs(g.ts * 1000 - t) > 3 * 3600e3) return;
      var s1 = sim(m.home, g.home), s2 = sim(m.away, g.away);
      if (s1 < 0.5 || s2 < 0.5) return;
      if (s1 + s2 > bs) { bs = s1 + s2; best = g; }
    });
    m._od = best; m._odAt = OD.at;
    return best;
  };
  FS.oddsRow = function (vis, srcRow) {
    var name = "Sharp price (The Odds API)";
    if (OD.state === "loading" || OD.state === "idle") return srcRow(name, "loading", "Fetching odds.json…", null);
    if (OD.state !== "ok") return srcRow(name, "none", OD.err, null);
    var hit = vis.filter(function (m) { return FS.oddsFor(m); }).length;
    return srcRow(name, hit ? "ok" : "none", OD.data.games.length + " games in file · " + hit + " of " + vis.length + " games in this window matched · tab confidence uses 75% this price + 25% Polymarket where matched · updated " + (OD.at ? tz.format(OD.at) + " Tehran" : "—"), null);
  };
  FS.histRow = function (vis, srcRow) {
    var name = "Flashscore history (model)";
    if (FS.state === "loading" || FS.state === "idle") return srcRow(name, "loading", "Fetching hist.json…", null);
    if (!FS.hist) return srcRow(name, "warn", (FS.histErr || "hist.json missing") + " · v31 fallback (results.json only)", null);
    var n = 0, x = 0; Object.keys(FS.hist.leagues).forEach(function (c) { var L = FS.hist.leagues[c]; n += L.m.length; L.m.forEach(function (r) { if (r.length > 9) x++; }); });
    return srcRow(name, "ok", n + " results (current + previous season) · " + x + " with FotMob xG · updated " + (FS.histAt ? tz.format(FS.histAt) + " Tehran" : "—"), null);
  };

  FS.load();
  FS.loadOdds();
  FS.loadMissing();
  FS.loadFotmob();
})();
