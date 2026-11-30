import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

const cli = new URL('./brief.ts', import.meta.url);
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');
const rejected = sha256('rejected M1');
const approved = sha256('approved M2');
const chapter = 'under-the-board';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lp-brief-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function asset(path: string, content: string) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
    return { path, sha256: sha256(content) };
  }
  const paintings = ['LP02', 'LP03', 'LP04'].map(id => ({
    id,
    name: id,
    active_revision: 'r1',
    variations_allowed: id !== 'LP03',
    personas: [{ id: id + ':one', name: 'One', description: 'A small painted figure.' }],
    revisions: [{
      id: 'r1',
      original: asset(`private/originals/${id}-r1.png`, id + ' photo'),
      reference: asset(`private/references/${id}-r1.png`, id + ' artwork'),
    }],
  }));
  writeFileSync(join(root, 'pilot-manifest.json'), JSON.stringify({ schema_version: 1, paintings }));
  const dbPath = join(root, 'private/preparation/review.sqlite3');
  mkdirSync(join(dbPath, '..'));
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE candidates (id TEXT PRIMARY KEY, metadata TEXT, decision TEXT, review_note TEXT);
    CREATE TABLE chapter_feedback (painting_id TEXT, chapter TEXT, note TEXT, version TEXT);
    INSERT INTO chapter_feedback VALUES ('LP02', 'under-the-board', 'Hold the horizon across all three moments.', '1');`);
  const revision = paintings[0].revisions[0];
  for (const [id, position, decision, note] of [
    [rejected, 1, 'rejected', 'Move the fish farther from the board.'],
    [approved, 2, 'approved', 'The middle frame reads well.'],
  ] as const) {
    const content = 'synthetic review master ' + position;
    const master = asset(`private/preparation/masters/${sha256(content)}.png`, content);
    db.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?)').run(id, JSON.stringify({
      painting_id: 'LP02', source_revision: 'r1', chapter, position,
      original_sha256: revision.original.sha256, corrected_sha256: revision.reference.sha256,
      master_path: master.path.slice('private/'.length), master_sha256: master.sha256,
    }), decision, note);
  }
  db.close();
  return {
    root, dbPath, paintings, asset,
    run(scenes: unknown, plan = 'trial') {
      writeFileSync(join(root, 'plan.json'), JSON.stringify(scenes));
      return spawnSync(process.execPath, [cli.pathname, plan, 'plan.json'], { cwd: root, encoding: 'utf8' });
    },
    job(plan: string, scene: string) {
      return JSON.parse(readFileSync(join(root, 'private/generation', plan, scene + '.json'), 'utf8'));
    },
  };
}

const variation = {
  id: 'rainy-table', mode: 'variation', painting: 'LP04',
  context: { season: 'spring', daypart: 'daylight', weather: 'rain' },
  personas: [{ id: 'LP04:one', cue: 'Keep the hand cropped at the original edge.' }],
  visible_cues: ['Cool rain-filtered light falls on the tabletop.'],
  review: { title: 'Rain at the table', intent: 'A spring afternoon game under a soft grey sky.' },
};

const retry = {
  id: 'retry-m1', mode: 'retry', painting: 'LP02', retry_of: rejected,
  context: { daypart: 'sunset' }, personas: [{ id: 'LP02:one', cue: 'The fish approaches from the right.' }],
  visible_cues: ['Leave visibly more water between the fish and board.'],
  review: { title: 'A longer approach', intent: 'The fish is farther from the board in the first moment.' },
};

test('writes one private brief per scene and repeating identical input reuses the plan', t => {
  const f = fixture(t);
  const first = f.run([variation]);
  assert.equal(first.status, 0, first.stderr);
  const job = f.job('trial', variation.id);
  assert.equal(job.scene_id, variation.id);
  assert.deepEqual(job.context_tags, ['spring', 'daylight', 'rain']);
  assert.equal(job.source.reference.sha256, f.paintings[2].revisions[0].reference.sha256);
  assert.equal(job.personas[0].role, 'native');
  assert.ok(job.generation_instructions.some((line: string) => line.includes(variation.visible_cues[0])));
  const dir = join(f.root, 'private/generation/trial');
  const path = join(dir, 'rainy-table.json');
  const firstStat = statSync(path);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(firstStat.mode & 0o777, 0o600);
  const second = f.run([variation]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(statSync(path).ino, firstStat.ino);
  assert.equal(statSync(path).mtimeMs, firstStat.mtimeMs);
  assert.deepEqual(f.job('trial', variation.id), job);
  const changed = f.run([{ ...variation, visible_cues: ['Different cue.'] }]);
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /different.*new plan ID/i);
  assert.deepEqual(f.job('trial', variation.id), job);
});

test('retries one rejected position with both private notes and approved siblings in read-only references', t => {
  const f = fixture(t);
  const before = readFileSync(f.dbPath);
  const result = f.run([retry]);
  assert.equal(result.status, 0, result.stderr);
  const job = f.job('trial', retry.id);
  assert.equal(job.retry_of, rejected);
  assert.deepEqual(job.story, { id: chapter, position: 1 });
  assert.deepEqual(job.feedback, {
    story_note: 'Hold the horizon across all three moments.',
    individual_note: 'Move the fish farther from the board.',
  });
  assert.equal(job.continuity.selected_candidate.id, rejected);
  assert.deepEqual(job.continuity.approved_siblings.map((sibling: { id: string }) => sibling.id), [approved]);
  assert.deepEqual(readdirSync(join(f.root, 'private/generation/trial')), ['retry-m1.json']);
  assert.deepEqual(readFileSync(f.dbPath), before);
  const againstApproved = f.run([{ ...retry, retry_of: approved }], 'unapproved-command');
  assert.notEqual(againstApproved.status, 0);
  assert.match(againstApproved.stderr, /rejected/i);
});

test('a revised whole story carries all prior versions by source position into a separate draft', t => {
  const f = fixture(t);
  const alternate = sha256('another M1 version');
  const reviews = new DatabaseSync(f.dbPath);
  reviews.prepare('INSERT INTO candidates VALUES (?, ?, ?, ?)').run(alternate, JSON.stringify({
    painting_id: 'LP02', source_revision: 'r1', chapter, position: 1,
  }), 'approved', 'Keep the clearer stripes from this version.');
  reviews.close();
  const before = readFileSync(f.dbPath);
  const scenes = [2, 1].map(position => {
    const { retry_of, ...details } = retry;
    return {
      ...details, id: 'draft-m' + position, mode: 'story',
      story: { id: 'under-the-board-v2', revises: chapter, position },
    };
  });
  const result = f.run(scenes);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'private/generation/trial/draft-m1.json', 'private/generation/trial/draft-m2.json',
  ]);
  for (const position of [1, 2]) {
    const job = f.job('trial', 'draft-m' + position);
    assert.deepEqual(job.story, { id: 'under-the-board-v2', position, revises: chapter });
    assert.equal(job.retry_of, null);
    assert.equal(job.feedback.story_note, 'Hold the horizon across all three moments.');
    assert.equal(job.feedback.individual_note, null);
    const moments = job.feedback.original_moments;
    assert.deepEqual(moments.map((moment: { source_position: number }) => moment.source_position), [1, 2]);
    assert.equal(moments[0].versions.length, 2);
    assert.deepEqual(moments[0].versions.find((version: { candidate_id: string }) => version.candidate_id === rejected), {
      candidate_id: rejected, source_revision: 'r1', decision: 'rejected', note: 'Move the fish farther from the board.',
    });
    assert.deepEqual(moments[0].versions.find((version: { candidate_id: string }) => version.candidate_id === alternate), {
      candidate_id: alternate, source_revision: 'r1', decision: 'approved', note: 'Keep the clearer stripes from this version.',
    });
    assert.deepEqual(moments[1].versions, [{
      candidate_id: approved, source_revision: 'r1', decision: 'approved', note: 'The middle frame reads well.',
    }]);
  }
  assert.deepEqual(readFileSync(f.dbPath), before);
  assert.equal(f.job('trial', 'draft-m2').continuity.previous_scene_id, 'draft-m1');
  const db = new DatabaseSync(f.dbPath);
  const importedPath = 'private/generation/trial/draft-m1.json';
  db.prepare('INSERT INTO candidates VALUES (?, ?, ?, NULL)').run(sha256('imported draft M1'), JSON.stringify({
    painting_id: 'LP02', chapter: 'under-the-board-v2', position: 1, prompt_version: importedPath,
    scene_brief_sha256: sha256(readFileSync(join(f.root, importedPath), 'utf8')),
  }), 'pending');
  db.close();
  const resumed = f.run(scenes);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(f.run(scenes, 'unrelated').stderr, /new story ID/i);

  const gap = f.run([{ ...scenes[0], story: { ...scenes[0].story, position: 3 } }, scenes[1]], 'gap');
  assert.notEqual(gap.status, 0);
  assert.match(gap.stderr, /contiguous/i);
  const overlap = f.run(scenes.map(scene => ({ ...scene, story: { ...scene.story, id: chapter } })), 'overlap');
  assert.notEqual(overlap.status, 0);
  assert.match(overlap.stderr, /new story ID/i);
});

test('validates the whole plan before writing and refuses out-of-directory sources or output', t => {
  const f = fixture(t);
  const tampered = f.run([variation, { ...variation, id: 'no-variation', painting: 'LP03' }]);
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /does not allow variations/i);
  assert.throws(() => readdirSync(join(f.root, 'private/generation')), { code: 'ENOENT' });
  assert.notEqual(f.run([variation, variation]).status, 0);
  const foreign = f.run([{ ...variation, personas: [{ id: 'LP02:one', cue: 'A tiny painted cue.' }] }]);
  assert.notEqual(foreign.status, 0);
  assert.match(foreign.stderr, /cameo.*visual reference/i);
  const reference = join(f.root, f.paintings[2].revisions[0].reference.path);
  writeFileSync(reference, 'different bytes');
  assert.match(f.run([variation]).stderr, /checksum mismatch/i);
  f.asset(f.paintings[2].revisions[0].reference.path, 'LP04 artwork');
  symlinkSync(join(f.root, 'private/references'), join(f.root, 'private/generation'));
  assert.match(f.run([variation]).stderr, /generation.*directory/i);
  assert.notEqual(f.run([variation], '../escape').status, 0);
});

test('uses a checked portable crop for an explicitly requested cross-painting cameo', t => {
  const f = fixture(t);
  const source = f.paintings[0].revisions[0].reference;
  const crop = f.asset('private/persona-references/LP02-one-r1.png', 'synthetic crop');
  const reference = {
    ...crop, painting_id: 'LP02', source_revision: 'r1', source_path: source.path, source_sha256: source.sha256,
    crop_normalized: [0.1, 0.1, 0.9, 0.9], reuse: 'cameo', use_note: 'Keep the painted silhouette simple.',
  };
  function writeIndex(reuse: string) {
    writeFileSync(join(f.root, 'private/persona-references/index.json'), JSON.stringify({
      schema_version: 1, references: { 'LP02:one': { ...reference, reuse } },
    }));
  }
  const scene = {
    ...variation, personas: [...variation.personas, { id: 'LP02:one', cue: 'A tiny painted shape on the card back.' }],
    review: { ...variation.review, easterEggDetail: 'A hidden painted figure on one card back.' },
  };
  writeIndex('cameo');
  const result = f.run([scene]);
  assert.equal(result.status, 0, result.stderr);
  const job = f.job('trial', variation.id);
  assert.equal(job.personas[1].role, 'cameo');
  assert.deepEqual(job.personas[1].reference, reference);
  assert.equal(job.review.easterEggDetail, scene.review.easterEggDetail);
  writeIndex('source-only');
  assert.match(f.run([scene], 'source-only').stderr, /cameo.*visual reference/i);
  writeIndex('cameo');
  writeFileSync(join(f.root, crop.path), 'tampered crop');
  assert.match(f.run([scene], 'tampered').stderr, /crop hash mismatch/i);
});
