/**
 * Feature-flag HTTP guards.
 *
 * requireFeature(key): 503 { error: "FEATURE_DISABLED", flag } when the flag is
 * off, missing, or the DB cannot be read.
 *
 * requireFeatureAdmin: fail-closed admin auth per FEATURE_FLAGS_SPEC.md §3.4.
 * FEATURE_ADMIN_TOKEN, falling back to SUPPORT_ADMIN_TOKEN. Secret missing or
 * shorter than 16 chars => 503 ADMIN_UNAVAILABLE. Missing/wrong token => 401.
 * Owner check is additive: a verified Pi session that is not the owner
 * (@beejayy223 / OWNER_PI_UIDS) is rejected with 403. A token alone is enough
 * when no Pi session is present, so the /admin/features token prompt works.
 */
import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { isFeatureEnabled } from '../services/featureFlagService';
import { SESSION_COOKIE, readCookie, verifySession } from '../services/sessionService';

export const OWNER_PI_USERNAME = 'beejayy223';

export function requireFeature(key: string) {
  return async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    const enabled = await isFeatureEnabled(key);
    if (!enabled) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({ error: 'FEATURE_DISABLED', flag: key });
      return;
    }
    next();
  };
}

export function configuredAdminToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const primary = env.FEATURE_ADMIN_TOKEN?.trim() ?? '';
  const fallback = env.SUPPORT_ADMIN_TOKEN?.trim() ?? '';
  const token = primary.length > 0 ? primary : fallback;
  if (!token || token.length < 16) return null;
  return token;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

export function presentedAdminToken(req: Request): string {
  const header = req.headers['x-admin-token'];
  if (typeof header === 'string' && header.length > 0) return header;
  if (Array.isArray(header) && header[0]) return header[0];
  return '';
}

function ownerAllowlist(env: NodeJS.ProcessEnv = process.env): string[] {
  const extra = (env.OWNER_PI_UIDS ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim().replace(/^@/, ''))
    .filter(Boolean);
  return [OWNER_PI_USERNAME, ...extra];
}

export interface FeatureAdminRequest extends Request {
  featureAdminActor?: string;
}

function sessionFromRequest(req: Request) {
  const cookie = readCookie(req.headers.cookie, SESSION_COOKIE);
  if (cookie) {
    const session = verifySession(cookie);
    if (session) return session;
  }
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const bearer = auth.slice(7);
    // A Bearer value that is the admin token is not a Pi session.
    const admin = configuredAdminToken();
    if (admin && timingSafeEqualString(bearer, admin)) return null;
    return verifySession(bearer);
  }
  return null;
}

export function requireFeatureAdmin(req: FeatureAdminRequest, res: Response, next: NextFunction): void {
  const expected = configuredAdminToken();
  if (!expected) {
    res.status(503).json({ error: 'ADMIN_UNAVAILABLE' });
    return;
  }

  const presented = presentedAdminToken(req) || (() => {
    const auth = req.headers.authorization;
    if (auth?.startsWith('Bearer ')) return auth.slice(7);
    return '';
  })();

  if (!presented || !timingSafeEqualString(presented, expected)) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }

  const session = sessionFromRequest(req);
  if (session) {
    const allowed = ownerAllowlist();
    const username = (session.username ?? '').replace(/^@/, '');
    const uid = session.uid ?? '';
    if (!allowed.includes(username) && !allowed.includes(uid)) {
      res.status(403).json({ error: 'OWNER_REQUIRED' });
      return;
    }
    req.featureAdminActor = username || uid || 'admin';
  } else {
    req.featureAdminActor = 'admin';
  }
  next();
}
