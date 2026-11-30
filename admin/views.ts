import { candidateKind, decisions, masterMedia, matchesRevision, reviewVersion, sourceMedia } from './catalogue.ts';
import type { Candidate, Filter, Locations, Painting, Revision, SourceKind } from './catalogue.ts';
import { chapterNav, chapterUrl, renderChapter, type ChapterView } from './chapter-view.ts';
import { hasPhotoPreview } from './media.ts';
import { esc, reviewUrl, status, titleCase } from './review-markup.ts';
import type { Event } from './timeline.ts';
import type { TimelineImage } from './timeline-previews.ts';

export { reviewUrl } from './review-markup.ts';

const encoded = (value: string) => encodeURIComponent(value);

export function page(title: string, current: 'review' | 'timeline' | 'schedule' | 'personas', body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · Living Paintings</title><link rel="stylesheet" href="/studio.css"><script type="module" src="/navigation.js"></script><script type="module" src="/schedule-editor.js"></script></head><body>
  <a href="#content" class="skip-link">Skip to content</a>
  <header class="masthead"><div class="masthead-inner">
    <a class="brand" href="/"><span aria-hidden="true" class="brand-mark"></span>Living Paintings</a>
    <nav aria-label="Studio"><a href="/"${current === 'review' ? ' aria-current="page"' : ''}>Artwork review</a>
      <a href="/personas"${current === 'personas' ? ' aria-current="page"' : ''}>Characters</a>
      <a href="/schedule"${current === 'schedule' ? ' aria-current="page"' : ''}>Schedule</a>
      <a href="/timeline"${current === 'timeline' ? ' aria-current="page"' : ''}>Playback timeline</a></nav>
    <span class="local"><span aria-hidden="true"></span>Private pilot</span>
  </div></header>
  <div role="status" aria-live="polite" id="studio-message"></div>
  <main id="content" class="outer">${body}</main>
  </body></html>`;
}

function sourceUrl(painting: Painting, revision: Revision, kind: SourceKind) {
  return `/media/source/${encoded(painting.id)}/${encoded(revision.id)}/${kind}`;
}

function placeholder(text: string, compact = false) {
  return `<div class="placeholder${compact ? ' compact' : ''}"><span aria-hidden="true" class="placeholder-mark"></span>${compact ? '' : `<span>${esc(text)}</span>`}</div>`;
}

function collection(locations: Locations, paintings: Painting[], selected: Painting, candidates: Candidate[], filter: Filter) {
  const links = paintings.map((painting) => {
    const revision = painting.revisions.find((item) => item.id === painting.active_revision);
    const canPreview = revision && sourceMedia(locations, revision, 'reference');
    const pending = candidates.filter((candidate) => candidate.painting_id === painting.id && candidate.decision === 'pending').length;
    const caption = painting.variations_allowed ? (pending ? `${pending} pending` : 'No pending reviews') : 'Originals only';
    const stories = new Set(candidates
      .filter((item) => item.painting_id === painting.id && (filter === 'all' || item.decision === filter))
      .flatMap((item) => item.chapter ? [item.chapter] : []));
    const [story] = stories;
    const link = stories.size === 1 ? chapterUrl({ painting: painting.id, filter }, story) : reviewUrl(painting.id, filter);
    return `<a class="collection-item" href="${esc(link)}"${painting.id === selected.id ? ' aria-current="page"' : ''}>
      ${canPreview ? `<img width="60" height="58" alt="" src="${sourceUrl(painting, revision, 'reference')}?size=thumb">` : placeholder('', true)}
      <span><strong>${esc(painting.name)}</strong><small>${esc(caption)}</small></span>
    </a>`;
  }).join('');
  return `<aside class="collection"><div class="collection-heading"><h2>Pilot collection</h2><span>${paintings.length} works</span></div><nav aria-label="Paintings">${links}</nav></aside>`;
}

function artworkPanel(label: string, url: string | undefined, description: string, unavailable = 'File unavailable') {
  return `<figure class="art-panel"><figcaption>${esc(label)}</figcaption><div class="art-mat">
    ${url ? `<a href="${esc(url)}" target="_blank" rel="noreferrer" aria-label="Open ${esc(description)} in a new tab"><img src="${esc(url)}" alt="${esc(description)}"></a>` : placeholder(unavailable)}
  </div></figure>`;
}

function filters(painting: Painting, filter: Filter, candidates: Candidate[], chapter?: ChapterView) {
  const allFilters = ['all', ...decisions] as const;
  return `<nav class="filters" aria-label="Filter by review decision">${allFilters.map((value) => {
    const count = value === 'all' ? candidates.length : candidates.filter((candidate) => candidate.decision === value).length;
    const href = chapter ? chapterUrl({ painting: painting.id, filter: value }, chapter.id) : reviewUrl(painting.id, value);
    return `<a href="${esc(href)}"${value === filter ? ' aria-current="page"' : ''}>${titleCase(value)} <span>${count}</span></a>`;
  }).join('')}</nav>`;
}

function candidateQueue(painting: Painting, filter: Filter, candidates: Candidate[], selected?: Candidate) {
  const chapters = new Map<string, Candidate[]>();
  const independent: Candidate[] = [];
  for (const candidate of candidates) {
    if (candidate.chapter) {
      const moments = chapters.get(candidate.chapter) ?? [];
      if (!chapters.has(candidate.chapter)) chapters.set(candidate.chapter, moments);
      moments.push(candidate);
    } else {
      independent.push(candidate);
    }
  }
  const link = (item: Candidate, label: string) => {
    const tags = item.context_tags.join(' · ');
    return `<a class="queue-item" href="${esc(reviewUrl(painting.id, filter, item.id))}#selected-painting"${item.id === selected?.id ? ' aria-current="page"' : ''}>
      <span><strong>${esc(item.reviewTitle ?? label)}</strong><small>${esc(tags || `Image ${item.id.slice(0, 7)}`)}${item.retry_of ? ' · Retry' : ''}</small></span>${status(item)}
    </a>`;
  };
  const storyRows = Array.from(chapters, ([id, moments]) => `<section class="queue-group"><h4><a href="${esc(chapterUrl({ painting: painting.id, filter }, id))}">${esc(titleCase(id))}</a> <span>Story</span></h4>${moments
    .sort((left, right) => Number(left.position) - Number(right.position))
    .map((item) => link(item, `Moment ${item.position}`)).join('')}</section>`).join('');
  const independentRows = independent.length ? `<section class="queue-group"><h4>Independent candidates</h4>${independent.map((item) => link(item, candidateKind(item))).join('')}</section>` : '';
  return `<section class="queue"><h3>Review queue</h3>${storyRows}${independentRows}</section>`;
}

const contextFields = [
  ['Season', ['winter', 'spring', 'summer', 'autumn', 'fall']],
  ['Time of day', ['dawn', 'morning', 'midday', 'afternoon', 'evening', 'sunset', 'dusk', 'night']],
  ['Weather', ['clear', 'rain', 'wind', 'fog', 'foggy', 'cloudy', 'snow', 'storm', 'after-storm']],
] as const;

function metadata(paintings: Painting[], painting: Painting, candidate: Candidate, revision: Revision | undefined) {
  const personas = candidate.personas.map(id => {
    const home = paintings.find(item => item.personas.some(persona => persona.id === id));
    const name = home?.personas.find(persona => persona.id === id)?.name ?? id;
    return home && home.id !== painting.id ? `${name} (cameo from ${home.name})` : name;
  });
  const tags = new Set(candidate.context_tags);
  const context = contextFields.map(([label, values]) => {
    const matches = values.filter((value) => tags.delete(value));
    return `<div><dt>${label}</dt><dd>${matches.map(titleCase).join(', ') || 'Unspecified'}</dd></div>`;
  }).join('');
  return `<section class="review-intent" aria-labelledby="intent-title">
    <h4 id="intent-title">Image intent</h4>
    <p>${esc(candidate.reviewIntent ?? 'No editorial description was recorded for this image.')}</p>
    <dl class="metadata">
      ${context}
      <div><dt>Characters shown</dt><dd>${esc(personas.join(', ') || 'None recorded')}</dd></div>
      ${tags.size ? `<div><dt>Playback tags</dt><dd>${esc([...tags].map(titleCase).join(', '))}</dd></div>` : ''}
      <div class="intent-egg"><dt>Easter egg</dt><dd>${esc(candidate.easterEggDetail ?? (candidate.easter_egg ? 'Marked as a deliberate hidden detail.' : 'None marked'))}</dd></div>
    </dl>
    <details class="review-provenance"><summary>Generation details</summary>
      <dl class="metadata">
        <div><dt>Source revision</dt><dd>${esc(candidate.source_revision)}${revision && candidate.source_revision !== painting.active_revision ? ' (archived)' : ''}</dd></div>
        <div><dt>Model</dt><dd>${esc(candidate.model)}</dd></div>
        <div><dt>Prompt</dt><dd>${esc(candidate.prompt_version)}</dd></div>
        ${candidate.retry_of ? `<div><dt>Retry of</dt><dd><a href="${esc(reviewUrl(painting.id, 'all', candidate.retry_of))}"><code>${esc(candidate.retry_of.slice(0, 12))}</code></a></dd></div>` : ''}
      </dl>
    </details>
  </section>`;
}

function decisionForm(candidate: Candidate, approvalAllowed: boolean) {
  return `<form class="decision-form" action="/review/${encoded(candidate.id)}" method="post">
    <input type="hidden" name="version" value="${reviewVersion(candidate)}">
    <p class="decision-help" id="decision-help"><strong>Use on frame</strong> makes this image eligible for future playback. <strong>Leave out</strong> excludes it. The frame changes according to its schedule.</p>
    <label for="note">Curator note <span>Optional</span></label>
    <textarea id="note" name="note" rows="3" maxlength="1200" placeholder="What works, or what should change in a retry?">${esc(candidate.review_note ?? '')}</textarea>
    <div class="decision-actions" role="group" aria-describedby="decision-help" aria-label="Playback decision"><button class="button primary" type="submit" name="action" value="approve"${approvalAllowed ? '' : ' disabled'}>Use on frame</button>
    <button class="button secondary" type="submit" name="action" value="reject">Leave out</button></div>
    ${approvalAllowed ? '' : '<p class="availability-note">Both the matching reference and the generated image must be available to use this image on the frame.</p>'}
  </form>`;
}

function reviewDecision(candidate: Candidate, approvalAllowed: boolean, saved: boolean, nextPainting: string | undefined) {
  if (candidate.decision === 'pending') {
    return `<section class="review-decision" id="review-decision" aria-labelledby="review-decision-title">
      <h4 id="review-decision-title">Decide whether to use this image</h4>
      ${decisionForm(candidate, approvalAllowed)}
    </section>`;
  }
  const approved = candidate.decision === 'approved';
  return `<section class="review-decision" id="review-decision" aria-labelledby="review-decision-title">
    <h4 id="review-decision-title">${approved ? 'Eligible for playback' : 'Left out of playback'}</h4>
    ${saved ? '<p class="saved" role="status">Decision saved.</p>' : ''}
    <p class="decision-help">${approved ? 'The frame can use this image after it receives the updated library, when the schedule selects it.' : 'The frame skips this image once it receives the updated library.'}</p>
    <dl class="decision-note"><dt>Saved curator note</dt><dd class="saved-note">${esc(candidate.review_note ?? 'No note saved.')}</dd></dl>
    ${nextPainting ? `<a class="button primary next-pending" href="${esc(reviewUrl(nextPainting, 'pending'))}#selected-painting">Next pending image</a>` : '<p class="decision-help">All images have been reviewed.</p>'}
    <details class="decision-editor"><summary>Edit decision</summary>${decisionForm(candidate, approvalAllowed)}</details>
  </section>`;
}

export function renderReview(locations: Locations, paintings: Painting[], candidates: Candidate[], painting: Painting,
  filter: Filter, candidate: Candidate | undefined, source: SourceKind, saved: boolean, chapter?: ChapterView) {
  const workCandidates = candidates.filter((item) => item.painting_id === painting.id);
  const pendingPaintings = new Set(candidates.filter((item) => item.decision === 'pending').map((item) => item.painting_id));
  const nextPainting = pendingPaintings.has(painting.id) ? painting.id
    : paintings.find((item) => item.variations_allowed && pendingPaintings.has(item.id))?.id;
  const filtered = filter === 'all' ? workCandidates : workCandidates.filter((item) => item.decision === filter);
  const chapterIds = Array.from(new Set(workCandidates.flatMap((item) => item.chapter ? [item.chapter] : [])));
  const context = { painting: painting.id, filter, candidate: candidate?.id, source };
  const revisionId = candidate?.source_revision ?? painting.active_revision;
  const revision = painting.revisions.find((item) => item.id === revisionId);
  const correctRevision = !candidate || matchesRevision(candidate, revision);
  const reference = correctRevision && sourceMedia(locations, revision, 'reference');
  const photo = correctRevision && sourceMedia(locations, revision, 'photo');
  const canShowPhoto = photo && hasPhotoPreview(photo);
  const master = candidate && masterMedia(locations.privateDir, candidate);
  const sourceLabel = source === 'photo' ? 'Source photograph' : 'Corrected reference';
  const sourceAvailable = source === 'photo' ? canShowPhoto : reference;
  const sourcePanel = artworkPanel(sourceLabel, sourceAvailable && revision ? sourceUrl(painting, revision, source) : undefined,
    `${sourceLabel} for ${painting.name}`, !correctRevision ? 'Source revision unavailable' : photo && !canShowPhoto && source === 'photo' ? 'HEIC preview requires macOS' : 'File unavailable');
  const tabs = `<nav class="source-tabs" aria-label="Source view"><a href="${esc(reviewUrl(painting.id, filter, candidate?.id))}"${source === 'reference' ? ' aria-current="page"' : ''}>Reference</a>
    <a href="${esc(reviewUrl(painting.id, filter, candidate?.id, 'photo'))}"${source === 'photo' ? ' aria-current="page"' : ''}>Source photograph</a></nav>`;
  const emptyTitle = workCandidates.length ? `No ${filter === 'all' ? '' : `${filter} `}candidates` : 'No candidates to review';
  const emptyBody = workCandidates.length ? 'Choose another review filter.' : 'Import a generated image using the preparation CLI, then refresh this page.';
  const intro = `<div class="hero"><div><h1>Artwork review</h1><p>Compare generated images with their source paintings.</p></div>
    <p class="hero-side">${candidates.filter((item) => item.decision === 'pending').length} pending across the collection</p></div>`;
  const selectedReview = candidate ? `<div class="workbench"><div class="art-top">${tabs}<span>Source ${esc(revisionId)}</span></div>
    <div class="comparison">${sourcePanel}${artworkPanel('Generated image', master ? `/media/master/${encoded(candidate.id)}` : undefined, `Generated image for ${painting.name}`)}</div>
    <section class="detail" aria-labelledby="decision-title"><div class="detail-title"><div><h3 id="decision-title">${candidate.reviewTitle ? esc(candidate.reviewTitle) : candidate.chapter ? `${esc(titleCase(candidate.chapter))} · Moment ${candidate.position}` : candidateKind(candidate)}</h3></div>${status(candidate)}</div>
    <div class="detail-grid">${metadata(paintings, painting, candidate, revision)}${painting.variations_allowed ? reviewDecision(candidate, Boolean(reference && master), saved, nextPainting) : '<p class="availability-note">This painting is restricted to originals.</p>'}</div>
    </section></div>` : `<div class="workbench"><div class="art-top">${tabs}<span>Source ${esc(revisionId)}</span></div>
    <div class="comparison ${painting.variations_allowed ? '' : 'single'}">${sourcePanel}${painting.variations_allowed ? `<section class="empty-pane"><span aria-hidden="true" class="placeholder-mark"></span><h3>${esc(emptyTitle)}</h3><p>${esc(emptyBody)}</p></section>` : ''}</div>
    ${revision?.quality_notes ? `<section class="source-notes"><h3>Source notes</h3><p>${esc(revision.quality_notes)}</p></section>` : ''}</div>`;
  return page('Artwork review', 'review', `${intro}<div class="review-layout">${collection(locations, paintings, painting, candidates, filter)}
    ${filtered.length ? candidateQueue(painting, filter, filtered, candidate) : ''}
    <section class="workspace" id="selected-painting" aria-label="Selected painting"><div class="painting-head"><div><p class="eyebrow">${esc(painting.id)}</p><h2>${esc(painting.name)}</h2></div>
      ${painting.variations_allowed ? '' : '<span class="status restricted">Originals only</span>'}</div>
      ${chapterNav(context, chapterIds, chapter?.id)}
      ${painting.variations_allowed ? filters(painting, filter, workCandidates, chapter) : ''}
      ${chapter ? renderChapter(locations.privateDir, context, chapter, workCandidates, painting.variations_allowed) : selectedReview}
    </section></div>`);
}

export function renderError(title: string, message: string, section: 'review' | 'timeline' | 'schedule' = 'review', back = section === 'review' ? '/' : section === 'schedule' ? '/schedule' : '/timeline') {
  return page(title, section, `<div class="empty-page"><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="button primary" href="${esc(back)}">${section === 'review' ? 'Return to review' : section === 'schedule' ? 'Return to schedule' : 'Reload timeline'}</a></div>`);
}

const outcomeLabels: Record<string, string> = { display: 'Displayed', hold: 'Held', back: 'Back', current: 'Current', duplicate: 'Replay skipped' };
const modeClass = (mode: string) => mode.toLowerCase().replaceAll(' ', '-');

function eventRow(event: Event, image: TimelineImage) {
  const preview = image.url ? `<a class="event-preview" href="${esc(image.url)}" target="_blank" rel="noreferrer"
    aria-label="Open artwork preview for ${esc(image.title)} in a new tab"><img width="112" height="92" loading="lazy" decoding="async"
    src="${esc(image.url)}?size=thumb" alt=""></a>`
    : `<div class="event-preview event-preview-empty">${event.imageId ? 'Preview unavailable' : 'No image'}</div>`;
  return `<li class="event ${modeClass(event.mode)}"><time datetime="${esc(event.time)}">${esc(event.time.slice(11, 16))}</time>
    <span class="event-dot" aria-hidden="true"></span>${preview}<div class="event-copy"><div class="event-label"><span class="mode">${esc(event.mode)}</span>
    <span>${esc(outcomeLabels[event.outcome] ?? event.outcome)}</span></div><h3>${esc(image.title)}</h3>
    ${image.caption ? `<p class="event-caption">${esc(image.caption)}</p>` : ''}<p>${esc(event.reason)}</p>
    ${event.story && event.mode === 'Story' ? `<small>${esc(event.story)}</small>` : ''}</div></li>`;
}

export function renderTimeline(events: Event[], requestedDay: string | null, imageFor: (event: Event) => TimelineImage) {
  const days = new Map<string, Event[]>();
  for (const event of events) {
    const day = event.time.slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    days.get(day)?.push(event);
  }
  const active = requestedDay && days.has(requestedDay) ? requestedDay : null;
  const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });
  const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
  const asDate = (day: string) => new Date(`${day}T12:00:00Z`);
  const sections = Array.from(days).filter(([day]) => !active || day === active)
    .map(([day, items]) => `<section class="day" id="day-${day}"><h2>${dateLabel.format(asDate(day))}</h2>
      <ol class="events">${items.map((event) => eventRow(event, imageFor(event))).join('')}</ol></section>`).join('');
  const filters = [null, ...days.keys()].map((day) => `<a href="/timeline${day ? `?day=${day}` : ''}"${active === day ? ' aria-current="page"' : ''}>${day ? shortDate.format(asDate(day)) : 'All days'}</a>`).join('');
  const synthetic = events.some((event) => event.synthetic);
  const modes = ['Pinned reveal', 'Automatic', 'Story', 'Bedtime', 'Quiet', 'Away'];
  return page('Playback timeline', 'timeline', `<div class="hero"><div><h1>Playback timeline</h1>
    <p>${synthetic ? 'Simulated playback in Prague local time with representative artwork where available.' : 'Saved playback events in local time.'}</p></div>
    ${synthetic ? '<span class="status restricted">Synthetic simulation</span>' : ''}</div>
    ${events.length ? `<div class="timeline-top"><nav aria-label="Filter timeline by day" class="filters timeline-days">${filters}</nav>
      <div class="timeline-key" aria-label="Timeline key">${modes.map((mode) => `<span class="mode ${modeClass(mode)}">${mode}</span>`).join('')}</div></div>
      <div class="days${active ? ' single-day' : ''}">${sections}</div>` : '<div class="empty-page"><h2>No events in the saved timeline</h2></div>'}`);
}
