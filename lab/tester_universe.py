"""Resolve supported index and stock-list targets to Market Lab symbols."""
import csv
import io
import json
import re
import tempfile
from functools import lru_cache
from pathlib import Path

from . import bars

INDEX_NAMES = {
    "NIFTY500": "Nifty 500",
    "NIFTY": "Nifty 50",
    "SENSEX": "Sensex",
    "BANKNIFTY": "Bank Nifty",
}
NSE_LISTS = {"NIFTY500": "ind_nifty500list.csv", "NIFTY": "ind_nifty50list.csv",
             "BANKNIFTY": "ind_niftybanklist.csv"}
BSE_SENSEX = "https://www.bseindices.com/AsiaIndexAPI/api/Codewise_Indices/w?code=16"
NSE_EQUITIES = "https://archives.nseindia.com/content/equities/EQUITY_L.csv"


def name_key(name):
    return re.sub(r"[^A-Z0-9]", "", re.sub(r"\b(?:LIMITED|LTD)\b", "", name.upper()))


@lru_cache(maxsize=1)
def equity_names(day):
    csv_data = bars.M.get(NSE_EQUITIES, 6)
    rows = csv.DictReader(io.StringIO(csv_data.decode("utf-8-sig")))
    return {row["SYMBOL"]: row["NAME OF COMPANY"] for row in rows}


@lru_cache(maxsize=1)
def search_equity_names(day):
    try:
        return equity_names(day)
    except (OSError, ValueError, KeyError):
        return {}


def sensex_members():
    rows = bars.M.get_json(BSE_SENSEX, 12)["Table"]
    by_name = {}
    for symbol, name in equity_names(bars.M.now_ist().date()).items():
        by_name.setdefault(name_key(name), set()).add(symbol)
    # BSE's table truncates these two company names. Their BSE codes are stable.
    aliases = {"532921": "ADANIPORTS", "532898": "POWERGRID"}
    symbols, unresolved = [], []
    for row in rows:
        code = str(row["SCRIP_CODE"])
        matches = by_name.get(name_key(row["SCRIPNAME"]), set())
        if code in aliases:
            symbols.append(aliases[code])
        elif len(matches) == 1:
            symbols.append(next(iter(matches)))
        else:
            unresolved.append(row["SCRIPNAME"])
    if len(rows) != 30 or len(set(symbols)) != 30:
        raise ValueError("Could not match all 30 Sensex constituents to NSE symbols"
                         + (f": {', '.join(unresolved)}." if unresolved else "."))
    return symbols, str(rows[0]["TransDate"])[:10]


def fetch_members(index, today):
    if index == "SENSEX":
        return sensex_members()
    url = "https://nsearchives.nseindia.com/content/indices/" + NSE_LISTS[index]
    rows = csv.DictReader(io.StringIO(bars.M.get(url, 12).decode("utf-8-sig")))
    symbols = list(dict.fromkeys(row["Symbol"].strip() for row in rows if row["Symbol"].strip()))
    valid = {"NIFTY": len(symbols) == 50, "NIFTY500": 500 <= len(symbols) <= 510,
             "BANKNIFTY": 10 <= len(symbols) <= 20}
    if not valid[index]:
        raise ValueError(f"Unexpected constituent count for {INDEX_NAMES[index]}.")
    return symbols, today


def resolve(mode, index):
    if not isinstance(index, str) or index not in INDEX_NAMES or mode not in ("index", "members"):
        raise ValueError("Select a supported index and test mode.")
    if mode == "index":
        return [index], f"{INDEX_NAMES[index]} index price series (simulated)"
    today = bars.M.now_ist().date().isoformat()
    path = bars.M.DATA / f"tester-members-{index}.json"
    cached = None
    try:
        cached = json.loads(path.read_text())
    except (OSError, ValueError):
        pass
    stale = False
    if cached and cached.get("fetched") == today:
        symbols, as_of = cached["symbols"], cached["asOf"]
    else:
        try:
            symbols, as_of = fetch_members(index, today)
        except (ValueError, OSError, KeyError, TypeError) as error:
            if not cached:
                raise ValueError(f"Could not load {INDEX_NAMES[index]} constituents: {error}") from error
            symbols, as_of = cached["symbols"], cached["asOf"]
            stale = True
        else:
            with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
                json.dump({"symbols": symbols, "asOf": as_of, "fetched": today}, file)
            temp = Path(file.name)
            try:
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
    return sorted(symbols), (f"{INDEX_NAMES[index]} constituents as of {as_of}"
                             f"{' (cached)' if stale else ''}. The same membership is used throughout the test.")
