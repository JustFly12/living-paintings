import csv
import io
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class PlaybackCliTests(unittest.TestCase):
    def run_cli(self, *args):
        result = subprocess.run(
            [sys.executable, "-m", "playback", *args],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_simulation_exports_seven_days_and_restarts_replay_safely(self):
        rows = list(csv.DictReader(io.StringIO(self.run_cli("simulate"))))
        self.assertEqual(len({row["local_time"][:10] for row in rows}), 7)
        self.assertEqual(len(rows), 35)
        self.assertTrue(all("SYNTHETIC" in row["display"] for row in rows if row["display"]))
        changes = [row for row in rows if row["action"] == "display"]
        self.assertEqual([row["image_id"] for row in changes[:2]], ["LP01-original", "LP02-original"])
        self.assertEqual(
            [row["image_id"] for row in changes if row["image_id"].startswith("LP02-chapter")],
            ["LP02-chapter-1", "LP02-chapter-2", "LP02-chapter-3"],
        )
        self.assertTrue(any(row["image_id"] == "LP02-sleep" for row in changes))
        self.assertTrue(any(row["image_id"] == "LP04-morning" for row in changes))
        self.assertTrue(any("forecast is stale" in row["reason"] for row in rows))
        replay, = [row for row in rows if row["action"] == "duplicate"]
        first, = [row for row in changes if row["local_time"] == replay["local_time"]]
        self.assertEqual(first["history_count"], replay["history_count"])
        self.assertEqual(self.run_cli("simulate"), self.run_cli("simulate"))

    def test_commands_open_the_same_local_journal_in_separate_processes(self):
        with tempfile.TemporaryDirectory() as directory:
            db = str(Path(directory) / "playback.sqlite3")
            common = ("--db", db, "--manifest", "examples/synthetic-v1.json")
            first = self.run_cli("tick", *common, "--at", "2026-11-30T08:00:00+01:00")
            self.assertIn("LP01-original", first)
            second = self.run_cli("tick", *common, "--at", "2026-11-30T13:00:00+01:00")
            self.assertIn("LP02-original", second)
            self.assertIn("LP01-original", self.run_cli("back", "--db", db))
            self.assertIn("LP02-original", self.run_cli("current", "--db", db))
