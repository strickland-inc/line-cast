// /admin/rich-menus/new。名前、トーク画面下の文言、初期表示、テンプレートを決め、下書きを作って編集へ移る。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { requirePageStaff } from '../../../src/server/auth/page';
import { actionError, pageContext, readActionBody } from '../../../src/server/delivery-admin/page';
import { createGroupFromBody } from '../../../src/server/richmenus';
import { requireSelectedAccount, runRich } from '../../../src/server/richmenus/admin-views';
import { CHAT_BAR_MAX, NAME_MAX } from '../../../src/ui/delivery/rich-menus/model';
import { findTemplate, templateToAreas } from '../../../src/ui/delivery/rich-menus/templates';

export const head = defineHead(() => ({ title: 'リッチメニューの新規作成' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { accountId, account } = await pageContext(c);
  return { accountId, account };
});

export const actions = {
  create: defineHandler(async (c) => {
    await requirePageStaff(c);
    const accountId = await requireSelectedAccount(c);
    const body = await readActionBody(c);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const chatBarText = typeof body.chatBarText === 'string' ? body.chatBarText : '';
    if (!name) actionError(400, 'メニュー名を入力してください。');
    if (name.length > NAME_MAX) actionError(400, `メニュー名は ${NAME_MAX} 字以内にしてください。`);
    if (!chatBarText) actionError(400, 'トーク画面下の文言を入力してください。');
    if (chatBarText.length > CHAT_BAR_MAX) actionError(400, `トーク画面下の文言は ${CHAT_BAR_MAX} 字以内にしてください。`);
    const template = findTemplate(typeof body.templateKey === 'string' ? body.templateKey : '');
    if (!template) actionError(400, 'テンプレートを選んでください。');
    const group = await runRich(
      () =>
        createGroupFromBody({
          accountId,
          name,
          chatBarText,
          size: template.size,
          selected: body.selected === true || body.selected === 'true',
          pages: [{ name: 'ページ 1', orderIndex: 0, areas: templateToAreas(template) }],
        }),
      '作成できませんでした',
    );
    return c.redirect(`/admin/rich-menus/edit?id=${encodeURIComponent(group.id)}` as Href, 303);
  }),
};
