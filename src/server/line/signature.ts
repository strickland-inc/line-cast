// Webhook の署名（x-line-signature）。本文の HMAC-SHA256 を base64 にしたもの。
// 鍵はチャネルシークレット。本文は JSON.parse する前の、受け取ったままの文字列で計算する。

export const LINE_SIGNATURE_HEADER = 'x-line-signature';

export async function computeLineSignature(channelSecret: string, body: string | Uint8Array): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(channelSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = typeof body === 'string' ? encoder.encode(body) : body;
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, data as BufferSource));
  let binary = '';
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 署名が合うか。比較は時間が一定。署名が無いか空なら false */
export async function verifyLineSignature(
  channelSecret: string,
  body: string | Uint8Array,
  signature: string | null | undefined,
): Promise<boolean> {
  if (!signature || !channelSecret) return false;
  const expected = await computeLineSignature(channelSecret, body);
  return constantTimeEqual(expected, signature);
}

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ (y[i] ?? 0);
  return diff === 0;
}
