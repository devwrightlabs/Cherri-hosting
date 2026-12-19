/**
 * DNS-over-HTTPS client for Cloudflare's JSON resolver.
 *
 * Injectable so tests can mock verified / pending / misconfigured / timeout
 * cases without hitting the network. Production uses:
 *   GET https://cloudflare-dns.com/dns-query?name=&type=
 *   Accept: application/dns-json
 */

export const CLOUDFLARE_DOH_URL = 'https://cloudflare-dns.com/dns-query';
export const DOH_TIMEOUT_MS = 5000;

export type DohRecordType = 'A' | 'AAAA' | 'CNAME' | 'TXT';

export interface DohAnswer {
  name: string;
  type: number;
  TTL: number;
  data: string;
}

export interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

export class DohTimeoutError extends Error {
  constructor(message = 'DNS lookup timed out') {
    super(message);
    this.name = 'DohTimeoutError';
  }
}

export class DohNetworkError extends Error {
  constructor(message = 'DNS lookup failed') {
    super(message);
    this.name = 'DohNetworkError';
  }
}

export type DohQueryFn = (name: string, type: DohRecordType) => Promise<DohResponse>;

const TYPE_CODE: Record<DohRecordType, number> = {
  A: 1,
  AAAA: 28,
  CNAME: 5,
  TXT: 16,
};

export function dnsTypeCode(type: DohRecordType): number {
  return TYPE_CODE[type];
}

/** Strip surrounding quotes Cloudflare sometimes returns on TXT data. */
export function normalizeTxtData(data: string): string {
  const trimmed = data.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/" "/g, '');
  }
  return trimmed;
}

export function normalizeDnsName(name: string): string {
  return name.trim().replace(/\.$/, '').toLowerCase();
}

async function cloudflareQuery(name: string, type: DohRecordType): Promise<DohResponse> {
  const url = new URL(CLOUDFLARE_DOH_URL);
  url.searchParams.set('name', name);
  url.searchParams.set('type', type);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new DohNetworkError(`DNS resolver returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as DohResponse;
    if (typeof body?.Status !== 'number') {
      throw new DohNetworkError('DNS resolver returned an unexpected payload');
    }
    return body;
  } catch (err) {
    if (err instanceof DohNetworkError) throw err;
    if ((err as { name?: string }).name === 'AbortError') {
      throw new DohTimeoutError();
    }
    throw new DohNetworkError((err as Error).message || 'DNS lookup failed');
  } finally {
    clearTimeout(timer);
  }
}

let queryFn: DohQueryFn = cloudflareQuery;

export function queryDoh(name: string, type: DohRecordType): Promise<DohResponse> {
  return queryFn(name, type);
}

/** Test seam: replace the DoH transport. Pass null to restore Cloudflare. */
export function __setDohQueryFn(fn: DohQueryFn | null): void {
  queryFn = fn ?? cloudflareQuery;
}

export function answersOfType(response: DohResponse, type: DohRecordType): string[] {
  const code = dnsTypeCode(type);
  return (response.Answer ?? [])
    .filter((a) => a.type === code)
    .map((a) => (type === 'TXT' ? normalizeTxtData(a.data) : normalizeDnsName(a.data)));
}
