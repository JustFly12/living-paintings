"""A deterministic seven-day rehearsal with synthetic image labels."""

from __future__ import annotations

import csv
import json
import random
from dataclasses import asdict, fields, replace
from datetime import date, datetime, time, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TextIO

from playback.scheduler import Asset, Forecast, Journal, Result, load_manifest


EXAMPLES = Path(__file__).resolve().parent.parent / "examples"


def simulate(output: TextIO) -> None:
    manifest = load_manifest(EXAMPLES / "synthetic-v1.json")
    new_assets = tuple(Asset(**item) for item in json.loads((EXAMPLES / "synthetic-lp04.json").read_text()))
    zone = manifest.schedule.zone
    start = date(2026, 11, 30)
    writer = csv.DictWriter(output, [field.name for field in fields(Result)], lineterminator="\n")
    writer.writeheader()
    rng = random.Random(43)

    def report(result: Result, when: datetime) -> None:
        row = asdict(result)
        row["local_time"] = when.isoformat(timespec="minutes")
        writer.writerow(row)

    with TemporaryDirectory() as directory:
        path = Path(directory) / "playback.sqlite3"
        for offset in range(7):
            day = start + timedelta(days=offset)
            hours = ("08:00", "13:00", "20:00", "22:00")
            if offset == 1:
                hours = ("02:00", *hours)
            for clock in hours:
                now = datetime.combine(day, time.fromisoformat(clock), zone)
                forecast = None
                if offset == 1:
                    forecast = Forecast(now.replace(hour=6), {day.isoformat(): "rain"})
                if offset == 4 and clock == "08:00":
                    manifest = replace(manifest, version="synthetic-v2",
                                       assets=(*manifest.assets, *new_assets))
                    forecast = Forecast(now - timedelta(days=1), {day.isoformat(): "rain"})
                with Journal(path) as journal:
                    report(journal.tick(manifest, now, forecast, rng), now)
                if offset == 0 and clock == "13:00":
                    with Journal(path) as restarted:
                        report(restarted.tick(manifest, now, forecast, rng), now)
                        for action in ("back", "back", "current"):
                            report(restarted.navigate(action), now)
                if offset == 2 and clock in ("08:00", "20:00"):
                    with Journal(path) as journal:
                        action = "back" if clock == "08:00" else "current"
                        report(journal.navigate(action), now)
