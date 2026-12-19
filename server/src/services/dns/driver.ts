/**
 * Pluggable DNS / domain driver interface.
 *
 * Path A uses StandaloneUrlDomainDriver (Cherri-hosted URLs + validation-key.txt
 * + CNAME/TXT guidance). Path B swaps in PiNetNativeDnsDomainDriver via
 * DOMAIN_DRIVER=pinet-native-dns when Pi Core Team grants native DNS / webhook
 * access. The hosting engine only talks to this interface.
 */

export type DomainDriverId = 'standalone-url' | 'pinet-native-dns';

export type DomainProvisionStatus =
  | 'PENDING'
  | 'GUIDANCE'
  | 'VERIFIED'
  | 'FAILED'
  | 'PENDING_CORE_TEAM';

export interface DomainProvisionRequest {
  siteId: string;
  domain: string;
  hostedUrl: string;
  validationKeyUrl: string;
}

export interface DomainProvisionResult {
  driver: DomainDriverId;
  domain: string;
  status: DomainProvisionStatus;
  hostedUrl: string;
  records: Array<{ type: 'CNAME' | 'TXT' | 'A'; name: string; value: string }>;
  instructions: string[];
  detail: string;
}

export interface DomainVerifyResult {
  driver: DomainDriverId;
  domain: string;
  verified: boolean;
  status: DomainProvisionStatus;
  detail: string;
}

export interface DomainStatusResult {
  driver: DomainDriverId;
  domain: string | null;
  status: DomainProvisionStatus | 'UNATTACHED';
  detail: string;
}

export interface DomainCapabilities {
  driver: DomainDriverId;
  nativeDns: boolean;
  requiresPiCoreTeam: boolean;
  configured: boolean;
  supportsValidationKey: boolean;
  supportsCustomCname: boolean;
  notes: string[];
}

export interface DomainDriver {
  readonly id: DomainDriverId;
  provision(req: DomainProvisionRequest): Promise<DomainProvisionResult>;
  verify(req: DomainProvisionRequest): Promise<DomainVerifyResult>;
  getStatus(siteId: string, domain: string | null): Promise<DomainStatusResult>;
  teardown(siteId: string, domain: string | null): Promise<void>;
  getCapabilities(): DomainCapabilities;
}
