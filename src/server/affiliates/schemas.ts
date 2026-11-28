// アフィリエイトとコンバージョンの入力の検査。文言は line-harness-oss と同じ。
import type { Context } from 'hono';
import { z } from 'zod';

export const createAffiliateBody = z.object({
  name: z.string({ error: 'name must be a string' }).optional(),
  code: z.string({ error: 'code must be a string' }).optional(),
  commissionRate: z.number({ error: 'commissionRate must be a number' }).optional(),
  friendId: z.string({ error: 'friendId must be a string' }).optional(),
  issueInitialLink: z.boolean({ error: 'issueInitialLink must be a boolean' }).optional(),
});

export const updateAffiliateBody = z.object({
  name: z.string({ error: 'name must be a string' }).optional(),
  commissionRate: z.number({ error: 'commissionRate must be a number' }).optional(),
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
});

export const affiliateClickBody = z.object({
  code: z.string({ error: 'code is required' }).min(1, { error: 'code is required' }),
  url: z.string().nullable().optional(),
});

const pointRequired = 'name and eventType are required';
export const createPointBody = z.object({
  name: z.string({ error: pointRequired }).min(1, { error: pointRequired }),
  eventType: z.string({ error: pointRequired }).min(1, { error: pointRequired }),
  value: z.number({ error: 'value must be a number' }).nullable().optional(),
});

const trackRequired = 'conversionPointId and friendId are required';
export const trackBody = z.object({
  conversionPointId: z.string({ error: trackRequired }).min(1, { error: trackRequired }),
  friendId: z.string({ error: trackRequired }).min(1, { error: trackRequired }),
  userId: z.string().nullable().optional(),
  affiliateCode: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown(), { error: 'metadata must be an object' }).nullable().optional(),
});

export const approvalBody = z.object({
  status: z.enum(['approved', 'rejected'], { error: 'status must be approved or rejected' }),
});

/**
 * 本文を JSON のオブジェクトとして読む。読めなければ空のオブジェクト。
 * 壊れた本文は必須の欄の 400 になる。
 */
export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => ({}));
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
