// 公開キャッシュは、応答が明示したときだけ。
/** Cache-Control の無い応答に付ける値 */
export function defaultCacheControl(pathname: string): string {
  const isPrivateSurface =
    pathname.startsWith('/api/') ||
    pathname.startsWith('/admin/') ||
    pathname === '/webhook' ||
    pathname === '/docs' ||
    pathname === '/openapi.json';
  return isPrivateSurface ? 'private, no-store' : 'no-store';
}
