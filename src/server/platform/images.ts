// 画像（R2 のバインディング IMAGES）。
// 同じバケットにリッチメニューの画像（`rich-menus/…`）とウェビナーの動画（`<prefix>/…`）も入っているので、
// このファイルが扱うのは直下の `{uuid}.{ext}` だけ。`/` か `\` を含む key は、取得も削除も断る
// （`%2F` で他の領域のオブジェクトを消させないため、削除も同じ検査を通す）。
import { ApiError } from '../http';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const IMAGE_NOT_FOUND = 'Image not found';

export interface UploadedImage {
  id: string;
  key: string;
  url: string;
  mimeType: string;
  size: number;
}

/** 公開の URL で扱える key か。直下の key だけを通す */
export function isServableImageKey(key: string): boolean {
  return key.length > 0 && !key.includes('/') && !key.includes('\\');
}

function decodeBase64(value: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new ApiError(400, 'data (base64) is required');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * アップロードの本文を読む。JSON なら `{ data, mimeType?, filename? }`（data は base64。
 * `data:<mime>;base64,` の前置きがあれば mime もそこから取る）。それ以外は生のバイナリで、mime は Content-Type。
 */
export async function readImageUpload(req: Request): Promise<{ data: Uint8Array; mimeType: string; filename?: string }> {
  const contentType = req.headers.get('content-type') ?? '';
  const declaredLength = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES * 2) {
    // base64 は約 4/3 倍になる。明らかに大きいものは読まずに断る
    throw new ApiError(400, 'Image too large (max 10MB)');
  }

  if (contentType.includes('application/json')) {
    let body: { data?: unknown; mimeType?: unknown; filename?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      throw new ApiError(400, 'Invalid JSON body');
    }
    if (typeof body?.data !== 'string' || body.data === '') throw new ApiError(400, 'data (base64) is required');
    let base64 = body.data;
    let mimeType: string | undefined;
    const match = /^data:([^;]+);base64,(.+)$/s.exec(base64);
    if (match) {
      mimeType = match[1];
      base64 = match[2]!;
    }
    mimeType ??= typeof body.mimeType === 'string' ? body.mimeType : 'image/png';
    return {
      data: decodeBase64(base64),
      mimeType,
      filename: typeof body.filename === 'string' ? body.filename : undefined,
    };
  }

  return { data: new Uint8Array(await req.arrayBuffer()), mimeType: contentType.split(';')[0]!.trim() || 'image/png' };
}

/** R2 に上げる。key は `{uuid}.{png|jpg|gif|webp}`、URL は `{WORKER_URL か要求の origin}/images/{key}` */
export async function uploadImage(
  bucket: R2Bucket,
  input: { data: Uint8Array; mimeType: string; filename?: string },
  baseUrl: string,
): Promise<UploadedImage> {
  if (input.data.byteLength > MAX_IMAGE_BYTES) throw new ApiError(400, 'Image too large (max 10MB)');
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(input.mimeType)) {
    throw new ApiError(400, `Unsupported image type: ${input.mimeType}. Allowed: ${ALLOWED_IMAGE_TYPES.join(', ')}`);
  }
  const subtype = input.mimeType.split('/')[1]!;
  const ext = subtype === 'jpeg' ? 'jpg' : subtype;
  const id = crypto.randomUUID();
  const key = `${id}.${ext}`;
  await bucket.put(key, input.data, {
    httpMetadata: { contentType: input.mimeType },
    customMetadata: { originalFilename: input.filename ?? key },
  });
  return { id, key, url: `${baseUrl.replace(/\/+$/, '')}/images/${key}`, mimeType: input.mimeType, size: input.data.byteLength };
}

/** `GET /images/:key` の応答。無ければ null */
export async function imageResponse(bucket: R2Bucket, key: string): Promise<Response | null> {
  if (!isServableImageKey(key)) return null;
  const object = await bucket.get(key);
  if (!object) return null;
  const headers = new Headers();
  headers.set('Content-Type', object.httpMetadata?.contentType || 'image/png');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('ETag', object.etag);
  // 上げられたファイルを HTML などとして解釈させない。<img> の表示はそのまま
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(object.body, { headers });
}

/** 削除する。存在しなくても成功。直下でない key は 404 */
export async function deleteImage(bucket: R2Bucket, key: string): Promise<void> {
  if (!isServableImageKey(key)) throw new ApiError(404, IMAGE_NOT_FOUND);
  await bucket.delete(key);
}
