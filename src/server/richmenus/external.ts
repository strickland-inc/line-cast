// LINE 上にある管理画面の外のリッチメニュー（一覧、画像、削除、取り込み）。
// richMenuId は必ず assertRichMenuId を通してから使う（`..%2F` で別の API に届かせない）。
import { ApiError } from '../http';
import { LineApiError, getLineAccount, clientForAccount, type LineClient, type RichMenuResponse } from '../line';
import { sizeFromDimensions } from './image';
import { assertRichMenuId, type AreaInput } from './input';
import { isLineNotFound } from './line';
import { createGroup, buildAliasId, findManagingGroup, listManagedLineMenus } from './store';
import { richMenuImageKey } from './groups';
import type { ImageBucket } from './publish';

async function clientFor(accountId: string | undefined): Promise<LineClient> {
  if (!accountId) throw new ApiError(400, 'accountId query param required');
  const account = await getLineAccount(accountId);
  if (!account) throw new ApiError(404, 'line account not found');
  return clientForAccount(account);
}

/** LINE 上のメニュー画像を中継する（管理画面の `<img>` 用。cookie の staff 認証で呼ぶ） */
export async function fetchExternalImage(accountId: string | undefined, rawRichMenuId: string | undefined): Promise<Response> {
  const richMenuId = assertRichMenuId(rawRichMenuId);
  const client = await clientFor(accountId);
  let upstream: Response;
  try {
    upstream = await client.downloadRichMenuImage(richMenuId);
  } catch (err) {
    if (err instanceof LineApiError) {
      throw new ApiError(err.status === 404 ? 404 : 500, `LINE image fetch failed: ${err.status}`);
    }
    throw err;
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'image/png',
      'Cache-Control': 'private, max-age=300',
    },
  });
}

/** LINE 上の全メニューと、管理画面で管理しているかどうか */
export async function listExternalMenus(accountId: string | undefined) {
  const client = await clientFor(accountId);
  // 一覧と全体の既定を並べて聞く。既定の取得の失敗は null にして画面を止めない
  const [list, currentDefault] = await Promise.all([
    client.getRichMenuList().catch((err: unknown) => {
      const status = err instanceof LineApiError ? err.status : 0;
      throw new ApiError(500, `LINE rich menu list failed: ${status}`);
    }),
    client.getDefaultRichMenuId().catch(() => null),
  ]);
  const managed = new Map((await listManagedLineMenus(accountId!)).map((row) => [row.lineRichmenuId, row]));
  return {
    currentDefault,
    lineMenus: (list.richmenus ?? []).map((menu) => {
      const admin = managed.get(menu.richMenuId);
      return {
        richMenuId: menu.richMenuId,
        name: menu.name,
        chatBarText: menu.chatBarText,
        selected: menu.selected,
        size: menu.size,
        areasCount: Array.isArray(menu.areas) ? menu.areas.length : 0,
        isCurrentDefault: currentDefault === menu.richMenuId,
        adminManaged: !!admin,
        adminInfo: admin
          ? { groupId: admin.groupId, groupName: admin.groupName, pageName: admin.pageName, groupStatus: admin.groupStatus }
          : null,
      };
    }),
  };
}

/** 管理画面の外のメニューを LINE から消す。管理しているメニューは 409（公開の解除から消す） */
export async function deleteExternalMenu(accountId: string | undefined, rawRichMenuId: string | undefined): Promise<void> {
  const richMenuId = assertRichMenuId(rawRichMenuId);
  const client = await clientFor(accountId);
  const managing = await findManagingGroup(accountId!, richMenuId);
  if (managing) {
    throw new ApiError(
      409,
      `この richMenu は admin 管理下のメニュー「${managing.name}」に紐づいています。編集画面の「LINE から取り下げ」を使ってください。`,
    );
  }
  try {
    await client.deleteRichMenu(richMenuId);
  } catch (err) {
    if (isLineNotFound(err)) return;
    if (err instanceof LineApiError) throw new ApiError(500, `LINE delete failed: ${err.status} ${err.responseBody}`);
    throw err;
  }
}

/** LINE の action を管理画面の形に直す。取り込めないものは 400 */
function convertAreas(menu: RichMenuResponse): AreaInput[] {
  return (menu.areas ?? []).map(({ bounds, action }) => {
    const base = { boundsX: bounds.x, boundsY: bounds.y, boundsWidth: bounds.width, boundsHeight: bounds.height };
    const a = action as { type: string; uri?: unknown; text?: unknown; data?: unknown; displayText?: unknown };
    if (a.type === 'uri' && typeof a.uri === 'string') return { ...base, actionType: 'uri', actionData: { uri: a.uri } };
    if (a.type === 'message' && typeof a.text === 'string') {
      return { ...base, actionType: 'message', actionData: { text: a.text } };
    }
    if (a.type === 'postback' && typeof a.data === 'string') {
      return {
        ...base,
        actionType: 'postback',
        actionData: { data: a.data, ...(a.displayText ? { displayText: a.displayText } : {}) },
      };
    }
    if (a.type === 'richmenuswitch') {
      throw new ApiError(
        400,
        'タブ切替 (richmenuswitch) を含むリッチメニューは現在インポートできません。タブ切替は管理画面で複数ページとして新規作成してください。',
      );
    }
    throw new ApiError(400, `非対応アクション「${a.type}」を含むリッチメニューはインポートできません。`);
  });
}

/**
 * LINE 上の管理外のメニューを D1 に取り込み、公開済みのグループ（1 ページ、名前は「ページ 1」）にする。
 * 画像は LINE から取って R2 に置く。alias は取り直し、作成の失敗はログに残して成功として返す。
 */
export async function importExternalMenu(bucket: ImageBucket, accountId: string | undefined, rawRichMenuId: string | undefined) {
  if (!accountId || !rawRichMenuId) throw new ApiError(400, 'accountId and richMenuId query params required');
  const richMenuId = assertRichMenuId(rawRichMenuId);
  const client = await clientFor(accountId);

  const managing = await findManagingGroup(accountId, richMenuId);
  if (managing) throw new ApiError(409, `既に管理画面で管理中のメニューです: ${managing.name}`);

  let detail: RichMenuResponse;
  try {
    detail = await client.getRichMenu(richMenuId);
  } catch (err) {
    if (err instanceof LineApiError) throw new ApiError(500, `LINE 詳細取得失敗: ${err.status} ${err.responseBody}`);
    throw err;
  }
  const size = sizeFromDimensions(detail.size.width, detail.size.height);
  if (!size) {
    throw new ApiError(
      400,
      `非対応サイズ ${detail.size.width}x${detail.size.height}。管理画面は 2500×1686 (Large) と 2500×843 (Compact) のみ対応しています。`,
    );
  }
  const areas = convertAreas(detail);

  let image: Response;
  try {
    image = await client.downloadRichMenuImage(richMenuId);
  } catch (err) {
    if (err instanceof LineApiError) throw new ApiError(500, `LINE 画像取得失敗: ${err.status}`);
    throw err;
  }
  const contentType = image.headers.get('content-type') ?? 'image/png';
  const bytes = new Uint8Array(await image.arrayBuffer());

  // ID を先に決め、画像を R2 に置いてから、公開済みのグループを1回で作る
  const groupId = crypto.randomUUID();
  const pageId = crypto.randomUUID();
  const key = richMenuImageKey(accountId, groupId, pageId, contentType);
  await bucket.put(key, bytes, { httpMetadata: { contentType } });
  const created = await createGroup(
    { accountId, name: detail.name, chatBarText: detail.chatBarText, size, selected: detail.selected, pages: [{ name: 'ページ 1', orderIndex: 0, areas }] },
    {
      groupId,
      pageIds: [pageId],
      status: 'published',
      pageExtras: [{ imageR2Key: key, imageContentType: contentType, lineRichmenuId: richMenuId }],
    },
  );

  const aliasId = buildAliasId(groupId, 0);
  try {
    await client.deleteRichMenuAlias(aliasId);
  } catch {
    // 無い alias の 404 などは無視
  }
  try {
    await client.createRichMenuAlias(aliasId, richMenuId);
  } catch (err) {
    console.warn(`[rich-menu] import: alias ${aliasId} create failed`, err);
  }
  return { id: created.id, name: created.name };
}

/** エディタの `<img>` 用に R2 の画像を返す。`rich-menus/` の下だけ（ほかの用途の物を出さない） */
export async function readEditorImage(bucket: Pick<R2Bucket, 'get'>, key: string): Promise<Response | null> {
  if (!key.startsWith('rich-menus/')) return null;
  const object = await bucket.get(key);
  if (!object) return null;
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=60',
    },
  });
}
