// キーワードの一致。
// webhook のテキストと postback、未返信の判定、テキストのオートメーションが同じ考え方で比べる。

export interface KeywordRule {
  keyword: string;
  matchType: string;
}

/**
 * `exact` と `contains` だけを見る。ほかの match_type は一致しない（誤って受信箱から隠すより安全側）。
 * - `normalizeText`（人が打ったテキスト）: 両方を NFKC にして前後の空白を落とす。空白だけのキーワードは一致させない
 * - postback の data は機械が決めた値なので、そのまま比べる
 */
export function keywordMatches(rule: KeywordRule, text: string, options: { normalizeText?: boolean } = {}): boolean {
  if (rule.matchType !== 'exact' && rule.matchType !== 'contains') return false;
  const incoming = options.normalizeText ? text.normalize('NFKC').trim() : text;
  const keyword = options.normalizeText ? rule.keyword.normalize('NFKC').trim() : rule.keyword;
  if (options.normalizeText && !keyword) return false;
  return rule.matchType === 'exact' ? incoming === keyword : incoming.includes(keyword);
}
