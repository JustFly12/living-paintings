import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../', import.meta.url));
const node = (...args: string[]) => execFileSync(process.execPath, args, {
  cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('offline playback survives an incomplete revision, retry and rollback', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lp-offline-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const privateRoot = join(root, 'private');
  mkdirSync(privateRoot);
  // Synthetic one-pixel PNG. The real catalogue is never opened.
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
  const file = {path: 'private/pixel.png', sha256: hash(pixel)};
  writeFileSync(join(privateRoot, 'pixel.png'), pixel);
  writeFileSync(join(root, 'pilot-manifest.json'), JSON.stringify({
    schema_version: 1, paintings: [{id: 'LP04', name: 'Synthetic pixel', active_revision: 'r1',
      variations_allowed: true, personas: [], revisions: [{id: 'r1', original: file, reference: file}]}],
  }));
  const bindings = join(root, 'bindings.json');
  const manifest = join(root, 'input.json');
  const store = join(root, 'device');
  const journal = join(root, 'journal.sqlite3');
  const publish = (version: string, displayId: string, time: string) => {
    writeFileSync(bindings, JSON.stringify({[displayId]: {kind: 'original', id: 'LP04'}}));
    writeFileSync(manifest, JSON.stringify({version, schedule: {timezone: 'Europe/Prague',
      slots: [], calendar: {weekday: [{time: '08:00', image: displayId}], holiday: [],
        overrides: {'2026-12-02': [{time, image: displayId}]}}}, chapters: {},
      assets: [{id: displayId, painting_id: 'LP04', kind: 'original',
        label: 'SYNTHETIC original', approved: true}]}));
    return node('snapshot/publish.mts', '--project', root, '--manifest', manifest,
      '--bindings', bindings, '--output', join(root, 'published'));
  };
  const sync = (source: string) => node('pi/sync.mts', 'sync', '--source', source, '--store', store);
  const current = () => node('pi/sync.mts', 'current', '--store', store);
  const tick = (day: string, time = '08:00') => JSON.parse(execFileSync('python3', ['-B', '-m', 'playback', 'tick',
    '--manifest', current(), '--db', journal, '--at', `${day}T${time}:00+01:00`],
    {cwd: repo, encoding: 'utf8'}));
  const first = publish('synthetic-v1', 'synthetic-original', '08:00');
  sync(first);
  assert.equal(tick('2026-11-30').image_id, 'synthetic-original');
  const secondPixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64');
  const replacement = {path: 'private/blue.png', sha256: hash(secondPixel)};
  writeFileSync(join(privateRoot, 'blue.png'), secondPixel);
  const intakePath = join(root, 'pilot-manifest.json');
  const intake = JSON.parse(readFileSync(intakePath, 'utf8'));
  intake.paintings[0].revisions.push({id: 'r2', original: replacement, reference: replacement});
  intake.paintings[0].active_revision = 'r2';
  writeFileSync(intakePath, JSON.stringify(intake));
  const second = publish('synthetic-v2', 'synthetic-reshoot', '09:15');
  assert.notEqual(basename(first), basename(second));
  const payload = join(second, 'files', replacement.sha256);
  renameSync(payload, payload + '.withheld');
  assert.throws(() => sync(second));
  renameSync(join(root, 'published'), join(root, 'disconnected'));
  const offline = tick('2026-12-01');
  assert.equal(offline.schedule_version, 'synthetic-v1');
  assert.match(offline.reason, /^Fixed slot/);
  assert.equal(offline.history_count, 1);
  renameSync(join(root, 'disconnected'), join(root, 'published'));
  renameSync(payload + '.withheld', payload);
  sync(second);
  assert.equal(tick('2026-12-02').reason, 'No scheduled slot');
  const next = tick('2026-12-02', '09:15');
  assert.equal(next.schedule_version, 'synthetic-v2');
  assert.equal(next.image_id, 'synthetic-reshoot');
  assert.equal(next.action, 'display');
  const replay = tick('2026-12-02', '09:15');
  assert.equal(replay.action, 'duplicate');
  assert.equal(replay.history_count, 2);
  const resolveImage = (id: string) => readFileSync(node('pi/sync.mts', 'resolve', '--store', store, '--id', id));
  assert.deepEqual(resolveImage(next.image_id), secondPixel);
  const browse = (direction: 'back' | 'current') => JSON.parse(execFileSync('python3',
    ['-B', '-m', 'playback', direction, '--db', journal], {cwd: repo, encoding: 'utf8'}));
  renameSync(join(root, 'published'), join(root, 'disconnected'));
  const older = browse('back');
  assert.equal(older.image_id, 'synthetic-original');
  assert.equal(older.history_count, 2);
  assert.deepEqual(resolveImage(older.image_id), pixel);
  const oldest = browse('back');
  assert.equal(oldest.action, 'hold');
  assert.equal(oldest.image_id, 'synthetic-original');
  assert.equal(oldest.history_count, 2);
  const resumed = browse('current');
  assert.equal(resumed.image_id, 'synthetic-reshoot');
  assert.equal(resumed.history_count, 2);
  renameSync(join(root, 'disconnected'), join(root, 'published'));
  const journalBefore = readFileSync(journal);
  const sourceManifestBefore = readFileSync(join(second, 'manifest.json'));
  sync(second);
  assert.deepEqual(readFileSync(journal), journalBefore);
  assert.deepEqual(readFileSync(join(second, 'manifest.json')), sourceManifestBefore);
  node('pi/sync.mts', 'rollback', '--store', store);
  assert.equal(JSON.parse(readFileSync(current(), 'utf8')).version, 'synthetic-v1');
  assert.deepEqual(readFileSync(journal), journalBefore);
  assert.deepEqual(resolveImage('synthetic-reshoot'), secondPixel);
});
