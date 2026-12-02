export const ENCRYPTED_PREFIX = 'enc:v1:';

export class TokenEncryptionUnavailableError extends Error {
  constructor(message = 'token_encryption_not_configured') {
    super(message);
    this.name = 'TokenEncryptionUnavailableError';
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

const keyCache = new Map<string, Promise<CryptoKey>>();

async function importKey(secret: string): Promise<CryptoKey> {
  let cached = keyCache.get(secret);
  if (!cached) {
    cached = (async () => {
      let raw: Uint8Array | null = null;
      try {
        const decoded = fromBase64Url(secret.trim());
        if (decoded.length === 32) raw = decoded;
      } catch {
        raw = null;
      }
      raw ??= new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
      return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    })();
    keyCache.set(secret, cached);
  }
  return cached;
}

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

export async function encryptToken(plain: string | null | undefined, secret: string | undefined): Promise<string | null> {
  if (plain === null || plain === undefined || plain === '') return plain === '' ? '' : null;
  if (isEncryptedToken(plain)) return plain;
  if (!secret?.trim()) throw new TokenEncryptionUnavailableError();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importKey(secret);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)),
  );
  return `${ENCRYPTED_PREFIX}${toBase64Url(iv)}.${toBase64Url(cipher)}`;
}

export async function decryptToken(stored: string | null | undefined, secret: string | undefined): Promise<string | null> {
  if (stored === null || stored === undefined) return null;
  if (!isEncryptedToken(stored)) return stored;
  if (!secret?.trim()) throw new TokenEncryptionUnavailableError('token_encryption_key_missing_for_read');
  const [ivPart, cipherPart, extra] = stored.slice(ENCRYPTED_PREFIX.length).split('.');
  if (!ivPart || !cipherPart || extra !== undefined) throw new Error('token_decrypt_failed');
  try {
    const key = await importKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(ivPart) as BufferSource },
      key,
      fromBase64Url(cipherPart) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('token_decrypt_failed');
  }
}
