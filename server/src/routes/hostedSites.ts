import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  readCurrentPointer,
  resolveHostedFile,
} from '../services/hosting/localBundleStore';
import { getMimeType } from '../utils/deployFiles';

export const hostedSitesRouter = Router();

function sendHostedFile(res: Response, filePath: string): void {
  const mime = getMimeType(path.basename(filePath));
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=60');
  fs.createReadStream(filePath).pipe(res);
}

function serve(projectId: string, versionNumber: number, rest: string, res: Response): void {
  const file = resolveHostedFile(projectId, versionNumber, rest || 'index.html');
  if (!file) {
    res.status(404).json({ error: 'Hosted file not found.' });
    return;
  }
  sendHostedFile(res, file);
}

/**
 * Instant local previews for CloudflareHostingProvider when live Pages
 * credentials are not configured. Versioned URLs stay stable after rollback;
 * `/hosted/:projectId/current/*` always serves the current version.
 */
hostedSitesRouter.use((req: Request, res: Response) => {
  const parts = req.path.split('/').filter(Boolean);
  const projectId = parts[0] ? decodeURIComponent(parts[0]) : '';
  if (!projectId) {
    res.status(404).json({ error: 'Hosted project not found.' });
    return;
  }

  if (parts[1] === 'current') {
    const current = readCurrentPointer(projectId);
    if (!current) {
      res.status(404).json({ error: 'No current hosted version for this project.' });
      return;
    }
    serve(projectId, current, parts.slice(2).join('/'), res);
    return;
  }

  const versionMatch = /^v(\d+)$/.exec(parts[1] ?? '');
  if (!versionMatch) {
    res.status(404).json({ error: 'Hosted version not found.' });
    return;
  }
  serve(projectId, Number(versionMatch[1]), parts.slice(2).join('/'), res);
});
