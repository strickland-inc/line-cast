// QR コードを PNG（8 ビットのグレースケール）にする。圧縮は Workers と Node の CompressionStream('deflate')（zlib 形式）。
import type { QrCode } from './encoder';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * 1 辺 `pixels` の正方形の PNG を作る。周りに 4 モジュールの余白（規格の quiet zone）を取り、
 * モジュールの大きさは整数のピクセルにして、余りは四辺に白で振り分ける。
 * `pixels` がモジュール数より小さければ、1 モジュール 1 ピクセルの大きさにする。
 */
export async function qrToPng(qr: QrCode, pixels: number): Promise<Uint8Array> {
  const modulesWithMargin = qr.size + 8;
  const scale = Math.max(1, Math.floor(pixels / modulesWithMargin));
  const side = Math.max(pixels, modulesWithMargin * scale);
  const offset = Math.floor((side - qr.size * scale) / 2);

  const raw = new Uint8Array(side * (side + 1));
  raw.fill(0xff);
  for (let y = 0; y < side; y++) {
    raw[y * (side + 1)] = 0; // フィルタなし
    const my = Math.floor((y - offset) / scale);
    if (y < offset || my >= qr.size) continue;
    const row = qr.modules[my]!;
    for (let x = offset; x < offset + qr.size * scale; x++) {
      if (row[Math.floor((x - offset) / scale)]) raw[y * (side + 1) + 1 + x] = 0;
    }
  }

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, side);
  view.setUint32(4, side);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 0; // グレースケール
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
