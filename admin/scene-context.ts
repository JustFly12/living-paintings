import type { Candidate } from './catalogue.ts';

const periods: Record<string, string> = {
  dawn: 'morning', morning: 'morning', daylight: 'day', midday: 'day', afternoon: 'day',
  sunset: 'evening', dusk: 'evening', evening: 'evening', night: 'evening',
};
const legacySeasons = ['winter', 'spring', 'summer', 'autumn', 'fall'];
const legacyWeather = ['clear', 'rain', 'wind', 'fog', 'foggy', 'cloudy', 'snow', 'storm', 'after-storm'];

export function sceneContext(item: Candidate) {
  const context = item.scene_context;
  const select = (specified: string | undefined, possible: string[]) =>
    specified ? [specified] : item.context_tags.filter(tag => possible.includes(tag));
  const seasons = select(context?.season, legacySeasons);
  const dayparts = select(context?.daypart, Object.keys(periods));
  const weather = select(context?.weather, legacyWeather);
  const playbackPeriods = [...new Set(dayparts.flatMap(tag => Object.hasOwn(periods, tag) ? [periods[tag]] : []))];
  return { seasons, dayparts, weather, playbackPeriods };
}
