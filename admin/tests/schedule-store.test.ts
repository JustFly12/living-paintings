import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { dayKind, loadSchedule, saveSchedule, scheduleVersion, todayPrague, validDate } from '../schedule-store.ts';

const runNode = promisify(execFile);
const date = '2026-11-30';
const pinned = [{ time: '10:00', image: 'original:LP01' }];

function privateDirectory(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'lp-schedule-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'private');
}

test('the Czech calendar classifies weekends and actual public holidays', () => {
  for (const holiday of [
    '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-08',
    '2026-07-05', '2026-07-06', '2026-09-28', '2026-10-28', '2026-11-17',
    '2026-12-24', '2026-12-25', '2026-12-26', '2026-11-28', '2026-11-29',
    '2027-03-26', '2027-03-29',
  ]) {
    assert.equal(dayKind(holiday), 'holiday', holiday);
  }
  for (const weekday of ['2026-04-02', '2026-04-07', '2026-11-30', '2026-12-28']) {
    assert.equal(dayKind(weekday), 'weekday', weekday);
  }
});

test('dates must use a real ISO calendar day', () => {
  for (const invalid of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-10-00',
    '0000-01-01', '2026-1-02', '2026-11-30\n', '2026-11-30T12:00:00Z']) {
    assert.equal(validDate(invalid), false, JSON.stringify(invalid));
  }
  assert.equal(validDate('2028-02-29'), true);
  assert.equal(validDate('0001-01-01'), true);
  assert.throws(() => dayKind('2026-04-31'), /date/i);
});

test('today uses Prague summer time at the civil-date boundary', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-01T22:15:00Z') });
  assert.equal(todayPrague(), '2026-08-02');
});

test('both defaults begin with the pilot automatic slots', t => {
  const config = loadSchedule(privateDirectory(t));
  const automatic = ['08:00', '13:00', '20:00'].map(time => ({ time, image: 'auto' }));
  assert.deepEqual(config, { weekday: automatic, holiday: automatic, overrides: {} });
});

test('a default edit and an empty-day override persist until the override is reset', t => {
  const root = privateDirectory(t);
  const initial = loadSchedule(root);
  assert.equal(saveSchedule(root, date, 'weekday', pinned, scheduleVersion(initial)), true);
  const weekdayEdited = loadSchedule(root);
  assert.deepEqual(weekdayEdited.weekday, pinned);
  assert.deepEqual(weekdayEdited.holiday, initial.holiday);

  assert.equal(saveSchedule(root, date, 'day', [], scheduleVersion(weekdayEdited)), true);
  const overridden = loadSchedule(root);
  assert.deepEqual(overridden.overrides, { [date]: [] });
  assert.deepEqual(overridden.weekday, pinned);

  assert.equal(saveSchedule(root, date, 'reset', [], scheduleVersion(overridden)), true);
  assert.deepEqual(loadSchedule(root), weekdayEdited);
  assert.equal(statSync(join(root, 'schedule.sqlite3')).mode & 0o777, 0o600);
});

test('saving sorts unique times and rejects invalid edits without changing the last saved schedule', t => {
  const root = privateDirectory(t);
  const initial = scheduleVersion(loadSchedule(root));
  const early = { time: '05:00', image: 'auto' };
  assert.equal(saveSchedule(root, date, 'holiday', [...pinned, early], initial), true);
  const saved = loadSchedule(root);
  assert.deepEqual(saved.holiday, [early, ...pinned]);
  const current = scheduleVersion(saved);
  assert.throws(() => saveSchedule(root, date, 'holiday', [{ time: '24:00', image: 'auto' }], current), /HH:MM/);
  assert.throws(() => saveSchedule(root, date, 'holiday', [{ time: '10:00\n', image: 'auto' }], current), /HH:MM/);
  assert.throws(() => saveSchedule(root, date, 'holiday', [early, early], current), /duplicate/i);
  assert.throws(() => saveSchedule(root, date, 'holiday', [{ time: '10:00', image: ' ' }], current), /image/i);
  assert.throws(() => saveSchedule(root, '2026-02-29', 'day', [], current), /date/i);
  assert.deepEqual(loadSchedule(root), saved);
});

test('only one concurrent writer can commit against a version', async t => {
  const root = privateDirectory(t);
  const initial = scheduleVersion(loadSchedule(root));
  const script = `
    import { saveSchedule } from '${new URL('../schedule-store.ts', import.meta.url).href}';
    const [root, scope, version] = process.argv.slice(1);
    console.log(saveSchedule(root, '2026-11-30', scope, [{ time: '10:00', image: 'auto' }], version));
  `;
  const results = await Promise.all(['weekday', 'holiday'].map(scope =>
    runNode(process.execPath, ['--input-type=module', '--eval', script, root, scope, initial])));
  assert.deepEqual(results.map(({ stdout }) => stdout.trim()).sort(), ['false', 'true']);
  assert.equal(saveSchedule(root, date, 'day', [], initial), false);
  assert.deepEqual(loadSchedule(root).overrides, {});
});
