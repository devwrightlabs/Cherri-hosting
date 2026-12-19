import { prisma } from '../../utils/prismaClient';
import {
  IdempotencyRecord,
  ProviderDeploymentRecord,
  ProviderSiteRecord,
  ProviderStore,
} from './types';

function mapDeployment(row: {
  id: string;
  siteId: string;
  status: string;
  liveUrl: string | null;
  previewUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ProviderDeploymentRecord {
  return { ...row };
}

function mapSite(row: {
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
  deployments: Array<{
    id: string;
    siteId: string;
    status: string;
    liveUrl: string | null;
    previewUrl: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
}): ProviderSiteRecord {
  return {
    ...row,
    deployments: row.deployments.map(mapDeployment),
  };
}

export function createPrismaProviderStore(): ProviderStore {
  return {
    async createSite(data) {
      const row = await prisma.providerSite.create({
        data: {
          name: data.name,
          tier: data.tier,
          runtime: data.runtime,
          status: 'PROVISIONING',
        },
        include: { deployments: { orderBy: { createdAt: 'desc' } } },
      });
      return mapSite(row);
    },

    async getSite(id) {
      const row = await prisma.providerSite.findUnique({
        where: { id },
        include: { deployments: { orderBy: { createdAt: 'desc' } } },
      });
      return row ? mapSite(row) : null;
    },

    async updateSite(id, data) {
      const row = await prisma.providerSite.update({
        where: { id },
        data,
        include: { deployments: { orderBy: { createdAt: 'desc' } } },
      });
      return mapSite(row);
    },

    async createDeployment(data) {
      const row = await prisma.providerDeployment.create({ data });
      return mapDeployment(row);
    },

    async updateDeployment(id, data) {
      const row = await prisma.providerDeployment.update({
        where: { id },
        data,
      });
      return mapDeployment(row);
    },

    async getIdempotency(key, method, path) {
      const row = await prisma.providerIdempotencyRecord.findUnique({
        where: {
          idempotencyKey_method_path: {
            idempotencyKey: key,
            method,
            path,
          },
        },
      });
      if (!row) return null;
      return {
        idempotencyKey: row.idempotencyKey,
        method: row.method,
        path: row.path,
        responseStatus: row.responseStatus,
        responseBody: row.responseBody,
      };
    },

    async saveIdempotency(record: IdempotencyRecord) {
      await prisma.providerIdempotencyRecord.create({ data: record });
    },
  };
}
