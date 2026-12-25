import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest

SCRIPT = os.path.join(os.path.dirname(__file__), '..', 'scripts', 'station_health.php')


def call(function, *args):
    code = 'require $argv[1]; echo json_encode($argv[2](...json_decode($argv[3], true)));'
    env = dict(os.environ, TZ='UTC')
    out = subprocess.run(['php', '-d', 'date.timezone=UTC', '-r', code, SCRIPT, function, json.dumps(args)],
                         check=True, capture_output=True, text=True, env=env).stdout
    return json.loads(out)


@unittest.skipUnless(shutil.which('php'), 'php is not installed')
class TestStationHealth(unittest.TestCase):

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name

    def write(self, path, content, mtime=None):
        path = os.path.join(self.dir, path)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as f:
            f.write(content)
        if mtime is not None:
            os.utime(path, (mtime, mtime))

    def test_disk(self):
        disk = call('health_disk', self.dir)
        self.assertGreater(disk['total_bytes'], 0)
        self.assertTrue(0 <= disk['used_percent'] <= 100)
        self.assertIsNone(call('health_disk', self.dir + '/missing'))

    def test_temperature_prefers_cpu(self):
        self.assertIsNone(call('health_temperature', self.dir))
        self.write('class/thermal/thermal_zone0/type', 'rp1_adc\n')
        self.write('class/thermal/thermal_zone0/temp', '30000\n')
        self.write('class/thermal/thermal_zone1/type', 'cpu-thermal\n')
        self.write('class/thermal/thermal_zone1/temp', '51250\n')
        self.assertEqual(call('health_temperature', self.dir), 51.3)

    def add_interface(self, name, state):
        os.makedirs(os.path.join(self.dir, 'class/net', name, 'phy80211'))
        self.write(f'class/net/{name}/operstate', state + '\n')

    def test_wifi(self):
        self.assertIsNone(call('health_wifi', self.dir, self.dir))
        self.add_interface('wlan0', 'down')
        self.assertFalse(call('health_wifi', self.dir, self.dir)['connected'])
        # two adapters up: the one with the default route is the one in use
        self.write('class/net/wlan0/operstate', 'up\n')
        self.add_interface('wlan1', 'up')
        self.write('net/route', 'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\n'
                                'wlan1\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\n')
        self.write('net/wireless', 'Inter-| sta-|   Quality        |\n face | tus | link level noise |\n'
                                   ' wlan0: 0000   30.  -80.  -256        0\n'
                                   ' wlan1: 0000   48.  -62.  -256        0\n')
        self.assertEqual(call('health_wifi', self.dir, self.dir),
                         {'connected': True, 'signal_dbm': -62, 'signal_percent': None})

    def test_last_recording(self):
        now = int(time.time())
        self.assertIsNone(call('health_last_recording', self.dir + '/missing', 15))
        self.assertIsNone(call('health_last_recording', self.dir, 15))
        # only a header: the sound card delivers nothing
        self.write('2026-01-01-birdnet-12:00:30.wav', 'x' * 44, now)
        self.assertIsNone(call('health_last_recording', self.dir, 15))
        # everything analysed and deleted; the analysis itself may have run later
        self.write('analyzing_now.txt', '/x/StreamData/2026-01-01-birdnet-RTSP_1-12:00:00.wav', now)
        self.assertEqual(call('health_last_recording', self.dir, 15), 1767268815)
        self.write('2026-01-01-birdnet-12:00:45.wav', 'x' * 100, now)
        self.assertEqual(call('health_last_recording', self.dir, 15), now)


if __name__ == '__main__':
    unittest.main()
