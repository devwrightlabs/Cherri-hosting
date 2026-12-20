/**
 * Hostname, slug, and DNSLink helpers shared by subdomain storage, PiNet
 * routing, and the Cloudflare DNS provider.
 *
 * PiNet addresses are deterministic: `{slug}.pinet.com`. Reserving the slug
 * does not publish DNS and does not mean the name resolves.
 */

export const PINET_ZONE = 'pinet.com';

export type HostnameKind = 'PINET' | 'PI' | 'CUSTOM';

export type VerificationStatus =
  | 'UNCHECKED'
  | 'VERIFIED'
  | 'MISMATCH'
  | 'NOT_PUBLISHED'
  | 'INDETERMINATE'
  | 'NOT_PUBLIC'
  | 'NO_CID';

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;

/** Labels Cherri will not hand out as a hosting subdomain. */
export const RESERVED_SLUGS = new Set([
  'www', 'api', 'admin', 'mail', 'ftp', 'ns', 'ns1', 'ns2', 'pinet', 'pi',
  'cherri', 'app', 'static', 'cdn', 'status', 'support', 'billing',
  'dashboard', 'localhost', 'gateway', 'ipfs', 'dnslink', 'root', 'null',
  'undefined', 'test', 'staging', 'dev', 'prod', 'production', 'assets',
  'auth', 'login', 'signup', 'www2', 'mx', 'smtp', 'imap',
]);

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function pinetHostname(slug: string): string {
  return `${slug}.${PINET_ZONE}`;
}

export function pinetUrl(slug: string): string {
  return `https://${pinetHostname(slug)}`;
}

export function dnslinkForCid(cid: string): string {
  return `dnslink=/ipfs/${cid}`;
}

export function dnslinkRecordName(hostname: string): string {
  return `_dnslink.${hostname}`;
}

/** Strip one layer of DNS TXT presentation quotes. */
export function unquoteTxt(data: string): string {
  let s = data.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\"/g, '"');
  }
  return s.trim();
}

export function normalizeSlug(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug) && !slug.includes('--');
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

/**
 * Turn a project name into a slug candidate. Callers still have to check
 * uniqueness and the reserved list — this only shapes the string.
 */
export function slugFromName(name: string): string {
  let s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  s = s.replace(/-{2,}/g, '-');
  if (s.length > 63) s = s.slice(0, 63).replace(/-+$/g, '');
  if (s.length < 3) {
    s = `site-${s || 'app'}`.replace(/-{2,}/g, '-');
  }
  if (s.length > 63) s = s.slice(0, 63).replace(/-+$/g, '');
  if (isReservedSlug(s)) {
    s = `${s}-site`.slice(0, 63).replace(/-+$/g, '');
  }
  return s;
}

/**
 * Normalize a user-entered hostname. Rejects schemes we already stripped if
 * anything but a DNS name remains (paths, ports, whitespace, wildcards).
 */
export function normalizeHostname(raw: string): string {
  let h = raw.trim().toLowerCase();
  h = h.replace(/^https?:\/\//, '');
  h = h.split('/')[0]?.split('?')[0] ?? '';
  h = h.replace(/\.$/, '');
  h = h.replace(/:\d+$/, '');
  if (!h || h.length > 253 || h.includes('*') || !HOST_RE.test(h)) {
    throw new Error(
      'Enter a domain like your-name.pi or example.com — letters, numbers, and hyphens only.',
    );
  }
  return h;
}

export function hostnameKind(hostname: string): HostnameKind {
  if (hostname === PINET_ZONE || hostname.endsWith(`.${PINET_ZONE}`)) return 'PINET';
  if (hostname.endsWith('.pi')) return 'PI';
  return 'CUSTOM';
}

/** True when `hostname` is the zone apex or a name inside it. */
export function hostnameInZone(hostname: string, zoneName: string): boolean {
  const zone = zoneName.trim().toLowerCase().replace(/\.$/, '');
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  return host === zone || host.endsWith(`.${zone}`);
}

/**
 * Record name as Cloudflare expects it: a fully qualified name inside `domain`.
 * `@` and the apex itself both mean the apex.
 */
export function fqdnForRecord(domain: string, name: string): string {
  const n = name.trim().toLowerCase().replace(/\.$/, '');
  if (n === '@' || n === domain) return domain;
  if (n.endsWith(`.${domain}`)) return n;
  return `${n}.${domain}`;
}
