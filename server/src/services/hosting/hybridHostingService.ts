import crypto from 'node:crypto';
import { isPinataConfigured } from '../../utils/integrations';
import { CloudflareHostingProvider } from './cloudflareHostingProvider';
import { PinataIpfsProvider } from './pinataIpfsProvider';
import { InMemoryVersionStore } from './versionStore';
import type {
  DeployBundle,
  HybridDeployOptions,
  HybridDeployResult,
  StoredVersion,
  VersionStore,
} from './types';

export const PINATA_ADDON_UNCONFIGURED_MESSAGE =
  'IPFS pinning add-on is on, but Pinata is not configured. Your site is live on Cloudflare Edge. To pin to IPFS, set PINATA_JWT (or PINATA_API_KEY and PINATA_API_SECRET) and redeploy with the add-on enabled.';

export class HybridHostingService {
  constructor(
    private readonly deps: {
      cloudflare: CloudflareHostingProvider;
      pinata: PinataIpfsProvider;
      versions: VersionStore;
    },
  ) {}

  async deploy(
    bundle: DeployBundle,
    options: HybridDeployOptions,
  ): Promise<HybridDeployResult> {
    const versionNumber = this.deps.versions.nextVersionNumber(bundle.projectId);
    const deployId =
      options.deployId ||
      bundle.deployId ||
      `dep_${crypto.randomUUID()}`;
    const cf = await this.deps.cloudflare.deploy(
      { ...bundle, deployId },
      { versionNumber, deployId },
    );

    let cid = '';
    let ipfsPinned = false;
    let ipfsAddonMessage: string | null = null;
    let hostingTarget: HybridDeployResult['hostingTarget'] = 'CLOUDFLARE';

    if (options.ipfsAddon) {
      if (!isPinataConfigured()) {
        ipfsAddonMessage = PINATA_ADDON_UNCONFIGURED_MESSAGE;
      } else {
        try {
          const pinned = await this.deps.pinata.pin(bundle.files, bundle.projectName);
          cid = pinned.cid;
          ipfsPinned = true;
          hostingTarget = 'CLOUDFLARE_IPFS';
        } catch (err) {
          ipfsAddonMessage =
            err instanceof Error
              ? `Cloudflare deploy succeeded, but IPFS pinning failed: ${err.message}`
              : 'Cloudflare deploy succeeded, but IPFS pinning failed.';
        }
      }
    }

    const stored: StoredVersion = {
      projectId: bundle.projectId,
      versionNumber,
      previewUrl: cf.previewUrl,
      cloudflareDeploymentId: cf.cloudflareDeploymentId,
      hostingTarget,
      cid,
      isCurrent: true,
      createdAt: new Date().toISOString(),
      deployId,
    };
    this.deps.versions.record(stored);

    return {
      hostingTarget,
      mode: cf.mode,
      versionNumber,
      previewUrl: cf.previewUrl,
      cloudflareDeploymentId: cf.cloudflareDeploymentId,
      size: cf.size,
      cid,
      ipfsPinned,
      ipfsAddonMessage,
      r2Prefix: cf.r2Prefix,
    };
  }

  async rollback(projectId: string, versionNumber: number): Promise<StoredVersion> {
    const target = this.deps.versions.get(projectId, versionNumber);
    if (!target) {
      throw new Error(`Cannot roll back: version ${versionNumber} was not found.`);
    }
    await this.deps.cloudflare.rollback({
      projectId,
      versionNumber,
      cloudflareDeploymentId: target.cloudflareDeploymentId,
      previewUrl: target.previewUrl,
    });
    return this.deps.versions.setCurrent(projectId, versionNumber);
  }
}

export function createDefaultHybridHostingService(): HybridHostingService {
  return new HybridHostingService({
    cloudflare: new CloudflareHostingProvider(),
    pinata: new PinataIpfsProvider(),
    versions: new InMemoryVersionStore(),
  });
}
