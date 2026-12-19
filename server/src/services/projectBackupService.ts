/**
 * Project-level deployment/config snapshots (Features #8).
 *
 * Distinct from Phase 10 DbBackup (Postgres dumps). A snapshot captures the
 * current ACTIVE deployment identity (CID, gateway, size) plus project config
 * (name, description, customDomain). The bundle is written to a private local
 * directory, checksum-verified, and only then marked STORED.
 *
 * Restore re-activates the snapshot deployment and writes the stored config
 * back onto the project, recording an audit row.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';

export class ProjectBackupError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ProjectBackupError';
    this.status = status;
  }
}

export interface SnapshotBundle {
  version: 1;
  project: {
    id: string;
    name: string;
    description: string | null;
    customDomain: string | null;
  };
  deployment: {
    id: string;
    cid: string;
    gateway: string;
    previewUrl?: string;
    size: string;
    status: string;
    entryPath: string | null;
    isCurrent?: boolean;
    versionNumber?: number;
  } | null;
  capturedAt: string;
}

function backupRoot(): string {
  return process.env.PROJECT_BACKUP_DIR?.trim()
    || path.join(process.cwd(), 'data', 'project-backups');
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function serializeBackup(row: {
  id: string;
  projectId: string;
  deploymentId: string | null;
  label: string;
  trigger: string;
  sizeBytes: bigint;
  checksum: string | null;
  status: string;
  failureReason: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    label: row.label,
    trigger: row.trigger,
    sizeBytes: row.sizeBytes.toString(),
    checksum: row.checksum,
    status: row.status,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
  };
}

async function captureBundle(projectId: string): Promise<{
  bundle: SnapshotBundle;
  deploymentId: string | null;
}> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, description: true, customDomain: true },
  });
  if (!project) throw new ProjectBackupError(404, 'Project not found');

  const deployment =
    (await prisma.deployment.findFirst({
      where: { projectId, isCurrent: true, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        cid: true,
        gateway: true,
        previewUrl: true,
        size: true,
        status: true,
        entryPath: true,
        isCurrent: true,
        versionNumber: true,
      },
    })) ??
    (await prisma.deployment.findFirst({
      where: { projectId, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        cid: true,
        gateway: true,
        previewUrl: true,
        size: true,
        status: true,
        entryPath: true,
        isCurrent: true,
        versionNumber: true,
      },
    }));

  return {
    deploymentId: deployment?.id ?? null,
    bundle: {
      version: 1,
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        customDomain: project.customDomain,
      },
      deployment: deployment
        ? {
            id: deployment.id,
            cid: deployment.cid,
            gateway: deployment.gateway,
            previewUrl: deployment.previewUrl,
            size: deployment.size.toString(),
            status: deployment.status,
            entryPath: deployment.entryPath,
            isCurrent: deployment.isCurrent,
            versionNumber: deployment.versionNumber,
          }
        : null,
      capturedAt: new Date().toISOString(),
    },
  };
}

export async function listProjectBackups(projectId: string) {
  const rows = await prisma.projectBackup.findMany({
    where: { projectId },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(serializeBackup);
}

export async function createProjectBackup(
  projectId: string,
  trigger: 'AUTO' | 'MANUAL',
  label?: string,
) {
  const { bundle, deploymentId } = await captureBundle(projectId);
  if (!bundle.deployment) {
    throw new ProjectBackupError(
      409,
      'Publish a live deployment before creating a snapshot.',
    );
  }

  const created = await prisma.projectBackup.create({
    data: {
      projectId,
      deploymentId,
      label: label?.trim() || (trigger === 'AUTO' ? 'Automatic snapshot' : 'Manual snapshot'),
      trigger,
      status: 'PENDING',
    },
  });

  try {
    const payload = Buffer.from(JSON.stringify(bundle, null, 2), 'utf8');
    const checksum = sha256(payload);
    const dir = path.join(backupRoot(), projectId);
    ensureDir(dir);
    const storageKey = path.join(projectId, `${created.id}.json`);
    const abs = path.join(backupRoot(), storageKey);
    fs.writeFileSync(abs, payload);
    const written = fs.readFileSync(abs);
    if (sha256(written) !== checksum) {
      throw new Error('Checksum mismatch after write');
    }
    const stored = await prisma.projectBackup.update({
      where: { id: created.id },
      data: {
        status: 'STORED',
        checksum,
        storageKey,
        sizeBytes: BigInt(written.length),
        failureReason: null,
      },
    });
    return serializeBackup(stored);
  } catch (err) {
    const reason = 'The snapshot could not be stored. Try again.';
    logger.error('Project backup store failed', { projectId, error: (err as Error).message });
    const failed = await prisma.projectBackup.update({
      where: { id: created.id },
      data: { status: 'FAILED', failureReason: reason },
    });
    return serializeBackup(failed);
  }
}

function readVerifiedBundle(storageKey: string, checksum: string | null): Buffer {
  const abs = path.join(backupRoot(), storageKey);
  if (!fs.existsSync(abs)) {
    throw new ProjectBackupError(404, 'Snapshot file is missing.');
  }
  const buf = fs.readFileSync(abs);
  if (!checksum || sha256(buf) !== checksum) {
    throw new ProjectBackupError(409, 'Snapshot checksum did not match. Download refused.');
  }
  return buf;
}

export async function readProjectBackupDownload(projectId: string, backupId: string) {
  const backup = await prisma.projectBackup.findFirst({
    where: { id: backupId, projectId },
  });
  if (!backup) throw new ProjectBackupError(404, 'Snapshot not found');
  if (backup.status !== 'STORED' && backup.status !== 'RESTORED') {
    throw new ProjectBackupError(409, 'This snapshot is not ready to download.');
  }
  if (!backup.storageKey) {
    throw new ProjectBackupError(409, 'This snapshot has no stored file.');
  }
  const buf = readVerifiedBundle(backup.storageKey, backup.checksum);
  return {
    buffer: buf,
    filename: `cherri-snapshot-${backup.id.slice(0, 8)}.json`,
    checksum: backup.checksum,
  };
}

export async function restoreProjectBackup(opts: {
  projectId: string;
  backupId: string;
  restoredBy: string;
}) {
  const backup = await prisma.projectBackup.findFirst({
    where: { id: opts.backupId, projectId: opts.projectId },
  });
  if (!backup) throw new ProjectBackupError(404, 'Snapshot not found');
  if (backup.status !== 'STORED' && backup.status !== 'RESTORED') {
    throw new ProjectBackupError(409, 'This snapshot is not ready to restore.');
  }
  if (!backup.storageKey) {
    throw new ProjectBackupError(409, 'This snapshot has no stored file.');
  }

  const buf = readVerifiedBundle(backup.storageKey, backup.checksum);
  let bundle: SnapshotBundle;
  try {
    bundle = JSON.parse(buf.toString('utf8')) as SnapshotBundle;
  } catch {
    throw new ProjectBackupError(409, 'Snapshot file could not be read.');
  }

  const previous = await prisma.deployment.findFirst({
    where: { projectId: opts.projectId, isCurrent: true },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });

  if (bundle.deployment?.id) {
    const dep = await prisma.deployment.findFirst({
      where: { id: bundle.deployment.id, projectId: opts.projectId },
    });
    if (!dep) {
      throw new ProjectBackupError(409, 'The deployment in this snapshot is no longer available.');
    }
    await prisma.deployment.updateMany({
      where: { projectId: opts.projectId, isCurrent: true },
      data: { isCurrent: false },
    });
    await prisma.deploymentVersion.updateMany({
      where: { projectId: opts.projectId, isCurrent: true },
      data: { isCurrent: false },
    });
    await prisma.deployment.update({
      where: { id: dep.id },
      data: {
        status: 'ACTIVE',
        cid: bundle.deployment.cid,
        gateway: bundle.deployment.gateway,
        previewUrl: bundle.deployment.previewUrl ?? dep.previewUrl,
        entryPath: bundle.deployment.entryPath,
        isCurrent: true,
      },
    });
    await prisma.deploymentVersion.updateMany({
      where: { deploymentId: dep.id },
      data: { isCurrent: true },
    });
  }

  await prisma.project.update({
    where: { id: opts.projectId },
    data: {
      name: bundle.project.name,
      description: bundle.project.description,
      customDomain: bundle.project.customDomain,
    },
  });

  await prisma.projectBackup.update({
    where: { id: backup.id },
    data: { status: 'RESTORED' },
  });

  const audit = await prisma.projectBackupRestore.create({
    data: {
      backupId: backup.id,
      projectId: opts.projectId,
      restoredBy: opts.restoredBy,
      previousDeploymentId: previous?.id ?? null,
      restoredDeploymentId: bundle.deployment?.id ?? null,
    },
  });

  return {
    backup: serializeBackup({ ...backup, status: 'RESTORED' }),
    restore: {
      id: audit.id,
      restoredAt: audit.createdAt.toISOString(),
      previousDeploymentId: audit.previousDeploymentId,
      restoredDeploymentId: audit.restoredDeploymentId,
    },
    project: bundle.project,
  };
}

export async function purgeProjectBackupFiles(projectId: string): Promise<void> {
  const dir = path.join(backupRoot(), projectId);
  fs.rmSync(dir, { recursive: true, force: true });
}
