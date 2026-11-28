// 同一人物の見分け方。
// LINE のプロフィール画像の URL の中ほど 80 字は、チャネルが違っても同じ人なら同じ値になる。
// 優先は URL のトークン、無ければ friends.user_id、それも無ければ友だちの行そのもの。

/** `alias` の表（friends）から URL のトークンを取る SQL。画像が LINE の CDN でなければ NULL */
export function urlTokenSql(alias: string): string {
  return `CASE
      WHEN ${alias}.picture_url LIKE 'https://sprofile.line-scdn.net/%' THEN SUBSTR(${alias}.picture_url, 42, 80)
      WHEN ${alias}.picture_url LIKE 'https://profile.line-scdn.net/%' THEN SUBSTR(${alias}.picture_url, 41, 80)
      ELSE NULL
    END`;
}

/** 同一人物のキー（`<token>`、`uid:<user_id>`、`solo:<friend_id>`）の SQL */
export function identityKeySql(alias: string): string {
  return `COALESCE(${urlTokenSql(alias)}, 'uid:' || ${alias}.user_id, 'solo:' || ${alias}.id)`;
}

/** キーの種類の SQL（`url_token`・`uid`・`solo`） */
export function identityKindSql(alias: string): string {
  return `CASE
      WHEN (${urlTokenSql(alias)}) IS NOT NULL THEN 'url_token'
      WHEN ${alias}.user_id IS NOT NULL THEN 'uid'
      ELSE 'solo'
    END`;
}
