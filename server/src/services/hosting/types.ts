import type { DeployFile } from '../../utils/deployFiles';

export type HostingTarget = 'CLOUDFLARE' | 'CLOUDFLARE_IPFS';
export type HostingMode = 'cloudflare-r2' | 'local-preview';

export interface DeployBundle {
  projectId: string;
  projectName: string;
  files: DeployFile[];
  deployId?: string;
  slug?: string;
  customDomain?: string | null;
}

export interface CloudflareDeployOptions {
  versionNumber: number;
  deployId?: string;
}

export interface CloudflareDeployResult {
  hostingTarget: 'CLOUDFLARE';
  mode: HostingMode;
  versionNumber: number;
  previewUrl: string;
  cloudflareDeploymentId: string;
  size: number;
  r2Prefix: string;
}

export interface CloudflareRollbackResult {
  previewUrl: string;
}

export interface PagesDeployClient {
  deploy(bundle: DeployBundle, versionNumber: number): Promise<{
    deploymentId: string;
    previewUrl: string;
  }>;
  rollback(deploymentId: string): Promise<{ previewUrl: string }>;
}

export type PinataPinFn = (
  files: DeployFile[],
  projectName: string,
) => Promise<{ cid: string; size: number }>;

export interface HybridDeployOptions {
  ipfsAddon: boolean;
  deployId?: string;
}

export interface HybridDeployResult {
  hostingTarget: HostingTarget;
  mode: HostingMode;
  versionNumber: number;
  previewUrl: string;
  cloudflareDeploymentId: string;
  size: number;
  cid: string;
  ipfsPinned: boolean;
  ipfsAddonMessage: string | null;
  r2Prefix?: string;
}

export interface StoredVersion {
  projectId: string;
  versionNumber: number;
  previewUrl: string;
  cloudflareDeploymentId: string;
  hostingTarget: HostingTarget;
  cid: string;
  isCurrent: boolean;
  createdAt: string;
  deployId?: string;
}

export interface VersionStore {
  nextVersionNumber(projectId: string): number;
  record(version: StoredVersion): void;
  list(projectId: string): StoredVersion[];
  get(projectId: string, versionNumber: number): StoredVersion | undefined;
  getCurrent(projectId: string): StoredVersion | undefined;
  setCurrent(projectId: string, versionNumber: number): StoredVersion;
}
