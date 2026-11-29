import { timingSafeEqual } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readFile, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkManifest, digest, readIndex, requireValue, sha256 } from './index.mts';

import { assetLimit, metadataLimit } from './delivery-limits.mts';

const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const bearer = /^[A-Za-z0-9._~+/-]+=*$/;
const revisionRoute = /^\/v1\/revisions\/([0-9a-f]{64})\/(index\.json|manifest\.json|files\/([0-9a-f]{64}))$/;
const usage = 'Usage: node snapshot/serve.mts --revisions DIRECTORY --revision-file FILE --token-file FILE --cert FILE --key FILE [--host HOST] [--port PORT]';

async function readPlainFile(path: string, limit?: number, exact = false): Promise<Buffer> {
  const file = await open(path, readFlags);
  try {
    const stat = await file.stat();
    requireValue(stat.isFile(), 'Expected a regular file');
    requireValue(limit === undefined || (exact ? stat.size === limit : stat.size <= limit),
      'Unexpected file size');
    return await file.readFile();
  } finally {
    await file.close();
  }
}

async function readLine(path: string, limit: number): Promise<string> {
  const bytes = await readPlainFile(path, limit);
  requireValue(bytes.length <= limit, 'Unexpected file size');
  return bytes.toString('utf8').replace(/\r?\n$/, '');
}

function fileStamp(stat: BigIntStats): string {
  requireValue(stat.isFile(), 'Expected regular metadata files');
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

type RevisionMetadata = {
  revision: string;
  stamp: string;
  index: Buffer;
  manifest: Buffer;
  files: Map<string, number>;
};

export async function readRevisionMetadata(revisions: string, revision: string,
  cached?: RevisionMetadata): Promise<RevisionMetadata> {
  const directory = join(revisions, digest(revision, 'revision'));
  requireValue((await lstat(directory)).isDirectory(), 'Expected a revision directory');
  const indexPath = join(directory, 'index.json');
  const manifestPath = join(directory, 'manifest.json');

  // Published metadata is immutable. Recheck file identity before reusing the validated index.
  const stats = await Promise.all([lstat(indexPath, { bigint: true }), lstat(manifestPath, { bigint: true })]);
  const stamp = stats.map(fileStamp).join('/');
  if (cached?.revision === revision && cached.stamp === stamp) return cached;

  const [index, manifest] = await Promise.all([readPlainFile(indexPath, metadataLimit), readPlainFile(manifestPath, metadataLimit)]);
  requireValue(sha256(index) === revision, 'Index digest differs from revision');
  const { assets, manifestSha256 } = readIndex(index);
  requireValue(sha256(manifest) === manifestSha256, 'Manifest digest differs from index');
  checkManifest(manifest, assets);
  const files = new Map<string, number>();
  for (const { sha256: hash, bytes } of assets.values()) {
    requireValue(bytes <= assetLimit, 'Asset exceeds the device transfer limit');
    const prior = files.get(hash);
    requireValue(prior === undefined || prior === bytes, 'Index repeats a file with different sizes');
    files.set(hash, bytes);
  }
  return { revision, stamp, index, manifest, files };
}

export async function readRevisionAsset(revisions: string, revision: string, hash: string, bytes: number): Promise<Buffer> {
  const directory = join(revisions, digest(revision, 'revision'));
  const files = join(directory, 'files');
  requireValue((await lstat(directory)).isDirectory() && (await lstat(files)).isDirectory(),
    'Expected revision and asset directories');
  const body = await readPlainFile(join(files, digest(hash, 'asset')), bytes, true);
  requireValue(body.length === bytes && sha256(body) === hash, 'Asset bytes differ from index');
  return body;
}

function reply(response: ServerResponse, status: number, body: Buffer | string,
  type = 'text/plain', headers: Record<string, string> = {}) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

function handler(revisions: string, revisionFile: string, tokenHash: string) {
  const expected = Buffer.from(tokenHash, 'hex');
  let cached: RevisionMetadata | undefined;
  return async (request: IncomingMessage, response: ServerResponse) => {
    const authorization = request.headers.authorization;
    const candidate = authorization?.match(/^Bearer +(.+)$/i)?.[1] ?? '';
    const matches = timingSafeEqual(Buffer.from(sha256(Buffer.from(candidate)), 'hex'), expected);
    if (!matches || request.headersDistinct.authorization?.length !== 1) {
      return reply(response, 401, 'Unauthorized\n', 'text/plain', { 'WWW-Authenticate': 'Bearer' });
    }
    if (request.method !== 'GET') {
      return reply(response, 405, 'Method not allowed\n', 'text/plain', { Allow: 'GET' });
    }

    const url = request.url ?? '';
    const route = revisionRoute.exec(url);
    if (url !== '/v1/current' && !route) return reply(response, 404, 'Not found\n');
    try {
      const revision = digest(await readLine(revisionFile, 66), 'assigned revision');
      if (route && route[1] !== revision) return reply(response, 404, 'Not found\n');

      cached = await readRevisionMetadata(revisions, revision, cached);
      if (!route) return reply(response, 200, JSON.stringify({ revision }) + '\n', 'application/json');
      const [, , path, hash] = route;
      if (path === 'index.json') return reply(response, 200, cached.index, 'application/json');
      if (path === 'manifest.json') return reply(response, 200, cached.manifest, 'application/json');
      const bytes = cached.files.get(hash);
      if (bytes === undefined) return reply(response, 404, 'Not found\n');

      // Hash the exact bytes being sent so a damaged file never reaches the frame.
      const body = await readRevisionAsset(revisions, revision, hash, bytes);
      return reply(response, 200, body, 'application/octet-stream');
    } catch {
      return reply(response, 503, 'Snapshot unavailable\n');
    }
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    revisions: { type: 'string' },
    'revision-file': { type: 'string' },
    'token-file': { type: 'string' },
    cert: { type: 'string' },
    key: { type: 'string' },
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '8443' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log(usage);
    return;
  }
  const { revisions, cert, key, host, 'revision-file': revisionFile, 'token-file': tokenFile } = values;
  requireValue(revisions && revisionFile && tokenFile && cert && key && host, usage);
  const port = Number(values.port);
  requireValue(/^\d+$/.test(values.port) && port <= 65535, 'Invalid port');
  const [root, tlsCert, tlsKey, token] = await Promise.all([
    realpath(revisions), readFile(cert), readFile(key), readLine(tokenFile, 4096),
  ]);
  requireValue((await lstat(root)).isDirectory(), 'Expected a revisions directory');
  requireValue(bearer.test(token), 'Invalid bearer token');
  const server = createServer({ cert: tlsCert, key: tlsKey, minVersion: 'TLSv1.2' },
    handler(root, revisionFile, sha256(Buffer.from(token))));
  server.on('error', startupError);
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      const hostname = address.family === 'IPv6' ? '[' + address.address + ']' : address.address;
      console.log('https://' + hostname + ':' + address.port);
    }
  });
}

function startupError() {
  console.error('Cannot start HTTPS snapshot delivery. Check the arguments, input files and listen address.');
  console.error(usage);
  process.exitCode = 1;
}

if (import.meta.main) main().catch(startupError);
