import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { masterMedia, openReviews, type Candidate } from '../admin/catalogue.ts';
import { shaPattern } from './scene-plan.ts';

type Asset = { path: string; sha256: string };
type ReviewCandidate = Candidate & { scene_brief_sha256?: string };

export function verifiedAsset(root: string, asset: Asset): Asset {
  if (typeof asset?.path !== 'string' || !asset.path.startsWith('private/')
    || asset.path.split('/').some(part => part === '..' || part === '.' || !part)
    || !shaPattern.test(asset.sha256)) throw new Error('Invalid private asset path or checksum');
  const file = realpathSync(resolve(root, asset.path));
  const fromPrivate = relative(join(root, 'private'), file);
  if (!fromPrivate || isAbsolute(fromPrivate) || fromPrivate === '..'
    || fromPrivate.startsWith('..' + sep) || !statSync(file).isFile()) {
    throw new Error(`Asset must be within private/: ${asset.path}`);
  }
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== asset.sha256) {
    throw new Error(`Asset checksum mismatch: ${asset.path}`);
  }
  return { path: asset.path, sha256: asset.sha256 };
}

export function loadReviews(privateDir: string): {
  candidates: ReviewCandidate[];
  storyNotes: Map<string, string>;
} {
  const db = openReviews(privateDir, true);
  const storyNotes = new Map<string, string>();
  if (!db) return { candidates: [], storyNotes };
  try {
    db.exec('BEGIN');
    const candidates = db.prepare('SELECT id, metadata, decision, review_note FROM candidates ORDER BY id').all()
      .map(row => ({ ...JSON.parse(String(row.metadata)), id: row.id, decision: row.decision, review_note: row.review_note })) as ReviewCandidate[];
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'chapter_feedback'").get()) {
      for (const row of db.prepare('SELECT painting_id, chapter, note FROM chapter_feedback').iterate()) {
        storyNotes.set(`${row.painting_id}/${row.chapter}`, String(row.note));
      }
    }
    return { candidates, storyNotes };
  } finally {
    db.close();
  }
}

export function candidateReference(root: string, candidate: Candidate) {
  if (!masterMedia(join(root, 'private'), candidate)) throw new Error(`Missing or invalid master for ${candidate.id}`);
  return {
    id: candidate.id,
    position: candidate.position,
    source_revision: candidate.source_revision,
    master: verifiedAsset(root, { path: `private/${candidate.master_path}`, sha256: candidate.master_sha256 }),
  };
}

export function verifyPrivateDirectory(root: string): void {
  const directory = join(root, 'private');
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Expected a real private directory containing the verified source art');
  }
}

export function writePlan(root: string, id: string, files: Map<string, string>): void {
  const output = join(root, 'private/generation');
  try {
    mkdirSync(output, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!lstatSync(output).isDirectory()) throw new Error('Expected generation output to be a real directory');

  const target = join(output, id);
  function matchesPublishedPlan(): boolean {
    const entry = lstatSync(target, { throwIfNoEntry: false });
    if (!entry) return false;
    const same = entry.isDirectory() && (entry.mode & 0o077) === 0
      && readdirSync(target).length === files.size && [...files].every(([name, contents]) => {
        const path = join(target, name);
        const info = lstatSync(path, { throwIfNoEntry: false });
        return info?.isFile() && (info.mode & 0o077) === 0 && readFileSync(path, 'utf8') === contents;
      });
    if (!same) throw new Error(`Plan "${id}" already exists with different contents or permissions. Use a new plan ID.`);
    return true;
  }
  if (matchesPublishedPlan()) return;

  const stage = mkdtempSync(join(output, '.building-'));
  try {
    for (const [name, contents] of files) {
      writeFileSync(join(stage, name), contents, { flag: 'wx', mode: 0o600 });
    }
    try {
      renameSync(stage, target);
    } catch (error) {
      if (!matchesPublishedPlan()) throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
