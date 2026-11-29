import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../index.mts';

const server = fileURLToPath(new URL('../serve.mts', import.meta.url));

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lp-serve-test-'));
  const revisions = join(root, 'revisions');
  const current = join(root, 'current');
  const token = randomBytes(32).toString('hex');
  const tokenFile = join(root, 'token');
  const key = join(root, 'key.pem');
  const cert = join(root, 'cert.pem');
  const args = [server, '--revisions', revisions, '--revision-file', current, '--token-file', tokenFile,
    '--cert', cert, '--key', key, '--port', '0'];
  let stop = async () => {};
  t.after(async () => {
    await stop();
    rmSync(root, { recursive: true, force: true });
  });

  mkdirSync(revisions);
  writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
  const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key,
    '-out', cert, '-days', '1', '-subj', '/CN=synthetic-test', '-addext', 'subjectAltName=IP:127.0.0.1'], { encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);

  function makeRevision(label: string, approved = true) {
    const body = Buffer.from('Synthetic picture: ' + label);
    const hash = sha256(body);
    const manifest = Buffer.from(JSON.stringify({
      version: label,
      schedule: { timezone: 'Europe/Prague', slots: [] },
      assets: [{ id: 'art', painting_id: 'LP01', kind: 'original', label, approved }],
    }) + '\n');
    const index = Buffer.from(JSON.stringify({
      schema: 1, manifestSha256: sha256(manifest), assets: [{ id: 'art', sha256: hash, bytes: body.length }],
    }) + '\n');
    const revision = sha256(index);
    const folder = join(revisions, revision);
    const files = join(folder, 'files');
    const indexFile = join(folder, 'index.json');
    const manifestFile = join(folder, 'manifest.json');
    const file = join(files, hash);
    const route = '/v1/revisions/' + revision;
    mkdirSync(files, { recursive: true });
    writeFileSync(indexFile, index);
    writeFileSync(manifestFile, manifest);
    writeFileSync(file, body);
    return { revision, route, hash, body, folder, files, file, manifest, manifestFile, index, indexFile };
  }

  function select(revision: string) {
    writeFileSync(current + '.next', revision + '\n');
    renameSync(current + '.next', current);
  }

  async function start() {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(child, 'exit');
    stop = async () => {
      if (child.exitCode === null) child.kill();
      await closed;
    };
    let stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    const origin = await Promise.race([
      once(child.stdout, 'data').then(([data]) => String(data).trim()),
      closed.then(() => assert.fail('Delivery exited before listening. ' + stderr)),
    ]);
    assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
    const ca = readFileSync(cert);
    async function fetch(path: string, authorization = 'Bearer ' + token, method = 'GET', trust = ca) {
      return await new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>((resolve, reject) => {
        const req = request(origin, {
          path, method, ca: trust,
          headers: authorization ? { Authorization: authorization } : undefined,
        }, response => {
          const chunks: Buffer[] = [];
          response.on('error', reject);
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => resolve({
            status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks),
          }));
        });
        req.setTimeout(5000, () => req.destroy(new Error('HTTPS test timed out')));
        req.on('error', reject);
        req.end();
      });
    }
    return { fetch, reportedErrors: () => stderr };
  }

  return { root, current, token, args, tokenFile, select, makeRevision, start };
}

test('serves only exact authenticated HTTPS snapshot reads for the currently assigned revision', async t => {
  const { token, select, makeRevision, start } = await setup(t);
  const first = makeRevision('first');
  const second = makeRevision('second');
  const extra = Buffer.from('synthetic unpublished file');
  const extraHash = sha256(extra);
  writeFileSync(join(first.files, extraHash), extra);
  select(first.revision);
  const { fetch, reportedErrors } = await start();
  await assert.rejects(fetch('/v1/current', undefined, 'GET', Buffer.alloc(0)), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  const current = await fetch('/v1/current');
  assert.equal(current.status, 200);
  assert.equal(current.headers['content-type'], 'application/json');
  assert.equal(current.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(String(current.body)), { revision: first.revision });
  for (const [path, bytes] of [
    [first.route + '/index.json', first.index],
    [first.route + '/manifest.json', first.manifest],
    [first.route + '/files/' + first.hash, first.body],
  ] as const) {
    const response = await fetch(path);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, bytes);
    for (const authorization of ['', 'Basic ' + token, 'Bearer ' + randomBytes(32).toString('hex')]) {
      const denied = await fetch(path, authorization);
      assert.equal(denied.status, 401);
      assert.equal(denied.headers['www-authenticate'], 'Bearer');
      assert.ok(!String(denied.body).includes(token));
    }
  }
  assert.equal((await fetch('/v1/current', '', 'POST')).status, 401);
  assert.equal((await fetch('/v1/current', undefined, 'POST')).headers.allow, 'GET');
  for (const path of ['/v1/current?token=' + token, '/v1/current/../current', first.route + '/%69ndex.json',
    first.route + '/files/' + extraHash, first.route + '/files/' + first.hash.toUpperCase(),
    first.route + '/files/../index.json', second.route + '/manifest.json']) {
    assert.equal((await fetch(path)).status, 404, path);
  }
  select(second.revision);
  assert.deepEqual(JSON.parse(String((await fetch('/v1/current')).body)), { revision: second.revision });
  assert.equal((await fetch(first.route + '/index.json')).status, 404);
  assert.deepEqual((await fetch(second.route + '/files/' + second.hash)).body, second.body);
  assert.equal(reportedErrors(), '');
});

test('fails closed when assigned metadata, image bytes, or revision pointers are corrupt or unapproved', async t => {
  const { current, select, makeRevision, start } = await setup(t);
  const good = makeRevision('approved');
  const unapproved = makeRevision('unapproved', false);
  select(good.revision);
  const { fetch } = await start();
  assert.equal((await fetch('/v1/current')).status, 200);
  for (const [file, contents] of [[good.indexFile, good.index], [good.manifestFile, good.manifest]] as const) {
    writeFileSync(file, Buffer.alloc(contents.length, 0x58));
    assert.equal((await fetch('/v1/current')).status, 503);
    assert.equal((await fetch(good.route + '/files/' + good.hash)).status, 503);
    writeFileSync(file, contents);
    assert.equal((await fetch('/v1/current')).status, 200);
  }
  writeFileSync(good.file, Buffer.alloc(good.body.length, 0x58));
  assert.equal((await fetch(good.route + '/files/' + good.hash)).status, 503);
  select(unapproved.revision);
  assert.equal((await fetch('/v1/current')).status, 503);
  assert.equal((await fetch(unapproved.route + '/index.json')).status, 503);
  select(good.revision + '\n' + unapproved.revision);
  assert.equal((await fetch('/v1/current')).status, 503);
  rmSync(current);
  assert.equal((await fetch('/v1/current')).status, 503);
});

test('rejects symlinked revision metadata, image files, and directories', async t => {
  const { root, select, makeRevision, start } = await setup(t);
  const published = makeRevision('approved');
  select(published.revision);
  const { fetch } = await start();
  assert.equal((await fetch('/v1/current')).status, 200);
  for (const [path, url] of [
    [published.file, published.route + '/files/' + published.hash],
    [published.files, published.route + '/files/' + published.hash],
    [published.manifestFile, published.route + '/manifest.json'],
    [published.folder, published.route + '/index.json'],
  ]) {
    const outside = join(root, 'outside');
    renameSync(path, outside);
    symlinkSync(outside, path);
    assert.equal((await fetch(url)).status, 503);
    rmSync(path);
    renameSync(outside, path);
    assert.equal((await fetch(url)).status, 200);
  }
});

test('startup errors omit the credential and its path', async t => {
  const { args, token, tokenFile } = await setup(t);
  for (const invalid of [token + '\n' + token, token + '\u2028']) {
    writeFileSync(tokenFile, invalid);
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Cannot start HTTPS snapshot delivery\./);
    assert.ok(!result.stderr.includes(token));
    assert.ok(!result.stderr.includes(tokenFile));
  }
});
