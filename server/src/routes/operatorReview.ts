/**
 * Operator review queue for content-scanner holds.
 *
 * Every route is behind piAuthMiddleware + requireOperator. A signed-in site
 * owner who is not on OPERATOR_PI_USER_IDS receives 403 and cannot approve or
 * reject. Reviewer identity is the authenticated operator's Pi user id.
 */
import { Router, Response, RequestHandler } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { requireOperator } from '../middleware/requireOperator';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { ContentReviewError, type ReviewQueueStatus } from '../services/safety/contentReviewPolicy';
import {
  approveFlaggedDeployment,
  getReviewDetail,
  holdAvailable,
  listReviewQueue,
  rejectFlaggedDeployment,
  type ClearedPublisher,
  type ReviewDeps,
} from '../services/safety/contentReviewService';
import { prismaContentReviewStore, type ReviewRecord } from '../services/safety/contentReviewStore';
import { reviewHoldStore } from '../services/safety/reviewHoldStore';
import { gatePreDeployScan, publishClearedDeployment } from './deployments';
import { filesFromSingle } from '../services/security/scanReports';

const listQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
});

const rejectBodySchema = z.object({
  reason: z.string(),
});

export interface OperatorReviewRouterDeps extends ReviewDeps {
  publish: ClearedPublisher;
  authenticate?: RequestHandler;
}

function toDto(record: ReviewRecord, available: boolean) {
  return {
    deploymentId: record.deploymentId,
    projectId: record.projectId,
    projectName: record.projectName,
    owner: {
      id: record.ownerUserId,
      username: record.ownerUsername,
      piUserId: record.ownerPiUserId,
    },
    deploymentStatus: record.deploymentStatus,
    reviewStatus: record.reviewStatus,
    scanVerdict: record.scanVerdict,
    findings: record.findings,
    rejectionReason: record.rejectionReason,
    reviewedByPiUserId: record.reviewedByPiUserId,
    reviewedAt: record.reviewedAt ? record.reviewedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    sizeBytes: record.sizeBytes,
    holdAvailable: available,
    events: record.events.map((event) => ({
      id: event.id,
      action: event.action,
      actorPiUserId: event.actorPiUserId,
      note: event.note,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

function sendReviewError(res: Response, err: unknown): void {
  if (err instanceof ContentReviewError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  logger.error('Operator review route error', { error: (err as Error).message });
  res.status(500).json({ error: 'Internal server error' });
}

const productionPublish: ClearedPublisher = async (bundle) => {
  const filesToScan =
    bundle.pinFiles && bundle.pinFiles.length > 0
      ? bundle.pinFiles
      : filesFromSingle(bundle.singleFile);
  if (filesToScan.length > 0) {
    const gated = await gatePreDeployScan({
      projectId: bundle.projectId,
      files: filesToScan,
      trigger: 'DEPLOY',
      deploymentId: bundle.deploymentId,
    });
    if (gated.blocked) {
      const reasons = gated.report.findings
        .filter((f) => f.severity === 'high' || f.severity === 'critical')
        .map((f) => `${f.ruleId} in ${f.file}: ${f.message}`)
        .join(' ');
      throw new Error(
        `Your deployment was blocked by the pre-deploy security scan. ${reasons} Review the Security panel on this project for the matched snippets and how to fix them.`,
      );
    }
  }
  const published = await publishClearedDeployment({
    deploymentId: bundle.deploymentId,
    projectId: bundle.projectId,
    userId: bundle.userId,
    projectName: bundle.projectName,
    pinFiles: bundle.pinFiles,
    singleFile: bundle.singleFile,
    ipfsAddon: bundle.ipfsAddon,
  });
  return { cid: published.cid };
};

export function createOperatorReviewRouter(deps?: Partial<OperatorReviewRouterDeps>): Router {
  const router = Router();
  const authenticate = deps?.authenticate ?? piAuthMiddleware;
  const resolved: ReviewDeps & { publish: ClearedPublisher } = {
    store: deps?.store ?? prismaContentReviewStore,
    hold: deps?.hold ?? reviewHoldStore,
    publish: deps?.publish ?? productionPublish,
  };

  router.use(authenticate, requireOperator);

  router.get('/', async (req: AuthenticatedRequest, res: Response) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review queue query.', details: parsed.error.flatten() });
      return;
    }
    const status = (parsed.data.status ?? 'PENDING') as ReviewQueueStatus;
    const page = parsed.data.page ?? 1;
    const pageSize = parsed.data.pageSize ?? 20;
    try {
      const result = await listReviewQueue({ status, page, pageSize }, resolved);
      res.json({
        status,
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        items: result.items.map((item) => toDto(item, holdAvailable(item.deploymentId, resolved))),
      });
    } catch (err) {
      sendReviewError(res, err);
    }
  });

  router.get('/:deploymentId', async (req: AuthenticatedRequest, res: Response) => {
    const deploymentId = getRouteParam(req.params.deploymentId);
    try {
      const record = await getReviewDetail(deploymentId, resolved);
      res.json({ item: toDto(record, holdAvailable(deploymentId, resolved)) });
    } catch (err) {
      sendReviewError(res, err);
    }
  });

  router.post('/:deploymentId/approve', async (req: AuthenticatedRequest, res: Response) => {
    const deploymentId = getRouteParam(req.params.deploymentId);
    const actorPiUserId = req.user?.piUserId;
    if (!actorPiUserId) {
      res.status(401).json({ error: 'Missing or invalid authorization header' });
      return;
    }
    try {
      const record = await approveFlaggedDeployment({ deploymentId, actorPiUserId }, resolved);
      logger.warn('Operator approved flagged site', { deploymentId, actorPiUserId });
      res.json({ item: toDto(record, false) });
    } catch (err) {
      sendReviewError(res, err);
    }
  });

  router.post('/:deploymentId/reject', async (req: AuthenticatedRequest, res: Response) => {
    const deploymentId = getRouteParam(req.params.deploymentId);
    const actorPiUserId = req.user?.piUserId;
    if (!actorPiUserId) {
      res.status(401).json({ error: 'Missing or invalid authorization header' });
      return;
    }
    const parsed = rejectBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'A rejection reason is required so the site owner knows why it was not published.',
        code: 'reason_required',
      });
      return;
    }
    try {
      const record = await rejectFlaggedDeployment(
        { deploymentId, actorPiUserId, reason: parsed.data.reason },
        resolved,
      );
      logger.warn('Operator rejected flagged site', { deploymentId, actorPiUserId });
      res.json({ item: toDto(record, false) });
    } catch (err) {
      sendReviewError(res, err);
    }
  });

  return router;
}

export const operatorReviewRouter = createOperatorReviewRouter();
