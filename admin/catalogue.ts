import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const decisions = ['pending', 'approved', 'rejected'] as const;
export type Decision = typeof decisions[number];
export type Filter = Decision | 'all';
export type SourceKind = 'reference' | 'photo';
export type Locations = { catalog: string; privateDir: string; timeline: string };

type Asset = { path: string; sha256: string };
export type Revision = { id: string; original: Asset; reference: Asset; quality_notes?: string };
export type Painting = {
  id: string;
  name: string;
  active_revision: string;
  variations_allowed: boolean;
  personas: { id: string; name: string; description: string }[];
  revisions: Revision[];
};
export type Candidate = {
  id: string;
  painting_id: string;
  source_revision: string;
  personas: string[];
  prompt_version: string;
  model: string;
  chapter: string | null;
  position: number | null;
  context_tags: string[];
  scene_context?: { season?: string; daypart?: string; weather?: string };
  easter_egg: boolean;
  retry_of: string | null;
  original_sha256: string;
  corrected_sha256: string;
  master_path: string;
  master_sha256: string;
  decision: Decision;
  review_note: string | null;
  reviewTitle?: string;
  reviewIntent?: string;
  easterEggDetail?: string;
};

export function loadPaintings(catalog: string): Painting[] {
  const data = JSON.parse(readFileSync(catalog, 'utf8'));
  if (data.schema_version !== 1 || !Array.isArray(data.paintings)) {
    throw new Error('Unsupported intake manifest');
  }
  return data.paintings;
}

function privateFile(root: string, requested: string): string | undefined {
  try {
    const actualRoot = realpathSync(root);
    const file = realpathSync(requested);
    const fromRoot = relative(actualRoot, file);
    if (!fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) return;
    return statSync(file).isFile() ? file : undefined;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  }
}

export function openReviews(privateDir: string, readOnly: boolean): DatabaseSync | undefined {
  const file = privateFile(privateDir, join(privateDir, 'preparation', 'review.sqlite3'));
  if (!file) return;
  const db = new DatabaseSync(file, { readOnly });
  db.exec('PRAGMA busy_timeout = 1500');
  return db;
}

function receiptDetails(candidate: Candidate): Pick<Candidate, 'reviewTitle' | 'reviewIntent' | 'easterEggDetail'> | undefined {
  const match = /^docs\/generation\/(\d{4}-\d{2}-\d{2})\/([A-Z]+[0-9]+)\.json$/.exec(candidate.prompt_version);
  if (!match) return;
  try {
    const receipt = JSON.parse(readFileSync(new URL(`../docs/generation/${match[1]}/${match[2]}.json`, import.meta.url), 'utf8'));
    if (receipt.candidate_id === candidate.id && receipt.review_label === match[2]
      && receipt.master_sha256 === candidate.master_sha256 && typeof receipt.title === 'string') {
      return {
        reviewTitle: `${match[2]} · ${receipt.title}`,
        reviewIntent: typeof receipt.editorial_intent === 'string' ? receipt.editorial_intent : undefined,
        easterEggDetail: candidate.easter_egg && receipt.deliberate_easter_egg && typeof receipt.easter_egg_detail === 'string'
          ? receipt.easter_egg_detail : undefined,
      };
    }
  } catch {
    // Imported candidates can still be reviewed without a matching local receipt.
  }
}

export function loadCandidates(privateDir: string): Candidate[] {
  const db = openReviews(privateDir, true);
  if (!db) return [];
  try {
    const rows = db.prepare('SELECT id, metadata, decision, review_note FROM candidates ORDER BY rowid').all();
    return rows.map(({ id, metadata, decision, review_note }) => {
      const candidate = { ...JSON.parse(String(metadata)), id, decision, review_note };
      return { ...candidate, ...receiptDetails(candidate) };
    });
  } finally {
    db.close();
  }
}

export function reviewVersion(candidate: Candidate): string {
  return createHash('sha256').update(JSON.stringify([candidate.id, candidate.decision, candidate.review_note])).digest('hex');
}

export function writeDecision(privateDir: string, candidate: Candidate, decision: 'approved' | 'rejected', note: string | null): boolean {
  const db = openReviews(privateDir, false);
  if (!db) return false;
  try {
    const result = db.prepare(`UPDATE candidates SET decision = ?, review_note = ?
      WHERE id = ? AND decision = ? AND review_note IS ?`)
      .run(decision, note, candidate.id, candidate.decision, candidate.review_note);
    return result.changes === 1;
  } finally {
    db.close();
  }
}

const mediaTypes: Record<string, string> = {
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heic',
};
export type Media = { path: string; type: string };

function imageFile(privateDir: string, path: string): Media | undefined {
  const type = mediaTypes[extname(path).toLowerCase()];
  const file = type && privateFile(privateDir, path);
  if (file) return { path: file, type };
}

export function sourceMedia(locations: Locations, revision: Revision | undefined, kind: SourceKind): Media | undefined {
  const asset = kind === 'photo' ? revision?.original : revision?.reference;
  if (asset) return imageFile(locations.privateDir, resolve(dirname(locations.catalog), asset.path));
}

export function masterMedia(privateDir: string, candidate: Candidate): Media | undefined {
  const extension = extname(candidate.master_path).toLowerCase();
  if (/^[a-f0-9]{64}$/.test(candidate.master_sha256)
    && ['.png', '.jpg', '.webp'].includes(extension)
    && candidate.master_path === `preparation/masters/${candidate.master_sha256}${extension}`) {
    return imageFile(privateDir, join(privateDir, candidate.master_path));
  }
}

export function matchesRevision(candidate: Candidate, revision: Revision | undefined): boolean {
  return Boolean(revision && candidate.original_sha256 === revision.original.sha256
    && candidate.corrected_sha256 === revision.reference.sha256);
}

export function candidateKind(candidate: Candidate): 'Story' | 'Bedtime' | 'Variation' {
  if (candidate.chapter) return 'Story';
  return candidate.context_tags.some(tag => ['sleeping', 'bedtime', 'sleep'].includes(tag)) ? 'Bedtime' : 'Variation';
}
