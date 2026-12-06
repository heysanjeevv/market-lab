"""Historical intraday bars for the strategy lab: Yahoo 5-minute (last 60 days) and 1-hour (last 2 years)
for every Nifty 500 / F&O stock and the main indices, cached on disk. Plain polite requests, one symbol
at a time; on HTTP 429 we wait, we do not work around it."""
import csv
import io
import sys
import tempfile
import threading
import time
import urllib.parse
from datetime import timedelta
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from sm import market as M          # noqa: E402

ROOT = M.DATA / "bars"
INDICES = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK", "SENSEX": "^BSESN", "FINNIFTY": "NIFTY_FIN_SERVICE.NS",
           "MIDCPNIFTY": "NIFTY_MID_SELECT.NS", "NIFTYIT": "^CNXIT", "NIFTYAUTO": "^CNXAUTO", "NIFTYPHARMA": "^CNXPHARMA",
           "NIFTYMETAL": "^CNXMETAL", "NIFTYFMCG": "^CNXFMCG", "NIFTYREALTY": "^CNXREALTY", "NIFTYENERGY": "^CNXENERGY",
           "NIFTYPSUBANK": "^CNXPSUBANK", "NIFTYINFRA": "^CNXINFRA", "NIFTYMIDCAP": "NIFTY_MIDCAP_100.NS", "INDIAVIX": "^INDIAVIX"}
RANGE = {"5m": "60d", "60m": "730d", "1d": "5y"}
HISTORY_LOCK = threading.Lock()


def yahoo(sym):
    return "^CRSLDX" if sym == "NIFTY500" else INDICES.get(sym, sym + ".NS")


def universe():
    """Nifty 500 plus every F&O stock (NSE's own lists)."""
    b = M.get("https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv").decode()
    syms = {r["Symbol"] for r in csv.DictReader(io.StringIO(b))}
    try:
        q = urllib.parse.quote("SECURITIES IN F&O")
        rows = M.get_json(f"https://www.nseindia.com/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol={q}")["data"]["data"]
        syms |= {r["symbol"] for r in rows if r.get("series") == "EQ"}
    except Exception:
        pass
    return sorted(syms)


def download(sym, tf):
    return download_query(yahoo(sym), tf, {"range": RANGE[tf]})


def download_query(symbol, tf, params):
    query = urllib.parse.urlencode({"interval": tf, **params})
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}?{query}"
    data = M.get_json(url, 30)["chart"]
    if not data.get("result"):
        raise ValueError("Yahoo returned no price history for this range.")
    d = data["result"][0]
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
    df.to_pickle(p)


def load(sym, tf):
    p = path(sym, tf)
    return pd.read_pickle(p) if p.exists() else None


def extended_daily(sym, current):
    p = ROOT / "tester-daily" / f"{sym}.pkl"
    if not p.exists():
        return current
    extra = pd.read_pickle(p)
    if current is not None:
        extra = pd.concat([extra, current])
    return extra[~extra.index.duplicated(keep="last")].sort_index()


def load_or_extend_daily(sym, current, start, end):
    if start > end:
        return current
    params = {
        "period1": int(pd.Timestamp(start, tz=M.IST).timestamp()),
        "period2": int(pd.Timestamp(end + timedelta(days=1), tz=M.IST).timestamp()),
    }
    with HISTORY_LOCK:
        try:
            history = download_query(yahoo(sym), "1d", params)
        finally:
            time.sleep(0.4)
        if history.empty:
            return current
        old = extended_daily(sym, current)
        if old is not None:
            history = pd.concat([old, history])
        history = history[~history.index.duplicated(keep="last")].sort_index()
        directory = ROOT / "tester-daily"
        directory.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as file:
            path = Path(file.name)
        try:
            history.to_pickle(path)
            path.replace(directory / f"{sym}.pkl")
        finally:
            path.unlink(missing_ok=True)
        return history


def fetch_all(syms, tfs=("5m", "60m", "1d"), fresh_hours=6, log=print):
    done = 0
    for i, s in enumerate(syms):
        for tf in tfs:
            p = path(s, tf)
            if p.exists() and time.time() - p.stat().st_mtime < fresh_hours * 3600:
                continue
            for attempt in range(4):
                try:
                    save(s, tf, download(s, tf))
                    done += 1
                    break
                except Exception as e:
                    if "429" in str(e):
                        log(f"429 from Yahoo, waiting 90s ({s} {tf})")
                        time.sleep(90)
                        continue
                    log(f"skip {s} {tf}: {str(e)[:80]}")
                    break
            time.sleep(0.4)
        if i % 25 == 0:
            log(f"{i}/{len(syms)} symbols, {done} files")
    log(f"done: {done} files")


if __name__ == "__main__":
    syms = list(INDICES) + universe()
    print(len(syms), "symbols", flush=True)
    fetch_all(syms, log=lambda m: print(m, flush=True))
