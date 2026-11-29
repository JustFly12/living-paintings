import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile,
} from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs, promisify } from 'node:util';
import { object, string, validateManifest } from '../snapshot/manifest.mts';

type IndexAsset = { id: string; sha256: string; bytes: number };
type Snapshot = { revision: string; directory: string };
type State = { current: Snapshot; previous: Snapshot | null };

const digestPattern = /^[0-9a-f]{64}$/;
const stagingPrefix = '.staging-';
const databaseName = 'snapshots.sqlite';
const run = promisify(execFile);
const usage = 'Usage: node pi/sync.mts sync --source <revision-directory> --store <local-store> [--python <executable>]\n'
  + '       node pi/sync.mts rollback --store <local-store> [--python <executable>]\n'
  + '       node pi/sync.mts current --store <local-store>\n'
  + '       node pi/sync.mts resolve --store <local-store> --id <image-id>';

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function digest(value: unknown, name: string): string {
  const hash = string(value, name);
  requireValue(hash.length === 64 && digestPattern.test(hash), `Invalid ${name} SHA256`);
  return hash;
}

function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseJSON(bytes: Buffer): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}

function readIndex(bytes: Buffer): { manifestSha256: string; assets: Map<string, IndexAsset> } {
  const index = object(parseJSON(bytes), 'index', ['schema', 'manifestSha256', 'assets']);
  requireValue(index.schema === 1, 'Unsupported index schema');
  const assets = new Map<string, IndexAsset>();
  requireValue(Array.isArray(index.assets), 'Invalid index assets');
  for (const value of index.assets) {
    const asset = object(value, 'index asset', ['id', 'sha256', 'bytes']);
    const id = string(asset.id, 'index asset ID');
    const hash = digest(asset.sha256, `index asset ${id}`);
    requireValue(typeof asset.bytes === 'number' && Number.isSafeInteger(asset.bytes) && asset.bytes >= 0,
      `Invalid byte length for index asset ${id}`);
    requireValue(!assets.has(id), `Duplicate index asset ID ${id}`);
    assets.set(id, { id, sha256: hash, bytes: asset.bytes });
  }
  return { manifestSha256: digest(index.manifestSha256, 'index manifest hash'), assets };
}

function checkManifest(bytes: Buffer, indexAssets: Map<string, IndexAsset>) {
  const { manifest, assets } = validateManifest(parseJSON(bytes));
  for (const asset of assets.values()) {
    requireValue(asset.approved === true, `Asset ${asset.id} must be approved`);
  }
  requireValue(assets.size === indexAssets.size && [...assets.keys()].every((id) => indexAssets.has(id)),
    'Index and manifest asset IDs differ');
  return string(object(manifest.schedule, 'schedule').timezone, 'schedule timezone');
}

async function checkPlaybackTimezone(python: string, timezone: string) {
  try {
    await run(python, ['-I', '-c', 'from sys import argv; from zoneinfo import ZoneInfo; ZoneInfo(argv[1])', timezone],
      { timeout: 5_000 });
  } catch (error) {
    throw new Error(`Playback Python ${python} cannot load schedule timezone ${timezone}`, { cause: error });
  }
}

async function openRegular(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    requireValue(stat.isFile(), `Expected a regular file at ${path}`);
    return { file, size: stat.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readRegular(path: string) {
  const { file } = await openRegular(path);
  try {
    return await file.readFile();
  } finally {
    await file.close();
  }
}

async function verifyAsset(path: string, asset: IndexAsset, destination?: string) {
  const { file, size } = await openRegular(path);
  try {
    requireValue(size === asset.bytes, `Wrong byte length for asset ${asset.id}`);
    const output = destination === undefined ? undefined : await open(destination, 'wx', 0o600);
    try {
      const hash = createHash('sha256');
      let bytes = 0;
      const buffer = Buffer.allocUnsafe(64 * 1024);
      while (true) {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        const chunk = buffer.subarray(0, bytesRead);
        bytes += bytesRead;
        requireValue(bytes <= asset.bytes, `Wrong byte length for asset ${asset.id}`);
        hash.update(chunk);
        await output?.writeFile(chunk);
      }
      requireValue(bytes === asset.bytes, `Wrong byte length for asset ${asset.id}`);
      requireValue(hash.digest('hex') === asset.sha256, `Wrong SHA256 for asset ${asset.id}`);
      await output?.sync();
    } finally {
      await output?.close();
    }
  } finally {
    await file.close();
  }
}

async function syncDirectory(path: string) {
  const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function verifySnapshot(root: string, revision: string, python: string, staging?: string) {
  const index = await readRegular(join(root, 'index.json'));
  requireValue(sha256(index) === revision, 'Index SHA256 does not match revision');
  const { manifestSha256, assets } = readIndex(index);
  const manifest = await readRegular(join(root, 'manifest.json'));
  requireValue(sha256(manifest) === manifestSha256, 'Manifest SHA256 does not match index');
  await checkPlaybackTimezone(python, checkManifest(manifest, assets));
  const files = join(root, 'files');
  requireValue((await lstat(files)).isDirectory(), 'Expected a files directory in the snapshot');

  if (staging !== undefined) await mkdir(join(staging, 'files'), { mode: 0o700 });
  const hashes = new Map<string, number>();
  for (const asset of assets.values()) {
    const previousSize = hashes.get(asset.sha256);
    if (previousSize !== undefined) {
      requireValue(previousSize === asset.bytes, `Conflicting byte length for asset ${asset.id}`);
      continue;
    }
    await verifyAsset(join(files, asset.sha256), asset,
      staging === undefined ? undefined : join(staging, 'files', asset.sha256));
    hashes.set(asset.sha256, asset.bytes);
  }
  if (staging !== undefined) {
    await writeFile(join(staging, 'index.json'), index, { flag: 'wx', mode: 0o600, flush: true });
    await writeFile(join(staging, 'manifest.json'), manifest, { flag: 'wx', mode: 0o600, flush: true });
    await syncDirectory(join(staging, 'files'));
    await syncDirectory(staging);
  }
  return assets;
}

function readState(db: DatabaseSync): State | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'activation'").get()) return null;
  const row = db.prepare('SELECT current_revision, current_dir, previous_revision, previous_dir FROM activation').get();
  if (!row) return null;
  return {
    current: { revision: String(row.current_revision), directory: String(row.current_dir) },
    previous: row.previous_revision === null ? null
      : { revision: String(row.previous_revision), directory: String(row.previous_dir) },
  };
}

function activate(db: DatabaseSync, current: Snapshot, previous: Snapshot | null) {
  db.prepare(`INSERT OR REPLACE INTO activation
    (singleton, current_revision, current_dir, previous_revision, previous_dir) VALUES (1, ?, ?, ?, ?)`)
    .run(current.revision, current.directory, previous?.revision ?? null, previous?.directory ?? null);
}

function snapshotPath(store: string, snapshot: Snapshot) {
  const path = basename(snapshot.directory);
  requireValue(digestPattern.test(snapshot.revision) && path === snapshot.directory
    && path.startsWith(`${snapshot.revision}-`), 'Invalid local snapshot directory');
  return join(store, 'revisions', path);
}

async function mutation(store: string, operation: (db: DatabaseSync) => Promise<Snapshot>) {
  await mkdir(store, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(store, databaseName), { timeout: 60_000 });
  try {
    // The SQLite write transaction serializes staging and activation across processes.
    db.exec('PRAGMA synchronous = FULL; BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE IF NOT EXISTS activation (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      current_revision TEXT NOT NULL,
      current_dir TEXT NOT NULL,
      previous_revision TEXT,
      previous_dir TEXT
    );
    CREATE TABLE IF NOT EXISTS image_bindings (
      id TEXT PRIMARY KEY,
      sha256 TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      revision TEXT NOT NULL,
      directory TEXT NOT NULL
    )`);
    const snapshot = await operation(db);
    db.exec('COMMIT');
    return snapshot;
  } finally {
    // Closing an open transaction rolls it back. The OS also releases the lock on process death.
    db.close();
  }
}

async function usableSnapshot(store: string, python: string, snapshot: Snapshot | null | undefined) {
  if (!snapshot) return null;
  try {
    await verifySnapshot(snapshotPath(store, snapshot), snapshot.revision, python);
    return snapshot;
  } catch {
    return null;
  }
}

async function sync(store: string, source: string, python: string): Promise<Snapshot> {
  const revision = digest(basename(source), 'source revision directory');
  return mutation(store, async (db) => {
    const revisions = join(store, 'revisions');
    await mkdir(revisions, { recursive: true, mode: 0o700 });
    await syncDirectory(store);
    for (const name of await readdir(revisions)) {
      if (name.startsWith(stagingPrefix)) await rm(join(revisions, name), { recursive: true, force: true });
    }

    const state = readState(db);
    const current = await usableSnapshot(store, python, state?.current);
    if (current?.revision === revision) return current;
    const staging = await mkdtemp(join(revisions, stagingPrefix));
    try {
      const assets = await verifySnapshot(source, revision, python, staging);
      const snapshot = { revision, directory: `${revision}-${basename(staging).slice(stagingPrefix.length)}` };
      const prior = state?.previous;
      const previous = current ?? (prior?.revision === revision ? null : await usableSnapshot(store, python, prior));
      bindImages(db, assets, snapshot);
      await rename(staging, snapshotPath(store, snapshot));
      await syncDirectory(revisions);
      activate(db, snapshot, previous);
      return snapshot;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  });
}

function bindImages(db: DatabaseSync, assets: Map<string, IndexAsset>, snapshot: Snapshot) {
  const binding = db.prepare('SELECT sha256, bytes FROM image_bindings WHERE id = ?');
  const store = db.prepare(`INSERT INTO image_bindings (id, sha256, bytes, revision, directory)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET revision = excluded.revision,
    directory = excluded.directory`);
  for (const asset of assets.values()) {
    const original = binding.get(asset.id);
    requireValue(!original || (original.sha256 === asset.sha256 && original.bytes === asset.bytes),
      `Image ID ${asset.id} has already been bound to a different SHA256 or byte length`);
    store.run(asset.id, asset.sha256, asset.bytes, snapshot.revision, snapshot.directory);
  }
}

async function rollback(store: string, python: string): Promise<Snapshot> {
  return mutation(store, async (db) => {
    const state = readState(db);
    requireValue(state?.previous, 'No previous snapshot');
    const assets = await verifySnapshot(snapshotPath(store, state.previous), state.previous.revision, python);
    bindImages(db, assets, state.previous);
    activate(db, state.previous, await usableSnapshot(store, python, state.current));
    return state.previous;
  });
}

async function readStore<T>(store: string, action: (db: DatabaseSync) => Promise<T>) {
  const path = join(store, databaseName);
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('No active snapshot');
    throw error;
  }
  const db = new DatabaseSync(path, { timeout: 60_000 });
  try {
    return await action(db);
  } finally {
    db.close();
  }
}

async function current(store: string): Promise<Snapshot> {
  return readStore(store, async (db) => {
    const state = readState(db);
    requireValue(state, 'No active snapshot');
    return state.current;
  });
}

async function resolveImage(store: string, id: string): Promise<string> {
  return readStore(store, async (db) => {
    requireValue(readState(db), 'No active snapshot');
    const row = db.prepare('SELECT sha256, bytes, revision, directory FROM image_bindings WHERE id = ?').get(id);
    requireValue(row, `Unknown image ID ${id}`);
    const asset = { id, sha256: digest(row.sha256, 'local image binding'), bytes: Number(row.bytes) };
    const snapshot = { revision: String(row.revision), directory: String(row.directory) };
    const files = join(snapshotPath(store, snapshot), 'files');
    requireValue((await lstat(files)).isDirectory(), 'Expected a files directory in the snapshot');
    const path = join(files, asset.sha256);
    await verifyAsset(path, asset);
    return path;
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      store: { type: 'string' }, source: { type: 'string' }, id: { type: 'string' },
      python: { type: 'string' },
    } }));
    requireValue(values.store && values.python !== '', usage);
    if (command === 'sync') {
      requireValue(values.source && values.id === undefined, usage);
    } else if (command === 'resolve') {
      requireValue(values.id && values.source === undefined && values.python === undefined, usage);
    } else {
      requireValue((command === 'current' || command === 'rollback') && values.source === undefined
        && values.id === undefined && (command === 'rollback' || values.python === undefined), usage);
    }
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const store = resolve(values.store!);
  try {
    if (command === 'resolve') {
      console.log(await resolveImage(store, values.id!));
      return;
    }
    const python = values.python ?? 'python3';
    const snapshot = command === 'sync' ? await sync(store, resolve(values.source!), python)
      : command === 'rollback' ? await rollback(store, python) : await current(store);
    console.log(join(snapshotPath(store, snapshot), 'manifest.json'));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

await main();
