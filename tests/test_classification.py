import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from sx import universe as u
from sm import market


class Classification(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for item in (patch.object(u,'CLS',Path(tmp.name)/'classification.json'),
                     patch.dict(u.U,{'list':{'A':{},'B':{},'C':{}}}),patch('time.sleep')):
            item.start()
            self.addCleanup(item.stop)
        self.row = dict(fetched=time.time())
        u.CLS.write_text(json.dumps({'A':self.row}))

    def test_both_public_clients(self):
        with patch.object(market.history_http,'get',return_value=b'{}') as get:
            for client in (market,u.M):
                self.assertEqual(client.get_json('https://example.org',15),{})
                get.assert_called_with('https://example.org',client.UA,15)

    def test_resumes_and_saves_before_interruption(self):
        lines=[]
        with patch.object(u,'quote',side_effect=[self.row,KeyboardInterrupt]) as fetch:
            with self.assertRaises(KeyboardInterrupt):
                u.build_classification(lines.append)
            self.assertEqual([c.args[0] for c in fetch.call_args_list],['B','C'])
        self.assertEqual(set(json.loads(u.CLS.read_text())),{'A','B'})
        self.assertIn('2/3 checked',lines[-1])
        self.assertIn('ETA',lines[-1])

    def test_delay_and_failure_count(self):
        err=HTTPError('https://example.org',429,'limited',{'Retry-After':'110'},None)
        with patch.object(u,'quote',side_effect=[err,self.row,IndexError()]):
            u.build_classification(lambda msg:None)
        time.sleep.assert_any_call(110)
        self.assertEqual(u.U['progress'],'classification: 2/3 current')

    def test_series_from_directory_and_quote_identity(self):
        csv = b'Company Name,Symbol,Industry,Series\nExample,A,Realty,RR\n'
        with patch.object(u.M,'get',return_value=csv):
            u.U['list']=u.nifty500()
        meta={'symbol':'A','series':'RR'}
        with patch.object(u.M,'get_json',return_value={'equityResponse':[{'metaData':meta}]}) as get:
            u.build_classification(lambda msg:None)
            self.assertIn('series=RR&symbol=A',get.call_args.args[0])
            self.assertEqual(u.U['cls']['A']['series'],'RR')
            meta['symbol']='OTHER'
            with self.assertRaises(ValueError):
                u.quote('A')
