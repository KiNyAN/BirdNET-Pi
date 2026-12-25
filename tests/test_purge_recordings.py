import os
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import purge_recordings

REPO = Path(__file__).resolve().parent.parent
WREN = ('Troglodytes troglodytes', 'Eurasian Wren')
OWL = ('Tyto alba', "Barn' Owl")

# Fake df reports $FAKE_USED percent; the others only keep the scripts away from the real system
FAKES = {
    'df': 'echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/x 100 1 1 $FAKE_USED% /"',
    'logger': 'echo "$*" >> "$HOME/logger.log"',
    'sleep': 'true',
    'sudo': 'exec "$@"',
}


class TestPurgeRecordings(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home)
        self.by_date = self.home / 'BirdSongs/Extracted/By_Date'
        self.by_date.mkdir(parents=True)
        self.processed = self.home / 'BirdSongs/Processed'
        self.processed.mkdir()
        (self.processed / 'raw.wav').touch()
        (self.home / 'BirdNET-Pi').mkdir()
        self.scripts = self.home / 'BirdNET-Pi/scripts'
        shutil.copytree(REPO / 'scripts', self.scripts, ignore=lambda d, names: [n for n in names if not n.endswith(('.sh', '.py'))])
        self.db = self.scripts / 'birds.db'
        self.exclude = self.scripts / 'disk_check_exclude.txt'
        with sqlite3.connect(self.db) as con:
            con.execute('CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence FLOAT, File_Name)')
        con.close()

    def add(self, species, date, confidence, time='10:00:00', create=True):
        sci_name, com_name = species
        folder = com_name.replace("'", '').replace(' ', '_')
        file_name = f'{folder}-{round(confidence * 100)}-{date}-birdnet-{time}.mp3'
        con = sqlite3.connect(self.db)
        with con:
            con.execute('INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)', (date, time, sci_name, com_name, confidence, file_name))
        con.close()
        clip = self.by_date / date / folder / file_name
        if create:
            clip.parent.mkdir(parents=True, exist_ok=True)
            clip.touch()
            Path(f'{clip}.png').touch()
        return clip

    def run_action(self, action):
        purge_recordings.main([action, '--by-date', str(self.by_date), '--db', str(self.db), '--exclude-file', str(self.exclude)])

    def assert_kept(self, *clips):
        for clip in clips:
            self.assertTrue(clip.exists(), clip)
            self.assertTrue(Path(f'{clip}.png').exists(), clip)

    def assert_deleted(self, *clips):
        for clip in clips:
            self.assertFalse(clip.exists(), clip)
            self.assertFalse(Path(f'{clip}.png').exists(), clip)

    def test_oldest_deleted_first_and_best_kept(self):
        best_wren = self.add(WREN, '2026-01-01', 0.99)
        best_owl = self.add(OWL, '2026-01-01', 0.71)
        old = self.add(WREN, '2026-01-02', 0.80)
        new = self.add(WREN, '2026-01-03', 0.75)
        self.run_action('purge')
        self.assert_kept(best_wren, best_owl, new)
        self.assert_deleted(old)

    def test_old_protected_files_do_not_block_the_purge(self):
        # One day of only best recordings must not use up the amount to delete
        best = [self.add((f'Species {i}', f'Bird {i}'), '2026-01-01', 0.9) for i in range(10)]
        others = [self.add(('Species 0', 'Bird 0'), f'2026-01-{d:02}', 0.7) for d in range(2, 12)]
        for _ in range(10):
            self.run_action('purge')
        self.assert_kept(*best)
        self.assert_deleted(*others)

    def test_best_existing_recording_is_kept_when_the_record_is_gone(self):
        self.add(WREN, '2026-01-01', 0.99, create=False)
        second = self.add(WREN, '2026-01-01', 0.90)
        third = self.add(WREN, '2026-01-02', 0.85)
        self.run_action('purge')
        self.assert_kept(second)
        self.assert_deleted(third)

    def test_user_protected_kept_but_outdated_best_is_not(self):
        outdated = self.add(WREN, '2026-01-01', 0.80)
        chosen = self.add(WREN, '2026-01-01', 0.70, time='11:00:00')
        best = self.add(WREN, '2026-01-02', 0.95)
        names = [c.relative_to(self.by_date).as_posix() for c in (outdated, chosen)]
        self.exclude.write_text(f'##start\n{names[0]}\n{names[0]}.png\n##end\n{names[1]}\n{names[1]}.png\n')
        self.run_action('purge')
        self.assert_deleted(outdated)
        self.assert_kept(chosen, best)

    def test_shifted_folder_is_left_alone(self):
        shifted = self.by_date / 'shifted/2026-01-01/Eurasian_Wren/x.mp3'
        shifted.parent.mkdir(parents=True)
        shifted.touch()
        self.run_action('purge')
        self.assertTrue(shifted.exists())

    def test_unreadable_database_deletes_nothing(self):
        clip = self.add(WREN, '2026-01-01', 0.80)
        other = self.add(WREN, '2026-01-01', 0.70)
        self.db.write_text('not a database, but long enough to be read as a broken one' * 10)
        with self.assertRaises(sqlite3.DatabaseError):
            self.run_action('purge')
        self.assert_kept(clip, other)

    def test_last_resort_deletes_least_confident_best_until_below_threshold(self):
        wren = self.add(WREN, '2026-01-01', 0.99)
        owl = self.add(OWL, '2026-01-02', 0.71)
        with patch.object(purge_recordings, 'disk_used', side_effect=[95, 94]):
            self.run_action('purge-best')
        self.assert_kept(wren)
        self.assert_deleted(owl)

    def test_last_resort_waits_for_other_recordings(self):
        clips = [self.add(WREN, '2026-01-01', 0.99), self.add(WREN, '2026-01-01', 0.70)]
        with patch.object(purge_recordings, 'disk_used', return_value=99):
            self.run_action('purge-best')
        self.assert_kept(*clips)

    def run_script(self, name, used=0, **config):
        config = {'EXTRACTED': self.by_date.parent, 'PROCESSED': self.processed, 'FULL_DISK': 'purge', 'PURGE_THRESHOLD': 95, **config}
        conf = self.home / 'birdnet.conf'
        conf.write_text(''.join(f'{k}={v}\n' for k, v in config.items()))
        script = self.scripts / name
        script.write_text(script.read_text().replace('/etc/birdnet/birdnet.conf', str(conf)))
        fake_bin = self.home / 'bin'
        fake_bin.mkdir()
        for cmd, body in FAKES.items():
            (fake_bin / cmd).write_text(f'#!/usr/bin/env bash\n{body}\n')
            (fake_bin / cmd).chmod(0o755)
        env = {**os.environ, 'HOME': str(self.home), 'PATH': f'{fake_bin}:{os.environ["PATH"]}', 'FAKE_USED': str(used)}
        return subprocess.run(['bash', str(script)], env=env, capture_output=True, text=True, cwd=self.home)

    def test_disk_check_full_disk(self):
        best = self.add(WREN, '2026-01-01', 0.99)
        old = self.add(WREN, '2026-01-02', 0.80)
        new = self.add(WREN, '2026-01-03', 0.80)
        self.run_script('disk_check.sh', used=95)
        self.assert_kept(best, new)
        self.assert_deleted(old)
        self.assertFalse((self.processed / 'raw.wav').exists())
        self.assertFalse((self.home / 'logger.log').exists())

    def test_disk_check_below_threshold(self):
        clip = self.add(WREN, '2026-01-01', 0.70)
        self.add(WREN, '2026-01-01', 0.99)
        self.run_script('disk_check.sh', used=94)
        self.assert_kept(clip)
        self.assertTrue((self.processed / 'raw.wav').exists())

    @unittest.skipUnless(shutil.which('sqlite3'), 'needs the sqlite3 command')
    def test_species_clean_keeps_exact_best(self):
        self.exclude.write_text('##start\n##end\n')
        # All are 90 % in the file name, and the newest is kept as the one file per species
        best = self.add(WREN, '2026-01-01', 0.904)
        middle = self.add(WREN, '2026-01-02', 0.900)
        newest = self.add(WREN, '2026-01-03', 0.901)
        self.run_script('disk_species_clean.sh', MAX_FILES_SPECIES=1)
        self.assert_kept(best, newest)
        self.assert_deleted(middle)


if __name__ == '__main__':
    unittest.main()
