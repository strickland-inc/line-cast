// 配信グループの管理画面（pages/admin/{friend-add-settings,scenarios,broadcasts,templates,rich-menus,reminders,webinars}）
// の loader と action が共通で使う処理。業務の処理は各領域の src/server/<領域>/ を直接呼ぶ。
//
// - 選択中のアカウントは枠の readSelectedAccountId（src/server/admin-shell。shared の adminShell か cookie lc_account）
// - 画面でボタンを隠し、action でも必ず requirePageStaff(c, ...roles) で拒む
// - action の誤りは HTTPException の 4xx で返す。@void/react の action() が { ok:false, error.message } で受ける
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { env } from 'void/env';
import { createStorage } from 'void/storage';
import { accountLabel, ADMIN_SHELL_SHARED_KEY, type AdminShellData } from '../../ui/shell/types';
import { findLineAccount } from '../accounts/line-accounts';
import { readSelectedAccountId } from '../admin-shell';
import { requirePageStaff } from '../auth/page';
import type { AuthenticatedStaff, Role } from '../auth/types';
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, uploadImage, type UploadedImage } from '../platform/images';

/** シナリオ・一斉配信の送信と予約・リッチメニューの適用・ウェビナーの設定など、owner と admin だけの操作 */
export const MANAGER_ROLES: Role[] = ['owner', 'admin'];

export function isManager(staff: Pick<AuthenticatedStaff, 'role'>): boolean {
  return MANAGER_ROLES.includes(staff.role);
}

/** 画面に渡すスタッフの情報（ボタンの出し分けに使う） */
export interface PageViewer {
  role: Role;
  /** owner か admin */
  canManage: boolean;
}

export function viewerOf(staff: AuthenticatedStaff): PageViewer {
  return { role: staff.role, canManage: isManager(staff) };
}

export function shellData(c: Context): AdminShellData | undefined {
  const shared = c.get('shared' as never) as Record<string, unknown> | undefined;
  return shared?.[ADMIN_SHELL_SHARED_KEY] as AdminShellData | undefined;
}

/** サイドバーで選んだ LINE アカウントの id（枠の readSelectedAccountId）。0件なら null */
export async function selectedAccountId(c: Context): Promise<string | null> {
  return readSelectedAccountId(c);
}

/** 画面に出す、選択中のアカウント */
export interface ScopeAccount {
  id: string;
  name: string;
}

/**
 * loader の先頭で呼ぶ。ログインを確かめ、スタッフと選択中のアカウントを返す。
 * 選択中の id が DB に無ければ（消されたアカウント）未選択として扱う。
 */
export async function pageContext(c: Context, ...roles: Role[]) {
  const staff = await requirePageStaff(c, ...roles);
  const id = await selectedAccountId(c);
  let account: ScopeAccount | null = null;
  if (id) {
    const row = await findLineAccount(id);
    if (row) {
      const shellAccount = shellData(c)?.accounts?.find((a) => a.id === id);
      account = { id, name: shellAccount ? accountLabel(shellAccount) : row.name };
    }
  }
  return { staff, viewer: viewerOf(staff), accountId: account?.id ?? null, account };
}

/** action の誤り。文は画面にそのまま出すので日本語で書く */
export function actionError(status: ContentfulStatusCode, message: string): never {
  throw new HTTPException(status, { message });
}

/** action の本文（JSON）。オブジェクトでなければ 400 */
export async function readActionBody(c: Context): Promise<Record<string, unknown>> {
  const type = c.req.header('content-type') ?? '';
  let body: unknown;
  try {
    if (type.includes('application/json')) body = await c.req.json();
    else body = await c.req.parseBody({ all: true });
  } catch {
    actionError(400, '送信した内容を読み取れませんでした。');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) actionError(400, '送信した内容を読み取れませんでした。');
  return body as Record<string, unknown>;
}

export function bodyString(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  return typeof v === 'string' ? v : '';
}

/** 必須の id。無ければ 400 */
export function requireId(body: Record<string, unknown>, key = 'id'): string {
  const v = body[key];
  if (typeof v !== 'string' || v === '') actionError(400, '対象が指定されていません。');
  return v;
}

/**
 * 業務の処理（src/server/<領域>/）が投げた ApiError の英語の文を、画面向けの日本語にする。
 * 知らない文は「保存できませんでした（<元の文>）」にして、原因を隠さない。
 */
const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/not found/i, '対象が見つかりませんでした。一覧から開き直してください。'],
  [/stepOrder already exists/i, '同じ番号のステップがすでにあります。番号を変えてください。'],
  [/権限が必要です/, 'この操作をする権限がありません。'],
  [/usage_record_locked/, '今月の送信量の記録になっている配信のため、変更と削除はできません。'],
  [/Only draft or scheduled broadcasts can be updated/i, '下書きか予約済みの配信だけを変更できます。'],
  [/already sent or sending/i, 'この配信はすでに送信済みか、送信中です。'],
  [/Invalid segment conditions/i, 'セグメント条件が正しくありません。'],
  [/Image too large/i, '画像が大きすぎます。10MB 以下にしてください。'],
  [/Unsupported image type/i, '画像は PNG、JPEG、GIF、WebP のどれかにしてください。'],
];

export function toJapaneseMessage(message: string, fallback = '保存できませんでした'): string {
  for (const [pattern, text] of KNOWN_ERRORS) if (pattern.test(message)) return text;
  return /[ぁ-んァ-ン一-龥]/.test(message) ? message : `${fallback}（${message}）。`;
}

/** 業務の処理を呼び、HTTPException の文を日本語にして投げ直す。転送（redirect）はそのまま通す */
export async function runAction<T>(fn: () => Promise<T>, fallback?: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HTTPException) {
      if (error.res) throw error;
      throw new HTTPException(error.status, { message: toJapaneseMessage(error.message, fallback) });
    }
    throw error;
  }
}

// ─── 画像のアップロード ──────────────────────────────────────────────────────

/** action の結果を画面へ返すときの shared のキー。`action()` の `pageData.shared[DELIVERY_RESULT_KEY]` で読む */
export const DELIVERY_RESULT_KEY = 'deliveryResult';

/** action の結果を shared に置く（loader の再実行のあと、そのまま画面に届く） */
export function setActionResult(c: Context, value: unknown): void {
  const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
  c.set('shared' as never, { ...shared, [DELIVERY_RESULT_KEY]: value } as never);
}

export const UPLOAD_ACCEPT = ALLOWED_IMAGE_TYPES.join(',');

/**
 * multipart の `file` を R2 の画像（/images/{key}）に上げ、結果を shared に置く。
 * 一斉配信・テンプレート・シナリオ・リマインダの画像メッセージで使う。
 */
export async function uploadImageFromAction(c: Context): Promise<UploadedImage> {
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File) || file.size === 0) actionError(400, '画像のファイルを選んでください。');
  if (file.size > MAX_IMAGE_BYTES) actionError(400, '画像が大きすぎます。10MB 以下にしてください。');
  const baseUrl = env.WORKER_URL || new URL(c.req.url).origin;
  const data = new Uint8Array(await file.arrayBuffer());
  const image = await runAction(
    () => uploadImage(createStorage(c.env.IMAGES as R2Bucket), { data, mimeType: file.type, filename: file.name }, baseUrl),
    '画像を保存できませんでした',
  );
  setActionResult(c, { kind: 'image', url: image.url, key: image.key });
  return image;
}
