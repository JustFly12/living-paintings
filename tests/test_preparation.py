from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib


def synthetic_png(color):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes((0, *color))))
        + chunk(b"IEND", b"")
    )


class PreparationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.private = Path(directory.name).resolve() / "private"
        self.private.mkdir()
        self.original = self.image("original.png", (0, 0, 0))
        self.corrected = self.image("corrected.png", (0, 255, 0))
        self.first = self.image("first.png", (255, 0, 0))
        self.second = self.image("second.png", (0, 0, 255))
        self.replacement = self.image("replacement.png", (255, 255, 0))
        self.catalog = self.private.parent / "catalog.json"
        self.write_catalog()

    def image(self, name, color):
        path = self.private / name
        path.write_bytes(synthetic_png(color))
        return path

    def write_catalog(self, variations=True):
        def asset(path):
            return {
                "path": f"private/{path.name}",
                "sha256": sha256(path.read_bytes()).hexdigest(),
            }

        self.catalog.write_text(json.dumps({
            "paintings": [{
                "id": "SYNTHETIC",
                "variations_allowed": variations,
                "personas": [{"id": "SYNTHETIC:lime"}, {"id": "SYNTHETIC:amber"}],
                "revisions": [{
                    "id": "r1",
                    "original": asset(self.original),
                    "reference": asset(self.corrected),
                }],
            }]
        }))

    def cli(self, *args, ok=True):
        result = subprocess.run(
            [sys.executable, "-m", "preparation", "--private-dir", str(self.private),
             "--catalog", str(self.catalog), *map(str, args)],
            check=False, text=True, capture_output=True,
        )
        if not ok:
            self.assertNotEqual(result.returncode, 0, result.stdout)
            return result.stderr
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def add(self, image, *options, revision="r1", ok=True):
        return self.cli(
            "import", image, "--painting", "SYNTHETIC", "--revision", revision,
            "--prompt-version", "test-v1", "--model", "synthetic",
            *options, ok=ok,
        )

    def test_import_starts_pending_and_inspect_compares_unmodified_images(self):
        row = self.add(
            self.first, "--persona", "SYNTHETIC:lime", "--persona", "SYNTHETIC:amber", "--chapter", "board",
            "--position", 1, "--tag", "rain", "--egg",
        )
        self.assertEqual(row["decision"], "pending")
        self.assertEqual(row["asset_kind"], "master")
        self.assertEqual(row["personas"], ["SYNTHETIC:amber", "SYNTHETIC:lime"])
        self.assertEqual(row["context_tags"], ["rain"])
        self.assertEqual((row["chapter"], row["position"]), ("board", 1))
        self.assertTrue(row["easter_egg"])
        detail = self.cli("inspect", row["id"])
        self.assertEqual(Path(detail["corrected_path"]).read_bytes(), self.corrected.read_bytes())
        self.assertEqual(Path(detail["original_path"]).read_bytes(), self.original.read_bytes())
        self.assertEqual(Path(detail["master_path"]).read_bytes(), self.first.read_bytes())
        self.assertTrue(Path(detail["master_path"]).is_relative_to(self.private))
        self.assertEqual(detail["panel_derivatives"], [])

    def test_rejected_candidate_can_be_retried_without_changing_approved_sibling(self):
        first = self.add(self.first, "--chapter", "board", "--position", 1)
        second = self.add(self.second, "--chapter", "board", "--position", 2)
        self.cli("review", first["id"], "reject", "--note", "Added fingers")
        self.assertEqual(self.cli("inspect", first["id"])["review_note"], "Added fingers")
        self.cli("review", second["id"], "approve")
        self.assertEqual(self.add(self.first, "--chapter", "board", "--position", 1)["decision"], "rejected")
        options = ("--chapter", "board", "--position", 1, "--retry-of", first["id"])
        replacement = self.add(self.replacement, *options)
        self.assertNotEqual(first["id"], replacement["id"])
        self.assertEqual(replacement["decision"], "pending")
        self.assertEqual(replacement["retry_of"], first["id"])
        self.assertEqual(self.add(self.replacement, *options)["id"], replacement["id"])
        self.assertEqual([row["id"] for row in self.cli("list", "--decision", "approved")], [second["id"]])
        self.assertEqual(len(self.cli("list")), 3)

    def test_retry_must_match_the_rejected_chapter_position(self):
        row = self.add(self.first, "--chapter", "board", "--position", 1)
        self.cli("review", row["id"], "reject")
        self.add(self.second, "--chapter", "board", "--position", 2, "--retry-of", row["id"], ok=False)
        self.assertEqual(len(self.cli("list")), 1)

    def test_reshoot_import_keeps_older_source_revision_traceable(self):
        original_candidate = self.add(self.first)
        reshoot = self.image("reshoot.png", (255, 255, 255))
        catalog = json.loads(self.catalog.read_text())
        reshoot_asset = {"path": "private/reshoot.png", "sha256": sha256(reshoot.read_bytes()).hexdigest()}
        catalog["paintings"][0]["revisions"].append(
            {"id": "r2", "original": reshoot_asset, "reference": reshoot_asset}
        )
        self.catalog.write_text(json.dumps(catalog))
        new_candidate = self.add(self.first, revision="r2")
        self.assertNotEqual(new_candidate["id"], original_candidate["id"])
        self.assertEqual(new_candidate["master_sha256"], original_candidate["master_sha256"])
        original_detail = self.cli("inspect", original_candidate["id"])
        new_detail = self.cli("inspect", new_candidate["id"])
        self.assertEqual(Path(original_detail["original_path"]), self.original)
        self.assertEqual(Path(new_detail["original_path"]), reshoot)

    def test_import_detects_changed_bytes_in_source_revision(self):
        self.corrected.write_bytes(self.first.read_bytes())
        self.assertIn("checksum mismatch", self.add(self.second, ok=False))
        self.assertEqual(self.cli("list"), [])

    def test_originals_only_work_rejects_variations(self):
        self.write_catalog(variations=False)
        self.add(self.first, ok=False)
        self.assertEqual(self.cli("list"), [])

    def test_persona_must_belong_to_its_source_painting(self):
        self.assertIn("Unknown persona", self.add(self.first, "--persona", "other:lime", ok=False))

    def test_incomplete_chapter_metadata_rejects_import(self):
        self.add(self.first, "--chapter", "board", ok=False)
        self.assertEqual(self.cli("list"), [])


if __name__ == "__main__":
    unittest.main()
