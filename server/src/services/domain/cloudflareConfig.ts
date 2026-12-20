/**
 * Cloudflare DNS credential gate.
 *
 * Both CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID are required before any
 * DNS call. A missing value is a configuration error, never a successful
 * no-op. CLOUDFLARE_ZONE_NAME is optional; when omitted the provider learns
 * the zone name from the API before deciding whether a hostname belongs to it.
 */

import { DomainProviderNotConfiguredError } from './DomainProvider';

export interface CloudflareConfig {
  token: string;
  zoneId: string;
  /** Lowercase zone apex, or null when the operator did not set it. */
  zoneName: string | null;
}

export interface CloudflareConfigMissing {
  ok: false;
  missing: string[];
}

export function readCloudflareConfig(
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; config: CloudflareConfig } | CloudflareConfigMissing {
  const token = env.CLOUDFLARE_API_TOKEN?.trim() ?? '';
  const zoneId = env.CLOUDFLARE_ZONE_ID?.trim() ?? '';
  const zoneNameRaw = env.CLOUDFLARE_ZONE_NAME?.trim() ?? '';
  const missing: string[] = [];
  if (!token) missing.push('CLOUDFLARE_API_TOKEN');
  if (!zoneId) missing.push('CLOUDFLARE_ZONE_ID');
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: {
      token,
      zoneId,
      zoneName: zoneNameRaw ? zoneNameRaw.toLowerCase().replace(/\.$/, '') : null,
    },
  };
}

export function isCloudflareDnsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return readCloudflareConfig(env).ok;
}

export function requireCloudflareConfig(env: NodeJS.ProcessEnv = process.env): CloudflareConfig {
  const read = readCloudflareConfig(env);
  if (!read.ok) {
    const list = read.missing.join(' and ');
    throw new DomainProviderNotConfiguredError(
      'cloudflare',
      `Cloudflare DNS is not configured. Set ${list}. No DNS records were read or changed.`,
    );
  }
  return read.config;
}
