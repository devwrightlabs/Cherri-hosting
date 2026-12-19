import crypto from 'crypto';
import {
  IdempotencyRecord,
  ProviderDeploymentRecord,
  ProviderSiteRecord,
  ProviderStore,
} from './types';

export function createMemoryProviderStore(): ProviderStore {
  const sites = new Map<string, ProviderSiteRecord>();
  const idempotency = new Map<string, IdempotencyRecord>();

  function clone(site: ProviderSiteRecord): ProviderSiteRecord {
    return {
      ...site,
      deployments: site.deployments.map((d) => ({ ...d })),
    };
  }

  return {
    async createSite(data) {
      const now = new Date();
      const site: ProviderSiteRecord = {
        id: crypto.randomUUID(),
        name: data.name,
        tier: data.tier,
        runtime: data.runtime,
        status: 'PROVISIONING',
        liveUrl: null,
        previewUrl: null,
        activeDeploymentId: null,
        domain: null,
        domainStatus: 'UNATTACHED',
        domainDetail: null,
        piValidationKey: null,
        createdAt: now,
        updatedAt: now,
        deployments: [],
      };
      sites.set(site.id, site);
      return clone(site);
    },

    async getSite(id) {
      const site = sites.get(id);
      return site ? clone(site) : null;
    },

    async updateSite(id, data) {
      const site = sites.get(id);
      if (!site) throw new Error('Site not found');
      Object.assign(site, data, { updatedAt: new Date() });
      return clone(site);
    },

    async createDeployment(data) {
      const site = sites.get(data.siteId);
      if (!site) throw new Error('Site not found');
      const now = new Date();
      const deployment: ProviderDeploymentRecord = {
        id: crypto.randomUUID(),
        siteId: data.siteId,
        status: data.status,
        liveUrl: data.liveUrl,
        previewUrl: data.previewUrl,
        createdAt: now,
        updatedAt: now,
      };
      site.deployments.unshift(deployment);
      site.updatedAt = now;
      return { ...deployment };
    },

    async updateDeployment(id, data) {
      for (const site of sites.values()) {
        const deployment = site.deployments.find((d) => d.id === id);
        if (deployment) {
          Object.assign(deployment, data, { updatedAt: new Date() });
          return { ...deployment };
        }
      }
      throw new Error('Deployment not found');
    },

    async getIdempotency(key, method, path) {
      return idempotency.get(`${key}|${method}|${path}`) ?? null;
    },

    async saveIdempotency(record) {
      idempotency.set(
        `${record.idempotencyKey}|${record.method}|${record.path}`,
        { ...record },
      );
    },
  };
}
