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

export const MANAGER_ROLES: Role[] = ['owner', 'admin'];

export function isManager(staff: Pick<AuthenticatedStaff, 'role'>): boolean {
  return MANAGER_ROLES.includes(staff.role);
}

export interface PageViewer {
  role: Role;
  canManage: boolean;
}

export function viewerOf(staff: AuthenticatedStaff): PageViewer {
  return { role: staff.role, canManage: isManager(staff) };
}

export function shellData(c: Context): AdminShellData | undefined {
  const shared = c.get('shared' as never) as Record<string, unknown> | undefined;
  return shared?.[ADMIN_SHELL_SHARED_KEY] as AdminShellData | undefined;
}

export async function selectedAccountId(c: Context): Promise<string | null> {
  return readSelectedAccountId(c);
}

export interface ScopeAccount {
  id: string;
  name: string;
}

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

export function actionError(status: ContentfulStatusCode, message: string): never {
  throw new HTTPException(status, { message });
}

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

export function requireId(body: Record<string, unknown>, key = 'id'): string {
  const v = body[key];
  if (typeof v !== 'string' || v === '') actionError(400, '対象が指定されていません。');
  return v;
}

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

export const DELIVERY_RESULT_KEY = 'deliveryResult';

export function setActionResult(c: Context, value: unknown): void {
  const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
  c.set('shared' as never, { ...shared, [DELIVERY_RESULT_KEY]: value } as never);
}

export const UPLOAD_ACCEPT = ALLOWED_IMAGE_TYPES.join(',');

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
