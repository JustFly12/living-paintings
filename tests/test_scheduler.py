import json
import random
import sqlite3
import tempfile
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path

from playback.scheduler import Asset, Forecast, Journal, Manifest, Schedule, Slot, choose_next, load_manifest


def moment(value):
    return datetime.fromisoformat(value)


def tick(journal, manifest, day, hour="08:00", forecast=None, rng=None):
    return journal.tick(
        manifest, moment(f"2026-12-{day:02}T{hour}:00+01:00"), forecast, rng or random.Random(42)
    )


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.db = Path(directory.name) / "test.sqlite3"
        self.journal = Journal(self.db)
        self.addCleanup(self.journal.close)
        self.schedule = Schedule("Europe/Prague", (Slot("08:00", "morning"),))
        self.original = Asset("original", "LP01", "Original", "original", approved=True)
        self.normal = Asset("normal", "LP01", "Neutral", "variation", approved=True)

    def manifest(self, *assets, **changes):
        return replace(Manifest("v1", self.schedule, assets), **changes)

    def calendar_manifest(self, calendar, **settings):
        path = self.db.parent / "manifest.json"
        path.write_text(json.dumps({
            "version": "calendar-v1",
            "schedule": {"timezone": "Europe/Prague", "slots": [], "calendar": calendar, **settings},
            "assets": [vars(asset) for asset in (
                self.original, self.normal,
                Asset("morning", "LP01", "Morning", "variation", periods=("morning",), approved=True),
                Asset("day", "LP01", "Day", "variation", periods=("day",), approved=True),
                Asset("sleep", "LP01", "Sleeping", "sleep", periods=("evening",), approved=True),
            )],
        }))
        return load_manifest(path)

    def test_rare_weather_asset_requires_its_season_and_forecast(self):
        slot = Slot("08:00", "morning")
        special = replace(self.normal, id="fog", seasons=("autumn",), weather=("dense-fog",))
        library = self.manifest(self.original, special)
        for date, condition, expected in (("2026-11-30", "dense-fog", "fog"),
                ("2026-12-01", "dense-fog", "original"), ("2026-11-30", "rain", "original")):
            now = moment(date + "T08:00:00+01:00")
            forecast = Forecast(now, {date: condition})
            self.assertEqual(choose_next(slot, now, library, forecast=forecast).image.id, expected)

    def test_calendar_uses_prague_date_for_weekday_weekend_and_holidays(self):
        manifest = self.calendar_manifest({
            "weekday": [{"time": "00:30", "image": "original"}],
            "holiday": [{"time": "00:30", "image": "normal"}],
            "overrides": {},
        })
        for utc_time, expected in (
            ("2026-04-01T22:30:00+00:00", "original"),  # Thursday, April 2
            ("2026-04-02T22:30:00+00:00", "normal"),  # Good Friday
            ("2026-04-05T22:30:00+00:00", "normal"),  # Easter Monday
            ("2026-04-06T22:30:00+00:00", "original"),
            ("2026-04-10T22:30:00+00:00", "normal"),  # Saturday
            ("2026-12-22T23:30:00+00:00", "original"),
            ("2026-12-23T23:30:00+00:00", "normal"),  # Christmas Eve
        ):
            with self.subTest(utc_time=utc_time):
                self.assertEqual(self.journal.tick(manifest, moment(utc_time)).image_id, expected)

    def test_calendar_date_override_replaces_default_and_empty_override_skips_day(self):
        manifest = self.calendar_manifest({
            "weekday": [{"time": "08:00", "image": "original"}],
            "holiday": [],
            "overrides": {"2026-12-01": [{"time": "09:15", "image": "normal"}], "2026-12-02": []},
        }, slots=[{"time": "08:00", "period": "morning", "fixed_image": "original"}])
        self.assertEqual(tick(self.journal, manifest, 1).reason, "No scheduled slot")
        self.assertEqual(tick(self.journal, manifest, 1, "09:15").image_id, "normal")
        self.assertEqual(tick(self.journal, manifest, 2).reason, "No scheduled slot")
        self.assertEqual(tick(self.journal, manifest, 3).image_id, "original")

    def test_calendar_automatic_slots_use_legacy_period_and_bedtime_policies(self):
        manifest = self.calendar_manifest({
            "weekday": [{"time": "08:00", "image": "auto"}, {"time": "20:00", "image": "auto"}],
            "holiday": [], "overrides": {},
        }, slots=[{"time": "08:00", "period": "day", "fixed_image": "original"},
                  {"time": "20:00", "period": "evening", "bedtime": True}])
        day = next(asset for asset in manifest.assets if asset.id == "day")
        sleep = next(asset for asset in manifest.assets if asset.id == "sleep")
        manifest = replace(manifest, assets=(day, sleep, replace(self.original, periods=("morning",))))
        self.assertEqual(tick(self.journal, manifest, 1).image_id, "day")
        self.assertEqual(tick(self.journal, manifest, 1, "20:00").image_id, "sleep")

    def test_calendar_infers_period_at_a_new_time(self):
        manifest = self.calendar_manifest({
            "weekday": [{"time": "11:40", "image": "auto"}, {"time": "15:30", "image": "auto"}],
            "holiday": [], "overrides": {},
        })
        manifest = replace(manifest, assets=tuple(asset for asset in manifest.assets if asset.id in {"morning", "day"}))
        self.assertEqual(tick(self.journal, manifest, 1, "11:40").image_id, "morning")
        self.assertEqual(tick(self.journal, manifest, 1, "15:30").image_id, "day")

    def test_calendar_fixed_image_obeys_reveal_quiet_and_away(self):
        manifest = self.calendar_manifest({
            "weekday": [{"time": "08:00", "image": "normal"}, {"time": "20:00", "image": "normal"}],
            "holiday": [], "overrides": {},
        }, reveal_until="2026-12-01T09:00:00+01:00", reveal_pins={"2026-12-01T08:00": "original"},
            quiet=[["20:00", "07:00"]], away=[["2026-12-02T07:50:00+01:00", "2026-12-02T08:30:00+01:00"]])
        self.assertEqual(tick(self.journal, manifest, 1).image_id, "original")
        self.assertIn("Quiet period", tick(self.journal, manifest, 1, "20:00").reason)
        self.assertIn("Away period", tick(self.journal, manifest, 2).reason)
        self.assertEqual(tick(self.journal, manifest, 3).image_id, "normal")

    def test_reveal_pin_never_falls_back_to_a_variation(self):
        self.schedule = replace(
            self.schedule,
            reveal_until=moment("2026-12-02T02:00:00+01:00"),
            reveal_pins={"2026-12-01T08:00": "normal"},
        )
        result = tick(self.journal, self.manifest(self.normal), 1)
        self.assertEqual(result.action, "hold")
        self.assertEqual(result.history_count, 0)

    def test_manifest_requires_true_boolean_approval_to_select_asset(self):
        sample = Path(__file__).resolve().parents[1] / "examples/synthetic-v1.json"
        path = self.db.parent / "manifest.json"
        data = json.loads(sample.read_text())
        asset = data["assets"][0]
        data["assets"] = [asset]
        asset.pop("approved", None)
        for value in (None, False, "false", True):
            with self.subTest(approval=value):
                if value is not None:
                    asset["approved"] = value
                path.write_text(json.dumps(data))
                if isinstance(value, str):
                    with self.assertRaises(ValueError):
                        load_manifest(path)
                    continue
                library = load_manifest(path)
                choice = choose_next(Slot("08:00", "morning"),
                                     moment("2026-12-06T08:00:00+01:00"), library)
                self.assertEqual(choice.image is not None, value is True)

    def test_upgrades_history_and_retains_reason_after_restart(self):
        path = self.db.parent / "legacy.sqlite3"
        with sqlite3.connect(path) as legacy:
            legacy.execute("CREATE TABLE history (seq INTEGER PRIMARY KEY, slot_key TEXT UNIQUE, "
                           "image_id TEXT, painting_id TEXT, label TEXT)")
            legacy.execute("INSERT INTO history VALUES (1, 'older', 'old', 'LP01', 'Earlier')")
        with Journal(path) as journal:
            reason = tick(journal, self.manifest(self.original), 1).reason
        with Journal(path) as restarted:
            reasons = [row[0] for row in restarted.db.execute("SELECT reason FROM history ORDER BY seq")]
            self.assertEqual(reasons, [None, reason])

    def test_duplicate_tick_after_restart_keeps_one_history_entry(self):
        manifest = self.manifest(self.original)
        first = tick(self.journal, manifest, 1)
        self.assertEqual((first.image_id, first.history_count), ("original", 1))
        with Journal(self.db) as restarted:
            replay = tick(restarted, manifest, 1)
        self.assertEqual((replay.action, replay.history_count), ("duplicate", 1))

    def test_concurrent_retries_serialize_the_same_slot(self):
        manifest = self.manifest(self.original)

        def submit(_):
            with Journal(self.db) as client:
                return tick(client, manifest, 1).action

        with ThreadPoolExecutor(max_workers=4) as pool:
            actions = list(pool.map(submit, range(4)))
        self.assertEqual(Counter(actions), {"display": 1, "duplicate": 3})

    def test_back_is_bounded_and_next_scheduled_change_ends_browsing(self):
        self.schedule = replace(self.schedule, slots=(
            Slot("08:00", "morning", fixed_image="original"),
            Slot("13:00", "day", fixed_image="normal"),
            Slot("20:00", "evening", fixed_image="third"),
        ))
        third = replace(self.normal, id="third")
        manifest = self.manifest(self.original, self.normal, third)
        tick(self.journal, manifest, 1)
        tick(self.journal, manifest, 1, "13:00")
        self.assertEqual(self.journal.navigate("back").image_id, "original")
        self.assertEqual(self.journal.navigate("back").image_id, "original")
        evening = tick(self.journal, manifest, 1, "20:00")
        self.assertEqual((evening.image_id, evening.history_count), ("third", 3))
        self.assertEqual(self.journal.navigate("back").image_id, "normal")
        self.assertEqual(self.journal.navigate("current").image_id, "third")

    def test_slot_reselecting_scheduled_image_returns_from_browsing(self):
        tick(self.journal, self.manifest(self.original), 1)
        tick(self.journal, self.manifest(self.normal), 2)
        self.assertEqual(self.journal.navigate("back").image_id, "original")
        resumed = tick(self.journal, self.manifest(self.normal), 3)
        self.assertEqual((resumed.action, resumed.image_id, resumed.history_count),
                         ("current", "normal", 2))

    def test_quiet_slot_stays_processed_when_schedule_is_reloaded(self):
        manifest = self.manifest(self.original)
        quiet = replace(manifest, schedule=replace(self.schedule, quiet=(("07:00", "09:00"),)))
        self.assertEqual(tick(self.journal, quiet, 1).action, "hold")
        with Journal(self.db) as restarted:
            repeated = tick(restarted, manifest, 1)
        self.assertEqual((repeated.action, repeated.history_count), ("duplicate", 0))

    def test_recovering_at_next_slot_does_not_advance_missed_chapter_moments(self):
        self.schedule = replace(self.schedule, story_days={1: "sea"})
        stills = tuple(Asset(f"frame-{n}", "LP02", f"Frame {n}", "story", approved=True) for n in range(1, 4))
        manifest = self.manifest(*stills, chapters={"sea": tuple(asset.id for asset in stills)})
        first = tick(self.journal, manifest, 1)
        self.assertEqual((first.image_id, first.story_position), ("frame-1", "sea 1/3"))
        with Journal(self.db) as restarted:
            recovered = tick(restarted, manifest, 5)
            old_tick = tick(restarted, manifest, 2)
        self.assertEqual((recovered.image_id, recovered.story_position), ("frame-2", "sea 2/3"))
        self.assertEqual((old_tick.action, old_tick.story_position), ("duplicate", "sea 2/3"))

    def test_active_chapter_survives_away_and_manifest_changes(self):
        self.schedule = replace(
            self.schedule, story_days={1: "sea"},
            away=((moment("2026-12-02T00:00:00+01:00"), moment("2026-12-03T08:00:00+01:00")),),
        )
        stills = tuple(Asset(f"frame-{n}", "LP02", f"Frame {n}", "story", approved=True) for n in range(1, 4))
        first = self.manifest(*stills, chapters={"sea": ("frame-1", "frame-2", "frame-3")})
        updated = replace(first, version="v2", egg_target=1.0, chapters={"sea": ("frame-3", "frame-2")})
        tick(self.journal, first, 1)
        away = tick(self.journal, updated, 2)
        self.assertEqual((away.action, away.story_position), ("hold", "sea 1/3"))
        resumed = tick(self.journal, updated, 3)
        self.assertEqual((resumed.image_id, resumed.story_position, resumed.schedule_version),
                         ("frame-2", "sea 2/3", "v2"))
        self.assertEqual(tick(self.journal, updated, 4).image_id, "frame-3")

    def test_unavailable_next_chapter_image_holds_until_it_returns(self):
        self.schedule = replace(self.schedule, story_days={1: "sea"})
        first = Asset("first", "LP02", "First", "story", approved=True)
        second = Asset("second", "LP02", "Second", "story", approved=True)
        manifest = self.manifest(first, second, chapters={"sea": ("first", "second")})
        tick(self.journal, manifest, 1)
        reduced = replace(manifest, version="v2", assets=(first, replace(second, available=False)))
        hold = tick(self.journal, reduced, 2)
        self.assertEqual((hold.action, hold.image_id, hold.story_position), ("hold", "first", "sea 1/2"))
        restored = tick(self.journal, replace(manifest, version="v3"), 3)
        self.assertEqual((restored.action, restored.image_id, restored.story_position),
                         ("display", "second", "sea 2/2"))

    def test_fresh_matching_forecast_can_trigger_story_independently_of_weekday(self):
        self.schedule = replace(self.schedule, weather_chapter="sea")
        frames = (Asset("first", "LP02", "First", "story", approved=True), Asset("second", "LP02", "Second", "story", approved=True))
        forecast = Forecast(moment("2026-12-01T06:00:00+01:00"),
                            {"2026-12-01": "rain", "2026-12-02": "rain", "2026-12-03": "rain"})
        result = tick(self.journal, self.manifest(*frames, chapters={"sea": ("first", "second")}),
                      1, forecast=forecast)
        self.assertEqual(result.image_id, "first")
        self.assertIn("similar forecast", result.reason)

    def test_stale_forecast_falls_back_to_period_appropriate_neutral_assets(self):
        rainy = replace(self.normal, id="rainy", weather=("rain",))
        wrong_period = replace(self.normal, id="evening", periods=("evening",))
        unapproved = replace(self.normal, id="unapproved", approved=False)
        unavailable = replace(self.normal, id="unavailable", available=False)
        forecast = Forecast(moment("2026-11-30T14:00:00+01:00"), {"2026-12-01": "rain"})
        manifest = self.manifest(rainy, wrong_period, unapproved, unavailable)
        self.assertEqual(tick(self.journal, manifest, 1, forecast=forecast).action, "hold")
        with_neutral = replace(manifest, assets=(*manifest.assets, self.normal))
        self.assertEqual(tick(self.journal, with_neutral, 2, forecast=forecast).image_id, "normal")

    def test_bedtime_requires_sleeping_version_of_the_scheduled_painting(self):
        self.schedule = replace(self.schedule, slots=(
            Slot("08:00", "morning", fixed_image="original"), Slot("20:00", "evening", bedtime=True),
        ))
        sleep = Asset("sleep", "LP02", "Sleeping", "sleep", approved=True)
        manifest = self.manifest(self.original, sleep)
        tick(self.journal, manifest, 1)
        self.assertEqual(tick(self.journal, manifest, 1, "20:00").action, "hold")
        tick(self.journal, manifest, 2)
        eligible = replace(sleep, painting_id="LP01")
        self.assertEqual(tick(self.journal, self.manifest(self.original, eligible), 2, "20:00").image_id, "sleep")

    def test_quiet_time_uses_configured_local_zone(self):
        self.schedule = replace(self.schedule, quiet=(("20:00", "08:00"),), slots=(
            Slot("07:00", "morning"), Slot("08:00", "morning"),
        ))
        manifest = self.manifest(self.normal)
        hold = self.journal.tick(manifest, moment("2026-12-01T06:00:00+00:00"))
        self.assertEqual((hold.action, hold.history_count), ("hold", 0))
        opening = self.journal.tick(manifest, moment("2026-12-01T07:00:00+00:00"))
        self.assertEqual((opening.action, opening.image_id), ("display", "normal"))

    def test_egg_target_changes_frequency_when_both_groups_are_available(self):
        egg = replace(self.normal, id="egg", egg=True)
        manifest = self.manifest(self.normal, egg)
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        rates = []
        for target in (0.2, 0.7):
            rng = random.Random(901)
            tested = replace(manifest, egg_target=target)
            with Journal(Path(scratch.name) / f"{target}.sqlite3") as journal:
                start = moment("2026-01-01T08:00:00+01:00")
                images = [journal.tick(tested, (start + timedelta(days=n)).replace(tzinfo=None).replace(
                    tzinfo=self.schedule.zone), rng=rng).image_id for n in range(500)]
            rates.append(images.count("egg") / len(images))
        self.assertTrue(0.15 < rates[0] < 0.25, rates)
        self.assertTrue(0.65 < rates[1] < 0.75, rates)

    def test_persona_weights_use_the_mean_for_multiple_personas(self):
        shared = replace(self.normal, id="shared", personas=("Lime", "Amber"))
        solo = replace(self.normal, id="solo", personas=("Maris",))
        counts = Counter()
        rng = random.Random(102)
        manifest = self.manifest(shared, solo, persona_preferences={"Lime": "more", "Amber": "less"})
        for _ in range(1000):
            choice = choose_next(Slot("08:00", "morning"), moment("2026-12-01T08:00:00+01:00"),
                                 manifest, rng=rng)
            counts[choice.image.id] += 1
        self.assertTrue(490 < counts["shared"] < 610, counts)
