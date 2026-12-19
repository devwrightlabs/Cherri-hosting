/**
 * PiNet native DNS domain driver — Path B adapter contract.
 *
 * Selected with DOMAIN_DRIVER=pinet-native-dns. Ready for native *.pinet.com /
 * .pi DNS delegation and Pi Core Team webhook/API hooks. Until those
 * credentials exist, every mutating call returns an honest PENDING_CORE_TEAM
 * result instead of faking a DNS change.
 */

import {
  DomainDriver,
  DomainCapabilities,
  DomainProvisionRequest,
  DomainProvisionResult,
  DomainStatusResult,
  DomainVerifyResult,
} from './driver';

const siteState = new Map<
  string,
  { domain: string; status: DomainProvisionResult['status']; detail: string }
>();

export function piNetNativeDnsConfigured(): boolean {
  return Boolean(
    process.env.PINET_NATIVE_DNS_API_URL?.trim() &&
      process.env.PINET_NATIVE_DNS_API_KEY?.trim(),
  );
}

export class PiNetNativeDnsDomainDriver implements DomainDriver {
  readonly id = 'pinet-native-dns' as const;

  async provision(req: DomainProvisionRequest): Promise<DomainProvisionResult> {
    if (!piNetNativeDnsConfigured()) {
      const result: DomainProvisionResult = {
        driver: this.id,
        domain: req.domain,
        status: 'PENDING_CORE_TEAM',
        hostedUrl: req.hostedUrl,
        records: [],
        instructions: [
          'Native .pi / *.pinet.com DNS needs Pi Core Team API access.',
          'Set PINET_NATIVE_DNS_API_URL and PINET_NATIVE_DNS_API_KEY when that access is granted.',
          `Until then, keep using the hosted URL ${req.hostedUrl} and validation-key.txt.`,
        ],
        detail:
          'PiNet native DNS is selected but not configured. No DNS record was written.',
      };
      siteState.set(req.siteId, {
        domain: req.domain,
        status: result.status,
        detail: result.detail,
      });
      return result;
    }

    const apiUrl = process.env.PINET_NATIVE_DNS_API_URL!.replace(/\/$/, '');
    const apiKey = process.env.PINET_NATIVE_DNS_API_KEY!;
    try {
      const response = await fetch(`${apiUrl}/domains`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          siteId: req.siteId,
          domain: req.domain,
          target: req.hostedUrl,
          validationKeyUrl: req.validationKeyUrl,
        }),
      });
      if (!response.ok) {
        const detail = `Pi Core Team DNS API returned HTTP ${response.status}.`;
        siteState.set(req.siteId, { domain: req.domain, status: 'FAILED', detail });
        return {
          driver: this.id,
          domain: req.domain,
          status: 'FAILED',
          hostedUrl: req.hostedUrl,
          records: [],
          instructions: [],
          detail,
        };
      }
      const detail = 'Native DNS provision request accepted by the Pi Core Team API.';
      siteState.set(req.siteId, { domain: req.domain, status: 'PENDING', detail });
      return {
        driver: this.id,
        domain: req.domain,
        status: 'PENDING',
        hostedUrl: req.hostedUrl,
        records: [],
        instructions: ['Wait for Pi Core Team DNS delegation to complete, then call verify.'],
        detail,
      };
    } catch (err) {
      const detail = `Pi Core Team DNS API was unreachable: ${(err as Error).message}`;
      siteState.set(req.siteId, { domain: req.domain, status: 'FAILED', detail });
      return {
        driver: this.id,
        domain: req.domain,
        status: 'FAILED',
        hostedUrl: req.hostedUrl,
        records: [],
        instructions: [],
        detail,
      };
    }
  }

  async verify(req: DomainProvisionRequest): Promise<DomainVerifyResult> {
    if (!piNetNativeDnsConfigured()) {
      return {
        driver: this.id,
        domain: req.domain,
        verified: false,
        status: 'PENDING_CORE_TEAM',
        detail: 'Cannot verify native DNS until Pi Core Team API credentials are configured.',
      };
    }
    const apiUrl = process.env.PINET_NATIVE_DNS_API_URL!.replace(/\/$/, '');
    const apiKey = process.env.PINET_NATIVE_DNS_API_KEY!;
    try {
      const response = await fetch(
        `${apiUrl}/domains/${encodeURIComponent(req.domain)}/verify`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ siteId: req.siteId }),
        },
      );
      const verified = response.ok;
      const status = verified ? 'VERIFIED' : 'FAILED';
      const detail = verified
        ? 'Pi Core Team API confirmed native DNS.'
        : `Pi Core Team verify returned HTTP ${response.status}.`;
      siteState.set(req.siteId, { domain: req.domain, status, detail });
      return { driver: this.id, domain: req.domain, verified, status, detail };
    } catch (err) {
      return {
        driver: this.id,
        domain: req.domain,
        verified: false,
        status: 'FAILED',
        detail: `Pi Core Team DNS API was unreachable: ${(err as Error).message}`,
      };
    }
  }

  async getStatus(siteId: string, domain: string | null): Promise<DomainStatusResult> {
    const state = siteState.get(siteId);
    if (!state) {
      return {
        driver: this.id,
        domain,
        status: domain ? 'PENDING' : 'UNATTACHED',
        detail: piNetNativeDnsConfigured()
          ? 'No native DNS attach recorded for this site yet.'
          : 'Native DNS driver selected; Pi Core Team API is not configured.',
      };
    }
    return {
      driver: this.id,
      domain: state.domain,
      status: state.status,
      detail: state.detail,
    };
  }

  async teardown(siteId: string, domain: string | null): Promise<void> {
    siteState.delete(siteId);
    if (!piNetNativeDnsConfigured() || !domain) return;
    const apiUrl = process.env.PINET_NATIVE_DNS_API_URL!.replace(/\/$/, '');
    const apiKey = process.env.PINET_NATIVE_DNS_API_KEY!;
    await fetch(`${apiUrl}/domains/${encodeURIComponent(domain)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${apiKey}` },
    }).catch(() => undefined);
  }

  getCapabilities(): DomainCapabilities {
    const configured = piNetNativeDnsConfigured();
    return {
      driver: this.id,
      nativeDns: true,
      requiresPiCoreTeam: true,
      configured,
      supportsValidationKey: true,
      supportsCustomCname: true,
      notes: configured
        ? ['Native DNS driver is configured and will call the Pi Core Team API.']
        : [
            'Adapter contract is active. Set PINET_NATIVE_DNS_API_URL and PINET_NATIVE_DNS_API_KEY to enable live calls.',
            'Until then, provision/verify return PENDING_CORE_TEAM and write no DNS.',
          ],
    };
  }
}

export function __resetPiNetNativeDnsDriverState(): void {
  siteState.clear();
}
