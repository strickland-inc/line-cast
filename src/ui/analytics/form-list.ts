// /admin/form-submissions のフォームの並びと表示名。

export interface SortableForm {
  id: string;
  name: string;
  createdAt: string;
  lastSubmittedAt: string | null;
}

/** 誤って入った「\n」の文字や、ばらつく空白を整えた表示名 */
export function displayFormName(name: string): string {
  return name.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 回答のあるフォームを最新の回答の順で前に、未回答は作成日の新しい順で後ろに */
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

/** 回答の値を1行の文字にする */
export function formatAnswer(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.map(String).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
