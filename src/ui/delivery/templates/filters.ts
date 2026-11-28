// テンプレート一覧の絞り込み。URL の `?filter=` に入れる値と、その絞り方。

export const TEMPLATE_FILTERS = ['all', 'text', 'flex', 'image', 'unused'] as const;
export type TemplateFilter = (typeof TEMPLATE_FILTERS)[number];

export const TEMPLATE_FILTER_LABEL: Record<TemplateFilter, string> = {
  all: '全て',
  text: 'テキスト',
  flex: 'Flex',
  image: '画像',
  unused: '未使用',
};

export function parseTemplateFilter(value: string | undefined | null): TemplateFilter {
  return (TEMPLATE_FILTERS as readonly string[]).includes(value ?? '') ? (value as TemplateFilter) : 'all';
}

/** 「Flex」にはカルーセル（Flex の一種）も含める */
export function matchesTemplateFilter(filter: TemplateFilter, row: { messageType: string; usageCount: number }): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'text':
      return row.messageType === 'text';
    case 'image':
      return row.messageType === 'image';
    case 'flex':
      return row.messageType === 'flex' || row.messageType === 'carousel';
    case 'unused':
      return row.usageCount === 0;
  }
}

export function templatesHref(filter: TemplateFilter, id?: string): string {
  const params = new URLSearchParams();
  if (filter !== 'all') params.set('filter', filter);
  if (id) params.set('id', id);
  const query = params.toString();
  return query ? `/admin/templates?${query}` : '/admin/templates';
}
