import json
import os
import shutil
import subprocess
import unittest

SCRIPT = os.path.join(os.path.dirname(__file__), '..', 'scripts', 'reference_sounds.php')


def run(code, *args):
    out = subprocess.run(['php', '-r', 'require $argv[1]; $a = json_decode($argv[2], true); ' + code, SCRIPT, json.dumps(args)],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def search(sci_name, answers):
    """Runs the search with canned answers: the first one whose key is part of the query."""
    return run('''
        $queries = [];
        $result = reference_sounds($a[0], function ($query) use ($a, &$queries) {
          $queries[] = $query;
          foreach ($a[1] as $part => $rows) {
            if (strpos($query, $part) !== false) { return ["recordings" => $rows]; }
          }
          return ["recordings" => []];
        });
        echo json_encode([$result, $queries]);''', sci_name, answers)


def row(xc_id, kind, gen='Parus', sp='major', **extra):
    return {'id': str(xc_id), 'gen': gen, 'sp': sp, 'type': kind, 'file': f'https://xeno-canto.org/{xc_id}/download',
            'length': '0:20', 'cnt': 'Denmark', 'rec': 'Example Recordist', 'also': [''],
            'lic': '//creativecommons.org/licenses/by-nc-sa/4.0/', 'sono': {'med': f'//xeno-canto.org/{xc_id}.png', 'large': f'//xeno-canto.org/{xc_id}-full.png'}, **extra}


@unittest.skipUnless(shutil.which('php'), 'php is not installed')
class TestReferenceSounds(unittest.TestCase):

    def test_nearby_is_enough(self):
        rows = [row(1, 'song, call'), row(2, 'song', also=['Turdus merula']), row(3, 'song', length='1:20'), row(4, 'song'),
                row(5, 'call'), row(10, 'song, call', rec='Second'), row(11, 'call', rec='Second'), row(6, 'song', file=''), row(7, 'begging call'), row(8, 'song', sp='majoroides'),
                row(9, 'song', status='questioned')]
        result, queries = search('Parus major', {'box:': rows})
        self.assertEqual(len(queries), 1)
        self.assertEqual([(r['id'], r['kind']) for r in result['recordings']], [('4', 'song'), ('10', 'song'), ('5', 'call'), ('11', 'call')])
        self.assertIsNone(result['xc_name'])
        first = result['recordings'][0]
        self.assertEqual(first['license_url'], 'https://creativecommons.org/licenses/by-nc-sa/4.0/')
        self.assertEqual(first['spectrogram_url'], 'https://xeno-canto.org/4.png')
        self.assertEqual(first['full_spectrogram_url'], 'https://xeno-canto.org/4-full.png')

    def test_same_person_is_the_last_resort(self):
        rows = [row(1, 'song'), row(2, 'song', length='1:20'), row(3, 'call')]
        result, queries = search('Parus major', {'box:': rows})
        self.assertEqual(len(queries), 3)
        self.assertEqual([r['id'] for r in result['recordings']], ['1', '2', '3'])
        self.assertEqual(result['recordings'][1]['seconds'], 80)

    def test_other_people_across_kinds(self):
        rows = [row(1, 'song'), row(2, 'song', rec='Second'), row(3, 'call'), row(4, 'call', rec='Third', length='0:40')]
        result, _ = search('Parus major', {'box:': rows})
        self.assertEqual([r['id'] for r in result['recordings']], ['1', '2', '4', '3'])

    def test_widens_for_missing_kind(self):
        result, queries = search('Parus major', {'box:': [row(1, 'song')], 'area:europe': [row(1, 'song'), row(2, 'song'), row(3, 'call')]})
        self.assertEqual(len(queries), 3)
        # no duplicate of 1, and the nearest first
        self.assertEqual([r['id'] for r in result['recordings']], ['1', '2', '3'])

    def test_other_genus(self):
        jackdaw = row(1, 'call', gen='Coloeus', sp='monedula')
        result, _ = search('Corvus monedula', {'sp:monedula grp:birds q:A len:3-90 area:europe': [jackdaw]})
        self.assertEqual(result['xc_name'], 'Coloeus monedula')
        self.assertEqual([r['id'] for r in result['recordings']], ['1'])

    def test_ambiguous_name_is_not_guessed(self):
        rows = [row(1, 'call', gen='Aaa', sp='minor'), row(2, 'call', gen='Bbb', sp='minor')]
        result, _ = search('Ccc minor', {'': rows})
        self.assertEqual(result, {'xc_name': None, 'recordings': []})

    def test_errors(self):
        def status(code, body):
            return run('try { reference_answer($a[0], $a[1]); echo json_encode("ok"); }'
                       ' catch (ReferenceError $e) { echo json_encode($e->getMessage()); }', code, body)
        self.assertEqual(status(200, '{"recordings": []}'), 'ok')
        self.assertEqual(status(401, '{"error": "unauthorized", "message": "Invalid key"}'), 'bad_key')
        self.assertEqual(status(403, '<html>blocked</html>'), 'unavailable')
        self.assertEqual(status(0, False), 'unavailable')
        self.assertEqual(status(500, '{"message": "Server error"}'), 'unavailable')


if __name__ == '__main__':
    unittest.main()
