export function urlTokenSql(alias: string): string {
  return `CASE
      WHEN ${alias}.picture_url LIKE 'https://sprofile.line-scdn.net/%' THEN SUBSTR(${alias}.picture_url, 42, 80)
      WHEN ${alias}.picture_url LIKE 'https://profile.line-scdn.net/%' THEN SUBSTR(${alias}.picture_url, 41, 80)
      ELSE NULL
    END`;
}

export function identityKeySql(alias: string): string {
  return `COALESCE(${urlTokenSql(alias)}, 'uid:' || ${alias}.user_id, 'solo:' || ${alias}.id)`;
}

export function identityKindSql(alias: string): string {
  return `CASE
      WHEN (${urlTokenSql(alias)}) IS NOT NULL THEN 'url_token'
      WHEN ${alias}.user_id IS NOT NULL THEN 'uid'
      ELSE 'solo'
    END`;
}
