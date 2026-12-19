/**
 * Project-level deployment/config snapshots (Features #8).
 *
 * Distinct from Phase 10 DbBackup (Postgres dumps). A snapshot captures the
 * current ACTIVE deployment identity (CID, gateway, size) plus project config
 * (name, description, customDomain). Payload bytes are stored in R2 when live
 * R2 is configured, and always persisted on the ProjectBackup row so Railway
 * redeploys with hasVolume:false cannot wipe snapshots.
 *
 * Restore re-activates the snapshot deployment, updates project.activeDeploymentId
 * in the same transaction, and writes the stored config back onto the project.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { createObjectStore, isLiveR2Configured } from './hosting/r2ObjectStore';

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

const R2_PREFIX = 'r2:';
const PG_PREFIX = 'pg:';

function backupRoot(): string {
  return process.env.PROJECT_BACKUP_DIR?.trim()
    || path.join(process.cwd(), 'data', 'project-backups');
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function r2ObjectKey(projectId: string, backupId: string): string {
  return `project-backups/${projectId}/${backupId}.json`;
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

async function persistPayload(
  projectId: string,
  backupId: string,
  payload: Buffer,
): Promise<{ storageKey: string; payloadText: string }> {
  const payloadText = payload.toString('utf8');
  if (isLiveR2Configured()) {
    const key = r2ObjectKey(projectId, backupId);
    await createObjectStore().put(key, payload, 'application/json');
    return { storageKey: `${R2_PREFIX}${key}`, payloadText };
  }

  if (process.env.PROJECT_BACKUP_DIR?.trim()) {
    const dir = path.join(backupRoot(), projectId);
    fs.mkdirSync(dir, { recursive: true });
    const storageKey = path.join(projectId, `${backupId}.json`);
    fs.writeFileSync(path.join(backupRoot(), storageKey), payload);
  }

  return { storageKey: `${PG_PREFIX}${backupId}`, payloadText };
}

async function readStoredPayload(backup: {
  id: string;
  projectId: string;
  storageKey: string | null;
  payload: string | null;
  checksum: string | null;
}): Promise<Buffer> {
  let buf: Buffer | null = null;

  if (backup.payload) {
    buf = Buffer.from(backup.payload, 'utf8');
  } else if (backup.storageKey?.startsWith(R2_PREFIX) && isLiveR2Configured()) {
    const obj = await createObjectStore().get(backup.storageKey.slice(R2_PREFIX.length));
    if (obj) buf = obj.body;
  } else if (backup.storageKey && !backup.storageKey.startsWith(PG_PREFIX)) {
    const abs = path.join(backupRoot(), backup.storageKey);
    if (fs.existsSync(abs)) buf = fs.readFileSync(abs);
  }

  if (!buf) {
    throw new ProjectBackupError(404, 'Snapshot file is missing.');
  }
  if (!backup.checksum || sha256(buf) !== backup.checksum) {
    throw new ProjectBackupError(409, 'Snapshot checksum did not match. Download refused.');
  }
  return buf;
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
    const storedAt = await persistPayload(projectId, created.id, payload);
    const verified = Buffer.from(storedAt.payloadText, 'utf8');
    if (sha256(verified) !== checksum) {
      throw new Error('Checksum mismatch after write');
    }
    const stored = await prisma.projectBackup.update({
      where: { id: created.id },
      data: {
        status: 'STORED',
        checksum,
        storageKey: storedAt.storageKey,
        payload: storedAt.payloadText,
        sizeBytes: BigInt(verified.length),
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

export async function readProjectBackupDownload(projectId: string, backupId: string) {
  const backup = await prisma.projectBackup.findFirst({
    where: { id: backupId, projectId },
  });
  if (!backup) throw new ProjectBackupError(404, 'Snapshot not found');
  if (backup.status !== 'STORED' && backup.status !== 'RESTORED') {
    throw new ProjectBackupError(409, 'This snapshot is not ready to download.');
  }
  if (!backup.storageKey && !backup.payload) {
    throw new ProjectBackupError(409, 'This snapshot has no stored file.');
  }
  const buf = await readStoredPayload(backup);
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
  if (!backup.storageKey && !backup.payload) {
    throw new ProjectBackupError(409, 'This snapshot has no stored file.');
  }

  const buf = await readStoredPayload(backup);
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
  }

  const audit = await prisma.$transaction(async (tx) => {
    if (bundle.deployment?.id) {
      await tx.deployment.updateMany({
        where: { projectId: opts.projectId, isCurrent: true },
        data: { isCurrent: false },
      });
      await tx.deploymentVersion.updateMany({
        where: { projectId: opts.projectId, isCurrent: true },
        data: { isCurrent: false },
      });
      await tx.deployment.update({
        where: { id: bundle.deployment.id },
        data: {
          status: 'ACTIVE',
          cid: bundle.deployment.cid,
          gateway: bundle.deployment.gateway,
          previewUrl: bundle.deployment.previewUrl ?? undefined,
          entryPath: bundle.deployment.entryPath,
          isCurrent: true,
        },
      });
      await tx.deploymentVersion.updateMany({
        where: { deploymentId: bundle.deployment.id },
        data: { isCurrent: true },
      });
    }

    await tx.project.update({
      where: { id: opts.projectId },
      data: {
        name: bundle.project.name,
        description: bundle.project.description,
        customDomain: bundle.project.customDomain,
        ...(bundle.deployment?.id ? { activeDeploymentId: bundle.deployment.id } : {}),
      },
    });

    await tx.projectBackup.update({
      where: { id: backup.id },
      data: { status: 'RESTORED' },
    });

    return tx.projectBackupRestore.create({
      data: {
        backupId: backup.id,
        projectId: opts.projectId,
        restoredBy: opts.restoredBy,
        previousDeploymentId: previous?.id ?? null,
        restoredDeploymentId: bundle.deployment?.id ?? null,
      },
    });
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
  const rows = await prisma.projectBackup.findMany({
    where: { projectId },
    select: { storageKey: true },
  });
  if (isLiveR2Configured()) {
    const store = createObjectStore();
    for (const row of rows) {
      if (row.storageKey?.startsWith(R2_PREFIX)) {
        await store.put(row.storageKey.slice(R2_PREFIX.length), Buffer.alloc(0), 'application/json').catch(() => undefined);
      }
    }
  }
  const dir = path.join(backupRoot(), projectId);
  fs.rmSync(dir, { recursive: true, force: true });
}
