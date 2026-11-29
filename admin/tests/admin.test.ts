import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, rm, symlink, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const adminDir = fileURLToPath(new URL('../', import.meta.url));
const repo = process.env.LP_ADMIN_TEST_REPO ?? fileURLToPath(new URL('../../', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l+0AAAAASUVORK5CYII=', 'base64');
const servers: ChildProcess[] = [];
let root: string;
let catalog: string;
let privateDir: string;
let origin: string;
let second: string;
let tenth: string;
let sleeping: string;
const approach = 'b78bcefab1ff9e3b047f831404b7c7bca9f8a9e3cb4a62ecc7cd599910077eaf';

function preparation(...args: string[]) {
  return JSON.parse(execFileSync('python3', ['-m', 'preparation', '--catalog', catalog, '--private-dir', privateDir, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  }));
}

function launch(assetRoot = privateDir): Promise<string> {
  const child = spawn(process.execPath, ['server.ts', '--catalog', catalog, '--private-dir', assetRoot, '--timeline', join(repo, 'examples', 'seven-day-timeline.csv'), '--port', '0'], { cwd: adminDir });
  servers.push(child);
  return new Promise((resolve, reject) => {
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.stderr?.on('data', (chunk: Buffer) => { output += String(chunk); });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Admin launch exited (${code}): ${output}`)));
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'lp-admin-test-'));
  catalog = join(root, 'pilot-manifest.json');
  privateDir = join(root, 'private');
  await mkdir(privateDir);
  const inside = join(privateDir, 'source.png');
  const outside = join(root, 'secret.png');
  await writeFile(inside, png);
  await writeFile(outside, 'other private data');
  await symlink(outside, join(privateDir, 'escaped.png'));
  const digest = createHash('sha256').update(png).digest('hex');
  const asset = { path: 'private/source.png', sha256: digest };
  const artwork = (id: string, name: string, allow: boolean, reference = asset) => ({
    id, name, active_revision: 'r1', variations_allowed: allow,
    personas: [{ id: `${id}:one`, name: 'Persona One', description: 'One fixture persona' }],
    revisions: [{ id: 'r1', original: asset, reference, quality_notes: 'Fixture light' }],
  });
  await writeFile(catalog, JSON.stringify({ schema_version: 1, paintings: [
    artwork('LP01', 'Forest Clearing', true),
    artwork('LP02', 'Mermaid at Sunset', true),
    artwork('LP03', 'Original Only', false),
    artwork('LP04', 'Escaped Source', true, { ...asset, path: 'private/escaped.png' }),
  ] }));
  const args = ['import', inside, '--painting', 'LP02', '--revision', 'r1', '--model', 'fixture-model', '--prompt-version', 'fixture-v1', '--persona', 'LP02:one'];
  tenth = preparation(...args, '--chapter', 'under-the-board', '--position', '10').id;
  second = preparation(...args, '--chapter', 'under-the-board', '--position', '2').id;
  sleeping = preparation(...args, '--tag', 'bedtime').id;
  const moment = preparation(...args, '--chapter', 'under-the-board', '--position', '1').id;
  // Give a synthetic image the receipt’s ID in the disposable catalogue.
  const db = new DatabaseSync(join(privateDir, 'preparation', 'review.sqlite3'));
  db.prepare('UPDATE candidates SET id = ? WHERE id = ?').run(approach, moment);
  db.close();
  origin = await launch();
});

after(async () => {
  await Promise.all(servers.map((child) => child.exitCode === null && child.signalCode === null
    ? new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.kill(); })
    : undefined));
  if (root) await rm(root, { recursive: true, force: true });
});

async function page(path: string) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200);
  return response.text();
}

function review(id: string, version: string, action: string, note: string, requestOrigin = origin) {
  return fetch(`${origin}/review/${id}`, {
    method: 'POST', redirect: 'manual', headers: { Origin: requestOrigin },
    body: new URLSearchParams({ version, action, note }),
  });
}

test('renders actual candidates, ascending chapter moments, and independent bedtime', async () => {
  const html = await page('/?painting=LP02&decision=pending');
  assert.match(html, /Mermaid at Sunset/);
  assert.match(html, /Under the board/);
  assert.ok(html.indexOf('Moment 2') < html.indexOf('Moment 10'));
  assert.match(html, /Independent candidates/);
  assert.match(html, /Bedtime/);
  const detail = await page(`/?candidate=${second}`);
  assert.match(detail, /Corrected reference/);
  assert.match(detail, /Generated master/);
  assert.match(detail, /Persona One/);
  assert.match(detail, /fixture-model/);
});

test('records explicit decisions and notes in the preparation CLI and rejects stale reviews', async () => {
  const pending = await page(`/?candidate=${second}`);
  assert.match(pending, />Use on frame<\/button>/);
  assert.match(pending, />Leave out<\/button>/);
  assert.match(pending, /eligible for future playback/i);
  const version = pending.match(/name="version" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(version);
  assert.equal((await review(second, version, 'approve', 'blocked', 'https://example.invalid')).status, 403);
  assert.equal((await review(second, version, 'approve', 'blocked', 'null')).status, 403);
  const approved = await review(second, version, 'approve', 'Keep <Lime> & Amber');
  assert.equal(approved.status, 303);
  assert.match(approved.headers.get('location') ?? '', /decision=approved/);
  assert.equal(preparation('inspect', second).decision, 'approved');
  assert.equal(preparation('inspect', second).review_note, 'Keep <Lime> & Amber');
  const completed = await page(approved.headers.get('location')!);
  assert.match(completed, /role="status">Decision saved/);
  assert.match(completed, /Eligible for playback/);
  assert.match(completed, /class="saved-note">Keep &lt;Lime&gt; &amp; Amber<\/dd>/);
  assert.match(completed, /decision=pending[^"]*#selected-painting">Next pending image/);
  const editor = completed.match(/<details class="decision-editor">([\s\S]+?)<\/details>/)?.[1];
  assert.ok(editor);
  assert.match(editor, /Edit decision/);
  assert.match(editor, /<textarea[^>]*>Keep &lt;Lime&gt; &amp; Amber<\/textarea>/);
  assert.doesNotMatch(completed.replace(editor, ''), /name="action"|<textarea/);
  assert.match(await page(`/?decision=approved&candidate=${second}`), /class="saved-note"/);
  assert.doesNotMatch(await page('/?painting=LP02&decision=pending'), /Moment 2\b/);
  assert.equal((await review(second, version, 'reject', 'stale')).status, 409);
  assert.equal(preparation('inspect', second).decision, 'approved');
  const bedtime = await page(`/?candidate=${sleeping}`);
  const bedtimeVersion = bedtime.match(/name="version" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(bedtimeVersion);
  assert.equal((await review(sleeping, bedtimeVersion, 'reject', 'Too dark')).status, 303);
  assert.equal(preparation('inspect', sleeping).decision, 'rejected');
  const excluded = await page(`/?decision=rejected&candidate=${sleeping}`);
  assert.match(excluded, /Left out of playback/);
  assert.match(excluded, /class="saved-note">Too dark<\/dd>/);
});

test('serves allowlisted media and omits cross-origin and escaped files', async () => {
  const media = `${origin}/media/master/${tenth}`;
  const response = await fetch(media);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal((await fetch(media, { headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
  assert.equal((await fetch(media, { headers: { Origin: 'https://example.invalid' } })).status, 403);
  const badHostStatus = await new Promise<number | undefined>((resolve, reject) => {
    get(media, { headers: { Host: 'outside.invalid' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).once('error', reject);
  });
  assert.equal(badHostStatus, 403);
  assert.equal((await fetch(`${origin}/media/source/LP04/r1/reference`)).status, 404);
  assert.equal((await fetch(`${origin}/media/source/LP02/r1/reference?path=${encodeURIComponent(catalog)}`)).status, 200);
  assert.equal((await fetch(`${origin}/media/source/LP02/r1/%2e%2e%2fsecret.png`)).status, 404);
});

test('shows an originals-only work and a usable empty state before any import', async () => {
  const html = await page('/?painting=LP03');
  assert.match(html, /Originals only/);
  assert.doesNotMatch(html, /name="action"/);
  const empty = join(root, 'empty-private');
  await mkdir(empty);
  const emptyOrigin = await launch(empty);
  const response = await fetch(emptyOrigin);
  assert.equal(response.status, 200);
  const emptyPage = await response.text();
  assert.match(emptyPage, /No candidates to review/);
  assert.match(emptyPage, /File unavailable/);
  await assert.rejects(stat(join(empty, 'preparation', 'review.sqlite3')), { code: 'ENOENT' });
});

test('shows the saved synthetic week with schedule modes and outcomes', async () => {
  const html = await page('/timeline');
  for (const phrase of ['Synthetic simulation', 'Pinned reveal', 'Story', 'Bedtime', 'Automatic', 'Quiet', 'Away', 'Held', 'Neutral fallback']) {
    assert.ok(html.includes(phrase), `Timeline is missing ${phrase}`);
  }
  assert.match(html, /Lime reappears beside Amber/);
  assert.equal((await fetch(`${origin}/timeline`, { method: 'POST', headers: { Origin: origin } })).status, 405);
});

test('filters timeline sections by day and links back to all days', async () => {
  const all = await page('/timeline');
  assert.match(all, /href="\/timeline\?day=2026-12-02"/);
  assert.equal([...all.matchAll(/id="day-\d{4}-\d{2}-\d{2}"/g)].length, 7);
  const absent = await page('/timeline?day=1900-01-01');
  assert.match(absent, /href="\/timeline" aria-current="page">All days<\/a>/);

  const filtered = await page('/timeline?day=2026-12-02');
  assert.match(filtered, /href="\/timeline\?day=2026-12-02" aria-current="page"/);
  assert.match(filtered, /href="\/timeline">All days<\/a>/);
  assert.deepEqual([...filtered.matchAll(/id="day-([\d-]+)"/g)].map((match) => match[1]), ['2026-12-02']);
  assert.match(filtered, /Lime approaches the board/);
  assert.doesNotMatch(filtered, /Lime reappears beside Amber/);
});

test('identifies timeline illustrations and keeps the displayed image on holds', async () => {
  const day = await page('/timeline?day=2026-12-02');
  const source = '/media/source/LP01/r1/reference?size=thumb';
  const master = `/media/master/${approach}?size=thumb`;
  const events = day.match(/<li class="event [\s\S]*?<\/li>/g) ?? [];
  assert.equal(events.length, 6);
  assert.match(events[0], /Representative chapter image/);
  assert.match(events[1], /Original reference only/);
  assert.match(events[1], /Rain in the Forest Clearing/);
  assert.deepEqual(events.map((event) => event.match(/<img[^>]*src="([^"]+)"/)?.[1]), [master, source, source, source, master, master]);
  for (const url of [master, source]) {
    const response = await fetch(origin + url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^image\//);
  }

  const originals = await page('/timeline?day=2026-11-30');
  assert.match(originals, /Forest Clearing · Original/);
  assert.match(originals, /Representative original · corrected reference/);

  const noImage = await page('/timeline?day=2026-12-04');
  assert.match(noImage, /Card Table morning variation/);
  assert.match(noImage, /Preview unavailable/);
  assert.doesNotMatch(noImage, /\/media\/source\/LP04/);
});
