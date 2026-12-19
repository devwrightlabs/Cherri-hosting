import { listHostingTiers } from '../../config/hostingTiers';
import { getDomainDriver } from '../dns/selectDriver';
import {
  hostedSiteUrl,
  hostedValidationKeyUrl,
  publicBaseUrl,
} from '../hostedUrls';
import { ProviderStore, ProviderSiteRecord } from './types';

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export function providerCapabilities() {
  const driver = getDomainDriver();
  return {
    version: 'v1',
    tiers: listHostingTiers().map((tier) => ({
      id: tier.id,
      name: tier.name,
      paidInPi: tier.paidInPi,
      limits: tier.limits,
      capabilities: tier.capabilities.map((c) => c.id),
    })),
    runtimes: ['static', 'node', 'python'],
    dnsDriver: driver.getCapabilities(),
    piAuthMode: 'app-studio',
    limits: {
      maxSitesPerRequest: 1,
      idempotencyKeyMaxLength: 128,
    },
  };
}

export async function provisionSite(
  store: ProviderStore,
  input: { name: string; tier: string; runtime: string },
  baseUrl: string,
): Promise<ProviderSiteRecord> {
  const site = await store.createSite(input);
  const liveUrl = hostedSiteUrl(site.id, baseUrl);
  return store.updateSite(site.id, {
    status: 'ACTIVE',
    liveUrl,
    previewUrl: liveUrl,
  });
}

export async function deploySite(
  store: ProviderStore,
  siteId: string,
  baseUrl: string,
): Promise<{ site: ProviderSiteRecord; deploymentId: string; liveUrl: string; previewUrl: string }> {
  const site = await store.getSite(siteId);
  if (!site) throw new ProviderError('Site not found', 404);
  if (site.status === 'TORN_DOWN') {
    throw new ProviderError('Site has been torn down', 409);
  }

  if (site.activeDeploymentId) {
    await store.updateDeployment(site.activeDeploymentId, { status: 'SUPERSEDED' });
  }

  const liveUrl = hostedSiteUrl(site.id, baseUrl);
  const deployment = await store.createDeployment({
    siteId: site.id,
    status: 'ACTIVE',
    liveUrl,
    previewUrl: `${liveUrl}?preview=1`,
  });
  const updated = await store.updateSite(site.id, {
    status: 'ACTIVE',
    activeDeploymentId: deployment.id,
    liveUrl: deployment.liveUrl,
    previewUrl: deployment.previewUrl,
  });
  return {
    site: updated,
    deploymentId: deployment.id,
    liveUrl: deployment.liveUrl!,
    previewUrl: deployment.previewUrl!,
  };
}

export async function attachDomain(
  store: ProviderStore,
  siteId: string,
  domain: string,
  baseUrl: string,
) {
  const site = await store.getSite(siteId);
  if (!site) throw new ProviderError('Site not found', 404);

  const driver = getDomainDriver();
  const hostedUrl = site.liveUrl ?? hostedSiteUrl(site.id, baseUrl);
  const result = await driver.provision({
    siteId: site.id,
    domain,
    hostedUrl,
    validationKeyUrl: hostedValidationKeyUrl(site.id, baseUrl),
  });
  const updated = await store.updateSite(site.id, {
    domain,
    domainStatus: result.status,
    domainDetail: result.detail,
  });
  return { site: updated, domain: result };
}

export async function siteStatus(store: ProviderStore, siteId: string) {
  const site = await store.getSite(siteId);
  if (!site) throw new ProviderError('Site not found', 404);
  const driver = getDomainDriver();
  const domain = await driver.getStatus(site.id, site.domain);
  const active = site.deployments.find((d) => d.id === site.activeDeploymentId) ?? null;
  return {
    id: site.id,
    name: site.name,
    health: site.status === 'ACTIVE' ? 'ok' : site.status.toLowerCase(),
    status: site.status,
    tier: site.tier,
    runtime: site.runtime,
    liveUrl: site.liveUrl,
    previewUrl: site.previewUrl,
    activeDeployment: active,
    domain: {
      name: site.domain,
      status: site.domainStatus,
      detail: site.domainDetail,
      driver: domain,
    },
    validationKeySet: Boolean(site.piValidationKey),
    resourceUsage: {
      deployments: site.deployments.length,
      storageBytes: 0,
    },
  };
}

export async function rollbackSite(
  store: ProviderStore,
  siteId: string,
  deploymentId: string,
) {
  const site = await store.getSite(siteId);
  if (!site) throw new ProviderError('Site not found', 404);
  const target = site.deployments.find((d) => d.id === deploymentId);
  if (!target) throw new ProviderError('Deployment not found', 404);
  if (site.activeDeploymentId === deploymentId) {
    throw new ProviderError('That deployment is already active', 409);
  }
  if (site.activeDeploymentId) {
    await store.updateDeployment(site.activeDeploymentId, { status: 'ROLLED_BACK' });
  }
  await store.updateDeployment(target.id, { status: 'ACTIVE' });
  const updated = await store.updateSite(site.id, {
    activeDeploymentId: target.id,
    liveUrl: target.liveUrl,
    previewUrl: target.previewUrl,
    status: 'ACTIVE',
  });
  return { site: updated, deploymentId: target.id };
}

export async function setSiteValidationKey(
  store: ProviderStore,
  siteId: string,
  key: string,
) {
  const site = await store.getSite(siteId);
  if (!site) throw new ProviderError('Site not found', 404);
  return store.updateSite(site.id, { piValidationKey: key });
}

export function requestBaseUrl(host?: string, proto?: string): string {
  return publicBaseUrl(host, proto);
}
