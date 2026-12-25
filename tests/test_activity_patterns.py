import json
import os
import shutil
import subprocess
import unittest

SCRIPT = os.path.join(os.path.dirname(__file__), '..', 'scripts', 'activity_patterns.php')
# Placeholder position, not a real station
LAT, LON = 56.0, 10.0


def call(function, *args):
    code = 'require $argv[1]; echo json_encode($argv[2](...json_decode($argv[3], true)));'
    out = subprocess.run(['php', '-d', 'date.timezone=Europe/Copenhagen', '-r', code, SCRIPT, function, json.dumps(args)],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def hour_row(date, first, count=1):
    return {'Date': date, 'Hour': int(first[:2]), 'Count': count, 'First': first + ':00'}


@unittest.skipUnless(shutil.which('php'), 'php is not installed')
class TestActivityPatterns(unittest.TestCase):

    def test_sun(self):
        # Almanac times for 56N 10E, in local time with and without daylight saving
        winter = call('pattern_sun', '2026-12-21', LAT, LON)
        self.assertAlmostEqual(winter['rise'], 8 * 60 + 48, delta=5)
        self.assertAlmostEqual(winter['set'], 15 * 60 + 45, delta=5)
        summer = call('pattern_sun', '2026-06-21', LAT, LON)
        self.assertAlmostEqual(summer['rise'], 4 * 60 + 32, delta=5)
        self.assertAlmostEqual(summer['set'], 22 * 60 + 11, delta=5)
        self.assertIsNone(call('pattern_sun', '2026-12-21', None, None))
        self.assertIsNone(call('pattern_sun', '2026-06-21', 80, LON))

    def test_rhythm(self):
        rows = []
        for day, first in (('2026-12-18', '08:10'), ('2026-12-19', '08:20'), ('2026-12-20', '08:30')):
            # the call at midnight must not count as the first of the day
            rows += [hour_row(day, '00:05'), hour_row(day, first), hour_row(day, '12:00', 5)]
        res = call('build_rhythm', rows, LAT, LON)
        self.assertEqual((res['total'], res['days']), (21, 3))
        self.assertEqual(res['hours'][12], {'count': 15, 'days': 3})
        self.assertEqual(res['hours'][8], {'count': 3, 'days': 3})
        rise = call('pattern_sun', '2026-12-19', LAT, LON)['rise']
        self.assertAlmostEqual(res['first_after_sunrise'], 8 * 60 + 20 - rise, delta=1)
        self.assertLessEqual(res['sun']['sunrise'][0], res['sun']['sunrise'][1])

    def test_rhythm_without_morning_song(self):
        night = [hour_row(f'2026-12-{d}', '22:00') for d in (18, 19, 20, 21)]
        self.assertIsNone(call('build_rhythm', night, LAT, LON)['first_after_sunrise'])
        two_days = [hour_row('2026-12-18', '10:00'), hour_row('2026-12-19', '10:00')]
        self.assertIsNone(call('build_rhythm', two_days, LAT, LON)['first_after_sunrise'])
        empty = call('build_rhythm', [], LAT, LON)
        self.assertEqual((empty['total'], empty['sun']), (0, None))

    def test_calendar_uses_iso_weeks(self):
        self.assertEqual(call('calendar_range', 2026), ['2025-12-29', '2027-01-03', 53])
        self.assertEqual(call('calendar_range', 2027), ['2027-01-04', '2028-01-02', 52])
        self.assertEqual(call('calendar_years', ['2025-12-28', '2025-12-29', '2027-01-03']), [2025, 2026])

    def test_calendar(self):
        dates = ['2025-12-29', '2026-12-24', '2026-12-25', '2027-01-03']

        def row(date, count):
            return {'Sci_Name': 'Parus major', 'Com_Name': 'Musvit', 'Date': date, 'Count': count}
        res = call('build_calendar', 2026, dates, [row('2025-12-29', 2), row('2026-12-24', 3), row('2026-12-25', 4)])
        self.assertEqual(len(res['weeks']), 53)
        self.assertEqual(res['weeks'][0], {'week': 1, 'start': '2025-12-29', 'recorded_days': 1})
        self.assertEqual([w['recorded_days'] for w in res['weeks'][50:]], [0, 2, 1])
        tit = res['species'][0]
        self.assertEqual((tit['first'], tit['last'], tit['days'], tit['count']), ('2025-12-29', '2026-12-25', 3, 9))
        self.assertEqual((tit['week_days'][51], tit['week_counts'][51], tit['week_days'][52]), (2, 7, 0))


if __name__ == '__main__':
    unittest.main()
