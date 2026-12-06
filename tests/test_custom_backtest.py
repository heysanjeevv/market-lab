import unittest
from datetime import date
from unittest.mock import patch

import numpy as np
import pandas as pd

from lab import custom_backtest as bt
from lab.indicators import CATALOG, calculate, chart_studies
from app import higher_timeframe_chart, search_stocks


def frame(dates, closes, opens=None, volumes=None):
    close = np.asarray(closes, dtype=float)
    return pd.DataFrame({
        "open": close if opens is None else opens, "high": close + 1,
        "low": close - 1, "close": close, "volume": 100 if volumes is None else volumes,
    }, index=pd.DatetimeIndex(dates))


def condition(name, timeframe, op, threshold, **params):
    return {
        "op": op, "left": {"name": name, "timeframe": timeframe, "params": params},
        "right": {"name": "number", "value": threshold},
    }


def group(*rules, join="all"):
    return bt.rule_group({"join": join, "rules": list(rules)})


class IndicatorTests(unittest.TestCase):
    def test_rsi_uses_sma_seed_then_wilder_smoothing(self):
        daily = frame(pd.date_range("2025-01-01", periods=6), [10, 11, 13, 12, 15, 14])
        rsi = calculate(daily, "rsi", {"period": 3})["value"]
        self.assertTrue(rsi.iloc[:3].isna().all())
        self.assertAlmostEqual(rsi.iloc[3], 75)
        self.assertAlmostEqual(rsi.iloc[4], 100 * 15 / 17)
        self.assertAlmostEqual(rsi.iloc[5], 100 * 30 / 43)

    def test_classic_and_exponential_band_calculations(self):
        daily = frame(pd.date_range("2025-01-01", periods=4), [10, 12, 14, 16])
        classic = calculate(daily, "bb", {"period": 2, "widths": [1, 2]})
        self.assertTrue(np.isnan(classic["middle"].iloc[0]))
        self.assertEqual(classic["upper 1σ"].iloc[-1], 16)
        self.assertEqual(classic["lower 2σ"].iloc[-1], 13)
        exponential = calculate(daily, "ebb", {"period": 3, "widths": [1, 2]})
        # Span 3 gives a 0.5 weight to each new observation.
        self.assertAlmostEqual(exponential["middle"].iloc[2], 12.5)
        self.assertAlmostEqual(exponential["upper 1σ"].iloc[2], 12.5 + 2.75 ** 0.5)
        self.assertAlmostEqual(exponential["lower 2σ"].iloc[2], 12.5 - 2 * 2.75 ** 0.5)

    def test_session_vwap_resets_and_price_only_data_stays_unavailable(self):
        dates = pd.to_datetime(["2025-01-01 09:15", "2025-01-01 09:20", "2025-01-02 09:15"])
        candles = frame(dates, [10, 14, 16], volumes=[100, 300, 100])
        self.assertEqual(calculate(candles, "vwap", {})["value"].tolist(), [10, 13, 16])
        candles["volume"] = 0
        self.assertTrue(calculate(candles, "vwap", {})["value"].isna().all())
        self.assertTrue(calculate(candles, "obv", {})["value"].isna().all())

    def test_chart_endpoint_all_studies_have_output(self):
        dates = pd.bdate_range("2024-01-01", periods=120)
        daily = frame(dates, 100 + np.arange(len(dates)) / 5 + np.sin(np.arange(len(dates))))
        payload = {"studies": [{"name": name} for name in CATALOG if name != "vwap"], "timeframe": "1d",
                   "candles": [{"time": int(day.timestamp()), **row.to_dict()} for day, row in daily.iterrows()]}
        series = chart_studies(payload)
        self.assertEqual(len(series), 13)
        for result in series:
            self.assertFalse(result["note"])
            self.assertEqual(len(next(iter(result["series"].values()))), len(dates))


class ChartAndSearchTests(unittest.TestCase):
    def test_higher_timeframe_sidebar_reads_aggregated_prices_and_volume(self):
        daily = frame(["2025-01-02", "2025-01-03", "2025-01-09", "2025-01-10",
                       "2025-02-03", "2025-02-04"], [100, 101, 106, 108, 99, 112],
                      volumes=[100, 200, 300, 400, 500, 600])
        for tf, high, low in [("1wk", 109, 105), ("1mo", 109, 99)]:
            with self.subTest(tf=tf), patch("app.B.load", return_value=daily), \
                    patch("app.B.extended_daily", return_value=daily):
                chart = higher_timeframe_chart("TCS", tf)
                read = chart["read"]
                self.assertEqual((read["liquidity"]["pdh"], read["liquidity"]["pdl"]), (high, low))
                self.assertEqual(read["volume"], 1100)
                self.assertNotIn("or_hi", read["liquidity"])
                self.assertEqual(read["chart"]["vwap"], [])
                self.assertIn("Previous high 04 Feb 2025", read["liquidity"]["swept"])

    def test_stock_search_matches_company_words_and_prioritizes_exact_symbols(self):
        with patch("app.TU.search_equity_names", return_value={
                "KOTAKBANK": "Kotak Mahindra Bank Limited", "KOTAKAMC": "Kotak Mahindra Asset Management",
                "TCS": "Tata Consultancy Services Limited", "TCSCO": "TCS Company"}):
            self.assertEqual(search_stocks("Kotak bank")[0]["sym"], "KOTAKBANK")
            self.assertEqual(search_stocks(" tcs ")[0]["sym"], "TCS")
            self.assertEqual(search_stocks(""), [])


class StrategyTesterTests(unittest.TestCase):
    def test_monthly_entry_and_exit_use_last_session_then_next_open(self):
        dates = ["2025-01-31", "2025-02-28", "2025-03-03", "2025-03-31",
                 "2025-04-01", "2025-04-30", "2025-05-02", "2025-05-14"]
        daily = frame(dates, [20, 10, 24, 30, 23, 10, 19, 50], [20, 10, 24, 30, 25, 10, 20, 50])
        rules = [group(condition("rsi", "monthly", "crosses above", 50, period=1)),
                 group(condition("rsi", "monthly", "crosses below", 40, period=1))]
        result = bt.simulate(daily, date(2025, 1, 1), date(2025, 5, 14), rules,
                             daily.index, set(), date(2025, 5, 14), 0.01, detail=True)
        self.assertEqual(result["trades"], 1)
        trade = result["tradeLog"][0]
        self.assertEqual((trade["entrySignal"], trade["entry"], trade["entryPrice"]),
                         ("2025-03-31", "2025-04-01", 25))
        self.assertEqual((trade["exitSignal"], trade["exit"], trade["exitPrice"]),
                         ("2025-04-30", "2025-05-02", 20))
        self.assertAlmostEqual(trade["return"], 100 * (20 / 25 * .99 ** 2 - 1))
        self.assertFalse(result["open"])

    def test_truncated_end_never_uses_following_candles(self):
        daily = frame(["2025-01-31", "2025-02-28", "2025-03-03", "2025-03-31", "2025-04-01"],
                      [20, 10, 24, 30, 23])
        rules = [group(condition("rsi", "monthly", "crosses above", 50, period=1)),
                 group(condition("close", "daily", "below", 1))]
        partial = bt.simulate(daily, date(2025, 1, 1), date(2025, 3, 20), rules,
                              daily.index, set(), date(2025, 4, 1), 0, detail=True)
        self.assertFalse(partial["open"])
        self.assertEqual(partial["to"], "2025-03-03")
        self.assertEqual(partial["return"], 0)
        result = bt.simulate(daily, date(2025, 1, 1), date(2025, 3, 31), rules, daily.index,
                             set(), date(2025, 4, 1), 0, detail=True)
        self.assertFalse(result["open"])
        self.assertEqual(result["return"], 0)

    def test_rule_group_logic_and_mixed_timeframes(self):
        daily = frame(["2025-01-31", "2025-02-03", "2025-02-28", "2025-03-03"], [10, 30, 20, 22])
        rule_a = condition("close", "monthly", "above", 15)
        rule_b = condition("close", "daily", "above", 25)
        groups = [group(rule_a, rule_b), group(rule_a, rule_b, join="any")]
        values = bt.compare(daily, groups, daily.index, set(), date(2025, 3, 3))
        self.assertEqual(values[0][0].tolist(), [False, False, False, False])
        self.assertEqual(values[1][0].tolist(), [False, True, True, True])

    def test_final_bar_cannot_fill_its_own_order(self):
        daily = frame(pd.bdate_range("2025-01-06", periods=3), [10, 10, 30])
        rules = [group(condition("close", "daily", "crosses above", 20)),
                 group(condition("close", "daily", "below", 5))]
        result = bt.simulate(daily, date(2025, 1, 6), date(2025, 1, 8), rules, daily.index,
                             set(), date(2025, 1, 8), 0, detail=True)
        self.assertFalse(result["open"])
        self.assertEqual(result["tradeLog"], [])


if __name__ == "__main__":
    unittest.main()
