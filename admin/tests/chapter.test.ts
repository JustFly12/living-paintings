import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l+0AAAAASUVORK5CYII=', 'base64');
const retryPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const storyPath = '/?painting=LP02&decision=pending&chapter=under-the-board';
const savePath = '/review/story?painting=LP02&decision=pending&chapter=under-the-board';
let root: string;
let catalog: string;
let privateDir: string;
let origin: string;
let server: ChildProcess;
let second: string;
let tenth: string;
let retry: string;
let alternate: string;
let bedtime: string;

function preparation(...args: string[]) {
  return JSON.parse(execFileSync('python3', ['-m', 'preparation', '--catalog', catalog, '--private-dir', privateDir, ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  }));
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'lp-story-test-'));
  catalog = join(root, 'pilot-manifest.json');
  privateDir = join(root, 'private');
  const source = join(privateDir, 'source.png');
  const newMaster = join(privateDir, 'retry.png');
  await mkdir(privateDir);
  await writeFile(source, png);
  await writeFile(newMaster, retryPng);
  const asset = { path: 'private/source.png', sha256: createHash('sha256').update(png).digest('hex') };
  await writeFile(catalog, JSON.stringify({ schema_version: 1, paintings: [{
    id: 'LP02', name: 'Synthetic story painting', active_revision: 'r1', variations_allowed: true,
    personas: [], revisions: [{ id: 'r1', original: asset, reference: asset }],
  }] }));
  const args = ['--painting', 'LP02', '--revision', 'r1', '--model', 'fixture-model'];
  const story = ['--chapter', 'under-the-board'];
  tenth = preparation('import', source, ...args, ...story, '--prompt-version', 'fixture-v1', '--position', '10').id;
  second = preparation('import', source, ...args, ...story, '--prompt-version', 'fixture-v1', '--position', '2').id;
  preparation('review', tenth, 'approve', '--note', 'Keep this moment');
  preparation('review', second, 'reject', '--note', 'Regenerate this moment');
  retry = preparation('import', newMaster, ...args, ...story, '--prompt-version', 'fixture-v2', '--position', '2', '--retry-of', second).id;
  alternate = preparation('import', newMaster, ...args, ...story, '--prompt-version', 'fixture-alt', '--position', '2').id;
  bedtime = preparation('import', source, ...args, '--prompt-version', 'fixture-v1', '--tag', 'bedtime').id;
  server = spawn(process.execPath, ['admin/server.ts', '--catalog', catalog, '--private-dir', privateDir, '--port', '0'], { cwd: repo });
  origin = await new Promise((resolve, reject) => {
    let errors = '';
    server.stdout?.on('data', (chunk) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    server.stderr?.on('data', (chunk) => { errors += String(chunk); });
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Admin launch exited (${code}): ${errors}`)));
  });
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    await new Promise<void>((resolve) => { server.once('exit', () => resolve()); server.kill(); });
  }
  if (root) await rm(root, { recursive: true, force: true });
});

async function page(path: string) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200);
  return response.text();
}

function saveFeedback(version: string, note: string, path = savePath, requestOrigin = origin, intent = 'save-story-note') {
  return fetch(origin + path, {
    method: 'POST', redirect: 'manual', headers: { Origin: requestOrigin },
    body: new URLSearchParams({ version, 'story-note': note, intent }),
  });
}

test('exposes the whole story from a filtered standalone candidate and when the filter is empty', async () => {
  const standalone = await page(`/?painting=LP02&decision=pending&candidate=${bedtime}`);
  assert.match(standalone, /Whole story/);
  assert.match(standalone, /chapter=under-the-board/);
  preparation('review', tenth, 'reject');
  try {
    const emptyFilter = await page('/?painting=LP02&decision=approved');
    assert.match(emptyFilter, /chapter=under-the-board/);
  } finally {
    preparation('review', tenth, 'approve', '--note', 'Keep this moment');
  }
});

test('shows all ordered moments and labels retries and alternates inside their own moment', async () => {
  const html = await page(storyPath);
  const story = html.match(/<section class="chapter-review"[\s\S]*?<\/section>/)?.[0];
  assert.ok(story);
  assert.ok(story.indexOf('Moment 2') < story.indexOf('Moment 10'));
  for (const [id, status] of [[second, 'Rejected'], [retry, 'Pending'], [alternate, 'Pending'], [tenth, 'Approved']]) {
    const card = story.match(new RegExp(`<a[^>]+href="[^"\\n]*candidate=${id}[^"\\n]*"[\\s\\S]*?<\\/a>`))?.[0];
    assert.ok(card, `Missing link for ${id}`);
    assert.match(card, new RegExp(`/media/master/${id}\\?size=thumb`));
    assert.ok(card.includes(status));
  }
  assert.equal((story.match(/Moment 2\b/g) ?? []).length, 1);
  assert.doesNotMatch(story, new RegExp(bedtime));
  assert.doesNotMatch(story, /Approve master|Reject master/);
  assert.match(story, /Retry of/);
  assert.match(story, /Alternate/);
  const thumbnail = await fetch(`${origin}/media/master/${second}?size=thumb`);
  assert.equal(thumbnail.status, 200);
  assert.match(thumbnail.headers.get('content-type') ?? '', /^image\//);
  const individual = await page(`/?painting=LP02&decision=all&candidate=${second}`);
  assert.match(individual, /Regenerate this moment/);
});

test('saves and explicitly edits feedback without changing individual decisions or notes', async () => {
  const initial = await page(storyPath);
  assert.doesNotMatch(initial, /<textarea[^>]+name="story-note"/);
  const db = new DatabaseSync(join(privateDir, 'preparation', 'review.sqlite3'), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'chapter_feedback'").get(), undefined);
  } finally {
    db.close();
  }
  const editor = await page(`${storyPath}&edit-story=1`);
  const version = editor.match(/name="version" value="([^"]+)"/)?.[1];
  assert.ok(version);
  assert.equal((await saveFeedback(version, 'cross-origin', savePath, 'https://example.invalid')).status, 403);
  assert.equal((await saveFeedback(version, 'missing intent', savePath, origin, '')).status, 400);
  assert.equal((await saveFeedback(version, ' '.repeat(4))).status, 400);
  assert.equal((await saveFeedback(version, 'x'.repeat(1201))).status, 400);
  assert.equal((await saveFeedback(version, 'wrong chapter', savePath.replace('under-the-board', 'missing'))).status, 404);
  const saved = await saveFeedback(version, 'Lime moves well.\nWatch the <board> & color.');
  assert.equal(saved.status, 303);
  const location = new URL(saved.headers.get('location') ?? '', origin);
  assert.equal(location.searchParams.get('chapter'), 'under-the-board');
  assert.equal(location.searchParams.get('decision'), 'pending');
  const readOnly = await page(location.pathname + location.search);
  assert.match(readOnly, /Lime moves well\.\nWatch the &lt;board&gt; &amp; color\./);
  assert.doesNotMatch(readOnly, /<textarea[^>]+name="story-note"/);
  const reopened = await page(`${storyPath}&edit-story=1`);
  assert.match(reopened, /<textarea[^>]+name="story-note"[^>]*>Lime moves well\./);
  const nextVersion = reopened.match(/name="version" value="([^"]+)"/)?.[1];
  assert.ok(nextVersion);
  assert.equal((await saveFeedback(version, 'Stale')).status, 409);
  const both = await Promise.all([saveFeedback(nextVersion, 'First current edit'), saveFeedback(nextVersion, 'Second current edit')]);
  assert.deepEqual(both.map((response) => response.status).sort(), [303, 409]);
  assert.match(await page(storyPath), /(?:First|Second) current edit/);
  const moment = preparation('inspect', second);
  assert.equal(moment.decision, 'rejected');
  assert.equal(moment.review_note, 'Regenerate this moment');
  assert.equal(preparation('inspect', tenth).decision, 'approved');
  assert.equal(preparation('inspect', retry).decision, 'pending');
});
