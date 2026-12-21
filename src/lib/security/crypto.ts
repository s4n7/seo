import crypto from 'crypto';

/**
 * AES-256-GCM encryption for OAuth tokens stored in the integrations table.
 * Key derived from APP_ENCRYPTION_KEY (never leaves the server).
 */
const ALGO = 'aes-256-gcm';

function getKey(): Buffer | null {
  const secret = process.env.APP_ENCRYPTION_KEY;
  if (!secret) return null;
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptionAvailable(): boolean {
  return getKey() !== null;
}

export function encryptSecret(plain: string): string {
  const key = getKey();
  if (!key) throw new Error('APP_ENCRYPTION_KEY is not configured');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(payload: string): string | null {
  const key = getKey();
  if (!key) return null;
  const parts = payload.split(':');
  if (parts.length !== 5 || parts[0] !== 'enc' || parts[1] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const data = Buffer.from(parts[4], 'base64');
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function isEncrypted(payload: string): boolean {
  return payload.startsWith('enc:v1:');
}

/** Never return OAuth tokens to the client; return a masked hint instead. */
export function maskSecret(payload: string): string {
  if (isEncrypted(payload)) return '••••• (encrypted)';
  if (payload.length <= 8) return '•••••';
  return `${payload.slice(0, 4)}•••••`;
}
