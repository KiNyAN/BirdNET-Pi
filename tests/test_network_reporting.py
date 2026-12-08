import glob
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch, MagicMock

import requests

from scripts.utils import reporting
from scripts.utils.helpers import network_available
from tests.helpers import Settings


def response(status, json_data=None):
    r = MagicMock()
    r.status_code = status
    if json_data is None:
        r.json.side_effect = ValueError('no json')
    else:
        r.json.return_value = json_data
    return r


PAYLOAD = {'timestamp': '2026-12-07T17:00:00+01:00', 'flac': b'fLaC-data',
           'detections': [{'commonName': 'Great Tit', 'scientificName': 'Parus major', 'confidence': 0.73}]}


class TestNetworkAvailable(unittest.TestCase):

    def write_routes(self, text):
        fd, path = tempfile.mkstemp()
        with os.fdopen(fd, 'w') as f:
            f.write(text)
        self.addCleanup(os.remove, path)
        return path

    HEADER = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n'

    def test_default_route(self):
        path = self.write_routes(self.HEADER + 'wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n')
        self.assertTrue(network_available(path))

    def test_no_default_route(self):
        path = self.write_routes(self.HEADER + 'wlan0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0\n')
        self.assertFalse(network_available(path, '/nonexistent/ipv6_route'))

    def test_ipv6_default_route(self):
        path = self.write_routes(self.HEADER)
        route6 = self.write_routes('0' * 32 + ' 00 ' + '0' * 32 + ' 00 fe800000000000000000000000000001 00000400 00000001 00000000 00000003 wlan0\n')
        self.assertTrue(network_available(path, route6))

    def test_unreadable_assumes_online(self):
        self.assertTrue(network_available('/nonexistent/route'))


class TestBirdWeather(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        settings = Settings.with_defaults()
        settings.update({'RECS_DIR': self.tmp, 'BIRDWEATHER_ID': 'station', 'BIRDWEATHER_QUEUE_MAX': '3'})
        patcher = patch('scripts.utils.helpers._load_settings', return_value=settings)
        patcher.start()
        self.addCleanup(patcher.stop)

    def queued(self):
        return sorted(glob.glob(os.path.join(self.tmp, 'BirdWeatherQueue', '*.json')))

    @patch('scripts.utils.reporting.requests.post')
    def test_post_success(self, post):
        post.side_effect = [response(201, {'success': True, 'soundscape': {'id': 42}}), response(201, {})]
        self.assertTrue(reporting.post_birdweather(PAYLOAD))
        self.assertEqual(post.call_args_list[1].kwargs['json']['soundscapeId'], 42)

    @patch('scripts.utils.reporting.requests.post')
    def test_post_connection_error_is_retryable(self, post):
        post.side_effect = requests.ConnectionError('offline')
        self.assertFalse(reporting.post_birdweather(PAYLOAD))

    @patch('scripts.utils.reporting.requests.post')
    def test_post_server_error_is_retryable(self, post):
        post.return_value = response(503)
        self.assertFalse(reporting.post_birdweather(PAYLOAD))

    @patch('scripts.utils.reporting.requests.post')
    def test_post_client_error_is_final(self, post):
        post.return_value = response(400, {'success': False, 'message': 'bad station'})
        self.assertTrue(reporting.post_birdweather(PAYLOAD))
        post.return_value = response(404)
        self.assertTrue(reporting.post_birdweather(PAYLOAD))

    @patch('scripts.utils.reporting.network_available', return_value=False)
    @patch('scripts.utils.reporting.requests.post')
    def test_offline_spools_without_posting(self, post, _):
        reporting.bird_weather_payload_send(PAYLOAD)
        post.assert_not_called()
        self.assertEqual(len(self.queued()), 1)

    @patch('scripts.utils.reporting.requests.post')
    def test_spool_and_flush(self, post):
        for minute in range(5):
            reporting.spool_birdweather(dict(PAYLOAD, timestamp=f'2026-12-07T17:0{minute}:00+01:00'))
        # capped at BIRDWEATHER_QUEUE_MAX, oldest dropped
        queued = self.queued()
        self.assertEqual(len(queued), 3)
        self.assertIn('17-02-00', queued[0])

        # first succeeds, second fails: stop and keep the rest
        post.side_effect = [response(201, {'success': True, 'soundscape': {'id': 1}}), response(201, {}),
                            requests.ConnectionError('offline')]
        self.assertEqual(reporting.flush_birdweather_spool(), 1)
        self.assertEqual(len(self.queued()), 2)
        self.assertEqual(post.call_args_list[0].kwargs['data'], b'fLaC-data')
        self.assertEqual(len(glob.glob(os.path.join(self.tmp, 'BirdWeatherQueue', '*.flac'))), 2)


if __name__ == '__main__':
    unittest.main()
