import { Request, Response, NextFunction } from 'express';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import {
  SESSION_COOKIE,
  readCookie,
  verifySession,
} from '../services/sessionService';

// ─── LOCAL TEST SEAM (dev-auth) ───────────────────────────────────────────────
// NEVER active in production. Requires BOTH:
//   CHERRI_DEV_AUTH=1   AND   NODE_ENV !== 'production'
// Token format: "dev:<piUserId>:<username>"
// ─────────────────────────────────────────────────────────────────────────────
async function tryDevAuth(
  req: AuthenticatedRequest,
  token: string,
): Promise<boolean> {
  if (process.env.CHERRI_DEV_AUTH !== '1') return false;
  if (process.env.NODE_ENV === 'production') return false;
  if (!token.startsWith('dev:')) return false;

  const parts = token.split(':');
  if (parts.length < 3) return false;

  const [, piUserId, ...usernameParts] = parts;
  const username = usernameParts.join(':');
  if (!piUserId || !username) return false;

  const user = await prisma.user.upsert({
    where: { piUserId },
    update: { username },
    create: { piUserId, username },
  });

  req.user = {
    id: user.id,
    piUserId: user.piUserId,
    username: user.username,
    tier: user.tier,
  };

  logger.warn('[DEV-AUTH SEAM] Authenticated via dev token — NOT for production use', {
    piUserId,
    username,
  });
  return true;
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    piUserId: string;
    username: string;
    tier: string;
  };
}

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  return readCookie(req.headers.cookie, SESSION_COOKIE);
}

/**
 * Authenticate subsequent API calls with Cherri's own signed session.
 * Login itself is handled by POST /api/auth/signin, which exchanges the Pi
 * accessToken with Pi Platform GET /v2/me. This middleware only checks Cherri sessions.
 */
export async function piAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing or invalid authorization header' });
    return;
  }

  if (process.env.CHERRI_DEV_AUTH === '1' && process.env.NODE_ENV !== 'production') {
    const handled = await tryDevAuth(req, token);
    if (handled) {
      next();
      return;
    }
  }

  const session = verifySession(token);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: session.sub } });
    if (!user || user.piUserId !== session.uid) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    req.user = {
      id: user.id,
      piUserId: user.piUserId,
      username: user.username,
      tier: user.tier,
    };
    next();
  } catch (err) {
    logger.error('Pi auth middleware error', { error: err });
    res.status(500).json({ error: 'Authentication service unavailable' });
  }
}
