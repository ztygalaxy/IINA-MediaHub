"""Verify the single release installer and the built-in metadata providers."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import build


class ProviderPackageTests(unittest.TestCase):
    def test_one_installer_includes_the_provider_and_domains(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(build, 'DIST', Path(directory)):
            build.build()
            package, = Path(directory).rglob('*.iinaplgz')
            self.assertEqual(package.parent, build.DIST)
            with zipfile.ZipFile(package) as archive:
                self.assertIsNone(archive.testzip())
                self.assertEqual(archive.read('Info.json'), (build.ROOT / 'Info.json').read_bytes())
                entry = archive.read(build.CONFIG['globalEntry']).decode()
                provider = json.loads(build.source('providers/jp/manifest.json'))
                self.assertIn(build.source('providers/jp/provider.js'), entry)
                self.assertEqual(provider['domains'], ['r18.dev'])
                self.assertTrue(set(provider['images']).isdisjoint(provider['domains']))
                for host in provider['domains'] + provider['images']:
                    self.assertIn(host, build.CONFIG['allowedDomains'])
                    self.assertIn(host, entry)

    def test_build_rejects_missing_provider_permissions(self):
        with patch.dict(build.CONFIG, allowedDomains=['api.themoviedb.org']):
            with self.assertRaisesRegex(ValueError, 'Undeclared domain'):
                build.provider_module('jp')
