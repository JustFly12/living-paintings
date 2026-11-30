import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  decisions, loadCandidates, loadPaintings, masterMedia, matchesRevision,
  reviewVersion, sourceMedia, writeDecision,
} from './catalogue.ts';
import type { Filter, Locations, Media } from './catalogue.ts';
import { chapterNoteLimit, writeChapterFeedback } from './chapter.ts';
import { chapterUrl } from './chapter-view.ts';
import { hasPhotoPreview, photoBytes } from './media.ts';
import { personaMedia, renderPersonas } from './personas.ts';
import { loadTimeline } from './timeline.ts';
import { timelineImages } from './timeline-previews.ts';
import { renderError, renderReview, renderTimeline, reviewUrl } from './views.ts';

import { scheduleRoute } from './schedule-route.ts';
import { loadSchedule, scheduleVersion, validDate } from './schedule-store.ts';
import { prepareStudioLibrary } from '../snapshot/studio-library.mts';

const { values } = parseArgs({ options: {
  catalog: { type: 'string' }, 'private-dir': { type: 'string' }, timeline: { type: 'string' },
  port: { type: 'string', default: '4177' },
} });
const locations: Locations = {
  catalog: values.catalog ? resolve(values.catalog) : fileURLToPath(new URL('../pilot-manifest.json', import.meta.url)),
  privateDir: values['private-dir'] ? resolve(values['private-dir']) : fileURLToPath(new URL('../private', import.meta.url)),
  timeline: values.timeline ? resolve(values.timeline) : fileURLToPath(new URL('../examples/seven-day-timeline.csv', import.meta.url)),
};
const port = Number(values.port);
if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('Use a port between 0 and 65535.');

const host = '127.0.0.1';
let origin: string;
const css = ['./studio.css', './intent.css', './timeline.css', './chapter.css', './schedule.css', './personas.css']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n');
const navigation = stripTypeScriptTypes(readFileSync(new URL('./navigation.ts', import.meta.url), 'utf8'));
const scheduleEditor = stripTypeScriptTypes(readFileSync(new URL('./schedule-editor.ts', import.meta.url), 'utf8'));
const scheduleTime = stripTypeScriptTypes(readFileSync(new URL('./schedule-time.ts', import.meta.url), 'utf8'));
const html = 'text/html; charset=utf-8';
const plain = 'text/plain; charset=utf-8';
const reviewLimit = 16_384;
const noteLimit = 1200;

function send(response: ServerResponse, status: number, type: string, body: string | Buffer) {
  response.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  response.end(body);
}

async function media(response: ServerResponse, asset: Media | undefined, thumbnail = false) {
  if (!asset || !hasPhotoPreview(asset)) return send(response, 404, plain, 'Image unavailable');
  try {
    const { type, body } = await photoBytes(asset, thumbnail);
    send(response, 200, type, body);
  } catch (error) {
    console.error('Private image preview failed:', error);
    send(response, 404, plain, 'Image unavailable');
  }
}

function sameLocalOrigin(request: IncomingMessage) {
  const requestOrigin = request.headers.origin;
  return `http://${request.headers.host}` === origin
    && (!requestOrigin || requestOrigin === origin)
    && !['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'] ?? '');
}

function requestProtection(response: ServerResponse) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  // Preserve the Origin header on same-origin browser form submissions.
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
}

async function readReviewForm(request: IncomingMessage, response: ServerResponse) {
  if (request.headers.origin !== origin) return send(response, 403, plain, 'A same-origin review form is required.');
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') {
    return send(response, 415, plain, 'Submit the review form.');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > reviewLimit) {
      request.resume();
      return send(response, 413, plain, 'Review form is too large.');
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

async function saveReview(request: IncomingMessage, response: ServerResponse, id: string) {
  const form = await readReviewForm(request, response);
  if (!form) return;
  const action = form.get('action');
  const note = form.get('note')?.trim() || null;
  if ((action !== 'approve' && action !== 'reject') || (note?.length ?? 0) > noteLimit) {
    return send(response, 400, html, renderError('Review unavailable', 'Choose a decision and keep the note within 1,200 characters.'));
  }
  const candidate = loadCandidates(locations.privateDir).find((item) => item.id === id);
  const painting = candidate && loadPaintings(locations.catalog).find((item) => item.id === candidate.painting_id);
  if (!candidate || !painting) return send(response, 404, html, renderError('Candidate unavailable', 'This candidate could not be found in the current catalogue.'));
  const reviewLink = reviewUrl(painting.id, 'all', id);
  if (!painting.variations_allowed) {
    return send(response, 409, html, renderError('Originals only', 'This painting is restricted to original playback.', 'review', reviewLink));
  }
  const revision = painting.revisions.find((item) => item.id === candidate.source_revision);
  if (action === 'approve' && (!matchesRevision(candidate, revision) || !sourceMedia(locations, revision, 'reference') || !masterMedia(locations.privateDir, candidate))) {
    return send(response, 409, html, renderError('Comparison unavailable', 'Restore the matching reference and generated image before using it on the frame.', 'review', reviewLink));
  }
  const decision = action === 'approve' ? 'approved' : 'rejected';
  if (form.get('version') !== reviewVersion(candidate) || !writeDecision(locations.privateDir, candidate, decision, note)) {
    return send(response, 409, html, renderError('Decision changed', 'Open the current candidate before recording another decision.', 'review', reviewLink));
  }
  response.writeHead(303, { Location: `${reviewUrl(painting.id, decision, candidate.id, undefined, decision)}#review-decision` });
  response.end();
}

function reviewFilter(params: URLSearchParams): Filter {
  const decision = params.get('decision');
  return decisions.find((item) => item === decision) ?? 'all';
}

async function saveStoryFeedback(request: IncomingMessage, response: ServerResponse, params: URLSearchParams) {
  const form = await readReviewForm(request, response);
  if (!form) return;
  const paintingId = params.get('painting');
  const chapter = params.get('chapter');
  const painting = loadPaintings(locations.catalog).find((item) => item.id === paintingId);
  const candidates = loadCandidates(locations.privateDir);
  if (!painting || !chapter || !candidates.some((item) => item.painting_id === paintingId && item.chapter === chapter)) {
    return send(response, 404, html, renderError('Story unavailable', 'Choose a story from the current catalogue.'));
  }
  const filter = reviewFilter(params);
  const candidate = candidates.find((item) => item.id === params.get('candidate') && item.painting_id === paintingId
    && (filter === 'all' || filter === item.decision))?.id;
  const context = { painting: painting.id, filter, candidate, source: params.get('source') === 'photo' ? 'photo' as const : undefined };
  const storyLink = chapterUrl(context, chapter);
  if (!painting.variations_allowed) {
    return send(response, 409, html, renderError('Originals only', 'This painting is restricted to original playback.', 'review', storyLink));
  }
  const note = form.get('story-note')?.trim();
  if (form.get('intent') !== 'save-story-note' || !note || note.length > chapterNoteLimit) {
    return send(response, 400, html, renderError('Feedback unavailable', `Enter story feedback between 1 and ${chapterNoteLimit.toLocaleString('en-US')} characters.`, 'review', storyLink));
  }
  const version = form.get('version');
  if (!version || !writeChapterFeedback(locations.privateDir, painting.id, chapter, version, note)) {
    return send(response, 409, html, renderError('Story feedback changed', 'Open the current story feedback before editing.', 'review', storyLink));
  }
  response.writeHead(303, { Location: `${chapterUrl(context, chapter, 'saved')}#chapter-feedback` });
  response.end();
}

async function prepareSchedule(request: IncomingMessage, response: ServerResponse) {
  const form = await readReviewForm(request, response);
  if (!form) return;
  const date = form.get('date') ?? '';
  const calendar = loadSchedule(locations.privateDir);
  const back = validDate(date) ? '/schedule?date=' + date : '/schedule';
  if (!validDate(date) || form.get('version') !== scheduleVersion(calendar)) {
    return send(response, 409, html, renderError('Schedule changed', 'Refresh the schedule before preparing the library.', 'schedule', back));
  }
  try {
    const revision = basename(prepareStudioLibrary(locations, calendar));
    response.writeHead(303, { Location: back + '&prepared=' + revision });
    response.end();
  } catch (error) {
    console.error('Local library preparation failed:', error);
    return send(response, 409, html, renderError('Library unavailable',
      'Check that every scheduled picture is still eligible and its private file is available.', 'schedule', back));
  }
}

async function serve(request: IncomingMessage, response: ServerResponse) {
  requestProtection(response);
  if (!sameLocalOrigin(request)) return send(response, 403, plain, 'Local access only');
  const url = new URL(request.url ?? '/', origin);
  if (url.origin !== origin) return send(response, 403, plain, 'Local access only');
  if (url.pathname === '/schedule') return scheduleRoute(request, response, url, locations, origin);
  if (url.pathname === '/schedule/publish') {
    if (request.method === 'POST') return prepareSchedule(request, response);
    response.setHeader('Allow', 'POST');
    return send(response, 405, plain, 'Method not allowed');
  }
  if (url.pathname === '/schedule-editor.js' && request.method === 'GET') return send(response, 200, 'text/javascript; charset=utf-8', scheduleEditor);
  const candidateRoute = url.pathname.match(/^\/review\/([a-f0-9]{64})$/);
  const storyRoute = url.pathname === '/review/story';
  if (request.method === 'POST' && candidateRoute) return saveReview(request, response, candidateRoute[1]);
  if (request.method === 'POST' && storyRoute) return saveStoryFeedback(request, response, url.searchParams);
  if (request.method !== 'GET') {
    response.setHeader('Allow', candidateRoute || storyRoute ? 'POST' : 'GET');
    return send(response, 405, plain, 'Method not allowed');
  }
  if (url.pathname === '/schedule-time.ts') return send(response, 200, 'text/javascript; charset=utf-8', scheduleTime);
  if (url.pathname === '/navigation.js') return send(response, 200, 'text/javascript; charset=utf-8', navigation);
  if (url.pathname === '/studio.css') return send(response, 200, 'text/css; charset=utf-8', css);
  if (url.pathname === '/personas') return send(response, 200, html, renderPersonas(locations));
  const personaRoute = url.pathname.match(/^\/media\/persona\/([^/]+)$/);
  if (personaRoute) {
    let personaId: string;
    try { personaId = decodeURIComponent(personaRoute[1]); }
    catch { return send(response, 404, plain, 'Image unavailable'); }
    return media(response, personaMedia(locations, personaId));
  }
  if (url.pathname === '/timeline') {
    try {
      const events = loadTimeline(locations.timeline);
      const imageFor = timelineImages(locations, events, loadPaintings(locations.catalog), loadCandidates(locations.privateDir));
      return send(response, 200, html, renderTimeline(events, url.searchParams.get('day'), imageFor));
    } catch (error) {
      console.error('Playback timeline failed:', error);
      return send(response, 500, html, renderError('Timeline unavailable', 'Check the saved seven-day simulation CSV and reload.', 'timeline'));
    }
  }
  const sourceRoute = url.pathname.match(/^\/media\/source\/([^/]+)\/([^/]+)\/(reference|photo)$/);
  if (sourceRoute) {
    const [, encodedPainting, encodedRevision, kind] = sourceRoute;
    let paintingId: string;
    let revisionId: string;
    try {
      paintingId = decodeURIComponent(encodedPainting);
      revisionId = decodeURIComponent(encodedRevision);
    } catch {
      return send(response, 404, plain, 'Image unavailable');
    }
    const painting = loadPaintings(locations.catalog).find((item) => item.id === paintingId);
    const revision = painting?.revisions.find((item) => item.id === revisionId);
    return media(response, sourceMedia(locations, revision, kind === 'photo' ? 'photo' : 'reference'), url.searchParams.get('size') === 'thumb');
  }
  const masterRoute = url.pathname.match(/^\/media\/master\/([a-f0-9]{64})$/);
  if (masterRoute) {
    const candidate = loadCandidates(locations.privateDir).find((item) => item.id === masterRoute[1]);
    return media(response, candidate ? masterMedia(locations.privateDir, candidate) : undefined, url.searchParams.get('size') === 'thumb');
  }
  if (url.pathname !== '/') return send(response, 404, html, renderError('Page unavailable', 'Choose artwork review or the playback timeline.'));

  const paintings = loadPaintings(locations.catalog);
  const candidates = loadCandidates(locations.privateDir).filter((item) => paintings.some((painting) => painting.id === item.painting_id));
  const filter = reviewFilter(url.searchParams);
  const candidateId = url.searchParams.get('candidate');
  const requested = candidates.find((item) => item.id === candidateId);
  const paintingId = url.searchParams.get('painting') ?? requested?.painting_id;
  const eligible = candidates.filter((item) => filter === 'all' || item.decision === filter);
  const firstCandidate = eligible.find((item) => item.decision === 'pending') ?? eligible[0];
  const painting = paintingId ? paintings.find((item) => item.id === paintingId)
    : paintings.find((item) => item.id === firstCandidate?.painting_id) ?? paintings[0];
  if (!painting) {
    const title = paintingId ? 'Painting unavailable' : 'No paintings in the catalogue';
    const description = paintingId ? 'Choose another painting from the pilot collection.' : 'Run the pilot intake to add source paintings.';
    return send(response, paintingId ? 404 : 200, html, renderError(title, description));
  }
  const chapterId = url.searchParams.get('chapter');
  if (chapterId !== null && !candidates.some((item) => item.painting_id === painting.id && item.chapter === chapterId)) {
    return send(response, 404, html, renderError('Story unavailable', 'Choose a story from the current catalogue.', 'review', reviewUrl(painting.id, filter)));
  }
  const chapter = chapterId ? { id: chapterId, editing: url.searchParams.get('edit-story') === '1', saved: url.searchParams.get('story-saved') === '1' } : undefined;
  const queue = eligible.filter((item) => item.painting_id === painting.id);
  const next = queue.find((item) => item.decision === 'pending') ?? queue[0];
  const chapterMoments = next?.chapter ? queue.filter((item) => item.chapter === next.chapter && item.decision === next.decision) : [];
  chapterMoments.sort((left, right) => Number(left.position) - Number(right.position));
  const candidate = candidateId ? queue.find((item) => item.id === candidateId) : chapterMoments[0] ?? next;
  if (!chapter && candidateId && !candidate) {
    return send(response, 404, html, renderError('Candidate unavailable', 'Choose All to see every candidate for this painting.', 'review', reviewUrl(painting.id, 'all')));
  }
  const source = url.searchParams.get('source') === 'photo' ? 'photo' : 'reference';
  const saved = Boolean(candidate && url.searchParams.get('saved') === candidate.decision && candidate.decision !== 'pending');
  return send(response, 200, html, renderReview(locations, paintings, candidates, painting, filter, candidate, source, saved, chapter));
}

const server = createServer((request, response) => {
  serve(request, response).catch((error) => {
    console.error('Curator request failed:', error);
    if (!response.headersSent && !response.destroyed) {
      send(response, 500, html, renderError('Catalogue unavailable', 'Check the local intake manifest and preparation database, then reload.'));
    } else {
      response.destroy();
    }
  });
});
server.listen(port, host, () => {
  const address = server.address();
  if (address && typeof address === 'object') {
    origin = `http://${host}:${address.port}`;
    console.log(`Living Paintings curator at ${origin}`);
  }
});
