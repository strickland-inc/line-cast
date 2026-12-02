export interface SortableForm {
  id: string;
  name: string;
  createdAt: string;
  lastSubmittedAt: string | null;
}

export function displayFormName(name: string): string {
  return name.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
}

export function sortFormsByLatestAnswer<T extends SortableForm>(forms: T[]): T[] {
  return [...forms].sort((a, b) => {
    if (a.lastSubmittedAt && b.lastSubmittedAt) {
      if (a.lastSubmittedAt !== b.lastSubmittedAt) return a.lastSubmittedAt < b.lastSubmittedAt ? 1 : -1;
    } else if (a.lastSubmittedAt) {
      return -1;
    } else if (b.lastSubmittedAt) {
      return 1;
    }
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });
}

export type FormFilter = 'all' | 'answered' | 'unanswered';

export function parseFormFilter(raw: string | undefined): FormFilter {
  return raw === 'answered' || raw === 'unanswered' ? raw : 'all';
}

export function formatAnswer(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.map(String).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
