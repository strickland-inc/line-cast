// POST /webhook の受付。
// - 署名が無い・形が違う・合わないときは 401（200 で捨てると、設定の誤りに気づけない）
// - アカウントは `destination` で決め、そのアカウントのシークレットで確かめる（verify.ts）
// - `webhookEventId` で重複を除く（dedup.ts）
// 応答の形は `{status}`（line-harness-oss と同じ）。大きすぎる本文は 413、確かめられた要求は 200 `{status:'ok'}`。
// イベントは配列の順に1件ずつ、応答を返したあとで処理する（LINE は 1 秒ほどで応答を求める）。
import type { WebhookBody, WebhookEvent } from '../line/types';
import { claimWebhookEvent } from './dedup';
import { handleWebhookEvent, type InboundContext } from './events';
import { isWellFormedSignature, resolveWebhookSender } from './verify';

/** 本文の上限。署名を確かめる前の大きな本文で Worker を潰されないため（1 MiB） */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

export interface WebhookReceipt {
  status: 200 | 400 | 401 | 413;
  body: { status: string };
  /** 応答のあとで走らせる処理（waitUntil に渡す） */
  task?: Promise<void>;
}

export interface ReceiveWebhookInput {
  /** Content-Length ヘッダの値 */
  contentLength: string | undefined;
  /** 本文を読む。Content-Length で断ったときは読まない */
  readBody: () => Promise<string>;
  signature: string | undefined;
  /** イベントの処理に渡すもの（client と lineAccountId は署名を確かめたあとで決める） */
  context: Omit<InboundContext, 'client' | 'lineAccountId'>;
}

function parseBody(raw: string): WebhookBody | null {
  try {
    const parsed = JSON.parse(raw) as Partial<WebhookBody> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.events)) return null;
    return { destination: typeof parsed.destination === 'string' ? parsed.destination : '', events: parsed.events };
  } catch {
    return null;
  }
}

export async function receiveWebhook(input: ReceiveWebhookInput): Promise<WebhookReceipt> {
  const declared = input.contentLength ? Number.parseInt(input.contentLength, 10) : Number.NaN;
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BODY_BYTES) return { status: 413, body: { status: 'too_large' } };

  if (!isWellFormedSignature(input.signature)) return { status: 401, body: { status: 'invalid_signature' } };

  const raw = await input.readBody();
  // Content-Length が無いか偽りのとき。UTF-16 の長さでなくバイト数で見る（日本語で上限を抜けないため）
  if (new TextEncoder().encode(raw).byteLength > MAX_WEBHOOK_BODY_BYTES) return { status: 413, body: { status: 'too_large' } };

  // destination を読むために先に JSON にする。ここでは何も書かない
  const body = parseBody(raw);
  if (!body) return { status: 400, body: { status: 'invalid_body' } };

  const sender = await resolveWebhookSender(raw, input.signature, body.destination || null);
  if (!sender) {
    console.error('[webhook] invalid LINE signature');
    return { status: 401, body: { status: 'invalid_signature' } };
  }

  const context: InboundContext = { ...input.context, client: sender.client, lineAccountId: sender.lineAccountId };
  return { status: 200, body: { status: 'ok' }, task: processEvents(context, body.events) };
}

/** 配列の順に1件ずつ処理する。1件の失敗は記録して次へ進む */
export async function processEvents(context: InboundContext, events: WebhookEvent[]): Promise<void> {
  for (const event of events) {
    try {
      if (event.webhookEventId && !(await claimWebhookEvent(event.webhookEventId, { lineAccountId: context.lineAccountId }))) {
        console.log(`[webhook] duplicate event skipped ${event.webhookEventId}`);
        continue;
      }
      await handleWebhookEvent(context, event);
    } catch (error) {
      console.error('[webhook] event handling failed', error);
    }
  }
}
