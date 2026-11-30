import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPaintings, matchesRevision, type Candidate } from '../admin/catalogue.ts';
import { loadPersonaReferences } from '../scripts/persona-references.ts';
import { candidateReference, loadReviews, verifiedAsset, verifyPrivateDirectory, writePlan } from './brief-store.ts';
import { parseScenePlan, slug } from './scene-plan.ts';

function originalMoments(candidates: Candidate[]) {
  const positions = new Map<number, {
    candidate_id: string;
    source_revision: string;
    decision: Candidate['decision'];
    note: string | null;
  }[]>();
  for (const candidate of candidates) {
    if (candidate.position === null) continue;
    const versions = positions.get(candidate.position) ?? [];
    versions.push({
      candidate_id: candidate.id,
      source_revision: candidate.source_revision,
      decision: candidate.decision,
      note: candidate.review_note,
    });
    positions.set(candidate.position, versions);
  }
  return [...positions]
    .sort(([left], [right]) => left - right)
    .map(([source_position, versions]) => ({ source_position, versions }));
}

function buildPlan(root: string, planId: string, input: unknown) {
  const scenes = parseScenePlan(input);
  verifyPrivateDirectory(root);
  const paintings = loadPaintings(join(root, 'pilot-manifest.json'));
  const indexPath = join(root, 'private/persona-references/index.json');
  const needsIndex = scenes.some(scene => scene.personas.length > 0);
  const indexEntry = needsIndex && lstatSync(indexPath, { throwIfNoEntry: false });
  if (indexEntry && (!indexEntry.isFile() || realpathSync(indexPath) !== indexPath)) {
    throw new Error('Expected the persona reference index to be a real private file');
  }
  const references = indexEntry ? loadPersonaReferences(root).references : {};
  const { candidates, storyNotes } = scenes.some(scene => scene.mode !== 'variation')
    ? loadReviews(join(root, 'private')) : { candidates: [], storyNotes: new Map<string, string>() };
  const stories = new Map<string, { revision: string; previousSceneId: string }>();
  const assets = new Map<string, ReturnType<typeof verifiedAsset>>();
  function checkAsset(asset: Parameters<typeof verifiedAsset>[1]) {
    const prior = assets.get(asset.path);
    if (prior?.sha256 === asset.sha256) return prior;
    const verified = verifiedAsset(root, asset);
    assets.set(verified.path, verified);
    return verified;
  }

  const files = scenes.map(scene => {
    try {
      const painting = paintings.find(painting => painting.id === scene.painting);
      if (!painting) throw new Error(`Unknown painting ${scene.painting}`);
      if (painting.variations_allowed !== true) throw new Error(`${painting.id} does not allow variations`);

      const target = scene.retry_of ? candidates.find(candidate => candidate.id === scene.retry_of) : undefined;
      if (scene.retry_of && (!target || target.decision !== 'rejected')) throw new Error('Retry requires a rejected candidate');
      if (target && (target.painting_id !== painting.id || (scene.revision && scene.revision !== target.source_revision))) {
        throw new Error('A retry must use the selected candidate’s painting and source revision');
      }
      const revisionId = target?.source_revision ?? scene.revision ?? painting.active_revision;
      const revision = painting.revisions.find(revision => revision.id === revisionId);
      if (!revision) throw new Error(`Unknown source revision ${revisionId}`);
      if (target && !matchesRevision(target, revision)) throw new Error('Selected candidate uses different source artwork bytes');
      const source = {
        painting_id: painting.id, painting_name: painting.name, revision: revision.id,
        original: checkAsset(revision.original), reference: checkAsset(revision.reference),
      };

      const personas = scene.personas.map(({ id, cue }) => {
        const home = paintings.find(painting => painting.personas.some(persona => persona.id === id));
        const persona = home?.personas.find(persona => persona.id === id);
        if (!home || !persona) throw new Error(`Unknown persona ${id}`);
        const reference = references[id];
        const cameo = home.id !== painting.id;
        if (cameo && (!reference || reference.reuse !== 'cameo' || reference.source_revision !== home.active_revision)) {
          throw new Error(`Cross-painting cameo ${id} requires an eligible visual reference for its active source`);
        }
        return {
          id, name: persona.name, description: persona.description, cue, role: cameo ? 'cameo' : 'native',
          ...((cameo || reference?.source_revision === revision.id) && { reference }),
        };
      });

      const story = scene.story ?? (target?.chapter && target.position
        ? { id: target.chapter, position: target.position } : null);
      const sourceStory = scene.story?.revises ?? target?.chapter;
      const chapterCandidates = (chapter: string) =>
        candidates.filter(candidate => candidate.painting_id === painting.id && candidate.chapter === chapter);
      const priorStoryCandidates = scene.story?.revises ? chapterCandidates(scene.story.revises) : undefined;
      let previousSceneId: string | undefined;
      if (scene.story) {
        if (priorStoryCandidates?.length === 0) {
          throw new Error(`Unknown story to revise: ${scene.story.revises}`);
        }
        const key = `${painting.id}/${scene.story.id}`;
        const prior = stories.get(key);
        if (prior && prior.revision !== revision.id) throw new Error('A story draft must use one source revision');
        previousSceneId = prior?.previousSceneId;
        stories.set(key, { revision: revision.id, previousSceneId: scene.id });
      }
      const feedback = target || sourceStory ? {
        story_note: sourceStory ? storyNotes.get(`${painting.id}/${sourceStory}`) ?? null : null,
        individual_note: target?.review_note ?? null,
        ...(priorStoryCandidates && { original_moments: originalMoments(priorStoryCandidates) }),
      } : undefined;
      const continuity = target ? {
        selected_candidate: candidateReference(root, target),
        approved_siblings: target.chapter ? chapterCandidates(target.chapter)
          .filter(sibling => sibling.decision === 'approved' && sibling.position !== target.position)
          .sort((left, right) => Number(left.position) - Number(right.position))
          .map(sibling => candidateReference(root, sibling)) : [],
      } : previousSceneId ? { previous_scene_id: previousSceneId } : undefined;
      const contextTags = [...new Set([...Object.values(scene.context), ...(story ? ['chapter'] : [])])];
      const generationInstructions = [
        `Use ${source.reference.path} as the primary visual reference. Preserve the painting's crop, proportions, brushwork and ambiguous details. Keep additions in the source's level of detail.`,
        scene.review.intent,
        ...Object.entries(scene.context).map(([kind, value]) => `Intended ${kind}: ${value}.`),
        ...scene.visible_cues,
        ...personas.map(persona => `${persona.name} (${persona.role}): ${persona.cue}`),
        ...(scene.review.easterEggDetail ? [`Intentional Easter egg: ${scene.review.easterEggDetail}`] : []),
        ...(story ? [`Story ${story.id}, moment ${story.position}. Keep the composition and recurring cast continuous with the sequence.`] : []),
        ...(target ? ['Plan one replacement for the selected image. Apply the individual note and any story note in feedback when preparing the actual generation prompt. Use approved siblings as continuity references.'] : []),
        ...(scene.story?.revises ? ['Draft a new sequence using the original story note and frame feedback. Use the original positions to locate the relevant versions and decide how the notes apply to this moment.'] : []),
        ...(previousSceneId ? [`Compare this moment with the output from ${previousSceneId} once available.`] : []),
      ];
      const job = {
        schema_version: 1, plan_id: planId, scene_id: scene.id, mode: scene.mode,
        source, context: scene.context, context_tags: contextTags, personas, visible_cues: scene.visible_cues,
        story, retry_of: target?.id ?? null, review: scene.review, feedback, continuity,
        generation_instructions: generationInstructions,
      };
      return { scene, filename: `${scene.id}.json`, contents: JSON.stringify(job, null, 2) + '\n' };
    } catch (error) {
      throw new Error(`${scene.id}: ${(error as Error).message}`);
    }
  });
  for (const candidate of candidates) {
    if (!stories.has(`${candidate.painting_id}/${candidate.chapter}`)) continue;
    const expected = files.find(({ scene }) => scene.painting === candidate.painting_id
      && scene.story?.id === candidate.chapter && scene.story?.position === candidate.position);
    if (!expected || candidate.prompt_version !== `private/generation/${planId}/${expected.filename}`
      || candidate.scene_brief_sha256 !== createHash('sha256').update(expected.contents).digest('hex')) {
      throw new Error('Use a new story ID for a story draft. The existing chapter includes a candidate from a different brief.');
    }
  }
  return new Map(files.map(({ filename, contents }) => [filename, contents]));
}

try {
  const [id, input, ...rest] = process.argv.slice(2);
  if (!id || !input || rest.length) throw new Error('Usage: node generation/brief.ts PLAN-ID SCENES.json');
  const root = realpathSync(resolve('.'));
  const planId = slug(id, 'Plan ID');
  const files = buildPlan(root, planId, JSON.parse(readFileSync(input, 'utf8')));
  writePlan(root, planId, files);
  for (const file of files.keys()) console.log(`private/generation/${planId}/${file}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
