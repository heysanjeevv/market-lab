"""Live state of the sector map.

- every NSE index (allIndices) every 15 s: today, week, month, year, PE, breadth
- every Nifty 500 stock (NSE market-watch, one call) every 15 s: price, change, volume, value
- the sector indices Yahoo carries, and the stocks of whatever sector or stock is open on the
  page, from Yahoo's batch feed every 5 s (2-3 s behind NSE)
- each sector index's members (NSE market-watch) once an hour
Every 5 minutes the sectors' moves are recorded, so the day can be replayed and each bubble
can show where it was 30 minutes ago."""
import json
import threading
import time
import urllib.parse
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from . import market as M
from . import universe as U

SPARK = "https://query2.finance.yahoo.com/v7/finance/spark?symbols={}&range=1d&interval=1m"
DAYS = M.DATA / "days"
DAYS.mkdir(exist_ok=True)
S = {"indices": {}, "stocks": {}, "members": {}, "spark": {}, "focus": [], "focus_until": 0, "day": {"snaps": []},
     "time": None, "errors": 0, "slow_until": 0, "nse_ok": True}
LOCK = threading.Lock()


def all_indices():
    d = M.get_json("https://www.nseindia.com/api/allIndices")
    out = {}
    for r in d["data"]:
        f = lambda k: U._f(r.get(k))
        last, wk = f("last"), f("oneWeekAgoVal")
        out[r["index"]] = {"name": r["index"], "last": last, "pct": f("percentChange"), "chg": f("variation"), "prev": f("previousClose"),
                           "w1": round((last / wk - 1) * 100, 2) if last and wk else None, "m1": f("perChange30d"), "y1": f("perChange365d"),
                           "pe": f("pe"), "adv": f("advances"), "dec": f("declines"), "high52": f("yearHigh"), "low52": f("yearLow"),
                           "open": f("open")}
    return out


def watch(index):
    q = urllib.parse.quote(index)
    d = M.get_json(f"https://www.nseindia.com/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol={q}")["data"]["data"]
    return {r["symbol"]: {"sym": r["symbol"], "ltp": r.get("lastPrice"), "pct": r.get("pChange"), "prev": r.get("previousClose"),
                          "open": r.get("open"), "high": r.get("dayHigh"), "low": r.get("dayLow"), "volume": r.get("totalTradedVolume") or 0,
                          "value_cr": round((r.get("totalTradedValue") or 0) / 1e7, 2), "ffmc": r.get("ffmc") or 0,
                          "high52": r.get("yearHigh"), "low52": r.get("yearLow"), "name": (r.get("companyName") or r["symbol"]).title()}
            for r in d if r.get("series") == "EQ"}


def spark(symbols):
    out = {}
    for i in range(0, len(symbols), 20):
        try:
            d = json.loads(M.get(SPARK.format(",".join(urllib.parse.quote(s) for s in symbols[i:i + 20]))))
        except Exception as e:
            S["errors"] += 1
            if "429" in str(e):
                S["slow_until"] = time.time() + 120
                break
            continue
        for res in d["spark"]["result"]:
            r = (res.get("response") or [None])[0]
            if not r or not r.get("timestamp"):
                continue
            m = r["meta"]
            cl = pd.Series(r["indicators"]["quote"][0]["close"], index=pd.to_datetime(r["timestamp"], unit="s", utc=True)).dropna()
            out[res["symbol"]] = {"ltp": m.get("regularMarketPrice"), "prev": m.get("chartPreviousClose"), "time": m.get("regularMarketTime"),
                                  "closes": cl}
        time.sleep(0.08)
    return out


def stocks_yahoo():
    """Every Nifty 500 stock from Yahoo's batch feed, in market-watch's shape: used while NSE's market-watch refuses.
    No volume, value traded or free-float size from here; price, change and the day's range are there."""
    got = spark([s + ".NS" for s in U.U["list"]])
    with LOCK:
        S["spark"].update(got)
    out = {}
    for s, v in U.U["list"].items():
        g = got.get(s + ".NS")
        if not g or not g["ltp"]:
            continue
        cl, prev = g["closes"], g["prev"]
        out[s] = {"sym": s, "ltp": g["ltp"], "pct": round((g["ltp"] / prev - 1) * 100, 2) if prev else None, "prev": prev,
                  "open": float(cl.iloc[0]) if len(cl) else None, "high": float(cl.max()) if len(cl) else None,
                  "low": float(cl.min()) if len(cl) else None, "volume": 0, "value_cr": 0, "ffmc": 0,
                  "high52": None, "low52": None, "name": v["name"]}
    return out


def focus(syms):
    """The page asks for these stocks to be refreshed every few seconds (the open sector or stock)."""
    S["focus"] = [s for s in syms if s in U.U["list"]][:120]
    S["focus_until"] = time.time() + 60


def price(sym):
    """Best live price for a stock: Yahoo (seconds old) if it is being watched, else NSE (a minute)."""
    st = S["stocks"].get(sym) or {}
    try:
        from lab import prices as AN
        k = AN.HUB.get(sym) if AN.STATUS.get("state") == "live" else None
        if k and k.get("ltp"):
            prev = k.get("prev") or st.get("prev")
            return {**st, "ltp": k["ltp"], "pct": round((k["ltp"] / prev - 1) * 100, 2) if prev else st.get("pct"), "live": True}
    except Exception:
        pass
    y = S["spark"].get(sym + ".NS")
    if y and y["ltp"] and time.time() - (y.get("time") or 0) < 120:
        prev = st.get("prev") or y["prev"]
        return {**st, "ltp": y["ltp"], "pct": round((y["ltp"] / prev - 1) * 100, 2) if prev else st.get("pct"), "live": True}
    return st


def index_value(name):
    """An index's level and move, Yahoo-fresh when Yahoo carries it."""
    ix = dict(S["indices"].get(name) or {})
    try:
        from lab import prices as AN
        key = {"NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY", "NIFTY FINANCIAL SERVICES": "FINNIFTY", "NIFTY MIDCAP SELECT": "MIDCPNIFTY"}.get(name)
        k = AN.HUB.get(key) if key and AN.STATUS.get("state") == "live" else None
        if k and k.get("ltp") and k.get("prev"):
            ix.update(last=round(k["ltp"], 2), pct=round((k["ltp"] / k["prev"] - 1) * 100, 2), live=True)
            return ix
    except Exception:
        pass
    y = U.YAHOO.get(name)
    g = S["spark"].get(y) if y else None
    if g and g["ltp"] and g["prev"]:
        ix.update(last=round(g["ltp"], 2), pct=round((g["ltp"] / g["prev"] - 1) * 100, 2), live=True)
    elif ix.get("pct") is None:
        # neither NSE nor Yahoo has the index today: its stocks' middle move, as the sector history charts already use
        sec = next((x for x in U.SECTORS if x["index"] == name), None)
        if sec:
            p = [price(s).get("pct") for s in U.members(sec, list((S["members"].get(name) or {}).keys()))]
            p = [v for v in p if v is not None]
            if p:
                ix.update(pct=round(float(np.median(p)), 2), proxy=True)
    return ix


def record():
    """Every 5 minutes: each sector's move, for the replay and the 30-minute tails."""
    m = M.minute_now()
    if not (0 <= m <= 375):
        return
    d = S["day"]
    if d["snaps"] and d["snaps"][-1]["m"] > m - 5:
        return
    snap = {"m": m, "nifty": index_value("NIFTY 50").get("pct"), "sec": {}}
    for sec in U.SECTORS:
        v = index_value(sec["index"]).get("pct")
        if v is not None:
            snap["sec"][sec["name"]] = v
    d["snaps"].append(snap)
    (DAYS / f"{M.now_ist().date()}.json").write_text(json.dumps(d))


def run(log=print):
    last = {"idx": 0, "watch": 0, "members": 0, "fast": 0, "day": None}
    nse = {"ok": True, "next": 0}

    def from_nse(fn, what):
        """NSE's API, or None while it refuses (HTTP 403); after a refusal it is asked again every 15 minutes."""
        if not nse["ok"] and time.time() < nse["next"]:
            return None
        try:
            out = fn()
            nse["ok"] = S["nse_ok"] = True
            return out
        except Exception as e:
            if nse["ok"]:
                log(f"live: NSE {what}: {e}; using Yahoo and NSE's archive lists")
            nse.update(ok=False, next=time.time() + 900)
            S["nse_ok"] = False
            return None

    while True:
        try:
            today = M.now_ist().date()
            if last["day"] != today:
                p = DAYS / f"{today}.json"
                S["day"] = json.loads(p.read_text()) if p.exists() else {"snaps": []}
                last["day"] = today
            live = M.is_open()
            if time.time() - last["idx"] >= (15 if live else 300):
                S["indices"] = from_nse(all_indices, "indices") or S["indices"]
                last["idx"] = time.time()
            # all 500 stocks: NSE every 15 s; from Yahoo (25 batch calls) once a minute
            if time.time() - last["watch"] >= ((15 if live else 300) if nse["ok"] else (60 if live else 600)):
                st = from_nse(lambda: watch("NIFTY 500"), "market-watch")
                if st is None and time.time() > S["slow_until"]:
                    try:
                        st = stocks_yahoo()
                    except Exception as e:
                        log(f"live: Yahoo stocks: {e}")
                S["stocks"] = st or S["stocks"]
                last["watch"] = time.time()
            if time.time() - last["members"] >= 3600:
                mem = {}
                for sec in U.SECTORS:
                    m = from_nse(lambda: watch(sec["index"]), "index members")
                    if m is None:
                        try:
                            m = {s: {"sym": s, "name": n} for s, n in U.archive_members(sec["index"]).items()}
                        except Exception:
                            m = None
                    if m:
                        mem[sec["index"]] = m
                    time.sleep(0.3)
                S["members"] = mem or S["members"]
                last["members"] = time.time()
            if time.time() > S["slow_until"] and (live or time.time() - last["fast"] > 300):
                ys = list(dict.fromkeys(U.YAHOO.values()))
                if time.time() < S["focus_until"]:
                    ys += [s + ".NS" for s in S["focus"]]
                got = spark(ys)
                with LOCK:
                    S["spark"].update(got)
                last["fast"] = time.time()
            record()
            S["time"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        except Exception as e:
            log(f"live: {e}")
        time.sleep(5 if M.is_open() else 30)
