// テキスト以外の受信メッセージを messages_log の content にする。
// - ラベル（`[スタンプ]`・`[画像]` など）が基本
// - スタンプは表示用の JSON（line-harness-oss と同じ形。管理画面の履歴が読む）
// - 画像は LINE の Content API から取り、R2 の IMAGES に置いて `{ originalContentUrl, previewImageUrl }` の JSON。
//   失敗したらラベルのまま
import type { LineClient } from '../line/client';
import type { EventMessage } from '../line/types';

export const STICKER_FALLBACK = '[スタンプ]';

/** 受け取ったメッセージのうち、ここで読む項目（LINE は将来の型も送るので緩く持つ） */
export type IncomingNonText = Exclude<EventMessage, { type: 'text' }> | { type: string; id: string; [key: string]: unknown };

export function nonTextLabel(message: IncomingNonText): string {
  const m = message as { type: string; fileName?: unknown; title?: unknown };
  switch (m.type) {
    case 'sticker':
      return STICKER_FALLBACK;
    case 'image':
      return '[画像]';
    case 'audio':
      return '[音声]';
    case 'video':
      return '[動画]';
    case 'file':
      return typeof m.fileName === 'string' && m.fileName ? `[ファイル: ${m.fileName}]` : '[ファイル]';
    case 'location':
      return typeof m.title === 'string' && m.title ? `[位置情報: ${m.title}]` : '[位置情報]';
    default:
      return `[${m.type}]`;
  }
}

function optionalString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function lineStickerUrl(stickerId: string): string {
  return `https://stickershop.line-scdn.net/stickershop/v1/sticker/${encodeURIComponent(stickerId)}/iPhone/sticker@2x.png`;
}

/** スタンプの表示用の JSON。stickerId が無ければ null */
export function stickerContent(message: Record<string, unknown>) {
  const stickerId = optionalString(message.stickerId ?? message.sticker_id);
  if (!stickerId) return null;
  const packageId = optionalString(message.packageId ?? message.package_id);
  const stickerResourceType = optionalString(message.stickerResourceType ?? message.sticker_resource_type);
  return {
    type: 'sticker' as const,
    ...(packageId ? { packageId } : {}),
    stickerId,
    ...(stickerResourceType ? { stickerResourceType } : {}),
    stickerUrl: lineStickerUrl(stickerId),
    fallback: STICKER_FALLBACK,
  };
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/** R2 の IMAGES のうち、使う範囲 */
export interface ImageBucket {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}

export interface StoreIncomingImageInput {
  client: LineClient;
  bucket: ImageBucket;
  /** `/images/<key>` の土台（末尾の `/` は外す） */
  workerUrl: string;
  /** キーに入れるアカウント。分からなければ `unknown` */
  accountId: string | null;
  messageId: string;
}

/** 画像を R2 に置き、参照の URL を返す。どこかで失敗したら null（呼び出し側はラベルを使う） */
export async function storeIncomingImage(
  input: StoreIncomingImageInput,
): Promise<{ originalContentUrl: string; previewImageUrl: string } | null> {
  try {
    const res = await input.client.getMessageContent(input.messageId);
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    const ext = IMAGE_EXTENSIONS[contentType];
    if (!ext) {
      await res.body?.cancel();
      console.error('[webhook] incoming image has an unsupported content-type', contentType);
      return null;
    }
    // キーに `/` などを入れない（/images/:key は `/` を含む key を拒む）
    const account = (input.accountId ?? 'unknown').replace(/[^a-zA-Z0-9-]/g, '_');
    const message = input.messageId.replace(/[^a-zA-Z0-9-]/g, '_');
    const key = `incoming-${account}-${message}.${ext}`;
    await input.bucket.put(key, await res.arrayBuffer(), { httpMetadata: { contentType } });
    const url = `${input.workerUrl.replace(/\/$/, '')}/images/${key}`;
    return { originalContentUrl: url, previewImageUrl: url };
  } catch (error) {
    console.error('[webhook] incoming image could not be stored', error);
    return null;
  }
}
