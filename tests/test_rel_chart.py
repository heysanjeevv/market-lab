import unittest
import warnings

import pandas as pd

from app import rel_chart


class RelativeChartTests(unittest.TestCase):
    def chart(self, a, b, items=None):
        # Treat warnings as failures so an implicit-sort regression is caught.
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            return rel_chart(a, b, items or [])

    def test_mismatched_dates_are_sorted_before_forward_filling(self):
        dates = pd.date_range("2026-01-01", periods=8)
        a = pd.Series([100., 110., 120., 130.], index=dates[::2])
        b = pd.Series([200., 220., 240., 260.], index=dates[1::2])
        original_a, original_b = a.copy(), b.copy()

        chart = self.chart(a, b)

        self.assertEqual(chart, {
            "dates": [d.date().isoformat() for d in dates[1:]],
            "a": [100., 110., 110., 120., 120., 130., 130.],
            "b": [100., 100., 110., 110., 120., 120., 130.],
            "pins": {},
        })
        pd.testing.assert_series_equal(a, original_a)
        pd.testing.assert_series_equal(b, original_b)

    def test_aligned_dates_keep_rebased_values(self):
        dates = pd.date_range("2026-01-01", periods=5)
        a = pd.Series([50., 55., 60., 45., 50.], index=dates)
        b = pd.Series([200., 220., 240., 260., 280.], index=dates)

        chart = self.chart(a, b)

        self.assertEqual(chart["dates"], [d.date().isoformat() for d in dates])
        self.assertEqual(chart["a"], [100., 110., 120., 90., 100.])
        self.assertEqual(chart["b"], [100., 110., 120., 130., 140.])

    def test_latest_55_dates_are_selected_before_rebasing_and_pinning(self):
        dates = pd.date_range("2026-01-01", periods=70)
        a = pd.Series(range(100, 170), index=dates, dtype=float).drop(dates[20])
        b = pd.Series(range(200, 270), index=dates, dtype=float)
        item = {"time": dates[21].isoformat() + "+05:30", "tag": "News",
                "title": "Example", "source": "Example", "link": "https://example.com"}

        chart = self.chart(a, b, [item])

        self.assertEqual(chart["dates"], [d.date().isoformat() for d in dates[15:]])
        expected_a = [round((119 if i == 20 else 100 + i) / 115 * 100, 2)
                      for i in range(15, 70)]
        expected_b = [round((200 + i) / 215 * 100, 2) for i in range(15, 70)]
        self.assertEqual(chart["a"], expected_a)
        self.assertEqual(chart["b"], expected_b)
        self.assertEqual(chart["pins"], {dates[21].date().isoformat(): [
            {"tag": "N", "title": "Example", "source": "Example", "link": "https://example.com"}
        ]})

    def test_missing_series_returns_none(self):
        series = pd.Series([100.], index=pd.date_range("2026-01-01", periods=1))
        for a, b in [(None, series), (series, None), (None, None)]:
            with self.subTest(a=a is None, b=b is None):
                self.assertIsNone(self.chart(a, b))

    def test_empty_series_returns_none(self):
        empty = pd.Series(index=pd.DatetimeIndex([]), dtype=float)
        series = pd.Series(range(6), index=pd.date_range("2026-01-01", periods=6))
        for a, b in [(empty, series), (series, empty), (empty, empty)]:
            with self.subTest(a_empty=a.empty, b_empty=b.empty):
                self.assertIsNone(self.chart(a, b))

    def test_fewer_than_five_usable_dates_returns_none(self):
        dates = pd.date_range("2026-01-01", periods=6)
        a = pd.Series([100.] * 6, index=dates)
        b = pd.Series([200.] * 4, index=dates[2:])

        self.assertIsNone(self.chart(a, b))


if __name__ == "__main__":
    unittest.main()
