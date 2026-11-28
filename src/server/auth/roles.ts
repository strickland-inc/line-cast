// 役割の検査。
import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from '../http';
import type { AuthenticatedStaff, Role } from './types';

/**
 * ルートに付ける役割の検査。`defineHandler(requireRole('owner', 'admin'), handler)` の形で使う。
 * 失敗は 403 `{ success: false, error: 'この操作には<先頭の役割>権限が必要です' }`。
 */
export function requireRole(...allowed: [Role, ...Role[]]): MiddlewareHandler {
  return async (c, next) => {
    const staff = optionalStaff(c);
    if (!staff || !allowed.includes(staff.role)) {
      return c.json({ success: false as const, error: `この操作には${allowed[0]}権限が必要です` }, 403);
    }
    await next();
  };
}

/** 認証の門が入れたスタッフ。無いことがある経路（任意認証、公開）で使う */
export function optionalStaff(c: Context): AuthenticatedStaff | null {
  return (c.get('staff') as AuthenticatedStaff | undefined) ?? null;
}

/** スタッフが要る処理で使う。無ければ 401 を投げる（middleware/02.api-errors.ts が応答に変える） */
export function currentStaff(c: Context): AuthenticatedStaff {
  const staff = optionalStaff(c);
  if (!staff) throw new ApiError(401, 'Unauthorized');
  return staff;
}
