/**
 * Strict custom-hostname validation for Cloudflare for SaaS attachments.
 *
 * Rejects values that cannot be a public customer hostname: bare IPs, wildcards,
 * localhost, internal names, reserved Cherri domains, and malformed DNS names.
 */

const HOSTNAME_MAX = 253;
const LABEL_MAX = 63;

/** Cherri-operated suffixes that customers must never attach as a "custom" domain. */
const RESERVED_SUFFIXES = [
  'cherri.hosting',
  'cherri.app',
  'sherry.hosting',
];

const RESERVED_EXACT = new Set([
  'localhost',
  'localhost.localdomain',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
]);

const INTERNAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.lan',
  '.home',
  '.corp',
  '.localdomain',
  '.invalid',
  '.test',
  '.example',
  '.onion',
];

export interface HostnameValidationOk {
  ok: true;
  hostname: string;
}

export interface HostnameValidationErr {
  ok: false;
  error: string;
}

export type HostnameValidationResult = HostnameValidationOk | HostnameValidationErr;

/** Lowercase, trim, strip a trailing dot and any accidental scheme/path. */
export function normalizeHostname(input: string): string {
  let value = input.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, '');
  value = value.split('/')[0] ?? '';
  value = value.split('?')[0] ?? '';
  value = value.split('#')[0] ?? '';
  if (value.endsWith('.')) value = value.slice(0, -1);
  return value;
}

function isIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255 && String(n) === part;
  });
}

function isIpv6(hostname: string): boolean {
  const bare = hostname.replace(/^\[/, '').replace(/\]$/, '');
  if (!bare.includes(':')) return false;
  // Loose IPv6 / IPv4-mapped check — any colon-form is rejected as a hostname.
  return /^[0-9a-f:]+$/.test(bare) || /^[0-9a-f:.]+$/.test(bare);
}

function isReservedCherri(hostname: string, extraReserved: string[] = []): boolean {
  const reserved = [...RESERVED_SUFFIXES, ...extraReserved.map((h) => h.toLowerCase())];
  for (const suffix of reserved) {
    if (!suffix) continue;
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) return true;
  }
  return false;
}

function isInternalHostname(hostname: string): boolean {
  if (RESERVED_EXACT.has(hostname)) return true;
  if (INTERNAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  // Single-label names (no dot) are not public DNS hostnames.
  if (!hostname.includes('.')) return true;
  return false;
}

function labelsAreValid(hostname: string): boolean {
  const labels = hostname.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length < 1 || label.length > LABEL_MAX) return false;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label) && !(label.startsWith('xn--') && /^[a-z0-9-]+$/.test(label))) {
      return false;
    }
  }
  const tld = labels[labels.length - 1] ?? '';
  // Public TLD: at least 2 letters, or punycode.
  if (!/^[a-z]{2,}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) return false;
  return true;
}

/**
 * Validate a customer-supplied hostname for attachment.
 * `extraReserved` typically includes the configured fallback origin / CNAME target.
 */
export function validateCustomHostname(
  input: unknown,
  extraReserved: string[] = [],
): HostnameValidationResult {
  if (typeof input !== 'string' || input.trim() === '') {
    return { ok: false, error: 'Enter a domain name, such as app.yourdomain.com.' };
  }

  const raw = input.trim();
  if (raw.includes('*')) {
    return { ok: false, error: 'Wildcard domains are not supported. Enter a specific hostname like app.yourdomain.com.' };
  }
  if (/[\s/:?#@]/.test(raw.replace(/^https?:\/\//i, ''))) {
    // After stripping a scheme, leftover slashes/ports/userinfo are invalid.
    const stripped = raw.replace(/^https?:\/\//i, '');
    if (/[:/?#@\s]/.test(stripped.split('/')[0] ?? stripped)) {
      return { ok: false, error: 'Enter only the hostname, without https://, a port, or a path.' };
    }
  }

  const hostname = normalizeHostname(raw);

  if (!hostname) {
    return { ok: false, error: 'Enter a domain name, such as app.yourdomain.com.' };
  }
  if (hostname.length > HOSTNAME_MAX) {
    return { ok: false, error: 'That domain name is too long.' };
  }
  if (hostname.includes('*')) {
    return { ok: false, error: 'Wildcard domains are not supported. Enter a specific hostname like app.yourdomain.com.' };
  }
  if (isIpv4(hostname) || isIpv6(hostname)) {
    return { ok: false, error: 'IP addresses cannot be used as custom domains. Enter a hostname like app.yourdomain.com.' };
  }
  if (isInternalHostname(hostname)) {
    return { ok: false, error: 'That hostname is reserved for local or internal use. Enter a public domain you own.' };
  }
  if (hostname.endsWith('.pi')) {
    return { ok: false, error: '.pi domains are connected in Pi’s portal, not as a custom HTTPS domain here.' };
  }
  if (isReservedCherri(hostname, extraReserved)) {
    return { ok: false, error: 'That domain is reserved for Cherri Hosting and cannot be attached as a custom domain.' };
  }
  if (!labelsAreValid(hostname)) {
    return { ok: false, error: 'Enter a valid hostname, such as app.yourdomain.com.' };
  }

  return { ok: true, hostname };
}
