import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { scheduleArt } from '../schedule-art.ts';
import { scheduleRoute } from '../schedule-route.ts';
import { loadSchedule, scheduleVersion } from '../schedule-store.ts';

const origin = 'http://127.0.0.1:4177';
const monday = '2026-11-30';
const holiday = '2026-11-17';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l+0AAAAASUVORK5CYII=', 'base64');

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'lp-schedule-route-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const privateDir = join(root, 'private');
  const catalog = join(root, 'manifest.json');
  await mkdir(privateDir);
  await writeFile(join(privateDir, 'source.png'), png);
  const asset = { path: 'private/source.png', sha256: createHash('sha256').update(png).digest('hex') };
  await writeFile(catalog, JSON.stringify({
    schema_version: 1,
    paintings: [{
      id: 'LP01', name: 'Fixture & Frame', active_revision: 'r1', variations_allowed: false, personas: [],
      revisions: [{ id: 'r1', original: asset, reference: asset }],
    }],
  }));
  const locations = { catalog, privateDir, timeline: join(root, 'unused.csv') };
  const getVersion = () => scheduleVersion(loadSchedule(privateDir));

  async function request(path: string, body?: string | URLSearchParams, headers: Record<string, string> = {}) {
    const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(String(body))]), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    });
    const result = { status: 0, headers: {} as Record<string, string>, body: '' };
    const response = {
      setHeader(name: string, value: string) { result.headers[name] = value; },
      writeHead(status: number, headers: Record<string, string>) {
        result.status = status;
        Object.assign(result.headers, headers);
      },
      end(body?: string) { result.body = body ?? ''; },
    };
    await scheduleRoute(request as unknown as IncomingMessage, response as unknown as ServerResponse, new URL(path, origin), locations, origin);
    return result;
  }

  function form(scope: string, date: string, slots: Array<[string, string]>, version = getVersion()) {
    const form = new URLSearchParams({ scope, date, version });
    for (const [time, image] of slots) {
      form.append('time', time);
      form.append('image', image);
    }
    return form;
  }

  return { locations, request, form, getVersion };
}

test('renders the selected day and both defaults without duplicating times from playback history', async (t) => {
  const { request } = await fixture(t);
  const view = await request('/schedule?date=' + monday);
  assert.equal(view.status, 200);
  assert.match(view.body, /Using the weekday default/);
  assert.match(view.body, /Edit default/);
  assert.match(view.body, /Change only this day/);
  assert.match(view.body, /Weekday default/);
  assert.match(view.body, /Weekend and holiday default/);
  assert.equal(view.body.match(/datetime="13:00"/g)?.length, 1);
  assert.match(view.body, /action="\/schedule\/publish"/);
  assert.match(view.body, /Prepare frame library/);
  const holidayView = await request('/schedule?date=' + holiday);
  assert.match(holidayView.body, /Using the weekend and holiday default/);
  assert.equal((await request('/schedule?date=2026-02-30')).status, 400);
  assert.match((await request('/schedule?date=' + monday + '&prepared=' + '1'.repeat(64))).body, /Frame library prepared/);
});

test('writes two defaults and one date, previews a local picture, and restores the inherited default', async (t) => {
  const { request, form, locations } = await fixture(t);
  const art = scheduleArt(locations);
  assert.equal(art.length, 1);
  assert.equal((await request('/schedule', form('weekday', monday, [['09:00', art[0].id]]))).status, 303);
  assert.equal((await request('/schedule', form('holiday', holiday, [['11:00', 'auto']]))).status, 303);
  const mondayView = await request('/schedule?date=' + monday);
  assert.match(mondayView.body, /datetime="09:00"/);
  assert.match(mondayView.body, /Fixture &amp; Frame/);
  assert.match(mondayView.body, /<img [^>]*src="\/media\/source\//);
  assert.match((await request('/schedule?date=' + holiday)).body, /datetime="11:00"/);
  const changed = await request('/schedule', form('day', monday, [['19:00', 'auto'], ['07:00', 'auto']]));
  assert.equal(changed.status, 303);
  const changedView = await request(changed.headers.Location);
  assert.match(changedView.body, /Date-specific schedule saved/);
  assert.match(changedView.body, /datetime="07:00"[\s\S]*datetime="19:00"/);
  assert.doesNotMatch(changedView.body, /datetime="09:00"/);
  assert.match(changedView.body, /Restore default/);
  assert.match((await request('/schedule?date=2026-12-01')).body, /datetime="09:00"/);
  const restored = await request('/schedule', form('reset', monday, []));
  assert.equal(restored.status, 303);
  assert.match((await request(restored.headers.Location)).body, /datetime="09:00"/);
});

test('rejects stale saves, invalid or duplicate times, ineligible pictures, and unsafe requests', async (t) => {
  const { request, form, getVersion } = await fixture(t);
  const oldVersion = getVersion();
  assert.equal((await request('/schedule', form('day', monday, [['08:30', 'auto']]))).status, 303);
  const current = getVersion();
  assert.notEqual(current, oldVersion);
  assert.equal((await request('/schedule', form('reset', monday, [], oldVersion))).status, 409);
  for (const slots of [
    [['24:00', 'auto']],
    [['00:00', 'not-in-catalogue']],
    [['00:00', 'auto'], ['00:00', 'auto']],
  ] as Array<Array<[string, string]>>) {
    assert.equal((await request('/schedule', form('day', monday, slots))).status, 400);
  }
  const valid = form('day', monday, [['10:00', 'auto']]);
  assert.equal((await request('/schedule', valid, { origin: 'https://example.test' })).status, 403);
  assert.equal((await request('/schedule', valid, { 'content-type': 'application/json' })).status, 415);
  assert.equal((await request('/schedule', 'x'.repeat(300_000))).status, 413);
  assert.equal(getVersion(), current);
});

function selectedTimes(body: string) {
  const editor = body.split('<template')[0];
  return [...editor.matchAll(/<li class="schedule-slot" data-schedule-slot>(.*?)<\/li>/gs)]
    .map(([row]) => [...row.matchAll(/<option value="([0-9]{2}|)"(?: hidden)? selected>/g)].map(match => match[1]).join(':'));
}

test('renders a labeled hour and minute picker with all clock values', async (t) => {
  const { request } = await fixture(t);
  const { body, status } = await request(`/schedule?date=${monday}&edit=day`);
  assert.equal(status, 200);
  assert.doesNotMatch(body, /<input type="time"/);
  assert.deepEqual(selectedTimes(body), ['08:00', '13:00', '20:00']);
  for (const [name, label, count] of [['hour', 'Hour', 24], ['minute', 'Minute', 60]] as const) {
    const markup = new RegExp(`<label><span>${label}</span><select name="${name}" required>(.*?)</select></label>`).exec(body);
    assert.ok(markup, `expected a labeled ${name} select`);
    assert.deepEqual([...markup[1].matchAll(/<option value="([0-9]{2})"(?: selected)?>/g)].map(match => match[1]),
      Array.from({ length: count }, (_, index) => String(index).padStart(2, '0')));
  }
});

test('adds and removes unsaved rows through native forms, using the edited times and pictures', async (t) => {
  const { request, locations, getVersion } = await fixture(t);
  const version = getVersion();
  const [picture] = scheduleArt(locations);
  const draft = new URLSearchParams({ scope: 'day', date: monday, version, draft: 'add' });
  for (const [hour, minute, image] of [['00', '17', 'auto'], ['23', '17', picture.id], ['14', '03', 'auto']]) {
    draft.append('hour', hour);
    draft.append('minute', minute);
    draft.append('image', image);
  }
  const added = await request('/schedule', draft);
  assert.equal(added.status, 200);
  assert.match(added.body, /Change only this day/);
  assert.deepEqual(selectedTimes(added.body), ['00:17', '23:17', '14:03', '00:18']);
  assert.ok(added.body.includes(`data-preview="${picture.url}" selected`));
  draft.set('draft', 'remove:0');
  const removed = await request('/schedule', draft);
  assert.equal(removed.status, 200);
  assert.deepEqual(selectedTimes(removed.body), ['23:17', '14:03']);
  assert.ok(removed.body.includes(`data-preview="${picture.url}" selected`));
  assert.equal(getVersion(), version);

  const empty = await request('/schedule', new URLSearchParams({ scope: 'day', date: monday, version, draft: 'add' }));
  assert.equal(empty.status, 200);
  assert.deepEqual(selectedTimes(empty.body), ['08:00']);
});

test('preserves a missing legacy draft time and later edits to either clock part', async (t) => {
  const { request, form, getVersion } = await fixture(t);
  const legacy = form('day', monday, [['', 'auto'], ['22:17', 'auto']]);
  legacy.set('draft', 'add');
  const added = await request('/schedule', legacy);
  assert.equal(added.status, 200);
  assert.deepEqual(selectedTimes(added.body), [':', '22:17', '23:17']);

  const edited = new URLSearchParams({ scope: 'day', date: monday, version: getVersion(), draft: 'add', hour: '', minute: '15', image: 'auto' });
  const partial = await request('/schedule', edited);
  assert.equal(partial.status, 200);
  assert.deepEqual(selectedTimes(partial.body), [':15', '08:00']);
  edited.delete('draft');
  assert.equal((await request('/schedule', edited)).status, 400);
});

test('saves split clock values and rejects missing, invalid, mixed or duplicate time data', async (t) => {
  const { request, getVersion } = await fixture(t);
  const makeForm = () => new URLSearchParams({ scope: 'day', date: monday, version: getVersion(), hour: '22', minute: '17', image: 'auto' });
  const valid = await request('/schedule', makeForm());
  assert.equal(valid.status, 303);
  assert.match((await request(valid.headers.Location)).body, /datetime="22:17"/);
  for (const invalid of [
    (form: URLSearchParams) => form.delete('minute'),
    (form: URLSearchParams) => form.set('hour', '24'),
    (form: URLSearchParams) => form.set('hour', '2'),
    (form: URLSearchParams) => form.set('minute', '60'),
    (form: URLSearchParams) => form.append('time', '08:00'),
    (form: URLSearchParams) => {
      form.append('hour', '22');
      form.append('minute', '17');
      form.append('image', 'auto');
    },
  ]) {
    const form = makeForm();
    invalid(form);
    assert.equal((await request('/schedule', form)).status, 400);
  }
});
