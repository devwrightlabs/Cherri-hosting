/**
 * Starter template gallery API.
 *
 * GET  /api/templates              — public catalog
 * GET  /api/templates/:id/preview  — public live preview HTML
 * POST /api/templates/:id/deploy   — Pi Auth only; create a project and stage
 *                                    (and optionally pin) the template files.
 */

import { Router, Response, Request } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { getRouteParam } from '../utils/routeParams';
import { isPinataConfigured } from '../utils/integrations';
import { resolveDeployable } from '../utils/deployFiles';
import { createStage } from '../services/stagingStore';
import {
  getTemplate,
  getTemplateFiles,
  getTemplatePreviewHtml,
  listTemplates,
} from '../services/templateCatalog';
import {
  buildAttestationData,
  validateAttestationPayload,
} from '../services/attestation';
import { executePin } from './deployments';

export const templatesRouter = Router();

const deploySchema = z.object({
  name: z.string().trim().min(1).max(80),
  pinToIpfs: z.boolean().optional(),
  attestation: z
    .object({
      agreed: z.boolean(),
      termsVersion: z.string(),
    })
    .optional(),
});

templatesRouter.get('/', (_req: Request, res: Response): void => {
  try {
    res.json({ templates: listTemplates() });
  } catch (err) {
    logger.error('Failed to list templates', { error: err });
    res.status(500).json({ error: 'Failed to load the template catalog.' });
  }
});

templatesRouter.get('/:id/preview', (req: Request, res: Response): void => {
  try {
    const html = getTemplatePreviewHtml(getRouteParam(req.params.id));
    if (!html) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }
    const accept = String(req.headers.accept ?? '');
    if (accept.includes('application/json') && !accept.includes('text/html')) {
      res.json({ html });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.send(html);
  } catch (err) {
    logger.error('Failed to render template preview', { error: err });
    res.status(500).json({ error: 'Failed to render the template preview.' });
  }
});

templatesRouter.post(
  '/:id/deploy',
  piAuthMiddleware,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = deploySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Enter a project name between 1 and 80 characters.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const templateId = getRouteParam(req.params.id);
    const template = getTemplate(templateId);
    const files = getTemplateFiles(templateId);
    if (!template || !files) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }

    const resolution = resolveDeployable(files);
    if (!resolution.deployable) {
      res.status(500).json({
        error: resolution.haltReason ?? 'This template is not a deployable static site.',
      });
      return;
    }

    const pinRequested = parsed.data.pinToIpfs === true;
    const pinataReady = isPinataConfigured();
    let attestationData:
      | { attestationAcceptedAt: Date; attestedTermsVersion: string }
      | undefined;

    if (pinRequested && pinataReady) {
      try {
        validateAttestationPayload(parsed.data.attestation);
        attestationData = buildAttestationData();
      } catch (attErr) {
        res.status(400).json({ error: (attErr as Error).message });
        return;
      }
    }

    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const deployBytes = resolution.files.reduce((acc, f) => acc + f.buffer.length, 0);
      if (user.storageUsed + BigInt(deployBytes) > user.storageLimit) {
        res.status(402).json({
          error: 'Storage quota exceeded. Upgrade to get more storage.',
          kind: 'storage_limit',
        });
        return;
      }

      const project = await prisma.project.create({
        data: {
          name: parsed.data.name,
          description: `${template.name} starter template`,
          userId: user.id,
        },
      });

      const stage = createStage({
        userId: user.id,
        projectId: project.id,
        projectName: project.name,
        rootPrefix: resolution.rootPrefix,
        entryPoint: resolution.entryPoint as string,
        files: resolution.files,
        totalBytes: deployBytes,
      });

      let deployment: { id: string; status: string } | null = null;
      let ipfsReason: string | null = null;

      if (pinRequested && pinataReady && attestationData) {
        const created = await prisma.deployment.create({
          data: {
            projectId: project.id,
            cid: '',
            gateway: '',
            size: BigInt(deployBytes),
            status: 'PENDING',
            ...attestationData,
          },
        });
        void executePin({
          deploymentId: created.id,
          projectId: project.id,
          userId: user.id,
          projectName: project.name,
          pinFiles: stage.files,
          singleFile: null,
          stageId: stage.id,
        });
        deployment = { id: created.id, status: created.status };
      } else if (pinRequested && !pinataReady) {
        ipfsReason = 'IPFS pin skipped because Pinata is not configured. The template is staged and ready to preview.';
      } else if (!pinRequested) {
        ipfsReason = 'IPFS pin was not requested. The template is staged and ready to preview.';
      }

      res.status(201).json({
        project,
        template: { id: template.id, slug: template.slug, name: template.name },
        stage: {
          stageId: stage.id,
          previewPath: `/preview/${stage.id}/`,
          entryPoint: resolution.entryPoint,
          fileCount: resolution.files.length,
          totalBytes: deployBytes,
        },
        hosting: {
          primary: 'cloudflare',
          staged: true,
          ipfs: {
            requested: pinRequested,
            pinned: false,
            started: Boolean(deployment),
            reason: ipfsReason,
          },
        },
        deployment,
      });
    } catch (err) {
      logger.error('Failed to deploy template', { error: err, templateId });
      res.status(500).json({ error: 'Failed to deploy the template.' });
    }
  },
);
