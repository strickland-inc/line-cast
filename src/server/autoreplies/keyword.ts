export interface KeywordRule {
  keyword: string;
  matchType: string;
}

export function keywordMatches(rule: KeywordRule, text: string, options: { normalizeText?: boolean } = {}): boolean {
  if (rule.matchType !== 'exact' && rule.matchType !== 'contains') return false;
  const incoming = options.normalizeText ? text.normalize('NFKC').trim() : text;
  const keyword = options.normalizeText ? rule.keyword.normalize('NFKC').trim() : rule.keyword;
  if (options.normalizeText && !keyword) return false;
  return rule.matchType === 'exact' ? incoming === keyword : incoming.includes(keyword);
}
