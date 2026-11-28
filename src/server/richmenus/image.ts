// リッチメニュー画像の検査。LINE の規定（PNG か JPEG、1MB 以下、2500x1686 か 2500x843）に合うかを、
// ファイルの先頭のヘッダだけを読んで確かめる（外部のライブラリを使わない）。

export type RichMenuSize = 'large' | 'compact';

export const RICH_MENU_DIMENSIONS: Record<RichMenuSize, { width: number; height: number }> = {
  large: { width: 2500, height: 1686 },
  compact: { width: 2500, height: 843 },
};

const MAX_IMAGE_BYTES = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type ImageCheck =
  | { ok: true; size: RichMenuSize; format: 'png' | 'jpeg' }
  | { ok: false; error: string };

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

function u16(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 8) | bytes[at + 1]!) >>> 0;
}

/** 形式と寸法。読めなければ null */
export function readImageDimensions(bytes: Uint8Array): { format: 'png' | 'jpeg'; width: number; height: number } | null {
  if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    // 最初のチャンクは IHDR。幅と高さは 16〜23 バイト目
    if (bytes.length < 24) return null;
    return { format: 'png', width: u32(bytes, 16), height: u32(bytes, 20) };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    // JPEG のセグメントをたどり、SOF0 か SOF2 の寸法を読む
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        return { format: 'jpeg', height: u16(bytes, i + 5), width: u16(bytes, i + 7) };
      }
      const length = u16(bytes, i + 2);
      if (length < 2) return null;
      i += 2 + length;
    }
  }
  return null;
}

export function checkRichMenuImage(bytes: Uint8Array): ImageCheck {
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, error: `file size ${bytes.byteLength} exceeds 1MB limit` };
  }
  const meta = readImageDimensions(bytes);
  if (!meta) return { ok: false, error: 'unrecognized image format (PNG or JPEG only)' };
  for (const size of ['large', 'compact'] as const) {
    const dims = RICH_MENU_DIMENSIONS[size];
    if (meta.width === dims.width && meta.height === dims.height) return { ok: true, size, format: meta.format };
  }
  return {
    ok: false,
    error: `dimensions ${meta.width}x${meta.height} are not supported (need 2500x1686 or 2500x843)`,
  };
}

/** LINE 側のメニューの寸法から size を決める。対応外なら null */
export function sizeFromDimensions(width: number, height: number): RichMenuSize | null {
  for (const size of ['large', 'compact'] as const) {
    const dims = RICH_MENU_DIMENSIONS[size];
    if (width === dims.width && height === dims.height) return size;
  }
  return null;
}
