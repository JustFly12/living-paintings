import { dirname, join } from 'node:path';
import { realpathSync } from 'node:fs';
import { loadPersonaReferences, type PersonaReferenceIndex } from '../scripts/persona-references.ts';
import { loadPaintings, type Locations, type Media } from './catalogue.ts';
import { esc } from './review-markup.ts';
import { page } from './views.ts';

function references(locations: Locations): PersonaReferenceIndex | undefined {
  try { return loadPersonaReferences(dirname(locations.catalog), { catalog: locations.catalog, privateDir: locations.privateDir }); }
  catch { return undefined; }
}
export function personaMedia(locations: Locations, id: string): Media | undefined {
  const entry = references(locations)?.references[id];
  if (!entry) return;
  try { return { path: realpathSync(join(locations.privateDir, entry.path.slice('private/'.length))), type: 'image/png' }; }
  catch { return; }
}
export function renderPersonas(locations: Locations): string {
  const index = references(locations);
  const paintings = loadPaintings(locations.catalog);
  const groups = paintings.map(painting => {
    const cards = painting.personas.map(persona => {
      const ref = index?.references[persona.id];
      const url = `/media/persona/${encodeURIComponent(persona.id)}`;
      return `<article class="persona-card"><div class="persona-picture">${ref ? `<a href="${esc(url)}"><img src="${esc(url)}" alt="${esc(persona.name)} in ${esc(painting.name)}"></a>` : '<span>Reference unavailable</span>'}</div><div class="persona-copy"><h3>${esc(persona.name)}</h3><p>${esc(persona.description)}</p>${ref ? `<p class="persona-eligibility">${ref.reuse === 'cameo' ? 'Possible cameo · curator review needed' : 'Source painting only'}</p><p>${esc(ref.use_note)}</p>` : '<p>Private reference not available.</p>'}</div></article>`;
    }).join('');
    return cards ? `<section class="persona-group"><h2><a href="/?painting=${encodeURIComponent(painting.id)}">${esc(painting.name)}</a></h2><div class="persona-grid">${cards}</div></section>` : '';
  }).join('');
  return page('Characters', 'personas' as any, `<link rel="stylesheet" href="/personas.css"><header><h1>Characters</h1><p>References come from the paintings. Surrounding objects are context; choose any cameo with care.</p></header>${index ? '' : '<p>Private reference images are unavailable or need to be regenerated.</p>'}${groups}`);
}
