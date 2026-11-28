// /admin/rich-menus の 3 画面（一覧、新規、編集）が使う読み取りと、action の誤りの日本語化。
// 業務の処理は同じ領域の関数（groups.ts、publish.ts、external.ts）をそのまま呼ぶ。
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { actionError, runAction, selectedAccountId } from '../delivery-admin/page';
import { getGroup, listGroups } from './store';
import { listExternalMenus } from './external';

/** R2 の画像（rich-menus/…）を `<img>` で読む URL。key の `/` はそのまま、ほかは符号化する */
export function richMenuImageUrl(key: string): string {
  return `/api/rich-menu-images/${key.split('/').map(encodeURIComponent).join('/')}`;
}

/** LINE 上のメニュー画像の中継 URL（管理画面の cookie で読む） */
export function externalImageUrl(accountId: string, richMenuId: string): string {
  return `/api/rich-menu-groups/external/${encodeURIComponent(richMenuId)}/image?accountId=${encodeURIComponent(accountId)}`;
}

export interface ManagedLineMenuInfo {
  groupId: string;
  groupName: string;
  pageName: string;
  groupStatus: string;
}

export interface LineMenuView {
  richMenuId: string;
  name: string;
  chatBarText: string;
  selected: boolean;
  size: { width: number; height: number };
  areasCount: number;
  isCurrentDefault: boolean;
  adminManaged: boolean;
  adminInfo: ManagedLineMenuInfo | null;
  imageUrl: string;
}

/** デフォルト、管理画面外、管理画面の順。同じ区分の中は LINE が返した順のまま */
export function orderLineMenus<T extends { isCurrentDefault: boolean; adminManaged: boolean }>(menus: readonly T[]): T[] {
  const rank = (m: T) => (m.isCurrentDefault ? 0 : m.adminManaged ? 2 : 1);
  return menus.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m);
}

function errorText(error: unknown): string {
  if (error instanceof HTTPException) return error.message;
  return error instanceof Error ? error.message : String(error);
}

export interface RichMenuListView {
  groups: Array<{
    id: string;
    name: string;
    chatBarText: string;
    size: 'large' | 'compact';
    status: 'draft' | 'published';
    isDefaultForAll: boolean;
    selected: boolean;
    thumbnailUrl: string | null;
    updatedAt: string;
  }>;
  groupsError: string | null;
  line: {
    menus: LineMenuView[];
    defaultMenu: { richMenuId: string; name: string | null; groupId: string | null; groupName: string | null } | null;
    externalCount: number;
  } | null;
  lineError: string | null;
}

/** 一覧の画面のデータ。グループの取得と LINE の取得は別々に失敗させる（片方が落ちても、もう片方を見せる） */
export async function loadRichMenuList(accountId: string): Promise<RichMenuListView> {
  const [groupsResult, lineResult] = await Promise.allSettled([listGroups(accountId), listExternalMenus(accountId)]);

  let groups: RichMenuListView['groups'] = [];
  let groupsError: string | null = null;
  if (groupsResult.status === 'fulfilled') {
    groups = groupsResult.value.map((g) => ({
      id: g.id,
      name: g.name,
      chatBarText: g.chatBarText,
      size: g.size,
      status: g.status,
      isDefaultForAll: g.isDefaultForAll,
      selected: g.selected,
      thumbnailUrl: g.thumbnailR2Key ? richMenuImageUrl(g.thumbnailR2Key) : null,
      updatedAt: g.updatedAt,
    }));
  } else {
    groupsError = errorText(groupsResult.reason);
  }

  let line: RichMenuListView['line'] = null;
  let lineError: string | null = null;
  if (lineResult.status === 'fulfilled') {
    const menus = orderLineMenus(
      lineResult.value.lineMenus.map((m) => ({ ...m, imageUrl: externalImageUrl(accountId, m.richMenuId) })),
    );
    const current = lineResult.value.currentDefault;
    const found = menus.find((m) => m.richMenuId === current);
    line = {
      menus,
      defaultMenu: current
        ? {
            richMenuId: current,
            name: found?.name ?? null,
            groupId: found?.adminInfo?.groupId ?? null,
            groupName: found?.adminInfo?.groupName ?? null,
          }
        : null,
      externalCount: menus.filter((m) => !m.adminManaged).length,
    };
  } else {
    lineError = errorText(lineResult.reason);
  }
  return { groups, groupsError, line, lineError };
}

// ─── action の誤り ───────────────────────────────────────────────────────────

const RICH_MENU_ERRORS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^file size \d+ exceeds 1MB limit/, () => '画像が 1MB を超えています。1MB 以下にしてください。'],
  [/^unrecognized image format/, () => '画像は PNG か JPEG にしてください。'],
  [/^dimensions (\d+x\d+) are not supported/, (m) => `画像の大きさが合いません（選んだ画像は ${m[1]}）。2500×1686 か 2500×843 にしてください。`],
  [/^image size '(\w+)' does not match group size '(\w+)'/, (m) => `このメニューは ${m[2] === 'large' ? '2500×1686' : '2500×843'} の画像が必要です（選んだ画像は ${m[1] === 'large' ? '2500×1686' : '2500×843'}）。`],
  [/^content-type must be/, () => '画像は PNG か JPEG にしてください。'],
  [/^page not found in group/, () => 'このページはまだ保存されていません。先に「下書き保存」を押してください。'],
  [/^group is published/, () => 'LINE に登録済みのメニューは削除できません。先に「LINE から取り下げ」を押してください。'],
  [/^already publishing/, () => 'ほかの登録の処理が動いています。しばらく待ってから、もう一度お試しください。'],
  [/^failed to acquire publish lock/, () => 'ほかの登録の処理が動いています。しばらく待ってから、もう一度お試しください。'],
  [/has no image/, () => '画像のないページがあります。すべてのページに画像を選んでから登録してください。'],
  [/^group must be published/, () => 'LINE に登録したメニューだけを友だちに表示できます。'],
  [/^no published rich menu found/, () => '登録済みのメニューが見つかりません。もう一度 LINE に登録してください。'],
  [/^line account not found/, () => 'LINE アカウントが見つかりません。'],
  [/^accountId query param required|^accountId and richMenuId/, () => 'LINE アカウントを選んでください。'],
  [/^invalid richMenuId/, () => 'メニューの ID が正しくありません。'],
  [/^LINE (\w+) failed: (.*)/s, (m) => `LINE がリクエストを断りました（${m[1]}：${m[2]}）。`],
  [/^LINE rich menu list failed/, () => 'LINE からメニューの一覧を取得できませんでした。'],
];

function translate(message: string): string | null {
  for (const [pattern, text] of RICH_MENU_ERRORS) {
    const m = message.match(pattern);
    if (m) return text(m);
  }
  return null;
}

/** ApiError の文を richmenus の表で日本語にしてから、共通の runAction に渡す */
export async function runRich<T>(fn: () => Promise<T>, fallback?: string): Promise<T> {
  return runAction(async () => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HTTPException && !error.res) {
        const text = translate(error.message);
        if (text) throw new HTTPException(error.status, { message: text });
      }
      throw error;
    }
  }, fallback);
}

/**
 * 画面が選んでいるアカウントのグループだけを扱わせる。無ければ 404、別のアカウントのものなら 403。
 * （アカウントが選ばれていないのは、有効なアカウントが 0 件のときだけ）
 */
export async function requireGroupInScope(c: Context, groupId: string) {
  const group = await getGroup(groupId);
  if (!group) actionError(404, '対象が見つかりませんでした。一覧から開き直してください。');
  const selected = await selectedAccountId(c);
  if (selected && group.accountId !== selected) {
    actionError(403, 'このメニューは、選択中とは別の LINE アカウントのものです。サイドバーでアカウントを切り替えてください。');
  }
  return group;
}

/** 選択中のアカウント。無ければ 400 */
export async function requireSelectedAccount(c: Context): Promise<string> {
  const id = await selectedAccountId(c);
  if (!id) actionError(400, 'LINE アカウントを選んでください。');
  return id;
}
