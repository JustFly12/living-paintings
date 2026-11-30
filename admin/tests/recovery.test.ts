import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCandidates, loadPaintings, masterMedia, sourceMedia } from '../catalogue.ts';
import { loadChapterFeedback, newFeedbackVersion, writeChapterFeedback } from '../chapter.ts';
import { loadSchedule, saveSchedule, scheduleVersion } from '../schedule-store.ts';
import { prepareStudioLibrary } from '../../snapshot/studio-library.mts';

const script = fileURLToPath(new URL('../recovery.mts', import.meta.url));
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const photo = 'synthetic source photograph';
const reference = 'synthetic corrected reference';
const master = 'synthetic generated story frame';
const masterPath = `preparation/masters/${digest(master)}.png`;
const override = { time: '09:15', image: 'auto' };

function locations(project: string) {
  return { catalog: join(project, 'pilot-manifest.json'), privateDir: join(project, 'private'), timeline: '' };
}

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lp-recovery-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'synthetic-project');
  const source = locations(project);
  const backup = join(root, 'backup');
  const restored = join(root, 'restored');
  const { privateDir } = source;
  mkdirSync(join(privateDir, 'preparation/masters'), { recursive: true });
  writeFileSync(join(privateDir, 'photo.png'), photo);
  writeFileSync(join(privateDir, 'reference.png'), reference);
  writeFileSync(join(privateDir, masterPath), master);
  writeFileSync(join(privateDir, '.env'), 'synthetic secret outside the catalogue');
  writeFileSync(source.catalog, JSON.stringify({
    schema_version: 1, paintings: [{ id: 'LP01', name: 'Synthetic work', active_revision: 'r1',
      variations_allowed: true, personas: [], revisions: [{ id: 'r1',
        original: { path: 'private/photo.png', sha256: digest(photo) },
        reference: { path: 'private/reference.png', sha256: digest(reference) },
      }],
    }],
  }));
  const review = new DatabaseSync(join(privateDir, 'preparation/review.sqlite3'));
  t.after(() => review.close());
  review.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;');
  review.exec('CREATE TABLE candidates (id TEXT PRIMARY KEY, metadata TEXT, review_note TEXT, decision TEXT)');
  review.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?)').run('synthetic-frame', JSON.stringify({
    painting_id: 'LP01', source_revision: 'r1', original_sha256: digest(photo), corrected_sha256: digest(reference),
    master_path: masterPath, master_sha256: digest(master), chapter: 'synthetic-story', position: 1,
    context_tags: [], personas: [], easter_egg: false,
  }), 'Saved image note', 'approved');
  assert.equal(writeChapterFeedback(privateDir, 'LP01', 'synthetic-story', newFeedbackVersion, 'Saved story note'), true);
  assert.equal(saveSchedule(privateDir, '2026-12-01', 'day', [override], scheduleVersion(loadSchedule(privateDir))), true);
  const prepared = prepareStudioLibrary(source, loadSchedule(privateDir));
  const payload = join('private', 'revisions', basename(prepared), 'files', digest(master));

  function run(...args: string[]) {
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  }

  return { project, source, backup, restored, review, prepared, payload, run };
}

test('restores open SQLite state, catalogue media and the prepared frame revision to a fresh root', t => {
  const { project, source, backup, restored, review, prepared, payload, run } = setup(t);
  const saved = run('backup', '--project', project, '--destination', backup);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(statSync(backup).mode & 0o777, 0o700);
  assert.equal(statSync(join(backup, 'private/preparation/review.sqlite3')).mode & 0o777, 0o600);
  assert.equal(existsSync(join(backup, 'private', '.env')), false);
  assert.equal(existsSync(join(backup, 'private/preparation/review.sqlite3-wal')), false);

  review.exec("UPDATE candidates SET review_note = 'Later edit', decision = 'rejected'");
  assert.equal(saveSchedule(source.privateDir, '2026-12-01', 'reset', [], scheduleVersion(loadSchedule(source.privateDir))), true);
  rmSync(source.catalog);
  const recovered = run('restore', '--backup', backup, '--destination', restored);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(statSync(restored).mode & 0o777, 0o700);
  const target = locations(restored);
  const [candidate] = loadCandidates(target.privateDir);
  assert.equal(candidate.decision, 'approved');
  assert.equal(candidate.review_note, 'Saved image note');
  assert.equal(loadChapterFeedback(target.privateDir, 'LP01', 'synthetic-story')?.note, 'Saved story note');
  const calendar = loadSchedule(target.privateDir);
  assert.deepEqual(calendar.overrides['2026-12-01'], [override]);

  const revision = loadPaintings(target.catalog)[0].revisions[0];
  assert.equal(readFileSync(sourceMedia(target, revision, 'photo')!.path, 'utf8'), photo);
  assert.equal(readFileSync(sourceMedia(target, revision, 'reference')!.path, 'utf8'), reference);
  assert.equal(readFileSync(masterMedia(target.privateDir, candidate)!.path, 'utf8'), master);
  assert.equal(readFileSync(join(restored, payload), 'utf8'), master);
  assert.equal(basename(prepareStudioLibrary(target, calendar)), basename(prepared));

  const attemptedOverwrite = run('restore', '--backup', backup, '--destination', restored);
  assert.equal(attemptedOverwrite.status, 1, attemptedOverwrite.stderr);
  assert.match(attemptedOverwrite.stderr, /already exists/i);
  assert.equal(loadCandidates(target.privateDir)[0].review_note, 'Saved image note');
});

test('refuses corrupted and incomplete backups without leaving a restore destination', t => {
  const { project, backup, restored, payload, run } = setup(t);
  const saved = run('backup', '--project', project, '--destination', backup);
  assert.equal(saved.status, 0, saved.stderr);
  const asset = join(backup, payload);
  writeFileSync(asset, Buffer.alloc(Buffer.byteLength(master)));
  const damage = run('restore', '--backup', backup, '--destination', restored);
  assert.equal(damage.status, 1, damage.stderr);
  assert.match(damage.stderr, /sha256/i);
  assert.equal(existsSync(restored), false);
  rmSync(asset);
  const incomplete = run('restore', '--backup', backup, '--destination', restored);
  assert.equal(incomplete.status, 1, incomplete.stderr);
  assert.match(incomplete.stderr, /missing|ENOENT/i);
  assert.equal(existsSync(restored), false);
});

test('validates source artwork and snapshot payloads before retaining a backup', t => {
  const { project, source, backup, payload, run } = setup(t);
  const original = join(source.privateDir, 'photo.png');
  writeFileSync(original, 'damaged photo');
  const corruptOriginal = run('backup', '--project', project, '--destination', backup);
  assert.equal(corruptOriginal.status, 1, corruptOriginal.stderr);
  assert.match(corruptOriginal.stderr, /sha256|checksum/i);
  assert.equal(existsSync(backup), false);
  writeFileSync(original, photo);
  writeFileSync(join(project, payload), 'damaged frame');
  const corruptFrame = run('backup', '--project', project, '--destination', backup);
  assert.equal(corruptFrame.status, 1, corruptFrame.stderr);
  assert.match(corruptFrame.stderr, /sha256|checksum/i);
  assert.equal(existsSync(backup), false);
});

test('protects existing and nested destinations and refuses a symlink inside the catalogue', t => {
  const { project, source, backup, restored, run } = setup(t);
  mkdirSync(backup);
  writeFileSync(join(backup, 'keep'), 'existing bytes');
  const conflict = run('backup', '--project', project, '--destination', backup);
  assert.equal(conflict.status, 1, conflict.stderr);
  assert.match(conflict.stderr, /already exists/i);
  assert.equal(readFileSync(join(backup, 'keep'), 'utf8'), 'existing bytes');
  const nested = run('backup', '--project', project, '--destination', join(project, 'nested'));
  assert.equal(nested.status, 1, nested.stderr);
  assert.match(nested.stderr, /outside|nested/i);

  const original = join(source.privateDir, 'photo.png');
  rmSync(original);
  const external = join(backup, 'original.png');
  writeFileSync(external, photo);
  symlinkSync(external, original);
  const linked = run('backup', '--project', project, '--destination', restored);
  assert.equal(linked.status, 1, linked.stderr);
  assert.match(linked.stderr, /symlink|symbolic link/i);
  assert.equal(existsSync(restored), false);
});

test('backs up managed persona crops and generation receipts but excludes scratch files', t => {
  const { project, source, backup, restored, run } = setup(t);
  const catalog = JSON.parse(readFileSync(source.catalog, 'utf8'));
  mkdirSync(join(source.privateDir, 'references')); mkdirSync(join(source.privateDir, 'persona-references'));
  writeFileSync(join(source.privateDir, 'references/reference.png'), reference);
  catalog.paintings[0].revisions[0].reference.path = 'private/references/reference.png';
  catalog.paintings[0].personas = [{id:'LP01:fern',name:'Fern',description:'fixture'}];
  writeFileSync(source.catalog, JSON.stringify(catalog));
  const crop = 'synthetic persona crop';
  writeFileSync(join(source.privateDir, 'persona-references/LP01-fern-r1.png'), crop);
  const entry = {path:'private/persona-references/LP01-fern-r1.png',sha256:digest(crop),painting_id:'LP01',source_revision:'r1',source_path:'private/references/reference.png',source_sha256:digest(reference),crop_normalized:[0,0,1,1],reuse:'source-only',use_note:'fixture'};
  writeFileSync(join(source.privateDir, 'persona-references/index.json'), JSON.stringify({schema_version:1,references:{'LP01:fern':entry}}));
  mkdirSync(join(source.privateDir, 'generation/plan-one'), {recursive:true});
  writeFileSync(join(source.privateDir, 'generation/plan-one/scene-one.json'), JSON.stringify({schema_version:1,plan_id:'plan-one',scene_id:'scene-one',mode:'variation'}));
  writeFileSync(join(source.privateDir, 'generation/plan-one/scratch.tmp'), 'secret');
  writeFileSync(join(source.privateDir, 'persona-references/scratch.png'), 'unindexed');
  const saved=run('backup','--project',project,'--destination',backup);
  assert.equal(saved.status,0,saved.stderr);
  assert.equal(existsSync(join(backup,'private/generation/plan-one/scene-one.json')),true);
  assert.equal(existsSync(join(backup,'private/generation/plan-one/scratch.tmp')),false);
  assert.equal(existsSync(join(backup,'private/persona-references/scratch.png')),false);
  assert.equal(run('restore','--backup',backup,'--destination',restored).status,0);
  assert.equal(readFileSync(join(restored,entry.path),'utf8'),crop);
  assert.equal(JSON.parse(readFileSync(join(restored,'private/generation/plan-one/scene-one.json'),'utf8')).scene_id,'scene-one');
  writeFileSync(join(backup,entry.path),'damaged crop');
  const badRestore=run('restore','--backup',backup,'--destination',join(project,'../damaged-restore'));
  assert.equal(badRestore.status,1); assert.match(badRestore.stderr,/hash|sha256/i);
});

test('rejects invalid managed briefs and symlinked generation plans', t => {
  const { project, source, backup, restored, run } = setup(t);
  const generation = join(source.privateDir, 'generation');
  mkdirSync(join(generation, 'trial'), {recursive:true});
  writeFileSync(join(generation,'trial','scene.json'), JSON.stringify({schema_version:1,plan_id:'wrong',scene_id:'scene',mode:'variation'}));
  const invalid=run('backup','--project',project,'--destination',backup);
  assert.equal(invalid.status,1); assert.match(invalid.stderr,/invalid generation brief/i);
  rmSync(join(generation,'trial'),{recursive:true});
  mkdirSync(restored); symlinkSync(restored,join(generation,'trial'));
  const linked=run('backup','--project',project,'--destination',backup);
  assert.equal(linked.status,1); assert.match(linked.stderr,/symbolic link/i);
});

test('requires an imported candidate’s private generation brief to match its recorded hash', t => {
  const {project,source,backup,review,run}=setup(t);
  mkdirSync(join(source.privateDir,'generation/trial'),{recursive:true});
  const brief=JSON.stringify({schema_version:1,plan_id:'trial',scene_id:'scene',mode:'variation'});
  writeFileSync(join(source.privateDir,'generation/trial/scene.json'),brief);
  const row=review.prepare('SELECT metadata FROM candidates WHERE id=?').get('synthetic-frame')!;
  const metadata=JSON.parse(String(row.metadata));
  Object.assign(metadata,{prompt_version:'private/generation/trial/scene.json',scene_brief_sha256:digest('different')});
  review.prepare('UPDATE candidates SET metadata=? WHERE id=?').run(JSON.stringify(metadata),'synthetic-frame');
  const result=run('backup','--project',project,'--destination',backup);
  assert.equal(result.status,1); assert.match(result.stderr,/sha256|checksum/i);
});
