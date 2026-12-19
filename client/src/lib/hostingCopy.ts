export const HOSTING_ENGINE_BADGE =
  'Cloudflare Edge (Instant Preview & Rollbacks — Default)';

export const IPFS_ADDON_LABEL = 'Enable IPFS add-on';

export const IPFS_ADDON_EXPLANATION =
  'Cloudflare Edge publishes your site with an instant preview URL and version history. Turn on Decentralized IPFS Pinning only if you also want a content-addressed IPFS copy. Deploys still succeed if Pinata is not configured.';

export const DEPLOY_PROGRESS_STEPS = [
  'Validating',
  'Uploading to Cloudflare Edge',
  'Live',
] as const;

export function rollbackLabel(versionNumber: number): string {
  return `Roll back to v${versionNumber}`;
}

export function hostingTargetLabel(target?: string | null, ipfsPinned?: boolean): string {
  if (target === 'CLOUDFLARE_IPFS' || ipfsPinned) return 'Cloudflare Edge';
  return 'Cloudflare Edge';
}
