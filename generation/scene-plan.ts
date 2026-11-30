type Context = Partial<Record<'season' | 'daypart' | 'weather', string>>;
type Story = { id: string; position: number; revises?: string };
type Review = { title: string; intent: string; easterEggDetail?: string };
type Persona = { id: string; cue: string };
type Mode = 'variation' | 'retry' | 'story';
export type Scene = {
  id: string;
  mode: Mode;
  painting: string;
  revision?: string;
  context: Context;
  personas: Persona[];
  visible_cues: string[];
  review: Review;
  retry_of?: string;
  story?: Story;
};

const idPattern = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
export const shaPattern = /^[a-f0-9]{64}$/;
const personaPattern = /^LP\d{2}:[a-z0-9-]+$/;

export function slug(value: unknown, label: string): string {
  if (typeof value !== 'string' || !idPattern.test(value)) {
    throw new Error(`${label} must use a lowercase ID containing letters, digits or hyphens`);
  }
  return value;
}

function object(input: unknown, label: string, fields: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`${label} must be an object`);
  }
  const result = input as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    if (!fields.includes(key)) throw new Error(`Unknown ${label} field ${key}`);
  }
  return result;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be nonempty text`);
  return value.trim();
}

function sceneFrom(input: unknown): Scene {
  const row = object(input, 'scene', [
    'id', 'mode', 'painting', 'revision', 'context', 'personas', 'visible_cues', 'review', 'retry_of', 'story',
  ]);
  const id = slug(row.id, 'Scene ID');
  const { mode, painting, revision } = row;
  if (mode !== 'variation' && mode !== 'retry' && mode !== 'story') throw new Error('Invalid scene mode');
  if (typeof painting !== 'string' || !/^LP\d{2}$/.test(painting)) throw new Error('Invalid painting ID');
  if (revision !== undefined && (typeof revision !== 'string' || !revision.trim())) throw new Error('Invalid source revision');

  const contextFields = ['season', 'daypart', 'weather'] as const;
  const contextSource = object(row.context, 'context', [...contextFields]);
  const context: Context = {};
  for (const kind of contextFields) {
    if (contextSource[kind] !== undefined) context[kind] = slug(contextSource[kind], kind);
  }

  if (!Array.isArray(row.personas)) throw new Error('Personas must be an array');
  const personas = row.personas.map(input => {
    const persona = object(input, 'persona', ['id', 'cue']);
    if (typeof persona.id !== 'string' || !personaPattern.test(persona.id)) throw new Error('Invalid persona ID');
    return { id: persona.id, cue: text(persona.cue, 'Persona cue') };
  });
  if (new Set(personas.map(persona => persona.id)).size !== personas.length) throw new Error('Duplicate persona ID');
  if (!Array.isArray(row.visible_cues) || !row.visible_cues.length) throw new Error('Supply at least one visible cue');
  const visible_cues = row.visible_cues.map(cue => text(cue, 'Scene cue'));
  const editorial = object(row.review, 'review', ['title', 'intent', 'easterEggDetail']);
  const review: Review = { title: text(editorial.title, 'Title'), intent: text(editorial.intent, 'Intent') };
  if (editorial.easterEggDetail !== undefined) {
    review.easterEggDetail = text(editorial.easterEggDetail, 'Easter egg detail');
  }
  const scene: Scene = { id, mode, painting, ...(revision && { revision }), context, personas, visible_cues, review };
  if (mode === 'retry') {
    if (typeof row.retry_of !== 'string' || !shaPattern.test(row.retry_of)) throw new Error('Supply a rejected candidate hash');
    scene.retry_of = row.retry_of;
  } else if (row.retry_of !== undefined) {
    throw new Error('Only a retry can specify retry_of');
  }
  if (mode === 'story') {
    const story = object(row.story, 'story', ['id', 'position', 'revises']);
    const position = story.position;
    if (typeof position !== 'number' || !Number.isSafeInteger(position) || position < 1) {
      throw new Error('Story position must be a positive integer');
    }
    scene.story = { id: slug(story.id, 'Story ID'), position };
    if (story.revises !== undefined) {
      scene.story.revises = slug(story.revises, 'Original story ID');
      if (scene.story.id === scene.story.revises) throw new Error('Use a new story ID for a whole-story revision');
    }
  } else if (row.story !== undefined) {
    throw new Error('Only a story scene specifies story; a retry inherits the original position');
  }
  return scene;
}

export function parseScenePlan(input: unknown): Scene[] {
  if (!Array.isArray(input) || !input.length) throw new Error('The scene plan must be a nonempty JSON array');
  const scenes = input.map((item, index) => {
    try {
      return sceneFrom(item);
    } catch (error) {
      throw new Error(`Scene ${index + 1}: ${(error as Error).message}`);
    }
  });
  if (new Set(scenes.map(scene => scene.id)).size !== scenes.length) throw new Error('Duplicate scene ID');
  const targetIds = scenes.flatMap(scene => scene.retry_of ? [scene.retry_of] : []);
  if (new Set(targetIds).size !== targetIds.length) throw new Error('Request each retry candidate once per plan');
  const stories = new Map<string, Scene[]>();
  for (const scene of scenes) {
    if (!scene.story) continue;
    const key = `${scene.painting}/${scene.story.id}`;
    const group = stories.get(key) ?? [];
    group.push(scene);
    stories.set(key, group);
  }
  for (const [key, group] of stories) {
    group.sort((left, right) => left.story!.position - right.story!.position);
    if (group.length < 2 || group.some((scene, index) => scene.story!.position !== index + 1)) {
      throw new Error(`Story ${key} must include two or more contiguous positions starting at 1`);
    }
    if (group.some(scene => scene.story!.revises !== group[0].story!.revises)) {
      throw new Error(`Story ${key} has conflicting revision lineage`);
    }
  }
  // Keep the first appearance of each story in the batch and emit its moments together in order.
  return scenes.flatMap(scene => {
    if (!scene.story) return [scene];
    const key = `${scene.painting}/${scene.story.id}`;
    const group = stories.get(key) ?? [];
    stories.delete(key);
    return group;
  });
}
