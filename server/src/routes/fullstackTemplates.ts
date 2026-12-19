import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { createStage } from '../services/stagingStore';
import { toPublicProject } from '../utils/publicProject';
import {
  buildPreviewHtml,
  getFullstackTemplate,
  isFullstackSlug,
  listFullstackTemplates,
  loadScaffoldFiles,
} from '../services/fullstackTemplates';

export const fullstackTemplatesRouter = Router();

/**
 * GET /api/templates/fullstack
 * Public catalog of the four Pi-native full-stack starters.
 */
fullstackTemplatesRouter.get('/fullstack', (_req, res: Response): void => {
  try {
    res.json({ templates: listFullstackTemplates() });
  } catch (err) {
    logger.error('Failed to list full-stack templates', { error: err });
    res.status(500).json({ error: 'Failed to list full-stack templates' });
  }
});

/**
 * GET /api/templates/fullstack/:slug/preview
 * Live interactive preview HTML for the iframe.
 */
fullstackTemplatesRouter.get('/fullstack/:slug/preview', (req, res: Response): void => {
  const slug = String(req.params.slug ?? '');
  if (!isFullstackSlug(slug)) {
    res.status(404).json({ error: 'Template not found' });
    return;
  }
  try {
    const html = buildPreviewHtml(slug);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  } catch (err) {
    logger.error('Failed to render full-stack preview', { error: err, slug });
    res.status(500).json({ error: 'Failed to render preview' });
  }
});

const scaffoldSchema = z.object({
  name: z.string().min(1).max(80).optional(),
});

/**
 * POST /api/templates/fullstack/:slug/scaffold
 * Authenticated one-click project scaffold. Creates a project and stages the
 * full Worker + D1 + Pi Auth/Payment bundle for preview. Does not deploy to
 * Cloudflare or change live production infrastructure.
 */
fullstackTemplatesRouter.post(
  '/fullstack/:slug/scaffold',
  piAuthMiddleware,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const slug = String(req.params.slug ?? '');
    const template = getFullstackTemplate(slug);
    if (!template || !isFullstackSlug(slug)) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }

    const parsed = scaffoldSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
      return;
    }

    try {
      const files = loadScaffoldFiles(slug);
      const totalBytes = files.reduce((acc, file) => acc + file.buffer.length, 0);
      const project = await prisma.project.create({
        data: {
          name: parsed.data.name?.trim() || template.name,
          description: template.summary,
          userId: req.user!.id,
        },
      });

      const stage = createStage({
        userId: req.user!.id,
        projectId: project.id,
        projectName: project.name,
        rootPrefix: '',
        entryPoint: 'index.html',
        files,
        totalBytes,
      });

      res.status(201).json({
        project: toPublicProject(project),
        template: {
          slug: template.slug,
          name: template.name,
          badges: template.badges,
          files: template.files,
        },
        stage: {
          stageId: stage.id,
          previewPath: `/preview/${stage.id}/`,
          entryPoint: stage.entryPoint,
          fileCount: files.length,
          totalBytes,
        },
        nextSteps: [
          'Create a D1 database and paste its id into wrangler.jsonc.',
          'Apply schema.sql with wrangler d1 execute.',
          'Set PI_API_KEY as a Worker secret.',
          'Deploy with wrangler deploy.',
        ],
      });
    } catch (err) {
      logger.error('Failed to scaffold full-stack template', { error: err, slug });
      res.status(500).json({ error: 'Failed to scaffold template' });
    }
  },
);
