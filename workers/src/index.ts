/**
 * Optional Cloudflare Worker adapter for Cherri Hosting.
 *
 * Pi Auth only: POST /api/auth/signin exchanges a Pi accessToken with App
 * Studio. Browser-supplied uid/username are ignored. No email/password routes.
 */

import { withPiSecurityHeaders } from './securityHeaders';
import { previewPricingPayload } from './previewPricing';

export interface Env {
  DB: D1Database;
  BUNDLES?: R2Bucket;
  DEFAULT_HOSTING_ENGINE: string;
  JWT_SECRET?: string;
}

const APP_STUDIO_LOGIN_URL =
  'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  return withPiSecurityHeaders(
    new Response(JSON.stringify(data), { status, headers }),
  );
}

async function hmacSign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function issueSession(
  env: Env,
  user: { uid: string; username: string },
): Promise<string> {
  const secret = env.JWT_SECRET || 'dev-only-change-me-cherri-session-secret';
  const body = btoa(
    JSON.stringify({
      uid: user.uid,
      username: user.username,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  const sig = await hmacSign(secret, body);
  return `${body}.${sig}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health' || url.pathname === '/healthz') {
      return json({
        status: 'ok',
        engine: env.DEFAULT_HOSTING_ENGINE || 'cloudflare',
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/features' && request.method === 'GET') {
      // Preview/worker mount has no feature-flag store. Fail closed with 200 so
      // the client treats every flag as off without 404/503 console noise.
      return json(
        { flags: {}, degraded: true, updatedAt: new Date().toISOString() },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }

    if (url.pathname === '/api/billing/pricing' && request.method === 'GET') {
      return json(previewPricingPayload());
    }

    if (url.pathname === '/api/status') {
      return json({
        integrations: {
          cloudflare: true,
          pinata: false,
          defaultHostingEngine: 'cloudflare',
        },
        auth: { provider: 'pi', methods: ['pi-auth'] },
        timestamp: new Date().toISOString(),
      });
    }

    if (
      url.pathname === '/api/auth/login' ||
      url.pathname === '/api/auth/register' ||
      url.pathname === '/api/auth/google' ||
      url.pathname === '/api/auth/email' ||
      url.pathname === '/api/auth/magic-link'
    ) {
      return json(
        { error: 'Cherri Hosting accepts Pi Auth only.' },
        404,
      );
    }

    if (url.pathname === '/api/auth/signin' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (body.email || body.password || body.google || body.magicLink) {
        return json(
          { error: 'Cherri Hosting accepts Pi Auth only. Email, password, Google, and magic-link sign-in are not supported.' },
          400,
        );
      }
      const accessToken =
        (typeof body.accessToken === 'string' && body.accessToken) ||
        (typeof body.piAccessToken === 'string' && body.piAccessToken) ||
        '';
      if (!accessToken) {
        return json({ error: 'accessToken is required' }, 400);
      }

      // Ignore browser-supplied uid/username even if present.
      const exchanged = await fetch(APP_STUDIO_LOGIN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accessToken }),
      });
      if (!exchanged.ok) {
        return json({ error: 'Authentication failed' }, 401);
      }
      const data = (await exchanged.json()) as {
        user?: { uid?: string; username?: string };
      };
      const uid = data.user?.uid;
      const username = data.user?.username;
      if (!uid || !username) {
        return json({ error: 'Authentication failed' }, 401);
      }

      await env.DB.prepare(
        'INSERT INTO users (id, pi_user_id, username) VALUES (?, ?, ?) ON CONFLICT(pi_user_id) DO UPDATE SET username = excluded.username',
      )
        .bind(crypto.randomUUID(), uid, username)
        .run()
        .catch(() => undefined);

      const sessionToken = await issueSession(env, { uid, username });
      return json(
        { user: { uid, username }, sessionToken },
        200,
        {
          'Set-Cookie': `cherri_session=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; Secure; SameSite=None`,
        },
      );
    }

    if (url.pathname === '/api/projects' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT id, name, description, ipfs_addon_enabled, created_at FROM projects ORDER BY created_at DESC',
      ).all();
      return json({ projects: results ?? [] });
    }

    if (url.pathname.startsWith('/api/projects/') && request.method === 'GET') {
      const id = url.pathname.split('/')[3];
      const project = await env.DB.prepare(
        'SELECT id, name, description, ipfs_addon_enabled FROM projects WHERE id = ?',
      )
        .bind(id)
        .first();
      if (!project) return json({ error: 'Project not found' }, 404);
      const versions = await env.DB.prepare(
        'SELECT version_number, hosting_target, preview_url, cid, is_current, created_at FROM deployment_versions WHERE project_id = ? ORDER BY version_number DESC',
      )
        .bind(id)
        .all();
      return json({ project, versions: versions.results ?? [] });
    }

    return json({ error: 'Route not found' }, 404);
  },
};
