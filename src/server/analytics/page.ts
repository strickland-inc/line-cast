// 分析と自動化の管理画面（pages/admin/{inflow-links,affiliates,conversions,scoring,form-submissions,
// duplicates,automations,auto-replies,webhooks,notifications}）の loader と action が使う共通の処理。
// - 役割: owner・admin だけの操作は MANAGER_ROLES
// - 選択中のアカウント: src/server/admin-shell の readSelectedAccountId（サイドバーの切り替え）
// - 失敗: src/server/ の ApiError（英語の文）を、画面に出す日本語の HTTPException に直す
import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { readSelectedAccountId } from '../admin-shell';
import { requirePageStaff } from '../auth/page';
import type { AuthenticatedStaff, Role } from '../auth/types';

/** 作成・変更・削除に owner か admin が要る操作（オートメーション、自動返信、Webhook、CV 承認、マイルのルール） */
export const MANAGER_ROLES: readonly Role[] = ['owner', 'admin'];

export function isManager(staff: Pick<AuthenticatedStaff, 'role'>): boolean {
  return MANAGER_ROLES.includes(staff.role);
}

export interface PageContext {
  staff: AuthenticatedStaff;
  /** サイドバーで選んでいるアカウント。アカウントが0件のときだけ null */
  accountId: string | null;
  /** owner・admin のとき true。権限の要る操作のボタンはこれで出し分ける（サーバーでも requireManager で拒む） */
  canManage: boolean;
}

/** loader の先頭で呼ぶ。未ログインは /admin/login へ転送される */
export async function pageContext(c: Context, ...roles: Role[]): Promise<PageContext> {
  const staff = await requirePageStaff(c, ...roles);
  const accountId = await readSelectedAccountId(c);
  return { staff, accountId, canManage: isManager(staff) };
}

/** owner・admin だけの action の先頭で呼ぶ。staff は 403 */
export function requireManager(c: Context): Promise<AuthenticatedStaff> {
  return requirePageStaff(c, ...MANAGER_ROLES);
}

/**
 * action の入力の検査（withValidator）より先に requirePageStaff を通すための middleware。
 *   create: defineHandler(pageGuard('owner', 'admin'), defineHandler.withValidator({ body })(async (c, { body }) => …))
 * 役割を渡さなければログインだけを見る。
 */
export function pageGuard(...roles: Role[]): MiddlewareHandler {
  return async (c, next) => {
    await requirePageStaff(c, ...roles);
    await next();
  };
}

/**
 * loader の読み取りを包む。失敗しても画面の枠と見出しは出し、本文に「読み込めませんでした」と再読み込みを出すため、
 * 例外を投げずに `fallback` と `loadFailed: true` を返す（中身はサーバーのログに残す）。
 */
export async function loadSafely<T>(label: string, run: () => Promise<T>, fallback: T): Promise<{ data: T; loadFailed: boolean }> {
  try {
    return { data: await run(), loadFailed: false };
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    console.error(`[admin:${label}] load failed`, error);
    return { data: fallback, loadFailed: true };
  }
}

/**
 * 画面の action の失敗。`action()` と `useForm()` は 4xx の message をそのまま `error.message` に入れるので、
 * ここで日本語の文にして投げる。
 */
export function actionError(status: ContentfulStatusCode, message: string): HTTPException {
  return new HTTPException(status, { message });
}

/**
 * src/server/ の処理を呼び、ApiError などの HTTPException を日本語の文に直して投げ直す。
 * `messages` は元の英語の文（前方一致）から日本語への対応。当たらなければ `fallback`。
 * 4xx 以外（500 など）は元の例外をそのまま投げる（画面の _error が受ける）。
 */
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
