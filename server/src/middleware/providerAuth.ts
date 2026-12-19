/**
 * Partner / service authentication for `/api/v1/provider/*`.
 *
 * Accepts `X-Cherri-Provider-Key` or `Authorization: Bearer <key>`.
 * Comparison is timing-safe (SHA-256 then timingSafeEqual) so key length
 * does not leak. Missing configuration returns 503 rather than opening the API.
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

export function providerApiKeyConfigured(): boolean {
  return Boolean(process.env.CHERRI_PROVIDER_API_KEY?.trim());
}

function configuredKey(): string | null {
  const key = process.env.CHERRI_PROVIDER_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function extractProviderKey(req: Request): string | null {
  const headerKey = req.header('x-cherri-provider-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  const auth = req.header('authorization');
  if (auth && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

export function timingSafeKeyEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function requireProviderAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = configuredKey();
  if (!expected) {
    res.status(503).json({
      error: 'Provider API is not configured. Set CHERRI_PROVIDER_API_KEY to enable it.',
    });
    return;
  }
  const provided = extractProviderKey(req);
  if (!provided) {
    res.status(401).json({ error: 'Missing provider API key.' });
    return;
  }
  if (!timingSafeKeyEqual(provided, expected)) {
    res.status(401).json({ error: 'Invalid provider API key.' });
    return;
  }
  next();
}
