// /admin/webhooks の読み取りと、画面の action が使う入力の整え方・日本語の文。
// 受信と送信の Webhook の処理そのものは ./index.ts（/api/webhooks と同じ関数）。
import { listIncomingWebhooks, listOutgoingWebhooks } from './index';

/** 受信の受け口の URL。画面を配信している Worker の origin で組む */
export function incomingReceiveUrl(origin: string, id: string): string {
  return `${origin.replace(/\/+$/, '')}/api/webhooks/incoming/${encodeURIComponent(id)}/receive`;
}

export interface IncomingWebhookView {
  id: string;
  name: string;
  sourceType: string;
  /** 設定済みか。シークレットそのものは画面に返さない */
  hasSecret: boolean;
  isActive: boolean;
  createdAt: string;
  receiveUrl: string;
}

export interface OutgoingWebhookView {
  id: string;
  name: string;
  url: string;
  /** https:// で始まる URL か。そうでない行は有効にできない */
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

/** 受信と送信の一覧を並べて読む。アカウントでは絞らない（全アカウント共通） */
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

/** 「friend.added, message.received」のようなカンマ区切り（全角の読点も可）を配列にする。重複と空は除く。`*` はすべて */
export function parseEventTypeList(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[,、，\n]/)) {
    const value = part.trim();
    if (value) seen.add(value);
  }
  return [...seen];
}

/** src/server/webhooks の ApiError の文（前方一致）から、画面に出す日本語の文へ。具体的なものを先に並べる */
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
