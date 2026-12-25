/**
 * Pi Developer Portal sandbox sign-in: server + Pages worker + Worker adapter
 * verify the Pi accessToken with Pi Platform GET /v2/me and trust only the
 * uid/username Pi returns.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { authRouter } from '../routes/auth';
import { exchangeAccessToken, piPlatformMeUrl, __setAppStudioLoginFn } from '../services/appStudioAuth';

const repo = path.join(__dirname, '..', '..', '..');

interface Seen { method?: string; url?: string; authorization?: string }

async function mockPi(handler: (seen: Seen) => { status: number; body: unknown }) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const entry: Seen = { method: req.method, url: req.url, authorization: req.headers.authorization };
    seen.push(entry);
    const out = handler(entry);
    res.writeHead(out.status, { 'content-type': 'application/json' });
    res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { seen, base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const savedEnv = { ...process.env };
afterEach(() => {
  for (const k of ['PI_API_URL', 'PI_PLATFORM_API_URL', 'PI_PLATFORM_ME_URL']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  __setAppStudioLoginFn(null);
});

test('Pi /v2/me URL defaults to api.minepi.com and is configurable via env', () => {
  delete process.env.PI_API_URL;
  delete process.env.PI_PLATFORM_API_URL;
  delete process.env.PI_PLATFORM_ME_URL;
  assert.equal(piPlatformMeUrl(), 'https://api.minepi.com/v2/me');
  process.env.PI_API_URL = 'http://127.0.0.1:9999/';
  assert.equal(piPlatformMeUrl(), 'http://127.0.0.1:9999/v2/me');
  delete process.env.PI_API_URL;
  process.env.PI_PLATFORM_API_URL = 'http://127.0.0.1:9998';
  assert.equal(piPlatformMeUrl(), 'http://127.0.0.1:9998/v2/me');
  process.env.PI_PLATFORM_ME_URL = 'http://127.0.0.1:9997/custom/me';
  assert.equal(piPlatformMeUrl(), 'http://127.0.0.1:9997/custom/me');
});

test('server verifies accessToken with GET /v2/me and Bearer header, trusting only Pi uid/username', async () => {
  const pi = await mockPi(() => ({ status: 200, body: { uid: 'pi-uid-1', username: 'real_pioneer', extra: 'ignored' } }));
  try {
    process.env.PI_API_URL = pi.base;
    const result = await exchangeAccessToken('tok-abc');
    assert.deepEqual(result.user, { uid: 'pi-uid-1', username: 'real_pioneer' });
    assert.equal(pi.seen.length, 1);
    assert.equal(pi.seen[0].method, 'GET');
    assert.equal(pi.seen[0].url, '/v2/me');
    assert.equal(pi.seen[0].authorization, 'Bearer tok-abc');
  } finally {
    await pi.close();
  }
});

test('server rejects invalid tokens and /v2/me responses missing uid/username', async () => {
  const bad = await mockPi(() => ({ status: 401, body: { error: 'unauthorized' } }));
  try {
    process.env.PI_API_URL = bad.base;
    await assert.rejects(() => exchangeAccessToken('bad'), /HTTP 401/);
  } finally {
    await bad.close();
  }
  const missing = await mockPi(() => ({ status: 200, body: { uid: 'only-uid' } }));
  try {
    process.env.PI_API_URL = missing.base;
    await assert.rejects(() => exchangeAccessToken('tok'), /missing uid\/username/);
  } finally {
    await missing.close();
  }
});

async function serveAuth() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as { port: number }).port;
  return { server, url: `http://127.0.0.1:${port}` };
}

test('POST /api/auth/signin without accessToken is rejected with 400 before calling Pi', async () => {
  const pi = await mockPi(() => ({ status: 200, body: { uid: 'x', username: 'y' } }));
  process.env.PI_API_URL = pi.base;
  const { server, url } = await serveAuth();
  try {
    const res = await fetch(`${url}/api/auth/signin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uid: 'spoof', username: 'spoof' }),
    });
    assert.equal(res.status, 400);
    assert.equal(pi.seen.length, 0);
  } finally {
    server.close();
    await pi.close();
  }
});

test('POST /api/auth/signin with an invalid accessToken returns 401', async () => {
  const pi = await mockPi(() => ({ status: 401, body: {} }));
  process.env.PI_API_URL = pi.base;
  const { server, url } = await serveAuth();
  try {
    const res = await fetch(`${url}/api/auth/signin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessToken: 'invalid', uid: 'spoof', username: 'spoof' }),
    });
    assert.equal(res.status, 401);
    assert.equal(pi.seen[0]?.authorization, 'Bearer invalid');
  } finally {
    server.close();
    await pi.close();
  }
});

// ── Pages preview worker (cherri-hosting-app.pages.dev) ──
const pagesWorkerPath = path.join(repo, 'pages', '_worker.js');
async function pagesCall(pathname: string, init: RequestInit, env: Record<string, unknown>) {
  const mod = await import(pathToFileURL(pagesWorkerPath).href);
  return mod.default.fetch(new Request('https://cherri-hosting-app.pages.dev' + pathname, init), {
    ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) },
    ...env,
  });
}

test('Pages worker signin verifies via GET /v2/me, ignores spoofed identity, and issues a session /auth/me accepts', async () => {
  const pi = await mockPi((s) =>
    s.authorization === 'Bearer good-token'
      ? { status: 200, body: { uid: 'pi-uid-pages', username: 'pages_pioneer' } }
      : { status: 401, body: {} },
  );
  try {
    const env = { PI_API_URL: pi.base, JWT_SECRET: 'pages-test-secret' };
    const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const res = await pagesCall('/api/auth/signin', post({ accessToken: 'good-token', uid: 'spoofed-uid', username: 'spoofed_user' }), env);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { user: { piUserId: string; username: string }; sessionToken: string };
    assert.equal(body.user.piUserId, 'pi-uid-pages');
    assert.equal(body.user.username, 'pages_pioneer');
    assert.ok(body.sessionToken && body.sessionToken.includes('.'));
    assert.match(String(res.headers.get('set-cookie')), /cherri_session=/);
    assert.equal(pi.seen[0].method, 'GET');
    assert.equal(pi.seen[0].url, '/v2/me');
    assert.equal(pi.seen[0].authorization, 'Bearer good-token');

    const me = await pagesCall('/api/auth/me', { headers: { authorization: 'Bearer ' + body.sessionToken } }, env);
    assert.equal(me.status, 200);
    const meBody = (await me.json()) as { user: { piUserId: string; username: string } };
    assert.equal(meBody.user.piUserId, 'pi-uid-pages');
    assert.equal(meBody.user.username, 'pages_pioneer');

    const forged = await pagesCall('/api/auth/me', { headers: { authorization: 'Bearer ' + body.sessionToken + 'x' } }, env);
    assert.equal(forged.status, 401);
    const arbitrary = await pagesCall('/api/auth/me', { headers: { authorization: 'Bearer whatever' } }, env);
    assert.equal(arbitrary.status, 401);
    const none = await pagesCall('/api/auth/me', {}, env);
    assert.equal(none.status, 401);

    const invalid = await pagesCall('/api/auth/signin', post({ accessToken: 'bad-token' }), env);
    assert.equal(invalid.status, 401);
    const missing = await pagesCall('/api/auth/signin', post({ uid: 'spoof', username: 'spoof' }), env);
    assert.equal(missing.status, 400);
  } finally {
    await pi.close();
  }
});

test('Worker adapter signin verifies via GET /v2/me and ignores spoofed identity', async () => {
  const pi = await mockPi((s) =>
    s.authorization === 'Bearer good-token'
      ? { status: 200, body: { uid: 'pi-uid-adapter', username: 'adapter_pioneer' } }
      : { status: 401, body: {} },
  );
  try {
    const mod = await import(pathToFileURL(path.join(repo, 'workers', 'src', 'index.ts')).href);
    const env = {
      PI_API_URL: pi.base,
      JWT_SECRET: 'adapter-secret',
      DB: { prepare: () => ({ bind: () => ({ run: async () => ({}), all: async () => ({ results: [] }), first: async () => null }) }) },
    };
    const call = (body: unknown) => mod.default.fetch(new Request('https://worker.example/api/auth/signin', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), env);
    const res = await call({ accessToken: 'good-token', uid: 'spoof', username: 'spoof' });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { user: { uid: string; username: string }; sessionToken: string };
    assert.deepEqual(body.user, { uid: 'pi-uid-adapter', username: 'adapter_pioneer' });
    assert.ok(body.sessionToken);
    assert.equal(pi.seen[0].method, 'GET');
    assert.equal(pi.seen[0].url, '/v2/me');
    assert.equal((await call({ accessToken: 'bad' })).status, 401);
    assert.equal((await call({})).status, 400);
  } finally {
    await pi.close();
  }
});

test('no Cherri runtime auth path references the old Pi App Studio backend', () => {
  const files = [
    'server/src/services/appStudioAuth.ts',
    'server/src/routes/auth.ts',
    'server/src/services/pinet/organicUsage.ts',
    'workers/src/index.ts',
    'pages/_worker.js',
    'client/src/providers/PiSDKProvider.tsx',
    'client/src/providers/AuthProvider.tsx',
    'client/src/lib/api.ts',
    'client/src/lib/piSandbox.ts',
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(repo, f), 'utf8');
    assert.equal(src.includes('piappengine.com'), false, f);
    assert.equal(src.includes('backend.appstudio'), false, f);
  }
});
