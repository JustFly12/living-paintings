import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, renameSync, rmSync, chmodSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

type Bounds = [number, number, number, number];
type Recipe = { painting_id: string; source_revision: string; source_sha256: string; crop_normalized: Bounds; use_note: string; reuse: 'cameo' | 'source-only' };
export function cropPixels(bounds: number[], width: number, height: number) {
  if (bounds.length !== 4 || bounds.some(v => !Number.isFinite(v) || v < 0 || v > 1) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3] || width < 1 || height < 1) throw new Error('Invalid crop bounds');
  const x = Math.floor(bounds[0] * width), y = Math.floor(bounds[1] * height);
  return { x, y, width: Math.ceil(bounds[2] * width) - x, height: Math.ceil(bounds[3] * height) - y };
}
export function validateReference(entry: Pick<Recipe, 'painting_id' | 'source_revision' | 'source_sha256' | 'crop_normalized'>, painting: string, revision: string, hash: string) {
  if (entry.painting_id !== painting || entry.source_revision !== revision || entry.source_sha256 !== hash) throw new Error('Source provenance mismatch');
  cropPixels(entry.crop_normalized, 100, 100);
}
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
export type PersonaReference = Recipe & { path: string; sha256: string; source_path: string };
export type PersonaReferenceIndex = { schema_version: 1; references: Record<string, PersonaReference> };
export function loadPersonaReferences(root: string, options: { catalog?: string; privateDir?: string } = {}): PersonaReferenceIndex {
  root = realpathSync(root);
  const privateRoot = realpathSync(options.privateDir ?? join(root, 'private'));
  const index = JSON.parse(readFileSync(join(privateRoot, 'persona-references/index.json'), 'utf8')) as PersonaReferenceIndex;
  if (index.schema_version !== 1 || !index.references || Array.isArray(index.references) || typeof index.references !== 'object') throw new Error('Invalid persona reference index');
  const manifest = JSON.parse(readFileSync(options.catalog ?? join(root, 'pilot-manifest.json'), 'utf8'));
  for (const [id, entry] of Object.entries(index.references)) {
    if (!/^LP\d\d:[a-z-]+$/.test(id) || !/^private\/persona-references\/[a-zA-Z0-9-]+\.png$/.test(entry.path) || !/^private\/references\/[a-zA-Z0-9.-]+\.png$/.test(entry.source_path) || !/^[a-f0-9]{64}$/.test(entry.sha256) || !['cameo', 'source-only'].includes(entry.reuse) || typeof entry.use_note !== 'string') throw new Error(`Invalid reference: ${id}`);
    const painting = manifest.paintings.find((p: any) => p.id === entry.painting_id);
    const revision = painting?.revisions.find((r: any) => r.id === entry.source_revision);
    if (!painting?.personas.some((p: any) => p.id === id) || !revision || revision.reference.path !== entry.source_path || revision.reference.sha256 !== entry.source_sha256) throw new Error(`Invalid provenance: ${id}`);
    const source = realpathSync(join(privateRoot, entry.source_path.slice('private/'.length))), crop = realpathSync(join(privateRoot, entry.path.slice('private/'.length)));
    if (!source.startsWith(privateRoot + '/references/') || !crop.startsWith(privateRoot + '/persona-references/')) throw new Error('Reference path escapes private directory');
    validateReference(entry, painting.id, revision.id, sha(source));
    if (sha(crop) !== entry.sha256) throw new Error(`Crop hash mismatch: ${id}`);
  }
  return index;
}
export function cropImage(source: string, target: string, crop: { x: number; y: number; width: number; height: number }) {
  execFileSync(process.env.PERSONA_PYTHON || 'python3', ['-c', "from PIL import Image; import sys; im=Image.open(sys.argv[1]); x,y,w,h=map(int,sys.argv[3:]); im.crop((x,y,x+w,y+h)).save(sys.argv[2],format='PNG')", source, target, String(crop.x), String(crop.y), String(crop.width), String(crop.height)]);
}
function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--source-root' || args[2] !== '--output-root') throw new Error('Usage: node scripts/persona-references.ts --source-root PROJECT --output-root PROJECT');
  const sourceRoot = resolve(args[1]), outputRoot = resolve(args[3]);
  const recipePath = join(dirname(fileURLToPath(import.meta.url)), 'persona-reference-recipes.json');
  const recipes = JSON.parse(readFileSync(recipePath, 'utf8')) as { schema_version: number; references: Record<string, Recipe> };
  const manifest = JSON.parse(readFileSync(join(sourceRoot, 'pilot-manifest.json'), 'utf8'));
  const dest = join(outputRoot, 'private/persona-references');
  mkdirSync(dest, { recursive: true, mode: 0o700 }); chmodSync(dest, 0o700);
  const references: Record<string, object> = {};
  for (const [id, entry] of Object.entries(recipes.references)) {
    if (!/^LP\d\d:[a-z-]+$/.test(id)) throw new Error(`Invalid persona ID: ${id}`);
    const painting = manifest.paintings.find((p: any) => p.id === entry.painting_id);
    const revision = painting?.revisions.find((r: any) => r.id === entry.source_revision);
    if (!painting?.personas.some((p: any) => p.id === id) || !revision) throw new Error(`Missing persona or revision: ${id}`);
    const source = resolve(sourceRoot, revision.reference.path);
    if (!source.startsWith(sourceRoot + '/') || !revision.reference.path.startsWith('private/references/')) throw new Error('Invalid source path');
    validateReference(entry, painting.id, revision.id, sha(source));
    if (revision.reference.sha256 !== entry.source_sha256) throw new Error('Manifest source hash mismatch');
    const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', source], { encoding: 'utf8' });
    const w = Number(info.match(/pixelWidth: (\d+)/)?.[1]), h = Number(info.match(/pixelHeight: (\d+)/)?.[1]);
    const crop = cropPixels(entry.crop_normalized, w, h);
    const name = `${id.replace(':', '-')}-${entry.source_revision}.png`, target = join(dest, name), temp = `${target}.tmp.png`;
    try {
      cropImage(source, temp, crop);
      chmodSync(temp, 0o600); renameSync(temp, target);
    } finally { rmSync(temp, { force: true }); }
    references[id] = { path: `private/persona-references/${name}`, sha256: sha(target), ...entry, source_path: revision.reference.path };
  }
  const indexTemp = join(dest, 'index.json.tmp');
  writeFileSync(indexTemp, JSON.stringify({ schema_version: 1, references }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(indexTemp, 0o600); renameSync(indexTemp, join(dest, 'index.json'));
  console.log(`Wrote ${Object.keys(references).length} private references to ${dest}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
