"""Plain-language descriptions of the swing strategies and exits, shown next to the Lab and the chart.
They describe what the code does (lab/swing.py); they are not advice."""

# kind: "trend" buys strength (a move already started), "mean reversion" buys weakness (a bounce is expected).
STRAT_INFO = {
    "20-day breakout": ("trend", "Buys when the price closes above its highest high of the last 20 days, in an uptrend.",
                        "Stop 2 ATR below the close (ATR = the average daily range)."),
    "55-day breakout (Turtle)": ("trend", "Buys a close above the highest high of the last 55 days, in an uptrend. The classic Turtle-trader rule.",
                                 "Stop 2.5 ATR below the close."),
    "52-week high + volume": ("trend", "Buys a close above the 52-week high on heavy volume (at least 1.5× the 50-day average).",
                              "Stop 2.5 ATR below the close."),
    "Pullback to 20 EMA": ("trend", "In an uptrend, the price dips to touch the 20-day average and closes back above it on a green candle.",
                           "Stop just below the last two lows, minus half an ATR."),
    "Pullback to 50 SMA": ("trend", "In a longer uptrend (50-day above 200-day average), the price touches the 50-day average and closes back above it.",
                           "Stop just below the day's low, minus half an ATR."),
    "RSI(2) dip": ("mean reversion", "Buys a very short-term oversold dip (2-day RSI under 10) while the price is above its 200-day average.",
                   "Stop 2.5 ATR below the close. Usually a quick bounce, so the exit matters most."),
    "3 down days in uptrend": ("mean reversion", "Buys after three lower closes in a row, while the stock is still in an uptrend.",
                               "Stop 2.5 ATR below the close."),
    "Close under lower Bollinger": ("mean reversion", "Buys a close below the lower Bollinger band (2 standard deviations under the 20-day average), above the 200-day average.",
                                    "Stop 2.5 ATR below the close."),
    "Volatility squeeze break": ("trend", "After the Bollinger bands have been very narrow, buys a close above the upper band while above the 200-day average.",
                                 "Stop half an ATR below the 20-day average."),
    "NR7 breakout": ("trend", "Yesterday had the narrowest range of the last 7 days. Buys a close above yesterday's high in an uptrend.",
                     "Stop below yesterday's low, minus 0.3 ATR."),
    "Inside-day breakout": ("trend", "Yesterday's range sat inside the day before. Buys a close above the day before's high in an uptrend.",
                            "Stop below yesterday's low, minus 0.3 ATR."),
    "Bull flag": ("trend", "A sharp rise of over 12% in about 10 days (the pole), then five quiet days in a tight range (the flag). Buys a close above the flag, above the 50-day average.",
                  "Stop below the flag's low, minus 0.3 ATR."),
    "EMA20/SMA50 cross": ("trend", "The 20-day average crosses above the 50-day average, while the price is above the 200-day average.",
                          "Stop 2.5 ATR below the close."),
    "Golden cross": ("trend", "The 50-day average crosses above the 200-day average. A slow, long-term signal, so few trades.",
                     "Stop 3 ATR below the close."),
    "MACD cross > 0": ("trend", "The MACD line crosses above its signal line while above zero, in an uptrend.",
                       "Stop 2.5 ATR below the close."),
    "Supertrend flip": ("trend", "The Supertrend indicator (a trailing line based on the average range) flips from bearish to bullish, above the 200-day average.",
                        "Stop at the Supertrend line itself."),
    "ADX trend dip-buy": ("trend", "A strong trend (ADX above 25, buyers in control) where the price dips under the 10-day average and closes back above it.",
                          "Stop below the 10-day low, minus 0.3 ATR."),
    "Bullish engulfing @EMA": ("trend", "A bullish engulfing candle (a green body that swallows yesterday's red one) near the 20-day average, in an uptrend.",
                               "Stop below the candle's low, minus 0.3 ATR."),
    "Hammer @MA": ("trend", "A hammer candle (long lower wick, small body) at the 50-day average or the 20-day average, in an uptrend.",
                   "Stop below the hammer's low, minus 0.3 ATR."),
    "Pocket pivot": ("trend", "A green day with more volume than any down day of the last 10, above the 10-day average, near the 50-day average, in an uptrend.",
                     "Stop 2 ATR below the close."),
    "Earnings-style gap & go": ("trend", "A gap up of over 3% on heavy volume (at least 2.5× the average) that holds: a green close above the 50-day average. Not tied to actual results.",
                                "Stop below the day's low, minus 0.3 ATR."),
    "VCP tightening break": ("trend", "Mark Minervini's volatility contraction pattern: the 10-day range has tightened (under 3.6 ATR), the price sits within 8% of its 52-week high, and then it closes above the last 10 days' high on volume at least 1.3× the average.",
                             "Stop below the 10-day low, minus 0.3 ATR. This is the Lab's candidate system."),
    "RS leader dip-buy": ("trend", "A stock that has beaten Nifty by over 15% in the last three months dips under its 10-day average and closes back above it.",
                          "Stop below the 10-day low, minus 0.3 ATR."),
}

EXIT_INFO = {
    "trail3": ("3-ATR trailing stop", "The stop starts at the entry stop. Once the trade is up 1R (its initial risk), the stop moves to the entry price, then trails 3 ATR below the highest close since entry. Runs up to 120 days."),
    "ema20": ("Close under 20 EMA", "Sells at the first close below the 20-day average after entry. Runs up to 120 days."),
    "rr2_20": ("2R or 20 days", "Takes profit at 2× the initial risk, or closes after 20 days, whichever comes first."),
    "rr3_40": ("3R or 40 days", "Takes profit at 3× the initial risk, or closes after 40 days, whichever comes first. The Lab's candidate exit."),
    "time5": ("5 days", "Closes after 5 trading days, whatever the price."),
    "time10": ("10 days", "Closes after 10 trading days, whatever the price."),
    "mr5": ("Close above 5-day average", "Sells at the first close above the 5-day average, for up to 10 days. A quick bounce exit, built for mean-reversion entries."),
}

STOP_NOTE = "Every exit also has the stop-loss: if the price trades through the stop, the trade closes there."


def info():
    """Everything the pages need to explain a strategy or an exit, in one response."""
    return {
        "strategies": {k: {"kind": v[0], "idea": v[1], "stop": v[2]} for k, v in STRAT_INFO.items()},
        "exits": {k: {"name": v[0], "what": v[1]} for k, v in EXIT_INFO.items()},
        "stop_note": STOP_NOTE,
    }
