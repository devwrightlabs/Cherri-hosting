/**
 * Usage metering, hard spend caps, and 190 Pi credit top-up packs.
 *
 * Pure tests cover integer credit math, pack catalog amounts, spoofed client
 * prices, and 80%/100% threshold arithmetic. DB-backed tests cover ledger
 * enforcement, idempotent crediting, and automatic un-pausing after top-up.
 *
 * Run: `npm test` (node:test via tsx).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';

import {
  MICRO_PI_PER_PI,
  piToMicroPi,
  microPiToPiString,
  percentOfCap,
  crossedThreshold,
  overageMicroPi,
  recordProjectUsage,
  getProjectUsageSnapshot,
  updateProjectSpendCap,
  checkProjectSpendCap,
  createCreditTopUpIntent,
  applyVerifiedCreditTopUp,
  CreditTopUpError,
} from '../services/billing/usageMetering';
import {
  CREDIT_PACKS,
  FEATURED_PACK_KEY,
  getCreditPack,
  assertCatalogPrice,
} from '../config/creditPacks';
import { prisma } from '../utils/prismaClient';
import { projectsRouter } from '../routes/projects';
import { billingRouter } from '../routes/billing';

const HAS_DB = Boolean(process.env.DATABASE_URL);

// ─── Pure: integer credit math ───────────────────────────────────────────────

test('1 Pi is exactly 1_000_000 microPi (integer, never float)', () => {
  assert.equal(MICRO_PI_PER_PI, 1_000_000n);
  assert.equal(piToMicroPi(1), 1_000_000n);
  assert.equal(piToMicroPi(190), 190_000_000n);
  assert.equal(piToMicroPi(50), 50_000_000n);
  assert.equal(piToMicroPi(500), 500_000_000n);
});

test('piToMicroPi rejects non-integer and negative Pi amounts', () => {
  assert.throws(() => piToMicroPi(1.5), /integer/i);
  assert.throws(() => piToMicroPi(-1), /integer|negative/i);
  assert.throws(() => piToMicroPi(Number.NaN), /integer/i);
});

test('microPiToPiString formats whole and fractional Pi without float drift', () => {
  assert.equal(microPiToPiString(190_000_000n), '190');
  assert.equal(microPiToPiString(1_500_000n), '1.5');
  assert.equal(microPiToPiString(1n), '0.000001');
  assert.equal(microPiToPiString(0n), '0');
});

test('percentOfCap uses integer arithmetic and reports over-cap usage', () => {
  assert.equal(percentOfCap(0n, 100n), 0);
  assert.equal(percentOfCap(80n, 100n), 80);
  assert.equal(percentOfCap(100n, 100n), 100);
  assert.equal(percentOfCap(150n, 100n), 150);
  assert.equal(percentOfCap(1n, 0n), 100);
});

test('crossedThreshold fires at 80% and 100% using integer comparison', () => {
  assert.equal(crossedThreshold(79n, 100n, 80n), false);
  assert.equal(crossedThreshold(80n, 100n, 80n), true);
  assert.equal(crossedThreshold(99n, 100n, 100n), false);
  assert.equal(crossedThreshold(100n, 100n, 100n), true);
});

test('overageMicroPi charges only usage above the included allowance', () => {
  const gb = 1024n * 1024n * 1024n;
  // 2 GB over bandwidth @ 500_000 microPi/GB = 1_000_000
  assert.equal(
    overageMicroPi({
      bandwidthBytes: 12n * gb,
      computeRequests: 0n,
      storageBytes: 0n,
      includedBandwidthBytes: 10n * gb,
      includedComputeRequests: 100_000n,
      includedStorageBytes: 500_000_000n,
    }),
    1_000_000n,
  );
  assert.equal(
    overageMicroPi({
      bandwidthBytes: 5n * gb,
      computeRequests: 10n,
      storageBytes: 100n,
      includedBandwidthBytes: 10n * gb,
      includedComputeRequests: 100_000n,
      includedStorageBytes: 500_000_000n,
    }),
    0n,
  );
});

// ─── Pure: credit pack catalog ───────────────────────────────────────────────

test('catalog is anchored on the 190 Pi pack with exact overage grants', () => {
  assert.equal(FEATURED_PACK_KEY, 'TOPUP_190');
  const featured = getCreditPack('TOPUP_190');
  assert.ok(featured);
  assert.equal(featured.pricePi, 190);
  assert.equal(featured.creditsMicroPi, 190_000_000n);
  assert.equal(featured.grants.bandwidthBytes, 380n * 1024n * 1024n * 1024n);
  assert.equal(featured.grants.computeRequests, 7_600_000n);
  assert.equal(featured.grants.storageBytes, 38n * 1024n * 1024n * 1024n);

  const starter = getCreditPack('TOPUP_50');
  assert.ok(starter);
  assert.equal(starter.pricePi, 50);
  assert.equal(starter.creditsMicroPi, 50_000_000n);

  const scale = getCreditPack('TOPUP_500');
  assert.ok(scale);
  assert.equal(scale.pricePi, 500);
  assert.equal(scale.creditsMicroPi, 500_000_000n);

  assert.equal(CREDIT_PACKS.length, 3);
});

test('assertCatalogPrice rejects a spoofed client price or credit amount', () => {
  const pack = getCreditPack('TOPUP_190')!;
  assert.doesNotThrow(() =>
    assertCatalogPrice(pack, { pricePi: 190, creditsMicroPi: 190_000_000n }),
  );
  assert.throws(
    () => assertCatalogPrice(pack, { pricePi: 1, creditsMicroPi: 190_000_000n }),
    /catalog/i,
  );
  assert.throws(
    () => assertCatalogPrice(pack, { pricePi: 190, creditsMicroPi: 1n }),
    /catalog/i,
  );
});

test('unknown pack keys are rejected', () => {
  assert.equal(getCreditPack('FREE_MONEY'), null);
});

// ─── DB helpers ──────────────────────────────────────────────────────────────

async function seedOwnerProject(tier = 'FREE') {
  const user = await prisma.user.create({
    data: {
      piUserId: `pi-${crypto.randomUUID()}`,
      username: `meter-${crypto.randomUUID().slice(0, 8)}`,
      tier,
    },
  });
  const project = await prisma.project.create({
    data: { name: 'Metered app', userId: user.id },
  });
  return { user, project };
}

async function cleanupOwner(userId: string, projectId: string) {
  await prisma.creditTopUpIntent.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.projectUsageLedger.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.projectSpendCap.deleteMany({ where: { projectId } }).catch(() => undefined);
  await prisma.notification.deleteMany({ where: { userId } }).catch(() => undefined);
  await prisma.project.deleteMany({ where: { id: projectId } }).catch(() => undefined);
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
}

// ─── DB: metering + caps ─────────────────────────────────────────────────────

test('recordProjectUsage buckets integer usage into the current period ledger', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject();
  try {
    await recordProjectUsage(project.id, {
      bandwidthBytes: 1_000n,
      computeRequests: 25n,
      storageBytes: 4_096n,
    });
    await recordProjectUsage(project.id, {
      bandwidthBytes: 500n,
      computeRequests: 5n,
      storageBytes: 8_192n, // storage is a gauge: latest value wins
    });
    const snap = await getProjectUsageSnapshot(project.id, user.id);
    assert.equal(snap.bandwidthBytes, '1500');
    assert.equal(snap.computeRequests, '30');
    assert.equal(snap.storageBytes, '8192');
    assert.equal(typeof snap.estimatedCostMicroUsd, 'string');
    assert.equal(snap.creditBalanceMicroPi, '0');
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('checkProjectSpendCap emits 80% warning and 100% enforcement', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject('FREE');
  try {
    const included = 10n * 1024n * 1024n * 1024n; // FREE bandwidth default
    await updateProjectSpendCap(project.id, user.id, {
      hardCapEnabled: true,
      maxBandwidthBytes: included,
      maxComputeRequests: 100_000n,
      maxStorageBytes: 500_000_000n,
      capReachedAction: 'PAUSE',
    });

    await recordProjectUsage(project.id, {
      bandwidthBytes: (included * 80n) / 100n,
      computeRequests: 0n,
      storageBytes: 0n,
    });
    const warn = await checkProjectSpendCap(project.id);
    assert.equal(warn.warning80, true);
    assert.equal(warn.reached100, false);
    assert.equal(warn.allowed, true);

    const warnNotes = await prisma.notification.findMany({
      where: { userId: user.id, type: 'CAP_WARNING_80' },
    });
    assert.equal(warnNotes.length, 1);

    await recordProjectUsage(project.id, {
      bandwidthBytes: included - (included * 80n) / 100n,
      computeRequests: 0n,
      storageBytes: 0n,
    });
    const cap = await checkProjectSpendCap(project.id);
    assert.equal(cap.reached100, true);
    assert.equal(cap.allowed, false);
    assert.equal(cap.action, 'PAUSE');
    assert.ok(cap.capReachedAt);

    const capNotes = await prisma.notification.findMany({
      where: { userId: user.id, type: 'CAP_REACHED_100' },
    });
    assert.equal(capNotes.length, 1);

    const stored = await prisma.projectSpendCap.findUnique({ where: { projectId: project.id } });
    assert.ok(stored?.capReachedAt);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('hard cap PAUSE blocks further billable usage until credits are added', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject('FREE');
  try {
    await updateProjectSpendCap(project.id, user.id, {
      hardCapEnabled: true,
      maxBandwidthBytes: 1_000n,
      capReachedAction: 'PAUSE',
    });
    await recordProjectUsage(project.id, { bandwidthBytes: 1_000n, computeRequests: 0n, storageBytes: 0n });
    const blocked = await checkProjectSpendCap(project.id);
    assert.equal(blocked.allowed, false);

    await assert.rejects(
      () => recordProjectUsage(project.id, { bandwidthBytes: 1n, computeRequests: 0n, storageBytes: 0n }),
      /spend cap|paused|top-up/i,
    );
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('non-owner cannot update another project spend cap', { skip: !HAS_DB }, async () => {
  const owner = await seedOwnerProject();
  const stranger = await seedOwnerProject();
  try {
    await assert.rejects(
      () =>
        updateProjectSpendCap(owner.project.id, stranger.user.id, {
          hardCapEnabled: true,
          capReachedAction: 'THROTTLE',
        }),
      /not found|owner/i,
    );
  } finally {
    await cleanupOwner(owner.user.id, owner.project.id);
    await cleanupOwner(stranger.user.id, stranger.project.id);
  }
});

// ─── DB: 190 Pi top-up ───────────────────────────────────────────────────────

test('createCreditTopUpIntent uses catalog price and ignores spoofed client amounts', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject();
  try {
    await assert.rejects(
      () =>
        createCreditTopUpIntent({
          projectId: project.id,
          userId: user.id,
          packKey: 'TOPUP_190',
          clientPricePi: 1,
          clientCreditsMicroPi: 190_000_000n,
        }),
      (err: unknown) => err instanceof CreditTopUpError && /catalog|price/i.test(err.message),
    );

    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      idempotencyKey: 'idem-190',
    });
    assert.equal(intent.packKey, 'TOPUP_190');
    assert.equal(intent.priceMicroPi, '190000000');
    assert.equal(intent.creditsMicroPi, '190000000');
    assert.equal(intent.status, 'PENDING');

    const again = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      idempotencyKey: 'idem-190',
    });
    assert.equal(again.id, intent.id);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('applyVerifiedCreditTopUp credits 190 Pi once and is idempotent on txid', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject();
  try {
    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });

    const first = await applyVerifiedCreditTopUp({
      intentId: intent.id,
      userId: user.id,
      payerPiUserId: user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: `pay-${crypto.randomUUID()}`,
      txid: `tx-${crypto.randomUUID()}`,
    });
    assert.equal(first.credited, true);
    assert.equal(first.creditBalanceMicroPi, '190000000');

    const second = await applyVerifiedCreditTopUp({
      intentId: intent.id,
      userId: user.id,
      payerPiUserId: user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: first.paymentId,
      txid: first.txid,
    });
    assert.equal(second.credited, false);
    assert.equal(second.creditBalanceMicroPi, '190000000');

    const cap = await prisma.projectSpendCap.findUnique({ where: { projectId: project.id } });
    assert.equal(cap?.creditBalancePi, 190_000_000n);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('applyVerifiedCreditTopUp rejects underpayment against the catalog', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject();
  try {
    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });
    await assert.rejects(
      () =>
        applyVerifiedCreditTopUp({
          intentId: intent.id,
          userId: user.id,
          payerPiUserId: user.piUserId,
          paidMicroPi: 1_000_000n,
          paymentId: `pay-${crypto.randomUUID()}`,
          txid: `tx-${crypto.randomUUID()}`,
        }),
      /amount|catalog|price/i,
    );
    const cap = await prisma.projectSpendCap.findUnique({ where: { projectId: project.id } });
    assert.equal(cap?.creditBalancePi ?? 0n, 0n);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('successful 190 Pi top-up automatically lifts a paused spend cap', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject('FREE');
  try {
    await updateProjectSpendCap(project.id, user.id, {
      hardCapEnabled: true,
      maxBandwidthBytes: 1_000n,
      capReachedAction: 'PAUSE',
    });
    await recordProjectUsage(project.id, { bandwidthBytes: 1_000n, computeRequests: 0n, storageBytes: 0n });
    const paused = await checkProjectSpendCap(project.id);
    assert.equal(paused.allowed, false);
    assert.ok(paused.capReachedAt);

    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });
    await applyVerifiedCreditTopUp({
      intentId: intent.id,
      userId: user.id,
      payerPiUserId: user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: `pay-${crypto.randomUUID()}`,
      txid: `tx-${crypto.randomUUID()}`,
    });

    const lifted = await checkProjectSpendCap(project.id);
    assert.equal(lifted.allowed, true);
    assert.equal(lifted.capReachedAt, null);
    const stored = await prisma.projectSpendCap.findUnique({ where: { projectId: project.id } });
    assert.equal(stored?.capReachedAt, null);
    assert.equal(stored?.creditBalancePi, 190_000_000n);

    // Usage can be recorded again after the cap is lifted.
    await recordProjectUsage(project.id, { bandwidthBytes: 10n, computeRequests: 0n, storageBytes: 0n });
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

// ─── HTTP integration ────────────────────────────────────────────────────────

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function jsonFetch(
  base: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
) {
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('HTTP: usage, spend-cap, credit-packs, and top-up endpoints', { skip: !HAS_DB }, async () => {
  const priorDev = process.env.CHERRI_DEV_AUTH;
  const priorNode = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const { user, project } = await seedOwnerProject('FREE');
  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectsRouter);
  app.use('/api/billing', billingRouter);
  const { server, base } = await listen(app);
  const token = `dev:${user.piUserId}:${user.username}`;

  try {
    const packs = await jsonFetch(base, '/api/billing/credit-packs', { token });
    assert.equal(packs.status, 200);
    const packBody = packs.data as { packs: Array<{ key: string; pricePi: number }> };
    assert.ok(packBody.packs.some((p) => p.key === 'TOPUP_190' && p.pricePi === 190));

    const usage = await jsonFetch(base, `/api/projects/${project.id}/usage`, { token });
    assert.equal(usage.status, 200);
    const usageBody = usage.data as {
      usage: { bandwidthBytes: string; creditBalanceMicroPi: string; hardCap: { enabled: boolean } };
    };
    assert.equal(usageBody.usage.bandwidthBytes, '0');
    assert.equal(usageBody.usage.hardCap.enabled, true);

    const capPut = await jsonFetch(base, `/api/projects/${project.id}/spend-cap`, {
      method: 'PUT',
      token,
      body: {
        hardCapEnabled: true,
        maxBandwidthBytes: '2000',
        maxComputeRequests: '5000',
        maxStorageBytes: '9000',
        capReachedAction: 'THROTTLE',
      },
    });
    assert.equal(capPut.status, 200);

    const spoof = await jsonFetch(base, `/api/projects/${project.id}/credits/top-up`, {
      method: 'POST',
      token,
      body: { packKey: 'TOPUP_190', pricePi: 1, creditsPi: 190 },
    });
    assert.equal(spoof.status, 400);

    const topUp = await jsonFetch(base, `/api/projects/${project.id}/credits/top-up`, {
      method: 'POST',
      token,
      body: { packKey: 'TOPUP_190', idempotencyKey: `http-${crypto.randomUUID()}` },
    });
    assert.equal(topUp.status, 201);
    const intent = (topUp.data as { intent: { pricePi: number; creditsMicroPi: string } }).intent;
    assert.equal(intent.pricePi, 190);
    assert.equal(intent.creditsMicroPi, '190000000');
  } finally {
    server.close();
    await cleanupOwner(user.id, project.id);
    if (priorDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = priorDev;
    if (priorNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorNode;
  }
});

test('testnet top-up never credits production balance or lifts a pause', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject('FREE');
  try {
    await updateProjectSpendCap(project.id, user.id, {
      hardCapEnabled: true,
      maxBandwidthBytes: 1_000n,
      capReachedAction: 'PAUSE',
    });
    await recordProjectUsage(project.id, { bandwidthBytes: 1_000n, computeRequests: 0n, storageBytes: 0n });
    const paused = await checkProjectSpendCap(project.id);
    assert.equal(paused.allowed, false);

    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'testnet',
    });
    await applyVerifiedCreditTopUp({
      intentId: intent.id,
      userId: user.id,
      payerPiUserId: user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: `pay-${crypto.randomUUID()}`,
      txid: `tx-${crypto.randomUUID()}`,
    });

    const cap = await prisma.projectSpendCap.findUnique({ where: { projectId: project.id } });
    assert.equal(cap?.creditBalancePi ?? 0n, 0n);
    assert.equal(cap?.creditBalanceTestnetPi, 190_000_000n);
    const stillPaused = await checkProjectSpendCap(project.id);
    assert.equal(stillPaused.allowed, false);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('unpaid overage stays blocked when hard cap is off or only 1 microPi remains', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject('FREE');
  try {
    await updateProjectSpendCap(project.id, user.id, {
      hardCapEnabled: false,
      maxComputeRequests: 100_000n,
      capReachedAction: 'PAUSE',
    });
    await recordProjectUsage(project.id, {
      bandwidthBytes: 0n,
      computeRequests: 100_010n,
      storageBytes: 0n,
    });
    await prisma.projectSpendCap.update({
      where: { projectId: project.id },
      data: { creditBalancePi: 1n, hardCapEnabled: false },
    });
    const blocked = await checkProjectSpendCap(project.id);
    assert.equal(blocked.allowed, false);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('approved top-up still credits after intent expiry', { skip: !HAS_DB }, async () => {
  const { user, project } = await seedOwnerProject();
  try {
    const intent = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });
    await prisma.creditTopUpIntent.update({
      where: { id: intent.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await assert.rejects(
      () =>
        applyVerifiedCreditTopUp({
          intentId: intent.id,
          userId: user.id,
          payerPiUserId: user.piUserId,
          paidMicroPi: 190_000_000n,
          paymentId: `pay-${crypto.randomUUID()}`,
          txid: `tx-${crypto.randomUUID()}`,
        }),
      /expired/i,
    );
    const approved = await createCreditTopUpIntent({
      projectId: project.id,
      userId: user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });
    await prisma.creditTopUpIntent.update({
      where: { id: approved.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    const credited = await applyVerifiedCreditTopUp({
      intentId: approved.id,
      userId: user.id,
      payerPiUserId: user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: `pay-${crypto.randomUUID()}`,
      txid: `tx-${crypto.randomUUID()}`,
      ignoreExpiry: true,
    });
    assert.equal(credited.credited, true);
  } finally {
    await cleanupOwner(user.id, project.id);
  }
});

test('duplicate txid complete does not leak another user credit balance', { skip: !HAS_DB }, async () => {
  const priorDev = process.env.CHERRI_DEV_AUTH;
  const priorNode = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const owner = await seedOwnerProject();
  const stranger = await seedOwnerProject();
  const app = express();
  app.use(express.json());
  app.use('/api/billing', billingRouter);
  const { server, base } = await listen(app);
  try {
    const intent = await createCreditTopUpIntent({
      projectId: owner.project.id,
      userId: owner.user.id,
      packKey: 'TOPUP_190',
      env: 'mainnet',
    });
    const txid = `tx-${crypto.randomUUID()}`;
    await applyVerifiedCreditTopUp({
      intentId: intent.id,
      userId: owner.user.id,
      payerPiUserId: owner.user.piUserId,
      paidMicroPi: 190_000_000n,
      paymentId: `pay-${crypto.randomUUID()}`,
      txid,
    });
    const stolen = await jsonFetch(base, '/api/billing/credits/payments/complete', {
      method: 'POST',
      token: `dev:${stranger.user.piUserId}:${stranger.user.username}`,
      body: { paymentId: 'pay-stolen', txid, env: 'mainnet' },
    });
    assert.equal(stolen.status, 403);
    assert.equal(JSON.stringify(stolen.data).includes('creditBalanceMicroPi'), false);
  } finally {
    server.close();
    await cleanupOwner(owner.user.id, owner.project.id);
    await cleanupOwner(stranger.user.id, stranger.project.id);
    if (priorDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = priorDev;
    if (priorNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorNode;
  }
});

test('credit approve and complete reject env mismatch before Pi payment calls', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'billing.ts'), 'utf8');
  const approveIdx = src.indexOf("'/credits/payments/approve'");
  const completeIdx = src.indexOf("'/credits/payments/complete'");
  const approveBlock = src.slice(approveIdx, completeIdx);
  const completeBlock = src.slice(completeIdx);
  assert.match(approveBlock, /intent\.env !== env/);
  assert.match(approveBlock, /intent\.status !== 'PENDING'/);
  assert.match(approveBlock, /expiresAt/);
  assert.ok(approveBlock.indexOf('intent.env !== env') < approveBlock.indexOf('approvePayment'));
  assert.ok(approveBlock.indexOf("intent.status !== 'PENDING'") < approveBlock.indexOf('approvePayment'));
  assert.match(completeBlock, /existing\.userId !== req\.user!\.id/);
  assert.match(completeBlock, /intent\.env !== env/);
  assert.ok(completeBlock.indexOf('intent.env !== env') < completeBlock.indexOf('completePayment'));
  assert.ok(completeBlock.indexOf('intent.status') < completeBlock.indexOf('completePayment'));
});

test.after(async () => {
  await prisma.$disconnect().catch(() => undefined);
});
