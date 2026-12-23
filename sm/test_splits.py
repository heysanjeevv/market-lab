"""Split and bonus days: python -m sm.test_splits"""
import numpy as np
import pandas as pd

from . import market as M


def bars(closes, start="2026-12-21 09:15"):
    i = pd.date_range(start, periods=len(closes), freq="D", tz=M.IST)
    c = np.array(closes, float)
    return pd.DataFrame({"open": c, "high": c, "low": c, "close": c, "volume": 100.0}, index=i)


row = {"symbol": "X", "previousClose": 54735, "lastPrice": 2905, "change": 170}
assert M.true_prev(row) == 2735 and M.true_prev({**row, "symbol": "Y", "lastPrice": 54905}) == 54735
assert abs(M.adjust("X", 57540) * 57540 - 2875.2) < 1 and M.adjust("X", 2830) == 1 and M.adjust("Y", 54735) == 1
good = bars([100, 102, 101])
assert np.allclose(M.unsplit(bars([400, 408, 101]), good).close, good.close)             # adjusted in part
assert np.allclose(M.unsplit(bars([400, 408, 101]), good).volume, [400, 400, 100])
assert np.allclose(M.unsplit(bars([2000, 408, 101]), good).close, good.close)            # two scales
assert np.allclose(M.unsplit(bars([2000, 2040]), good).close, [100, 102])                # saved before the split
assert np.allclose(M.unsplit(good, bars([150, 153, 101])).close, good.close)             # the daily bars are the wrong ones
crash = bars([100, 102, 60])
assert np.allclose(M.unsplit(crash, crash).close, crash.close)                           # a real fall stays
tick = good.copy()
tick.iloc[1, 0] = 80
assert np.allclose(M.unsplit(tick, good).close, good.close)                              # one bad opening print
print("ok")
