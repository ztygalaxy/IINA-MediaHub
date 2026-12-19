import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from scripts.release_version import prepare, release_number


class ReleaseVersionTests(unittest.TestCase):
    first = dict(name='IINA-MediaHub', identifier='top.tyzhang.plugin.iinamediahub',
                 version='1.0.0', ghVersion=1)

    def test_first_release_and_retry(self):
        self.assertEqual(release_number(self.first, None), 1)
        self.assertEqual(release_number(self.first, self.first), 1)

    def test_number_follows_published_installer_even_after_interrupted_sync(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'Info.json'
            previous = self.first
            for version, number in [('1.0.1', 2), ('1.0.1', 2), ('1.0.10', 3), ('2.0.0', 4)]:
                archive = path.parent / f'IINA-MediaHub-{previous["version"]}.iinaplgz'
                with zipfile.ZipFile(archive, 'w') as package:
                    package.writestr('Info.json', json.dumps(previous))
                path.write_text(json.dumps(dict(self.first, version=version)))
                prepare(path, 'v' + version, archive)
                previous = json.loads(path.read_bytes())
                self.assertEqual(previous, dict(self.first, version=version, ghVersion=number))

    def test_rejects_invalid_counters_and_downgrades(self):
        for bad in (None, 0, -1, True, '2', 1.5):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                release_number(self.first, dict(self.first, ghVersion=bad))
        for previous in (None, dict(self.first, identifier='other'),
                         dict(self.first, version='1.0.10'), dict(self.first, version='1.0.2-rc')):
            with self.subTest(previous=previous), self.assertRaises(ValueError):
                release_number(dict(self.first, version='1.0.2'), previous)
        with self.assertRaises(ValueError):
            release_number(dict(self.first, ghVersion=3), self.first)

    def test_wrong_tag_leaves_source_untouched(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'Info.json'
            path.write_text(json.dumps(self.first))
            with self.assertRaises(ValueError):
                prepare(path, 'v1.1.0')
            self.assertEqual(json.loads(path.read_bytes()), self.first)
