import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { Agent, get } from 'node:https';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkManifest, digest, parseJSON, readIndex, requireValue, sha256, type IndexAsset } from '../snapshot/index.mts';
import { object } from '../snapshot/manifest.mts';
import { assetLimit, metadataLimit } from '../snapshot/delivery-limits.mts';
import { installRemoteSnapshot } from './sync.mts';

const usage = 'Usage: node pi/pull.mts --origin https://host[:port] --token-file <path> --store <directory> '
  + '[--ca <pem-path>] [--python <executable>]';
const pointerLimit = 4 * 1024;
const requestTimeout = 30_000;

type Client = { origin: URL; agent: Agent; token: string };

async function readToken(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    const limit = 4 * 1024;
    requireValue(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid device token file');
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(buffer);
    requireValue(bytesRead === stat.size, 'Invalid device token file');
    const token = buffer.subarray(0, bytesRead).toString('utf8').trim();
    requireValue(/^[A-Za-z0-9._~+/-]+=*$/.test(token), 'Invalid device token');
    return token;
  } finally {
    await file.close();
  }
}

async function* body(client: Client, path: string, limit: number, exact = false): AsyncGenerator<Buffer> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(new URL(path, client.origin), {
      agent: client.agent,
      headers: { Authorization: `Bearer ${client.token}` },
      signal: AbortSignal.timeout(requestTimeout),
    }, resolve).once('error', reject);
  });
  try {
    requireValue(response.statusCode === 200, `GET ${path} returned HTTP ${response.statusCode}`);
    const lengthError = exact ? `Wrong byte length for ${path}` : `GET ${path} exceeded its byte limit`;
    const header = response.headers['content-length'];
    if (header !== undefined) {
      const length = Number(header);
      requireValue(Number.isSafeInteger(length) && length >= 0 && length <= limit
        && (!exact || length === limit), lengthError);
    }
    let received = 0;
    for await (const chunk of response) {
      received += chunk.length;
      requireValue(received <= limit, lengthError);
      yield chunk;
    }
    requireValue(response.complete && (!exact || received === limit), lengthError);
  } finally {
    if (!response.readableEnded) response.destroy();
  }
}

async function metadata(client: Client, path: string, limit = metadataLimit) {
  const chunks: Buffer[] = [];
  for await (const chunk of body(client, path, limit)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function downloadAsset(client: Client, base: string, asset: IndexAsset, destination: string) {
  const file = await open(destination, 'wx', 0o600);
  try {
    const hash = createHash('sha256');
    for await (const chunk of body(client, `${base}/files/${asset.sha256}`, asset.bytes, true)) {
      hash.update(chunk);
      await file.writeFile(chunk);
    }
    requireValue(hash.digest('hex') === asset.sha256, `Wrong SHA256 for asset ${asset.id}`);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function pull(client: Client, store: string, python: string) {
  return installRemoteSnapshot(store, python, async () => {
    const pointer = object(parseJSON(await metadata(client, '/v1/current', pointerLimit)), 'current revision', ['revision']);
    return digest(pointer.revision, 'current revision');
  }, async (revision, staging, copyInstalled) => {
    const base = `/v1/revisions/${revision}`;
    const index = await metadata(client, `${base}/index.json`);
    requireValue(sha256(index) === revision, 'Index SHA256 does not match current revision');
    const { manifestSha256, assets } = readIndex(index);
    const manifest = await metadata(client, `${base}/manifest.json`);
    requireValue(sha256(manifest) === manifestSha256, 'Manifest SHA256 does not match index');
    checkManifest(manifest, assets);

    const unique = new Map<string, IndexAsset>();
    for (const asset of assets.values()) {
      const previous = unique.get(asset.sha256);
      requireValue(!previous || previous.bytes === asset.bytes, `Conflicting byte length for asset ${asset.id}`);
      requireValue(asset.bytes <= assetLimit, `Asset ${asset.id} exceeds the 64 MiB pull limit`);
      unique.set(asset.sha256, asset);
    }
    const files = join(staging, 'files');
    await mkdir(files, { mode: 0o700 });
    for (const asset of unique.values()) {
      const destination = join(files, asset.sha256);
      if (!(await copyInstalled(asset, destination))) await downloadAsset(client, base, asset, destination);
    }
    await writeFile(join(staging, 'index.json'), index, { flag: 'wx', mode: 0o600, flush: true });
    await writeFile(join(staging, 'manifest.json'), manifest, { flag: 'wx', mode: 0o600, flush: true });
  });
}

async function main() {
  let values;
  let origin: URL;
  try {
    ({ values } = parseArgs({ options: {
      origin: { type: 'string' }, 'token-file': { type: 'string' }, store: { type: 'string' },
      ca: { type: 'string' }, python: { type: 'string' },
    } }));
    requireValue(values.origin && values['token-file'] && values.store && values.ca !== '' && values.python !== '', usage);
    origin = new URL(values.origin);
    requireValue(origin.protocol === 'https:' && origin.href === `${origin.origin}/`, usage);
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  let agent: Agent | undefined;
  let token: string | undefined;
  try {
    token = await readToken(values['token-file']!);
    const ca = values.ca === undefined ? undefined : await readFile(values.ca);
    agent = new Agent({ keepAlive: true, rejectUnauthorized: true, ca });
    console.log(await pull({ origin, agent, token }, resolve(values.store!), values.python ?? 'python3'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(token ? message.replaceAll(token, '[redacted]') : message);
    process.exitCode = 1;
  } finally {
    agent?.destroy();
  }
}

await main();
