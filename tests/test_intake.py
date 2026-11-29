import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from intake import ROOT, digest, private_path, reference, restore_original
from verify_intake import verify


class IntakeTest(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((ROOT / 'pilot-manifest.json').read_text())
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for work in self.data['paintings']:
            for kind in ('original', 'reference'):
                asset = work['revisions'][0][kind]
                path = self.root / asset['path']
                path.parent.mkdir(parents=True, exist_ok=True)
                Image.new('RGB', (3, 2), 'blue').save(path, format='PNG')
                asset['sha256'] = digest(path)

    def test_existing_assets_and_provenance(self):
        self.assertEqual(verify(self.data, self.root), 4)

    def test_broken_hash_is_rejected(self):
        self.data['paintings'][0]['revisions'][0]['original']['sha256'] = '0' * 64
        with self.assertRaises(ValueError):
            verify(self.data, self.root)

    def test_replacing_active_revision_retains_personas(self):
        work = self.data['paintings'][0]
        before = copy.deepcopy(work['personas'])
        rev = copy.deepcopy(work['revisions'][0])
        rev['id'] = 'r2'
        work['revisions'].append(rev)
        work['active_revision'] = 'r2'
        self.assertEqual(verify(self.data, self.root), 4)
        self.assertEqual(work['personas'], before)

    def test_import_original_verifies_bytes_before_installing(self):
        rev = self.data['paintings'][0]['revisions'][0]
        target = self.root / 'restored/original'
        source = self.root / rev['source_filename']
        source.write_bytes(b'incorrect')
        with self.assertRaises(ValueError):
            restore_original(self.root, rev, target)
        self.assertFalse(target.exists())
        source.write_bytes((self.root / rev['original']['path']).read_bytes())
        restore_original(self.root, rev, target)
        self.assertEqual(digest(target), rev['original']['sha256'])
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)

    def test_reference_cannot_escape_private_tree(self):
        with self.assertRaises(ValueError):
            private_path(ROOT, 'pilot-manifest.json')

    def test_failed_reference_preserves_prior_bytes_and_success_is_private(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source.png'
            output = Path(tmp) / 'new' / 'reference.png'
            Image.new('RGB', (4, 4), 'red').save(source)
            output.parent.mkdir()
            output.write_bytes(b'previous reference')
            with self.assertRaises(ValueError):
                reference(source, output, None, '0' * 64)
            self.assertEqual(output.read_bytes(), b'previous reference')
            actual, _ = reference(source, output, None, '')
            self.assertEqual(digest(output), actual)
            self.assertEqual(os.stat(output).st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
