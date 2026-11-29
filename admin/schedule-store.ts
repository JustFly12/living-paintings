import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { object, string } from '../snapshot/manifest.mts';

export type Slot = { time: string; image: string };
export type ScheduleConfig = { weekday: Slot[]; holiday: Slot[]; overrides: Record<string, Slot[]> };

const datePattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const clockPattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const dayMS = 86_400_000;
const scheduleFile = 'schedule.sqlite3';
const defaultTimes = ['08:00', '13:00', '20:00'];
const pragueCalendar = new Intl.DateTimeFormat('en', {
  timeZone: 'Europe/Prague', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit',
});

// Czech state and other holidays, Act 245/2000 Coll. §§ 1–2 (current rules).
// https://e-sbirka.gov.cz/sb/2000/245
const fixedHolidays = new Set([
  '01-01', '05-01', '05-08', '07-05', '07-06', '09-28', '10-28', '11-17',
  '12-24', '12-25', '12-26',
]);

export function todayPrague(): string {
  const parts = Object.fromEntries(pragueCalendar.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
}

function atMidnightUTC(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function validDate(date: string): boolean {
  if (typeof date !== 'string' || date.length !== 10 || !datePattern.test(date) || date.startsWith('0000')) {
    return false;
  }
  const parsed = atMidnightUTC(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function easterSunday(year: number): number {
  // Meeus/Jones/Butcher Gregorian computus.
  const goldenYear = year % 19;
  const century = Math.floor(year / 100);
  const yearOfCentury = year % 100;
  const solarCorrection = Math.floor(century / 4);
  const lunarCorrection = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const epact = (19 * goldenYear + century - solarCorrection - lunarCorrection + 15) % 30;
  const weekdayCorrection = (32 + 2 * (century % 4) + 2 * Math.floor(yearOfCentury / 4) - epact - yearOfCentury % 4) % 7;
  const weekCorrection = Math.floor((goldenYear + 11 * epact + 22 * weekdayCorrection) / 451);
  const dateCode = epact + weekdayCorrection - 7 * weekCorrection + 114;
  const month = String(Math.floor(dateCode / 31)).padStart(2, '0');
  const day = String(dateCode % 31 + 1).padStart(2, '0');
  return atMidnightUTC(`${String(year).padStart(4, '0')}-${month}-${day}`).getTime();
}

export function dayKind(date: string): 'weekday' | 'holiday' {
  if (!validDate(date)) throw new Error('Invalid schedule date');
  const localDay = atMidnightUTC(date);
  const weekday = localDay.getUTCDay();
  if (weekday === 0 || weekday === 6 || fixedHolidays.has(date.slice(5))) return 'holiday';

  const daysFromEaster = (localDay.getTime() - easterSunday(localDay.getUTCFullYear())) / dayMS;
  return daysFromEaster === -2 || daysFromEaster === 1 ? 'holiday' : 'weekday';
}

function defaultConfig(): ScheduleConfig {
  const slots = () => defaultTimes.map(time => ({ time, image: 'auto' }));
  return { weekday: slots(), holiday: slots(), overrides: {} };
}

function sortedSlots(value: unknown): Slot[] {
  if (!Array.isArray(value)) throw new Error('Schedule slots must be an array');
  const used = new Set<string>();
  return value.map(item => {
    const { time, image } = object(item, 'schedule slot', ['time', 'image']);
    if (typeof time !== 'string' || time.length !== 5 || !clockPattern.test(time)) {
      throw new Error('Schedule time must use HH:MM');
    }
    if (used.has(time)) throw new Error(`Duplicate schedule time ${time}`);
    used.add(time);
    return { time, image: string(image, 'Schedule image') };
  }).sort((first, second) => first.time.localeCompare(second.time));
}

function normalize(value: unknown): ScheduleConfig {
  const { weekday, holiday, overrides } = object(value, 'schedule', ['weekday', 'holiday', 'overrides']);
  const dates = object(overrides, 'schedule overrides');
  return {
    weekday: sortedSlots(weekday),
    holiday: sortedSlots(holiday),
    overrides: Object.fromEntries(Object.keys(dates).sort().map(date => {
      if (!validDate(date)) throw new Error('Invalid schedule override date');
      return [date, sortedSlots(dates[date])];
    })),
  };
}

function readSchedule(db: DatabaseSync): ScheduleConfig {
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schedule'").get();
  if (!table) return defaultConfig();
  const row = db.prepare('SELECT config FROM schedule WHERE id = 1').get();
  return row ? normalize(JSON.parse(String(row.config))) : defaultConfig();
}

export function loadSchedule(privateDir: string): ScheduleConfig {
  const path = join(privateDir, scheduleFile);
  if (!existsSync(path)) return defaultConfig();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return readSchedule(db);
  } finally {
    db.close();
  }
}

export function scheduleVersion(config: ScheduleConfig): string {
  return createHash('sha256').update(JSON.stringify(normalize(config))).digest('hex');
}

export function saveSchedule(
  privateDir: string, date: string, scope: 'weekday' | 'holiday' | 'day' | 'reset',
  slots: Slot[], expectedVersion: string,
): boolean {
  if (!validDate(date)) throw new Error('Invalid schedule date');
  const nextSlots = sortedSlots(slots);
  mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  const path = join(privateDir, scheduleFile);
  // Set private permissions when the SQLite file is first created.
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    // Acquire the SQLite write lock before reading the version used for comparison.
    db.exec('BEGIN IMMEDIATE');
    const config = readSchedule(db);
    if (scheduleVersion(config) !== expectedVersion) {
      db.exec('ROLLBACK');
      return false;
    }
    switch (scope) {
      case 'weekday':
      case 'holiday':
        config[scope] = nextSlots;
        break;
      case 'day':
        config.overrides[date] = nextSlots;
        break;
      case 'reset':
        delete config.overrides[date];
        break;
      default:
        throw new Error('Invalid schedule edit scope');
    }
    db.exec('CREATE TABLE IF NOT EXISTS schedule (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL)');
    db.prepare('INSERT INTO schedule VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config')
      .run(JSON.stringify(config));
    db.exec('COMMIT');
    return true;
  } finally {
    // Closing the connection rolls back any transaction interrupted by an error.
    db.close();
  }
}
