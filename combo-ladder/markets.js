/* Combo Ladder: live Polymarket prices, ESPN team stats, market tabs and suggestions. */
(function () {
  var CL = (window.CL = window.CL || {});
  var el = CL.el, pct = CL.pct;
  var GAMMA = "https://gamma-api.polymarket.com/events";
  var ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/";

  /* name, combo page code, extra event-slug prefixes, ESPN league code */
  var LEAGUES = [
    ["Premier League", "epl", [], "eng.1"], ["LaLiga", "laliga", ["lal"], "esp.1"], ["Bundesliga", "bundesliga", ["bun", "bl1"], "ger.1"],
    ["Serie A", "sea", [], "ita.1"], ["Swiss Super League", "sui", ["ssl"], "sui.1"], ["Primeira Liga", "por", [], "por.1"],
    ["2. Bundesliga", "bl2", ["bun2"], "ger.2"], ["Eredivisie", "ere", [], "ned.1"], ["LaLiga2", "es2", ["lal2"], "esp.2"],
    ["Belgium Pro League", "bel1", ["bel"], "bel.1"], ["Saudi Pro League", "spl", ["sau"], "ksa.1"], ["Coupe de France", "cde", ["cdf"], "fra.coupe_de_france"],
    ["National League", "enl", [], "eng.5"], ["Primera Nacional", "argpn", [], "arg.2"], ["Süper Lig", "tur", [], "tur.1"],
    ["CAF Champions League", "cafcl", [], "caf.champions"], ["National League South", "nls", [], null], ["Serie B", "itsb", ["serb"], "ita.2"],
    ["Scottish Premiership", "scop", ["spfl"], "sco.1"], ["Challenger Pro League", "bel2", [], null], ["League One", "el1", [], "eng.3"],
    ["UAE Pro League", "uae1", ["uae"], null], ["Turkey 1. Lig", "tur2", [], "tur.2"], ["Israeli Premier League", "isr", [], "isr.1"],
    ["Indian Super League", "isp", ["isl"], "ind.1"], ["Greece Super League", "gre1", ["gre"], "gre.1"], ["Azerbaijan Premier League", "aze1", ["aze"], null],
    ["Women's Super League", "wsl", [], "eng.w.1"], ["SuperLiga", "rou1", ["rou"], "rou.1"], ["Serie C", "serc", [], "ita.3"],
    ["Indonesia Liga 1", "idn1", ["idn"], "idn.1"], ["NB I", "hun", [], null], ["A-League Men", "aus", [], "aus.1"],
    ["League Two", "el2", [], "eng.4"], ["Liga Nacional de Guatemala", "gtm", [], "gua.1"], ["Primera Federación", "es3", [], null],
    ["3. Liga", "bl3", [], null], ["Women's Super League 2", "wsl2", [], null], ["Prva Liga", "hr1", ["cro"], null],
    ["Egyptian Premier League", "egy1", ["egy"], null], ["Thai League 1", "tha1", ["tha"], "tha.1"], ["Liga Portugal 2", "pt2", ["por2"], null],
    ["Botola Pro", "mar1", ["mar"], null], ["Greek Cup", "grc", [], null], ["Supercoppa Italiana", "isc", [], "ita.super_cup"],
    ["Indonesia Liga 2", "idn2", [], null],
  ].map(function (a) { return { name: a[0], code: a[1], prefixes: [a[1]].concat(a[2]), espn: a[3], norm: norm(a[0]).replace(/ /g, "") }; });
  var byPrefix = {};
  LEAGUES.forEach(function (l) { l.prefixes.forEach(function (p) { byPrefix[p] = l; }); });
  var byNameLen = LEAGUES.slice().sort(function (a, b) { return b.norm.length - a.norm.length; });

  var TABS = [
    { id: "fh05", label: "1H Over 0.5", types: ["fh05"] },
    { id: "goals", label: "Over 1.5", types: ["o15"] },
    { id: "dc", label: "Double Chance", types: ["dc"] },
    { id: "ml", label: "Match Winner", types: ["ml"] },
    { id: "spread", label: "Spread", types: ["spread"] },
  ];

  var S = {
    matches: [], loading: false, error: "", stamp: null, win: 48,
    leagues: new Set(LEAGUES.map(function (l) { return l.code; })),
    tab: "goals", suggestTypes: new Set(["fh05", "o15", "dc", "ml", "spread"]), maxLegs: 3, maxLegsSet: false, mixed: true, mixedSet: false,
    shown: 15,
  };
  CL.state = S;
  var cache = { json: new Map(), sched: new Map(), board: new Map(), fh: new Map(), summary: new Map() };

  /* Accents and Turkish letters fold to ASCII (ç ğ ı İ ş ö ü); dotted short forms such as "S.K." or "F.C." become "sk", "fc". */
  function norm(s) {
    return String(s || "").replace(/ı/g, "i").replace(/İ/g, "I").replace(/ß/g, "ss").replace(/[øØ]/g, "o").replace(/[æÆ]/g, "ae").replace(/[đĐ]/g, "d").replace(/[łŁ]/g, "l")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/(^|[^a-z0-9])([a-z])\.\s?([a-z])\.?(?=[^a-z0-9]|$)/g, "$1$2$3")
      .replace(/[^a-z0-9]+/g, " ").trim();
  }
  var STOP = { fc: 1, cf: 1, afc: 1, sc: 1, ac: 1, as: 1, club: 1, de: 1, the: 1, cd: 1, ud: 1, sd: 1, rc: 1, real: 0, fk: 1, sk: 1, if: 1, bk: 1, calcio: 1, vs: 1, and: 1 };
  function toks(s) { return norm(s).split(" ").filter(function (t) { return t && !STOP[t] && !/^\d+$/.test(t); }); }
  /* ISO dates, "2026-12-21 14:45:00+00", or "Mon 2026-12-21 6:15 PM (UTC+03:30)". */
  function parseDate(v) {
    if (!v) return null;
    var s = String(v);
    var m = s.match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s*\(UTC([+-]\d{1,2}):?(\d{2})?\)/i);
    if (m) {
      var h = Number(m[2]) % 12 + (/pm/i.test(m[4]) ? 12 : 0);
      var off = m[5].replace(/^([+-])(\d)$/, "$10$2") + ":" + (m[6] || "00");
      var d1 = new Date(m[1] + "T" + String(h).padStart(2, "0") + ":" + m[3] + ":00" + off);
      if (!isNaN(d1)) return d1;
    }
    var t = s.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2").replace(/([+-]\d{2})$/, "$1:00");
    var d2 = new Date(t);
    if (!isNaN(d2)) return d2;
    var d3 = new Date(s);
    return isNaN(d3) ? null : d3;
  }
  function sim(a, b) {
    var A = toks(a), B = toks(b);
    if (!A.length || !B.length) return 0;
    var na = A.join(""), nb = B.join("");
    if (na === nb) return 1;
    var hit = 0;
    A.forEach(function (t) { if (B.some(function (u) { return u === t || (t.length >= 4 && u.length >= 4 && (u.indexOf(t) === 0 || t.indexOf(u) === 0)); })) hit++; });
    var j = hit / Math.max(A.length, B.length);
    if (na.length >= 4 && nb.length >= 4 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) j = Math.max(j, 0.8);
    return j;
  }

  /* Each fetch is retried twice (after 1 s, then 3 s) before it counts as failed; a 400 or 404 is final. */
  function finalErr(e) { return e && (e.status === 400 || e.status === 404); }
  /* outer: an optional AbortSignal; once it fires, the fetch stops and is not retried. */
  async function getJSON(url, useCache, outer) {
    if (useCache && cache.json.has(url)) return cache.json.get(url);
    var p = CL.retry(async function () {
      if (outer && outer.aborted) { var ab = new Error("stalled"); ab.name = "AbortError"; throw ab; }
      var ctl = new AbortController();
      var t = setTimeout(function () { ctl.abort(); }, 15000);
      var onOuter = function () { ctl.abort(); };
      if (outer) outer.addEventListener("abort", onOuter);
      try {
        var r = await fetch(url, { signal: ctl.signal });
        if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; e.statusText = r.statusText; throw e; }
        return await r.json();
      } finally { clearTimeout(t); if (outer) outer.removeEventListener("abort", onOuter); }
    }, function (e) { return finalErr(e) || !!(outer && outer.aborted); });
    if (useCache) { cache.json.set(url, p); p.catch(function () { cache.json.delete(url); }); }
    return p;
  }
  /* A small queue so the phone never opens too many requests at once. */
  var q = [], active = 0, MAXQ = 5;
  function queued(fn) {
    return new Promise(function (res, rej) { q.push({ fn: fn, res: res, rej: rej }); pump(); });
  }
  function pump() {
    while (active < MAXQ && q.length) {
      var j = q.shift(); active++;
      j.fn().then(j.res, j.rej).finally(function () { active--; pump(); });
    }
  }
  var rafPending = false;
  function soon() {
    if (rafPending) return; rafPending = true;
    setTimeout(function () { rafPending = false; renderList(); }, 250);
  }

  function parseArr(v) { if (Array.isArray(v)) return v; try { return JSON.parse(v || "[]"); } catch (e) { return []; } }
  function priceOK(p) { return p > 0.01 && p < 0.99; }
  function leagueOf(ev) {
    var pre = String(ev.slug || "").split("-")[0];
    if (byPrefix[pre]) return byPrefix[pre];
    var s = norm((ev.seriesSlug || "") + " " + (ev.series && ev.series[0] && ev.series[0].title || "")).replace(/ /g, "");
    if (!s) return null;
    for (var i = 0; i < byNameLen.length; i++) if (s.indexOf(byNameLen[i].norm) >= 0) return byNameLen[i];
    return null;
  }
  var BASE_RE = /-\d{4}-\d{2}-\d{2}$/;

  /* ---------- Polymarket ---------- */
  /* Gamma rejects limit above 50 without gzip, so page with offset. onPage(n) reports progress for the stall watchdog. */
  async function fetchEvents(signal, onPage) {
    /* The endDate filter only bounds the query (with 24 h of slack); kickoff comes from startTime. */
    var now = Date.now(), min = new Date(now - 3 * 3600e3), max = new Date(now + 72 * 3600e3);
    var all = [];
    try {
      for (var off = 0; off < 1500; off += 50) {
        var url = GAMMA + "?tag_slug=soccer&closed=false&limit=50&offset=" + off + "&end_date_min=" + encodeURIComponent(min.toISOString()) + "&end_date_max=" + encodeURIComponent(max.toISOString());
        var page = await getJSON(url, false, signal);
        if (!Array.isArray(page)) { var be = new Error("unexpected response (not a list of events)"); throw be; }
        all = all.concat(page);
        onPage(all.length);
        if (page.length < 50) break;
      }
    } catch (e) { e.got = all.length; throw e; }
    return all;
  }
  /* A load that makes no progress for 20 s is aborted and started again, up to 3 tries. A newer load supersedes an older one. */
  var PM_STALL = 20000, PM_TRIES = 3, pmGen = 0;
  function loadEvents() {
    var gen = ++pmGen;
    S.loading = true; S.error = ""; S.pmErr = ""; S.pmNote = ""; renderStamp(); renderList();
    return new Promise(function (done) {
      (function attempt(n) {
        if (gen !== pmGen) return done();
        var ctl = new AbortController(), stalled = false, dog = null;
        function arm() { clearTimeout(dog); dog = setTimeout(function () { stalled = true; ctl.abort(); }, PM_STALL); }
        arm();
        fetchEvents(ctl.signal, function () { if (gen === pmGen) arm(); }).then(function (all) {
          clearTimeout(dog);
          if (gen !== pmGen) return done();
          S.pmNote = "";
          applyEvents(all); done();
        }, function (e) {
          clearTimeout(dog);
          if (gen !== pmGen) return done();
          if (stalled && n < PM_TRIES) {
            S.pmNote = "no response for 20 s, retrying (try " + (n + 1) + " of " + PM_TRIES + ")";
            renderStamp(); renderSources();
            return attempt(n + 1);
          }
          S.loading = false; S.pmNote = "";
          S.pmErr = (stalled ? "no response for 20 s, " + PM_TRIES + " tries" : CL.errText(e)) + (e && e.got ? " after " + e.got + " events" : "");
          S.error = "Couldn't fetch matches from Polymarket (" + S.pmErr + "). Press \u201cRetry\u201d under Data sources or \u201cRefresh prices\u201d.";
          renderStamp(); renderList(); done();
        });
      })(1);
    });
  }
  function applyEvents(all) {
    var more = {}, old = {};
    S.matches.forEach(function (m) { old[m.slug] = m; });
    all.forEach(function (ev) { if (/-more-markets$/.test(ev.slug || "")) more[ev.slug.replace(/-more-markets$/, "")] = ev; });
    var list = [];
    all.forEach(function (ev) {
      var slug = ev.slug || "";
      if (!BASE_RE.test(slug)) return;
      var lg = leagueOf(ev);
      if (!lg) return;
      var parts = String(ev.title || "").split(/\s+vs\.?\s+/i);
      if (parts.length !== 2) return;
      /* Kickoff: event.startTime, else a market's gameStartTime; never endDate. */
      var gst = (ev.markets || []).map(function (mk) { return parseDate(mk.gameStartTime); }).filter(Boolean)[0];
      var kick = parseDate(ev.startTime) || gst;
      if (!kick) return;
      var m = {
        slug: slug, seriesSlug: ev.seriesSlug || (ev.series && ev.series[0] && ev.series[0].slug) || "", league: lg, home: parts[0].trim(), away: parts[1].trim(), title: ev.title,
        time: kick, end: new Date(kick.getTime() + 2.5 * 3600e3),
        volume: Number(ev.volume) || 0, ml: parseMoneyline(ev, parts[0], parts[1]), more: null, moreState: "idle",
        espn: old[slug] ? old[slug].espn : undefined, stats: old[slug] ? old[slug].stats : null,
        statsState: old[slug] ? old[slug].statsState : null, fhState: old[slug] ? old[slug].fhState : null,
        /* A "loading" pmState carries over; CL.pmStats writes its result onto the current match by slug. */
        pmState: old[slug] ? old[slug].pmState : null,
        detail: old[slug] ? old[slug].detail : null, table: old[slug] ? old[slug].table : null,
        teams: teamsOf(ev, parts[0].trim(), parts[1].trim()), icon: CL.safeUrl(ev.icon),
      };
      if (m.espn) espnLogos(m);
      CL.registerTeam(m.home, m.teams.home);
      CL.registerTeam(m.away, m.teams.away);
      if (m.statsState === "loading") { m.statsState = null; m.espn = undefined; }
      if (more[slug]) { m.more = parseMore(more[slug], m); m.moreState = "ok"; }
      list.push(m);
    });
    list.sort(function (a, b) { return a.time - b.time; });
    CL.saveTeams();
    S.matches = list; S.stamp = new Date(); S.loading = false;
    refreshSlipPrices();
    renderStamp(); renderList();
    list.forEach(function (m) { if (!m.more) fetchMore(m); });
    loadStatsAll();
  }

  /* The event's teams array: Polymarket's ordering ("home"/"away") decides the side; names only when ordering is missing. */
  function teamsOf(ev, home, away) {
    var out = { home: null, away: null }, rest = [];
    (Array.isArray(ev.teams) ? ev.teams : []).forEach(function (t) {
      var o = CL.normTeam(t);
      if (!o) return;
      var ord = String(t.ordering || "").toLowerCase(), side = null;
      if (ord === "home" || ord === "away") side = ord;
      else {
        var sh = Math.max(sim(t.name, home), sim(t.alias, home)), sa = Math.max(sim(t.name, away), sim(t.alias, away));
        side = sh > sa ? "home" : sa > sh ? "away" : null;
      }
      if (side && !out[side]) out[side] = o; else rest.push(o);
    });
    rest.forEach(function (o) { if (!out.home) out.home = o; else if (!out.away) out.away = o; });
    return out;
  }
  /* ESPN's crest for a side whose Polymarket logo is missing, once the match is found on ESPN. */
  function espnLogos(m) {
    var e = m.espn;
    if (!e) return;
    ["home", "away"].forEach(function (side) {
      var name = m[side];
      var pick = Math.max(sim(name, e.home.name), sim(name, e.home.short)) >= Math.max(sim(name, e.away.name), sim(name, e.away.short)) ? e.home : e.away;
      var url = CL.safeUrl(pick.logo);
      if (!url) return;
      if (!m.teams[side]) m.teams[side] = { name: name, abbr: pick.abbr || "", logo: "", color: null };
      m.teams[side].espnLogo = url;
    });
  }

  function parseMoneyline(ev, home, away) {
    var out = { home: null, draw: null, away: null };
    (ev.markets || []).forEach(function (mk) {
      if (mk.closed || (mk.sportsMarketType && mk.sportsMarketType !== "moneyline")) return;
      var outs = parseArr(mk.outcomes), pr = parseArr(mk.outcomePrices).map(Number);
      var yi = outs.findIndex(function (o) { return /^yes$/i.test(o); }), ni = outs.findIndex(function (o) { return /^no$/i.test(o); });
      if (yi < 0 || ni < 0) return;
      var txt = (mk.groupItemTitle || "") + " " + (mk.question || "");
      var side = /draw|tie/i.test(txt) ? "draw" : sim(mk.groupItemTitle || mk.question, home) >= sim(mk.groupItemTitle || mk.question, away) ? "home" : "away";
      if (!out[side]) out[side] = { yes: pr[yi], no: pr[ni] };
    });
    return out;
  }
  function parseMore(ev, m) {
    var r = { o15: null, o25: null, fh05: null, spreads: [] };
    (ev.markets || []).forEach(function (mk) {
      if (mk.closed) return;
      var t = mk.sportsMarketType || "", outs = parseArr(mk.outcomes), pr = parseArr(mk.outcomePrices).map(Number);
      var line = mk.line != null ? Number(mk.line) : NaN;
      if (isNaN(line)) { var mm = String(mk.question || "").match(/([+-]?\d+(?:\.\d+)?)/g); if (mm) line = Number(mm[mm.length - 1]); }
      if (t === "totals" || t === "first_half_totals") {
        var oi = outs.findIndex(function (o) { return /^over$/i.test(o); });
        if (oi < 0 && /o\/u|over/i.test(mk.question || "")) oi = outs.findIndex(function (o) { return /^yes$/i.test(o); });
        if (oi < 0 || !priceOK(pr[oi])) return;
        if (t === "first_half_totals" && line === 0.5) r.fh05 = pr[oi];
        if (t === "totals" && line === 1.5) r.o15 = pr[oi];
        if (t === "totals" && line === 2.5) r.o25 = pr[oi];
      } else if (t === "spreads") {
        /* Lines past ±1.5 trade thinly and carry stale prices. */
        if (isNaN(line) || Math.abs(line) > 1.5 || outs.length !== 2) return;
        var q = mk.question || mk.groupItemTitle || "";
        var teamInQ = (q.match(/^(?:spread:\s*)?(.+?)\s*\(/i) || [])[1] || q;
        var qSide = sim(teamInQ, m.home) >= sim(teamInQ, m.away) ? "home" : "away";
        var yesNo = /^yes$/i.test(outs[0]) || /^no$/i.test(outs[0]);
        [0, 1].forEach(function (i) {
          if (!priceOK(pr[i])) return;
          var side;
          if (yesNo) side = /^yes$/i.test(outs[i]) ? qSide : qSide === "home" ? "away" : "home";
          else side = sim(outs[i], m.home) >= sim(outs[i], m.away) ? "home" : "away";
          r.spreads.push({ side: side, line: side === qSide ? line : -line, price: pr[i] });
        });
      }
    });
    return r;
  }
  function fetchMore(m) {
    if (m.moreState === "loading" || m.moreState === "ok") return;
    m.moreState = "loading";
    queued(function () { return getJSON(GAMMA + "?slug=" + encodeURIComponent(m.slug + "-more-markets"), true); })
      .then(function (arr) {
        m.more = Array.isArray(arr) && arr[0] ? parseMore(arr[0], m) : { o15: null, o25: null, fh05: null, spreads: [] };
        m.moreState = "ok"; soon();
      })
      .catch(function (e) { m.moreState = "err"; S.moreErr = CL.errText(e); soon(); });
  }

  /* ---------- Legs per match ---------- */
  function fmtLine(l) { return (l > 0 ? "+" : "") + l; }
  function legsOf(m, type) {
    var out = [], ml = m.ml, mo = m.more, code = m.league.code;
    function leg(key, pick, price, sp, side, api) {
      if (!priceOK(price)) return;
      out.push({ key: m.slug + ":" + key, slug: m.slug, code: code, match: m.title, teams: m.teams, league: m.league.name, type: type, pick: pick, price: price, statP: sp == null ? null : sp, side: side || null, api: api || null });
    }
    var P = m.stats && m.stats.p;
    if (type === "ml") {
      if (ml.home) leg("ml-h", m.home + " to win", ml.home.yes, P && P.home, "home", ["home"]);
      if (ml.away) leg("ml-a", m.away + " to win", ml.away.yes, P && P.away, "away", ["away"]);
    } else if (type === "dc") {
      if (ml.away) leg("dc-1x", "1X: " + m.home + " or draw", ml.away.no, P && 1 - P.away, "home", ["home", "draw"]);
      if (ml.home) leg("dc-x2", "X2: " + m.away + " or draw", ml.home.no, P && 1 - P.home, "away", ["away", "draw"]);
      if (ml.draw) leg("dc-12", "12: " + m.home + " or " + m.away, ml.draw.no, P && 1 - P.draw, null, ["home", "away"]);
    } else if (mo) {
      if (type === "fh05" && mo.fh05 != null) leg("fh05", "1H Over 0.5", mo.fh05, P && P.fh05, "goals");
      if (type === "o15" && mo.o15 != null) leg("o15", "Over 1.5 goals", mo.o15, P && P.o15, "goals");
      if (type === "spread") mo.spreads.forEach(function (s) {
        leg("sp-" + s.side + "-" + s.line, (s.side === "home" ? m.home : m.away) + " " + fmtLine(s.line), s.price, P && P.spread(s.side, s.line), s.side);
      });
    }
    out.forEach(function (l) { adjustLeg(m, l); });
    return out;
  }

  /* ---------- Match intel (API-Football, from the backend) ---------- */
  function intelData() { var d = CL.data; return d && d.intel && Array.isArray(d.intel.fixtures) ? d.intel : null; }
  function pnum(s) { var n = parseFloat(s); return isNaN(n) ? null : n / 100; }
  var CMP = [["form", "Form"], ["att", "Attack"], ["def", "Defense"], ["poisson", "Poisson"], ["h2h", "H2H"], ["goals", "Goals"], ["total", "Total"]];
  var SUSP_RE = /suspend|red card|yellow card/i;
  function buildIntel(f, flip) {
    var hName = flip ? f.away : f.home, aName = flip ? f.home : f.away;
    var inj = { home: [], away: [] };
    (f.injuries || []).forEach(function (i) {
      var s = sim(i.team, hName) >= sim(i.team, aName) ? "home" : "away";
      inj[s].push({ player: i.player, out: i.type === "Missing Fixture", reason: i.reason || "", susp: SUSP_RE.test(i.reason || "") });
    });
    var pr = f.prediction || null, pc = null;
    if (pr && pr.percent) {
      pc = { home: pnum(pr.percent.home), draw: pnum(pr.percent.draw), away: pnum(pr.percent.away) };
      if (pc.home == null || pc.draw == null || pc.away == null) pc = null;
      else {
        var sum = pc.home + pc.draw + pc.away || 1;
        pc = { home: pc.home / sum, draw: pc.draw / sum, away: pc.away / sum };
        if (flip) pc = { home: pc.away, draw: pc.draw, away: pc.home };
      }
    }
    var cmp = [];
    if (f.comparison) CMP.forEach(function (k) {
      var v = f.comparison[k[0]];
      if (!v) return;
      var h = pnum(v.home), a = pnum(v.away);
      if (h == null || a == null) return;
      cmp.push({ label: k[1], home: flip ? a : h, away: flip ? h : a });
    });
    return { f: f, hName: hName, aName: aName, inj: inj, pred: pr, pc: pc, cmp: cmp };
  }
  /* Women's and youth sides stay apart from senior teams: "W" and "U19"/"U23" must agree on both sides. */
  var QUAL = { w: "w", women: "w", womens: "w", woman: "w", ladies: "w", femenino: "w", feminino: "w", feminine: "w", feminin: "w", fem: "w", frauen: "w", wfc: "w", kadin: "w" };
  var WOMEN_RE = /women|wsl|femen|femin|frauen|ladies|kad[iı]n/i;
  function isQual(t) { return !!QUAL[t] || /^u\d{2}$/.test(t); }
  function quals(s, women) {
    var q = {};
    norm(s).split(" ").forEach(function (t) { if (QUAL[t]) q[QUAL[t]] = 1; else if (/^u\d{2}$/.test(t)) q[t] = 1; });
    if (women) q.w = 1;
    return Object.keys(q).sort().join(",");
  }
  function bare(s) { return norm(s).split(" ").filter(function (t) { return t && !isQual(t); }).join(" "); }
  function teamSim(a, b, wa, wb) { return quals(a, wa) !== quals(b, wb) ? 0 : sim(bare(a), bare(b)); }
  /* Kickoff within 3 hours and both teams share a name token; or within 6 hours (API-Football and Polymarket
     times can differ) when both names match on whole tokens. */
  function intelOf(m) {
    var I = intelData();
    if (!I) return null;
    var key = I.updatedAt + ":" + I.fixtures.length;
    if (m._ik === key) return m._ix;
    var best = null, bs = 0, t = m.time.getTime(), mw = WOMEN_RE.test(m.league.name);
    I.fixtures.forEach(function (f) {
      var d = parseDate(f.date);
      if (!d) return;
      var dh = Math.abs(d.getTime() - t) / 3600e3;
      if (dh > 6) return;
      var fw = f.league ? WOMEN_RE.test(f.league) : mw;
      var need = dh <= 3 ? 0 : 0.5;
      var sh = teamSim(m.home, f.home, mw, fw), sa = teamSim(m.away, f.away, mw, fw), flip = false;
      if (!(sh > need && sa > need)) {
        var xh = teamSim(m.home, f.away, mw, fw), xa = teamSim(m.away, f.home, mw, fw);
        if (!(xh > need && xa > need)) return;
        sh = xh; sa = xa; flip = true;
      }
      var sc = sh + sa - dh * 0.05;
      if (sc > bs) { bs = sc; best = { f: f, flip: flip }; }
    });
    m._ik = key;
    m._ix = best ? buildIntel(best.f, best.flip) : null;
    return m._ix;
  }

  /* ---------- Motivation and rest, from ESPN standings and schedules ---------- */
  var CUP_RE = /\bcup\b|coupe|copa|pokal|coppa|champions league|super ?cup|supercoppa|trophy/i;
  function tableOf(j) {
    var out = [];
    try {
      ((j.standings && j.standings.groups) || []).forEach(function (g) {
        var en = (g.standings && g.standings.entries) || [];
        var rows = en.map(function (e, i) {
          var st = e.stats || [];
          var f = function (n) { var s = st.find(function (x) { return x.name === n || x.type === n; }); return s ? Number(s.value != null ? s.value : s.displayValue) : NaN; };
          var rk = f("rank");
          return { id: String(e.id || (e.team && e.team.id) || ""), name: typeof e.team === "string" ? e.team : (e.team && e.team.displayName) || "", rank: isNaN(rk) ? i + 1 : rk, pts: f("points") };
        }).filter(function (r) { return !isNaN(r.pts); });
        rows.sort(function (a, b) { return a.rank - b.rank || b.pts - a.pts; });
        if (rows.length) out.push(rows);
      });
    } catch (e) {}
    return out;
  }
  /* Wikipedia tables (from intel) for leagues without ESPN standings; teams found by sim() ≥ 0.6. */
  var TOP_RE = /promot|champions|qualif|title|play-off/i, DROP_RE = /relegat/i;
  function wikiTables() { var d = CL.data, I = d && d.intel; return I && I.tables && typeof I.tables === "object" ? I.tables : null; }
  /* Table priority: Flashscore > ESPN > Wikipedia. */
  function wikiOf(m) {
    var F = CL.fs && CL.fs.tableFor(m);
    if (F) return F;
    if (m.table && m.table.length) return null;
    var T = wikiTables(), t = T && T[m.league.code];
    if (!t || !Array.isArray(t.rows) || !t.rows.length) return null;
    if (m._wk === t) return m._wx;
    var rows = t.rows.slice().sort(function (a, b) { return a.rank - b.rank || b.pts - a.pts; });
    function find(name) {
      var best = null, bs = 0;
      rows.forEach(function (r) { var s = sim(r.team, name); if (s > bs) { bs = s; best = r; } });
      return bs >= 0.6 ? best : null;
    }
    m._wk = t;
    m._wx = { rows: rows, home: find(m.home), away: find(m.away) };
    return m._wx;
  }
  function tableStamp(W) { return W && W.stamp ? W.stamp : wikiStamp(); }
  function wikiStamp() {
    var I = CL.data && CL.data.intel, d = I && parseDate(I.tablesUpdatedAt);
    return "Table: Wikipedia · updated " + (d ? iFmt.format(d) + " Tehran" : "—");
  }
  function zoneOf(r) { var z = r.zone || ""; return DROP_RE.test(z) ? "drop" : TOP_RE.test(z) ? "top" : ""; }
  /* Second tier and below: the race at the top is for promotion, not a title. */
  var LOWER_TIER = { bl2: 1, es2: 1, itsb: 1, el1: 1, el2: 1, tur2: 1, argpn: 1, pt2: 1, idn2: 1, bel2: 1, bl3: 1, es3: 1, serc: 1, wsl2: 1, enl: 1, nls: 1 };
  function lowerTier(m) { return !!(m && m.league && LOWER_TIER[m.league.code]); }
  function wikiMotivation(W, row, m) {
    var rows = W.rows, n = rows.length, r = rows.indexOf(row) + 1, p = row.pts;
    if (n < 8) return null;
    var note = "#" + r + " · " + p + " pts · " + row.p + " played";
    var c = [{ label: "Mid-table", score: 25 }];
    var g1 = rows[0].pts - p;
    /* Top zone: the last top-zone row in the upper half; gap to it, or cushion over the first row below it. */
    var topIdx = -1;
    rows.forEach(function (x, i) { if (i < n / 2 && zoneOf(x) === "top") topIdx = i; });
    var promo = lowerTier(m) || (!W.approx && topIdx >= 0 && rows.slice(0, topIdx + 1).some(function (x) { return /promot/i.test(x.zone || ""); }));
    var titleLbl = promo ? "Promotion race" : "Title race";
    if (r === 1) c.push({ label: titleLbl, score: p - rows[1].pts <= 6 ? 95 : 80 });
    else if (g1 <= 6) c.push({ label: titleLbl, score: 92 - g1 * 3 });
    if (topIdx >= 0 && topIdx + 1 < n) {
      var lbl = promo ? "Promotion race" : W.approx ? "Title/promotion race" : "Europe race";
      if (r - 1 <= topIdx) { var me = p - rows[topIdx + 1].pts; c.push({ label: lbl, score: me <= 4 ? 80 - me * 2 : 60 }); note += " · " + me + " pts clear of the top zone's edge"; }
      else { var gt = rows[topIdx].pts - p; if (gt <= 4) c.push({ label: lbl, score: 78 - gt * 3 }); note += " · " + gt + " pts off the top zone"; }
    }
    /* Drop zone: the first drop-zone row in the lower half. */
    var dropIdx = -1;
    rows.forEach(function (x, i) { if (dropIdx < 0 && i >= n / 2 && zoneOf(x) === "drop") dropIdx = i; });
    if (dropIdx > 0) {
      if (r - 1 >= dropIdx) { var gs = rows[dropIdx - 1].pts - p; c.push({ label: "Relegation fight", score: 95 - Math.min(25, gs * 2) }); note += " · " + gs + " pts from safety"; }
      else { var cu = p - rows[dropIdx].pts; if (cu <= 4) c.push({ label: "Relegation fight", score: 88 - cu * 4 }); note += " · " + cu + " pts above the drop"; }
    }
    if (r > 1) note += " · " + g1 + " pts off top";
    c.sort(function (a, b) { return b.score - a.score; });
    var best = c[0];
    if (best.label === "Mid-table") best = { label: "Mid-table", score: 25, sub: "nothing to play for" };
    best.note = note;
    best.wiki = true;
    best.score = Math.round(Math.max(0, Math.min(100, best.score)));
    return best;
  }
  function motivationOf(m, side) {
    if (CUP_RE.test(m.league.name)) return { label: "Cup knockout", score: 90, note: "cup competition" };
    var W = wikiOf(m);
    if (W) return W[side] ? wikiMotivation(W, W[side], m) : null;
    if (!m.table || !m.espn) return null;
    var team = m.espn[side], grp = null, row = null;
    m.table.forEach(function (g) {
      if (row) return;
      var r = g.find(function (x) { return x.id === String(team.id); }) || g.find(function (x) { return sim(x.name, team.name) >= 0.8; });
      if (r) { grp = g; row = r; }
    });
    if (!row || grp.length < 8) return null;
    var n = grp.length, r = grp.indexOf(row) + 1, p = row.pts;
    var at = function (k) { return grp[Math.min(n, Math.max(1, k)) - 1].pts; };
    var note = "#" + r + " · " + p + " pts";
    var c = [{ label: "Mid-table", score: 25 }];
    var g1 = at(1) - p;
    var titleLbl = lowerTier(m) ? "Promotion race" : "Title race";
    if (r === 1) c.push({ label: titleLbl, score: p - at(2) <= 6 ? 95 : 80 });
    else if (g1 <= 6) c.push({ label: titleLbl, score: 92 - g1 * 3 });
    var E = n >= 16 ? 6 : 4;
    if (r <= E) { var me = p - at(E + 1); c.push({ label: "Europe race", score: me <= 4 ? 80 - me * 2 : 60 }); }
    else if (at(E) - p <= 4) c.push({ label: "Europe race", score: 78 - (at(E) - p) * 3 });
    var D = n - 2;
    if (r >= D) c.push({ label: "Relegation fight", score: 95 - Math.min(25, (at(D - 1) - p) * 2) });
    else if (p - at(D) <= 4) c.push({ label: "Relegation fight", score: 88 - (p - at(D)) * 4 });
    c.sort(function (a, b) { return b.score - a.score; });
    var best = c[0];
    if (best.label === "Mid-table") best = { label: "Mid-table", score: 25, sub: "nothing to play for" };
    best.note = note;
    best.score = Math.round(Math.max(0, Math.min(100, best.score)));
    return best;
  }
  function restOf(m, side) {
    var t = m.stats && m.stats[side];
    if (!t || !t.last.length) return null;
    var past = t.last.filter(function (g) { return g.date < m.time; });
    var g = past[past.length - 1];
    return g ? (m.time - g.date) / 86400e3 : null;
  }

  function fmtPts(x) { return (x >= 0 ? "+" : "−") + (Math.round(Math.abs(x) * 10) / 10) + " pts"; }
  /* Small, bounded nudges to the stats probability; each one is listed in l.why. */
  function adjustLeg(m, l) {
    if (CL.bt && CL.bt.shrink) CL.bt.shrink(l);
    var I = intelOf(m), why = [], p = l.statP != null ? l.statP : l.price;
    if (I && I.pc && l.api) {
      var api = l.api.reduce(function (s, k) { return s + I.pc[k]; }, 0);
      var np = 0.75 * p + 0.25 * api;
      why.push("API-Football " + pct(api) + " at 25% " + fmtPts((np - p) * 100));
      p = np;
    }
    var pts = 0;
    var outs = function (s) { return I ? I.inj[s].filter(function (x) { return x.out; }).length : 0; };
    if (l.side === "home" || l.side === "away") {
      var k = outs(l.side);
      if (k) { var d = -Math.min(8, 1.5 * k); pts += d; why.push(k + " out " + fmtPts(d)); }
      var mh = motivationOf(m, "home"), ma = motivationOf(m, "away");
      if (mh && ma) {
        var g = Math.max(-3, Math.min(3, (mh.score - ma.score) / 50 * 3)) * (l.side === "home" ? 1 : -1);
        g = Math.round(g * 10) / 10;
        if (Math.abs(g) >= 0.5) { pts += g; why.push("motivation " + fmtPts(g)); }
      }
      var r = restOf(m, l.side);
      if (r != null && r < 3) { pts -= 2; why.push("fatigue " + fmtPts(-2)); }
    } else if (l.side === "goals") {
      var k2 = outs("home") + outs("away");
      if (k2) { var d2 = -Math.min(8, 0.75 * k2); pts += d2; why.push(k2 + " out across both teams " + fmtPts(d2)); }
    }
    p = Math.max(0.02, Math.min(0.98, p + pts / 100));
    l.adjP = p;
    l.why = why;
    l.hasIntel = !!I;
    l.conf = l.statP == null && !why.length ? l.price : 0.5 * p + 0.5 * l.price;
    l.edge = l.statP == null ? null : p - l.price;
  }
  function whyText(l) {
    var base = l.statP != null ? "stats " + pct(l.statP) : "price " + pct(l.price);
    if (l.calib) base += " (calibrated ×" + l.calib.f.toFixed(2) + " from " + pct(l.calib.raw) + ", backtest)";
    if (!l.why || !l.why.length) return "Why: " + base + ", no adjustments" + (l.hasIntel ? "" : " · No intel");
    return "Why: " + base + " → " + pct(l.adjP) + " · " + l.why.join(" · ");
  }
  CL.legsOf = legsOf;

  /* ---------- Shortlist: only legs that pass every rule ---------- */
  var RULE_BASE = "both teams 6+ real games (Flashscore, ESPN or Polymarket results), edge ≥ −5 pts.";
  var TOP_N = 10, RULE_TOP = " Only the " + TOP_N + " best games by confidence are kept.";
  var RULES = {
    fh05: "Rule: calibrated stats ≥ 85%, real first-half data (not the estimate), " + RULE_BASE + RULE_TOP,
    goals: "Rule: calibrated stats ≥ 85%, " + RULE_BASE + RULE_TOP,
    dc: "Rule: calibrated stats ≥ 85%, " + RULE_BASE + RULE_TOP,
    ml: "Rule: calibrated stats ≥ 65%, " + RULE_BASE + RULE_TOP,
    spread: "Rule: calibrated stats ≥ 85%, " + RULE_BASE + " At most the 2 best lines per game." + RULE_TOP,
  };
  function realStats(m) {
    var st = m.stats;
    return !!(st && st.p && st.home.all && st.away.all && st.home.all.n >= 6 && st.away.all.n >= 6);
  }
  /* Tabs show legs at ≥85% (ML ≥65%); the suggestion pool takes every leg at ≥75% (ML ≥65%) under the same base rules. */
  var TAB_MIN = 0.85, POOL_MIN = 0.75, ML_MIN = 0.65;
  function passLeg(m, l, min) {
    if (!realStats(m) || l.statP == null || l.edge == null) return false;
    var floor = min === 0 ? 0 : l.type === "ml" ? ML_MIN : min || TAB_MIN;
    if (l.statP < floor - 1e-9) return false;
    if (l.type === "fh05" && m.stats.p.fhSource !== "data") return false;
    return l.edge >= -0.05 - 1e-9;
  }
  function shortLegs(m, type, min) {
    var legs = legsOf(m, type).filter(function (l) { return passLeg(m, l, min); });
    legs.sort(function (a, b) { return b.conf - a.conf; });
    return type === "spread" ? legs.slice(0, 2) : legs;
  }
  CL.shortLegs = shortLegs;
  /* A tab's top list: games that pass, ranked by their best leg's confidence, cut to TOP_N. */
  function topRows(vis, tab) {
    var rows = [];
    vis.forEach(function (m) {
      var legs = [];
      tab.types.forEach(function (t) { legs = legs.concat(shortLegs(m, t)); });
      if (!legs.length) return;
      legs.sort(function (a, b) { return b.conf - a.conf; });
      rows.push({ m: m, legs: legs, score: legs[0].conf });
    });
    rows.sort(function (a, b) { return b.score - a.score; });
    return { rows: rows.slice(0, TOP_N), passed: rows.length };
  }
  /* First-half data for every candidate (ESPN goal minutes), two matches at a time. */
  function fhCandidate(m) {
    return !m.fhState && realStats(m) && m.stats.src !== "pm" && m.stats.src !== "fs" && m.stats.p.fhSource !== "data" && m.more && m.more.fh05 != null;
  }
  function pumpFH(vis) {
    var busy = vis.filter(function (m) { return m.fhState === "loading"; }).length;
    for (var i = 0; i < vis.length && busy < 2; i++) if (fhCandidate(vis[i])) { loadFH(vis[i]); busy++; }
  }

  function refreshSlipPrices() {
    if (!CL.slip.length) return;
    CL.slip.forEach(function (s) {
      var m = S.matches.find(function (x) { return x.slug === s.slug; });
      if (!m) return;
      var f = legsOf(m, s.type).find(function (l) { return l.key === s.key; });
      if (f) s.price = f.price;
    });
    CL.renderSlip();
  }

  function visible() {
    var now = Date.now(), lim = now + S.win * 3600e3;
    return S.matches.filter(function (m) {
      var t = m.time.getTime();
      return S.leagues.has(m.league.code) && m.end.getTime() > now && t <= lim;
    });
  }

  /* ---------- ESPN ---------- */
  function ymd(d) { return d.toISOString().slice(0, 10).replace(/-/g, ""); }
  function board(lg) {
    if (cache.board.has(lg)) return cache.board.get(lg);
    var days = [];
    for (var i = -1; i <= 2; i++) days.push(ymd(new Date(Date.now() + i * 86400e3)));
    var p = Promise.all(days.map(function (d) {
      return queued(function () { return getJSON(ESPN + lg + "/scoreboard?dates=" + d, false); }).catch(function (e) { return { events: [], err: e }; });
    })).then(function (pages) {
        var bad = pages.filter(function (pg) { return pg.err; });
        if (bad.length === pages.length) { var be = bad[0].err; be.where = lg + " scoreboard"; throw be; }
        var evs = [], seen = {};
        pages.forEach(function (pg) { (pg.events || []).forEach(function (ev) { if (!seen[ev.id]) { seen[ev.id] = 1; evs.push(ev); } }); });
        function side(x) {
          var t = x.team || {};
          var logo = t.logo || (Array.isArray(t.logos) && t.logos[0] && t.logos[0].href) || "";
          return { id: t.id, name: t.displayName, short: t.shortDisplayName, abbr: t.abbreviation || "", logo: logo };
        }
        return evs.map(function (ev) {
          var c = (ev.competitions || [])[0] || {};
          var h = (c.competitors || []).find(function (x) { return x.homeAway === "home"; });
          var w = (c.competitors || []).find(function (x) { return x.homeAway === "away"; });
          if (!h || !w) return null;
          return { id: ev.id, date: parseDate(ev.date) || new Date(0), home: side(h), away: side(w) };
        }).filter(Boolean);
      });
    cache.board.set(lg, p);
    /* A 400 means ESPN doesn't cover the league: keep the answer, no retry, no error. */
    p.catch(function (e) { if (e && e.status === 400) return; S.espnErr = CL.errText(e) + " (" + lg + ")"; cache.board.delete(lg); });
    return p;
  }
  function scoreOf(c) {
    var s = c.score;
    if (s && typeof s === "object") s = s.value != null ? s.value : s.displayValue;
    var n = Number(s);
    return isNaN(n) ? null : n;
  }
  function parseSched(j, teamId) {
    var games = [];
    (j.events || []).forEach(function (ev) {
      var c = (ev.competitions || [])[0];
      if (!c) return;
      var st = (c.status || ev.status || {}).type || {};
      if (!(st.completed || st.state === "post")) return;
      var me = (c.competitors || []).find(function (x) { return String(x.id || (x.team && x.team.id)) === String(teamId); });
      var op = (c.competitors || []).find(function (x) { return x !== me; });
      if (!me || !op) return;
      var gf = scoreOf(me), ga = scoreOf(op);
      if (gf == null || ga == null) return;
      games.push({ id: ev.id, date: parseDate(ev.date) || new Date(0), home: me.homeAway === "home", gf: gf, ga: ga, opp: op.team ? op.team.displayName : "" });
    });
    return games;
  }
  function schedule(lg, teamId) {
    var k = lg + "/" + teamId;
    if (cache.sched.has(k)) return cache.sched.get(k);
    var p = (async function () {
      var j = await queued(function () { return getJSON(ESPN + lg + "/teams/" + teamId + "/schedule", false); });
      var games = parseSched(j, teamId);
      if (games.length < 10) {
        var yr = (j.season && j.season.year) || (j.requestedSeason && j.requestedSeason.year) || new Date().getFullYear();
        try {
          var j2 = await queued(function () { return getJSON(ESPN + lg + "/teams/" + teamId + "/schedule?season=" + (yr - 1), false); });
          games = parseSched(j2, teamId).concat(games);
        } catch (e) {}
      }
      var seen = {};
      games = games.filter(function (g) { if (seen[g.id]) return false; seen[g.id] = 1; return true; });
      games.sort(function (a, b) { return a.date - b.date; });
      return games;
    })();
    cache.sched.set(k, p);
    p.catch(function () { cache.sched.delete(k); });
    return p;
  }
  function summary(lg, id) {
    var k = lg + "/" + id;
    if (cache.summary.has(k)) return cache.summary.get(k);
    var p = queued(function () { return getJSON(ESPN + lg + "/summary?event=" + id, false); });
    cache.summary.set(k, p);
    p.catch(function () { cache.summary.delete(k); });
    return p;
  }
  /* Did a past game have a first-half goal? From keyEvents; cached per game. */
  function firstHalfGoal(lg, g) {
    if (g.gf + g.ga === 0) return Promise.resolve(false);
    var k = lg + "/" + g.id;
    if (cache.fh.has(k)) return cache.fh.get(k);
    var p = summary(lg, g.id).then(function (j) {
      var ke = j.keyEvents || [];
      var goals = ke.filter(function (e) { return e.scoringPlay; });
      if (!goals.length) return null;
      return goals.some(function (e) {
        if (e.period && e.period.number) return e.period.number === 1;
        var d = String((e.clock && e.clock.displayValue) || "");
        var mm = d.match(/^(\d+)/);
        return mm ? Number(mm[1]) <= 45 : false;  /* 45'+2' is still the first half */
      });
    }).catch(function () { return null; });
    cache.fh.set(k, p);
    return p;
  }

  function findEspn(m, evs) {
    var best = null, bs = 0;
    evs.forEach(function (e) {
      if (Math.abs(e.date - m.time) > 36 * 3600e3) return;
      var s = Math.max(sim(m.home, e.home.name), sim(m.home, e.home.short)) + Math.max(sim(m.away, e.away.name), sim(m.away, e.away.short));
      var sx = Math.max(sim(m.home, e.away.name), sim(m.home, e.away.short)) + Math.max(sim(m.away, e.home.name), sim(m.away, e.home.short));
      if (sx > s) s = sx * 0.9;
      if (s > bs) { bs = s; best = e; }
    });
    return bs >= 0.9 ? best : null;
  }

  function teamStats(games, home) {
    var last = games.slice(-10);
    var venue = games.filter(function (g) { return g.home === home; }).slice(-10);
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
        w2: c(function (g) { return g.gf - g.ga >= 2; }), l2: c(function (g) { return g.ga - g.gf >= 2; }),
        margins: gs.map(function (g) { return g.gf - g.ga; }),
      };
    }
    return {
      all: agg(last), venue: agg(venue), last: last,
      form: last.slice(-5).map(function (g) { return g.gf > g.ga ? "W" : g.gf === g.ga ? "D" : "L"; }).join(""),
      fh: null,
    };
  }
  function pois(l, k) { var p = Math.exp(-l); for (var i = 1; i <= k; i++) p *= l / i; return p; }
  function model(m) {
    var H = m.stats.home, A = m.stats.away;
    var h = H.all, a = A.all;
    function mix(x, y, key) { return y && y.n >= 4 ? 0.6 * x[key] + 0.4 * y[key] : x[key]; }
    var lh = Math.max(0.15, (mix(h, H.venue, "gf") + mix(a, A.venue, "ga")) / 2);
    var la = Math.max(0.15, (mix(a, A.venue, "gf") + mix(h, H.venue, "ga")) / 2);
    var grid = [], ph = 0, pd = 0, pa = 0, o15 = 0, o25 = 0;
    for (var i = 0; i <= 10; i++) for (var j = 0; j <= 10; j++) {
      var p = pois(lh, i) * pois(la, j);
      grid.push([i - j, p]);
      if (i > j) ph += p; else if (i === j) pd += p; else pa += p;
      if (i + j >= 2) o15 += p;
      if (i + j >= 3) o25 += p;
    }
    var n = Math.min(h.n, a.n), w = n / (n + 4);  /* trust frequencies more with more games */
    function blend(poisP, freqP) { return 0.5 * poisP + 0.5 * (w * freqP + (1 - w) * poisP); }
    var fH = (mix(h, H.venue, "w") + mix(a, A.venue, "l")) / 2;
    var fA = (mix(a, A.venue, "w") + mix(h, H.venue, "l")) / 2;
    var fD = (mix(h, H.venue, "d") + mix(a, A.venue, "d")) / 2;
    var sum = fH + fA + fD || 1;
    var P = {
      lh: lh, la: la,
      home: blend(ph, fH / sum), away: blend(pa, fA / sum), draw: blend(pd, fD / sum),
      o15: blend(o15, (h.o15 + a.o15) / 2), o25: blend(o25, (h.o25 + a.o25) / 2),
      fh05: null, fhEst: 1 - Math.exp(-(lh + la) * 0.45), fhSource: "est",
    };
    var fhf = H.fh && A.fh && H.fh.n + A.fh.n >= 6 ? (H.fh.k + A.fh.k) / (H.fh.n + A.fh.n) : null;
    P.fh05 = fhf == null ? P.fhEst : 0.5 * P.fhEst + 0.5 * (w * fhf + (1 - w) * P.fhEst);
    if (fhf != null) P.fhSource = "data";
    P.spread = function (side, line) {
      var pp = 0;
      grid.forEach(function (g) { var mg = side === "home" ? g[0] : -g[0]; if (mg + line > 0) pp += g[1]; });
      var me = side === "home" ? h : a, op = side === "home" ? a : h;
      var f1 = me.margins.filter(function (x) { return x + line > 0; }).length / me.margins.length;
      var f2 = op.margins.filter(function (x) { return -x + line > 0; }).length / op.margins.length;
      return blend(pp, (f1 + f2) / 2);
    };
    return P;
  }

  /* Flashscore results (fsstats.js) win whenever they cover the match. */
  function isFs(m) { return !!(m.stats && m.stats.src === "fs"); }
  function loadStats(m) {
    if (CL.fs && CL.fs.apply(m)) return;
    if (m.statsState === "none" && !m.stats && m.pmState == null) { fallback(m); return; }
    if (m.espn !== undefined || m.statsState) return;
    var lg = m.league.espn;
    if (!lg) { m.espn = null; m.statsState = "none"; fallback(m); return; }
    m.statsState = "loading";
    board(lg).then(function (evs) {
      var e = findEspn(m, evs);
      m.espn = e;
      /* ESPN's names can resolve a Flashscore team that Polymarket's names missed. */
      if (isFs(m) || (e && CL.fs && CL.fs.apply(m))) { m.statsState = "ok"; if (e) espnLogos(m); soon(); return; }
      if (!e) { m.statsState = "none"; fallback(m); soon(); return; }
      espnLogos(m);
      return Promise.all([schedule(lg, e.home.id), schedule(lg, e.away.id)]).then(function (r) {
        if (isFs(m)) { m.statsState = "ok"; soon(); return; }
        var hs = teamStats(r[0], true), as = teamStats(r[1], false);
        if (!hs.all || !as.all || hs.all.n < 3 || as.all.n < 3) { m.statsState = "none"; fallback(m); soon(); return; }
        m.stats = { home: hs, away: as, lg: lg };
        m.stats.p = model(m);
        m.statsState = "ok";
        soon();
        fetchSummary(m);
      });
    }).catch(function (err) {
      if (m.espn === undefined) m.espn = null;
      if (isFs(m)) { m.statsState = "ok"; soon(); return; }
      /* HTTP 400: ESPN doesn't cover this league; not a failure. */
      if (err && err.status === 400) { m.espnNC = true; m.statsState = "none"; fallback(m); soon(); return; }
      /* A failed fetch, not a missing match: keep the ESPN match (and its logos), flag it for Retry. */
      m.statsState = "err"; m.statsErr = CL.errText(err) + (err && err.where ? " (" + err.where + ")" : "");
      S.espnErr = m.statsErr; fallback(m); soon();
    });
  }
  /* No ESPN stats: try Polymarket's resolved games (pmstats.js). */
  function fallback(m) { if (CL.pmStats && !m.stats) CL.pmStats(m); }
  /* Retry: forget every failed ESPN lookup and fetch again. */
  function retryEspn() {
    S.espnErr = "";
    S.matches.forEach(function (m) { if (m.statsState === "err") { m.statsState = null; m.espn = undefined; m.stats = null; } });
    loadStatsAll(); renderList();
  }
  function loadStatsAll() { visible().forEach(function (m) { loadStats(m); if (m.stats && m.espn) fetchSummary(m); }); }

  function loadFH(m) {
    if (!m.stats || m.stats.src === "pm" || m.stats.src === "fs" || m.fhState) return;
    m.fhState = "loading"; soon();
    var lg = m.stats.lg;
    function side(t) {
      return Promise.all(t.last.map(function (g) { return firstHalfGoal(lg, g); })).then(function (rs) {
        var known = rs.filter(function (x) { return x !== null; });
        t.fh = { n: known.length, k: known.filter(Boolean).length };
      });
    }
    Promise.all([side(m.stats.home), side(m.stats.away)]).then(function () {
      m.stats.p = model(m); m.fhState = "ok"; soon();
    }).catch(function () { m.fhState = "err"; soon(); });
  }
  function loadDetail(m, box) {
    if (!m.stats) return;
    if (m.detail || !m.espn || m.stats.src === "pm" || m.stats.src === "fs") { drawDetail(m, box); return; }
    box.textContent = "Fetching standings and head-to-head…";
    fetchSummary(m).then(function () { drawDetail(m, box); });
  }
  /* One ESPN summary per match gives the standings (for motivation), ranks and head-to-head. */
  function fetchSummary(m) {
    if (m.detail || m.stats.src === "pm" || m.stats.src === "fs" || !m.espn) return Promise.resolve();
    if (m._sp) return m._sp;
    m._sp = summary(m.stats.lg, m.espn.id).then(function (j) {
      m.table = tableOf(j);
      m.detail = { pos: { home: rankOf(j, m.espn.home), away: rankOf(j, m.espn.away) }, h2h: h2hOf(j) };
    }).catch(function () { m.table = m.table || []; m.detail = { pos: {}, h2h: [] }; }).then(function () { soon(); });
    return m._sp;
  }
  function rankOf(j, team) {
    try {
      var groups = (j.standings && j.standings.groups) || [];
      for (var gi = 0; gi < groups.length; gi++) {
        var en = (groups[gi].standings && groups[gi].standings.entries) || [];
        for (var i = 0; i < en.length; i++) {
          var e = en[i];
          if (String(e.id || (e.team && e.team.id)) === String(team.id) || sim(typeof e.team === "string" ? e.team : e.team && e.team.displayName, team.name) >= 0.8) {
            var r = (e.stats || []).find(function (s) { return s.name === "rank" || s.type === "rank"; });
            var pts = (e.stats || []).find(function (s) { return s.name === "points"; });
            return { rank: r ? r.value || r.displayValue : i + 1, pts: pts ? pts.displayValue || pts.value : null };
          }
        }
      }
    } catch (e) {}
    return null;
  }
  function h2hOf(j) {
    var out = [];
    try {
      (j.seasonseries || []).forEach(function (s) {
        if (s.summary) out.push({ date: null, text: s.summary, res: "" });
        (s.events || []).slice(0, 5).forEach(function (e) {
          var cs = e.competitors || [];
          var h = cs.find(function (c) { return c.homeAway === "home"; }), a = cs.find(function (c) { return c.homeAway === "away"; });
          if (!h || !a) return;
          var sc = function (c) { return typeof c.score === "object" && c.score ? c.score.displayValue : c.score; };
          var tn = function (c) { return c.team && (c.team.displayName || c.team.shortDisplayName) || ""; };
          out.push({ date: parseDate(e.date), text: tn(h) + " " + (sc(h) == null ? "" : sc(h)) + " – " + (sc(a) == null ? "" : sc(a)) + " " + tn(a), res: "" });
        });
      });
      var hh = (j.headToHeadGames || [])[0];
      if (out.length <= 1) ((hh && hh.events) || []).slice(0, 5).forEach(function (e) {
        out.push({ date: parseDate(e.gameDate), text: (e.score || "") + (e.opponent && e.opponent.displayName ? " · " + (e.atVs || "") + " " + e.opponent.displayName : ""), res: e.gameResult || "" });
      });
    } catch (e) {}
    return out;
  }

  /* ---------- Rendering ---------- */
  var tFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  var sFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", hour12: false });
  function fmtT(d) { try { return tFmt.format(d) + " Tehran"; } catch (e) { return ""; } }
  function signed(x) { return x == null ? "—" : (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) * 100) + "%"; }

  function renderStamp() {
    var n = document.getElementById("stamp");
    var btn = document.getElementById("refresh");
    btn.disabled = S.loading;
    if (S.loading) { n.className = "x-msg"; n.textContent = "Fetching prices from Polymarket…" + (S.pmNote ? " (" + S.pmNote + ")" : ""); return; }
    if (S.error) { n.className = "x-msg x-msg--err"; n.textContent = S.error; return; }
    n.className = "x-msg";
    var nv = visible().length;
    n.textContent = S.stamp ? "Prices as of " + sFmt.format(S.stamp) + " Tehran · " + nv + (nv === 1 ? " match" : " matches") + " in the selected window" : "";
    renderSources();
  }

  /* Data sources: one row each for Polymarket, ESPN and intel, with the real error and a Retry. */
  function srcRow(name, state, text, onRetry) {
    var btn = null;
    if (onRetry) {
      btn = el("button", { type: "button", class: "x-btn", text: "Retry" });
      btn.disabled = state === "loading";
      btn.addEventListener("click", onRetry);
    }
    var label = { ok: "OK", loading: "Loading", err: "Failed", warn: "Partial", none: "No data" }[state];
    return el("li", { class: "x-src" },
      el("span", { class: "x-src__name" }, el("span", { class: "x-st " + (state === "ok" ? "x-st--ok" : state === "err" ? "x-st--out" : state === "loading" ? "x-st--wait" : state === "warn" ? "x-st--doubt" : ""), text: label }), el("b", { text: name })),
      el("span", { class: "x-src__text" + (state === "err" ? " x-msg--err" : ""), text: text }),
      btn);
  }
  function renderSources() {
    var box = document.getElementById("sources");
    if (!box) return;
    var vis = visible(), rows = [];
    if (CL.fs) rows.push(CL.fs.sourceRow(vis, srcRow));
    /* Polymarket */
    var moreErr = S.matches.filter(function (m) { return m.moreState === "err"; }).length;
    var pmState = S.loading ? "loading" : S.pmErr ? "err" : !S.stamp ? "loading" : moreErr ? "warn" : "ok";
    var pmText = S.loading ? "Fetching events from gamma-api.polymarket.com…" + (S.pmNote ? " " + S.pmNote : "")
      : S.pmErr ? S.pmErr
      : !S.stamp ? "Waiting…"
      : S.matches.length + (S.matches.length === 1 ? " game" : " games") + " (" + vis.length + " in this window)" + (moreErr ? " · goals and spread markets failed for " + moreErr + ": " + (S.moreErr || "error") : "");
    rows.push(srcRow("Polymarket", pmState, pmText, loadEvents));
    /* ESPN */
    var withLg = vis.filter(function (m) { return m.league.espn && !m.espnNC; });
    var matched = vis.filter(function (m) { return m.espn; }).length;
    var loadingN = withLg.filter(function (m) { return m.statsState === "loading" || m.statsState == null; }).length;
    var failed = vis.filter(function (m) { return m.statsState === "err"; });
    var esState = !S.stamp || S.pmErr && !S.matches.length ? "none" : loadingN ? "loading" : failed.length ? (matched ? "warn" : "err") : matched ? "ok" : "none";
    var esText = !S.stamp ? "Starts after Polymarket loads" : "Matched " + matched + " of " + vis.length + (vis.length === 1 ? " game" : " games")
      + (loadingN ? " · " + loadingN + " loading" : "")
      + (vis.length - withLg.length ? " · " + (vis.length - withLg.length) + " in leagues ESPN doesn't cover" : "")
      + (failed.length ? " · " + failed.length + " failed: " + (failed[0].statsErr || S.espnErr || "error") : "");
    rows.push(srcRow("ESPN stats", esState, esText, retryEspn));
    if (CL.pmSourceRow) rows.push(CL.pmSourceRow(vis, srcRow));
    /* Intel */
    var I = intelData(), from = CL.intelFrom === "backend" ? "Hark backend" : CL.intelFrom === "page" ? "intel.json (in page)" : "intel.json";
    var inState, inText;
    if (CL.intelState === "err") { inState = "err"; inText = CL.intelErr || "failed to load"; }
    else if (CL.intelState === "loading" || CL.intelState === "idle" || !CL.mode) { inState = "loading"; inText = "Loading match intel from " + from + "…"; }
    else if (!I) { inState = "none"; inText = from + ": no fixtures stored yet; games show \u201cNo intel\u201d"; }
    else {
      var hit = vis.filter(function (m) { return intelOf(m); }).length, d = parseDate(I.updatedAt);
      inState = hit ? "ok" : "none";
      inText = I.fixtures.length + (I.fixtures.length === 1 ? " fixture" : " fixtures") + " · updated " + (d ? iFmt.format(d) + " Tehran" : "—") + " · "
        + (hit ? hit + " of " + vis.length + " games matched" : "none for these games");
    }
    rows.push(srcRow("Intel", inState, inText, CL.reloadIntel ? function () { CL.reloadIntel(); } : null));
    /* Wikipedia tables */
    var WT = wikiTables(), nL = WT ? Object.keys(WT).length : 0;
    var wHit = vis.filter(function (m) { var W = wikiOf(m); return W && !W.fs && (W.home || W.away); }).length;
    rows.push(srcRow("Tables (Wikipedia)", nL ? (wHit ? "ok" : "none") : "none", nL + (nL === 1 ? " league" : " leagues") + " · " + wHit + (wHit === 1 ? " game" : " games") + " matched"));
    box.textContent = "";
    box.append(el("ul", { class: "x-sources", "aria-live": "polite" }, rows));
  }

  function renderLeagues() {
    var box = document.getElementById("league-list");
    box.textContent = "";
    var counts = {};
    S.matches.forEach(function (m) { counts[m.league.code] = (counts[m.league.code] || 0) + 1; });
    LEAGUES.forEach(function (l) {
      var cb = el("input", { type: "checkbox" });
      cb.checked = S.leagues.has(l.code);
      cb.addEventListener("change", function () { cb.checked ? S.leagues.add(l.code) : S.leagues.delete(l.code); filtersChanged(); });
      box.append(el("label", null, cb, el("bdi", null, l.name), counts[l.code] ? el("span", { class: "pill", text: String(counts[l.code]) }) : null));
    });
    document.getElementById("league-count").textContent = S.leagues.size + " of " + LEAGUES.length;
  }
  function filtersChanged() {
    S.shown = 15;
    document.getElementById("league-count").textContent = S.leagues.size + " of " + LEAGUES.length;
    renderStamp(); renderList(); loadStatsAll();
  }

  function renderTabs() {
    var box = document.getElementById("tabs");
    box.textContent = "";
    TABS.forEach(function (t) {
      var b = el("button", { type: "button", role: "tab", class: "x-toggle", "aria-selected": String(S.tab === t.id), text: t.label });
      b.addEventListener("click", function () { S.tab = t.id; S.shown = 15; renderTabs(); renderList(); });
      box.append(b);
    });
  }

  function legButton(l) {
    var b = el("button", { type: "button", class: "x-leg", "aria-pressed": String(CL.inSlip(l.key)) },
      el("span", { class: "x-leg__pick" }, CL.pickNode(l)),
      el("span", { class: "x-leg__nums" },
        el("span", null, "Price ", el("b", { class: "x-ltr", text: l.price.toFixed(2) })),
        el("span", null, "Odds ", el("b", { class: "x-ltr", text: (1 / l.price).toFixed(2) })),
        el("span", null, "Stats ", el("b", { class: "x-ltr", text: pct(l.statP) })),
        el("span", null, "Confidence ", el("b", { class: "x-ltr", text: pct(l.conf) })),
        el("span", null, "Edge ", el("b", { class: "x-ltr " + (l.edge == null ? "" : l.edge >= 0 ? "x-pos" : "x-neg"), text: signed(l.edge) })),
        l.calib ? el("span", { class: "chip", text: "calibrated" }) : null),
      el("span", { class: "x-why", text: whyText(l) }));
    b.addEventListener("click", function () {
      var dup = CL.slip.find(function (s) { return s.slug === l.slug && s.key !== l.key; });
      if (dup && !CL.inSlip(l.key)) {
        /* One leg per match: swap the old one out. */
        CL.slip.splice(CL.slip.indexOf(dup), 1);
      }
      CL.toggleLeg(l);
    });
    return b;
  }

  function statLine(m, tab) {
    var st = m.stats;
    if (m.statsState === "loading" || (m.statsState == null && m.league.espn)) return el("p", { class: "x-statline", text: "Fetching ESPN stats…" });
    if (!st && m.pmState === "loading") return el("p", { class: "x-statline", text: "Fetching Polymarket results…" });
    if (!st) return el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No stats" }), m.statsState === "err" ? " ESPN fetch failed: " + m.statsErr + " · Polymarket price only" : " Polymarket price only");
    var H = st.home.all, A = st.away.all, P = st.p;
    var parts = [];
    function pair(label, hv, av) { parts.push(el("span", null, label + ": ", el("b", { class: "x-ltr", text: hv }), " / ", el("b", { class: "x-ltr", text: av }), "   ")); }
    if (tab === "fh05") {
      if (st.home.fh && st.away.fh) pair("1H goal", st.home.fh.n ? pct(st.home.fh.k / st.home.fh.n) : "—", st.away.fh.n ? pct(st.away.fh.k / st.away.fh.n) : "—");
      else if (st.src === "pm" || st.src === "fs") parts.push(el("span", null, st.src === "fs" ? "1H goal (est., no half-time scores): " : "1H goal (est.): ", el("b", { class: "x-ltr", text: pct(P.fhEst) }), "   "));
      pair("Scored", H.gf.toFixed(1), A.gf.toFixed(1));
      pair("Conceded", H.ga.toFixed(1), A.ga.toFixed(1));
      parts.push(el("span", null, "Expected goals: ", el("b", { class: "x-ltr", text: (P.lh + P.la).toFixed(2) })));
    } else if (tab === "goals") {
      pair("Over 1.5", pct(H.o15), pct(A.o15));
      pair("Over 2.5", pct(H.o25), pct(A.o25));
      pair("BTTS", pct(H.btts), pct(A.btts));
      parts.push(el("span", null, "Expected goals: ", el("b", { class: "x-ltr", text: (P.lh + P.la).toFixed(2) })));
    } else if (tab === "spread") {
      pair("Won by 2+", pct(H.w2), pct(A.w2));
      pair("Lost by 2+", pct(H.l2), pct(A.l2));
      pair("Goal difference", (H.gf - H.ga).toFixed(1), (A.gf - A.ga).toFixed(1));
    } else {
      pair("Form", st.home.form || "—", st.away.form || "—");
      pair("W/D/L", pct(H.w) + "-" + pct(H.d) + "-" + pct(H.l), pct(A.w) + "-" + pct(A.d) + "-" + pct(A.l));
      var hv = st.home.venue, av = st.away.venue;
      if (hv && av) pair("Home win / away win", pct(hv.w), pct(av.w));
    }
    var p = el("p", { class: "x-statline" }, el("span", { class: "x-label", text: "Home / away · last " + H.n + " and " + A.n + " games" + (st.src === "fs" ? " · Source: Flashscore results (exact scores)" : st.src === "pm" ? " · Source: Polymarket results" : "") + ": " }), parts);
    if (tab === "fh05" && P.fhSource !== "data" && st.src !== "pm" && st.src !== "fs") {
      var b = el("button", { type: "button", class: "x-btn", text: m.fhState === "loading" ? "Fetching…" : "Fetch goal minutes (actual first half)" });
      b.disabled = m.fhState === "loading";
      b.addEventListener("click", function () { m.fhState = null; loadFH(m); });
      return el("div", { class: "x-stack" }, p, el("p", { class: "x-statline" }, "The first-half stats figure is for now an estimate from average goals. ", m.fhState === "err" ? "Fetching failed. " : ""), el("div", { class: "x-row" }, b));
    }
    return p;
  }

  var iFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  function intelStampText() {
    var I = intelData();
    if (!I) return "";
    var d = parseDate(I.updatedAt);
    return "Intel updated " + (d ? iFmt.format(d) + " Tehran" : "—") + " · API-Football";
  }
  function injCount(list) {
    var o = list.filter(function (x) { return x.out; }).length, q = list.length - o;
    return list.length ? o + " out" + (q ? ", " + q + " doubtful" : "") : "none listed";
  }
  function motLine(m) {
    var mh = motivationOf(m, "home"), ma = motivationOf(m, "away");
    var rh = restOf(m, "home"), ra = restOf(m, "away");
    if (!mh && !ma && rh == null && ra == null) return null;
    function one(name, mo, r, t) {
      return el("span", null, CL.team(name, t), ": ",
        mo ? el("b", null, mo.label + " " + mo.score) : "—",
        mo && mo.wiki ? el("small", null, " (" + mo.note + ")") : null,
        r != null ? " · rest " + Math.floor(r) + " d" : "",
        r != null && r < 3 ? el("span", { class: "chip", text: "Fatigue" }) : null);
    }
    var wk = (mh && mh.wiki) || (ma && ma.wiki);
    return el("p", { class: "x-statline x-row" }, el("span", { class: "x-label", text: "Motivation (0–100)" }), one(m.home, mh, rh, m.teams.home), one(m.away, ma, ra, m.teams.away),
      wk ? el("span", { class: "x-msg", text: tableStamp(wikiOf(m)) }) : null);
  }
  function injList(name, list, t) {
    var ul = el("ul", { class: "x-inj" });
    list.forEach(function (x) {
      ul.append(el("li", null,
        el("span", { class: "x-st " + (x.out ? "x-st--out" : "x-st--doubt"), text: x.out ? "Out" : "Doubtful" }),
        el("bdi", null, x.player),
        x.susp ? el("span", { class: "pill", text: "Suspension" }) : null,
        x.reason ? el("small", null, x.reason) : null));
    });
    return el("div", { class: "x-stack x-gap-s" },
      el("p", { class: "x-label" }, CL.team(name, t), " · " + injCount(list)),
      list.length ? ul : null);
  }
  function intelFull(m, I) {
    var box = el("div", { class: "x-stack" });
    box.append(el("p", { class: "x-msg", text: intelStampText() }));
    box.append(el("div", { class: "x-grid" }, injList(m.home, I.inj.home, m.teams.home), injList(m.away, I.inj.away, m.teams.away)));
    var pr = I.pred;
    if (pr) {
      var line = el("p", { class: "x-statline" }, el("span", { class: "x-label", text: "API-Football prediction: " }));
      if (I.pc) line.append("home ", el("b", { class: "x-ltr", text: pct(I.pc.home) }), " · draw ", el("b", { class: "x-ltr", text: pct(I.pc.draw) }), " · away ", el("b", { class: "x-ltr", text: pct(I.pc.away) }));
      var extra = [];
      if (pr.advice) extra.push("Advice: " + pr.advice);
      if (pr.winner) extra.push("Winner: " + pr.winner + (pr.winOrDraw ? " (or draw)" : ""));
      if (pr.underOver) extra.push("Under/over: " + pr.underOver);
      box.append(line);
      if (extra.length) box.append(el("p", { class: "x-statline", text: extra.join(" · ") }));
    } else box.append(el("p", { class: "x-statline", text: "No API-Football prediction for this match." }));
    if (I.cmp.length) {
      var cmp = el("div", { class: "x-cmp", role: "list", "aria-label": "API-Football comparison, " + m.home + " against " + m.away });
      cmp.append(el("div", { class: "x-spread x-label" }, el("bdi", null, "■ " + m.home), el("bdi", null, m.away + " □")));
      I.cmp.forEach(function (c) {
        var tot = c.home + c.away || 1, hw = Math.round(c.home / tot * 100);
        cmp.append(el("div", { class: "x-cmp__row", role: "listitem" },
          el("span", { class: "x-label", text: c.label }),
          el("span", { class: "x-ltr", text: pct(c.home) }),
          el("span", { class: "x-cmp__bar", "aria-hidden": "true" }, el("span", { style: "flex-basis:" + hw + "%" }), el("span", { style: "flex-basis:" + (100 - hw) + "%" })),
          el("span", { class: "x-ltr x-cmp__r", text: pct(c.away) })));
      });
      box.append(cmp);
    }
    return box;
  }
  function intelBlock(m) {
    var I = intelOf(m);
    var box = el("div", { class: "x-stack x-gap-s" });
    if (!I) {
      box.append(el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No intel" }), " No API-Football data for this match"));
    } else {
      var s = el("p", { class: "x-statline" }, el("span", { class: "x-label", text: "Injuries & suspensions: " }),
        CL.team(m.home, m.teams.home), " ", el("b", { text: injCount(I.inj.home) }), " · ", CL.team(m.away, m.teams.away), " ", el("b", { text: injCount(I.inj.away) }));
      if (I.pc) s.append(" · API-Football ", el("b", { class: "x-ltr", text: pct(I.pc.home) + " / " + pct(I.pc.draw) + " / " + pct(I.pc.away) }));
      var d = el("details", { class: "x-details" }, el("summary", null, "Match intel: players, prediction and comparison"));
      var inner = el("div", null);
      d.append(inner);
      d.addEventListener("toggle", function () { if (d.open && !inner.firstChild) inner.append(intelFull(m, I)); });
      box.append(s, el("p", { class: "x-msg", text: intelStampText() + (I.pred && I.pred.advice ? " · Advice: " + I.pred.advice : "") }), d);
    }
    var mot = motLine(m);
    if (mot) box.append(mot);
    return box;
  }

  function detailBox(m) {
    var d = el("details", { class: "x-details" }, el("summary", null, "Full stats, standings and head-to-head"));
    var inner = el("div", { class: "x-stack" });
    d.append(inner);
    d.addEventListener("toggle", function () { if (d.open) loadDetail(m, inner); });
    return d;
  }
  function drawDetail(m, box) {
    box.textContent = "";
    var st = m.stats, D = m.detail || { pos: {}, h2h: [] }, W = wikiOf(m);
    function row(label, t, side) {
      var a = t.all, v = t.venue;
      var wp = W && W[side] ? { rank: W[side].rank, pts: W[side].pts } : null;
      var pos = (W && W.fs ? wp : null) || D.pos[side] || wp;
      return el("tr", null, el("th", { scope: "row" }, el("span", { class: "x-team" }, CL.logo(m.teams[side], m[side]), el("bdi", null, label))),
        el("td", null, pos ? "#" + pos.rank + (pos.pts != null ? " · " + pos.pts + " pts" : "") : "—"),
        el("td", { class: "x-ltr" }, t.form || "—"),
        el("td", null, a.gf.toFixed(2) + " / " + a.ga.toFixed(2)),
        el("td", null, v ? v.gf.toFixed(2) + " / " + v.ga.toFixed(2) + " (" + v.n + ")" : "—"),
        el("td", null, pct(a.o15)), el("td", null, pct(a.o25)),
        el("td", null, t.fh && t.fh.n ? pct(t.fh.k / t.fh.n) + " (" + t.fh.n + ")" : "—"),
        el("td", null, pct(a.btts)), el("td", null, pct(a.w2)));
    }
    box.append(el("div", { class: "x-scroll" }, el("table", { class: "x-mini" },
      el("thead", null, el("tr", null, ["Team", "Rank", "Form (5)", "For/against", "Home or away", "O1.5", "O2.5", "1H goal", "BTTS", "Won by 2+"].map(function (h) { return el("th", { scope: "col", text: h }); }))),
      el("tbody", null, row((st.src === "fs" ? st.home.fsName : m.espn ? m.espn.home.name : m.home) + " (home)", st.home, "home"), row((st.src === "fs" ? st.away.fsName : m.espn ? m.espn.away.name : m.away) + " (away)", st.away, "away")))));
    if (W && (W.home || W.away)) box.append(el("p", { class: "x-msg", text: tableStamp(W) }));
    var fsBox = CL.fs && CL.fs.detail(m);
    if (fsBox) box.append(fsBox);
    var h2h = st.src === "fs" ? st.h2h || [] : D.h2h;
    var P = st.p;
    box.append(el("p", { class: "x-statline" }, "Stats model: home win ", el("b", { class: "x-ltr", text: pct(P.home) }), " · draw ", el("b", { class: "x-ltr", text: pct(P.draw) }), " · away win ", el("b", { class: "x-ltr", text: pct(P.away) }), " · expected goals ", el("b", { class: "x-ltr", text: P.lh.toFixed(2) + " – " + P.la.toFixed(2) })));
    if (h2h.length) {
      var ul = el("ul", { class: "x-sliplegs" });
      h2h.forEach(function (h) { ul.append(el("li", null, el("bdi", null, h.text), el("small", null, (h.date && !isNaN(h.date) ? h.date.toISOString().slice(0, 10) : "") + (h.res ? " · " + h.res : "")))); });
      box.append(el("p", { class: "x-label", text: "Head-to-head" + (st.src === "fs" ? " · Flashscore results" : "") }), ul);
    } else box.append(el("p", { class: "x-statline", text: st.src === "fs" ? "No head-to-head in the Flashscore results file." : "No head-to-head on ESPN." }));
    var mot = motLine(m);
    box.append(el("p", { class: "x-label", text: "Motivation and rest" }), mot || el("p", { class: "x-statline", text: "No standings for this match." }));
    var I = intelOf(m);
    box.append(el("p", { class: "x-label", text: "Match intel" }), I ? intelFull(m, I) : el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No intel" })));
    box.append(el("p", { class: "fineprint", text: st.src === "fs" ? "Source: Flashscore results (exact scores). Each team's last 10 finished games in this competition; the Home or away column = the home side's home games and the away side's away games. 1H figures count only games with a known half-time score." : st.src === "pm" ? "Source: Polymarket results. Each team's last 10 resolved games in this competition; goals for/against are estimated from the result and goal-line markets." : "Each team's last 10 completed games in this competition, from ESPN; the Home or away column = the home side's home games and the away side's away games." }));
  }

  function renderList() {
    var box = document.getElementById("market-list");
    if (!box) return;
    renderSources();
    box.textContent = "";
    if (S.loading && !S.matches.length) { box.append(el("p", { class: "x-msg", text: "Loading matches…" })); return; }
    if (S.error && !S.matches.length) { box.append(el("p", { class: "x-msg x-msg--err", text: S.error })); return; }
    var tab = TABS.find(function (t) { return t.id === S.tab; });
    var vis = visible();
    var waiting = 0, priced = 0;
    pumpFH(vis);
    vis.forEach(function (m) {
      if (tab.types.some(function (t) { return t !== "ml" && t !== "dc"; }) && m.moreState !== "ok") { if (m.moreState === "loading" || m.moreState === "idle") waiting++; }
      var all = 0;
      tab.types.forEach(function (t) { all += legsOf(m, t).length; });
      if (all) priced++;
    });
    var top = topRows(vis, tab), rows = top.rows;
    var statsLoading = vis.filter(function (m) { return m.statsState === "loading"; }).length;
    var fhLoading = S.tab === "fh05" ? vis.filter(function (m) { return m.fhState === "loading" || fhCandidate(m); }).length : 0;
    box.append(el("p", { class: "x-statline" }, el("b", { text: "Top " + rows.length + " of " + top.passed + (top.passed === 1 ? " game" : " games") + " (shortlist)" }), " · ", RULES[S.tab]));
    var note = [];
    if (waiting) note.push("Goals and spread markets are still loading for " + waiting + (waiting === 1 ? " match." : " matches."));
    if (statsLoading) note.push("Stats are loading for " + statsLoading + (statsLoading === 1 ? " match" : " matches") + "; the shortlist may grow.");
    if (fhLoading) note.push("First-half data is loading for " + fhLoading + (fhLoading === 1 ? " match" : " matches") + ", two at a time.");
    if (note.length) box.append(el("p", { class: "x-msg", text: note.join(" ") }));
    if (!rows.length) { box.append(el("p", { class: "x-msg", text: !vis.length ? "No matches in this window and these leagues." : !priced ? "No prices found for this market in the selected window." : "No game passes the shortlist for this market right now." })); return; }
    var ol = el("ol", { class: "x-matches" });
    rows.forEach(function (r, i) {
      var m = r.m;
      ol.append(el("li", { class: "x-match" },
        el("div", { class: "x-match__top" },
          el("div", { class: "x-match__head" },
            m.icon ? el("img", { class: "x-league", src: m.icon, alt: "", loading: "lazy", decoding: "async", width: "28", height: "28", onerror: function (e) { e.target.remove(); } }) : null,
            el("p", { class: "x-match__title" }, CL.matchNode(m.title, m.teams), el("small", null, el("bdi", null, m.league.name), " · " + fmtT(m.time) + " · volume ", el("span", { class: "x-ltr", text: CL.money(Math.round(m.volume)) })))),
          el("span", { class: "x-rank", text: "#" + (i + 1) + " · confidence " + pct(r.score) })),
        el("div", { class: "x-legs" }, r.legs.map(legButton)),
        statLine(m, S.tab),
        intelBlock(m),
        m.stats ? detailBox(m) : null,
        el("div", { class: "links" }, el("a", { class: "btn", href: CL.pmUrl(m.league.code, m.slug), target: "_blank", rel: "noopener", text: "On Polymarket combos" }))));
    });
    box.append(ol);
  }

  /* ---------- Suggestions ---------- */
  function renderSuggestTypes() {
    var box = document.getElementById("suggest-types");
    box.textContent = "";
    ["fh05", "o15", "dc", "ml", "spread"].forEach(function (t) {
      var b = el("button", { type: "button", class: "x-toggle", "aria-pressed": String(S.suggestTypes.has(t)), text: CL.TYPES[t] });
      b.addEventListener("click", function () { S.suggestTypes.has(t) ? S.suggestTypes.delete(t) : S.suggestTypes.add(t); renderSuggestTypes(); });
      box.append(b);
    });
  }
  function renderMaxLegs() {
    var box = document.getElementById("suggest-max");
    if (!box) return;
    box.textContent = "";
    box.append(el("span", { class: "x-label", text: "Max legs" }));
    [2, 3, 4, 0].forEach(function (n) {
      var b = el("button", { type: "button", class: "x-toggle", "aria-pressed": String(S.maxLegs === n), text: n ? String(n) : "Any" });
      b.addEventListener("click", function () { S.maxLegs = n; S.maxLegsSet = true; renderMaxLegs(); });
      box.append(b);
    });
    box.append(el("span", { class: "x-label", style: "margin-inline-start:8px", text: "Types" }));
    [[true, "Mixed types"], [false, "Any types"]].forEach(function (o) {
      var b = el("button", { type: "button", class: "x-toggle", "aria-pressed": String(S.mixed === o[0]), title: o[0] ? "At most one leg per market type" : "Any market types, repeats allowed", text: o[1] });
      b.addEventListener("click", function () { S.mixed = o[0]; S.mixedSet = true; renderMaxLegs(); });
      box.append(b);
    });
  }
  /* The backtest's best combination becomes the default, unless the reader already picked. 0 = any. */
  CL.setMaxLegsDefault = function (n, mixed, poolAll) {
    if (n != null && !S.maxLegsSet) S.maxLegs = n;
    /* Types always default to Mixed; only the reader can switch to Any. */
    if (!S.mixedSet) S.mixed = true;
    /* The pool stays ≥75% unless the backtest found the unfiltered pool clearly better. */
    S.poolAll = !!poolAll;
    renderMaxLegs();
  };
  function suggest() {
    var msg = document.getElementById("suggest-msg"), out = document.getElementById("suggest-out");
    out.textContent = "";
    if (!S.matches.length) { msg.textContent = S.loading ? "Prices are still loading from Polymarket; try again in a moment." : "Prices need to load first: press \u201cRefresh prices\u201d."; return; }
    var vis = visible();
    var maxVol = Math.max.apply(null, vis.map(function (m) { return m.volume; }).concat([1]));
    var byMatch = {}, poolLegs = {};
    /* Every leg that passes the base shortlist rules at ≥75% calibrated (ML ≥65%), not only the tabs' top 10. */
    S.suggestTypes.forEach(function (t) {
      vis.forEach(function (m) {
        var ls = shortLegs(m, t, S.poolAll ? 0 : POOL_MIN);
        if (ls.length) poolLegs[m.slug] = (poolLegs[m.slug] || []).concat(ls);
      });
    });
    vis.forEach(function (m) {
      var legs = (poolLegs[m.slug] || []).slice();
      /* An edge past ±20 points usually means a stale price on a thin market. */
      legs = legs.filter(function (l) { return l.price >= 0.6 && l.price <= 0.95 && (l.edge == null || (l.edge > -0.08 && l.edge < 0.2)); });
      legs.forEach(function (l) {
        l.score = l.conf + (l.edge == null ? -0.03 : Math.max(-0.05, Math.min(0.1, l.edge)) * 0.6) + 0.04 * Math.log(1 + m.volume) / Math.log(1 + maxVol);
      });
      legs.sort(function (a, b) { return b.score - a.score; });
      if (legs.length) byMatch[m.slug] = legs;
    });
    /* One leg per match; each leg's odds come from its price, its value from the calibrated, adjusted stats probability. */
    var groups = [];
    Object.keys(byMatch).forEach(function (k) {
      var g = byMatch[k].filter(function (l) { return l.statP != null && l.adjP > 0; }).map(function (l) { return { cost: -Math.log(l.price), val: Math.log(l.adjP), l: l, t: CL.TYPE_GROUPS.indexOf(l.type) }; });
      if (g.length) groups.push(g);
    });
    var mixed = S.mixed, cap = mixed ? CL.MIXED_MAX : CL.ANY_LEGS;
    var n = S.maxLegs || cap, nLabel = (S.maxLegs ? "at most " + S.maxLegs + " legs" : "any number of legs (up to " + cap + ")") + (mixed ? ", one per market type" : ", any types");
    var poolTxt = S.poolAll ? "all shortlist legs, no probability floor (backtest: unfiltered pool clearly better)" : "shortlist legs ≥75% (ML ≥65%)";
    var btn = document.getElementById("suggest");
    btn.disabled = true;
    msg.textContent = "Searching " + groups.length + (groups.length === 1 ? " match…" : " matches…");
    CL.comboSearch(groups, { lo: Math.log(1.9), hi: Math.log(2.15), maxK: n, mixed: mixed }).then(function (job) {
      btn.disabled = false;
      var best = job.best(n);
      if (!best) { msg.textContent = "No combo at odds 1.90 to 2.15 with " + nLabel + " from " + poolTxt + " (" + groups.length + (groups.length === 1 ? " game" : " games") + " qualify). Allow more legs" + (mixed ? ", switch to Any types," : "") + " or widen the time window, leagues or leg types."; return; }
      var p = { legs: best.legs.map(function (x) { return x.l; }), prod: Math.exp(-best.cost), calP: Math.exp(best.val) };
      var pending = vis.filter(function (m) { return m.statsState === "loading" || m.moreState === "loading"; }).length;
      msg.textContent = "Best combo with " + nLabel + ", " + poolTxt + ": ";
      msg.append.apply(msg, chanceNodes(p.calP));
      if (pending) msg.append(" · " + pending + (pending === 1 ? " match is" : " matches are") + " still loading; try again shortly.");
      drawPicks([p]);
    });
  }
  /* Shown combo chance: the product of the legs' calibrated stats probabilities, unscaled. */
  function chanceNodes(calP) {
    return ["calibrated chance ", el("bdi", null, pct(calP))];
  }
  CL.comboChanceNodes = chanceNodes;
  function drawPicks(picks) {
    var out = document.getElementById("suggest-out");
    var L = CL.ladder();
    picks.forEach(function (p, n) {
      var odds = 1 / p.prod;
      var ul = el("ul");
      p.legs.forEach(function (l) {
        ul.append(el("li", null, el("span", { class: "x-legline" }, CL.pickNode(l), CL.matchNode(l.match, l.teams)), el("small", { class: "x-statline", style: "display:block" }, l.league + " · " + CL.TYPES[l.type] + " · price " + l.price.toFixed(2) + " · confidence " + pct(l.conf) + " · edge " + signed(l.edge)), el("small", { class: "x-why", style: "display:block", text: whyText(l) })));
      });
      var use = el("button", { type: "button", class: "x-cta", text: "Use" });
      use.addEventListener("click", function () { CL.setSlip(p.legs.map(function (l) { return Object.assign({}, l); })); document.getElementById("slip").scrollIntoView({ behavior: "smooth", block: "start" }); });
      out.append(el("div", null,
        el("h3", null, "Suggested combo · " + p.legs.length + " legs"),
        el("p", { class: "quote" }, "Odds ", el("bdi", null, odds.toFixed(2)), " · payout ", el("bdi", null, CL.money(L.stake * odds)), " · ", chanceNodes(p.calP)),
        ul,
        el("div", { class: "x-row", style: "margin-top:12px" }, use)));
    });
  }

  /* ---------- Wiring ---------- */
  function matchBySlug(slug) { for (var i = 0; i < S.matches.length; i++) if (S.matches[i].slug === slug) return S.matches[i]; return null; }
  /* True once Polymarket prices have loaded (or failed for good) and no visible match is still loading its stats. */
  function ready() {
    if (S.loading || (!S.stamp && !S.error)) return false;
    var fs = CL.fs;
    if (fs && (fs.state === "idle" || fs.state === "loading" || (fs.busy && fs.busy()))) return false;
    return !visible().some(function (m) { return m.statsState === "loading" || m.pmState === "loading"; });
  }
  CL._mk = { model: model, soon: soon, ready: ready, getJSON: getJSON, parseArr: parseArr, sim: sim, parseDate: parseDate, GAMMA: GAMMA, matchBySlug: matchBySlug };
  CL.onSlip = function () { renderList(); };
  CL.onData = function () { renderStamp(); renderList(); };
  function init() {
    renderTabs(); renderLeagues(); renderSuggestTypes(); renderMaxLegs();
    document.getElementById("refresh").addEventListener("click", loadEvents);
    document.getElementById("suggest").addEventListener("click", suggest);
    document.getElementById("league-all").addEventListener("click", function () { LEAGUES.forEach(function (l) { S.leagues.add(l.code); }); renderLeagues(); filtersChanged(); });
    document.getElementById("league-none").addEventListener("click", function () { S.leagues.clear(); renderLeagues(); filtersChanged(); });
    document.querySelectorAll("[data-win]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.win = Number(b.getAttribute("data-win"));
        document.querySelectorAll("[data-win]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        filtersChanged();
      });
    });
    loadEvents().then(function () { renderLeagues(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
