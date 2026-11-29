// 管理画面の枠（pages/admin/layout.tsx）が全ページで使うデータ。middleware/07.admin-shell.ts が1回だけ読み、
// shared の `adminShell` に入れる。画面の loader は readSelectedAccountId(c) で選択中のアカウントを読む。
import { lineAccounts } from '@schema';
import type { Context } from 'hono';
import { asc, db, eq } from 'void/db';
import type { AdminShellData, ShellLineAccount, ShellQuotaNotice } from '../../ui/shell/types';
import { readCookie } from '../auth/cookies';
import { authenticateApiToken, readCredentials } from '../auth/session';
import type { AuthenticatedStaff } from '../auth/types';
import { countUnanswered } from '../chats/unanswered';
import { getQuotaUsage, type QuotaUsage } from '../quota';

/** shared data の形。shared に項目を足すときは、ここに足す（`declare module` を二重にしない） */
export interface AdminSharedData {
  adminShell?: AdminShellData;
}

declare module 'void' {
  interface CloudContextVariables {
    shared: AdminSharedData;
  }
}

/** 選択中の LINE アカウントの id。HttpOnly。画面の JS からは読まない */
export const SELECTED_ACCOUNT_COOKIE = 'lc_account';
const SELECTED_ACCOUNT_MAX_AGE = 60 * 60 * 24 * 365;

/** ログインやアカウント選択のあとに開く画面。/admin もここへ転送する */
export const ADMIN_HOME_PATH = '/admin/friends';
export const ADMIN_LOGIN_PATH = '/admin/login';

/** 枠も認証の転送も付けない /admin のパス（ログイン、SSO の入口、開発用の見本、ログアウト、JSON の更新確認） */
const UNGUARDED = ['/admin/login', '/admin/logout', '/admin/sso', '/admin/components', '/admin/chats/updates'];

/** middleware が枠のデータを入れ、未ログインを /admin/login へ送るパスか */
export function isGuardedAdminPath(pathname: string): boolean {
  if (pathname !== '/admin' && !pathname.startsWith('/admin/')) return false;
  const bare = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return !UNGUARDED.some((p) => bare === p || bare.startsWith(`${p}/`));
}

/**
 * 転送先を /admin の下に限る（開いたままの転送を作らない）。`//`、`/\`、スキーム付き、制御文字は既定に戻す。
 * /admin/login と /admin/logout へは戻さない（ループを避ける）。
 */
export function safeAdminReturnTo(raw: unknown, fallback: string = ADMIN_HOME_PATH): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\\]/.test(raw)) return fallback;
  let url: URL;
  try {
    url = new URL(raw, 'https://admin.invalid');
  } catch {
    return fallback;
  }
  if (url.origin !== 'https://admin.invalid') return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  const path = url.pathname;
  if (path !== '/admin' && !path.startsWith('/admin/')) return fallback;
  if (path.startsWith(ADMIN_LOGIN_PATH) || path.startsWith('/admin/logout')) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** 切り替えに出すアカウント。有効なものだけ、表示順と作成日の順 */
export async function listShellAccounts(): Promise<ShellLineAccount[]> {
  const rows = await db
    .select({ id: lineAccounts.id, name: lineAccounts.name, isActive: lineAccounts.isActive })
    .from(lineAccounts)
    .where(eq(lineAccounts.isActive, 1))
    .orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt));
  // LINE の表示名・画像・basicId は LINE の bot/info でしか取れない。全ページで LINE を呼ばないので名前だけ出す
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: Boolean(r.isActive) }));
}

/** 保存した選択が一覧に残っていればそれ、無ければ先頭、0件なら null */
export function pickSelectedAccountId(accounts: Pick<ShellLineAccount, 'id'>[], stored: string | null): string | null {
  if (stored && accounts.some((a) => a.id === stored)) return stored;
  return accounts[0]?.id ?? null;
}

const numberFormat = new Intl.NumberFormat('ja-JP');

/** 上限の帯。90% 以上で注意、超えたら誤り。上限を決めていない項目は出さない */
export function quotaNotice(usage: QuotaUsage): ShellQuotaNotice | null {
  const parts: string[] = [];
  let near = false;
  const items: Array<[string, { used: number; max: number }]> = [
    ['友だち', usage.friends],
    ['今月の配信', usage.monthlyMessages],
  ];
  for (const [label, { used, max }] of items) {
    if (max <= 0) continue;
    parts.push(`${label} ${numberFormat.format(used)}/${numberFormat.format(max)}`);
    if (used >= max * 0.9) near = true;
  }
  if (parts.length === 0) return null;
  const href = usage.noticeUrl ?? undefined;
  if (usage.exceeded) {
    return {
      level: 'error',
      title: '設定された上限に達したため、一斉配信を一時停止しています',
      message: `利用量：${parts.join('・')}`,
      href,
    };
  }
  if (!near) return null;
  return { level: 'warning', title: '上限が近づいています', message: `利用量：${parts.join('・')}`, href };
}

export function selectedAccountCookie(accountId: string): string {
  return [
    `${SELECTED_ACCOUNT_COOKIE}=${encodeURIComponent(accountId)}`,
    'Path=/admin',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    `Max-Age=${SELECTED_ACCOUNT_MAX_AGE}`,
  ].join('; ');
}

/** 枠のデータを全部読む。1つ失敗しても枠は出す（数字だけ欠ける） */
export async function loadAdminShell(c: Context, staff: AuthenticatedStaff): Promise<AdminShellData> {
  const [accounts, unanswered, usage] = await Promise.all([
    listShellAccounts(),
    countUnanswered().catch((error: unknown) => {
      console.error('[admin-shell] unanswered count failed', error);
      return null;
    }),
    getQuotaUsage().catch((error: unknown) => {
      console.error('[admin-shell] quota usage failed', error);
      return null;
    }),
  ]);
  const selectedAccountId = pickSelectedAccountId(accounts, readCookie(c, SELECTED_ACCOUNT_COOKIE));
  // 未対応の数は選択中のアカウントの分
  const unansweredCount = unanswered
    ? (unanswered.byAccount.find((a) => a.accountId === selectedAccountId)?.count ?? 0)
    : undefined;
  return {
    staff: { name: staff.name, role: staff.role },
    accounts,
    selectedAccountId,
    unansweredCount,
    quota: usage ? quotaNotice(usage) : null,
    endpoints: { selectAccount: '/admin/select-account', logout: '/admin/logout' },
  };
}

/**
 * action のあとに枠の数字（未対応の数など）を読み直す。Void は action のあと middleware を動かさないので、
 * 未対応の数が変わる action（チャットの状態の変更、送信）の最後に呼ぶ。
 */
export async function refreshAdminShell(c: Context, staff: AuthenticatedStaff): Promise<void> {
  c.set('shared', { ...c.get('shared'), adminShell: await loadAdminShell(c, staff) });
}

/**
 * 選択中の LINE アカウントの id（有効なアカウントだけ。0件なら null）。
 * middleware が入れた枠のデータがあればそれを、無ければ（テストなど）cookie から同じ規則で決める。
 */
export async function readSelectedAccountId(c: Context): Promise<string | null> {
  const shell = (c.get('shared') as AdminSharedData | undefined)?.adminShell;
  if (shell && shell.selectedAccountId !== undefined) return shell.selectedAccountId ?? null;
  return pickSelectedAccountId(await listShellAccounts(), readCookie(c, SELECTED_ACCOUNT_COOKIE));
}

/** 選択中のアカウントの表示名（見出しの説明に使う） */
export async function readSelectedAccount(c: Context): Promise<ShellLineAccount | null> {
  const id = await readSelectedAccountId(c);
  if (!id) return null;
  const shell = (c.get('shared') as AdminSharedData | undefined)?.adminShell;
  const fromShell = shell?.accounts?.find((a) => a.id === id);
  if (fromShell) return fromShell;
  return (await listShellAccounts()).find((a) => a.id === id) ?? null;
}

/** ログイン中のスタッフ（middleware が入れたもの、無ければ cookie か Bearer から）。未ログインは null */
export async function currentAdminStaff(c: Context): Promise<AuthenticatedStaff | null> {
  return (c.get('staff') as AuthenticatedStaff | undefined) ?? (await authenticateApiToken(readCredentials(c).token));
}
