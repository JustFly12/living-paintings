import { readFileSync } from 'node:fs';

type Mode = 'Pinned reveal' | 'Pinned' | 'Story' | 'Bedtime' | 'Automatic' | 'Quiet' | 'Away' | 'Navigation' | 'No slot' | 'Replay';
export type Event = {
  time: string;
  version: string;
  outcome: string;
  imageId: string;
  display: string;
  synthetic: boolean;
  reason: string;
  story: string;
  mode: Mode;
};

function csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') {
      field += char;
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && (char === ',' || char === '\n')) {
      row.push(field);
      field = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else if (quoted || char !== '\r') {
      field += char;
    }
  }
  if (quoted) throw new Error('Invalid quoted timeline field');
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((item) => item.some(Boolean));
}

function modeFor(outcome: string, reason: string): Mode {
  if (outcome === 'duplicate') return 'Replay';
  if (['back', 'current'].includes(outcome) || reason.startsWith('Already at the oldest')) return 'Navigation';
  if (/^Quiet period/i.test(reason)) return 'Quiet';
  if (/^Away period/i.test(reason)) return 'Away';
  if (/reveal/i.test(reason)) return 'Pinned reveal';
  if (/sleeping version/i.test(reason)) return 'Bedtime';
  if (/story day|active chapter|moment \d|similarly forecast/i.test(reason)) return 'Story';
  if (/^Fixed slot/i.test(reason)) return 'Pinned';
  if (/^No scheduled slot/i.test(reason)) return 'No slot';
  return 'Automatic';
}

export function loadTimeline(path: string): Event[] {
  const [header, ...records] = csv(readFileSync(path, 'utf8'));
  if (header?.join(',') !== 'local_time,schedule_version,action,image_id,display,reason,story_position,history_count') {
    throw new Error('Unsupported playback timeline');
  }
  return records.map((row) => {
    const [time, version, outcome, imageId, display, reason, story] = row;
    if (row.length !== header.length || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(time)) throw new Error('Invalid timeline row');
    const synthetic = display.startsWith('SYNTHETIC | ') || version.startsWith('synthetic-');
    return { time, version, outcome, imageId, display: display.replace(/^SYNTHETIC \| /, ''), synthetic, reason, story, mode: modeFor(outcome, reason) };
  });
}
