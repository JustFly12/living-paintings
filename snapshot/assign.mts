import { lstat, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, requireValue } from './index.mts';
import { readRevisionAsset, readRevisionMetadata } from './serve.mts';

const usage = 'Usage: node snapshot/assign.mts --revisions DIRECTORY --revision SHA256 --revision-file PATH';

async function assign(revisions: string, revision: string, pointer: string) {
  const root = await realpath(revisions);
  const parent = await realpath(dirname(resolve(pointer)));
  const destination = join(parent, basename(pointer));
  const pathFromRevisions = relative(root, destination);
  requireValue(pathFromRevisions === '..' || pathFromRevisions.startsWith('..' + sep) || isAbsolute(pathFromRevisions),
    'Keep the assignment file outside the immutable revisions directory.');
  const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) {
    requireValue(existing.isFile() && existing.size <= 66, 'Expected an existing revision assignment file.');
    digest((await readFile(destination, 'utf8')).trim(), 'existing revision assignment');
  }
  const metadata = await readRevisionMetadata(root, revision);
  for (const [hash, length] of metadata.files) await readRevisionAsset(root, revision, hash, length);

  // Readers receive either the old complete assignment or the new one.
  const stage = await mkdtemp(join(parent, '.frame-assignment-'));
  try {
    const staged = join(stage, 'revision');
    await writeFile(staged, revision + '\n', {mode: 0o600, flag: 'wx', flush: true});
    await rename(staged, destination);
    const dir = await open(parent, 'r');
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  } finally {
    await rm(stage, {recursive: true, force: true});
  }
}

try {
  const { values } = parseArgs({options: {
    revisions: {type: 'string'}, revision: {type: 'string'}, 'revision-file': {type: 'string'},
    help: {type: 'boolean', short: 'h'},
  }});
  if (values.help) {
    console.log(usage);
  } else {
    requireValue(values.revisions && values.revision && values['revision-file'], usage);
    await assign(values.revisions, digest(values.revision, 'revision'), values['revision-file']);
    console.log(values.revision);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
