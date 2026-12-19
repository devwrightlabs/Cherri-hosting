/**
 * Routing metadata for a project's PiNet name and optional .pi / custom domain.
 *
 * Saving a hostname records the intended DNSLink target. It does not publish
 * DNS and it does not mark the name verified. Verification is a live DNS-over-HTTPS
 * lookup. Publishing writes a TXT record only through the Cloudflare provider,
 * and only after that call succeeds.
 */

import { DomainRoute } from '@prisma/client';
import { prisma } from '../../utils/prismaClient';
import { logger } from '../../utils/logger';
import { isValidCid, liveUrlForCid } from '../../utils/gateway';
import { TIER_DOMAIN_LIMITS } from '../../utils/constants';
import { readCloudflareConfig } from './cloudflareConfig';
import {
  CloudflareApiError,
  CloudflareDomainProvider,
  DomainOutsideZoneError,
} from './CloudflareDomainProvider';
import { DomainProviderNotConfiguredError } from './DomainProvider';
import { classifyDnslink, lookupDnslink, FetchLike } from './dnslinkVerify';
import {
  dnslinkForCid,
  dnslinkRecordName,
  hostnameKind,
  HostnameKind,
  normalizeHostname,
  VerificationStatus,
} from './hostnames';
import { suggestSlugForProject } from '../subdomain/subdomainService';
import { SubdomainError } from '../subdomain/errors';
import { hostingSlugForProject, publishHostRoute, removeHostRoute } from './hostIndex';

const defaultProvider = new CloudflareDomainProvider();

export interface BindingView {
  id: string;
  hostname: string;
  kind: HostnameKind;
  expectedCid: string | null;
  dnslink: string | null;
  recordName: string;
  verificationStatus: VerificationStatus;
  verificationDetail: string | null;
  verifiedAt: string | null;
  dnsPublished: boolean;
}

export interface ProjectRouting {
  projectId: string;
  subdomain: {
    slug: string;
    hostname: string;
    url: string;
  } | null;
  suggestedSlug: string | null;
  gatewayUrl: string | null;
  cid: string | null;
  dnslink: string | null;
  dnsPublishAvailable: boolean;
  /** Plain-language reason DNS publishing is or isn't available. No fake "ready". */
  dnsPublishDetail: string;
  bindings: BindingView[];
}

export interface PublishOutcome {
  published: boolean;
  hostname: string;
  dnslink: string | null;
  recordName: string;
  recordId?: string;
  reason?: string;
  missing?: string[];
  httpStatus: number;
}

function asKind(kind: string): HostnameKind {
  if (kind === 'PINET' || kind === 'PI' || kind === 'CUSTOM') return kind;
  return 'CUSTOM';
}

function asStatus(status: string): VerificationStatus {
  const known: VerificationStatus[] = [
    'UNCHECKED', 'VERIFIED', 'MISMATCH', 'NOT_PUBLISHED', 'INDETERMINATE', 'NOT_PUBLIC', 'NO_CID',
  ];
  return (known as string[]).includes(status) ? status as VerificationStatus : 'UNCHECKED';
}

function toBinding(row: DomainRoute): BindingView {
  return {
    id: row.id,
    hostname: row.hostname,
    kind: asKind(row.kind),
    expectedCid: row.expectedCid,
    dnslink: row.dnslink,
    recordName: dnslinkRecordName(row.hostname),
    verificationStatus: asStatus(row.verificationStatus),
    verificationDetail: row.verificationDetail,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    dnsPublished: row.dnsProvider === 'CLOUDFLARE' && Boolean(row.dnsRecordId),
  };
}

async function ownedProject(projectId: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    include: {
      hostedSubdomain: true,
      domainRoutes: { orderBy: { createdAt: 'asc' } },
      deployments: {
        where: { status: 'ACTIVE' },
        orderBy: [{ isCurrent: 'desc' }, { createdAt: 'desc' }],
        take: 1,
        select: { cid: true, gateway: true, previewUrl: true, entryPath: true },
      },
    },
  });
  if (!project) throw new SubdomainError('NOT_FOUND', 'Project not found.');
  return project;
}

export async function getProjectRouting(projectId: string, userId: string): Promise<ProjectRouting> {
  const project = await ownedProject(projectId, userId);
  const deployment = project.deployments[0] ?? null;
  const cid = deployment?.cid && isValidCid(deployment.cid) ? deployment.cid : null;
  const cfg = readCloudflareConfig();
  const gatewayUrl =
    deployment?.previewUrl ||
    deployment?.gateway ||
    (cid ? liveUrlForCid(cid, deployment?.entryPath) : null);

  return {
    projectId,
    subdomain: project.hostedSubdomain
      ? {
          slug: project.hostedSubdomain.slug,
          hostname: `${project.hostedSubdomain.slug}.pinet.com`,
          url: `https://${project.hostedSubdomain.slug}.pinet.com`,
        }
      : null,
    suggestedSlug: project.hostedSubdomain ? null : await suggestSlugForProject(projectId, userId),
    gatewayUrl,
    cid,
    dnslink: cid ? dnslinkForCid(cid) : null,
    dnsPublishAvailable: cfg.ok,
    dnsPublishDetail: cfg.ok
      ? 'DNS publishing is configured for hostnames inside the operator DNS zone. A name outside that zone is not changed.'
      : `DNS publishing is not configured. Set ${cfg.missing.join(' and ')}. Names you save here are not written to DNS.`,
    bindings: project.domainRoutes.map(toBinding),
  };
}

export async function saveBinding(input: {
  projectId: string;
  userId: string;
  hostname: string;
}): Promise<BindingView> {
  let hostname: string;
  try {
    hostname = normalizeHostname(input.hostname);
  } catch (err) {
    throw new SubdomainError('INVALID', err instanceof Error ? err.message : 'Invalid domain.');
  }
  const kind = hostnameKind(hostname);
  if (kind === 'PINET') {
    throw new SubdomainError(
      'INVALID',
      'PiNet addresses come from your reserved subdomain. Claim a subdomain instead of adding a pinet.com name by hand.',
    );
  }

  const binding = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: input.projectId, userId: input.userId },
      select: { id: true },
    });
    if (!project) throw new SubdomainError('NOT_FOUND', 'Project not found.');

    const existing = await tx.domainRoute.findUnique({ where: { hostname } });
    if (existing && existing.userId !== input.userId) {
      throw new SubdomainError('TAKEN', 'That domain is already reserved by someone else.');
    }
    if (existing && existing.projectId !== project.id) {
      throw new SubdomainError('CONFLICT', 'That domain is already saved on another of your projects.');
    }

    const deployment = await tx.deployment.findFirst({
      where: { projectId: project.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: { cid: true },
    });
    const cid = deployment?.cid && isValidCid(deployment.cid) ? deployment.cid : null;
    const dnslink = cid ? dnslinkForCid(cid) : null;

    if (!existing) {
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { tier: true } });
      const limit = TIER_DOMAIN_LIMITS[user?.tier ?? 'FREE'] ?? 1;
      if (limit !== -1) {
        const used = await tx.domainRoute.count({
          where: { userId: input.userId, kind: { in: ['PI', 'CUSTOM'] } },
        });
        if (used >= limit) {
          throw new SubdomainError(
            'LIMIT',
            `Your plan allows ${limit} domain${limit === 1 ? '' : 's'}. Upgrade to save more.`,
          );
        }
      }
      const created = await tx.domainRoute.create({
        data: {
          hostname,
          kind,
          projectId: project.id,
          userId: input.userId,
          expectedCid: cid,
          dnslink,
        },
      });
      await tx.project.update({ where: { id: project.id }, data: { customDomain: hostname } });
      return toBinding(created);
    }

    const cidChanged = existing.expectedCid !== cid;
    const updated = await tx.domainRoute.update({
      where: { id: existing.id },
      data: {
        expectedCid: cid,
        dnslink,
        kind,
        ...(cidChanged
          ? { verificationStatus: 'UNCHECKED', verificationDetail: null, verifiedAt: null }
          : {}),
      },
    });
    await tx.project.update({ where: { id: project.id }, data: { customDomain: hostname } });
    return toBinding(updated);
  });
  await publishHostRoute(input.projectId, binding.hostname, await hostingSlugForProject(input.projectId));
  return binding;
}

export async function removeBinding(id: string, userId: string): Promise<void> {
  const row = await prisma.domainRoute.findFirst({ where: { id, userId } });
  if (!row) throw new SubdomainError('NOT_FOUND', 'Domain not found.');
  if (row.kind === 'PINET') {
    throw new SubdomainError('INVALID', 'Release the subdomain to remove its PiNet address.');
  }
  await prisma.$transaction(async (tx) => {
    await tx.domainRoute.delete({ where: { id: row.id } });
    const project = await tx.project.findUnique({
      where: { id: row.projectId },
      select: { customDomain: true },
    });
    if (project?.customDomain === row.hostname) {
      await tx.project.update({ where: { id: row.projectId }, data: { customDomain: null } });
    }
  });
  await removeHostRoute(row.hostname);
}

export async function verifyBinding(
  id: string,
  userId: string,
  fetchImpl?: FetchLike,
): Promise<BindingView> {
  const row = await prisma.domainRoute.findFirst({ where: { id, userId } });
  if (!row) throw new SubdomainError('NOT_FOUND', 'Domain not found.');
  const lookup = await lookupDnslink(row.hostname, fetchImpl ?? fetch);
  const classified = classifyDnslink({
    kind: asKind(row.kind),
    expected: row.dnslink,
    lookup,
  });
  const updated = await prisma.domainRoute.update({
    where: { id: row.id },
    data: {
      verificationStatus: classified.status,
      verificationDetail: classified.detail,
      verifiedAt: new Date(),
    },
  });
  return toBinding(updated);
}

export async function publishBinding(
  id: string,
  userId: string,
  provider: CloudflareDomainProvider = defaultProvider,
): Promise<PublishOutcome> {
  const row = await prisma.domainRoute.findFirst({ where: { id, userId } });
  if (!row) throw new SubdomainError('NOT_FOUND', 'Domain not found.');
  const recordName = dnslinkRecordName(row.hostname);
  if (!row.expectedCid || !row.dnslink || !isValidCid(row.expectedCid)) {
    return {
      published: false,
      hostname: row.hostname,
      dnslink: row.dnslink,
      recordName,
      reason: 'Publish a deployment to IPFS before writing a DNSLink record. DNS was not changed.',
      httpStatus: 409,
    };
  }

  const cfg = readCloudflareConfig();
  if (!cfg.ok) {
    return {
      published: false,
      hostname: row.hostname,
      dnslink: row.dnslink,
      recordName,
      missing: cfg.missing,
      reason: `DNS publishing is not configured. Set ${cfg.missing.join(' and ')}. No DNS records were changed.`,
      httpStatus: 503,
    };
  }

  try {
    const published = await provider.publishDnslink(row.hostname, row.expectedCid);
    await prisma.domainRoute.update({
      where: { id: row.id },
      data: {
        dnsProvider: 'CLOUDFLARE',
        dnsRecordId: published.id,
        verificationStatus: 'UNCHECKED',
        verificationDetail: 'DNS record written. Run verify after public DNS updates — writing the record is not the same as confirming it resolves.',
        verifiedAt: null,
      },
    });
    return {
      published: true,
      hostname: row.hostname,
      dnslink: published.content,
      recordName: published.name,
      recordId: published.id,
      httpStatus: 200,
    };
  } catch (err) {
    const reason = publishFailureReason(err);
    const httpStatus = err instanceof DomainProviderNotConfiguredError
      ? 503
      : err instanceof DomainOutsideZoneError
        ? 409
        : 502;
    logger.error('DNSLink publish failed', { hostname: row.hostname, reason });
    return {
      published: false,
      hostname: row.hostname,
      dnslink: row.dnslink,
      recordName,
      reason,
      missing: err instanceof DomainProviderNotConfiguredError
        ? ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ZONE_ID']
        : undefined,
      httpStatus,
    };
  }
}

function publishFailureReason(err: unknown): string {
  if (err instanceof DomainProviderNotConfiguredError) return err.message;
  if (err instanceof DomainOutsideZoneError) return err.message;
  if (err instanceof CloudflareApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'DNS publishing failed. No success was recorded.';
}

/**
 * After a deployment is pinned, point every saved hostname at the new CID.
 * Previously published Cloudflare records are updated. A failed update is
 * recorded on the route and does not fail the deploy, and it does not claim
 * the new CID is live in DNS.
 */
export async function syncProjectContentTarget(projectId: string, cid: string): Promise<void> {
  if (!isValidCid(cid)) return;
  const dnslink = dnslinkForCid(cid);
  const routes = await prisma.domainRoute.findMany({ where: { projectId } });
  for (const route of routes) {
    await prisma.domainRoute.update({
      where: { id: route.id },
      data: {
        expectedCid: cid,
        dnslink,
        verificationStatus: 'UNCHECKED',
        verificationDetail: null,
        verifiedAt: null,
      },
    });
    if (route.dnsProvider !== 'CLOUDFLARE') continue;
    try {
      const published = await defaultProvider.publishDnslink(route.hostname, cid);
      await prisma.domainRoute.update({
        where: { id: route.id },
        data: {
          dnsRecordId: published.id,
          dnsProvider: 'CLOUDFLARE',
          verificationDetail: 'DNS record updated to the new CID. Run verify after public DNS updates.',
        },
      });
    } catch (err) {
      const reason = publishFailureReason(err);
      await prisma.domainRoute.update({
        where: { id: route.id },
        data: {
          verificationStatus: 'INDETERMINATE',
          verificationDetail: `Saved the new content target, but updating DNS failed: ${reason} DNS may still point at the previous CID.`,
        },
      });
    }
  }
}
