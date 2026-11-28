// 友だち1件、metadata、メッセージ履歴と1対1の送信、マイル。
import { formSubmissions, forms, messagesLog } from '@schema';
import { and, db, desc, eq, isNull, ne, or, sql } from 'void/db';
import { env } from 'void/env';
import { z } from 'zod';
import { getFriendById, serializeFriend, type FriendRow } from '../friends/friends';
import { mergeFriendMetadata } from '../friends/metadata';
import { ApiError } from '../http';
import { resolveSenderForFriend } from '../line/accounts';
import { sendAndLog } from '../line/send';
import { buildMessage } from '../messages/build';
import { appendFriendToTrackedLinks, autoTrackContent } from '../messages/tracking';
import { DEFAULT_MILEAGE_PROGRAM_ID, ensureBuiltInProgram } from '../mileage/events';
import { getFriendTags, serializeTag } from '../tags/tags';

export async function requireFriend(id: string): Promise<FriendRow> {
  const friend = await getFriendById(id);
  if (!friend) throw new ApiError(404, 'Friend not found');
  return friend;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** `GET /api/friends/:id`。タグ（名前の順）と直近 10 件のフォームの回答つき */
export async function getFriendDetail(id: string) {
  const friend = await requireFriend(id);
  const [tags, submissions] = await Promise.all([
    getFriendTags(id),
    db
      .select({
        id: formSubmissions.id,
        formId: formSubmissions.formId,
        formName: forms.name,
        fields: forms.fields,
        data: formSubmissions.data,
        createdAt: formSubmissions.createdAt,
      })
      .from(formSubmissions)
      .innerJoin(forms, eq(forms.id, formSubmissions.formId))
      .where(eq(formSubmissions.friendId, id))
      .orderBy(desc(formSubmissions.createdAt))
      .limit(10),
  ]);
  return {
    ...serializeFriend(friend),
    tags: tags.map(serializeTag),
    formSubmissions: submissions.map((s) => ({
      id: s.id,
      formId: s.formId,
      formName: s.formName,
      fields: parseJson<unknown[]>(s.fields, []),
      data: parseJson<Record<string, unknown>>(s.data, {}),
      createdAt: s.createdAt,
    })),
  };
}

/** metadata に浅くマージする。値が null の項目は消す */
export async function updateFriendMetadata(id: string, patch: Record<string, unknown>) {
  const updated = await mergeFriendMetadata(id, patch, { nullDeletes: true });
  if (!updated) throw new ApiError(404, 'Friend not found');
  return { ...serializeFriend(updated), tags: (await getFriendTags(id)).map(serializeTag) };
}

/** 新しい 200 件を古い順に（test 配信を除く）。友だちが居なくても空の配列 */
export async function listFriendMessages(friendId: string) {
  const rows = await db
    .select({
      id: messagesLog.id,
      direction: messagesLog.direction,
      messageType: messagesLog.messageType,
      content: messagesLog.content,
      createdAt: messagesLog.createdAt,
    })
    .from(messagesLog)
    .where(and(eq(messagesLog.friendId, friendId), or(isNull(messagesLog.deliveryType), ne(messagesLog.deliveryType, 'test'))))
    .orderBy(desc(messagesLog.createdAt))
    .limit(200);
  return rows.reverse();
}

export const sendFriendMessageBody = z.object(
  {
    content: z.string({ error: 'content is required' }).min(1, { error: 'content is required' }),
    messageType: z.string({ error: 'messageType must be a string' }).optional(),
    altText: z.string({ error: 'altText must be a string' }).optional(),
    trackLinks: z.boolean({ error: 'trackLinks must be a boolean' }).optional(),
  },
  { error: 'content is required' },
);

/**
 * 1対1の送信。URL を計測リンクにし（`trackLinks: false` で止める）、`/t` に友だちの印を付けて push する。
 * 送信元は友だちのアカウント。割り当てたアカウントが無効かトークンが空なら LineSenderError で止める。
 * 記録は sendAndLog が、送った本文で `source='manual'`・`line_account_id` つきで残す。
 */
export async function sendFriendMessage(friendId: string, body: z.infer<typeof sendFriendMessageBody>, requestOrigin: string) {
  const friend = await requireFriend(friendId);
  const sender = await resolveSenderForFriend(friend);
  const messageType = body.messageType ?? 'text';
  const workerUrl = env.WORKER_URL?.trim() || requestOrigin;
  let tracked = { messageType, content: body.content };
  if (body.trackLinks !== false) {
    tracked = await autoTrackContent(messageType, body.content, workerUrl, { lineAccountId: sender.lineAccountId });
  }
  tracked = { ...tracked, content: await appendFriendToTrackedLinks(tracked.content, workerUrl, friend.id) };
  const message = buildMessage(tracked.messageType, tracked.content, body.altText);
  const result = await sendAndLog(
    sender.client,
    { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [message] },
    { source: 'manual', lineAccountId: sender.lineAccountId },
  );
  return { messageId: result.logIds[0] ?? null };
}

// ─── マイル ───────────────────────────────────────────────────────────────

/** friends.user_id があれば、同じ人の別アカウントの行と users 宛ての分も含める */
const WALLET_SCOPE = sql.raw(`(
  ml.beneficiary_friend_id = identity.friend_id
  OR (identity.user_id IS NOT NULL AND (
    ml.beneficiary_user_id = identity.user_id
    OR ml.beneficiary_friend_id IN (SELECT linked.id FROM friends linked WHERE linked.user_id = identity.user_id)
  ))
)`);

export function readMileageLimit(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? Math.min(100, Math.max(1, n)) : 10;
}

/** `GET /api/friends/:id/mileage` の data（残高と直近の履歴） */
export async function getFriendMileage(friendId: string, limit: number) {
  await requireFriend(friendId);
  const programId = DEFAULT_MILEAGE_PROGRAM_ID;
  await ensureBuiltInProgram(programId);
  const summary = await db.get<{ program_name: string; available: number; pending: number; lifetime_earned: number; spent: number }>(sql`
    WITH identity AS (SELECT id AS friend_id, user_id FROM friends WHERE id = ${friendId})
    SELECT mp.name AS program_name,
           COALESCE(SUM(CASE WHEN ml.status = 'available' THEN ml.amount ELSE 0 END), 0) AS available,
           COALESCE(SUM(CASE WHEN ml.status = 'pending' THEN ml.amount ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN ml.entry_type = 'grant' AND ml.amount > 0 THEN ml.amount ELSE 0 END), 0) AS lifetime_earned,
           COALESCE(-SUM(CASE WHEN ml.entry_type = 'spend' AND ml.amount < 0 THEN ml.amount ELSE 0 END), 0) AS spent
      FROM mileage_programs mp
      LEFT JOIN identity ON 1 = 1
      LEFT JOIN mileage_ledger ml ON ml.program_id = mp.id AND ${WALLET_SCOPE}
     WHERE mp.id = ${programId}
     GROUP BY mp.id, mp.name`);
  if (!summary) throw new Error(`Mileage program not found: ${programId}`);
  const history = await db.all<{
    id: string;
    entry_type: string;
    status: string;
    amount: number;
    reason: string;
    source: string;
    source_event_id: string | null;
    occurred_at: string;
  }>(sql`
    WITH identity AS (SELECT id AS friend_id, user_id FROM friends WHERE id = ${friendId})
    SELECT ml.id, ml.entry_type, ml.status, ml.amount, ml.reason, ml.source, ml.source_event_id, ml.occurred_at
      FROM mileage_ledger ml
      LEFT JOIN identity ON 1 = 1
     WHERE ml.program_id = ${programId} AND ${WALLET_SCOPE}
     ORDER BY ml.occurred_at DESC, ml.created_at DESC, ml.id DESC
     LIMIT ${limit}`);
  return {
    summary: {
      programId,
      programName: summary.program_name,
      available: Number(summary.available),
      pending: Number(summary.pending),
      lifetimeEarned: Number(summary.lifetime_earned),
      spent: Number(summary.spent),
    },
    history: history.map((h) => ({
      id: h.id,
      entryType: h.entry_type,
      status: h.status,
      amount: h.amount,
      reason: h.reason,
      source: h.source,
      sourceEventId: h.source_event_id,
      occurredAt: h.occurred_at,
    })),
  };
}
