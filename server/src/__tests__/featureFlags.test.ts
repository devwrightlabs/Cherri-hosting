/**
 * Wave 1 feature-flag shell: fail-closed reads, tier lock, admin auth, toggle round-trip.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { prisma } from '../utils/prismaClient';
import {
  createFeatureFlag,
  getPublicFeatures,
  invalidateFeatureFlagCache,
  isFeatureEnabled,
  setFeatureFlagClock,
  FEATURE_FLAG_CACHE_TTL_MS,
} from '../services/featureFlagService';
import { requireFeature } from '../middleware/featureFlags';
import { featuresRouter, adminFeaturesRouter } from '../routes/features';
import { signSession } from '../services/sessionService';

const hasDb = Boolean(process.env.DATABASE_URL);
const ADMIN = 'feature-admin-token-16';

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/features', featuresRouter);
  app.use('/api/admin/features', adminFeaturesRouter);
  app.get('/api/gated/:key', (req, res, next) => {
    void requireFeature(String(req.params.key))(req, res, next);
  }, (req, res) => {
    res.status(200).json({ ok: true, flag: req.params.key });
  });
  return app;
}

async function resetFlags() {
  await prisma.featureFlagAudit.deleteMany();
  await prisma.featureFlag.deleteMany();
  invalidateFeatureFlagCache();
}

test('feature flags fail closed and admin toggle round-trip', { skip: !hasDb }, async () => {
  const prevFeature = process.env.FEATURE_ADMIN_TOKEN;
  const prevSupport = process.env.SUPPORT_ADMIN_TOKEN;
  const prevTier2 = process.env.ALLOW_TIER2_FLAGS;
  process.env.FEATURE_ADMIN_TOKEN = ADMIN;
  delete process.env.ALLOW_TIER2_FLAGS;

  const { server, url } = await listen(buildApp());
  try {
    await resetFlags();

    // 1. Missing flag
    assert.equal(await isFeatureEnabled('nonexistent'), false);
    let res = await fetch(`${url}/api/gated/nonexistent`);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'FEATURE_DISABLED', flag: 'nonexistent' });

    // 2. Disabled seeded flag
    await createFeatureFlag({ key: 'saved_searches', complianceTier: 0, description: 'Tier 0' });
    assert.equal(await isFeatureEnabled('saved_searches'), false);
    res = await fetch(`${url}/api/gated/saved_searches`);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'FEATURE_DISABLED', flag: 'saved_searches' });

    // Public map shows false, no-store
    res = await fetch(`${url}/api/features`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    let body = await res.json() as { flags: Record<string, boolean>; degraded: boolean; updatedAt: string };
    assert.equal(body.degraded, false);
    assert.equal(body.flags.saved_searches, false);
    assert.equal('updated_by' in body, false);

    // 5. Admin auth
    res = await fetch(`${url}/api/admin/features`);
    assert.equal(res.status, 401);

    res = await fetch(`${url}/api/admin/features`, { headers: { 'X-Admin-Token': 'wrong-token-value' } });
    assert.equal(res.status, 401);

    const savedFeature = process.env.FEATURE_ADMIN_TOKEN;
    delete process.env.FEATURE_ADMIN_TOKEN;
    delete process.env.SUPPORT_ADMIN_TOKEN;
    res = await fetch(`${url}/api/admin/features`, { headers: { 'X-Admin-Token': ADMIN } });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'ADMIN_UNAVAILABLE' });

    process.env.SUPPORT_ADMIN_TOKEN = 'short';
    res = await fetch(`${url}/api/admin/features`, { headers: { 'X-Admin-Token': 'short' } });
    assert.equal(res.status, 503);
    process.env.FEATURE_ADMIN_TOKEN = savedFeature;

    // Non-owner Pi session + valid token => 403
    const stranger = signSession({ sub: 'u-stranger', uid: 'uid-stranger', username: 'someoneelse' });
    res = await fetch(`${url}/api/admin/features`, {
      headers: { 'X-Admin-Token': ADMIN, Cookie: `cherri_session=${encodeURIComponent(stranger)}` },
    });
    assert.equal(res.status, 403);

    const owner = signSession({ sub: 'u-owner', uid: 'uid-owner', username: 'beejayy223' });
    res = await fetch(`${url}/api/admin/features`, {
      headers: { 'X-Admin-Token': ADMIN, Cookie: `cherri_session=${encodeURIComponent(owner)}` },
    });
    assert.equal(res.status, 200);

    // 4. Enable tier 0 round-trip
    res = await fetch(`${url}/api/admin/features/saved_searches`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true, reason: 'ship gate' }),
    });
    assert.equal(res.status, 200);
    const patched = await res.json() as { flag: { enabled: boolean; key: string }; audit: { previous_enabled: boolean; new_enabled: boolean; actor: string } };
    assert.equal(patched.flag.enabled, true);
    assert.equal(patched.audit.previous_enabled, false);
    assert.equal(patched.audit.new_enabled, true);
    assert.equal(await isFeatureEnabled('saved_searches'), true);
    res = await fetch(`${url}/api/gated/saved_searches`);
    assert.equal(res.status, 200);
    res = await fetch(`${url}/api/features`);
    body = await res.json() as typeof body;
    assert.equal(body.flags.saved_searches, true);

    // audit row persisted
    const audits = await prisma.featureFlagAudit.findMany({ where: { flagKey: 'saved_searches' } });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].previousEnabled, false);
    assert.equal(audits[0].newEnabled, true);

    // invalid key / body
    res = await fetch(`${url}/api/admin/features/NOPE`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 400);

    res = await fetch(`${url}/api/admin/features/missing_flag`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 404);

    // 6. Tier 2 lock
    await createFeatureFlag({
      key: 'escrow_flow',
      complianceTier: 2,
      requiresLegalSignoff: true,
      description: 'Tier 2',
    });
    res = await fetch(`${url}/api/admin/features/escrow_flow`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 403);
    const locked = await res.json() as { error: string; flag: string };
    assert.equal(locked.error, 'COMPLIANCE_LOCKED');
    assert.equal(locked.flag, 'escrow_flow');

    await prisma.featureFlag.update({ where: { key: 'escrow_flow' }, data: { enabled: true } });
    invalidateFeatureFlagCache();
    assert.equal(await isFeatureEnabled('escrow_flow'), false);
    res = await fetch(`${url}/api/gated/escrow_flow`);
    assert.equal(res.status, 503);

    // max 3 inactive: saved_searches is ON, escrow forced ON. Add inactive flags.
    await prisma.featureFlag.update({ where: { key: 'escrow_flow' }, data: { enabled: false } });
    await createFeatureFlag({ key: 'third_flag', complianceTier: 0 });
    // inactive now: escrow_flow, third_flag = 2; saved_searches on
    await createFeatureFlag({ key: 'fourth_flag', complianceTier: 1 });
    // inactive: 3
    await assert.rejects(() => createFeatureFlag({ key: 'fifth_flag', complianceTier: 0 }), (err: { status?: number; body?: { error?: string } }) => {
      assert.equal(err.status, 409);
      assert.equal(err.body?.error, 'INACTIVE_FLAG_LIMIT');
      return true;
    });

    // Emergency kill switch: ON -> OFF succeeds even when 3 other flags are already inactive.
    await prisma.featureFlag.update({ where: { key: 'saved_searches' }, data: { enabled: true } });
    invalidateFeatureFlagCache();
    assert.equal(await prisma.featureFlag.count({ where: { enabled: false } }), 3);
    res = await fetch(`${url}/api/admin/features/saved_searches`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: false, reason: 'emergency kill switch' }),
    });
    assert.equal(res.status, 200);
    const killed = await res.json() as { flag: { enabled: boolean }; audit: { previous_enabled: boolean; new_enabled: boolean } };
    assert.equal(killed.flag.enabled, false);
    assert.equal(killed.audit.previous_enabled, true);
    assert.equal(killed.audit.new_enabled, false);
    assert.equal(await isFeatureEnabled('saved_searches'), false);

    // tier1_paused defaults true and is returned by GET /api/admin/features.
    const prevTier1 = process.env.ALLOW_TIER1_FLAGS;
    delete process.env.ALLOW_TIER1_FLAGS;
    res = await fetch(`${url}/api/admin/features`, { headers: { 'X-Admin-Token': ADMIN } });
    assert.equal(res.status, 200);
    assert.equal((await res.json() as { tier1_paused: boolean }).tier1_paused, true);

    await prisma.featureFlag.update({ where: { key: 'fourth_flag' }, data: { enabled: false } });
    res = await fetch(`${url}/api/admin/features/fourth_flag`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json() as { error: string }).error, 'TIER1_PAUSED');

    process.env.ALLOW_TIER1_FLAGS = 'true';
    res = await fetch(`${url}/api/admin/features`, { headers: { 'X-Admin-Token': ADMIN } });
    assert.equal((await res.json() as { tier1_paused: boolean }).tier1_paused, false);
    res = await fetch(`${url}/api/admin/features/fourth_flag`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json() as { flag: { enabled: boolean } }).flag.enabled, true);

    // Turning a live Tier 1 flag off still works while paused.
    delete process.env.ALLOW_TIER1_FLAGS;
    res = await fetch(`${url}/api/admin/features/fourth_flag`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': ADMIN },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(res.status, 200);
    if (prevTier1 === undefined) delete process.env.ALLOW_TIER1_FLAGS;
    else process.env.ALLOW_TIER1_FLAGS = prevTier1;

    // cache TTL: flip DB directly, cached value remains until TTL or invalidation
    await prisma.featureFlag.update({ where: { key: 'saved_searches' }, data: { enabled: true } });
    invalidateFeatureFlagCache();
    assert.equal(await isFeatureEnabled('saved_searches'), true);
    let clock = Date.now();
    setFeatureFlagClock(() => clock);
    invalidateFeatureFlagCache();
    assert.equal(await isFeatureEnabled('saved_searches'), true);
    await prisma.featureFlag.update({ where: { key: 'saved_searches' }, data: { enabled: false } });
    assert.equal(await isFeatureEnabled('saved_searches'), true, 'cached within TTL');
    clock += FEATURE_FLAG_CACHE_TTL_MS + 1;
    assert.equal(await isFeatureEnabled('saved_searches'), false, 'expires after 30s');
    setFeatureFlagClock(null);

    // 3. DB failure fail-closed
    const original = prisma.featureFlag.findMany;
    (prisma.featureFlag as { findMany: unknown }).findMany = async () => {
      throw new Error('db down');
    };
    invalidateFeatureFlagCache();
    try {
      assert.equal(await isFeatureEnabled('saved_searches'), false);
      const degraded = await getPublicFeatures();
      assert.deepEqual(degraded.flags, {});
      assert.equal(degraded.degraded, true);
      res = await fetch(`${url}/api/gated/saved_searches`);
      assert.equal(res.status, 503);
      assert.equal((await res.json() as { error: string }).error, 'FEATURE_DISABLED');
      res = await fetch(`${url}/api/features`);
      assert.equal(res.status, 200);
      const degradedBody = await res.json() as { flags: Record<string, boolean>; degraded: boolean };
      assert.deepEqual(degradedBody.flags, {});
      assert.equal(degradedBody.degraded, true);
    } finally {
      (prisma.featureFlag as { findMany: unknown }).findMany = original;
      invalidateFeatureFlagCache();
    }
  } finally {
    server.close();
    await resetFlags().catch(() => undefined);
    if (prevFeature === undefined) delete process.env.FEATURE_ADMIN_TOKEN;
    else process.env.FEATURE_ADMIN_TOKEN = prevFeature;
    if (prevSupport === undefined) delete process.env.SUPPORT_ADMIN_TOKEN;
    else process.env.SUPPORT_ADMIN_TOKEN = prevSupport;
    if (prevTier2 === undefined) delete process.env.ALLOW_TIER2_FLAGS;
    else process.env.ALLOW_TIER2_FLAGS = prevTier2;
    setFeatureFlagClock(null);
  }
});
