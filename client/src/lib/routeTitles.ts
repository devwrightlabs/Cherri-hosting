/**
 * Per-route document titles for Cherri Hosting. Keep the route list in sync
 * with client/src/App.tsx (see src/__tests__/wave4A11y.test.ts).
 */

export const BRAND = 'Cherri Hosting';
export const NOT_FOUND_TITLE = `Page Not Found — ${BRAND}`;

const EXACT_TITLES: Record<string, string> = {
  '/': `${BRAND} — Static & Pi App Hosting on Cloudflare Edge`,
  '/pricing': `Pricing — ${BRAND}`,
  '/support': `Support — ${BRAND}`,
  '/templates': `Templates — ${BRAND}`,
  '/deploy': `Deploy — ${BRAND}`,
  '/new': `Deploy — ${BRAND}`,
  '/admin/features': `Feature Flags — ${BRAND}`,
  '/terms': `Terms of Service — ${BRAND}`,
  '/privacy': `Privacy Policy — ${BRAND}`,
  '/refunds': `Refund Policy — ${BRAND}`,
  '/refund': `Refund Policy — ${BRAND}`,
  '/dashboard': `Dashboard — ${BRAND}`,
  '/account': `Account — ${BRAND}`,
  '/billing': `Billing — ${BRAND}`,
  '/projects': `Projects — ${BRAND}`,
  '/analytics': `Analytics — ${BRAND}`,
  '/starters': `Full-Stack Starters — ${BRAND}`,
  '/operator/review': `Operator Review — ${BRAND}`,
};

const PATTERN_TITLES: Array<[RegExp, string]> = [
  [/^\/projects\/[^/]+\/deployments\/[^/]+$/, `Deployment Logs — ${BRAND}`],
  [/^\/projects\/[^/]+$/, `Project — ${BRAND}`],
  [/^\/invites\/[^/]+$/, `Project Invite — ${BRAND}`],
  [/^\/support\/[^/]+$/, `Support Ticket — ${BRAND}`],
];

export function normalizeTitlePath(pathname: string): string {
  let p = (pathname || '/').split('?')[0].split('#')[0] || '/';
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p;
}

/** Title for a pathname; unknown routes get the branded "Page Not Found" title. */
export function titleForPath(pathname: string): string {
  const p = normalizeTitlePath(pathname);
  if (Object.prototype.hasOwnProperty.call(EXACT_TITLES, p)) return EXACT_TITLES[p];
  for (const [re, title] of PATTERN_TITLES) if (re.test(p)) return title;
  return NOT_FOUND_TITLE;
}

export const KNOWN_TITLE_PATHS = Object.keys(EXACT_TITLES);
