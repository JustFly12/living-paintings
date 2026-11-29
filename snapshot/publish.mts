import { createHash } from 'node:crypto';
import {
  closeSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  candidateKind, loadCandidates, loadPaintings, masterMedia, matchesRevision, sourceMedia,
  type Candidate, type Locations, type Media, type Painting,
} from '../admin/catalogue.ts';

import { object, string, validateManifest, type Asset } from './manifest.mts';

type Binding = { kind: 'original' | 'candidate'; id: string };
type IndexAsset = { id: string; sha256: string; bytes: number };

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const defaultProject = fileURLToPath(new URL('../', import.meta.url));

function readBindings(raw: unknown, assets: Map<string, Asset>): Map<string, Binding> {
  const input = object(raw, 'bindings');
  const bindings = new Map<string, Binding>();
  for (const [asset, value] of Object.entries(input)) {
    if (!assets.has(asset)) throw new Error(`Unexpected binding for ${asset}`);
    const { kind, id } = object(value, `binding for ${asset}`, ['kind', 'id']);
    if (kind !== 'original' && kind !== 'candidate') throw new Error(`Invalid binding kind for ${asset}`);
    bindings.set(asset, { kind, id: string(id, `binding ID for ${asset}`) });
  }
  for (const id of assets.keys()) {
    if (!bindings.has(id)) throw new Error(`Missing binding for ${id}`);
  }
  return bindings;
}

function checkedBytes(media: Media | undefined, expected: string, asset: string): Buffer {
  if (!media) throw new Error(`Private media for ${asset} is unavailable`);
  const bytes = readFileSync(media.path);
  if (bytes.length === 0) throw new Error(`Private media for ${asset} is empty`);
  if (sha256(bytes) !== expected) throw new Error(`Private media checksum mismatch for ${asset}`);
  return bytes;
}

function assetBytes(asset: Asset, binding: Binding, locations: Locations, paintings: Map<string, Painting>,
  candidates: Map<string, Candidate>): Buffer {
  const painting = paintings.get(asset.painting_id);
  if (!painting) throw new Error(`Unknown painting ${asset.painting_id} for ${asset.id}`);
  if (binding.kind === 'original') {
    if (asset.kind !== 'original' || binding.id !== painting.id) {
      throw new Error(`Original binding for ${asset.id} must select its painting`);
    }
    const revision = painting.revisions.find(item => item.id === painting.active_revision);
    if (!revision) throw new Error(`Active intake revision for ${asset.id} is unavailable`);
    return checkedBytes(sourceMedia(locations, revision, 'reference'), revision.reference.sha256, asset.id);
  }

  const candidate = candidates.get(binding.id);
  if (!candidate) throw new Error(`Candidate binding for ${asset.id} is unavailable`);
  if (candidate.decision !== 'approved') {
    throw new Error(`Candidate for ${asset.id} has review decision ${candidate.decision}`);
  }
  const revision = painting.revisions.find(item => item.id === candidate.source_revision);
  if (candidate.painting_id !== painting.id || painting.variations_allowed !== true || !matchesRevision(candidate, revision)) {
    throw new Error(`Candidate source does not match an eligible intake revision for ${asset.id}`);
  }
  const kind = candidateKind(candidate);
  const expectedKind = kind === 'Story' ? 'story' : kind === 'Bedtime' ? 'sleep' : 'variation';
  if (asset.kind !== expectedKind) throw new Error(`Candidate kind does not match asset ${asset.id}`);
  return checkedBytes(masterMedia(locations.privateDir, candidate), candidate.master_sha256, asset.id);
}

function confirmExisting(revision: string, manifest: Buffer, index: Buffer, assets: IndexAsset[]) {
  function agrees(file: string, bytes: Buffer): boolean {
    return lstatSync(file).isFile() && readFileSync(file).equals(bytes);
  }
  try {
    const files = join(revision, 'files');
    if (!lstatSync(revision).isDirectory() || !lstatSync(files).isDirectory()
      || readdirSync(revision).sort().join('\n') !== 'files\nindex.json\nmanifest.json'
      || !agrees(join(revision, 'manifest.json'), manifest)
      || !agrees(join(revision, 'index.json'), index)) {
      throw new Error('snapshot structure or metadata differs');
    }
    const unique = new Map(assets.map(asset => [asset.sha256, asset.bytes]));
    if (readdirSync(files).length !== unique.size) throw new Error('asset file count differs');
    for (const [digest, size] of unique) {
      const file = join(files, digest);
      const fileStat = lstatSync(file);
      if (!fileStat.isFile() || fileStat.size !== size || sha256(readFileSync(file)) !== digest) {
        throw new Error(`asset ${digest} differs`);
      }
    }
  } catch (error) {
    throw new Error(`Cannot reuse existing revision ${revision}: ${error instanceof Error ? error.message : error}`);
  }
}

function syncDirectory(path: string) {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function publishLibrary(rawManifest: unknown, rawBindings: unknown, output: string, locations: Locations): string {
  const { manifest, assets } = validateManifest(rawManifest);
  const bindings = readBindings(rawBindings, assets);
  const paintings = new Map(loadPaintings(locations.catalog).map(item => [item.id, item]));
  const needsCandidates = [...bindings.values()].some(binding => binding.kind === 'candidate');
  const candidates = new Map(needsCandidates ? loadCandidates(locations.privateDir).map(item => [item.id, item]) : []);

  const firstCreated = mkdirSync(output, { mode: 0o700, recursive: true });
  const staging = mkdtempSync(join(output, '.publishing-'));
  let revision: string;
  try {
    const files = join(staging, 'files');
    mkdirSync(files, { mode: 0o700 });
    const entries: IndexAsset[] = [];
    const written = new Set<string>();
    for (const id of [...assets.keys()].sort()) {
      const body = assetBytes(assets.get(id)!, bindings.get(id)!, locations, paintings, candidates);
      const digest = sha256(body);
      if (!written.has(digest)) {
        writeFileSync(join(files, digest), body, { flag: 'wx', mode: 0o600, flush: true });
        written.add(digest);
      }
      entries.push({ id, sha256: digest, bytes: body.length });
    }

    const schedule = jsonBytes({ ...manifest, assets: [...assets.values()].map(asset => ({ ...asset, approved: true })) });
    const index = jsonBytes({ schema: 1, manifestSha256: sha256(schedule), assets: entries });
    revision = join(output, sha256(index));
    writeFileSync(join(staging, 'manifest.json'), schedule, { flag: 'wx', mode: 0o600, flush: true });
    writeFileSync(join(staging, 'index.json'), index, { flag: 'wx', mode: 0o600, flush: true });

    syncDirectory(files);
    syncDirectory(staging);
    if (lstatSync(revision, { throwIfNoEntry: false })) {
      confirmExisting(revision, schedule, index, entries);
    } else {
      try {
        renameSync(staging, revision);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        confirmExisting(revision, schedule, index, entries);
      }
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  syncDirectory(output);
  if (firstCreated) {
    const existingParent = dirname(firstCreated);
    for (let parent = dirname(output); ; parent = dirname(parent)) {
      syncDirectory(parent);
      if (parent === existingParent) break;
    }
  }
  return revision;
}

function main() {
  const { values } = parseArgs({ options: {
    manifest: { type: 'string' },
    bindings: { type: 'string' },
    output: { type: 'string' },
    project: { type: 'string', default: defaultProject },
    help: { type: 'boolean', short: 'h' },
  } });
  const usage = 'Usage: node snapshot/publish.mts --manifest FILE --bindings FILE --output DIRECTORY [--project DIRECTORY]';
  if (values.help) {
    console.log(usage);
  } else {
    if (!values.manifest || !values.bindings || !values.output) throw new Error(usage);
    const project = resolve(values.project);
    const locations = { catalog: join(project, 'pilot-manifest.json'), privateDir: join(project, 'private'), timeline: '' };
    console.log(publishLibrary(JSON.parse(readFileSync(values.manifest, 'utf8')),
      JSON.parse(readFileSync(values.bindings, 'utf8')), resolve(values.output), locations));
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
