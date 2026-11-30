export type JsonObject = Record<string, unknown>;
type Kind = 'original' | 'variation' | 'sleep' | 'story';
export type Asset = JsonObject & { id: string; painting_id: string; kind: Kind };
const assetKinds = new Set<unknown>(['original', 'variation', 'sleep', 'story']);
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function object(value: unknown, label: string, keys?: string[]): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  if (keys) {
    const extra = Object.keys(value).find(key => !keys.includes(key));
    if (extra !== undefined) throw new Error(`Unknown ${label} field ${extra}`);
  }
  return value as JsonObject;
}

function defaultField(value: JsonObject, key: string, fallback: JsonObject | unknown[]): unknown {
  return Object.hasOwn(value, key) ? value[key] : fallback;
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
}

export function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be a nonempty string`);
  return value;
}

function wallTime(value: unknown, label: string): string {
  const text = string(value, label);
  if (text.length !== 5 || !clock.test(text)) throw new Error(`${label} must use HH:MM`);
  return text;
}

function calendarDate(text: string): boolean {
  const [year, month, day] = text.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function timestamp(value: unknown, label: string) {
  const text = string(value, label);
  const match = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]{3}(?:[0-9]{3})?)?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(text);
  if (!match || match[0] !== text || !calendarDate(match[1])) {
    throw new Error(`${label} must be a valid timestamp with a UTC offset`);
  }
}

function weekday(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 6;
}

function validateAsset(value: unknown): Asset {
  const asset = object(value, 'asset', [
    'id', 'painting_id', 'label', 'kind', 'periods', 'seasons', 'weather', 'personas', 'egg', 'approved', 'available',
  ]);
  const id = string(asset.id, 'asset ID');
  string(asset.painting_id, `painting ID for ${id}`);
  string(asset.label, `label for ${id}`);
  if (!assetKinds.has(asset.kind)) throw new Error(`Unknown kind for ${id}`);
  for (const key of ['egg', 'approved', 'available']) {
    if (Object.hasOwn(asset, key) && typeof asset[key] !== 'boolean') {
      throw new Error(`${key} for ${id} must be a JSON boolean`);
    }
  }
  for (const key of ['periods', 'seasons', 'weather', 'personas']) {
    if (Object.hasOwn(asset, key)) {
      const label = `${key} for ${id}`;
      for (const text of array(asset[key], label)) string(text, label);
    }
  }
  if (asset.available === false) throw new Error(`Asset ${id} is unavailable`);
  if (asset.approved === false) throw new Error(`Asset ${id} has approved set to false`);
  return asset as Asset;
}

function validateCalendar(value: unknown, assets: Map<string, Asset>) {
  const calendar = object(value, 'calendar', ['weekday', 'holiday', 'overrides']);
  const slots = (value: unknown, label: string) => {
    const times = new Set<string>();
    for (const entry of array(value, label)) {
      const slot = object(entry, `${label} slot`, ['time', 'image']);
      const time = wallTime(slot.time, `${label} slot time`);
      if (times.has(time)) throw new Error(`Duplicate ${label} slot time ${time}`);
      times.add(time);
      const image = string(slot.image, `${label} slot image`);
      if (image !== 'auto' && !assets.has(image)) {
        throw new Error(`${label} slot ${time} references unknown image ${image}`);
      }
    }
  };
  slots(calendar.weekday, 'calendar weekday');
  slots(calendar.holiday, 'calendar holiday');
  for (const [date, value] of Object.entries(object(calendar.overrides, 'calendar overrides'))) {
    if (date.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !calendarDate(date)) {
      throw new Error(`Invalid calendar override date ${date}`);
    }
    slots(value, `calendar override ${date}`);
  }
}

function validateSchedule(settings: unknown, assets: Map<string, Asset>, chapters: Set<string>) {
  const schedule = object(settings, 'schedule', [
    'timezone', 'slots', 'reveal_until', 'reveal_pins', 'quiet', 'away', 'story_days',
    'weather_chapter', 'weather_max_age_hours', 'calendar',
  ]);
  const zone = string(schedule.timezone, 'schedule timezone');
  try {
    // ICU accepts offsets and folds case. The scheduler opens a named zone.
    if (!/^[A-Z][A-Za-z0-9_+-]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/.test(zone)) throw new RangeError();
    const canonical = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
    if (canonical !== zone && canonical.toLowerCase() === zone.toLowerCase()) throw new RangeError();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Error(`Unknown schedule timezone ${zone}`);
  }
  if (Object.hasOwn(schedule, 'calendar')) {
    if (zone !== 'Europe/Prague') throw new Error('The editable calendar requires the Europe/Prague timezone');
    validateCalendar(schedule.calendar, assets);
  }
  for (const value of array(schedule.slots, 'schedule slots')) {
    const slot = object(value, 'slot', ['time', 'period', 'bedtime', 'fixed_image', 'weekdays']);
    wallTime(slot.time, 'slot time');
    string(slot.period, 'slot period');
    if (Object.hasOwn(slot, 'bedtime') && typeof slot.bedtime !== 'boolean') {
      throw new Error('slot bedtime must be a JSON boolean');
    }
    if (Object.hasOwn(slot, 'weekdays') && !array(slot.weekdays, 'slot weekdays').every(weekday)) {
      throw new Error('slot weekdays must use integers from 0 to 6');
    }
    if (slot.fixed_image != null && !assets.has(string(slot.fixed_image, 'fixed_image'))) {
      throw new Error(`Unknown fixed_image ${slot.fixed_image}`);
    }
  }
  if (Object.hasOwn(schedule, 'reveal_until')) timestamp(schedule.reveal_until, 'reveal_until');
  for (const [key, id] of Object.entries(object(defaultField(schedule, 'reveal_pins', {}), 'reveal_pins'))) {
    if (!/^\d{4}-\d\d-\d\dT/.test(key) || !calendarDate(key.slice(0, 10))) {
      throw new Error('reveal_pins keys must use local date and time');
    }
    wallTime(key.slice(11), 'reveal_pins time');
    if (assets.get(string(id, 'reveal_pins asset ID'))?.kind !== 'original') {
      throw new Error(`reveal_pins must reference an original asset: ${id}`);
    }
  }
  for (const label of ['quiet', 'away']) {
    for (const entry of array(defaultField(schedule, label, []), label)) {
      const pair = array(entry, label);
      if (pair.length !== 2) throw new Error(`${label} windows require a start and end`);
      const validate = label === 'quiet' ? wallTime : timestamp;
      for (const value of pair) validate(value, label);
    }
  }
  for (const [day, chapter] of Object.entries(object(defaultField(schedule, 'story_days', {}), 'story_days'))) {
    if (!/^[0-6]$/.test(day) || !chapters.has(string(chapter, 'story_days chapter ID'))) {
      throw new Error(`story_days entry ${day} must identify a weekday and an existing chapter`);
    }
  }
  if (schedule.weather_chapter != null && !chapters.has(string(schedule.weather_chapter, 'weather_chapter'))) {
    throw new Error(`Unknown weather_chapter ${schedule.weather_chapter}`);
  }
  const age = schedule.weather_max_age_hours;
  if (Object.hasOwn(schedule, 'weather_max_age_hours') && (typeof age !== 'number' || !Number.isFinite(age) || age < 0)) {
    throw new Error('weather_max_age_hours must be a nonnegative number');
  }
}

export function validateManifest(input: unknown): { manifest: JsonObject; assets: Map<string, Asset> } {
  const manifest = object(input, 'manifest', [
    'version', 'schedule', 'assets', 'chapters', 'egg_target', 'persona_preferences',
  ]);
  string(manifest.version, 'manifest version');
  const assets = new Map<string, Asset>();
  for (const item of array(manifest.assets, 'assets')) {
    const asset = validateAsset(item);
    if (assets.has(asset.id)) throw new Error(`Duplicate asset ID ${asset.id}`);
    assets.set(asset.id, asset);
  }
  const chapters = new Set<string>();
  for (const [chapter, frames] of Object.entries(object(defaultField(manifest, 'chapters', {}), 'chapters'))) {
    string(chapter, 'chapter ID');
    const ids = array(frames, 'chapter frames');
    if (ids.length === 0 || !ids.every(id => assets.get(string(id, 'chapter frame ID'))?.kind === 'story')) {
      throw new Error(`chapters entry ${chapter} must reference existing story assets`);
    }
    chapters.add(chapter);
  }
  const eggTarget = manifest.egg_target;
  if (Object.hasOwn(manifest, 'egg_target') && (typeof eggTarget !== 'number' || !(eggTarget >= 0 && eggTarget <= 1))) {
    throw new Error('egg_target must be between 0 and 1');
  }
  for (const preference of Object.values(object(defaultField(manifest, 'persona_preferences', {}), 'persona_preferences'))) {
    if (preference !== 'less' && preference !== 'normal' && preference !== 'more') {
      throw new Error('Persona preferences must be less, normal, or more');
    }
  }
  validateSchedule(manifest.schedule, assets, chapters);
  return { manifest, assets };
}
