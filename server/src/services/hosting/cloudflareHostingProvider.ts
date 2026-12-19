import crypto from 'node:crypto';
import {
  localPreviewUrl,
  writeBundle,
  writeCurrentPointer,
} from './localBundleStore';
import {
  createObjectStore,
  isLiveR2Configured,
  readActivePointer,
  uploadDeployBundle,
  writeActivePointer,
  type ObjectStore,
} from './r2ObjectStore';
import { publicAppUrl } from './localBundleStore';
import { CHERRI_CSP } from '../../middleware/securityHeaders';
import type { DeployFile } from '../../utils/deployFiles';
import type {
  CloudflareDeployOptions,
  CloudflareDeployResult,
  CloudflareRollbackResult,
  DeployBundle,
} from './types';

function withHostingMetadata(files: DeployFile[]): DeployFile[] {
  const next = [...files];
  if (!next.some((file) => file.path === '_headers')) {
    next.push({
      path: '_headers',
      mimeType: 'text/plain',
      buffer: Buffer.from(`/*\n  Content-Security-Policy: ${CHERRI_CSP}\n`),
    });
  }
  return next;
}

function slugFor(bundle: DeployBundle): string {
  const raw = (bundle.slug || bundle.projectId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return raw.length > 0 ? raw.slice(0, 128) : 'site';
}

function deployIdFor(bundle: DeployBundle, options: CloudflareDeployOptions): string {
  const raw = (options.deployId || bundle.deployId || `dep_v${options.versionNumber}_${crypto.randomUUID()}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  return raw.slice(0, 128);
}

export class CloudflareHostingProvider {
  private readonly store: ObjectStore;

  constructor(opts?: { objectStore?: ObjectStore }) {
    this.store = opts?.objectStore ?? createObjectStore();
  }

  async deploy(
    bundle: DeployBundle,
    options: CloudflareDeployOptions,
  ): Promise<CloudflareDeployResult> {
    const entry = bundle.files.some((f) => f.path === 'index.html')
      ? 'index.html'
      : bundle.files[0]?.path ?? 'index.html';
    const slug = slugFor(bundle);
    const deployId = deployIdFor(bundle, options);

    const projectId = bundle.projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const files = withHostingMetadata(bundle.files);
    writeBundle(bundle.projectId, options.versionNumber, files);
    writeCurrentPointer(bundle.projectId, options.versionNumber);

    const uploaded = await uploadDeployBundle({
      store: this.store,
      projectId,
      deployId,
      slug,
      files,
    });

    await writeActivePointer(
      this.store,
      {
        projectId,
        deployId,
        slug,
        versionNumber: options.versionNumber,
        updatedAt: new Date().toISOString(),
      },
      bundle.customDomain,
    );

    const live = isLiveR2Configured();
    const previewUrl = live
      ? `${(process.env.PUBLIC_EDGE_URL?.trim() || publicAppUrl()).replace(/\/$/, '')}/hosted/${encodeURIComponent(slug)}/${entry}`
      : localPreviewUrl(bundle.projectId, options.versionNumber, entry);

    return {
      hostingTarget: 'CLOUDFLARE',
      mode: live ? 'cloudflare-r2' : 'local-preview',
      versionNumber: options.versionNumber,
      previewUrl,
      cloudflareDeploymentId: deployId,
      size: uploaded.size,
      r2Prefix: uploaded.prefix,
    };
  }

  async rollback(opts: {
    projectId: string;
    versionNumber: number;
    cloudflareDeploymentId: string;
    previewUrl: string;
    slug?: string;
  }): Promise<CloudflareRollbackResult> {
    writeCurrentPointer(opts.projectId, opts.versionNumber);

    const projectId = opts.projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const current = await readActivePointer(this.store, projectId);
    const deployId = (opts.cloudflareDeploymentId || current?.deployId || '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);
    if (!deployId) {
      throw new Error('Cannot roll back: missing deploy id for the target version.');
    }

    await writeActivePointer(this.store, {
      projectId,
      deployId,
      slug: opts.slug || current?.slug || projectId,
      versionNumber: opts.versionNumber,
      updatedAt: new Date().toISOString(),
    });

    return { previewUrl: opts.previewUrl };
  }
}
