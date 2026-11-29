"""Command-line interface for the local playback pilot."""

import argparse
import json
import random
import sqlite3
import sys
from dataclasses import asdict
from pathlib import Path
from zoneinfo import ZoneInfoNotFoundError

from playback.scheduler import Journal, load_forecast, load_manifest, parse_timestamp
from playback.simulation import simulate


def main() -> None:
    parser = argparse.ArgumentParser(description="Living Paintings local playback pilot")
    commands = parser.add_subparsers(dest="command", required=True)
    simulation = commands.add_parser("simulate", help="print the deterministic seven-day rehearsal CSV")
    simulation.add_argument("--output", type=Path, help="write CSV to this path")
    tick = commands.add_parser("tick", help="evaluate one explicitly supplied date and time")
    tick.add_argument("--manifest", required=True, type=Path)
    tick.add_argument("--at", required=True, type=parse_timestamp)
    tick.add_argument("--forecast", type=Path)
    tick.add_argument("--seed", default="pilot")
    for command in (tick, commands.add_parser("back"), commands.add_parser("current")):
        command.add_argument("--db", required=True, type=Path)
    args = parser.parse_args()
    try:
        if args.command == "simulate":
            if args.output is None:
                simulate(sys.stdout)
            else:
                with args.output.open("w", newline="") as output:
                    simulate(output)
            return
        with Journal(args.db) as journal:
            if args.command == "tick":
                manifest = load_manifest(args.manifest)
                forecast = load_forecast(args.forecast) if args.forecast else None
                rng = random.Random(f"{args.seed}:{args.at.timestamp() // 60}")
                result = journal.tick(manifest, args.at, forecast, rng)
            else:
                result = journal.navigate(args.command)
        print(json.dumps(asdict(result)))
    except (KeyError, OSError, TypeError, ValueError, ZoneInfoNotFoundError, sqlite3.Error) as exc:
        parser.exit(2, f"playback: {exc}\n")


if __name__ == "__main__":
    main()
