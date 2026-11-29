import type { Candidate, Filter, SourceKind } from './catalogue.ts';

const escapeMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value: string | number) => String(value).replace(/[&<>"']/g, (char) => escapeMap[char]);
export const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/[-_]/g, ' ');

export type ReviewContext = { painting: string; filter: Filter; candidate?: string; source?: SourceKind };

export function reviewParams({ painting, filter, candidate, source }: ReviewContext) {
  const params = new URLSearchParams({ painting, decision: filter });
  if (candidate) params.set('candidate', candidate);
  if (source === 'photo') params.set('source', source);
  return params;
}

export function reviewUrl(painting: string, filter: Filter, candidate?: string, source?: SourceKind, saved?: string) {
  const params = reviewParams({ painting, filter, candidate, source });
  if (saved) params.set('saved', saved);
  return `/?${params}`;
}

export function status(candidate: Candidate) {
  return `<span class="status ${candidate.decision}">${titleCase(candidate.decision)}</span>`;
}
