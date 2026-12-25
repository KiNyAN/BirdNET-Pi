#!/usr/bin/env python3
"""Delete old recordings in By_Date, keeping the best recording of every species until last.

Called by disk_check.sh and disk_species_clean.sh. Standard library only, so it runs without the virtual environment.

  purge       delete about one day's worth of the oldest recordings, never the best one of a species
  purge-best  last resort: when only best recordings are left, delete the least confident of them
              one at a time until the disk is below the threshold
  list-best   print the files that are the best recording of a species

Recordings the user has protected on the Recordings page are never deleted.
"""
import argparse
import os
import re
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

DATE_DIR = re.compile(r'\d{4}-\d{2}-\d{2}')


def find_files(by_date):
    """All files as 'date/species/file', oldest date first. Other folders, such as 'shifted', are left alone."""
    files = []
    for day in sorted(p for p in by_date.iterdir() if DATE_DIR.fullmatch(p.name) and p.is_dir()):
        files.extend(sorted(p.relative_to(by_date).as_posix() for p in day.glob('*/*') if p.is_file()))
    return files


def read_user_protected(exclude_file):
    """Files protected by the user. The ##start..##end section is written by the Species Stats page and can be outdated."""
    try:
        lines = exclude_file.read_text(encoding='utf-8').splitlines()
    except FileNotFoundError:
        return set()
    if '##end' in lines:
        lines = lines[lines.index('##end') + 1:]
    return {line for line in lines if line}


def find_best(db_path, files):
    """The most confident recording that still exists for each species, least confident first."""
    existing = set(files)
    best = {}
    with closing(sqlite3.connect(f'{db_path.absolute().as_uri()}?mode=ro', uri=True, timeout=30)) as db:
        # Of equally confident detections the first one wins, as in the achievements list
        rows = db.execute('SELECT Sci_Name, Date, Com_Name, File_Name FROM detections ORDER BY Confidence DESC, rowid')
        for sci_name, date, com_name, file_name in rows:
            if sci_name in best:
                continue
            clip = f"{date}/{com_name.replace(chr(39), '').replace(' ', '_')}/{file_name}"
            if clip in existing:
                best[sci_name] = clip
    return list(reversed(best.values()))


def with_spectrograms(clips):
    return {name for clip in clips for name in (clip, f'{clip}.png')}


def disk_used(path):
    """Percentage in use, rounded up like df does."""
    st = os.statvfs(path)
    used = st.f_blocks - st.f_bfree
    return -(-100 * used // (used + st.f_bavail))


def delete(by_date, name):
    try:
        (by_date / name).unlink()
    except FileNotFoundError:
        pass
    except OSError as e:
        print(f'Could not delete {name}: {e}', file=sys.stderr)


def purge(by_date, files, keep):
    if not files:
        return
    days = len({name.split('/', 1)[0] for name in files})
    amount = max(1, len(files) // days)
    for name in [name for name in files if name not in keep][:amount]:
        delete(by_date, name)


def purge_best(by_date, files, best, user_protected, threshold):
    if set(files) - with_spectrograms(best) - user_protected:
        return
    for clip in best:
        if disk_used(by_date) < threshold:
            return
        if clip not in user_protected:
            print(f'Last resort, deleting best recording {clip}')
            delete(by_date, clip)
            delete(by_date, f'{clip}.png')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=['purge', 'purge-best', 'list-best'])
    parser.add_argument('--by-date', type=Path, required=True)
    parser.add_argument('--db', type=Path, required=True)
    parser.add_argument('--exclude-file', type=Path, required=True)
    parser.add_argument('--threshold', type=int, default=95)
    args = parser.parse_args(argv)

    files = find_files(args.by_date)
    # An unreadable database raises here, before anything is deleted
    best = find_best(args.db, files)
    user_protected = read_user_protected(args.exclude_file)
    if args.action == 'purge':
        purge(args.by_date, files, with_spectrograms(best) | user_protected)
    elif args.action == 'purge-best':
        purge_best(args.by_date, files, best, user_protected, args.threshold)
    else:
        print('\n'.join(sorted(with_spectrograms(best))))


if __name__ == '__main__':
    main()
