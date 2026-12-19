export type ProviderTier = 'FREE' | 'FULL_STACK';
export type ProviderRuntime = 'static' | 'node' | 'python';

export interface ProviderDeploymentRecord {
  id: string;
  siteId: string;
  status: string;
  liveUrl: string | null;
  previewUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProviderSiteRecord {
  id: string;
  name: string;
  tier: string;
  runtime: string;
  status: string;
  liveUrl: string | null;
  previewUrl: string | null;
  activeDeploymentId: string | null;
  domain: string | null;
  domainStatus: string;
  domainDetail: string | null;
  piValidationKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  deployments: ProviderDeploymentRecord[];
}

export interface IdempotencyRecord {
  idempotencyKey: string;
  method: string;
  path: string;
  responseStatus: number;
  responseBody: string;
}

export interface ProviderStore {
  createSite(data: {
    name: string;
    tier: string;
    runtime: string;
  }): Promise<ProviderSiteRecord>;
  getSite(id: string): Promise<ProviderSiteRecord | null>;
  updateSite(
    id: string,
    data: Partial<
      Pick<
        ProviderSiteRecord,
        | 'status'
        | 'liveUrl'
        | 'previewUrl'
        | 'activeDeploymentId'
        | 'domain'
        | 'domainStatus'
        | 'domainDetail'
        | 'piValidationKey'
      >
    >,
  ): Promise<ProviderSiteRecord>;
  createDeployment(data: {
    siteId: string;
    status: string;
    liveUrl: string | null;
    previewUrl: string | null;
  }): Promise<ProviderDeploymentRecord>;
  updateDeployment(
    id: string,
    data: Partial<Pick<ProviderDeploymentRecord, 'status' | 'liveUrl' | 'previewUrl'>>,
  ): Promise<ProviderDeploymentRecord>;
  getIdempotency(
    key: string,
    method: string,
    path: string,
  ): Promise<IdempotencyRecord | null>;
  saveIdempotency(record: IdempotencyRecord): Promise<void>;
}
