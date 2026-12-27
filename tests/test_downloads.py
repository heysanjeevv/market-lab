import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

import pandas as pd

from lab import bars, history_http as http


class Downloads(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = patch.object(bars, 'ROOT', Path(folder.name))
        root.start()
        self.addCleanup(root.stop)
        self.frame = pd.DataFrame({'close':[100.]})

    def test_ipv4_preferred_and_ipv6_fallback(self):
        a = (socket.AF_INET, 1, 6, '', ('127.0.0.1',443))
        b = (socket.AF_INET6, 1, 6, '', ('::1',443,0,0))
        four, six = Mock(), Mock()
        four.connect.side_effect = TimeoutError()
        with patch.object(socket,'getaddrinfo',return_value=[b,a]), patch.object(socket,'socket',side_effect=[four,six]):
            self.assertIs(http.connect(('example',443),30,None),six)
        four.connect.assert_called_once_with(a[-1])
        four.close.assert_called_once()
        six.connect.assert_called_once_with(b[-1])
        six.settimeout.assert_called_with(30)

    @patch('time.sleep')
    def test_resume_partial_symbol_progress_eta(self, sleep):
        bars.save('A','1d',self.frame)
        log = []
        with patch.object(bars,'download',return_value=self.frame) as fetch:
            bars.fetch_all(['A','B'],('1d','5m'),log=log.append)
        self.assertEqual(fetch.call_count,3)
        self.assertEqual(fetch.call_args_list[0].args,('A','5m'))
        self.assertIn('1/2 symbols',log[1])
        self.assertIn('ETA',log[1])
        self.assertIn('2/2 symbols',log[2])
        self.assertIn('1 cached',log[-1])

    @patch('time.sleep')
    def test_rate_limits(self, sleep):
        limited = HTTPError('https://example.org',429,'limited',{'Retry-After':'120'},None)
        with patch.object(bars,'download',side_effect=[limited,limited,self.frame]):
            self.assertTrue(bars.fetch_one('A','1d',Mock()))
        self.assertEqual([c.args[0] for c in sleep.call_args_list],[120,180])
        limited.headers['Retry-After']='Thu, 01 Jan 1970 00:03:40 GMT'
        with patch('time.time',return_value=20):
            self.assertEqual(http.retry_delay(limited,0),200)

    @patch('time.sleep')
    def test_timeout_then_success_and_no_retry_for_missing(self, sleep):
        missing = HTTPError('https://example.org',404,'missing',{},None)
        with patch.object(bars,'download',side_effect=[TimeoutError(),self.frame,missing]):
            self.assertTrue(bars.fetch_one('A','1d',Mock()))
            self.assertFalse(bars.fetch_one('B','1d',Mock()))
        sleep.assert_called_once_with(2)

    def test_interrupted_write_keeps_cache(self):
        bars.save('A','1d',self.frame)
        p=bars.path('A','1d')
        old=p.read_bytes()
        with patch.object(pd.DataFrame,'to_pickle',side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            bars.save('A','1d',self.frame)
        self.assertEqual(old,p.read_bytes())
        self.assertEqual(list(p.parent.glob('*.part')),[])
