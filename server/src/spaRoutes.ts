/**
 * Client-side routes served by the Cherri Hosting SPA.
 *
 * Used by the Express server to decide whether a navigation request gets
 * HTTP 200 (known route, SPA renders it) or HTTP 404 (unknown route, SPA
 * still renders the branded "Page not found" UI). Keep in sync with
 * client/src/App.tsx, pages/_worker.js and client/nginx.conf.
 */

const EXACT_ROUTES = new Set([
  '/',
  '/index.html',
  '/pricing',
  '/admin/features',
  '/terms',
  '/privacy',
  '/refunds',
  '/refund',
  '/new',
  '/account',
  '/billing',
  '/dashboard',
  '/projects',
  '/analytics',
  '/starters',
  '/deploy',
  '/templates',
  '/operator/review',
  '/support',
]);

const PATTERN_ROUTES: RegExp[] = [
  /^\/invites\/[^/]+$/,
  /^\/projects\/[^/]+$/,
  /^\/projects\/[^/]+\/deployments\/[^/]+$/,
  /^\/support\/[^/]+$/,
];

/** Normalize a pathname: strip query/hash and a single trailing slash. */
export function normalizeSpaPath(pathname: string): string {
  let p = pathname.split('?')[0].split('#')[0] || '/';
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p;
}

export function isKnownSpaRoute(pathname: string): boolean {
  const p = normalizeSpaPath(pathname);
  if (EXACT_ROUTES.has(p)) return true;
  return PATTERN_ROUTES.some((re) => re.test(p));
}

/** True when the last path segment looks like a static file (has an extension). */
export function looksLikeStaticFile(pathname: string): boolean {
  const last = normalizeSpaPath(pathname).split('/').pop() ?? '';
  return last.includes('.') && last !== '/index.html';
}
