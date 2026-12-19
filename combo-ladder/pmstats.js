/* Combo Ladder: fallback team stats from Polymarket's resolved games, for leagues ESPN doesn't cover or when ESPN fails. */
(function () {
  var CL = window.CL || {};
  var K = CL._mk;
  if (!K) return;
  var sim = K.sim, arr = K.parseArr;
  var cache = new Map(), q = [], active = 0, MAX = 4, err = "";

  function queued(fn) { return new Promise(function (res, rej) { q.push([fn, res, rej]); pump(); }); }
  function pump() {
    while (active < MAX && q.length) {
      var j = q.shift(); active++;
      j[0]().then(j[1], j[2]).finally(function () { active--; pump(); });
    }
  }
  function won(mk, i) { return String(arr(mk.outcomePrices)[i]) === "1"; }
  function sideOf(txt, g) { return sim(txt, g.home) >= sim(txt, g.away) ? "home" : "away"; }

  /* Up to 8 pages of a series' resolved events, fetched in order; stops at a short page or events older than 150 days. */
  var PAGE = 50, PAGES = 8, MAX_AGE = 150 * 864e5;
  function fetchAll(slug) {
    var all = [];
    function page(i) {
      var url = K.GAMMA + "?series_slug=" + encodeURIComponent(slug) + "&closed=true&limit=" + PAGE + "&offset=" + (i * PAGE) + "&order=endDate&ascending=false";
      return queued(function () { return K.getJSON(url, true); }).then(function (evs) {
        if (!Array.isArray(evs)) throw new Error("unexpected response");
        all = all.concat(evs);
        if (evs.length < PAGE || i + 1 >= PAGES) return all;
        var oldest = evs.reduce(function (mn, ev) {
          var d = K.parseDate(ev.endDate || ev.startTime);
          return d && d.getTime() < mn ? d.getTime() : mn;
        }, Infinity);
        if (oldest !== Infinity && Date.now() - oldest > MAX_AGE) return all;
        return page(i + 1);
      });
    }
    return page(0);
  }

  /* A series' resolved games across all fetched pages, parsed into results. Cached per seriesSlug. */
  function series(slug) {
    if (cache.has(slug)) return cache.get(slug);
    var p = fetchAll(slug).then(function (evs) {
      var games = {}, more = [];
      evs.forEach(function (ev) {
        var s = String(ev.slug || "");
        if (/-more-markets$/.test(s)) { more.push(ev); return; }
        var ml = (ev.markets || []).filter(function (mk) { return !mk.sportsMarketType || mk.sportsMarketType === "moneyline"; });
        if (ml.length !== 3) return;
        var g = { slug: s, date: K.parseDate(ev.startTime || ev.endDate) || new Date(0), home: "", away: "", abbr: { home: "", away: "" }, res: null, o15: null, o25: null, fh: null, w2: {} };
        (Array.isArray(ev.teams) ? ev.teams : []).forEach(function (t) {
          var o = String(t.ordering || "").toLowerCase();
          if ((o === "home" || o === "away") && t.name) {
            g[o] = t.name;
            g.abbr[o] = String(t.abbreviation || t.abbr || "").trim().toLowerCase();
          }
        });
        if (!g.home || !g.away) {
          var pr = String(ev.title || "").split(/\s+vs\.?\s+/i);
          if (pr.length !== 2) return;
          g.home = pr[0].trim(); g.away = pr[1].trim();
        }
        ml.forEach(function (mk) {
          if (!won(mk, 0)) return;
          var txt = (mk.groupItemTitle || "") + " " + (mk.question || "");
          g.res = /draw/i.test(txt) ? "draw" : sideOf(mk.groupItemTitle || mk.question, g);
        });
        if (g.res) games[s] = g;
      });
      more.forEach(function (ev) {
        var g = games[String(ev.slug).replace(/-more-markets$/, "")];
        if (!g) return;
        (ev.markets || []).forEach(function (mk) {
          var t = mk.sportsMarketType || "", line = Number(mk.line), outs = arr(mk.outcomes);
          if (t === "totals" || t === "first_half_totals") {
            var oi = outs.findIndex(function (o) { return /^over$/i.test(o); }), ui = outs.findIndex(function (o) { return /^under$/i.test(o); });
            if (oi < 0 || ui < 0) return;
            var v = won(mk, oi) ? true : won(mk, ui) ? false : null;
            if (v == null) return;
            if (t === "totals" && line === 1.5) g.o15 = v;
            if (t === "totals" && line === 2.5) g.o25 = v;
            if (t === "first_half_totals" && line === 0.5) g.fh = v;
          } else if (t === "spreads" && line === -1.5 && outs.length === 2) {
            var side = sideOf(outs[0], g);
            if (won(mk, 0)) g.w2[side] = true;
            else if (won(mk, 1) && g.w2[side] == null) g.w2[side] = false;
          }
        });
      });
      return Object.keys(games).map(function (k) { return games[k]; });
    });
    cache.set(slug, p);
    p.catch(function (e) { err = CL.errText(e); cache.delete(slug); });
    return p;
  }

  function pois(l, k) { var p = Math.exp(-l); for (var i = 1; i <= k; i++) p *= l / i; return p; }
  function atLeast(l, k) { var s = 0; for (var i = 0; i < k; i++) s += pois(l, i); return 1 - s; }
  /* Average total goals whose Poisson chance of k+ goals matches the observed rate. */
  function lambdaFor(rate, k) {
    rate = Math.min(0.95, Math.max(0.05, rate));
    var lo = 0.1, hi = 8;
    for (var i = 0; i < 40; i++) { var mid = (lo + hi) / 2; if (atLeast(mid, k) < rate) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  function freq(rs, f) { var k = rs.filter(function (r) { return r[f] != null; }); return k.length ? k.filter(function (r) { return r[f]; }).length / k.length : null; }

  /* One team's view of a game: result, margins (2 = won by 2+), goal lines. */
  function view(g, side) {
    var op = side === "home" ? "away" : "home";
    var r = g.res === "draw" ? "D" : g.res === side ? "W" : "L";
    var mg = r === "D" ? 0 : r === "W" ? (g.w2[side] ? 2 : 1) : (g.w2[op] ? -2 : -1);
    return { date: g.date, home: side === "home", r: r, margin: mg, o15: g.o15, o25: g.o25, fh: g.fh,
      w2: r === "W" ? (g.w2[side] == null ? null : g.w2[side]) : false, l2: r === "L" ? (g.w2[op] == null ? null : g.w2[op]) : false };
  }
  function agg(rs) {
    var n = rs.length;
    if (!n) return null;
    var c = function (x) { return rs.filter(function (r) { return r.r === x; }).length / n; };
    var o15 = freq(rs, "o15"), o25 = freq(rs, "o25");
    var T = o25 != null ? lambdaFor(o25, 3) : o15 != null ? lambdaFor(o15, 2) : 2.6;
    var margins = rs.map(function (r) { return r.margin; });
    var gd = margins.reduce(function (s, x) { return s + x; }, 0) / n;
    return {
      n: n, gf: Math.max(0.2, (T + gd) / 2), ga: Math.max(0.2, (T - gd) / 2),
      w: c("W"), d: c("D"), l: c("L"),
      o15: o15 != null ? o15 : atLeast(T, 2), o25: o25 != null ? o25 : atLeast(T, 3), btts: null,
      w2: freq(rs, "w2"), l2: freq(rs, "l2"), margins: margins,
    };
  }
  function teamStats(games, name, home, abbr) {
    abbr = String(abbr || "").trim().toLowerCase();
    var rs = games.map(function (g) {
      var ah = !!abbr && g.abbr.home === abbr, aa = !!abbr && g.abbr.away === abbr;
      if (ah !== aa) return view(g, ah ? "home" : "away");
      var sh = sim(name, g.home), sa = sim(name, g.away);
      if (Math.max(sh, sa) < 0.6) return null;
      return view(g, sh >= sa ? "home" : "away");
    }).filter(Boolean).sort(function (a, b) { return b.date - a.date; });
    var last = rs.slice(0, 10).reverse();
    var venue = rs.filter(function (r) { return r.home === home; }).slice(0, 10);
    var fk = last.filter(function (r) { return r.fh != null; });
    return {
      all: agg(last), venue: agg(venue), last: last,
      form: last.slice(-5).map(function (r) { return r.r; }).join(""),
      fh: fk.length ? { n: fk.length, k: fk.filter(function (r) { return r.fh; }).length } : null,
    };
  }

  /* Used only while the match has no stats; ESPN's stats always win. */
  CL.pmStats = function (m) {
    /* Runs only from an unset state; "none", "err", "loading" and "ok" are final until the Retry button clears them. */
    if (m.stats || m.pmState != null) return;
    var start = m.pmState;
    if (!m.seriesSlug) { m.pmState = "none"; return; }
    m.pmState = "loading"; if (m.pmState !== start) K.soon();
    /* Matches get rebuilt on refresh; write onto the current object with this slug, and the captured one too. */
    function cur() { var c = K.matchBySlug ? K.matchBySlug(m.slug) : null; return c || m; }
    function setPm(st) { var c = cur(); c.pmState = st; if (c !== m) m.pmState = st; }
    series(m.seriesSlug).then(function (games) {
      var t = cur();
      if (t.stats || t.statsState === "loading" || t.statsState === "ok") { setPm("none"); return; }
      var tm = t.teams || {};
      var hs = teamStats(games, t.home, true, tm.home && tm.home.abbr), as = teamStats(games, t.away, false, tm.away && tm.away.abbr);
      if (!hs.all || !as.all || hs.all.n < 3 || as.all.n < 3) { setPm("none"); return; }
      if (!hs.fh || !as.fh) { hs.fh = null; as.fh = null; }
      t.stats = { home: hs, away: as, lg: "pm", src: "pm" };
      t.stats.p = K.model(t);
      if (t !== m) m.stats = t.stats;
      setPm("ok");
    }).catch(function () { setPm("err"); }).then(function () { if (cur().pmState !== start) K.soon(); });
  };

  CL.pmSourceRow = function (vis, srcRow) {
    var n = vis.filter(function (m) { return m.stats && m.stats.src === "pm"; }).length;
    var loading = vis.filter(function (m) { return m.pmState === "loading"; }).length;
    var failed = vis.filter(function (m) { return m.pmState === "err"; }).length;
    var noData = vis.filter(function (m) { return m.pmState === "none" && !m.stats; }).length;
    var state = loading ? "loading" : failed ? (n ? "warn" : "err") : n ? "ok" : "none";
    var text = "Stats for " + n + (n === 1 ? " game" : " games") + " · " + loading + " loading · " + noData + " no data (too few games)" + (failed ? " · " + failed + " failed: " + (err || "error") : "");
    return srcRow("Polymarket results", state, text, failed ? function () {
      vis.forEach(function (m) { if (m.pmState === "err") { m.pmState = null; CL.pmStats(m); } });
    } : null);
  };
})();
