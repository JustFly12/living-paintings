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

test('adds and removes unsaved rows through native forms', async (t) => {
  const { request, form, getVersion } = await fixture(t);
  const version = getVersion();
  const draft = form('day', monday, [['14:00', 'auto']]);
  draft.set('draft', 'add');
  const added = await request('/schedule', draft);
  assert.equal(added.status, 200);
  assert.match(added.body, /Change only this day/);
  assert.match(added.body, /name="time" value="14:00"/);
  assert.match(added.body, /name="time" value=""/);
  draft.set('draft', 'remove:0');
  const removed = await request('/schedule', draft);
  assert.equal(removed.status, 200);
  assert.doesNotMatch(removed.body, /name="time" value="14:00"/);
  assert.equal(getVersion(), version);
});
