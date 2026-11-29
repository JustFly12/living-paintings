import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Locations } from '../admin/catalogue.ts';
import { scheduleArt } from '../admin/schedule-art.ts';
import type { ScheduleConfig } from '../admin/schedule-store.ts';
import { publishLibrary } from './publish.mts';

export function prepareStudioLibrary(locations: Locations, calendar: ScheduleConfig): string {
  const gallery = scheduleArt(locations);
  if (!gallery.length) throw new Error('The library needs at least one available picture.');
  const assets = gallery.map(item => item.asset);
  const bindings = Object.fromEntries(gallery.map(item => [item.id, item.binding]));
  const schedule = {timezone: 'Europe/Prague', slots: [], calendar};
  const version = createHash('sha256').update(JSON.stringify({schedule, assets})).digest('hex');
  return publishLibrary({version, schedule, assets}, bindings, join(locations.privateDir, 'revisions'), locations);
}
