/**
 * Domain and subdomain routes.
 *
 * Subdomains and .pi / custom hostnames are stored in Postgres. DNS is changed
 * only by the Cloudflare provider, and only when that call succeeds. Missing
 * provider credentials return 503 and leave DNS untouched.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { prisma } from '../utils/prismaClient';
import { SubdomainError, subdomainErrorStatus } from '../services/subdomain/errors';
import {
  checkSlugAvailability,
  claimSubdomain,
  getSubdomainForProject,
  releaseSubdomain,
} from '../services/subdomain/subdomainService';
import {
  getProjectRouting,
  publishBinding,
  removeBinding,
  saveBinding,
  verifyBinding,
} from '../services/domain/routingService';
import { normalizeHostname } from '../services/domain/hostnames';

const router = Router();

function publishBody(outcome: { published: boolean; reason?: string }) {
  if (outcome.published) return outcome;
  return { ...outcome, error: outcome.reason ?? 'DNS was not changed.' };
}

function sendKnownError(res: Response, err: unknown, fallback: string): void {
  if (err instanceof SubdomainError) {
    res.status(subdomainErrorStatus(err.code)).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: 'Invalid request', details: err.flatten() });
    return;
  }
  logger.error(fallback, { error: err });
  res.status(500).json({ error: fallback });
}

router.post('/check', async (req: Request, res: Response) => {
  try {
    const body = z.object({
      domain: z.string().min(1).max(253),
    }).parse(req.body);
    const result = await checkSlugAvailability(body.domain);
    res.json({
      available: result.available,
      domain: result.slug,
      hostname: result.hostname,
      alternatives: result.alternatives,
      reason: result.reason ?? null,
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not check that subdomain.');
  }
});

const claimSchema = z.object({
  projectId: z.string().uuid(),
  slug: z.string().min(1).max(63).optional(),
  projectName: z.string().min(1).max(80).optional(),
});

router.post('/subdomain/claim', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = claimSchema.parse(req.body);
    const result = await claimSubdomain({
      userId: req.user!.id,
      projectId: body.projectId,
      slug: body.slug,
    });
    res.status(result.created ? 201 : 200).json({
      subdomain: result.subdomain,
      created: result.created,
      dnsPublished: false,
      note: 'Subdomain reserved. DNS was not changed.',
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not reserve that subdomain.');
  }
});

router.post('/subdomain/assign', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = claimSchema.parse(req.body);
    const result = await claimSubdomain({
      userId: req.user!.id,
      projectId: body.projectId,
      slug: body.slug,
    });
    res.status(result.created ? 201 : 200).json({
      subdomain: result.subdomain.hostname,
      slug: result.subdomain.slug,
      fullUrl: result.subdomain.url,
      dnsPublished: false,
      note: 'Subdomain reserved. DNS was not changed.',
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not reserve that subdomain.');
  }
});

router.get('/subdomain/:projectId', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const subdomain = await getSubdomainForProject(getRouteParam(req.params.projectId), req.user!.id);
    res.json({ subdomain, dnsPublished: false });
  } catch (err) {
    sendKnownError(res, err, 'Could not load that subdomain.');
  }
});

router.delete('/subdomain/:projectId', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await releaseSubdomain(getRouteParam(req.params.projectId), req.user!.id);
    res.json({ released: true });
  } catch (err) {
    sendKnownError(res, err, 'Could not release that subdomain.');
  }
});

router.get('/projects/:projectId/routing', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const routing = await getProjectRouting(getRouteParam(req.params.projectId), req.user!.id);
    res.json(routing);
  } catch (err) {
    sendKnownError(res, err, 'Could not load domain routing.');
  }
});

router.post('/bindings', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = z.object({
      projectId: z.string().uuid(),
      hostname: z.string().min(1).max(253),
    }).parse(req.body);
    const binding = await saveBinding({
      projectId: body.projectId,
      userId: req.user!.id,
      hostname: body.hostname,
    });
    res.status(201).json({
      binding,
      dnsPublished: false,
      note: 'Domain saved on the project. DNS was not changed.',
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not save that domain.');
  }
});

router.delete('/bindings/:id', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await removeBinding(getRouteParam(req.params.id), req.user!.id);
    res.json({ removed: true });
  } catch (err) {
    sendKnownError(res, err, 'Could not remove that domain.');
  }
});

router.post('/bindings/:id/verify', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const binding = await verifyBinding(getRouteParam(req.params.id), req.user!.id);
    res.json({ binding });
  } catch (err) {
    sendKnownError(res, err, 'Could not verify that domain.');
  }
});

router.post('/bindings/:id/publish', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const outcome = await publishBinding(getRouteParam(req.params.id), req.user!.id);
    res.status(outcome.httpStatus).json(publishBody(outcome));
  } catch (err) {
    sendKnownError(res, err, 'Could not publish DNS.');
  }
});

router.post('/register', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = z.object({
      domain: z.string().min(1).max(253),
      tld: z.enum(['.pie', '.pi']).optional(),
      projectId: z.string().uuid(),
    }).parse(req.body);

    const raw = body.domain.trim().toLowerCase();
    const asPi = body.tld === '.pi' || raw.endsWith('.pi');
    if (asPi) {
      const hostname = raw.endsWith('.pi') ? raw : `${raw}.pi`;
      const binding = await saveBinding({
        projectId: body.projectId,
        userId: req.user!.id,
        hostname,
      });
      res.status(201).json({
        success: true,
        domain: binding.hostname,
        kind: binding.kind,
        dnsPublished: false,
        note: 'Saved on the project. Cherri cannot write .pi DNS. Set the DNSLink TXT where you manage the name.',
      });
      return;
    }

    const slug = raw.replace(/\.pinet\.com$/, '').replace(/\.pie$/, '');
    const result = await claimSubdomain({
      userId: req.user!.id,
      projectId: body.projectId,
      slug,
    });
    res.status(result.created ? 201 : 200).json({
      success: true,
      domain: result.subdomain.hostname,
      slug: result.subdomain.slug,
      owner: req.user!.id,
      dnsPublished: false,
      note: 'Subdomain reserved on PiNet as a Cherri record. DNS was not changed.',
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not register that name.');
  }
});

router.get('/verify/:domain', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const domain = decodeURIComponent(getRouteParam(req.params.domain));
    let hostname: string;
    try {
      hostname = normalizeHostname(domain);
    } catch (err) {
      throw new SubdomainError('INVALID', err instanceof Error ? err.message : 'Invalid domain.');
    }
    const row = await prisma.domainRoute.findFirst({
      where: { hostname, userId: req.user!.id },
    });
    if (!row) {
      res.status(404).json({ error: 'Domain not found on your account.' });
      return;
    }
    res.json({
      domain: row.hostname,
      kind: row.kind,
      verificationStatus: row.verificationStatus,
      verificationDetail: row.verificationDetail,
      verifiedAt: row.verifiedAt,
      dnslink: row.dnslink,
      dnsPublished: row.dnsProvider === 'CLOUDFLARE' && Boolean(row.dnsRecordId),
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not load verification for that domain.');
  }
});

router.post('/:domain/point-to', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const domain = decodeURIComponent(getRouteParam(req.params.domain));
    const body = z.object({ deploymentCID: z.string().min(1) }).parse(req.body);
    let hostname: string;
    try {
      hostname = normalizeHostname(domain);
    } catch (err) {
      throw new SubdomainError('INVALID', err instanceof Error ? err.message : 'Invalid domain.');
    }
    const row = await prisma.domainRoute.findFirst({
      where: { hostname, userId: req.user!.id },
    });
    if (!row) {
      res.status(404).json({ error: 'Save this domain on a project before pointing it at a deployment.' });
      return;
    }
    const deployment = await prisma.deployment.findFirst({
      where: { cid: body.deploymentCID, projectId: row.projectId, project: { userId: req.user!.id } },
      select: { cid: true },
    });
    if (!deployment) {
      res.status(404).json({ error: 'That content is not a deployment on this project.' });
      return;
    }
    await prisma.domainRoute.update({
      where: { id: row.id },
      data: {
        expectedCid: deployment.cid,
        dnslink: `dnslink=/ipfs/${deployment.cid}`,
        verificationStatus: 'UNCHECKED',
        verificationDetail: null,
        verifiedAt: null,
      },
    });
    const outcome = await publishBinding(row.id, req.user!.id);
    res.status(outcome.httpStatus).json({
      ...publishBody(outcome),
      domain: hostname,
      deploymentCID: deployment.cid,
    });
  } catch (err) {
    sendKnownError(res, err, 'Could not point that domain at the deployment.');
  }
});

export default router;
