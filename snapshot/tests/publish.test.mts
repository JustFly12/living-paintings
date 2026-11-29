import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const publisher = fileURLToPath(new URL('../publish.mts', import.meta.url));
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const original = Buffer.from('synthetic intake photo');
const reference = Buffer.from('synthetic corrected reference');
const generated = Buffer.from('synthetic generated variation');

function writeJson(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

function setup(t: TestContext, decision = 'approved') {
  const root = mkdtempSync(join(tmpdir(), 'lp-publish-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'revisions');
  const cataloguePath = join(root, 'pilot-manifest.json');
  const manifestPath = join(root, 'manifest-input.json');
  const bindingsPath = join(root, 'bindings.json');
  const referencePath = join(root, 'private/reference.png');
  const masters = join(root, 'private/preparation/masters');
  mkdirSync(output);
  mkdirSync(masters, { recursive: true });
  const masterPath = join(masters, digest(generated) + '.png');
  writeFileSync(join(root, 'private/original.png'), original);
  writeFileSync(referencePath, reference);
  writeFileSync(masterPath, generated);
  const catalogue = { schema_version: 1, paintings: [{
    id: 'LP01', name: 'Synthetic work', active_revision: 'r1', variations_allowed: true, personas: [],
    revisions: [{
      id: 'r1',
      original: { path: 'private/original.png', sha256: digest(original) },
      reference: { path: 'private/reference.png', sha256: digest(reference) },
    }],
  }] };
  writeJson(cataloguePath, catalogue);
  const dbPath = join(root, 'private/preparation/review.sqlite3');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY, metadata TEXT NOT NULL, review_note TEXT, decision TEXT NOT NULL)');
  db.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?)').run('candidate-1', JSON.stringify({
    id: 'untrusted-metadata-id', decision: 'approved', painting_id: 'LP01', source_revision: 'r1',
    original_sha256: digest(original), corrected_sha256: digest(reference),
    master_path: 'preparation/masters/' + basename(masterPath), master_sha256: digest(generated),
    chapter: null, position: null, context_tags: [], easter_egg: false, personas: [],
  }), 'Private curator note', decision);
  db.close();

  const originalAsset = { id: 'original-1', painting_id: 'LP01', label: 'Original', kind: 'original', approved: true };
  const candidateAsset = { id: 'variation-1', painting_id: 'LP01', label: 'Variation', kind: 'variation', approved: true };
  const manifest = {
    version: 'test-v1',
    schedule: { timezone: 'Europe/Prague', slots: [{ time: '08:00', period: 'morning', fixed_image: 'original-1' }] },
    assets: [candidateAsset, originalAsset],
  };
  const bindings = {
    'variation-1': { kind: 'candidate', id: 'candidate-1' },
    'original-1': { kind: 'original', id: 'LP01' },
  };

  function publish(newManifest: unknown = manifest, newBindings: unknown = bindings) {
    writeJson(manifestPath, newManifest);
    writeJson(bindingsPath, newBindings);
    return spawnSync(process.execPath, [publisher, '--project', root, '--manifest', manifestPath,
      '--bindings', bindingsPath, '--output', output], { encoding: 'utf8' });
  }

  return { output, publish, manifest, bindings, dbPath, cataloguePath, catalogue, masterPath, referencePath, root };
}

test('prepares a private library with the studio schedule and rechecks image eligibility', async t => {
  const { root, cataloguePath, dbPath } = setup(t);
  const { scheduleArt } = await import('../../admin/schedule-art.ts');
  const { prepareStudioLibrary } = await import('../studio-library.mts');
  const locations = { catalog: cataloguePath, privateDir: join(root, 'private'), timeline: '' };
  const [originalChoice, candidateChoice] = scheduleArt(locations);
  assert.equal(originalChoice.binding.kind, 'original');
  assert.equal(candidateChoice.binding.kind, 'candidate');
  const calendar = {weekday: [{time: '09:30', image: candidateChoice.id}], holiday: [], overrides: {}};
  const revision = prepareStudioLibrary(locations, calendar);
  const data = readFileSync(join(revision, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(data);
  assert.deepEqual(manifest.schedule.calendar, calendar);
  assert.deepEqual(manifest.assets.map((asset: {id: string}) => asset.id), [originalChoice.id, candidateChoice.id]);
  assert.ok(!data.includes('Private curator note'));
  assert.equal(prepareStudioLibrary(locations, calendar), revision);
  const reviews = new DatabaseSync(dbPath);
  reviews.prepare("UPDATE candidates SET decision = 'rejected' WHERE id = ?").run(candidateChoice.id);
  reviews.close();
  assert.deepEqual(scheduleArt(locations).map(item => item.id), [originalChoice.id]);
  assert.throws(() => prepareStudioLibrary(locations, calendar));
  assert.equal(readFileSync(join(revision, 'manifest.json'), 'utf8'), data);
});

test('publishes exactly the scheduler manifest and content-addressed approved bytes, then reuses the revision', t => {
  const { output, publish, manifest, dbPath } = setup(t);
  const priorDb = readFileSync(dbPath);
  const result = publish();
  assert.equal(result.status, 0, result.stderr);
  const revision = result.stdout.trim();
  const index = readFileSync(join(revision, 'index.json'));
  const schedule = readFileSync(join(revision, 'manifest.json'));
  assert.equal(revision, join(output, digest(index)));
  assert.deepEqual(JSON.parse(String(schedule)), manifest);
  assert.deepEqual(JSON.parse(String(index)), {
    schema: 1, manifestSha256: digest(schedule), assets: [
      { id: 'original-1', sha256: digest(reference), bytes: reference.length },
      { id: 'variation-1', sha256: digest(generated), bytes: generated.length },
    ],
  });
  assert.deepEqual(readFileSync(join(revision, 'files', digest(reference))), reference);
  assert.deepEqual(readFileSync(join(revision, 'files', digest(generated))), generated);
  assert.deepEqual(readdirSync(revision).sort(), ['files', 'index.json', 'manifest.json']);
  assert.deepEqual(readFileSync(dbPath), priorDb);
  const repeated = publish();
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(repeated.stdout.trim(), revision);
  assert.deepEqual(readdirSync(output), [basename(revision)]);
});

test('publishes an explicitly selected original when the review database is absent', t => {
  const { publish, manifest, bindings, dbPath } = setup(t);
  rmSync(dbPath);
  const { approved: _, ...asset } = manifest.assets[1];
  const result = publish({ ...manifest, assets: [asset] }, { 'original-1': bindings['original-1'] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(join(result.stdout.trim(), 'manifest.json'), 'utf8')).assets[0].approved, true);
});

for (const decision of ['pending', 'rejected']) {
  test('refuses a ' + decision + ' DB decision despite approved manifest and DB metadata', t => {
    const { output, publish } = setup(t, decision);
    const result = publish();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, new RegExp(decision));
    assert.deepEqual(readdirSync(output), []);
  });
}

test('rejects an unavailable asset even with an approved binding', t => {
  const { output, publish, manifest } = setup(t);
  const result = publish({ ...manifest, assets: [{ ...manifest.assets[0], available: false }, manifest.assets[1]] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unavailable/);
  assert.deepEqual(readdirSync(output), []);
});

for (const source of ['masterPath', 'referencePath'] as const) {
  test('rejects a checksum mismatch in ' + source, t => {
    const fixture = setup(t);
    writeFileSync(fixture[source], 'different bytes');
    const result = fixture.publish();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum/);
    assert.deepEqual(readdirSync(fixture.output), []);
  });
}

test('rejects a missing private master', t => {
  const { masterPath, output, publish } = setup(t);
  rmSync(masterPath);
  const result = publish();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unavailable/);
  assert.deepEqual(readdirSync(output), []);
});

test('refuses even digest-matching source bytes behind a symlink outside the private tree', t => {
  const { referencePath, root, output, publish } = setup(t);
  const externalPath = join(root, 'external.png');
  writeFileSync(externalPath, reference);
  rmSync(referencePath);
  symlinkSync(externalPath, referencePath);
  const result = publish();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unavailable/);
  assert.deepEqual(readdirSync(output), []);
});

test('checks dangling fixed, reveal and chapter references before publishing', t => {
  const { manifest, output, publish } = setup(t);
  const { schedule } = manifest;
  const cases = [
    [{ schedule: { ...schedule, slots: [{ ...schedule.slots[0], fixed_image: 'unknown' }] } }, /fixed_image/],
    [{ schedule: { ...schedule, reveal_pins: { '2026-11-30T08:00': 'variation-1' } } }, /reveal_pins/],
    [{ schedule: { ...schedule, story_days: { 0: 'unknown' } } }, /story_days/],
    [{ schedule: { ...schedule, weather_chapter: 'unknown' } }, /weather_chapter/],
    [{ chapters: { chapter: ['unknown'] } }, /chapters/],
    [{ chapters: { chapter: ['original-1'] } }, /chapters/],
  ] as const;
  for (const [overrides, message] of cases) {
    const result = publish({ ...manifest, ...overrides });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(readdirSync(output), []);
  }
});

test('refuses to reuse a revision whose assets were modified', t => {
  const { output, publish } = setup(t);
  const result = publish();
  assert.equal(result.status, 0, result.stderr);
  const revision = result.stdout.trim();
  const asset = join(revision, 'files', digest(reference));
  writeFileSync(asset, 'modified');
  const repeated = publish();
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stderr, /existing revision/);
  assert.equal(readFileSync(asset, 'utf8'), 'modified');
  assert.deepEqual(readdirSync(output), [basename(revision)]);
});

test('rejects optional manifest fields that explicitly contain null where the scheduler expects objects or arrays', t => {
  const { manifest, publish } = setup(t);
  for (const input of [
    { ...manifest, chapters: null },
    { ...manifest, persona_preferences: null },
    { ...manifest, schedule: { ...manifest.schedule, reveal_pins: null } },
    { ...manifest, schedule: { ...manifest.schedule, quiet: null } },
  ]) {
    const result = publish(input);
    assert.equal(result.status, 1, result.stderr);
  }
});

test('rejects a reveal date without a time and offset', t => {
  const { manifest, publish } = setup(t);
  const result = publish({ ...manifest, schedule: { ...manifest.schedule, reveal_until: '2026-11-30' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /UTC offset/);
});

test('rejects calendar dates that JavaScript would silently normalize', t => {
  const { manifest, publish } = setup(t);
  for (const reveal_until of ['2026-02-29T02:00+01:00', '2026-02-30T08:00:00Z', '2100-02-29T08:00:00Z']) {
    const result = publish({ ...manifest, schedule: { ...manifest.schedule, reveal_until } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /timestamp/);
  }
  const leap = publish({ ...manifest, schedule: { ...manifest.schedule, reveal_until: '2028-02-29T02:00+01:00' } });
  assert.equal(leap.status, 0, leap.stderr);
});

test('rejects UTC offsets in place of a named scheduler timezone', t => {
  const { manifest, publish } = setup(t);
  const result = publish({ ...manifest, schedule: { ...manifest.schedule, timezone: '+02:00' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /timezone/i);
});

test('requires timestamp syntax that the Python 3.9 scheduler accepts', t => {
  const { manifest, publish } = setup(t);
  for (const reveal_until of [
    '2026-11-30T02:00+01',
    '2026-11-30T02:00+0100',
    '2026-11-30T02:00:00.1Z',
  ]) {
    const result = publish({ ...manifest, schedule: { ...manifest.schedule, reveal_until } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /timestamp/);
  }
  for (const reveal_until of ['2026-11-30T02:00:00.123Z', '2026-11-30T02:00:00.123456+01:00']) {
    const result = publish({ ...manifest, schedule: { ...manifest.schedule, reveal_until } });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('requires the real case of a named scheduler timezone', t => {
  const { manifest, publish } = setup(t);
  for (const timezone of ['europe/prague', 'EUROPE/PRAGUE']) {
    const result = publish({ ...manifest, schedule: { ...manifest.schedule, timezone } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /timezone/i);
  }
});

test('publishes weekday, holiday and date override slots in the snapshot manifest', t => {
  const { manifest, publish } = setup(t);
  const calendar = {
    weekday: [{ time: '08:00', image: 'auto' }],
    holiday: [{ time: '10:00', image: 'variation-1' }],
    overrides: { '2028-02-29': [{ time: '09:15', image: 'original-1' }], '2026-12-24': [] },
  };
  const result = publish({ ...manifest, schedule: { ...manifest.schedule, calendar } });
  assert.equal(result.status, 0, result.stderr);
  const published = JSON.parse(readFileSync(join(result.stdout.trim(), 'manifest.json'), 'utf8'));
  assert.deepEqual(published.schedule.calendar, calendar);
});

test('rejects malformed calendar slots and references to assets outside the snapshot', t => {
  const { manifest, output, publish } = setup(t);
  const slot = { time: '08:00', image: 'original-1' };
  const calendar = { weekday: [slot], holiday: [slot], overrides: {} };
  const cases = [
    [null, /calendar must be an object/],
    [{ ...calendar, weekday: undefined }, /weekday/],
    [{ ...calendar, holiday: [{ ...slot, time: '24:00' }] }, /HH:MM/],
    [{ ...calendar, holiday: [{ ...slot, bed: true }] }, /Unknown.*bed/],
    [{ ...calendar, weekday: [slot, { ...slot, image: 'auto' }] }, /Duplicate.*08:00/],
    [{ ...calendar, overrides: { '2026-02-29': [slot] } }, /Invalid.*override.*2026-02-29/i],
    [{ ...calendar, overrides: { '2026-12-24': null } }, /2026-12-24.*array/],
    [{ ...calendar, overrides: { '2026-12-24': [{ ...slot, image: 'unknown' }] } }, /2026-12-24.*unknown/i],
  ] as const;
  for (const [invalid, message] of cases) {
    const result = publish({ ...manifest, schedule: { ...manifest.schedule, calendar: invalid } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  const invalidZone = publish({ ...manifest, schedule: { ...manifest.schedule, calendar, timezone: 'UTC' } });
  assert.equal(invalidZone.status, 1);
  assert.match(invalidZone.stderr, /Europe\/Prague/);
  assert.deepEqual(readdirSync(output), []);
});
