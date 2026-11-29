import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { scheduleArt } from '../../admin/schedule-art.ts';
import { prepareStudioLibrary } from '../studio-library.mts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const cli = (script: string, ...args: string[]) => execFileSync(process.execPath, [script, ...args], {
  cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000,
}).trim();

test('a frame pulls the assigned studio library over TLS and keeps browsing private through an interrupted update', async t => {
  const root = mkdtempSync(join(tmpdir(), 'lp-https-rehearsal-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const privateDir = join(root, 'private');
  mkdirSync(privateDir);
  const catalog = join(root, 'pilot-manifest.json');
  const locations = { catalog, privateDir, timeline: '' };
  const revisions = join(privateDir, 'revisions');
  const pointer = join(root, 'assigned');
  const token = join(root, 'device-token');
  const cert = join(root, 'test-cert.pem');
  const key = join(root, 'test-key.pem');
  const store = join(root, 'device');
  const journal = join(root, 'playback.sqlite3');
  const current = () => cli('pi/sync.mts', 'current', '--store', store);
  const assign = (revision: string) => cli('snapshot/assign.mts', '--revisions', revisions,
    '--revision', basename(revision), '--revision-file', pointer);
  const tick = (at: string) => JSON.parse(execFileSync('python3', ['-B', '-m', 'playback', 'tick',
    '--db', journal, '--manifest', current(), '--at', at], {cwd: repo, encoding: 'utf8'}));
  function prepare(colour: string) {
    const bytes = Buffer.from('synthetic fixture ' + colour);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const source = { path: 'private/' + colour + '.png', sha256: sha };
    writeFileSync(join(root, source.path), bytes);
    writeFileSync(catalog, JSON.stringify({schema_version: 1, paintings: [{id: 'LP01', name: 'Test picture',
      active_revision: colour, variations_allowed: false, personas: [], revisions: [{id: colour, original: source, reference: source}]}]}));
    const id = scheduleArt(locations)[0].id;
    const slot = {time: '08:00', image: id};
    const revision = prepareStudioLibrary(locations, {weekday: [slot], holiday: [slot], overrides: {}});
    return {id, bytes, sha, revision};
  }

  writeFileSync(token, randomBytes(32).toString('hex') + '\n', {mode: 0o600});
  const config = join(root, 'test-cert.cnf');
  writeFileSync(config, '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical, CA:TRUE\n');
  execFileSync('openssl', ['req', '-x509', '-nodes', '-newkey', 'rsa:2048', '-sha256', '-days', '1', '-config', config,
    '-keyout', key, '-out', cert], {stdio: 'ignore'});

  const first = prepare('red');
  assign(first.revision);
  const server = spawn(process.execPath, ['snapshot/serve.mts', '--revisions', revisions, '--revision-file', pointer,
    '--token-file', token, '--cert', cert, '--key', key, '--port', '0'], {cwd: repo, stdio: ['ignore', 'pipe', 'inherit']});
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise(resolve => server.once('close', resolve));
      server.kill();
      await exited;
    }
  });
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Delivery origin did not start')), 8000);
    const stop = (error: Error) => { clearTimeout(timer); reject(error); };
    server.once('error', stop);
    server.once('exit', () => stop(new Error('Delivery origin exited')));
    server.stdout.on('data', line => {
      const url = String(line).match(/https:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) { clearTimeout(timer); resolve(url); }
    });
  });
  const pull = () => cli('pi/pull.mts', '--origin', origin, '--token-file', token, '--ca', cert, '--store', store);
  pull();
  const firstManifest = current();
  assert.equal(tick('2026-11-30T08:00:00+01:00').image_id, first.id);

  const second = prepare('blue');
  const payload = join(second.revision, 'files', second.sha);
  renameSync(payload, payload+'.missing');
  assert.throws(()=>assign(second.revision));
  assert.equal(readFileSync(pointer, 'utf8').trim(), basename(first.revision));
  renameSync(payload+'.missing', payload);
  assign(second.revision);
  renameSync(payload, payload+'.missing');
  assert.throws(pull);
  assert.equal(current(), firstManifest);
  assert.equal(tick('2026-12-01T08:00:00+01:00').image_id, first.id);
  renameSync(payload+'.missing', payload);
  pull();
  assert.equal(tick('2026-12-02T08:00:00+01:00').image_id, second.id);

  const browse = (action:string) => JSON.parse(execFileSync('python3', ['-B', '-m', 'playback', action,
    '--db', journal], {cwd: repo, encoding: 'utf8'}));
  assert.equal(browse('back').image_id, first.id);
  assert.equal(browse('back').action, 'hold');
  assert.equal(browse('current').image_id, second.id);
  const before = readFileSync(journal);
  pull();
  assert.deepEqual(readFileSync(journal), before);
  for (const asset of [first, second]) {
    assert.deepEqual(readFileSync(cli('pi/sync.mts', 'resolve', '--store', store, '--id', asset.id)), asset.bytes);
  }
});
