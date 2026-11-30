import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadPersonaReferences } from '../scripts/persona-references.ts';

const repo = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  root: {type:'string', default: repo}, brief:{type:'string'}, image:{type:'string'}, model:{type:'string'},
  visible:{type:'string', multiple:true, default:[]}, egg:{type:'boolean'}, help:{type:'boolean', short:'h'},
}});
const usage = 'node generation/import-scene.mts --brief JOB.json --image RETURNED.png --model MODEL [--visible PERSONA_ID ...] [--egg] [--root PROJECT]';

function run() {
  if (values.help) { console.log(usage); return; }
  if (!values.brief || !values.image || !values.model?.trim()) throw new Error(usage);
  const root = realpathSync(values.root!);
  const brief = realpathSync(values.brief);
  const path = relative(root, brief).split(sep).join('/');
  if (!/^private\/generation\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*\.json$/.test(path)) {
    throw new Error('Select a scene job from the project’s private generation directory.');
  }
  const job = JSON.parse(readFileSync(brief, 'utf8'));
  if (job.schema_version !== 1 || !Array.isArray(job.personas) || !Array.isArray(job.context_tags)) throw new Error('Invalid scene job.');
  const args = ['-B', '-m', 'preparation', '--catalog', join(root, 'pilot-manifest.json'), '--private-dir', join(root, 'private'),
    'import', resolve(values.image), '--painting', job.source.painting_id, '--revision', job.source.revision,
    '--model', values.model, '--prompt-version', path, '--scene-brief', brief];
  if (job.story) args.push('--chapter', job.story.id, '--position', String(job.story.position));
  if (job.retry_of) args.push('--retry-of', job.retry_of);
  for (const tag of job.context_tags) args.push('--tag', tag);
  let currentReferences: ReturnType<typeof loadPersonaReferences> | undefined;
  for (const id of new Set(values.visible)) {
    const persona = job.personas.find((item: {id:string}) => item.id === id);
    if (!persona) throw new Error('Visible persona is outside this job: ' + id);
    if (persona.role === 'cameo') {
      currentReferences ??= loadPersonaReferences(root);
      const current = currentReferences.references[id];
      if (!current || current.reuse !== 'cameo' || current.sha256 !== persona.reference?.sha256
          || current.source_sha256 !== persona.reference.source_sha256) {
        throw new Error('Cameo reference has changed since this job was prepared: ' + id);
      }
    }
    args.push(persona.role === 'cameo' ? '--cameo' : '--persona', id);
  }
  if (values.egg) args.push('--egg');
  const result = spawnSync('python3', args, {cwd:repo, stdio:'inherit'});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
try { run(); } catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
