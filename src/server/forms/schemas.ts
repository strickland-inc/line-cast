// フォームの管理ルートの入力検査。失敗の文は line-harness-oss と同じ（`name is required`。クライアントが読む）。
// 型の検査の文は英語の短い文にそろえた。
import { z } from 'zod';

const nullableString = (name: string) => z.string({ error: `${name} must be a string` }).nullable().optional();

const formFields = {
  description: nullableString('description'),
  fields: z.array(z.unknown(), { error: 'fields must be an array' }).optional(),
  onSubmitTagId: nullableString('onSubmitTagId'),
  onSubmitScenarioId: nullableString('onSubmitScenarioId'),
  onSubmitMessageType: z.enum(['text', 'flex'], { error: "onSubmitMessageType must be 'text' or 'flex'" }).nullable().optional(),
  onSubmitMessageContent: nullableString('onSubmitMessageContent'),
  onSubmitWebhookUrl: nullableString('onSubmitWebhookUrl'),
  onSubmitWebhookHeaders: nullableString('onSubmitWebhookHeaders'),
  onSubmitWebhookFailMessage: nullableString('onSubmitWebhookFailMessage'),
  saveToMetadata: z.boolean({ error: 'saveToMetadata must be a boolean' }).optional(),
  ogTitle: nullableString('ogTitle'),
  ogDescription: nullableString('ogDescription'),
  ogImageUrl: nullableString('ogImageUrl'),
};

export const createFormBody = z.object(
  {
    name: z.string({ error: 'name is required' }).min(1, { error: 'name is required' }),
    ...formFields,
  },
  { error: 'name is required' },
);

export const updateFormBody = z.object(
  {
    name: z.string({ error: 'name must be a string' }).optional(),
    isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
    ...formFields,
  },
  { error: 'Invalid JSON body' },
);

export type CreateFormBody = z.infer<typeof createFormBody>;
export type UpdateFormBody = z.infer<typeof updateFormBody>;
