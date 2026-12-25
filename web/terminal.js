/* ============================================================================
   SMART MONEY TERMINAL — UNIFIED 12-WORKSPACE ENGINE
   Preserves 100% of backend APIs, SMC calculations, replay, broker SSE, and
   classic Sector Map / Strategy Lab modules.
   ============================================================================ */
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmtPct = (x, d = 2) => x == null || !isFinite(x) ? "N/A" : `${x > 0 ? "+" : ""}${Number(x).toFixed(d)}%`;
  const fmtPx = (x, d = 2) => x == null || !isFinite(x) ? "N/A" : Number(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtNum = (x, d = 2) => x == null || !isFinite(x) ? "N/A" : Number(x).toFixed(d);
  const clockIST = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const hmFromMin = m => { const t = 555 + Math.max(0, Math.min(375, m)); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  const dateLabel = d => new Date(d + "T12:00:00+05:30").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  const isLight = () => document.documentElement.classList.contains("light");
  const cssVar = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  const isIndexSym = s => ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY", "INDIAVIX"].includes(s) || String(s || "").startsWith("^");

  // ---------- Persisted Preferences (Schema v2 with safe migration) ----------
  const STORE_KEY = "ml-term-v1";
  const OV_DEFAULT_ORDER = ["indices", "dq", "regime", "breadth", "displacement", "tables"];
  const DEFAULT_PREFS = {
    schemaVersion: 2,
    railCol: false,
    preset: "overview",
    defaultWs: "overview",
    watchlist: ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN"],
    scannerView: "table",
    scannerPresets: [],
    scannerCols: { sector: true, ltp: true, pct: true, struct: true, ob: true, fvg: true, liq: true, disp: true, time: true, mini: true },
    alertCooldownSec: 300,
    disp: { mode: "A", opacity: 0.72, width: 1.2, connectors: true, indices: true, matrix: true, tiles: true, beads: true, leadersN: 10, custom: [] },
    lay: { ob: true, fvg: true, structure: true, liquidity: true, vwap: true, trades: false },
    ovOrder: [...OV_DEFAULT_ORDER],
    ovHidden: [],
    customWorkspaces: [],
  };
  let PREFS = loadPrefs();
  let EDIT_MODE = false;
  let QUANT_TAB = "stats";
  let CORR_WIN = 20;
  let CORR_SCOPE = "sectors";
  let LIQ_FILTER = "all";
  let DIST_BIN = null;
  function loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      const merged = {
        ...DEFAULT_PREFS, ...raw,
        schemaVersion: 2,
        scannerCols: { ...DEFAULT_PREFS.scannerCols, ...(raw.scannerCols || {}) },
        disp: { ...DEFAULT_PREFS.disp, ...(raw.disp || {}) },
        lay: { ...DEFAULT_PREFS.lay, ...(raw.lay || {}) },
        ovOrder: Array.isArray(raw.ovOrder) && raw.ovOrder.length ? raw.ovOrder.filter(k => OV_DEFAULT_ORDER.includes(k)) : [...OV_DEFAULT_ORDER],
        ovHidden: Array.isArray(raw.ovHidden) ? raw.ovHidden.filter(k => OV_DEFAULT_ORDER.includes(k)) : [],
        customWorkspaces: Array.isArray(raw.customWorkspaces) ? raw.customWorkspaces : [],
      };
      OV_DEFAULT_ORDER.forEach(k => { if (!merged.ovOrder.includes(k)) merged.ovOrder.push(k); });
      return merged;
    } catch (e) { return JSON.parse(JSON.stringify(DEFAULT_PREFS)); }
  }
  function savePrefs() { try { localStorage.setItem(STORE_KEY, JSON.stringify(PREFS)); } catch (e) {} }
  const QE = () => window.QuantEngine;

  // ---------- Runtime State ----------
  let WS = "overview";
  let D = null;               // latest /api/sm/live or replay payload
  let BY = {};                // sym -> stock
  let PATHS = {};             // sym -> intraday [[min, pct], ...]
  let LAST_FULL = 0;
  let LAST_OK = 0;
  let FETCH_ERR = 0;
  let EXTRA_IDX = {};         // optional FINNIFTY, MIDCPNIFTY, INDIAVIX from /api/horizon or /api/sm/quote
  let BREADTH_HIST = [];      // [{t, bull, bear}]
  let SELECTED_SECTOR = null;
  let SELECTED_SYM = "NIFTY";
  let HOVER = null;           // {type: "stock"|"sector", key}
  let CROSS = null;           // {mx, my} on displacement chart
  let ZOOM = { scaleX: 1, panX: 0, scaleY: 1, panY: 0 };
  let DRAG = null;
  let PTS = {}, ROWS = [], CONN = [], BEADS = [], G = null;

  // Replay State
  let REPLAY = null;          // {date, m, playing}
  let RP_DATES = [];
  let RP_SEQ = 0;

  // Scanner State
  let SCAN = { q: "", side: "all", sector: "all", struct: "all", sweep: "all", minDisp: 0, watchOnly: false, sortBy: "dispAbs", sortDir: -1, page: 0, pageSize: 50 };

  // Sector State
  let SEC_SORT = { col: "pct", dir: -1 };

  // Alerts State
  let ALERTS = [];            // {id, sev, type, sym, sector, msg, t, ts, read}
  let ALERT_SEEN = {};        // dedupKey -> timestamp ms
  let ALERT_FILTER = { q: "", type: "all", sev: "all", unreadOnly: false };

  // Stock Intelligence Chart State
  let MC = null, MS = null, MV = null, MD = null, MTF = "5m", MQ = null, PL = [], RPT = null, RSEQ = 0, TR = null, TSTRAT = "candidate", TEXIT = "", TSEQ = 0, TLIST = null, SLIST = null, SEXITS = {}, SMK = [], STK_RO = null, STK_RAF = 0;

  // Global mouseup handler (registered ONCE to prevent listener leaks)
  window.addEventListener("mouseup", () => { DRAG = null; });

  // ---------- Theme ----------
  function renderThemeBtn() {
    const lt = isLight();
    const b = $("btn-theme");
    if (b) b.innerHTML = lt
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  }
  function toggleTheme() {
    document.documentElement.classList.toggle("light");
    try { localStorage.setItem("ml-theme", isLight() ? "light" : "dark"); } catch (e) {}
    renderThemeBtn();
    applyChartTheme();
    if (D) renderActiveWorkspace(true);
  }
  $("btn-theme").addEventListener("click", toggleTheme);
  renderThemeBtn();

  // ---------- Navigation & Presets ----------
  function setWorkspace(ws, opts = {}) {
    // Clear inactive displacement container so IDs (#disp-stage, #dp-modes, etc.) never collide
    if (ws !== "overview" && $("ws-overview")) $("ws-overview").innerHTML = "";
    if (ws !== "displacement" && $("ws-displacement")) $("ws-displacement").innerHTML = "";
    if (ws !== "stock") {
      if (STK_RAF) { cancelAnimationFrame(STK_RAF); STK_RAF = 0; }
      if (STK_RO) { STK_RO.disconnect(); STK_RO = null; }
      if (MC) { try { MC.remove(); } catch (e) {} MC = null; MS = null; MV = null; PL = []; }
    }
    WS = ws;
    document.querySelectorAll("#rail .nav-item").forEach(b => b.classList.toggle("on", b.dataset.ws === ws));
    document.querySelectorAll(".ws-view").forEach(v => v.classList.toggle("on", v.id === `ws-${ws}`));
    $("sector-host").classList.toggle("on", ws === "sectormap");
    $("lab-host").classList.toggle("on", ws === "lab");
    document.getElementById("shell").classList.remove("rail-mobile");
    if (ws === "sectormap" && window.ensureMounted) window.ensureMounted("sector-host", "/sector.html");
    if (ws === "lab" && window.ensureMounted) window.ensureMounted("lab-host", "/lab.html");
    if (ws === "stock" && opts.sym) { SELECTED_SYM = opts.sym; MTF = opts.tf || (isIndexSym(opts.sym) ? "5m" : "5m"); }
    renderActiveWorkspace(true);
    if (ws === "stock") loadStockChart();
    if (ws === "replay" && !RP_DATES.length) loadReplayDates();
    try { history.replaceState(null, "", `#${ws}`); } catch (e) {}
  }

  document.querySelectorAll("#rail .nav-item").forEach(b => b.addEventListener("click", () => setWorkspace(b.dataset.ws)));
  $("brand-home").addEventListener("click", () => setWorkspace("overview"));
  $("btn-settings").addEventListener("click", () => setWorkspace("settings"));
  $("btn-rail").addEventListener("click", () => {
    const sh = $("shell");
    if (innerWidth <= 720) { sh.classList.toggle("rail-mobile"); return; }
    PREFS.railCol = !PREFS.railCol;
    sh.classList.toggle("rail-col", PREFS.railCol);
    savePrefs();
    setTimeout(() => { if (D && (WS === "overview" || WS === "displacement")) drawDisplacement(); }, 80);
  });
  if (PREFS.railCol) $("shell").classList.add("rail-col");

  $("btn-fs").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  // Workspace Presets (9 institutional presets)
  const PRESETS = {
    overview: () => { PREFS.disp.mode = "A"; PREFS.disp.tiles = true; PREFS.disp.connectors = true; setWorkspace("overview"); },
    intraday: () => { PREFS.disp.mode = "B"; PREFS.disp.tiles = true; PREFS.disp.connectors = true; SCAN.side = "all"; setWorkspace("overview"); },
    smc: () => { SCAN.struct = "any"; setWorkspace("scanner"); },
    rotation: () => setWorkspace("sectors"),
    quant: () => setWorkspace("quant"),
    liquidity: () => setWorkspace("liquidity"),
    indices: () => setWorkspace("indices"),
    minimal: () => { PREFS.railCol = true; $("shell").classList.add("rail-col"); PREFS.disp.tiles = false; PREFS.disp.connectors = false; PREFS.disp.matrix = false; setWorkspace("displacement"); },
    fullviz: () => { PREFS.disp.mode = "A"; PREFS.disp.tiles = true; PREFS.disp.connectors = true; PREFS.disp.matrix = true; setWorkspace("displacement"); },
  };
  if ($("btn-edit-ws")) {
    $("btn-edit-ws").addEventListener("click", () => {
      EDIT_MODE = !EDIT_MODE;
      document.body.classList.toggle("ws-editing", EDIT_MODE);
      $("btn-edit-ws").classList.toggle("active", EDIT_MODE);
      $("btn-edit-ws").textContent = EDIT_MODE ? "Done Editing" : "Edit Layout";
      if (WS !== "overview") setWorkspace("overview"); else renderOverview();
    });
  }
  $("preset-sel").value = PREFS.preset || "overview";
  $("preset-sel").addEventListener("change", e => {
    const p = e.target.value;
    PREFS.preset = p; savePrefs();
    (PRESETS[p] || PRESETS.overview)();
  });

  // ---------- Global Search ----------
  const gInp = $("gsearch"), gDrop = $("gsearch-drop");
  let gIdx = -1, gRows = [];
  function updateSearch() {
    const q = gInp.value.trim().toUpperCase();
    if (!q || !D) { gDrop.classList.remove("open"); gRows = []; return; }
    const out = [];
    for (const s of (D.sectors || [])) if (s.name.toUpperCase().includes(q)) out.push({ type: "sector", name: s.name, pct: s.pct });
    for (const k of ["NIFTY", "BANKNIFTY", "SENSEX"]) if (k.includes(q) && D.indices[k]) out.push({ type: "index", sym: k, pct: D.indices[k].pct, ltp: D.indices[k].ltp });
    for (const s of (D.stocks || [])) {
      if (s.sym.includes(q) || (s.name || "").toUpperCase().includes(q)) out.push({ type: "stock", sym: s.sym, name: s.name, sector: s.sector, pct: s.pct, ltp: s.ltp });
      if (out.length >= 16) break;
    }
    gRows = out; gIdx = out.length ? 0 : -1;
    gDrop.innerHTML = out.length ? out.map((r, i) => r.type === "sector"
      ? `<div class="tb-srow ${i === gIdx ? "sel" : ""}" data-i="${i}"><span><b>${esc(r.name)}</b> <span class="tag">SECTOR</span></span><span class="num ${r.pct >= 0 ? "up" : "dn"}">${fmtPct(r.pct)}</span></div>`
      : `<div class="tb-srow ${i === gIdx ? "sel" : ""}" data-i="${i}"><span><b>${esc(r.sym)}</b> <span class="mut">${esc(r.type === "index" ? "INDEX" : r.sector)}</span></span><span class="num ${r.pct >= 0 ? "up" : "dn"}">${fmtPx(r.ltp)} (${fmtPct(r.pct)})</span></div>`
    ).join("") : '<div class="tb-srow mut">No matching symbols or sectors</div>';
    gDrop.classList.add("open");
  }
  function pickSearch(i) {
    const r = gRows[i]; if (!r) return;
    gDrop.classList.remove("open"); gInp.value = ""; gInp.blur();
    if (r.type === "sector") { SELECTED_SECTOR = r.name; SCAN.sector = r.name; setWorkspace("sectors"); }
    else openStock(r.sym);
  }
  gInp.addEventListener("input", updateSearch);
  gInp.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); gIdx = Math.min(gRows.length - 1, gIdx + 1); gDrop.querySelectorAll(".tb-srow").forEach((el, i) => el.classList.toggle("sel", i === gIdx)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); gIdx = Math.max(0, gIdx - 1); gDrop.querySelectorAll(".tb-srow").forEach((el, i) => el.classList.toggle("sel", i === gIdx)); }
    else if (e.key === "Enter" && gIdx >= 0) { e.preventDefault(); pickSearch(gIdx); }
    else if (e.key === "Escape") { gDrop.classList.remove("open"); gInp.blur(); }
  });
  gDrop.addEventListener("click", e => { const r = e.target.closest(".tb-srow[data-i]"); if (r) pickSearch(+r.dataset.i); });
  document.addEventListener("click", e => { if (!e.target.closest(".tb-search")) gDrop.classList.remove("open"); });

  // ---------- Keyboard Shortcuts ----------
  document.addEventListener("keydown", e => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    if (e.key === "/") { e.preventDefault(); gInp.focus(); return; }
    if (e.key === "Escape") { $("notif-drawer").classList.remove("on"); $("lpm").classList.remove("on"); return; }
    if (e.key === "[") { $("btn-rail").click(); return; }
    if (e.key.toLowerCase() === "t") { toggleTheme(); return; }
    if (e.key.toLowerCase() === "f") { $("btn-fs").click(); return; }
    if (e.key.toLowerCase() === "a") { toggleNotifDrawer(); return; }
    if (e.key.toLowerCase() === "w") { setWorkspace("watchlist"); return; }
    const map = { "1": "overview", "2": "sectors", "3": "displacement", "4": "scanner", "5": "stock", "6": "indices", "7": "quant", "8": "liquidity", "9": "replay" };
    if (map[e.key]) setWorkspace(map[e.key]);
  });

  // ---------- Clock & Status Pills ----------
  function updateHeaderStatus() {
    $("ist-clock").textContent = clockIST();
    if (LAST_OK) $("last-upd").textContent = new Date(LAST_OK).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const srcPill = $("pill-source"), srcTx = $("pill-source-tx");
    const mktPill = $("pill-mkt"), mktTx = $("pill-mkt-tx");
    const bs = window.BROKER_STATUS;
    const age = LAST_OK ? (Date.now() - LAST_OK) / 1000 : 999;

    if (REPLAY) {
      srcPill.className = "status-pill replay";
      srcTx.textContent = `REPLAY · ${hmFromMin(REPLAY.m)}`;
      mktPill.className = "status-pill replay";
      mktTx.textContent = REPLAY.date;
      return;
    }
    if (FETCH_ERR >= 3 || !D) {
      srcPill.className = "status-pill disconnected";
      srcTx.textContent = FETCH_ERR >= 3 ? "DISCONNECTED" : "CONNECTING...";
    } else if (bs && bs.mode !== "free" && bs.state === "live") {
      srcPill.className = "status-pill live";
      srcTx.textContent = `LIVE · ${bs.name.toUpperCase()}`;
    } else if (age > 60 && D && D.market === "open") {
      srcPill.className = "status-pill stale";
      srcTx.textContent = `STALE · ${Math.round(age)}s`;
    } else {
      srcPill.className = "status-pill delayed";
      srcTx.textContent = "DELAYED · FREE";
    }
    if (D) {
      const m = String(D.market || "closed").toUpperCase();
      mktPill.className = m === "OPEN" ? "status-pill live" : "status-pill closed";
      mktTx.textContent = m === "OPEN" ? "SESSION OPEN" : `MARKET ${m}`;
    }
  }
  setInterval(updateHeaderStatus, 1000);
  window.addEventListener("ml:broker", updateHeaderStatus);

  // ---------- Notification Drawer ----------
  function toggleNotifDrawer() {
    const d = $("notif-drawer");
    d.classList.toggle("on");
    if (d.classList.contains("on")) renderNotifDrawer();
  }
  $("btn-alerts").addEventListener("click", toggleNotifDrawer);
  $("notif-drawer").addEventListener("click", e => {
    if (e.target === $("notif-drawer") || e.target.hasAttribute("data-close-drawer")) $("notif-drawer").classList.remove("on");
  });
  $("notif-readall").addEventListener("click", () => { ALERTS.forEach(a => a.read = true); updateBadges(); renderNotifDrawer(); if (WS === "alerts") renderAlerts(); });
  $("notif-open-full").addEventListener("click", () => { $("notif-drawer").classList.remove("on"); setWorkspace("alerts"); });

  function updateBadges() {
    const unread = ALERTS.filter(a => !a.read).length;
    const b = $("alert-badge");
    b.hidden = unread === 0;
    b.textContent = unread > 99 ? "99+" : String(unread);
    $("cnt-alerts").textContent = String(ALERTS.length);
    $("cnt-watch").textContent = String(PREFS.watchlist.length);
    $("cnt-scanner").textContent = D && D.stocks ? String(D.stocks.length) : "0";
  }

  function pushAlert(type, sev, sym, sector, msg, tStr, dedupKey) {
    const now = Date.now();
    const cd = (PREFS.alertCooldownSec || 300) * 1000;
    if (dedupKey && ALERT_SEEN[dedupKey] && now - ALERT_SEEN[dedupKey] < cd) return;
    if (dedupKey) ALERT_SEEN[dedupKey] = now;
    ALERTS.unshift({ id: `${now}-${Math.random().toString(36).slice(2, 6)}`, type, sev, sym, sector, msg, t: tStr || clockIST().slice(0, 5), ts: now, read: false });
    if (ALERTS.length > 250) ALERTS.length = 250;
  }

  function scanForAlerts(nd) {
    if (!nd || !nd.stocks || REPLAY) return;
    const nowStr = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    for (const s of nd.stocks) {
      const r = s.read || {}, st = r.struct;
      if (st && st.time && s.rank <= 25) {
        pushAlert(st.type, st.type === "CHoCH" ? "warn" : (st.dir === "bull" ? "bull" : "bear"), s.sym, s.sector,
          `${st.type} ${st.dir === "bull" ? "bullish ↑" : "bearish ↓"} at ${st.time}`, st.time, `${s.sym}:${st.type}:${st.dir}:${st.time}`);
      }
      if (s.liq && s.liq.length && s.rank <= 25) {
        pushAlert("LIQUIDITY", "warn", s.sym, s.sector, `Swept ${s.liq.join(" + ")} level`, nowStr, `${s.sym}:LIQ:${s.liq.join(",")}`);
      }
      if (Math.abs(s.disp || 0) >= 2.2) {
        pushAlert("DISPLACEMENT", s.disp > 0 ? "bull" : "bear", s.sym, s.sector,
          `Displacement ${s.disp > 0 ? "+" : ""}${fmtNum(s.disp)}× (${fmtPct(s.from_open)} from open)`, nowStr, `${s.sym}:DISP:${Math.sign(s.disp)}`);
      }
      if (r.ob && Math.abs(r.ob.dist_pct) <= 0.3 && s.rank <= 25) {
        pushAlert("OB", r.ob.dir > 0 ? "bull" : "bear", s.sym, s.sector,
          `Near ${r.ob.dir > 0 ? "Bullish" : "Bearish"} OB (${Math.abs(r.ob.dist_pct)}% away)`, nowStr, `${s.sym}:OB:${r.ob.lo}-${r.ob.hi}`);
      }
      if (r.fvg && Math.abs(r.fvg.dist_pct) <= 0.25 && s.rank <= 25) {
        pushAlert("FVG", r.fvg.dir > 0 ? "bull" : "bear", s.sym, s.sector,
          `Near FVG zone (${Math.abs(r.fvg.dist_pct)}% away)`, nowStr, `${s.sym}:FVG:${r.fvg.lo}-${r.fvg.hi}`);
      }
    }
    updateBadges();
  }

  function renderNotifDrawer() {
    const el = $("notif-drawer-body");
    if (!ALERTS.length) { el.innerHTML = '<div class="empty-state">No market alerts captured yet.</div>'; return; }
    el.innerHTML = `<div class="ev-list" style="max-height:none">${ALERTS.slice(0, 60).map(a => `
      <div class="ev-row ${a.read ? "" : "unread"}" data-aid="${a.id}" data-sym="${esc(a.sym)}">
        <span class="ev-t">${esc(a.t)}</span>
        <div style="min-width:0">
          <div><b class="mono">${esc(a.sym)}</b> <span class="mut" style="font-size:10px">${esc(a.sector)}</span></div>
          <div class="mut" style="font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.msg)}</div>
        </div>
        <span class="tag ${a.sev === "bull" ? "bull" : a.sev === "bear" ? "bear" : a.sev === "warn" ? "warn" : ""}">${esc(a.type)}</span>
      </div>`).join("")}</div>`;
    el.querySelectorAll(".ev-row").forEach(r => r.addEventListener("click", () => {
      const a = ALERTS.find(x => x.id === r.dataset.aid); if (a) a.read = true;
      updateBadges(); $("notif-drawer").classList.remove("on");
      if (r.dataset.sym) openStock(r.dataset.sym);
    }));
  }

  // ---------- Helpers: open stock / watchlist ----------
  function openStock(sym, tf) {
    SELECTED_SYM = sym;
    if (tf) MTF = tf;
    setWorkspace("stock", { sym, tf });
  }
  function toggleWatch(sym) {
    const i = PREFS.watchlist.indexOf(sym);
    if (i >= 0) PREFS.watchlist.splice(i, 1); else PREFS.watchlist.push(sym);
    savePrefs(); updateBadges();
  }
  window.openStock = openStock;

  // ---------- Sparkline helper ----------
  function drawSpark(canvas, path, isUp) {
    if (!canvas || !path || path.length < 2) return;
    const dpr = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const vals = path.map(p => Array.isArray(p) ? p[1] : p);
    const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0), rng = (hi - lo) || 1;
    const y0 = H - 2 - ((0 - lo) / rng) * (H - 4);
    ctx.strokeStyle = cssVar("--border-strong"); ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = isUp ? cssVar("--bull") : cssVar("--bear"); ctx.lineWidth = 1.4;
    ctx.beginPath();
    vals.forEach((v, i) => {
      const x = (i / (vals.length - 1)) * W;
      const y = H - 2 - ((v - lo) / rng) * (H - 4);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  }

  // ---------- Mini candles for displacement tiles ----------
  function drawMiniCandles(cv, bars) {
    if (!cv || !bars || bars.length < 2) return;
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lo = Math.min(...bars.map(b => b[2])), hi = Math.max(...bars.map(b => b[1])), rng = (hi - lo) || 1;
    const w = W / bars.length, bull = cssVar("--bull"), bear = cssVar("--bear");
    bars.forEach((b, i) => {
      const [o, h, l, c] = b, cx = i * w + w / 2;
      const y = v => H - 2 - ((v - lo) / rng) * (H - 4);
      ctx.fillStyle = ctx.strokeStyle = c >= o ? bull : bear;
      ctx.beginPath(); ctx.moveTo(cx, y(h)); ctx.lineTo(cx, y(l)); ctx.stroke();
      ctx.fillRect(cx - Math.max(0.6, w * 0.28), y(Math.max(o, c)), Math.max(1.2, w * 0.56), Math.max(1, Math.abs(y(c) - y(o))));
    });
  }

  // ---------- Index Strip HTML (all 6 requested indices, N/A where unsupported) ----------
  function indexStripHTML() {
    const defs = [
      { k: "NIFTY", label: "NIFTY 50" },
      { k: "BANKNIFTY", label: "BANK NIFTY" },
      { k: "SENSEX", label: "SENSEX" },
      { k: "FINNIFTY", label: "FINNIFTY" },
      { k: "MIDCPNIFTY", label: "MIDCPNIFTY" },
      { k: "INDIAVIX", label: "INDIA VIX" },
    ];
    return `<div class="idx-strip">${defs.map(def => {
      const x = (D && D.indices && D.indices[def.k]) || EXTRA_IDX[def.k];
      if (!x || x.ltp == null) {
        return `<div class="idx-card" data-idx="${def.k}">
          <div class="idx-top"><span class="idx-name">${def.label}</span><span class="tag na">N/A</span></div>
          <div class="idx-px dim">—</div>
          <div class="idx-mid"><span class="idx-chg dim">Unavailable</span></div>
          <div class="idx-foot"><span>No live feed</span><span>—</span></div>
        </div>`;
      }
      const st = x.read && x.read.struct;
      const up = (x.pct ?? 0) >= 0;
      const niftyPct = D && D.indices && D.indices.NIFTY ? D.indices.NIFTY.pct : null;
      const rs = (def.k !== "NIFTY" && niftyPct != null && x.pct != null) ? (x.pct - niftyPct) : null;
      return `<div class="idx-card" data-idx="${def.k}">
        <div class="idx-top">
          <span class="idx-name">${def.label}</span>
          ${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : `<span class="tag">${x.delay > 300 ? "DELAYED" : "IDX"}</span>`}
        </div>
        <div class="idx-mid">
          <span class="idx-px">${fmtPx(x.ltp)}</span>
          <span class="idx-chg ${up ? "up" : "dn"}">${fmtPct(x.pct)}</span>
        </div>
        <canvas class="idx-spark" data-spark="${def.k}"></canvas>
        <div class="idx-foot">
          <span>OPEN ${x.from_open != null ? fmtPct(x.from_open) : "N/A"}</span>
          <span>${rs != null ? `RS ${rs > 0 ? "+" : ""}${fmtNum(rs)}` : (def.k === "NIFTY" ? "BENCH" : "N/A")}</span>
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  function wireIndexStrip(container) {
    container.querySelectorAll(".idx-card[data-idx]").forEach(c => {
      c.addEventListener("click", () => {
        const k = c.dataset.idx;
        if (k === "INDIAVIX" || !((D && D.indices && D.indices[k]) || ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY"].includes(k))) return;
        openStock(k, "5m");
      });
    });
    container.querySelectorAll("canvas[data-spark]").forEach(cv => {
      const k = cv.dataset.spark;
      const x = (D && D.indices && D.indices[k]) || EXTRA_IDX[k];
      if (x && x.path && x.path.length > 1) drawSpark(cv, x.path, (x.pct ?? 0) >= 0);
    });
  }

  // ---------- Reconciled Dual Market Breadth Bar HTML (Phase 3) ----------
  function breadthHTML() {
    if (!D || !D.stocks || !D.stocks.length) return "";
    const Q = QE();
    const br = Q ? Q.reconcileBreadth(D.stocks) : { total: D.stocks.length, prevClose: { adv: 0, dec: 0, flat: 0 }, fromOpen: { pos: 0, neg: 0, flat: 0 }, adRatioOpen: null, adRatioPrev: null };
    const tot = br.total || 1;
    const bull = br.fromOpen.pos, bear = br.fromOpen.neg, neut = br.fromOpen.flat;
    const pU = (bull / tot * 100), pN = (neut / tot * 100), pD = (bear / tot * 100);
    const adO = br.adRatioOpen === Infinity ? "∞" : br.adRatioOpen != null ? br.adRatioOpen.toFixed(2) : "N/A";
    const adP = br.adRatioPrev === Infinity ? "∞" : br.adRatioPrev != null ? br.adRatioPrev.toFixed(2) : "N/A";
    const secUp = (D.sectors || []).filter(s => s.pct > 0).length;
    return `<div class="breadth-bar">
      <div class="br-stats">
        <div class="br-stat" data-br-f="bull" title="Open-Disp > 0 (Filter Scanner)"><span>Open +</span><b class="up">${bull}</b></div>
        <div class="br-stat" data-br-f="bear" title="Open-Disp < 0 (Filter Scanner)"><span>Open −</span><b class="dn">${bear}</b></div>
        <div class="br-stat" data-br-f="all" title="Open-Disp = 0"><span>Flat</span><b class="mut">${neut}</b></div>
      </div>
      <div class="br-dist-wrap">
        <div class="br-dist-lbl">
          <span class="up">▲ Open+ ${pU.toFixed(1)}%</span>
          <span>Open A/D: <b style="color:var(--tx-0)">${adO}</b> · Prev-Close A/D: <b style="color:var(--tx-0)">${adP}</b> (${br.prevClose.adv}↑/${br.prevClose.dec}↓/${br.prevClose.flat}–)</span>
          <span class="dn">Open− ${pD.toFixed(1)}% ▼</span>
        </div>
        <div class="br-dist" title="Session-open displacement distribution — click to filter scanner">
          <div class="seg-u" style="width:${pU}%" data-br-f="bull"></div>
          <div class="seg-n" style="width:${pN}%" data-br-f="all"></div>
          <div class="seg-d" style="width:${pD}%" data-br-f="bear"></div>
        </div>
      </div>
      <div class="br-right">
        <div><span>Sectors Up</span><b>${secUp} / ${(D.sectors || []).length}</b></div>
        <div><span>Reconciled</span><b>${bull + bear + neut} / ${tot}</b></div>
        <div><canvas id="br-spark" style="width:72px;height:22px;display:block"></canvas></div>
      </div>
    </div>`;
  }

  function dataQualityStripHTML() {
    const Q = QE(); if (!Q || !D) return "";
    const dq = Q.dataQualityReport(D, LAST_OK, FETCH_ERR, window.BROKER_STATUS, !!REPLAY);
    return `<div class="dq-strip">
      <span>SOURCE <b>${esc(dq.source)}</b></span>
      <span>STATUS <b>${esc(dq.status)}</b></span>
      <span>SESSION <b>${esc(dq.session)}</b></span>
      <span>COVERAGE <b>${dq.coveragePct != null ? dq.coveragePct.toFixed(1) + "%" : "N/A"}</b></span>
      <span>AGE <b>${dq.ageSec != null ? dq.ageSec + "s" : "N/A"}</b></span>
      <span>MISSING LTP <b class="${dq.missingLtp ? "wn" : ""}">${dq.missingLtp}</b></span>
      <span>DUPES <b class="${dq.dupes ? "dn" : ""}">${dq.dupes}</b></span>
      <span>INVALID <b class="${dq.invalid ? "dn" : ""}">${dq.invalid}</b></span>
      <span class="mut" style="margin-left:auto">No artificial quality score</span>
    </div>`;
  }

  function regimeBarHTML() {
    const Q = QE(); if (!Q || !D || !D.stocks) return "";
    const nPct = D.indices && D.indices.NIFTY ? D.indices.NIFTY.pct : null;
    const rg = Q.marketRegime(D.stocks, D.sectors || [], nPct);
    return `<div class="regime-bar">
      <span class="regime-lbl">Market Regime</span>
      ${rg.tags.map(t => `<span class="tag ${t.tone === "bull" ? "bull" : t.tone === "bear" ? "bear" : t.tone === "warn" ? "warn" : ""}" title="${esc(t.evidence)}">${esc(t.label)}</span>`).join("")}
      <span class="mut mono" style="margin-left:auto;font-size:9.5px">${rg.tags.map(t => esc(t.evidence)).slice(0, 2).join(" · ")}</span>
    </div>`;
  }

  function wireBreadth(container) {
    container.querySelectorAll("[data-br-f]").forEach(el => el.addEventListener("click", () => {
      SCAN.side = el.dataset.brF || "all";
      SCAN.page = 0;
      setWorkspace("scanner");
    }));
    const cv = container.querySelector("#br-spark");
    if (cv && BREADTH_HIST.length > 1) {
      drawSpark(cv, BREADTH_HIST.map((b, i) => [i, b.bull - b.bear]), (BREADTH_HIST.at(-1).bull >= BREADTH_HIST.at(-1).bear));
    }
  }

  // ---------- Displacement Chart Controls & Canvas Engine (Modes A–F) ----------
  function dispPanelHTML(isFull) {
    const dp = PREFS.disp;
    const secs = (D && D.sectors) || [];
    return `<div class="panel">
      <div class="panel-hd">
        <div class="panel-title"><strong>Market Displacement</strong> <span class="mut">· Intraday % move from open</span> ${SELECTED_SECTOR ? `<span class="tag warn" id="clr-sec-tag" style="cursor:pointer">${esc(SELECTED_SECTOR)} ✕</span>` : ""}</div>
        <div class="panel-acts">
          <div class="seg" id="dp-modes" role="group" aria-label="Chart mode">
            ${[["A", "Complete"], ["B", "Focus"], ["C", "Indices"], ["D", "Sector"], ["E", "Custom"], ["F", "Lead/Lag"]].map(([k, l]) => `<button data-m="${k}" class="${dp.mode === k ? "on" : ""}" title="Mode ${k}: ${l}">${l}</button>`).join("")}
          </div>
          <button class="btn sm" id="dp-zin" type="button" title="Zoom in">+</button>
          <button class="btn sm" id="dp-zout" type="button" title="Zoom out">−</button>
          <button class="btn sm" id="dp-zrst" type="button" title="Reset zoom">Reset</button>
          <button class="btn sm" id="dp-fs" type="button" title="Maximize displacement">${isFull ? "Overview" : "Expand"}</button>
        </div>
      </div>
      <div class="disp-ctrl">
        <label>Opacity <input id="dp-op" type="range" min="0.15" max="1" step="0.05" value="${dp.opacity}"></label>
        <label>Width <input id="dp-wd" type="range" min="0.6" max="2.5" step="0.1" value="${dp.width}"></label>
        ${dp.mode === "D" ? `<select class="sel" id="dp-sec-sel"><option value="">Pick sector...</option>${secs.map(s => `<option value="${esc(s.name)}" ${SELECTED_SECTOR === s.name ? "selected" : ""}>${esc(s.name)} (${fmtPct(s.pct)})</option>`).join("")}</select>` : ""}
        ${dp.mode === "F" ? `<label>Top/Bot <input class="inp" id="dp-leadn" type="number" min="3" max="40" value="${dp.leadersN}" style="width:48px"></label>` : ""}
        ${dp.mode === "E" ? `<input class="inp" id="dp-cust-add" placeholder="Add symbol (e.g. TCS)" style="width:130px"><button class="btn sm" id="dp-cust-clr" type="button">Clear (${dp.custom.length})</button>` : ""}
        <button class="btn sm ${dp.indices ? "on" : ""}" data-dp-tog="indices" type="button">Indices</button>
        <button class="btn sm ${dp.connectors ? "on" : ""}" data-dp-tog="connectors" type="button">Connectors</button>
        <button class="btn sm ${dp.matrix ? "on" : ""}" data-dp-tog="matrix" type="button">Density</button>
        <button class="btn sm ${dp.tiles ? "on" : ""}" data-dp-tog="tiles" type="button">Tiles</button>
        <button class="btn sm ${dp.beads ? "on" : ""}" data-dp-tog="beads" type="button">Beads</button>
        <span class="mut mono" id="dp-cross-info" style="margin-left:auto;font-size:10px"></span>
      </div>
      <div class="disp-stage ${isFull ? "full" : ""}" id="disp-stage">
        <canvas id="disp-bg"></canvas>
        <canvas id="disp-beads"></canvas>
        <div id="disp-chips"></div>
        <div id="disp-tiles"><div class="d-half" id="disp-bull"></div><div class="d-half" id="disp-bear"></div></div>
      </div>
    </div>`;
  }

  function wireDispControls(isFull) {
    const stage = $("disp-stage"); if (!stage) return;
    $("dp-modes")?.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      PREFS.disp.mode = b.dataset.m; savePrefs(); renderActiveWorkspace(true);
    }));
    $("dp-op")?.addEventListener("input", e => { PREFS.disp.opacity = +e.target.value; savePrefs(); drawDisplacement(); });
    $("dp-wd")?.addEventListener("input", e => { PREFS.disp.width = +e.target.value; savePrefs(); drawDisplacement(); });
    $("dp-sec-sel")?.addEventListener("change", e => { SELECTED_SECTOR = e.target.value || null; drawDisplacement(); });
    $("dp-leadn")?.addEventListener("change", e => { PREFS.disp.leadersN = Math.max(3, Math.min(40, +e.target.value || 10)); savePrefs(); drawDisplacement(); });
    $("dp-cust-add")?.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      const sym = e.target.value.trim().toUpperCase();
      if (sym && BY[sym] && !PREFS.disp.custom.includes(sym)) { PREFS.disp.custom.push(sym); savePrefs(); renderActiveWorkspace(true); }
    });
    $("dp-cust-clr")?.addEventListener("click", () => { PREFS.disp.custom = []; savePrefs(); renderActiveWorkspace(true); });
    $("clr-sec-tag")?.addEventListener("click", () => { SELECTED_SECTOR = null; renderActiveWorkspace(true); });
    document.querySelectorAll("[data-dp-tog]").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.dpTog; PREFS.disp[k] = !PREFS.disp[k]; savePrefs();
      b.classList.toggle("on", PREFS.disp[k]);
      drawDisplacement();
    }));
    $("dp-zin")?.addEventListener("click", () => { ZOOM.scaleX = Math.min(6, ZOOM.scaleX * 1.25); ZOOM.scaleY = Math.min(4, ZOOM.scaleY * 1.15); drawDisplacement(); });
    $("dp-zout")?.addEventListener("click", () => { ZOOM.scaleX = Math.max(1, ZOOM.scaleX / 1.25); ZOOM.scaleY = Math.max(1, ZOOM.scaleY / 1.15); if (ZOOM.scaleX === 1) ZOOM.panX = 0; drawDisplacement(); });
    $("dp-zrst")?.addEventListener("click", () => { ZOOM = { scaleX: 1, panX: 0, scaleY: 1, panY: 0 }; drawDisplacement(); });
    $("dp-fs")?.addEventListener("click", () => setWorkspace(isFull ? "overview" : "displacement"));

    // Pan / wheel zoom / hover / click
    stage.addEventListener("wheel", e => {
      if (!G) return;
      const rect = stage.getBoundingClientRect(), mx = e.clientX - rect.left;
      if (mx < G.L || mx > G.chartR) return;
      e.preventDefault();
      const f = e.deltaY < 0 ? 1.15 : 0.87;
      ZOOM.scaleX = Math.max(1, Math.min(8, ZOOM.scaleX * f));
      if (ZOOM.scaleX === 1) ZOOM.panX = 0;
      drawDisplacement();
    }, { passive: false });

    stage.addEventListener("mousedown", e => {
      if (e.target.closest(".d-tile") || e.target.closest(".d-chip")) return;
      if (ZOOM.scaleX > 1) DRAG = { x: e.clientX, panX: ZOOM.panX };
    });

    stage.addEventListener("mousemove", e => {
      if (DRAG) { ZOOM.panX = DRAG.panX + (e.clientX - DRAG.x); drawDisplacement(); return; }
      if (e.target.closest(".d-tile") || e.target.closest(".d-chip")) return;
      const rect = stage.getBoundingClientRect(), mx = e.clientX - rect.left, my = e.clientY - rect.top;
      if (!G) return;
      CROSS = (mx >= G.L && mx <= G.chartR && my >= G.T && my <= G.B) ? { mx, my } : null;
      let sym = null;
      if (PREFS.disp.beads && my < G.beadsH && mx < G.W - 20) {
        let bd = 8; BEADS.forEach(b => { const d = Math.hypot(b.x - mx, b.y - my); if (d < bd) { bd = d; sym = b.s.sym; } });
      } else if (mx >= G.wfL && mx <= G.wfR) {
        const r = ROWS.find(r => Math.abs(r.y - my) <= Math.max(2, r.h / 2)); sym = r && r.s.sym;
      } else if (mx > G.L && mx < G.chartR) {
        let bd = 9;
        for (const [k, pts] of Object.entries(PTS)) {
          for (const p of pts) {
            if (Math.abs(p[0] - mx) > 7) continue;
            const d = Math.abs(p[1] - my); if (d < bd) { bd = d; sym = k; }
          }
        }
      }
      if (sym) { setHover({ type: "stock", key: sym }); showTip(BY[sym], e); }
      else {
        if (HOVER && HOVER.type === "stock") setHover(SELECTED_SECTOR ? { type: "sector", key: SELECTED_SECTOR } : null);
        hideTip();
        if (CROSS) drawDisplacement(true);
      }
    });
    stage.addEventListener("mouseleave", () => { CROSS = null; hideTip(); if (HOVER && HOVER.type === "stock") setHover(SELECTED_SECTOR ? { type: "sector", key: SELECTED_SECTOR } : null); });
    stage.addEventListener("click", e => {
      if (e.target.closest(".d-tile") || e.target.closest(".d-chip")) return;
      if (HOVER && HOVER.type === "stock") openStock(HOVER.key);
    });
  }

  function showTip(s, e) {
    if (!s) return;
    const t = $("t-tip");
    t.style.display = "block";
    t.style.left = Math.min(innerWidth - 240, e.clientX + 14) + "px";
    t.style.top = Math.min(innerHeight - 130, e.clientY + 14) + "px";
    const st = (s.read || {}).struct;
    t.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px"><b>${esc(s.sym)}</b><span class="mut">${esc(s.sector)}</span></div>
      <div>₹${fmtPx(s.ltp)} · <span class="${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</span></div>
      <div>DISP ${s.disp > 0 ? "+" : ""}${fmtNum(s.disp)}× · ${s.side === "bull" ? "BULL" : "BEAR"} #${s.rank}</div>
      <div>OPEN ${fmtPct(s.from_open)} · VAL ₹${fmtNum(s.value_cr, 0)} Cr</div>
      <div>STRUCT ${st ? `<span class="${st.dir === "bull" ? "up" : "dn"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"} ${st.time}</span>` : "N/A"}</div>`;
  }
  function hideTip() { $("t-tip").style.display = "none"; }

  function setHover(h) {
    const same = JSON.stringify(h) === JSON.stringify(HOVER);
    HOVER = h;
    if (same) return;
    document.querySelectorAll(".d-tile[data-s]").forEach(t => {
      const s = BY[t.dataset.s];
      const match = !h || (h.type === "stock" ? s && s.sym === h.key : s && s.sector === h.key);
      t.classList.toggle("dim", !!h && !match);
      t.classList.toggle("hl", !!h && h.type === "stock" && s && s.sym === h.key);
    });
    document.querySelectorAll(".d-chip[data-sec]").forEach(c => {
      c.classList.toggle("on", !!h && h.type === "sector" && c.dataset.sec === h.key);
      c.classList.toggle("dim", !!h && h.type === "sector" && c.dataset.sec !== h.key);
    });
    drawDisplacement(true);
  }

  const yScale = v => Math.sign(v) * Math.log1p(Math.abs(v) / 0.12);
  function nowSessionMin() {
    if (REPLAY) return Math.max(5, REPLAY.m);
    const m = Math.floor((Date.now() / 1000 + 19800) % 86400 / 60) - 555;
    return (D && D.market && D.market !== "open") || m < 1 || m > 375 ? 375 : m;
  }

  function isStockHighlighted(s) {
    if (HOVER) return HOVER.type === "stock" ? s.sym === HOVER.key : s.sector === HOVER.key;
    const m = PREFS.disp.mode;
    if (m === "C") return false;
    if (m === "D") return !SELECTED_SECTOR || s.sector === SELECTED_SECTOR;
    if (m === "E") return PREFS.disp.custom.includes(s.sym);
    if (m === "F") return s.rank <= PREFS.disp.leadersN;
    if (m === "B") return s.rank <= 10 || Math.abs(s.disp) >= 1.5 || PREFS.watchlist.includes(s.sym);
    if (SELECTED_SECTOR) return s.sector === SELECTED_SECTOR;
    return s.rank <= 20;
  }

  function drawDisplacement(canvasOnly = false) {
    const stage = $("disp-stage");
    if (!stage || !D || !D.stocks || !D.stocks.length) return;
    const W = stage.clientWidth, Hs = stage.clientHeight;
    if (!W || !Hs) return;
    const showTiles = PREFS.disp.tiles && W >= 760;
    const showSectors = W >= 620;
    const chW = showSectors ? 124 : 0;
    const tilesW = showTiles ? Math.min(390, Math.round(W * 0.34)) : 0;
    const wfW = W >= 560 ? 52 : 0;
    const gap = showTiles ? 40 : 12;
    const chartR = W - tilesW - gap - wfW;
    const beadsH = PREFS.disp.beads ? 68 : 10;
    const L = chW + 36, T = beadsH + 10, B = Hs - 20;
    const vals = D.stocks.map(s => s.from_open).sort((a, b) => a - b);
    const q = f => vals[Math.floor(f * (vals.length - 1))];
    const hiV = Math.max(0.5, Math.min(9, q(0.985))) / ZOOM.scaleY;
    const loV = Math.min(-0.5, Math.max(-9, q(0.015))) / ZOOM.scaleY;
    const tTop = yScale(hiV), tBot = yScale(loV);
    const Y = v => T + (tTop - yScale(Math.max(loV, Math.min(hiV, v)))) / (tTop - tBot) * (B - T);
    const nm = nowSessionMin();
    const X = m => L + (m / nm) * (chartR - L) * ZOOM.scaleX + ZOOM.panX;
    G = { W, Hs, L, chW, T, B, chartR, wfL: chartR + 4, wfR: chartR + 4 + wfW, tilesL: W - tilesW, tilesW, beadsH, Y, X, hiV, loV, nm };

    // Colors from design system
    const bull = cssVar("--bull"), bear = cssVar("--bear");
    const bullR = cssVar("--bull-rgb"), bearR = cssVar("--bear-rgb");
    const border = cssVar("--border"), tx1 = cssVar("--tx-1"), tx2 = cssVar("--tx-2"), tx0 = cssVar("--tx-0");
    const bg2 = cssVar("--bg-2");

    // 1. Background canvas
    const cv = $("disp-bg"), dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = Hs * dpr;
    const x = cv.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, Hs);
    const y0 = Y(0);

    // Horizontal grid & Y axis
    x.font = `10px ${cssVar("--font-mono")}`;
    x.fillStyle = tx2; x.strokeStyle = border; x.lineWidth = 1;
    [5, 3, 2, 1, 0.5, 0, -0.5, -1, -2, -3, -5].filter(v => v <= hiV && v >= loV).forEach(v => {
      const yy = Math.round(Y(v)) + 0.5;
      x.beginPath(); x.moveTo(L, yy); x.lineTo(chartR, yy); x.stroke();
      x.fillText((v > 0 ? "+" : "") + v, chW + 4, yy + 3);
    });
    // Time grid
    [["09:15", 0], ["10:00", 45], ["11:00", 105], ["12:00", 165], ["13:00", 225], ["14:00", 285], ["15:00", 345]].forEach(([lbl, m]) => {
      const xx = X(m); if (xx < L || xx > chartR) return;
      x.beginPath(); x.moveTo(Math.round(xx) + 0.5, T); x.lineTo(Math.round(xx) + 0.5, B); x.stroke();
      x.fillText(lbl, xx - 14, Hs - 5);
    });

    // Side polarity bar
    x.fillStyle = bull; x.fillRect(L - 4, T, 2, Math.max(0, y0 - T));
    x.fillStyle = bear; x.fillRect(L - 4, y0, 2, Math.max(0, B - y0));

    // Clip to chart area
    x.save(); x.beginPath(); x.rect(L, T, Math.max(0, chartR - L), Math.max(0, B - T)); x.clip();

    // Optional density matrix
    if (PREFS.disp.matrix && PREFS.disp.mode !== "C") {
      const cs = 7, ch = 5, cols = Math.max(1, Math.ceil((chartR - L) / cs)), rn = Math.max(1, Math.ceil((B - T) / ch));
      const cu = new Float32Array(cols * rn), cd = new Float32Array(cols * rn);
      for (const st of D.stocks) {
        const p = st.path || []; if (p.length < 2) continue;
        const arr = st.from_open >= 0 ? cu : cd;
        let px = X(0), py = y0;
        for (let i = 0; i < p.length; i += 2) {
          const qx = X(p[i][0]), qy = Y(p[i][1]);
          const cx = ((qx - L) / cs) | 0, cy = ((qy - T) / ch) | 0;
          if (cx >= 0 && cx < cols && cy >= 0 && cy < rn) arr[cy * cols + cx]++;
          px = qx; py = qy;
        }
      }
      let mx = 1; for (let i = 0; i < cu.length; i++) if (cu[i] + cd[i] > mx) mx = cu[i] + cd[i];
      const base = (isLight() ? 0.16 : 0.25) * (HOVER ? 0.35 : 1);
      for (let cy = 0; cy < rn; cy++) for (let cx = 0; cx < cols; cx++) {
        const i = cy * cols + cx, u = cu[i], d = cd[i], t = u + d; if (!t) continue;
        const a = Math.min(1, Math.sqrt(t / mx)) * base;
        if (a < 0.02) continue;
        x.fillStyle = `rgba(${u >= d ? bullR : bearR},${a.toFixed(3)})`;
        x.fillRect(L + cx * cs + 1, T + cy * ch + 1, cs - 2, 2);
      }
    }

    // Stock lines
    PTS = {};
    const ordered = D.stocks.slice().sort((a, b) => (isStockHighlighted(a) ? 1 : 0) - (isStockHighlighted(b) ? 1 : 0));
    const op = PREFS.disp.opacity, lw = PREFS.disp.width;
    if (PREFS.disp.mode !== "C") {
      for (const s of ordered) {
        const p = s.path || []; if (p.length < 2) continue;
        const pts = [[X(0), y0]];
        for (let i = 0; i < p.length; i += 3) if (p[i][0] > 0) pts.push([X(p[i][0]), Y(p[i][1])]);
        pts.push([X(p.at(-1)[0]), Y(s.from_open)]);
        PTS[s.sym] = pts;
        const hl = isStockHighlighted(s), up = s.from_open >= 0, rgb = up ? bullR : bearR;
        if (HOVER && HOVER.type === "stock" && s.sym === HOVER.key) {
          x.strokeStyle = up ? bull : bear; x.lineWidth = Math.max(2.2, lw + 1);
        } else if (hl) {
          x.strokeStyle = `rgba(${rgb},${Math.min(1, op)})`; x.lineWidth = Math.max(1.1, lw);
        } else {
          x.strokeStyle = `rgba(${rgb},${PREFS.disp.mode === "A" && !HOVER && !SELECTED_SECTOR ? Math.max(0.12, op * 0.28) : 0.08})`;
          x.lineWidth = 0.7;
        }
        x.beginPath();
        x.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]);
        x.stroke();
      }
    }

    // Indices dashed (monochrome crisp line)
    if (PREFS.disp.indices || PREFS.disp.mode === "C") {
      x.setLineDash([4, 3]);
      for (const [k, dash] of [["NIFTY", [4, 3]], ["BANKNIFTY", [7, 3]], ["SENSEX", [2, 2]]]) {
        const ix = D.indices && D.indices[k]; if (!ix || !ix.path || ix.path.length < 2) continue;
        x.setLineDash(dash); x.strokeStyle = tx0; x.lineWidth = PREFS.disp.mode === "C" ? 1.8 : 1.25;
        x.beginPath();
        const pts = [[X(0), y0]];
        for (let j = 0; j < ix.path.length; j += 3) if (ix.path[j][0] > 0) pts.push([X(ix.path[j][0]), Y(ix.path[j][1])]);
        pts.forEach((pt, i) => i ? x.lineTo(pt[0], pt[1]) : x.moveTo(pt[0], pt[1]));
        x.stroke();
        const lp = pts.at(-1);
        x.setLineDash([]); x.font = `600 9px ${cssVar("--font-mono")}`;
        const tw = x.measureText(k).width + 6;
        x.fillStyle = bg2; x.fillRect(Math.min(chartR - tw - 2, lp[0] - tw - 4), lp[1] - 6, tw, 12);
        x.strokeStyle = border; x.strokeRect(Math.min(chartR - tw - 2, lp[0] - tw - 4), lp[1] - 6, tw, 12);
        x.fillStyle = tx0; x.fillText(k, Math.min(chartR - tw + 1, lp[0] - tw - 1), lp[1] + 3);
      }
      x.setLineDash([]);
    }

    // Zero line
    x.strokeStyle = tx1; x.lineWidth = 1;
    x.beginPath(); x.moveTo(L, Math.round(y0) + 0.5); x.lineTo(chartR, Math.round(y0) + 0.5); x.stroke();

    // Crosshair
    if (CROSS) {
      x.setLineDash([2, 2]); x.strokeStyle = tx2; x.lineWidth = 1;
      x.beginPath(); x.moveTo(CROSS.mx, T); x.lineTo(CROSS.mx, B); x.moveTo(L, CROSS.my); x.lineTo(chartR, CROSS.my); x.stroke();
      x.setLineDash([]);
      const mAt = Math.round(((CROSS.mx - ZOOM.panX - L) / ((chartR - L) * ZOOM.scaleX)) * nm);
      const frac = 1 - (CROSS.my - T) / (B - T);
      const yLog = tBot + frac * (tTop - tBot);
      const vAt = Math.sign(yLog) * (Math.exp(Math.abs(yLog)) - 1) * 0.12;
      const ci = $("dp-cross-info");
      if (ci) ci.textContent = `${hmFromMin(mAt)} · ${vAt >= 0 ? "+" : ""}${vAt.toFixed(2)}%`;
    }
    x.restore();

    // Waterfall strip
    ROWS = [];
    if (wfW) {
      const bullL = (D.bull || []).map(s => BY[s]).filter(Boolean);
      const bearL = (D.bear || []).map(s => BY[s]).filter(Boolean).reverse();
      const mxd = Math.max(1, ...D.stocks.map(s => Math.abs(s.disp || 0)));
      bullL.forEach((s, i) => ROWS.push({ s, y: T + (i + 0.5) * (y0 - T) / Math.max(1, bullL.length), h: (y0 - T) / Math.max(1, bullL.length) }));
      bearL.forEach((s, i) => ROWS.push({ s, y: y0 + (i + 0.5) * (B - y0) / Math.max(1, bearL.length), h: (B - y0) / Math.max(1, bearL.length) }));
      for (const r of ROWS) {
        const up = r.s.side === "bull", hl = isStockHighlighted(r.s);
        const len = Math.max(2, (Math.abs(r.s.disp || 0) / mxd) * (wfW - 4));
        x.fillStyle = hl ? (up ? bull : bear) : `rgba(${up ? bullR : bearR},0.22)`;
        x.fillRect(G.wfL, r.y - Math.max(0.6, r.h * 0.35), len, Math.max(1.2, r.h * 0.7));
      }
    }

    // 2. Beads strip
    const bcv = $("disp-beads");
    if (bcv) {
      bcv.style.display = PREFS.disp.beads ? "block" : "none";
      if (PREFS.disp.beads) {
        bcv.style.width = W + "px"; bcv.width = W * dpr; bcv.height = beadsH * dpr;
        const bx = bcv.getContext("2d"); bx.setTransform(dpr, 0, 0, dpr, 0, 0); bx.clearRect(0, 0, W, beadsH);
        const bL = L, bR = chartR, ax = beadsH - 22, lim = 4;
        const bX = v => bL + (Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim) * (bR - bL);
        bx.strokeStyle = border; bx.lineWidth = 1;
        bx.beginPath(); bx.moveTo(bL, ax); bx.lineTo(bR, ax); bx.moveTo(bX(0), 6); bx.lineTo(bX(0), beadsH - 4); bx.stroke();
        bx.fillStyle = tx2; bx.font = `9px ${cssVar("--font-mono")}`;
        bx.fillText("-4%", bL - 22, ax + 3); bx.fillText("+4%", bR + 4, ax + 3);
        BEADS = [];
        const stack = {};
        for (const s of D.stocks.slice().sort((a, b) => Math.abs(a.from_open) - Math.abs(b.from_open))) {
          const px = Math.round(bX(s.from_open) / 5) * 5;
          const k = stack[px] = (stack[px] || 0) + 1;
          const up = s.from_open >= 0;
          const py = up ? ax - 5 - (k - 1) * 5 : ax + 5 + (k - 1) * 5;
          if (py < 3 || py > beadsH - 3) continue;
          const hl = isStockHighlighted(s);
          bx.fillStyle = hl ? (up ? bull : bear) : `rgba(${up ? bullR : bearR},0.3)`;
          bx.beginPath(); bx.arc(px, py, hl && HOVER && HOVER.type === "stock" && s.sym === HOVER.key ? 4 : 2.1, 0, 7); bx.fill();
          BEADS.push({ s, x: px, y: py });
        }
      }
    }

    // 3. Sector chips & tiles (skip DOM rebuild if only crosshair moved)
    if (!canvasOnly) {
      const chEl = $("disp-chips");
      if (chEl) {
        chEl.style.display = showSectors ? "flex" : "none";
        if (showSectors) {
          chEl.style.left = "0px"; chEl.style.top = T + "px"; chEl.style.width = (chW - 4) + "px"; chEl.style.height = (B - T) + "px";
          const secs = (D.sectors || []).slice().sort((a, b) => b.pct - a.pct);
          chEl.innerHTML = secs.map(s => `<div class="d-chip ${SELECTED_SECTOR === s.name ? "on" : ""}" data-sec="${esc(s.name)}">
            <div class="h"><span>${esc(s.name)}</span><span class="${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct, 1)}</span></div>
            <div class="bar"><i class="u" style="flex:${s.up}"></i><i class="d" style="flex:${s.down}"></i></div>
          </div>`).join("");
          chEl.querySelectorAll(".d-chip").forEach(c => {
            c.addEventListener("mouseenter", () => { if (!SELECTED_SECTOR) setHover({ type: "sector", key: c.dataset.sec }); });
            c.addEventListener("mouseleave", () => { if (!SELECTED_SECTOR) setHover(null); });
            c.addEventListener("click", () => { SELECTED_SECTOR = SELECTED_SECTOR === c.dataset.sec ? null : c.dataset.sec; renderActiveWorkspace(true); });
          });
        }
      }
      const tlEl = $("disp-tiles");
      if (tlEl) {
        tlEl.style.display = showTiles ? "block" : "none";
        if (showTiles) {
          tlEl.style.width = tilesW + "px";
          const half = (B - T - 4) / 2;
          const cols = [[11, 16], [6, 10], [1, 5]];
          for (const [side, id, list] of [["bull", "disp-bull", D.bull || []], ["bear", "disp-bear", D.bear || []]]) {
            const el = $(id); el.style.top = (side === "bull" ? T : T + half + 4) + "px"; el.style.height = half + "px";
            el.innerHTML = cols.map(([a, b], ci) => {
              const rks = []; for (let r = a; r <= b; r++) rks.push(r);
              if (side === "bear") rks.reverse();
              return `<div class="d-col" style="flex:${ci === 2 ? 1.45 : ci === 1 ? 1.1 : 0.95}">${rks.map(r => {
                const s = BY[list[r - 1]]; if (!s) return `<div class="d-tile" style="visibility:hidden"></div>`;
                const st = (s.read || {}).struct;
                return `<div class="d-tile ${side}" data-s="${esc(s.sym)}">
                  ${ci === 2 ? `<canvas data-mc="${esc(s.sym)}"></canvas>` : ""}
                  <div class="t-top"><span class="t-sym">${esc(s.sym)}</span><span class="t-rk">#${String(s.rank).padStart(2, "0")}</span></div>
                  <div class="t-pct ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</div>
                  ${ci === 2 ? `<div class="t-det">${st ? `${st.type} ${st.dir === "bull" ? "↑" : "↓"}` : "—"} · D${fmtNum(s.disp, 1)}</div>` : ""}
                </div>`;
              }).join("")}</div>`;
            }).join("");
          }
          tlEl.querySelectorAll("canvas[data-mc]").forEach(c => { const s = BY[c.dataset.mc]; if (s && s.bars) drawMiniCandles(c, s.bars.slice(-24)); });
          tlEl.querySelectorAll(".d-tile[data-s]").forEach(t => {
            t.addEventListener("mouseenter", e => { setHover({ type: "stock", key: t.dataset.s }); showTip(BY[t.dataset.s], e); });
            t.addEventListener("mousemove", e => showTip(BY[t.dataset.s], e));
            t.addEventListener("mouseleave", () => { hideTip(); setHover(SELECTED_SECTOR ? { type: "sector", key: SELECTED_SECTOR } : null); });
            t.addEventListener("click", () => openStock(t.dataset.s));
          });
        }
      }
    }

    // 4. Connectors (from waterfall bars to top tiles)
    CONN = [];
    if (PREFS.disp.connectors && showTiles && wfW) {
      const sRect = stage.getBoundingClientRect();
      for (const r of ROWS) {
        if (r.s.rank > 16) continue;
        if (!isStockHighlighted(r.s) && HOVER) continue;
        const tile = stage.querySelector(`.d-tile[data-s="${CSS.escape(r.s.sym)}"]`); if (!tile) continue;
        const tb = tile.getBoundingClientRect();
        const tx = G.tilesL - 2, ty = tb.top - sRect.top + tb.height / 2;
        const sx = G.wfR, cx = (sx + tx) / 2;
        const sel = HOVER && HOVER.type === "stock" && r.s.sym === HOVER.key;
        x.strokeStyle = `rgba(${r.s.side === "bull" ? bullR : bearR},${sel ? 0.95 : 0.35})`;
        x.lineWidth = sel ? 1.8 : 0.9;
        x.beginPath(); x.moveTo(sx, r.y); x.bezierCurveTo(cx, r.y, cx, ty, tx, ty); x.stroke();
        CONN.push({ sym: r.s.sym, sx, sy: r.y, cx, tx, ty });
      }
    }
  }

  // ---------- WORKSPACE 1: Market Overview (Customizable Blocks, Phase 4) ----------
  function renderOverview() {
    const el = $("ws-overview");
    if (!D || !D.stocks) { el.innerHTML = '<div class="empty-state">Connecting to market data feed...</div>'; return; }
    const topSecs = (D.sectors || []).slice(0, 6);
    const botSecs = (D.sectors || []).slice(-6).reverse();
    const movers = D.stocks.slice().sort((a, b) => Math.abs(b.disp) - Math.abs(a.disp)).slice(0, 8);
    const blocks = {
      indices: indexStripHTML(),
      dq: dataQualityStripHTML(),
      regime: regimeBarHTML(),
      breadth: breadthHTML(),
      displacement: `<div class="ov-grid">
        ${dispPanelHTML(false)}
        <div class="panel" style="display:flex;flex-direction:column;min-height:0">
          <div class="panel-hd"><div class="panel-title"><strong>Live Signal Feed</strong></div><button class="btn sm" id="ov-all-alerts" type="button">All</button></div>
          <div class="ev-list" style="flex:1;max-height:540px">
            ${ALERTS.length ? ALERTS.slice(0, 22).map(a => `<div class="ev-row" data-sym="${esc(a.sym)}">
              <span class="ev-t">${esc(a.t)}</span>
              <div style="min-width:0"><b class="mono">${esc(a.sym)}</b> <span class="mut" style="font-size:10px">${esc(a.msg)}</span></div>
              <span class="tag ${a.sev === "bull" ? "bull" : a.sev === "bear" ? "bear" : a.sev === "warn" ? "warn" : ""}">${esc(a.type)}</span>
            </div>`).join("") : '<div class="empty-state">Monitoring F&amp;O tape for structure &amp; liquidity events...</div>'}
          </div>
        </div>
      </div>`,
      tables: `<div class="ov-bot">
        <div class="panel">
          <div class="panel-hd"><div class="panel-title"><strong>Leading Sectors</strong></div><button class="btn sm" data-go="sectors" type="button">View all</button></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sector</th><th class="r">Chg</th><th class="r">Up/Dn</th></tr></thead>
            <tbody>${topSecs.map(s => `<tr data-sec="${esc(s.name)}"><td class="mono"><b>${esc(s.name)}</b></td><td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num mut">${s.up}/${s.down}</td></tr>`).join("")}</tbody></table></div>
        </div>
        <div class="panel">
          <div class="panel-hd"><div class="panel-title"><strong>Lagging Sectors</strong></div><button class="btn sm" data-go="sectors" type="button">View all</button></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sector</th><th class="r">Chg</th><th class="r">Up/Dn</th></tr></thead>
            <tbody>${botSecs.map(s => `<tr data-sec="${esc(s.name)}"><td class="mono"><b>${esc(s.name)}</b></td><td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num mut">${s.up}/${s.down}</td></tr>`).join("")}</tbody></table></div>
        </div>
        <div class="panel">
          <div class="panel-hd"><div class="panel-title"><strong>Top Displacement</strong></div><button class="btn sm" data-go="scanner" type="button">Scanner</button></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th class="r">Chg</th><th class="r">Disp</th></tr></thead>
            <tbody>${movers.map(s => `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num ${s.disp >= 0 ? "up" : "dn"}">${s.disp > 0 ? "+" : ""}${fmtNum(s.disp)}×</td></tr>`).join("")}</tbody></table></div>
        </div>
      </div>`,
    };
    const editBanner = EDIT_MODE ? `<div class="ws-edit-banner">
      <span><strong>EDIT LAYOUT</strong> — Drag blocks to reorder · toggle visibility below · saved automatically</span>
      <div style="display:flex;gap:5px;flex-wrap:wrap">
        ${PREFS.ovOrder.map(k => `<button class="btn sm ${PREFS.ovHidden.includes(k) ? "" : "on"}" data-ov-tog="${k}" type="button">${k.toUpperCase()}</button>`).join("")}
        <button class="btn sm danger" id="ov-rst-layout" type="button">Reset Layout</button>
      </div>
    </div>` : "";
    el.innerHTML = editBanner + PREFS.ovOrder.map(k => {
      const hid = PREFS.ovHidden.includes(k) ? " ov-block-hidden" : "";
      return `<div class="ov-drag-block${hid}" data-ov-k="${k}" draggable="${EDIT_MODE ? "true" : "false"}">${EDIT_MODE ? `<span class="drag-badge">⋮⋮ ${k}</span>` : ""}${blocks[k] || ""}</div>`;
    }).join("");
    if (EDIT_MODE) {
      let dragKey = null;
      el.querySelectorAll(".ov-drag-block").forEach(b => {
        b.addEventListener("dragstart", e => { dragKey = b.dataset.ovK; b.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
        b.addEventListener("dragend", () => { b.classList.remove("dragging"); el.querySelectorAll(".drag-over").forEach(x => x.classList.remove("drag-over")); });
        b.addEventListener("dragover", e => { e.preventDefault(); b.classList.add("drag-over"); });
        b.addEventListener("dragleave", () => b.classList.remove("drag-over"));
        b.addEventListener("drop", e => {
          e.preventDefault();
          const tgt = b.dataset.ovK;
          if (!dragKey || dragKey === tgt) return;
          const ord = PREFS.ovOrder.filter(x => x !== dragKey);
          ord.splice(ord.indexOf(tgt), 0, dragKey);
          PREFS.ovOrder = ord; savePrefs(); renderOverview();
        });
      });
      el.querySelectorAll("[data-ov-tog]").forEach(btn => btn.addEventListener("click", () => {
        const k = btn.dataset.ovTog;
        if (PREFS.ovHidden.includes(k)) PREFS.ovHidden = PREFS.ovHidden.filter(x => x !== k);
        else PREFS.ovHidden.push(k);
        savePrefs(); renderOverview();
      }));
      $("ov-rst-layout")?.addEventListener("click", () => {
        PREFS.ovOrder = [...OV_DEFAULT_ORDER]; PREFS.ovHidden = []; savePrefs(); renderOverview();
      });
    }
    wireIndexStrip(el); wireBreadth(el); wireDispControls(false); drawDisplacement();
    el.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => setWorkspace(b.dataset.go)));
    el.querySelector("#ov-all-alerts")?.addEventListener("click", () => setWorkspace("alerts"));
    el.querySelectorAll("[data-sec]").forEach(r => r.addEventListener("click", () => { SELECTED_SECTOR = r.dataset.sec; setWorkspace("sectors"); }));
    el.querySelectorAll("[data-sym]").forEach(r => r.addEventListener("click", () => openStock(r.dataset.sym)));
  }

  // ---------- WORKSPACE 2: Sector Intelligence ----------
  function renderSectors() {
    const el = $("ws-sectors");
    if (!D || !D.sectors) { el.innerHTML = '<div class="empty-state">Loading sector data...</div>'; return; }
    const niftyPct = D.indices && D.indices.NIFTY ? D.indices.NIFTY.pct : 0;
    const rows = D.sectors.map(s => {
      const mem = D.stocks.filter(x => x.sector === s.name);
      const val = mem.reduce((a, x) => a + (x.value_cr || 0), 0);
      const breadth = s.n ? (s.up / s.n * 100) : 0;
      const rs = s.pct - (niftyPct || 0);
      const mom = mem.length ? mem.reduce((a, x) => a + (x.disp || 0), 0) / mem.length : 0;
      const sorted = mem.slice().sort((a, b) => b.pct - a.pct);
      return { ...s, breadth, rs, mom, val, leader: sorted[0], laggard: sorted.at(-1), mem };
    });
    rows.sort((a, b) => ((a[SEC_SORT.col] ?? 0) - (b[SEC_SORT.col] ?? 0)) * SEC_SORT.dir);
    const active = rows.find(r => r.name === SELECTED_SECTOR) || rows[0];
    // Rotation SVG scatter (X = RS vs NIFTY, Y = Breadth %) with collision-avoided labels + leader lines
    const W = 460, H = 240, pad = 28;
    const maxRS = Math.max(1, ...rows.map(r => Math.abs(r.rs)));
    const sx = v => pad + ((v + maxRS) / (2 * maxRS)) * (W - pad * 2);
    const sy = v => H - pad - (v / 100) * (H - pad * 2);
    const rawPts = rows.map(r => ({ ...r, cx: sx(r.rs), cy: sy(r.breadth) }));
    const placedPts = QE() ? QE().placeLabels(rawPts, W, H, pad) : rawPts.map(p => ({ ...p, lx: p.cx + 6, ly: p.cy + 3, anchor: "start", needsLeader: false }));
    const dots = placedPts.map(r => {
      const col = r.pct >= 0 ? cssVar("--bull") : cssVar("--bear");
      const leader = r.needsLeader ? `<line x1="${r.cx.toFixed(1)}" y1="${r.cy.toFixed(1)}" x2="${r.lx.toFixed(1)}" y2="${(r.ly - 2).toFixed(1)}" stroke="${cssVar("--border-strong")}" stroke-width="0.7" stroke-dasharray="1.5 1.5"/>` : "";
      return `<g data-sec="${esc(r.name)}" style="cursor:pointer">
        ${leader}
        <circle cx="${r.cx.toFixed(1)}" cy="${r.cy.toFixed(1)}" r="${r.name === active.name ? 6.5 : 4}" fill="${col}" fill-opacity="0.82" stroke="${r.name === active.name ? cssVar("--tx-0") : "none"}" stroke-width="1.5"><title>${esc(r.name)} | ${fmtPct(r.pct)} | RS ${fmtNum(r.rs)} | Breadth ${fmtNum(r.breadth, 0)}%</title></circle>
        <text x="${r.lx.toFixed(1)}" y="${r.ly.toFixed(1)}" text-anchor="${r.anchor}" font-size="7.3" font-family="IBM Plex Mono" fill="${r.name === active.name ? cssVar("--tx-0") : cssVar("--tx-1")}">${esc(r.name)}</text>
      </g>`;
    }).join("");

    el.innerHTML = `<div class="panel" style="margin-bottom:8px">
        <div class="panel-hd">
          <div class="panel-title"><strong>Sector Heatmap</strong> <span class="mut">· Click a sector to inspect &amp; filter</span></div>
          <div class="panel-acts"><button class="btn sm" id="sec-classic" type="button">Classic Sector Map ↗</button></div>
        </div>
        <div class="panel-bd"><div class="sec-heatmap">${rows.map(r => {
          const inten = Math.min(0.28, Math.abs(r.pct) * 0.08 + 0.04);
          const bg = r.pct >= 0 ? `rgba(${cssVar("--bull-rgb")},${inten.toFixed(2)})` : `rgba(${cssVar("--bear-rgb")},${inten.toFixed(2)})`;
          return `<div class="hm-cell ${active.name === r.name ? "on" : ""}" data-sec="${esc(r.name)}" style="background:${bg}">
            <div class="hm-name">${esc(r.name)}</div>
            <div class="hm-pct ${r.pct >= 0 ? "up" : "dn"}">${fmtPct(r.pct)}</div>
            <div class="hm-sub"><span>${r.up}↑ / ${r.down}↓</span><span>RS ${r.rs > 0 ? "+" : ""}${fmtNum(r.rs)}</span></div>
          </div>`;
        }).join("")}</div></div>
      </div>
      <div class="grid-2" style="margin-bottom:8px">
        <div class="panel">
          <div class="panel-hd"><div class="panel-title"><strong>Sector Rotation Matrix</strong> <span class="mut">· RS vs NIFTY × Breadth %</span></div></div>
          <div class="panel-bd">
            <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;background:var(--bg-0);border:1px solid var(--border)">
              <line x1="${sx(0)}" y1="${pad}" x2="${sx(0)}" y2="${H - pad}" stroke="${cssVar("--border-strong")}" stroke-dasharray="3 3"/>
              <line x1="${pad}" y1="${sy(50)}" x2="${W - pad}" y2="${sy(50)}" stroke="${cssVar("--border-strong")}" stroke-dasharray="3 3"/>
              <text x="${W - pad - 42}" y="${pad + 10}" font-size="8" font-family="IBM Plex Mono" fill="${cssVar("--bull")}">LEADING</text>
              <text x="${pad + 4}" y="${pad + 10}" font-size="8" font-family="IBM Plex Mono" fill="${cssVar("--warn")}">IMPROVING</text>
              <text x="${W - pad - 52}" y="${H - pad - 4}" font-size="8" font-family="IBM Plex Mono" fill="${cssVar("--warn")}">WEAKENING</text>
              <text x="${pad + 4}" y="${H - pad - 4}" font-size="8" font-family="IBM Plex Mono" fill="${cssVar("--bear")}">LAGGING</text>
              ${dots}
            </svg>
          </div>
          <div class="formula-note">Internal methodology: X = Sector Avg % − NIFTY % · Y = (Advancing ÷ Total) × 100. Collision-avoided labels with leader lines.</div>
        </div>
        <div class="panel">
          <div class="panel-hd">
            <div class="panel-title"><strong>${esc(active.name)} Constituents</strong> <span class="${active.pct >= 0 ? "up" : "dn"}">${fmtPct(active.pct)}</span></div>
            <div class="panel-acts"><button class="btn sm" id="sec-to-disp" type="button">Filter Chart</button><button class="btn sm" id="sec-to-scan" type="button">Filter Scanner</button></div>
          </div>
          <div class="tbl-wrap" style="max-height:245px"><table class="tbl"><thead><tr><th>Symbol</th><th class="r">LTP</th><th class="r">Chg</th><th class="r">Disp</th><th>Struct</th></tr></thead>
            <tbody>${active.mem.sort((a, b) => b.pct - a.pct).map(s => {
              const st = (s.read || {}).struct;
              return `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td class="num">${fmtPx(s.ltp)}</td><td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num ${s.disp >= 0 ? "up" : "dn"}">${fmtNum(s.disp)}×</td><td>${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : '<span class="mut">—</span>'}</td></tr>`;
            }).join("")}</tbody></table></div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-hd"><div class="panel-title"><strong>Ranked Sector Table</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr>
          <th data-ss="name">Sector</th><th class="r" data-ss="pct">% Chg</th><th class="r" data-ss="rs">RS vs NIFTY</th><th class="r" data-ss="breadth">Breadth %</th><th class="r" data-ss="mom">Avg Disp</th><th class="r" data-ss="val">Turnover ₹Cr</th><th>Leader</th><th>Laggard</th>
        </tr></thead><tbody>${rows.map(r => `<tr data-sec="${esc(r.name)}" class="${r.name === active.name ? "hl" : ""}">
          <td class="mono"><b>${esc(r.name)}</b> <span class="mut">(${r.n})</span></td>
          <td class="num ${r.pct >= 0 ? "up" : "dn"}">${fmtPct(r.pct)}</td>
          <td class="num ${r.rs >= 0 ? "up" : "dn"}">${r.rs > 0 ? "+" : ""}${fmtNum(r.rs)}</td>
          <td class="num">${fmtNum(r.breadth, 0)}%</td>
          <td class="num ${r.mom >= 0 ? "up" : "dn"}">${r.mom > 0 ? "+" : ""}${fmtNum(r.mom)}</td>
          <td class="num mut">${fmtPx(r.val, 0)}</td>
          <td class="mono up">${r.leader ? `${esc(r.leader.sym)} ${fmtPct(r.leader.pct, 1)}` : "N/A"}</td>
          <td class="mono dn">${r.laggard ? `${esc(r.laggard.sym)} ${fmtPct(r.laggard.pct, 1)}` : "N/A"}</td>
        </tr>`).join("")}</tbody></table></div>
      </div>`;
    el.querySelectorAll("[data-sec]").forEach(n => n.addEventListener("click", () => { SELECTED_SECTOR = n.dataset.sec; renderSectors(); }));
    el.querySelectorAll("[data-sym]").forEach(n => n.addEventListener("click", () => openStock(n.dataset.sym)));
    el.querySelectorAll("th[data-ss]").forEach(th => th.addEventListener("click", () => {
      const c = th.dataset.ss;
      SEC_SORT.dir = SEC_SORT.col === c ? -SEC_SORT.dir : -1;
      SEC_SORT.col = c; renderSectors();
    }));
    $("sec-to-disp")?.addEventListener("click", () => { SELECTED_SECTOR = active.name; PREFS.disp.mode = "D"; savePrefs(); setWorkspace("displacement"); });
    $("sec-to-scan")?.addEventListener("click", () => { SCAN.sector = active.name; setWorkspace("scanner"); });
    $("sec-classic")?.addEventListener("click", () => setWorkspace("sectormap"));
  }

  // ---------- WORKSPACE 3: Market Displacement ----------
  function renderDisplacementWS() {
    const el = $("ws-displacement");
    if (!D || !D.stocks) { el.innerHTML = '<div class="empty-state">Loading displacement chart...</div>'; return; }
    el.innerHTML = dispPanelHTML(true);
    wireDispControls(true); drawDisplacement();
  }

  // ---------- WORKSPACE 4: Smart Money Scanner ----------
  function filteredScanner() {
    if (!D || !D.stocks) return [];
    const q = SCAN.q.trim().toUpperCase();
    return D.stocks.filter(s => {
      if (q && !s.sym.includes(q) && !(s.name || "").toUpperCase().includes(q) && !s.sector.toUpperCase().includes(q)) return false;
      if (SCAN.side === "bull" && s.side !== "bull") return false;
      if (SCAN.side === "bear" && s.side !== "bear") return false;
      if (SCAN.sector !== "all" && s.sector !== SCAN.sector) return false;
      const st = (s.read || {}).struct;
      if (SCAN.struct === "any" && !st) return false;
      if (SCAN.struct === "BOS" && (!st || st.type !== "BOS")) return false;
      if (SCAN.struct === "CHoCH" && (!st || st.type !== "CHoCH")) return false;
      if (SCAN.sweep === "swept" && !(s.liq && s.liq.length)) return false;
      if (SCAN.sweep === "PDH" && !(s.liq && s.liq.includes("PDH"))) return false;
      if (SCAN.sweep === "PDL" && !(s.liq && s.liq.includes("PDL"))) return false;
      if (SCAN.minDisp > 0 && Math.abs(s.disp || 0) < SCAN.minDisp) return false;
      if (SCAN.watchOnly && !PREFS.watchlist.includes(s.sym)) return false;
      return true;
    }).sort((a, b) => {
      const k = SCAN.sortBy;
      const val = x => k === "dispAbs" ? Math.abs(x.disp || 0) : k === "ob" ? Math.abs(((x.read || {}).ob || {}).dist_pct ?? 999) : k === "fvg" ? Math.abs(((x.read || {}).fvg || {}).dist_pct ?? 999) : (x[k] ?? "");
      const va = val(a), vb = val(b);
      if (typeof va === "string") return va.localeCompare(vb) * SCAN.sortDir;
      return (va - vb) * SCAN.sortDir;
    });
  }

  function renderScanner() {
    const el = $("ws-scanner");
    if (!D || !D.stocks) { el.innerHTML = '<div class="empty-state">Loading scanner...</div>'; return; }
    const all = filteredScanner();
    const pages = Math.max(1, Math.ceil(all.length / SCAN.pageSize));
    SCAN.page = Math.min(SCAN.page, pages - 1);
    const list = all.slice(SCAN.page * SCAN.pageSize, (SCAN.page + 1) * SCAN.pageSize);
    const secs = (D.sectors || []).map(s => s.name).sort();
    const C = PREFS.scannerCols;
    el.innerHTML = `<div class="panel">
      <div class="panel-hd">
        <div class="panel-title"><strong>Smart Money Scanner</strong> <span class="mut">· ${all.length} of ${D.stocks.length} stocks</span></div>
        <div class="panel-acts">
          <div class="seg" id="sc-view">
            <button data-v="table" class="${PREFS.scannerView === "table" ? "on" : ""}">Table</button>
            <button data-v="cards" class="${PREFS.scannerView === "cards" ? "on" : ""}">Cards</button>
            <button data-v="detail" class="${PREFS.scannerView === "detail" ? "on" : ""}">Detailed</button>
          </div>
          <button class="btn sm" id="sc-save-preset" type="button">Save Preset</button>
          <button class="btn sm" id="sc-csv" type="button">CSV</button>
        </div>
      </div>
      <div class="disp-ctrl">
        <input class="inp" id="sc-q" placeholder="Filter symbol / name..." value="${esc(SCAN.q)}" style="width:155px">
        <select class="sel" id="sc-side">
          <option value="all" ${SCAN.side === "all" ? "selected" : ""}>All sides</option>
          <option value="bull" ${SCAN.side === "bull" ? "selected" : ""}>Bullish only</option>
          <option value="bear" ${SCAN.side === "bear" ? "selected" : ""}>Bearish only</option>
        </select>
        <select class="sel" id="sc-sec"><option value="all">All sectors</option>${secs.map(s => `<option value="${esc(s)}" ${SCAN.sector === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <select class="sel" id="sc-struct">
          <option value="all" ${SCAN.struct === "all" ? "selected" : ""}>Any structure</option>
          <option value="any" ${SCAN.struct === "any" ? "selected" : ""}>Has BOS/CHoCH</option>
          <option value="BOS" ${SCAN.struct === "BOS" ? "selected" : ""}>BOS only</option>
          <option value="CHoCH" ${SCAN.struct === "CHoCH" ? "selected" : ""}>CHoCH only</option>
        </select>
        <select class="sel" id="sc-sweep">
          <option value="all" ${SCAN.sweep === "all" ? "selected" : ""}>Any liquidity</option>
          <option value="swept" ${SCAN.sweep === "swept" ? "selected" : ""}>Swept (PDH/PDL)</option>
          <option value="PDH" ${SCAN.sweep === "PDH" ? "selected" : ""}>PDH Swept</option>
          <option value="PDL" ${SCAN.sweep === "PDL" ? "selected" : ""}>PDL Swept</option>
        </select>
        <label>Min |Disp| <input class="inp" id="sc-disp" type="number" step="0.2" min="0" value="${SCAN.minDisp}" style="width:48px"></label>
        <button class="btn sm ${SCAN.watchOnly ? "on" : ""}" id="sc-watch" type="button">★ Watchlist</button>
        <button class="btn sm" id="sc-reset" type="button">Reset</button>
      </div>
      ${PREFS.scannerPresets.length ? `<div class="disp-ctrl" style="background:var(--bg-0)"><span class="mut mono" style="font-size:9.5px">SAVED:</span>${PREFS.scannerPresets.map((p, i) => `<button class="btn sm" data-load-p="${i}" type="button">${esc(p.name)}</button>`).join("")}</div>` : ""}
      ${PREFS.scannerView === "table" ? `<div class="tbl-wrap" style="max-height:calc(100vh - 235px)"><table class="tbl"><thead><tr>
        <th></th><th data-sort="sym">Symbol</th>${C.sector ? `<th data-sort="sector">Sector</th>` : ""}${C.ltp ? `<th class="r" data-sort="ltp">LTP</th>` : ""}${C.pct ? `<th class="r" data-sort="pct">% Chg</th>` : ""}
        <th class="r" data-sort="from_open">From Open</th>${C.disp ? `<th class="r" data-sort="dispAbs">Disp</th>` : ""}${C.struct ? `<th>Structure</th>` : ""}${C.ob ? `<th data-sort="ob">OB Prox</th>` : ""}${C.fvg ? `<th data-sort="fvg">FVG Prox</th>` : ""}${C.liq ? `<th>Liquidity</th>` : ""}${C.time ? `<th>Sig Time</th>` : ""}<th>Feed</th>
      </tr></thead><tbody>${list.map(s => {
        const r = s.read || {}, st = r.struct, w = PREFS.watchlist.includes(s.sym);
        return `<tr data-sym="${esc(s.sym)}">
          <td data-star="${esc(s.sym)}" title="Toggle watchlist" style="cursor:pointer;color:${w ? "var(--warn)" : "var(--tx-2)"}">${w ? "★" : "☆"}</td>
          <td class="mono"><b>${esc(s.sym)}</b></td>
          ${C.sector ? `<td class="mut">${esc(s.sector)}</td>` : ""}
          ${C.ltp ? `<td class="num">${fmtPx(s.ltp)}</td>` : ""}
          ${C.pct ? `<td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td>` : ""}
          <td class="num ${s.from_open >= 0 ? "up" : "dn"}">${fmtPct(s.from_open)}</td>
          ${C.disp ? `<td class="num ${s.disp >= 0 ? "up" : "dn"}">${s.disp > 0 ? "+" : ""}${fmtNum(s.disp)}×</td>` : ""}
          ${C.struct ? `<td>${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : '<span class="tag na">N/A</span>'}</td>` : ""}
          ${C.ob ? `<td class="mono mut">${r.ob ? `${Math.abs(r.ob.dist_pct)}% ${r.ob.dist_pct < 0 ? "↓" : "↑"}` : "—"}</td>` : ""}
          ${C.fvg ? `<td class="mono mut">${r.fvg ? `${Math.abs(r.fvg.dist_pct)}% ${r.fvg.dist_pct < 0 ? "↓" : "↑"}` : "—"}</td>` : ""}
          ${C.liq ? `<td>${s.liq && s.liq.length ? `<span class="tag warn">${s.liq.join(" + ")}</span>` : '<span class="mut">—</span>'}</td>` : ""}
          ${C.time ? `<td class="mono mut">${st ? esc(st.time) : "—"}</td>` : ""}
          <td><span class="tag ${s.live ? "bull" : ""}">${s.live ? "LIVE" : "DLY"}</span></td>
        </tr>`;
      }).join("")}</tbody></table></div>` : `<div class="scan-cards">${list.map(s => {
        const r = s.read || {}, st = r.struct;
        return `<div class="s-card ${s.side}" data-sym="${esc(s.sym)}">
          <div class="s-card-hd"><span class="s-card-sym">${esc(s.sym)}</span><span class="mono ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</span></div>
          <div class="s-card-meta">${esc(s.name)} · ${esc(s.sector)}</div>
          <div class="s-card-tags">
            ${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : '<span class="tag na">NO STRUCT</span>'}
            ${s.liq && s.liq.length ? `<span class="tag warn">${s.liq.join("+")} SWEPT</span>` : ""}
            <span class="tag">${s.live ? "LIVE" : "DELAYED"}</span>
          </div>
          <div class="s-card-kv">
            <div>LTP<b>${fmtPx(s.ltp)}</b></div>
            <div>DISP<b class="${s.disp >= 0 ? "up" : "dn"}">${fmtNum(s.disp)}×</b></div>
            <div>OB<b>${r.ob ? Math.abs(r.ob.dist_pct) + "%" : "—"}</b></div>
          </div>
          ${PREFS.scannerView === "detail" ? `<div class="mono mut" style="font-size:9.5px;border-top:1px solid var(--border);padding-top:4px">
            PDH: ${fmtPx(s.pdh)} · PDL: ${fmtPx(s.pdl)} · FVG: ${r.fvg ? Math.abs(r.fvg.dist_pct) + "%" : "—"} · Val: ₹${fmtNum(s.value_cr, 0)}Cr
          </div>` : ""}
        </div>`;
      }).join("")}</div>`}
      <div class="panel-hd" style="border-top:1px solid var(--border);border-bottom:0">
        <span class="mono mut" style="font-size:10px">Page ${SCAN.page + 1} / ${pages}</span>
        <div class="panel-acts">
          <button class="btn sm" id="sc-prev" ${SCAN.page === 0 ? "disabled" : ""} type="button">Prev</button>
          <button class="btn sm" id="sc-next" ${SCAN.page >= pages - 1 ? "disabled" : ""} type="button">Next</button>
        </div>
      </div>
    </div>`;

    $("sc-view").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { PREFS.scannerView = b.dataset.v; savePrefs(); renderScanner(); }));
    $("sc-q").addEventListener("input", e => {
      const pos = e.target.selectionStart || 0;
      SCAN.q = e.target.value; SCAN.page = 0; renderScanner();
      const inp = $("sc-q"); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) {} }
    });
    $("sc-side").addEventListener("change", e => { SCAN.side = e.target.value; SCAN.page = 0; renderScanner(); });
    $("sc-sec").addEventListener("change", e => { SCAN.sector = e.target.value; SCAN.page = 0; renderScanner(); });
    $("sc-struct").addEventListener("change", e => { SCAN.struct = e.target.value; SCAN.page = 0; renderScanner(); });
    $("sc-sweep").addEventListener("change", e => { SCAN.sweep = e.target.value; SCAN.page = 0; renderScanner(); });
    $("sc-disp").addEventListener("change", e => { SCAN.minDisp = Math.max(0, +e.target.value || 0); SCAN.page = 0; renderScanner(); });
    $("sc-watch").addEventListener("click", () => { SCAN.watchOnly = !SCAN.watchOnly; SCAN.page = 0; renderScanner(); });
    $("sc-reset").addEventListener("click", () => { SCAN = { ...SCAN, q: "", side: "all", sector: "all", struct: "all", sweep: "all", minDisp: 0, watchOnly: false, page: 0 }; renderScanner(); });
    $("sc-prev").addEventListener("click", () => { SCAN.page = Math.max(0, SCAN.page - 1); renderScanner(); });
    $("sc-next").addEventListener("click", () => { SCAN.page = Math.min(pages - 1, SCAN.page + 1); renderScanner(); });
    $("sc-save-preset").addEventListener("click", () => {
      const nm = prompt("Preset name:"); if (!nm) return;
      PREFS.scannerPresets.push({ name: nm.slice(0, 24), ...SCAN }); savePrefs(); renderScanner();
    });
    el.querySelectorAll("[data-load-p]").forEach(b => b.addEventListener("click", () => {
      const p = PREFS.scannerPresets[+b.dataset.loadP]; if (p) { SCAN = { ...SCAN, ...p, page: 0 }; renderScanner(); }
    }));
    $("sc-csv").addEventListener("click", () => {
      const csvCell = v => {
        let s = String(v ?? "");
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const hdr = ["Symbol", "Sector", "LTP", "Pct", "FromOpen", "Disp", "Side", "Rank", "Liquidity"];
      const body = all.map(s => [s.sym, s.sector, s.ltp, s.pct, s.from_open, s.disp, s.side, s.rank, (s.liq || []).join(" ")].map(csvCell).join(","));
      const blob = new Blob([[hdr.join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "smart-money-scan.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    el.querySelectorAll("th[data-sort]").forEach(th => th.addEventListener("click", () => {
      const c = th.dataset.sort; SCAN.sortDir = SCAN.sortBy === c ? -SCAN.sortDir : -1; SCAN.sortBy = c; renderScanner();
    }));
    el.querySelectorAll("[data-star]").forEach(td => td.addEventListener("click", e => {
      e.stopPropagation(); toggleWatch(td.dataset.star); renderScanner();
    }));
    el.querySelectorAll("[data-sym]").forEach(r => r.addEventListener("click", () => openStock(r.dataset.sym)));
  }

  // ---------- WORKSPACE 5: Stock Intelligence (LightweightCharts + SMC + Research) ----------
  function renderStockWS() {
    const el = $("ws-stock");
    const s = BY[SELECTED_SYM], ix = D && D.indices && D.indices[SELECTED_SYM];
    const w = PREFS.watchlist.includes(SELECTED_SYM);
    const L = PREFS.lay;
    el.innerHTML = `<div class="panel" style="margin-bottom:8px">
        <div class="panel-hd">
          <div class="panel-title">
            <strong style="font-size:13px">${esc(SELECTED_SYM)}</strong>
            <span class="mut">${s ? `${esc(s.sector)} · ${s.side.toUpperCase()} #${s.rank}` : ix ? "INDEX" : ""}</span>
            <span class="mono" id="stk-px" style="color:var(--tx-0);margin-left:8px">${s ? `₹${fmtPx(s.ltp)} ${fmtPct(s.pct)}` : ix ? `₹${fmtPx(ix.ltp)} ${fmtPct(ix.pct)}` : ""}</span>
          </div>
          <div class="panel-acts">
            <div class="seg" id="stk-tfs">
              ${[["1m", "1m"], ["5m", "5m"], ["15m", "15m"], ["60m", "1H"], ["1d", "1D"]].map(([k, l]) => `<button data-tf="${k}" class="${MTF === k ? "on" : ""}">${l}</button>`).join("")}
            </div>
            <button class="btn sm ${L.ob ? "on" : ""}" data-lay="ob" type="button">OB</button>
            <button class="btn sm ${L.fvg ? "on" : ""}" data-lay="fvg" type="button">FVG</button>
            <button class="btn sm ${L.structure ? "on" : ""}" data-lay="structure" type="button">Struct</button>
            <button class="btn sm ${L.liquidity ? "on" : ""}" data-lay="liquidity" type="button">Liq</button>
            <button class="btn sm ${L.vwap ? "on" : ""}" data-lay="vwap" type="button">VWAP</button>
            <button class="btn sm ${w ? "on" : ""}" id="stk-star" type="button">${w ? "★ Watch" : "☆ Watch"}</button>
            <button class="btn sm" id="stk-fs" type="button">Expand</button>
          </div>
        </div>
      </div>
      <div class="stk-grid">
        <div style="min-width:0">
          <div class="panel"><div id="stk-chart-wrap"><div id="stk-chart"></div><canvas id="stk-overlay"></canvas></div>
            <div class="panel-bd" id="stk-events" style="border-top:1px solid var(--border);display:flex;gap:5px;flex-wrap:wrap;min-height:28px"><span class="mut mono" style="font-size:10px">Loading signal timeline...</span></div>
          </div>
          <div id="stk-research" style="margin-top:8px"></div>
        </div>
        <div class="panel">
          <div class="panel-hd"><div class="panel-title"><strong>SMC Levels &amp; Context</strong></div></div>
          <div class="panel-bd" id="stk-levels"><div class="mut mono">Loading levels for ${esc(SELECTED_SYM)}...</div></div>
        </div>
      </div>`;
    $("stk-tfs").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { MTF = b.dataset.tf; renderStockWS(); loadStockChart(); }));
    el.querySelectorAll("[data-lay]").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.lay; PREFS.lay[k] = !PREFS.lay[k]; savePrefs(); b.classList.toggle("on", PREFS.lay[k]); applyStockLayers();
    }));
    $("stk-star").addEventListener("click", () => { toggleWatch(SELECTED_SYM); renderStockWS(); loadStockChart(); });
    $("stk-fs").addEventListener("click", () => { $("stk-chart-wrap").classList.toggle("full"); if (MC) MC.applyOptions({ height: $("stk-chart-wrap").clientHeight }); });
  }

  function applyChartTheme() {
    if (!MC) return;
    MC.applyOptions({
      layout: { background: { color: cssVar("--bg-0") }, textColor: cssVar("--tx-1") },
      grid: { vertLines: { color: cssVar("--border") }, horzLines: { color: cssVar("--border") } },
      timeScale: { borderColor: cssVar("--border-strong") },
      rightPriceScale: { borderColor: cssVar("--border-strong") },
    });
    if (MS) MS.applyOptions({ upColor: cssVar("--bull"), downColor: cssVar("--bear"), wickUpColor: cssVar("--bull"), wickDownColor: cssVar("--bear") });
  }

  async function loadStockChart() {
    const sym = SELECTED_SYM, wrap = $("stk-chart"); if (!wrap) return;
    if (STK_RAF) { cancelAnimationFrame(STK_RAF); STK_RAF = 0; }
    if (STK_RO) { STK_RO.disconnect(); STK_RO = null; }
    if (MC) { try { MC.remove(); } catch (e) {} MC = null; MS = null; MV = null; PL = []; }
    try {
      const d = await (await fetch(`/api/sm/chart?sym=${encodeURIComponent(sym)}&tf=${MTF}`)).json();
      if (sym !== SELECTED_SYM || WS !== "stock") return;
      if (d.error) { $("stk-levels").innerHTML = `<div class="dn mono">${esc(d.error)}</div>`; return; }
      MD = d;
      // Use official day % from live feed (BY / D.indices), NOT chartPreviousClose which is the chart window start!
      const liveRec = BY[sym] || (D && D.indices && D.indices[sym]);
      const dayPct = liveRec && liveRec.pct != null ? liveRec.pct : (d.prev ? (d.ltp / d.prev - 1) * 100 : null);
      if ($("stk-px")) $("stk-px").innerHTML = `₹${fmtPx(liveRec && liveRec.ltp != null ? liveRec.ltp : d.ltp)} <span class="${dayPct >= 0 ? "up" : "dn"}">${fmtPct(dayPct)}</span>`;
      MC = LightweightCharts.createChart(wrap, {
        width: wrap.clientWidth, height: wrap.clientHeight,
        layout: { background: { color: cssVar("--bg-0") }, textColor: cssVar("--tx-1"), fontFamily: "IBM Plex Mono", fontSize: 10.5 },
        grid: { vertLines: { color: cssVar("--border") }, horzLines: { color: cssVar("--border") } },
        timeScale: { timeVisible: true, borderColor: cssVar("--border-strong"), rightOffset: 6 },
        rightPriceScale: { borderColor: cssVar("--border-strong") },
        localization: { timeFormatter: t => new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) },
      });
      MS = MC.addCandlestickSeries({ upColor: cssVar("--bull"), downColor: cssVar("--bear"), borderVisible: false, wickUpColor: cssVar("--bull"), wickDownColor: cssVar("--bear") });
      MV = MC.addLineSeries({ color: cssVar("--warn"), lineWidth: 1.2, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
      MS.setData(d.candles.map(({ volume, ...c }) => c));
      const n = d.candles.length;
      MC.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - ({ "1m": 180, "5m": 140, "15m": 120, "60m": 120, "1d": 180 }[MTF] || 140)), to: n + 6 });
      STK_RO = new ResizeObserver(() => { if (MC && wrap.clientWidth) MC.applyOptions({ width: wrap.clientWidth, height: wrap.clientHeight }); });
      STK_RO.observe(wrap);
      applyStockLayers(); renderStockLevels(); loadStockResearch(sym);
      STK_RAF = requestAnimationFrame(drawStockOverlay);
    } catch (e) { if ($("stk-levels")) $("stk-levels").innerHTML = `<div class="dn mono">Chart unavailable: ${esc(e.message)}</div>`; }
  }

  function applyStockLayers() {
    if (!MD || !MS || !MV) return;
    const r = MD.read || {}, ch = r.chart || {}, L = PREFS.lay;
    MV.setData(L.vwap ? (ch.vwap || []) : []);
    const marks = L.structure ? (ch.events || []).map(e => ({
      time: e.time, position: e.dir === "bull" ? "belowBar" : "aboveBar",
      color: e.dir === "bull" ? cssVar("--bull") : cssVar("--bear"),
      shape: e.dir === "bull" ? "arrowUp" : "arrowDown", text: e.type,
    })) : [];
    MS.setMarkers(marks.sort((a, b) => a.time - b.time));
    PL.forEach(p => MS.removePriceLine(p)); PL = [];
    const lq = r.liquidity || {};
    if (L.liquidity) {
      [["pdh", "PDH", cssVar("--warn")], ["pdl", "PDL", cssVar("--warn")], ["or_hi", "OR HI", cssVar("--tx-2")], ["or_lo", "OR LO", cssVar("--tx-2")]].forEach(([k, t, col]) => {
        if (lq[k] != null) PL.push(MS.createPriceLine({ price: lq[k], color: col, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: t }));
      });
    }
  }

  function drawStockOverlay() {
    const cv = $("stk-overlay"), w = $("stk-chart-wrap");
    if (!cv || !w || !MC || !MS || !MD || WS !== "stock") return;
    const dpr = devicePixelRatio || 1, W = w.clientWidth, H = w.clientHeight;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px"; }
    const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const ch = (MD.read || {}).chart || {}, pw = MC.timeScale().width(), L = PREFS.lay;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, Math.max(0, H - 26)); ctx.clip();
    const zone = (z, fill, stroke, lbl) => {
      let a = MC.timeScale().timeToCoordinate(z.time); if (a == null) a = 0;
      const y1 = MS.priceToCoordinate(z.hi), y2 = MS.priceToCoordinate(z.lo); if (y1 == null || y2 == null) return;
      ctx.fillStyle = fill; ctx.fillRect(a, y1, pw - a, y2 - y1);
      ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.strokeRect(a + 0.5, y1 + 0.5, pw - a, y2 - y1);
      ctx.fillStyle = stroke; ctx.font = "600 9.5px IBM Plex Mono"; ctx.fillText(lbl, Math.max(4, a + 4), y1 - 3);
    };
    if (L.ob) (ch.obs || []).forEach(z => zone(z, z.dir > 0 ? `rgba(${cssVar("--bull-rgb")},0.14)` : `rgba(${cssVar("--bear-rgb")},0.14)`, z.dir > 0 ? cssVar("--bull") : cssVar("--bear"), `OB ${z.lo}-${z.hi}`));
    if (L.fvg) (ch.fvgs || []).forEach(z => zone(z, `rgba(${cssVar("--warn-rgb")},0.11)`, cssVar("--warn"), `FVG ${z.lo}-${z.hi}`));
    ctx.restore();
    if (WS === "stock") STK_RAF = requestAnimationFrame(drawStockOverlay);
  }

  function renderStockLevels() {
    const lv = $("stk-levels"), ev = $("stk-events"); if (!lv) return;
    const r = MD && MD.read; if (!r) { lv.innerHTML = '<div class="mut mono">Insufficient bars for SMC structure.</div>'; return; }
    const st = r.structure.last, lq = r.liquidity || {};
    const zRow = zs => zs && zs.length ? zs.map(z => `<div style="padding:3px 0;border-bottom:1px solid var(--border);font:500 10.5px var(--font-mono)">
      <span class="${z.dir > 0 ? "up" : "dn"}">${z.dir > 0 ? "BULL" : "BEAR"}</span> ${z.lo} – ${z.hi} <span class="mut">(${Math.abs(z.dist_pct)}% ${z.dist_pct < 0 ? "below" : "above"})</span>
    </div>`).join("") : '<div class="mut mono" style="font-size:10px">None open</div>';
    lv.innerHTML = `<div style="margin-bottom:10px"><div class="panel-title" style="margin-bottom:4px">Market Structure</div>
      ${st ? `<div class="${st.dir === "bull" ? "up" : "dn"} mono" style="font-weight:700">${st.type} ${st.dir === "bull" ? "BULLISH ↑" : "BEARISH ↓"} · ${esc(st.time)}</div><div class="mut" style="font-size:10.5px">Break level: ${st.level} · ${r.structure.breaks_today} break(s) today</div>` : '<div class="mut mono">No break yet today</div>'}
    </div>
    <div style="margin-bottom:10px"><div class="panel-title" style="margin-bottom:4px">Order Blocks (${(r.order_blocks || []).length})</div>${zRow(r.order_blocks)}</div>
    <div style="margin-bottom:10px"><div class="panel-title" style="margin-bottom:4px">Fair Value Gaps (${(r.fvgs || []).length})</div>${zRow(r.fvgs)}</div>
    <div style="margin-bottom:10px"><div class="panel-title" style="margin-bottom:4px">Liquidity Reference</div>
      <div class="mono" style="font-size:10.5px">PDH: ${fmtPx(lq.pdh)} · PDL: ${fmtPx(lq.pdl)}</div>
      <div class="mono" style="font-size:10.5px">OR: ${fmtPx(lq.or_lo)} – ${fmtPx(lq.or_hi)}</div>
      <div class="mut" style="font-size:10px;margin-top:2px">${lq.swept && lq.swept.length ? "Swept today: " + lq.swept.join(", ") : "Unswept today"}</div>
    </div>
    <div><div class="panel-title" style="margin-bottom:4px">Flow Proxy</div>
      <div class="mono" style="font-size:10.5px">${r.buyers_pct != null ? `Up-bar volume share: ${r.buyers_pct}%` : "No volume (Index)"}</div>
      <div class="mono" style="font-size:10.5px">${r.vwap ? `VWAP: ${fmtPx(r.vwap)}` : "VWAP: N/A"}</div>
    </div>`;
    if (ev) ev.innerHTML = `<span class="mut mono" style="font-size:9.5px">TODAY</span>` + ((r.events || []).length ? r.events.map(e => `<span class="tag">${esc(e.time)} ${esc(e.text)}</span>`).join("") : '<span class="mut" style="font-size:10px">No events recorded</span>');
  }

  async function loadStockResearch(sym) {
    const el = $("stk-research"); if (!el) return;
    if (isIndexSym(sym)) { el.innerHTML = ""; return; }
    const seq = ++RSEQ;
    el.innerHTML = `<div class="panel"><div class="panel-bd mut mono" style="font-size:10.5px">Loading NSE research note for ${esc(sym)}...</div></div>`;
    try {
      const r = await (await fetch(`/api/research?sym=${encodeURIComponent(sym)}`)).json();
      if (seq !== RSEQ || sym !== SELECTED_SYM || WS !== "stock") return;
      if (r.error) { el.innerHTML = ""; return; }
      const t = r.ttm || {};
      el.innerHTML = `<div class="panel">
        <div class="panel-hd"><div class="panel-title"><strong>Fundamental Note</strong> · ${esc(r.name || sym)}</div><span class="tag">${r.total ?? "—"}/100 · ${esc(r.grade || "N/A")}</span></div>
        <div class="panel-bd">
          <div class="mut" style="font-size:11.5px;margin-bottom:6px">${esc((r.summary || [])[0] || "")}</div>
          <div class="res-kv">
            <div>Market Cap<b>₹${fmtPx(r.mcap_cr, 0)} Cr</b></div>
            <div>P/E (Sector ~${fmtNum(r.sector_pe, 1)}×)<b>${fmtNum(r.pe, 1)}×</b></div>
            <div>TTM Profit<b>₹${fmtPx(t.profit, 0)} Cr</b></div>
            <div>Income Growth<b>${fmtPct(t.g_inc, 1)}</b></div>
          </div>
          <div class="formula-note" style="margin-top:8px">Source: NSE filings &amp; Wikipedia summary. Rules-based, not investment advice.</div>
        </div>
      </div>`;
    } catch (e) { el.innerHTML = ""; }
  }

  // ---------- WORKSPACE 6: Index Intelligence ----------
  function renderIndices() {
    const el = $("ws-indices");
    if (!D || !D.indices) { el.innerHTML = '<div class="empty-state">Loading indices...</div>'; return; }
    const list = ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY", "INDIAVIX"].map(k => ({ k, ...(D.indices[k] || EXTRA_IDX[k] || {}) }));
    const nPct = D.indices.NIFTY ? D.indices.NIFTY.pct : 0;
    el.innerHTML = `${indexStripHTML()}
      <div class="panel">
        <div class="panel-hd"><div class="panel-title"><strong>Side-by-Side Index Comparison</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Index</th><th class="r">LTP</th><th class="r">Day Chg</th><th class="r">From Open</th><th class="r">RS vs NIFTY</th><th>Structure</th><th>Next Expiry</th><th>Feed Status</th></tr></thead>
          <tbody>${list.map(x => {
            const st = x.read && x.read.struct;
            const rs = x.pct != null && nPct != null && x.k !== "NIFTY" ? x.pct - nPct : null;
            return `<tr ${x.ltp ? `data-idx="${x.k}"` : ""}>
              <td class="mono"><b>${x.k}</b></td>
              <td class="num">${fmtPx(x.ltp)}</td>
              <td class="num ${(x.pct ?? 0) >= 0 ? "up" : "dn"}">${fmtPct(x.pct)}</td>
              <td class="num ${(x.from_open ?? 0) >= 0 ? "up" : "dn"}">${fmtPct(x.from_open)}</td>
              <td class="num ${rs != null ? (rs >= 0 ? "up" : "dn") : "mut"}">${rs != null ? (rs > 0 ? "+" : "") + fmtNum(rs) : (x.k === "NIFTY" ? "BENCH" : "N/A")}</td>
              <td>${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : '<span class="tag na">UNAVAILABLE</span>'}</td>
              <td class="mono mut">${x.expiry ? esc(x.expiry) : "N/A"}</td>
              <td>${x.ltp ? `<span class="tag ${x.live ? "bull" : "warn"}">${x.live ? "LIVE" : "DELAYED"}</span>` : '<span class="tag na">NO FEED</span>'}</td>
            </tr>`;
          }).join("")}</tbody></table></div>
        <div class="formula-note">NIFTY, BANKNIFTY, and SENSEX are streamed by sm/feed.py. Additional indices (FINNIFTY, MIDCPNIFTY, INDIAVIX) show N/A until included by the active feed.</div>
      </div>`;
    wireIndexStrip(el);
    el.querySelectorAll("tr[data-idx]").forEach(r => r.addEventListener("click", () => { if (r.dataset.idx !== "INDIAVIX") openStock(r.dataset.idx, "5m"); }));
  }

  // ---------- WORKSPACE 7: Advanced Quant Intelligence (Phase 5 — 7 Tabs) ----------
  function avgSectorPath(secName) {
    const mem = (D.stocks || []).filter(s => s.sector === secName && Array.isArray(s.path) && s.path.length >= 2);
    if (!mem.length) return [];
    const byM = new Map();
    for (const s of mem) {
      for (const pt of s.path) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        let cur = byM.get(pt[0]);
        if (!cur) { cur = [0, 0]; byM.set(pt[0], cur); }
        cur[0] += pt[1]; cur[1]++;
      }
    }
    return [...byM.entries()].sort((a, b) => a[0] - b[0]).map(([m, [sum, n]]) => [m, sum / n]);
  }

  function renderQuant() {
    const el = $("ws-quant");
    const Q = QE();
    if (!D || !D.stocks || !D.stocks.length || !Q) { el.innerHTML = '<div class="empty-state">Loading quantitative engine...</div>'; return; }
    const rets = D.stocks.map(s => s.pct).filter(Q.isFin);
    const mu = Q.mean(rets), med = Q.median(rets), stdS = Q.stdSample(rets), stdP = Q.stdPop(rets), iqrV = Q.iqr(rets);
    const disps = D.stocks.map(s => s.disp).filter(Q.isFin);
    const dMean = Q.mean(disps), dStd = Q.stdSample(disps);
    const nPct = D.indices && D.indices.NIFTY ? D.indices.NIFTY.pct : null;
    const ranked = D.stocks.map(s => ({
      ...s,
      z: Q.zScore(s.pct, mu, stdS),
      rs: nPct != null && Q.isFin(s.pct) ? s.pct - nPct : null,
      pctile: Q.percentileRank(rets, s.pct),
      m15: Q.momentumFromPath(s.path, 15),
      m60: Q.momentumFromPath(s.path, 60),
      vol: Q.barVolatility(s.bars),
    })).sort((a, b) => (b.z ?? -999) - (a.z ?? -999));

    const tabs = [
      ["stats", "Stats & Z-Score"],
      ["corr", "Correlation Matrix"],
      ["rs", "Relative Strength"],
      ["mom", "Momentum"],
      ["vol", "Volatility"],
      ["dist", "Dispersion & Hist"],
      ["formulas", "Methodology"],
    ];
    let body = "";
    if (QUANT_TAB === "stats") {
      body = `<div class="kpi-grid">
        <div class="kpi"><div class="k">Mean Return (μ)</div><div class="v ${mu >= 0 ? "up" : "dn"}">${fmtPct(mu)}</div><div class="s">Median: ${fmtPct(med)} · n=${rets.length}</div></div>
        <div class="kpi"><div class="k">Sample Std Dev (<span style="text-transform:none">σ_s</span>)</div><div class="v">${fmtNum(stdS)}%</div><div class="s">Pop σ_p: ${fmtNum(stdP)}% · IQR: ${fmtNum(iqrV)}%</div></div>
        <div class="kpi"><div class="k">Mean Displacement</div><div class="v">${fmtNum(dMean)}×</div><div class="s">σ_s = ${fmtNum(dStd)}×</div></div>
        <div class="kpi"><div class="k">Outliers (|Z| ≥ 2)</div><div class="v">${ranked.filter(r => r.z != null && Math.abs(r.z) >= 2).length}</div><div class="s">Sample Z = (r − μ) ÷ σ_s</div></div>
      </div>
      <div class="grid-2">
        <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Top Positive Z-Score</strong></div></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th class="r">Chg</th><th class="r">RS</th><th class="r">Z-Score</th><th class="r">Pctile</th></tr></thead>
            <tbody>${ranked.slice(0, 12).map(r => `<tr data-sym="${esc(r.sym)}"><td class="mono"><b>${esc(r.sym)}</b></td><td class="num up">${fmtPct(r.pct)}</td><td class="num up">${r.rs != null ? (r.rs > 0 ? "+" : "") + fmtNum(r.rs) : "N/A"}</td><td class="num">${r.z != null ? fmtNum(r.z) + "σ" : "N/A"}</td><td class="num mut">${r.pctile != null ? Math.round(r.pctile) : "N/A"}</td></tr>`).join("")}</tbody></table></div>
        </div>
        <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Top Negative Z-Score</strong></div></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th class="r">Chg</th><th class="r">RS</th><th class="r">Z-Score</th><th class="r">Pctile</th></tr></thead>
            <tbody>${ranked.slice(-12).reverse().map(r => `<tr data-sym="${esc(r.sym)}"><td class="mono"><b>${esc(r.sym)}</b></td><td class="num dn">${fmtPct(r.pct)}</td><td class="num dn">${r.rs != null ? fmtNum(r.rs) : "N/A"}</td><td class="num dn">${r.z != null ? fmtNum(r.z) + "σ" : "N/A"}</td><td class="num mut">${r.pctile != null ? Math.round(r.pctile) : "N/A"}</td></tr>`).join("")}</tbody></table></div>
        </div>
      </div>`;
    } else if (QUANT_TAB === "corr") {
      let items = [];
      if (CORR_SCOPE === "indices") {
        items = Object.entries(D.indices || {}).filter(([, v]) => v && v.path && v.path.length >= 4).map(([k, v]) => ({ name: k, path: v.path }));
      } else if (CORR_SCOPE === "stocks") {
        items = D.stocks.slice().sort((a, b) => Math.abs(b.disp) - Math.abs(a.disp)).slice(0, 10).map(s => ({ name: s.sym, path: s.path }));
      } else {
        items = (D.sectors || []).filter(s => s.n >= 3).slice(0, 10).map(s => ({ name: s.name, path: avgSectorPath(s.name) }));
        if (D.indices && D.indices.NIFTY && D.indices.NIFTY.path) items.unshift({ name: "NIFTY", path: D.indices.NIFTY.path });
      }
      const pairs = [];
      const mat = items.map((a, i) => items.map((b, j) => {
        if (i === j) return { r: 1, n: a.path.length };
        const { rA, rB } = Q.alignedIntervalReturns(a.path, b.path, CORR_WIN);
        const res = Q.pearson(rA, rB);
        if (j > i && res.r != null) pairs.push({ a: a.name, b: b.name, r: res.r, n: res.n });
        return res;
      }));
      pairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
      const cellBg = r => {
        if (r == null) return "transparent";
        const a = Math.min(0.55, Math.abs(r) * 0.55);
        return r >= 0 ? `rgba(${cssVar("--bull-rgb")},${a.toFixed(2)})` : `rgba(${cssVar("--bear-rgb")},${a.toFixed(2)})`;
      };
      body = `<div class="panel" style="margin-bottom:8px">
        <div class="panel-hd">
          <div class="panel-title"><strong>Rolling Pearson Return Correlation</strong> <span class="mut">· Window: ${CORR_WIN} aligned intervals</span></div>
          <div class="panel-acts">
            <select class="sel" id="corr-scope">
              <option value="sectors" ${CORR_SCOPE === "sectors" ? "selected" : ""}>Sectors + NIFTY</option>
              <option value="stocks" ${CORR_SCOPE === "stocks" ? "selected" : ""}>Top 10 Movers</option>
              <option value="indices" ${CORR_SCOPE === "indices" ? "selected" : ""}>Indices</option>
            </select>
            <select class="sel" id="corr-win">
              <option value="10" ${CORR_WIN === 10 ? "selected" : ""}>10 bars</option>
              <option value="20" ${CORR_WIN === 20 ? "selected" : ""}>20 bars</option>
              <option value="40" ${CORR_WIN === 40 ? "selected" : ""}>40 bars</option>
              <option value="0" ${CORR_WIN === 0 ? "selected" : ""}>Full session</option>
            </select>
          </div>
        </div>
        <div class="panel-bd corr-wrap">
          <table class="corr-tbl"><thead><tr><th></th>${items.map(it => `<th>${esc(it.name)}</th>`).join("")}</tr></thead>
            <tbody>${items.map((it, i) => `<tr><th>${esc(it.name)}</th>${mat[i].map(c => `<td style="background:${cellBg(c.r)}" title="n=${c.n} aligned intervals">${c.r != null ? c.r.toFixed(2) : "N/A"}</td>`).join("")}</tr>`).join("")}</tbody></table>
        </div>
        <div class="formula-note">Computed on timestamp-aligned interval returns (NOT raw cumulative displacement or price). Undefined/constant series display N/A, never 0. Correlation does not imply causation.</div>
      </div>
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Strongest Relationships (by |r|)</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Pair</th><th class="r">Pearson r</th><th class="r">Samples (n)</th></tr></thead>
          <tbody>${pairs.slice(0, 12).map(p => `<tr><td class="mono"><b>${esc(p.a)}</b> ↔ <b>${esc(p.b)}</b></td><td class="num ${p.r >= 0 ? "up" : "dn"}">${p.r.toFixed(3)}</td><td class="num mut">${p.n}</td></tr>`).join("") || '<tr><td colspan="3" class="empty-state">Insufficient synchronized return intervals</td></tr>'}</tbody></table></div>
      </div>`;
    } else if (QUANT_TAB === "rs") {
      const rsSorted = ranked.filter(r => r.rs != null).sort((a, b) => b.rs - a.rs);
      body = `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Relative Strength vs NIFTY</strong> <span class="mut">(Return spread, NOT RSI indicator)</span></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Symbol</th><th>Sector</th><th class="r">Stock %</th><th class="r">NIFTY %</th><th class="r">RS Spread</th><th class="r">Pctile</th></tr></thead>
          <tbody>${rsSorted.slice(0, 35).map((r, i) => `<tr data-sym="${esc(r.sym)}"><td class="mut mono">${i + 1}</td><td class="mono"><b>${esc(r.sym)}</b></td><td class="mut">${esc(r.sector)}</td><td class="num ${r.pct >= 0 ? "up" : "dn"}">${fmtPct(r.pct)}</td><td class="num mut">${fmtPct(nPct)}</td><td class="num ${r.rs >= 0 ? "up" : "dn"}">${r.rs > 0 ? "+" : ""}${fmtNum(r.rs)}</td><td class="num mut">${Math.round(r.pctile)}</td></tr>`).join("")}</tbody></table></div>
        <div class="formula-note">RS = Stock % (vs prev close) − NIFTY % (vs prev close).</div></div>`;
    } else if (QUANT_TAB === "mom") {
      const momSorted = ranked.filter(r => r.m15 != null || r.m60 != null).sort((a, b) => (b.m60 ?? -999) - (a.m60 ?? -999));
      body = `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Intraday Momentum</strong> <span class="mut">· Percentage-point delta over trailing window</span></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th>Sector</th><th class="r">15m Δ pp</th><th class="r">60m Δ pp</th><th class="r">Session Open %</th><th class="r">Disp</th></tr></thead>
          <tbody>${momSorted.slice(0, 35).map(r => `<tr data-sym="${esc(r.sym)}"><td class="mono"><b>${esc(r.sym)}</b></td><td class="mut">${esc(r.sector)}</td><td class="num ${(r.m15 ?? 0) >= 0 ? "up" : "dn"}">${r.m15 != null ? (r.m15 > 0 ? "+" : "") + r.m15.toFixed(2) : "N/A"}</td><td class="num ${(r.m60 ?? 0) >= 0 ? "up" : "dn"}">${r.m60 != null ? (r.m60 > 0 ? "+" : "") + r.m60.toFixed(2) : "N/A"}</td><td class="num ${r.from_open >= 0 ? "up" : "dn"}">${fmtPct(r.from_open)}</td><td class="num ${r.disp >= 0 ? "up" : "dn"}">${fmtNum(r.disp)}×</td></tr>`).join("")}</tbody></table></div>
        <div class="formula-note">Δ_W = path(t_last) − path(t_last − W min). Non-predictive, descriptive only.</div></div>`;
    } else if (QUANT_TAB === "vol") {
      const volSorted = ranked.filter(r => r.vol.rangePct != null).sort((a, b) => b.vol.rangePct - a.vol.rangePct);
      body = `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Intraday Volatility (Non-Annualized)</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th>Sector</th><th class="r">Intraday Range %</th><th class="r">5m Bar σ_s %</th><th class="r">14-Bar ATR %</th><th class="r">Bars (n)</th></tr></thead>
          <tbody>${volSorted.slice(0, 35).map(r => `<tr data-sym="${esc(r.sym)}"><td class="mono"><b>${esc(r.sym)}</b></td><td class="mut">${esc(r.sector)}</td><td class="num">${fmtNum(r.vol.rangePct)}%</td><td class="num">${fmtNum(r.vol.barStdPct, 3)}%</td><td class="num">${fmtNum(r.vol.atrPct, 3)}%</td><td class="num mut">${r.vol.n}</td></tr>`).join("")}</tbody></table></div>
        <div class="formula-note">Intraday Range = (High − Low) ÷ LastClose × 100. 5m Bar σ_s uses sample std dev (n−1). Explicitly NOT annualized.</div></div>`;
    } else if (QUANT_TAB === "dist") {
      const bins = new Array(20).fill(0).map(() => []);
      D.stocks.forEach(s => { if (!Q.isFin(s.pct)) return; const i = Math.max(0, Math.min(19, Math.floor((s.pct + 5) / 0.5))); bins[i].push(s); });
      const bMax = Math.max(1, ...bins.map(b => b.length));
      const selStocks = DIST_BIN != null ? (bins[DIST_BIN] || []) : [];
      body = `<div class="panel" style="margin-bottom:8px">
        <div class="panel-hd"><div class="panel-title"><strong>Interactive Return Distribution</strong> <span class="mut">· Click any bar to inspect matching stocks</span></div></div>
        <div class="panel-bd">
          <svg viewBox="0 0 400 160" style="width:100%;height:auto;display:block;background:var(--bg-0);border:1px solid var(--border)">
            ${bins.map((arr, i) => {
              const h = (arr.length / bMax) * 124, col = i >= 10 ? cssVar("--bull") : cssVar("--bear");
              const sel = DIST_BIN === i ? `stroke="${cssVar("--tx-0")}" stroke-width="1.5"` : "";
              return `<rect data-bin="${i}" x="${i * 19 + 10}" y="${138 - h}" width="16" height="${h}" fill="${col}" fill-opacity="${DIST_BIN === i ? "1" : "0.7"}" ${sel} style="cursor:pointer"><title>${(-5 + i * 0.5).toFixed(1)}% to ${(-4.5 + i * 0.5).toFixed(1)}%: ${arr.length} stocks</title></rect>`;
            }).join("")}
            <text x="10" y="153" font-size="8.5" font-family="IBM Plex Mono" fill="${cssVar("--tx-2")}">-5%</text>
            <text x="195" y="153" font-size="8.5" font-family="IBM Plex Mono" fill="${cssVar("--tx-1")}">0%</text>
            <text x="372" y="153" font-size="8.5" font-family="IBM Plex Mono" fill="${cssVar("--tx-2")}">+5%</text>
          </svg>
        </div>
        <div class="formula-note">Mean μ=${fmtPct(mu)} · Median=${fmtPct(med)} · Sample σ_s=${fmtNum(stdS)}% · Pop σ_p=${fmtNum(stdP)}% · IQR=${fmtNum(iqrV)}%.</div>
      </div>
      ${DIST_BIN != null ? `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Bin ${(-5 + DIST_BIN * 0.5).toFixed(1)}% to ${(-4.5 + DIST_BIN * 0.5).toFixed(1)}% (${selStocks.length})</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th>Sector</th><th class="r">LTP</th><th class="r">Chg</th><th class="r">Disp</th></tr></thead>
          <tbody>${selStocks.sort((a, b) => b.pct - a.pct).map(s => `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td class="mut">${esc(s.sector)}</td><td class="num">${fmtPx(s.ltp)}</td><td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num">${fmtNum(s.disp)}×</td></tr>`).join("")}</tbody></table></div></div>` : ""}`;
    } else {
      body = `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Formula &amp; Methodology Reference</strong></div></div>
        <div class="panel-bd mono" style="font-size:11px;line-height:1.85">
          <div><b>Sample Std Dev (σ_s):</b> sqrt(Σ(x_i − μ)² ÷ (n − 1)) — Bessel-corrected</div>
          <div><b>Population Std Dev (σ_p):</b> sqrt(Σ(x_i − μ)² ÷ n)</div>
          <div><b>IQR:</b> Q3 (75th pctile) − Q1 (25th pctile), linear interpolation</div>
          <div><b>Z-Score:</b> (r_i − μ) ÷ σ_s · returns N/A if σ_s = 0</div>
          <div><b>Percentile Rank:</b> (below + 0.5 × equal) ÷ n × 100</div>
          <div><b>Pearson Correlation (r):</b> Cov(r_A, r_B) ÷ (σ_A · σ_B) on aligned interval returns · N/A if n &lt; 3 or zero variance</div>
          <div><b>Relative Strength (RS):</b> r_stock − r_NIFTY (return spread, NOT RSI oscillator)</div>
          <div><b>Momentum Δ_W:</b> path(t_last) − path(t_last − W min)</div>
          <div><b>Intraday Volatility:</b> (High − Low) ÷ LastClose × 100 (explicitly non-annualized)</div>
        </div></div>`;
    }
    el.innerHTML = `<div class="q-tabs">${tabs.map(([k, l]) => `<button class="q-tab ${QUANT_TAB === k ? "on" : ""}" data-qt="${k}" type="button">${l}</button>`).join("")}</div>${body}`;
    el.querySelectorAll("[data-qt]").forEach(b => b.addEventListener("click", () => { QUANT_TAB = b.dataset.qt; renderQuant(); }));
    el.querySelectorAll("[data-bin]").forEach(r => r.addEventListener("click", () => { DIST_BIN = +r.dataset.bin; renderQuant(); }));
    $("corr-scope")?.addEventListener("change", e => { CORR_SCOPE = e.target.value; renderQuant(); });
    $("corr-win")?.addEventListener("change", e => { CORR_WIN = +e.target.value; renderQuant(); });
    el.querySelectorAll("tr[data-sym]").forEach(r => r.addEventListener("click", () => openStock(r.dataset.sym)));
  }

  // ---------- WORKSPACE 8: Advanced Liquidity Intelligence (Phase 3 & 6) ----------
  function lcClass(lc) {
    return lc === "IN ZONE" ? "lc-in" : lc === "TOUCHED" ? "lc-touch" : lc === "APPROACHING" ? "lc-app" : lc === "MITIGATED" ? "lc-mit" : "lc-act";
  }
  function renderLiquidity() {
    const el = $("ws-liquidity");
    const Q = QE();
    if (!D || !D.stocks || !Q) { el.innerHTML = '<div class="empty-state">Loading liquidity telemetry...</div>'; return; }
    const sweptPDH = D.stocks.filter(s => s.liq && s.liq.includes("PDH"));
    const sweptPDL = D.stocks.filter(s => s.liq && s.liq.includes("PDL"));
    const matchLC = lc => LIQ_FILTER === "all" || lc === LIQ_FILTER;
    const obRows = D.stocks.map(s => ({ s, z: s.read && s.read.ob, lc: Q.zoneLifecycle(s.read && s.read.ob, "ob") }))
      .filter(r => r.z && matchLC(r.lc)).sort((a, b) => Math.abs(a.z.dist_pct) - Math.abs(b.z.dist_pct));
    const fvgRows = D.stocks.map(s => ({ s, z: s.read && s.read.fvg, lc: Q.zoneLifecycle(s.read && s.read.fvg, "fvg") }))
      .filter(r => r.z && matchLC(r.lc)).sort((a, b) => Math.abs(a.z.dist_pct) - Math.abs(b.z.dist_pct));
    el.innerHTML = `<div class="panel" style="margin-bottom:8px"><div class="panel-bd mono mut" style="font-size:10.5px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center">
        <span><b class="wn">OHLC TECHNICAL ZONES ONLY:</b> Patterns derived from 5m candle history — NOT actual exchange order-book depth.</span>
        <span class="tag na">EXCHANGE L2 DEPTH: UNAVAILABLE</span>
      </div></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="k">PDH Swept (Buy-Side)</div><div class="v up">${sweptPDH.length}</div><div class="s">High &gt; Previous Day High</div></div>
        <div class="kpi"><div class="k">PDL Swept (Sell-Side)</div><div class="v dn">${sweptPDL.length}</div><div class="s">Low &lt; Previous Day Low</div></div>
        <div class="kpi"><div class="k">Active OBs (Nearest/Stock)</div><div class="v">${D.stocks.filter(s => s.read && s.read.ob).length}</div><div class="s">Real unbroken 5m zones (smc.py)</div></div>
        <div class="kpi"><div class="k">Active FVGs (Nearest/Stock)</div><div class="v">${D.stocks.filter(s => s.read && s.read.fvg).length}</div><div class="s">Real unfilled 5m gaps (smc.py)</div></div>
      </div>
      <div class="q-tabs">${[["all", "All Zones"], ["IN ZONE", "In Zone"], ["APPROACHING", "Approaching (≤0.35%)"], ["TOUCHED", "Touched"], ["ACTIVE", "Active"]].map(([k, l]) => `<button class="q-tab ${LIQ_FILTER === k ? "on" : ""}" data-lcf="${k}" type="button">${l}</button>`).join("")}</div>
      <div class="grid-2" style="margin-bottom:8px">
        <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Order Block Lifecycle (${obRows.length})</strong></div></div>
          <div class="tbl-wrap" style="max-height:360px"><table class="tbl"><thead><tr><th>Symbol</th><th>Dir</th><th class="r">Zone</th><th class="r">Dist %</th><th>Lifecycle</th></tr></thead>
            <tbody>${obRows.slice(0, 25).map(({ s, z, lc }) => `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td><span class="tag ${z.dir > 0 ? "bull" : "bear"}">${z.dir > 0 ? "BULL" : "BEAR"}</span></td><td class="num">${z.lo}–${z.hi}</td><td class="num">${Math.abs(z.dist_pct)}%</td><td><span class="tag ${lcClass(lc)}">${lc}</span></td></tr>`).join("") || '<tr><td colspan="5" class="empty-state">No OBs match lifecycle filter</td></tr>'}</tbody></table></div>
        </div>
        <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Fair Value Gap Lifecycle (${fvgRows.length})</strong></div></div>
          <div class="tbl-wrap" style="max-height:360px"><table class="tbl"><thead><tr><th>Symbol</th><th>Dir</th><th class="r">Zone</th><th class="r">Dist %</th><th>Lifecycle</th></tr></thead>
            <tbody>${fvgRows.slice(0, 25).map(({ s, z, lc }) => `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td><span class="tag ${z.dir > 0 ? "bull" : "bear"}">${z.dir > 0 ? "BULL" : "BEAR"}</span></td><td class="num">${z.lo}–${z.hi}</td><td class="num">${Math.abs(z.dist_pct)}%</td><td><span class="tag ${lcClass(lc)}">${lc}</span></td></tr>`).join("") || '<tr><td colspan="5" class="empty-state">No FVGs match lifecycle filter</td></tr>'}</tbody></table></div>
        </div>
      </div>
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Swept PDH / PDL Sessions</strong></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th>Sector</th><th class="r">LTP</th><th class="r">PDH</th><th class="r">PDL</th><th>Swept</th></tr></thead>
          <tbody>${[...new Set([...sweptPDH, ...sweptPDL])].slice(0, 40).map(s => `<tr data-sym="${esc(s.sym)}"><td class="mono"><b>${esc(s.sym)}</b></td><td class="mut">${esc(s.sector)}</td><td class="num">${fmtPx(s.ltp)}</td><td class="num mut">${fmtPx(s.pdh)}</td><td class="num mut">${fmtPx(s.pdl)}</td><td><span class="tag warn">${s.liq.join(" + ")}</span></td></tr>`).join("")}</tbody></table></div>
      </div>`;
    el.querySelectorAll("[data-lcf]").forEach(b => b.addEventListener("click", () => { LIQ_FILTER = b.dataset.lcf; renderLiquidity(); }));
    el.querySelectorAll("tr[data-sym]").forEach(r => r.addEventListener("click", () => openStock(r.dataset.sym)));
  }

  // ---------- WORKSPACE 9: Market Replay ----------
  async function loadReplayDates() {
    try {
      const d = await (await fetch("/api/sm/replay/dates")).json();
      RP_DATES = d.dates || [];
      $("rp-date").innerHTML = RP_DATES.map(x => `<option value="${x}">${esc(dateLabel(x))}</option>`).join("");
      if (WS === "replay") renderReplayWS();
    } catch (e) {}
  }
  async function rpFrame(m) {
    if (!REPLAY) return;
    const seq = ++RP_SEQ;
    m = Math.max(5, Math.min(375, m));
    REPLAY.m = m;
    $("rp-slider").value = m;
    $("rp-time").textContent = hmFromMin(m);
    updateHeaderStatus();
    try {
      const nd = await (await fetch(`/api/sm/replay?date=${REPLAY.date}&m=${m}`)).json();
      if (!REPLAY || seq !== RP_SEQ) return;
      if (nd.stocks && nd.stocks.length) {
        D = nd; BY = Object.fromEntries(D.stocks.map(s => [s.sym, s]));
        renderActiveWorkspace(true);
      }
    } catch (e) {}
  }
  async function rpTogglePlay() {
    if (!REPLAY) return;
    REPLAY.playing = !REPLAY.playing;
    $("rp-play").textContent = REPLAY.playing ? "Pause" : "Play";
    while (REPLAY && REPLAY.playing && REPLAY.m < 375) {
      const t0 = performance.now();
      await rpFrame(REPLAY.m + 5);
      const wait = 1100 / (+$("rp-speed").value || 1) - (performance.now() - t0);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
    }
    if (REPLAY && REPLAY.m >= 375) { REPLAY.playing = false; $("rp-play").textContent = "Play"; }
  }
  function rpStart(date) {
    const dt = date || RP_DATES[0]; if (!dt) return;
    REPLAY = { date: dt, m: 5, playing: false };
    $("replay-strip").classList.add("on");
    $("rp-date").value = dt; $("rp-play").textContent = "Play";
    rpFrame(5);
  }
  function rpStop() {
    REPLAY = null; RP_SEQ++;
    $("replay-strip").classList.remove("on");
    LAST_FULL = 0; loadLive();
    updateHeaderStatus();
  }
  $("rp-play").addEventListener("click", rpTogglePlay);
  $("rp-exit").addEventListener("click", rpStop);
  $("rp-back").addEventListener("click", () => { if (REPLAY) rpFrame(REPLAY.m - 5); });
  $("rp-fwd").addEventListener("click", () => { if (REPLAY) rpFrame(REPLAY.m + 5); });
  $("rp-date").addEventListener("change", e => { if (REPLAY) { REPLAY.date = e.target.value; REPLAY.playing = false; $("rp-play").textContent = "Play"; rpFrame(5); } });
  $("rp-slider").addEventListener("input", e => { $("rp-time").textContent = hmFromMin(+e.target.value); });
  $("rp-slider").addEventListener("change", e => { if (REPLAY) { REPLAY.playing = false; $("rp-play").textContent = "Play"; rpFrame(+e.target.value); } });

  function renderReplayWS() {
    const el = $("ws-replay");
    el.innerHTML = `<div class="panel" style="margin-bottom:8px">
      <div class="panel-hd"><div class="panel-title"><strong>Historical Market Replay</strong></div></div>
      <div class="panel-bd">
        <p class="mut" style="margin:0 0 10px">Step through saved 5-minute sessions with zero future-data leakage. While Replay Mode is active, live ticks and polling pause automatically.</p>
        ${RP_DATES.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${RP_DATES.map(d => `<button class="btn ${REPLAY && REPLAY.date === d ? "primary" : ""}" data-rp-d="${d}" type="button">${esc(dateLabel(d))}</button>`).join("")}</div>` : '<div class="mut mono">No saved replay sessions found yet in data/history/.</div>'}
        ${REPLAY ? `<div style="margin-top:12px"><button class="btn sm" id="rp-open-disp" type="button">View Replay on Displacement Chart</button> <button class="btn sm danger" id="rp-ws-exit" type="button">Exit Replay</button></div>` : ""}
      </div>
    </div>
    ${REPLAY && D ? `<div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Replay Snapshot · ${esc(REPLAY.date)} · ${hmFromMin(REPLAY.m)}</strong></div></div><div class="panel-bd">${indexStripHTML()}${breadthHTML()}</div></div>` : ""}`;
    el.querySelectorAll("[data-rp-d]").forEach(b => b.addEventListener("click", () => { rpStart(b.dataset.rpD); setWorkspace("displacement"); }));
    $("rp-open-disp")?.addEventListener("click", () => setWorkspace("displacement"));
    $("rp-ws-exit")?.addEventListener("click", rpStop);
    if (REPLAY && D) { wireIndexStrip(el); wireBreadth(el); }
  }

  // ---------- WORKSPACE 10: Alerts ----------
  function renderAlerts() {
    const el = $("ws-alerts");
    const list = ALERTS.filter(a => {
      if (ALERT_FILTER.unreadOnly && a.read) return false;
      if (ALERT_FILTER.type !== "all" && a.type !== ALERT_FILTER.type) return false;
      if (ALERT_FILTER.sev !== "all" && a.sev !== ALERT_FILTER.sev) return false;
      if (ALERT_FILTER.q && !a.sym.includes(ALERT_FILTER.q.toUpperCase()) && !a.msg.toUpperCase().includes(ALERT_FILTER.q.toUpperCase())) return false;
      return true;
    });
    el.innerHTML = `<div class="panel">
      <div class="panel-hd"><div class="panel-title"><strong>Alerts &amp; Notification Centre</strong> <span class="mut">(${list.length})</span></div>
        <div class="panel-acts"><button class="btn sm" id="al-readall" type="button">Mark all read</button><button class="btn sm danger" id="al-clear" type="button">Clear</button></div>
      </div>
      <div class="disp-ctrl">
        <input class="inp" id="al-q" placeholder="Search symbol/message..." value="${esc(ALERT_FILTER.q)}" style="width:170px">
        <select class="sel" id="al-type"><option value="all">All types</option>${["BOS", "CHoCH", "LIQUIDITY", "DISPLACEMENT", "OB", "FVG"].map(t => `<option value="${t}" ${ALERT_FILTER.type === t ? "selected" : ""}>${t}</option>`).join("")}</select>
        <select class="sel" id="al-sev"><option value="all">All severities</option><option value="bull" ${ALERT_FILTER.sev === "bull" ? "selected" : ""}>Bullish</option><option value="bear" ${ALERT_FILTER.sev === "bear" ? "selected" : ""}>Bearish</option><option value="warn" ${ALERT_FILTER.sev === "warn" ? "selected" : ""}>Warning</option></select>
        <button class="btn sm ${ALERT_FILTER.unreadOnly ? "on" : ""}" id="al-un" type="button">Unread only</button>
        <label class="mut" style="margin-left:auto">Cooldown (s) <input class="inp" id="al-cd" type="number" min="30" max="3600" value="${PREFS.alertCooldownSec}" style="width:58px"></label>
      </div>
      <div class="ev-list" style="max-height:calc(100vh - 210px)">
        ${list.length ? list.map(a => `<div class="ev-row ${a.read ? "" : "unread"}" data-aid="${a.id}" data-sym="${esc(a.sym)}">
          <span class="ev-t">${esc(a.t)}</span>
          <div><b class="mono">${esc(a.sym)}</b> <span class="mut">· ${esc(a.sector)}</span> — ${esc(a.msg)}</div>
          <span class="tag ${a.sev === "bull" ? "bull" : a.sev === "bear" ? "bear" : a.sev === "warn" ? "warn" : ""}">${esc(a.type)}</span>
        </div>`).join("") : '<div class="empty-state">No alerts match the current filter.</div>'}
      </div>
    </div>`;
    $("al-q").addEventListener("input", e => {
      const pos = e.target.selectionStart || 0;
      ALERT_FILTER.q = e.target.value; renderAlerts();
      const inp = $("al-q"); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) {} }
    });
    $("al-type").addEventListener("change", e => { ALERT_FILTER.type = e.target.value; renderAlerts(); });
    $("al-sev").addEventListener("change", e => { ALERT_FILTER.sev = e.target.value; renderAlerts(); });
    $("al-un").addEventListener("click", () => { ALERT_FILTER.unreadOnly = !ALERT_FILTER.unreadOnly; renderAlerts(); });
    $("al-cd").addEventListener("change", e => { PREFS.alertCooldownSec = Math.max(30, +e.target.value || 300); savePrefs(); });
    $("al-readall").addEventListener("click", () => { ALERTS.forEach(a => a.read = true); updateBadges(); renderAlerts(); });
    $("al-clear").addEventListener("click", () => { ALERTS = []; updateBadges(); renderAlerts(); });
    el.querySelectorAll(".ev-row").forEach(r => r.addEventListener("click", () => {
      const a = ALERTS.find(x => x.id === r.dataset.aid); if (a) a.read = true;
      updateBadges(); openStock(r.dataset.sym);
    }));
  }

  // ---------- WORKSPACE 11: Watchlist ----------
  function renderWatchlist() {
    const el = $("ws-watchlist");
    const items = PREFS.watchlist.map(sym => BY[sym]).filter(Boolean);
    el.innerHTML = `<div class="panel">
      <div class="panel-hd"><div class="panel-title"><strong>Watchlist</strong> <span class="mut">(${PREFS.watchlist.length})</span></div>
        <div class="panel-acts">
          <input class="inp" id="wl-add" placeholder="Add symbol (Enter)" style="width:140px">
          <button class="btn sm" id="wl-cmp" type="button">Compare on Displacement</button>
        </div>
      </div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Symbol</th><th>Sector</th><th class="r">LTP</th><th class="r">Chg</th><th class="r">From Open</th><th class="r">Disp</th><th>Structure</th><th></th></tr></thead>
        <tbody>${items.length ? items.map(s => {
          const st = (s.read || {}).struct;
          return `<tr data-sym="${esc(s.sym)}">
            <td class="mono"><b>${esc(s.sym)}</b></td><td class="mut">${esc(s.sector)}</td><td class="num">${fmtPx(s.ltp)}</td>
            <td class="num ${s.pct >= 0 ? "up" : "dn"}">${fmtPct(s.pct)}</td><td class="num ${s.from_open >= 0 ? "up" : "dn"}">${fmtPct(s.from_open)}</td>
            <td class="num ${s.disp >= 0 ? "up" : "dn"}">${fmtNum(s.disp)}×</td>
            <td>${st ? `<span class="tag ${st.dir === "bull" ? "bull" : "bear"}">${st.type} ${st.dir === "bull" ? "↑" : "↓"}</span>` : '<span class="mut">—</span>'}</td>
            <td class="r"><button class="btn sm danger" data-rm="${esc(s.sym)}" type="button">Remove</button></td>
          </tr>`;
        }).join("") : '<tr><td colspan="8" class="empty-state">Your watchlist is empty. Star any stock in the Scanner or add above.</td></tr>'}</tbody></table></div>
    </div>`;
    $("wl-add").addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      const sym = e.target.value.trim().toUpperCase();
      if (sym && !PREFS.watchlist.includes(sym)) { PREFS.watchlist.push(sym); savePrefs(); updateBadges(); renderWatchlist(); }
    });
    $("wl-cmp").addEventListener("click", () => { PREFS.disp.custom = [...PREFS.watchlist]; PREFS.disp.mode = "E"; savePrefs(); setWorkspace("displacement"); });
    el.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); toggleWatch(b.dataset.rm); renderWatchlist(); }));
    el.querySelectorAll("tr[data-sym]").forEach(r => r.addEventListener("click", () => openStock(r.dataset.sym)));
  }

  // ---------- WORKSPACE 12: Settings ----------
  function renderSettings() {
    const el = $("ws-settings");
    el.innerHTML = `<div class="set-grid">
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Appearance &amp; Workspace</strong></div></div>
        <div class="panel-bd">
          <div class="set-row"><span>Color Theme</span><button class="btn sm" id="set-theme" type="button">${isLight() ? "Switch to Dark" : "Switch to Light"}</button></div>
          <div class="set-row"><span>Collapsed Navigation Rail</span><button class="btn sm" id="set-rail" type="button">${PREFS.railCol ? "Expand" : "Collapse"}</button></div>
          <div class="set-row"><span>Data Connections &amp; Broker API</span><button class="btn sm primary" id="set-conn" type="button">Manage</button></div>
          <div class="set-row"><span>Export Settings (JSON)</span><button class="btn sm" id="set-exp" type="button">Export</button></div>
          <div class="set-row"><span>Reset Terminal Preferences</span><button class="btn sm danger" id="set-rst" type="button">Reset Defaults</button></div>
        </div>
      </div>
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Scanner Columns</strong></div></div>
        <div class="panel-bd">${Object.keys(PREFS.scannerCols).map(k => `<div class="set-row"><span class="mono">${k.toUpperCase()}</span><input type="checkbox" data-col="${k}" ${PREFS.scannerCols[k] ? "checked" : ""}></div>`).join("")}</div>
      </div>
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Keyboard Shortcuts</strong></div></div>
        <div class="panel-bd mono" style="font-size:10.5px;line-height:1.9">
          <div><kbd>/</kbd> Global symbol search</div>
          <div><kbd>1</kbd>–<kbd>9</kbd> Switch workspaces 1–9</div>
          <div><kbd>A</kbd> Notification drawer · <kbd>W</kbd> Watchlist</div>
          <div><kbd>[</kbd> Toggle nav rail · <kbd>T</kbd> Theme · <kbd>F</kbd> Fullscreen</div>
          <div><kbd>Esc</kbd> Close drawers / modals</div>
        </div>
      </div>
      <div class="panel"><div class="panel-hd"><div class="panel-title"><strong>Sierra Intelligence Status</strong></div></div>
        <div class="panel-bd mut" style="font-size:11px">
          <span class="tag na">NOT SUPPORTED</span>
          <p style="margin:6px 0 0">No Sierra intelligence backend or authorized API exists in this repository. Only the monochrome Sierra design language is applied — no fake AI panel is rendered.</p>
        </div>
      </div>
    </div>`;
    $("set-theme").addEventListener("click", () => { toggleTheme(); renderSettings(); });
    $("set-rail").addEventListener("click", () => { $("btn-rail").click(); renderSettings(); });
    $("set-conn").addEventListener("click", () => window.openDataConnections && window.openDataConnections());
    $("set-exp").addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(PREFS, null, 2)], { type: "application/json" }));
      a.download = "market-lab-preferences.json"; a.click();
    });
    $("set-rst").addEventListener("click", () => {
      if (!confirm("Reset all terminal preferences to defaults?")) return;
      PREFS = JSON.parse(JSON.stringify(DEFAULT_PREFS)); savePrefs(); renderSettings();
    });
    el.querySelectorAll("[data-col]").forEach(cb => cb.addEventListener("change", () => { PREFS.scannerCols[cb.dataset.col] = cb.checked; savePrefs(); }));
  }

  // ---------- Workspace Dispatcher ----------
  function renderActiveWorkspace(force = false) {
    if (WS === "overview") renderOverview();
    else if (WS === "sectors") renderSectors();
    else if (WS === "displacement") renderDisplacementWS();
    else if (WS === "scanner" && force) renderScanner();
    else if (WS === "stock" && force) renderStockWS();
    else if (WS === "indices") renderIndices();
    else if (WS === "quant") renderQuant();
    else if (WS === "liquidity") renderLiquidity();
    else if (WS === "replay") renderReplayWS();
    else if (WS === "alerts") renderAlerts();
    else if (WS === "watchlist") renderWatchlist();
    else if (WS === "settings") renderSettings();
  }

  // ---------- Live Data Polling + SSE Real-Time Overlay ----------
  async function loadLive() {
    if (REPLAY) return;
    try {
      const full = Date.now() - LAST_FULL > 30000;
      const nd = await (await fetch(full ? "/api/sm/live" : "/api/sm/live?paths=0", { cache: "no-store" })).json();
      if (!nd || !nd.stocks || !nd.stocks.length) return;
      FETCH_ERR = 0; LAST_OK = Date.now();
      if (full) { LAST_FULL = Date.now(); PATHS = Object.fromEntries(nd.stocks.map(s => [s.sym, s.path || []])); }
      else {
        const m = nowSessionMin();
        nd.stocks.forEach(s => {
          const p = (PATHS[s.sym] = PATHS[s.sym] || []);
          if (p.length && p.at(-1)[0] >= m) p[p.length - 1] = [p.at(-1)[0], s.from_open];
          else p.push([m, s.from_open]);
          s.path = p;
        });
      }
      D = nd;
      BY = Object.fromEntries(D.stocks.map(s => [s.sym, s]));
      BREADTH_HIST.push({ t: Date.now(), bull: (D.bull || []).length, bear: (D.bear || []).length });
      if (BREADTH_HIST.length > 60) BREADTH_HIST.shift();
      scanForAlerts(D);
      updateHeaderStatus();
      updateBadges();
      renderActiveWorkspace(false);
    } catch (e) {
      FETCH_ERR++;
      updateHeaderStatus();
    }
  }

  // Live SSE ticks update in-memory prices smoothly
  let RT_DIRTY = false;
  window.addEventListener("rt", e => {
    if (REPLAY || !D || !D.stocks) return;
    const ch = e.detail;
    for (const s of D.stocks) {
      const k = ch[s.sym]; if (!k || !k.ltp || !k.prev || !k.open) continue;
      const fo = (k.ltp / k.open - 1) * 100, scale = s.from_open ? s.disp / s.from_open : 0.5;
      s.ltp = +k.ltp.toFixed(2); s.pct = +((k.ltp / k.prev - 1) * 100).toFixed(2);
      s.disp = +(fo * (isFinite(scale) ? scale : 0.5)).toFixed(2); s.from_open = +fo.toFixed(2); s.live = true;
      RT_DIRTY = true;
    }
    for (const key of Object.keys(D.indices || {})) {
      const k = ch[key], ix = D.indices[key]; if (!k || !k.ltp || !k.prev) continue;
      ix.ltp = +k.ltp.toFixed(2); ix.pct = +((k.ltp / k.prev - 1) * 100).toFixed(2); ix.live = true;
      RT_DIRTY = true;
    }
  });
  setInterval(() => {
    if (!RT_DIRTY || !D) return;
    RT_DIRTY = false;
    if (WS === "overview" || WS === "displacement") drawDisplacement();
  }, 500);

  // Resize listener for displacement canvas
  let rtT = 0;
  window.addEventListener("resize", () => {
    clearTimeout(rtT);
    rtT = setTimeout(() => { if (D && (WS === "overview" || WS === "displacement")) drawDisplacement(); }, 100);
  });

  // ---------- Boot ----------
  const hashWs = (location.hash || "").replace("#", "");
  if (hashWs && document.getElementById(`ws-${hashWs}`)) WS = hashWs;
  updateHeaderStatus();
  updateBadges();
  setWorkspace(WS);
  loadLive();
  setInterval(loadLive, 4500);
})();
