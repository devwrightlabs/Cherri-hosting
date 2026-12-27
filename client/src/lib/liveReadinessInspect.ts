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
  };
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
  if (vk && vk.status === 200 && vk.nonEmpty) {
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
