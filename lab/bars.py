"""Historical intraday bars for the strategy lab: Yahoo 5-minute (last 60 days) and 1-hour (last 2 years)
for every Nifty 500 / F&O stock and the main indices, cached on disk. Plain polite requests, one symbol
at a time; on HTTP 429 we wait, we do not work around it."""
import csv
import io
import json
import os
import tempfile
import urllib.error
import sys
import time
import urllib.parse
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from lab import history_http as http
from sm import market as M          # noqa: E402

ROOT = M.DATA / "bars"
INDICES = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK", "SENSEX": "^BSESN", "FINNIFTY": "NIFTY_FIN_SERVICE.NS",
           "MIDCPNIFTY": "NIFTY_MID_SELECT.NS", "NIFTYIT": "^CNXIT", "NIFTYAUTO": "^CNXAUTO", "NIFTYPHARMA": "^CNXPHARMA",
           "NIFTYMETAL": "^CNXMETAL", "NIFTYFMCG": "^CNXFMCG", "NIFTYREALTY": "^CNXREALTY", "NIFTYENERGY": "^CNXENERGY",
           "NIFTYPSUBANK": "^CNXPSUBANK", "NIFTYINFRA": "^CNXINFRA", "NIFTYMIDCAP": "NIFTY_MIDCAP_100.NS", "INDIAVIX": "^INDIAVIX"}
RANGE = {"5m": "60d", "60m": "730d", "1d": "5y"}


def yahoo(sym):
    return INDICES.get(sym, sym + ".NS")


def universe():
    """Nifty 500 plus every F&O stock (NSE's own lists)."""
    b = http.get("https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv", M.UA).decode()
    syms = {r["Symbol"] for r in csv.DictReader(io.StringIO(b))}
    try:
        q = urllib.parse.quote("SECURITIES IN F&O")
        rows = json.loads(http.get(f"https://www.nseindia.com/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol={q}", M.UA))["data"]["data"]
        syms |= {r["symbol"] for r in rows if r.get("series") == "EQ"}
    except Exception:
        pass
    return sorted(syms)


def download(sym, tf):
    y = urllib.parse.quote(yahoo(sym))
    d = json.loads(http.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{y}?interval={tf}&range={RANGE[tf]}", M.UA))["chart"]["result"][0]
    o = d["indicators"]["quote"][0]
    df = pd.DataFrame({k: o[k] for k in ("open", "high", "low", "close", "volume")},
                      index=pd.to_datetime(d["timestamp"], unit="s", utc=True).tz_convert(M.IST)).dropna(subset=["open", "high", "low", "close"])
    df["volume"] = df["volume"].fillna(0)
    if tf != "1d":       # regular session only
        t = df.index.hour * 60 + df.index.minute
        df = df[(t >= 555) & (t < 930)]
    return df[~df.index.duplicated(keep="last")]


def path(sym, tf):
    return ROOT / tf / f"{sym}.pkl"


def save(sym, tf, df):
    """Merge with what is already on disk so the history keeps growing day after day."""
    p = path(sym, tf)
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists():
        old = pd.read_pickle(p)
        df = pd.concat([old, df])
        df = df[~df.index.duplicated(keep="last")].sort_index()
    # A failed write or Ctrl+C must leave the previous complete file usable.
    with tempfile.NamedTemporaryFile(dir=p.parent, suffix=".part", delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        df.to_pickle(temp)
        os.replace(temp, p)
    finally:
        temp.unlink(missing_ok=True)


def load(sym, tf):
    p = path(sym, tf)
    return pd.read_pickle(p) if p.exists() else None


def fetch_one(symbol, tf, log):
    for attempt in range(4):
        try:
            frame = download(symbol, tf)
            if frame.empty:
                raise ValueError("no prices returned")
        except Exception as exc:
            status = getattr(exc, "code", None)
            retryable = (status in (408, 429, 500, 502, 503, 504) or
                         (status is None and isinstance(exc, (urllib.error.URLError, TimeoutError, ConnectionError))))
            if not retryable or (attempt == 3 and status != 429):
                log(f"skip {symbol} {tf}: {str(exc)[:100]}")
                return False
            delay = http.retry_delay(exc, attempt)
            log(f"{symbol} {tf} · {status or 'connection error'} · waiting {delay}s before the next request")
            time.sleep(delay)
            if attempt == 3:
                raise RuntimeError("Yahoo still rate limited. Pause setup and resume later.") from exc
        else:
            save(symbol, tf, frame)
            return True


def fetch_all(syms, tfs=("5m", "60m", "1d"), fresh_hours=6, log=print):
    cutoff = time.time() - fresh_hours * 3600
    jobs = []
    for symbol in syms:
        pending = []
        for tf in tfs:
            p = path(symbol, tf)
            if not p.exists() or not p.stat().st_size or p.stat().st_mtime <= cutoff:
                pending.append(tf)
        jobs.append((symbol, pending))
    remaining = sum(len(pending) for _, pending in jobs)
    cached = len(jobs) * len(tfs) - remaining
    log(f"Resuming · {cached} cached files · {remaining} files to fetch")
    start = time.monotonic()
    done = failed = 0
    for i, (symbol, pending) in enumerate(jobs, 1):
        for tf in pending:
            if fetch_one(symbol, tf, log):
                done += 1
            else:
                failed += 1
            remaining -= 1
            time.sleep(0.4)
        eta = "estimating"
        if not remaining:
            eta = "0s"
        elif done + failed:
            seconds = round((time.monotonic() - start) * remaining / (done + failed))
            eta = f"{seconds // 3600}h {seconds // 60 % 60:02}m {seconds % 60:02}s"
        log(f"{i}/{len(jobs)} symbols · {symbol} · {done} downloaded · {cached} cached · "
            f"{failed} failed · download ETA {eta}")
    log(f"done: {done} downloaded, {cached} cached, {failed} failed")


if __name__ == "__main__":
    syms = list(INDICES) + universe()
    print(len(syms), "symbols", flush=True)
    fetch_all(syms, log=lambda m: print(m, flush=True))
