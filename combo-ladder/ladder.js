/* Combo Ladder: ladder tracker, stats and the shared slip. */
(function () {
  var CL = (window.CL = window.CL || {});
  var BASE = 5;
  var STEPS = 10;

  function el(tag, p) {
    var n = document.createElement(tag);
    if (p) {
      for (var k in p) {
        var v = p[k];
        if (v == null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "text") n.textContent = v;
        else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? "" : v);
      }
    }
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function add(n, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) return c.forEach(function (x) { add(n, x); });
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function money(n) {
    n = Number(n) || 0;
    var neg = n < 0;
    var s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return (neg ? "−$" : "$") + s;
  }
  function bdi(t) { return el("bdi", null, t); }
  function pct(p) { return p == null || isNaN(p) ? "—" : Math.round(p * 100) + "%"; }
  function uid(prefix) { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }
  var dateFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", month: "short", day: "numeric" });
  function fmtDate(iso) { try { return dateFmt.format(new Date(iso)); } catch (e) { return ""; } }

  CL.el = el; CL.money = money; CL.bdi = bdi; CL.pct = pct; CL.uid = uid;
  CL.TYPES = {
    fh05: "1H Over 0.5",
    o15: "Over 1.5 goals",
    o25: "Over 2.5 goals",
    dc: "Double Chance",
    ml: "Match Winner (Moneyline)",
    spread: "Spread",
    other: "Other",
  };
  CL.pmUrl = function (code, slug) { return "https://polymarket.com/combos/sports/" + code + "/" + slug; };
  /* "hark": the Hark backend; "local": standalone, saved in this browser. Set in init. */
  CL.mode = null;
  CL.hasApp = function () { return CL.mode === "hark" || CL.mode === "local"; };
  CL.isLocal = function () { return CL.mode === "local"; };
  CL.data = null;

  /* ---------- Team logos ---------- */
  function store(fn) { try { return fn(window.localStorage); } catch (e) { return undefined; } }
  function tkey(s) { return String(s || "").replace(/ı/g, "i").replace(/ß/g, "ss").replace(/[øØ]/g, "o").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  /* https only. Spaces and non-ASCII (".../AS Nancy-Lorraine-559c.png", ".../Sablé FC-1ffb.png") are encoded; existing %xx stays as is. */
  function safeUrl(u) {
    u = String(u || "").trim();
    if (!/^https:\/\//i.test(u) || /["'<>\\`\u0000-\u001f\u007f]/.test(u)) return "";
    try { u = encodeURI(u).replace(/%25([0-9a-f]{2})/gi, "%$1"); } catch (e) { return ""; }
    return /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : "";
  }
  /* Polymarket's generic "soccer ball" image is a placeholder, not the team's crest. */
  function teamLogoUrl(u) {
    var s = safeUrl(u);
    return s && !/soccer(%20|\+|_|-)?ball/i.test(s) ? s : "";
  }
  CL.teamLogoUrl = teamLogoUrl;
  function hexColor(c) {
    c = String(c || "").trim();
    if (!/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return null;
    c = c.replace(/^#/, "");
    if (c.length === 3) c = c.split("").map(function (x) { return x + x; }).join("");
    return "#" + c.toLowerCase();
  }
  function inkOn(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111111" : "#ffffff";
  }
  CL.safeUrl = safeUrl;
  CL.normTeam = function (t) {
    if (!t || typeof t !== "object") return null;
    return { name: String(t.name || t.alias || "").slice(0, 100), abbr: String(t.abbreviation || t.abbr || "").slice(0, 6), logo: teamLogoUrl(t.logo), color: hexColor(t.color) };
  };
  /* v2: the v1 cache could hold stale or placeholder logos, so it is cleared once. */
  var REG_KEY = "combo-ladder-teams-v2";
  store(function (s) { s.removeItem("combo-ladder-teams"); });
  var reg = store(function (s) { return JSON.parse(s.getItem(REG_KEY) || "{}"); }) || {};
  if (!reg || typeof reg !== "object" || Array.isArray(reg)) reg = {};
  /* Only a real logo is cached; an event without one never overwrites a good entry. */
  CL.registerTeam = function (name, t) {
    var k = tkey(name);
    if (!k || !t || !t.logo) return;
    reg[k] = { name: t.name, abbr: t.abbr, logo: t.logo, color: t.color, at: Date.now() };
  };
  CL.saveTeams = function () {
    var keys = Object.keys(reg);
    if (keys.length > 800) {
      keys.sort(function (a, b) { return (reg[b].at || 0) - (reg[a].at || 0); });
      keys.slice(800).forEach(function (k) { delete reg[k]; });
    }
    store(function (s) { s.setItem(REG_KEY, JSON.stringify(reg)); });
  };
  CL.teamLookup = function (name) { var t = reg[tkey(name)]; return t ? CL.normTeam({ name: t.name, abbreviation: t.abbr, logo: t.logo, color: t.color }) : null; };
  function abbrOf(t, name) {
    var a = (t && t.abbr) || "";
    if (!a) {
      var w = String(name || (t && t.name) || "?").replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean);
      a = w.length > 1 ? w.map(function (x) { return x[0]; }).join("") : (w[0] || "?");
    }
    return a.slice(0, 3).toUpperCase();
  }
  function fallbackLogo(t, name) {
    var c = t && t.color;
    return el("span", { class: "x-logo x-logo--abbr", "aria-hidden": "true", style: c ? "background:" + c + ";color:" + inkOn(c) : null, text: abbrOf(t, name) });
  }
  /* The current event's logo first; then t.espnLogo if an older cache has one; the name cache only when neither exists. */
  CL.logo = function (t, name) {
    if (!t || !t.logo) {
      var url = t && t.espnLogo;
      if (!url) { var c = CL.teamLookup(name); url = c && c.logo; if (!t) t = c; }
      if (url) t = Object.assign({}, t || {}, { logo: url });
    }
    if (t && t.logo) {
      var wrap = el("span", { class: "x-logo", "aria-hidden": "true" });
      var img = el("img", { src: t.logo, alt: "", loading: "lazy", decoding: "async", width: "24", height: "24" });
      img.addEventListener("error", function () { if (wrap.isConnected || wrap.parentNode) wrap.replaceWith(fallbackLogo(t, name)); });
      wrap.append(img);
      return wrap;
    }
    return fallbackLogo(t, name);
  };
  CL.team = function (name, t) { return el("span", { class: "x-team" }, CL.logo(t, name), bdi(name)); };
  /* "Home vs. Away" with both logos. */
  CL.matchNode = function (title, teams) {
    var parts = String(title || "").split(/\s+vs\.?\s+/i);
    if (parts.length !== 2) return bdi(title || "");
    teams = teams || {};
    return el("span", { class: "x-teams" }, CL.team(parts[0].trim(), teams.home), el("span", { class: "x-teams__vs", text: "vs." }), CL.team(parts[1].trim(), teams.away));
  };
  /* A leg's pick with the logo of the side it backs (both for 12). */
  CL.pickNode = function (l) {
    var parts = String(l.match || "").split(/\s+vs\.?\s+/i), teams = l.teams || {};
    var names = parts.length === 2 ? { home: parts[0].trim(), away: parts[1].trim() } : null;
    if (!names) return bdi(l.pick || "");
    var pick = String(l.pick || ""), side = l.side;
    if (side === undefined) {
      /* Logged legs carry no side: read it from the pick. */
      var pk = tkey(pick);
      side = /^1x:/i.test(pick) ? "home" : /^x2:/i.test(pick) ? "away" : /^12:/.test(pick) ? null
        : pk.indexOf(tkey(names.home)) === 0 ? "home" : pk.indexOf(tkey(names.away)) === 0 ? "away" : "none";
    }
    var sides = side === "home" || side === "away" ? [side] : side === null && /^12:/.test(pick) ? ["home", "away"] : [];
    if (!sides.length) return bdi(pick);
    return el("span", { class: "x-team" }, el("span", { class: "x-logos" }, sides.map(function (s) { return CL.logo(teams[s], names[s]); })), bdi(pick));
  };

  /* ---------- Standalone backend: the same actions, saved in this browser ---------- */
  var LS_KEY = "combo-ladder-v1";
  var STATUSES = ["active", "abandoned", "lost", "completed"];
  var RESULTS = ["pending", "won", "lost"];
  function okId(v) { return typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v); }
  function lstr(v, max) { return typeof v === "string" ? v.trim().slice(0, max || 300) : ""; }
  function lnum(v) { var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v)); return isFinite(n) ? n : NaN; }
  function cents(n) { return Math.round(n * 100) / 100; }
  function nowIso() { return new Date().toISOString(); }
  function cleanDb(raw) {
    var db = { runs: [], combos: [] };
    if (!raw || typeof raw !== "object") return db;
    (Array.isArray(raw.runs) ? raw.runs : []).forEach(function (r) {
      if (!r || !okId(r.id) || db.runs.some(function (x) { return x.id === r.id; })) return;
      db.runs.push({ id: r.id, started_at: lstr(r.started_at, 40) || nowIso(), ended_at: lstr(r.ended_at, 40) || null, status: STATUSES.indexOf(r.status) >= 0 ? r.status : "abandoned" });
    });
    (Array.isArray(raw.combos) ? raw.combos : []).forEach(function (c) {
      if (!c || !okId(c.id) || !okId(c.run_id) || db.combos.some(function (x) { return x.id === c.id; })) return;
      var odds = lnum(c.odds), stake = lnum(c.stake);
      if (!(odds > 1) || !(stake > 0)) return;
      var result = RESULTS.indexOf(c.result) >= 0 ? c.result : "pending";
      db.combos.push({
        id: c.id, run_id: c.run_id, step: Math.max(1, Math.min(10, Math.round(lnum(c.step)) || 1)), created_at: lstr(c.created_at, 40) || nowIso(),
        stake: cents(stake), odds: odds, legs_text: lstr(c.legs_text, 2000), link: /^https:\/\//i.test(lstr(c.link, 500)) ? lstr(c.link, 500) : "",
        result: result, payout: result === "won" ? cents(lnum(c.payout) || stake * odds) : 0, settled_at: lstr(c.settled_at, 40) || null,
        legs: (Array.isArray(c.legs) ? c.legs : []).slice(0, 10).map(function (l, i) {
          var p = lnum(l && l.price);
          return { combo_id: c.id, idx: i, match: lstr(l && l.match, 200), league: lstr(l && l.league, 80), market_type: lstr(l && l.market_type, 40) || "other", pick: lstr(l && l.pick, 200), price: p > 0 && p < 1 ? p : null, result: l && (l.result === "won" || l.result === "lost") ? l.result : null };
        }),
      });
    });
    return db;
  }
  var memDb = null;
  var Local = {
    saved: true,
    read: function () {
      var raw = store(function (s) { var v = s.getItem(LS_KEY); return v == null ? null : JSON.parse(v); });
      if (raw === undefined) { Local.saved = false; return cleanDb(memDb); }
      return cleanDb(raw || memDb);
    },
    write: function (db) {
      memDb = db;
      Local.saved = store(function (s) { s.setItem(LS_KEY, JSON.stringify(db)); return true; }) === true;
    },
    view: function (db) {
      return {
        is_owner: true, local: true,
        runs: db.runs.slice().sort(function (a, b) { return a.started_at < b.started_at ? 1 : -1; }),
        combos: db.combos.slice().sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; }),
        intel: null,
      };
    },
    load: function () { return Promise.resolve({ outcome: "saved", data: Local.view(Local.read()) }); },
    run: function (action, input) {
      var db = Local.read(), fn = LOCAL_ACTIONS[action];
      if (!fn) return Promise.resolve({ outcome: "refused", refusal: "This action is not available here." });
      var refusal = fn(db, input || {});
      if (refusal) return Promise.resolve({ outcome: "refused", refusal: refusal });
      Local.write(db);
      return Promise.resolve({ outcome: "saved", data: Local.view(db) });
    },
  };
  function activeRun(db) {
    return db.runs.filter(function (r) { return r.status === "active"; }).sort(function (a, b) { return a.started_at < b.started_at ? 1 : -1; })[0] || null;
  }
  function pendingOf(db, runId) { return db.combos.find(function (c) { return c.run_id === runId && c.result === "pending"; }); }
  var LOCAL_ACTIONS = {
    start_run: function (db, i) {
      if (!okId(i.id)) return "Invalid run ID.";
      if (db.runs.some(function (r) { return r.id === i.id; })) return;
      var act = activeRun(db);
      if (act) {
        if (pendingOf(db, act.id)) return "Record the result of the open combo first.";
        act.status = "abandoned"; act.ended_at = nowIso();
      }
      db.runs.push({ id: i.id, started_at: nowIso(), ended_at: null, status: "active" });
    },
    log_combo: function (db, i) {
      if (!okId(i.id)) return "Invalid combo ID.";
      if (db.combos.some(function (c) { return c.id === i.id; })) return;
      var run = activeRun(db);
      if (!run) { run = { id: ("run-" + i.id).slice(0, 64), started_at: nowIso(), ended_at: null, status: "active" }; db.runs.push(run); }
      if (pendingOf(db, run.id)) return "You have an open combo; record its result first.";
      var lastWon = db.combos.filter(function (c) { return c.run_id === run.id && c.result === "won"; }).sort(function (a, b) { return b.step - a.step; })[0];
      var step = (lastWon ? lastWon.step : 0) + 1;
      if (step > STEPS) return "This run is complete; start a new run.";
      var legsText = lstr(i.legs_text, 2000);
      var legs = (Array.isArray(i.legs) ? i.legs.slice(0, 10) : []).map(function (l) {
        var p = lnum(l && l.price);
        return { match: lstr(l && l.match, 200), league: lstr(l && l.league, 80), market_type: lstr(l && l.marketType, 40) || "other", pick: lstr(l && l.pick, 200), price: p > 0 && p < 1 ? p : null };
      }).filter(function (l) { return l.match || l.pick; });
      if (!legs.length && legsText) {
        legs = legsText.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 10)
          .map(function (s) { return { match: "", league: "", market_type: "other", pick: s.slice(0, 200), price: null }; });
      }
      if (!legs.length) return "Enter at least one leg.";
      var odds = lnum(i.odds);
      if (!(odds > 1) && legs.every(function (l) { return l.price !== null; })) odds = 1 / legs.reduce(function (a, l) { return a * l.price; }, 1);
      if (!(odds > 1 && odds < 1000)) return "Enter the total odds (greater than 1).";
      var stake = lnum(i.stake);
      if (!(stake > 0)) stake = lastWon ? lastWon.payout : BASE;
      if (stake > 1000000) return "Invalid stake amount.";
      var link = lstr(i.link, 500);
      db.combos.push({
        id: i.id, run_id: run.id, step: step, created_at: nowIso(), stake: cents(stake), odds: Math.round(odds * 1000) / 1000,
        legs_text: legsText || legs.map(function (l) { return [l.match, l.pick].filter(Boolean).join(" — "); }).join("\n"),
        link: /^https:\/\//i.test(link) ? link : "", result: "pending", payout: 0, settled_at: null,
        legs: legs.map(function (l, k) { return { combo_id: i.id, idx: k, match: l.match, league: l.league, market_type: l.market_type, pick: l.pick, price: l.price, result: null }; }),
      });
    },
    settle_combo: function (db, i) {
      if (!okId(i.id)) return "Invalid combo ID.";
      var c = db.combos.find(function (x) { return x.id === i.id; });
      if (!c) return "This combo was not found.";
      if (i.result !== "won" && i.result !== "lost") return "The result must be won or lost.";
      if (c.result !== "pending" && c.result !== i.result) return "The result of this combo has already been recorded.";
      c.result = i.result;
      c.payout = i.result === "won" ? cents(c.stake * c.odds) : 0;
      c.settled_at = c.settled_at || nowIso();
      var given = Array.isArray(i.leg_results) ? i.leg_results : [];
      c.legs.forEach(function (l) { l.result = i.result === "won" ? "won" : given[l.idx] === "won" || given[l.idx] === "lost" ? given[l.idx] : null; });
      var run = db.runs.find(function (r) { return r.id === c.run_id; });
      if (run && run.status === "active") {
        if (i.result === "lost") { run.status = "lost"; run.ended_at = nowIso(); }
        else if (c.step >= STEPS) { run.status = "completed"; run.ended_at = nowIso(); }
      }
    },
    reset_all: function (db) { db.runs = []; db.combos = []; },
  };

  /* Intel for standalone mode, from ./intel.json beside the page. */
  CL.localIntel = null;
  CL.intelState = "idle";
  CL.intelErr = "";
  CL.intelFrom = "";
  /* One fetch failure in words: the HTTP status, a timeout, or the browser's message. */
  CL.errText = function (e) {
    if (!e) return "unknown error";
    if (e.status) return "HTTP " + e.status + (e.statusText ? " " + e.statusText : "");
    if (e.name === "AbortError") return "timed out after 15 s";
    if (e.code && ERR[e.code]) return ERR[e.code];
    return String(e.message || e.code || e) || "network error";
  };
  /* Up to two retries, after 1 s and 3 s; skip(e) true means the failure is final. */
  CL.retry = async function (fn, skip) {
    var waits = [1000, 3000];
    for (var i = 0; ; i++) {
      try { return await fn(i); } catch (e) {
        if (i >= waits.length || (skip && skip(e))) throw e;
        await new Promise(function (r) { setTimeout(r, waits[i]); });
      }
    }
  };
  async function loadIntelFile() {
    CL.intelState = "loading"; CL.intelErr = "";
    renderAll();
    try {
      /* Folded into the page when Hark serves it; on a static host (GitHub) the block is empty, so fetch the file fresh. */
      var blk = document.getElementById("intel-file");
      var inline = blk && blk.textContent.trim();
      var j;
      if (inline) { j = JSON.parse(inline); CL.intelFrom = "page"; }
      else {
        CL.intelFrom = "intel.json";
        j = await CL.retry(async function () {
          var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 15000);
          try {
            var r = await fetch("./intel.json?v=" + Date.now(), { cache: "no-store", signal: ctl.signal });
            if (!r.ok) { var er = new Error("HTTP " + r.status); er.status = r.status; er.statusText = r.statusText; throw er; }
            return await r.json();
          } finally { clearTimeout(t); }
        }, function (e) { return e.status === 404 || e instanceof SyntaxError; });
      }
      var fx = j && Array.isArray(j.fixtures) ? j.fixtures.filter(function (f) { return f && typeof f === "object" && f.home && f.away && f.date; }) : [];
      var tb = j && j.tables && typeof j.tables === "object" && !Array.isArray(j.tables) ? j.tables : null;
      CL.localIntel = fx.length || tb ? { updatedAt: j.updatedAt || null, source: lstr(j.source, 100) || "API-Football (api-sports.io)", fixtures: fx, tables: tb, tablesUpdatedAt: j.tablesUpdatedAt || null } : null;
      CL.intelState = fx.length ? "ok" : "empty";
    } catch (e) {
      CL.localIntel = null;
      CL.intelState = "err";
      CL.intelErr = "intel.json: " + (e && e.status === 404 ? "not found (HTTP 404)" : e instanceof SyntaxError ? "not valid JSON" : CL.errText(e));
    }
    if (CL.isLocal() && CL.data) CL.data.intel = CL.localIntel;
    renderAll();
  }
  function intelFromData() {
    var I = CL.data && CL.data.intel;
    CL.intelState = I && Array.isArray(I.fixtures) && I.fixtures.length ? "ok" : "empty";
    CL.intelErr = "";
  }
  /* Hark mode: intel comes with the backend's load, retried on passing failures. */
  async function loadHark() {
    CL.intelFrom = "backend";
    CL.intelState = "loading"; CL.intelErr = "";
    renderAll();
    var r = await CL.retry(function () { return Hark.app.load(); }, function (e) { return e && (e.code === "sign_in" || e.code === "not_viewer" || e.code === "daily_limit"); });
    if (r && r.outcome === "saved") { CL.data = r.data; intelFromData(); flash("ladder", ""); renderAll(); return; }
    CL.intelState = "err";
    CL.intelErr = r && r.outcome === "refused" ? r.refusal || "The request was declined." : "Not loaded; try again.";
    flash("ladder", CL.intelErr, true);
    renderAll();
  }
  CL.reloadIntel = function () {
    if (CL.mode === "hark") return loadHark().catch(function (e) { CL.intelState = "err"; CL.intelErr = "Hark backend: " + CL.errText(e); renderAll(); });
    return loadIntelFile();
  };

  function exportData() {
    var db = Local.read();
    var blob = new Blob([JSON.stringify({ app: "combo-ladder", version: 1, exportedAt: nowIso(), runs: db.runs, combos: db.combos }, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = el("a", { href: url, download: "combo-ladder-" + nowIso().slice(0, 10) + ".json" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    flash("ladder", "Exported " + db.runs.length + (db.runs.length === 1 ? " run" : " runs") + " and " + db.combos.length + (db.combos.length === 1 ? " combo." : " combos."));
  }
  function importRow(row, file) {
    file.text().then(function (txt) { importText(row, txt); }, function () { flash("ladder", "Couldn't read that file.", true); });
  }
  function importText(row, txt) {
    (function () {
      var raw;
      try { raw = JSON.parse(txt); } catch (e) { flash("ladder", "That file isn't valid JSON.", true); return; }
      if (!raw || !Array.isArray(raw.runs) || !Array.isArray(raw.combos)) { flash("ladder", "That file isn't a Combo Ladder export.", true); return; }
      var db = cleanDb(raw);
      confirmRow(row, "Replace this browser's ladder with " + db.runs.length + (db.runs.length === 1 ? " run" : " runs") + " and " + db.combos.length + (db.combos.length === 1 ? " combo" : " combos") + " from the file?", function () {
        Local.write(db);
        CL.data = Local.view(db);
        flash("ladder", "Imported " + db.runs.length + " runs and " + db.combos.length + " combos.");
        renderAll();
      });
    })();
  }
  function localTools() {
    var row = el("div", { class: "x-row" });
    var panel = el("div", { class: "x-stack x-gap-s", hidden: true });
    var file = el("input", { class: "x-input", type: "file", accept: ".json,application/json" });
    var paste = el("textarea", { class: "x-input", rows: "4", placeholder: "…or paste the exported JSON here" });
    var go = el("button", { type: "button", class: "x-btn", text: "Import pasted JSON" });
    var confirmBox = el("div", { class: "x-row" });
    file.addEventListener("change", function () { if (file.files && file.files[0]) importRow(confirmBox, file.files[0]); file.value = ""; });
    go.addEventListener("click", function () {
      if (!paste.value.trim()) { flash("ladder", "Paste the exported JSON first.", true); return; }
      importText(confirmBox, paste.value);
    });
    panel.append(
      el("label", { class: "x-field" }, el("span", null, "Choose an exported file"), file),
      el("label", { class: "x-field" }, el("span", null, "Or paste it"), paste),
      el("div", { class: "x-row" }, go),
      confirmBox);
    var ex = el("button", { type: "button", class: "x-btn", text: "Export JSON", onclick: exportData });
    var im = el("button", { type: "button", class: "x-btn", text: "Import JSON", "aria-expanded": "false" });
    im.addEventListener("click", function () {
      panel.hidden = !panel.hidden;
      im.setAttribute("aria-expanded", String(!panel.hidden));
      im.textContent = panel.hidden ? "Import JSON" : "Close import";
    });
    row.append(ex, im);
    return el("div", { class: "x-stack x-gap-s" },
      el("p", { class: "x-msg", text: Local.saved ? "Saved in this browser only. Export a file to move the ladder to another device, then import it there." : "This browser blocks storage, so the ladder lasts only until the page closes. Export a file to keep it." }),
      row, panel);
  }
  CL.slip = [];
  var legRes = {};
  var msgs = { ladder: "", slip: "" };

  var ERR = {
    not_viewer: "You can view this page but not change it.",
    sign_in: "Sign in to Hark first to save.",
    rate_limited: "Too many changes in a row; try again in a moment.",
    daily_limit: "This page has reached its limit for today.",
    timeout: "The response took too long; try again.",
  };

  function flash(where, text, isErr) {
    msgs[where] = text ? { text: text, err: !!isErr } : "";
    var n = document.getElementById(where + "-msg");
    if (n) { n.textContent = text || ""; n.className = "x-msg" + (isErr ? " x-msg--err" : text ? " x-msg--ok" : ""); }
  }
  function msgNode(where) {
    var m = msgs[where];
    return el("p", { id: where + "-msg", class: "x-msg" + (m && m.err ? " x-msg--err" : m ? " x-msg--ok" : ""), role: "status" }, m ? m.text : "");
  }

  async function call(action, input, where, btn) {
    where = where || "ladder";
    var be = CL.isLocal() ? Local : CL.mode === "hark" && window.Hark && window.Hark.app;
    if (!be) { flash(where, "The ladder can't save right now.", true); return false; }
    if (btn) btn.disabled = true;
    try {
      var r = action ? await be.run(action, input) : await be.load();
      if (r.outcome === "saved") { CL.data = r.data; if (CL.mode === "hark") intelFromData(); flash(where, ""); renderAll(); return true; }
      if (r.outcome === "refused") { flash(where, r.refusal || "The request was declined.", true); return false; }
      flash(where, "Not saved; try again.", true);
      return false;
    } catch (e) {
      flash(where, ERR[e && e.code] || "Connection error; try again.", true);
      if (action) {
        try { var r2 = await be.load(); if (r2.outcome === "saved") { CL.data = r2.data; renderAll(); } } catch (_) {}
      }
      return false;
    } finally {
      if (btn && btn.isConnected) btn.disabled = false;
    }
  }
  CL.call = call;

  function ladder() {
    var d = CL.data || { runs: [], combos: [] };
    var run = d.runs.find(function (r) { return r.status === "active"; }) || null;
    var combos = run ? d.combos.filter(function (c) { return c.run_id === run.id; }).sort(function (a, b) { return a.step - b.step; }) : [];
    var won = combos.filter(function (c) { return c.result === "won"; });
    var lw = won[won.length - 1];
    var pending = combos.find(function (c) { return c.result === "pending"; }) || null;
    var step = pending ? pending.step : lw ? lw.step + 1 : 1;
    var stake = pending ? pending.stake : lw ? lw.payout : BASE;
    return { run: run, last: d.runs[0] || null, combos: combos, pending: pending, step: step, stake: stake, target: BASE * Math.pow(2, step), won: won.length };
  }
  CL.ladder = ladder;

  /* A small in-page "are you sure" in place of a button row. */
  function confirmRow(row, text, onYes) {
    var saved = Array.from(row.childNodes);
    row.textContent = "";
    var yes = el("button", { type: "button", class: "x-cta", text: "Yes" });
    var no = el("button", { type: "button", class: "x-btn", text: "Cancel" });
    no.addEventListener("click", function () { row.textContent = ""; saved.forEach(function (n) { row.append(n); }); });
    yes.addEventListener("click", function () { onYes(yes); });
    row.append(el("span", { class: "x-msg", text: text }), yes, no);
  }

  function renderHero(L) {
    var lead = document.getElementById("next-lead");
    var note = document.getElementById("next-note");
    lead.textContent = "";
    if (CL.hasApp() && CL.data && !L.run) {
      lead.append(el("strong", null, "No active run. "), "Start from ", bdi("$5"), "; step 1 target ", bdi("$10"), ".");
      note.textContent = L.last ? lastRunText(L.last) : "Start a new run in the Ladder section.";
      return;
    }
    if (L.pending) {
      lead.append(el("strong", null, "Step " + L.step + " of 10 in play. "), bdi(money(L.stake)), " at odds ", bdi(L.pending.odds.toFixed(2)), "; potential payout ", bdi(money(L.stake * L.pending.odds)), ".");
      note.textContent = "After the matches, log the result in the ladder.";
      return;
    }
    lead.append(el("strong", null, "Step " + L.step + " of 10. "), "Stake ", bdi(money(L.stake)), ", target ", bdi(money(L.target)), ".");
    note.textContent = CL.isLocal() ? "Build a combo at odds near 2.0 and log it; the ladder saves in this browser." : CL.hasApp() ? "Build a combo at odds near 2.0 and log it." : "Loading the ladder…";
  }

  function lastRunText(r) {
    var d = CL.data;
    var cs = d.combos.filter(function (c) { return c.run_id === r.id; });
    var won = cs.filter(function (c) { return c.result === "won"; }).length;
    if (r.status === "lost") return "Last run lost at step " + (won + 1) + "; " + won + (won === 1 ? " step" : " steps") + " won.";
    if (r.status === "completed") return "Last run completed: all 10 steps won!";
    return "Last run was abandoned after " + won + (won === 1 ? " step." : " steps.");
  }

  function renderSteps(L) {
    var ol = document.getElementById("ladder-steps");
    ol.textContent = "";
    var shown = L.run, lostStep = 0, doneTo = L.won;
    if (!L.run && L.last && CL.data) {
      var cs = CL.data.combos.filter(function (c) { return c.run_id === L.last.id; });
      doneTo = cs.filter(function (c) { return c.result === "won"; }).length;
      var lost = cs.find(function (c) { return c.result === "lost"; });
      lostStep = lost ? lost.step : 0;
    }
    for (var i = 1; i <= STEPS; i++) {
      var cls = i <= doneTo ? "is-done" : shown && i === L.step ? "is-current" : i === lostStep ? "is-lost" : "";
      var label = i <= doneTo ? "won" : shown && i === L.step ? "now" : i === lostStep ? "lost" : "";
      ol.append(el("li", { class: cls, "aria-label": "Step " + i + (label ? ", " + label : "") },
        el("span", { class: "x-n", text: "Step " + i }),
        el("span", { class: "x-v", text: money(BASE * Math.pow(2, i - 1)) })));
    }
  }

  function renderPanel(L) {
    var box = document.getElementById("ladder-panel");
    box.textContent = "";
    box.append(msgNode("ladder"));
    if (!CL.hasApp()) {
      box.append(el("div", { class: "x-panel" },
        el("h3", null, "The ladder saves in Hark"),
        el("p", { class: "x-msg" }, "Open this page in Hark to save runs, combos and results across all your devices. The combo builder below works here too.")));
      return;
    }
    if (!CL.data) { box.append(el("p", { class: "x-msg", text: "Loading the ladder…" })); return; }
    if (CL.isLocal()) box.append(el("p", { class: "x-msg", text: "Standalone mode: runs and combos save in this browser. Export or import them under Ladder record." }));

    if (!L.run) {
      var startBtn = el("button", { type: "button", class: "x-cta", text: "Start a new run from $5" });
      startBtn.addEventListener("click", function () { call("start_run", { id: uid("run") }, "ladder", startBtn); });
      box.append(el("div", { class: "x-panel" },
        el("h3", null, L.last ? lastRunText(L.last) : "Start your first run."),
        el("p", { class: "x-msg" }, "Step 1 at ", bdi("$5"), "; every win becomes the next step's stake."),
        el("div", { class: "x-row" }, startBtn)));
      return;
    }

    if (L.pending) { box.append(pendingPanel(L)); return; }

    var p = el("div", { class: "x-panel" },
      el("h3", null, "Step " + L.step + ": stake ", bdi(money(L.stake)), ", target ", bdi(money(L.target))),
      el("p", { class: "x-msg" }, "Build a combo in the slip below and press \u201cLog this combo in the ladder\u201d, or enter one by hand."),
      el("div", { class: "links" }, el("a", { class: "btn", href: "#builder", text: "Go to the slip" }), el("a", { class: "btn", href: "#markets", text: "See markets" })));
    p.append(manualForm(L));
    var abandonRow = el("div", { class: "x-row" });
    var ab = el("button", { type: "button", class: "x-btn", text: "Abandon this run and restart from $5" });
    ab.addEventListener("click", function () {
      confirmRow(abandonRow, "Close this run and start a new one from $5?", function (b) { call("start_run", { id: uid("run") }, "ladder", b); });
    });
    abandonRow.append(ab);
    p.append(abandonRow);
    box.append(p);
  }

  function manualForm(L) {
    var legs = el("textarea", { class: "x-input", rows: "4", placeholder: "One leg per line, e.g. Barcelona vs. Rayo — Over 1.5" });
    var odds = el("input", { class: "x-input", type: "number", step: "0.01", min: "1.01", inputmode: "decimal", placeholder: "2.00" });
    var stake = el("input", { class: "x-input", type: "number", step: "0.01", min: "0.01", inputmode: "decimal", value: String(L.stake) });
    var link = el("input", { class: "x-input", type: "url", inputmode: "url", placeholder: "https://polymarket.com/…" });
    var go = el("button", { type: "button", class: "x-cta", text: "Log combo" });
    go.addEventListener("click", function () {
      call("log_combo", { id: uid("combo"), legs_text: legs.value, odds: parseFloat(odds.value), stake: parseFloat(stake.value), link: link.value.trim(), legs: [] }, "ladder", go);
    });
    return el("details", { class: "x-details" },
      el("summary", null, "Log a combo by hand"),
      el("div", { class: "x-stack" },
        el("label", { class: "x-field" }, el("span", null, "Legs"), legs),
        el("div", { class: "x-grid" },
          el("label", { class: "x-field" }, el("span", null, "Total odds"), odds),
          el("label", { class: "x-field" }, el("span", null, "Stake (USD)"), stake),
          el("label", { class: "x-field" }, el("span", null, "Polymarket link (optional)"), link)),
        el("div", { class: "x-row" }, go)));
  }

  function pendingPanel(L) {
    var c = L.pending;
    var res = (legRes[c.id] = legRes[c.id] || {});
    var list = el("ul", { class: "x-sliplegs" });
    c.legs.forEach(function (l) {
      var w = el("button", { type: "button", class: "x-btn x-btn--won", "aria-pressed": String(res[l.idx] === "won"), "aria-label": "This leg won", text: "✓" });
      var x = el("button", { type: "button", class: "x-btn x-btn--lost", "aria-pressed": String(res[l.idx] === "lost"), "aria-label": "This leg lost", text: "✕" });
      w.addEventListener("click", function () { res[l.idx] = res[l.idx] === "won" ? null : "won"; renderAll(); });
      x.addEventListener("click", function () { res[l.idx] = res[l.idx] === "lost" ? null : "lost"; renderAll(); });
      list.append(el("li", null,
        el("span", { class: "x-legline" }, CL.pickNode(l), l.match ? CL.matchNode(l.match) : null, el("small", null, [l.league, CL.TYPES[l.market_type] || "", l.price ? "price " + l.price.toFixed(2) : ""].filter(Boolean).join(" · "))),
        el("span", { class: "x-row" }, w, x)));
    });
    var row = el("div", { class: "x-row" });
    var won = el("button", { type: "button", class: "x-cta", text: "Combo won" });
    var lost = el("button", { type: "button", class: "x-btn", text: "Combo lost" });
    var legsArr = function (r) { return c.legs.map(function (l) { return r === "won" ? "won" : res[l.idx] || null; }); };
    won.addEventListener("click", function () {
      confirmRow(row, "Log a win? " + money(c.stake * c.odds) + " becomes the next step's stake.", function (b) { call("settle_combo", { id: c.id, result: "won", leg_results: legsArr("won") }, "ladder", b); });
    });
    lost.addEventListener("click", function () {
      confirmRow(row, "Log a loss? This ends the run.", function (b) { call("settle_combo", { id: c.id, result: "lost", leg_results: legsArr("lost") }, "ladder", b); });
    });
    row.append(won, lost);
    return el("div", { class: "x-panel" },
      el("h3", null, "Step " + c.step + ": open combo"),
      el("div", { class: "breakdown" }, el("dl", null,
        el("div", { class: "row" }, el("dt", null, "Total odds"), el("dd", null, bdi(c.odds.toFixed(2)))),
        el("div", { class: "row" }, el("dt", null, "Stake"), el("dd", null, bdi(money(c.stake)))),
        el("div", { class: "row row--total" }, el("dt", null, "Potential payout"), el("dd", null, bdi(money(c.stake * c.odds)))))),
      el("p", { class: "x-msg" }, "Mark each leg's result (optional, for stats), then log the combo's result."),
      list,
      c.link ? el("div", { class: "links" }, el("a", { class: "btn", href: c.link, target: "_blank", rel: "noopener", text: "Combo on Polymarket" })) : null,
      row);
  }

  function renderStats() {
    var box = document.getElementById("stats-body");
    box.textContent = "";
    var d = CL.data;
    if (!d) {
      box.append(el("p", { class: "x-msg", text: CL.hasApp() ? "Loading…" : "Ladder stats show when this page is open in Hark." }));
      return;
    }
    var combos = d.combos.slice().sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; });
    var settled = combos.filter(function (c) { return c.result !== "pending"; });
    var won = settled.filter(function (c) { return c.result === "won"; });
    var staked = settled.reduce(function (s, c) { return s + c.stake; }, 0);
    var returned = won.reduce(function (s, c) { return s + c.payout; }, 0);
    var net = returned - staked;
    var best = 0, streak = 0, cur = 0;
    won.forEach(function (c) { best = Math.max(best, c.step); });
    settled.forEach(function (c) { cur = c.result === "won" ? cur + 1 : 0; streak = Math.max(streak, cur); });
    var legsAll = [], byType = {};
    combos.forEach(function (c) { c.legs.forEach(function (l) { legsAll.push(l); }); });
    var legsDone = legsAll.filter(function (l) { return l.result === "won" || l.result === "lost"; });
    var legsWon = legsDone.filter(function (l) { return l.result === "won"; }).length;
    legsDone.forEach(function (l) {
      var t = byType[l.market_type] = byType[l.market_type] || { w: 0, n: 0 };
      t.n++; if (l.result === "won") t.w++;
    });

    box.append(el("section", { class: "stats" },
      stat(String(d.runs.length), "Runs"),
      stat(best + "/10", "Best step won"),
      stat(money(net), "Net profit / loss"),
      stat(String(streak), "Longest win streak")));

    var bd = el("div", { class: "breakdown" }, el("dl", null,
      row("Combo win rate", settled.length ? pct(won.length / settled.length) : "—", won.length + " of " + settled.length),
      row("Leg win rate", legsDone.length ? pct(legsWon / legsDone.length) : "—", legsWon + " of " + legsDone.length + " marked legs"),
      row("Total staked", money(staked), "Settled combos"),
      row("Total returned", money(returned)),
      el("div", { class: "row row--total" }, el("dt", null, "Net"), el("dd", null, bdi(money(net))))));

    var tb = el("tbody");
    ["fh05", "o15", "dc", "ml", "spread"].forEach(function (k) {
      var t = byType[k] || { w: 0, n: 0 };
      tb.append(el("tr", null, el("th", { scope: "row", text: CL.TYPES[k] }),
        el("td", { class: "num", "data-label": "Win rate", text: t.n ? pct(t.w / t.n) : "—" }),
        el("td", { class: "muted", "data-label": "Legs", text: t.w + " of " + t.n })));
    });
    var types = el("div", { class: "table-wrap" }, el("table", null,
      el("caption", null, "Win rate by market type"),
      el("thead", null, el("tr", null, el("th", { scope: "col", text: "Market" }), el("th", { scope: "col", text: "Win rate" }), el("th", { scope: "col", text: "Legs" }))),
      tb));
    box.append(el("div", { class: "pair" }, bd, types));

    if (combos.length) {
      var hb = el("tbody");
      combos.slice().reverse().forEach(function (c) {
        var resText = c.result === "won" ? el("span", { class: "x-pos", text: "Won " + money(c.payout) }) : c.result === "lost" ? el("span", { class: "x-neg", text: "Lost" }) : el("span", { class: "chip", text: "Open" });
        var legsCell = el("td", { "data-label": "Legs" });
        (c.legs.length ? c.legs : [{ pick: c.legs_text }]).forEach(function (l, i) {
          legsCell.append(el("div", null, l.match ? [CL.matchNode(l.match), " — "] : null, el("bdi", null, l.pick || ""),
            l.result ? el("span", { class: l.result === "won" ? "x-pos" : "x-neg", text: l.result === "won" ? " ✓" : " ✕" }) : null));
        });
        hb.append(el("tr", null,
          el("th", { scope: "row", class: "rowhead" }, fmtDate(c.created_at), el("small", null, "Step " + c.step)),
          legsCell,
          el("td", { class: "num", "data-label": "Odds" }, bdi(c.odds.toFixed(2))),
          el("td", { class: "num", "data-label": "Stake" }, bdi(money(c.stake))),
          el("td", { "data-label": "Result" }, resText)));
      });
      box.append(el("div", { class: "table-wrap" }, el("table", null,
        el("caption", null, "Combo history, newest first"),
        el("thead", null, el("tr", null, ["Date", "Legs", "Odds", "Stake", "Result"].map(function (h) { return el("th", { scope: "col", text: h }); }))),
        hb)));
    } else {
      box.append(el("p", { class: "x-msg", text: "No combos logged yet." }));
    }

    if (CL.isLocal()) box.append(localTools());
    if (d.is_owner) {
      var r = el("div", { class: "x-row" });
      var reset = el("button", { type: "button", class: "x-btn", text: CL.isLocal() ? "Clear all data in this browser" : "Clear all data" });
      reset.addEventListener("click", function () {
        confirmRow(r, "Permanently delete every run and combo?", function (b) { call("reset_all", {}, "ladder", b); });
      });
      r.append(reset);
      box.append(r);
    }
  }
  function stat(fig, label) { return el("div", { class: "stat" }, el("span", { class: "stat__fig" }, bdi(fig)), el("span", { class: "stat__label", text: label })); }
  function row(label, val, small) { return el("div", { class: "row" }, el("dt", null, label, small ? el("small", null, small) : null), el("dd", null, bdi(val))); }

  /* ---------- Slip ---------- */
  CL.inSlip = function (key) { return CL.slip.some(function (l) { return l.key === key; }); };
  CL.toggleLeg = function (leg) {
    var i = CL.slip.findIndex(function (l) { return l.key === leg.key; });
    if (i >= 0) CL.slip.splice(i, 1);
    else if (CL.slip.length >= 5) { flash("slip", "Maximum 5 legs; remove one first.", true); return; }
    else CL.slip.push(leg);
    flash("slip", "");
    renderSlip();
    if (CL.onSlip) CL.onSlip();
  };
  CL.setSlip = function (legs) { CL.slip = legs.slice(0, 10); flash("slip", ""); renderSlip(); if (CL.onSlip) CL.onSlip(); };

  /* ---------- Combo search: one leg per group (match), 2 to maxK legs, total cost (log odds) in [lo, hi], max total value.
     Dynamic programming over (legs, cost bucket); buckets align on lo so in-range and below-range states never share one.
     job.step(ms) works for at most ms and returns true when done; job.best(n) = best combo of at most n legs, or null. */
  CL.ANY_LEGS = 10;
  /* Mixed rule: at most one leg per market type group. Each leg carries t = its group index (0..4). */
  CL.TYPE_GROUPS = ["o15", "fh05", "dc", "ml", "spread"];
  CL.MIXED_MAX = CL.TYPE_GROUPS.length;
  CL.comboJob = function (groups, o) {
    if (o.mixed) return mixedJob(groups, o);
    var lo = o.lo, hi = o.hi, K = o.maxK, step = lo / Math.max(1, Math.round(lo / 0.0025));
    var nb = Math.floor(hi / step) + 1, gi = 0, eps = 1e-9;
    var best = [];
    for (var k = 0; k <= K; k++) best.push(new Array(nb));
    best[0][0] = { v: 0, c: 0, n: null };
    var clock = window.performance && performance.now ? function () { return performance.now(); } : Date.now;
    function one(g) {
      for (var k = K - 1; k >= 0; k--) {
        var row = best[k], nxt = best[k + 1];
        var adds = [];
        for (var b = 0; b < nb; b++) {
          var s = row[b];
          if (!s) continue;
          for (var j = 0; j < g.length; j++) {
            var L = g[j], c2 = s.c + L.cost;
            if (c2 > hi + eps) continue;
            var b2 = Math.floor(c2 / step + eps), v2 = s.v + L.val, t = nxt[b2];
            if (!t || v2 > t.v) adds.push([b2, { v: v2, c: c2, n: { leg: L, prev: s.n } }]);
          }
        }
        /* Apply after scanning, so one group adds at most one leg to a state. */
        for (var a = 0; a < adds.length; a++) { var t2 = nxt[adds[a][0]]; if (!t2 || adds[a][1].v > t2.v) nxt[adds[a][0]] = adds[a][1]; }
      }
    }
    var last = 0;
    return {
      /* Stops before a group that would likely run past ms (judged by the last group's cost); always does at least one. */
      step: function (ms) {
        var t0 = clock(), g0 = gi;
        while (gi < groups.length) {
          if (gi > g0 && clock() - t0 + last > ms) break;
          var t1 = clock(); one(groups[gi++]); last = clock() - t1;
        }
        return gi >= groups.length;
      },
      est: function () { return last; },
      best: function (n) {
        var top = null, b0 = Math.round(lo / step);
        for (var k = 2; k <= Math.min(n, K); k++) for (var b = b0; b < nb; b++) {
          var s = best[k][b];
          if (s && s.c >= lo - eps && s.c <= hi + eps && (!top || s.v > top.v + eps)) top = { v: s.v, c: s.c, k: k, n: s.n };
        }
        if (!top) return null;
        var legs = [];
        for (var x = top.n; x; x = x.prev) legs.unshift(x.leg);
        return { legs: legs, cost: top.c, val: top.v };
      },
    };
  };
  /* Mixed search: states keyed by (mask of type groups used, cost bucket); legs = bits in the mask, at most maxK.
     Only filled buckets are scanned, so each group stays cheap; job.step / job.best work as above. */
  function mixedJob(groups, o) {
    var lo = o.lo, hi = o.hi, T = CL.MIXED_MAX, K = Math.min(o.maxK, T), step = lo / Math.max(1, Math.round(lo / 0.0025));
    var nb = Math.floor(hi / step) + 1, gi = 0, eps = 1e-9, M = 1 << T;
    var best = [], filled = [], bits = [];
    for (var m = 0; m < M; m++) {
      best.push(new Array(nb)); filled.push([]);
      var c = 0; for (var q = m; q; q >>= 1) c += q & 1; bits.push(c);
    }
    best[0][0] = { v: 0, c: 0, n: null }; filled[0].push(0);
    var clock = window.performance && performance.now ? function () { return performance.now(); } : Date.now;
    function one(g) {
      var adds = [];
      for (var m = 0; m < M; m++) {
        if (bits[m] >= K || !filled[m].length) continue;
        var row = best[m], fl = filled[m];
        for (var i = 0; i < fl.length; i++) {
          var s = row[fl[i]];
          for (var j = 0; j < g.length; j++) {
            var L = g[j], bit = 1 << L.t;
            if (L.t == null || L.t < 0 || (m & bit)) continue;
            var c2 = s.c + L.cost;
            if (c2 > hi + eps) continue;
            var m2 = m | bit, b2 = Math.floor(c2 / step + eps), v2 = s.v + L.val, t = best[m2][b2];
            if (!t || v2 > t.v) adds.push([m2, b2, { v: v2, c: c2, n: { leg: L, prev: s.n } }]);
          }
        }
      }
      /* Apply after scanning, so one group (match) adds at most one leg to a state. */
      for (var a = 0; a < adds.length; a++) {
        var A = adds[a], cur = best[A[0]][A[1]];
        if (!cur) filled[A[0]].push(A[1]);
        if (!cur || A[2].v > cur.v) best[A[0]][A[1]] = A[2];
      }
    }
    var last = 0;
    return {
      step: function (ms) {
        var t0 = clock(), g0 = gi;
        while (gi < groups.length) {
          if (gi > g0 && clock() - t0 + last > ms) break;
          var t1 = clock(); one(groups[gi++]); last = clock() - t1;
        }
        return gi >= groups.length;
      },
      est: function () { return last; },
      best: function (n) {
        var top = null, cap = Math.min(n, K);
        for (var m = 0; m < M; m++) {
          if (bits[m] < 2 || bits[m] > cap) continue;
          var fl = filled[m];
          for (var i = 0; i < fl.length; i++) {
            var s = best[m][fl[i]];
            if (s.c >= lo - eps && s.c <= hi + eps && (!top || s.v > top.v + eps)) top = { v: s.v, c: s.c, n: s.n };
          }
        }
        if (!top) return null;
        var legs = [];
        for (var x = top.n; x; x = x.prev) legs.unshift(x.leg);
        return { legs: legs, cost: top.c, val: top.v };
      },
    };
  }
  /* The same search in idle chunks of at most 8 ms; resolves with the job. */
  CL.comboSearch = function (groups, o) {
    var job = CL.comboJob(groups, o);
    var idle = window.requestIdleCallback ? function (f) { window.requestIdleCallback(f, { timeout: 200 }); } : function (f) { setTimeout(f, 16); };
    return new Promise(function (res) { (function go() { if (job.step(8)) res(job); else idle(go); })(); });
  };

  function slipCalc() {
    var prod = CL.slip.reduce(function (a, l) { return a * l.price; }, 1);
    var counts = {};
    CL.slip.forEach(function (l) { counts[l.slug] = (counts[l.slug] || 0) + 1; });
    var odds = CL.slip.length ? 1 / prod : 0;
    return { prod: prod, odds: odds, counts: counts, dup: Object.keys(counts).some(function (k) { return counts[k] > 1; }), good: CL.slip.length >= 3 && odds >= 1.9 && odds <= 2.2 };
  }

  function renderSlip() {
    var box = document.getElementById("slip");
    var bar = document.getElementById("slipbar");
    var L = ladder();
    var s = slipCalc();
    box.textContent = "";
    box.className = "x-panel" + (s.good && !s.dup ? " x-panel--good" : "");
    box.append(el("div", { class: "x-spread" }, el("h3", null, "Slip ", el("span", { class: "pill", text: CL.slip.length + " of 5 legs" })),
      CL.slip.length ? el("button", { type: "button", class: "x-btn", text: "Clear", onclick: function () { CL.setSlip([]); } }) : null));
    if (!CL.slip.length) {
      box.append(el("p", { class: "x-msg", text: "No legs picked yet. Add legs from the market tabs below, or press \u201cSuggest combos\u201d." }), msgNode("slip"));
      bar.hidden = true;
      return;
    }
    var ul = el("ul", { class: "x-sliplegs" });
    CL.slip.forEach(function (l) {
      var dup = s.counts[l.slug] > 1;
      ul.append(el("li", { class: dup ? "is-dup" : "" },
        el("span", { class: "x-legline" }, CL.pickNode(l), CL.matchNode(l.match, l.teams), el("small", null, (dup ? "Two legs from one match! · " : "") + l.league + " · " + CL.TYPES[l.type] + " · price " + l.price.toFixed(2) + " (odds " + (1 / l.price).toFixed(2) + ")")),
        el("button", { type: "button", class: "x-btn", "aria-label": "Remove " + l.pick, text: "✕", onclick: function () { CL.toggleLeg(l); } })));
    });
    box.append(ul);
    box.append(el("div", { class: "breakdown" }, el("dl", null,
      row("Combined probability (product of prices)", pct(s.prod), s.prod.toFixed(3)),
      el("div", { class: "row" }, el("dt", null, "Total odds", s.good ? el("span", { class: "dot", text: " Within 1.90 to 2.20" }) : el("small", null, "Target: 1.90 to 2.20")), el("dd", null, bdi(s.odds.toFixed(2)))),
      row("Current step stake", money(L.stake), "Step " + L.step),
      el("div", { class: "row row--total" }, el("dt", null, "Potential payout"), el("dd", null, bdi(money(L.stake * s.odds)))))));

    var notes = [];
    if (CL.slip.length < 3) notes.push("At least 3 legs are needed.");
    if (s.dup) notes.push("Only one leg per match is allowed.");
    if (L.pending) notes.push("You have an open combo in the ladder; log its result first.");
    if (notes.length) box.append(el("p", { class: "x-msg x-msg--err", text: notes.join(" ") }));

    var seen = {}, links = el("div", { class: "links" });
    CL.slip.forEach(function (l) {
      if (seen[l.slug]) return; seen[l.slug] = 1;
      links.append(el("a", { class: "btn", href: CL.pmUrl(l.code, l.slug), target: "_blank", rel: "noopener", text: l.match }));
    });
    var logBtn = el("button", { type: "button", class: "x-cta", text: "Log this combo in the ladder" });
    logBtn.disabled = CL.slip.length < 3 || s.dup || !!L.pending;
    logBtn.addEventListener("click", async function () {
      var ok = await call("log_combo", {
        id: uid("combo"), stake: L.stake, odds: Math.round(s.odds * 1000) / 1000, link: "",
        legs: CL.slip.map(function (l) { return { match: l.match, league: l.league, marketType: l.type, pick: l.pick, price: l.price }; }),
      }, "slip", logBtn);
      if (ok) { CL.setSlip([]); flash("slip", "Logged. Mark the result in the ladder after the matches."); document.getElementById("ladder").scrollIntoView({ behavior: "smooth" }); }
    });
    box.append(el("p", { class: "x-label", text: "Open the matches in Polymarket combos:" }), links, el("div", { class: "x-row" }, logBtn), msgNode("slip"));

    bar.hidden = false;
    bar.className = "x-slipbar" + (s.good && !s.dup ? " is-good" : "");
    var t = document.getElementById("slipbar-text");
    t.textContent = "";
    t.append(CL.slip.length + (CL.slip.length === 1 ? " leg" : " legs") + " · odds ", el("span", { class: "x-sb-odds x-ltr", text: s.odds.toFixed(2) }), " · payout ", bdi(money(L.stake * s.odds)));
  }
  CL.renderSlip = renderSlip;

  function renderAll() {
    var L = ladder();
    renderHero(L);
    renderSteps(L);
    renderPanel(L);
    renderStats();
    renderSlip();
    if (CL.onData) CL.onData();
  }
  CL.renderAll = renderAll;

  function goLocal() {
    CL.mode = "local";
    CL.data = Local.view(Local.read());
    flash("ladder", "");
    renderAll();
    /* Stats, tables and missing players come from Flashscore files loaded by fsstats.js; intel.json (API-Football/Wikipedia) is no longer used. */
  }
  async function init() {
    if (!(window.Hark && window.Hark.app)) { goLocal(); return; }
    CL.mode = "hark";
    try {
      await loadHark();
    } catch (e) {
      /* Known Hark answers keep Hark mode; anything else means no backend. */
      if (e && ERR[e.code]) { CL.intelState = "err"; CL.intelErr = "Hark backend: " + ERR[e.code]; flash("ladder", ERR[e.code], true); renderAll(); return; }
      goLocal();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
