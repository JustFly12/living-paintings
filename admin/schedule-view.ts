import { esc } from './review-markup.ts';
import { dayKind, scheduleVersion, type ScheduleConfig, type Slot } from './schedule-store.ts';
import { page } from './views.ts';

export type EditScope = 'weekday' | 'holiday' | 'day';
export type SchedulePicture = { id: string; title: string; url: string };
export type ScheduleNotice = { text: string; error?: boolean };

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const defaultTitle = { weekday: 'Weekday default', holiday: 'Weekend and holiday default' };
const autoLabel = 'Automatic selection';
const unavailableLabel = 'Picture unavailable';
const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

export function scheduleUrl(date: string, scope?: EditScope) {
  const query = new URLSearchParams({ date });
  if (scope) query.set('edit', scope);
  return `/schedule?${query}`;
}

function hidden(name: string, value: string) {
  return `<input type="hidden" name="${name}" value="${esc(value)}">`;
}

function preview(picture?: SchedulePicture) {
  return `<div class="schedule-preview" data-schedule-preview>
    <img alt="" width="136" height="100"${picture ? ` src="${esc(picture.url)}"` : ' hidden'}>
    <span aria-hidden="true"${picture ? ' hidden' : ''}><span class="placeholder-mark"></span></span>
  </div>`;
}

function readSlots(slots: Slot[], art: Map<string, SchedulePicture>) {
  return `<ol class="schedule-slots">${slots.map(slot => {
    const picture = art.get(slot.image);
    const title = picture?.title ?? (slot.image === 'auto' ? autoLabel : unavailableLabel);
    return `<li class="schedule-slot">
      <time datetime="${esc(slot.time)}">${esc(slot.time)}</time>
      ${preview(picture)}
      <strong>${esc(title)}</strong>
    </li>`;
  }).join('')}</ol>
  ${slots.length ? '' : '<p class="schedule-empty">No picture changes scheduled.</p>'}`;
}

function timeSelect(name: 'hour' | 'minute', label: string, current: string, options: string[]) {
  return `<label><span>${label}</span><select name="${name}" required>${current ? '' : '<option value="" hidden selected></option>'}${options.map(value =>
    `<option value="${value}"${value === current ? ' selected' : ''}>${value}</option>`).join('')}</select></label>`;
}

function editSlot(slot: Slot, art: Map<string, SchedulePicture>, index: number) {
  const picture = art.get(slot.image);
  const [hour, minute = ''] = slot.time.split(':');
  return `<li class="schedule-slot" data-schedule-slot>
    <div class="schedule-time" role="group" aria-label="Time">
      ${timeSelect('hour', 'Hour', hour, hours)}
      ${timeSelect('minute', 'Minute', minute, minutes)}
    </div>
    ${preview(picture)}
    <label><span>Picture</span><select name="image">
      <option value="auto"${slot.image === 'auto' ? ' selected' : ''}>${autoLabel}</option>
      ${slot.image !== 'auto' && !picture ? `<option value="${esc(slot.image)}" selected>${unavailableLabel}</option>` : ''}
      ${[...art.values()].map(item => `<option value="${esc(item.id)}" data-preview="${esc(item.url)}"${item.id === slot.image ? ' selected' : ''}>${esc(item.title)}</option>`).join('')}
    </select></label>
    <button class="button secondary" type="submit" name="draft" value="remove:${index}" formnovalidate data-schedule-remove>Remove</button>
  </li>`;
}

function editSlots(slots: Slot[], art: Map<string, SchedulePicture>, version: string, date: string, scope: EditScope, limit: number) {
  const saveLabel = scope === 'day' ? 'Save this day' : `Save ${defaultTitle[scope].toLowerCase()}`;
  return `<form method="post" action="/schedule" data-schedule-edit data-limit="${limit}">
    ${hidden('scope', scope)}${hidden('date', date)}${hidden('version', version)}
    <button type="submit" hidden>${saveLabel}</button>
    <ol class="schedule-slots" data-schedule-slots>${slots.map((slot, index) => editSlot(slot, art, index)).join('')}</ol>
    <p class="schedule-empty" data-schedule-empty${slots.length ? ' hidden' : ''}>No picture changes scheduled.</p>
    <div class="schedule-actions">
      <button class="button primary" type="submit">${saveLabel}</button>
      <button class="button secondary" type="submit" name="draft" value="add" formnovalidate data-schedule-add${slots.length >= limit ? ' disabled' : ''}>Add slot</button>
      <a class="schedule-link" href="${esc(scheduleUrl(date))}">Cancel</a>
    </div>
    <template data-schedule-template>${editSlot({ time: '00:00', image: 'auto' }, art, 0)}</template>
  </form>`;
}

export function renderSchedule(config: ScheduleConfig, pictures: SchedulePicture[], date: string, limit: number,
  scope?: EditScope, notice?: ScheduleNotice, draft?: Slot[]) {
  const kind = dayKind(date);
  const override = config.overrides[date];
  const inherited = config[kind];
  const slots = draft ?? (scope && scope !== 'day' ? config[scope] : override ?? inherited);
  const dateText = dateFormat.format(new Date(`${date}T00:00:00Z`));
  const version = scheduleVersion(config);
  const art = new Map(pictures.map(picture => [picture.id, picture]));
  const source = defaultTitle[kind].toLowerCase();
  const dayText = override ? `This date has its own schedule. The usual setting is the ${source}.` : `Using the ${source}.`;
  const title = scope === 'day' ? 'Change only this day' : scope ? defaultTitle[scope] : dateText;
  const description = scope === 'day' ? `Changes apply to ${dateText} only.`
    : scope === 'weekday' ? 'Applies Monday through Friday. Czech public holidays use the weekend and holiday default.'
      : scope === 'holiday' ? 'Applies to weekends and Czech public holidays.' : dayText;

  return page('Picture schedule', 'schedule', `
    <div class="hero"><div><h1>Picture schedule</h1>
      <p>Plan when the frame changes pictures. All times are in Europe/Prague.</p>
    </div></div>
    ${notice ? `<p class="schedule-notice" role="${notice.error ? 'alert' : 'status'}">${esc(notice.text)}</p>` : ''}
    <div class="schedule-layout">
      <aside class="schedule-tools" aria-label="Schedule settings">
        <form class="schedule-picker" method="get" action="/schedule">
          <label for="schedule-date">Date to view</label>
          <div><input type="date" id="schedule-date" name="date" value="${esc(date)}" min="0001-01-01" max="9999-12-31" required>
          <button class="button secondary" type="submit">Show date</button></div>
        </form>
        <nav class="schedule-defaults" aria-label="Edit defaults">
          <h2>Recurring defaults</h2>
          ${(['weekday', 'holiday'] as const).map(key => `
            <a href="${esc(scheduleUrl(date, key))}"${scope === key ? ' aria-current="page"' : ''}>${defaultTitle[key]}</a>
          `).join('')}
        </nav>
      </aside>
      <section class="schedule-panel" aria-labelledby="schedule-title">
        <header class="schedule-heading">
          <h2 id="schedule-title">${esc(title)}</h2>
          <p>${esc(description)}</p>
          ${scope ? '' : `<div class="schedule-actions">
            <a class="button secondary" href="${esc(scheduleUrl(date, kind))}">Edit default</a>
            <a class="button primary" href="${esc(scheduleUrl(date, 'day'))}">${override ? 'Edit only this day' : 'Change only this day'}</a>
            ${override ? `<form method="post" action="/schedule">
              ${hidden('scope', 'reset')}${hidden('date', date)}${hidden('version', version)}
              <button class="button secondary" type="submit">Restore default</button>
            </form>` : ''}
          </div>`}
        </header>
        ${scope ? editSlots(slots, art, version, date, scope, limit) : readSlots(slots, art)}
      </section>
        ${scope ? '' : `<form class="schedule-prepare" method="post" action="/schedule/publish">
          <h2>Frame library</h2>
          <p>Build a private local copy with the current schedule and approved pictures. Delivery to the frame is a separate step.</p>
          ${hidden('date', date)}${hidden('version', version)}
          <button class="button secondary" type="submit">Prepare frame library</button>
        </form>`}
    </div>`);
}

export function renderScheduleError(title: string, message: string, date?: string) {
  return page(title, 'schedule', `
    <div class="hero"><div><h1>${esc(title)}</h1><p role="alert">${esc(message)}</p></div></div>
    <a class="button secondary" href="${esc(date ? scheduleUrl(date) : '/schedule')}">Open current schedule</a>`);
}
