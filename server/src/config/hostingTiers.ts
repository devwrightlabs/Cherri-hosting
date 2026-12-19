/**
 * Hosting capability tiers — Free vs Paid Full-Stack.
 *
 * These definitions describe what the hosting engine can provision. They sit
 * beside the existing billing catalog (FREE / TIER1–TIER4) and do not replace
 * it: any paid user tier maps to FULL_STACK entitlements; FREE stays static.
 *
 * Path A (standalone) and Path B (provider API) both read this table so a
 * partner sees the same capabilities a dashboard user sees.
 */

export type HostingTierId = 'FREE' | 'FULL_STACK';

export interface HostingCapability {
  id: string;
  label: string;
  detail: string;
}

export interface HostingTierDefinition {
  id: HostingTierId;
  name: string;
  paidInPi: boolean;
  summary: string;
  capabilities: HostingCapability[];
  limits: {
    projects: number;
    storageMb: number;
    customDomains: number;
    backendWorkers: number;
  };
}

export const HOSTING_TIERS: Record<HostingTierId, HostingTierDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    paidInPi: false,
    summary:
      'Static and frontend hosting with automatic Pi domain verification, Pi Browser headers, and PiNet metadata.',
    capabilities: [
      {
        id: 'static_hosting',
        label: 'Static / frontend hosting',
        detail: 'Publish HTML, CSS, and JS. Optional Pinata IPFS pin for a permanent CID.',
      },
      {
        id: 'cloudflare_edge',
        label: 'Cloudflare Edge delivery',
        detail: 'Default static hosting on R2 prefixes and the edge router. Local /hosted URLs work without Cloudflare keys.',
      },
      {
        id: 'ipfs_addon',
        label: 'Optional Pinata IPFS add-on',
        detail: 'Pin the same build to IPFS and keep the CID as a portable address.',
      },
      {
        id: 'validation_key',
        label: 'Automatic validation-key.txt',
        detail: 'Paste the key from develop.pi; Cherri serves it as plain text at /validation-key.txt.',
      },
      {
        id: 'pi_browser_csp',
        label: 'Pi Browser CSP headers',
        detail: 'Hosted responses allow sdk.minepi.com and PiNet framing, and omit X-Frame-Options.',
      },
      {
        id: 'pinet_metadata',
        label: 'PiNet metadata endpoints',
        detail: 'Manifest and Open Graph fields: title, description, icon, preview/live URL, verification status.',
      },
    ],
    limits: {
      projects: 1,
      storageMb: 500,
      customDomains: 0,
      backendWorkers: 0,
    },
  },
  FULL_STACK: {
    id: 'FULL_STACK',
    name: 'Paid Full-Stack',
    paidInPi: true,
    summary:
      'Everything in Free, plus a managed database, backend Workers, file storage, Pi-only auth, secrets, custom HTTPS domains, backups, and logs. Paid in Pi.',
    capabilities: [
      {
        id: 'static_hosting',
        label: 'Static / frontend hosting',
        detail: 'Same frontend hosting, validation-key, CSP, and PiNet metadata as Free.',
      },
      {
        id: 'managed_database',
        label: 'Managed database',
        detail: 'Cloudflare D1 or Postgres for app data. Provisioned only after payment is confirmed.',
      },
      {
        id: 'backend_workers',
        label: 'Backend API Workers',
        detail: 'Server-side routes for the hosted app, separate from the static frontend.',
      },
      {
        id: 'r2_storage',
        label: 'R2 file storage',
        detail: 'Object storage for user uploads and generated files.',
      },
      {
        id: 'pi_app_studio_auth',
        label: 'Pi-only App Studio Auth',
        detail: 'Pre-wired Pi identity for the hosted app. No email/password accounts.',
      },
      {
        id: 'encrypted_secrets',
        label: 'Encrypted env secrets',
        detail: 'App secrets stored encrypted at rest and injected at runtime, never written into the static bundle.',
      },
      {
        id: 'custom_https_domains',
        label: 'Custom HTTPS domains',
        detail: 'Attach a custom domain with HTTPS. .pi resolution stays under Pi Network control until Path B native DNS is enabled.',
      },
      {
        id: 'backups_logs',
        label: 'Automated backups and logs',
        detail: 'Periodic database backups and request logs for the paid backend.',
      },
    ],
    limits: {
      projects: 999,
      storageMb: 10240,
      customDomains: 5,
      backendWorkers: 1,
    },
  },
};

export function listHostingTiers(): HostingTierDefinition[] {
  return [HOSTING_TIERS.FREE, HOSTING_TIERS.FULL_STACK];
}

/** Map the existing user billing tier onto hosting entitlements. */
export function hostingTierForUserTier(userTier: string | undefined): HostingTierId {
  if (!userTier || userTier === 'FREE') return 'FREE';
  return 'FULL_STACK';
}

export function getHostingTier(id: HostingTierId): HostingTierDefinition {
  return HOSTING_TIERS[id];
}
