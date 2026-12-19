import crypto from 'node:crypto';
import { isCloudflareConfigured } from '../../utils/integrations';
import {
  localPreviewUrl,
  writeBundle,
  writeCurrentPointer,
} from './localBundleStore';
import { livePagesClientFromEnv } from './cloudflarePagesClient';
import type {
  CloudflareDeployOptions,
  CloudflareDeployResult,
  CloudflareRollbackResult,
  DeployBundle,
  PagesDeployClient,
} from './types';

export class CloudflareHostingProvider {
  private readonly pagesClient: PagesDeployClient | null;

  constructor(opts?: { pagesClient?: PagesDeployClient | null }) {
    this.pagesClient =
      opts && 'pagesClient' in opts
        ? opts.pagesClient ?? null
        : livePagesClientFromEnv();
  }

  async deploy(
    bundle: DeployBundle,
    options: CloudflareDeployOptions,
  ): Promise<CloudflareDeployResult> {
    const size = bundle.files.reduce((acc, file) => acc + file.buffer.length, 0);
    const entry = bundle.files.some((f) => f.path === 'index.html')
      ? 'index.html'
      : bundle.files[0]?.path ?? 'index.html';

    // Always persist a local copy so rollbacks and local previews still work
    // even when a later live Pages call is used.
    writeBundle(bundle.projectId, options.versionNumber, bundle.files);
    writeCurrentPointer(bundle.projectId, options.versionNumber);

    if (this.pagesClient && isCloudflareConfigured()) {
      const live = await this.pagesClient.deploy(bundle, options.versionNumber);
      return {
        hostingTarget: 'CLOUDFLARE',
        mode: 'cloudflare-pages',
        versionNumber: options.versionNumber,
        previewUrl: live.previewUrl,
        cloudflareDeploymentId: live.deploymentId,
        size,
      };
    }

    // If a test injected a pagesClient without env credentials, still use it.
    if (this.pagesClient && !isCloudflareConfigured()) {
      const live = await this.pagesClient.deploy(bundle, options.versionNumber);
      return {
        hostingTarget: 'CLOUDFLARE',
        mode: 'cloudflare-pages',
        versionNumber: options.versionNumber,
        previewUrl: live.previewUrl,
        cloudflareDeploymentId: live.deploymentId,
        size,
      };
    }

    return {
      hostingTarget: 'CLOUDFLARE',
      mode: 'local-preview',
      versionNumber: options.versionNumber,
      previewUrl: localPreviewUrl(bundle.projectId, options.versionNumber, entry),
      cloudflareDeploymentId: `local_${crypto.randomUUID()}`,
      size,
    };
  }

  async rollback(opts: {
    projectId: string;
    versionNumber: number;
    cloudflareDeploymentId: string;
    previewUrl: string;
  }): Promise<CloudflareRollbackResult> {
    writeCurrentPointer(opts.projectId, opts.versionNumber);

    if (
      this.pagesClient &&
      opts.cloudflareDeploymentId &&
      !opts.cloudflareDeploymentId.startsWith('local_')
    ) {
      return this.pagesClient.rollback(opts.cloudflareDeploymentId);
    }

    return { previewUrl: opts.previewUrl };
  }
}
