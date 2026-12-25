/**
 * Canonical URLs for Cherri Hosting routes. The origin matches og:url in
 * client/index.html (https://cherri-hosting-app.pages.dev).
 */
import { normalizeTitlePath, titleForPath, NOT_FOUND_TITLE } from './routeTitles';

export const CANONICAL_ORIGIN = 'https://cherri-hosting-app.pages.dev';

/**
 * Canonical URL for a pathname, or null for unknown (404) routes — error
 * pages should not advertise a canonical URL.
 */
export function canonicalUrlForPath(pathname: string): string | null {
  const p = normalizeTitlePath(pathname);
  if (titleForPath(p) === NOT_FOUND_TITLE) return null;
  return p === '/' ? CANONICAL_ORIGIN + '/' : CANONICAL_ORIGIN + p;
}
