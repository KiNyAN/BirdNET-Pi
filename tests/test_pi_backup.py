import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from scripts import pi_backup

REPO = Path(__file__).resolve().parent.parent
TIT = ('Cyanistes caeruleus', 'Blåmejse')
OWL = ('Tyto alba', "Barn' Owl")


class TestPiBackup(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home)
        self.pi = self.new_pi('pi')

    def new_pi(self, user):
        paths = pi_backup.Paths(self.home / user)
        (paths.repo / 'scripts').mkdir(parents=True)
        for name in ('pi_backup.py', 'purge_recordings.py'):
            shutil.copy(REPO / 'scripts' / name, paths.repo / 'scripts')
        (paths.home / 'BirdSongs/Extracted/By_Date').mkdir(parents=True)
        (paths.repo / 'birdnet.conf').write_text(
            f'# settings\nBIRDNET_USER={user}\nEXTRACTED=$HOME/BirdSongs/Extracted\nSITE_NAME="{user}"\nRECS_DIR=/home/{user}/BirdSongs\n')
        with closing(sqlite3.connect(paths.db)) as con, con:
            con.execute('CREATE TABLE detections (Date, Time, Sci_Name, Com_Name, Confidence FLOAT, File_Name)')
        return paths

    def add(self, species, confidence, time='07:12:33', date='2026-12-01'):
        sci_name, com_name = species
        folder = com_name.replace("'", '').replace(' ', '_')
        file_name = f'{folder}-{round(confidence * 100)}-{date}-birdnet-{time}.mp3'
        with closing(sqlite3.connect(self.pi.db)) as con, con:
            con.execute('INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)', (date, time, sci_name, com_name, confidence, file_name))
        clip = self.pi.by_date / date / folder / file_name
        clip.parent.mkdir(parents=True, exist_ok=True)
        clip.write_bytes(os.urandom(1000))
        Path(f'{clip}.png').write_bytes(os.urandom(500))
        return clip

    def serve(self, command):
        return subprocess.run([sys.executable, self.pi.repo / 'scripts/pi_backup.py', 'serve'], capture_output=True,
                              env={**os.environ, 'HOME': str(self.pi.home), 'SSH_ORIGINAL_COMMAND': command})

    def manifest(self):
        result = self.serve('manifest')
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        return json.loads(result.stdout.decode('ascii'))

    def status(self):
        return json.loads(self.pi.status.read_text())

    def test_create_is_private_and_status_has_only_timestamps(self):
        pi_backup.create(self.pi)
        backup, = pi_backup.list_backups(self.pi)
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.pi.backups.stat().st_mode & 0o777, 0o700)
        with tarfile.open(backup) as tar:
            self.assertEqual(sorted(tar.getnames()), ['birdnet.conf', 'birds.db'])
        self.assertEqual(set(self.status()), {'installed', 'last_backup'})

    def test_create_while_a_detection_is_being_written(self):
        self.add(TIT, 0.9)
        with closing(sqlite3.connect(self.pi.db)) as writer:
            writer.execute('BEGIN IMMEDIATE')
            writer.execute("INSERT INTO detections VALUES ('x', 'x', 'x', 'x', 1, 'x')")
            pi_backup.create(self.pi)
            writer.rollback()
        self.assertEqual(len(pi_backup.list_backups(self.pi)), 1)

    def test_only_newest_backups_are_kept(self):
        self.pi.backups.mkdir(parents=True)
        for day in range(1, 10):
            (self.pi.backups / f'birdnet-2020-01-0{day}.tar.gz').touch()
        pi_backup.create(self.pi)
        names = [p.name for p in pi_backup.list_backups(self.pi)]
        self.assertEqual(len(names), 7)
        self.assertEqual(names[0], 'birdnet-2020-01-04.tar.gz')

    def test_damaged_database_does_not_replace_a_good_backup(self):
        pi_backup.create(self.pi)
        good = pi_backup.list_backups(self.pi)[0].read_bytes()
        self.pi.db.write_bytes(b'garbage' * 1000)
        with self.assertRaises(sqlite3.DatabaseError):
            pi_backup.create(self.pi)
        self.assertEqual(pi_backup.list_backups(self.pi)[0].read_bytes(), good)
        self.assertEqual([p.name for p in self.pi.backups.iterdir()], [pi_backup.list_backups(self.pi)[0].name])

    def test_manifest_lists_best_recording_of_every_species(self):
        self.add(TIT, 0.7)
        best = self.add(TIT, 0.9, time='08:00:00')
        self.add(OWL, 0.8)
        pi_backup.create(self.pi)
        manifest = self.manifest()
        paths = {r['path'] for r in manifest['recordings']}
        self.assertEqual(len(manifest['backups']), 1)
        self.assertEqual(len(paths), 4)
        self.assertIn('2026-12-01/Blåmejse/Blåmejse-90-2026-12-01-birdnet-08-00-00.mp3', paths)
        clip = next(r for r in manifest['recordings'] if r['path'].endswith('08-00-00.mp3'))
        with tarfile.open(fileobj=io.BytesIO(self.serve(f'get {clip["id"]}').stdout)) as tar:
            self.assertEqual(tar.extractfile(clip['id']).read(), best.read_bytes())

    def test_key_can_do_nothing_else(self):
        pi_backup.create(self.pi)
        for command in ('', 'id', 'get', 'get ../../birdnet.conf', 'manifest; id', 'create', 'done nonsense', 'restore x'):
            result = self.serve(command)
            self.assertNotIn(b'SITE_NAME', result.stdout, command)
            self.assertNotIn(b'uid=', result.stdout, command)
        self.assertNotIn('last_fetched', self.status())

    def test_done_records_when_it_was_fetched(self):
        pi_backup.create(self.pi)
        self.serve(f'done {pi_backup.list_backups(self.pi)[0].name}')
        self.assertIn('last_fetched', self.status())
        pi_backup.create(self.pi)
        self.assertIn('last_fetched', self.status())

    def restore_to(self, target, with_settings=True):
        pi_backup.create(self.pi)
        manifest = self.manifest()
        archive = self.home / 'restore.tar'
        ids = [b['name'] for b in manifest['backups']] + [r['id'] for r in manifest['recordings']]
        archive.write_bytes(self.serve(f'get {" ".join(ids)}').stdout)
        with patch.object(pi_backup, 'run') as run:
            pi_backup.restore(target, archive, with_settings)
        return [' '.join(call.args) for call in run.call_args_list]

    def test_restore_on_a_new_installation(self):
        self.add(TIT, 0.7)
        best = self.add(TIT, 0.9, time='08:00:00')
        new = self.new_pi('other')
        commands = self.restore_to(new)
        with closing(sqlite3.connect(new.db)) as con:
            self.assertEqual(con.execute('SELECT COUNT(*) FROM detections').fetchone()[0], 2)
        restored = sorted(p for p in new.by_date.rglob('*') if p.is_file())
        self.assertEqual([p.name for p in restored], [best.name, f'{best.name}.png'])
        self.assertEqual(restored[0].read_bytes(), best.read_bytes())
        conf = (new.repo / 'birdnet.conf').read_text()
        self.assertIn('BIRDNET_USER=other', conf)
        self.assertIn('SITE_NAME="pi"', conf)
        self.assertIn(f'RECS_DIR={new.home}/BirdSongs', conf)
        self.assertTrue((new.repo / 'scripts/birds.db.before-restore').exists())
        self.assertIn('restart_services.sh', commands[-1])

    def test_restore_without_settings(self):
        new = self.new_pi('other')
        before = (new.repo / 'birdnet.conf').read_text()
        self.restore_to(new, with_settings=False)
        self.assertEqual((new.repo / 'birdnet.conf').read_text(), before)

    def test_restore_of_a_wrong_file_changes_nothing(self):
        archive = self.home / 'wrong.tar'
        with tarfile.open(archive, 'w') as tar:
            tar.add(self.pi.db, 'birds.db')
        before = self.pi.db.read_bytes()
        with patch.object(pi_backup, 'run') as run, self.assertRaises(SystemExit):
            pi_backup.restore(self.pi, archive)
        run.assert_not_called()
        self.assertEqual(self.pi.db.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
