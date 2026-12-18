import os
import shutil
import stat
import subprocess
import tempfile
import unittest

SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'scripts', 'network_watchdog.sh')

# Fake commands: each logs its arguments to $CALLS so tests can see what the watchdog did.
FAKES = {
    'ip': 'echo "ip $*" >> "$CALLS"; [ -n "$FAKE_GATEWAY" ] && echo "default via $FAKE_GATEWAY dev wlan0"; true',
    'ping': 'echo "ping $*" >> "$CALLS"; for t in $FAKE_REACHABLE; do [ "${@: -1}" = "$t" ] && exit 0; done; exit 1',
    'nmcli': 'echo "nmcli $*" >> "$CALLS"; [ "$1" = "-t" ] && printf "wlan0:wifi\\neth0:ethernet\\nwlan1:wifi\\n"; true',
    'systemctl': 'echo "systemctl $*" >> "$CALLS"',
    'sync': 'echo "sync" >> "$CALLS"',
    'sleep': 'true',
}


class TestNetworkWatchdog(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.bin = os.path.join(self.tmp, 'bin')
        os.mkdir(self.bin)
        for name, body in FAKES.items():
            path = os.path.join(self.bin, name)
            with open(path, 'w') as f:
                f.write('#!/usr/bin/env bash\n' + body + '\n')
            os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
        self.calls = os.path.join(self.tmp, 'calls')
        self.uptime = os.path.join(self.tmp, 'uptime')
        self.state = os.path.join(self.tmp, 'state')
        self.env = dict(os.environ,
                        PATH=self.bin + ':' + os.environ['PATH'],
                        CALLS=self.calls,
                        CONFIG_FILE=os.path.join(self.tmp, 'none'),
                        RUN_DIR=os.path.join(self.tmp, 'run'),
                        STATE_DIR=self.state,
                        UPTIME_FILE=self.uptime,
                        FAKE_GATEWAY='192.168.1.1',
                        FAKE_REACHABLE='')

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def run_at(self, minutes, **env):
        with open(self.uptime, 'w') as f:
            f.write('%d.42 100.00\n' % (minutes * 60))
        open(self.calls, 'w').close()
        out = subprocess.run(['bash', SCRIPT], env=dict(self.env, **env), capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        with open(self.calls) as f:
            return out.stdout, f.read()

    def reboot_count(self):
        with open(os.path.join(self.state, 'reboot_count')) as f:
            return int(f.read())

    def test_gateway_reachable_is_up(self):
        out, calls = self.run_at(60, FAKE_REACHABLE='192.168.1.1')
        self.assertNotIn('systemctl', calls)
        self.assertNotIn('down', out)
        self.assertEqual(self.reboot_count(), 0)

    def test_internet_reachable_without_gateway_ping_is_up(self):
        out, calls = self.run_at(60, FAKE_REACHABLE='8.8.8.8')
        self.assertNotIn('down', out)

    def test_no_default_route_is_down(self):
        out, _ = self.run_at(60, FAKE_GATEWAY='', FAKE_REACHABLE='1.1.1.1')
        self.assertIn('network is down', out)

    def test_escalation_reconnect_restart_reboot(self):
        _, calls = self.run_at(60)
        self.assertNotIn('nmcli device', calls)
        _, calls = self.run_at(63)
        self.assertNotIn('nmcli device', calls)
        _, calls = self.run_at(65)
        self.assertIn('nmcli device disconnect wlan0', calls)
        self.assertIn('nmcli device connect wlan1', calls)
        self.assertNotIn('eth0', calls.replace('-f DEVICE,TYPE', ''))
        _, calls = self.run_at(67)
        self.assertNotIn('nmcli device', calls)  # reconnect only once per outage
        self.assertNotIn('systemctl', calls)
        _, calls = self.run_at(70)
        self.assertIn('systemctl restart NetworkManager', calls)
        _, calls = self.run_at(75)
        self.assertNotIn('systemctl', calls)
        out, calls = self.run_at(80)
        self.assertIn('systemctl reboot', calls)
        self.assertIn('REBOOTING', out)
        self.assertEqual(self.reboot_count(), 1)
        with open(os.path.join(self.state, 'reboots.log')) as f:
            self.assertIn('reboot #1', f.read())

    def test_reboot_backoff_and_reset(self):
        # Simulate a fresh boot after a watchdog reboot: /run is empty, counter is 1.
        os.makedirs(self.state)
        with open(os.path.join(self.state, 'reboot_count'), 'w') as f:
            f.write('1\n')
        self.run_at(5)
        self.run_at(10)
        self.run_at(15)
        out, calls = self.run_at(30)
        self.assertNotIn('systemctl reboot', calls)
        self.assertIn('uptime 30 min < 60 min', out)
        _, calls = self.run_at(60)
        self.assertIn('systemctl reboot', calls)
        self.assertEqual(self.reboot_count(), 2)
        # Network returns: counter resets.
        out, _ = self.run_at(61, FAKE_REACHABLE='192.168.1.1')
        self.assertIn('network is back', out)
        self.assertEqual(self.reboot_count(), 0)

    def test_backoff_is_capped(self):
        os.makedirs(self.state)
        with open(os.path.join(self.state, 'reboot_count'), 'w') as f:
            f.write('20\n')
        self.run_at(1400)
        self.run_at(1405)
        self.run_at(1410)
        out, calls = self.run_at(1430)
        self.assertIn('< 1440 min', out)
        _, calls = self.run_at(1440)
        self.assertIn('systemctl reboot', calls)

    def test_reboot_disabled(self):
        self.run_at(60)
        self.run_at(65)
        self.run_at(70)
        out, calls = self.run_at(90, ENABLE_REBOOT='0')
        self.assertNotIn('systemctl reboot', calls)
        self.assertIn('reboot disabled', out)

    def test_dry_run_runs_nothing(self):
        self.run_at(60)
        out, calls = self.run_at(65, DRY_RUN='1')
        self.assertNotIn('nmcli device', calls)
        self.assertIn('DRY_RUN: would run: nmcli device disconnect wlan0', out)


if __name__ == '__main__':
    unittest.main()
