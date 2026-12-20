/**
 * Domain provider selector.
 *
 *   - .pi names          → PiDomainProvider (Pi Browser resolves these; there
 *                          is no public DNS API to write them)
 *   - everything else    → CloudflareDomainProvider (real DNS API; refuses to
 *                          act when CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID
 *                          are unset)
 *
 * `*.pinet.com` is not a `.pi` name. It is a normal DNS hostname and goes to
 * Cloudflare, which will refuse it unless that zone is the configured one.
 *
 * HostingerDomainProvider remains as the previous web2 seam. It is not
 * selected: it still throws NOT_CONFIGURED rather than pretending to write DNS.
 */

export * from './DomainProvider';
export { PiDomainProvider } from './PiDomainProvider';
export { HostingerDomainProvider, mapHostingerRecord } from './HostingerDomainProvider';
export { CloudflareDomainProvider } from './CloudflareDomainProvider';

import type { DomainProvider } from './DomainProvider';
import { PiDomainProvider } from './PiDomainProvider';
import { HostingerDomainProvider } from './HostingerDomainProvider';
import { CloudflareDomainProvider } from './CloudflareDomainProvider';

const piProvider = new PiDomainProvider();
const hostingerProvider = new HostingerDomainProvider();
const cloudflareProvider = new CloudflareDomainProvider();

function isPiTld(hostname: string): boolean {
  return hostname.endsWith('.pi') && !hostname.endsWith('.pinet.com');
}

/**
 * Returns the DomainProvider for a hostname.
 * `.pi` → Pi. PiNet (`*.pinet.com`) and every other DNS name → Cloudflare.
 */
export function domainProviderFor(domain: string): DomainProvider {
  const normalized = domain.trim().toLowerCase();
  if (isPiTld(normalized)) return piProvider;
  return cloudflareProvider;
}

export { piProvider, hostingerProvider, cloudflareProvider };
