// Webhook のシークレットを作る。24 バイトの乱数を base64url にすると 32 文字（サーバーの下限 32 文字を満たす）。
export const SECRET_MIN_LENGTH = 32;

export function generateSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
