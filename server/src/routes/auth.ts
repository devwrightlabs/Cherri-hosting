import { Router, Response } from 'express';
import { z } from 'zod';
import axios from 'axios';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { isOperator } from '../middleware/requireOperator';
import { exchangeAccessToken } from '../services/appStudioAuth';
import {
  clearSessionCookieHeader,
  sessionCookieHeader,
  signSession,
} from '../services/sessionService';

export const authRouter = Router();

const BLOCKED_SIGNIN_FIELDS = [
  'email',
  'password',
  'gmail',
  'google',
  'magicLink',
  'magic_link',
  'otp',
] as const;

/**
 * Login accepts ONLY a Pi accessToken. Browser-supplied uid/username/email
 * fields are ignored even if present.
 */
const signinSchema = z
  .object({
    accessToken: z.string().min(1).optional(),
    piAccessToken: z.string().min(1).optional(),
  })
  .refine((body) => Boolean(body.accessToken || body.piAccessToken), {
    message: 'accessToken is required',
  });

function rejectNonPiSignIn(body: Record<string, unknown>, res: Response): boolean {
  for (const field of BLOCKED_SIGNIN_FIELDS) {
    if (body[field] != null && body[field] !== '') {
      res.status(400).json({
        error: 'Cherri Hosting accepts Pi Auth only. Email, password, Google, and magic-link sign-in are not supported.',
      });
      return true;
    }
  }
  return false;
}

/**
 * POST /api/auth/signin
 * Verify a Pi accessToken with Pi Platform GET /v2/me and issue a Cherri session.
 */
authRouter.post('/signin', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (rejectNonPiSignIn(body, res)) return;

  const parsed = signinSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
    return;
  }

  const accessToken = parsed.data.accessToken ?? parsed.data.piAccessToken!;

  try {
    // Identity comes ONLY from Pi Platform /v2/me. Ignore any uid/username in the body.
    const exchanged = await exchangeAccessToken(accessToken);
    const uid = exchanged.user.uid;
    const username = exchanged.user.username;

    const user = await prisma.user.upsert({
      where: { piUserId: uid },
      update: { username },
      create: { piUserId: uid, username },
      select: {
        id: true,
        piUserId: true,
        username: true,
        tier: true,
        storageUsed: true,
        storageLimit: true,
        createdAt: true,
      },
    });

    const sessionToken = signSession({
      sub: user.id,
      uid: user.piUserId,
      username: user.username,
    });

    res.setHeader('Set-Cookie', sessionCookieHeader(sessionToken));
    res.json({
      user: {
        ...user,
        storageUsed: user.storageUsed.toString(),
        storageLimit: user.storageLimit.toString(),
        isOperator: isOperator(user.piUserId),
      },
      sessionToken,
    });
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 401) {
      res.status(401).json({ error: 'Invalid Pi access token' });
      return;
    }
    logger.error('Failed to sign in via Pi Platform /v2/me', { error: err });
    res.status(401).json({ error: 'Authentication failed' });
  }
});

authRouter.post('/signout', (_req, res: Response) => {
  res.setHeader('Set-Cookie', clearSessionCookieHeader());
  res.json({ ok: true });
});

/**
 * GET /api/auth/me
 * Return the authenticated user's profile.
 */
authRouter.get('/me', piAuthMiddleware, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        piUserId: true,
        username: true,
        tier: true,
        storageUsed: true,
        storageLimit: true,
        createdAt: true,
        _count: { select: { projects: true } },
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: { ...user, isOperator: isOperator(user.piUserId) } });
  } catch (err) {
    logger.error('Failed to fetch user profile', { error: err });
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

// Pi Auth only. There are no email/password, Google, Gmail, or magic-link routes.
