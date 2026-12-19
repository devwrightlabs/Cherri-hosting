import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './piAuth';
import { prisma } from '../utils/prismaClient';
import { getRouteParam } from '../utils/routeParams';
import { consumeProjectQuota } from '../services/isolation/projectQuota';
import { logger } from '../utils/logger';

function payloadBytesFromReq(req: AuthenticatedRequest): number {
  const header = req.headers['content-length'];
  if (typeof header === 'string') {
    const n = Number(header);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/**
 * Per-app quota guard. Expects `:id` (or `:projectId`) to be the project id
 * and `req.user` to already be set by Pi auth.
 */
export async function projectQuotaMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = req.params.id ?? req.params.projectId;
    if (!rawId) {
      next();
      return;
    }
    const projectId = getRouteParam(rawId);
    const project = await prisma.project.findFirst({
      where: { id: projectId, userId: req.user!.id },
      select: { id: true },
    });
    if (!project) {
      // Ownership is enforced by the route; don't leak existence via quota.
      next();
      return;
    }

    const decision = consumeProjectQuota({
      projectId,
      tier: req.user!.tier,
      payloadBytes: payloadBytesFromReq(req),
    });
    if (!decision.ok) {
      if (decision.status === 429) {
        res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      }
      res.status(decision.status).json({
        error: decision.error,
        kind: decision.kind,
        retryAfterSeconds: decision.retryAfterSeconds,
        quota: decision.snapshot,
      });
      return;
    }
    next();
  } catch (err) {
    logger.error('Project quota middleware failed', { error: err });
    next();
  }
}

/** Enforce quota for a known project id (deploy routes that take projectId in the body). */
export async function enforceProjectQuotaOrRespond(
  req: AuthenticatedRequest,
  res: Response,
  projectId: string,
  payloadBytes = 0,
): Promise<boolean> {
  const decision = consumeProjectQuota({
    projectId,
    tier: req.user!.tier,
    payloadBytes,
  });
  if (!decision.ok) {
    if (decision.status === 429) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
    }
    res.status(decision.status).json({
      error: decision.error,
      kind: decision.kind,
      retryAfterSeconds: decision.retryAfterSeconds,
      quota: decision.snapshot,
    });
    return false;
  }
  return true;
}
