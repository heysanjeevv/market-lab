"""Shared chart and strategy indicators. References are listed in the README."""
import math

import numpy as np
import pandas as pd


def field(key, label, default):
    return {"key": key, "label": label, "default": default}


def study(label, pane, outputs=("value",), params=(), widths=False):
    return {"label": label, "pane": pane, "outputs": outputs, "params": params, "widths": widths}


def period(default):
    return field("period", "Period", default)


BB_PARAMS = (period(20), field("width", "Standard deviations", 2))
CATALOG = {
    "sma": study("Simple moving average", "price", params=(period(20),)),
    "ema": study("Exponential moving average", "price", params=(period(20),)),
    "wma": study("Weighted moving average", "price", params=(period(20),)),
    "rsi": study("RSI", "separate", params=(period(14),)),
    "macd": study("MACD", "separate", ("macd", "signal", "histogram"),
                  (field("fast", "Fast period", 12), field("slow", "Slow period", 26),
                   field("signal", "Signal period", 9))),
    "stoch": study("Stochastic", "separate", ("%K", "%D"),
                   (period(14), field("smooth", "%K smoothing", 3), field("signal", "%D period", 3))),
    "atr": study("ATR", "separate", params=(period(14),)),
    "adx": study("ADX", "separate", ("adx", "+DI", "-DI"), (period(14),)),
    "vwap": study("Session VWAP", "price"),
    "obv": study("On-balance volume", "separate"),
    "bb": study("Classic Bollinger Bands", "price", ("middle", "upper", "lower"), BB_PARAMS, True),
    "ebb": study("Exponential Bollinger Bands", "price", ("middle", "upper", "lower"), BB_PARAMS, True),
    "bbp": study("Bollinger %B", "separate", params=BB_PARAMS),
    "bbw": study("Bollinger BandWidth (%)", "separate", params=BB_PARAMS),
}
COLUMNS = ["open", "high", "low", "close", "volume"]


def number(value, lower, upper, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{label} must be a number.")
    if not lower <= value <= upper or not math.isfinite(value):
        raise ValueError(f"{label} must be between {lower} and {upper}.")
    return value


def settings(name, params):
    if not isinstance(name, str) or name not in CATALOG or not isinstance(params, dict):
        raise ValueError("Unknown indicator or invalid settings.")
    result = {}
    for item in CATALOG[name]["params"]:
        key = item["key"]
        value = params.get(key, item["default"])
        result[key] = number(value, 0.1 if key == "width" else 1,
                             10 if key == "width" else 500, item["label"])
        if key != "width":
            if value != int(value):
                raise ValueError(f"{item['label']} must be a whole number.")
            result[key] = int(value)
    if name == "macd" and result["fast"] >= result["slow"]:
        raise ValueError("MACD fast period must be shorter than its slow period.")
    return result


def wilder(series, period):
    """Seed Wilder smoothing with the first complete simple average."""
    return seed_average(series, period, 1 / period)


def seed_average(series, period, alpha):
    rolling = series.rolling(period).mean()
    start = rolling.first_valid_index()
    if start is None:
        return series * np.nan
    values = series.copy()
    values.loc[:start] = np.nan
    values.loc[start] = rolling.loc[start]
    return values.ewm(alpha=alpha, adjust=False).mean()


def ema(series, period):
    return seed_average(series, period, 2 / (period + 1))


def bands(close, period, exponential):
    if exponential:
        weights = {"span": period, "adjust": False, "min_periods": period}
        average = close.ewm(**weights)
        return average.mean(), average.std(bias=True)
    window = close.rolling(period)
    return window.mean(), window.std(ddof=0)


def calculate(frame, name, params):
    """Return named series, with missing values until their inputs are available."""
    p = settings(name, params)
    close, high, low, volume = (frame[key] for key in ("close", "high", "low", "volume"))
    n = p.get("period")
    if name == "sma":
        return {"value": close.rolling(n).mean()}
    if name == "ema":
        return {"value": ema(close, n)}
    if name == "wma":
        weights = np.arange(1, n + 1, dtype=float)
        weights /= weights.sum()
        return {"value": close.rolling(n).apply(lambda window: window @ weights, raw=True)}
    if name == "rsi":
        change = close.diff()
        gain = wilder(change.clip(lower=0), n)
        loss = wilder(-change.clip(upper=0), n)
        return {"value": (100 * gain / (gain + loss)).mask(gain.eq(0) & loss.eq(0), 50)}
    if name == "macd":
        line = ema(close, p["fast"]) - ema(close, p["slow"])
        signal = ema(line, p["signal"])
        return {"macd": line, "signal": signal, "histogram": line - signal}
    if name == "stoch":
        lowest, highest = low.rolling(n).min(), high.rolling(n).max()
        k = (100 * (close - lowest) / (highest - lowest).replace(0, np.nan)).rolling(p["smooth"]).mean()
        return {"%K": k, "%D": k.rolling(p["signal"]).mean()}
    if name in {"atr", "adx"}:
        tr = pd.concat([high - low, (high - close.shift()).abs(), (low - close.shift()).abs()], axis=1).max(axis=1)
        if name == "atr":
            return {"value": wilder(tr, n)}
        # Directional movement needs a previous bar, as does its matching true range.
        tr.iloc[0:1] = np.nan
        atr = wilder(tr, n)
        up, down = high.diff(), -low.diff()
        positive = up.where((up > down) & (up > 0), 0).where(up.notna())
        negative = down.where((down > up) & (down > 0), 0).where(down.notna())
        plus = (100 * wilder(positive, n) / atr).mask(atr.eq(0), 0)
        minus = (100 * wilder(negative, n) / atr).mask(atr.eq(0), 0)
        total = plus + minus
        dx = (100 * (plus - minus).abs() / total).mask(total.eq(0), 0)
        return {"adx": wilder(dx, n), "+DI": plus, "-DI": minus}
    if name == "obv":
        balance = (np.sign(close.diff()).fillna(0) * volume).cumsum()
        return {"value": balance.where(volume.cumsum() > 0)}
    if name == "vwap":
        typical = (high + low + close) / 3
        sessions = frame.index.normalize()
        total = volume.groupby(sessions).cumsum().replace(0, np.nan)
        return {"value": (typical * volume).groupby(sessions).cumsum() / total}

    middle, deviation = bands(close, n, name == "ebb")
    widths = params.get("widths", [p["width"]]) if CATALOG[name]["widths"] else [p["width"]]
    if not isinstance(widths, list) or not 1 <= len(widths) <= 4:
        raise ValueError("Choose one to four Bollinger widths.")
    widths = list(dict.fromkeys(number(w, 0.1, 10, "Bollinger width") for w in widths))
    upper, lower = middle + widths[0] * deviation, middle - widths[0] * deviation
    if name == "bbp":
        return {"value": (close - lower) / (upper - lower).replace(0, np.nan)}
    if name == "bbw":
        return {"value": 100 * (upper - lower) / middle.replace(0, np.nan)}
    if len(widths) == 1:
        return {"middle": middle, "upper": upper, "lower": lower}
    result = {"middle": middle}
    for width in widths:
        result[f"upper {width:g}σ"] = middle + width * deviation
        result[f"lower {width:g}σ"] = middle - width * deviation
    return result


def chart_studies(body):
    candles, studies, timeframe = (body.get(key) for key in ("candles", "studies", "timeframe"))
    if not isinstance(candles, list) or not 1 <= len(candles) <= 12000:
        raise ValueError("Expected between 1 and 12,000 chart candles.")
    if not isinstance(studies, list) or not 1 <= len(studies) <= 20:
        raise ValueError("Choose between 1 and 20 indicators.")
    if timeframe not in ("1m", "5m", "15m", "60m", "1d", "1wk", "1mo"):
        raise ValueError("Invalid chart timeframe.")
    if any(not isinstance(candle, dict) for candle in candles):
        raise ValueError("Invalid chart candles.")
    times = [number(candle.get("time"), 0, 4102444800, "Candle timestamp") for candle in candles]
    if any(a >= b for a, b in zip(times, times[1:])):
        raise ValueError("Chart timestamps must be in ascending order without duplicates.")
    data = [[number(candle.get(key, 0 if key == "volume" else None), 0, 1e16, key)
             for key in COLUMNS] for candle in candles]
    frame = pd.DataFrame(data, columns=COLUMNS, index=pd.to_datetime(times, unit="s", utc=True).tz_convert("Asia/Kolkata"))
    result = []
    for spec in studies:
        if not isinstance(spec, dict):
            raise ValueError("Invalid chart indicator.")
        name, params = spec.get("name"), spec.get("params", {})
        settings(name, params)
        if name == "vwap" and timeframe in ("1d", "1wk", "1mo"):
            result.append({"series": {}, "note": "Session VWAP needs intraday candles."})
            continue
        series = {key: [float(v) if math.isfinite(v) else None for v in values]
                  for key, values in calculate(frame, name, params).items()}
        note = "" if any(any(value is not None for value in values) for values in series.values()) else "Not enough history or volume for these settings."
        result.append({"series": series, "note": note})
    return result
