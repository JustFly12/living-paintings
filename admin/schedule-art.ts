import {
  candidateKind, loadCandidates, loadPaintings, masterMedia, matchesRevision, sourceMedia,
  type Locations,
} from './catalogue.ts';
import type { Asset } from '../snapshot/manifest.mts';

type Choice = {
  id: string;
  title: string;
  url: string;
  asset: Asset;
  binding: { kind: 'original' | 'candidate'; id: string };
};

const periods: Record<string, string> = {
  dawn: 'morning', morning: 'morning', afternoon: 'day', midday: 'day',
  sunset: 'evening', evening: 'evening', dusk: 'evening', night: 'evening',
};
const weather = new Set(['rain', 'clear', 'wind', 'fog', 'snow', 'storm', 'after-storm', 'cloudy']);

export function scheduleArt(locations: Locations): Choice[] {
  const paintings = loadPaintings(locations.catalog);
  const choices: Choice[] = [];
  for (const painting of paintings) {
    const revision = painting.revisions.find(item => item.id === painting.active_revision);
    if (!revision || !sourceMedia(locations, revision, 'reference')) continue;
    const id = `${painting.id}-original-${revision.id}-${revision.reference.sha256}`;
    const title = `${painting.name} · Original`;
    choices.push({
      id, title, url: `/media/source/${encodeURIComponent(painting.id)}/${encodeURIComponent(revision.id)}/reference?size=thumb`,
      asset: { id, painting_id: painting.id, label: title, kind: 'original' },
      binding: { kind: 'original', id: painting.id },
    });
  }
  for (const item of loadCandidates(locations.privateDir)) {
    if (item.decision !== 'approved') continue;
    const painting = paintings.find(p => p.id === item.painting_id);
    const revision = painting?.revisions.find(r => r.id === item.source_revision);
    if (!painting?.variations_allowed || !matchesRevision(item, revision) || !masterMedia(locations.privateDir, item)) continue;
    const kind = candidateKind(item);
    const title = `${painting.name} · ${item.reviewTitle ?? kind + ' ' + item.id.slice(0, 7)}`;
    choices.push({
      id: item.id, title, url: `/media/master/${encodeURIComponent(item.id)}?size=thumb`,
      asset: {
        id: item.id, painting_id: painting.id, label: title, kind: kind === 'Story' ? 'story' : kind === 'Bedtime' ? 'sleep' : 'variation',
        periods: [...new Set(item.context_tags.flatMap(tag => Object.hasOwn(periods, tag) ? [periods[tag]] : []))],
        weather: item.context_tags.filter(tag => weather.has(tag)), personas: item.personas, egg: item.easter_egg,
      },
      binding: {kind: 'candidate', id: item.id},
    });
  }
  return choices;
}
