/**
 * Features 6–8: analytics aggregation/empty states, RBAC, invites, backups.
 *
 * Run: `npm test` (node:test via tsx). DB-backed cases skip when DATABASE_URL
 * is absent, matching the rest of the suite.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  aggregateAnalytics,
  parseAnalyticsRange,
  percentile,
  recordTrafficEvent,
  getProjectAnalytics,
} from '../services/analyticsService';
import { resolveProjectAccess, roleAtLeast } from '../services/projectAccess';
import {
  acceptInvite,
  changeMemberRole,
  inviteMember,
  listProjectMembers,
  revokeMember,
  TeamError,
} from '../services/teamService';
import {
  createProjectBackup,
  listProjectBackups,
  readProjectBackupDownload,
  restoreProjectBackup,
} from '../services/projectBackupService';
import { prisma } from '../utils/prismaClient';
import { projectsRouter } from '../routes/projects';
import { deploymentsRouter } from '../routes/deployments';
import { analyticsRouter } from '../routes/analytics';
import { invitesRouter } from '../routes/members';

const HAS_DB = Boolean(process.env.DATABASE_URL);

test('parseAnalyticsRange accepts 24h/7d/30d and defaults empty to 24h', () => {
  assert.equal(parseAnalyticsRange('24h'), '24h');
  assert.equal(parseAnalyticsRange('7d'), '7d');
  assert.equal(parseAnalyticsRange('30d'), '30d');
  assert.equal(parseAnalyticsRange(undefined), '24h');
  assert.equal(parseAnalyticsRange('1y'), null);
});

test('percentile returns null for an empty list and p95 otherwise', () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 50);
});

test('aggregateAnalytics empty state when no events or checks exist', () => {
  const snap = aggregateAnalytics({
    range: '24h',
    events: [],
    checks: [],
    quotaBytes: 10 * 1024 * 1024 * 1024,
    now: new Date('2026-12-19T12:00:00.000Z'),
  });
  assert.equal(snap.empty, true);
  assert.equal(snap.hasTraffic, false);
  assert.equal(snap.totalRequests, 0);
  assert.equal(snap.bandwidthBytes, 0);
  assert.equal(snap.uptimePercent, null);
  assert.equal(snap.p95LatencyMs, null);
  assert.deepEqual(snap.series, []);
  assert.equal(snap.statusBreakdown['2xx'], 0);
});

test('aggregateAnalytics counts real recorded events and never invents traffic', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const snap = aggregateAnalytics({
    range: '24h',
    events: [
      {
        statusCode: 200,
        bytesTransferred: 1500,
        latencyMs: 40,
        recordedAt: new Date('2026-12-19T11:10:00.000Z'),
      },
      {
        statusCode: 404,
        bytesTransferred: 200,
        latencyMs: 80,
        recordedAt: new Date('2026-12-19T11:20:00.000Z'),
      },
      {
        statusCode: 500,
        bytesTransferred: 50,
        latencyMs: 120,
        recordedAt: new Date('2026-12-19T11:30:00.000Z'),
      },
    ],
    checks: [
      { status: 'up', responseTimeMs: 30, checkedAt: new Date('2026-12-19T11:00:00.000Z') },
      { status: 'down', responseTimeMs: 8000, checkedAt: new Date('2026-12-19T11:05:00.000Z') },
    ],
    quotaBytes: 10_000,
    now,
  });
  assert.equal(snap.empty, false);
  assert.equal(snap.hasTraffic, true);
  assert.equal(snap.totalRequests, 3);
  assert.equal(snap.bandwidthBytes, 1750);
  assert.equal(snap.statusBreakdown['2xx'], 1);
  assert.equal(snap.statusBreakdown['4xx'], 1);
  assert.equal(snap.statusBreakdown['5xx'], 1);
  assert.equal(snap.p95LatencyMs, 120);
  assert.equal(snap.uptimePercent, 50);
  assert.ok(snap.series.length > 0);
  const recorded = snap.series.reduce((acc, b) => acc + b.requests, 0);
  assert.equal(recorded, 3);
});

test('roleAtLeast enforces VIEWER < DEPLOYER < ADMIN', () => {
  assert.equal(roleAtLeast('VIEWER', 'VIEWER'), true);
  assert.equal(roleAtLeast('VIEWER', 'DEPLOYER'), false);
  assert.equal(roleAtLeast('DEPLOYER', 'VIEWER'), true);
  assert.equal(roleAtLeast('DEPLOYER', 'ADMIN'), false);
  assert.equal(roleAtLeast('ADMIN', 'DEPLOYER'), true);
});

async function makeUser(username: string) {
  return prisma.user.create({
    data: { piUserId: `test-${crypto.randomUUID()}`, username },
  });
}

async function makeProject(userId: string, name = 'feat678') {
  return prisma.project.create({
    data: { name: `${name}-${crypto.randomUUID().slice(0, 8)}`, userId },
  });
}

async function cleanupUsers(ids: string[]) {
  for (const id of ids) {
    const projects = await prisma.project.findMany({ where: { userId: id }, select: { id: true } });
    for (const p of projects) {
      await prisma.deployment.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.project.deleteMany({ where: { id: p.id } }).catch(() => {});
    }
    await prisma.projectMember.deleteMany({ where: { userId: id } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id } }).catch(() => {});
  }
}

test('DB analytics empty state when a project has zero traffic events', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('analytics-owner');
  const project = await makeProject(owner.id);
  try {
    const snap = await getProjectAnalytics(project.id, owner.id, '24h');
    assert.equal(snap.empty, true);
    assert.equal(snap.totalRequests, 0);
    assert.deepEqual(snap.series, []);
  } finally {
    await cleanupUsers([owner.id]);
  }
});

test('DB analytics aggregates recorded TrafficEvent rows', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('analytics-owner-2');
  const project = await makeProject(owner.id);
  try {
    await recordTrafficEvent({
      projectId: project.id,
      statusCode: 200,
      bytesTransferred: 2048,
      latencyMs: 55,
      path: '/',
    });
    const snap = await getProjectAnalytics(project.id, owner.id, '24h');
    assert.equal(snap.empty, false);
    assert.equal(snap.totalRequests, 1);
    assert.equal(snap.bandwidthBytes, 2048);
    assert.equal(snap.statusBreakdown['2xx'], 1);
  } finally {
    await cleanupUsers([owner.id]);
  }
});

test('invite, accept, role change, and revoke flow', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('owner-pi');
  const collab = await makeUser('collab-pi');
  const project = await makeProject(owner.id);
  try {
    const invited = await inviteMember({
      projectId: project.id,
      invitedByUserId: owner.id,
      piUsername: 'collab-pi',
      role: 'VIEWER',
    });
    assert.equal(invited.member.status, 'PENDING');
    assert.equal(await resolveProjectAccess(project.id, collab.id), null);

    const accepted = await acceptInvite({
      token: invited.invite.token,
      userId: collab.id,
      username: 'collab-pi',
    });
    assert.equal(accepted.member.status, 'ACTIVE');
    const access = await resolveProjectAccess(project.id, collab.id);
    assert.equal(access?.role, 'VIEWER');

    await changeMemberRole({ projectId: project.id, memberId: accepted.member.id, role: 'DEPLOYER' });
    const after = await resolveProjectAccess(project.id, collab.id);
    assert.equal(after?.role, 'DEPLOYER');

    await revokeMember({ projectId: project.id, memberId: accepted.member.id });
    assert.equal(await resolveProjectAccess(project.id, collab.id), null);

    const listed = await listProjectMembers(project.id);
    assert.equal(listed.owner.isOwner, true);
  } finally {
    await cleanupUsers([owner.id, collab.id]);
  }
});

test('acceptInvite rejects a different Pi username', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('owner-pi-2');
  const other = await makeUser('other-pi');
  const project = await makeProject(owner.id);
  try {
    const invited = await inviteMember({
      projectId: project.id,
      invitedByUserId: owner.id,
      piUsername: 'invited-pi',
      role: 'VIEWER',
    });
    await assert.rejects(
      () => acceptInvite({ token: invited.invite.token, userId: other.id, username: 'other-pi' }),
      (err: unknown) => err instanceof TeamError && err.status === 403,
    );
  } finally {
    await cleanupUsers([owner.id, other.id]);
  }
});

test('backup create, download checksum, and restore', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('backup-owner');
  const project = await makeProject(owner.id, 'backup');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-bak-'));
  const prior = process.env.PROJECT_BACKUP_DIR;
  process.env.PROJECT_BACKUP_DIR = tmp;
  try {
    await prisma.deployment.create({
      data: {
        projectId: project.id,
        cid: 'bafytestcid',
        gateway: 'https://example.test/ipfs/bafytestcid',
        size: 12n,
        status: 'ACTIVE',
        entryPath: 'index.html',
      },
    });
    await prisma.project.update({
      where: { id: project.id },
      data: { description: 'original desc', customDomain: 'demo.pi' },
    });

    const created = await createProjectBackup(project.id, 'MANUAL', 'Before edit');
    assert.equal(created.status, 'STORED');
    assert.ok(created.checksum);

    const listed = await listProjectBackups(project.id);
    assert.equal(listed.length, 1);

    const file = await readProjectBackupDownload(project.id, created.id);
    const parsed = JSON.parse(file.buffer.toString('utf8')) as { project: { description: string } };
    assert.equal(parsed.project.description, 'original desc');

    await prisma.project.update({
      where: { id: project.id },
      data: { description: 'changed', customDomain: null },
    });

    const restored = await restoreProjectBackup({
      projectId: project.id,
      backupId: created.id,
      restoredBy: owner.id,
    });
    assert.equal(restored.project.description, 'original desc');
    const fresh = await prisma.project.findUnique({ where: { id: project.id } });
    assert.equal(fresh?.description, 'original desc');
    assert.equal(fresh?.customDomain, 'demo.pi');
    const audits = await prisma.projectBackupRestore.findMany({ where: { backupId: created.id } });
    assert.equal(audits.length, 1);
  } finally {
    if (prior === undefined) delete process.env.PROJECT_BACKUP_DIR;
    else process.env.PROJECT_BACKUP_DIR = prior;
    fs.rmSync(tmp, { recursive: true, force: true });
    await cleanupUsers([owner.id]);
  }
});

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function api(
  base: string,
  method: string,
  pathName: string,
  token: string,
  body?: unknown,
) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

test('HTTP RBAC: viewer denied deploy/settings, deployer denied members, admin allowed', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const owner = await makeUser('rbac-owner');
  const viewer = await makeUser('rbac-viewer');
  const deployer = await makeUser('rbac-deployer');
  const admin = await makeUser('rbac-admin');
  const project = await makeProject(owner.id, 'rbac');

  await prisma.projectMember.create({
    data: {
      projectId: project.id,
      userId: viewer.id,
      piUsername: viewer.username,
      role: 'VIEWER',
      status: 'ACTIVE',
      invitedBy: owner.id,
    },
  });
  await prisma.projectMember.create({
    data: {
      projectId: project.id,
      userId: deployer.id,
      piUsername: deployer.username,
      role: 'DEPLOYER',
      status: 'ACTIVE',
      invitedBy: owner.id,
    },
  });
  await prisma.projectMember.create({
    data: {
      projectId: project.id,
      userId: admin.id,
      piUsername: admin.username,
      role: 'ADMIN',
      status: 'ACTIVE',
      invitedBy: owner.id,
    },
  });

  const app = express();
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  app.use(express.json());
  app.use('/api/projects', projectsRouter);
  app.use('/api/deployments', deploymentsRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/invites', invitesRouter);
  const { server, url } = await listen(app);

  const ownerTok = `dev:${owner.piUserId}:${owner.username}`;
  const viewerTok = `dev:${viewer.piUserId}:${viewer.username}`;
  const deployerTok = `dev:${deployer.piUserId}:${deployer.username}`;
  const adminTok = `dev:${admin.piUserId}:${admin.username}`;

  try {
    const viewerGet = await api(url, 'GET', `/api/projects/${project.id}`, viewerTok);
    assert.equal(viewerGet.status, 200);

    const viewerAnalytics = await api(url, 'GET', `/api/projects/${project.id}/analytics?range=24h`, viewerTok);
    assert.equal(viewerAnalytics.status, 200);
    const analyticsBody = viewerAnalytics.json as { analytics: { empty: boolean } };
    assert.equal(analyticsBody.analytics.empty, true);

    const viewerPatch = await api(url, 'PATCH', `/api/projects/${project.id}`, viewerTok, { name: 'Nope' });
    assert.equal(viewerPatch.status, 403);

    const viewerDeploy = await api(url, 'POST', '/api/deployments/stage', viewerTok, { projectId: project.id });
    assert.equal(viewerDeploy.status, 403);

    const viewerInvite = await api(url, 'POST', `/api/projects/${project.id}/members/invite`, viewerTok, {
      piUsername: 'someone',
      role: 'VIEWER',
    });
    assert.equal(viewerInvite.status, 403);

    const deployerGet = await api(url, 'GET', `/api/projects/${project.id}`, deployerTok);
    assert.equal(deployerGet.status, 200);

    const deployerPatch = await api(url, 'PATCH', `/api/projects/${project.id}`, deployerTok, { name: 'Nope' });
    assert.equal(deployerPatch.status, 403);

    const deployerInvite = await api(url, 'POST', `/api/projects/${project.id}/members/invite`, deployerTok, {
      piUsername: 'someone',
      role: 'VIEWER',
    });
    assert.equal(deployerInvite.status, 403);

    const deployerBackupList = await api(url, 'GET', `/api/projects/${project.id}/backups`, deployerTok);
    assert.equal(deployerBackupList.status, 200);

    const viewerUsage = await api(url, 'GET', `/api/projects/${project.id}/usage`, viewerTok);
    assert.equal(viewerUsage.status, 200);

    const viewerCap = await api(url, 'PUT', `/api/projects/${project.id}/spend-cap`, viewerTok, {
      hardCapEnabled: true,
      capReachedAction: 'THROTTLE',
    });
    assert.equal(viewerCap.status, 403);

    const deployerCap = await api(url, 'PUT', `/api/projects/${project.id}/spend-cap`, deployerTok, {
      hardCapEnabled: true,
      capReachedAction: 'PAUSE',
    });
    assert.equal(deployerCap.status, 403);

    const adminPatch = await api(url, 'PATCH', `/api/projects/${project.id}`, adminTok, { name: 'Renamed by admin' });
    assert.equal(adminPatch.status, 200);

    const adminCap = await api(url, 'PUT', `/api/projects/${project.id}/spend-cap`, adminTok, {
      hardCapEnabled: true,
      capReachedAction: 'THROTTLE',
    });
    assert.equal(adminCap.status, 200);

    const adminInvite = await api(url, 'POST', `/api/projects/${project.id}/members/invite`, adminTok, {
      piUsername: 'fresh-collab',
      role: 'VIEWER',
    });
    assert.equal(adminInvite.status, 201);

    const ownerOverview = await api(url, 'GET', '/api/analytics/overview?range=7d', ownerTok);
    assert.equal(ownerOverview.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id, viewer.id, deployer.id, admin.id]);
  }
});

test('HTTP invite accept and backup download/restore', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-bak-http-'));
  const prior = process.env.PROJECT_BACKUP_DIR;
  process.env.PROJECT_BACKUP_DIR = tmp;

  const owner = await makeUser('http-owner');
  const collab = await makeUser('http-collab');
  const project = await makeProject(owner.id, 'httpbak');
  await prisma.deployment.create({
    data: {
      projectId: project.id,
      cid: 'bafyhttp',
      gateway: 'https://example.test/ipfs/bafyhttp',
      size: 8n,
      status: 'ACTIVE',
    },
  });

  const app = express();
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  app.use(express.json());
  app.use('/api/projects', projectsRouter);
  app.use('/api/invites', invitesRouter);
  const { server, url } = await listen(app);
  const ownerTok = `dev:${owner.piUserId}:${owner.username}`;
  const collabTok = `dev:${collab.piUserId}:${collab.username}`;

  try {
    const invited = await api(url, 'POST', `/api/projects/${project.id}/members/invite`, ownerTok, {
      piUsername: collab.username,
      role: 'DEPLOYER',
    });
    assert.equal(invited.status, 201);
    const token = (invited.json as { invite: { token: string } }).invite.token;

    const pendingGet = await api(url, 'GET', `/api/projects/${project.id}`, collabTok);
    assert.equal(pendingGet.status, 404);

    const accepted = await api(url, 'POST', `/api/invites/${token}/accept`, collabTok);
    assert.equal(accepted.status, 200);

    const after = await api(url, 'GET', `/api/projects/${project.id}`, collabTok);
    assert.equal(after.status, 200);

    const created = await api(url, 'POST', `/api/projects/${project.id}/backups`, collabTok, {});
    assert.equal(created.status, 201);
    const backupId = (created.json as { backup: { id: string } }).backup.id;

    const download = await fetch(`${url}/api/projects/${project.id}/backups/${backupId}/download`, {
      headers: { Authorization: `Bearer ${collabTok}` },
    });
    assert.equal(download.status, 200);
    const body = await download.text();
    assert.match(body, /bafyhttp/);

    const restored = await api(url, 'POST', `/api/projects/${project.id}/backups/${backupId}/restore`, collabTok);
    assert.equal(restored.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prior === undefined) delete process.env.PROJECT_BACKUP_DIR;
    else process.env.PROJECT_BACKUP_DIR = prior;
    fs.rmSync(tmp, { recursive: true, force: true });
    await cleanupUsers([owner.id, collab.id]);
  }
});
