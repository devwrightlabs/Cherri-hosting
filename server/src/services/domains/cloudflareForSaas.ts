/**
 * Cloudflare for SaaS — Custom Hostnames API client.
 *
 * Wraps:
 *   POST   /zones/{zone_id}/custom_hostnames
 *   GET    /zones/{zone_id}/custom_hostnames/{id}
 *   PATCH  /zones/{zone_id}/custom_hostnames/{id}   (refresh validation)
 *   DELETE /zones/{zone_id}/custom_hostnames/{id}
 *
 * Missing credentials never crash boot. Callers get a structured
 * CloudflareSaasNotConfiguredError with the env vars still needed.
 *
 * HTTP transport is injectable so tests can mock Cloudflare without network.
 */

import { logger } from '../../utils/logger';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const DEFAULT_TIMEOUT_MS = 20_000;

export type SslValidationMethod = 'txt' | 'http';

export interface CloudflareSaasConfig {
  apiToken: string;
  zoneId: string;
  fallbackOrigin: string | null;
  sslMethod: SslValidationMethod;
}

export interface CloudflareSaasConfigStatus {
  configured: boolean;
  missing: string[];
  /** Safe, non-secret summary for API responses. */
  fallbackOrigin: string | null;
  sslMethod: SslValidationMethod;
  message: string | null;
}

export interface OwnershipVerification {
  type?: string;
  name?: string;
  value?: string;
}

export interface SslValidationRecord {
  status?: string;
  txt_name?: string;
  txt_value?: string;
  http_url?: string;
  http_body?: string;
  cname?: string;
  cname_target?: string;
}

export interface CloudflareCustomHostnameSsl {
  id?: string;
  status?: string;
  method?: string;
  type?: string;
  validation_records?: SslValidationRecord[];
  validation_errors?: Array<{ message?: string } | string>;
  settings?: {
    min_tls_version?: string;
    http2?: string;
  };
}

export interface CloudflareCustomHostname {
  id: string;
  hostname: string;
  status: string;
  ssl?: CloudflareCustomHostnameSsl;
  ownership_verification?: OwnershipVerification;
  verification_errors?: string[];
  custom_origin_server?: string;
  created_at?: string;
}

export interface CloudflareRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
}

export interface CloudflareResponse {
  status: number;
  json: unknown;
}

export type CloudflareTransport = (req: CloudflareRequest) => Promise<CloudflareResponse>;

export class CloudflareSaasNotConfiguredError extends Error {
  readonly missing: string[];
  constructor(missing: string[], message: string) {
    super(message);
    this.name = 'CloudflareSaasNotConfiguredError';
    this.missing = missing;
  }
}

export class CloudflareSaasApiError extends Error {
  readonly status: number;
  readonly cfErrors: Array<{ code?: number; message?: string }>;
  constructor(status: number, message: string, cfErrors: Array<{ code?: number; message?: string }> = []) {
    super(message);
    this.name = 'CloudflareSaasApiError';
    this.status = status;
    this.cfErrors = cfErrors;
  }
}

function trimEnv(name: string): string {
  return process.env[name]?.trim() ?? '';
}

function readSslMethod(): SslValidationMethod {
  const raw = trimEnv('CLOUDFLARE_SAAS_SSL_METHOD').toLowerCase();
  return raw === 'http' ? 'http' : 'txt';
}

/** Zone id: CLOUDFLARE_SAAS_ZONE_ID, falling back to CLOUDFLARE_ZONE_ID. */
export function resolveSaasZoneId(): string {
  return trimEnv('CLOUDFLARE_SAAS_ZONE_ID') || trimEnv('CLOUDFLARE_ZONE_ID');
}

export function getCloudflareSaasConfigStatus(): CloudflareSaasConfigStatus {
  const missing: string[] = [];
  if (!trimEnv('CLOUDFLARE_API_TOKEN')) missing.push('CLOUDFLARE_API_TOKEN');
  if (!resolveSaasZoneId()) missing.push('CLOUDFLARE_SAAS_ZONE_ID');
  const fallbackOrigin = trimEnv('CLOUDFLARE_SAAS_FALLBACK_ORIGIN') || null;
  const sslMethod = readSslMethod();
  if (missing.length === 0) {
    return {
      configured: true,
      missing: [],
      fallbackOrigin,
      sslMethod,
      message: fallbackOrigin
        ? null
        : 'Custom HTTPS domains can be provisioned, but CLOUDFLARE_SAAS_FALLBACK_ORIGIN is not set, so the CNAME target may be incomplete until it is configured.',
    };
  }
  return {
    configured: false,
    missing,
    fallbackOrigin,
    sslMethod,
    message:
      `Custom HTTPS domains are not configured yet. Set ${missing.join(' and ')}` +
      (missing.includes('CLOUDFLARE_SAAS_ZONE_ID')
        ? ' (CLOUDFLARE_ZONE_ID is accepted as a fallback)'
        : '') +
      '. The server will keep running; attaching a domain returns this status until then.',
  };
}

export function isCloudflareSaasConfigured(): boolean {
  return getCloudflareSaasConfigStatus().configured;
}

export function readCloudflareSaasConfig(): CloudflareSaasConfig {
  const status = getCloudflareSaasConfigStatus();
  if (!status.configured) {
    throw new CloudflareSaasNotConfiguredError(
      status.missing,
      status.message ?? 'Cloudflare for SaaS is not configured.',
    );
  }
  return {
    apiToken: trimEnv('CLOUDFLARE_API_TOKEN'),
    zoneId: resolveSaasZoneId(),
    fallbackOrigin: status.fallbackOrigin,
    sslMethod: status.sslMethod,
  };
}

let transportOverride: CloudflareTransport | null = null;

/** Test seam: replace the HTTP transport. Pass null to restore fetch. */
export function __setCloudflareTransport(transport: CloudflareTransport | null): void {
  transportOverride = transport;
}

async function defaultTransport(req: CloudflareRequest): Promise<CloudflareResponse> {
  const config = readCloudflareSaasConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(`${CF_API_BASE}${req.path}`, {
      method: req.method,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      signal: controller.signal,
    });
    let json: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        json = { success: false, errors: [{ message: 'Cloudflare returned a non-JSON response.' }] };
      }
    }
    return { status: res.status, json };
  } catch (err) {
    const message =
      (err as Error).name === 'AbortError'
        ? 'Cloudflare did not respond in time.'
        : `Could not reach Cloudflare: ${(err as Error).message}`;
    throw new CloudflareSaasApiError(0, message);
  } finally {
    clearTimeout(timer);
  }
}

async function cfRequest(req: CloudflareRequest): Promise<CloudflareResponse> {
  const transport = transportOverride ?? defaultTransport;
  return transport(req);
}

interface CfEnvelope {
  success?: boolean;
  result?: unknown;
  errors?: Array<{ code?: number; message?: string }>;
}

function asEnvelope(json: unknown): CfEnvelope {
  if (json && typeof json === 'object') return json as CfEnvelope;
  return {};
}

function cfErrorMessage(envelope: CfEnvelope, fallback: string): string {
  const first = envelope.errors?.find((e) => e.message)?.message;
  return first || fallback;
}

function parseHostnameResult(result: unknown): CloudflareCustomHostname {
  if (!result || typeof result !== 'object') {
    throw new CloudflareSaasApiError(502, 'Cloudflare returned an unexpected custom hostname payload.');
  }
  const row = result as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.hostname !== 'string') {
    throw new CloudflareSaasApiError(502, 'Cloudflare custom hostname payload was missing id or hostname.');
  }
  return {
    id: row.id,
    hostname: row.hostname,
    status: typeof row.status === 'string' ? row.status : 'pending',
    ssl: (row.ssl as CloudflareCustomHostnameSsl | undefined) ?? undefined,
    ownership_verification: (row.ownership_verification as OwnershipVerification | undefined) ?? undefined,
    verification_errors: Array.isArray(row.verification_errors)
      ? (row.verification_errors as unknown[]).map(String)
      : undefined,
    custom_origin_server:
      typeof row.custom_origin_server === 'string' ? row.custom_origin_server : undefined,
    created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
  };
}

function sslPayload(method: SslValidationMethod) {
  return {
    method,
    type: 'dv' as const,
    settings: {
      min_tls_version: '1.2' as const,
      http2: 'on' as const,
    },
  };
}

function zonePath(zoneId: string, hostnameId?: string): string {
  const base = `/zones/${encodeURIComponent(zoneId)}/custom_hostnames`;
  return hostnameId ? `${base}/${encodeURIComponent(hostnameId)}` : base;
}

/**
 * Provision a custom hostname and request a DV certificate.
 * Uses TXT validation by default so the certificate can issue from DNS records
 * the owner adds; HTTP is available via CLOUDFLARE_SAAS_SSL_METHOD=http.
 */
export async function createCustomHostname(hostname: string): Promise<CloudflareCustomHostname> {
  const config = readCloudflareSaasConfig();
  const body: Record<string, unknown> = {
    hostname,
    ssl: sslPayload(config.sslMethod),
  };
  if (config.fallbackOrigin) {
    body.custom_origin_server = config.fallbackOrigin;
  }

  const res = await cfRequest({
    method: 'POST',
    path: zonePath(config.zoneId),
    body,
  });
  const envelope = asEnvelope(res.json);
  if (res.status >= 400 || envelope.success === false) {
    throw new CloudflareSaasApiError(
      res.status || 502,
      cfErrorMessage(envelope, 'Cloudflare could not provision this custom hostname.'),
      envelope.errors ?? [],
    );
  }
  return parseHostnameResult(envelope.result);
}

/** Fetch live ownership + SSL certificate status for a provisioned hostname. */
export async function getCustomHostname(hostnameId: string): Promise<CloudflareCustomHostname> {
  const config = readCloudflareSaasConfig();
  const res = await cfRequest({
    method: 'GET',
    path: zonePath(config.zoneId, hostnameId),
  });
  const envelope = asEnvelope(res.json);
  if (res.status === 404) {
    throw new CloudflareSaasApiError(404, 'Cloudflare no longer has this custom hostname.', envelope.errors ?? []);
  }
  if (res.status >= 400 || envelope.success === false) {
    throw new CloudflareSaasApiError(
      res.status || 502,
      cfErrorMessage(envelope, 'Cloudflare could not load this custom hostname.'),
      envelope.errors ?? [],
    );
  }
  return parseHostnameResult(envelope.result);
}

/**
 * Re-trigger hostname + certificate validation.
 * Cloudflare requires the PATCH body to include the same ssl.method and ssl.type
 * used at creation.
 */
export async function refreshCustomHostname(
  hostnameId: string,
  method?: SslValidationMethod,
): Promise<CloudflareCustomHostname> {
  const config = readCloudflareSaasConfig();
  const res = await cfRequest({
    method: 'PATCH',
    path: zonePath(config.zoneId, hostnameId),
    body: { ssl: sslPayload(method ?? config.sslMethod) },
  });
  const envelope = asEnvelope(res.json);
  if (res.status >= 400 || envelope.success === false) {
    throw new CloudflareSaasApiError(
      res.status || 502,
      cfErrorMessage(envelope, 'Cloudflare could not refresh validation for this hostname.'),
      envelope.errors ?? [],
    );
  }
  return parseHostnameResult(envelope.result);
}

/**
 * Remove a custom hostname (and its issued certificates) from the SaaS zone.
 * A 404 is treated as already gone so detach stays idempotent.
 */
export async function deleteCustomHostname(hostnameId: string): Promise<void> {
  const config = readCloudflareSaasConfig();
  const res = await cfRequest({
    method: 'DELETE',
    path: zonePath(config.zoneId, hostnameId),
  });
  if (res.status === 404) return;
  const envelope = asEnvelope(res.json);
  if (res.status >= 400 || envelope.success === false) {
    throw new CloudflareSaasApiError(
      res.status || 502,
      cfErrorMessage(envelope, 'Cloudflare could not remove this custom hostname.'),
      envelope.errors ?? [],
    );
  }
}

/** Collect human-readable validation errors from a Cloudflare hostname payload. */
export function collectValidationErrors(hostname: CloudflareCustomHostname): string[] {
  const errors: string[] = [];
  for (const err of hostname.verification_errors ?? []) {
    if (err && !errors.includes(err)) errors.push(err);
  }
  const sslErrors = hostname.ssl?.validation_errors ?? [];
  for (const err of sslErrors) {
    const message = typeof err === 'string' ? err : err?.message;
    if (message && !errors.includes(message)) errors.push(message);
  }
  return errors;
}

export function logCloudflareSaasStartup(): void {
  const status = getCloudflareSaasConfigStatus();
  if (!status.configured) {
    logger.warn(
      `[startup] Cloudflare for SaaS is not configured (${status.missing.join(', ')}). ` +
        'Custom HTTPS domains stay disabled until those values are set (the app will continue running).',
    );
    return;
  }
  if (!status.fallbackOrigin) {
    logger.warn(
      '[startup] CLOUDFLARE_SAAS_FALLBACK_ORIGIN is not set. Custom hostnames can still be provisioned, ' +
        'but customers may not see a complete CNAME target until it is configured.',
    );
  }
}
