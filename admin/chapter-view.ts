import { masterMedia, type Candidate } from './catalogue.ts';
import { chapterNoteLimit, loadChapterFeedback, newFeedbackVersion } from './chapter.ts';
import { esc, reviewParams, reviewUrl, status, titleCase, type ReviewContext } from './review-markup.ts';

export type ChapterView = { id: string; editing: boolean; saved: boolean };

function chapterParams(context: ReviewContext, chapter: string) {
  const params = reviewParams(context);
  params.set('chapter', chapter);
  return params;
}

export function chapterUrl(context: ReviewContext, chapter: string, feedback?: 'edit' | 'saved') {
  const params = chapterParams(context, chapter);
  if (feedback === 'edit') params.set('edit-story', '1');
  if (feedback === 'saved') params.set('story-saved', '1');
  return `/?${params}`;
}

export function chapterNav(context: ReviewContext, chapters: string[], selected?: string) {
  if (!chapters.length) return '';
  const { painting, filter, candidate, source } = context;
  const individual = selected ? `<a href="${esc(reviewUrl(painting, filter, candidate, source))}">Individual artwork</a>` : '';
  const links = chapters.map((id) => `<a href="${esc(chapterUrl(context, id))}"${id === selected ? ' aria-current="page"' : ''}>${chapters.length === 1 ? 'Whole story' : `Whole story · ${esc(titleCase(id))}`}</a>`).join('');
  return `<nav class="chapter-nav" aria-label="Story views">${individual}${links}</nav>`;
}

function frame(privateDir: string, context: ReviewContext, item: Candidate, index: number, versions: Candidate[]) {
  const { painting, filter, source } = context;
  const link = reviewUrl(painting, filter === 'all' || filter === item.decision ? filter : 'all', item.id, source);
  const prior = versions.find((candidate) => candidate.id === item.retry_of);
  const versionLabel = item.retry_of ? `Retry of ${prior?.reviewTitle ?? item.retry_of.slice(0, 7)}` : index > 0 ? 'Alternate' : '';
  const preview = masterMedia(privateDir, item)
    ? `<img src="/media/master/${encodeURIComponent(item.id)}?size=thumb" alt="" loading="lazy">`
    : '<span>Image unavailable</span>';
  return `<a class="chapter-frame" href="${esc(link)}#selected-painting">
    <div class="chapter-preview">${preview}</div>
    <div class="chapter-frame-label"><strong>${esc(item.reviewTitle ?? `Image ${item.id.slice(0, 7)}`)}</strong>${status(item)}</div>
    ${item.reviewIntent ? `<p class="moment-intent">${esc(item.reviewIntent)}</p>` : ''}
    ${versionLabel ? `<small>${esc(versionLabel)}</small>` : ''}
  </a>`;
}

export function renderChapter(privateDir: string, context: ReviewContext, chapter: ChapterView, candidates: Candidate[], canEdit: boolean) {
  const moments = new Map<number, Candidate[]>();
  for (const candidate of candidates) {
    if (candidate.chapter !== chapter.id || candidate.position === null) continue;
    const versions = moments.get(candidate.position) ?? [];
    versions.push(candidate);
    moments.set(candidate.position, versions);
  }
  const ordered = Array.from(moments).sort(([left], [right]) => left - right);
  const cards = ordered.map(([position, versions]) => `<li class="chapter-moment"><h4>Moment ${position}</h4>
    ${versions.map((item, index) => frame(privateDir, context, item, index, versions)).join('')}</li>`).join('');
  const feedback = loadChapterFeedback(privateDir, context.painting, chapter.id);
  const readUrl = chapterUrl(context, chapter.id);
  const feedbackContents = chapter.editing && canEdit ? `<form class="chapter-form" method="post" action="/review/story?${esc(chapterParams(context, chapter.id).toString())}">
    <input type="hidden" name="version" value="${esc(feedback?.version ?? newFeedbackVersion)}">
    <label for="story-note">Feedback on the whole story</label>
    <textarea id="story-note" name="story-note" rows="4" maxlength="${chapterNoteLimit}" required>${esc(feedback?.note ?? '')}</textarea>
    <div class="decision-actions"><button class="button primary" type="submit" name="intent" value="save-story-note">Save story feedback</button>
    <a class="button secondary" href="${esc(readUrl)}">Cancel</a></div>
  </form>` : `<h4>Whole-story feedback</h4>
    <p class="chapter-note">${esc(feedback?.note ?? 'No feedback yet.')}</p>
    ${canEdit ? `<a class="button secondary" href="${esc(chapterUrl(context, chapter.id, 'edit'))}#chapter-feedback">${feedback ? 'Edit story feedback' : 'Add story feedback'}</a>` : ''}`;
  return `<section class="chapter-review" aria-labelledby="chapter-title">
    <h3 id="chapter-title">${esc(titleCase(chapter.id))}</h3>
    <ol class="chapter-moments">${cards}</ol>
    <div class="chapter-feedback" id="chapter-feedback">
      ${chapter.saved && feedback && !chapter.editing ? '<p class="saved" role="status">Story feedback saved.</p>' : ''}
      ${feedbackContents}
    </div>
  </section>`;
}
