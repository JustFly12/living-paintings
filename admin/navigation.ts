// This TypeScript module is type-stripped by the local Node server.
type Position = { x: number; y: number };
const positions = new Map<string, Position>();
const drafts = new Map<string, string>();
const position = (): Position => ({ x: window.scrollX, y: window.scrollY });
let messageTimer: number | undefined;
const announce = (message: string, transient = false) => {
  window.clearTimeout(messageTimer);
  const region = document.querySelector<HTMLElement>('#studio-message');
  if (region) {
    region.textContent = message;
    if (transient) messageTimer = window.setTimeout(() => { region.textContent = ''; }, 3500);
  }
};

let entry = history.state?.studioEntry ?? crypto.randomUUID();
history.replaceState({ ...history.state, studioEntry: entry }, '');
history.scrollRestoration = 'manual';
let request: AbortController | undefined;
let saving = false;
let shownUrl = new URL(location.href);
const sameView = (url: URL) => url.pathname === shownUrl.pathname && url.search === shownUrl.search;

function focusWithoutScrolling(element: HTMLElement) {
  if (!element.hasAttribute('tabindex') && !(element instanceof HTMLAnchorElement)) element.tabIndex = -1;
  element.focus({preventScroll: true});
}

function showAnchor(hash: string, onlyIfHidden: boolean): boolean {
  const anchor = document.getElementById(hash.slice(1));
  if (!anchor) return false;
  const bounds = anchor.getBoundingClientRect();
  if (onlyIfHidden && bounds.top < window.innerHeight && bounds.bottom > 0) return false;
  focusWithoutScrolling(anchor);
  anchor.scrollIntoView({behavior: 'instant'});
  return true;
}

function pushEntry(url: URL, before: Position) {
  positions.set(entry, before);
  entry = crypto.randomUUID();
  history.pushState({studioEntry: entry}, '', url);
}

function formUrl(form: HTMLFormElement): URL {
  // A control named "action" takes precedence over form.action.
  return new URL(form.getAttribute('action') || location.href, location.href);
}

function draftKey(field: HTMLTextAreaElement): string | undefined {
  const form = field.form;
  if (!form) return;
  const key = formUrl(form);
  key.searchParams.delete('decision');
  const version = form.querySelector<HTMLInputElement>('[name=version]')?.value ?? '';
  return JSON.stringify([key.pathname, key.search, field.name, version]);
}

function rememberDrafts() {
  for (const field of document.querySelectorAll<HTMLTextAreaElement>('form textarea')) {
    const key = draftKey(field);
    if (!key) continue;
    if (field.value === field.defaultValue) drafts.delete(key);
    else drafts.set(key, field.value);
  }
}

function restoreDrafts() {
  for (const field of document.querySelectorAll<HTMLTextAreaElement>('form textarea')) {
    const key = draftKey(field);
    if (key && drafts.has(key)) field.value = drafts.get(key)!;
  }
}

async function visit(url: URL, mode: 'link' | 'save' | 'pop', options?: RequestInit,
  discardDrafts?: HTMLFormElement, trigger?: HTMLAnchorElement) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const targetEntry = mode === 'pop' ? history.state?.studioEntry ?? crypto.randomUUID() : undefined;
  const main = document.querySelector<HTMLElement>('main')!;
  const focusedHref = trigger?.href;
  main.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.headers.get('content-type')?.startsWith('text/html')) throw new Error('Unexpected response');
    const next = new DOMParser().parseFromString(await response.text(), 'text/html');
    const body = next.querySelector('main');
    if (!body || controller.signal.aborted) return;
    if (!response.ok && mode === 'save') {
      // Preserve the user's text; a stale decision needs fresh server state.
      const reason = (next.querySelector('[role=alert]') ?? next.querySelector('main p'))?.textContent ?? 'The change could not be saved.';
      announce(reason + ' Your changes are still here.');
      return;
    }
    rememberDrafts();
    if (discardDrafts) {
      for (const field of discardDrafts.querySelectorAll('textarea')) {
        const key = draftKey(field);
        if (key) drafts.delete(key);
      }
    }
    const before = position();
    const dest = new URL(response.url);
    if (mode !== 'save') dest.hash = url.hash;
    const target = mode === 'pop' ? positions.get(targetEntry!) ?? { x: 0, y: 0 }
      : dest.pathname === shownUrl.pathname ? before : { x: 0, y: 0 };
    if (mode === 'link') {
      pushEntry(dest, before);
    } else if (mode === 'save') {
      history.replaceState({studioEntry: entry}, '', dest);
    } else {
      entry = targetEntry!;
    }
    shownUrl = dest;
    main.replaceWith(body);
    document.title = next.title;
    const nav = document.querySelector('.masthead nav');
    const nextNav = next.querySelector('.masthead nav');
    if (nav && nextNav) nav.replaceChildren(...nextNav.childNodes);
    restoreDrafts();
    const matchingLink = focusedHref && Array.from(document.links).find(link => link.href === focusedHref);
    const focus = matchingLink || (mode === 'save' && body.querySelector<HTMLElement>('[role=status]')) || body;
    focusWithoutScrolling(focus);
    window.scrollTo({left: target.x, top: target.y, behavior: 'instant'});
    if (mode === 'link' && dest.hash) showAnchor(dest.hash, true);
    announce(mode === 'save' ? url.pathname === '/schedule/publish' ? 'Private library prepared.' : 'Saved.' : '', true);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (mode === 'pop') location.reload();
    else announce(mode === 'save' ? 'Could not confirm the save. Your draft is still here.'
      : 'Could not load this view. Your current view is still open.');
  } finally {
    if (request === controller) main.removeAttribute('aria-busy');
  }
}

window.addEventListener('scroll', () => positions.set(entry, position()), {passive: true});
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[href]');
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !['/', '/timeline', '/schedule', '/personas'].includes(url.pathname)) return;
  event.preventDefault();
  if (saving) return;
  if (url.hash && sameView(url)) {
    if (url.href !== location.href) pushEntry(url, position());
    showAnchor(url.hash, false);
    return;
  }
  const storyEditor = link.closest<HTMLFormElement>('form.chapter-form');
  const discardStoryDraft = storyEditor && !url.searchParams.has('edit-story')
    && url.searchParams.get('chapter') === shownUrl.searchParams.get('chapter');
  void visit(url, 'link', undefined, discardStoryDraft ? storyEditor : undefined, link);
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
  if (event.submitter?.getAttribute('name') === 'draft') return;
  const url = formUrl(form);
  if (url.origin !== location.origin) return;
  if (form.method.toLowerCase() === 'get' && url.pathname === '/schedule') {
    event.preventDefault();
    for (const [name, value] of new FormData(form)) url.searchParams.set(name, String(value));
    if (!saving) void visit(url, 'link');
    return;
  }
  if (form.method.toLowerCase() !== 'post' || (!url.pathname.startsWith('/review/') && !['/schedule', '/schedule/publish'].includes(url.pathname))) return;
  event.preventDefault();
  if (saving) return;
  saving = true;
  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form, event.submitter)) body.append(name, String(value));
  const buttons = [...form.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    await visit(url, 'save', {method: 'POST', body}, form);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
    saving = false;
  }
});
window.addEventListener('popstate', () => {
  const url = new URL(location.href);
  if (!sameView(url)) {
    void visit(url, 'pop');
    return;
  }
  request?.abort();
  entry = history.state?.studioEntry ?? crypto.randomUUID();
  const previous = positions.get(entry) ?? {x: 0, y: 0};
  window.scrollTo({left: previous.x, top: previous.y, behavior: 'instant'});
});
