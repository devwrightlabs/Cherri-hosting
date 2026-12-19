/**
 * Pi App Studio import, project Pi config, and .pi readiness scorecard.
 *
 * POST /api/projects/:id/import/pi-studio
 * GET  /api/projects/:id/pi-readiness
 * PATCH /api/projects/:id/pi-config
 * POST /api/projects/:id/pi-proxy/enable
 */

import { Router, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { maxUploadBytesForTier, TIER2_MAX_UPLOAD_BYTES } from '../utils/constants';
import { resolveDeployable, scanPiSdk } from '../utils/deployFiles';
import { createStage } from '../services/stagingStore';
import {
  extractPiStudioZip,
  autoFixPiStudioExport,
  scanPiStudioBundle,
  ZipSlipError,
  ZipBombError,
} from '../services/importer/piStudioImporter';
import { computeReadinessScorecard } from '../services/pinet/readinessScorecard';
import { listOrganicEvents } from '../services/pinet/organicUsage';
import { parseStoredBundleScan, scanLiveDeployment } from '../services/pinet/liveBundleScan';
import {
  encryptProjectApiKey,
  generateProxyKey,
  hashProxyKey,
  ProxySecretsUnavailableError,
} from '../services/piProxy/projectSecrets';
import { liveUrlForCid, withLiveUrl } from '../utils/gateway';
import { assertProjectRole } from '../middleware/requireProjectRole';

export const piStudioRouter = Router({ mergeParams: true });
piStudioRouter.use(piAuthMiddleware);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TIER2_MAX_UPLOAD_BYTES, files: 1 },
});

const VALIDATION_KEY_RE = /^[A-Za-z0-9_-]{20,512}$/;

const configSchema = z.object({
  piValidationKey: z.string().max(512).nullable().optional(),
  piPrivacyUrl: z.string().max(500).nullable().optional(),
  piTermsUrl: z.string().max(500).nullable().optional(),
  piDomainVerified: z.boolean().optional(),
  piSmokeTestPassed: z.boolean().optional(),
  paymentPolicy: z
    .object({
      allowedAmounts: z.array(z.number().positive()).max(50).optional(),
      maxAmount: z.number().positive().optional(),
      requiredMemoPrefix: z.string().max(80).optional(),
    })
    .nullable()
    .optional(),
});

const enableProxySchema = z.object({
  piApiKey: z.string().min(8).max(256),
  paymentPolicy: z.object({
    allowedAmounts: z.array(z.number().positive()).max(50).optional(),
    maxAmount: z.number().positive().optional(),
    requiredMemoPrefix: z.string().max(80).optional(),
  }),
});

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function loadAccessibleProject(projectId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, lifecycleStatus: 'ACTIVE' },
  });
}

/**
 * POST /api/projects/:id/import/pi-studio
 * Accepts a Pi App Studio ZIP, auto-fixes it, and stages the result for preview + pin.
 */
piStudioRouter.post(
  '/:id/import/pi-studio',
  upload.single('file'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const uploaded = req.file;
      if (!uploaded) {
        res.status(400).json({ error: 'Upload a Pi App Studio ZIP as form field "file".' });
        return;
      }
      const name = uploaded.originalname.toLowerCase();
      const isZip =
        name.endsWith('.zip') ||
        uploaded.mimetype === 'application/zip' ||
        uploaded.mimetype === 'application/x-zip-compressed';
      if (!isZip) {
        res.status(400).json({ error: 'Pi App Studio import expects a .zip export.' });
        return;
      }
      if (uploaded.size > maxUploadBytesForTier(user.tier)) {
        res.status(413).json({
          error: 'This ZIP exceeds your plan\'s per-upload limit.',
          kind: 'upload_too_large',
        });
        return;
      }

      let extracted;
      try {
        extracted = extractPiStudioZip(uploaded.buffer);
      } catch (err) {
        if (err instanceof ZipSlipError || err instanceof ZipBombError) {
          res.status(400).json({ error: err.message, kind: err.name });
          return;
        }
        res.status(400).json({ error: 'Could not read this ZIP. Export the project from Pi App Studio and try again.' });
        return;
      }

      const fixed = autoFixPiStudioExport(extracted, {
        validationKey: project.piValidationKey,
      });
      const resolved = resolveDeployable(fixed.files);
      if (!resolved.deployable) {
        res.status(400).json({
          error: resolved.haltReason ?? 'This export is not a deployable static site.',
          summary: fixed.summary,
        });
        return;
      }

      const scan = scanPiStudioBundle(resolved.files);
      await prisma.project.update({
        where: { id: project.id },
        data: { piLastBundleScanJson: JSON.stringify(scan) },
      });

      const stage = createStage({
        userId: req.user!.id,
        projectId: project.id,
        projectName: project.name,
        rootPrefix: resolved.rootPrefix,
        entryPoint: resolved.entryPoint ?? 'index.html',
        files: resolved.files,
        totalBytes: resolved.files.reduce((acc, f) => acc + f.buffer.length, 0),
      });

      res.json({
        stageId: stage.id,
        previewPath: `/preview/${stage.id}/`,
        entryPoint: stage.entryPoint,
        fileCount: stage.files.length,
        totalBytes: stage.totalBytes,
        sdk: scanPiSdk(stage.files),
        summary: fixed.summary,
        scan,
      });
    } catch (err) {
      logger.error('Pi Studio import failed', { projectId, error: err });
      res.status(500).json({ error: 'Failed to import Pi App Studio export' });
    }
  },
);

/**
 * GET /api/projects/:id/pi-readiness
 */
piStudioRouter.get(
  '/:id/pi-readiness',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    try {
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const project = await prisma.project.findFirst({
        where: { id: access.projectId },
        include: {
          deployments: {
            where: { status: 'ACTIVE' },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const deployment = project.deployments[0] ?? null;
      const live = deployment ? withLiveUrl(deployment) : null;
      const candidateUrl = live?.previewUrl || live?.gateway || null;
      const liveUrl =
        candidateUrl && /^https?:\/\//i.test(candidateUrl)
          ? candidateUrl
          : deployment?.cid
            ? liveUrlForCid(deployment.cid, deployment.entryPath)
            : null;

      const liveScan = await scanLiveDeployment(liveUrl);
      const stored = parseStoredBundleScan(project.piLastBundleScanJson);
      const bundle = liveScan.scan ?? stored ?? {
        sdkV2Present: false,
        appStudioAuthActive: false,
        cspValid: false,
        hasXFrameOptions: false,
        validationKeyServed: false,
      };

      const httpsLive =
        liveScan.httpsLive || deployment?.liveCheckStatus === 'VERIFIED';

      const now = new Date();
      const since = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
      const events = await listOrganicEvents(project.id, since);

      const scorecard = computeReadinessScorecard({
        now,
        customDomain: project.customDomain,
        privacyUrl: project.piPrivacyUrl,
        termsUrl: project.piTermsUrl,
        domainVerified: project.piDomainVerified,
        smokeTestPassed: project.piSmokeTestPassed,
        liveHttps: {
          status: httpsLive ? 'live' : liveUrl ? 'unknown' : 'not_live',
          url: liveUrl,
        },
        bundle,
        events,
      });

      res.json({
        projectId: project.id,
        customDomain: project.customDomain,
        liveUrl,
        scorecard,
      });
    } catch (err) {
      logger.error('Pi readiness scorecard failed', { projectId, error: err });
      res.status(500).json({ error: 'Failed to compute Pi readiness scorecard' });
    }
  },
);

piStudioRouter.patch(
  '/:id/pi-config',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Pi config', details: parsed.error.flatten() });
      return;
    }
    try {
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const data: Record<string, unknown> = {};
      if (parsed.data.piValidationKey !== undefined) {
        const key = parsed.data.piValidationKey?.trim() ?? '';
        if (key && !VALIDATION_KEY_RE.test(key)) {
          res.status(400).json({
            error:
              "That doesn't look like a Pi validation key. Copy the whole key from Pi's developer portal.",
          });
          return;
        }
        data.piValidationKey = key || null;
      }
      if (parsed.data.piPrivacyUrl !== undefined) {
        const url = parsed.data.piPrivacyUrl?.trim() ?? '';
        if (url && !isHttpUrl(url)) {
          res.status(400).json({ error: 'Privacy URL must be an http(s) URL.' });
          return;
        }
        data.piPrivacyUrl = url || null;
      }
      if (parsed.data.piTermsUrl !== undefined) {
        const url = parsed.data.piTermsUrl?.trim() ?? '';
        if (url && !isHttpUrl(url)) {
          res.status(400).json({ error: 'Terms URL must be an http(s) URL.' });
          return;
        }
        data.piTermsUrl = url || null;
      }
      if (parsed.data.piDomainVerified !== undefined) data.piDomainVerified = parsed.data.piDomainVerified;
      if (parsed.data.piSmokeTestPassed !== undefined) data.piSmokeTestPassed = parsed.data.piSmokeTestPassed;
      if (parsed.data.paymentPolicy !== undefined) {
        data.piPaymentPolicyJson = parsed.data.paymentPolicy
          ? JSON.stringify(parsed.data.paymentPolicy)
          : null;
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data,
        select: {
          id: true,
          piValidationKey: true,
          piPrivacyUrl: true,
          piTermsUrl: true,
          piDomainVerified: true,
          piSmokeTestPassed: true,
          piPaymentPolicyJson: true,
        },
      });
      res.json({ config: updated });
    } catch (err) {
      logger.error('Failed to update Pi config', { projectId, error: err });
      res.status(500).json({ error: 'Failed to update Pi config' });
    }
  },
);

piStudioRouter.post(
  '/:id/pi-proxy/enable',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const projectId = getRouteParam(req.params.id);
    const parsed = enableProxySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'piApiKey and a paymentPolicy (allowedAmounts or maxAmount) are required.',
      });
      return;
    }
    const policy = parsed.data.paymentPolicy;
    if ((!policy.allowedAmounts || policy.allowedAmounts.length === 0) && policy.maxAmount == null) {
      res.status(400).json({ error: 'Payment policy must include allowedAmounts or maxAmount.' });
      return;
    }
    try {
      const access = await assertProjectRole(req, res, projectId, 'ADMIN');
      if (!access) return;
      const project = await loadAccessibleProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      let encrypted: string;
      try {
        encrypted = encryptProjectApiKey(parsed.data.piApiKey.trim());
      } catch (err) {
        if (err instanceof ProxySecretsUnavailableError) {
          res.status(503).json({ error: err.message });
          return;
        }
        throw err;
      }
      const proxyKey = generateProxyKey();
      await prisma.project.update({
        where: { id: project.id },
        data: {
          piApiKeyEncrypted: encrypted,
          piProxyKeyHash: hashProxyKey(proxyKey),
          piPaymentPolicyJson: JSON.stringify(policy),
        },
      });
      res.json({
        enabled: true,
        proxyKey,
        approveUrl: `/api/proxy/pi/${project.id}/payments/approve`,
        completeUrl: `/api/proxy/pi/${project.id}/payments/complete`,
        note: 'Copy the proxy key now. Cherri stores only a hash and cannot show it again.',
      });
    } catch (err) {
      logger.error('Failed to enable Pi payment proxy', { projectId, error: err });
      res.status(500).json({ error: 'Failed to enable Pi payment proxy' });
    }
  },
);
