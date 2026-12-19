/**
 * Periodic AUTO snapshots of projects that have a live deployment.
 * Skips a project when the last AUTO snapshot is newer than the interval.
 * Never marks a snapshot STORED unless createProjectBackup actually wrote
 * and verified the bundle.
 */
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { isDatabaseConfigured } from '../utils/integrations';
import { createProjectBackup } from './projectBackupService';

const TICK_MS = Number(process.env.PROJECT_BACKUP_TICK_MS ?? 3_600_000);
const INTERVAL_MS = Number(process.env.PROJECT_BACKUP_INTERVAL_MS ?? 24 * 60 * 60 * 1000);

export async function runProjectBackupTick(): Promise<void> {
  if (!isDatabaseConfigured()) return;

  const projects = await prisma.project.findMany({
    where: {
      lifecycleStatus: 'ACTIVE',
      deployments: { some: { status: 'ACTIVE' } },
    },
    select: { id: true },
  });

  const now = Date.now();
  for (const project of projects) {
    try {
      const last = await prisma.projectBackup.findFirst({
        where: { projectId: project.id, trigger: 'AUTO', status: { in: ['STORED', 'RESTORED'] } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (last && now - last.createdAt.getTime() < INTERVAL_MS) continue;
      await createProjectBackup(project.id, 'AUTO');
    } catch (err) {
      logger.warn('Project backup reconciler skipped a project', {
        projectId: project.id,
        error: (err as Error).message,
      });
    }
  }
}

export function startProjectBackupReconciler(): NodeJS.Timeout | null {
  if (!isDatabaseConfigured()) {
    logger.warn('Project backup reconciler: database not configured — skipped');
    return null;
  }
  logger.info('Project backup reconciler started');
  const initial = setTimeout(() => {
    void runProjectBackupTick();
  }, 20_000);
  const handle = setInterval(() => {
    void runProjectBackupTick();
  }, TICK_MS);
  (handle as NodeJS.Timeout & { __initial?: NodeJS.Timeout }).__initial = initial;
  return handle;
}
