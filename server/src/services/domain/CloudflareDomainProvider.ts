/**
 * CloudflareDomainProvider — production DNS provider.
 *
 * Talks to the Cloudflare API v4 DNS endpoints with a bearer API token.
 * Every method checks CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID first and
 * throws DomainProviderNotConfiguredError before any HTTP call when either
 * is missing. API failures throw; they are never reported as a successful
 * write.
 *
 * https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/
 */

import { isValidCid, liveUrlForCid } from '../../utils/gateway';
import { requireCloudflareConfig, CloudflareConfig } from './cloudflareConfig';
import {
  DomainMapping,
  DomainProvider,
  DnsRecord,
  DnsRecordType,
  DomainProviderNotConfiguredError,
  SslStatus,
  ConnectResult,
} from './DomainProvider';
import {
  dnslinkForCid,
  dnslinkRecordName,
  fqdnForRecord,
  hostnameInZone,
  normalizeHostname,
} from './hostnames';
import type { FetchLike } from './dnslinkVerify';

const API_BASE = 'https://api.cloudflare.com/client/v4';

interface CfError {
  code?: number;
  message?: string;
}

interface CfEnvelope<T> {
  success?: boolean;
  errors?: CfError[];
  result?: T;
}

interface CfDnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl?: number;
  priority?: number;
  proxied?: boolean;
}

interface CfZone {
  id: string;
  name: string;
  status?: string;
  name_servers?: string[];
}

interface CfCertPack {
  status?: string;
  certificates?: { expires_on?: string }[];
}

interface CfUniversalSsl {
  enabled?: boolean;
}

export class CloudflareApiError extends Error {
  readonly status: number;
  readonly errors: CfError[];
  constructor(status: number, message: string, errors: CfError[] = []) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
    this.errors = errors;
  }
}

/** Thrown when a hostname is not inside the configured zone. DNS is not changed. */
export class DomainOutsideZoneError extends Error {
  readonly code = 'OUTSIDE_ZONE';
  constructor(hostname: string, zone: string) {
    super(
      `Hostname ${hostname} is outside the configured Cloudflare zone "${zone}". DNS was not changed.`,
    );
    this.name = 'DomainOutsideZoneError';
  }
}

export interface PublishedDnslink {
  id: string;
  name: string;
  content: string;
}

function mapRecord(r: CfDnsRecord): DnsRecord {
  const type = r.type as DnsRecordType;
  return {
    type,
    name: r.name,
    content: r.content,
    ttl: r.ttl,
    priority: r.priority,
  };
}

export class CloudflareDomainProvider implements DomainProvider {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async connectDomain(domain: string): Promise<ConnectResult> {
    const cfg = this.config();
    const hostname = normalizeHostname(domain);
    const zone = await this.getZone(cfg);
    if (!hostnameInZone(hostname, zone.name)) {
      throw new DomainOutsideZoneError(hostname, zone.name);
    }
    const pendingSteps: string[] = [];
    if (zone.status && zone.status !== 'active') {
      const ns = (zone.name_servers ?? []).join(', ') || 'the nameservers Cloudflare shows for this zone';
      pendingSteps.push(
        `The Cloudflare zone "${zone.name}" is ${zone.status}. Point the domain's nameservers at ${ns} before records will resolve.`,
      );
    }
    return { domain: hostname, pendingSteps };
  }

  async listRecords(domain: string): Promise<DnsRecord[]> {
    const cfg = this.config();
    const hostname = await this.hostnameInConfiguredZone(cfg, domain);
    const apex = await this.listNamed(cfg, hostname);
    const link = hostname.startsWith('_dnslink.')
      ? []
      : await this.listNamed(cfg, dnslinkRecordName(hostname));
    return [...apex, ...link].map(mapRecord);
  }

  async upsertRecord(domain: string, record: DnsRecord): Promise<DnsRecord> {
    const published = await this.upsertCfRecord(domain, record);
    return mapRecord(published);
  }

  async deleteRecord(
    domain: string,
    record: Pick<DnsRecord, 'type' | 'name' | 'content'>,
  ): Promise<void> {
    const cfg = this.config();
    const hostname = await this.hostnameInConfiguredZone(cfg, domain);
    const fqdn = fqdnForRecord(hostname, record.name);
    const existing = await this.listNamed(cfg, fqdn, record.type);
    const targets = existing.filter((r) => r.content === record.content);
    for (const row of targets) {
      await this.request<CfDnsRecord>(
        cfg,
        'DELETE',
        `/zones/${cfg.zoneId}/dns_records/${encodeURIComponent(row.id)}`,
      );
    }
  }

  async provisionSsl(domain: string): Promise<void> {
    const cfg = this.config();
    await this.hostnameInConfiguredZone(cfg, domain);
    // Universal SSL is zone-scoped. Enabling it does not by itself prove a
    // certificate is active — callers must read sslStatus().
    await this.request<CfUniversalSsl>(
      cfg,
      'PATCH',
      `/zones/${cfg.zoneId}/ssl/universal/settings`,
      { enabled: true },
    );
  }

  async sslStatus(domain: string): Promise<SslStatus> {
    const cfg = this.config();
    await this.hostnameInConfiguredZone(cfg, domain);
    const packs = await this.request<CfCertPack[]>(
      cfg,
      'GET',
      `/zones/${cfg.zoneId}/ssl/certificate_packs`,
    );
    return classifyCertificatePacks(Array.isArray(packs) ? packs : []);
  }

  async mapToCid(domain: string, cid: string): Promise<DomainMapping> {
    if (!isValidCid(cid)) {
      throw new Error('Invalid CID — refusing to publish a DNSLink record for it.');
    }
    const hostname = normalizeHostname(domain);
    const content = dnslinkForCid(cid);
    await this.publishDnslink(hostname, cid);
    return {
      domain: hostname,
      cid,
      gatewayUrl: liveUrlForCid(cid, 'index.html'),
      dnslink: content,
    };
  }

  async removeMapping(domain: string): Promise<void> {
    const cfg = this.config();
    const hostname = await this.hostnameInConfiguredZone(cfg, domain);
    const name = dnslinkRecordName(hostname);
    const existing = await this.listNamed(cfg, name, 'TXT');
    for (const row of existing) {
      if (!row.content.includes('dnslink=/ipfs/')) continue;
      await this.request<CfDnsRecord>(
        cfg,
        'DELETE',
        `/zones/${cfg.zoneId}/dns_records/${encodeURIComponent(row.id)}`,
      );
    }
  }

  /**
   * Create or update the `_dnslink` TXT record. Returns the Cloudflare record
   * id only after the API reports success.
   */
  async publishDnslink(hostname: string, cid: string): Promise<PublishedDnslink> {
    if (!isValidCid(cid)) {
      throw new Error('Invalid CID — refusing to publish a DNSLink record for it.');
    }
    const content = dnslinkForCid(cid);
    const saved = await this.upsertCfRecord(hostname, {
      type: 'TXT',
      name: '_dnslink',
      content,
      ttl: 300,
    });
    return { id: saved.id, name: saved.name, content: saved.content };
  }

  private config(): CloudflareConfig {
    return requireCloudflareConfig();
  }

  private async hostnameInConfiguredZone(cfg: CloudflareConfig, domain: string): Promise<string> {
    const hostname = normalizeHostname(domain);
    const zoneName = await this.zoneName(cfg);
    if (!hostnameInZone(hostname, zoneName)) {
      throw new DomainOutsideZoneError(hostname, zoneName);
    }
    return hostname;
  }

  private async zoneName(cfg: CloudflareConfig): Promise<string> {
    if (cfg.zoneName) return cfg.zoneName;
    const zone = await this.getZone(cfg);
    return zone.name;
  }

  private async getZone(cfg: CloudflareConfig): Promise<CfZone> {
    const zone = await this.request<CfZone>(cfg, 'GET', `/zones/${cfg.zoneId}`);
    if (!zone?.name) {
      throw new CloudflareApiError(0, 'Cloudflare did not return a zone name. DNS was not changed.');
    }
    return zone;
  }

  private async listNamed(cfg: CloudflareConfig, fqdn: string, type?: string): Promise<CfDnsRecord[]> {
    const params = new URLSearchParams({ name: fqdn, per_page: '100' });
    if (type) params.set('type', type);
    const rows = await this.request<CfDnsRecord[]>(
      cfg,
      'GET',
      `/zones/${cfg.zoneId}/dns_records?${params.toString()}`,
    );
    return Array.isArray(rows) ? rows : [];
  }

  private async upsertCfRecord(domain: string, record: DnsRecord): Promise<CfDnsRecord> {
    const cfg = this.config();
    const hostname = await this.hostnameInConfiguredZone(cfg, domain);
    const fqdn = fqdnForRecord(hostname, record.name);
    const ttl = record.ttl && record.ttl >= 60 ? record.ttl : 300;
    const body: Record<string, unknown> = {
      type: record.type,
      name: fqdn,
      content: record.content,
      ttl,
      comment: 'Cherri Hosting',
    };
    if (record.priority !== undefined) body.priority = record.priority;
    // TXT (and several other types) cannot be proxied. Leave proxied off so a
    // DNSLink write is a real DNS record, not an orange-cloud alias.
    if (record.type === 'A' || record.type === 'AAAA' || record.type === 'CNAME') {
      body.proxied = false;
    }

    const existing = await this.listNamed(cfg, fqdn, record.type);
    if (existing.length > 0) {
      const target = existing.find((r) => r.content === record.content) ?? existing[0];
      return this.request<CfDnsRecord>(
        cfg,
        'PATCH',
        `/zones/${cfg.zoneId}/dns_records/${encodeURIComponent(target.id)}`,
        body,
      );
    }
    return this.request<CfDnsRecord>(
      cfg,
      'POST',
      `/zones/${cfg.zoneId}/dns_records`,
      body,
    );
  }

  private async request<T>(
    cfg: CloudflareConfig,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${API_BASE}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'network error';
      throw new CloudflareApiError(0, `Cloudflare DNS request failed before a response: ${message}`);
    }

    const text = await response.text();
    let payload: CfEnvelope<T> | null = null;
    if (text) {
      try {
        payload = JSON.parse(text) as CfEnvelope<T>;
      } catch {
        throw new CloudflareApiError(
          response.status,
          `Cloudflare DNS returned a non-JSON response (HTTP ${response.status}).`,
        );
      }
    }

    if (!response.ok || !payload?.success || payload.result === undefined) {
      const errors = payload?.errors ?? [];
      const detail = errors.map((e) => e.message).filter(Boolean).join('; ')
        || `HTTP ${response.status}`;
      throw new CloudflareApiError(
        response.status,
        `Cloudflare DNS rejected the request: ${detail}`,
        errors,
      );
    }
    return payload.result;
  }
}

function classifyCertificatePacks(packs: CfCertPack[]): SslStatus {
  const active = packs.filter((p) => p.status === 'active');
  if (active.length > 0) {
    const expiries = active
      .flatMap((p) => p.certificates ?? [])
      .map((c) => c.expires_on)
      .filter((d): d is string => Boolean(d))
      .sort();
    const expiresAt = expiries[0];
    if (expiresAt) {
      const ms = Date.parse(expiresAt) - Date.now();
      if (ms < 0) {
        return { state: 'EXPIRED', expiresAt, detail: 'The Cloudflare certificate pack is past its expiry.' };
      }
      if (ms < 14 * 24 * 60 * 60 * 1000) {
        return { state: 'EXPIRING_SOON', expiresAt, detail: 'The Cloudflare certificate expires within 14 days.' };
      }
    }
    return {
      state: 'ACTIVE',
      expiresAt,
      detail: 'Cloudflare reports an active certificate pack for this zone.',
    };
  }

  const pending = packs.find((p) =>
    typeof p.status === 'string' && (p.status.startsWith('pending') || p.status === 'initializing'),
  );
  if (pending) {
    return { state: 'PENDING', detail: `Cloudflare certificate status: ${pending.status}.` };
  }
  const expired = packs.find((p) => p.status === 'expired');
  if (expired) {
    return { state: 'EXPIRED', detail: 'Cloudflare reports an expired certificate pack and no active one.' };
  }
  if (packs.length === 0) {
    return { state: 'NOT_PROVISIONED', detail: 'Cloudflare returned no certificate packs for this zone.' };
  }
  return {
    state: 'ERROR',
    detail: `Cloudflare certificate status: ${packs.map((p) => p.status ?? 'unknown').join(', ')}.`,
  };
}

export { DomainProviderNotConfiguredError };
