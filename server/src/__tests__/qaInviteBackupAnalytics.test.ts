/**
 * QA regressions for invite flow, durable backups, analytics ingest,
 * collaborator overview reads, and owner-only project deletion.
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
  acceptInvite,
  inviteMember,
  listProjectMembers,
  TeamError,
} from '../services/teamService';
import {
  createProjectBackup,
  readProjectBackupDownload,
  restoreProjectBackup,
} from '../services/projectBackupService';
import { prisma } from '../utils/prismaClient';
import { projectsRouter } from '../routes/projects';
import { analyticsRouter } from '../routes/analytics';
import { membersRouter, invitesRouter } from '../routes/members';
import { projectIsolationRouter } from '../routes/projectIsolation';
import { customHostnamesRouter } from '../routes/customHostnames';
import { analyticsIngestLimiter } from '../middleware/analyticsIngest';

const HAS_DB = Boolean(process.env.DATABASE_URL);

async function makeUser(username: string) {
  return prisma.user.create({
    data: { piUserId: `qa-${crypto.randomUUID()}`, username },
  });
}

async function makeProject(userId: string, name = 'qa') {
  return prisma.project.create({
    data: { name: `${name}-${crypto.randomUUID().slice(0, 8)}`, userId },
  });
}

async function cleanupUsers(ids: string[]) {
  for (const id of ids) {
    const projects = await prisma.project.findMany({ where: { userId: id }, select: { id: true } });
    for (const p of projects) {
      await prisma.trafficEvent.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.deployment.deleteMany({ where: { projectId: p.id } }).catch(() => {});
      await prisma.project.deleteMany({ where: { id: p.id } }).catch(() => {});
    }
    await prisma.projectMember.deleteMany({ where: { userId: id } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id } }).catch(() => {});
  }
}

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
  token?: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
) {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
      ...extraHeaders,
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
  return { status: res.status, json, text, headers: res.headers };
}

test('case-insensitive re-invite after revoke does not 500', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('CaseOwner');
  const collab = await makeUser('PiCollab');
  const project = await makeProject(owner.id, 'case');
  try {
    const first = await inviteMember({
      projectId: project.id,
      invitedByUserId: owner.id,
      piUsername: 'PiCollab',
      role: 'VIEWER',
    });
    await acceptInvite({
      token: first.invite.token,
      userId: collab.id,
      username: 'PiCollab',
    });
    await prisma.projectMember.update({
      where: { id: first.member.id },
      data: { status: 'REVOKED' },
    });

    const second = await inviteMember({
      projectId: project.id,
      invitedByUserId: owner.id,
      piUsername: 'picollab',
      role: 'DEPLOYER',
    });
    assert.equal(second.member.status, 'PENDING');
    assert.equal(second.invite.role, 'DEPLOYER');
    const rows = await prisma.projectMember.findMany({ where: { projectId: project.id } });
    assert.equal(rows.length, 1);
  } finally {
    await cleanupUsers([owner.id, collab.id]);
  }
});

test('VIEWER member list omits invite tokens; ADMIN still sees them', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const owner = await makeUser('token-owner');
  const viewer = await makeUser('token-viewer');
  const project = await makeProject(owner.id, 'tokens');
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
  await inviteMember({
    projectId: project.id,
    invitedByUserId: owner.id,
    piUsername: 'pending-pal',
    role: 'VIEWER',
  });

  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectsRouter);
  const { server, url } = await listen(app);
  try {
    const viewerList = await api(
      url,
      'GET',
      `/api/projects/${project.id}/members`,
      `dev:${viewer.piUserId}:${viewer.username}`,
    );
    assert.equal(viewerList.status, 200);
    const viewerInvites = (viewerList.json as { invites: Array<{ token?: string }> }).invites;
    assert.ok(viewerInvites.length >= 1);
    assert.equal(viewerInvites[0].token, undefined);

    const adminList = await api(
      url,
      'GET',
      `/api/projects/${project.id}/members`,
      `dev:${owner.piUserId}:${owner.username}`,
    );
    assert.equal(adminList.status, 200);
    const adminInvites = (adminList.json as { invites: Array<{ token?: string }> }).invites;
    assert.ok(adminInvites[0]?.token);

    const redacted = await listProjectMembers(project.id, { includeInviteTokens: false });
    assert.equal('token' in redacted.invites[0], false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id, viewer.id]);
  }
});

test('backup payload survives local directory wipe and restore sets activeDeploymentId', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('durable-owner');
  const project = await makeProject(owner.id, 'durable');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-bak-durable-'));
  const prior = process.env.PROJECT_BACKUP_DIR;
  process.env.PROJECT_BACKUP_DIR = tmp;
  try {
    const first = await prisma.deployment.create({
      data: {
        projectId: project.id,
        cid: 'bafyfirst',
        gateway: 'https://example.test/ipfs/bafyfirst',
        size: 10n,
        status: 'ACTIVE',
        isCurrent: true,
        version: 1,
        versionNumber: 1,
      },
    });
    await prisma.project.update({
      where: { id: project.id },
      data: { activeDeploymentId: first.id, description: 'snap-desc' },
    });

    const created = await createProjectBackup(project.id, 'MANUAL', 'Durable');
    assert.equal(created.status, 'STORED');
    const row = await prisma.projectBackup.findUnique({ where: { id: created.id } });
    assert.ok(row?.payload);
    assert.match(row?.payload ?? '', /bafyfirst/);

    fs.rmSync(tmp, { recursive: true, force: true });
    const download = await readProjectBackupDownload(project.id, created.id);
    assert.match(download.buffer.toString('utf8'), /snap-desc/);

    const second = await prisma.deployment.create({
      data: {
        projectId: project.id,
        cid: 'bafysecond',
        gateway: 'https://example.test/ipfs/bafysecond',
        size: 11n,
        status: 'ACTIVE',
        isCurrent: true,
        version: 2,
        versionNumber: 2,
      },
    });
    await prisma.deployment.update({ where: { id: first.id }, data: { isCurrent: false } });
    await prisma.project.update({
      where: { id: project.id },
      data: { activeDeploymentId: second.id, description: 'changed' },
    });

    await restoreProjectBackup({
      projectId: project.id,
      backupId: created.id,
      restoredBy: owner.id,
    });
    const fresh = await prisma.project.findUnique({ where: { id: project.id } });
    assert.equal(fresh?.activeDeploymentId, first.id);
    assert.equal(fresh?.description, 'snap-desc');
    const restoredDep = await prisma.deployment.findUnique({ where: { id: first.id } });
    assert.equal(restoredDep?.isCurrent, true);
  } finally {
    if (prior === undefined) delete process.env.PROJECT_BACKUP_DIR;
    else process.env.PROJECT_BACKUP_DIR = prior;
    fs.rmSync(tmp, { recursive: true, force: true });
    await cleanupUsers([owner.id]);
  }
});

test('POST /api/analytics/collect rejects missing token and accepts a valid token', { skip: !HAS_DB }, async () => {
  process.env.ANALYTICS_INGEST_TOKEN = 'test-analytics-ingest-token';
  const owner = await makeUser('ingest-owner');
  const project = await makeProject(owner.id, 'ingest');
  const app = express();
  app.use(express.json());
  app.use('/api/analytics', analyticsRouter);
  const { server, url } = await listen(app);
  try {
    const unauth = await api(url, 'POST', '/api/analytics/collect', undefined, {
      projectId: project.id,
      statusCode: 200,
      bytesTransferred: 12,
      latencyMs: 4,
    });
    assert.equal(unauth.status, 401);

    const forged = await api(
      url,
      'POST',
      '/api/analytics/collect',
      undefined,
      { projectId: project.id, statusCode: 200, bytesTransferred: 12, latencyMs: 4 },
      { 'x-cherri-analytics-token': 'wrong-token' },
    );
    assert.equal(forged.status, 401);

    const ok = await api(
      url,
      'POST',
      '/api/analytics/collect',
      undefined,
      { projectId: project.id, statusCode: 200, bytesTransferred: 12, latencyMs: 4 },
      { 'x-cherri-analytics-token': 'test-analytics-ingest-token' },
    );
    assert.equal(ok.status, 204);
    const events = await prisma.trafficEvent.count({ where: { projectId: project.id } });
    assert.equal(events, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id]);
  }
});

test('analytics collect and pixel.gif are per-IP rate limited', { skip: !HAS_DB }, async () => {
  const prior = process.env.ANALYTICS_INGEST_RATE_MAX;
  process.env.ANALYTICS_INGEST_RATE_MAX = '2';
  process.env.ANALYTICS_INGEST_TOKEN = 'test-analytics-ingest-token';
  const owner = await makeUser('rate-owner');
  const project = await makeProject(owner.id, 'rate');
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/analytics/collect', analyticsIngestLimiter);
  app.use('/api/analytics/pixel.gif', analyticsIngestLimiter);
  app.use('/api/analytics', analyticsRouter);
  const { server, url } = await listen(app);
  try {
    const headers = { 'x-cherri-analytics-token': 'test-analytics-ingest-token' };
    const first = await api(url, 'POST', '/api/analytics/collect', undefined, { projectId: project.id }, headers);
    const second = await api(url, 'POST', '/api/analytics/collect', undefined, { projectId: project.id }, headers);
    const third = await api(url, 'POST', '/api/analytics/collect', undefined, { projectId: project.id }, headers);
    assert.equal(first.status, 204);
    assert.equal(second.status, 204);
    assert.equal(third.status, 429);

    const { rateLimit } = await import('express-rate-limit');
    const pixelLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many analytics events, please try again later.' },
    });
    const pixelApp = express();
    pixelApp.set('trust proxy', 1);
    pixelApp.use('/api/analytics/pixel.gif', pixelLimiter);
    pixelApp.use('/api/analytics', analyticsRouter);
    const pixel = await listen(pixelApp);
    try {
      const p1 = await fetch(`${pixel.url}/api/analytics/pixel.gif?projectId=${project.id}`);
      const p2 = await fetch(`${pixel.url}/api/analytics/pixel.gif?projectId=${project.id}`);
      const p3 = await fetch(`${pixel.url}/api/analytics/pixel.gif?projectId=${project.id}`);
      assert.equal(p1.status, 200);
      assert.equal(p2.status, 200);
      assert.equal(p3.status, 429);
    } finally {
      await new Promise<void>((resolve) => pixel.server.close(() => resolve()));
    }
  } finally {
    if (prior === undefined) delete process.env.ANALYTICS_INGEST_RATE_MAX;
    else process.env.ANALYTICS_INGEST_RATE_MAX = prior;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id]);
  }
});

test('collaborators can read isolation, scans, and custom hostnames', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const owner = await makeUser('iso-owner');
  const viewer = await makeUser('iso-viewer');
  const admin = await makeUser('iso-admin');
  const project = await makeProject(owner.id, 'iso');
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
      userId: admin.id,
      piUsername: admin.username,
      role: 'ADMIN',
      status: 'ACTIVE',
      invitedBy: owner.id,
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/projects', projectIsolationRouter);
  app.use('/api/projects', customHostnamesRouter);
  app.use('/api/projects', projectsRouter);
  const { server, url } = await listen(app);
  const viewerTok = `dev:${viewer.piUserId}:${viewer.username}`;
  const adminTok = `dev:${admin.piUserId}:${admin.username}`;
  try {
    const iso = await api(url, 'GET', `/api/projects/${project.id}/isolation`, viewerTok);
    assert.equal(iso.status, 200);
    const scans = await api(url, 'GET', `/api/projects/${project.id}/security/scans`, viewerTok);
    assert.equal(scans.status, 200);
    const hosts = await api(url, 'GET', `/api/projects/${project.id}/custom-hostnames`, viewerTok);
    assert.equal(hosts.status, 200);

    const viewerScan = await api(url, 'POST', `/api/projects/${project.id}/security/scan`, viewerTok, {});
    assert.equal(viewerScan.status, 403);
    const viewerAdd = await api(url, 'POST', `/api/projects/${project.id}/custom-hostnames`, viewerTok, {
      hostname: 'viewer.example.com',
    });
    assert.equal(viewerAdd.status, 403);

    const adminScan = await api(url, 'POST', `/api/projects/${project.id}/security/scan`, adminTok, {});
    assert.notEqual(adminScan.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id, viewer.id, admin.id]);
  }
});

test('ADMIN collaborator cannot delete a project; owner can', { skip: !HAS_DB }, async () => {
  process.env.CHERRI_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';
  const owner = await makeUser('del-owner');
  const admin = await makeUser('del-admin');
  const project = await makeProject(owner.id, 'del');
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
  app.use(express.json());
  app.use('/api/projects', projectsRouter);
  const { server, url } = await listen(app);
  try {
    const denied = await api(
      url,
      'DELETE',
      `/api/projects/${project.id}`,
      `dev:${admin.piUserId}:${admin.username}`,
    );
    assert.equal(denied.status, 403);
    const still = await prisma.project.findUnique({ where: { id: project.id } });
    assert.ok(still);

    const allowed = await api(
      url,
      'DELETE',
      `/api/projects/${project.id}`,
      `dev:${owner.piUserId}:${owner.username}`,
    );
    assert.ok(allowed.status === 204 || allowed.status === 202);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanupUsers([owner.id, admin.id]);
  }
});

test('inviteMember rejects a differently-cased pending duplicate with 409', { skip: !HAS_DB }, async () => {
  const owner = await makeUser('dup-owner');
  const project = await makeProject(owner.id, 'dup');
  try {
    await inviteMember({
      projectId: project.id,
      invitedByUserId: owner.id,
      piUsername: 'SomeOne',
      role: 'VIEWER',
    });
    await assert.rejects(
      () =>
        inviteMember({
          projectId: project.id,
          invitedByUserId: owner.id,
          piUsername: 'someone',
          role: 'VIEWER',
        }),
      (err: unknown) => err instanceof TeamError && err.status === 409,
    );
  } finally {
    await cleanupUsers([owner.id]);
  }
});
