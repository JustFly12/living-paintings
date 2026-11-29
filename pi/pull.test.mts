import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const pull = fileURLToPath(new URL('./pull.mts', import.meta.url));
const sync = fileURLToPath(new URL('./sync.mts', import.meta.url));
const run = promisify(execFile);
const token = 'synthetic-device-token';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function publication(version: string, images: Record<string, string>) {
  const entries = Object.entries(images).map(([id, value]) => ({ id, body: Buffer.from(value) }));
  const manifest = Buffer.from(JSON.stringify({
    version,
    assets: entries.map(({ id }) => ({ id, label: id, painting_id: 'fixture', kind: 'original', approved: true })),
    schedule: { timezone: 'UTC', slots: [{ time: '09:00', period: 'morning', fixed_image: entries[0].id }] },
  }));
  const index = Buffer.from(JSON.stringify({ schema: 1, manifestSha256: hash(manifest),
    assets: entries.map(({ id, body }) => ({ id, sha256: hash(body), bytes: body.length })) }));
  const revision = hash(index);
  const base = `/v1/revisions/${revision}`;
  const indexPath = `${base}/index.json`;
  const manifestPath = `${base}/manifest.json`;
  const filePaths = entries.map(({ body }) => `${base}/files/${hash(body)}`);
  const routes = new Map([[indexPath, index], [manifestPath, manifest]]);
  entries.forEach(({ body }, i) => routes.set(filePaths[i], body));
  return { revision, routes, indexPath, manifestPath, filePaths };
}

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'living-paintings-pull-test-'));
  const cert = join(root, 'cert.pem');
  const key = join(root, 'key.pem');
  const config = join(root, 'openssl.cnf');
  const store = join(root, 'snapshots');
  const tokenFile = join(root, 'device-token');
  const journal = join(root, 'playback.sqlite');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(journal, 'synthetic offline journal');
  writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
  writeFileSync(config, '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=extensions\n'
    + '[dn]\nCN=synthetic-frame-origin\n[extensions]\nsubjectAltName=IP:127.0.0.1\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-config', config, '-keyout', key, '-out', cert], { stdio: 'pipe' });

  const requests: string[] = [];
  const library = new Map<string, Buffer>();
  let current = '';
  let override: ((path: string, response: ServerResponse) => boolean) | undefined;
  const server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (request, response) => {
    const path = request.url ?? '';
    requests.push(path);
    if (request.method !== 'GET' || request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    if (override?.(path, response)) return;
    const body = path === '/v1/current' ? JSON.stringify({ revision: current }) : library.get(path);
    response.writeHead(body === undefined ? 404 : 200).end(body);
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const origin = `https://127.0.0.1:${port}`;
  const args = (base: string) => [pull, '--origin', base, '--token-file', tokenFile, '--store', store];

  return {
    requests, library, journal, store, origin, port,
    publish(next: ReturnType<typeof publication>) {
      for (const [path, body] of next.routes) library.set(path, body);
      current = next.revision;
    },
    override(handler?: typeof override) { override = handler; },
    command(base = origin, useCA = true, options = {}) {
      return run(process.execPath, [...args(base), ...(useCA ? ['--ca', cert] : [])], options);
    },
    async manifest() { return (await run(process.execPath, [sync, 'current', '--store', store])).stdout.trim(); },
    async rollback() { return (await run(process.execPath, [sync, 'rollback', '--store', store])).stdout.trim(); },
  };
}

test('pull authenticates by HTTPS header and fetches only missing asset bytes', async (t) => {
  const f = await fixture(t);
  const first = publication('first', { a: 'synthetic shared picture' });
  f.publish(first);
  const initial = (await f.command()).stdout.trim();
  assert.equal(initial, await f.manifest());
  assert.deepEqual(f.requests.splice(0), ['/v1/current', first.indexPath, first.manifestPath, ...first.filePaths]);

  assert.equal((await f.command()).stdout.trim(), initial);
  assert.deepEqual(f.requests.splice(0), ['/v1/current']);

  const second = publication('second', { b: 'synthetic shared picture', c: 'synthetic new picture' });
  f.publish(second);
  f.library.delete(second.filePaths[0]);
  const updated = (await f.command()).stdout.trim();
  assert.equal(updated, await f.manifest());
  assert.deepEqual(f.requests, ['/v1/current', second.indexPath, second.manifestPath, second.filePaths[1]]);
  assert.equal(readFileSync(join(dirname(updated), 'files', hash(Buffer.from('synthetic shared picture'))), 'utf8'),
    'synthetic shared picture');
  assert.equal(await f.rollback(), initial);
});

test('certificate verification and redirect rejection prevent a credential from leaving the origin', async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.command(`http://127.0.0.1:${f.port}`), { code: 2 });
  await assert.rejects(f.command(f.origin, false, {
    env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' },
  }), /self.signed certificate/i);
  await assert.rejects(f.command(`https://localhost:${f.port}`), /hostname|altnames/i);
  assert.deepEqual(f.requests, []);
  f.override((_path, response) => { response.writeHead(302, { location: '/unexpected' }).end(); return true; });
  await assert.rejects(f.command(), /HTTP 302/);
  assert.deepEqual(f.requests, ['/v1/current']);
});

test('bad metadata and interrupted or invalid asset streams preserve activation until retry', async (t) => {
  const f = await fixture(t);
  f.publish(publication('first', { a: 'synthetic first' }));
  const initial = (await f.command()).stdout.trim();
  const next = publication('next', { b: 'synthetic next picture' });
  f.publish(next);
  const index = next.routes.get(next.indexPath)!;
  const manifest = next.routes.get(next.manifestPath)!;
  const [filePath] = next.filePaths;
  const asset = next.routes.get(filePath)!;

  const faults: [string, (response: ServerResponse) => void, RegExp][] = [
    ['/v1/current', (res) => { res.end(Buffer.alloc(8192)); }, /byte limit/i],
    [next.indexPath, (res) => { res.end(Buffer.concat([index, Buffer.from(' ')])); }, /index SHA256/i],
    [next.manifestPath, (res) => { res.end(Buffer.concat([manifest, Buffer.from(' ')])); }, /manifest SHA256/i],
    [filePath, (res) => { res.write(asset); res.end('extra'); }, /byte length/i],
    [filePath, (res) => { res.end(Buffer.alloc(asset.length)); }, /asset.*SHA256|SHA256.*asset/i],
    [filePath, (res) => {
      res.writeHead(200, { 'content-length': asset.length });
      res.write(asset.subarray(0, 5));
      setTimeout(() => res.destroy(), 30);
    }, /aborted|premature|socket/i],
  ];
  for (const [affected, fault, reason] of faults) {
    f.override((path, response) => {
      if (path !== affected) return false;
      fault(response);
      return true;
    });
    await assert.rejects(f.command(), reason);
    assert.equal(await f.manifest(), initial);
    assert.deepEqual(readdirSync(join(f.store, 'revisions')), [dirname(initial).split('/').at(-1)]);
    assert.equal(readFileSync(f.journal, 'utf8'), 'synthetic offline journal');
  }
  f.override();
  const updated = (await f.command()).stdout.trim();
  assert.notEqual(updated, initial);
  assert.equal(await f.manifest(), updated);
  assert.equal(await f.rollback(), initial);
});

test('an overlapping pull polls after the in-flight activation', { timeout: 12_000 }, async (t) => {
  const f = await fixture(t);
  const first = publication('first', { a: 'synthetic first' });
  const second = publication('second', { b: 'synthetic second' });
  f.publish(first);
  const { promise: downloading, resolve: started, reject: fail } = Promise.withResolvers<ServerResponse>();
  f.override((path, response) => {
    if (path !== first.filePaths[0]) return false;
    started(response);
    return true;
  });
  const older = f.command();
  void older.catch(fail);
  const response = await downloading;
  f.publish(second);
  const newer = f.command();
  // If the second poll bypasses the activation lock, it can install before this transfer finishes.
  const release = setTimeout(() => response.end(first.routes.get(first.filePaths[0])!), 1000);
  t.after(() => clearTimeout(release));
  const [oldResult, newResult] = await Promise.all([older, newer]);
  assert.equal(JSON.parse(readFileSync(oldResult.stdout.trim(), 'utf8')).version, 'first');
  assert.equal(JSON.parse(readFileSync(newResult.stdout.trim(), 'utf8')).version, 'second');
  assert.equal(await f.manifest(), newResult.stdout.trim());
  assert.equal(await f.rollback(), oldResult.stdout.trim());
});
