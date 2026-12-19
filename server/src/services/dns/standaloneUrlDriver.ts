/**
 * Standalone URL domain driver — Path A, active by default.
 *
 * Manages Cherri-hosted URLs, validation-key.txt verification, and CNAME/TXT
 * guidance. Zero Pi Core Team dependency. .pi resolution itself stays with
 * Pi Network; this driver never claims a .pi name is connected.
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

export class StandaloneUrlDomainDriver implements DomainDriver {
  readonly id = 'standalone-url' as const;

  async provision(req: DomainProvisionRequest): Promise<DomainProvisionResult> {
    const host = safeHost(req.hostedUrl);
    const records = [
      { type: 'CNAME' as const, name: req.domain, value: host },
      {
        type: 'TXT' as const,
        name: req.domain,
        value: `cherri-site=${req.siteId}`,
      },
    ];
    const instructions = [
      `Paste this Cherri URL into develop.pi: ${req.hostedUrl}`,
      `Pi will fetch ${req.validationKeyUrl} to verify ownership.`,
      `For a web2 custom domain, create a CNAME from ${req.domain} to ${host}.`,
      'A .pi name still resolves through Pi Network. After verification, point the .pi domain at the hosted URL in Pi\'s portal.',
    ];
    const result: DomainProvisionResult = {
      driver: this.id,
      domain: req.domain,
      status: 'GUIDANCE',
      hostedUrl: req.hostedUrl,
      records,
      instructions,
      detail:
        'Standalone mode: Cherri serves the hosted URL and validation-key.txt. DNS for .pi stays with Pi Network.',
    };
    siteState.set(req.siteId, {
      domain: req.domain,
      status: result.status,
      detail: result.detail,
    });
    return result;
  }

  async verify(req: DomainProvisionRequest): Promise<DomainVerifyResult> {
    const state = siteState.get(req.siteId);
    if (!state || state.domain !== req.domain) {
      return {
        driver: this.id,
        domain: req.domain,
        verified: false,
        status: 'FAILED',
        detail: 'Domain has not been attached on this site yet.',
      };
    }
    // Standalone verification is ownership of the hosted URL via validation-key,
    // not a claim that Pi has delegated DNS.
    siteState.set(req.siteId, {
      domain: req.domain,
      status: 'GUIDANCE',
      detail: 'Hosted URL is ready for develop.pi verification. DNS delegation is not claimed.',
    });
    return {
      driver: this.id,
      domain: req.domain,
      verified: false,
      status: 'GUIDANCE',
      detail:
        'Cherri cannot confirm .pi DNS from here. Serve validation-key.txt and complete verification in develop.pi.',
    };
  }

  async getStatus(siteId: string, domain: string | null): Promise<DomainStatusResult> {
    const state = siteState.get(siteId);
    if (!state) {
      return {
        driver: this.id,
        domain,
        status: domain ? 'PENDING' : 'UNATTACHED',
        detail: domain
          ? 'Domain recorded; attach it through provision() to get guidance.'
          : 'No domain attached.',
      };
    }
    return {
      driver: this.id,
      domain: state.domain,
      status: state.status,
      detail: state.detail,
    };
  }

  async teardown(siteId: string, _domain: string | null): Promise<void> {
    siteState.delete(siteId);
  }

  getCapabilities(): DomainCapabilities {
    return {
      driver: this.id,
      nativeDns: false,
      requiresPiCoreTeam: false,
      configured: true,
      supportsValidationKey: true,
      supportsCustomCname: true,
      notes: [
        'Active by default. Works with Cherri-hosted URLs and validation-key.txt.',
        'Does not require Pi Core Team DNS permission.',
      ],
    };
  }
}

function safeHost(hostedUrl: string): string {
  try {
    return new URL(hostedUrl).host;
  } catch {
    return hostedUrl.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }
}

/** Test seam: clear in-memory attach state between cases. */
export function __resetStandaloneUrlDriverState(): void {
  siteState.clear();
}
