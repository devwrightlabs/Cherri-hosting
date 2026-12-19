/**
 * Project-scoped custom HTTPS hostname lifecycle.
 *
 * Provisions Cloudflare for SaaS hostnames, stores verification records, and
 * never reports HTTPS as active unless Cloudflare's ssl.status is active.
 */

import { prisma } from '../../utils/prismaClient';
import { logger } from '../../utils/logger';
import { TIER_DOMAIN_LIMITS } from '../../utils/constants';
import { validateCustomHostname } from './hostnameValidation';
import { resolveProjectAccess } from '../projectAccess';
import {
  CloudflareCustomHostname,
  CloudflareSaasApiError,
  CloudflareSaasNotConfiguredError,
  collectValidationErrors,
  createCustomHostname as cfCreate,
  deleteCustomHostname as cfDelete,
  getCloudflareSaasConfigStatus,
  getCustomHostname as cfGet,
  isCloudflareSaasConfigured,
  refreshCustomHostname as cfRefresh,
} from './cloudflareForSaas';

export class CustomHostnameError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'CustomHostnameError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface DnsRecordInstruction {
  type: 'CNAME' | 'TXT';
  name: string;
  value: string;
  purpose: string;
}

export interface HostnameStepState {
  key: 'cname' | 'txt' | 'tls';
  label: string;
  state: 'pending' | 'complete' | 'error';
  detail: string;
}

export interface CustomHostnameView {
  id: string;
  hostname: string;
  status: string;
  sslStatus: string | null;
  verificationTxtName: string | null;
  verificationTxtValue: string | null;
  cnameTarget: string | null;
  validationErrors: string[];
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  httpsActive: boolean;
  dnsRecords: DnsRecordInstruction[];
  steps: HostnameStepState[];
  troubleshooting: string[];
}

function parseErrors(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  } catch {
    return raw ? [raw] : [];
  }
  return [];
}

function serializeErrors(errors: string[]): string | null {
  return errors.length > 0 ? JSON.stringify(errors) : null;
}

function cnameTargetFromConfig(): string | null {
  return getCloudflareSaasConfigStatus().fallbackOrigin;
}

function extraReservedHosts(): string[] {
  const origin = cnameTargetFromConfig();
  return origin ? [origin] : [];
}

function fieldsFromCloudflare(cf: CloudflareCustomHostname, fallbackCname: string | null) {
  const errors = collectValidationErrors(cf);
  return {
    cloudflareHostnameId: cf.id,
    hostname: cf.hostname.toLowerCase(),
    status: cf.status || 'pending',
    sslStatus: cf.ssl?.status ?? null,
    verificationTxtName: cf.ownership_verification?.name ?? `_cf-custom-hostname.${cf.hostname.toLowerCase()}`,
    verificationTxtValue: cf.ownership_verification?.value ?? null,
    cnameTarget: cf.custom_origin_server || fallbackCname,
    validationErrors: serializeErrors(errors),
    lastSyncedAt: new Date(),
    sslValidationRecords: cf.ssl?.validation_records ?? [],
  };
}

function dnsRecordsFor(
  hostname: string,
  cnameTarget: string | null,
  txtName: string | null,
  txtValue: string | null,
  sslRecords: Array<{ txt_name?: string; txt_value?: string; http_url?: string }> = [],
): DnsRecordInstruction[] {
  const records: DnsRecordInstruction[] = [];
  if (cnameTarget) {
    records.push({
      type: 'CNAME',
      name: hostname,
      value: cnameTarget,
      purpose: 'Point this hostname at Cherri so visitors reach your site.',
    });
  }
  if (txtName && txtValue) {
    records.push({
      type: 'TXT',
      name: txtName,
      value: txtValue,
      purpose: 'Prove you own this hostname.',
    });
  }
  for (const rec of sslRecords) {
    if (rec.txt_name && rec.txt_value) {
      records.push({
        type: 'TXT',
        name: rec.txt_name,
        value: rec.txt_value,
        purpose: 'Lets the certificate authority issue the HTTPS certificate.',
      });
    }
  }
  return records;
}

function troubleshootingFor(status: string, sslStatus: string | null, errors: string[]): string[] {
  const tips: string[] = [];
  const joined = errors.join(' ').toLowerCase();

  if (joined.includes('cname') || status === 'pending' || status === 'pending_validation') {
    tips.push(
      'Add the CNAME record at your DNS host and wait a few minutes. Some hosts take up to an hour to publish changes.',
    );
  }
  if (joined.includes('txt') || joined.includes('ownership') || status !== 'active') {
    tips.push(
      'Add the TXT record named _cf-custom-hostname on this hostname. Copy the name and value exactly, including any leading underscore.',
    );
  }
  if (sslStatus && sslStatus !== 'active') {
    tips.push(
      'HTTPS stays pending until the certificate is issued. After DNS is in place, use Refresh SSL status.',
    );
  }
  if (status === 'moved') {
    tips.push(
      'This hostname is no longer pointing at Cherri. Restore the CNAME, then refresh status.',
    );
  }
  if (status === 'blocked') {
    tips.push('Cloudflare blocked this hostname. Contact support with the domain name.');
  }
  if (joined.includes('caa')) {
    tips.push(
      'A CAA record on this domain may be blocking certificate issuance. Allow the certificate authority or remove the restriction.',
    );
  }
  for (const err of errors) {
    if (!tips.includes(err)) tips.push(err);
  }
  return tips;
}

function stepsFor(status: string, sslStatus: string | null, errors: string[]): HostnameStepState[] {
  const hostnameActive = status === 'active';
  const tlsActive = sslStatus === 'active';
  const hostnameError = status === 'moved' || status === 'deleted' || status === 'blocked' || errors.length > 0;
  const tlsError = Boolean(sslStatus && ['validation_timed_out', 'issuance_timed_out', 'deployment_timed_out'].includes(sslStatus));

  const cnameState: HostnameStepState['state'] = hostnameActive ? 'complete' : hostnameError && status !== 'pending' && status !== 'pending_validation' ? 'error' : 'pending';
  const txtState: HostnameStepState['state'] = hostnameActive ? 'complete' : hostnameError && errors.some((e) => /txt|ownership/i.test(e)) ? 'error' : 'pending';
  const tlsState: HostnameStepState['state'] = tlsActive ? 'complete' : tlsError ? 'error' : 'pending';

  return [
    {
      key: 'cname',
      label: 'DNS CNAME',
      state: cnameState,
      detail: hostnameActive
        ? 'This hostname is pointing at Cherri.'
        : 'Add the CNAME record, then refresh.',
    },
    {
      key: 'txt',
      label: 'TXT Ownership',
      state: txtState,
      detail: hostnameActive
        ? 'Ownership of this hostname is confirmed.'
        : 'Add the _cf-custom-hostname TXT record.',
    },
    {
      key: 'tls',
      label: 'TLS Certificate',
      state: tlsState,
      detail: tlsActive
        ? 'Active HTTPS'
        : sslStatus === 'pending_issuance'
          ? 'Certificate is being issued.'
          : sslStatus === 'pending_deployment'
            ? 'Certificate is being deployed.'
            : 'Pending',
    },
  ];
}

export function toView(
  row: {
    id: string;
    hostname: string;
    status: string;
    sslStatus: string | null;
    verificationTxtName: string | null;
    verificationTxtValue: string | null;
    cnameTarget: string | null;
    validationErrors: string | null;
    lastSyncedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
  sslRecords: Array<{ txt_name?: string; txt_value?: string; http_url?: string }> = [],
): CustomHostnameView {
  const errors = parseErrors(row.validationErrors);
  const httpsActive = row.status === 'active' && row.sslStatus === 'active';
  return {
    id: row.id,
    hostname: row.hostname,
    status: row.status,
    sslStatus: row.sslStatus,
    verificationTxtName: row.verificationTxtName,
    verificationTxtValue: row.verificationTxtValue,
    cnameTarget: row.cnameTarget,
    validationErrors: errors,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    httpsActive,
    dnsRecords: dnsRecordsFor(
      row.hostname,
      row.cnameTarget,
      row.verificationTxtName,
      row.verificationTxtValue,
      sslRecords,
    ),
    steps: stepsFor(row.status, row.sslStatus, errors),
    troubleshooting: httpsActive ? [] : troubleshootingFor(row.status, row.sslStatus, errors),
  };
}

async function requireOwnedProject(projectId: string, userId: string) {
  const access = await resolveProjectAccess(projectId, userId);
  if (!access) {
    throw new CustomHostnameError(404, 'NOT_FOUND', 'Project not found');
  }
  const project = await prisma.project.findFirst({
    where: { id: access.projectId },
    select: { id: true, userId: true, lifecycleStatus: true },
  });
  if (!project) {
    throw new CustomHostnameError(404, 'NOT_FOUND', 'Project not found');
  }
  if (project.lifecycleStatus && project.lifecycleStatus !== 'ACTIVE') {
    throw new CustomHostnameError(409, 'PROJECT_NOT_ACTIVE', 'This project is being deleted.');
  }
  return project;
}

async function enforceDomainLimit(userId: string, projectId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { tier: true },
  });
  const domainLimit = TIER_DOMAIN_LIMITS[user?.tier ?? 'FREE'] ?? 1;
  if (domainLimit === -1) return;

  const [legacyMapped, customCount] = await Promise.all([
    prisma.project.count({
      where: {
        userId,
        customDomain: { not: null },
        id: { not: projectId },
      },
    }),
    prisma.customHostname.count({
      where: { project: { userId } },
    }),
  ]);
  if (legacyMapped + customCount >= domainLimit) {
    throw new CustomHostnameError(
      403,
      'DOMAIN_LIMIT',
      `Your plan allows mapping ${domainLimit} domain${domainLimit !== 1 ? 's' : ''}. Upgrade to map more domains.`,
    );
  }
}

async function applyCloudflareSnapshot(
  id: string,
  cf: CloudflareCustomHostname,
): Promise<{
  row: Awaited<ReturnType<typeof prisma.customHostname.update>>;
  sslRecords: Array<{ txt_name?: string; txt_value?: string; http_url?: string }>;
}> {
  const fallback = cnameTargetFromConfig();
  const fields = fieldsFromCloudflare(cf, fallback);
  const row = await prisma.customHostname.update({
    where: { id },
    data: {
      cloudflareHostnameId: fields.cloudflareHostnameId,
      status: fields.status,
      sslStatus: fields.sslStatus,
      verificationTxtName: fields.verificationTxtName,
      verificationTxtValue: fields.verificationTxtValue,
      cnameTarget: fields.cnameTarget,
      validationErrors: fields.validationErrors,
      lastSyncedAt: fields.lastSyncedAt,
    },
  });
  return { row, sslRecords: fields.sslValidationRecords };
}

async function syncFromCloudflare(row: {
  id: string;
  cloudflareHostnameId: string | null;
}): Promise<{ row: Awaited<ReturnType<typeof prisma.customHostname.findUniqueOrThrow>>; sslRecords: Array<{ txt_name?: string; txt_value?: string }> }> {
  if (!row.cloudflareHostnameId || !isCloudflareSaasConfigured()) {
    const current = await prisma.customHostname.findUniqueOrThrow({ where: { id: row.id } });
    return { row: current, sslRecords: [] };
  }
  try {
    const cf = await cfGet(row.cloudflareHostnameId);
    const updated = await applyCloudflareSnapshot(row.id, cf);
    return { row: updated.row, sslRecords: (updated.sslRecords ?? []) as Array<{ txt_name?: string; txt_value?: string }> };
  } catch (err) {
    if (err instanceof CloudflareSaasApiError && err.status === 404) {
      const current = await prisma.customHostname.update({
        where: { id: row.id },
        data: {
          status: 'deleted',
          validationErrors: serializeErrors(['Cloudflare no longer has this custom hostname. Remove it and add it again.']),
          lastSyncedAt: new Date(),
        },
      });
      return { row: current, sslRecords: [] };
    }
    logger.warn('Custom hostname live sync failed; returning last stored state', {
      hostnameRowId: row.id,
      error: (err as Error).message,
    });
    const current = await prisma.customHostname.findUniqueOrThrow({ where: { id: row.id } });
    return { row: current, sslRecords: [] };
  }
}

export async function listCustomHostnames(projectId: string, userId: string): Promise<{
  configured: boolean;
  configuration: ReturnType<typeof getCloudflareSaasConfigStatus>;
  hostnames: CustomHostnameView[];
}> {
  await requireOwnedProject(projectId, userId);
  const rows = await prisma.customHostname.findMany({
    where: { projectId },
    orderBy: { createdAt: 'desc' },
  });

  const hostnames: CustomHostnameView[] = [];
  for (const row of rows) {
    const synced = await syncFromCloudflare(row);
    hostnames.push(toView(synced.row, synced.sslRecords));
  }

  return {
    configured: isCloudflareSaasConfigured(),
    configuration: getCloudflareSaasConfigStatus(),
    hostnames,
  };
}

export async function provisionCustomHostname(
  projectId: string,
  userId: string,
  rawHostname: unknown,
): Promise<CustomHostnameView> {
  const project = await requireOwnedProject(projectId, userId);

  const validated = validateCustomHostname(rawHostname, extraReservedHosts());
  if (!validated.ok) {
    throw new CustomHostnameError(400, 'INVALID_HOSTNAME', validated.error);
  }
  const hostname = validated.hostname;

  const existing = await prisma.customHostname.findUnique({ where: { hostname } });
  if (existing) {
    throw new CustomHostnameError(
      409,
      'DUPLICATE_HOSTNAME',
      existing.projectId === projectId
        ? 'This hostname is already attached to this project.'
        : 'This hostname is already attached to another project.',
    );
  }

  if (!isCloudflareSaasConfigured()) {
    const status = getCloudflareSaasConfigStatus();
    throw new CustomHostnameError(503, 'NOT_CONFIGURED', status.message ?? 'Custom HTTPS domains are not configured yet.', {
      missing: status.missing,
    });
  }

  await enforceDomainLimit(project.userId, projectId);

  let cf: CloudflareCustomHostname;
  try {
    cf = await cfCreate(hostname);
  } catch (err) {
    if (err instanceof CloudflareSaasNotConfiguredError) {
      throw new CustomHostnameError(503, 'NOT_CONFIGURED', err.message, { missing: err.missing });
    }
    if (err instanceof CloudflareSaasApiError) {
      const duplicate = /already exists|duplicate/i.test(err.message);
      throw new CustomHostnameError(
        duplicate ? 409 : err.status >= 400 && err.status < 500 ? 400 : 502,
        duplicate ? 'DUPLICATE_HOSTNAME' : 'CLOUDFLARE_ERROR',
        err.message,
      );
    }
    throw err;
  }

  const fields = fieldsFromCloudflare(cf, cnameTargetFromConfig());
  try {
    const row = await prisma.customHostname.create({
      data: {
        projectId,
        hostname,
        cloudflareHostnameId: fields.cloudflareHostnameId,
        status: fields.status,
        sslStatus: fields.sslStatus,
        verificationTxtName: fields.verificationTxtName,
        verificationTxtValue: fields.verificationTxtValue,
        cnameTarget: fields.cnameTarget,
        validationErrors: fields.validationErrors,
        lastSyncedAt: fields.lastSyncedAt,
      },
    });
    return toView(row, fields.sslValidationRecords);
  } catch (err) {
    // Unique race: another request attached the same hostname. Best-effort
    // cleanup of the Cloudflare hostname we just created.
    try {
      await cfDelete(cf.id);
    } catch (cleanupErr) {
      logger.warn('Failed to roll back Cloudflare hostname after DB conflict', {
        hostname,
        error: (cleanupErr as Error).message,
      });
    }
    const code = (err as { code?: string }).code;
    if (code === 'P2002') {
      throw new CustomHostnameError(409, 'DUPLICATE_HOSTNAME', 'This hostname is already attached to another project.');
    }
    throw err;
  }
}

export async function refreshCustomHostnameStatus(
  projectId: string,
  userId: string,
  hostnameId: string,
): Promise<CustomHostnameView> {
  await requireOwnedProject(projectId, userId);
  const row = await prisma.customHostname.findFirst({
    where: { id: hostnameId, projectId },
  });
  if (!row) {
    throw new CustomHostnameError(404, 'NOT_FOUND', 'Custom hostname not found');
  }
  if (!row.cloudflareHostnameId) {
    throw new CustomHostnameError(409, 'NOT_PROVISIONED', 'This hostname was never provisioned with Cloudflare.');
  }
  if (!isCloudflareSaasConfigured()) {
    const status = getCloudflareSaasConfigStatus();
    throw new CustomHostnameError(503, 'NOT_CONFIGURED', status.message ?? 'Custom HTTPS domains are not configured yet.', {
      missing: status.missing,
    });
  }

  try {
    // PATCH re-triggers validation; GET afterwards is the source of truth.
    const patched = await cfRefresh(row.cloudflareHostnameId);
    const live = await cfGet(row.cloudflareHostnameId).catch(() => patched);
    const updated = await applyCloudflareSnapshot(row.id, live);
    return toView(updated.row, (updated.sslRecords ?? []) as Array<{ txt_name?: string; txt_value?: string }>);
  } catch (err) {
    if (err instanceof CloudflareSaasApiError) {
      throw new CustomHostnameError(
        err.status === 404 ? 404 : 502,
        'CLOUDFLARE_ERROR',
        err.message,
      );
    }
    throw err;
  }
}

export async function detachCustomHostname(
  projectId: string,
  userId: string,
  hostnameId: string,
): Promise<void> {
  await requireOwnedProject(projectId, userId);
  const row = await prisma.customHostname.findFirst({
    where: { id: hostnameId, projectId },
  });
  if (!row) {
    throw new CustomHostnameError(404, 'NOT_FOUND', 'Custom hostname not found');
  }

  if (row.cloudflareHostnameId) {
    if (!isCloudflareSaasConfigured()) {
      const status = getCloudflareSaasConfigStatus();
      throw new CustomHostnameError(
        503,
        'NOT_CONFIGURED',
        'Cannot remove this hostname from Cloudflare until custom HTTPS domains are configured. ' +
          (status.message ?? ''),
        { missing: status.missing },
      );
    }
    try {
      await cfDelete(row.cloudflareHostnameId);
    } catch (err) {
      if (err instanceof CloudflareSaasApiError && err.status === 404) {
        // Already gone on Cloudflare — continue to drop the local row.
      } else if (err instanceof CloudflareSaasApiError) {
        throw new CustomHostnameError(502, 'CLOUDFLARE_ERROR', err.message);
      } else {
        throw err;
      }
    }
  }

  await prisma.customHostname.delete({ where: { id: row.id } });
}

/**
 * Best-effort teardown used when a project is deleted. Returns honest failure
 * strings instead of throwing so the deletion service can stay DELETING.
 */
export async function teardownProjectCustomHostnames(projectId: string): Promise<string[]> {
  const rows = await prisma.customHostname.findMany({ where: { projectId } });
  if (rows.length === 0) return [];

  const failures: string[] = [];
  const configured = isCloudflareSaasConfigured();

  for (const row of rows) {
    if (!row.cloudflareHostnameId) continue;
    if (!configured) {
      failures.push('Custom HTTPS domains still exist but Cloudflare is not configured to remove them.');
      break;
    }
    try {
      await cfDelete(row.cloudflareHostnameId);
    } catch (err) {
      if (err instanceof CloudflareSaasApiError && err.status === 404) continue;
      failures.push('One or more custom HTTPS domains could not be removed.');
      logger.warn('Deletion: custom hostname teardown failed', { projectId, hostname: row.hostname });
    }
  }
  return failures;
}
