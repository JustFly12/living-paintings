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
let shownPath = location.pathname;

function draftKey(field: HTMLTextAreaElement): string | undefined {
  const form = field.form;
  if (!form) return;
  const key = new URL(form.action);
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
  submitted?: HTMLFormElement, trigger?: HTMLAnchorElement) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const currentEntry = entry;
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
      const reason = next.querySelector('main p')?.textContent ?? 'The feedback could not be saved.';
      announce(reason + ' Your draft is still here. Refresh to see the current review.');
      return;
    }
    rememberDrafts();
    if (submitted) {
      for (const field of submitted.querySelectorAll('textarea')) {
        const key = draftKey(field);
        if (key) drafts.delete(key);
      }
    }
    const before = position();
    const dest = new URL(response.url);
    const target = mode === 'pop' ? positions.get(targetEntry!) ?? { x: 0, y: 0 }
      : dest.pathname === shownPath ? before : { x: 0, y: 0 };
    if (mode === 'link') {
      positions.set(currentEntry, before);
      entry = crypto.randomUUID();
      history.pushState({studioEntry: entry}, '', dest);
    } else if (mode === 'save') {
      history.replaceState({studioEntry: entry}, '', dest);
    } else {
      entry = targetEntry!;
    }
    shownPath = dest.pathname;
    main.replaceWith(body);
    document.title = next.title;
    const nav = document.querySelector('.masthead nav');
    const nextNav = next.querySelector('.masthead nav');
    if (nav && nextNav) nav.replaceChildren(...nextNav.childNodes);
    restoreDrafts();
    const matchingLink = focusedHref && Array.from(document.links).find(link => link.href === focusedHref);
    const focus = matchingLink || (mode === 'save' && body.querySelector<HTMLElement>('[role=status]')) || body;
    if (!focus.hasAttribute('tabindex') && !(focus instanceof HTMLAnchorElement)) focus.tabIndex = -1;
    focus.focus({preventScroll: true});
    window.scrollTo({left: target.x, top: target.y, behavior: 'instant'});
    announce(mode === 'save' ? 'Saved.' : '', true);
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
  if (url.origin !== location.origin || !['/', '/timeline'].includes(url.pathname)) return;
  if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
  event.preventDefault();
  if (!saving) void visit(url, 'link', undefined, undefined, link);
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.method.toLowerCase() !== 'post') return;
  const url = new URL(form.action);
  if (url.origin !== location.origin || !url.pathname.startsWith('/review/')) return;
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
window.addEventListener('popstate', () => void visit(new URL(location.href), 'pop'));
