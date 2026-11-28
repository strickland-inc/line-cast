// HLS の動画。R2 のバインディング IMAGES の `webinars/<slug>/<revision>/…` に置く。
// - アップロード（PUT /api/webinars/:id/assets/:revision/*）: 1 要求で 1 ファイル、.m3u8 と .ts だけ、20 MiB まで。
//   公開中のリビジョンには書かない（再生中の人のファイルを上書きしない）
// - 公開（POST /api/webinars/:id/video）: master → variant → セグメントが全部そろっているかを確かめてから video_prefix を切り替える
// - 配信（GET /webinar-assets/:token/:slug/*）: URL のトークン（token.ts）を確かめて R2 から返す。Range には対応しない
import { ApiError } from '../http';
import { getWebinarById, getWebinarBySlug, updateWebinarRow } from './repo';
import { verifyWebinarToken } from './token';

const UPLOADABLE_EXTENSIONS = ['.m3u8', '.ts'];
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  m3u8: 'application/vnd.apple.mpegurl',
  ts: 'video/mp2t',
  m4s: 'video/iso.segment',
  mp4: 'video/mp4',
  aac: 'audio/aac',
};
const REPLACED_WARNING =
  '現在視聴中の人がいる場合、この切替で新しい動画に切り替わります。再生が途中で乱れたり止まったりすることがあるため、再読み込みが必要になる場合があります。';

/** `%` の壊れた並びでも投げずに元の文字列を返す */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface UploadInput {
  webinarId: string;
  revision: string;
  /** `/assets/<revision>/` より後のパス（デコード前） */
  rawRest: string;
  contentLength: string | undefined;
  readBody: () => Promise<ArrayBuffer>;
}

export async function uploadWebinarAsset(bucket: R2Bucket, input: UploadInput): Promise<{ key: string }> {
  // 数字だけ。`/` や `..` を含むとほかのウェビナーの場所へ書けてしまう
  if (!/^\d+$/.test(input.revision)) throw new ApiError(400, 'revision must be digits');
  const webinar = await getWebinarById(input.webinarId);
  if (!webinar) throw new ApiError(404, 'webinar not found');
  const prefix = `webinars/${webinar.slug}/${input.revision}`;
  if (webinar.video_prefix === prefix) {
    throw new ApiError(409, 'このリビジョンは現在公開中です。新しいリビジョンでアップロードし直してください。');
  }
  const rest = safeDecode(input.rawRest);
  // 2重にエンコードした `..`（%252e）は1回のデコードでは `%2e` で残るので、`%` が残るものも拒む
  if (!rest || rest.includes('..') || rest.startsWith('/') || rest.includes('%')) throw new ApiError(400, 'bad path');
  if (!UPLOADABLE_EXTENSIONS.some((ext) => rest.endsWith(ext))) throw new ApiError(400, 'only .m3u8 and .ts may be uploaded');
  // 本文を読む前に宣言の大きさで断る
  if (Number(input.contentLength ?? '0') > MAX_ASSET_BYTES) throw new ApiError(413, 'file too large');
  const body = await input.readBody();
  if (body.byteLength > MAX_ASSET_BYTES) throw new ApiError(413, 'file too large');
  const key = `${prefix}/${rest}`;
  await bucket.put(key, body, {
    httpMetadata: { contentType: rest.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' },
  });
  return { key };
}

/** プレイリストの URI（コメントと空行を除いた行。query は R2 のキーに含めない） */
function playlistUris(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => line.split('?')[0]!);
}

async function listKeys(bucket: R2Bucket, prefix: string): Promise<Set<string>> {
  const keys = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list({ prefix, cursor });
    for (const obj of page.objects) keys.add(obj.key);
    if (!page.truncated) return keys;
    cursor = (page as { cursor?: string }).cursor;
  }
}

/** アップロード済みのリビジョンを公開に切り替える。status は変えない */
export async function promoteWebinarVideo(
  bucket: R2Bucket,
  webinarId: string,
  body: Record<string, unknown>,
): Promise<{ videoPrefix: string; warning?: string }> {
  const revision = String(body.revision ?? '');
  if (!/^\d+$/.test(revision)) throw new ApiError(400, 'revision must be digits');
  const durationSeconds = Number(body.durationSeconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new ApiError(400, 'durationSeconds must be a positive number');
  }
  const webinar = await getWebinarById(webinarId);
  if (!webinar) throw new ApiError(404, 'webinar not found');
  const videoPrefix = `webinars/${webinar.slug}/${revision}`;
  const isReplacement = webinar.video_prefix !== null && webinar.video_prefix !== videoPrefix;

  const master = await bucket.get(`${videoPrefix}/master.m3u8`);
  if (!master) throw new ApiError(400, `master.m3u8 not found under ${videoPrefix} — upload is incomplete`);
  const variants = playlistUris(await master.text());
  if (variants.length === 0) {
    throw new ApiError(400, `master.m3u8 under ${videoPrefix} references no variant playlists — upload is incomplete`);
  }
  const keys = await listKeys(bucket, `${videoPrefix}/`);
  for (const variantUri of variants) {
    const variantKey = `${videoPrefix}/${variantUri}`;
    const variant = await bucket.get(variantKey);
    if (!variant) throw new ApiError(400, `variant playlist missing: ${variantKey} — upload is incomplete`);
    const segments = playlistUris(await variant.text());
    // セグメントの URI は variant のディレクトリからの相対
    const variantDir = variantKey.slice(0, variantKey.lastIndexOf('/'));
    if (segments.length === 0) throw new ApiError(400, `${variantKey} references no segments — upload is incomplete`);
    const missing = segments.map((uri) => `${variantDir}/${uri}`).filter((key) => !keys.has(key));
    if (missing.length > 0) {
      throw new ApiError(400, `${variantDir} is missing segments (e.g. ${missing.slice(0, 3).join(', ')}) — upload is incomplete`);
    }
  }
  const updated = await updateWebinarRow(webinarId, { videoPrefix, durationSeconds: Math.floor(durationSeconds) });
  if (!updated) throw new ApiError(404, 'webinar not found');
  return { videoPrefix, ...(isReplacement ? { warning: REPLACED_WARNING } : {}) };
}

/**
 * HLS を返す。トークンは slug と期限だけに署名しているので、ウェビナーの status は見ない。
 * `?at=<秒>` 付きの m3u8 には `#EXT-X-START` を差し込み、master なら variant の URI にも `?at=` を伝える。
 */
export async function serveWebinarAsset(
  bucket: R2Bucket,
  input: { token: string; slug: string; rawRest: string; at: string | undefined; secret: string; now: number },
): Promise<Response> {
  const json = (body: unknown, status: number) => Response.json(body, { status });
  if (!(await verifyWebinarToken(input.secret, input.slug, input.token, input.now))) return json({ error: 'forbidden' }, 403);
  const webinar = await getWebinarBySlug(input.slug);
  if (!webinar || !webinar.video_prefix) return json({ error: 'not_found' }, 404);
  const rest = safeDecode(input.rawRest);
  if (!rest || rest.includes('..') || rest.startsWith('/')) return json({ error: 'bad_path' }, 400);
  const object = await bucket.get(`${webinar.video_prefix}/${rest}`);
  if (!object) return json({ error: 'not_found' }, 404);

  const ext = rest.split('.').pop() ?? '';
  const headers = new Headers({ 'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream' });
  if (ext === 'm3u8' && input.at !== undefined) {
    const at = Math.floor(Number(input.at));
    if (!Number.isFinite(at) || at < 0 || at > webinar.duration_seconds) return json({ error: 'bad_at' }, 400);
    const text = await object.text();
    const isMaster = text.includes('#EXT-X-STREAM-INF');
    const out: string[] = [];
    for (const line of text.split('\n')) {
      out.push(isMaster && line.trim() !== '' && !line.startsWith('#') ? `${line.trim()}${line.includes('?') ? '&' : '?'}at=${at}` : line);
      if (line.startsWith('#EXTM3U')) out.push(`#EXT-X-START:TIME-OFFSET=${at},PRECISE=YES`);
    }
    // 開始位置は見た時刻で変わるのでキャッシュさせない
    headers.set('Cache-Control', 'private, no-store');
    return new Response(out.join('\n'), { headers });
  }
  headers.set('Cache-Control', ext === 'm3u8' ? 'public, max-age=3600' : 'public, max-age=31536000, immutable');
  headers.set('ETag', object.etag);
  return new Response(object.body as ReadableStream, { headers });
}
