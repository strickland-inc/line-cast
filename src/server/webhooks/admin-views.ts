import { listIncomingWebhooks, listOutgoingWebhooks } from './index';

export function incomingReceiveUrl(origin: string, id: string): string {
  return `${origin.replace(/\/+$/, '')}/api/webhooks/incoming/${encodeURIComponent(id)}/receive`;
}

export interface IncomingWebhookView {
  id: string;
  name: string;
  sourceType: string;
  hasSecret: boolean;
  isActive: boolean;
  createdAt: string;
  receiveUrl: string;
}

export interface OutgoingWebhookView {
  id: string;
  name: string;
  url: string;
  urlIsHttps: boolean;
  eventTypes: string[];
  hasSecret: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface WebhookAdminView {
  incoming: IncomingWebhookView[];
  outgoing: OutgoingWebhookView[];
}

export const EMPTY_WEBHOOK_VIEW: WebhookAdminView = { incoming: [], outgoing: [] };

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function loadWebhookAdminView(origin: string): Promise<WebhookAdminView> {
  const [incoming, outgoing] = await Promise.all([listIncomingWebhooks(), listOutgoingWebhooks()]);
  return {
    incoming: incoming.map((row) => ({
      id: row.id,
      name: row.name,
      sourceType: row.sourceType,
      hasSecret: row.hasSecret,
      isActive: row.isActive,
      createdAt: row.createdAt,
      receiveUrl: incomingReceiveUrl(origin, row.id),
    })),
    outgoing: outgoing.map((row) => ({
      id: row.id,
      name: row.name,
      url: row.url,
      urlIsHttps: isHttps(row.url),
      eventTypes: row.eventTypes,
      hasSecret: row.hasSecret,
      isActive: row.isActive,
      createdAt: row.createdAt,
    })),
  };
}

export function parseEventTypeList(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[,、，\n]/)) {
    const value = part.trim();
    if (value) seen.add(value);
  }
  return [...seen];
}

export const WEBHOOK_MESSAGES: Record<string, string> = {
  'Cannot activate webhook: url': 'URL が https:// で始まっていないため、有効にできません。https:// の完全な URL で作り直してください。',
  'Cannot activate webhook': 'シークレットが未設定のため、有効にできません。先にシークレットを設定してください。',
  'secret must be at least': 'シークレットは32文字以上で入力してください。',
  'url must use https': 'URL は https:// で始まる完全な URL で入力してください。',
  'url must be a valid': 'URL は https:// で始まる完全な URL で入力してください。',
  'url is required': 'URL を入力してください。',
  'name is required': '名前を入力してください。',
  'eventTypes must be': 'イベントタイプの形が正しくありません。',
  'Not found': 'Webhook が見つかりません。画面を読み込み直してください。',
};
