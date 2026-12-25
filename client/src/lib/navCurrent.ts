/**
 * Helpers for marking the active navigation link with aria-current="page".
 * Paths are normalized (query/hash stripped, trailing slash removed) before
 * comparing, and the /refund alias counts as the /refunds page.
 */
import { normalizeTitlePath } from './routeTitles';

const ALIASES: Record<string, string> = {
  '/refund': '/refunds',
  '/new': '/deploy',
};

export function normalizeNavPath(pathname: string): string {
  const p = normalizeTitlePath(pathname);
  return ALIASES[p] ?? p;
}

/** True when a nav link targeting `to` points at the current route. */
export function isCurrentPath(pathname: string, to: string): boolean {
  return normalizeNavPath(pathname) === normalizeNavPath(to);
}

/**
 * Props to spread onto a navigation <Link>: { 'aria-current': 'page' } when
 * the link targets the current route, otherwise {} (attribute omitted).
 */
export function ariaCurrentProps(pathname: string, to: string): { 'aria-current'?: 'page' } {
  return isCurrentPath(pathname, to) ? { 'aria-current': 'page' } : {};
}

/**
 * Section-aware variant for bottom-tab navigation, where a tab stays active
 * for its sub-routes (e.g. Projects on /projects/:id, Account on /billing).
 */
export function ariaCurrentForActive(active: boolean): { 'aria-current'?: 'page' } {
  return active ? { 'aria-current': 'page' } : {};
}
