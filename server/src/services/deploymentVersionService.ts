/**
 * Deployment versioning, history, and instant rollback.
 *
 * Each project keeps a monotonic version counter and an `activeDeploymentId`
 * pointer. Rollback promotes a prior published CID without re-uploading or
 * re-pinning — the content is already on IPFS.
 */
import { prisma } from '../utils/prismaClient';
import { withLiveUrl } from '../utils/gateway';
import { appendLog } from './deploymentLogService';
import { CloudflareHostingProvider } from './hosting';
import { hostingSlugForProject } from './domain/hostIndex';
import { resolveProjectAccess } from './projectAccess';

export class DeploymentVersionError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DeploymentVersionError';
    this.status = status;
  }
}

const PUBLISHED_STATUSES = new Set(['ACTIVE', 'SUPERSEDED']);

function displayVersion(row: { version?: number | null; versionNumber?: number | null }): number {
  return row.versionNumber || row.version || 1;
}

export interface DeploymentHistoryItem {
  id: string;
  version: number;
  versionLabel: string;
  status: string;
  isActive: boolean;
  cid: string;
  gateway: string;
  size: string;
  durationMs: number | null;
  hostingTarget: string;
  sourceNote: string | null;
  createdAt: string;
  finishedAt: string | null;
  rolledBackFromId: string | null;
  rolledBackBy: string | null;
  rolledBackAt: string | null;
  failureReason: string | null;
}

export async function nextDeploymentVersion(projectId: string): Promise<number> {
  const last = await prisma.deployment.findFirst({
    where: { projectId },
    orderBy: { versionNumber: 'desc' },
    select: { version: true, versionNumber: true },
  });
  return Math.max(last?.version ?? 0, last?.versionNumber ?? 0) + 1;
}

export async function createVersionedDeployment(data: {
  projectId: string;
  size: bigint;
  status?: string;
  sourceNote?: string | null;
  hostingTarget?: string;
  attestationAcceptedAt?: Date;
  attestedTermsVersion?: string;
}): Promise<{ id: string; version: number; versionNumber: number; status: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const version = await nextDeploymentVersion(data.projectId);
    try {
      const deployment = await prisma.deployment.create({
        data: {
          projectId: data.projectId,
          cid: '',
          gateway: '',
          size: data.size,
          status: data.status ?? 'PENDING',
          version,
          versionNumber: version,
          sourceNote: data.sourceNote ?? null,
          hostingTarget: data.hostingTarget ?? 'CLOUDFLARE',
          ...(data.attestationAcceptedAt
            ? {
                attestationAcceptedAt: data.attestationAcceptedAt,
                attestedTermsVersion: data.attestedTermsVersion,
              }
            : {}),
        },
        select: { id: true, version: true, versionNumber: true, status: true },
      });
      return deployment;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== 'P2002' || attempt === 2) throw err;
    }
  }
  throw new Error('Could not allocate a deployment version.');
}

/** Mark a newly published deployment as the project's live version. */
export async function promoteDeploymentToActive(
  projectId: string,
  deploymentId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.deployment.updateMany({
      where: { projectId, isCurrent: true, id: { not: deploymentId } },
      data: { isCurrent: false },
    });
    await tx.deploymentVersion.updateMany({
      where: { projectId, isCurrent: true },
      data: { isCurrent: false },
    });
    await tx.deployment.update({
      where: { id: deploymentId },
      data: { status: 'ACTIVE', isCurrent: true },
    });
    await tx.deploymentVersion.updateMany({
      where: { deploymentId },
      data: { isCurrent: true },
    });
    await tx.project.update({
      where: { id: projectId },
      data: { activeDeploymentId: deploymentId },
    });
  });
}

async function requireOwnedProject(projectId: string, userId: string) {
  const access = await resolveProjectAccess(projectId, userId);
  if (!access) {
    throw new DeploymentVersionError(404, 'Project not found');
  }
  const project = await prisma.project.findFirst({
    where: { id: access.projectId },
    select: { id: true, name: true, activeDeploymentId: true },
  });
  if (!project) {
    throw new DeploymentVersionError(404, 'Project not found');
  }
  return project;
}

export async function listDeploymentHistory(
  projectId: string,
  userId: string,
): Promise<{
  projectId: string;
  activeDeploymentId: string | null;
  deployments: DeploymentHistoryItem[];
}> {
  const project = await requireOwnedProject(projectId, userId);
  const rows = await prisma.deployment.findMany({
    where: { projectId },
    orderBy: { versionNumber: 'desc' },
  });

  return {
    projectId,
    activeDeploymentId: project.activeDeploymentId,
    deployments: rows.map((row) => {
      const live = withLiveUrl(row);
      return {
        id: row.id,
        version: displayVersion(row),
        versionLabel: `v${displayVersion(row)}`,
        status: row.status,
        isActive: project.activeDeploymentId === row.id || row.isCurrent,
        cid: row.cid,
        gateway: live.gateway,
        size: row.size.toString(),
        durationMs: row.durationMs,
        hostingTarget: row.hostingTarget,
        sourceNote: row.sourceNote,
        createdAt: row.createdAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        rolledBackFromId: row.rolledBackFromId,
        rolledBackBy: row.rolledBackBy,
        rolledBackAt: row.rolledBackAt?.toISOString() ?? null,
        failureReason: row.failureReason,
      };
    }),
  };
}

export async function rollbackDeployment(opts: {
  projectId: string;
  deploymentId: string;
  userId: string;
}): Promise<{
  activeDeployment: Awaited<ReturnType<typeof prisma.deployment.update>> & {
    gateway: string;
  };
  rolledBackFromId: string | null;
}> {
  const project = await requireOwnedProject(opts.projectId, opts.userId);

  const target = await prisma.deployment.findFirst({
    where: { id: opts.deploymentId, projectId: opts.projectId },
  });
  if (!target) {
    throw new DeploymentVersionError(404, 'Deployment not found');
  }
  const published =
    PUBLISHED_STATUSES.has(target.status) &&
    Boolean(target.cid || target.previewUrl || target.gateway || target.cloudflareDeploymentId);
  if (!published) {
    throw new DeploymentVersionError(
      409,
      'Only a previously published version can be restored.',
    );
  }
  if (project.activeDeploymentId === target.id || target.isCurrent) {
    throw new DeploymentVersionError(409, 'That version is already live.');
  }

  const previousActiveId = project.activeDeploymentId;
  const now = new Date();

  const cloudflare = new CloudflareHostingProvider();
  await cloudflare.rollback({
    projectId: target.projectId,
    versionNumber: displayVersion(target),
    cloudflareDeploymentId: target.cloudflareDeploymentId ?? target.id,
    previewUrl: target.previewUrl || target.gateway,
    slug: await hostingSlugForProject(target.projectId),
  });

  const updated = await prisma.$transaction(async (tx) => {
    await tx.deployment.updateMany({
      where: { projectId: opts.projectId, isCurrent: true },
      data: { isCurrent: false },
    });
    await tx.deploymentVersion.updateMany({
      where: { projectId: opts.projectId, isCurrent: true },
      data: { isCurrent: false },
    });

    const restored = await tx.deployment.update({
      where: { id: target.id },
      data: {
        status: 'ACTIVE',
        isCurrent: true,
        rolledBackFromId: previousActiveId,
        rolledBackBy: opts.userId,
        rolledBackAt: now,
      },
    });
    await tx.deploymentVersion.updateMany({
      where: { deploymentId: target.id },
      data: { isCurrent: true },
    });

    await tx.project.update({
      where: { id: opts.projectId },
      data: { activeDeploymentId: restored.id },
    });

    return restored;
  });

  await appendLog(updated.id, {
    level: 'info',
    step: 'live',
    message: previousActiveId
      ? `Rolled back to v${displayVersion(updated)}. Previous live deployment ${previousActiveId} is no longer current.`
      : `Rolled back to v${displayVersion(updated)}.`,
  }).catch(() => undefined);

  return {
    activeDeployment: withLiveUrl(updated),
    rolledBackFromId: previousActiveId,
  };
}
