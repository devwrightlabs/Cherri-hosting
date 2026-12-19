/**
 * Project snapshot routes nested under /api/projects/:id/backups
 *
 * VIEWER  — list
 * DEPLOYER / ADMIN — create, download, restore
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware } from '../middleware/piAuth';
import { requireProjectRole, type ProjectAuthorizedRequest } from '../middleware/requireProjectRole';
import {
  createProjectBackup,
  listProjectBackups,
  ProjectBackupError,
  readProjectBackupDownload,
  restoreProjectBackup,
} from '../services/projectBackupService';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';

export const projectBackupsRouter = Router({ mergeParams: true });
projectBackupsRouter.use(piAuthMiddleware);

projectBackupsRouter.get(
  '/',
  requireProjectRole('VIEWER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const backups = await listProjectBackups(getRouteParam(req.params.id));
      res.json({ backups });
    } catch (err) {
      logger.error('Failed to list backups', { error: err });
      res.status(500).json({ error: 'Failed to list snapshots' });
    }
  },
);

const createSchema = z.object({
  label: z.string().max(80).optional(),
});

projectBackupsRouter.post(
  '/',
  requireProjectRole('DEPLOYER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const parsed = createSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid snapshot request' });
      return;
    }
    try {
      const backup = await createProjectBackup(
        getRouteParam(req.params.id),
        'MANUAL',
        parsed.data.label,
      );
      const status = backup.status === 'STORED' ? 201 : 500;
      res.status(status).json({ backup });
    } catch (err) {
      if (err instanceof ProjectBackupError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to create backup', { error: err });
      res.status(500).json({ error: 'Failed to create snapshot' });
    }
  },
);

projectBackupsRouter.get(
  '/:backupId/download',
  requireProjectRole('DEPLOYER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const file = await readProjectBackupDownload(
        getRouteParam(req.params.id),
        getRouteParam(req.params.backupId),
      );
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      if (file.checksum) res.setHeader('X-Checksum-SHA256', file.checksum);
      res.send(file.buffer);
    } catch (err) {
      if (err instanceof ProjectBackupError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to download backup', { error: err });
      res.status(500).json({ error: 'Failed to download snapshot' });
    }
  },
);

projectBackupsRouter.post(
  '/:backupId/restore',
  requireProjectRole('DEPLOYER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const result = await restoreProjectBackup({
        projectId: getRouteParam(req.params.id),
        backupId: getRouteParam(req.params.backupId),
        restoredBy: req.user!.id,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof ProjectBackupError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to restore backup', { error: err });
      res.status(500).json({ error: 'Failed to restore snapshot' });
    }
  },
);
