import { isPiSandbox } from './piSandbox';
import { normalizePlanParam, peekPlanIntent, planSlugForKey } from './planIntent';

/**
 * Pi Browser environment detection + sign-in fallback helpers.
 *
 * Outside Pi Browser the Pi SDK's authenticate() can hang forever (its
 * postMessage handshake targets https://app-cdn.minepi.com, which never
 * answers on a plain browser page). We only apply the short fallback timeout
 * when we are confident the page is NOT inside Pi Browser / Pi sandbox, so a
 * real Pioneer approving the Pi prompt is never cut off.
 */

/** Fallback timeout for interactive sign-in outside Pi Browser. */
export const OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS = 6_500;
/** Non-destructive hint delay inside Pi Browser while the prompt is pending. */
export const PI_BROWSER_SIGNIN_HINT_MS = 8_000;
/** Inside Pi Browser: stop the spinner (without cancelling) after this long. */
export const PI_BROWSER_SIGNIN_RELEASE_MS = 60_000;

export const OPEN_IN_PI_BROWSER_MESSAGE =
  'Open in Pi Browser to sign in with Pi. Copy the link below and paste it into Pi Browser.';
export const PI_BROWSER_SLOW_HINT =
  'Still waiting for Pi. Approve the sign-in prompt in Pi Browser.';
export const PI_BROWSER_RELEASED_MESSAGE =
  'Pi sign-in did not finish. If you approved it, you will be signed in automatically — or tap Sign in with Pi to try again.';

export interface PiBrowserEnvSignals {
  userAgent?: string;
  inIframe?: boolean;
  referrer?: string;
  sandbox?: boolean;
  ancestorOrigins?: readonly string[];
}

function readSignals(): PiBrowserEnvSignals {
  if (typeof window === 'undefined') return {};
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true; // cross-origin parent throws -> definitely framed
  }
  let ancestorOrigins: string[] = [];
  try {
    ancestorOrigins = Array.from(
      (window.location as unknown as { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins ?? [],
    ).map(String);
  } catch {
    ancestorOrigins = [];
  }
  let referrer = '';
  try {
    referrer = document.referrer || '';
  } catch {
    referrer = '';
  }
  return {
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
    inIframe,
    referrer,
    sandbox: isPiSandbox(),
    ancestorOrigins,
  };
}

/**
 * True when the page is likely running inside Pi Browser, the Pi Developer
 * Portal sandbox, or a PiNet embed. Conservative: any Pi signal counts, so the
 * short outside-Pi-Browser timeout is never applied to a real Pi session.
 */
export function isLikelyPiBrowser(signals: PiBrowserEnvSignals = readSignals()): boolean {
  if (signals.sandbox) return true;
  if (/PiBrowser/i.test(signals.userAgent ?? '')) return true;
  if (signals.inIframe) return true;
  if (/pinet\.com|minepi\.com/i.test(signals.referrer ?? '')) return true;
  if ((signals.ancestorOrigins ?? []).some((o) => /pinet\.com|minepi\.com/i.test(o))) return true;
  return false;
}

/**
 * Link to open in Pi Browser. DevWright apps have no custom Pi Browser URL
 * scheme (PegPay uses a QR of the page URL), so this is the app's own https
 * URL: the homepage, where the single "Sign in with Pi" button lives, keeping
 * the selected paid plan (?plan=) so the upgrade resumes after sign-in.
 */
export function piBrowserOpenLink(
  loc: { origin: string; search: string } = typeof window !== 'undefined'
    ? { origin: window.location.origin, search: window.location.search }
    : { origin: '', search: '' },
  storedPlanKey: string | null = peekPlanIntent(),
): string {
  let slug: string | null = null;
  try {
    slug = planSlugForKey(normalizePlanParam(new URLSearchParams(loc.search || '').get('plan')));
  } catch {
    slug = null;
  }
  if (!slug) slug = planSlugForKey(storedPlanKey);
  const base = loc.origin.replace(/\/$/, '') + '/';
  return slug ? base + '?plan=' + encodeURIComponent(slug) : base;
}
