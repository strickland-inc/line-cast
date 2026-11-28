// `GET /api/qr` の QR 画像。Worker の中で作り、外部の QR サービスへ URL を渡さない。
import { encodeQrText, QrDataTooLongError } from './encoder';
import { qrToPng } from './png';

export * from './encoder';
export { qrToPng } from './png';

export const DEFAULT_QR_SIZE = '240x240';
const MIN_PIXELS = 50;
const MAX_PIXELS = 1000;

/** `240x240` か `240` を読む。縦横が違えば小さい方。読めなければ 240、範囲の外は端に寄せる */
export function parseQrSize(raw: string | undefined): number {
  const match = (raw ?? DEFAULT_QR_SIZE).match(/^\s*(\d{1,5})(?:\s*x\s*(\d{1,5}))?\s*$/i);
  const w = match ? Number(match[1]) : 240;
  const h = match?.[2] ? Number(match[2]) : w;
  return Math.min(MAX_PIXELS, Math.max(MIN_PIXELS, Math.min(w, h)));
}

export type QrImageResult = { ok: true; png: Uint8Array } | { ok: false; reason: 'too_long' };

export async function renderQrPng(data: string, size: string | undefined): Promise<QrImageResult> {
  try {
    return { ok: true, png: await qrToPng(encodeQrText(data, { ecl: 'M' }), parseQrSize(size)) };
  } catch (error) {
    if (error instanceof QrDataTooLongError) return { ok: false, reason: 'too_long' };
    throw error;
  }
}
