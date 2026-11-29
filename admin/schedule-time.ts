export const scheduleSlotLimit = 24 * 60;

export function validScheduleTime(time: string): boolean {
  return time.length === 5 && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time);
}

export function suggestScheduleTime(times: string[]): string | undefined {
  const used = new Set<number>();
  let latest = -1;
  for (const time of times) {
    if (!validScheduleTime(time)) continue;
    const minute = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    used.add(minute);
    latest = Math.max(latest, minute);
  }
  if (!used.size) return '08:00';
  if (used.size === scheduleSlotLimit) return undefined;

  let next = (latest + 60) % scheduleSlotLimit;
  while (used.has(next)) next = (next + 1) % scheduleSlotLimit;
  const hour = String(Math.floor(next / 60)).padStart(2, '0');
  const minute = String(next % 60).padStart(2, '0');
  return `${hour}:${minute}`;
}
