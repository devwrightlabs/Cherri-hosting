/**
 * At-rest encryption and proxy-key hashing for per-project Pi credentials.
 *
 * The Pi Platform API key is encrypted with AES-256-GCM before it is stored.
 * The payment-proxy key is stored only as a SHA-256 hash. Neither value is
 * ever written into IPFS files or returned on project GET.
 */

import crypto from 'crypto';

const ENC_ALGO = 'aes-256-gcm';

export class ProxySecretsUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProxySecretsUnavailableError';
  }
}

function encryptionKey(): Buffer {
  const raw =
    process.env.PI_PROXY_ENCRYPTION_KEY?.trim() ||
    process.env.SNAPSHOT_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim();
  if (!raw) {
    throw new ProxySecretsUnavailableError(
      'Pi payment proxy secrets are not configured (set PI_PROXY_ENCRYPTION_KEY).',
    );
  }
  return crypto.scryptSync(raw, 'cherri-pi-proxy-v1', 32);
}

export function encryptProjectApiKey(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENC_ALGO, encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

export function decryptProjectApiKey(encoded: string): string {
  const buf = Buffer.from(encoded, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  const decipher = crypto.createDecipheriv(ENC_ALGO, encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

export function hashProxyKey(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function generateProxyKey(): string {
  return `chk_${crypto.randomBytes(24).toString('base64url')}`;
}

export function proxyKeyMatches(raw: string, storedHash: string): boolean {
  const incoming = Buffer.from(hashProxyKey(raw), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  if (incoming.length !== stored.length) return false;
  return crypto.timingSafeEqual(incoming, stored);
}
