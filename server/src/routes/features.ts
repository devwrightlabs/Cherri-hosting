import { Router } from 'express';
import {
  FeatureFlagError,
  getPublicFeatures,
  listAdminFeatures,
  patchFeatureFlag,
} from '../services/featureFlagService';
import { requireFeatureAdmin, type FeatureAdminRequest } from '../middleware/featureFlags';
import { logger } from '../utils/logger';

export const featuresRouter = Router();
export const adminFeaturesRouter = Router();

featuresRouter.get('/', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const payload = await getPublicFeatures();
  res.status(200).json(payload);
});

adminFeaturesRouter.use(requireFeatureAdmin);

adminFeaturesRouter.get('/', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const payload = await listAdminFeatures();
    res.status(200).json(payload);
  } catch (err) {
    logger.error('Admin feature flag list failed', { error: err });
    res.status(503).json({ error: 'FEATURE_FLAGS_UNAVAILABLE' });
  }
});

adminFeaturesRouter.patch('/:key', async (req: FeatureAdminRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = (req.body ?? {}) as { enabled?: unknown; reason?: unknown };
  try {
    const result = await patchFeatureFlag({
      key: String(req.params.key ?? ''),
      enabled: body.enabled,
      reason: body.reason,
      actor: req.featureAdminActor ?? 'admin',
    });
    res.status(200).json(result);
  } catch (err) {
    if (err instanceof FeatureFlagError) {
      res.status(err.status).json(err.body);
      return;
    }
    logger.error('Admin feature flag update failed', { error: err });
    res.status(503).json({ error: 'FEATURE_FLAGS_UNAVAILABLE' });
  }
});
