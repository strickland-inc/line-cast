// リッチメニューグループの入力の検査。
// 条件ごとに違う文を返す必要があるので zod ではなく手で読む。失敗は ApiError(400) を投げる。
import { ApiError } from '../http';

export type ActionType = 'uri' | 'message' | 'postback' | 'richmenuswitch';

export interface AreaInput {
  boundsX: number;
  boundsY: number;
  boundsWidth: number;
  boundsHeight: number;
  actionType: ActionType;
  actionData: Record<string, unknown>;
}

export interface PageInput {
  /** PATCH で既存のページを残すときだけ使う。作成では新しい UUID に置き換える */
  id?: string;
  name: string;
  orderIndex: number;
  areas: AreaInput[];
}

export interface CreateGroupInput {
  accountId: string;
  name: string;
  chatBarText: string;
  size: 'large' | 'compact';
  selected: boolean;
  pages: PageInput[];
}

export interface GroupMetaPatch {
  name?: string;
  chatBarText?: string;
  isDefaultForAll?: boolean;
  selected?: boolean;
}

/** LINE の上限。1 ページのタップ領域は 20 個まで */
export const MAX_AREAS_PER_PAGE = 20;
const ACTION_TYPES: readonly ActionType[] = ['uri', 'message', 'postback', 'richmenuswitch'];

function bad(message: string): never {
  throw new ApiError(400, message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function isChatBarText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 14;
}

function parseArea(raw: unknown): AreaInput {
  if (!isObject(raw)) bad('area must be object');
  for (const field of ['boundsX', 'boundsY', 'boundsWidth', 'boundsHeight'] as const) {
    const value = raw[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      bad(`area.${field} must be a non-negative number`);
    }
  }
  if ((raw.boundsWidth as number) <= 0 || (raw.boundsHeight as number) <= 0) bad('area width/height must be positive');
  if (typeof raw.actionType !== 'string' || !ACTION_TYPES.includes(raw.actionType as ActionType)) {
    bad(`area.actionType must be one of ${ACTION_TYPES.join('/')}`);
  }
  if (!isObject(raw.actionData)) bad('area.actionData must be object');
  return {
    boundsX: raw.boundsX as number,
    boundsY: raw.boundsY as number,
    boundsWidth: raw.boundsWidth as number,
    boundsHeight: raw.boundsHeight as number,
    actionType: raw.actionType as ActionType,
    actionData: raw.actionData,
  };
}

function parsePage(raw: unknown): PageInput {
  if (!isObject(raw)) bad('page must be object');
  if (typeof raw.name !== 'string' || raw.name.length === 0) bad('page.name required');
  if (typeof raw.orderIndex !== 'number' || !Number.isInteger(raw.orderIndex) || raw.orderIndex < 0) {
    bad('page.orderIndex must be non-negative integer');
  }
  if (raw.id !== undefined && (typeof raw.id !== 'string' || raw.id.length === 0)) {
    bad('page.id must be non-empty string when present');
  }
  if (!Array.isArray(raw.areas)) bad('page.areas must be array');
  if (raw.areas.length > MAX_AREAS_PER_PAGE) bad('page.areas exceeds LINE limit of 20');
  return {
    id: raw.id as string | undefined,
    name: raw.name,
    orderIndex: raw.orderIndex,
    areas: raw.areas.map(parseArea),
  };
}

export function parsePages(raw: unknown): PageInput[] {
  if (!Array.isArray(raw) || raw.length === 0) bad('pages must be a non-empty array');
  const pages = raw.map(parsePage);
  // orderIndex は 0..N-1 で重複なし
  const orders = pages.map((p) => p.orderIndex).sort((a, b) => a - b);
  if (orders.some((order, i) => order !== i)) bad('page.orderIndex must be 0..N-1 with no duplicates');
  // 同じ page.id が2回あると、PATCH で同じ行を2回残そうとして主キーが衝突する
  const seen = new Set<string>();
  for (const page of pages) {
    if (page.id === undefined) continue;
    if (seen.has(page.id)) bad(`page.id "${page.id}" is duplicated in pages array`);
    seen.add(page.id);
  }
  return pages;
}

export function parseCreateGroup(raw: unknown): CreateGroupInput {
  if (!isObject(raw)) bad('body must be object');
  if (typeof raw.accountId !== 'string' || raw.accountId.length === 0) bad('accountId required');
  if (typeof raw.name !== 'string' || raw.name.length === 0) bad('name required');
  if (!isChatBarText(raw.chatBarText)) bad('chatBarText required (1..14 chars)');
  if (raw.size !== 'large' && raw.size !== 'compact') bad('size must be large or compact');
  if (raw.selected !== undefined && typeof raw.selected !== 'boolean') bad('selected must be boolean');
  const pages = parsePages(raw.pages);
  // 作成ではページの id を新しくするので、タブ切替の行き先を解決できない。作ってから PATCH で足す
  if (pages.some((page) => page.areas.some((area) => area.actionType === 'richmenuswitch'))) {
    bad(
      'create payload may not include richmenuswitch actions; create the group first, then PATCH with switcher actions',
    );
  }
  return {
    accountId: raw.accountId,
    name: raw.name,
    chatBarText: raw.chatBarText,
    size: raw.size,
    selected: raw.selected === true,
    pages,
  };
}

export function parsePatchGroup(raw: unknown): { meta: GroupMetaPatch; pages?: PageInput[] } {
  if (!isObject(raw)) bad('body must be object');
  const meta: GroupMetaPatch = {};
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.length === 0) bad('name must be non-empty string');
    meta.name = raw.name;
  }
  if (raw.chatBarText !== undefined) {
    if (!isChatBarText(raw.chatBarText)) bad('chatBarText must be 1..14 chars');
    meta.chatBarText = raw.chatBarText;
  }
  if (raw.isDefaultForAll !== undefined) {
    if (typeof raw.isDefaultForAll !== 'boolean') bad('isDefaultForAll must be boolean');
    meta.isDefaultForAll = raw.isDefaultForAll;
  }
  if (raw.selected !== undefined) {
    if (typeof raw.selected !== 'boolean') bad('selected must be boolean');
    meta.selected = raw.selected;
  }
  return { meta, pages: raw.pages === undefined ? undefined : parsePages(raw.pages) };
}

/** JSON の本文を読む。読めなければ 400 `invalid JSON body` */
export async function readJsonBody(req: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    bad('invalid JSON body');
  }
}

/**
 * LINE のリッチメニュー ID の形（英数字と `-`）だけを通す。URL へ埋め込むので、
 * `..%2Fmessage%2F<id>` のような値で別の API（受信メッセージの中身）に届かせない。
 */
export const RICH_MENU_ID_PATTERN = /^[A-Za-z0-9-]{1,100}$/;

export function assertRichMenuId(value: string | undefined): string {
  if (!value || !RICH_MENU_ID_PATTERN.test(value)) bad('invalid richMenuId');
  return value;
}
