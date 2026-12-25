#!/usr/bin/env python3
"""Nightly backup that another computer fetches over SSH. Standard library only; see docs/backup.md (Danish).

  create          save the database, settings and species lists in ~/BirdSongs/Backup (run by a systemd timer)
  serve           answer the computer that fetches; the forced command of its SSH key, so the key can do nothing else:
                    manifest          JSON list of the backups and the best recording of every species
                    get <id> [<id>..] those files as a tar stream
                    done <backup>     the computer has fetched and verified this backup
  restore <tar>   put a backup and its recordings back

Backups contain settings with passwords and coordinates: only the owner may read them, and the web server never
serves them. The status file for the dashboard holds nothing but timestamps.
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import closing
from pathlib import Path

try:
    from purge_recordings import find_best, find_files
except ImportError:  # imported as scripts.pi_backup by the tests
    from scripts.purge_recordings import find_best, find_files

KEEP = 7
BACKUP_NAME = re.compile(r'birdnet-\d{4}-\d{2}-\d{2}\.tar\.gz')
# Relative to ~/BirdNET-Pi; whichever exist are included
SETTINGS = ['birdnet.conf', 'apprise.txt', 'body.txt', 'scripts/blacklisted_images.txt', 'scripts/disk_check_exclude.txt',
            'exclude_species_list.txt', 'include_species_list.txt', 'whitelist_species_list.txt', 'confirmed_species_list.txt']
SERVICES = ['birdnet_recording', 'birdnet_analysis', 'birdnet_stats']


class Paths:
    def __init__(self, home):
        self.home = home
        self.repo = home / 'BirdNET-Pi'
        self.db = self.repo / 'scripts/birds.db'
        self.status = self.repo / 'scripts/pi_backup_status.json'
        self.backups = home / 'BirdSongs/Backup'

    @property
    def by_date(self):
        extracted = read_conf(self.repo / 'birdnet.conf').get('EXTRACTED', '').replace('${HOME}', '$HOME')
        return Path(extracted.replace('$HOME', str(self.home)) or self.home / 'BirdSongs/Extracted') / 'By_Date'


def read_conf(path):
    try:
        lines = path.read_text(encoding='utf-8').splitlines()
    except FileNotFoundError:
        return {}
    pairs = (line.split('=', 1) for line in lines if '=' in line and not line.startswith('#'))
    return {key.strip(): value.strip().strip('"\'') for key, value in pairs}


def update_status(paths, **values):
    try:
        status = json.loads(paths.status.read_text())
    except (FileNotFoundError, ValueError):
        status = {}
    status = {'installed': int(time.time()), **status, **values}
    tmp = paths.status.with_suffix('.tmp')
    tmp.write_text(json.dumps(status))
    tmp.chmod(0o644)
    tmp.replace(paths.status)


def open_readonly(db):
    return sqlite3.connect(f'{db.absolute().as_uri()}?mode=ro', uri=True, timeout=30)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def list_backups(paths):
    if not paths.backups.is_dir():
        return []
    return sorted(p for p in paths.backups.iterdir() if BACKUP_NAME.fullmatch(p.name))


def create(paths):
    paths.backups.mkdir(mode=0o700, parents=True, exist_ok=True)
    paths.backups.chmod(0o700)
    with tempfile.TemporaryDirectory(dir=paths.backups, prefix='.tmp-') as tmp:
        snapshot = Path(tmp) / 'birds.db'
        # SQLite's own backup gives a consistent copy even while detections are being written
        with closing(open_readonly(paths.db)) as src, closing(sqlite3.connect(snapshot)) as dst:
            src.backup(dst)
            check_database(dst)
        archive = Path(tmp) / 'backup.tar.gz'
        with tarfile.open(archive, 'w:gz', compresslevel=6) as tar:
            tar.add(snapshot, 'birds.db')
            for name in SETTINGS:
                if (paths.repo / name).is_file():
                    tar.add((paths.repo / name).resolve(), name)
        archive.chmod(0o600)
        target = paths.backups / time.strftime('birdnet-%Y-%m-%d.tar.gz')
        archive.replace(target)
    for old in list_backups(paths)[:-KEEP]:
        old.unlink()
    update_status(paths, last_backup=int(time.time()))
    print(f'Backup saved: {target} ({target.stat().st_size // 1024} KiB)')


def check_database(db):
    result = db.execute('PRAGMA quick_check').fetchone()[0]
    if result != 'ok':
        raise SystemExit(f'The database is damaged: {result}')


def windows_path(clip):
    """File names contain the time as 10:15:00, but Windows does not allow colons."""
    return re.sub(r'[<>:"\\|?*]', '-', clip)


def clip_id(clip):
    """ASCII name used in transfers, which the other computer can compute from its own copy too."""
    return hashlib.sha256(windows_path(clip).encode()).hexdigest()[:16]


def best_clips(paths):
    if not paths.by_date.is_dir() or not paths.db.is_file():
        return {}
    files = find_files(paths.by_date)
    existing = set(files)
    names = [name for clip in find_best(paths.db, files) for name in (clip, f'{clip}.png') if name in existing]
    return {clip_id(name): name for name in names}


def describe(file, **values):
    return {**values, 'size': file.stat().st_size, 'sha256': sha256(file)}


def send_manifest(paths):
    recordings = []
    for key, clip in best_clips(paths).items():
        try:
            recordings.append(describe(paths.by_date / clip, id=key, path=windows_path(clip)))
        except FileNotFoundError:  # deleted just now
            pass
    print(json.dumps({'version': 1, 'backups': [describe(p, name=p.name) for p in list_backups(paths)], 'recordings': recordings}))


def send_files(paths, ids):
    available = {p.name: p for p in list_backups(paths)}
    if any(i not in available for i in ids):
        available.update((key, paths.by_date / clip) for key, clip in best_clips(paths).items())
    with tarfile.open(fileobj=sys.stdout.buffer, mode='w|') as tar:
        for i in ids:
            try:
                tar.add(available[i], i, recursive=False)
            except (KeyError, FileNotFoundError):
                print(f'{i} no longer exists', file=sys.stderr)


def serve(paths, command):
    args = shlex.split(command)
    if args == ['manifest']:
        send_manifest(paths)
    elif len(args) > 1 and args[0] == 'get':
        send_files(paths, args[1:])
    elif len(args) == 2 and args[0] == 'done' and args[1] in {p.name for p in list_backups(paths)}:
        update_status(paths, last_fetched=int(time.time()))
    else:
        raise SystemExit('This key can only fetch backups')


def restore_settings(paths, folder):
    for name in SETTINGS:
        source = folder / name
        if not source.is_file():
            continue
        text = source.read_text(encoding='utf-8')
        if name == 'birdnet.conf':
            # The new installation may have another user name
            old_user = read_conf(source).get('BIRDNET_USER')
            if old_user:
                text = re.sub(r'(?m)^BIRDNET_USER=.*$', lambda _: f'BIRDNET_USER={paths.home.name}', text)
                text = text.replace(f'/home/{old_user}/', f'{paths.home}/')
        target = paths.repo / name
        if target.is_file():
            shutil.copy2(target, target.with_name(f'{target.name}.before-restore'))
        # Written in place to keep owner, permissions and links
        target.write_text(text, encoding='utf-8')
        print(f'Restored {name}')


def restore_clips(paths, tar, members):
    with closing(open_readonly(paths.db)) as db:
        rows = db.execute('SELECT DISTINCT Date, Com_Name, File_Name FROM detections').fetchall()
    count = 0
    for date, com_name, file_name in rows:
        clip = f"{date}/{com_name.replace(chr(39), '').replace(' ', '_')}/{file_name}"
        for name in (clip, f'{clip}.png'):
            member = members.get(clip_id(name))
            target = paths.by_date / name
            if member is None or target.exists():
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, open(target, 'wb') as dst:
                shutil.copyfileobj(src, dst)
            count += 1
    print(f'Restored {count} recordings and spectrograms')


def run(*command):
    if subprocess.run(command, stdout=subprocess.DEVNULL).returncode != 0:
        print(f'Warning: {" ".join(command)} failed', file=sys.stderr)


def restore(paths, archive, with_settings=True):
    with tarfile.open(archive) as tar, tempfile.TemporaryDirectory(dir=paths.home, prefix='.restore-') as tmp:
        members = {Path(m.name).name: m for m in tar.getmembers() if m.isfile()}
        backup = next((m for name, m in members.items() if BACKUP_NAME.fullmatch(name)), None)
        if backup is None:
            raise SystemExit('No backup in this file')
        with tarfile.open(fileobj=tar.extractfile(backup)) as inner:
            inner.extractall(tmp, filter='data')
        # Everything is checked before anything is changed
        with closing(sqlite3.connect(Path(tmp) / 'birds.db')) as saved:
            check_database(saved)
            count = saved.execute('SELECT COUNT(*) FROM detections').fetchone()[0]
            for service in SERVICES:
                run('sudo', 'systemctl', 'stop', f'{service}.service')
            try:
                is_new = not paths.db.exists()
                with closing(sqlite3.connect(paths.db, timeout=30)) as live:
                    if not is_new:
                        with closing(sqlite3.connect(paths.db.with_name('birds.db.before-restore'))) as old:
                            live.backup(old)
                    saved.backup(live)
                if is_new:
                    paths.db.chmod(0o664)
                print(f'Restored the database with {count} detections')
                if with_settings:
                    restore_settings(paths, Path(tmp))
                restore_clips(paths, tar, members)
                if with_settings:
                    run(str(paths.repo / 'scripts/install_language_label.sh'))
                    run('sudo', '/usr/local/bin/update_caddyfile.sh')
            finally:
                run(str(paths.repo / 'scripts/restart_services.sh'))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    actions = parser.add_subparsers(dest='action', required=True)
    actions.add_parser('create')
    actions.add_parser('serve')
    restore_parser = actions.add_parser('restore')
    restore_parser.add_argument('archive', type=Path)
    restore_parser.add_argument('--no-settings', action='store_true', help='keep the current settings and species lists')
    args = parser.parse_args(argv)

    paths = Paths(Path.home())
    if args.action == 'create':
        create(paths)
    elif args.action == 'serve':
        serve(paths, os.environ.get('SSH_ORIGINAL_COMMAND', ''))
    else:
        restore(paths, args.archive, not args.no_settings)


if __name__ == '__main__':
    main()
