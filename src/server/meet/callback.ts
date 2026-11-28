// POST /api/meet-callback（Meet Harness がヒアリングの完了を知らせる）。
// ヘッダ `X-Meet-Callback-Secret` を env MEET_CALLBACK_SECRET と時間一定で比べる。env が無ければ常に 401。
// 認証が無いと、line_user_id を知っていれば誰でも friends.metadata を書き換えて Flex を送らせられるため。
import { env } from 'void/env';
import { getFriendByLineUserId, mergeFriendMetadata, type FriendRow } from '../friends';
import { resolveSenderForFriend, sendAndLog, type FlexContainer } from '../line';

export const MEET_CALLBACK_SECRET_HEADER = 'X-Meet-Callback-Secret';

/** 共有秘密の照合。長さも含めて、どこで違っても同じ手間で比べる */
export async function verifyMeetCallbackSecret(given: string | undefined | null): Promise<boolean> {
  const expected = env.MEET_CALLBACK_SECRET?.trim();
  if (!expected || !given) return false;
  // 長さの違いを漏らさないよう、両方を SHA-256 にしてから比べる
  const digest = async (v: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export interface MeetTranscript {
  question_text?: string;
  transcript: string;
}

export interface MeetCallbackBody {
  session_id?: unknown;
  scenario_id?: unknown;
  line_user_id?: unknown;
  status?: unknown;
  context?: unknown;
  transcripts?: unknown;
  requirements_doc?: unknown;
  completed_at?: unknown;
}

export type MeetCallbackResult =
  | { ok: true }
  | { ok: false; status: 400 | 404; error: string };

function toTranscripts(value: unknown): MeetTranscript[] | null {
  if (!Array.isArray(value)) return null;
  const out: MeetTranscript[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const t = item as Record<string, unknown>;
    if (typeof t.transcript !== 'string') return null;
    out.push({ transcript: t.transcript, ...(typeof t.question_text === 'string' ? { question_text: t.question_text } : {}) });
  }
  return out;
}

/** ヒアリング完了の Flex（要件定義書は 1000 字で切る） */
export function buildHearingFlex(friend: Pick<FriendRow, 'displayName'>, transcripts: MeetTranscript[], requirementsDoc: string | undefined): FlexContainer {
  return {
    type: 'bubble',
    size: 'giga',
    header: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: 'ヒアリング完了', size: 'lg', weight: 'bold', color: '#1e293b' },
        { type: 'text', text: `${friend.displayName || ''}さん`, size: 'xs', color: '#64748b', margin: 'sm' },
      ],
      paddingAll: '20px',
      backgroundColor: '#f0f9ff',
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        ...transcripts.map((t) => ({
          type: 'box',
          layout: 'vertical',
          margin: 'md',
          contents: [
            { type: 'text', text: t.question_text || 'Q', size: 'xxs', color: '#64748b' },
            { type: 'text', text: t.transcript, size: 'sm', color: '#1e293b', wrap: true },
          ],
        })),
        { type: 'separator', margin: 'lg' },
        ...(requirementsDoc
          ? [
              { type: 'text', text: '要件定義書', size: 'sm', weight: 'bold', color: '#1e293b', margin: 'lg' },
              { type: 'text', text: requirementsDoc.slice(0, 1000), size: 'xs', color: '#334155', wrap: true, margin: 'sm' },
            ]
          : []),
      ],
      paddingAll: '20px',
    },
  };
}

/**
 * 友だちに結果を送り、metadata.meet_hearing に保存する。どちらの失敗も記録だけして成功を返す。
 * 友だちは line_user_id だけで引く（アカウントで絞らない）。
 */
export async function handleMeetCallback(body: MeetCallbackBody): Promise<MeetCallbackResult> {
  if (typeof body.line_user_id !== 'string' || !body.line_user_id) return { ok: false, status: 400, error: 'line_user_id required' };
  // transcripts が無くても例外にせず 400 で返す
  const transcripts = toTranscripts(body.transcripts);
  if (!transcripts) return { ok: false, status: 400, error: 'transcripts required' };
  const friend = await getFriendByLineUserId(body.line_user_id);
  if (!friend) return { ok: false, status: 404, error: 'friend not found' };
  const requirementsDoc = typeof body.requirements_doc === 'string' ? body.requirements_doc : undefined;

  try {
    const sender = await resolveSenderForFriend(friend);
    await sendAndLog(
      sender.client,
      {
        type: 'push',
        to: { friendId: friend.id, lineUserId: friend.lineUserId },
        messages: [{ type: 'flex', altText: 'ヒアリング結果', contents: buildHearingFlex(friend, transcripts, requirementsDoc) }],
      },
      { source: 'meet', lineAccountId: sender.lineAccountId },
    );
  } catch (error) {
    console.error('[meet] callback message failed', error);
  }

  try {
    await mergeFriendMetadata(friend.id, {
      meet_hearing: {
        session_id: body.session_id,
        status: body.status,
        context: body.context,
        transcripts: body.transcripts,
        requirements_doc: body.requirements_doc,
        completed_at: body.completed_at,
      },
    });
  } catch (error) {
    console.error('[meet] saving meet_hearing failed', error);
  }
  return { ok: true };
}
