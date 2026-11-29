import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Locations } from './catalogue.ts';
import { scheduleArt } from './schedule-art.ts';
import { loadSchedule, saveSchedule, scheduleVersion, todayPrague, validDate, type Slot } from './schedule-store.ts';
import { scheduleSlotLimit, suggestScheduleTime, validScheduleTime } from './schedule-time.ts';
import { renderSchedule, renderScheduleError, scheduleUrl, type EditScope, type ScheduleNotice } from './schedule-view.ts';

const formLimit = 256 * 1024;
const html = 'text/html; charset=utf-8';
const plain = 'text/plain; charset=utf-8';
const versionPattern = /^[a-f0-9]{64}$/;
const savedText = {
  weekday: 'Weekday default saved.',
  holiday: 'Weekend and holiday default saved.',
  day: 'Date-specific schedule saved.',
  reset: 'Default schedule restored.',
};

function isEditScope(value: string | null): value is EditScope {
  return value === 'weekday' || value === 'holiday' || value === 'day';
}

function send(response: ServerResponse, status: number, type: string, body: string) {
  response.writeHead(status, { 'Content-Type': type, 'Content-Length': String(Buffer.byteLength(body)) });
  response.end(body);
}

function one(form: URLSearchParams, name: string) {
  const values = form.getAll(name);
  return values.length === 1 ? values[0] : null;
}

async function readForm(request: IncomingMessage, response: ServerResponse, origin: string) {
  if (request.headers.origin !== origin) return send(response, 403, plain, 'A same-origin schedule form is required.');
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    return send(response, 415, plain, 'Submit the schedule form.');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > formLimit) {
      request.resume();
      return send(response, 413, plain, 'Schedule form is too large.');
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function scheduleError(response: ServerResponse, status: number, message: string, date?: string) {
  send(response, status, html, renderScheduleError(status === 409 ? 'Schedule changed' : 'Schedule unavailable', message, date));
}

function readScheduleView(response: ServerResponse, url: URL, locations: Locations) {
  const date = url.searchParams.get('date') ?? todayPrague();
  const scope = url.searchParams.get('edit');
  if (!validDate(date)) return scheduleError(response, 400, 'Choose a valid date.');
  if (scope !== null && !isEditScope(scope)) return scheduleError(response, 400, 'Choose a date or a recurring default to edit.', date);
  const saved = url.searchParams.get('saved');
  const prepared = url.searchParams.get('prepared');
  let notice: ScheduleNotice | undefined;
  if (prepared && versionPattern.test(prepared)) {
    notice = { text: 'Frame library prepared locally and ready for delivery.' };
  } else if (isEditScope(saved) || saved === 'reset') {
    notice = { text: savedText[saved] };
  }
  send(response, 200, html, renderSchedule(loadSchedule(locations.privateDir), scheduleArt(locations), date, scheduleSlotLimit, scope ?? undefined, notice));
}

function renderDraft(response: ServerResponse, locations: Locations, version: string, date: string, scope: EditScope, action: string, slots: Slot[]) {
  const config = loadSchedule(locations.privateDir);
  if (version !== scheduleVersion(config)) {
    return scheduleError(response, 409, 'Someone saved a schedule after you opened it. Open the current schedule to try again.', date);
  }
  const remove = /^remove:(\d+)$/.exec(action);
  if (action === 'add' && slots.length < scheduleSlotLimit) {
    const time = suggestScheduleTime(slots.map(slot => slot.time));
    if (time) slots.push({ time, image: 'auto' });
  } else if (remove && Number(remove[1]) < slots.length) {
    slots.splice(Number(remove[1]), 1);
  } else {
    return scheduleError(response, 400, 'Choose a slot to add or remove.', date);
  }

  send(response, 200, html, renderSchedule(config, scheduleArt(locations), date, scheduleSlotLimit, scope, undefined, slots));
}

async function writeSchedule(request: IncomingMessage, response: ServerResponse, locations: Locations, origin: string) {
  const form = await readForm(request, response, origin);
  if (!form) return;
  const date = one(form, 'date');
  const scope = one(form, 'scope');
  const version = one(form, 'version');
  const draft = one(form, 'draft');
  if (!date || !validDate(date) || (!isEditScope(scope) && scope !== 'reset') || !version || !versionPattern.test(version)) {
    return scheduleError(response, 400, 'Open the schedule and choose a valid date and edit scope.');
  }
  if (form.has('draft') && (draft === null || scope === 'reset')) {
    return scheduleError(response, 400, 'Choose one slot action.', date);
  }
  const legacyTimes = form.getAll('time');
  const hours = form.getAll('hour');
  const minutes = form.getAll('minute');
  const splitTime = form.has('hour') || form.has('minute');
  const images = form.getAll('image');
  if (splitTime && (legacyTimes.length || hours.length !== minutes.length)) {
    return scheduleError(response, 400, 'Each slot needs an hour and a minute.', date);
  }
  const times = splitTime ? hours.map((hour, index) => `${hour}:${minutes[index]}`) : legacyTimes;
  if (times.length !== images.length || times.length > scheduleSlotLimit || (scope === 'reset' && times.length)) {
    return scheduleError(response, 400, 'Each slot needs a time and a picture selection.', date);
  }
  const slots = times.map((time, index) => ({ time, image: images[index] }));
  if (draft !== null && scope !== 'reset') {
    const invalid = splitTime
      ? hours.some((hour, index) => !validScheduleTime(`${hour || '00'}:${minutes[index] || '00'}`))
      : legacyTimes.some(time => time && !validScheduleTime(time));
    if (invalid) {
      return scheduleError(response, 400, 'Enter valid local times before editing the slots.', date);
    }
    return renderDraft(response, locations, version, date, scope, draft, slots);
  }

  if (times.some(time => !validScheduleTime(time)) || new Set(times).size !== times.length) {
    return scheduleError(response, 400, 'Give each slot a different valid time.', date);
  }
  if (slots.some(({ image }) => image !== 'auto')) {
    const allowed = new Set(scheduleArt(locations).map(item => item.id));
    if (slots.some(({ image }) => image !== 'auto' && !allowed.has(image))) {
      return scheduleError(response, 400, 'Choose an available picture or automatic selection for every slot.', date);
    }
  }
  if (!saveSchedule(locations.privateDir, date, scope, slots, version)) {
    return scheduleError(response, 409, 'Someone saved a schedule after you opened it. Open the current schedule to try again.', date);
  }
  response.writeHead(303, { Location: `${scheduleUrl(date)}&saved=${scope}` });
  response.end();
}

export async function scheduleRoute(request: IncomingMessage, response: ServerResponse, url: URL, locations: Locations, origin: string): Promise<void> {
  if (request.method === 'GET') return readScheduleView(response, url, locations);
  if (request.method === 'POST') return writeSchedule(request, response, locations, origin);
  response.setHeader('Allow', 'GET, POST');
  send(response, 405, plain, 'Method not allowed');
}
