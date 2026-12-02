import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { readSelectedAccountId } from '../admin-shell';
import { requirePageStaff } from '../auth/page';
import type { AuthenticatedStaff, Role } from '../auth/types';

export const MANAGER_ROLES: readonly Role[] = ['owner', 'admin'];

export function isManager(staff: Pick<AuthenticatedStaff, 'role'>): boolean {
  return MANAGER_ROLES.includes(staff.role);
}

export interface PageContext {
  staff: AuthenticatedStaff;
  accountId: string | null;
  canManage: boolean;
}

export async function pageContext(c: Context, ...roles: Role[]): Promise<PageContext> {
  const staff = await requirePageStaff(c, ...roles);
  const accountId = await readSelectedAccountId(c);
  return { staff, accountId, canManage: isManager(staff) };
}

export function requireManager(c: Context): Promise<AuthenticatedStaff> {
  return requirePageStaff(c, ...MANAGER_ROLES);
}

export function pageGuard(...roles: Role[]): MiddlewareHandler {
  return async (c, next) => {
    await requirePageStaff(c, ...roles);
    await next();
  };
}

export async function loadSafely<T>(label: string, run: () => Promise<T>, fallback: T): Promise<{ data: T; loadFailed: boolean }> {
  try {
    return { data: await run(), loadFailed: false };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    console.error(`[admin:${label}] load failed`, error);
    return { data: fallback, loadFailed: true };
  }
}

export function actionError(status: ContentfulStatusCode, message: string): HTTPException {
  return new HTTPException(status, { message });
}

export async function translateErrors<T>(
  run: () => Promise<T>,
  messages: Record<string, string>,
  fallback = '操作を完了できませんでした。入力を確かめて、もう一度お試しください。',
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HTTPException && !error.res && error.status >= 400 && error.status < 500) {
      const original = error.message ?? '';
      const hit = Object.keys(messages).find((key) => original.startsWith(key));
      throw actionError(error.status as ContentfulStatusCode, hit ? messages[hit]! : fallback);
    }
    throw error;
  }
}
