/**
 * Pi App Studio auth + Pi-only sign-in + security header tests.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import { authRouter } from '../routes/auth';
import { piSecurityHeaders, CHERRI_CSP } from '../middleware/securityHeaders';
import { __setAppStudioLoginFn } from '../services/appStudioAuth';
import { prisma } from '../utils/prismaClient';
import fs from 'node:fs';
import path from 'node:path';

const HAS_DB = Boolean(process.env.DATABASE_URL);

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function request(
  url: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: unknown; rawHeaders: string[] }> {
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    json,
    rawHeaders: [...res.headers.keys()],
  };
}

test('security headers omit X-Frame-Options and include required CSP directives', async () => {
  const app = express();
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );
  app.use(piSecurityHeaders);
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'alive' });
  });
  const { server, url } = await listen(app);
  try {
    const res = await request(`${url}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-frame-options'], undefined);
    const csp = String(res.headers['content-security-policy'] ?? '');
    assert.equal(csp, CHERRI_CSP);
    assert.match(csp, /script-src 'self' https:\/\/sdk\.minepi\.com/);
    assert.match(csp, /connect-src 'self' https:\/\/socialchain\.app/);
    assert.match(csp, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/);
    assert.equal(csp.includes('*') && !csp.includes('*.pinet.com'), false);
    assert.equal(csp.includes('piappengine.com'), false);
    assert.equal(csp.includes('connect-src *'), false);
  } finally {
    server.close();
  }
});

test('Worker adapter responses omit X-Frame-Options and carry the same CSP', () => {
  const workerHeaders = fs.readFileSync(
    path.join(__dirname, '../../../workers/src/securityHeaders.ts'),
    'utf8',
  );
  assert.match(workerHeaders, /headers\.delete\('X-Frame-Options'\)/);
  assert.match(workerHeaders, /script-src 'self' https:\/\/sdk\.minepi\.com/);
  assert.match(workerHeaders, /connect-src 'self' https:\/\/socialchain\.app/);
  assert.match(workerHeaders, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/);
  assert.equal(workerHeaders.includes('piappengine.com'), false);
  assert.match(workerHeaders, /Content-Security-Policy/);
});

test('non-Pi auth routes are not registered on the auth router', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const { server, url } = await listen(app);
  try {
    for (const path of ['/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/email', '/api/auth/magic-link']) {
      const res = await request(`${url}${path}`, { method: 'POST', body: { email: 'a@b.c', password: 'x' } });
      assert.equal(res.status, 404, `${path} must not exist`);
    }
  } finally {
    server.close();
  }
});

test('signin rejects email/password and Google payloads', { skip: !HAS_DB }, async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const { server, url } = await listen(app);
  try {
    const email = await request(`${url}/api/auth/signin`, {
      method: 'POST',
      body: { email: 'user@example.com', password: 'secret' },
    });
    assert.equal(email.status, 400);
    assert.match(String((email.json as { error: string }).error), /Pi Auth only/);

    const google = await request(`${url}/api/auth/signin`, {
      method: 'POST',
      body: { google: true, accessToken: 'tok' },
    });
    assert.equal(google.status, 400);
  } finally {
    server.close();
  }
});

test('signin ignores spoofed uid/username and uses only App Studio identity', { skip: !HAS_DB }, async () => {
  const trustedUid = `studio-uid-${Date.now()}`;
  const trustedUsername = 'trusted_pioneer';
  __setAppStudioLoginFn(async (accessToken) => {
    assert.equal(accessToken, 'pi-access-token');
    return {
      sessionToken: 'studio-session',
      user: { uid: trustedUid, username: trustedUsername },
    };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const { server, url } = await listen(app);
  try {
    const res = await request(`${url}/api/auth/signin`, {
      method: 'POST',
      body: {
        accessToken: 'pi-access-token',
        uid: 'spoofed-uid',
        username: 'spoofed_user',
        piUserId: 'spoofed-uid',
      },
    });
    assert.equal(res.status, 200);
    const body = res.json as { user: { piUserId: string; username: string }; sessionToken: string };
    assert.equal(body.user.piUserId, trustedUid);
    assert.equal(body.user.username, trustedUsername);
    assert.notEqual(body.user.piUserId, 'spoofed-uid');
    assert.notEqual(body.user.username, 'spoofed_user');
    assert.ok(body.sessionToken);

    const setCookie = String(res.headers['set-cookie'] ?? '');
    assert.match(setCookie, /cherri_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=None/i);

    const stored = await prisma.user.findUnique({ where: { piUserId: trustedUid } });
    assert.ok(stored);
    assert.equal(stored?.username, trustedUsername);
    const spoofed = await prisma.user.findUnique({ where: { piUserId: 'spoofed-uid' } });
    assert.equal(spoofed, null);
  } finally {
    __setAppStudioLoginFn(null);
    await prisma.user.deleteMany({ where: { piUserId: trustedUid } }).catch(() => undefined);
    server.close();
  }
});

before(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-cherri-sessions';
});

beforeEach(() => {
  __setAppStudioLoginFn(null);
});

after(async () => {
  __setAppStudioLoginFn(null);
  if (HAS_DB) await prisma.$disconnect().catch(() => undefined);
});
