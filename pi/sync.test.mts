import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';

const script = fileURLToPath(new URL('sync.mts', import.meta.url));

function digest(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'living-paintings-sync-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  function publish(version: string, change = (_manifest: any, _index: any) => {}, id = version) {
    const bytes = Buffer.from(`synthetic picture ${version}`);
    const manifest = {
      version,
      assets: [{ id, painting_id: 'painting', label: 'Fixture', kind: 'original', approved: true }],
      schedule: { timezone: 'UTC', slots: [{ time: '13:00', period: 'day', fixed_image: id }] },
    };
    const index = { schema: 1, manifestSha256: '', assets: [{ id, sha256: digest(bytes), bytes: bytes.length }] };
    change(manifest, index);
    const manifestJSON = JSON.stringify(manifest);
    index.manifestSha256 = digest(manifestJSON);
    const indexJSON = JSON.stringify(index);
    const source = join(root, digest(indexJSON));
    mkdirSync(join(source, 'files'), { recursive: true });
    writeFileSync(join(source, 'index.json'), indexJSON);
    writeFileSync(join(source, 'manifest.json'), manifestJSON);
    writeFileSync(join(source, 'files', digest(bytes)), bytes);
    return { source, content: digest(bytes) };
  }

  const store = join(root, 'snapshots');
  function run(command: string, source?: string, python?: string) {
    return spawnSync(process.execPath, [...args(command, source), ...(python ? ['--python', python] : [])],
      { encoding: 'utf8' });
  }
  function args(command: string, input?: string) {
    const option = command === 'resolve' ? '--id' : '--source';
    return [script, command, '--store', store, ...(input ? [option, input] : [])];
  }
  function success(command: string, source?: string) {
    const result = run(command, source);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  function failure(command: string, reason: RegExp, source?: string, python?: string) {
    const result = run(command, source, python);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, '');
  }
  return { root, store, publish, args, success, failure };
}

test('activation, idempotent retry and offline rollback preserve the separate journal', (t) => {
  const { root, publish, success, failure } = fixture(t);
  const journal = join(root, 'playback.sqlite');
  writeFileSync(journal, 'synthetic journal');
  const first = publish('first');
  const second = publish('second');

  failure('current', /no active snapshot/i);
  const firstManifest = success('sync', first.source);
  failure('rollback', /no previous snapshot/i);
  const secondManifest = success('sync', second.source);
  assert.equal(success('sync', second.source), secondManifest);
  assert.equal(success('current'), secondManifest);
  rmSync(first.source, { recursive: true });
  rmSync(second.source, { recursive: true });

  assert.equal(success('rollback'), firstManifest);
  assert.equal(success('current'), firstManifest);
  assert.equal(JSON.parse(readFileSync(secondManifest, 'utf8')).version, 'second');
  assert.equal(readFileSync(join(dirname(firstManifest), 'files', first.content), 'utf8'), 'synthetic picture first');
  assert.equal(readFileSync(journal, 'utf8'), 'synthetic journal');
});

test('an incomplete or damaged transfer leaves the active revision available and can be retried', (t) => {
  const { store, publish, success, failure } = fixture(t);
  const first = success('sync', publish('first').source);
  const next = publish('next');
  const sourceAsset = join(next.source, 'files', next.content);
  const bytes = readFileSync(sourceAsset);
  const stale = join(store, 'revisions', '.staging-abandoned');
  mkdirSync(stale);
  rmSync(sourceAsset);

  failure('sync', /ENOENT/, next.source);
  assert.equal(success('current'), first);
  assert.equal(existsSync(stale), false);
  writeFileSync(sourceAsset, Buffer.alloc(bytes.length));
  failure('sync', /sha256/i, next.source);
  assert.equal(success('current'), first);
  writeFileSync(sourceAsset, bytes.subarray(1));
  failure('sync', /byte length/i, next.source);
  writeFileSync(sourceAsset, bytes);
  assert.notEqual(success('sync', next.source), first);
});

test('exact index digest and manifest digest are checked', (t) => {
  const { publish, failure } = fixture(t);
  const badIndex = publish('bad index');
  const badManifest = publish('bad manifest');
  writeFileSync(join(badIndex.source, 'index.json'), ' ', { flag: 'a' });
  writeFileSync(join(badManifest.source, 'manifest.json'), ' ', { flag: 'a' });
  failure('sync', /index.*sha256/i, badIndex.source);
  failure('sync', /manifest.*sha256/i, badManifest.source);
});

test('activation rejects unapproved assets, index mismatches, and broken scheduler references', (t) => {
  const { publish, failure } = fixture(t);
  const cases: [string, (manifest: any, index: any) => void, RegExp][] = [
    ['unapproved', (manifest) => { manifest.assets[0].approved = false; }, /approval|approved/i],
    ['missing index ID', (_manifest, index) => { index.assets = []; }, /asset ids/i],
    ['duplicate index ID', (_manifest, index) => { index.assets.push(index.assets[0]); }, /duplicate/i],
    ['unknown fixed image', (manifest) => { manifest.schedule.slots[0].fixed_image = 'absent'; }, /fixed_image/i],
    ['unknown reveal image', (manifest) => { manifest.schedule.reveal_pins = { '2026-11-30T13:00': 'absent' }; }, /reveal_pins/i],
    ['unknown chapter frame', (manifest) => { manifest.chapters = { chapter: ['absent'] }; }, /chapter/i],
    ['unknown story day chapter', (manifest) => { manifest.schedule.story_days = { 0: 'absent' }; }, /story_days/i],
    ['unknown weather chapter', (manifest) => { manifest.schedule.weather_chapter = 'absent'; }, /weather_chapter/i],
    ['invalid timezone', (manifest) => { manifest.schedule.timezone = 'Nowhere/Test'; }, /timezone/i],
  ];
  for (const [name, edit, message] of cases) {
    failure('sync', message, publish(name, edit).source);
  }
  failure('current', /no active snapshot/i);
});

test('a clean source replaces a locally damaged revision with the same digest', (t) => {
  const { publish, success, failure } = fixture(t);
  const first = publish('first');
  const initialPath = success('sync', first.source);
  writeFileSync(join(dirname(initialPath), 'files', first.content), 'wrong local content');
  const repaired = success('sync', first.source);
  assert.notEqual(repaired, initialPath);
  assert.equal(success('current'), repaired);
  assert.equal(readFileSync(join(dirname(repaired), 'files', first.content), 'utf8'), 'synthetic picture first');
  failure('rollback', /no previous snapshot/i);
});

test('rollback refuses a damaged previous revision', (t) => {
  const { publish, success, failure } = fixture(t);
  const first = publish('first');
  const firstManifest = success('sync', first.source);
  const secondManifest = success('sync', publish('second').source);
  rmSync(join(dirname(firstManifest), 'files', first.content));
  failure('rollback', /ENOENT/);
  assert.equal(success('current'), secondManifest);
});

test('concurrent first activations keep both complete revisions available', async (t) => {
  const { store, publish, args, success } = fixture(t);
  const first = publish('first');
  const second = publish('second');
  const children = [first, second].map(({ source }) => {
    const child = spawn(process.execPath, args('sync', source), { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.resume();
    let error = '';
    child.stderr.on('data', (data) => { error += data; });
    return once(child, 'close').then(([status]) => assert.equal(status, 0, error));
  });
  await Promise.all(children);
  const current = success('current');
  const previous = success('rollback');
  assert.notEqual(current, previous);
  assert.deepEqual(new Set([current, previous].map((path) => JSON.parse(readFileSync(path, 'utf8')).version)),
    new Set(['first', 'second']));
  assert.equal(readdirSync(join(store, 'revisions')).length, 2);
});

test('historical image IDs resolve offline and cannot be rebound after disappearance or rollback', (t) => {
  const { publish, success, failure } = fixture(t);
  const firstSource = publish('first picture bytes', undefined, 'first').source;
  const secondSource = publish('second picture bytes', undefined, 'second').source;
  const first = success('sync', firstSource);
  const second = success('sync', secondSource);
  rmSync(firstSource, { recursive: true });
  rmSync(secondSource, { recursive: true });
  const otherBytes = publish('different bytes', undefined, 'first');
  failure('sync', /image ID.*first.*different.*SHA256/i, otherBytes.source);
  assert.equal(success('current'), second);
  assert.equal(readFileSync(success('resolve', 'first'), 'utf8'), 'synthetic picture first picture bytes');
  failure('resolve', /unknown image ID/i, 'missing');

  assert.equal(success('rollback'), first);
  assert.equal(readFileSync(success('resolve', 'second'), 'utf8'), 'synthetic picture second picture bytes');
  failure('sync', /image ID.*first.*different.*SHA256/i, otherBytes.source);
  assert.equal(success('current'), first);
});

test('killing a process during file transfer releases the activation lock', { timeout: 10_000 }, async (t) => {
  const { root, store, publish, args, success } = fixture(t);
  const first = success('sync', publish('first').source);
  const second = publish('second');
  const assetPath = join(second.source, 'files', second.content);
  const preload = join(root, 'pause-transfer.mjs');
  writeFileSync(preload, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const open = fs.promises.open;
    fs.promises.open = async (path, ...args) => {
      if (path === ${JSON.stringify(assetPath)}) {
        process.stdout.write('paused\\n');
        await new Promise(() => setInterval(() => {}, 1000));
      }
      return open(path, ...args);
    };
    syncBuiltinESMExports();
  `);
  const child = spawn(process.execPath, ['--import', preload, ...args('sync', second.source)],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  const ended = once(child, 'close');
  const announcement = await Promise.race([
    once(child.stdout, 'data').then(([data]) => String(data)),
    ended.then(() => 'sync exited before the pause'),
  ]);
  assert.equal(announcement.trim(), 'paused');
  assert.equal(success('current'), first);
  const revisions = join(store, 'revisions');
  assert.ok(readdirSync(revisions).some((name) => name.startsWith('.staging-')));
  child.kill('SIGKILL');
  assert.equal((await ended)[1], 'SIGKILL');

  assert.equal(success('current'), first);
  assert.notEqual(success('sync', second.source), first);
  assert.equal(readdirSync(revisions).length, 2);
  assert.equal(success('rollback'), first);
});

test('a damaged current revision does not replace a verified rollback target during sync', (t) => {
  const { publish, success, failure } = fixture(t);
  const first = success('sync', publish('first').source);
  const second = publish('second');
  const secondManifest = success('sync', second.source);
  rmSync(join(dirname(secondManifest), 'files', second.content));

  assert.notEqual(success('sync', publish('third').source), first);
  assert.equal(success('rollback'), first);
  assert.equal(success('current'), first);
  failure('resolve', /ENOENT/, 'second');
});

test('rollback from a damaged current revision leaves the recovered revision active', (t) => {
  const { publish, success, failure } = fixture(t);
  const first = success('sync', publish('first').source);
  const second = publish('second');
  const secondManifest = success('sync', second.source);
  rmSync(join(dirname(secondManifest), 'files', second.content));

  assert.equal(success('rollback'), first);
  failure('rollback', /no previous snapshot/i);
  assert.equal(success('current'), first);
});


test('activation and rollback require the schedule timezone in playback Python', (t) => {
  const { root, publish, success, failure } = fixture(t);
  const first = publish('first');
  const second = publish('second', (manifest) => { manifest.schedule.timezone = 'Europe/Prague'; });
  const python = join(root, 'python-without-prague');
  writeFileSync(python, '#!/bin/sh\n[ "$4" != "Europe/Prague" ] || exit 1\nexec python3 "$@"\n', { mode: 0o700 });

  const firstManifest = success('sync', first.source);
  failure('sync', /playback Python.*Europe\/Prague/i, second.source, python);
  assert.equal(success('current'), firstManifest);

  assert.notEqual(success('sync', second.source), firstManifest);
  assert.equal(success('rollback'), firstManifest);
  failure('rollback', /playback Python.*Europe\/Prague/i, undefined, python);
  assert.equal(success('current'), firstManifest);
});
