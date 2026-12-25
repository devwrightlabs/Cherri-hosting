/**
 * Robots meta directives per route. Unknown (404) routes are marked
 * "noindex, nofollow" so error pages are never indexed; every known route
 * restores "index, follow". Uses the same known-route logic as the
 * per-route canonical URL (canonicalUrlForPath returns null on 404s).
 */
import { canonicalUrlForPath } from './canonicalUrl';

export const ROBOTS_INDEX = 'index, follow';
export const ROBOTS_NOINDEX = 'noindex, nofollow';

/** True when the pathname resolves to a known Cherri Hosting route. */
export function isKnownRoute(pathname: string): boolean {
  return canonicalUrlForPath(pathname) !== null;
}

/** Robots directive for a pathname. */
export function robotsContentForPath(pathname: string): string {
  return isKnownRoute(pathname) ? ROBOTS_INDEX : ROBOTS_NOINDEX;
}
