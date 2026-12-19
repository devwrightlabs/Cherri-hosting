/**
 * Analytics ingest protection.
 *
 * POST /api/analytics/collect requires a shared ingest token so third parties
 * cannot forge traffic events. Collect and pixel.gif also have a dedicated
 * per-IP rate limit and do not share the signed-in API budget.
 */
import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';

export const ANALYTICS_INGEST_HEADER = 'x-cherri-analytics-token';

export function analyticsIngestToken(): string {
  return process.env.ANALYTICS_INGEST_TOKEN?.trim() ?? '';
}

function tokensEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function readAnalyticsIngestToken(req: Request): string {
  const header = req.header(ANALYTICS_INGEST_HEADER)?.trim();
  if (header) return header;
  const auth = req.header('authorization')?.trim() ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

export function requireAnalyticsIngestAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = analyticsIngestToken();
  if (!expected) {
    res.status(503).json({ error: 'Analytics ingest is not configured.' });
    return;
  }
  const provided = readAnalyticsIngestToken(req);
  if (!provided || !tokensEqual(provided, expected)) {
    res.status(401).json({ error: 'Analytics ingest token is required.' });
    return;
  }
  next();
}

export function analyticsIngestRateMax(): number {
  const raw = Number(process.env.ANALYTICS_INGEST_RATE_MAX ?? '60');
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 60;
}

export const analyticsIngestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: () => analyticsIngestRateMax(),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many analytics events, please try again later.' },
});
