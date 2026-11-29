import { masterMedia, matchesRevision, sourceMedia } from './catalogue.ts';
import type { Candidate, Locations, Painting } from './catalogue.ts';
import { hasPhotoPreview } from './media.ts';
import type { Event } from './timeline.ts';
import approach from '../docs/generation/2026-11-29/M1.json' with { type: 'json' };
import underBoard from '../docs/generation/2026-11-29/M2.json' with { type: 'json' };
import besideAmber from '../docs/generation/2026-11-29/M3.json' with { type: 'json' };
import bedtime from '../docs/generation/2026-11-29/B1.json' with { type: 'json' };

export type TimelineImage = { title: string; url?: string; caption?: string };

// The simulator's IDs do not identify real masters. These receipts identify
// known counterparts for four scenes in the checked-in simulation.
type SceneReceipt = { candidate_id: string; title: string; chapter: string | null };
const counterparts = new Map<string, SceneReceipt>([
  ['LP02-chapter-1', approach],
  ['LP02-chapter-2', underBoard],
  ['LP02-chapter-3', besideAmber],
  ['LP02-sleep', bedtime],
]);

export function timelineImages(locations: Locations, events: Event[], paintings: Painting[], candidates: Candidate[]) {
  const works = new Map(paintings.map((painting) => [painting.id, painting]));
  const masters = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const images = new Map<string, TimelineImage>();

  for (const { imageId, synthetic, display } of events) {
    const key = (synthetic ? 'synthetic:' : '') + imageId;
    if (!imageId || images.has(key)) continue;

    const counterpart = synthetic ? counterparts.get(imageId) : undefined;
    const candidate = masters.get(synthetic ? counterpart?.candidate_id ?? '' : imageId);
    const painting = works.get(synthetic ? imageId.split('-')[0] : candidate?.painting_id ?? '');
    const revision = painting?.revisions.find((item) => item.id === (candidate?.source_revision ?? painting.active_revision));
    const original = synthetic && imageId === `${painting?.id}-original`;
    const title = original && painting ? `${painting.name} · Original` : display || imageId;
    if (candidate && painting?.id === candidate.painting_id
      && matchesRevision(candidate, revision) && masterMedia(locations.privateDir, candidate)) {
      const caption = counterpart
        ? `Representative ${counterpart.chapter ? 'chapter' : 'bedtime'} image · ${counterpart.title}`
        : 'Recorded image';
      images.set(key, { title, url: `/media/master/${candidate.id}`, caption });
      continue;
    }

    const active = painting?.revisions.find((item) => item.id === painting.active_revision);
    if (synthetic && painting && active && hasPhotoPreview(sourceMedia(locations, active, 'reference'))) {
      const url = `/media/source/${encodeURIComponent(painting.id)}/${encodeURIComponent(active.id)}/reference`;
      const caption = original ? 'Representative original · corrected reference' : 'Original reference only';
      images.set(key, { title, url, caption });
    } else {
      images.set(key, { title });
    }
  }

  return ({ imageId, synthetic, display }: Event): TimelineImage => {
    return images.get((synthetic ? 'synthetic:' : '') + imageId)
      ?? { title: display || imageId || 'No image on display' };
  };
}
