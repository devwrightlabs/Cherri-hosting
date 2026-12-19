/**
 * Public hosted project routes (Path A).
 *
 * GET /hosted/:id/                      — HTML shell with OG / PiNet metadata
 * GET /hosted/:id/validation-key.txt    — exact key, text/plain, no-store
 * GET /hosted/:id/.well-known/pinet-manifest.json
 *
 * Looks up a user Project first, then a partner ProviderSite, so Path A and
 * Path B share the same public verification surface.
 */

import { Router, Request, Response } from 'express';
import { prisma } from '../utils/prismaClient';
import { getRouteParam } from '../utils/routeParams';
import { piBrowserHeadersMiddleware } from '../middleware/piBrowserHeaders';
import { validationKeyWorkerResponse, jsonWorkerResponse } from '../adapters/hostedSiteWorker';
import {
  hostedSiteUrl,
  hostedValidationKeyUrl,
  publicBaseUrl,
} from '../services/hostedUrls';
import { buildPinetManifest, pinetManifestHtml } from '../services/pinetManifest';
import { liveUrlForCid } from '../utils/gateway';
import { logger } from '../utils/logger';

export const hostedSitesRouter = Router();
hostedSitesRouter.use(piBrowserHeadersMiddleware);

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

function sendWorker(res: Response, result: { status: number; headers: Record<string, string>; body: string }): void {
  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  res.removeHeader('X-Frame-Options');
  res.status(result.status).send(result.body);
}

hostedSitesRouter.get('/:id/validation-key.txt', async (req: Request, res: Response) => {
  const id = getRouteParam(req.params.id);
  const target = await loadHostedTarget(id);
  sendWorker(res, validationKeyWorkerResponse(target?.validationKey ?? null));
});

hostedSitesRouter.get(
  '/:id/.well-known/pinet-manifest.json',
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

async function sendHostedShell(req: Request, res: Response): Promise<void> {
  const id = getRouteParam(req.params.id);
  const target = await loadHostedTarget(id);
  if (!target) {
    res.status(404).type('text/plain').send('Hosted site not found.');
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
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.removeHeader('X-Frame-Options');
  res.status(200).send(pinetManifestHtml(manifest));
}

hostedSitesRouter.get('/:id', (req, res) => {
  void sendHostedShell(req, res);
});
hostedSitesRouter.get('/:id/', (req, res) => {
  void sendHostedShell(req, res);
});
