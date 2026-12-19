import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  readCurrentPointer,
  resolveHostedFile,
} from '../services/hosting/localBundleStore';
import { serveEdgeRequest } from '../services/hosting/edgeRouter';
import { getMimeType } from '../utils/deployFiles';
import { recordTrafficEvent } from '../services/analyticsService';

export const hostedSitesRouter = Router();

function sendHostedFile(res: Response, filePath: string, projectId?: string): void {
  const mime = getMimeType(path.basename(filePath));
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=60');
  fs.createReadStream(filePath).pipe(res);
  if (projectId) {
    let size = 0;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      size = 0;
    }
    void recordTrafficEvent({
      projectId,
      statusCode: 200,
      bytesTransferred: size,
      latencyMs: 0,
      path: filePath,
    }).catch(() => undefined);
  }
}

function serve(projectId: string, versionNumber: number, rest: string, res: Response): void {
  const file = resolveHostedFile(projectId, versionNumber, rest || 'index.html');
  if (!file) {
    res.status(404).json({ error: 'Hosted file not found.' });
    return;
  }
  sendHostedFile(res, file, projectId);
}

/**
 * Instant local previews for CloudflareHostingProvider.
 * Versioned URLs stay stable after rollback.
 * `/hosted/:slug` and `/hosted/:slug/*` serve the project's active R2 deploy.
 * `/hosted/:projectId/current/*` always serves the current versioned local copy.
 */
hostedSitesRouter.use(async (req: Request, res: Response) => {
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
  if (versionMatch) {
    serve(projectId, Number(versionMatch[1]), parts.slice(2).join('/'), res);
    return;
  }

  const edge = await serveEdgeRequest({
    hostname: req.hostname,
    pathname: `/hosted/${projectId}/${parts.slice(1).join('/')}`,
  });
  for (const [key, value] of Object.entries(edge.headers)) {
    res.setHeader(key, value);
  }
  res.removeHeader('X-Frame-Options');
  res.status(edge.status).send(edge.body);
});
