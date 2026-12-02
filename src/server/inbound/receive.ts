import type { WebhookBody, WebhookEvent } from '../line/types';
import { claimWebhookEvent } from './dedup';
import { handleWebhookEvent, type InboundContext } from './events';
import { isWellFormedSignature, resolveWebhookSender } from './verify';

export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

export interface WebhookReceipt {
  status: 200 | 400 | 401 | 413;
  body: { status: string };
  task?: Promise<void>;
}

export interface ReceiveWebhookInput {
  contentLength: string | undefined;
  readBody: () => Promise<string>;
  signature: string | undefined;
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
  if (new TextEncoder().encode(raw).byteLength > MAX_WEBHOOK_BODY_BYTES) return { status: 413, body: { status: 'too_large' } };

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
