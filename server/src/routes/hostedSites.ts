/**
 * Public hosted project routes.
 *
 * Path A verification files are served first:
 *   GET /hosted/:id/validation-key.txt
 *   GET /hosted/:id/.well-known/pinet-manifest.json
 *
 * Everything else is the Cloudflare local/R2 preview adapter from main:
 * versioned `/hosted/:id/vN/*`, `/hosted/:id/current/*`, and the active deploy.
 */

import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../utils/prismaClient';
import { getRouteParam } from '../utils/routeParams';
import { piBrowserHeadersMiddleware } from '../middleware/piBrowserHeaders';
import { validationKeyWorkerResponse, jsonWorkerResponse } from '../adapters/hostedSiteWorker';
import {
  hostedSiteUrl,
  hostedValidationKeyUrl,
  publicBaseUrl,
} from '../services/hostedUrls';
import { buildPinetManifest } from '../services/pinetManifest';
import { liveUrlForCid } from '../utils/gateway';
import { logger } from '../utils/logger';
import {
  readCurrentPointer,
  resolveHostedFile,
} from '../services/hosting/localBundleStore';
import { serveEdgeRequest } from '../services/hosting/edgeRouter';
import { getMimeType } from '../utils/deployFiles';
import { recordTrafficEvent } from '../services/analyticsService';

export const hostedSitesRouter = Router();

interface HostedTarget {
  id: string;
  title: string;
  description: string | null;
  validationKey: string | null;
  liveUrl: string | null;
}

async function loadHostedTarget(id: string): Promise<HostedTarget | null> {
  try {
    const project = await prisma.project.findFirst({
      where: { id, lifecycleStatus: { not: 'DELETED' } },
      include: {
        deployments: {
          where: { status: 'ACTIVE' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (project) {
      const active = project.deployments[0];
      let liveUrl: string | null = null;
      if (active?.cid) {
        try {
          liveUrl = liveUrlForCid(active.cid, active.entryPath);
        } catch {
          liveUrl = active.gateway || null;
        }
      }
      return {
        id: project.id,
        title: project.name,
        description: project.description,
        validationKey: project.piValidationKey,
        liveUrl,
      };
    }
  } catch (err) {
    logger.error('Hosted project lookup failed', { error: err, id });
  }

  try {
    const site = await prisma.providerSite.findUnique({ where: { id } });
    if (site && site.status !== 'TORN_DOWN') {
      return {
        id: site.id,
        title: site.name,
        description: null,
        validationKey: site.piValidationKey,
        liveUrl: site.liveUrl,
      };
    }
  } catch (err) {
    logger.error('Hosted provider-site lookup failed', { error: err, id });
  }

  return null;
}

function requestBase(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
  return publicBaseUrl(req.get('host') ?? undefined, proto);
}

function sendWorker(
  res: Response,
  result: { status: number; headers: Record<string, string>; body: string },
): void {
  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  res.removeHeader('X-Frame-Options');
  res.status(result.status).send(result.body);
}

hostedSitesRouter.get(
  '/:id/validation-key.txt',
  piBrowserHeadersMiddleware,
  async (req: Request, res: Response) => {
    const id = getRouteParam(req.params.id);
    const target = await loadHostedTarget(id);
    sendWorker(res, validationKeyWorkerResponse(target?.validationKey ?? null));
  },
);

hostedSitesRouter.get(
  '/:id/.well-known/pinet-manifest.json',
  piBrowserHeadersMiddleware,
  async (req: Request, res: Response) => {
    const id = getRouteParam(req.params.id);
    const target = await loadHostedTarget(id);
    if (!target) {
      sendWorker(res, jsonWorkerResponse(404, { error: 'Hosted site not found' }));
      return;
    }
    const base = requestBase(req);
    const manifest = buildPinetManifest({
      id: target.id,
      title: target.title,
      description: target.description,
      iconUrl: null,
      previewUrl: hostedSiteUrl(target.id, base),
      liveUrl: target.liveUrl ?? hostedSiteUrl(target.id, base),
      hostedUrl: hostedSiteUrl(target.id, base),
      validationKeyUrl: hostedValidationKeyUrl(target.id, base),
      validationKeySet: Boolean(target.validationKey),
    });
    sendWorker(res, jsonWorkerResponse(200, manifest));
  },
);

function sendHostedFile(res: Response, filePath: string, projectId?: string): void {
  const mime = getMimeType(path.basename(filePath));
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.removeHeader('X-Frame-Options');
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
