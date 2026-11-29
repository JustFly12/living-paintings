import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkClock, checkPi } from './preflight.mts';

const cli = fileURLToPath(new URL('./preflight.mts', import.meta.url));

function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('checks an existing root without changing its contents', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lp preflight '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'sentinel'), 'fixture');

  const result = run('--data-root', root, '--min-free-gib', '0');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^PASS node /m);
  assert.match(result.stdout, /^PASS python /m);
  assert.match(result.stdout, /^PASS storage /m);
  assert.match(result.stdout, /^WARN clock /m);
  assert.match(result.stdout, /^(PASS|WARN) driver /m);
  assert.deepEqual(readdirSync(root), ['sentinel']);
});

test('fails when storage is below the selected threshold', () => {
  const result = run('--data-root', tmpdir(), '--min-free-gib', '1000000');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^FAIL storage /m);
});

test('rejects a missing data directory and never creates it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lp-preflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = run('--data-root', join(root, 'missing'), '--min-free-gib', '0');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^FAIL data-root /m);
  assert.match(result.stdout, /^WARN storage /m);
  assert.deepEqual(readdirSync(root), []);
});

test('rejects missing and regular-file device indicators', () => {
  const result = run('--data-root', tmpdir(), '--min-free-gib', '0',
    '--device', cli, '--device', join(cli, 'no-such-device'));
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^FAIL device .* is a regular file or another non-character device/m);
  assert.equal(result.stdout.match(/^FAIL device /gm)?.length, 2);
});

test('checks a character-device indicator without opening it', () => {
  const result = run('--data-root', tmpdir(), '--min-free-gib', '0', '--device', '/dev/null');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^PASS device .*\/dev\/null/m);
});

test('reports unavailability of the selected Python interpreter', () => {
  const result = run('--data-root', tmpdir(), '--min-free-gib', '0',
    '--python', join(cli, 'no-such-python'));
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^FAIL python /m);
  assert.match(result.stdout, /^WARN driver /m);
});

test('separates usage errors and help from preflight failures', () => {
  assert.equal(run('--help').status, 0);
  for (const args of [
    [],
    ['--data-root', tmpdir(), '--unknown'],
    ['--data-root', tmpdir(), '--min-free-gib', 'NaN'],
    ['--data-root', tmpdir(), '--reference-time', '2026-11-29T14:00:00'],
    ['--data-root', tmpdir(), '--reference-time', '2026-02-30T14:00:00Z'],
    ['--data-root', tmpdir(), '--device', 'relative'],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /^Error /m);
  }
});

test('compares clocks with the supplied offset and a five-minute tolerance', () => {
  const reference = Date.parse('2026-11-29T14:00:00+01:00');
  assert.equal(checkClock(reference + 300_000, reference).status, 'PASS');
  assert.equal(checkClock(reference - 301_000, reference).status, 'FAIL');
  assert.equal(checkClock(reference).status, 'WARN');
});

test('recognizes a Raspberry Pi device-tree model and handles absent model data', () => {
  const inspected: string[] = [];
  const raspberry = checkPi('linux', (path) => {
    inspected.push(path);
    if (path.startsWith('/proc/')) throw new Error('fixture path unavailable');
    return 'Raspberry Pi 5 Model B Rev 1.0\0';
  });
  assert.deepEqual(inspected, [
    '/proc/device-tree/model',
    '/sys/firmware/devicetree/base/model',
  ]);
  assert.equal(raspberry.status, 'PASS');
  assert.match(raspberry.detail, /Raspberry Pi 5 Model B Rev 1\.0$/);
  assert.equal(checkPi('linux', () => 'Different board\0').status, 'WARN');
  assert.equal(checkPi('linux', () => { throw new Error('no model'); }).status, 'WARN');
  assert.equal(checkPi('darwin', () => assert.fail('unexpected model read')).status, 'WARN');
});
