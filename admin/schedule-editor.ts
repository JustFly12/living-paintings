// This TypeScript module is type-stripped by the local Node server.
document.addEventListener('change', event => {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement) || select.name !== 'image') return;
  const preview = select.closest('[data-schedule-slot]')?.querySelector('[data-schedule-preview]');
  const image = preview?.querySelector('img');
  const placeholder = preview?.querySelector('span');
  if (!image || !placeholder) return;
  const source = select.selectedOptions[0]?.dataset.preview;
  if (source) image.src = source;
  else image.removeAttribute('src');
  image.hidden = !source;
  placeholder.hidden = Boolean(source);
});

document.addEventListener('click', event => {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[name=draft]');
  const form = button?.form;
  if (!button || !form?.hasAttribute('data-schedule-edit')) return;
  const rows = form.querySelector('[data-schedule-slots]');
  const template = form.querySelector<HTMLTemplateElement>('template[data-schedule-template]');
  const add = form.querySelector<HTMLButtonElement>('[data-schedule-add]');
  const empty = form.querySelector<HTMLElement>('[data-schedule-empty]');
  if (!rows || !template || !add || !empty) return;

  let focus: HTMLElement | undefined;
  if (button === add) {
    const row = template.content.firstElementChild?.cloneNode(true) as HTMLLIElement | undefined;
    if (!row || rows.children.length >= Number(form.dataset.limit)) return;
    rows.append(row);
    focus = row.querySelector('input') ?? undefined;
  } else {
    const row = button.closest('[data-schedule-slot]');
    if (!row) return;
    const next = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    focus = next?.querySelector('input') ?? add;
  }
  event.preventDefault();
  rows.querySelectorAll<HTMLButtonElement>('[data-schedule-remove]').forEach((remove, index) => {
    remove.value = `remove:${index}`;
  });
  add.disabled = rows.children.length >= Number(form.dataset.limit);
  empty.hidden = rows.children.length !== 0;
  focus?.focus();
});
