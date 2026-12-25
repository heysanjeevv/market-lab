/* ============================================================================
   SMART MONEY TERMINAL — DETERMINISTIC QUANT & DATA INTEGRITY ENGINE
   Pure, dependency-free functions (runs identically in Browser and Node.js).
   No fabricated scores, no LLM calls, no hidden zero-coercion for N/A values.
   ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.QuantEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const isFin = x => typeof x === "number" && Number.isFinite(x);

  // ---------- Basic Descriptive Statistics ----------
  function mean(xs) {
    const v = xs.filter(isFin);
    if (!v.length) return null;
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i];
    return s / v.length;
  }

  function median(xs) {
    const v = xs.filter(isFin).sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  function quantile(xs, q) {
    const v = xs.filter(isFin).sort((a, b) => a - b);
    if (!v.length) return null;
    const pos = Math.max(0, Math.min(1, q)) * (v.length - 1);
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return v[lo];
    return v[lo] + (v[hi] - v[lo]) * (pos - lo);
  }

  function iqr(xs) {
    const q1 = quantile(xs, 0.25), q3 = quantile(xs, 0.75);
    return q1 === null || q3 === null ? null : q3 - q1;
  }

  // Sample standard deviation (Bessel-corrected, n - 1 denominator)
  function stdSample(xs) {
    const v = xs.filter(isFin);
    if (v.length < 2) return null;
    const mu = mean(v);
    let ss = 0;
    for (let i = 0; i < v.length; i++) ss += (v[i] - mu) * (v[i] - mu);
    return Math.sqrt(ss / (v.length - 1));
  }

  // Population standard deviation (n denominator)
  function stdPop(xs) {
    const v = xs.filter(isFin);
    if (!v.length) return null;
    const mu = mean(v);
    let ss = 0;
    for (let i = 0; i < v.length; i++) ss += (v[i] - mu) * (v[i] - mu);
    return Math.sqrt(ss / v.length);
  }

  function zScore(x, mu, sigma) {
    if (!isFin(x) || !isFin(mu) || !isFin(sigma) || sigma === 0) return null;
    return (x - mu) / sigma;
  }

  function percentileRank(xs, val) {
    const v = xs.filter(isFin);
    if (!v.length || !isFin(val)) return null;
    let below = 0, equal = 0;
    for (let i = 0; i < v.length; i++) {
      if (v[i] < val) below++;
      else if (v[i] === val) equal++;
    }
    return ((below + 0.5 * equal) / v.length) * 100;
  }

  // ---------- Return Series Alignment & Pearson Correlation ----------
  // path format from /api/sm/live: [[sessionMin, pctFromOpen], ...]
  // Deduplicates duplicate timestamps (keeps last observation for each minute).
  function pathToMap(path) {
    const m = new Map();
    if (!Array.isArray(path)) return m;
    for (let i = 0; i < path.length; i++) {
      const pt = path[i];
      if (!Array.isArray(pt) || pt.length < 2 || !isFin(pt[0]) || !isFin(pt[1])) continue;
      m.set(pt[0], pt[1]);
    }
    return m;
  }

  // Convert cumulative % from open series into synchronized interval simple returns
  function alignedIntervalReturns(pathA, pathB, windowBars) {
    const mA = pathToMap(pathA), mB = pathToMap(pathB);
    const commonT = [];
    for (const t of mA.keys()) if (mB.has(t)) commonT.push(t);
    commonT.sort((a, b) => a - b);
    const useT = isFin(windowBars) && windowBars > 0 ? commonT.slice(-(windowBars + 1)) : commonT;
    const rA = [], rB = [];
    for (let i = 1; i < useT.length; i++) {
      const t0 = useT[i - 1], t1 = useT[i];
      const pA0 = 1 + mA.get(t0) / 100, pA1 = 1 + mA.get(t1) / 100;
      const pB0 = 1 + mB.get(t0) / 100, pB1 = 1 + mB.get(t1) / 100;
      if (pA0 > 0 && pB0 > 0) {
        rA.push((pA1 / pA0) - 1);
        rB.push((pB1 / pB0) - 1);
      }
    }
    return { rA, rB, n: rA.length };
  }

  // Pearson correlation r in [-1, 1]. Returns r: null if undefined (n < 3 or zero variance).
  function pearson(xs, ys) {
    if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length !== ys.length) return { r: null, n: 0 };
    const a = [], b = [];
    for (let i = 0; i < xs.length; i++) {
      if (isFin(xs[i]) && isFin(ys[i])) { a.push(xs[i]); b.push(ys[i]); }
    }
    const n = a.length;
    if (n < 3) return { r: null, n };
    const ma = mean(a), mb = mean(b);
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      const xa = a[i] - ma, yb = b[i] - mb;
      num += xa * yb;
      da += xa * xa;
      db += yb * yb;
    }
    const den = Math.sqrt(da * db);
    if (den === 0 || !Number.isFinite(den)) return { r: null, n };
    return { r: Math.max(-1, Math.min(1, num / den)), n };
  }

  // Intraday momentum delta over trailing lookbackMin minutes from path
  function momentumFromPath(path, lookbackMin) {
    const map = pathToMap(path);
    const ts = [...map.keys()].sort((a, b) => a - b);
    if (ts.length < 2) return null;
    const tLast = ts[ts.length - 1];
    const target = tLast - lookbackMin;
    let tBase = ts[0];
    for (let i = ts.length - 1; i >= 0; i--) {
      if (ts[i] <= target) { tBase = ts[i]; break; }
    }
    if (tBase === tLast) return null;
    return map.get(tLast) - map.get(tBase); // percentage points moved in window
  }

  // Intraday range % from 5m bars [[o,h,l,c], ...]
  function barVolatility(bars) {
    if (!Array.isArray(bars) || bars.length < 2) return { rangePct: null, barStdPct: null, atrPct: null, n: 0 };
    let hi = -Infinity, lo = Infinity;
    const rets = [], trs = [];
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (!Array.isArray(b) || b.length < 4 || !isFin(b[1]) || !isFin(b[2]) || !isFin(b[3])) continue;
      if (b[1] > hi) hi = b[1];
      if (b[2] < lo) lo = b[2];
      if (i > 0 && isFin(bars[i - 1][3]) && bars[i - 1][3] > 0) {
        const pc = bars[i - 1][3];
        rets.push((b[3] / pc - 1) * 100);
        const tr = Math.max(b[1] - b[2], Math.abs(b[1] - pc), Math.abs(b[2] - pc));
        trs.push((tr / pc) * 100);
      }
    }
    const lastC = bars[bars.length - 1][3];
    return {
      rangePct: isFin(lastC) && lastC > 0 && isFinite(hi) && isFinite(lo) ? ((hi - lo) / lastC) * 100 : null,
      barStdPct: stdSample(rets),
      atrPct: mean(trs.slice(-14)),
      n: rets.length,
    };
  }

  // ---------- Phase 3: Zone Lifecycle Classifier ----------
  // Explicitly distinguishes detected zones from unavailable/missing values.
  function zoneLifecycle(z, kind) {
    if (!z || !isFin(z.lo) || !isFin(z.hi) || !isFin(z.dist_pct)) return "UNAVAILABLE";
    const d = Math.abs(z.dist_pct);
    if (d === 0) return "IN ZONE";
    if (kind === "ob") {
      if (z.tested === true) return "TOUCHED";
      if (d <= 0.35) return "APPROACHING";
      return "ACTIVE";
    }
    // FVG
    if (z.status === "filled") return "MITIGATED";
    if (z.status === "touched, not filled") return "TOUCHED";
    if (d <= 0.35) return "APPROACHING";
    return "ACTIVE";
  }

  // ---------- Phase 3: Reconciled Market Breadth ----------
  function reconcileBreadth(stocks) {
    const out = {
      total: 0,
      prevClose: { adv: 0, dec: 0, flat: 0, unavail: 0 },
      fromOpen: { pos: 0, neg: 0, flat: 0, unavail: 0 },
      adRatioPrev: null,
      adRatioOpen: null,
    };
    if (!Array.isArray(stocks)) return out;
    out.total = stocks.length;
    for (const s of stocks) {
      if (isFin(s.pct)) {
        if (s.pct > 0) out.prevClose.adv++;
        else if (s.pct < 0) out.prevClose.dec++;
        else out.prevClose.flat++;
      } else out.prevClose.unavail++;

      if (isFin(s.from_open)) {
        if (s.from_open > 0) out.fromOpen.pos++;
        else if (s.from_open < 0) out.fromOpen.neg++;
        else out.fromOpen.flat++;
      } else out.fromOpen.unavail++;
    }
    out.adRatioPrev = out.prevClose.dec > 0 ? out.prevClose.adv / out.prevClose.dec : (out.prevClose.adv > 0 ? Infinity : null);
    out.adRatioOpen = out.fromOpen.neg > 0 ? out.fromOpen.pos / out.fromOpen.neg : (out.fromOpen.pos > 0 ? Infinity : null);
    return out;
  }

  // ---------- Phase 3: Data Quality Diagnostics (no fake quality score) ----------
  function dataQualityReport(D, lastOkMs, fetchErr, brokerStatus, isReplay) {
    const stocks = (D && Array.isArray(D.stocks)) ? D.stocks : [];
    const seen = new Set();
    let dupes = 0, invalid = 0, missingLtp = 0, missingPath = 0, missingStruct = 0, liveCount = 0;
    for (const s of stocks) {
      if (!s || !s.sym) { invalid++; continue; }
      if (seen.has(s.sym)) dupes++; else seen.add(s.sym);
      if (!isFin(s.ltp) || s.ltp <= 0) missingLtp++;
      if (!Array.isArray(s.path) || s.path.length < 2) missingPath++;
      if (!s.read || !s.read.struct) missingStruct++;
      if (s.live) liveCount++;
    }
    const ageSec = lastOkMs ? Math.max(0, Math.round((Date.now() - lastOkMs) / 1000)) : null;
    const mkt = D && D.market ? String(D.market).toUpperCase() : "UNKNOWN";
    let status = "UNAVAILABLE";
    if (isReplay) status = "REPLAY";
    else if (fetchErr >= 3) status = "DISCONNECTED";
    else if (brokerStatus && brokerStatus.mode !== "free" && brokerStatus.state === "live") status = "LIVE";
    else if (mkt === "OPEN" && ageSec !== null && ageSec > 60) status = "STALE";
    else if (mkt !== "OPEN" && stocks.length) status = "MARKET CLOSED";
    else if (stocks.length) status = "DELAYED";

    return {
      status,
      source: isReplay ? "Historical Replay (data/history)" : (brokerStatus && brokerStatus.mode !== "free" && brokerStatus.state === "live") ? `${brokerStatus.name} API` : "Free Public (Yahoo + NSE)",
      session: mkt,
      exchangeTime: D && D.time ? D.time : null,
      receiptTime: lastOkMs ? new Date(lastOkMs).toISOString() : null,
      ageSec,
      universe: stocks.length,
      liveCount,
      coveragePct: stocks.length ? ((stocks.length - missingLtp) / stocks.length) * 100 : null,
      missingLtp,
      missingPath,
      missingStruct,
      invalid,
      dupes,
    };
  }

  // ---------- Phase 6: Rule-Based Market Regime Intelligence ----------
  // Measurable thresholds; allows overlapping states; displays exact evidence.
  function marketRegime(stocks, sectors, niftyPct) {
    const br = reconcileBreadth(stocks);
    const total = br.total || 1;
    const advPct = (br.prevClose.adv / total) * 100;
    const decPct = (br.prevClose.dec / total) * 100;
    const dispPosPct = (br.fromOpen.pos / total) * 100;
    const rets = (stocks || []).map(s => s.pct).filter(isFin);
    const sigma = stdSample(rets);
    const secPcts = (sectors || []).map(s => s.pct).filter(isFin);
    const secUp = secPcts.filter(p => p > 0).length;
    const secDn = secPcts.filter(p => p < 0).length;
    const secSpread = secPcts.length ? Math.max(...secPcts) - Math.min(...secPcts) : null;

    const tags = [];
    if (advPct >= 65 && dispPosPct >= 60) tags.push({ id: "broad_bull", label: "Broad Bullish Participation", tone: "bull", evidence: `${advPct.toFixed(1)}% > prev close, ${dispPosPct.toFixed(1)}% > open` });
    else if (decPct >= 65 && dispPosPct <= 40) tags.push({ id: "broad_bear", label: "Broad Bearish Participation", tone: "bear", evidence: `${decPct.toFixed(1)}% < prev close, ${(100 - dispPosPct).toFixed(1)}% ≤ open` });
    else tags.push({ id: "mixed", label: "Mixed Market", tone: "mut", evidence: `Adv ${advPct.toFixed(1)}% / Dec ${decPct.toFixed(1)}%` });

    if (secPcts.length >= 6 && Math.min(secUp, secDn) >= 3 && secSpread !== null && secSpread >= 2.5) {
      tags.push({ id: "sec_div", label: "Sector Divergence", tone: "warn", evidence: `${secUp} up / ${secDn} dn · spread ${secSpread.toFixed(2)}%` });
    }
    if (sigma !== null && sigma >= 2.0) tags.push({ id: "high_vol", label: "High Dispersion / Volatility", tone: "warn", evidence: `Cross-sec σ = ${sigma.toFixed(2)}% (≥ 2.0%)` });
    else if (sigma !== null && sigma <= 1.0) tags.push({ id: "low_vol", label: "Low Dispersion / Calm", tone: "mut", evidence: `Cross-sec σ = ${sigma.toFixed(2)}% (≤ 1.0%)` });

    if (isFin(niftyPct) && Math.abs(niftyPct) <= 0.35 && sigma !== null && sigma < 1.6) {
      tags.push({ id: "range", label: "Range-Bound Conditions", tone: "mut", evidence: `NIFTY ${niftyPct >= 0 ? "+" : ""}${niftyPct.toFixed(2)}% (|r| ≤ 0.35%)` });
    }
    const topAbs = rets.map(Math.abs).sort((a, b) => b - a);
    if (topAbs.length >= 10) {
      const top5Mean = mean(topAbs.slice(0, 5));
      const medAbs = median(topAbs);
      if (medAbs > 0 && top5Mean / medAbs >= 3.2) {
        tags.push({ id: "conc", label: "Concentrated Leadership", tone: "warn", evidence: `Top-5 |ret| ${top5Mean.toFixed(2)}% vs median ${medAbs.toFixed(2)}%` });
      }
    }
    return { tags, breadth: br, sigma, secSpread };
  }

  // ---------- Phase 6: Sector Label Collision Avoidance ----------
  function placeLabels(points, W, H, pad) {
    // Greedy deterministic placement pushing overlapping labels vertically with leader lines
    const placed = [];
    const sorted = points.slice().sort((a, b) => a.cy - b.cy);
    for (const p of sorted) {
      const rightEdge = p.cx > W - 92;
      const anchor = rightEdge ? "end" : "start";
      const estW = Math.min(72, p.name.length * 4.7 + 4);
      let lx = rightEdge ? p.cx - 8 : p.cx + 8;
      let ly = p.cy + 3;
      const box = (x, y) => ({
        x1: anchor === "end" ? x - estW : x,
        x2: anchor === "end" ? x : x + estW,
        y1: y - 7,
        y2: y + 2,
      });
      const hits = b => placed.some(o => !(b.x2 < o.x1 || b.x1 > o.x2 || b.y2 < o.y1 || b.y1 > o.y2));
      for (let step = 0; step < 10; step++) {
        const dy = step === 0 ? 0 : (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 9;
        const candY = Math.max(pad + 6, Math.min(H - pad - 2, p.cy + 3 + dy));
        const b = box(lx, candY);
        if (!hits(b)) { ly = candY; placed.push(b); break; }
        if (step === 9) { ly = candY; placed.push(b); }
      }
      p.lx = lx; p.ly = ly; p.anchor = anchor;
      p.needsLeader = Math.hypot(lx - p.cx, ly - 3 - p.cy) > 10;
    }
    return sorted;
  }

  return {
    isFin, mean, median, quantile, iqr, stdSample, stdPop, zScore, percentileRank,
    pathToMap, alignedIntervalReturns, pearson, momentumFromPath, barVolatility,
    zoneLifecycle, reconcileBreadth, dataQualityReport, marketRegime, placeLabels,
  };
});
