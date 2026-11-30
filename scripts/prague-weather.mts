import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const seasons = ["winter", "spring", "summer", "autumn"] as const;
const dayparts = ["night", "morning", "afternoon", "evening"] as const;
const skyStates = ["noSignificantCloud", "fewOrScattered", "broken", "overcast", "obscuredOrUnknown"] as const;
const events = [
  "rainOrDrizzle", "mist", "fog", "denseFog", "snow", "heavySnow", "thunderstorm",
  "thunderstormOrVicinity", "heavyThunderstormRain", "strongWind",
] as const;

type Season = typeof seasons[number];
type Event = typeof events[number];
type Sky = typeof skyStates[number];
type Observation = { sky: Sky; events: Set<Event> };
type Day = { season: Season; expected: number; reports: number; events: Set<Event> };

const directory = process.argv[2];
if (!directory) throw new Error("Usage: node scripts/prague-weather.mts NOAA_GZIP_DIRECTORY");

const localClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Prague",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function readObservation(line: string, timestamp: string): Observation {
  const remark = /REMMET(\d{3})/.exec(line);
  if (!remark) throw new Error(`Missing ISD METAR remark at ${timestamp}`);
  const start = remark.index + remark[0].length;
  const message = line.slice(start, start + Number(remark[1]));
  const report = /^METAR (?:COR )?LKPR (\d{6})Z (.*)$/.exec(message);
  if (!report || report[1] !== timestamp.slice(6)) {
    throw new Error(`Unexpected METAR site or timestamp at ${timestamp}: ${message}`);
  }
  // The observed weather, visibility and clouds precede temperature and dew point.
  // Recent weather and the landing trend follow it.
  const tokens = report[2].trim().split(/\s+/);
  const temperature = tokens.findIndex((token) => /^(?:M?\d{2}|\/\/)\/(?:M?\d{2}|\/\/)$/.test(token));
  if (temperature === -1) throw new Error(`Missing METAR temperature group at ${timestamp}`);
  const conditions = tokens.slice(0, temperature);
  const weather = conditions.filter((token) =>
    /^(?:[+-]|VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS){0,3}$/.test(token));
  const observed = weather.filter((token) => !token.startsWith("VC"));
  const saw = (pattern: RegExp) => observed.some((token) => pattern.test(token));
  const visibility = conditions.find((token) => /^\d{4}(?:NDV)?$/.test(token));
  const fog = saw(/FG$/);
  const wind = conditions.map((token) => /^(?:\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT$/.exec(token)).find(Boolean);
  const flags: Record<Event, boolean> = {
    rainOrDrizzle: saw(/RA|DZ/),
    mist: saw(/^BR$/),
    fog,
    denseFog: fog && visibility !== undefined && Number(visibility.slice(0, 4)) < 200,
    snow: saw(/^(?![+-]?(?:DR|BL))[A-Z+-]*SN/),
    heavySnow: saw(/^\+(?:SH|TS)?SN$/),
    thunderstorm: saw(/^[+-]?TS/),
    thunderstormOrVicinity: weather.some((token) => /^(?:[+-]|VC)?TS/.test(token)),
    heavyThunderstormRain: saw(/^\+TSRA/),
    strongWind: wind !== undefined && Math.max(Number(wind[1]), Number(wind[2] ?? 0)) >= 34,
  };
  let sky: Sky = "obscuredOrUnknown";
  if (conditions.some((token) => /^VV/.test(token))) sky = "obscuredOrUnknown";
  else if (conditions.some((token) => /^OVC/.test(token))) sky = "overcast";
  else if (conditions.some((token) => /^BKN/.test(token))) sky = "broken";
  else if (conditions.some((token) => /^(?:SCT|FEW)/.test(token))) sky = "fewOrScattered";
  else if (conditions.some((token) => /^(?:CAVOK|NSC|NCD|SKC|CLR)$/.test(token))) sky = "noSignificantCloud";

  return { sky, events: new Set(events.filter((event) => flags[event])) };
}

function counts(keys: readonly string[]) {
  return Object.fromEntries(keys.map((key) => [key, 0]));
}

const groups = new Map<string, { expected: number; reports: number; counts: Record<string, number> }>();
function group(name: string) {
  if (!groups.has(name)) groups.set(name, { expected: 0, reports: 0, counts: counts([...skyStates, ...events]) });
  return groups.get(name)!;
}

const archive = new Map<string, Observation>();
for (let year = 2014; year <= 2024; year++) {
  const file = join(directory, `115180-99999-${year}.gz`);
  for (const line of gunzipSync(readFileSync(file)).toString("ascii").split("\n")) {
    if (line.slice(41, 46) !== "FM-15") continue;
    const timestamp = line.slice(15, 27);
    if (!/\d{10}(?:00|30)$/.test(timestamp)) continue;
    if (archive.has(timestamp)) throw new Error(`Duplicate scheduled observation at ${timestamp}`);
    archive.set(timestamp, readObservation(line, timestamp));
  }
}

const days = new Map<string, Day>();
const halfHourMs = 30 * 60 * 1000;
const start = Date.parse("2014-12-31T23:00:00Z");
const end = Date.parse("2024-12-31T23:00:00Z");
for (let at = start; at < end; at += halfHourMs) {
  const [date, time] = localClock.format(at).split(" ");
  const month = Number(date.slice(5, 7));
  const season = seasons[Math.floor((month % 12) / 3)];
  const hour = Number(time.slice(0, 2));
  const daypart = hour < 6 || hour >= 22 ? dayparts[0] : hour < 12 ? dayparts[1] : hour < 18 ? dayparts[2] : dayparts[3];
  if (!days.has(date)) days.set(date, { season, expected: 0, reports: 0, events: new Set() });
  const day = days.get(date)!;
  day.expected += 1;
  const observation = archive.get(new Date(at).toISOString().slice(0, 16).replace(/[-T:]/g, ""));
  if (observation) {
    day.reports += 1;
    for (const event of observation.events) day.events.add(event);
  }

  const names = ["all", season, daypart, `${season} ${daypart}`, date.slice(0, 4)];
  if (["08:00", "13:00", "20:00"].includes(time)) names.push(time, `${season} ${time}`);
  for (const name of names) {
    const bucket = group(name);
    bucket.expected += 1;
    if (!observation) continue;
    bucket.reports += 1;
    bucket.counts[observation.sky] += 1;
    for (const event of observation.events) bucket.counts[event] += 1;
  }
}

const daily = Object.fromEntries(["all", ...seasons].map((name) => [
  name, { eligibleDays: 0, counts: counts(events) },
]));
for (const day of days.values()) {
  if (day.reports / day.expected < 0.9) continue;
  for (const name of ["all", day.season]) {
    daily[name].eligibleDays += 1;
    for (const event of day.events) daily[name].counts[event] += 1;
  }
}

console.log(JSON.stringify({
  station: "Praha/Ruzyně (LKPR / 115180-99999)",
  period: "2015–2024, Europe/Prague",
  calendarDays: days.size,
  halfHours: Object.fromEntries(groups),
  localDays: daily,
}, null, 2));
