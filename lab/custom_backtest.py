"""Daily execution of user-defined rules built from completed D/W/M candles."""
import json
import math
import re
from datetime import date, timedelta

import numpy as np
import pandas as pd

from . import bars
from .indicators import CATALOG, calculate, number, settings

TIMEFRAMES = ("daily", "weekly", "monthly")
PERIODS = {"weekly": "W-SUN", "monthly": "M"}
OPERATORS = ("crosses above", "crosses below", "above", "below", "at least", "at most")
AGG = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&_-]{0,29}")


def operand(raw):
    if not isinstance(raw, dict):
        raise ValueError("Each rule needs two operands.")
    name = raw.get("name")
    if name == "number":
        return {"name": "number", "value": number(raw.get("value"), -1e15, 1e15, "Threshold")}
    timeframe = raw.get("timeframe")
    if timeframe not in TIMEFRAMES:
        raise ValueError("Choose daily, weekly, or monthly for the rule.")
    if isinstance(name, str) and name in AGG:
        return {"name": name, "timeframe": timeframe}
    if name == "vwap":
        raise ValueError("Session VWAP is only available on intraday charts.")
    params = settings(name, raw.get("params", {}))
    output = raw.get("output", CATALOG[name]["outputs"][0])
    if output not in CATALOG[name]["outputs"]:
        raise ValueError("Unknown indicator output.")
    return {"name": name, "timeframe": timeframe, "params": params, "output": output}


def rule_group(raw):
    if not isinstance(raw, dict) or raw.get("join") not in ("all", "any"):
        raise ValueError("Choose whether all or any conditions must match.")
    rules = raw.get("rules")
    if not isinstance(rules, list) or not 1 <= len(rules) <= 12:
        raise ValueError("Add between 1 and 12 conditions per rule group.")
    result = []
    for rule in rules:
        if not isinstance(rule, dict) or rule.get("op") not in OPERATORS:
            raise ValueError("Choose a valid comparison.")
        left, right = operand(rule.get("left")), operand(rule.get("right"))
        if left["name"] == right["name"] == "number":
            raise ValueError("At least one side of a condition must use market data.")
        result.append((left, rule["op"], right))
    return raw["join"], result


def parse_date(raw):
    if not isinstance(raw, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise ValueError("Enter valid start and end dates.")
    try:
        return date.fromisoformat(raw)
    except ValueError as error:
        raise ValueError("Enter valid start and end dates.") from error


def normal_days(frame):
    frame = frame[list(AGG)].copy()
    dates = frame.index
    if dates.tz is not None:
        dates = dates.tz_convert("Asia/Kolkata").tz_localize(None)
    frame.index = dates.normalize()
    frame = frame[~frame.index.duplicated(keep="last")].sort_index()
    prices = frame[["open", "high", "low", "close"]]
    frame = frame.loc[(np.isfinite(prices) & (prices > 0)).all(axis=1)].copy()
    frame["volume"] = frame["volume"].where(np.isfinite(frame["volume"]) & frame["volume"].ge(0), 0)
    return frame


def completed_bars(daily, timeframe, calendar, holidays, last_closed):
    if timeframe == "daily":
        return daily
    freq = PERIODS[timeframe]
    periods = daily.index.to_period(freq)
    aggregated = daily.groupby(periods).agg(AGG)
    market_periods = calendar.to_period(freq)
    observed = pd.Series(calendar, index=market_periods).groupby(level=0).max()
    last_bar = pd.Series(daily.index, index=periods).groupby(level=0).max()
    closes = []
    for period in aggregated.index:
        end = period.end_time.normalize()
        scheduled = end
        while scheduled.weekday() >= 5 or scheduled.date().isoformat() in holidays:
            scheduled -= pd.Timedelta(days=1)
        # A later exchange session establishes the previous period's final
        # session, including historic holidays and special trading sessions.
        if len(calendar) and market_periods[-1] > period and period in observed:
            scheduled = observed[period]
        elif period in observed:
            scheduled = max(scheduled, observed[period])
        closes.append(max(scheduled, last_bar[period]))
    aggregated.index = pd.DatetimeIndex(closes)
    # No weekly or monthly signal from a still-open period.
    return aggregated.loc[aggregated.index <= pd.Timestamp(last_closed)]


def cached_holidays():
    try:
        return set(json.loads(bars.M.HOLI.read_text())["days"])
    except (OSError, ValueError, KeyError, TypeError):
        return set()


def compare(daily, groups, calendar, holidays, last_closed):
    frames = {"daily": daily}
    values = {}

    def evaluate(spec):
        name = spec["name"]
        if name == "number":
            return pd.Series(spec["value"], index=daily.index)
        timeframe = spec["timeframe"]
        key = (timeframe, name, tuple(spec.get("params", {}).items()))
        if key not in values:
            if timeframe not in frames:
                frames[timeframe] = completed_bars(daily, timeframe, calendar, holidays, last_closed)
            frame = frames[timeframe]
            values[key] = {name: frame[name]} if name in AGG else calculate(frame, name, spec["params"])
        series = values[key][spec.get("output", name)]
        return series.reindex(daily.index, method="ffill")

    output = []
    for join, rules in groups:
        signals, ready = [], []
        for left, op, right in rules:
            a, b = evaluate(left), evaluate(right)
            valid = a.notna() & b.notna()
            if op.startswith("crosses"):
                valid &= a.shift().notna() & b.shift().notna()
            matches = {
                "above": lambda: a > b, "below": lambda: a < b,
                "at least": lambda: a >= b, "at most": lambda: a <= b,
                "crosses above": lambda: (a > b) & (a.shift() <= b.shift()),
                "crosses below": lambda: (a < b) & (a.shift() >= b.shift()),
            }[op]()
            signals.append(matches & valid)
            ready.append(valid)
        reducer = np.logical_and if join == "all" else np.logical_or
        output.append((reducer.reduce(signals), reducer.reduce(ready)))
    return output


def simulate(daily, start, end, groups, calendar, holidays, last_closed, costs, detail=False):
    daily = normal_days(daily)
    daily = daily.loc[daily.index <= pd.Timestamp(last_closed)]
    if daily.empty:
        raise ValueError("No complete daily candles.")
    end = min(end, last_closed)
    last = daily.index.searchsorted(pd.Timestamp(end), side="right")
    first = daily.index.searchsorted(pd.Timestamp(start))
    if first >= last:
        raise ValueError("No candles in the requested date range.")
    # Keep data before the requested start to warm up indicators.
    # Data after end can establish calendar boundaries, never indicator values.
    daily = daily.iloc[:last]
    (entries, entry_ready), (exits, exit_ready) = compare(daily, groups, calendar, holidays, last_closed)
    ready = np.flatnonzero((entry_ready & exit_ready)[first:last])
    if not len(ready):
        raise ValueError("Not enough history or volume for these indicator settings.")
    first += int(ready[0])
    dates = daily.index.strftime("%Y-%m-%d")
    opens, closes = daily["open"].to_numpy(), daily["close"].to_numpy()
    amount = peak = 1.0
    drawdown = 0.0
    position = pending = None
    trades, equity = [], []
    wins = closed = 0
    for i in range(first, last):
        if pending == "buy":
            position = (i, amount, amount * (1 - costs) / opens[i])
        elif pending == "sell":
            j, before, shares = position
            amount = shares * opens[i] * (1 - costs)
            result = 100 * (amount / before - 1)
            closed += 1
            wins += result > 0
            if detail:
                trades.append({"entrySignal": dates[j - 1], "entry": dates[j], "entryPrice": float(opens[j]),
                               "exitSignal": dates[i - 1], "exit": dates[i], "exitPrice": float(opens[i]),
                               "return": result})
            position = None
        pending = None
        marked = position[2] * closes[i] if position else amount
        peak = max(peak, marked)
        drawdown = max(drawdown, 1 - marked / peak)
        benchmark = closes[i] / closes[first]
        if detail:
            equity.append({"date": dates[i], "strategy": 100 * marked, "buyHold": 100 * benchmark})
        if position is None and entries[i]:
            pending = "buy"
        elif position is not None and exits[i]:
            pending = "sell"
    result = {"from": dates[first], "to": dates[last - 1], "historyFrom": dates[0],
              "return": 100 * (marked - 1), "drawdown": 100 * drawdown,
              "buyHold": 100 * (benchmark - 1), "trades": closed,
              "winRate": 100 * wins / closed if closed else None, "open": position is not None}
    if detail:
        result.update(equity=equity, tradeLog=trades)
        if position:
            j, before, shares = position
            result["openTrade"] = {"entrySignal": dates[j - 1], "entry": dates[j], "entryPrice": float(opens[j]),
                                   "exit": None, "return": 100 * (marked / before - 1)}
    return result


def symbol_list(raw):
    if not isinstance(raw, list) or len(raw) > 600:
        raise ValueError("Enter up to 600 stock symbols.")
    if any(not isinstance(sym, str) or not SYMBOL.fullmatch(sym) for sym in raw):
        raise ValueError("Use NSE symbols such as RELIANCE, TCS, or M&M.")
    return list(dict.fromkeys(raw))


def run(body, resolve):
    now = bars.M.now_ist()
    last_closed = now.date() if (now.hour, now.minute) >= (15, 30) else now.date() - timedelta(days=1)
    start, end = parse_date(body.get("start")), parse_date(body.get("end"))
    if start >= end or end > now.date() or start.year < 1990:
        raise ValueError("Choose an ordered range from 1990 through today.")
    cost = number(body.get("cost", 0), 0, 10, "Cost per side (%)") / 100
    groups = [rule_group(body.get(key)) for key in ("entry", "exit")]
    mode, universe = body.get("mode"), body.get("universe")
    symbols_arg = body.get("symbols", [])
    if mode == "custom":
        symbols = symbol_list(symbols_arg)
        source = "Custom NSE stock list"
    else:
        symbols, source = resolve(mode, universe)
    if not symbols:
        raise ValueError("Add at least one symbol.")
    detail = body.get("detail")
    if detail is not None:
        if detail not in symbols:
            raise ValueError("Choose a result from this run.")
        symbols = [detail]

    extend = body.get("download", False) is True
    if extend and len(symbols) > 30:
        raise ValueError("Download extra history in batches of at most 30 symbols. Large universes use your cache.")
    # Extend the historical request for higher-timeframe warmup. Yahoo's actual
    # available start date can be later, which is reported per symbol.
    warmup = 0
    for _, rules in groups:
        for left, _, right in rules:
            for spec in (left, right):
                if "timeframe" not in spec:
                    continue
                days_per_bar = {"daily": 2, "weekly": 7, "monthly": 31}[spec["timeframe"]]
                params = spec.get("params", {})
                periods = max(params.get("period", 1), params.get("slow", 1))
                if spec["name"] == "adx":
                    periods *= 2
                periods += params.get("signal", 0) + params.get("smooth", 0) + 2
                warmup = max(warmup, days_per_bar * periods)
    fetch_from = max(date(1990, 1, 1), start - timedelta(days=warmup))

    market = bars.load("NIFTY", "1d")
    calendar = normal_days(market).index if market is not None else pd.DatetimeIndex([])
    calendar = calendar[calendar <= pd.Timestamp(last_closed)]
    holidays = cached_holidays()
    results, skipped = [], []
    for symbol in symbols:
        try:
            frame = bars.extended_daily(symbol, bars.load(symbol, "1d"))
            fetch_needed = frame is None or frame.empty
            if extend and not fetch_needed:
                indexed = normal_days(frame).index
                fetch_needed = (not len(indexed) or indexed[0].date() > fetch_from or
                                indexed[-1].date() < min(end, last_closed) - timedelta(days=4))
            download_issue = None
            if fetch_needed and (extend or mode == "index" and (frame is None or frame.empty)):
                try:
                    frame = bars.load_or_extend_daily(symbol, frame, fetch_from, min(end, last_closed))
                except (ValueError, OSError, KeyError) as error:
                    download_issue = str(error)
                    if frame is None or frame.empty:
                        raise
            if frame is None or frame.empty:
                raise ValueError("No cached daily history.")
            item = simulate(frame, start, end, groups, calendar, holidays, last_closed, cost,
                            detail is not None or len(symbols) == 1)
            results.append({"symbol": symbol, "downloadIssue": download_issue, **item})
        except (ValueError, OSError, KeyError) as error:
            skipped.append({"symbol": symbol, "reason": str(error)})
    results.sort(key=lambda row: -row["return"])
    if any(not math.isfinite(row["return"]) for row in results):
        raise ValueError("A result exceeded the supported numeric range.")
    return {"results": results, "skipped": skipped, "source": source, "requested": len(symbols)}
