export function defaultCacheControl(pathname: string): string {
  const isPrivateSurface =
    pathname.startsWith('/api/') ||
    pathname.startsWith('/admin/') ||
    pathname === '/webhook' ||
    pathname === '/docs' ||
    pathname === '/openapi.json';
  return isPrivateSurface ? 'private, no-store' : 'no-store';
}
