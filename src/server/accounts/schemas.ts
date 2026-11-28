// LINE アカウントとアカウント設定のルートの入力検査。失敗の文は line-harness-oss と同じ。
import { z } from 'zod';

const REQUIRED_MESSAGE = 'channelId, name, channelAccessToken, and channelSecret are required';
const requiredString = z.string({ error: REQUIRED_MESSAGE }).min(1, { error: REQUIRED_MESSAGE });

/** 任意の文字列項目。文字列でない値は黙って捨てる（normalizeOptionalString） */
const looseOptional = z.unknown().optional();

export const createLineAccountBody = z.object(
  {
    channelId: requiredString,
    name: requiredString,
    channelAccessToken: requiredString,
    channelSecret: requiredString,
    loginChannelId: looseOptional,
    loginChannelSecret: looseOptional,
    liffId: looseOptional,
    ogSiteName: looseOptional,
    ogDefaultImageUrl: looseOptional,
    ogDefaultDescription: looseOptional,
  },
  { error: REQUIRED_MESSAGE },
);

const ORDER_ITEM_MESSAGE = 'ordered[].id (string) and displayOrder (number) required';
export const orderBody = z.object(
  {
    ordered: z.array(
      z.object(
        {
          id: z.string({ error: ORDER_ITEM_MESSAGE }),
          displayOrder: z.number({ error: ORDER_ITEM_MESSAGE }),
        },
        { error: ORDER_ITEM_MESSAGE },
      ),
      { error: 'ordered: array required' },
    ),
  },
  { error: 'ordered: array required' },
);

const metadataFields = {
  name: z.string({ error: 'name must be a string' }).optional(),
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
  country: looseOptional,
  role: looseOptional,
  loginChannelId: looseOptional,
  loginChannelSecret: looseOptional,
  liffId: looseOptional,
  ogSiteName: looseOptional,
  ogDefaultImageUrl: looseOptional,
  ogDefaultDescription: looseOptional,
};

/** PATCH はトークンと secret を受けない（送っても捨てる） */
export const patchLineAccountBody = z.object(metadataFields, { error: 'Invalid JSON body' });

/**
 * PUT はトークンと secret の差し替えを含む。空文字は断る
 * （保存すると、そのアカウントの送信と Webhook の検証が全部止まる）。
 */
export const putLineAccountBody = z.object(
  {
    ...metadataFields,
    channelAccessToken: z
      .string({ error: 'channelAccessToken must be a non-empty string' })
      .min(1, { error: 'channelAccessToken must be a non-empty string' })
      .optional(),
    channelSecret: z
      .string({ error: 'channelSecret must be a non-empty string' })
      .min(1, { error: 'channelSecret must be a non-empty string' })
      .optional(),
  },
  { error: 'Invalid JSON body' },
);

const DATE_MESSAGE = 'date query is required in yyyyMMdd format';
export const followerInsightQuery = z.object({
  date: z.string({ error: DATE_MESSAGE }).regex(/^\d{8}$/, { error: DATE_MESSAGE }),
});

// ─── アカウント設定 ─────────────────────────────────────────────────────────

const ACCOUNT_ID_MESSAGE = 'accountId required';
const accountId = z.string({ error: ACCOUNT_ID_MESSAGE }).min(1, { error: ACCOUNT_ID_MESSAGE });

export const testRecipientsQuery = z.object({ accountId });

/** friendIds は必須。省くと undefined を bind してしまう */
export const testRecipientsBody = z.object(
  {
    accountId,
    friendIds: z.array(z.string({ error: 'friendIds must be an array of strings' }), {
      error: 'friendIds must be an array of strings',
    }),
  },
  { error: ACCOUNT_ID_MESSAGE },
);

/** value が文字列でなければ空文字（= 設定を消す）として扱う */
export const urlSettingBody = z.object({ value: z.unknown().optional() }, { error: 'Invalid JSON body' });
