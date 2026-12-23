"""NSE clock in IST (hours, holidays) and plain HTTP helpers shared by the app."""
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

IST = ZoneInfo("Asia/Kolkata")
UA = {"User-Agent": "Mozilla/5.0"}
DATA = Path(__file__).resolve().parent.parent / "data"
DATA.mkdir(exist_ok=True)
HOLI = DATA / "holidays.json"


def get(url, timeout=20):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def get_json(url, timeout=20):
    return json.loads(get(url, timeout))


# ---------- split and bonus days ----------
ADJ = {}          # symbol -> (day, NSE's previous close, the same close on today's scale) for shares split or given as bonus today


def true_prev(r):
    """Previous close of an NSE market-watch row. On a split or bonus day NSE leaves previousClose on the old
    scale but its own change is right, so the close follows from the last price and the change."""
    prev, ltp, chg = r.get("previousClose"), r.get("lastPrice"), r.get("change")
    if not (prev and ltp and chg is not None and ltp > chg) or abs(prev / (ltp - chg) - 1) < 0.02:
        return prev
    p = round(ltp - chg, 2)
    ADJ[r["symbol"]] = (now_ist().date(), prev, p)
    return p


def adjust(sym, price):
    """What to multiply `price` (a level from before today) by: 1, unless it is still on the scale before today's split."""
    day, raw, true = ADJ.get(sym, (None, 1, 1))
    old = day == now_ist().date() and price and abs(np.log(price / raw)) < abs(np.log(price / true))
    return true / raw if old else 1


def unsplit(df, daily):
    """Intraday bars on one scale. Yahoo adjusts them late or only in part, and saved bars keep the scale of the day
    they were saved. An overnight jump the daily bars do not have is a split: everything before it is rescaled.
    (A jump only the daily bars have is Yahoo's error there, so it is left alone.)
    ponytail: jumps under 15% are ignored, so a 1:10 bonus slips through; lower it if Yahoo's closes get cleaner."""
    if df is None or daily is None or not len(df) or not len(daily):
        return df
    days = pd.Index(df.index.tz_convert(IST).date)
    g, y = df.groupby(days), daily.groupby(daily.index.tz_convert(IST).date).last()
    x = pd.DataFrame({"o": g["open"].first(), "c": g["close"].last(), "yo": y["open"], "yc": y["close"]}).dropna()
    if not len(x):
        return df
    big = np.log(1.15)
    jump, yjump = np.log(x["o"] / x["c"].shift()), np.log(x["yo"] / x["yc"].shift())
    shift = np.log(x["c"] / x["yc"]).diff().abs()        # the closes must move too: one bad opening print is not a split
    k = (jump - yjump).where(((jump - yjump).abs() > big) & (shift > big) & (jump.abs() > yjump.abs()), 0)
    f = k[::-1].cumsum()[::-1].shift(-1).fillna(0)
    level = np.log(x["yc"].iloc[-1] / x["c"].iloc[-1])
    if abs(level) > big and x.index[-1] == days[-1]:      # every saved bar is older than the split
        f += level
    if not f.any():
        return df
    m = np.exp(f.reindex(days.unique()).bfill().fillna(0)).reindex(days).values
    df = df.astype(float)
    df[["open", "high", "low", "close"]] = df[["open", "high", "low", "close"]].mul(m, axis=0)
    df["volume"] = df["volume"] / m
    return df


def holidays():
    """NSE trading holidays from NSE's public list, refreshed once a week."""
    try:
        d = json.loads(HOLI.read_text())
        if time.time() - d["fetched"] < 7 * 86400:
            return set(d["days"])
    except Exception:
        d = None
    try:
        rows = get_json("https://www.nseindia.com/api/holiday-master?type=trading", 15).get("CM", [])
        days = sorted({datetime.strptime(r["tradingDate"], "%d-%b-%Y").date().isoformat() for r in rows})
        HOLI.write_text(json.dumps({"days": days, "fetched": time.time()}))
        return set(days)
    except Exception:
        return set(d["days"]) if d else set()


def now_ist():
    return datetime.now(IST)


def is_trading_day(d, hol=None):
    return d.weekday() < 5 and d.isoformat() not in (hol if hol is not None else holidays())


def market_status(t=None):
    t = t or now_ist()
    m = t.hour * 60 + t.minute
    if not is_trading_day(t.date()):
        return "closed"
    if m < 555:
        return "pre-open" if m >= 540 else "closed"
    return "open" if m < 930 else "closed"


def is_open():
    return market_status() == "open"


def session_minutes(idx):
    """Minutes since 09:15 IST for a UTC index, and each bar's IST date."""
    lt = idx.tz_convert(IST)
    return (lt.hour - 9) * 60 + lt.minute - 15, pd.Index(lt.date)


def minute_now():
    t = now_ist()
    return t.hour * 60 + t.minute - 555
