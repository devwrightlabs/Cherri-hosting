export const CHERRI_CSP = [
  "default-src 'self'",
  "script-src 'self' https://sdk.minepi.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' https://socialchain.app",
  "frame-src 'self' https://*.pages.dev https://*.pinet.com https://movebox.devwrightlabs.workers.dev https://scopelock.devwrightlabs.workers.dev",
  "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export function withPiSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.delete('X-Frame-Options');
  headers.set('Content-Security-Policy', CHERRI_CSP);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
