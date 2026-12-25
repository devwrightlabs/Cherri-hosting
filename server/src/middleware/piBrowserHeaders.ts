/**
 * Pi Browser-compatible headers for hosted project responses.
 *
 * Pi Browser embeds apps in a WebView and loads the Pi SDK from sdk.minepi.com.
 * X-Frame-Options would block PiNet / App Studio embedding, so it is omitted
 * and framing is controlled with CSP frame-ancestors instead.
 */

import { Request, Response, NextFunction } from 'express';

export const PI_BROWSER_CSP = [
  "default-src 'self'",
  "script-src 'self' https://sdk.minepi.com",
  "connect-src 'self' https://socialchain.app",
  "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

export function piBrowserHeaderMap(): Record<string, string> {
  return {
    'Content-Security-Policy': PI_BROWSER_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
}

/** Apply Pi Browser headers and ensure X-Frame-Options is absent. */
export function applyPiBrowserHeaders(res: Response): void {
  const headers = piBrowserHeaderMap();
  for (const [name, value] of Object.entries(headers)) {
    res.setHeader(name, value);
  }
  res.removeHeader('X-Frame-Options');
}

export function piBrowserHeadersMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  applyPiBrowserHeaders(res);
  next();
}
