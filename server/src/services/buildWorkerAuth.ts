/**
 * HMAC boundary between the Cherri API and the isolated build worker.
 *
 * The shared secret never travels in the request. Each call signs a canonical
 * string that binds the timestamp, method, path, package manager, and the
 * SHA-256 of the raw body. The worker rejects missing, stale, or mismatched
 * signatures before it looks at the archive.
 */

import crypto from 'crypto';

export const SIGNATURE_HEADER = 'x-cherri-signature';
export const TIMESTAMP_HEADER = 'x-cherri-timestamp';
export const PACKAGE_MANAGER_HEADER = 'x-cherri-package-manager';

/** Reject clocks skewed by more than this. Stops replay of captured requests. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * 32 bytes from `openssl rand -hex 32`. A shorter or non-hex value is treated
 * as "not configured" so placeholder strings in .env.example cannot authenticate.
 */
export const WORKER_SECRET_PATTERN = /^[0-9a-f]{64}$/i;

export function isStrongWorkerSecret(secret: string | undefined | null): boolean {
  return WORKER_SECRET_PATTERN.test(secret?.trim() ?? '');
}

export function bodySha256(body: Buffer): string {
  return crypto.createHash('sha256').update(body).digest('hex');
}

export function canonicalString(parts: {
  timestamp: string;
  method: string;
  path: string;
  packageManager: string;
  bodyHash: string;
}): string {
  return [
    'v1',
    parts.timestamp,
    parts.method.toUpperCase(),
    parts.path,
    parts.packageManager,
    parts.bodyHash,
  ].join('\n');
}

export function signCanonical(secret: string, canonical: string): string {
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

export function signaturesMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export type AuthFailure = 'missing' | 'malformed' | 'stale' | 'mismatch';

export function verifySignedRequest(input: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  method: string;
  path: string;
  packageManager: string;
  body: Buffer;
  now: number;
}): { ok: true } | { ok: false; failure: AuthFailure } {
  if (!input.timestamp || !input.signature) return { ok: false, failure: 'missing' };
  if (!/^\d{1,16}$/.test(input.timestamp)) return { ok: false, failure: 'malformed' };
  if (!/^[0-9a-f]{64}$/i.test(input.signature)) return { ok: false, failure: 'malformed' };
  const ts = Number(input.timestamp);
  if (!Number.isSafeInteger(ts) || Math.abs(input.now - ts) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, failure: 'stale' };
  }
  const expected = signCanonical(
    input.secret,
    canonicalString({
      timestamp: input.timestamp,
      method: input.method,
      path: input.path,
      packageManager: input.packageManager,
      bodyHash: bodySha256(input.body),
    }),
  );
  if (!signaturesMatch(expected, input.signature.trim().toLowerCase())) {
    return { ok: false, failure: 'mismatch' };
  }
  return { ok: true };
}

/** Headers a client attaches to one request. `body` is the exact bytes signed. */
export function signedHeaders(input: {
  secret: string;
  method: string;
  path: string;
  packageManager?: string;
  body: Buffer;
  now?: number;
}): Record<string, string> {
  const timestamp = String(input.now ?? Date.now());
  const packageManager = input.packageManager ?? '';
  const signature = signCanonical(
    input.secret,
    canonicalString({
      timestamp,
      method: input.method,
      path: input.path,
      packageManager,
      bodyHash: bodySha256(input.body),
    }),
  );
  const headers: Record<string, string> = {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signature,
  };
  if (packageManager) headers[PACKAGE_MANAGER_HEADER] = packageManager;
  return headers;
}
