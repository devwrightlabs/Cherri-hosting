/**
 * AES-256-GCM encryption for per-project environment variables.
 *
 * Ciphertext, IV, and auth tag are stored separately (base64). The 32-byte key
 * comes from ENV_ENCRYPTION_KEY. Production refuses to encrypt or decrypt
 * without a valid key. Outside production a documented fallback is allowed so
 * local/dev/test can run; that fallback is never used when NODE_ENV=production.
 *
 * Secret values must never be logged by callers.
 */
import crypto from 'node:crypto';
import { logger } from '../utils/logger';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const AUTH_TAG_BYTES = 16;

/** Stable, non-secret label used only to derive the non-production fallback key. */
const DEV_FALLBACK_PASSPHRASE = 'cherri-dev-env-encryption-fallback';
const DEV_FALLBACK_SALT = 'cherri-env-kdf-v1';

export class EnvEncryptionConfigError extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = 'EnvEncryptionConfigError';
  }
}

export interface EncryptedPayload {
  encryptedValue: string;
  iv: string;
  authTag: string;
}

let cachedKey: Buffer | null = null;
let warnedFallback = false;

/** Parse ENV_ENCRYPTION_KEY as 64 hex chars or 32-byte base64. */
export function parseEncryptionKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  try {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === KEY_BYTES) return buf;
  } catch {
    // fall through
  }
  throw new EnvEncryptionConfigError(
    'ENV_ENCRYPTION_KEY must be 32 bytes encoded as 64 hex characters or base64.',
  );
}

function deriveDevFallbackKey(): Buffer {
  return crypto.scryptSync(DEV_FALLBACK_PASSPHRASE, DEV_FALLBACK_SALT, KEY_BYTES);
}

/**
 * Resolve the AES-256 key. Throws in production when the dedicated env key is
 * missing or malformed. Outside production, falls back to a derived key and
 * logs a single warning (never the key material).
 */
export function resolveEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;

  const raw = process.env.ENV_ENCRYPTION_KEY?.trim();
  if (raw) {
    cachedKey = parseEncryptionKey(raw);
    return cachedKey;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new EnvEncryptionConfigError(
      'ENV_ENCRYPTION_KEY is required in production to store project environment variables.',
    );
  }

  if (!warnedFallback) {
    warnedFallback = true;
    logger.warn(
      'ENV_ENCRYPTION_KEY is not set; using the non-production fallback key. Set a dedicated 32-byte key before deploying.',
    );
  }
  cachedKey = deriveDevFallbackKey();
  return cachedKey;
}

/** Test seam: drop the cached key so env changes take effect. */
export function __resetEncryptionKeyCache(): void {
  cachedKey = null;
  warnedFallback = false;
}

export function encryptSecret(plaintext: string): EncryptedPayload {
  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedValue: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptSecret(payload: EncryptedPayload): string {
  const key = resolveEncryptionKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encryptedValue, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function isEncryptionConfigured(): boolean {
  try {
    resolveEncryptionKey();
    return true;
  } catch {
    return false;
  }
}
