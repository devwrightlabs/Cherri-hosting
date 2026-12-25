import { Request, Response, NextFunction } from 'express';

/**
 * Pi App Studio / Pi Browser security headers.
 *
 * - Never send X-Frame-Options (Pi Browser embeds the app).
 * - Explicit CSP: Pi SDK scripts, socialchain.app connect, Pi frame ancestors.
 * - App Studio backend origin is intentionally absent from connect-src because
 *   the accessToken exchange happens server-side.
 */
export const CHERRI_CSP = [
  "default-src 'self'",
  "script-src 'self' https://sdk.minepi.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' https://socialchain.app",
  "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export function piSecurityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', CHERRI_CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
}
