/**
 * Features #2 & #3 — live deployment logs, version history, and rollback.
 *
 * Covers log persistence/filtering/download, version ordering, rollback
 * authorization, state transition + audit trail, and invalid targets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';

import { prisma } from '../utils/prismaClient';
import {
  initDeploymentTimeline,
  appendLog,
  startStep,
  completeStep,
  failDeploymentTimeline,
  markDeploymentLive,
  getDeploymentLogs,
  formatDeploymentLogFile,
  DeploymentLogError,
} from '../services/deploymentLogService';
import {
  createVersionedDeployment,
  promoteDeploymentToActive,
  listDeploymentHistory,
  rollbackDeployment,
  DeploymentVersionError,
} from '../services/deploymentVersionService';
import { deploymentsRouter } from '../routes/deployments';
import { projectsRouter } from '../routes/projects';

const HAS_DB = Boolean(process.env.DATABASE_URL);

async function makeOwner(name = 'logs'): Promise<{
  userId: string;
  piUserId: string;
  projectId: string;
}> {
  const piUserId = `logs-${crypto.randomUUID()}`;
  const user = await prisma.user.create({
    data: { piUserId, username: name },
  });
  const project = await prisma.project.create({
    data: { name: `${name}-${crypto.randomUUID().slice(0, 8)}`, userId: user.id },
  });
  return { userId: user.id, piUserId, projectId: project.id };
}

async function cleanup(userId: string, projectId: string): Promise<void> {
  await prisma.project.updateMany({
    where: { id: projectId },
    data: { activeDeploymentId: null },
  }).catch(() => {});
  await prisma.deployment.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.project.deleteMany({ where: { id: projectId } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
}

async function publishVersion(
  projectId: string,
  cid: string,
): Promise<{ id: string; version: number }> {
  const created = await createVersionedDeployment({
    projectId,
    size: 12n,
    sourceNote: `Publish ${cid.slice(0, 8)}`,
  });
  await initDeploymentTimeline(created.id, { skipBuilding: true });
  await prisma.deployment.update({
    where: { id: created.id },
    data: {
      cid,
      gateway: `https://gw/ipfs/${cid}`,
      status: 'ACTIVE',
    },
  });
  await promoteDeploymentToActive(projectId, created.id);
  await markDeploymentLive(created.id, 'Site published.');
  return created;
}

test('initDeploymentTimeline persists queued step and first log line', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('timeline');
  try {
    const deployment = await createVersionedDeployment({ projectId, size: 4n });
    await initDeploymentTimeline(deployment.id, { skipBuilding: true });
    const logs = await getDeploymentLogs(deployment.id, userId);
    assert.equal(logs.timeline.find((s) => s.step === 'queued')?.status, 'running');
    assert.equal(logs.timeline.find((s) => s.step === 'building')?.status, 'skipped');
    assert.ok(logs.lines.length >= 1);
    assert.equal(logs.lines[0].message, 'Deployment queued.');
    assert.equal(logs.version, 1);
  } finally {
    await cleanup(userId, projectId);
  }
});

test('log query filters by level and keyword and honors cursor', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('filter');
  try {
    const deployment = await createVersionedDeployment({ projectId, size: 4n });
    await initDeploymentTimeline(deployment.id, { skipBuilding: true });
    await appendLog(deployment.id, { level: 'warn', message: 'Cache miss on asset', step: 'uploading' });
    await appendLog(deployment.id, { level: 'error', message: 'Pin rejected by gateway', step: 'publishing' });
    await appendLog(deployment.id, { level: 'info', message: 'Retrying pin', step: 'publishing' });

    const errors = await getDeploymentLogs(deployment.id, userId, { level: 'error' });
    assert.ok(errors.lines.every((l) => l.level === 'error'));
    assert.ok(errors.lines.some((l) => l.message.includes('Pin rejected')));

    const search = await getDeploymentLogs(deployment.id, userId, { q: 'cache miss' });
    assert.equal(search.lines.length, 1);
    assert.equal(search.lines[0].level, 'warn');

    const firstPage = await getDeploymentLogs(deployment.id, userId, { limit: 2 });
    assert.equal(firstPage.lines.length, 2);
    const secondPage = await getDeploymentLogs(deployment.id, userId, {
      cursor: firstPage.nextCursor,
      limit: 20,
    });
    assert.ok(secondPage.lines.every((l) => l.seq > (firstPage.nextCursor ?? 0)));
  } finally {
    await cleanup(userId, projectId);
  }
});

test('plain-text log download includes timeline and messages', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('download');
  try {
    const deployment = await createVersionedDeployment({ projectId, size: 4n });
    await initDeploymentTimeline(deployment.id, { skipBuilding: true });
    await startStep(deployment.id, 'validating', 'Checking files');
    await completeStep(deployment.id, 'validating', 'Files look good');
    const file = await formatDeploymentLogFile(deployment.id, userId);
    assert.match(file.filename, /\.log$/);
    assert.match(file.body, /Cherri Hosting deployment log/);
    assert.match(file.body, /queued/);
    assert.match(file.body, /Deployment queued/);
    assert.match(file.body, /Checking files/);
  } finally {
    await cleanup(userId, projectId);
  }
});

test('failed timeline records the failed step and error line', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('fail');
  try {
    const deployment = await createVersionedDeployment({ projectId, size: 4n });
    await initDeploymentTimeline(deployment.id, { skipBuilding: true });
    await startStep(deployment.id, 'publishing', 'Publishing');
    await failDeploymentTimeline(deployment.id, 'publishing', 'Pinata rejected the upload.');
    const logs = await getDeploymentLogs(deployment.id, userId);
    assert.equal(logs.timeline.find((s) => s.step === 'failed')?.status, 'failed');
    assert.ok(logs.lines.some((l) => l.level === 'error' && l.message.includes('Pinata rejected')));
  } finally {
    await cleanup(userId, projectId);
  }
});

test('non-owner cannot read another user deployment logs', { skip: !HAS_DB }, async () => {
  const owner = await makeOwner('owner-logs');
  const stranger = await makeOwner('stranger-logs');
  try {
    const deployment = await createVersionedDeployment({ projectId: owner.projectId, size: 4n });
    await initDeploymentTimeline(deployment.id, { skipBuilding: true });
    await assert.rejects(
      () => getDeploymentLogs(deployment.id, stranger.userId),
      (err: unknown) => err instanceof DeploymentLogError && err.status === 404,
    );
  } finally {
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});

test('deployment versions increment and history is newest-first with one live badge', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('versions');
  try {
    const v1 = await publishVersion(projectId, 'bafyv1cidvalue000000000000000000000000000001');
    const v2 = await publishVersion(projectId, 'bafyv2cidvalue000000000000000000000000000002');
    assert.equal(v1.version, 1);
    assert.equal(v2.version, 2);

    const history = await listDeploymentHistory(projectId, userId);
    assert.equal(history.deployments[0].version, 2);
    assert.equal(history.deployments[1].version, 1);
    assert.equal(history.activeDeploymentId, v2.id);
    assert.equal(history.deployments.filter((d) => d.isActive).length, 1);
    assert.equal(history.deployments[0].isActive, true);
    assert.equal(history.deployments[1].isActive, false);
    assert.equal(history.deployments[0].hostingTarget, 'CLOUDFLARE');
  } finally {
    await cleanup(userId, projectId);
  }
});

test('rollback restores a prior published version and writes audit metadata', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('rollback');
  try {
    const v1 = await publishVersion(projectId, 'bafyv1rollback00000000000000000000000000001');
    const v2 = await publishVersion(projectId, 'bafyv2rollback00000000000000000000000000002');

    const result = await rollbackDeployment({
      projectId,
      deploymentId: v1.id,
      userId,
    });
    assert.equal(result.activeDeployment.id, v1.id);
    assert.equal(result.rolledBackFromId, v2.id);

    const restored = await prisma.deployment.findUnique({ where: { id: v1.id } });
    const previous = await prisma.deployment.findUnique({ where: { id: v2.id } });
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    assert.equal(restored?.status, 'ACTIVE');
    assert.equal(previous?.isCurrent, false);
    assert.equal(restored?.isCurrent, true);
    assert.equal(project?.activeDeploymentId, v1.id);
    assert.equal(restored?.rolledBackFromId, v2.id);
    assert.equal(restored?.rolledBackBy, userId);
    assert.ok(restored?.rolledBackAt);

    const history = await listDeploymentHistory(projectId, userId);
    assert.equal(history.activeDeploymentId, v1.id);
    assert.equal(history.deployments.find((d) => d.id === v1.id)?.isActive, true);
  } finally {
    await cleanup(userId, projectId);
  }
});

test('rollback rejects a non-owner', { skip: !HAS_DB }, async () => {
  const owner = await makeOwner('rb-owner');
  const stranger = await makeOwner('rb-stranger');
  try {
    const v1 = await publishVersion(owner.projectId, 'bafyownerrollback0000000000000000000000001');
    await publishVersion(owner.projectId, 'bafyownerrollback0000000000000000000000002');
    await assert.rejects(
      () =>
        rollbackDeployment({
          projectId: owner.projectId,
          deploymentId: v1.id,
          userId: stranger.userId,
        }),
      (err: unknown) => err instanceof DeploymentVersionError && err.status === 404,
    );
    const still = await prisma.project.findUnique({ where: { id: owner.projectId } });
    assert.notEqual(still?.activeDeploymentId, v1.id);
  } finally {
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});

test('rollback rejects the current live version and unpublished targets', { skip: !HAS_DB }, async () => {
  const { userId, projectId } = await makeOwner('rb-invalid');
  try {
    const v1 = await publishVersion(projectId, 'bafyinvalidrollback00000000000000000000001');
    await assert.rejects(
      () => rollbackDeployment({ projectId, deploymentId: v1.id, userId }),
      (err: unknown) => err instanceof DeploymentVersionError && err.status === 409,
    );

    const failed = await createVersionedDeployment({ projectId, size: 3n });
    await prisma.deployment.update({
      where: { id: failed.id },
      data: { status: 'FAILED', failureReason: 'nope' },
    });
    await assert.rejects(
      () => rollbackDeployment({ projectId, deploymentId: failed.id, userId }),
      (err: unknown) => err instanceof DeploymentVersionError && err.status === 409,
    );

    await assert.rejects(
      () => rollbackDeployment({ projectId, deploymentId: crypto.randomUUID(), userId }),
      (err: unknown) => err instanceof DeploymentVersionError && err.status === 404,
    );
  } finally {
    await cleanup(userId, projectId);
  }
});

async function withHttpServer(
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  app.use(express.json());
  app.use('/api/deployments', deploymentsRouter);
  app.use('/api/projects', projectsRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

test('HTTP log + history + rollback routes enforce Pi auth and ownership', { skip: !HAS_DB }, async () => {
  const prevDev = process.env.CHERRI_DEV_AUTH;
  const prevEnv = process.env.NODE_ENV;
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const owner = await makeOwner('http-owner');
  const stranger = await makeOwner('http-stranger');
  try {
    const v1 = await publishVersion(owner.projectId, 'bafyhttpv1cid00000000000000000000000000001');
    const v2 = await publishVersion(owner.projectId, 'bafyhttpv2cid00000000000000000000000000002');

    await withHttpServer(async (base) => {
      const unauth = await fetch(`${base}/api/deployments/${v2.id}/logs`);
      assert.equal(unauth.status, 401);

      const ownerHeaders = {
        Authorization: `Bearer dev:${owner.piUserId}:http-owner`,
      };
      const strangerHeaders = {
        Authorization: `Bearer dev:${stranger.piUserId}:http-stranger`,
      };

      const logs = await fetch(`${base}/api/deployments/${v2.id}/logs?level=info`, {
        headers: ownerHeaders,
      });
      assert.equal(logs.status, 200);
      const logsJson = (await logs.json()) as { timeline: unknown[]; lines: unknown[] };
      assert.ok(Array.isArray(logsJson.timeline));
      assert.ok(Array.isArray(logsJson.lines));

      const download = await fetch(`${base}/api/deployments/${v2.id}/logs/download`, {
        headers: ownerHeaders,
      });
      assert.equal(download.status, 200);
      assert.match(download.headers.get('content-type') ?? '', /text\/plain/);
      const text = await download.text();
      assert.match(text, /Cherri Hosting deployment log/);

      const stolen = await fetch(`${base}/api/deployments/${v2.id}/logs`, {
        headers: strangerHeaders,
      });
      assert.equal(stolen.status, 404);

      const history = await fetch(
        `${base}/api/projects/${owner.projectId}/deployments/history`,
        { headers: ownerHeaders },
      );
      assert.equal(history.status, 200);
      const historyJson = (await history.json()) as {
        deployments: Array<{ version: number; isActive: boolean }>;
      };
      assert.equal(historyJson.deployments[0].version, 2);

      const forbidden = await fetch(
        `${base}/api/projects/${owner.projectId}/deployments/${v1.id}/rollback`,
        { method: 'POST', headers: strangerHeaders },
      );
      assert.equal(forbidden.status, 404);

      const rolled = await fetch(
        `${base}/api/projects/${owner.projectId}/deployments/${v1.id}/rollback`,
        { method: 'POST', headers: ownerHeaders },
      );
      assert.equal(rolled.status, 200);
      const rolledJson = (await rolled.json()) as { activeDeployment: { id: string } };
      assert.equal(rolledJson.activeDeployment.id, v1.id);
    });
  } finally {
    if (prevDev === undefined) delete process.env.CHERRI_DEV_AUTH;
    else process.env.CHERRI_DEV_AUTH = prevDev;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    await cleanup(owner.userId, owner.projectId);
    await cleanup(stranger.userId, stranger.projectId);
  }
});
