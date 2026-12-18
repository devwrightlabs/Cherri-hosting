/**
 * Authenticated requests between the app and the isolated build worker.
 *
 * Every /v1 request needs all of:
 *   - Authorization: Bearer <BUILD_WORKER_TOKEN>
 *   - X-Cherri-Timestamp: unix milliseconds
 *   - X-Cherri-Nonce: 16–128 unreserved characters, single use within the skew window
 *   - X-Cherri-Signature: hex HMAC-SHA256 over the canonical string, keyed by the token
 *
 * The signature covers method, path (including query), timestamp, nonce, and the
 * raw body hash, so a captured request cannot be retargeted or replayed after
 * the skew window (and cannot be replayed inside it, because the nonce is spent).
 */

import crypto from 'crypto';

export const TIMESTAMP_HEADER = 'x-cherri-timestamp';
export const NONCE_HEADER = 'x-cherri-nonce';
export const SIGNATURE_HEADER = 'x-cherri-signature';

export const DEFAULT_MAX_SKEW_MS = 5 * 60 * 1000;

export function sha256Hex(body: Buffer): string {
  return crypto.createHash('sha256').update(body).digest('hex');
}

export function canonicalString(parts: {
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  bodyHash: string;
}): string {
  return [parts.timestamp, parts.nonce, parts.method.toUpperCase(), parts.path, parts.bodyHash].join('\n');
}

export function signCanonical(token: string, canonical: string): string {
  return crypto.createHmac('sha256', token).update(canonical).digest('hex');
}

/** Compare two strings without leaking length or prefix via timing. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const ah = crypto.createHash('sha256').update(a).digest();
  const bh = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ah, bh);
}

export function buildAuthHeaders(opts: {
  token: string;
  method: string;
  /** Path + query the server will see (no scheme or host). */
  path: string;
  body: Buffer;
  now: number;
  nonce?: string;
}): Record<string, string> {
  const timestamp = String(opts.now);
  const nonce = opts.nonce ?? crypto.randomBytes(16).toString('hex');
  const signature = signCanonical(
    opts.token,
    canonicalString({
      timestamp,
      nonce,
      method: opts.method,
      path: opts.path,
      bodyHash: sha256Hex(opts.body),
    }),
  );
  return {
    authorization: `Bearer ${opts.token}`,
    [TIMESTAMP_HEADER]: timestamp,
    [NONCE_HEADER]: nonce,
    [SIGNATURE_HEADER]: signature,
  };
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

export interface VerifyRequestInput {
  method: string;
  path: string;
  body: Buffer;
  headers: Record<string, string | string[] | undefined>;
  token: string;
  now: number;
  maxSkewMs: number;
  /** Return false when the nonce was already used. Called only after the signature checks out. */
  consumeNonce: (nonce: string, expiresAt: number) => boolean;
}

/** Fail closed. The boolean result is intentionally generic — callers answer 401 either way. */
export function verifyWorkerRequest(input: VerifyRequestInput): boolean {
  const authorization = headerValue(input.headers, 'authorization');
  const timestamp = headerValue(input.headers, TIMESTAMP_HEADER).trim();
  const nonce = headerValue(input.headers, NONCE_HEADER).trim();
  const signature = headerValue(input.headers, SIGNATURE_HEADER).trim().toLowerCase();

  const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
  if (!bearer || !timingSafeEqualString(bearer, input.token)) return false;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return false;
  if (!/^\d{1,16}$/.test(timestamp)) return false;
  const ts = Number(timestamp);
  if (!Number.isSafeInteger(ts) || Math.abs(input.now - ts) > input.maxSkewMs) return false;
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;

  const expected = signCanonical(
    input.token,
    canonicalString({
      timestamp,
      nonce,
      method: input.method,
      path: input.path,
      bodyHash: sha256Hex(input.body),
    }),
  );
  if (!timingSafeEqualString(expected, signature)) return false;
  return input.consumeNonce(nonce, ts + input.maxSkewMs);
}
