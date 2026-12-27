/**
 * Client helpers for the live "Inspect live URL" check.
 * Mirrors the server SSRF allowlist so obviously disallowed URLs are rejected
 * before a request is sent; the worker remains the authority.
 */

export const LIVE_INSPECT_ALLOWLIST_ERROR =
  'Only public *.pages.dev, *.pinet.com, and the MoveBox and ScopeLock workers.dev HTTPS URLs are allowed.';

export interface LiveInspectResult {
  url: string;
  status: number;
  headers: {
    csp: string | null;
    xFrameOptions: string | null;
    xRobotsTag: string | null;
    contentType: string | null;
  };
  validationKey: {
    status: number;
    contentType: string | null;
    nonEmpty: boolean;
    /** True when /validation-key.txt stopped downloading partway. */
    incomplete?: boolean;
  };
  redirected?: boolean;
  bodyTruncated?: boolean;
  /** True when a response body stopped downloading partway, so the check is not complete. */
  incomplete?: boolean;
  /** True when the site response itself stopped downloading partway. */
  siteIncomplete?: boolean;
}

export function isAllowedLiveInspectUrl(raw: string): boolean {
  const input = raw.trim();
  if (!input || input.length > 2048 || /[\\\s]/.test(input) || input.includes('@')) return false;
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  let host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host || host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^(0x[0-9a-f]+|\d+)$/i.test(host) || host.includes(':')) return false;
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes('..')) return false;
  return (
    (host.endsWith('.pages.dev') && host.length > '.pages.dev'.length) ||
    (host.endsWith('.pinet.com') && host.length > '.pinet.com'.length) ||
    host === 'movebox.devwrightlabs.workers.dev' ||
    host === 'scopelock.devwrightlabs.workers.dev'
  );
}

/** Normalize user input: add https:// when the scheme is missing. */
export function normalizeLiveInspectInput(raw: string): string {
  const input = raw.trim();
  if (!input) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) return input;
  return 'https://' + input;
}

function oneLine(value: string | null): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Turn safe live metadata into the pasted-headers format the existing
 * 6-check scorecard already understands.
 */
export function liveResultToPastedHeaders(result: LiveInspectResult): string {
  const lines = ['HTTP/2 ' + result.status];
  const csp = oneLine(result.headers.csp);
  const xfo = oneLine(result.headers.xFrameOptions);
  const robots = oneLine(result.headers.xRobotsTag);
  if (csp) lines.push('content-security-policy: ' + csp);
  if (xfo) lines.push('x-frame-options: ' + xfo);
  if (robots) lines.push('x-robots-tag: ' + robots);
  const vk = result.validationKey;
  // A partial download cannot prove the key file is empty or present.
  if (vk && vk.incomplete) {
    /* leave the key line out; the UI says the check is incomplete */
  } else if (vk && vk.status === 200 && vk.nonEmpty) {
    lines.push('', 'GET /validation-key.txt -> 200 ' + (oneLine(vk.contentType) || 'unknown'));
  } else if (vk && vk.status) {
    lines.push('', 'GET /validation-key.txt -> ' + vk.status + ' ' + (oneLine(vk.contentType) || 'unknown'));
  }
  return lines.join('\n');
}

export function isLiveInspectResult(value: unknown): value is LiveInspectResult {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.url === 'string' && typeof v.status === 'number' && !!v.headers && typeof v.headers === 'object';
}


export type PreviewFraming = 'allowed' | 'blocked' | 'unknown';

export interface PreviewFramingDecision {
  framing: PreviewFraming;
  reason: string;
}

function headerValue(value: string | null | undefined): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** Pull every frame-ancestors source list out of one or more CSP headers. */
export function frameAncestorsDirectives(csp: string | null | undefined): string[][] {
  const text = headerValue(csp);
  if (!text) return [];
  const found: string[][] = [];
  for (const policy of text.split(',')) {
    for (const directive of policy.split(';')) {
      const parts = directive.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) continue;
      if (parts[0].toLowerCase() !== 'frame-ancestors') continue;
      found.push(parts.slice(1).map((part) => part.toLowerCase()));
    }
  }
  return found;
}

function hostMatches(pattern: string, hostname: string): boolean {
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(1); // ".example.com"
    return hostname.endsWith(suffix) && hostname.length > suffix.length;
  }
  return hostname === pattern;
}

function sourceAllowsAncestor(source: string, ancestor: URL, framed: URL): boolean {
  if (source === "'none'") return false;
  if (source === '*') return true;
  if (source === "'self'") return ancestor.origin === framed.origin;
  if (source === 'https:' || source === 'http:') return ancestor.protocol === source;
  let scheme = '';
  let host = source;
  const schemeSplit = source.indexOf('://');
  if (schemeSplit !== -1) {
    scheme = source.slice(0, schemeSplit + 1);
    host = source.slice(schemeSplit + 3);
  }
  host = host.replace(/\/$/, '');
  if (!host || host.includes('/')) return false;
  if (scheme && ancestor.protocol !== scheme) return false;
  if (!scheme && ancestor.protocol !== 'https:' && ancestor.protocol !== 'http:') return false;
  return hostMatches(host, ancestor.hostname.toLowerCase());
}

function ancestorsAllow(sources: string[], ancestor: URL, framed: URL): boolean {
  if (sources.length === 0) return false;
  if (sources.includes("'none'")) return false;
  return sources.some((source) => sourceAllowsAncestor(source, ancestor, framed));
}

/**
 * Decide whether Cherri may embed a live preview.
 * CSP frame-ancestors wins over X-Frame-Options when it is present.
 * This only reads headers already returned by the SSRF-safe inspector.
 */
export function isInspectRedirectStatus(status: number | null | undefined): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export function previewFramingDecision(input: {
  targetUrl: string;
  embedderOrigin: string;
  csp: string | null | undefined;
  xFrameOptions: string | null | undefined;
  status?: number | null;
  redirected?: boolean;
}): PreviewFramingDecision {
  // The inspector only checks the site root and does not follow redirects.
  // A redirect response is not the page that would be framed, so the result is unknown.
  if (input.redirected || isInspectRedirectStatus(input.status)) {
    return {
      framing: 'unknown',
      reason: 'This site redirects from its home page, so Cherri could not tell whether the preview can be embedded. Open it in a new tab if the preview stays blank.',
    };
  }
  let framed: URL;
  let ancestor: URL;
  try {
    framed = new URL(input.targetUrl);
    ancestor = new URL(input.embedderOrigin);
  } catch {
    return { framing: 'unknown', reason: 'Could not tell whether this preview can be embedded.' };
  }

  const directives = frameAncestorsDirectives(input.csp);
  if (directives.length > 0) {
    const blocked = directives.some((sources) => !ancestorsAllow(sources, ancestor, framed));
    if (blocked) {
      return {
        framing: 'blocked',
        reason: 'This site refuses to be shown inside Cherri. Open it in a new tab to preview it.',
      };
    }
    return { framing: 'allowed', reason: 'This site allows Cherri to embed its preview.' };
  }

  const xfo = headerValue(input.xFrameOptions).toLowerCase();
  if (!xfo) {
    return { framing: 'allowed', reason: 'This site does not refuse embedding.' };
  }
  if (xfo === 'deny') {
    return {
      framing: 'blocked',
      reason: 'This site refuses to be shown inside Cherri. Open it in a new tab to preview it.',
    };
  }
  if (xfo === 'sameorigin') {
    if (ancestor.origin === framed.origin) {
      return { framing: 'allowed', reason: 'This site allows embedding on its own origin.' };
    }
    return {
      framing: 'blocked',
      reason: 'This site only allows embedding on its own origin. Open it in a new tab to preview it.',
    };
  }
  if (xfo.startsWith('allow-from ')) {
    const allowed = xfo.slice('allow-from '.length).trim();
    try {
      if (new URL(allowed).origin === ancestor.origin) {
        return { framing: 'allowed', reason: 'This site allows Cherri to embed its preview.' };
      }
    } catch {
      /* fall through */
    }
    return {
      framing: 'blocked',
      reason: 'This site refuses to be shown inside Cherri. Open it in a new tab to preview it.',
    };
  }
  return {
    framing: 'blocked',
    reason: 'This site refuses to be shown inside Cherri. Open it in a new tab to preview it.',
  };
}

/** Plain-language notice when the live check could not read a full response. */
export function liveInspectIncompleteNotice(result: LiveInspectResult): string {
  if (!result.incomplete && !result.validationKey?.incomplete && !result.siteIncomplete) return '';
  const keyPartial = Boolean(result.validationKey?.incomplete);
  const sitePartial = Boolean(result.siteIncomplete) || (Boolean(result.incomplete) && !keyPartial);
  let what = 'The site';
  if (sitePartial && keyPartial) what = 'The site and /validation-key.txt';
  else if (keyPartial) what = '/validation-key.txt';
  return what + ' stopped downloading partway, so this live check is incomplete. Header results below are still shown. Run Inspect live URL again to finish the check.';
}
