import { defineHandler, defineHead, type InferProps } from 'void';
import { ValidationError } from 'void/handler';
import { z } from 'zod';
import { readSelectedAccount, readSelectedAccountId } from '../../../src/server/admin-shell';
import { loadSafely, MANAGER_ROLES, pageContext, pageGuard, translateErrors } from '../../../src/server/analytics/page';
import {
  createAutoReply,
  deleteAutoReply,
  getAutoReplyById,
  listAutoReplies,
  updateAutoReply,
} from '../../../src/server/autoreplies';
import { listTemplateChoices, type TemplateChoice } from '../../../src/server/autoreplies/admin-views';
import { getTemplateById } from '../../../src/server/messages';

export const head = defineHead(() => ({ title: '自動返信ルール' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { accountId, canManage } = await pageContext(c);
  const account = await readSelectedAccount(c);
  const { data, loadFailed } = await loadSafely(
    'auto-replies',
    async () => {
      const [rules, templates] = await Promise.all([listAutoReplies(accountId ?? undefined), listTemplateChoices()]);
      return { rules, templates };
    },
    { rules: [] as Awaited<ReturnType<typeof listAutoReplies>>, templates: [] as TemplateChoice[] },
  );
  return {
    ...data,
    loadFailed,
    canManage,
    accountName: account ? (account.displayName ?? account.name) : null,
  };
});

const REPLY_MODES = ['silent', 'template', 'text', 'flex', 'image'] as const;

const saveBody = z.object({
  id: z.string().nullish(),
  keyword: z.string({ error: 'キーワードを入力してください' }).trim().min(1, { error: 'キーワードを入力してください' }).max(200, {
    error: 'キーワードは200文字以内で入力してください',
  }),
  matchType: z.enum(['exact', 'contains'], { error: '一致方法を選んでください' }),
  mode: z.enum(REPLY_MODES, { error: '返信方法を選んでください' }),
  templateId: z.string().nullish(),
  text: z.string().nullish(),
  flexJson: z.string().nullish(),
  imageUrl: z.string().nullish(),
  previewUrl: z.string().nullish(),
  isActive: z.boolean().optional(),
  scope: z.enum(['account', 'all'], { error: '対象のアカウントを選んでください' }),
});

type SaveBody = z.infer<typeof saveBody>;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

async function resolveReply(body: SaveBody): Promise<{ responseType: string; responseContent: string; templateId: string | null }> {
  switch (body.mode) {
    case 'silent':
      return { responseType: 'silent', responseContent: '', templateId: null };
    case 'template': {
      if (!body.templateId) throw new ValidationError({ templateId: 'テンプレートを選んでください' });
      const template = await getTemplateById(body.templateId);
      if (!template) throw new ValidationError({ templateId: 'テンプレートが見つかりません。選び直してください' });
      return { responseType: template.messageType, responseContent: template.messageContent, templateId: template.id };
    }
    case 'text': {
      const text = body.text?.trim() ?? '';
      if (!text) throw new ValidationError({ text: '返信内容を入力してください' });
      if (text.length > 5000) throw new ValidationError({ text: '返信内容は5000文字以内で入力してください' });
      return { responseType: 'text', responseContent: text, templateId: null };
    }
    case 'flex': {
      const raw = body.flexJson?.trim() ?? '';
      if (!raw) throw new ValidationError({ flexJson: '返信内容を入力してください' });
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new ValidationError({ flexJson: 'Flex の JSON の書き方に誤りがあります。括弧や引用符、カンマを確かめてください' });
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new ValidationError({ flexJson: 'Flex はオブジェクト（{ } で囲む）で入力してください' });
      }
      return { responseType: 'flex', responseContent: JSON.stringify(parsed), templateId: null };
    }
    case 'image': {
      const original = body.imageUrl?.trim() ?? '';
      const preview = body.previewUrl?.trim() || original;
      const errors: Record<string, string> = {};
      if (!original) errors.imageUrl = '返信内容を入力してください';
      else if (!isHttpsUrl(original)) errors.imageUrl = '画像の URL は https:// で始まる完全な URL で入力してください';
      if (original && !isHttpsUrl(preview)) errors.previewUrl = 'プレビュー画像の URL は https:// で始まる完全な URL で入力してください';
      if (Object.keys(errors).length) throw new ValidationError(errors);
      return {
        responseType: 'image',
        responseContent: JSON.stringify({ originalContentUrl: original, previewImageUrl: preview }),
        templateId: null,
      };
    }
  }
}

const MESSAGES = {
  'Auto-reply not found': '自動返信ルールが見つかりません。一覧を読み込み直してください。',
  'Template not found': 'テンプレートが見つかりません。選び直してください。',
};

export const actions = {
  save: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: saveBody })(async (c, { body }) => {
      const reply = await resolveReply(body);
      let lineAccountId: string | null = null;
      if (body.scope === 'account') {
        lineAccountId = await readSelectedAccountId(c);
        if (!lineAccountId) {
          throw new ValidationError({ scope: 'LINE アカウントがありません。「全アカウント共通」を選んでください' });
        }
      }
      await translateErrors(async () => {
        if (body.id) {
          const existing = await getAutoReplyById(body.id);
          if (existing && body.scope === 'account' && existing.lineAccountId) lineAccountId = existing.lineAccountId;
          await updateAutoReply(body.id, {
            keyword: body.keyword,
            matchType: body.matchType,
            ...reply,
            lineAccountId,
            isActive: body.isActive ?? true,
          });
        } else {
          const created = await createAutoReply({ keyword: body.keyword, matchType: body.matchType, ...reply, lineAccountId });
          if (body.isActive === false) await updateAutoReply(created.id, { isActive: false });
        }
      }, MESSAGES);
    }),
  ),
  delete: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: z.object({ id: z.string({ error: 'id is required' }).min(1) }) })(async (_c, { body }) => {
      await translateErrors(() => deleteAutoReply(body.id), MESSAGES);
    }),
  ),
};
