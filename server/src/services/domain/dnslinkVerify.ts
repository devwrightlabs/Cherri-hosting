/**
 * Live DNSLink verification via DNS-over-HTTPS.
 *
 * A match is the only VERIFIED state. Rate limits, network errors, and
 * SERVFAIL are INDETERMINATE — they are not "not published". `.pi` names
 * that public DNS does not contain are NOT_PUBLIC: Pi Browser resolves `.pi`
 * inside Pi Network, and this check cannot see that registry.
 */

import {
  HostnameKind,
  VerificationStatus,
  unquoteTxt,
} from './hostnames';

export type FetchLike = typeof fetch;

const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';

export interface TxtLookup {
  /** DNSLink-shaped TXT strings observed at `_dnslink.<host>` or the apex. */
  observed: string[];
  /** Set when at least one lookup could not be completed. */
  indeterminateDetail: string | null;
}

interface DohAnswer {
  type?: number;
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

function normalizeDnslink(value: string): string {
  return unquoteTxt(value).trim();
}

async function lookupTxt(name: string, fetchImpl: FetchLike): Promise<
  | { ok: true; records: string[] }
  | { ok: false; kind: 'nxdomain' | 'indeterminate'; detail: string }
> {
  const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(name)}&type=TXT`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/dns-json' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'network error';
    return { ok: false, kind: 'indeterminate', detail: `DNS lookup failed: ${message}` };
  }

  if (response.status === 429 || response.status >= 500) {
    return {
      ok: false,
      kind: 'indeterminate',
      detail: `DNS lookup could not be completed (HTTP ${response.status}).`,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      kind: 'indeterminate',
      detail: `DNS lookup could not be completed (HTTP ${response.status}).`,
    };
  }

  let body: DohResponse;
  try {
    body = (await response.json()) as DohResponse;
  } catch {
    return { ok: false, kind: 'indeterminate', detail: 'DNS lookup returned a response that was not JSON.' };
  }

  // 0 NOERROR, 2 SERVFAIL, 3 NXDOMAIN. Anything else is inconclusive.
  if (body.Status === 2) {
    return { ok: false, kind: 'indeterminate', detail: 'The DNS resolver reported a server failure.' };
  }
  if (body.Status === 3) {
    return { ok: false, kind: 'nxdomain', detail: 'Name does not exist in public DNS.' };
  }
  if (body.Status !== 0) {
    return {
      ok: false,
      kind: 'indeterminate',
      detail: `The DNS resolver returned status ${String(body.Status)}.`,
    };
  }

  const records = (body.Answer ?? [])
    .filter((a) => a.type === 16 && typeof a.data === 'string')
    .map((a) => normalizeDnslink(a.data as string))
    .filter((r) => r.toLowerCase().includes('dnslink='));
  return { ok: true, records };
}

/** Query `_dnslink.<hostname>` and the apex. Never sends API credentials. */
export async function lookupDnslink(hostname: string, fetchImpl: FetchLike): Promise<TxtLookup> {
  const observed: string[] = [];
  let indeterminateDetail: string | null = null;
  for (const name of [`_dnslink.${hostname}`, hostname]) {
    const result = await lookupTxt(name, fetchImpl);
    if (!result.ok) {
      if (result.kind === 'indeterminate' && !indeterminateDetail) {
        indeterminateDetail = result.detail;
      }
      continue;
    }
    observed.push(...result.records);
  }
  return { observed, indeterminateDetail };
}

export function classifyDnslink(input: {
  kind: HostnameKind;
  expected: string | null;
  lookup: TxtLookup;
}): { status: VerificationStatus; detail: string } {
  if (!input.expected) {
    return {
      status: 'NO_CID',
      detail: 'This project has no published IPFS content yet, so there is no DNSLink target to check.',
    };
  }

  const expected = normalizeDnslink(input.expected);
  const matched = input.lookup.observed.some((r) => normalizeDnslink(r) === expected);
  if (matched) {
    return {
      status: 'VERIFIED',
      detail: 'Public DNS TXT matches this deployment’s DNSLink value.',
    };
  }

  if (input.lookup.observed.length > 0) {
    return {
      status: 'MISMATCH',
      detail: `Public DNS has a DNSLink record, but it does not match ${expected}.`,
    };
  }

  // A failed lookup with no observed record is not proof the name is empty.
  if (input.lookup.indeterminateDetail) {
    return {
      status: 'INDETERMINATE',
      detail: `Could not check DNS right now. ${input.lookup.indeterminateDetail}`,
    };
  }

  if (input.kind === 'PI') {
    return {
      status: 'NOT_PUBLIC',
      detail:
        'Public DNS has no DNSLink TXT for this .pi name. Pi Browser resolves .pi inside Pi Network, which this check cannot see. That is not proof the name is disconnected — set the TXT record where you manage the .pi domain, then verify again.',
    };
  }

  if (input.kind === 'PINET') {
    return {
      status: 'NOT_PUBLISHED',
      detail: `No DNSLink TXT is published for this PiNet name yet. Add a TXT record named _dnslink with ${expected}.`,
    };
  }

  return {
    status: 'NOT_PUBLISHED',
    detail: `No DNSLink TXT is published for this domain yet. Add a TXT record named _dnslink with ${expected}.`,
  };
}
