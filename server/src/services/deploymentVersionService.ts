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

export class DeploymentVersionError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DeploymentVersionError';
    this.status = status;
  }
}

const PUBLISHED_STATUSES = new Set(['ACTIVE', 'SUPERSEDED']);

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
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  return (last?.version ?? 0) + 1;
}

export async function createVersionedDeployment(data: {
  projectId: string;
  size: bigint;
  status?: string;
  sourceNote?: string | null;
  attestationAcceptedAt?: Date;
  attestedTermsVersion?: string;
}): Promise<{ id: string; version: number; status: string }> {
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
          sourceNote: data.sourceNote ?? null,
          hostingTarget: 'IPFS',
          ...(data.attestationAcceptedAt
            ? {
                attestationAcceptedAt: data.attestationAcceptedAt,
                attestedTermsVersion: data.attestedTermsVersion,
              }
            : {}),
        },
        select: { id: true, version: true, status: true },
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
      where: {
        projectId,
        status: 'ACTIVE',
        id: { not: deploymentId },
      },
      data: { status: 'SUPERSEDED' },
    });
    await tx.deployment.update({
      where: { id: deploymentId },
      data: { status: 'ACTIVE' },
    });
    await tx.project.update({
      where: { id: projectId },
      data: { activeDeploymentId: deploymentId },
    });
  });
}

async function requireOwnedProject(projectId: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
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
    orderBy: { version: 'desc' },
  });

  return {
    projectId,
    activeDeploymentId: project.activeDeploymentId,
    deployments: rows.map((row) => {
      const live = withLiveUrl(row);
      return {
        id: row.id,
        version: row.version,
        versionLabel: `v${row.version}`,
        status: row.status,
        isActive: project.activeDeploymentId === row.id,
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
  if (!target.cid || !PUBLISHED_STATUSES.has(target.status)) {
    throw new DeploymentVersionError(
      409,
      'Only a previously published version can be restored.',
    );
  }
  if (project.activeDeploymentId === target.id || target.status === 'ACTIVE') {
    throw new DeploymentVersionError(409, 'That version is already live.');
  }

  const previousActiveId = project.activeDeploymentId;
  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    if (previousActiveId) {
      await tx.deployment.updateMany({
        where: { id: previousActiveId, projectId: opts.projectId },
        data: { status: 'SUPERSEDED' },
      });
    } else {
      await tx.deployment.updateMany({
        where: { projectId: opts.projectId, status: 'ACTIVE', id: { not: target.id } },
        data: { status: 'SUPERSEDED' },
      });
    }

    const restored = await tx.deployment.update({
      where: { id: target.id },
      data: {
        status: 'ACTIVE',
        rolledBackFromId: previousActiveId,
        rolledBackBy: opts.userId,
        rolledBackAt: now,
      },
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
      ? `Rolled back to v${updated.version}. Previous live deployment ${previousActiveId} was superseded.`
      : `Rolled back to v${updated.version}.`,
  }).catch(() => undefined);

  return {
    activeDeployment: withLiveUrl(updated),
    rolledBackFromId: previousActiveId,
  };
}
