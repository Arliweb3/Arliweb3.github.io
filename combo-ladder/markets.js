/* Combo Ladder: live Polymarket prices and markets; every team stat, form, H2H, table and missing player from Flashscore (fsstats.js); FotMob fills missing players only where Flashscore lists none. */
(function () {
  var CL = (window.CL = window.CL || {});
  var el = CL.el, pct = CL.pct;
  var GAMMA = "https://gamma-api.polymarket.com/events";

  /* name, combo page code, extra event-slug prefixes */
  var LEAGUES = [
    ["Premier League", "epl", []], ["LaLiga", "laliga", ["lal"]], ["Bundesliga", "bundesliga", ["bun", "bl1"]],
    ["Serie A", "sea", []], ["Swiss Super League", "sui", ["ssl"]], ["Primeira Liga", "por", []],
    ["2. Bundesliga", "bl2", ["bun2"]], ["Eredivisie", "ere", []], ["LaLiga2", "es2", ["lal2"]],
    ["Belgium Pro League", "bel1", ["bel"]], ["Saudi Pro League", "spl", ["sau"]], ["Coupe de France", "cde", ["cdf"]],
    ["National League", "enl", []], ["Primera Nacional", "argpn", []], ["Süper Lig", "tur", []],
    ["CAF Champions League", "cafcl", []], ["National League South", "nls", []], ["Serie B", "itsb", ["serb"]],
    ["Scottish Premiership", "scop", ["spfl"]], ["Challenger Pro League", "bel2", []], ["League One", "el1", []],
    ["UAE Pro League", "uae1", ["uae"]], ["Turkey 1. Lig", "tur2", []], ["Israeli Premier League", "isr", []],
    ["Indian Super League", "isp", ["isl"]], ["Greece Super League", "gre1", ["gre"]], ["Azerbaijan Premier League", "aze1", ["aze"]],
    ["Women's Super League", "wsl", []], ["SuperLiga", "rou1", ["rou"]], ["Serie C", "serc", []],
    ["Indonesia Liga 1", "idn1", ["idn"]], ["NB I", "hun", []], ["A-League Men", "aus", []],
    ["League Two", "el2", []], ["Liga Nacional de Guatemala", "gtm", []], ["Primera Federación", "es3", []],
    ["3. Liga", "bl3", []], ["Women's Super League 2", "wsl2", []], ["Prva Liga", "hr1", ["cro"]],
    ["Egyptian Premier League", "egy1", ["egy"]], ["Thai League 1", "tha1", ["tha"]], ["Liga Portugal 2", "pt2", ["por2"]],
    ["Botola Pro", "mar1", ["mar"]], ["Greek Cup", "grc", []], ["Supercoppa Italiana", "isc", []],
    ["Indonesia Liga 2", "idn2", []],
  ].map(function (a) { return { name: a[0], code: a[1], prefixes: [a[1]].concat(a[2]), norm: norm(a[0]).replace(/ /g, "") }; });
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
    matches: [], loading: false, error: "", stamp: null, win: "today",
    leagues: new Set(LEAGUES.map(function (l) { return l.code; })),
    tab: "goals", suggestTypes: new Set(["fh05", "o15", "dc", "ml", "spread"]), maxLegs: 2, maxLegsSet: false, mixed: true, mixedSet: false,
    shown: 15, relaxed: false, leagueQuery: "", showZeroLeagues: false,
  };
  CL.state = S;
  var cache = { json: new Map() };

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
          applyEvents(all); renderLeagues(); done();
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
          S.error = "Couldn't fetch matches from Polymarket (" + S.pmErr + "). Press \u201cRefresh prices\u201d to try again.";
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
        stats: old[slug] ? old[slug].stats : null, statsState: old[slug] ? old[slug].statsState : null,
        teams: teamsOf(ev, parts[0].trim(), parts[1].trim()), icon: CL.safeUrl(ev.icon),
      };
      CL.registerTeam(m.home, m.teams.home);
      CL.registerTeam(m.away, m.teams.away);
      if (m.statsState === "loading") m.statsState = null;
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
    function leg(key, pick, price, sp, side, api, sp31) {
      if (!priceOK(price)) return;
      out.push({ key: m.slug + ":" + key, slug: m.slug, code: code, match: m.title, teams: m.teams, league: m.league.name, type: type, pick: pick, price: price, statP: sp == null ? null : sp, statP31: sp31 == null ? (sp == null ? null : sp) : sp31, side: side || null, api: api || null });
    }
    var P = m.stats && m.stats.p, V = P && P.v31;
    if (type === "ml") {
      if (ml.home) leg("ml-h", m.home + " to win", ml.home.yes, P && P.home, "home", ["home"], V && V.home);
      if (ml.away) leg("ml-a", m.away + " to win", ml.away.yes, P && P.away, "away", ["away"], V && V.away);
    } else if (type === "dc") {
      if (ml.away) leg("dc-1x", "1X: " + m.home + " or draw", ml.away.no, P && 1 - P.away, "home", ["home", "draw"], V && 1 - V.away);
      if (ml.home) leg("dc-x2", "X2: " + m.away + " or draw", ml.home.no, P && 1 - P.home, "away", ["away", "draw"], V && 1 - V.home);
      if (ml.draw) leg("dc-12", "12: " + m.home + " or " + m.away, ml.draw.no, P && 1 - P.draw, null, ["home", "away"], V && 1 - V.draw);
    } else if (mo) {
      if (type === "fh05" && mo.fh05 != null) leg("fh05", "1H Over 0.5", mo.fh05, P && P.fh05, "goals", null, V && V.fh05);
      if (type === "o15" && mo.o15 != null) leg("o15", "Over 1.5 goals", mo.o15, P && P.o15, "goals", null, V && V.o15);
      if (type === "spread") mo.spreads.forEach(function (s) {
        leg("sp-" + s.side + "-" + s.line, (s.side === "home" ? m.home : m.away) + " " + fmtLine(s.line), s.price, P && P.spread(s.side, s.line), s.side, null, V && V.spread(s.side, s.line));
      });
    }
    out.forEach(function (l) { adjustLeg(m, l); });
    return out;
  }

  /* ---------- Missing players (Flashscore match page, missing.json via fsstats.js) ---------- */
  /* { home: [...], away: [...], at, src } from Flashscore, or from FotMob where Flashscore lists nobody; null otherwise. "Inactive" (and FotMob "Doubtful"/"Day to day") entries are listed but never counted. */
  function missingOf(m) { return CL.fs && CL.fs.missingFor ? CL.fs.missingFor(m) : null; }
  function counted(x) { return !x.inactive && !x.doubt; }

  /* ---------- Confirmed lineups (live, Cloudflare worker combo-lineups → Flashscore match page) ---------- */
  /* Flashscore publishes the official XIs about an hour before kickoff; the daily data refresh is too early for that, so the
     page asks the worker live. Games kicking off within 90 min are (re)checked on load and every 5 min while unconfirmed;
     other games only when their card is shown and kickoff is within 3 h. A failed or slow worker just means no lineups. */
  var LU_URL = "https://combo-lineups.hamdam.workers.dev/lineups";
  var LU = {}, LU_SOON = 90 * 60e3, LU_NEAR = 3 * 3600e3, LU_AGAIN = 5 * 60e3, LU_ERR_AGAIN = 10 * 60e3;
  var LU_WIN = 1, LU_WIN_MAX = 6, LU_OVER = 0.5, LU_OVER_MAX = 5;
  function luKey(m) { return m.slug; }
  function luNorm(s) { return norm(s || "").replace(/ /g, ""); }
  function luWanted(m) {
    if (!CL.fs || !CL.fs.is || !CL.fs.is(m) || !m._fs || !m._fs.home || !m._fs.away) return 0;
    var dt = m.time - Date.now();
    if (dt < -150 * 60e3) return 0;          // long finished: nothing to adjust
    return dt <= LU_SOON ? 2 : dt <= LU_NEAR ? 1 : 0;
  }
  function luFetch(m, cb) {
    var k = luKey(m), e = LU[k], now = Date.now();
    if (e && (e.state === "loading" || (e.state === "ok" && e.data && e.data.confirmed) || now - e.t < (e.state === "err" ? LU_ERR_AGAIN : LU_AGAIN))) return;
    var r = m._fs, ev = CL.fs.fsEventFor ? CL.fs.fsEventFor(m) : null;
    var q = "code=" + encodeURIComponent(m.league.code) + "&home=" + encodeURIComponent(r.home) + "&away=" + encodeURIComponent(r.away) + "&ts=" + Math.round(m.time.getTime() / 1000);
    if (ev && ev.id) q += "&id=" + encodeURIComponent(ev.id);
    var prev = e && e.data;
    LU[k] = { state: "loading", t: now, data: prev || null };
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var to = setTimeout(function () { if (ctl) ctl.abort(); }, 15000);
    fetch(LU_URL + "?" + q, { signal: ctl ? ctl.signal : undefined }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: "HTTP " + res.status }; });
    }).then(function (j) {
      if (!j || !j.ok) throw new Error(j && j.error ? j.error : "no answer");
      LU[k] = { state: "ok", t: Date.now(), data: j };
      /* Re-render (which closes open panels) only when something the page shows changed. */
      if (j.confirmed && !(prev && prev.confirmed)) soon();
      else if (cb) cb();
      else if (!prev) soon();
    }).catch(function (err) {
      LU[k] = { state: "err", t: Date.now(), data: prev || null, err: err && err.name === "AbortError" ? "timed out" : String(err && err.message || err) };
      if (cb) cb(); else if (!prev) soon();
    }).finally(function () { clearTimeout(to); });
  }
  /* Automatic checks only for games kicking off within 90 min; the 90 min–3 h ones when their Full stats are opened. */
  function luMaybe(m) { if (luWanted(m) === 2) luFetch(m); }
  setInterval(function () { try { visible().forEach(luMaybe); } catch (e) {} }, LU_AGAIN + 5000);
  /* The worker's answer turned to this card's home/away: { state, err, at, confirmed, stage, url, home:{formation, xi, benched, usual}, away }. */
  function lineupOf(m) {
    var e = LU[luKey(m)];
    if (!e) return null;
    var out = { state: e.state, err: e.err || "", at: e.data ? K_parseDate(e.data.fetchedAt) : null };
    var d = e.data;
    if (!d || !d.home || !d.away) return out;
    var r = m._fs || {}, flip = luNorm(d.home.team) === luNorm(r.away) || luNorm(d.away.team) === luNorm(r.home);
    if (luNorm(d.home.team) === luNorm(r.home) || luNorm(d.away.team) === luNorm(r.away)) flip = false;
    out.confirmed = !!d.confirmed; out.stage = d.stage; out.url = d.url;
    out.home = flip ? d.away : d.home; out.away = flip ? d.home : d.away;
    return out;
  }
  function K_parseDate(s) { var d = s ? new Date(s) : null; return d && !isNaN(d) ? d : null; }
  /* Is this player already on the game's missing-players list (Flashscore id flag from the worker, or the same surname in the page's list)? */
  function luOnList(p, list) {
    if (p.missingList) return true;
    var sur = norm(String(p.name || "").replace(/\s+[A-Z]\.(\s*[A-Z]\.)*$/, "")).split(" ").filter(function (w) { return w.length > 2; });
    if (!sur.length) return false;
    return (list || []).some(function (x) { var n = " " + norm(x.player) + " "; return sur.every(function (w) { return n.indexOf(" " + w + " ") >= 0; }); });
  }
  /* Regular starters (started 60%+ of the team's last league games on Flashscore) who are not in the confirmed XI and not
     already on the missing-players list. [] until the XI is confirmed. */
  function luAbsent(m, side, L, M) {
    if (!L || !L.confirmed || !L[side] || !Array.isArray(L[side].benched)) return [];
    return L[side].benched.filter(function (p) { return !luOnList(p, M ? M[side] : null); });
  }
  /* ---------- Motivation (Flashscore table and its zones) and rest (Flashscore results) ---------- */
  var CUP_RE = /\bcup\b|coupe|copa|pokal|coppa|champions league|super ?cup|supercoppa|trophy/i;
  var TOP_RE = /promot|champions|qualif|title|play-off/i, DROP_RE = /relegat/i;
  function fsTable(m) { return CL.fs && CL.fs.tableFor ? CL.fs.tableFor(m) : null; }
  function tableStamp(W) { return W && W.stamp ? W.stamp : ""; }
  function zoneOf(r) { var z = r.zone || ""; return DROP_RE.test(z) ? "drop" : TOP_RE.test(z) ? "top" : ""; }
  /* Second tier and below: the race at the top is for promotion, not a title. */
  var LOWER_TIER = { bl2: 1, es2: 1, itsb: 1, el1: 1, el2: 1, tur2: 1, argpn: 1, pt2: 1, idn2: 1, bel2: 1, bl3: 1, es3: 1, serc: 1, wsl2: 1, enl: 1, nls: 1 };
  function lowerTier(m) { return !!(m && m.league && LOWER_TIER[m.league.code]); }
  function tableMotivation(W, row, m) {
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
    best.tbl = true;
    best.score = Math.round(Math.max(0, Math.min(100, best.score)));
    return best;
  }
  function motivationOf(m, side) {
    if (CUP_RE.test(m.league.name)) return { label: "Cup knockout", score: 90, note: "cup competition" };
    var W = fsTable(m);
    return W && W[side] ? tableMotivation(W, W[side], m) : null;
  }
  function restOf(m, side) {
    var t = m.stats && m.stats[side];
    if (!t || !t.last.length) return null;
    var past = t.last.filter(function (g) { return g.date < m.time; });
    var g = past[past.length - 1];
    return g ? (m.time - g.date) / 86400e3 : null;
  }

  /* ---------- Sharp price for one leg from odds.json (fair 1X2 + over 2.5); goals lines and spreads from a Poisson fit. ---------- */
  var SHARP_W = 0.75;
  function sharpLam(g) {
    if (g._lam !== undefined) return g._lam;
    if (!(g.o25 > 0)) return (g._lam = null);
    var best = null;
    function st(lh, la) { var h = 0, a = 0, o = 0; for (var i = 0; i <= 10; i++) for (var j = 0; j <= 10; j++) { var q = pois(lh, i) * pois(la, j); if (i > j) h += q; else if (j > i) a += q; if (i + j >= 3) o += q; } return (h - g.h) * (h - g.h) + (a - g.a) * (a - g.a) + (o - g.o25) * (o - g.o25); }
    for (var lh = 0.2; lh <= 4; lh += 0.1) for (var la = 0.1; la <= 3.5; la += 0.1) { var e = st(lh, la); if (!best || e < best[0]) best = [e, lh, la]; }
    var b0 = best;
    for (var lh2 = b0[1] - 0.1; lh2 <= b0[1] + 0.1; lh2 += 0.02) for (var la2 = b0[2] - 0.1; la2 <= b0[2] + 0.1; la2 += 0.02) { if (lh2 <= 0 || la2 <= 0) continue; var e2 = st(lh2, la2); if (e2 < best[0]) best = [e2, lh2, la2]; }
    return (g._lam = { lh: best[1], la: best[2] });
  }
  function sharpOf(m, l) {
    var g = CL.fs && CL.fs.oddsFor ? CL.fs.oddsFor(m) : null;
    if (!g) return null;
    var k = l.key.slice(m.slug.length + 1);
    if (k === "ml-h") return g.h; if (k === "ml-a") return g.a;
    if (k === "dc-1x") return 1 - g.a; if (k === "dc-x2") return 1 - g.h; if (k === "dc-12") return 1 - g.d;
    var L = sharpLam(g);
    if (!L) return null;
    if (k === "o15") return 1 - pois(L.lh + L.la, 0) - pois(L.lh + L.la, 1);
    if (k === "fh05") return 1 - Math.exp(-(L.lh + L.la) * 0.44);
    var sm = /^sp-(home|away)-(-?[0-9.]+)$/.exec(k);
    if (sm) { var side = sm[1], line = +sm[2], s = 0; for (var i = 0; i <= 10; i++) for (var j = 0; j <= 10; j++) { var mg = side === "home" ? i - j : j - i; if (mg + line > 0) s += pois(L.lh, i) * pois(L.la, j); } return s; }
    return null;
  }
  function fmtPts(x) { return (x >= 0 ? "+" : "−") + (Math.round(Math.abs(x) * 10) / 10) + " pts"; }
  /* Small, bounded nudges to the stats probability; each one is listed in l.why. */
  function adjustLeg(m, l) {
    if (CL.bt && CL.bt.shrink) CL.bt.shrink(l);
    var M = missingOf(m), L = lineupOf(m), why = [], p = l.statP != null ? l.statP : l.price;
    var pts = 0;
    var outs = function (s) { return M ? M[s].filter(counted).length : 0; };
    if (l.side === "home" || l.side === "away") {
      var k = outs(l.side);
      if (k) { var d = -Math.min(8, 1.5 * k); pts += d; why.push(k + " missing " + fmtPts(d)); }
      var mh = motivationOf(m, "home"), ma = motivationOf(m, "away");
      if (mh && ma) {
        var g = Math.max(-3, Math.min(3, (mh.score - ma.score) / 50 * 3)) * (l.side === "home" ? 1 : -1);
        g = Math.round(g * 10) / 10;
        if (Math.abs(g) >= 0.5) { pts += g; why.push("motivation " + fmtPts(g)); }
      }
      var r = restOf(m, l.side);
      if (r != null && r < 3) { pts -= 2; why.push("fatigue " + fmtPts(-2)); }
      var la = luAbsent(m, l.side, L, M).length;
      if (la) { var d3 = -Math.min(LU_WIN_MAX, LU_WIN * la); pts += d3; why.push("confirmed XI: " + la + " regular starter" + (la === 1 ? "" : "s") + " out " + fmtPts(d3) + " (untested size)"); }
    } else if (l.side === "goals") {
      var k2 = outs("home") + outs("away");
      if (k2) { var d2 = -Math.min(8, 0.75 * k2); pts += d2; why.push(k2 + " missing across both teams " + fmtPts(d2)); }
      var lb = luAbsent(m, "home", L, M).length + luAbsent(m, "away", L, M).length;
      if (lb) { var d4 = -Math.min(LU_OVER_MAX, LU_OVER * lb); pts += d4; why.push("confirmed XIs: " + lb + " regular starter" + (lb === 1 ? "" : "s") + " out across both teams " + fmtPts(d4) + " (untested size)"); }
    }
    var p31 = l.statP31 != null ? Math.max(0.02, Math.min(0.98, l.statP31 + pts / 100)) : null;
    p = Math.max(0.02, Math.min(0.98, p + pts / 100));
    l.adjP = p;
    l.why = why;
    l.hasMissing = !!M;
    /* Confidence = the tab's tested blend of the adjusted stats probability with the live price (MODEL.md). */
    var wm = l.statP == null ? 0 : BLEND_W[l.type] != null ? BLEND_W[l.type] : 0.5;
    /* Tabs: price = 25% Polymarket + 75% the sharp/consensus price where odds.json has the game (tested on Betfair vs bookmaker
       averages, MODEL.md); otherwise Polymarket alone. Payout and odds always use the Polymarket price. */
    var sh = sharpOf(m, l);
    l.sharp = sh;
    l.fair = sh == null ? l.price : SHARP_W * sh + (1 - SHARP_W) * l.price;
    l.conf = wm * p + (1 - wm) * l.fair;
    l.edge = l.statP == null ? null : p - l.price;
    /* Suggest: v31 numbers and the Polymarket price, exactly as v31. */
    l.conf31 = l.statP31 == null ? l.conf : wm * p31 + (1 - wm) * l.price;
    l.edge31 = l.statP31 == null ? l.edge : p31 - l.price;
  }
  function whyText(l) {
    var base = l.statP != null ? "stats " + pct(l.statP) : "price " + pct(l.price);
    var bw = l.statP != null && BLEND_W[l.type] != null ? " · confidence " + pct(l.conf) + " = " + Math.round(BLEND_W[l.type] * 100) + "% stats + " + Math.round((1 - BLEND_W[l.type]) * 100) + "% price" + (l.sharp != null ? " (price " + pct(l.fair) + " = 75% sharp " + pct(l.sharp) + " + 25% Polymarket)" : "") : "";
    if (l.calib) base += " (calibrated ×" + l.calib.f.toFixed(2) + " from " + pct(l.calib.raw) + ", backtest)";
    if (!l.why || !l.why.length) return "Why: " + base + ", no adjustments" + (l.hasMissing ? "" : " · no missing-players list") + bw;
    return "Why: " + base + " → " + pct(l.adjP) + " · " + l.why.join(" · ") + bw;
  }
  CL.legsOf = legsOf;

  /* ---------- Shortlist: only legs that pass every rule ---------- */
  /* v29, tuned per tab on a walk-forward test (MODEL.md): model weight in the confidence blend with the live price,
     the confidence a tab needs, and whether stats and price must each clear it too ("agree"). */
  var BLEND_W = { fh05: 0.5, o15: 0.2, dc: 0.1, ml: 0.1, spread: 0.2 };
  var TAB_T = { fh05: 0.75, o15: 0.85, dc: 0.85, ml: 0.65, spread: 0.9 };
  var AGREE = { fh05: true, spread: true };
  var RULE_BASE = "both teams 6+ real games (Flashscore results).";
  var TOP_N = 10, RULE_TOP = " Odds 1.15 or higher only. Only the " + TOP_N + " best games by confidence are kept.";
  function ruleFor(t) {
    var agree = AGREE[t] ? ", stats ≥ " + Math.round(TAB_T[t] * 100) + "% and price ≥ " + Math.round(Math.min(TAB_T[t], 1 / 1.15) * 100) + "%" : "";
    return "Rule: confidence (" + Math.round(BLEND_W[t] * 100) + "% stats + " + Math.round((1 - BLEND_W[t]) * 100) + "% price) ≥ " + Math.round(TAB_T[t] * 100) + "%" + agree + ", ";
  }
  var RULES = {
    fh05: ruleFor("fh05") + "real first-half data, " + RULE_BASE + RULE_TOP,
    goals: ruleFor("o15") + RULE_BASE + RULE_TOP,
    dc: ruleFor("dc") + RULE_BASE + RULE_TOP,
    ml: ruleFor("ml") + RULE_BASE + RULE_TOP,
    spread: ruleFor("spread") + RULE_BASE + " At most the 2 best lines per game." + RULE_TOP,
  };
  function realStats(m) {
    var st = m.stats;
    return !!(st && st.p && st.home.all && st.away.all && st.home.all.n >= 6 && st.away.all.n >= 6);
  }
  /* Tabs: each tab's own rule. Suggestion pool: every leg with confidence ≥ 60% under the same base rules; min 0 = no floor. */
  var POOL_MIN = 0.6, MIN_TAB_ODDS = 1.15;
  function passLeg(m, l, min) {
    if (!realStats(m) || l.statP == null || l.edge == null) return false;
    if (l.type === "fh05" && m.stats.p.fhSource !== "data") return false;
    if (min === 0) return true;
    if (min != null) return l.conf31 >= min - 1e-9;  /* Suggest pool: v31 confidence */
    /* v39: tabs show only legs at odds 1.15 or higher (user request 2026-12-29). */
    if (1 / l.price < MIN_TAB_ODDS - 1e-9) return false;
    var t = TAB_T[l.type];
    if (l.conf < t - 1e-9) return false;
    /* v47: the agree price floor is capped by the odds floor — at odds 1.15 the price can be at most 86.9%,
       so spread's old "price >= 90%" could never pass together with "odds >= 1.15". */
    var priceFloor = Math.min(t, 1 / MIN_TAB_ODDS);
    return !AGREE[l.type] || (l.adjP >= t - 1e-9 && l.price >= priceFloor - 1e-9);
  }
  function shortLegs(m, type, min) {
    var legs = legsOf(m, type).filter(function (l) { return passLeg(m, l, min); });
    legs.sort(function (a, b) { return b.conf - a.conf; });
    return type === "spread" ? legs.slice(0, 2) : legs;
  }
  CL.shortLegs = shortLegs;
  /* A tab's top list: games that pass, ranked by their best leg's confidence, cut to TOP_N. */
  /* v35: legs of the last suggested combo also show in their market's tab, marked "Combo pick", pinned on top. */
  function isComboKey(key) { return !!(CL.lastSuggest && CL.lastSuggest.legs.some(function (l) { return l.key === key; })); }
  /* v47 relaxed view: the best real legs available (stats + price, confidence >= 55%, odds >= 1.10),
       clearly labelled as below the shortlist bar. Never invents prices. */
  function relaxedLegs(m, type) {
    var legs = legsOf(m, type).filter(function (l) {
      return realStats(m) && l.statP != null && (l.type !== "fh05" || m.stats.p.fhSource === "data") && l.conf >= 0.55 && 1 / l.price >= 1.10;
    });
    legs.sort(function (a, b) { return b.conf - a.conf; });
    return legs.slice(0, 2);
  }
  function topRows(vis, tab) {
    var rows = [], pinned = [];
    var combo = CL.lastSuggest ? CL.lastSuggest.legs : [];
    vis.forEach(function (m) {
      var legs = [];
      tab.types.forEach(function (t) { legs = legs.concat(S.relaxed ? relaxedLegs(m, t) : shortLegs(m, t)); });
      var extra = [];
      combo.forEach(function (c) {
        if (c.slug !== m.slug || tab.types.indexOf(c.type) < 0) return;
        if (legs.some(function (l) { return l.key === c.key; })) return;
        var f = legsOf(m, c.type).find(function (l) { return l.key === c.key; });
        extra.push(f || c);
      });
      if (!legs.length && !extra.length) return;
      legs.sort(function (a, b) { return b.conf - a.conf; });
      var hasCombo = extra.length > 0 || legs.some(function (l) { return isComboKey(l.key); });
      legs = extra.concat(legs);
      var row = { m: m, legs: legs, score: Math.max.apply(null, legs.map(function (l) { return l.conf || 0; })), combo: hasCombo };
      (hasCombo ? pinned : rows).push(row);
    });
    rows.sort(function (a, b) { return b.score - a.score; });
    return { rows: pinned.concat(rows.slice(0, TOP_N)), passed: rows.length + pinned.length };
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

  var dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" });
  /* v39: kickoff from Flashscore when it knows the game (fixes rescheduled games Polymarket still lists at the old time). */
  function fixTime(m) {
    if (m._tfix || !CL.fs || !CL.fs.fsTimeFor) return;
    var ts = CL.fs.fsTimeFor(m);
    if (ts == null) return;
    m._tfix = true;
    if (!m._pmTime) m._pmTime = m.time;
    if (Math.abs(ts * 1000 - m.time.getTime()) >= 60e3) { m.time = new Date(ts * 1000); m.end = new Date(m.time.getTime() + 2.5 * 3600e3); }
  }
  function visible() {
    /* v34: window is a Tehran calendar day: today, tomorrow or both. */
    S.matches.forEach(fixTime);
    var now = Date.now();
    var dk = function (t) { return dayFmt.format(new Date(t)); };
    var today = dk(now), tomorrow = dk(now + 86400e3);
    if (dk(now + 86400e3) === today) tomorrow = dk(now + 2 * 86400e3);
    return S.matches.filter(function (m) {
      var t = m.time.getTime();
      if (!(S.leagues.has(m.league.code) && t > now)) return false; /* live games excluded (v31) */
      var d = dk(t);
      if (S.win === "today") return d === today;
      if (S.win === "tomorrow") return d === tomorrow;
      return d === today || d === tomorrow;
    });
  }

  function pois(l, k) { var p = Math.exp(-l); for (var i = 1; i <= k; i++) p *= l / i; return p; }
  /* v28 form model (last 10 + venue 10 frequencies blended with Poisson). Kept for the spread blend and as the fallback. */
  function oldModel(m) {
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
  /* v29 model, chosen per market by a walk-forward test on Flashscore results (eval/, MODEL.md):
     per-league team ratings (clmodel.js), one setting per market; spread = 75% ratings + 25% the v28 form model. */
  var FIT_CFG = {
    o15: { xi: 0, k: 24, kFh: 24, rho: -0.08 },
    mldc: { xi: 0, k: 4, kFh: 4, rho: -0.08 },
    sp: { xi: 0.01, k: 8, kFh: 8, rho: 0 },
    fh: { xi: 0, k: 12, kFh: 12, rho: 0 },
  };
  var SP_OLD = 0.25;
  /* v32 (MODEL.md, eval2/): the same ratings fitted on hist.json — whole current season + previous season (time decay,
     no season cut-off) and FotMob xG blended into the goals where present. Chosen per market on a 2025-07..2026-02 tune
     window, checked on 2026-03..2026-12 (16k matches). Used for the stats probability and the tabs; Suggest keeps v31 (below). */
  var FIT32 = {
    goals: { xi: 0.002, k: 48, kFh: 48, rho: -0.05, rhoFh: 0, ps: 1, maxBack: 1, wx: 0.7 },  /* O1.5 and 1H O0.5 */
    mldc: { xi: 0.003, k: 4, kFh: 4, rho: -0.05, ps: 1, maxBack: 1, wx: 0.4 },
    sp: { xi: 0.002, k: 8, kFh: 8, rho: 0, ps: 1, maxBack: 1, wx: 0.4 },
  };
  CL.fitAll32 = function (games, T) {
    var M = window.CLModel, out = {};
    if (!M) return null;
    Object.keys(FIT32).forEach(function (k) { out[k] = M.fitLeague(games, T, Object.assign({}, M.DEF, FIT32[k])); });
    return out;
  };
  /* games: [{t, home, away, hf, af, hh, ah}] finished before T. */
  CL.fitAll = function (games, T) {
    var M = window.CLModel, out = {};
    if (!M) return null;
    Object.keys(FIT_CFG).forEach(function (k) { out[k] = M.fitLeague(games, T, Object.assign({}, M.DEF, FIT_CFG[k])); });
    return out;
  };
  /* m.stats + either m._fits/m._names (backtest) or the Flashscore league fit and resolved names (live). */
  function model(m) {
    var P = oldModel(m), M = window.CLModel;
    P.fh05 = null; P.fhSource = "est"; P.model = "v28";
    var fits = m._fits, names = m._names;
    if (!fits && CL.fs && CL.fs.fitsFor && m.league && m._fs) { fits = CL.fs.fitsFor(m.league.code); names = [m._fs.home, m._fs.away]; }
    if (!M || !fits || !names || !names[0] || !names[1]) { P.fh05 = P.fhEst; return P; }
    var a = M.predict(fits.o15, names[0], names[1]), b = M.predict(fits.mldc, names[0], names[1]), c = M.predict(fits.sp, names[0], names[1]), f = M.predict(fits.fh, names[0], names[1]);
    if (a) P.o15 = a.o15;
    if (b) { P.home = b.home; P.draw = b.draw; P.away = b.away; P.lh = b.lh; P.la = b.la; P.model = "v29"; }
    if (c) { var old = P.spread; P.spread = function (side, line) { return SP_OLD * old(side, line) + (1 - SP_OLD) * c.spread(side, line); }; }
    if (f && f.fh05 != null) { P.fh05 = f.fh05; P.fhSource = "data"; } else P.fh05 = P.fhEst;
    /* v31 numbers stay on P.v31: the Suggest combo search keeps using them (v32 did not improve combos, MODEL.md). */
    P.v31 = { home: P.home, draw: P.draw, away: P.away, o15: P.o15, fh05: P.fhSource === "data" ? P.fh05 : null, spread: P.spread };
    var h32 = !m._fits && CL.fs && CL.fs.histFitsFor && m.league ? CL.fs.histFitsFor(m.league.code) : null;
    if (h32 && M) {
      var g2 = M.predict(h32.goals, names[0], names[1]), b2 = M.predict(h32.mldc, names[0], names[1]), c2 = M.predict(h32.sp, names[0], names[1]);
      if (g2) { P.o15 = g2.o15; if (g2.fh05 != null && P.fhSource === "data") P.fh05 = g2.fh05; }
      if (b2) { P.home = b2.home; P.draw = b2.draw; P.away = b2.away; P.lh = b2.lh; P.la = b2.la; P.model = "v32"; }
      if (c2) P.spread = c2.spread;
    }
    return P;
  }

  /* Stats come only from Flashscore results (fsstats.js); a match Flashscore doesn't cover has none and never reaches the tabs or suggestions. */
  function loadStats(m) {
    if (!CL.fs) { m.statsState = "none"; return; }
    if (CL.fs.apply(m)) return;
    var st = CL.fs.state;
    m.statsState = st === "idle" || st === "loading" ? "loading" : CL.fs.busy && CL.fs.busy() ? null : "none";
  }
  function loadStatsAll() { visible().forEach(loadStats); }
  function loadDetail(m, box) { if (m.stats) drawDetail(m, box); }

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
    n.textContent = S.stamp ? "Prices updated " + sFmt.format(S.stamp) + " Tehran · " + nv + (nv === 1 ? " game" : " games") + " in this window" : "";
    renderSources();
  }

  /* Data sources: Flashscore results, Polymarket prices and Flashscore missing players, with the real error and a Retry. */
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
    if (CL.fs && CL.fs.histRow) rows.push(CL.fs.histRow(vis, srcRow));
    if (CL.fs && CL.fs.oddsRow) rows.push(CL.fs.oddsRow(vis, srcRow));
    if (CL.fs && CL.fs.missingRow) rows.push(CL.fs.missingRow(vis, srcRow));
    if (CL.fs && CL.fs.fotmobRow) rows.push(CL.fs.fotmobRow(vis, srcRow));
    box.textContent = "";
    box.append(el("ul", { class: "x-sources", "aria-live": "polite" }, rows));
  }

  function renderLeagues() {
    var box = document.getElementById("league-list");
    box.textContent = "";
    var counts = {};
    S.matches.forEach(function (m) { counts[m.league.code] = (counts[m.league.code] || 0) + 1; });
    var q = norm(S.leagueQuery || "");
    var list = LEAGUES.slice().sort(function (a, b) { return (counts[b.code] || 0) - (counts[a.code] || 0) || a.name.localeCompare(b.name); });
    var shown = 0;
    list.forEach(function (l) {
      var c = counts[l.code] || 0;
      if (q && norm(l.name).indexOf(q) < 0) return;
      if (!c && !S.showZeroLeagues && !q && S.matches.length) return;
      shown++;
      var cb = el("input", { type: "checkbox" });
      cb.checked = S.leagues.has(l.code);
      cb.addEventListener("change", function () { cb.checked ? S.leagues.add(l.code) : S.leagues.delete(l.code); filtersChanged(); });
      box.append(el("label", { class: c ? "" : "x-league--zero" }, cb, el("bdi", null, l.name),
        el("span", { class: "pill", text: c ? String(c) : "0", title: c ? c + " upcoming games loaded" : "No upcoming games loaded" })));
    });
    if (!shown) box.append(el("p", { class: "x-msg", text: "No league matches that search." }));
    document.getElementById("league-count").textContent = S.leagues.size + " of " + LEAGUES.length;
  }
  function filtersChanged() {
    S.shown = 15; S.relaxed = false;
    document.getElementById("league-count").textContent = S.leagues.size + " of " + LEAGUES.length;
    renderStamp(); renderList(); loadStatsAll();
  }

  function renderTabs() {
    var box = document.getElementById("tabs");
    box.textContent = "";
    TABS.forEach(function (t) {
      var b = el("button", { type: "button", role: "tab", class: "x-toggle", "aria-selected": String(S.tab === t.id), text: t.label });
      b.addEventListener("click", function () { S.tab = t.id; S.shown = 15; S.relaxed = false; renderTabs(); renderList(); });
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
        l.calib ? el("span", { class: "chip", text: "calibrated" }) : null,
        isComboKey(l.key) ? el("span", { class: "chip x-combo-chip", text: "Combo pick · " + pct(l.conf31 != null ? l.conf31 : l.conf) }) : null),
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
    if (!st && (m.statsState === "loading" || m.statsState == null)) return el("p", { class: "x-statline", text: "Loading Flashscore stats…" });
    if (!st) return el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No stats" }), " Not in the Flashscore results file");
    var H = st.home.all, A = st.away.all, P = st.p;
    var parts = [];
    function pair(label, hv, av) { parts.push(el("span", null, label + ": ", el("b", { class: "x-ltr", text: hv }), " / ", el("b", { class: "x-ltr", text: av }), "   ")); }
    if (tab === "fh05") {
      if (st.home.fh && st.away.fh) pair("1H goal", st.home.fh.n ? pct(st.home.fh.k / st.home.fh.n) : "—", st.away.fh.n ? pct(st.away.fh.k / st.away.fh.n) : "—");
      else parts.push(el("span", null, "1H goal (est., no half-time scores): ", el("b", { class: "x-ltr", text: pct(P.fhEst) }), "   "));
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
    var p = el("p", { class: "x-statline" }, el("span", { class: "x-label", text: "Home / away · last " + H.n + " and " + A.n + " games · Source: Flashscore: " }), parts);
    return p;
  }

  var iFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  function missStampText(M) {
    return "Missing players: " + (M && M.src ? M.src : "Flashscore") + (M && M.src === "FotMob" ? " (Flashscore lists nobody for this match)" : "") + " · updated " + (M && M.at ? iFmt.format(M.at) + " Tehran" : "—");
  }
  function injCount(list) {
    var o = list.filter(counted).length, q = list.filter(function (x) { return x.inactive; }).length, dq = list.filter(function (x) { return x.doubt; }).length;
    return list.length ? o + " missing" + (q ? ", " + q + " inactive" : "") + (dq ? ", " + dq + " doubtful" : "") : "none listed";
  }
  function motLine(m) {
    var mh = motivationOf(m, "home"), ma = motivationOf(m, "away");
    var rh = restOf(m, "home"), ra = restOf(m, "away");
    if (!mh && !ma && rh == null && ra == null) return null;
    function one(name, mo, r, t) {
      return el("span", null, CL.team(name, t), ": ",
        mo ? el("b", null, mo.label + " " + mo.score) : "—",
        mo && mo.tbl ? el("small", null, " (" + mo.note + ")") : null,
        r != null ? " · rest " + Math.floor(r) + " d" : "",
        r != null && r < 3 ? el("span", { class: "chip", text: "Fatigue" }) : null);
    }
    var wk = (mh && mh.tbl) || (ma && ma.tbl);
    return el("p", { class: "x-statline x-row" }, el("span", { class: "x-label", text: "Motivation (0–100)" }), one(m.home, mh, rh, m.teams.home), one(m.away, ma, ra, m.teams.away),
      wk ? el("span", { class: "x-msg", text: tableStamp(fsTable(m)) }) : null);
  }
  function injList(name, list, t) {
    var ul = el("ul", { class: "x-inj" });
    list.forEach(function (x) {
      ul.append(el("li", null,
        el("span", { class: "x-st " + (x.inactive || x.doubt ? "x-st--doubt" : "x-st--out"), text: x.inactive ? "Inactive" : x.doubt ? "Doubtful" : "Out" }),
        el("bdi", null, x.player),
        x.susp ? el("span", { class: "pill", text: "Suspension" }) : null,
        x.reason ? el("small", null, x.reason) : null));
    });
    return el("div", { class: "x-stack x-gap-s" },
      el("p", { class: "x-label" }, CL.team(name, t), " · " + injCount(list)),
      list.length ? ul : null);
  }
  function missingFull(m, M) {
    return el("div", { class: "x-stack" },
      el("p", { class: "x-msg", text: missStampText(M) }),
      el("div", { class: "x-grid" }, injList(m.home, M.home, m.teams.home), injList(m.away, M.away, m.teams.away)));
  }
  /* Lineups line under each match card and in Full stats. */
  function luBenchText(list, M, side, n) {
    return list.map(function (p) {
      return p.name + " (" + p.starts + "/" + p.of + (luOnList(p, M ? M[side] : null) ? ", on missing list, not counted again" : "") + ")";
    }).join(", ");
  }
  function lineupBlock(m) {
    if (!CL.fs || !CL.fs.is || !CL.fs.is(m)) return null;
    var L = lineupOf(m), M = missingOf(m), box = el("div", { class: "x-stack x-gap-s" });
    var lbl = el("span", { class: "x-label", text: "Lineups" });
    var dt = m.time - Date.now();
    if (!L || ((L.state === "loading" || L.state === "err") && !L.home)) {
      if (L && L.state === "err") box.append(el("p", { class: "x-statline" }, lbl, " ", el("span", { class: "chip", text: "Unavailable" }), " Couldn't load lineups (" + L.err + "). Predictions use no lineup adjustment; retried in 10 min."));
      else if (L || luWanted(m) === 2) box.append(el("p", { class: "x-statline" }, lbl, " Checking Flashscore for the starting XIs…"));
      else box.append(el("p", { class: "x-statline" }, lbl, " ", el("span", { class: "chip", text: "Not out yet" }), dt > 0 ? " Lineups not out yet · Flashscore publishes them about 1 h before kickoff; checked from 90 min before." : " No lineup check for this game."));
      return box;
    }
    var at = L.at ? " · checked " + sFmt.format(L.at) + " Tehran" : "";
    if (!L.confirmed) {
      box.append(el("p", { class: "x-statline" }, lbl, " ", el("span", { class: "chip", text: "Not out yet" }), " Lineups not out yet" + at + (dt > 0 && dt <= LU_SOON ? " · rechecked every 5 min while the page is open" : "") + " · no lineup adjustment."));
    } else {
      var ah = luAbsent(m, "home", L, M), aa = luAbsent(m, "away", L, M);
      box.append(el("p", { class: "x-statline" }, lbl, " ", el("span", { class: "pill", text: "Lineups confirmed" }), " ",
        CL.team(m.home, m.teams.home), " " + (L.home.formation || "") + " · ", CL.team(m.away, m.teams.away), " " + (L.away.formation || "") + at));
      ["home", "away"].forEach(function (side) {
        var b = L[side].benched || [], u = L[side].usual;
        box.append(el("p", { class: "x-statline" }, CL.team(m[side], m.teams[side]), ": ",
          !u ? "regular starters unknown (" + (L[side].usualError || "no recent lineups") + ")" :
          b.length ? el("span", null, "regular starters not in the XI: ", el("b", { text: luBenchText(b, M, side) })) : "all regular starters in the XI"));
      });
      var wh = Math.min(LU_WIN_MAX, LU_WIN * ah.length), wa = Math.min(LU_WIN_MAX, LU_WIN * aa.length), ov = Math.min(LU_OVER_MAX, LU_OVER * (ah.length + aa.length));
      box.append(el("p", { class: "x-msg", text: wh || wa || ov ? "Lineup adjustment (untested size): " + m.home + " win markets −" + wh + " pts · " + m.away + " win markets −" + wa + " pts · overs −" + ov + " pts." : "No lineup adjustment: every regular starter plays or is already on the missing list." }));
      var d = el("details", { class: "x-details" }, el("summary", null, "Starting XIs"));
      var inner = el("div", null);
      d.append(inner);
      d.addEventListener("toggle", function () {
        if (!d.open || inner.firstChild) return;
        function xi(side) {
          var ul = el("ul", { class: "x-inj" });
          (L[side].xi || []).forEach(function (p) { ul.append(el("li", null, el("small", { text: p.num ? "#" + p.num : "" }), el("bdi", null, p.name), p.gk ? el("span", { class: "pill", text: "GK" }) : null, p.c ? el("small", { text: "(C)" }) : null)); });
          return el("div", { class: "x-stack x-gap-s" }, el("p", { class: "x-label" }, CL.team(m[side], m.teams[side]), " · " + (L[side].formation || "")), ul);
        }
        inner.append(el("div", { class: "x-grid" }, xi("home"), xi("away")));
      });
      box.append(d);
    }
    var u1 = L.home && L.home.usual, u2 = L.away && L.away.usual;
    box.append(el("p", { class: "fineprint", text: "Source: Flashscore lineups (live via the combo-lineups worker). Regular starter = started at least " + ((u1 || u2 || {}).need || 3) + " of the team's last " + ((u1 || u2 || {}).games || 5) + " league games on Flashscore." }));
    return box;
  }
  function intelBlock(m) {
    var M = missingOf(m);
    var box = el("div", { class: "x-stack x-gap-s" });
    if (!M) {
      box.append(el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No list" }), " No missing-players list for this match (Flashscore or FotMob)"));
    } else {
      var s = el("p", { class: "x-statline" }, el("span", { class: "x-label", text: "Injuries & suspensions" }), " ", el("span", { class: "pill", text: M.src || "Flashscore" }), " ",
        CL.team(m.home, m.teams.home), " ", el("b", { text: injCount(M.home) }), " · ", CL.team(m.away, m.teams.away), " ", el("b", { text: injCount(M.away) }));
      box.append(s);
      if (M.home.length || M.away.length) {
        var d = el("details", { class: "x-details" }, el("summary", null, "Missing players"));
        var inner = el("div", null);
        d.append(inner);
        d.addEventListener("toggle", function () { if (d.open && !inner.firstChild) inner.append(missingFull(m, M)); });
        box.append(d);
      }
      box.append(el("p", { class: "x-msg", text: missStampText(M) }));
    }
    var mot = motLine(m);
    if (mot) box.append(mot);
    var lu = lineupBlock(m);
    if (lu) box.append(lu);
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
    var st = m.stats, W = fsTable(m);
    function row(label, t, side) {
      var a = t.all, v = t.venue;
      var pos = W && W[side] ? { rank: W[side].rank, pts: W[side].pts } : null;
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
      el("tbody", null, row((st.home.fsName || m.home) + " (home)", st.home, "home"), row((st.away.fsName || m.away) + " (away)", st.away, "away")))));
    if (W && (W.home || W.away)) box.append(el("p", { class: "x-msg", text: tableStamp(W) }));
    var fsBox = CL.fs && CL.fs.detail(m);
    if (fsBox) box.append(fsBox);
    var h2h = st.h2h || [];
    var P = st.p;
    box.append(el("p", { class: "x-statline" }, "Stats model: home win ", el("b", { class: "x-ltr", text: pct(P.home) }), " · draw ", el("b", { class: "x-ltr", text: pct(P.draw) }), " · away win ", el("b", { class: "x-ltr", text: pct(P.away) }), " · expected goals ", el("b", { class: "x-ltr", text: P.lh.toFixed(2) + " – " + P.la.toFixed(2) })));
    if (h2h.length) {
      var ul = el("ul", { class: "x-sliplegs" });
      h2h.forEach(function (h) { ul.append(el("li", null, el("bdi", null, h.text), el("small", null, (h.date && !isNaN(h.date) ? h.date.toISOString().slice(0, 10) : "") + (h.res ? " · " + h.res : "")))); });
      box.append(el("p", { class: "x-label", text: "Head-to-head · Flashscore results" }), ul);
    } else box.append(el("p", { class: "x-statline", text: "No head-to-head in the Flashscore results file." }));
    var mot = motLine(m);
    box.append(el("p", { class: "x-label", text: "Motivation and rest" }), mot || el("p", { class: "x-statline", text: "No standings for this match." }));
    var M = missingOf(m);
    box.append(el("p", { class: "x-label", text: "Missing players" }), M ? missingFull(m, M) : el("p", { class: "x-statline" }, el("span", { class: "chip", text: "No list" }), " No missing-players list for this match (Flashscore or FotMob)"));
    if (luWanted(m)) luFetch(m, function () { if (box.isConnected) drawDetail(m, box); });
    var luB = lineupBlock(m);
    if (luB) box.append(luB);
    box.append(el("p", { class: "fineprint", text: "Source: Flashscore (exact scores, table, missing players); FotMob only for missing players where Flashscore lists nobody. Each team's last 10 finished games in this competition; the Home or away column = the home side's home games and the away side's away games. 1H figures count only games with a known half-time score." }));
  }

  function renderList() {
    var box = document.getElementById("market-list");
    if (!box) return;
    /* The stamp counts games with Flashscore stats, which arrive after the prices: refresh it with every list render. */
    renderStamp();
    if (S.loading || S.error) renderSources();
    box.textContent = "";
    if (S.loading && !S.matches.length) {
      box.append(el("p", { class: "x-msg", role: "status", text: "Loading matches and prices from Polymarket…" }));
      var sk = el("div", { class: "x-skeletons", "aria-hidden": "true" });
      for (var si = 0; si < 3; si++) sk.append(el("div", { class: "x-skeleton" }));
      box.append(sk);
      return;
    }
    if (S.error && !S.matches.length) { box.append(el("p", { class: "x-msg x-msg--err", text: S.error })); return; }
    var tab = TABS.find(function (t) { return t.id === S.tab; });
    var vis = visible();
    var waiting = 0, priced = 0;
    vis.forEach(function (m) {
      luMaybe(m);
      if (tab.types.some(function (t) { return t !== "ml" && t !== "dc"; }) && m.moreState !== "ok") { if (m.moreState === "loading" || m.moreState === "idle") waiting++; }
      var all = 0;
      tab.types.forEach(function (t) { all += legsOf(m, t).length; });
      if (all) priced++;
    });
    var top = topRows(vis, tab), rows = top.rows;
    var statsLoading = vis.filter(function (m) { return m.statsState === "loading"; }).length;
    var withStats = vis.filter(function (m) { return realStats(m); }).length;
    var diag = vis.length + (vis.length === 1 ? " fixture" : " fixtures") + " in window · " + priced + " priced for this market · " + withStats + " with full stats · " + top.passed + (S.relaxed ? " shown" : " pass");
    box.append(el("p", { class: "x-statline" }, el("b", { text: S.relaxed ? "Best available legs (relaxed — below the shortlist bar)" : "Top " + rows.length + " of " + top.passed + (top.passed === 1 ? " game" : " games") + " (shortlist)" }), " · ", S.relaxed ? "Real Polymarket prices, ranked by confidence. These did not pass the strict rule below. " : "", RULES[S.tab]));
    box.append(el("p", { class: "x-diag", role: "status", text: diag }));
    if (S.relaxed) {
      var back = el("button", { type: "button", class: "x-btn", text: "Back to strict shortlist" });
      back.addEventListener("click", function () { S.relaxed = false; renderList(); });
      box.append(el("div", { class: "x-row x-back-row" }, back));
    }
    var note = [];
    if (waiting) note.push("Goals and spread markets are still loading for " + waiting + (waiting === 1 ? " match." : " matches."));
    if (statsLoading) note.push("Stats are loading for " + statsLoading + (statsLoading === 1 ? " match" : " matches") + "; the shortlist may grow.");
    if (note.length) box.append(el("p", { class: "x-msg", text: note.join(" ") }));
    if (!rows.length) {
      var why = !vis.length ? "No matches in this window and these leagues."
        : !priced ? "No prices found for this market in the selected window yet."
        : S.relaxed ? "No leg with full stats and confidence at least 55% in this window."
        : "No game passes the shortlist for this market right now. That is the strict rule working, not missing data — see the counts above.";
      var empty = el("div", { class: "x-empty" }, el("p", { class: "x-msg", text: why }));
      var actions = el("div", { class: "x-row x-empty__actions" });
      if (priced && !S.relaxed) {
        var relax = el("button", { type: "button", class: "x-cta", text: "Show best available legs" });
        relax.addEventListener("click", function () { S.relaxed = true; renderList(); });
        actions.append(relax);
      }
      var otherWin = S.win === "today" ? "tomorrow" : "today";
      var tryBtn = el("button", { type: "button", class: "x-btn", text: "Try " + otherWin });
      tryBtn.addEventListener("click", function () {
        var b = document.querySelector('[data-win="' + otherWin + '"]');
        if (b) b.click();
      });
      actions.append(tryBtn);
      if (S.leagues.size < LEAGUES.length) {
        var clear = el("button", { type: "button", class: "x-btn", text: "Select all leagues" });
        clear.addEventListener("click", function () { LEAGUES.forEach(function (l) { S.leagues.add(l.code); }); renderLeagues(); filtersChanged(); });
        actions.append(clear);
      }
      var refresh = el("button", { type: "button", class: "x-btn", text: "Refresh prices" });
      refresh.addEventListener("click", loadEvents);
      actions.append(refresh);
      empty.append(actions);
      box.append(empty);
      return;
    }
    var ol = el("ol", { class: "x-matches" });
    var nPin = rows.filter(function (r) { return r.combo; }).length;
    rows.forEach(function (r, i) {
      var m = r.m;
      ol.append(el("li", { class: "x-match" },
        el("div", { class: "x-match__top" },
          el("div", { class: "x-match__head" },
            m.icon ? el("img", { class: "x-league", src: m.icon, alt: "", loading: "lazy", decoding: "async", width: "28", height: "28", onerror: function (e) { e.target.remove(); } }) : null,
            el("p", { class: "x-match__title" }, CL.matchNode(m.title, m.teams), el("small", null, el("bdi", null, m.league.name), " · " + fmtT(m.time) + " · volume ", el("span", { class: "x-ltr", text: CL.money(Math.round(m.volume)) })))),
          el("span", { class: "x-rank", text: (r.combo ? "In suggested combo" : "#" + (i + 1 - nPin)) + " · confidence " + pct(r.score) })),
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
    /* v29: the pool is fixed at confidence ≥60% (offline test); the backtest no longer switches it. */
    S.poolAll = false;
    renderMaxLegs();
  };
  var SKIP_BELOW = 0.6;
  /* v40: stats bands the 28-day backtest (Dec 2 to 30, 1,281 games) found overconfident stay out of combos:
     home/away win 70%+ (actual 13 to 39 pts lower), X2 under 70% (−7), 1X or X2 at 90%+ (−6, −11), Over 1.5 at 90%+ (−11). */
  function overconfident(l) {
    var p = l.statP, k = String(l.key || "");
    if (p == null) return false;
    if (l.type === "ml") return p >= 0.7;
    if (/:dc-x2$/.test(k)) return p < 0.7 || p >= 0.9;
    if (/:dc-1x$/.test(k)) return p >= 0.9;
    if (l.type === "o15") return p >= 0.9;
    return false;
  }
  function suggest() {
    var msg = document.getElementById("suggest-msg"), out = document.getElementById("suggest-out");
    out.textContent = "";
    if (!S.matches.length) { msg.textContent = S.loading ? "Prices are still loading from Polymarket; try again in a moment." : "Prices need to load first: press \u201cRefresh prices\u201d."; return; }
    var vis = visible();
    var maxVol = Math.max.apply(null, vis.map(function (m) { return m.volume; }).concat([1]));
    var byMatch = {}, poolLegs = {};
    /* Every leg that passes the base shortlist rules at confidence ≥60%, not only the tabs' top 10. */
    S.suggestTypes.forEach(function (t) {
      vis.forEach(function (m) {
        var ls = shortLegs(m, t, POOL_MIN);
        if (ls.length) poolLegs[m.slug] = (poolLegs[m.slug] || []).concat(ls);
      });
    });
    vis.forEach(function (m) {
      var legs = (poolLegs[m.slug] || []).slice();
      /* An edge past ±20 points usually means a stale price on a thin market. */
      legs = legs.filter(function (l) { return l.price >= 0.6 && l.price <= 0.95 && (l.edge31 == null || (l.edge31 > -0.08 && l.edge31 < 0.2)) && !overconfident(l); });
      legs.forEach(function (l) {
        l.score = l.conf31 + (l.edge31 == null ? -0.03 : Math.max(-0.05, Math.min(0.1, l.edge31)) * 0.6) + 0.04 * Math.log(1 + m.volume) / Math.log(1 + maxVol);
      });
      legs.sort(function (a, b) { return b.score - a.score; });
      if (legs.length) byMatch[m.slug] = legs;
    });
    /* One leg per match; each leg's odds come from its price, its value from its confidence (the tab's tested stats/price blend). */
    var groups = [];
    Object.keys(byMatch).forEach(function (k) {
      var g = byMatch[k].filter(function (l) { return l.statP != null && l.conf31 > 0; }).map(function (l) { return { cost: -Math.log(l.price), val: Math.log(l.conf31), l: l, t: CL.TYPE_GROUPS.indexOf(l.type) }; });
      if (g.length) groups.push(g);
    });
    var mixed = S.mixed, cap = mixed ? CL.MIXED_MAX : CL.ANY_LEGS;
    var n = S.maxLegs || cap, nLabel = (S.maxLegs ? "at most " + S.maxLegs + " legs" : "any number of legs (up to " + cap + ")") + (mixed ? ", one per market type" : ", any types");
    var poolTxt = "shortlist legs with confidence ≥60%";
    var btn = document.getElementById("suggest");
    btn.disabled = true;
    msg.textContent = "Searching " + groups.length + (groups.length === 1 ? " match…" : " matches…");
    CL.comboSearch(groups, { lo: Math.log(1.9), hi: Math.log(2.15), maxK: n, mixed: mixed }).then(function (job) {
      btn.disabled = false;
      var best = job.best(n);
      if (!best) { msg.textContent = "No combo at odds 1.90 to 2.15 with " + nLabel + " from " + poolTxt + " (" + groups.length + (groups.length === 1 ? " game" : " games") + " qualify). Allow more legs" + (mixed ? ", switch to Any types," : "") + " or widen the time window, leagues or leg types."; return; }
      var p = { legs: best.legs.map(function (x) { return x.l; }), prod: Math.exp(-best.cost), calP: Math.exp(best.val) };
      /* v36: below 60% estimated chance the combo is still shown, under a "Risky, better skip today" warning. */
      var risky = p.calP < SKIP_BELOW;
      CL.lastSuggest = p;
      if (BUILD) { exportCombo(p, pending); return; }
      var pending = vis.filter(function (m) { return m.statsState === "loading" || m.moreState === "loading"; }).length;
      msg.textContent = "Best combo with " + nLabel + ", " + poolTxt + ".";
      if (pending) msg.append(" · " + pending + (pending === 1 ? " match is" : " matches are") + " still loading; try again shortly.");
      drawPicks([p]);
      /* v37: risky warning and combo chance hidden at user request. */
      renderList();
    });
  }
  /* Shown combo chance: the product of the legs' confidences (stats/price blend), unscaled. */
  function chanceNodes(calP) {
    return ["estimated chance ", el("bdi", null, pct(calP))];
  }
  CL.comboChanceNodes = chanceNodes;
  function drawPicks(picks) {
    var out = document.getElementById("suggest-out");
    var L = CL.ladder();
    picks.forEach(function (p, n) {
      var odds = 1 / p.prod;
      var ul = el("ul");
      p.legs.forEach(function (l) {
        ul.append(el("li", null, el("span", { class: "x-legline" }, CL.pickNode(l), CL.matchNode(l.match, l.teams))));
      });
      var use = el("button", { type: "button", class: "x-cta", text: "Use" });
      use.addEventListener("click", function () { CL.setSlip(p.legs.map(function (l) { return Object.assign({}, l); })); document.getElementById("slip").scrollIntoView({ behavior: "smooth", block: "start" }); });
      out.append(el("div", null,
        el("h3", null, (p.date ? "Today's combo · " : "Suggested combo · ") + p.legs.length + " legs"),
        el("p", { class: "quote" }, "Odds ", el("bdi", null, odds.toFixed(2)), " · payout ", el("bdi", null, CL.money(L.stake * odds))),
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
    return !visible().some(function (m) { return m.statsState === "loading"; });
  }
  CL._mk = { model: model, soon: soon, ready: ready, getJSON: getJSON, parseArr: parseArr, sim: sim, parseDate: parseDate, GAMMA: GAMMA, matchBySlug: matchBySlug };
  CL.onSlip = function () { renderList(); };
  CL.onData = function () { renderStamp(); renderList(); };
  /* v38: one combo a day, built once at 10:00 Tehran by the daily job (?build=1) and published as combo.json; everyone sees the same one. */
  var BUILD = /[?&]build=1/.test(location.search);
  function exportCombo(p, pending) {
    var legs = p.legs.map(function (l) {
      var m = matchBySlug(l.slug);
      return { key: l.key, slug: l.slug, code: l.code, match: l.match, teams: l.teams, league: l.league, type: l.type, pick: l.pick, side: l.side, price: l.price,
        statP: l.statP, conf: l.conf, conf31: l.conf31, edge31: l.edge31, time: m ? m.time.toISOString() : null, whyTxt: whyText(l) };
    });
    var j = { date: dayFmt.format(new Date()), built: new Date().toISOString(), odds: +(1 / p.prod).toFixed(2), pendingStats: pending, legs: legs };
    var pre = document.getElementById("combo-json") || document.body.insertBefore(el("pre", { id: "combo-json", style: "white-space:pre-wrap;word-break:break-all;font-size:12px" }), document.body.firstChild);
    pre.textContent = JSON.stringify(j);
    document.getElementById("suggest-msg").textContent = "BUILD DONE";
  }
  function runBuild() {
    var t0 = Date.now(), stable = 0;
    var todayBtn = document.querySelector('[data-win="today"]'); if (todayBtn) todayBtn.click();
    document.getElementById("suggest-msg").textContent = "BUILDING…";
    (function tick() {
      var vis = S.matches.length ? visible() : [];
      var busy = !S.matches.length || S.loading || vis.some(function (m) { return m.statsState === "loading" || m.moreState === "loading"; });
      stable = busy ? 0 : stable + 1;
      if (stable >= 3 || Date.now() - t0 > 240e3) { suggest(); return; }
      setTimeout(tick, 2000);
    })();
  }
  /* v40: the daily combo's real record, graded from Flashscore results. Past combos come from combo.json's git history. */
  var REC_API = "https://api.github.com/repos/Arliweb3/Arliweb3.github.io/commits?path=combo-ladder/combo.json&per_page=60";
  var REC_RAW = "https://raw.githubusercontent.com/Arliweb3/Arliweb3.github.io/";
  function gradeLeg(l, r) {
    var k = String(l.key || ""), mm = k.match(/:sp-(home|away)-(-?[\d.]+)$/);
    if (l.type === "fh05") return r.hh == null || r.ah == null ? null : r.hh + r.ah >= 1;
    if (l.type === "o15") return r.hf + r.af >= 2;
    if (mm) { var v = (mm[1] === "home" ? r.hf - r.af : r.af - r.hf) + Number(mm[2]); return v === 0 ? null : v > 0; }
    if (/:ml-h$/.test(k)) return r.hf > r.af;
    if (/:ml-a$/.test(k)) return r.af > r.hf;
    if (/:dc-1x$/.test(k)) return r.hf >= r.af;
    if (/:dc-x2$/.test(k)) return r.af >= r.hf;
    if (/:dc-12$/.test(k)) return r.hf !== r.af;
    return null;
  }
  /* Leg kickoff in unix seconds: ISO, or the "Sat 2026-12-26 4:30 PM (UTC+03:30)" form some combo.json files use. */
  function legTs(t) {
    var d = Date.parse(t);
    if (!isNaN(d) && /T\d|Z$/.test(String(t))) return d / 1000;
    var m = String(t || "").match(/(\d{4})-(\d\d)-(\d\d)\s+(\d{1,2}):(\d\d)\s*(AM|PM)?.*?UTC([+-])(\d\d):(\d\d)/i);
    if (!m) return null;
    var h = (+m[4] % 12) + (/pm/i.test(m[6] || "") ? 12 : m[6] ? 0 : Math.floor(+m[4] / 12) * 12);
    var off = (+m[8] * 60 + +m[9]) * (m[7] === "-" ? -1 : 1);
    return Date.UTC(+m[1], +m[2] - 1, +m[3], h, +m[5]) / 1000 - off * 60;
  }
  function pastCombos() {
    var cache = {};
    try { cache = JSON.parse(localStorage.getItem("cl-rec") || "{}") || {}; } catch (e) { cache = {}; }
    return fetch(REC_API, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("history " + r.status); return r.json(); }).then(function (list) {
      var shas = (Array.isArray(list) ? list : []).map(function (c) { return c.sha; });
      return Promise.all(shas.map(function (sha) {
        if (cache[sha] !== undefined) return cache[sha];
        return fetch(REC_RAW + sha + "/combo-ladder/combo.json").then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
          .then(function (j) { cache[sha] = j && j.date && Array.isArray(j.legs) ? { date: j.date, legs: j.legs } : null; return cache[sha]; });
      })).then(function (arr) {
        try { localStorage.setItem("cl-rec", JSON.stringify(cache)); } catch (e) {}
        var seen = {}, out = [];
        arr.forEach(function (j) { if (j && !seen[j.date]) { seen[j.date] = 1; out.push(j); } });
        return out;
      });
    });
  }
  function renderRecord(box) {
    var p = el("div", { class: "x-record", "aria-live": "polite" }, el("p", { class: "x-record__msg", text: "Track record: loading…" }));
    box.append(p);
    var today = dayFmt.format(new Date()), t0 = Date.now();
    (function wait() {
      var fs = CL.fs;
      if (!fs || (fs.state !== "ok" && fs.state !== "err" && fs.state !== "missing")) { if (Date.now() - t0 < 90e3) return setTimeout(wait, 2000); }
      if (!fs || fs.state !== "ok" || !fs.resultFor) { p.textContent = "Track record: results couldn't load."; return; }
      pastCombos().then(function (days) {
        var won = 0, lost = 0, lw = 0, ln = 0, marks = [], first = null;
        days.forEach(function (d) {
          if (d.date >= today || !d.legs.length || d.legs.some(function (l) { return !l.code || !l.key || !l.teams; })) return;
          var res = d.legs.map(function (l) {
            var ts = legTs(l.time), r = ts == null ? null : fs.resultFor(l.code, l.teams.home.name, l.teams.away.name, ts);
            return r ? gradeLeg(l, r) : null;
          });
          if (res.some(function (x) { return x === null; })) { marks.push({ d: d.date.slice(5), s: "p" }); return; }
          res.forEach(function (x) { if (x) lw++; else ln++; });
          var ok = res.every(Boolean);
          if (ok) won++; else lost++;
          first = d.date;
          marks.push({ d: d.date.slice(5), s: ok ? "w" : "l" });
        });
        if (!won && !lost) { p.textContent = "Track record: no finished daily combo yet."; return; }
        var rate = Math.round(100 * won / (won + lost));
        var ring = el("div", { class: "x-rec__ring", style: "--p:" + rate, "aria-hidden": "true" }, el("b", { "data-count": String(rate), text: "0" }), el("span", { text: "%" }));
        var chips = el("ol", { class: "x-rec__days", "aria-label": "Recent days" });
        marks.slice(0, 10).reverse().forEach(function (m, i) {
          chips.append(el("li", { class: "x-rec__day is-" + m.s, style: "--i:" + i, title: m.d + (m.s === "w" ? " won" : m.s === "l" ? " lost" : " waiting for results") },
            el("i", { "aria-hidden": "true" }), el("span", { text: m.d })));
        });
        p.textContent = "";
        p.append(el("div", { class: "x-rec__top" }, ring,
          el("div", { class: "x-rec__nums" },
            el("p", { class: "x-rec__title", text: "Track record" }),
            el("p", { class: "x-rec__line" }, "Won ", el("b", { text: String(won) }), " of ", el("b", { text: String(won + lost) }), " days · legs ", el("b", { text: lw + "/" + (lw + ln) })),
            el("p", { class: "x-rec__since", text: "Since " + first }))),
          chips);
        p.classList.add("is-ready");
      }).catch(function () { p.textContent = "Track record: history couldn't load right now."; });
    })();
  }
  function loadDaily() {
    var msg = document.getElementById("suggest-msg"), out = document.getElementById("suggest-out");
    fetch("./combo.json?v=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || j.date !== dayFmt.format(new Date()) || !j.legs || !j.legs.length) { msg.textContent = "Today's combo is built once a day at 10:00 Tehran time."; renderRecord(out); return; }
      var p = { date: j.date, legs: j.legs, prod: 1 / j.odds };
      CL.lastSuggest = p;
      msg.textContent = "Built " + fmtT(new Date(j.built)) + " from the full stats. Same combo for everyone, fixed for the day.";
      out.textContent = "";
      drawPicks([p]);
      renderRecord(out);
      renderList();
    }).catch(function () { msg.textContent = "Today's combo couldn't load; refresh the page."; });
  }
  function init() {
    renderTabs(); renderLeagues(); renderSuggestTypes(); renderMaxLegs();
    document.getElementById("refresh").addEventListener("click", loadEvents);
    document.getElementById("suggest").addEventListener("click", suggest);
    document.getElementById("league-all").addEventListener("click", function () { LEAGUES.forEach(function (l) { S.leagues.add(l.code); }); renderLeagues(); filtersChanged(); });
    document.getElementById("league-none").addEventListener("click", function () { S.leagues.clear(); renderLeagues(); filtersChanged(); });
    var leagueSearch = document.getElementById("league-search");
    if (leagueSearch) leagueSearch.addEventListener("input", function () { S.leagueQuery = leagueSearch.value; renderLeagues(); });
    var leagueZero = document.getElementById("league-zero");
    if (leagueZero) leagueZero.addEventListener("change", function () { S.showZeroLeagues = leagueZero.checked; renderLeagues(); });
    var leagueClose = document.getElementById("league-close");
    if (leagueClose) leagueClose.addEventListener("click", function () {
      var d = document.getElementById("league-details");
      if (d) { d.open = false; var sum = d.querySelector("summary"); if (sum) sum.focus(); }
    });
    document.querySelectorAll("[data-win]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.win = b.getAttribute("data-win");
        document.querySelectorAll("[data-win]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        filtersChanged();
      });
    });
    loadEvents().then(function () { renderLeagues(); if (BUILD) runBuild(); });
    if (!BUILD) loadDaily();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
