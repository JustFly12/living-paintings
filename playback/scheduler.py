"""Local playback selection and a transactional SQLite journal."""

from __future__ import annotations

import json
import random
import sqlite3
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


@dataclass(frozen=True)
class Asset:
    id: str
    painting_id: str
    label: str
    kind: str
    periods: tuple[str, ...] = ()
    weather: tuple[str, ...] = ()
    personas: tuple[str, ...] = ()
    egg: bool = False
    approved: bool = False
    available: bool = True
    seasons: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if type(self.approved) is not bool or type(self.available) is not bool:
            raise ValueError("Asset approval and availability must use JSON booleans")


@dataclass(frozen=True)
class Slot:
    time: str
    period: str
    bedtime: bool = False
    fixed_image: str | None = None
    weekdays: tuple[int, ...] = tuple(range(7))


@dataclass(frozen=True)
class CalendarSlot:
    time: str
    image: str


@dataclass(frozen=True)
class Calendar:
    weekday: tuple[CalendarSlot, ...]
    holiday: tuple[CalendarSlot, ...]
    overrides: dict[str, tuple[CalendarSlot, ...]]

    def slots_on(self, day: date) -> tuple[CalendarSlot, ...]:
        key = day.isoformat()
        if key in self.overrides:
            return self.overrides[key]
        return self.holiday if day.weekday() >= 5 or is_czech_holiday(day) else self.weekday


@dataclass(frozen=True)
class Schedule:
    timezone: str
    slots: tuple[Slot, ...]
    reveal_until: datetime | None = None
    reveal_pins: dict[str, str] = field(default_factory=dict)
    quiet: tuple[tuple[str, str], ...] = ()
    away: tuple[tuple[datetime, datetime], ...] = ()
    story_days: dict[int, str] = field(default_factory=dict)
    weather_chapter: str | None = None
    weather_max_age_hours: float = 6
    calendar: Calendar | None = None

    @property
    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    def slot_at(self, local: datetime) -> Slot | None:
        time = local.strftime("%H:%M")
        legacy = next((slot for slot in self.slots
                       if slot.time == time and local.weekday() in slot.weekdays), None)
        if self.calendar is None:
            return legacy
        entry = next((slot for slot in self.calendar.slots_on(local.date()) if slot.time == time), None)
        if entry is None:
            return None
        if entry.image == "auto" and legacy is not None:
            return replace(legacy, fixed_image=None)
        period = "morning" if local.hour < 12 else "day" if local.hour < 18 else "evening"
        return Slot(time, period, fixed_image=None if entry.image == "auto" else entry.image)


FIXED_CZECH_HOLIDAYS = {
    (1, 1), (5, 1), (5, 8), (7, 5), (7, 6), (9, 28), (10, 28), (11, 17),
    (12, 24), (12, 25), (12, 26),
}


def is_czech_holiday(day: date) -> bool:
    if (day.month, day.day) in FIXED_CZECH_HOLIDAYS:
        return True
    # Meeus/Jones/Butcher Gregorian Easter calculation.
    year = day.year
    metonic = year % 19
    century, within_century = divmod(year, 100)
    century_leaps, century_remainder = divmod(century, 4)
    moon_correction = (century - (century + 8) // 25 + 1) // 3
    epact = (19 * metonic + century - century_leaps - moon_correction + 15) % 30
    year_leaps, year_remainder = divmod(within_century, 4)
    sunday_offset = (32 + 2 * century_remainder + 2 * year_leaps - epact - year_remainder) % 7
    correction = (metonic + 11 * epact + 22 * sunday_offset) // 451
    month, day_index = divmod(epact + sunday_offset - 7 * correction + 114, 31)
    easter = date(year, month, day_index + 1)
    return (day - easter).days in (-2, 1)


@dataclass(frozen=True)
class Manifest:
    version: str
    schedule: Schedule
    assets: tuple[Asset, ...]
    chapters: dict[str, tuple[str, ...]] = field(default_factory=dict)
    egg_target: float = 0.2
    persona_preferences: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Forecast:
    fetched_at: datetime
    by_day: dict[str, str]


@dataclass(frozen=True)
class ChapterProgress:
    id: str
    frames: tuple[str, ...]
    shown: int = 0

    @property
    def finished(self) -> bool:
        return self.shown == len(self.frames)


@dataclass(frozen=True)
class PlaybackState:
    current_painting: str | None = None
    recent_images: tuple[str, ...] = ()
    chapter: ChapterProgress | None = None
    completed_chapters: tuple[str, ...] = ()


@dataclass(frozen=True)
class Choice:
    image: Asset | None
    reason: str
    chapter: ChapterProgress | None = None


@dataclass(frozen=True)
class Result:
    local_time: str
    schedule_version: str | None
    action: str
    image_id: str | None
    display: str | None
    reason: str
    story_position: str
    history_count: int


def parse_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("Timestamps must include a UTC offset")
    return parsed


def load_manifest(path: Path) -> Manifest:
    data = json.loads(path.read_text())
    settings = data["schedule"]
    calendar = None
    if "calendar" in settings:
        if settings["timezone"] != "Europe/Prague":
            raise ValueError("The editable calendar requires the Europe/Prague timezone")
        entries = settings["calendar"]
        calendar = Calendar(
            tuple(CalendarSlot(**slot) for slot in entries["weekday"]),
            tuple(CalendarSlot(**slot) for slot in entries["holiday"]),
            {day: tuple(CalendarSlot(**slot) for slot in slots)
             for day, slots in entries["overrides"].items()},
        )
    schedule = Schedule(
        timezone=settings["timezone"],
        slots=tuple(Slot(**slot) for slot in settings["slots"]),
        reveal_until=parse_timestamp(settings["reveal_until"]) if "reveal_until" in settings else None,
        reveal_pins=settings.get("reveal_pins", {}),
        quiet=tuple(tuple(pair) for pair in settings.get("quiet", [])),
        away=tuple(tuple(parse_timestamp(value) for value in pair)
                   for pair in settings.get("away", [])),
        story_days={int(day): chapter for day, chapter in settings.get("story_days", {}).items()},
        weather_chapter=settings.get("weather_chapter"),
        weather_max_age_hours=settings.get("weather_max_age_hours", 6),
        calendar=calendar,
    )
    assets = tuple(Asset(**asset) for asset in data["assets"])
    manifest = Manifest(
        data["version"], schedule, assets,
        {chapter: tuple(frames) for chapter, frames in data.get("chapters", {}).items()},
        data.get("egg_target", 0.2), data.get("persona_preferences", {}),
    )
    if not 0 <= manifest.egg_target <= 1:
        raise ValueError("egg_target must be between 0 and 1")
    if set(manifest.persona_preferences.values()) - PERSONA_WEIGHTS.keys():
        raise ValueError("Persona preferences must be less, normal, or more")
    if len({asset.id for asset in assets}) != len(assets):
        raise ValueError("Image IDs must be unique")
    return manifest


def load_forecast(path: Path) -> Forecast:
    data = json.loads(path.read_text())
    return Forecast(parse_timestamp(data["fetched_at"]), data["by_day"])


def forecast_at(forecast: Forecast | None, now: datetime, max_age: float) -> tuple[dict[str, str], str]:
    if forecast is None:
        return {}, "forecast unavailable"
    age = now.timestamp() - forecast.fetched_at.timestamp()
    if age < 0 or age > max_age * 3600:
        return {}, "forecast is stale or dated ahead"
    return forecast.by_day, "no matching weather image"


PERSONA_WEIGHTS = {"less": 0.5, "normal": 1.0, "more": 2.0}


def persona_weight(asset: Asset, preferences: dict[str, str]) -> float:
    personas = set(asset.personas)
    if not personas:
        return 1.0
    return sum(PERSONA_WEIGHTS[preferences.get(persona, "normal")] for persona in personas) / len(personas)


def choose_next(
    slot: Slot,
    now: datetime,
    library: Manifest,
    playback_state: PlaybackState = PlaybackState(),
    forecast: Forecast | None = None,
    rng: random.Random | None = None,
) -> Choice:
    """Choose an asset or a hold for one permitted local slot without writing state."""
    rng = rng if rng is not None else random.Random()
    schedule = library.schedule
    now = now.astimezone(schedule.zone)
    key = now.strftime("%Y-%m-%dT%H:%M")
    eligible = {asset.id: asset for asset in library.assets if asset.approved and asset.available}
    if schedule.reveal_until is not None and now.timestamp() < schedule.reveal_until.timestamp():
        original = eligible.get(schedule.reveal_pins.get(key))
        if original is not None and original.kind == "original":
            return Choice(original, "Pinned reveal original")
        return Choice(None, "Reveal in progress; no eligible original is pinned for this slot")

    if slot.fixed_image is not None:
        image = eligible.get(slot.fixed_image)
        return Choice(image, "Fixed slot" if image else "Fixed image unavailable or unapproved")

    weather_days, fallback = forecast_at(forecast, now, schedule.weather_max_age_hours)
    date = now.date()
    season = ("winter", "spring", "summer", "autumn")[(now.month % 12) // 3]
    weather = weather_days.get(date.isoformat())

    if slot.bedtime:
        sleeping = [
            asset for asset in eligible.values()
            if asset.kind == "sleep" and asset.painting_id == playback_state.current_painting
            and (not asset.periods or slot.period in asset.periods)
            and (not asset.seasons or season in asset.seasons)
            and (not asset.weather or weather in asset.weather)
        ]
        if sleeping:
            return Choice(rng.choice(sleeping), "Sleeping version of the current scheduled painting")
        return Choice(None, "Current scheduled painting has no eligible sleeping version")

    chapter = playback_state.chapter
    chapter_reason = "Continuing active chapter"
    if chapter is None:
        chapter_id = schedule.story_days.get(now.weekday())
        chapter_reason = "Designated story day"
        if chapter_id is None and weather and schedule.weather_chapter:
            if all(weather_days.get((date + timedelta(days=offset)).isoformat()) == weather
                   for offset in (1, 2)):
                chapter_id = schedule.weather_chapter
                chapter_reason = "Story triggered by three days of similar forecast"
        if chapter_id not in playback_state.completed_chapters and library.chapters.get(chapter_id):
            chapter = ChapterProgress(chapter_id, library.chapters[chapter_id])
    if chapter is not None:
        image = eligible.get(chapter.frames[chapter.shown])
        if image is None or image.kind != "story":
            return Choice(None, "Next chapter image unavailable or unapproved", chapter)
        progress = replace(chapter, shown=chapter.shown + 1)
        return Choice(image, f"{chapter_reason}; moment {progress.shown}/{len(chapter.frames)}", progress)

    normal = [
        asset for asset in eligible.values()
        if asset.kind in ("original", "variation") and (not asset.periods or slot.period in asset.periods)
        and (not asset.seasons or season in asset.seasons)
    ]
    matching = [asset for asset in normal if weather and weather in asset.weather]
    candidates = matching or [asset for asset in normal if not asset.weather]
    reason = f"Matches forecast ({weather})" if matching else f"Neutral fallback ({fallback})"
    if not candidates:
        return Choice(None, f"No eligible image for this time of day ({fallback})")
    egg = [asset for asset in candidates if asset.egg]
    ordinary = [asset for asset in candidates if not asset.egg]
    if egg and ordinary:
        picked_egg = rng.random() < library.egg_target
        candidates = egg if picked_egg else ordinary
        reason += f"; {'Easter egg' if picked_egg else 'ordinary'} pool (target {library.egg_target:.0%})"
    weights = [
        persona_weight(asset, library.persona_preferences)
        / (1 + playback_state.recent_images.count(asset.id))
        for asset in candidates
    ]
    return Choice(rng.choices(candidates, weights=weights, k=1)[0],
                  f"{reason}; weighted by persona preferences and recent displays")


def contains_time(start: str, end: str, time: str) -> bool:
    if start < end:
        return start <= time < end
    return time >= start or time < end


class Journal:
    def __init__(self, path: Path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS history (
                seq INTEGER PRIMARY KEY,
                slot_key TEXT NOT NULL UNIQUE,
                image_id TEXT NOT NULL,
                painting_id TEXT NOT NULL,
                label TEXT NOT NULL,
                reason TEXT
            );
            CREATE TABLE IF NOT EXISTS playback (
                singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                version TEXT,
                last_slot TEXT,
                current_seq INTEGER,
                browse_seq INTEGER,
                chapter TEXT,
                completed_chapters TEXT NOT NULL DEFAULT '[]'
            );
            INSERT OR IGNORE INTO playback (singleton) VALUES (1);
        """)
        # Older journals predate reason capture. Preserve their history as recorded.
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            columns = {row["name"] for row in self.db.execute("PRAGMA table_info(history)")}
            if "reason" not in columns:
                self.db.execute("ALTER TABLE history ADD COLUMN reason TEXT")

    def __enter__(self) -> Journal:
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self) -> None:
        self.db.close()

    def _state(self) -> sqlite3.Row:
        return self.db.execute("SELECT * FROM playback").fetchone()

    def _result(self, action: str, reason: str, now: datetime | None = None) -> Result:
        state = self._state()
        display = self.db.execute("SELECT * FROM history WHERE seq = ?",
                                  (state["browse_seq"] or state["current_seq"],)).fetchone()
        chapter = json.loads(state["chapter"]) if state["chapter"] else None
        position = f"{chapter['id']} {chapter['shown']}/{len(chapter['frames'])}" if chapter else ""
        count = self.db.execute("SELECT COUNT(*) FROM history").fetchone()[0]
        return Result(now.isoformat(timespec="minutes") if now else "", state["version"], action,
                      display["image_id"] if display else None, display["label"] if display else None,
                      reason, position, count)

    def tick(
        self, manifest: Manifest, now: datetime, forecast: Forecast | None = None,
        rng: random.Random | None = None,
    ) -> Result:
        if now.utcoffset() is None:
            raise ValueError("Clock time must include a UTC offset")
        schedule = manifest.schedule
        local = now.astimezone(schedule.zone).replace(second=0, microsecond=0)
        time = local.strftime("%H:%M")
        key = local.strftime("%Y-%m-%dT%H:%M")
        slot = schedule.slot_at(local)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            state = self._state()
            if slot and state["last_slot"] and key <= state["last_slot"]:
                return self._result("duplicate", "Slot already processed or older than the journal", local)
            self.db.execute("UPDATE playback SET version = ?", (manifest.version,))
            if slot is not None:
                self.db.execute("UPDATE playback SET last_slot = ?", (key,))
            at = local.timestamp()
            if any(start.timestamp() <= at < end.timestamp() for start, end in schedule.away):
                return self._result("hold", "Away period; playback paused", local)
            if any(contains_time(start, end, time) for start, end in schedule.quiet):
                return self._result("hold", "Quiet period; playback paused", local)
            if slot is None:
                return self._result("hold", "No scheduled slot", local)
            recent = self.db.execute("SELECT * FROM history ORDER BY seq DESC LIMIT 5").fetchall()
            record = json.loads(state["chapter"]) if state["chapter"] else None
            chapter = (ChapterProgress(record["id"], tuple(record["frames"]), record["shown"])
                       if record and record["shown"] < len(record["frames"]) else None)
            completed = tuple(json.loads(state["completed_chapters"]))
            current = recent[0] if recent else None
            playback = PlaybackState(current["painting_id"] if current else None,
                                     tuple(row["image_id"] for row in recent), chapter, completed)
            choice = choose_next(slot, local, manifest, playback, forecast, rng)
            if choice.chapter:
                progress = choice.chapter
                self.db.execute(
                    "UPDATE playback SET chapter = ?, completed_chapters = ?",
                    (json.dumps({"id": progress.id, "frames": progress.frames, "shown": progress.shown}),
                     json.dumps((*completed, progress.id) if progress.finished else completed)),
                )
            image = choice.image
            if image is None:
                return self._result("hold", choice.reason, local)
            if current and current["image_id"] == image.id:
                if state["browse_seq"] is not None:
                    self.db.execute("UPDATE playback SET browse_seq = NULL")
                    return self._result("current", f"{choice.reason}; returned from browsing", local)
                return self._result("hold", f"{choice.reason}; image already scheduled", local)
            stored = self.db.execute(
                "INSERT INTO history (slot_key, image_id, painting_id, label, reason) VALUES (?, ?, ?, ?, ?)",
                (key, image.id, image.painting_id, image.label, choice.reason),
            )
            self.db.execute("UPDATE playback SET current_seq = ?, browse_seq = NULL", (stored.lastrowid,))
            return self._result("display", choice.reason, local)

    def navigate(self, direction: str) -> Result:
        if direction not in ("back", "current"):
            raise ValueError("Use back or current")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            state = self._state()
            if state["current_seq"] is None:
                return self._result("hold", "Nothing has been shown yet")
            if direction == "current":
                self.db.execute("UPDATE playback SET browse_seq = NULL")
                return self._result("current", "Return to the current scheduled image")
            seq = state["browse_seq"] or state["current_seq"]
            older = self.db.execute("SELECT MAX(seq) FROM history WHERE seq < ?", (seq,)).fetchone()[0]
            if older is None:
                return self._result("hold", "Already at the oldest displayed image")
            self.db.execute("UPDATE playback SET browse_seq = ?", (older,))
            return self._result("back", "Browse one previously displayed image")
