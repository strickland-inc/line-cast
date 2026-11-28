// /admin/rich-menus。管理画面のリッチメニューと LINE 上の現状の一覧、友だちへの表示、削除、取り込み。
// 閲覧と削除と取り込みは全員。友だちへの表示（apply-to-tag）は owner・admin（API の apply-to-tag と同じ）。
import { defineHandler, defineHead, type InferProps } from 'void';
import { createStorage } from 'void/storage';
import { requirePageStaff } from '../../../src/server/auth/page';
import { listAdminTags } from '../../../src/server/crm/tag-admin';
import { MANAGER_ROLES, actionError, pageContext, readActionBody, requireId, setActionResult } from '../../../src/server/delivery-admin/page';
import { requireGroupInScope, requireSelectedAccount, loadRichMenuList, runRich, type RichMenuListView } from '../../../src/server/richmenus/admin-views';
import { applyGroup, deleteExternalMenu, importExternalMenu, removeGroup } from '../../../src/server/richmenus';
import { RICH_MENU_ID_PATTERN } from '../../../src/server/richmenus/input';

export const head = defineHead(() => ({ title: 'リッチメニュー' }));

export type Props = InferProps<typeof loader>;

const EMPTY: RichMenuListView = { groups: [], groupsError: null, line: null, lineError: null };

export const loader = defineHandler(async (c) => {
  const { viewer, accountId, account } = await pageContext(c);
  const view = accountId ? await loadRichMenuList(accountId) : EMPTY;
  const tags = viewer.canManage && accountId ? (await listAdminTags(false)).map((t) => ({ id: t.id, name: t.name })) : [];
  return { viewer, accountId, account, ...view, tags };
});

export const actions = {
  /** 友だちに表示。all は全フォロワー、tag はタグの友だち、default は全員のデフォルト */
  apply: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const groupId = requireId(body, 'groupId');
    const mode = body.mode;
    if (mode !== 'all' && mode !== 'tag' && mode !== 'default') actionError(400, '表示する友だちを選んでください。');
    if (mode === 'tag' && (typeof body.tagId !== 'string' || body.tagId === '')) actionError(400, '対象のタグを選んでください。');
    await requireGroupInScope(c, groupId);
    const result = await runRich(
      () => applyGroup(groupId, mode === 'default' ? 'set-default' : 'bulk-link', mode === 'tag' ? (body.tagId as string) : null),
      '友だちに表示できませんでした',
    );
    setActionResult(c, {
      kind: 'richMenuApply',
      apply: { mode: mode === 'default' ? 'set-default' : 'bulk-link', total: result.total, chunks: result.chunks, message: result.message },
    });
  }),

  /** 下書きの削除。登録済みは断る */
  delete: defineHandler(async (c) => {
    await requirePageStaff(c);
    const groupId = requireId(await readActionBody(c), 'groupId');
    const group = await requireGroupInScope(c, groupId);
    if (group.status === 'published') actionError(409, 'LINE に登録済みのメニューは削除できません。先に編集画面の「LINE から取り下げ」を押してください。');
    await runRich(() => removeGroup(groupId, false), '削除できませんでした');
  }),

  /** 管理画面の外のメニューを取り込む */
  importExternal: defineHandler(async (c) => {
    await requirePageStaff(c);
    const accountId = await requireSelectedAccount(c);
    const richMenuId = requireId(await readActionBody(c), 'richMenuId');
    if (!RICH_MENU_ID_PATTERN.test(richMenuId)) actionError(400, 'メニューの ID が正しくありません。');
    const created = await runRich(() => importExternalMenu(createStorage(c.env.IMAGES as R2Bucket), accountId, richMenuId), '取り込めませんでした');
    setActionResult(c, { kind: 'richMenuImport', id: created.id, name: created.name });
  }),

  /** 管理画面の外のメニューを LINE から消す */
  deleteExternal: defineHandler(async (c) => {
    await requirePageStaff(c);
    const accountId = await requireSelectedAccount(c);
    const richMenuId = requireId(await readActionBody(c), 'richMenuId');
    if (!RICH_MENU_ID_PATTERN.test(richMenuId)) actionError(400, 'メニューの ID が正しくありません。');
    await runRich(() => deleteExternalMenu(accountId, richMenuId), 'LINE から削除できませんでした');
  }),
};

