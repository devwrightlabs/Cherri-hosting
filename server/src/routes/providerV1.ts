/**
 * Versioned hosting-provider provisioning API — Path B.
 *
 * Mounted at /api/v1/provider. Authenticated with X-Cherri-Provider-Key or
 * Bearer token. Site writes are idempotent via Idempotency-Key.
 */

import { Router, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireProviderAuth } from '../middleware/providerAuth';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';
import { createMemoryProviderStore } from '../services/provider/memoryStore';
import { createPrismaProviderStore } from '../services/provider/prismaStore';
import { ProviderStore } from '../services/provider/types';
import {
  attachDomain,
  deploySite,
  provisionSite,
  providerCapabilities,
  ProviderError,
  requestBaseUrl,
  rollbackSite,
  siteStatus,
} from '../services/provider/providerService';

const createSiteSchema = z.object({
  name: z.string().min(1).max(80),
  tier: z.enum(['FREE', 'FULL_STACK']).default('FREE'),
  runtime: z.enum(['static', 'node', 'python']).default('static'),
});

const domainSchema = z.object({
  domain: z
    .string()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9.-]+$/, 'Domain must be a hostname'),
});

const rollbackSchema = z.object({
  deploymentId: z.string().min(1).max(80),
});

function defaultStore(): ProviderStore {
  if (process.env.CHERRI_PROVIDER_STORE === 'memory' || !process.env.DATABASE_URL) {
    return createMemoryProviderStore();
  }
  return createPrismaProviderStore();
}

export function createProviderV1Router(store: ProviderStore = defaultStore()): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many provider requests, please try again later.' },
  });

  router.use(limiter);
  router.use(requireProviderAuth);

  function baseUrl(req: Request): string {
    const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
    return requestBaseUrl(req.get('host') ?? undefined, proto);
  }

  async function withIdempotency(
    req: Request,
    res: Response,
    handler: () => Promise<{ status: number; body: unknown }>,
  ): Promise<void> {
    const keyHeader = req.header('idempotency-key')?.trim();
    if (keyHeader) {
      if (keyHeader.length > 128) {
        res.status(400).json({ error: 'Idempotency-Key must be 128 characters or fewer.' });
        return;
      }
      const existing = await store.getIdempotency(keyHeader, req.method, req.path);
      if (existing) {
        res.status(existing.responseStatus).json(JSON.parse(existing.responseBody));
        return;
      }
    }

    const result = await handler();
    if (keyHeader && result.status < 500) {
      await store.saveIdempotency({
        idempotencyKey: keyHeader,
        method: req.method,
        path: req.path,
        responseStatus: result.status,
        responseBody: JSON.stringify(result.body),
      });
    }
    res.status(result.status).json(result.body);
  }

  router.get('/capabilities', (_req: Request, res: Response) => {
    res.json(providerCapabilities());
  });

  router.post('/sites', async (req: Request, res: Response) => {
    const parsed = createSiteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
      return;
    }
    try {
      await withIdempotency(req, res, async () => {
        const site = await provisionSite(store, parsed.data, baseUrl(req));
        return {
          status: 201,
          body: {
            site: {
              id: site.id,
              name: site.name,
              tier: site.tier,
              runtime: site.runtime,
              status: site.status,
              liveUrl: site.liveUrl,
              previewUrl: site.previewUrl,
            },
          },
        };
      });
    } catch (err) {
      logger.error('Provider site provision failed', { error: err });
      res.status(500).json({ error: 'Failed to provision site' });
    }
  });

  router.post('/sites/:siteId/deployments', async (req: Request, res: Response) => {
    const siteId = getRouteParam(req.params.siteId);
    try {
      const result = await deploySite(store, siteId, baseUrl(req));
      res.status(201).json({
        deploymentId: result.deploymentId,
        liveUrl: result.liveUrl,
        previewUrl: result.previewUrl,
        siteId,
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Provider deployment failed', { error: err, siteId });
      res.status(500).json({ error: 'Failed to create deployment' });
    }
  });

  router.post('/sites/:siteId/domains', async (req: Request, res: Response) => {
    const parsed = domainSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
      return;
    }
    const siteId = getRouteParam(req.params.siteId);
    try {
      const result = await attachDomain(store, siteId, parsed.data.domain, baseUrl(req));
      res.json({
        siteId,
        domain: result.domain,
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Provider domain attach failed', { error: err, siteId });
      res.status(500).json({ error: 'Failed to attach domain' });
    }
  });

  router.get('/sites/:siteId/status', async (req: Request, res: Response) => {
    const siteId = getRouteParam(req.params.siteId);
    try {
      const status = await siteStatus(store, siteId);
      res.json(status);
    } catch (err) {
      if (err instanceof ProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Provider status failed', { error: err, siteId });
      res.status(500).json({ error: 'Failed to read site status' });
    }
  });

  router.post('/sites/:siteId/rollback', async (req: Request, res: Response) => {
    const parsed = rollbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
      return;
    }
    const siteId = getRouteParam(req.params.siteId);
    try {
      const result = await rollbackSite(store, siteId, parsed.data.deploymentId);
      res.json({
        siteId,
        deploymentId: result.deploymentId,
        liveUrl: result.site.liveUrl,
        previewUrl: result.site.previewUrl,
      });
    } catch (err) {
      if (err instanceof ProviderError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Provider rollback failed', { error: err, siteId });
      res.status(500).json({ error: 'Failed to roll back deployment' });
    }
  });

  return router;
}

export const providerV1Router = createProviderV1Router();
