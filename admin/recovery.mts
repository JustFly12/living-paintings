import {
  closeSync, constants, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync,
  type Stats,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { backup as backupSQLite, DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { loadCandidates, loadPaintings, masterMedia, matchesRevision, sourceMedia } from './catalogue.ts';
import { loadSchedule } from './schedule-store.ts';
import { checkManifest, digest, digestPattern, parseJSON, readIndex, requireValue, sha256 } from '../snapshot/index.mts';
import { object, string } from '../snapshot/manifest.mts';
import { loadPersonaReferences } from '../scripts/persona-references.ts';

const catalogue = 'pilot-manifest.json';
const privateTree = 'private';
const revisions = 'private/revisions';
const databasePaths = ['private/preparation/review.sqlite3', 'private/schedule.sqlite3'];
const inventoryName = 'backup.json';
const usage = 'Usage: node admin/recovery.mts backup --project <checkout> --destination <new-backup-dir>\n'
  + '       node admin/recovery.mts restore --backup <backup-dir> --destination <new-restore-dir>';

type FileIntegrity = { sha256: string; bytes?: number };
type Inventory = Map<string, FileIntegrity | undefined>;
type Entry = { path: string; sha256: string; bytes: number };

function safePath(root: string, name: string): string {
  const file = join(root, name);
  requireValue(realpathSync(file) === file, `Symbolic link in catalogue path ${name}`);
  return file;
}

function fileStamp(stat: Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

function regular(root: string, name: string): string {
  const file = safePath(root, name);
  requireValue(lstatSync(file).isFile(), `Expected a regular file at ${name}`);
  return file;
}

function readFile(root: string, name: string): Buffer {
  const file = openSync(regular(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    return readFileSync(file);
  } finally {
    closeSync(file);
  }
}

function syncPath(path: string) {
  const file = openSync(path, constants.O_RDONLY);
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

function verifyBytes(name: string, body: Buffer, expected?: FileIntegrity): Entry {
  const info = { path: name, sha256: sha256(body), bytes: body.length };
  if (expected) {
    requireValue(info.sha256 === expected.sha256, `SHA256 mismatch for ${name}`);
    requireValue(expected.bytes === undefined || info.bytes === expected.bytes, `Byte length mismatch for ${name}`);
  }
  return info;
}

function addFile(files: Inventory, name: string, expected: FileIntegrity) {
  const previous = files.get(name);
  requireValue(!previous || (previous.sha256 === expected.sha256
    && (previous.bytes === undefined || expected.bytes === undefined || previous.bytes === expected.bytes)),
  `Conflicting content for ${name}`);
  files.set(name, { ...previous, ...expected });
}

function validCataloguePath(path: string): boolean {
  return path === catalogue || (path.startsWith('private/')
    && path.split('/').every(part => part && part !== '.' && part !== '..')
    && !path.includes('\\') && !path.includes('\0'));
}

function revisionNames(root: string): string[] {
  if (!lstatSync(join(root, revisions), { throwIfNoEntry: false })) return [];
  const folder = safePath(root, revisions);
  return readdirSync(folder).filter(name => name.length === 64 && digestPattern.test(name)).sort();
}

const slug = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
function generationPaths(root: string): string[] {
  const base = 'private/generation';
  if (!lstatSync(join(root, base), { throwIfNoEntry: false })) return [];
  const folder = safePath(root, base);
  requireValue(lstatSync(folder).isDirectory(), 'Expected a generation directory');
  const paths: string[] = [];
  for (const plan of readdirSync(folder).filter(name => slug.test(name)).sort()) {
    const dir = safePath(root, `${base}/${plan}`);
    requireValue(lstatSync(dir).isDirectory(), `Expected a plan directory: ${plan}`);
    for (const file of readdirSync(dir).sort()) {
      const match = /^(.*)\.json$/.exec(file);
      if (!match || !slug.test(match[1])) continue;
      const path = `${base}/${plan}/${file}`;
      const job = parseJSON(readFile(root, path)) as any;
      requireValue(job && job.schema_version === 1 && job.plan_id === plan && job.scene_id === match[1]
        && ['variation', 'retry', 'story'].includes(job.mode), `Invalid generation brief: ${path}`);
      paths.push(path);
    }
  }
  return paths;
}

function catalogueFiles(root: string): Inventory {
  const files: Inventory = new Map([[catalogue, undefined]]);
  const privateDir = safePath(root, privateTree);
  requireValue(lstatSync(privateDir).isDirectory(), 'Expected a private directory');
  const catalog = regular(root, catalogue);
  const locations = { catalog, privateDir, timeline: '' };
  const paintings = loadPaintings(catalog);
  for (const painting of paintings) {
    requireValue(painting.revisions.some(revision => revision.id === painting.active_revision),
      `Missing active intake revision for ${painting.id}`);
    for (const revision of painting.revisions) {
      for (const kind of ['photo', 'reference'] as const) {
        const asset = kind === 'photo' ? revision.original : revision.reference;
        requireValue(asset.path.startsWith('private/') && validCataloguePath(asset.path),
          `Expected a private catalogue path for ${painting.id}`);
        regular(root, asset.path);
        requireValue(sourceMedia(locations, revision, kind), `Invalid catalogue media for ${painting.id}: ${asset.path}`);
        addFile(files, asset.path, { sha256: digest(asset.sha256, asset.path) });
      }
    }
  }

  const personaIndexPath = 'private/persona-references/index.json';
  if (lstatSync(join(root, personaIndexPath), { throwIfNoEntry: false })) {
    regular(root, personaIndexPath);
    const index = loadPersonaReferences(root);
    files.set(personaIndexPath, undefined);
    for (const reference of Object.values(index.references)) {
      regular(root, reference.path);
      addFile(files, reference.path, { sha256: reference.sha256 });
    }
  }
  for (const path of generationPaths(root)) files.set(path, undefined);

  for (const name of databasePaths) {
    if (lstatSync(join(root, name), { throwIfNoEntry: false })) {
      regular(root, name);
      files.set(name, undefined);
    }
  }
  for (const candidate of loadCandidates(privateDir)) {
    if (candidate.prompt_version?.startsWith('private/generation/')) {
      const brief = candidate as typeof candidate & { scene_brief_sha256?: string };
      requireValue(files.has(candidate.prompt_version), `Missing managed generation brief for candidate ${candidate.id}`);
      addFile(files, candidate.prompt_version, { sha256: digest(brief.scene_brief_sha256, candidate.id) });
    }
    const painting = paintings.find(painting => painting.id === candidate.painting_id);
    const revision = painting?.revisions.find(revision => revision.id === candidate.source_revision);
    requireValue(matchesRevision(candidate, revision), `Source revision mismatch for candidate ${candidate.id}`);
    const expected = digest(candidate.master_sha256, candidate.id);
    const path = `private/${candidate.master_path}`;
    requireValue(validCataloguePath(path), `Invalid master path for candidate ${candidate.id}`);
    regular(root, path);
    requireValue(masterMedia(privateDir, candidate), `Invalid master path for candidate ${candidate.id}`);
    addFile(files, path, { sha256: expected });
  }

  for (const revision of revisionNames(root)) {
    const directory = `${revisions}/${revision}`;
    const indexPath = `${directory}/index.json`;
    const index = readFile(root, indexPath);
    verifyBytes(indexPath, index, { sha256: revision });
    addFile(files, indexPath, { sha256: revision });
    const { manifestSha256, assets } = readIndex(index);
    const manifestPath = `${directory}/manifest.json`;
    const manifest = readFile(root, manifestPath);
    verifyBytes(manifestPath, manifest, { sha256: manifestSha256 });
    checkManifest(manifest, assets);
    addFile(files, manifestPath, { sha256: manifestSha256 });
    for (const asset of assets.values()) {
      addFile(files, `${directory}/files/${asset.sha256}`, asset);
    }
  }
  return files;
}

function verifyDatabase(db: DatabaseSync, name: string) {
  const rows = db.prepare('PRAGMA integrity_check').all();
  requireValue(rows.length === 1 && rows[0].integrity_check === 'ok', `SQLite integrity check failed for ${name}`);
}

function dataVersion(db: DatabaseSync) {
  return db.prepare('PRAGMA data_version').get()!.data_version;
}

function copy(stage: string, name: string, body: Buffer) {
  const path = join(stage, name);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, body, { flag: 'wx', mode: 0o600, flush: true });
}

function checkInventory(root: string, entries: Entry[]) {
  const expected = catalogueFiles(root);
  requireValue(expected.size === entries.length && entries.every(entry => expected.has(entry.path)),
    'Backup inventory does not match the recovered catalogue');
  for (const entry of entries) {
    const path = join(root, entry.path);
    const body = readFile(root, entry.path);
    verifyBytes(entry.path, body, entry);
    const file = expected.get(entry.path);
    if (file) verifyBytes(entry.path, body, file);
    if (databasePaths.includes(entry.path)) {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        verifyDatabase(db, entry.path);
      } finally {
        db.close();
      }
    }
  }
  loadSchedule(join(root, privateTree));
}

async function createBackup(source: string, stage: string): Promise<Entry[]> {
  const branches = revisionNames(source);
  const briefs = generationPaths(source);
  const hasPersonaIndex = !!lstatSync(join(source, 'private/persona-references/index.json'), { throwIfNoEntry: false });
  const paths = [catalogue, ...databasePaths].filter(name => lstatSync(join(source, name), { throwIfNoEntry: false }));
  const stamps = new Map(paths.map(name => [name, fileStamp(lstatSync(regular(source, name)))]));
  const databases = new Map<string, { db: DatabaseSync; version: ReturnType<typeof dataVersion> }>();
  try {
    for (const name of databasePaths.filter(name => stamps.has(name))) {
      for (const ending of ['-wal', '-shm', '-journal']) {
        if (lstatSync(join(source, name + ending), { throwIfNoEntry: false })) regular(source, name + ending);
      }
      const db = new DatabaseSync(join(source, name), { readOnly: true, timeout: 5000 });
      try {
        databases.set(name, { db, version: dataVersion(db) });
      } catch (error) {
        db.close();
        throw error;
      }
    }
    const files = catalogueFiles(source);
    for (const name of files.keys()) {
      if (!stamps.has(name)) stamps.set(name, fileStamp(lstatSync(regular(source, name))));
    }
    const entries: Entry[] = [];
    for (const [name, expected] of files) {
      const db = databases.get(name)?.db;
      if (databasePaths.includes(name)) {
        requireValue(db, `The catalogue changed while backing up ${name}`);
        const destination = join(stage, name);
        mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
        await backupSQLite(db, destination);
        const saved = new DatabaseSync(destination);
        try {
          // The backup is self-contained, with no WAL sidecars required at restore.
          saved.exec('PRAGMA journal_mode = DELETE');
        } finally {
          saved.close();
        }
        syncPath(destination);
        entries.push(verifyBytes(name, readFile(stage, name)));
      } else {
        const body = readFile(source, name);
        entries.push(verifyBytes(name, body, expected));
        copy(stage, name, body);
      }
    }
    requireValue(JSON.stringify(briefs) === JSON.stringify(generationPaths(source)), 'Generation briefs changed during backup');
    requireValue(hasPersonaIndex === !!lstatSync(join(source, 'private/persona-references/index.json'), { throwIfNoEntry: false }), 'Persona index changed during backup');
    requireValue(JSON.stringify(branches) === JSON.stringify(revisionNames(source)),
      'Prepared frame revisions changed during backup');
    for (const [name, stamp] of stamps) {
      requireValue(stamp === fileStamp(lstatSync(regular(source, name))), `Catalogue changed during backup at ${name}`);
    }
    for (const name of databasePaths) {
      const opened = databases.get(name);
      const unchanged = opened ? opened.version === dataVersion(opened.db)
        : !lstatSync(join(source, name), { throwIfNoEntry: false });
      requireValue(unchanged, `SQLite catalogue changed during backup at ${name}`);
    }
    return entries.sort((left, right) => left.path.localeCompare(right.path, 'en'));
  } finally {
    for (const { db } of databases.values()) db.close();
  }
}

function loadBackup(source: string): Entry[] {
  const index = object(parseJSON(readFile(source, inventoryName)), 'backup inventory', ['schema', 'files']);
  requireValue(index.schema === 1 && Array.isArray(index.files), 'Unsupported or incomplete backup inventory');
  const paths = new Set<string>();
  return index.files.map(raw => {
    const file = object(raw, 'backup file', ['path', 'sha256', 'bytes']);
    const path = string(file.path, 'backup file path');
    requireValue(validCataloguePath(path) && !paths.has(path), `Invalid or duplicate backup file path ${path}`);
    paths.add(path);
    requireValue(typeof file.bytes === 'number' && Number.isSafeInteger(file.bytes) && file.bytes >= 0,
      `Invalid byte length for ${path}`);
    return { path, sha256: digest(file.sha256, path), bytes: file.bytes };
  });
}

function complete(stage: string, destination: string, entries: Entry[]) {
  const directories = new Set([stage, join(stage, privateTree)]);
  for (const entry of entries) {
    for (let folder = dirname(join(stage, entry.path)); folder !== stage; folder = dirname(folder)) {
      directories.add(folder);
    }
  }
  for (const folder of [...directories].sort((left, right) => right.length - left.length)) syncPath(folder);
  // Reserve the name atomically. Renaming over an empty directory is allowed on macOS and Linux.
  mkdirSync(destination, { mode: 0o700 });
  try {
    renameSync(stage, destination);
  } catch (error) {
    rmdirSync(destination);
    throw error;
  }
  syncPath(dirname(destination));
}

async function recover(command: string, input: string, output: string) {
  const source = realpathSync(resolve(input));
  const absoluteOutput = resolve(output);
  const parent = realpathSync(dirname(absoluteOutput));
  const destination = join(parent, basename(absoluteOutput));
  const difference = relative(source, destination);
  requireValue(difference === '..' || difference.startsWith(`..${sep}`) || isAbsolute(difference),
    'Destination must be outside the source directory');
  requireValue(!lstatSync(destination, { throwIfNoEntry: false }), `Destination already exists: ${destination}`);
  const stage = mkdtempSync(join(parent, '.lp-recovery-'));
  try {
    mkdirSync(join(stage, privateTree), { mode: 0o700 });
    const entries = command === 'backup' ? await createBackup(source, stage) : loadBackup(source);
    if (command === 'restore') {
      for (const entry of entries) {
        const body = readFile(source, entry.path);
        verifyBytes(entry.path, body, entry);
        copy(stage, entry.path, body);
      }
    }
    checkInventory(stage, entries);
    if (command === 'backup') copy(stage, inventoryName, Buffer.from(JSON.stringify({ schema: 1, files: entries }, null, 2) + '\n'));
    complete(stage, destination, entries);
    return destination;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function main() {
  process.umask(0o077);
  let source: string;
  let destination: string;
  let command: string;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      project: { type: 'string' }, backup: { type: 'string' }, destination: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) {
      console.log(usage);
      return;
    }
    [command] = positionals;
    const input = command === 'backup' && !values.backup ? values.project
      : command === 'restore' && !values.project ? values.backup : undefined;
    requireValue(positionals.length === 1 && input && values.destination, usage);
    source = input;
    destination = values.destination;
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  try {
    console.log(await recover(command, source, destination));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

await main();
